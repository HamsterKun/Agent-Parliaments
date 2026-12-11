import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HarnessRegistry } from '../src/main/harnesses/registry';
import type { HarnessAdapter, HarnessSessionConfig, TurnCallbacks, TurnResult } from '../src/main/harnesses/types';
import { ParliamentOrchestrator } from '../src/main/orchestrator/engine';
import { moderatorPrompt, protocolRepairPrompt, votePrompt } from '../src/main/orchestrator/prompts';
import { ParliamentStore } from '../src/main/storage/store';
import type { CreateParliamentInput, ParliamentSession } from '../src/shared/types';

const task = (prompt: string) => /^Parliament task: (\w+)/.exec(prompt)?.[1];
const control = (action: string, fields: Record<string, unknown> = {}) =>
  `\`\`\`parliament_control\n${JSON.stringify({ action, summary: 'Moderator decision', ...fields })}\n\`\`\``;
const vote = (verdict = 'approve') =>
  `\`\`\`parliament_vote\n${JSON.stringify({ verdict, summary: 'Reviewed', blockingObjections: [] })}\n\`\`\``;

interface Call { member: string; task?: string; prompt: string }
type Reply = (config: HarnessSessionConfig, prompt: string, callbacks: TurnCallbacks, signal?: AbortSignal) => Promise<string>;

function scripted(reply: Reply) {
  const calls: Call[] = [];
  const adapter: HarnessAdapter = {
    id: 'codex', name: 'Scripted', shortName: 'Scripted',
    probe: async () => ({ id: 'codex', name: 'Scripted', shortName: 'Scripted', availability: 'ready', models: [], checkedAt: 0 }),
    async createSession(config) {
      return {
        harnessId: 'codex', modelId: config.modelId, effort: config.effort,
        async sendTurn(prompt: string, callbacks: TurnCallbacks = {}, signal?: AbortSignal): Promise<TurnResult> {
          calls.push({ member: config.memberName, task: task(prompt), prompt });
          const text = await reply(config, prompt, callbacks, signal);
          callbacks.onDelta?.(text);
          return { text, thinking: '', toolEvents: [] };
        },
        interrupt: async () => {},
        dispose: async () => {},
      };
    },
  };
  return { adapter, calls };
}

const seat = { harnessId: 'codex', modelId: 'sim', effort: 'low', role: 'reviewer', isModerator: false, sandbox: 'read-only' } as const;
const input: CreateParliamentInput = {
  title: 'Protocol', topic: 'Plan the release.', acceptanceCriteria: 'Has a rollback.',
  members: [{ ...seat, displayName: 'Chair' }, { ...seat, displayName: 'Reviewer A' }, { ...seat, displayName: 'Reviewer B' }],
  moderatorIndex: 0, maxRounds: 1,
};
const plan = '# Plan\n\nRollback included.';

