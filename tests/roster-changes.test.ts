import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HarnessRegistry } from '../src/main/harnesses/registry';
import type { HarnessAdapter, HarnessSessionConfig, TurnCallbacks } from '../src/main/harnesses/types';
import { ParliamentOrchestrator } from '../src/main/orchestrator/engine';
import { ParliamentStore } from '../src/main/storage/store';
import type { CreateParliamentInput, MemberConfig, ParliamentSession } from '../src/shared/types';

const task = (prompt: string) => /^Parliament task: (\w+)/.exec(prompt)?.[1];
const control = (action: string, fields: Record<string, unknown> = {}) =>
  `\`\`\`parliament_control\n${JSON.stringify({ action, summary: 'Moderator decision', ...fields })}\n\`\`\``;
const vote = () => `\`\`\`parliament_vote\n${JSON.stringify({ verdict: 'approve', summary: 'Fine', blockingObjections: [] })}\n\`\`\``;

interface Call { member: string; model: string; task?: string; prompt: string; contextWindow?: number; instructions: string }

/** A harness whose replies are scripted, recording who was asked what, with which model */
function scripted(reply: (config: HarnessSessionConfig, prompt: string) => string | Promise<string>) {
  const calls: Call[] = [];
  const disposed: string[] = [];
  const adapter: HarnessAdapter = {
    id: 'codex', name: 'Scripted', shortName: 'Scripted',
    probe: async () => ({ id: 'codex', name: 'Scripted', shortName: 'Scripted', availability: 'ready', models: [], checkedAt: 0 }),
    async createSession(config) {
      return {
        harnessId: 'codex', modelId: config.modelId, effort: config.effort,
        async sendTurn(prompt: string, callbacks?: TurnCallbacks) {
          calls.push({ member: config.memberName, model: config.modelId, task: task(prompt), prompt,
            contextWindow: config.contextWindow, instructions: config.systemInstructions });
          const text = await reply(config, prompt);
          callbacks?.onDelta?.(text);
          return { text, thinking: '', toolEvents: [] };
        },
        interrupt: async () => {},
        dispose: async () => { disposed.push(config.memberName); },
      };
    },
  };
  return { adapter, calls, disposed };
}

const seat = { harnessId: 'codex', modelId: 'sim-fast', effort: 'low', role: 'reviewer', isModerator: false, sandbox: 'read-only' } as const;
const input: CreateParliamentInput = {
  title: 'Roster changes', topic: 'Plan the release.', acceptanceCriteria: 'Has a rollback.',
  members: [{ ...seat, displayName: 'Chair' }, { ...seat, displayName: 'Reviewer A' }, { ...seat, displayName: 'Reviewer B' }],
  moderatorIndex: 0,
};

