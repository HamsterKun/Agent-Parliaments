/** Tokens one turn (or a sum of turns) used, as far as the engine reports them. */
export interface TokenUsage {
  /** Every input token sent, cached ones included */
  input: number;
  output: number;
  /** The part of `input` served from the provider's prompt cache */
  cached?: number;
  /** The part of `output` spent on reasoning, when reported separately */
  reasoning?: number;
}

type Rec = Record<string, unknown>;

const isRecord = (value: unknown): value is Rec => typeof value === 'object' && value !== null && !Array.isArray(value);

function num(record: Rec, ...keys: string[]): number | undefined {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === 'number' && Number.isFinite(value) && value >= 0) return value;
  }
  return undefined;
}

/** Reads one usage object in any of the shapes the supported engines use (Anthropic, OpenAI, Codex, Gemini, DeepSeek). */
function fromUsageObject(raw: Rec): TokenUsage | undefined {
  const promptDetails = isRecord(raw.prompt_tokens_details) ? raw.prompt_tokens_details : isRecord(raw.input_tokens_details) ? raw.input_tokens_details : {};
  const outputDetails = isRecord(raw.completion_tokens_details) ? raw.completion_tokens_details : isRecord(raw.output_tokens_details) ? raw.output_tokens_details : {};
  let input = num(raw, 'input_tokens', 'inputTokens', 'prompt_tokens', 'promptTokens', 'promptTokenCount', 'input_token_count');
  const output = num(raw, 'output_tokens', 'outputTokens', 'completion_tokens', 'completionTokens', 'candidatesTokenCount', 'output_token_count');
  if (input === undefined && output === undefined) return undefined;

  // Anthropic counts cache reads and writes apart from input_tokens; everyone else includes them.
  const cacheRead = num(raw, 'cache_read_input_tokens');
  const cacheWrite = num(raw, 'cache_creation_input_tokens');
  if (cacheRead !== undefined || cacheWrite !== undefined) input = (input ?? 0) + (cacheRead ?? 0) + (cacheWrite ?? 0);
  const cached = cacheRead
    ?? num(raw, 'cachedInputTokens', 'cached_input_tokens', 'cachedContentTokenCount', 'prompt_cache_hit_tokens')
    ?? num(promptDetails, 'cached_tokens', 'cachedTokens');
  const reasoning = num(raw, 'reasoningOutputTokens', 'reasoning_output_tokens', 'thoughtsTokenCount', 'reasoning_tokens')
    ?? num(outputDetails, 'reasoning_tokens', 'reasoningTokens');
  // Gemini reports thinking apart from the visible output.
  const thoughts = num(raw, 'thoughtsTokenCount');
  return {
    input: input ?? 0,
    output: (output ?? 0) + (thoughts ?? 0),
    ...(cached ? { cached } : {}),
    ...(reasoning ? { reasoning } : {}),
  };
}

/** Finds token usage on an engine event: `usage`, `usageMetadata`, `token_usage`, or the event itself. */
export function readTokenUsage(event: unknown): TokenUsage | undefined {
  if (!isRecord(event)) return undefined;
  for (const key of ['usage', 'usageMetadata', 'usage_metadata', 'token_usage', 'tokenUsage']) {
    const candidate = event[key];
    if (isRecord(candidate)) {
      const usage = fromUsageObject(candidate);
      if (usage) return usage;
    }
  }
  return fromUsageObject(event);
}

export function addUsage(a: TokenUsage | undefined, b: TokenUsage | undefined): TokenUsage | undefined {
  if (!a) return b;
  if (!b) return a;
  const cached = (a.cached ?? 0) + (b.cached ?? 0);
  const reasoning = (a.reasoning ?? 0) + (b.reasoning ?? 0);
  return {
    input: a.input + b.input,
    output: a.output + b.output,
    ...(cached ? { cached } : {}),
    ...(reasoning ? { reasoning } : {}),
  };
}

/** Usage grown from `before` to `after` (running totals a thread reports), never negative. */
export function usageSince(after: TokenUsage, before: TokenUsage | undefined): TokenUsage {
  if (!before) return after;
  const cached = Math.max(0, (after.cached ?? 0) - (before.cached ?? 0));
  const reasoning = Math.max(0, (after.reasoning ?? 0) - (before.reasoning ?? 0));
  return {
    input: Math.max(0, after.input - before.input),
    output: Math.max(0, after.output - before.output),
    ...(cached ? { cached } : {}),
    ...(reasoning ? { reasoning } : {}),
  };
}

/** Sums the usage of a set of messages; undefined when none reported any. */
export function totalUsage(messages: ReadonlyArray<{ usage?: TokenUsage }>): TokenUsage | undefined {
  return messages.reduce<TokenUsage | undefined>((sum, message) => addUsage(sum, message.usage), undefined);
}

/** 950 → "950", 12_400 → "12.4k", 3_250_000 → "3.25M" */
export function formatTokenCount(value: number): string {
  if (value < 1_000) return String(Math.round(value));
  if (value < 1_000_000) {
    const k = value / 1_000;
    return `${k < 100 ? k.toFixed(1).replace(/\.0$/, '') : Math.round(k)}k`;
  }
  const m = value / 1_000_000;
  return `${m < 10 ? m.toFixed(2).replace(/\.?0+$/, '') : m.toFixed(1).replace(/\.0$/, '')}M`;
}

/** 42_000 → "42s", 754_000 → "12m 34s"-style parts for localized formatting */
export function durationParts(ms: number): { hours: number; minutes: number; seconds: number } {
  const total = Math.max(0, Math.floor(ms / 1000));
  return { hours: Math.floor(total / 3600), minutes: Math.floor((total % 3600) / 60), seconds: total % 60 };
}
