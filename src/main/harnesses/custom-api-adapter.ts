import { readTokenUsage, type TokenUsage } from '../../shared/usage';
import fs from 'node:fs';
import type { ChatAttachment, CustomApiConfig, CustomApiModelList, CustomApiTestResult, HarnessStatus, ModelInfo } from '../../shared/types';
import { asRecord, firstString } from './codex-adapter';
import { QuotaError } from './quota';
import { t } from '../../shared/i18n';
import type {
  HarnessAdapter,
  HarnessAgentSession,
  HarnessSessionConfig,
  TurnCallbacks,
  TurnResult,
} from './types';

const MODELS_TIMEOUT = 15_000;
const TEST_TIMEOUT = 30_000;
/** Statuses meaning the service has no GET /models route (rather than a bad key or a server fault) */
const NO_MODELS_ROUTE = new Set([404, 405, 501]);
// An absolute safety cap only: the orchestrator ends turns that finish without saying so or go quiet much sooner.
const TURN_TIMEOUT = 30 * 60_000;

type ChatContentPart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string } };

interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string | ChatContentPart[];
}

function buildUserContent(prompt: string, attachments: ChatAttachment[]): string | ChatContentPart[] {
  const imageParts: ChatContentPart[] = [];
  for (const att of attachments) {
    if (att.kind !== 'image') continue;
    let dataUrl = att.previewDataUrl;
    if (!dataUrl && att.path && fs.existsSync(att.path)) {
      try {
        const buf = fs.readFileSync(att.path);
        if (buf.length <= 10 * 1024 * 1024) {
          dataUrl = `data:${att.mimeType};base64,${buf.toString('base64')}`;
        }
      } catch {
        // Ignore unreadable file
      }
    }
    if (dataUrl) {
      imageParts.push({ type: 'image_url', image_url: { url: dataUrl } });
    }
  }
  if (imageParts.length === 0) return prompt;
  return [{ type: 'text', text: prompt }, ...imageParts];
}

export function normalizeCustomApiBaseUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    throw new Error(t('error.customApi.baseUrlRequired'));
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(t('error.customApi.invalidUrl', { url: trimmed }));
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(t('error.customApi.urlScheme'));
  }

  let pathname = parsed.pathname.replace(/\/+$/, '');
  pathname = pathname.replace(/\/chat\/completions$/i, '').replace(/\/models$/i, '');
  if (!pathname) {
    pathname = '/v1';
  }
  parsed.pathname = pathname;
  parsed.search = '';
  parsed.hash = '';
  return parsed.toString().replace(/\/+$/, '');
}

export function buildCustomApiEndpoints(rawUrl: string): {
  baseUrl: string;
  modelsUrl: string;
  chatCompletionsUrl: string;
} {
  const baseUrl = normalizeCustomApiBaseUrl(rawUrl);
  return {
    baseUrl,
    modelsUrl: `${baseUrl}/models`,
    chatCompletionsUrl: `${baseUrl}/chat/completions`,
  };
}

function buildAuthHeaders(apiKey: string | undefined): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
  };
  const key = apiKey?.trim();
  if (key) {
    headers.Authorization = `Bearer ${key}`;
  }
  return headers;
}

export function parseOpenAiModelsResponse(value: unknown): ModelInfo[] {
  const record = asRecord(value);
  const rawList = record.data ?? record.models ?? value;
  if (!Array.isArray(rawList)) return [];

  const models = new Map<string, ModelInfo>();
  for (const entry of rawList) {
    if (typeof entry === 'string') {
      const id = entry.trim();
      if (!id) continue;
      models.set(id, {
        id,
        displayName: id,
        efforts: ['low', 'medium', 'high'],
        defaultEffort: 'medium',
      });
      continue;
    }
    const item = asRecord(entry);
    const id = firstString(item.id, item.model, item.name)?.trim();
    if (!id) continue;
    const displayName = firstString(item.display_name, item.displayName, item.name) ?? id;
    models.set(id, {
      id,
      displayName,
      efforts: ['low', 'medium', 'high'],
      defaultEffort: 'medium',
      description: firstString(item.description, item.owned_by),
    });
  }

  return [...models.values()].sort((a, b) => a.id.localeCompare(b.id));
}

