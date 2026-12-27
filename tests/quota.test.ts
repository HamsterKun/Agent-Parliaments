import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  parseAgyQuota, parseClaudeQuota, parseCodexQuota, parseGrokQuota, parseQoderQuota, QuotaError, quotaProblem, readCustomApiQuota,
} from '../src/main/harnesses/quota';
import { HarnessRegistry } from '../src/main/harnesses/registry';
import type { HarnessAdapter } from '../src/main/harnesses/types';
import { ParliamentOrchestrator } from '../src/main/orchestrator/engine';
import { ParliamentStore } from '../src/main/storage/store';
import { availableAgainAt, percentLevel, tightestWindow, type EngineQuota } from '../src/shared/quota';
import type { HarnessId, ParliamentSession } from '../src/shared/types';

describe('telling used-up quota from other failures', () => {
  it.each([
    "You've hit your usage limit. Upgrade to Pro or try again at 3:05 PM.",
    "You've hit your session limit · resets 3:45pm", 'Claude weekly limit reached', "You've reached your 5-hour usage limit",
    'You exceeded your current quota, please check your plan and billing details.', 'HTTP 402: Insufficient Balance',
    'Your credit balance is too low to access the API', 'insufficient_quota', 'Quota exceeded for this account',
    'Individual quota reached: your quota has been exhausted', 'You are out of credits', '本周额度已用完', '账户余额不足，请充值', 'Credits 不足：积分不足',
  ])('%s', text => expect(quotaProblem(new Error(text))).toEqual({}));

  it.each([
    'HTTP 429: Rate limit reached for requests, try again in 20s', 'Overloaded', 'connect ECONNREFUSED 127.0.0.1', 'Not logged in. Please run /login',
    'The context window limit was exceeded', 'File size limit exceeded', 'Turn timed out',
  ])('not %s', text => expect(quotaProblem(new Error(text))).toBeUndefined());

  it('keeps the time an engine gives', () => expect(quotaProblem(new QuotaError('x', 5))).toEqual({ resetsAt: 5 }));
});

