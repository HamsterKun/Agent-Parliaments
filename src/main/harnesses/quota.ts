import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { createInterface } from 'node:readline';
import type { EngineQuota, QuotaBalance, QuotaWindow } from '../../shared/quota';
import type { CustomApiConfig } from '../../shared/types';
import { asRecord, firstString, killHarnessTree, spawnHarness, type HarnessCommand } from './codex-adapter';
import { runOneShotTurn } from './oneshot-turn';

/** A turn refused because the account has nothing left, not because something went wrong: trying again is pointless */
export class QuotaError extends Error {
  constructor(message: string, readonly resetsAt?: number) {
    super(message);
    this.name = 'QuotaError';
  }
}

/**
 * How engines and services word it. Kept to phrases that mean an allowance is used up: "rate limited, slow down" is
 * not one of them, since that passes by itself.
 */
const USED_UP = new RegExp([
  String.raw`(?:hit|reached|exceeded|over) (?:your|the|its) (?:\w+[ -]){0,3}(?:usage|session|weekly|monthly|daily|hour|spend(?:ing)?) limit`,
  String.raw`(?:usage|session|weekly|monthly|daily|spend(?:ing)?) limit (?:has been |was |is )?(?:reached|exceeded|hit)`,
  String.raw`exceeded your current quota`,
  String.raw`(?:quota|credits?|balance|allowance) (?:has been |have been |was |is |are )?(?:\w+ )?(?:exceeded|exhausted|used up|depleted|insufficient)`,
  String.raw`insufficient[_ -](?:\w+[_ -])?(?:quota|balance|credits?|funds)`,
  String.raw`(?:out of|no (?:more |remaining )?|not enough) (?:\w+ )?(?:credits?|quota)`,
  String.raw`credit balance is too low`, String.raw`payment required`,
  String.raw`(?:usageLimitExceeded|SpendLimitExceeded|credits_required|quota_exceeded|QUOTA_EXHAUSTED)`,
  String.raw`(?:额度|配额|余额|积分|点数|用量)[^。，,.\n]{0,8}(?:用完|用尽|耗尽|不足|超限|已达上限|超出)`,
  String.raw`(?:欠费|余额不足)`,
].join('|'), 'i');

/** Whether a failed turn failed for want of quota, and when that ends if the engine said so */
export function quotaProblem(error: unknown): { resetsAt?: number } | undefined {
  if (error instanceof QuotaError) return { resetsAt: error.resetsAt };
  const text = error instanceof Error ? error.message : String(error);
  return USED_UP.test(text.slice(0, 4_000)) ? {} : undefined;
}

const READ_TIMEOUT = 25_000;

const finite = (value: unknown): number | undefined => {
  const number = typeof value === 'string' && value.trim() ? Number(value) : value;
  return typeof number === 'number' && Number.isFinite(number) ? number : undefined;
};

/** A moment as engines write it: an ISO date, or Unix seconds or milliseconds */
function moment(value: unknown): number | undefined {
  if (typeof value === 'string' && Number.isNaN(Number(value))) {
    const at = Date.parse(value);
    return Number.isNaN(at) ? undefined : at;
  }
  const number = finite(value);
  return number && number > 0 ? (number < 1e11 ? number * 1000 : number) : undefined;
}

const list = (value: unknown) => (Array.isArray(value) ? value.map(asRecord) : []);

/** Nothing to show is no quota: the UI then leaves it out altogether */
function quota(fields: Omit<EngineQuota, 'checkedAt'>): EngineQuota | undefined {
  return fields.windows.length || fields.balance?.length || fields.exhausted ? { checkedAt: Date.now(), ...fields } : undefined;
}

// ---------- Codex: `account/rateLimits/read` ----------

