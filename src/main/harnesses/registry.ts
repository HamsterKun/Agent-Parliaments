import type { HarnessId, HarnessStatus } from '../../shared/types';
import { AntigravityAdapter } from './agy-adapter';
import { ClaudeAdapter } from './claude-adapter';
import { CodexAdapter } from './codex-adapter';
import { CustomApiAdapter } from './custom-api-adapter';
import { DeepSeekAdapter } from './deepseek-adapter';
import type { HarnessAdapter } from './types';

export class HarnessRegistry {
  private readonly adapters: Map<HarnessId, HarnessAdapter>;
  private readonly statuses = new Map<HarnessId, HarnessStatus>();
  private readonly probes = new Map<HarnessId, Promise<HarnessStatus>>();

  constructor(adapters: HarnessAdapter[] = [
    new AntigravityAdapter(),
    new CodexAdapter(),
    new ClaudeAdapter(),
    new DeepSeekAdapter(),
    new CustomApiAdapter(),
  ]) {
    this.adapters = new Map(adapters.map(adapter => [adapter.id, adapter]));
  }

  listStatuses(): Promise<HarnessStatus[]> {
    return Promise.all([...this.adapters.values()].map(adapter => this.probe(adapter, false)));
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
    if (inflight) return inflight;
    const cached = this.statuses.get(id);
    if (!forceRefresh && cached) return cached;
    const probe = Promise.resolve().then(() => adapter.probe({ forceRefresh })).catch((error): HarnessStatus => ({
      id, name, shortName, availability: 'error', models: [], error: String(error), checkedAt: Date.now(),
    })).then(status => {
      this.statuses.set(id, status);
      return status;
    }).finally(() => this.probes.delete(id));
    this.probes.set(id, probe);
    return probe;
  }

  async disposeAll(): Promise<void> {
    await Promise.all([...this.adapters.values()].map(adapter => adapter.dispose?.()));
  }
}