describe('reading quotas', () => {
  it('Codex: both windows, separate meters, credits', () => {
    const snapshot = { limitId: 'codex', limitName: null, primary: { usedPercent: 24, windowDurationMins: 300, resetsAt: 1798402976 },
      secondary: { usedPercent: 13, windowDurationMins: 10080, resetsAt: 1798959897 }, credits: { hasCredits: true, unlimited: false, balance: '120' }, planType: 'plus' };
    const spark = { limitId: 'spark', limitName: 'GPT Spark', primary: { usedPercent: 90, windowDurationMins: 300, resetsAt: null }, secondary: null };
    expect(parseCodexQuota({ ordinaryUsageAllowed: true, rateLimits: snapshot, rateLimitsByLimitId: { codex: snapshot, spark } })).toMatchObject({
      plan: 'plus', balance: [{ amount: 120, currency: 'credits' }],
      windows: [{ minutes: 300, usedPercent: 24, resetsAt: 1798402976000 }, { minutes: 10080, usedPercent: 13 }, { scope: 'GPT Spark', usedPercent: 90 }],
    });
    expect(parseCodexQuota({ ordinaryUsageAllowed: false, rateLimits: { ...snapshot, credits: null } })).toMatchObject({ exhausted: true });
    expect(parseCodexQuota({ rateLimits: { primary: null, secondary: null } })).toBeUndefined();
  });

  it('Claude Code: the structured report, or its text in older releases', () => {
    const report = { rate_limits: { limits: [
      { kind: 'session', group: 'session', percent: 40, resets_at: '2026-12-28T10:00:00Z' },
      { kind: 'weekly_scoped', group: 'weekly', percent: 100, resets_at: '2026-12-30T10:00:00Z', scope: { model: { display_name: 'Opus' } } },
    ] } };
    const quota = parseClaudeQuota(['{"type":"system"}', JSON.stringify({ type: 'assistant', message: { content: [] }, usage_report: report })])!;
    expect(quota.windows).toEqual([
      { minutes: 300, usedPercent: 40, resetsAt: Date.parse('2026-12-28T10:00:00Z') },
      { minutes: 10080, usedPercent: 100, resetsAt: Date.parse('2026-12-30T10:00:00Z'), scope: 'Opus' },
    ]);
    const text = 'Current session: 5% used · resets 3pm\nCurrent week (all models): 13% used\nCurrent week (Opus): 20% used';
    expect(parseClaudeQuota([JSON.stringify({ type: 'result', result: text })])!.windows).toEqual([
      { minutes: 300, usedPercent: 5 }, { minutes: 10080, usedPercent: 13 }, { minutes: 10080, usedPercent: 20, scope: 'Opus' },
    ]);
    // Signed out, or on an API key: only the session's own cost
    expect(parseClaudeQuota([JSON.stringify({ type: 'result', result: 'Estimated cost: $0.0000' })])).toBeUndefined();
  });

  it('Antigravity, Grok and Qoder', () => {
    expect(parseAgyQuota(JSON.stringify({ command: { data: { groups: [{ name: 'Gemini Models', buckets: [
      { window: 'weekly', remaining_fraction: 0.75, reset_time: '2026-12-28T02:24:14Z' }, { window: '5h', remaining_fraction: 0.5 },
    ] }] } } }))!.windows).toEqual([
      { minutes: 10080, scope: 'Gemini Models', usedPercent: 25, resetsAt: Date.parse('2026-12-28T02:24:14Z') },
      { minutes: 300, scope: 'Gemini Models', usedPercent: 50, resetsAt: undefined },
    ]);
    expect(parseAgyQuota('unknown command "usage"')).toBeUndefined();
    expect(parseGrokQuota({ config: { creditUsagePercent: 62.5, currentPeriod: { type: 'USAGE_PERIOD_TYPE_WEEKLY', end: '2027-01-01T00:00:00Z' },
      prepaidBalance: { val: 1250 } }, subscription_tier: 'SuperGrok' })).toMatchObject({
      plan: 'SuperGrok', windows: [{ minutes: 10080, usedPercent: 62.5, resetsAt: Date.parse('2027-01-01T00:00:00Z') }], balance: [{ amount: 12.5, currency: 'USD' }],
    });
    // Older servers: cents used of a monthly limit, zero left out
    expect(parseGrokQuota({ config: { monthlyLimit: { val: 2000 }, used: {} } })).toMatchObject({ windows: [{ minutes: 43200, usedPercent: 0 }] });
    expect(parseGrokQuota({ config: null })).toBeUndefined();
    expect(parseQoderQuota({ usage: { userType: 'Pro', userQuota: { total: 1000, used: 900 }, isQuotaExceeded: false } })).toMatchObject({
      plan: 'Pro', windows: [{ usedPercent: 90 }],
    });
    expect(parseQoderQuota({ usage: null, session: {} })).toBeUndefined();
  });

  it('custom API keys: only at services that document a balance, and only that service gets the key', async () => {
    const asked: string[] = [];
    const answer = (body: unknown) => (async (url: string, init: RequestInit) => {
      asked.push(`${url} ${(init.headers as Record<string, string>).Authorization}`);
      return new Response(JSON.stringify(body));
    }) as unknown as typeof fetch;
    await expect(readCustomApiQuota({ baseUrl: 'https://api.deepseek.com/v1', apiKey: 'k1' }, answer({
      is_available: true, balance_infos: [{ currency: 'CNY', total_balance: '12.30' }],
    }))).resolves.toMatchObject({ balance: [{ amount: 12.3, currency: 'CNY' }] });
    await expect(readCustomApiQuota({ baseUrl: 'https://api.moonshot.cn/v1', apiKey: 'k2' }, answer({ data: { available_balance: 0 } })))
      .resolves.toMatchObject({ balance: [{ amount: 0, currency: 'CNY' }], exhausted: true });
    expect(asked).toEqual(['https://api.deepseek.com/user/balance Bearer k1', 'https://api.moonshot.cn/v1/users/me/balance Bearer k2']);
    asked.length = 0;
    for (const baseUrl of ['https://example.com/v1', 'http://api.deepseek.com', 'https://api.deepseek.com.evil.test', 'not a url']) {
      await expect(readCustomApiQuota({ baseUrl, apiKey: 'k' }, answer({}))).resolves.toBeUndefined();
    }
    await expect(readCustomApiQuota({ baseUrl: 'https://api.deepseek.com', apiKey: '' }, answer({}))).resolves.toBeUndefined();
    expect(asked).toEqual([]);
  });

  it('picks the limit that stops a model first, and when it is usable again', () => {
    const quota: EngineQuota = { checkedAt: 0, windows: [
      { minutes: 300, usedPercent: 40, resetsAt: 10 }, { minutes: 10080, usedPercent: 100, resetsAt: 50, scope: 'Opus' },
      { minutes: 300, usedPercent: 99.5, resetsAt: 20, scope: 'Claude and GPT models' },
    ] };
    expect(tightestWindow(quota, 'sonnet')).toMatchObject({ usedPercent: 40 });
    expect(tightestWindow(quota, 'opus')).toMatchObject({ usedPercent: 100 });
    expect(availableAgainAt(quota, 'opus')).toBe(50);
    expect(availableAgainAt(quota, 'gpt-oss')).toBe(20);
    expect(availableAgainAt(quota, 'sonnet')).toBeUndefined();
    expect([percentLevel(0.4), percentLevel(20), percentLevel(21)]).toEqual(['out', 'low', 'ok']);
  });
});