export function parseCodexQuota(response: unknown): EngineQuota | undefined {
  const result = asRecord(response);
  const main = asRecord(result.rateLimits);
  const byId = Object.values(asRecord(result.rateLimitsByLimitId)).map(asRecord);
  const windows = (byId.length ? byId : [main]).flatMap(snapshot => {
    // Separate meters (a preview model's, say) carry a name; the plan's own does not
    const scope = snapshot.limitId === main.limitId ? undefined : firstString(snapshot.limitName, snapshot.normalModelSlug, snapshot.limitId);
    return [snapshot.primary, snapshot.secondary].map(asRecord).flatMap((window): QuotaWindow[] => {
      const usedPercent = finite(window.usedPercent);
      return usedPercent === undefined ? [] : [{
        minutes: finite(window.windowDurationMins), usedPercent, resetsAt: moment(window.resetsAt), ...(scope ? { scope } : {}),
      }];
    });
  });
  const credits = asRecord(main.credits);
  const amount = credits.hasCredits === true && credits.unlimited !== true ? finite(credits.balance) : undefined;
  return quota({
    plan: firstString(main.planType), windows, ...(amount ? { balance: [{ amount, currency: 'credits' }] } : {}),
    ...(result.ordinaryUsageAllowed === false && !amount && credits.unlimited !== true ? { exhausted: true } : {}),
  });
}

// ---------- Claude Code: the structured copy of its `/usage` report ----------

/** The report as text, from releases that do not attach the structured copy: "Current week (all models): 13% used" */
function claudeQuotaFromText(text: string): EngineQuota | undefined {
  const windows = [...text.matchAll(/^\W*Current (session|week)(?: \(([^)\n]+)\))?:?\s*(\d+(?:\.\d+)?)% used/gim)].map(([, period, scope, used]): QuotaWindow => ({
    minutes: period.toLowerCase() === 'session' ? 300 : 10_080, usedPercent: Number(used),
    ...(scope && !/all models/i.test(scope) ? { scope } : {}),
  }));
  return quota({ windows });
}

export function parseClaudeQuota(lines: string[]): EngineQuota | undefined {
  const result = lines.find(line => /"type"\s*:\s*"result"/.test(line));
  for (const line of lines) {
    if (!line.includes('usage_report')) continue;
    let report: Record<string, unknown>;
    try {
      const message = asRecord(JSON.parse(line));
      report = asRecord(message.usage_report ?? asRecord(message.message).usage_report);
    } catch {
      continue;
    }
    const limits = asRecord(report.rate_limits);
    const windows = list(limits.limits).flatMap((limit): QuotaWindow[] => {
      const usedPercent = finite(limit.percent);
      if (usedPercent === undefined) return [];
      const kind = `${firstString(limit.group) ?? ''} ${firstString(limit.kind) ?? ''}`.toLowerCase();
      const minutes = /session|five|5.?h/.test(kind) ? 300 : /week|seven|7.?d/.test(kind) ? 10_080 : /month/.test(kind) ? 43_200 : undefined;
      const scope = asRecord(limit.scope);
      const name = firstString(asRecord(scope.model).display_name, asRecord(scope.surface).display_name);
      return [{ minutes, usedPercent, resetsAt: moment(limit.resets_at), ...(name ? { scope: name } : {}) }];
    });
    return quota({ windows });
  }
  try {
    return result ? claudeQuotaFromText(firstString(asRecord(JSON.parse(result)).result) ?? '') : undefined;
  } catch {
    return undefined;
  }
}

/** `claude -p "/usage"` asks for the account's limits without calling a model */
export async function readClaudeQuota(command: HarnessCommand): Promise<EngineQuota | undefined> {
  return parseClaudeQuota(await outputLines(command, [
    '-p', '/usage', '--output-format', 'stream-json', '--verbose', '--no-session-persistence',
  ]));
}

// ---------- Antigravity: `agy usage --json` ----------

