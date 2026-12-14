import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getLocale, setLocale } from '../src/shared/i18n';
import { CONTROL_BLOCK_FENCE, VOTE_BLOCK_FENCE, type ModeratorAction } from '../src/shared/protocol';
import type { CreateParliamentInput, ParliamentSession, ParliamentStreamEvent, ToolActivity } from '../src/shared/types';
import { HarnessRegistry } from '../src/main/harnesses/registry';
import type { HarnessAdapter, HarnessSessionConfig, TurnCallbacks, TurnResult } from '../src/main/harnesses/types';
import { ParliamentOrchestrator } from '../src/main/orchestrator/engine';
import { hasCompleteProtocolBlock, parseMemberVote, parseModeratorDecision } from '../src/main/orchestrator/parser';
import { ParliamentStore } from '../src/main/storage/store';

function createStreamingTestAdapter(): HarnessAdapter {
  const models = [
    { id: 'sim-pro', displayName: 'Sim Pro', efforts: ['low', 'medium', 'high'] as const, defaultEffort: 'medium' as const },
    { id: 'sim-fast', displayName: 'Sim Fast', efforts: ['low', 'medium', 'high'] as const, defaultEffort: 'low' as const },
  ].map(m => ({ ...m, efforts: [...m.efforts] }));

  function reply(prompt: string): string {
    const kind = /^Parliament task: (\w+)/.exec(prompt)?.[1];
    const round = Number(/^Round: (\d+)/m.exec(prompt)?.[1] ?? '1');
    const topic = /# Topic\n([\s\S]*?)\n\n# Acceptance criteria/.exec(prompt)?.[1] ?? prompt;
    const candidate = /# Current deliverable\n([\s\S]*?)\n\n(?:# Prior member feedback|All voting members approved)/.exec(prompt)?.[1];
    const deliverableMarkdown = `# 议会交付方案\n\n## 目标\n${topic}\n\n## 风险与回退\n验收失败时回退。`;
    if (kind === 'vote' || kind === 'blind_draft') {
      const approve = kind === 'vote' && round > 1;
      const summary = approve ? '方案完整。' : '补充回退步骤。';
      return `${summary}\n\n\`\`\`${VOTE_BLOCK_FENCE}\n${JSON.stringify({
        verdict: approve ? 'approve' : 'request_changes', summary, blockingObjections: approve ? [] : [summary],
      })}\n\`\`\``;
    }
    if (kind === 'critique') return '补充失败恢复步骤。';
    if (kind === 'moderate' || kind === 'finalize') {
      const action = kind === 'finalize' ? 'FINALIZE' : round === 1 ? 'CONTINUE' : 'CALL_VOTE';
      const summary = action === 'FINALIZE' ? '全员通过。' : '合并修订。';
      return `${summary}\n\n\`\`\`${CONTROL_BLOCK_FENCE}\n${JSON.stringify({
        action, summary, deliverableMarkdown: kind === 'finalize' ? candidate ?? deliverableMarkdown
          : round === 1 ? `# 初稿\n\n${topic}` : deliverableMarkdown,
        finalReason: action === 'FINALIZE' ? summary : undefined,
      })}\n\`\`\``;
    }
    return deliverableMarkdown;
  }

  return {
    id: 'codex',
    name: 'Test Streaming Adapter',
    shortName: 'Test',
    async probe() {
      return { id: 'codex', name: 'Test Streaming Adapter', shortName: 'Test', availability: 'ready', models, checkedAt: Date.now() };
    },
    async createSession(config) {
      return {
        harnessId: 'codex',
        modelId: config.modelId,
        effort: config.effort,
        async sendTurn(prompt: string, callbacks: TurnCallbacks = {}, signal?: AbortSignal): Promise<TurnResult> {
          const result: TurnResult = { text: '', thinking: '', toolEvents: [] };
          if (signal?.aborted) return { ...result, aborted: true };
          for (const part of ['读取议题。', '检查条件。']) {
            await delay(1);
            result.thinking += part;
            callbacks.onThinking?.(part);
          }
          const activity: ToolActivity = { id: randomUUID(), kind: 'plan', text: '比对方案', timestamp: Date.now() };
          result.toolEvents.push(activity);
          callbacks.onToolActivity?.(activity);
          for (const part of reply(prompt).match(/[\s\S]{1,16}/gu) ?? []) {
            await delay(1);
            result.text += part;
            callbacks.onDelta?.(part);
          }
          return result;
        },
        interrupt: async () => {},
        dispose: async () => {},
      };
    },
  };
}