async function readErrorSummary(response: Response): Promise<string> {
  const fallback = `HTTP ${response.status}${response.statusText ? ` ${response.statusText}` : ''}`;
  try {
    const raw = (await response.text()).trim();
    if (!raw) return fallback;
    try {
      const parsed = asRecord(JSON.parse(raw));
      const errObj = asRecord(parsed.error);
      const msg = firstString(errObj.message, parsed.message, parsed.detail, typeof parsed.error === 'string' ? parsed.error : undefined);
      if (msg) return `${fallback}: ${msg}`;
    } catch {
      // fall through to plain text preview
    }
    return `${fallback}: ${raw.slice(0, 300)}`;
  } catch {
    return fallback;
  }
}

/** The service answered, but has no model-list endpoint: the user can still type a model ID. */
export class ModelListUnavailableError extends Error {
  constructor(readonly detail: string) {
    super(t('error.customApi.listModelsFailed', { detail }));
    this.name = 'ModelListUnavailableError';
  }
}

/** For the UI: a missing /models route is a normal outcome, not a failure. */
export async function listCustomApiModels(config: CustomApiConfig): Promise<CustomApiModelList> {
  try {
    return { models: await fetchCustomApiModels(config) };
  } catch (error) {
    if (error instanceof ModelListUnavailableError) return { unsupported: true, detail: error.detail };
    throw error;
  }
}

/** Network failures surface as "fetch failed"; the cause (ENOTFOUND, ECONNREFUSED, a TLS error...) says why */
function networkErrorText(error: unknown): string {
  const cause = (error as { cause?: { code?: string; message?: string } })?.cause;
  const detail = cause?.code ?? cause?.message ?? (error instanceof Error ? error.message : String(error));
  return t('error.customApi.network', { detail });
}

/**
 * Sends the smallest real request a council turn would make: one user message to {base}/chat/completions
 * with the same headers, so it checks the URL, key and model ID together. Not streamed and capped at a
 * few tokens. Newer models that reject max_tokens get one retry with max_completion_tokens.
 */
