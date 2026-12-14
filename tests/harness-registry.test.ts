import { expect, it, vi } from 'vitest';
import { HarnessRegistry } from '../src/main/harnesses/registry';
import type { HarnessAdapter } from '../src/main/harnesses/types';
import type { HarnessId, HarnessStatus } from '../src/shared/types';

function status(id: HarnessId): HarnessStatus {
  return { id, name: id, shortName: id, availability: 'ready', models: [], checkedAt: Date.now() };
}

it('publishes completed probes while slower engines are still pending, including on refresh', async () => {
  let finishSlow!: (result: HarnessStatus) => void;
  const slow: HarnessAdapter = {
    ...status('antigravity'), createSession: vi.fn(),
    probe: () => new Promise(resolve => { finishSlow = resolve; }),
  };
  const fast: HarnessAdapter = {
    ...status('qwen'), createSession: vi.fn(),
    probe: async () => status('qwen'),
  };
  const report = vi.fn();
  const registry = new HarnessRegistry([slow, fast], undefined, report);

  const initial = registry.listStatuses();
  await vi.waitFor(() => expect(report).toHaveBeenCalledWith([expect.objectContaining({ id: 'qwen' })]));
  expect(registry.checking).toBe(true);
  finishSlow(status('antigravity'));
  expect((await initial).map(item => item.id)).toEqual(['antigravity', 'qwen']);

  report.mockClear();
  const refresh = registry.refresh();
  await vi.waitFor(() => expect(report).toHaveBeenCalledTimes(1));
  expect(registry.checking).toBe(true);
  expect(report.mock.lastCall?.[0].map((item: HarnessStatus) => item.id)).toEqual(['antigravity', 'qwen']);
  finishSlow(status('antigravity'));
  await refresh;
  expect(report).toHaveBeenCalledTimes(2);
});