function control(action: ModeratorAction, fields: Record<string, unknown> = {}) {
  return `\`\`\`parliament_control\n${JSON.stringify({ action, summary: 'Moderator decision', ...fields })}\n\`\`\``;
}

function vote(verdict = 'approve', blockingObjections: string[] = []) {
  return `\`\`\`parliament_vote\n${JSON.stringify({ verdict, summary: 'Reviewed the draft', blockingObjections })}\n\`\`\``;
}

const member = {
  harnessId: 'codex', modelId: 'sim-fast', effort: 'low', role: 'reviewer', isModerator: false, sandbox: 'read-only',
} as const;
const input: CreateParliamentInput = {
  title: 'A test parliament', topic: 'Document the release steps.', acceptanceCriteria: 'Include a rollback procedure.',
  members: [
    { ...member, displayName: 'Chair' }, { ...member, displayName: 'Reviewer A' }, { ...member, displayName: 'Reviewer B' },
  ], moderatorIndex: 0,
};

function scripted(reply: (config: HarnessSessionConfig, prompt: string, signal?: AbortSignal) => string | Promise<string>) {
  const calls: { member: string; prompt: string; signal?: AbortSignal }[] = [];
  const dispose = vi.fn(async () => {});
  const adapter: HarnessAdapter = {
    id: 'codex', name: 'Scripted', shortName: 'Scripted', probe: () => createStreamingTestAdapter().probe(),
    async createSession(config) {
      return {
        harnessId: 'codex', modelId: config.modelId, effort: config.effort,
        async sendTurn(prompt: string, callbacks?: TurnCallbacks, signal?: AbortSignal) {
          calls.push({ member: config.memberName, prompt, signal });
          const text = await reply(config, prompt, signal);
          callbacks?.onDelta?.(text);
          return { text, thinking: '', toolEvents: [] };
        },
        interrupt: async () => {}, dispose,
      };
    },
  };
  return { adapter, calls, dispose };
}

function task(prompt: string): string | undefined { return /^Parliament task: (\w+)/.exec(prompt)?.[1]; }

describe('parliament response parser', () => {
  it('handles CRLF, longer fences, malformed payloads and naked final JSON', () => {
    expect(parseModeratorDecision('note\r\n~~~~parliament_control\r\n{"action":"CALL_VOTE","summary":"Ready"}\r\n~~~~'))
      .toMatchObject({ action: 'CALL_VOTE', nextSpeakers: [] });
    expect(parseModeratorDecision('Here is my decision.\n\n{"action":"ASK_USER","summary":"Clarify","questionForUser":"Which region?"}'))
      .toMatchObject({ action: 'ASK_USER', questionForUser: 'Which region?' });
    expect(parseModeratorDecision('Good proposal.')).toBeNull();
    expect(parseModeratorDecision(control('CONTINUE', { nextSpeakers: [null] }))).toBeNull();
    expect(parseModeratorDecision('````markdown\n' + control('FINALIZE') + '\n````')).toBeNull();
    expect(parseMemberVote('{"verdict":"approve","summary":"Reviewed"}')).toMatchObject({ verdict: 'approve', blockingObjections: [] });
    // Still streaming, the block does not count until it is closed; once the reply has ended, a complete one does
    const unclosed = '```parliament_vote\n{"verdict":"approve","summary":"missing close"}';
    expect(parseMemberVote(unclosed, true)).toBeNull();
    expect(hasCompleteProtocolBlock(unclosed)).toBe(false);
    expect(parseMemberVote(unclosed)).toMatchObject({ verdict: 'approve' });
    expect(parseMemberVote('```parliament_vote\n{"verdict":"approve","summ')).toBeNull();
    expect(parseMemberVote(vote('yes'))).toBeNull();
  });
});