describe('changing seats while a discussion is paused', () => {
  let dir: string;
  let engine: ParliamentOrchestrator;

  beforeEach(() => { dir = mkdtempSync(path.join(tmpdir(), 'parliament-roster-')); });
  afterEach(async () => {
    await engine?.disposeAll();
    rmSync(dir, { recursive: true, force: true });
  });

  const setup = (adapter: HarnessAdapter) => {
    engine = new ParliamentOrchestrator(new HarnessRegistry([adapter]), new ParliamentStore(dir), () => {}, dir);
  };
  const waitFor = (id: string, phase: ParliamentSession['phase']) => vi.waitFor(() => {
    const session = engine.getSession(id);
    expect(session?.phase).toBe(phase);
    return session!;
  }, { timeout: 3_000, interval: 10 });
  /** The seats as the inspector sends them: every member's full config, minus the removed one */
  const seatsWithout = (session: ParliamentSession, name: string): MemberConfig[] =>
    session.members.filter(member => member.displayName !== name);
  const mark = (calls: Call[]) => calls.length;

  it('standard council: a seat removed while paused neither speaks nor votes again, and its CLI session is closed', async () => {
    let release!: () => void;
    const drafting = new Promise<void>(resolve => { release = resolve; });
    const fixture = scripted(async (_config, prompt) => {
      if (task(prompt) === 'blind_draft') { await drafting; return 'Draft'; }
      if (task(prompt) === 'moderate') return control('CALL_VOTE', { deliverableMarkdown: '# Plan\n\nRollback included.' });
      if (task(prompt) === 'finalize') return control('FINALIZE', { deliverableMarkdown: '# Plan\n\nRollback included.', finalReason: 'Approved' });
      return task(prompt) === 'vote' ? vote() : 'ok';
    });
    setup(fixture.adapter);
    const { id } = await engine.createSession({ ...input, autoStart: true });
    await vi.waitFor(() => expect(fixture.calls.filter(call => call.task === 'blind_draft')).toHaveLength(2));
    await engine.pauseSession(id);
    release();
    await vi.waitFor(() => expect(engine.getSession(id)?.messages.filter(m => m.phase === 'blind_draft' && m.completedAt)).toHaveLength(2));

    const before = mark(fixture.calls);
    await engine.updateSession(id, { members: seatsWithout(engine.getSession(id)!, 'Reviewer B') });
    await engine.resumeSession(id);
    const done = await waitFor(id, 'completed');

    const later = fixture.calls.slice(before);
    expect(later.some(call => call.member === 'Reviewer B')).toBe(false);
    expect(later.filter(call => call.task === 'vote').map(call => call.member)).toEqual(['Reviewer A']);
    expect(done.stopReason).toBe('consensus');
    expect(fixture.disposed).toContain('Reviewer B');
  });

  it('workflow run: a seat removed mid-node is skipped for the rest of that node and every later one', async () => {
    let release!: () => void;
    const firstSpeaker = new Promise<void>(resolve => { release = resolve; });
    let firstRobin = true;
    const fixture = scripted(async (_config, prompt) => {
      if (task(prompt) === 'moderate' || task(prompt) === 'finalize') {
        return control('FINALIZE', { deliverableMarkdown: '# Plan', finalReason: 'Done' });
      }
      if (firstRobin) { firstRobin = false; await firstSpeaker; }
      return 'My turn.';
    });
    setup(fixture.adapter);
    const { id } = await engine.createSession({ ...input, workflowId: 'quick-roundtable', autoStart: true });
    // Round robin is sequential: pause while Reviewer A is still speaking, before B's turn
    await vi.waitFor(() => expect(fixture.calls).toHaveLength(1));
    expect(fixture.calls[0].member).toBe('Reviewer A');
    await engine.pauseSession(id);
    release();
    await vi.waitFor(() => expect(engine.getSession(id)?.messages.filter(m => m.senderType === 'agent' && m.completedAt)).toHaveLength(1));

    await engine.updateSession(id, { members: seatsWithout(engine.getSession(id)!, 'Reviewer B') });
    await engine.resumeSession(id);
    await waitFor(id, 'completed');
    expect(fixture.calls.map(call => call.member)).not.toContain('Reviewer B');
  });

  it('seats edited while paused use their new model, role prompt, and context length on the next turn', async () => {
    let release!: () => void;
    const drafting = new Promise<void>(resolve => { release = resolve; });
    const fixture = scripted(async (_config, prompt) => {
      if (task(prompt) === 'blind_draft') { await drafting; return 'Draft'; }
      if (task(prompt) === 'moderate') return control('CALL_VOTE', { deliverableMarkdown: '# Plan\n\nRollback included.' });
      if (task(prompt) === 'finalize') return control('FINALIZE', { deliverableMarkdown: '# Plan\n\nRollback included.', finalReason: 'Approved' });
      return task(prompt) === 'vote' ? vote() : 'ok';
    });
    setup(fixture.adapter);
    const { id } = await engine.createSession({ ...input, autoStart: true });
    await vi.waitFor(() => expect(fixture.calls.filter(call => call.task === 'blind_draft')).toHaveLength(2));
    await engine.pauseSession(id);
    release();
    await vi.waitFor(() => expect(engine.getSession(id)?.messages.filter(m => m.phase === 'blind_draft' && m.completedAt)).toHaveLength(2));

    const role = 'Be skeptical.\nUse a dry sense of humor.';
    const members = engine.getSession(id)!.members.map(member => {
      if (member.displayName === 'Reviewer A') return { ...member, modelId: 'sim-pro', role };
      if (member.displayName === 'Reviewer B') return { ...member, contextWindow: 200_000 };
      return member;
    });
    await engine.updateSession(id, { members });
    await engine.resumeSession(id);
    await waitFor(id, 'completed');
    const votes = fixture.calls.filter(call => call.task === 'vote');
    expect(votes.find(call => call.member === 'Reviewer A')?.model).toBe('sim-pro');
    expect(votes.find(call => call.member === 'Reviewer A')?.instructions).toContain(role);
    expect(votes.find(call => call.member === 'Reviewer B')).toMatchObject({ model: 'sim-fast', contextWindow: 200_000 });
    expect(fixture.disposed).toContain('Reviewer A');
    expect(fixture.disposed).toContain('Reviewer B');
  });
});