describe('protocol blocks', () => {
  let dir: string;
  let engine: ParliamentOrchestrator;
  beforeEach(() => { dir = mkdtempSync(path.join(tmpdir(), 'parliament-protocol-')); });
  afterEach(async () => {
    await engine?.disposeAll();
    rmSync(dir, { recursive: true, force: true });
  });
  const setup = (adapter: HarnessAdapter) => {
    engine = new ParliamentOrchestrator(new HarnessRegistry([adapter]), new ParliamentStore(dir), () => {}, dir);
    return engine;
  };
  const finished = (id: string) => vi.waitFor(() => {
    const session = engine.getSession(id);
    expect(['completed', 'error']).toContain(session?.phase);
    return session as ParliamentSession;
  }, { timeout: 4_000, interval: 10 });

  it('asks a voter who forgot the vote block for the block alone, and counts the vote it then gives', async () => {
    const fixture = scripted(async (config, prompt) => {
      if (task(prompt) === 'blind_draft') return 'Draft';
      if (task(prompt) === 'moderate') return control('CALL_VOTE', { deliverableMarkdown: plan });
      if (task(prompt) === 'finalize') return control('FINALIZE', { deliverableMarkdown: plan, finalReason: 'All approved' });
      // Reviewer B writes a whole review and forgets the block
      if (task(prompt) === 'vote') return config.memberName === 'Reviewer B' ? 'Looks complete to me, I approve.' : vote();
      if (task(prompt) === 'protocol_repair') return vote();
      return 'ok';
    });
    setup(fixture.adapter);
    const { id } = await engine.createSession({ ...input, autoStart: true });
    const session = await finished(id);

    const repairs = fixture.calls.filter(call => call.task === 'protocol_repair');
    expect(repairs.map(call => call.member)).toEqual(['Reviewer B']);
    expect(repairs[0].prompt).toContain('Looks complete to me, I approve.');
    expect(repairs[0].prompt.trimEnd().endsWith('```')).toBe(true);
    expect(session).toMatchObject({ phase: 'completed', stopReason: 'consensus' });
    const reviewB = session.messages.find(message => message.senderName === 'Reviewer B' && message.phase === 'consensus_gate');
    expect(reviewB?.content).toContain('Looks complete to me, I approve.');
    expect(reviewB?.vote).toMatchObject({ verdict: 'approve' });
  });

  it('asks a moderator who forgot the control block, and acts on the decision it then gives', async () => {
    let forgot = false;
    const fixture = scripted(async (_config, prompt) => {
      if (task(prompt) === 'blind_draft') return 'Draft';
      if (task(prompt) === 'moderate' && !forgot) { forgot = true; return `Here is the merged plan:\n\n${plan}`; }
      if (task(prompt) === 'protocol_repair') return control('CALL_VOTE', { deliverableMarkdown: plan });
      if (task(prompt) === 'moderate') return control('CALL_VOTE', { deliverableMarkdown: plan });
      if (task(prompt) === 'finalize') return control('FINALIZE', { deliverableMarkdown: plan, finalReason: 'Approved' });
      return task(prompt) === 'vote' ? vote() : 'ok';
    });
    setup(fixture.adapter);
    const { id } = await engine.createSession({ ...input, autoStart: true });
    const session = await finished(id);
    expect(fixture.calls.filter(call => call.task === 'protocol_repair').map(call => call.member)).toEqual(['Chair']);
    // The first moderation already counts: the vote follows it without another moderation round
    expect(fixture.calls.filter(call => call.task === 'moderate')).toHaveLength(1);
    expect(session).toMatchObject({ phase: 'completed', stopReason: 'consensus', deliverable: { markdown: plan } });
  });

  it('does not wait out the stall limit when a CLI never closes a reply that lacks its block', async () => {
    const fixture = scripted(async (config, prompt, callbacks, signal) => {
      if (task(prompt) === 'blind_draft') return 'Draft';
      if (task(prompt) === 'moderate') return control('CALL_VOTE', { deliverableMarkdown: plan });
      if (task(prompt) === 'finalize') return control('FINALIZE', { deliverableMarkdown: plan, finalReason: 'Approved' });
      if (task(prompt) === 'vote' && config.memberName === 'Reviewer A') {
        // Writes its review, then the CLI never reports the end of the turn
        callbacks.onDelta?.('I approve this plan.');
        return new Promise<string>((_resolve, reject) => signal?.addEventListener('abort', () => reject(signal.reason)));
      }
      return task(prompt) === 'protocol_repair' ? vote() : vote();
    });
    setup(fixture.adapter);
    Object.assign(engine.timing, { settleMs: 20, unfinishedMs: 80, stallMs: 10_000 });
    const started = Date.now();
    const { id } = await engine.createSession({ ...input, autoStart: true });
    const session = await finished(id);
    expect(Date.now() - started).toBeLessThan(3_000);
    expect(session).toMatchObject({ phase: 'completed', stopReason: 'consensus' });
    const reviewA = session.messages.find(message => message.senderName === 'Reviewer A' && message.phase === 'consensus_gate');
    expect(reviewA?.error).toBeUndefined();
    expect(reviewA?.vote).toMatchObject({ verdict: 'approve' });
    expect(fixture.calls.filter(call => call.task === 'protocol_repair').map(call => call.member)).toEqual(['Reviewer A']);
  });

  it('keeps waiting while a tool is still running, even past the unfinished-reply threshold', async () => {
    let finishTool!: () => void;
    const toolDone = new Promise<void>(resolve => { finishTool = resolve; });
    const fixture = scripted(async (config, prompt, callbacks) => {
      if (task(prompt) === 'blind_draft' && config.memberName === 'Reviewer A') {
        callbacks.onDelta?.('Let me run the test suite first.');
        callbacks.onToolActivity?.({ id: randomUUID(), kind: 'cmd', text: 'npm test (running)', timestamp: Date.now() });
        await toolDone;
        return 'Let me run the test suite first. All tests pass.';
      }
      if (task(prompt) === 'blind_draft') return 'Draft';
      if (task(prompt) === 'moderate') return control('CALL_VOTE', { deliverableMarkdown: plan });
      if (task(prompt) === 'finalize') return control('FINALIZE', { deliverableMarkdown: plan, finalReason: 'Approved' });
      return vote();
    });
    setup(fixture.adapter);
    Object.assign(engine.timing, { settleMs: 20, unfinishedMs: 60, stallMs: 10_000 });
    const { id } = await engine.createSession({ ...input, autoStart: true });
    await new Promise(resolve => setTimeout(resolve, 400));
    const draft = engine.getSession(id)?.messages.find(message => message.senderName === 'Reviewer A' && message.phase === 'blind_draft');
    expect(draft?.streaming).toBe(true);
    finishTool();
    const session = await finished(id);
    expect(session.messages.find(message => message.senderName === 'Reviewer A' && message.phase === 'blind_draft')?.content)
      .toBe('Let me run the test suite first. All tests pass.');
  });

  it('states the required block up front and ends with a template to fill in', () => {
    const session = { id: 's', title: 'T', topic: 'Plan', acceptanceCriteria: '', members: input.members!.map((m, i) => ({ ...m, id: `m${i}` })),
      moderatorId: 'm0', messages: [], votes: {}, currentRound: 1, maxRounds: 3, phase: 'idle' } as unknown as ParliamentSession;
    for (const [prompt, fence] of [[votePrompt(session), 'parliament_vote'], [moderatorPrompt(session, [], false), 'parliament_control']] as const) {
      const lines = prompt.split('\n');
      expect(lines.slice(0, 4).join('\n')).toContain(`Required output: finish this reply with one fenced \`${fence}\` block`);
      expect(prompt).toContain(`\`\`\`${fence}\n{`);
    }
    const repair = protocolRepairPrompt('control', 'x'.repeat(10_000) + 'END OF TASK', 'my long reply');
    expect(repair).toContain('END OF TASK');
    expect(repair.length).toBeLessThan(4_000);
    expect(repair.trimEnd().endsWith('```')).toBe(true);
  });
});