export function parseAgyQuota(output: string): EngineQuota | undefined {
  let data: Record<string, unknown>;
  try {
    data = asRecord(asRecord(asRecord(JSON.parse(output)).command).data);
  } catch {
    return undefined;
  }
  const windows = list(data.groups).flatMap(group => list(group.buckets).flatMap((bucket): QuotaWindow[] => {
    const remaining = finite(bucket.remaining_fraction);
    if (remaining === undefined) return [];
    const length = /^(\d+)\s*h/i.exec(firstString(bucket.window) ?? '');
    const minutes = length ? Number(length[1]) * 60 : /week/i.test(String(bucket.window)) ? 10_080 : /month/i.test(String(bucket.window)) ? 43_200 : undefined;
    return [{ minutes, scope: firstString(group.name), usedPercent: (1 - remaining) * 100, resetsAt: moment(bucket.reset_time) }];
  }));
  return quota({ windows });
}

export async function readAgyQuota(command: HarnessCommand): Promise<EngineQuota | undefined> {
  return parseAgyQuota((await outputLines(command, ['usage', '--json'])).join('\n'));
}

// ---------- Grok Build: its `x.ai/billing` ACP extension ----------

export function parseGrokQuota(response: unknown): EngineQuota | undefined {
  const outer = asRecord(response);
  const result = outer.config === undefined && outer.result !== undefined ? asRecord(outer.result) : outer;
  const config = asRecord(result.config);
  // proto3 leaves zeros out: a zero amount arrives as {}
  const cents = (value: unknown) => (value && typeof value === 'object' ? finite(asRecord(value).val) ?? 0 : undefined);
  const period = asRecord(config.currentPeriod);
  const limit = cents(config.monthlyLimit);
  const usedPercent = finite(config.creditUsagePercent) ?? (limit ? ((cents(config.used) ?? 0) / limit) * 100 : undefined);
  const weekly = /WEEK/i.test(firstString(period.type) ?? '');
  const prepaid = cents(config.prepaidBalance);
  return quota({
    plan: firstString(result.subscription_tier),
    windows: usedPercent === undefined ? [] : [{
      minutes: weekly ? 10_080 : 43_200, usedPercent, resetsAt: moment(period.end ?? config.billingPeriodEnd),
    }],
    ...(prepaid ? { balance: [{ amount: prepaid / 100, currency: 'USD' }] } : {}),
  });
}

// ---------- Qoder: the control request its SDK's getUsageInfo() sends ----------

export function parseQoderQuota(response: unknown): EngineQuota | undefined {
  const usage = asRecord(asRecord(response).usage);
  const windows = [usage.userQuota, usage.addOnQuota, usage.orgResourcePackage].map(asRecord).flatMap((bucket, index): QuotaWindow[] => {
    const total = finite(bucket.total) ?? finite(bucket.cap);
    const used = finite(bucket.used);
    if (!total || used === undefined) return [];
    return [{
      ...(index === 0 ? { minutes: 43_200 } : { scope: index === 1 ? 'Add-on' : 'Organization' }),
      usedPercent: (used / total) * 100, resetsAt: moment(bucket.expiresAt) ?? (index === 0 ? moment(usage.expiresAt) : undefined),
    }];
  });
  return quota({ plan: firstString(usage.userType), windows, ...(usage.isQuotaExceeded === true ? { exhausted: true } : {}) });
}

export function readQoderQuota(command: HarnessCommand): Promise<EngineQuota | undefined> {
  return new Promise((resolve, reject) => {
    const child = spawnHarness(command, ['--print', '--output-format', 'stream-json', '--input-format', 'stream-json'], tmpdir());
    const finish = (outcome: EngineQuota | undefined | Error) => {
      clearTimeout(timer);
      child.stdin.end();
      void killHarnessTree(child);
      if (outcome instanceof Error) reject(outcome);
      else resolve(outcome);
    };
    const timer = setTimeout(() => finish(new Error('Qoder did not report its usage in time')), READ_TIMEOUT);
    const ask = (type: string) => {
      const id = randomUUID();
      child.stdin.write(`${JSON.stringify({ type: 'control_request', request_id: id, request: { type, subtype: type } })}\n`);
      return id;
    };
    let usage: string | undefined;
    const hello = ask('initialize');
    child.on('error', finish);
    child.stdin.on('error', () => { /* it may exit first: `close` reports that */ });
    child.stderr.resume();
    child.on('close', () => finish(undefined));
    createInterface({ input: child.stdout, crlfDelay: Infinity }).on('line', line => {
      let response: Record<string, unknown>;
      try {
        const message = asRecord(JSON.parse(line));
        if (message.type !== 'control_response') return;
        response = asRecord(message.response);
      } catch {
        return;
      }
      if (response.request_id === hello) usage = ask('get_usage_info');
      else if (usage && response.request_id === usage) finish(response.subtype === 'success' ? parseQoderQuota(response.response) : undefined);
    });
  });
}

