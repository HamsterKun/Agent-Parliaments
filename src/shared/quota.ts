/** One limit of a plan: how much of it is used and when it starts over */
export interface QuotaWindow {
  /** Its length: 300 for five hours, 10080 for a week. Absent when the engine does not say. */
  minutes?: number;
  /** What it covers, when it is not everything: a model or a family of models */
  scope?: string;
  /** 0 to 100 */
  usedPercent: number;
  resetsAt?: number;
}

export interface QuotaBalance {
  amount: number;
  /** ISO code, or `credits` for an engine's own unit */
  currency: string;
}

/** What is left on the account an engine is signed in to, as far as the engine itself reports it */
export interface EngineQuota {
  checkedAt: number;
  plan?: string;
  windows: QuotaWindow[];
  /** Prepaid money or credits left */
  balance?: QuotaBalance[];
  /** The engine says outright that nothing more can be used now */
  exhausted?: boolean;
}

export const remainingPercent = (window: QuotaWindow) => Math.max(0, Math.min(100, 100 - window.usedPercent));

/** Words that say nothing about which models a scope means */
const FILLER = new Set(['and', 'model', 'models', 'the', 'all', 'limit', 'usage']);

/** Whether a limit counts for this model. A scope names it loosely: "Claude and GPT models", "Opus". */
function covers(scope: string | undefined, modelId: string): boolean {
  if (!scope) return true;
  const model = modelId.toLowerCase();
  return scope.toLowerCase().split(/[^a-z0-9]+/).some(word => word.length > 2 && !FILLER.has(word) && model.includes(word));
}

/** The limits that count for a model (every limit when no model is given) */
export function windowsFor(quota: EngineQuota, modelId?: string): QuotaWindow[] {
  return modelId === undefined ? quota.windows : quota.windows.filter(window => covers(window.scope, modelId));
}

/** The limit that will stop a model first: the one with the least left */
export function tightestWindow(quota: EngineQuota, modelId?: string): QuotaWindow | undefined {
  return windowsFor(quota, modelId).reduce<QuotaWindow | undefined>(
    (least, window) => (!least || remainingPercent(window) < remainingPercent(least) ? window : least), undefined);
}

/** When a model whose limits are used up can be used again: once the last of the full ones has started over */
export function availableAgainAt(quota: EngineQuota, modelId?: string): number | undefined {
  const full = windowsFor(quota, modelId).filter(window => remainingPercent(window) < 1).map(window => window.resetsAt);
  return full.length && full.every((at): at is number => at !== undefined) ? Math.max(...full as number[]) : undefined;
}

export type QuotaLevel = 'ok' | 'low' | 'out';

export function percentLevel(remaining: number): QuotaLevel {
  return remaining < 1 ? 'out' : remaining <= 20 ? 'low' : 'ok';
}
