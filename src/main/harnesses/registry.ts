import type { HarnessId, HarnessStatus } from '../../shared/types';
import { getLocale } from '../../shared/i18n';
import { AntigravityAdapter } from './agy-adapter';
import { ClaudeAdapter } from './claude-adapter';
import { CodexAdapter } from './codex-adapter';
import { CustomApiAdapter } from './custom-api-adapter';
import { DeepSeekAdapter } from './deepseek-adapter';
import type { ManagedHarness } from './harness-distributions';
import type { InstallableHarnessId } from '../../shared/harness-install';
import type { HarnessAdapter } from './types';
import { WorkBuddyAdapter } from './workbuddy-adapter';

export class HarnessRegistry {
  private readonly adapters: Map<HarnessId, HarnessAdapter>;
  /** Probe results with the UI language they were produced in: names, descriptions, hints and
   *  errors are localized, so a result from another language is stale. */
  private readonly statuses = new Map<HarnessId, { status: HarnessStatus; locale: string }>();
  private readonly probes = new Map<HarnessId, Promise<HarnessStatus>>();

  constructor(adapters?: HarnessAdapter[], managed?: (id: InstallableHarnessId) => ManagedHarness | undefined) {
    const available = adapters ?? [
      new AntigravityAdapter(() => managed?.('antigravity')),
      new CodexAdapter(() => managed?.('codex')),
      new ClaudeAdapter(() => managed?.('claude')),
      new DeepSeekAdapter(() => managed?.('deepseek')),
      new WorkBuddyAdapter(() => managed?.('workbuddy')),
      new CustomApiAdapter(),
    ];
    this.adapters = new Map(available.map(adapter => [adapter.id, adapter]));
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
      this.statuses.set(id, { status, locale });
      return status;
    }).finally(() => this.probes.delete(id));
    this.probes.set(id, probe);
    return probe;
  }

  async disposeAll(): Promise<void> {
    await Promise.all([...this.adapters.values()].map(adapter => adapter.dispose?.()));
  }
}
