import type { CustomApiConfig, HarnessId, HarnessStatus, MemberConfig } from '../../shared/types';
import type { EngineQuota } from '../../shared/quota';
import { getLocale, t } from '../../shared/i18n';
import { logger } from '../logger';
import { AntigravityAdapter } from './agy-adapter';
import { ClaudeAdapter } from './claude-adapter';
import { CodexAdapter } from './codex-adapter';
import { CustomApiAdapter } from './custom-api-adapter';
import { DeepSeekAdapter } from './deepseek-adapter';
import type { ManagedHarness } from './harness-distributions';
import type { HarnessAuthIssue, HarnessAuthResult, InstallableHarnessId } from '../../shared/harness-install';
import { readCustomApiQuota } from './quota';
import type { HarnessAdapter } from './types';
import { WorkBuddyAdapter } from './workbuddy-adapter';
import { QODER_EDITIONS, QoderAdapter } from './qoder-adapter';
import { AcpAdapter } from './acp-adapter';
import { ZCodeAdapter } from './zcode-adapter';

export class HarnessAuthError extends Error {
  constructor(readonly issues: HarnessAuthIssue[]) {
    super(t('authCheck.description'));
  }
}

/** How long a reading of an account's quota stands; asking for a fresh one still does not start a CLI every second */
const QUOTA_KEEP_MS = 60_000;
const QUOTA_FRESH_MS = 5_000;

export class HarnessRegistry {
  private readonly adapters: Map<HarnessId, HarnessAdapter>;
  /** Probe results with the UI language they were produced in: names, descriptions, hints and
   *  errors are localized, so a result from another language is stale. */
  private readonly statuses = new Map<HarnessId, { status: HarnessStatus; locale: string }>();
  private readonly probes = new Map<HarnessId, Promise<HarnessStatus>>();
  private readonly authChecks = new Map<string, Promise<HarnessAuthResult>>();
  private readonly quotas = new Map<string, { at: number; value: Promise<EngineQuota | undefined> }>();

  constructor(
    adapters?: HarnessAdapter[],
    managed?: (id: InstallableHarnessId) => ManagedHarness | undefined,
    private readonly onStatus?: (statuses: HarnessStatus[]) => void,
  ) {
    const available = adapters ?? [
      new AntigravityAdapter(() => managed?.('antigravity')),
      new CodexAdapter(() => managed?.('codex')),
      new ClaudeAdapter(() => managed?.('claude')),
      new DeepSeekAdapter(() => managed?.('deepseek')),
      new AcpAdapter('grok', () => managed?.('grok')),
      new WorkBuddyAdapter(() => managed?.('workbuddy')),
      new QoderAdapter(() => managed?.('qoder'), QODER_EDITIONS.qoder),
      new QoderAdapter(() => managed?.('qodercn'), QODER_EDITIONS.qodercn),
      new ZCodeAdapter(() => managed?.('zcode')),
      new AcpAdapter('kimi', () => managed?.('kimi')),
      new AcpAdapter('qwen', () => managed?.('qwen')),
      new CustomApiAdapter(),
    ];
    this.adapters = new Map(available.map(adapter => [adapter.id, adapter]));
  }

  get checking(): boolean {
    return this.probes.size > 0 || this.authChecks.size > 0;
  }

  listStatuses(): Promise<HarnessStatus[]> {
    return Promise.all([...this.adapters.values()].map(adapter => this.probe(adapter, false)));
  }

  getStatus(id: HarnessId): Promise<HarnessStatus> {
    return this.probe(this.getAdapter(id), false);
  }

  refresh(harnessId?: HarnessId): Promise<HarnessStatus[]> {
    if (harnessId) this.getAdapter(harnessId);
    return Promise.all([...this.adapters.values()].map(adapter => this.probe(adapter, !harnessId || harnessId === adapter.id)));
  }

  getAdapter(harnessId: HarnessId): HarnessAdapter {
    const adapter = this.adapters.get(harnessId);
    if (!adapter) throw new Error(`Unknown harness: ${harnessId}`);
    return adapter;
  }