describe('HarnessRegistry', () => {
  it('probes in registration order, caches status and refreshes only the requested harness', async () => {
    const primary = createStreamingTestAdapter();
    const primaryProbe = vi.spyOn(primary, 'probe');
    const otherProbe = vi.fn(async () => ({ ...(await createStreamingTestAdapter().probe()), id: 'claude' as const }));
    const other: HarnessAdapter = {
      id: 'claude', name: 'Claude', shortName: 'Claude', probe: otherProbe,
      createSession: () => Promise.reject(new Error('preview only')),
    };
    const registry = new HarnessRegistry([other, primary]);
    expect((await registry.listStatuses()).map(status => status.id)).toEqual(['claude', 'codex']);
    await registry.listStatuses();
    expect(otherProbe).toHaveBeenCalledTimes(1);
    expect(primaryProbe).toHaveBeenCalledTimes(1);
    await registry.refresh('codex');
    expect(primaryProbe).toHaveBeenLastCalledWith({ forceRefresh: true });
    expect(otherProbe).toHaveBeenCalledTimes(1);
    expect(registry.getAdapter('codex')).toBe(primary);
    await registry.disposeAll();
  });

  it('re-probes cached statuses after the UI language changes, since their text is localized', async () => {
    const adapter = createStreamingTestAdapter();
    const probe = vi.spyOn(adapter, 'probe');
    const registry = new HarnessRegistry([adapter]);
    const before = getLocale();
    try {
      await registry.listStatuses();
      await registry.listStatuses();
      expect(probe).toHaveBeenCalledTimes(1);
      setLocale(before === 'en' ? 'ja' : 'en');
      await registry.listStatuses();
      expect(probe).toHaveBeenCalledTimes(2);
      expect(probe).toHaveBeenLastCalledWith({ forceRefresh: false });
    } finally {
      setLocale(before);
      await registry.disposeAll();
    }
  });
});