export async function testCustomApiConnection(
  config: CustomApiConfig,
  modelId: string,
  timeoutMs = TEST_TIMEOUT,
): Promise<CustomApiTestResult> {
  const model = modelId.trim();
  if (!model) return { ok: false, error: t('error.customApi.testModelRequired') };
  let url: string;
  try {
    url = buildCustomApiEndpoints(config.baseUrl).chatCompletionsUrl;
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const started = Date.now();
  const send = (limit: 'max_tokens' | 'max_completion_tokens') => fetch(url, {
    method: 'POST',
    headers: { ...buildAuthHeaders(config.apiKey), 'Content-Type': 'application/json' },
    body: JSON.stringify({ model, messages: [{ role: 'user', content: 'Reply with OK.' }], stream: false, [limit]: 16 }),
    signal: controller.signal,
  });
  try {
    let response = await send('max_tokens');
    if (response.status === 400) {
      const detail = await readErrorSummary(response);
      if (!/max_tokens/i.test(detail)) return { ok: false, error: detail };
      response = await send('max_completion_tokens');
    }
    if (!response.ok) return { ok: false, error: await readErrorSummary(response) };
    await response.text();
    return { ok: true, latencyMs: Date.now() - started };
  } catch (error) {
    if (controller.signal.aborted) return { ok: false, error: t('error.customApi.testTimeout') };
    return { ok: false, error: networkErrorText(error) };
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchCustomApiModels(
  config: CustomApiConfig,
  timeoutMs = MODELS_TIMEOUT,
): Promise<ModelInfo[]> {
  const { modelsUrl } = buildCustomApiEndpoints(config.baseUrl);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(modelsUrl, {
      method: 'GET',
      headers: buildAuthHeaders(config.apiKey),
      signal: controller.signal,
    });
    if (!response.ok) {
      const detail = await readErrorSummary(response);
      if (NO_MODELS_ROUTE.has(response.status)) throw new ModelListUnavailableError(detail);
      throw new Error(t('error.customApi.listModelsFailed', { detail }));
    }
    const data: unknown = await response.json();
    const models = parseOpenAiModelsResponse(data);
    if (!models.length) {
      throw new Error(t('error.customApi.emptyModelList'));
    }
    return models;
  } catch (error) {
    if (controller.signal.aborted) {
      throw new Error(t('error.customApi.listModelsTimeout'));
    }
    // fetch() rejects with a bare TypeError("fetch failed") when the host cannot be reached
    if (error instanceof TypeError) throw new Error(networkErrorText(error));
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export function extractOpenAiStreamChunk(data: string): {
  text?: string;
  thinking?: string;
  done?: boolean;
  usage?: TokenUsage;
} {
  const trimmed = data.trim();
  if (!trimmed) return {};
  if (trimmed === '[DONE]') return { done: true };

  let parsed: Record<string, unknown>;
  try {
    parsed = asRecord(JSON.parse(trimmed));
  } catch {
    return {};
  }

  const usage = isRecord(parsed.usage) ? readTokenUsage(parsed) : undefined;
  const choices = parsed.choices;
  if (!Array.isArray(choices) || choices.length === 0) return usage ? { usage } : {};
  const choice = asRecord(choices[0]);
  const delta = asRecord(choice.delta);
  const message = asRecord(choice.message);

  const thinking = firstString(
    delta.reasoning_content,
    delta.reasoning,
    delta.thinking,
    message.reasoning_content,
    message.reasoning,
  );
  const text = firstString(delta.content, message.content);
  return { text, thinking, ...(usage ? { usage } : {}) };
}

class CustomApiSession implements HarnessAgentSession {
  readonly harnessId = 'custom-api';
  private readonly history: ChatMessage[] = [];
  private activeController?: AbortController;
  private disposed = false;

  constructor(
    private readonly endpoint: string,
    private readonly apiKey: string,
    private readonly config: HarnessSessionConfig,
    private readonly onDispose: () => void,
  ) {
    if (config.systemInstructions.trim()) {
      this.history.push({ role: 'system', content: config.systemInstructions });
    }
  }

  get modelId() {
    return this.config.modelId;
  }

  get effort() {
    return this.config.effort;
  }

  async sendTurn(
    prompt: string,
    callbacks: TurnCallbacks = {},
    signal?: AbortSignal,
    attachments: ChatAttachment[] = [],
  ): Promise<TurnResult> {
    if (this.disposed) throw new Error('Custom API session closed');
    if (this.activeController) throw new Error('A Custom API turn is already active');

    const result: TurnResult = { text: '', thinking: '', toolEvents: [] };
    if (signal?.aborted) return { ...result, aborted: true };

    const controller = new AbortController();
    this.activeController = controller;
    let timedOut = false;
    const onAbort = () => controller.abort();
    signal?.addEventListener('abort', onAbort, { once: true });
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, TURN_TIMEOUT);

    const userContent = buildUserContent(prompt, attachments);
    const requestMessages: ChatMessage[] = [...this.history, { role: 'user', content: userContent }];

    try {
      const response = await fetch(this.endpoint, {
        method: 'POST',
        headers: {
          ...buildAuthHeaders(this.apiKey),
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: this.config.modelId,
          messages: requestMessages,
          stream: true,
        }),
        signal: controller.signal,
      });

      if (!response.ok) {
        const message = t('error.customApi.requestFailed', { detail: await readErrorSummary(response) });
        // 402 is "payment required": the prepaid balance is used up
        throw response.status === 402 ? new QuotaError(message) : new Error(message);
      }

      const contentType = response.headers.get('content-type')?.toLowerCase() ?? '';
      if (contentType.includes('application/json') && !contentType.includes('text/event-stream')) {
        const body = await response.text();
        const extracted = extractOpenAiStreamChunk(body);
        if (extracted.usage) result.usage = extracted.usage;
        if (extracted.thinking) {
          result.thinking += extracted.thinking;
          callbacks.onThinking?.(extracted.thinking);
        }
        if (extracted.text) {
          result.text += extracted.text;
          callbacks.onDelta?.(extracted.text);
        }
      } else if (response.body) {
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        const consumeLine = (rawLine: string): boolean => {
          const line = rawLine.trim();
          if (!line || line.startsWith(':')) return false;
          const payload = line.startsWith('data:') ? line.slice(5).trim() : line;
          if (!payload) return false;
          const chunk = extractOpenAiStreamChunk(payload);
          if (chunk.done) return true;
          if (chunk.usage) result.usage = chunk.usage;
          if (chunk.thinking) {
            result.thinking += chunk.thinking;
            callbacks.onThinking?.(chunk.thinking);
          }
          if (chunk.text) {
            result.text += chunk.text;
            callbacks.onDelta?.(chunk.text);
          }
          return false;
        };

        let doneReading = false;
        while (!doneReading) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          let newlineIndex = buffer.indexOf('\n');
          while (newlineIndex >= 0) {
            const line = buffer.slice(0, newlineIndex);
            buffer = buffer.slice(newlineIndex + 1);
            if (consumeLine(line)) {
              doneReading = true;
              break;
            }
            newlineIndex = buffer.indexOf('\n');
          }
        }
        buffer += decoder.decode();
        if (!doneReading && buffer.trim()) {
          consumeLine(buffer);
        }
      }

      this.history.push({ role: 'user', content: userContent });
      this.history.push({ role: 'assistant', content: result.text });
      return result;
    } catch (error) {
      if (controller.signal.aborted) {
        if (timedOut) {
          throw new Error(t('error.customApi.responseTimeout'));
        }
        return { ...result, aborted: true };
      }
      throw error;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      if (this.activeController === controller) {
        this.activeController = undefined;
      }
    }
  }

  async interrupt(): Promise<void> {
    this.activeController?.abort();
  }

  async dispose(): Promise<void> {
    this.disposed = true;
    await this.interrupt();
    this.onDispose();
  }
}

export class CustomApiAdapter implements HarnessAdapter {
  readonly id = 'custom-api';
  get name() { return t('harness.customApi.name'); }
  get shortName() { return t('harness.customApi.name'); }
  private readonly sessions = new Set<CustomApiSession>();

  async probe(): Promise<HarnessStatus> {
    return {
      id: this.id,
      name: this.name,
      shortName: this.shortName,
      description: t('harness.customApi.description'),
      availability: 'ready',
      models: [],
      checkedAt: Date.now(),
    };
  }

  async listModels(config: CustomApiConfig): Promise<ModelInfo[]> {
    return fetchCustomApiModels(config);
  }

  async createSession(config: HarnessSessionConfig): Promise<HarnessAgentSession> {
    const baseUrl = config.apiConfig?.baseUrl?.trim();
    if (!baseUrl) {
      throw new Error(t('error.customApi.memberUrlMissing', { name: config.memberName }));
    }
    if (!config.modelId.trim()) {
      throw new Error(t('error.customApi.memberModelMissing', { name: config.memberName }));
    }
    const { chatCompletionsUrl } = buildCustomApiEndpoints(baseUrl);
    const session = new CustomApiSession(
      chatCompletionsUrl,
      config.apiConfig?.apiKey?.trim() ?? '',
      config,
      () => this.sessions.delete(session),
    );
    this.sessions.add(session);
    return session;
  }

  async dispose(): Promise<void> {
    await Promise.all([...this.sessions].map((session) => session.dispose()));
  }
}