  async requireAuthenticated(members: MemberConfig[], cwd: string): Promise<void> {
    const results = await Promise.all(members.map(async member => {
      const harnessId = member.harnessId;
      if (harnessId === 'custom-api') return;
      const adapter = this.getAdapter(harnessId);
      if (!adapter.checkAuth) return;

      const key = JSON.stringify([harnessId, cwd, adapter.authPerModel ? member.modelId : null]);
      let check = this.authChecks.get(key);
      if (!check) {
        const target = { modelId: member.modelId, effort: member.effort, cwd };
        const checkAuth = adapter.checkAuth.bind(adapter);
        check = Promise.resolve().then(() => checkAuth(target))
          .catch((error): HarnessAuthResult => ({ status: 'unverified', detail: error instanceof Error ? error.message : String(error) }))
          .finally(() => this.authChecks.delete(key));
        this.authChecks.set(key, check);
      }
      const result = await check;
      const { status, detail } = typeof result === 'string' ? { status: result, detail: undefined } : result;
      if (status === 'ready') return;
      logger.warn('auth', `${adapter.name} not ready for ${member.displayName} (${member.modelId || 'default model'}): ${status}`, detail);
      return { harnessId, harnessName: adapter.name, memberNames: [member.displayName], status, detail } satisfies HarnessAuthIssue;
    }));

    const issues: HarnessAuthIssue[] = [];
    for (const result of results) {
      if (!result) continue;
      const existing = issues.find(issue =>
        issue.harnessId === result.harnessId && issue.status === result.status && issue.detail === result.detail);
      if (existing) existing.memberNames.push(...result.memberNames);
      else issues.push(result);
    }
    if (issues.length) throw new HarnessAuthError(issues);
  }

  /**
   * What is left on an engine's account (or behind a custom API seat's key), or undefined where that cannot be told:
   * a failure to read it is logged, never shown. Reading starts the engine's CLI, so a reading is kept for a while.
   */
  quota(id: HarnessId, api?: CustomApiConfig, fresh = false): Promise<EngineQuota | undefined> {
    const key = id === 'custom-api' ? JSON.stringify([id, api?.baseUrl, api?.apiKey]) : id;
    const known = this.quotas.get(key);
    if (known && Date.now() - known.at < (fresh ? QUOTA_FRESH_MS : QUOTA_KEEP_MS)) return known.value;
    const adapter = this.getAdapter(id);
    const value = Promise.resolve().then(() => (id === 'custom-api' ? api && readCustomApiQuota(api) : adapter.readQuota?.()))
      .catch(error => {
        logger.info('quota', `${adapter.name} did not report what is left`, error instanceof Error ? error.message : String(error));
        return undefined;
      });
    this.quotas.set(key, { at: Date.now(), value });
    return value;
  }

  private async probe(adapter: HarnessAdapter, forceRefresh: boolean): Promise<HarnessStatus> {
    const { id, name, shortName } = adapter;
    const inflight = this.probes.get(id);
    if (inflight) {
      if (!forceRefresh) return inflight;
      await inflight;
      return this.probe(adapter, true);
    }
    const cached = this.statuses.get(id);
    if (!forceRefresh && cached && cached.locale === getLocale()) return cached.status;
    const locale = getLocale();
    const probe = Promise.resolve().then(() => adapter.probe({ forceRefresh })).catch((error): HarnessStatus => ({
      id, name, shortName, availability: 'error', models: [], error: String(error), checkedAt: Date.now(),
    })).then(status => {
      if (status.availability === 'error') logger.warn('engine', `${name} probe failed`, status.error);
      this.statuses.set(id, { status, locale });
      const known = [...this.adapters.keys()].flatMap(key => {
        const entry = this.statuses.get(key);
        return entry ? [entry.status] : [];
      });
      this.onStatus?.(known);
      return status;
    }).finally(() => this.probes.delete(id));
    this.probes.set(id, probe);
    return probe;
  }

  async disposeAll(): Promise<void> {
    await Promise.all([...this.adapters.values()].map(adapter => adapter.dispose?.()));
  }
}