describe('ParliamentOrchestrator', () => {
  let dir: string;
  let store: ParliamentStore;
  let events: ParliamentStreamEvent[];
  let engine: ParliamentOrchestrator;

  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'parliament-engine-'));
    store = new ParliamentStore(dir);
    events = [];
  });

  afterEach(async () => {
    await engine?.disposeAll();
    rmSync(dir, { recursive: true, force: true });
  });

  function setup(adapter: HarnessAdapter) {
    engine = new ParliamentOrchestrator(new HarnessRegistry([adapter]), store, event => events.push(event), dir);
  }

  async function waitForPhase(id: string, phase: ParliamentSession['phase']): Promise<ParliamentSession> {
    return vi.waitFor(() => {
      const session = engine.getSession(id);
      expect(session?.phase).toBe(phase);
      return session!;
    }, { timeout: 3_000, interval: 10 });
  }

  it('blocks the first message before starting or saving it, then rechecks credentials on retry', async () => {
    const fixture = scripted(() => 'A draft');
    const checkAuth = vi.fn<NonNullable<HarnessAdapter['checkAuth']>>().mockResolvedValue('login-required');
    setup({ ...fixture.adapter, checkAuth });
    const session = await engine.createSession({ ...input, topic: '', maxRounds: 1 });
    const prompt = { message: 'Document the release steps.', acceptanceCriteria: 'New criteria', attachments: [
      { id: 'notes', name: 'notes.txt', path: path.join(dir, 'notes.txt'), mimeType: 'text/plain', kind: 'document' as const, size: 0 },
    ] };
    const previous = engine.getSession(session.id);
    events.length = 0;

    const attempt = engine.dispatchPrompt(session.id, prompt);
    expect(engine.busy).toBe(true);
    await expect(attempt).rejects.toMatchObject({ issues: [
      { harnessId: 'codex', harnessName: 'Scripted', status: 'login-required', memberNames: ['Chair', 'Reviewer A', 'Reviewer B'] },
    ] });
    expect(checkAuth).toHaveBeenCalledTimes(1);
    expect(fixture.calls).toHaveLength(0);
    expect(events).toHaveLength(0);
    expect(engine.busy).toBe(false);
    expect(store.getSession(session.id)).toEqual(previous);

    checkAuth.mockResolvedValue('ready');
    await engine.dispatchPrompt(session.id, prompt);
    const done = await waitForPhase(session.id, 'completed');
    expect(checkAuth).toHaveBeenCalledTimes(2);
    expect(done.messages.filter(message => message.senderType === 'user')).toMatchObject([
      { content: prompt.message, attachments: prompt.attachments },
    ]);
  });

  it('blocks explicit starts and automatic starts when the CLI check cannot verify credentials', async () => {
    const fixture = scripted(() => 'A draft');
    setup({ ...fixture.adapter, checkAuth: async () => { throw new Error('CLI timed out'); } });
    const session = await engine.createSession(input);
    const blocked = { issues: [expect.objectContaining({ status: 'unverified' })] };
    await expect(engine.startSession(session.id)).rejects.toMatchObject(blocked);
    await expect(engine.createSession({ ...input, autoStart: true })).rejects.toMatchObject(blocked);

    expect(engine.listSessions()).toMatchObject([{ id: session.id, phase: 'idle', messages: [] }]);
    expect(fixture.calls).toHaveLength(0);
  });

  it('runs two rounds of streamed turns, records unanimous approval and persists the final Markdown', async () => {
    const adapter = createStreamingTestAdapter();
    const create = adapter.createSession.bind(adapter);
    const disposals = vi.fn();
    vi.spyOn(adapter, 'createSession').mockImplementation(async config => {
      const handle = await create(config);
      const dispose = handle.dispose.bind(handle);
      handle.dispose = async () => { disposals(); await dispose(); };
      return handle;
    });
    setup(adapter);
    const { id } = await engine.createSession({ ...input, autoStart: true });
    const session = await waitForPhase(id, 'completed');
    expect(session.currentRound).toBe(2);
    expect(session.stopReason).toBe('consensus');
    expect(session.deliverable?.markdown).toContain('## 风险与回退');
    expect(session.deliverableHistory.map(draft => draft.round)).toEqual([1, 2]);
    expect(Object.values(session.votes)).toHaveLength(2);
    expect(Object.values(session.votes).every(v => v.verdict === 'approve' && !v.blockingObjections.length)).toBe(true);
    expect(session.messages.find(message => message.phase === 'finalizing')?.content).toContain('FINALIZE');
    expect(events.flatMap(event => event.type === 'phase_changed' ? [event.phase] : [])).toEqual([
      'briefing', 'blind_draft', 'critique_refine', 'critique_refine', 'consensus_gate', 'finalizing', 'completed',
    ]);
    expect(disposals).toHaveBeenCalledTimes(3);
    expect(events.filter(event => event.type === 'message_delta').length).toBeGreaterThan(10);
    expect(events.filter(event => event.type === 'thinking_delta').length).toBeGreaterThan(10);
    expect(events.some(event => event.type === 'tool_activity')).toBe(true);
    expect(store.getSession(id)).toEqual(JSON.parse(JSON.stringify(session)));
    const journal = readFileSync(path.join(dir, 'events', `${id}.jsonl`), 'utf8').trim().split('\n')
      .map(line => JSON.parse(line).event.type);
    // The activity log keeps every event except streamed text, which the finished messages already hold.
    expect(journal).toEqual(events.map(event => event.type).filter(type => type !== 'message_delta' && type !== 'thinking_delta'));
  });

  it('keeps blind drafts independent and reaches the hard limit if the moderator emits only prose', async () => {
    const fixture = scripted((config, prompt) => task(prompt) === 'blind_draft' ? `${config.memberName} proposes private draft` : 'Free text only.');
    setup(fixture.adapter);
    const { id } = await engine.createSession({ ...input, maxRounds: 2 });
    await Promise.all([engine.startSession(id), engine.startSession(id)]);
    const session = await waitForPhase(id, 'completed');
    const blind = fixture.calls.filter(call => task(call.prompt) === 'blind_draft');
    expect(blind.map(call => call.member).sort()).toEqual(['Reviewer A', 'Reviewer B']);
    expect(new Set(blind.map(call => call.prompt)).size).toBe(1);
    expect(blind[0].prompt).not.toContain('proposes private draft');
    expect(session.currentRound).toBe(2);
    expect(session.stopReason).toBe('max_rounds');
    expect(session.deliverable?.markdown).toContain('Reviewer A proposes private draft');
    expect(fixture.calls.filter(call => task(call.prompt) === 'moderate')).toHaveLength(2);
    expect(fixture.dispose).toHaveBeenCalledTimes(3);
  });

  it('rejects an early FINALIZE when a vote is unstructured or includes a blocker', async () => {
    const fixture = scripted((config, prompt) => {
      if (task(prompt) === 'moderate') return control('FINALIZE', { deliverableMarkdown: '# Candidate' });
      if (task(prompt) === 'vote') return config.memberName.endsWith('A') ? 'Looks good to me' : vote('approve', ['No rollback steps']);
      return 'Draft';
    });
    setup(fixture.adapter);
    const { id } = await engine.createSession({ ...input, autoStart: true, maxRounds: 1 });
    const session = await waitForPhase(id, 'completed');
    expect(session.stopReason).toBe('max_rounds');
    expect(Object.values(session.votes)).toEqual(expect.arrayContaining([
      expect.objectContaining({ verdict: 'abstain' }),
      expect.objectContaining({ verdict: 'approve', blockingObjections: ['No rollback steps'] }),
    ]));
    expect(session.deliverable?.markdown).toBe('# Candidate');
  });

  it('injects the answer to ASK_USER and resumes the same round', async () => {
    const fixture = scripted((_config, prompt) => {
      if (task(prompt) === 'moderate') return prompt.includes('Deploy in Tokyo.')
        ? control('FINALIZE', { deliverableMarkdown: '# Tokyo rollout' })
        : control('ASK_USER', { questionForUser: 'Which region?' });
      return task(prompt) === 'vote' ? vote() : 'Draft';
    });
    setup(fixture.adapter);
    const { id } = await engine.createSession({ ...input, autoStart: true, maxRounds: 1 });
    const paused = await waitForPhase(id, 'paused');
    expect(paused.messages.at(-1)?.content).toBe('Which region?');
    await engine.interjectSession(id, 'Deploy in Tokyo.');
    const session = await waitForPhase(id, 'completed');
    expect(session.currentRound).toBe(1);
    expect(session.stopReason).toBe('consensus');
    expect(session.messages.find(message => message.senderType === 'user')?.content).toBe('Deploy in Tokyo.');
    expect(fixture.calls.filter(call => task(call.prompt) === 'vote').every(call => call.prompt.includes('# Tokyo rollout'))).toBe(true);
  });

  it('runs a new round when the user interjects while voting on an older candidate', async () => {
    let release!: () => void;
    const firstVote = new Promise<void>(resolve => { release = resolve; });
    const fixture = scripted(async (_config, prompt) => {
      if (task(prompt) === 'moderate') return control('FINALIZE', { deliverableMarkdown: prompt.includes('New constraint') ? '# Revised' : '# Original' });
      if (task(prompt) === 'vote') {
        if (prompt.includes('# Original')) await firstVote;
        return vote();
      }
      return 'Draft';
    });
    setup(fixture.adapter);
    const { id } = await engine.createSession({ ...input, autoStart: true, maxRounds: 2 });
    await vi.waitFor(() => expect(fixture.calls.filter(call => task(call.prompt) === 'vote')).toHaveLength(2));
    await engine.interjectSession(id, 'New constraint');
    release();
    const session = await waitForPhase(id, 'completed');
    expect(session.currentRound).toBe(2);
    expect(session.stopReason).toBe('consensus');
    expect(session.deliverable?.markdown).toBe('# Revised');
    expect(Object.values(session.votes).map(entry => entry.round)).toEqual([2, 2]);
  });

  it('keeps the exact approved candidate if the final signoff attempts to rewrite it', async () => {
    const fixture = scripted((_config, prompt) => {
      if (task(prompt) === 'moderate') return control('CALL_VOTE', { deliverableMarkdown: '# Approved candidate' });
      if (task(prompt) === 'finalize') return control('FINALIZE', { deliverableMarkdown: '# Unreviewed rewrite', finalReason: 'Approved' });
      return task(prompt) === 'vote' ? vote() : 'Draft';
    });
    setup(fixture.adapter);
    const { id } = await engine.createSession({ ...input, autoStart: true, maxRounds: 1 });
    const session = await waitForPhase(id, 'completed');
    expect(session).toMatchObject({ stopReason: 'consensus', finalSummary: 'Approved', deliverable: { markdown: '# Approved candidate' } });
    expect(session.deliverableHistory).toHaveLength(1);
  });

  it('holds the next phase when paused and resumes without redrafting', async () => {
    let release!: () => void;
    const drafting = new Promise<void>(resolve => { release = resolve; });
    const fixture = scripted(async (_config, prompt) => {
      if (task(prompt) === 'blind_draft') await drafting;
      if (task(prompt) === 'moderate') return control('FINALIZE', { deliverableMarkdown: '# Accepted' });
      return task(prompt) === 'vote' ? vote() : 'Draft';
    });
    setup(fixture.adapter);
    const { id } = await engine.createSession({ ...input, autoStart: true });
    await vi.waitFor(() => expect(fixture.calls).toHaveLength(2));
    expect((await engine.pauseSession(id)).phase).toBe('paused');
    release();
    await vi.waitFor(() => expect(engine.getSession(id)?.messages.filter(message => message.phase === 'blind_draft' && message.completedAt)).toHaveLength(2));
    expect(engine.getSession(id)?.phase).toBe('paused');
    expect(fixture.calls).toHaveLength(2);
    await engine.resumeSession(id);
    expect((await waitForPhase(id, 'completed')).stopReason).toBe('consensus');
    expect(fixture.calls.filter(call => task(call.prompt) === 'blind_draft')).toHaveLength(2);
  });

  it('stops a paused session with in-flight turns and ignores late output even if a harness ignores cancellation', async () => {
    let lateReply!: (value: string) => void;
    const hanging = new Promise<string>(resolve => { lateReply = resolve; });
    const fixture = scripted(() => hanging);
    setup(fixture.adapter);
    const { id } = await engine.createSession({ ...input, autoStart: true });
    await vi.waitFor(() => expect(fixture.calls).toHaveLength(2));
    await engine.pauseSession(id);
    const stopped = await engine.stopSession(id, 'cancelled by operator');
    expect(stopped).toMatchObject({ phase: 'stopped', stopReason: 'cancelled by operator' });
    expect(stopped.messages.filter(message => message.senderType === 'agent')).toEqual([
      expect.objectContaining({ streaming: false, error: 'Turn interrupted' }),
      expect.objectContaining({ streaming: false, error: 'Turn interrupted' }),
    ]);
    expect(fixture.dispose).toHaveBeenCalledTimes(2);
    expect(fixture.calls.every(call => call.signal?.aborted)).toBe(true);
    lateReply('late output');
    await Promise.resolve();
    expect(events.some(event => event.type === 'message_delta' && event.delta === 'late output')).toBe(false);
    expect(store.getSession(id)?.phase).toBe('stopped');
    expect(await engine.deleteSession(id)).toBe(true);
    expect(engine.getSession(id)).toBeNull();
  });

  it('force-finalizes the current draft while waiting for a user without claiming consensus', async () => {
    const fixture = scripted((_config, prompt) => task(prompt) === 'moderate'
      ? control('ASK_USER', { deliverableMarkdown: '# Available draft' }) : 'Draft');
    setup(fixture.adapter);
    const { id } = await engine.createSession({ ...input, autoStart: true });
    await waitForPhase(id, 'paused');
    const result = await engine.forceFinalizeSession(id);
    expect(result).toMatchObject({ phase: 'completed', stopReason: 'force_finalized', deliverable: { markdown: '# Available draft' } });
    expect(fixture.calls.some(call => task(call.prompt) === 'vote')).toBe(false);
    expect(fixture.dispose).toHaveBeenCalledTimes(3);
  });

  it('supports quick-create with title only, live roster updates, and chat-driven prompt launch', async () => {
    const fixture = scripted((_config, prompt) => {
      if (task(prompt) === 'moderate') return control('FINALIZE', { deliverableMarkdown: '# Chat-Launched Plan' });
      return task(prompt) === 'vote' ? vote() : 'Independent draft';
    });
    setup(fixture.adapter);

    const created = await engine.createSession({ title: 'Quick Chamber' });
    expect(created.phase).toBe('idle');
    expect(created.members).toHaveLength(0);
    await expect(engine.dispatchPrompt(created.id, { message: 'Design cache layer' })).rejects.toThrow();

    const updated = await engine.updateSession(created.id, {
      members: [
        { displayName: 'Chair', harnessId: 'codex', modelId: 'sim-pro', effort: 'high', role: 'Moderator', isModerator: false, sandbox: 'read-only' },
        { displayName: 'Reviewer', harnessId: 'codex', modelId: 'sim-fast', effort: 'medium', role: 'Critic', isModerator: true, sandbox: 'read-only' },
      ],
    });
    expect(updated.members).toHaveLength(2);
    expect(updated.members.find((m) => m.id === updated.moderatorId)?.displayName).toBe('Reviewer');

    await engine.dispatchPrompt(created.id, { message: 'Design a resilient cache layer' });
    const done = await waitForPhase(created.id, 'completed');
    expect(done.stopReason).toBe('consensus');
    expect(done.topic).toBe('Design a resilient cache layer');
    expect(done.messages[0]).toMatchObject({ senderType: 'user', content: 'Design a resilient cache layer' });
    expect(done.deliverable?.updatedBy).toBe('Reviewer');
  });

  it('requires baseUrl and modelId for custom-api members before starting', async () => {
    const fixture = scripted(() => 'ok');
    setup(fixture.adapter);
    const created = await engine.createSession({
      title: 'Custom API Chamber',
      members: [
        { displayName: 'Chair', harnessId: 'codex', modelId: 'sim-pro', effort: 'medium', role: 'Chair', isModerator: true, sandbox: 'read-only' },
        { displayName: 'External', harnessId: 'custom-api', modelId: '', effort: 'medium', role: 'Critic', isModerator: false, sandbox: 'read-only', apiConfig: { baseUrl: '', apiKey: '' } },
      ],
      moderatorIndex: 0,
    });
    await expect(engine.dispatchPrompt(created.id, { message: 'Review architecture' })).rejects.toThrow('自定义 API 地址');
    await engine.updateSession(created.id, {
      members: [
        created.members[0],
        { ...created.members[1], apiConfig: { baseUrl: 'https://api.example.com/v1', apiKey: 'sk-test' } },
      ],
    });
    await expect(engine.dispatchPrompt(created.id, { message: 'Review architecture' })).rejects.toThrow('模型名称');
  });
});