// ---------- Custom API: services that document a balance endpoint ----------

type BalanceReader = (get: (url: string) => Promise<Record<string, unknown>>) => Promise<EngineQuota | undefined>;

/** Prepaid money: known, so shown even when it is zero */
const money = (balance: QuotaBalance[], exhausted = false) => quota({ windows: [], balance, ...(exhausted ? { exhausted } : {}) });

function moonshot(host: string, currency: string): BalanceReader {
  return async get => {
    const amount = finite(asRecord((await get(`https://${host}/v1/users/me/balance`)).data).available_balance);
    return amount === undefined ? undefined : money([{ amount, currency }], amount <= 0);
  };
}

const BALANCE_READERS: Record<string, BalanceReader> = {
  'api.deepseek.com': async get => {
    const result = await get('https://api.deepseek.com/user/balance');
    const balance = list(result.balance_infos).flatMap(info => {
      const amount = finite(info.total_balance);
      return amount === undefined ? [] : [{ amount, currency: firstString(info.currency) ?? 'CNY' }];
    });
    return balance.length ? money(balance, result.is_available === false) : undefined;
  },
  'openrouter.ai': async get => {
    // A key can have a limit of its own, below the account's credits
    const left = finite(asRecord((await get('https://openrouter.ai/api/v1/key')).data).limit_remaining);
    const credits = asRecord((await get('https://openrouter.ai/api/v1/credits').catch(() => ({} as Record<string, unknown>))).data);
    const total = finite(credits.total_credits);
    const account = total === undefined ? undefined : total - (finite(credits.total_usage) ?? 0);
    const known = [left, account].filter((amount): amount is number => amount !== undefined);
    return known.length ? money([{ amount: Math.min(...known), currency: 'USD' }], Math.min(...known) <= 0) : undefined;
  },
  'api.moonshot.cn': moonshot('api.moonshot.cn', 'CNY'),
  'api.moonshot.ai': moonshot('api.moonshot.ai', 'USD'),
};

/** The balance behind a custom API seat's key. Only the service the key belongs to is asked. */
export async function readCustomApiQuota(config: CustomApiConfig, request: typeof fetch = fetch): Promise<EngineQuota | undefined> {
  let url: URL;
  try {
    url = new URL(config.baseUrl.trim());
  } catch {
    return undefined;
  }
  const reader = url.protocol === 'https:' ? BALANCE_READERS[url.hostname.toLowerCase()] : undefined;
  const key = config.apiKey.trim();
  if (!reader || !key) return undefined;
  return reader(async target => {
    const response = await request(target, {
      headers: { Authorization: `Bearer ${key}`, Accept: 'application/json' }, redirect: 'error', signal: AbortSignal.timeout(READ_TIMEOUT),
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return asRecord(await response.json());
  });
}

/** Runs a CLI once and returns its lines of output; an older CLI without the command just yields nothing usable */
async function outputLines(command: HarnessCommand, args: string[]): Promise<string[]> {
  const lines: string[] = [];
  const outcome = await runOneShotTurn({
    command, args, cwd: tmpdir(), stdin: '', signal: AbortSignal.timeout(READ_TIMEOUT), onLine: line => lines.push(line),
  });
  if (outcome.aborted) throw new Error('The CLI did not report its usage in time');
  return lines;
}