describe('running out in the middle', () => {
  let root: string;
  beforeEach(() => { root = mkdtempSync(path.join(tmpdir(), 'parliament-quota-')); });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  const member = (displayName: string, harnessId: HarnessId = 'claude') =>
    ({ displayName, harnessId, modelId: 'm', effort: 'low', role: '成员', isModerator: false, sandbox: 'read-only' }) as const;
  const engine = (id: HarnessId, reply: (name: string, prompt: string) => string, quota?: EngineQuota) => {
    const calls: string[] = [];
    const adapter: HarnessAdapter = {
      id, name: `Engine ${id}`, shortName: id,
      probe: async () => ({ id, name: id, shortName: id, availability: 'ready', models: [], checkedAt: 0 }),
      ...(quota ? { readQuota: async () => quota } : {}),
      createSession: async config => ({
        harnessId: id, modelId: config.modelId, effort: config.effort,
        sendTurn: async prompt => { calls.push(config.memberName); return { text: reply(config.memberName, prompt), thinking: '', toolEvents: [] }; },
        interrupt: async () => {}, dispose: async () => {},
      }),
    };
    return { adapter, calls };
  };
  const setup = (...adapters: HarnessAdapter[]) => {
    const notify = vi.fn();
    const parliament = new ParliamentOrchestrator(new HarnessRegistry(adapters), new ParliamentStore(root), () => {}, root, undefined, notify);
    const until = (id: string, phase: ParliamentSession['phase']) => vi.waitFor(() => {
      const session = parliament.getSession(id)!;
      expect(session.phase).toBe(phase);
      return session;
    }, { timeout: 8_000 });
    return { parliament, notify, until };
  };
  const control = '```parliament_control\n{"action":"CALL_VOTE","summary":"ok","deliverableMarkdown":"# 方案"}\n```';
  const vote = '```parliament_vote\n{"verdict":"approve","summary":"ok","blockingObjections":[]}\n```';
  const answer = (prompt: string) => (/task: (vote)/.test(prompt) ? vote : /task: (moderate|finalize)/.test(prompt) ? control : '意见');

  it('pauses a council once, says until when, and picks the same step up again on another engine', async () => {
    const resetsAt = Date.now() + 3_600_000;
    const claude = engine('claude', (name, prompt) => {
      if (name === '乙') throw new Error("You've hit your session limit");
      return answer(prompt);
    }, { checkedAt: 1, windows: [{ minutes: 300, usedPercent: 100, resetsAt }] });
    const codex = engine('codex', (_name, prompt) => answer(prompt));
    const { parliament, notify, until } = setup(claude.adapter, codex.adapter);
    const { id } = await parliament.createSession({ title: 't', topic: 'x', members: [member('主持'), member('甲'), member('乙')], autoStart: true, maxRounds: 5 });
    const paused = await until(id, 'paused');
    await vi.waitFor(() => expect(notify).toHaveBeenCalledTimes(1));
    const waiting = parliament.getSession(id)!;
    expect(waiting.messages.find(m => m.senderName === '乙')).toMatchObject({ quota: { resetsAt } });
    const notice = waiting.messages.at(-1)!;
    expect(notice).toMatchObject({ senderType: 'system', attention: true });
    expect(notice.content).toMatch(/乙（Engine claude）的额度用完了.*恢复/);
    // Nobody is called again while it waits
    await new Promise(resolve => setTimeout(resolve, 60));
    expect(claude.calls.filter(name => name === '乙')).toHaveLength(1);
    expect(claude.calls).not.toContain('主持');

    await parliament.updateSession(id, { members: paused.members.map(m => (m.displayName === '乙' ? { ...m, harnessId: 'codex' } : m)) });
    await parliament.resumeSession(id);
    const done = await until(id, 'completed');
    expect(done.stopReason).toBe('consensus');
    expect(codex.calls[0]).toBe('乙');
    expect(done.messages.filter(m => m.senderName === '乙' && m.phase === 'blind_draft').map(m => Boolean(m.error))).toEqual([true, false]);
  });

  it('shares one pause between members who run out side by side, and can be stopped from it', async () => {
    const { adapter, calls } = engine('claude', () => { throw new Error('usage limit reached'); });
    const { parliament, notify, until } = setup(adapter);
    const { id } = await parliament.createSession({ title: 't', topic: 'x', members: [member('主持'), member('甲'), member('乙')], autoStart: true });
    await until(id, 'paused');
    await vi.waitFor(() => expect(notify).toHaveBeenCalledTimes(2));
    expect(calls.sort()).toEqual(['乙', '甲']);
    await parliament.resumeSession(id);
    await vi.waitFor(() => expect(notify).toHaveBeenCalledTimes(4));
    expect(calls).toHaveLength(4);
    await parliament.stopSession(id);
    expect(parliament.getSession(id)!.phase).toBe('stopped');
  });

  it('goes on without a seat that is removed while it waits', async () => {
    const { adapter } = engine('claude', (name, prompt) => { if (name === '乙') throw new Error('insufficient_quota'); return answer(prompt); });
    const { parliament, notify, until } = setup(adapter);
    const { id } = await parliament.createSession({ title: 't', topic: 'x', members: [member('主持'), member('甲'), member('乙')], autoStart: true });
    const { members } = await until(id, 'paused');
    await vi.waitFor(() => expect(notify).toHaveBeenCalled());
    await parliament.updateSession(id, { members: members.filter(m => m.displayName !== '乙') });
    await parliament.resumeSession(id);
    expect((await until(id, 'completed')).stopReason).toBe('consensus');
  });

  it('also pauses for a member who fails again and again for another reason, but not for a single slip', async () => {
    let failing = true;
    const { adapter, calls } = engine('claude', (name, prompt) => {
      if (name === '乙' && failing) throw new Error('socket hang up');
      return /task: moderate/.test(prompt) ? control.replace('CALL_VOTE', 'CONTINUE') : answer(prompt);
    });
    const { parliament, notify, until } = setup(adapter);
    const { id } = await parliament.createSession({ title: 't', topic: 'x', members: [member('主持'), member('甲'), member('乙')], autoStart: true, maxRounds: 6 });
    await until(id, 'paused');
    await vi.waitFor(() => expect(notify).toHaveBeenCalledTimes(1));
    expect(calls.filter(name => name === '乙')).toHaveLength(3);
    expect(parliament.getSession(id)!.messages.at(-1)!.content).toContain('socket hang up');
    failing = false;
    await parliament.resumeSession(id);
    await until(id, 'completed');
  });

  it('keeps a group going: the others are told not to call the member, until the user does', async () => {
    let empty = true;
    const { adapter, calls } = engine('claude', name => {
      if (name === '乙') { if (empty) throw new Error("You've hit your weekly limit"); return '我回来了'; }
      return '@乙 你来';
    });
    const prompts: string[] = [];
    const { createSession } = adapter;
    adapter.createSession = async config => {
      const session = await createSession(config);
      return { ...session, sendTurn: async (prompt, ...rest) => { prompts.push(prompt); return session.sendTurn(prompt, ...rest); } };
    };
    const { parliament, notify, until } = setup(adapter);
    const { id } = await parliament.createSession({ kind: 'group', title: 't', members: [member('甲'), member('乙')] });
    const ask = async (message: string) => { await parliament.dispatchPrompt(id, { message }); return until(id, 'idle'); };
    const first = await ask('开始');
    expect(first.messages.at(-1)).toMatchObject({ attention: true });
    expect(notify).toHaveBeenCalledTimes(1);
    await ask('继续');
    expect(calls).toEqual(['甲', '乙', '甲']);
    expect(prompts.at(-1)).toContain('out of quota: cannot answer for now');
    empty = false;
    expect((await ask('@乙 在吗')).messages.at(-1)).toMatchObject({ content: '我回来了' });
  });

  it('reads an engine’s quota at most once a minute, and shows nothing where it cannot', async () => {
    const readQuota = vi.fn(async () => { throw new Error('old CLI'); });
    const registry = new HarnessRegistry([{ ...engine('codex', () => '').adapter, readQuota }, engine('claude', () => '').adapter]);
    await expect(Promise.all([registry.quota('codex'), registry.quota('codex'), registry.quota('claude')])).resolves.toEqual([undefined, undefined, undefined]);
    expect(readQuota).toHaveBeenCalledTimes(1);
  });
});
