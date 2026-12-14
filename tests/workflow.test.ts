import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  builtInWorkflowPresets, DEFAULT_WORKFLOW_ID, validateWorkflowPreset, WorkflowPresetSchema, workflowNodeMetadata,
  type ApprovalRule, type SaveWorkflowInput, type WorkflowEdge, type WorkflowNode, type WorkflowNodeType,
} from '../src/shared/workflow';
import type { CreateParliamentInput, ParliamentSession, ParliamentStreamEvent } from '../src/shared/types';
import { HarnessRegistry } from '../src/main/harnesses/registry';
import type { HarnessAdapter } from '../src/main/harnesses/types';
import { ParliamentOrchestrator } from '../src/main/orchestrator/engine';
import { ParliamentStore } from '../src/main/storage/store';
import { WorkflowStore } from '../src/main/storage/workflow-store';
import { ALIGNMENT_SNAP_THRESHOLD, computeNodeSnapAlignment } from '../src/renderer/src/components/workflow/alignment';
import { buildWorkflowEdgePath } from '../src/renderer/src/components/workflow/edge-routing';

function linear(...types: WorkflowNodeType[]): SaveWorkflowInput {
  const nodes = types.map((type, index): WorkflowNode => ({
    id: `n${index}`, type, label: workflowNodeMetadata(type).title, position: { x: index * 270, y: 0 },
    config: type === 'finalize' ? { runModeratorSignoff: false } : {},
  }));
  const edges = nodes.slice(1).map((node, index): WorkflowEdge => ({
    id: `e${index}`, source: nodes[index].id, target: node.id,
    sourceHandle: workflowNodeMetadata(nodes[index].type).outputs[0]?.handle,
  }));
  return { name: '测试流程', description: '', version: 1, nodes, edges };
}

function addVote(rule: ApprovalRule, cap?: number): SaveWorkflowInput {
  const preset = linear('start', 'blind_draft', 'peer_critique', 'consensus_vote', 'finalize');
  preset.nodes[3].config.approvalRule = rule;
  if (cap !== undefined) preset.edges.push({ id: 'retry', source: 'n3', target: 'n2', sourceHandle: 'rejected', maxTraversals: cap });
  return preset;
}

function block(fence: string, value: object): string {
  return ['```' + fence, JSON.stringify(value), '```'].join('\n');
}

const vote = (approve: boolean, blockers: string[] = []) => block('parliament_vote', {
  verdict: approve ? 'approve' : 'request_changes', summary: '已审阅', blockingObjections: blockers,
});
const draft = (markdown: string) => block('parliament_control', {
  action: 'CONTINUE', summary: '草稿已更新', deliverableMarkdown: markdown,
});

function scripted(reply: (member: string, task: string, prompt: string) => string = (_member, task) => {
  if (task === 'vote') return vote(true);
  if (task === 'moderate') return draft('# 主持汇总');
  if (task === 'finalize') return block('parliament_control', { action: 'FINALIZE', summary: '已签核' });
  return `${task} 的发言`;
}) {
  const calls: Array<{ member: string; task: string; prompt: string }> = [];
  const dispose = vi.fn(async () => {});
  const adapter: HarnessAdapter = {
    id: 'codex', name: 'Scripted', shortName: 'Scripted',
    async probe() {
      return { id: 'codex', name: 'Scripted', shortName: 'Scripted', availability: 'ready', models: [], checkedAt: Date.now() };
    },
    async createSession(config) {
      return {
        harnessId: 'codex', modelId: config.modelId, effort: config.effort,
        async sendTurn(prompt, callbacks) {
          const task = /^Parliament task: (\w+)/.exec(prompt)?.[1] ?? '';
          calls.push({ member: config.memberName, task, prompt });
          const text = reply(config.memberName, task, prompt);
          callbacks?.onDelta?.(text);
          return { text, thinking: '', toolEvents: [] };
        },
        interrupt: async () => {},
        dispose,
      };
    },
  };
  return { adapter, calls, dispose };
}

const member = { harnessId: 'codex', modelId: 'test', effort: 'low', role: '评审', sandbox: 'read-only', isModerator: false } as const;
const input: CreateParliamentInput = {
  title: '上线评审', topic: '设计回退流程', acceptanceCriteria: '覆盖数据恢复',
  moderatorIndex: 0, members: ['主持', '蓝队', '红队', '评审'].map(displayName => ({ ...member, displayName })),
};

describe('workflow edge offsets', () => {
  const preset = builtInWorkflowPresets()[0];
  const withOffset = (routeOffsetY: number) => ({
    ...preset, edges: [{ ...preset.edges[0], routeOffsetY }, ...preset.edges.slice(1)],
  });

  it('accepts older presets without an offset', () => {
    const parsed = WorkflowPresetSchema.parse(preset);
    expect(parsed.edges.every(edge => !Object.hasOwn(edge, 'routeOffsetY'))).toBe(true);
  });

  it.each([-1200, -38.5, 0, 64, 1200])('keeps a valid offset of %s', offset => {
    expect(WorkflowPresetSchema.parse(withOffset(offset)).edges[0].routeOffsetY).toBe(offset);
  });

  it.each([-1201, 1201, NaN, Infinity])('rejects an invalid offset of %s', offset => {
    const result = WorkflowPresetSchema.safeParse(withOffset(offset));
    expect(result.success).toBe(false);
    if (!result.success) expect(result.error.issues[0].path).toEqual(['edges', 0, 'routeOffsetY']);
  });
});

describe('buildWorkflowEdgePath', () => {
  const back = { sourceX: 448, sourceY: 160, targetX: 260, targetY: 84, isBackEdge: true };
  const forward = { sourceX: 220, sourceY: 84, targetX: 400, targetY: 160, isBackEdge: false };

  function expectMonotonicX(path: string, sourceX: number, targetX: number) {
    // Ordered endpoints and control points make every quadratic segment monotonic in X.
    const xs = (path.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number).filter((_, index) => index % 2 === 0);
    expect(xs[0]).toBe(sourceX);
    expect(xs.at(-1)).toBe(targetX);
    for (let index = 1; index < xs.length; index++) expect(xs[index]).toBeGreaterThanOrEqual(xs[index - 1]);
  }

  it('routes a back edge below the endpoints with a rounded horizontal lane', () => {
    const result = buildWorkflowEdgePath(back);
    expect(result).toMatchObject({ isDetour: true, labelX: 354, labelY: 264, defaultLaneY: 264 });
    expect(result.path).toMatch(/^M 448 160 .*L 260 84$/);
    expect(result.path).toContain('Q 476 264 462 264 L 246 264 Q 232 264 232 250');
  });

  it('detours when the target is to the left even without an explicit back-edge flag', () => {
    const result = buildWorkflowEdgePath({ ...back, isBackEdge: false });
    expect(result).toEqual(buildWorkflowEdgePath(back));
  });

  it('separates back edges that share an approach column without baking spacing into the offset', () => {
    const first = buildWorkflowEdgePath(back);
    const second = buildWorkflowEdgePath({ ...back, backEdgeLane: 1, routeOffsetY: 8 });
    expect(second.defaultLaneY).toBe(first.defaultLaneY + 28);
    expect(second.labelY).toBe(second.defaultLaneY + 8);
    expect(second.path).toContain('Q 224 84 238 84');
  });

  it.each([75, -280])('moves the lane by exactly %s and allows a route above the cards', offset => {
    const result = buildWorkflowEdgePath({ ...back, routeOffsetY: offset });
    expect(result.labelY).toBe(result.defaultLaneY + offset);
    if (offset < 0) expect(result.labelY).toBeLessThan(Math.min(back.sourceY, back.targetY) - 60);
    expect(result.path).toContain(`Q 476 ${result.labelY} 462 ${result.labelY}`);
  });

  it('uses a midpoint step on forward edges without a manual bend', () => {
    const result = buildWorkflowEdgePath(forward);
    expect(result).toMatchObject({ isDetour: false, labelX: 310, labelY: 122, defaultLaneY: 122 });
    expectMonotonicX(result.path, 220, 400);
    expect(buildWorkflowEdgePath({ ...forward, routeOffsetY: 3 })).toEqual(result);
  });

  it.each([4.5, 12, 30, 40])('keeps rounded forward paths monotonic at a gap of %s px', gap => {
    const targetX = forward.sourceX + gap;
    for (const targetY of [44, 160]) {
      const result = buildWorkflowEdgePath({ ...forward, targetX, targetY });
      expect(result).toMatchObject({ isDetour: false, labelX: forward.sourceX + gap / 2 });
      expect(result.path).toContain('Q');
      expectMonotonicX(result.path, forward.sourceX, targetX);
    }
  });

  it('draws aligned handles as a single straight segment even in tight gaps', () => {
    const result = buildWorkflowEdgePath({ ...forward, targetX: 232, targetY: 84 });
    expect(result).toMatchObject({ path: 'M 220 84 L 232 84', isDetour: false, labelX: 226, labelY: 84 });
  });

  it.each([5, 12, 30, 40])('keeps a manually bent forward path monotonic at a gap of %s px', gap => {
    const targetX = forward.sourceX + gap;
    const result = buildWorkflowEdgePath({ ...forward, targetX, routeOffsetY: -64 });
    expect(result).toMatchObject({ isDetour: true, labelY: 58 });
    expectMonotonicX(result.path, forward.sourceX, targetX);
  });

  it('clamps the radius of tight forward bends and keeps the lane at the requested offset', () => {
    const result = buildWorkflowEdgePath({ ...forward, routeOffsetY: 42 });
    expect(result).toMatchObject({ isDetour: true, labelX: 310, labelY: 164, defaultLaneY: 122 });
    expect(result.path).toContain('Q 376 164 376 162 L 376 162 Q 376 160 378 160');
    expect(result.path).toMatch(/L 400 160$/);
  });
});

describe('computeNodeSnapAlignment', () => {
  const moving = { id: 'moving', x: 12.4, y: 115.6, width: 80, height: 100 };
  const reference = { id: 'reference', x: 200, y: 100, width: 100, height: 120 };

  it('favors center Y when its distance ties a different-height edge within 1.5 px', () => {
    const aligned = { id: 'also-aligned', x: -130, y: 109.75, width: 90, height: 100 };
    const unrelated = { id: 'unrelated', x: 1000, y: 100, width: 90, height: 175 };
    expect(computeNodeSnapAlignment(moving, [reference, aligned, unrelated])).toEqual({
      x: 12.4, y: 110, snappedX: false, snappedY: true,
      guides: [{ orientation: 'horizontal', position: 160, start: -154, end: 324 }],
    });
  });

  it('uses the nearer bottom edge when the center falls outside the tie distance', () => {
    const result = computeNodeSnapAlignment({ ...moving, y: 116.2 }, [reference]);
    expect(result.y).toBe(120);
    expect(result.guides[0]).toMatchObject({ orientation: 'horizontal', position: 220 });
  });

  it.each([[103, 100, 100], [164, 160, 240]])(
    'snaps Y from %s to %s when only the top or bottom anchor is close', (y, snappedY, guideY) => {
      const result = computeNodeSnapAlignment({ ...moving, y, height: 80 }, [{ ...reference, height: 140 }]);
      expect(result.y).toBe(snappedY);
      expect(result.guides[0]).toMatchObject({ orientation: 'horizontal', position: guideY });
    },
  );

  it.each([[304, 300, 300], [324, 320, 350], [335, 340, 400]])(
    'snaps X from %s to %s using the matching left, center or right anchor', (x, snappedX, guideX) => {
      const result = computeNodeSnapAlignment({ ...moving, x, y: 260, width: 60 }, [{ ...reference, x: 300 }]);
      expect(result).toEqual({
        x: snappedX, y: 260, snappedX: true, snappedY: false,
        guides: [{ orientation: 'vertical', position: guideX, start: 76, end: 384 }],
      });
    },
  );

  it('uses the snapped position on both axes when computing spans', () => {
    const dragged = { ...moving, x: 205, y: 94, width: 100, height: 120 };
    expect(computeNodeSnapAlignment(dragged, [dragged, reference])).toEqual({
      x: 200, y: 100, snappedX: true, snappedY: true,
      guides: [
        { orientation: 'horizontal', position: 160, start: 176, end: 324 },
        { orientation: 'vertical', position: 200, start: 76, end: 244 },
      ],
    });
  });

  it('snaps at the threshold and keeps unsnapped coordinates when a match is just outside', () => {
    const atLimit = { ...reference, id: 'moving', x: 20.25, y: reference.y + ALIGNMENT_SNAP_THRESHOLD };
    expect(computeNodeSnapAlignment(atLimit, [reference]).y).toBe(reference.y);
    const outside = { ...atLimit, y: atLimit.y + 0.25 };
    expect(computeNodeSnapAlignment(outside, [reference, outside])).toEqual({
      x: outside.x, y: outside.y, snappedX: false, snappedY: false, guides: [],
    });
  });
});

describe('validateWorkflowPreset', () => {
  it('accepts the five built-ins, including cycles with implicit limits', () => {
    expect(builtInWorkflowPresets()).toHaveLength(5);
    for (const preset of builtInWorkflowPresets()) {
      expect(validateWorkflowPreset(preset)).toEqual({ valid: true, issues: [] });
      expect(validateWorkflowPreset({ ...preset, edges: preset.edges.map(edge => ({ ...edge, maxTraversals: undefined })) }).valid).toBe(true);
    }
  });

  it.each([
    ['missing_start', linear('finalize')],
    ['duplicate_start', linear('start', 'start', 'finalize')],
    ['missing_finalize', linear('start', 'peer_critique')],
    ['dead_end_node', { ...linear('start', 'blind_draft', 'finalize'), edges: [
      { id: 'draft', source: 'n0', target: 'n1' }, { id: 'end', source: 'n0', target: 'n2' },
    ] }],
    ['missing_approved_branch', { ...linear('start', 'consensus_vote', 'finalize'), edges: [
      { id: 'draft', source: 'n0', target: 'n1' }, { id: 'rejected', source: 'n1', target: 'n2', sourceHandle: 'rejected' },
    ] }],
    ['invalid_edge_reference', { ...linear('start', 'finalize'), edges: [{ id: 'bad', source: 'n0', target: 'unknown' }] }],
    ['invalid_self_loop', { ...linear('start', 'finalize'), edges: [{ id: 'bad', source: 'n0', target: 'n0' }] }],
  ] satisfies Array<[string, Pick<SaveWorkflowInput, 'nodes' | 'edges'>]>)('reports %s', (code, preset) => {
    const result = validateWorkflowPreset(preset);
    expect(result.valid).toBe(false);
    expect(result.issues).toContainEqual(expect.objectContaining({ severity: 'error', code }));
  });

  it('warns about unreachable nodes and missing rejected branches', () => {
    const preset = addVote('unanimous');
    preset.nodes.push({ ...preset.nodes[1], id: 'orphan' });
    const result = validateWorkflowPreset(preset);
    expect(result.valid).toBe(true);
    expect(result.issues).toEqual([
      expect.objectContaining({ severity: 'warning', code: 'unreachable_node', nodeId: 'orphan' }),
      expect.objectContaining({ severity: 'warning', code: 'missing_rejected_branch', nodeId: 'n3' }),
    ]);
  });

  it('treats the advance vote as a two-way branch and validates its loop-back', () => {
    expect(workflowNodeMetadata('advance_vote').outputs.map(output => output.handle)).toEqual(['approved', 'rejected']);
    const preset = linear('start', 'free_discussion', 'advance_vote', 'finalize');
    expect(validateWorkflowPreset(preset).issues).toEqual([
      expect.objectContaining({ severity: 'warning', code: 'missing_rejected_branch', nodeId: 'n2' }),
    ]);
    preset.edges.push({ id: 'back', source: 'n2', target: 'n1', sourceHandle: 'rejected' });
    expect(validateWorkflowPreset(preset)).toMatchObject({ valid: true, issues: [] });
    expect(WorkflowPresetSchema.safeParse({ ...preset, id: 'x', isBuiltIn: false, createdAt: 1, updatedAt: 1,
      nodes: preset.nodes.map(node => node.type === 'free_discussion' ? { ...node, config: { maxPasses: 11 } } : node) }).success).toBe(false);
  });
});

describe('workflow storage and execution', () => {
  let directory: string;
  let store: WorkflowStore;
  let sessions: ParliamentStore;
  let orchestrator: ParliamentOrchestrator | undefined;
  let events: ParliamentStreamEvent[];

  beforeEach(() => {
    directory = mkdtempSync(path.join(tmpdir(), 'parliament-workflow-'));
    store = new WorkflowStore(directory);
    sessions = new ParliamentStore(directory);
    events = [];
  });

  afterEach(async () => {
    await orchestrator?.disposeAll();
    orchestrator = undefined;
    rmSync(directory, { recursive: true, force: true });
  });

  function useAdapter(adapter: HarnessAdapter, withStore = true): ParliamentOrchestrator {
    orchestrator = new ParliamentOrchestrator(new HarnessRegistry([adapter]), sessions, event => events.push(event), directory, withStore ? store : undefined);
    return orchestrator;
  }

  async function state(id: string, predicate: (session: ParliamentSession) => boolean): Promise<ParliamentSession> {
    return vi.waitFor(() => {
      const session = orchestrator!.getSession(id)!;
      expect(predicate(session), `phase=${session.phase} node=${session.currentNodeLabel} error=${session.error}`).toBe(true);
      return session;
    }, { timeout: 2000, interval: 10 });
  }

  const completed = (session: ParliamentSession) => session.phase === 'completed';

  it('writes versioned custom presets atomically and protects built-ins', () => {
    expect(store.listPresets().map(preset => preset.id)).toEqual(builtInWorkflowPresets().map(preset => preset.id));
    const source = store.getPreset(DEFAULT_WORKFLOW_ID)!;
    source.nodes[0].label = 'mutated locally';
    expect(store.getPreset(DEFAULT_WORKFLOW_ID)?.nodes[0].label).toBe('议题立项');
    expect(() => store.savePreset(source)).toThrow('只读');
    expect(() => store.deletePreset(DEFAULT_WORKFLOW_ID)).toThrow('不能删除');
    expect(() => store.savePreset(linear('start'))).toThrow('终审定稿');
    expect(() => store.savePreset({ ...linear('start', 'finalize'), id: '../outside' })).toThrow('ID 无效');

    const saved = store.savePreset(linear('start', 'finalize'));
    const updated = store.savePreset({ ...saved, version: 999, name: '改名' });
    const duplicate = store.duplicatePreset(updated.id);
    const fromDisk = new WorkflowStore(directory);
    expect(updated).toMatchObject({ name: '改名', version: 2, createdAt: saved.createdAt });
    expect(fromDisk.getPreset(updated.id)).toEqual(updated);
    expect(duplicate).toMatchObject({ version: 1, name: '改名 (副本)', nodes: updated.nodes, isBuiltIn: false });
    expect(duplicate.id).not.toBe(saved.id);
    expect(readdirSync(path.join(directory, 'workflows')).sort()).toEqual([`${saved.id}.json`, `${duplicate.id}.json`].sort());
    expect(fromDisk.listPresets()).toHaveLength(7);
    expect(fromDisk.deletePreset(saved.id)).toBe(true);
    expect(fromDisk.deletePreset(saved.id)).toBe(false);
    expect(fromDisk.resolvePreset(saved.id).id).toBe(DEFAULT_WORKFLOW_ID);
  });

  it('chains blind draft, critique and round robin directly into finalization', async () => {
    const test = scripted((member, task) => `${task}: ${member}`);
    const engine = useAdapter(test.adapter);
    const preset = store.savePreset(linear('start', 'blind_draft', 'peer_critique', 'round_robin', 'finalize'));
    const { id } = await engine.createSession({ ...input, workflowId: preset.id, autoStart: true });
    const session = await state(id, completed);
    expect(test.calls.filter(call => call.task === 'critique')[0].prompt).toContain('blind_draft: 蓝队');
    const speakers = test.calls.filter(call => call.task === 'round_robin');
    expect(speakers[0].prompt).toContain('critique: 红队');
    expect(speakers[1].prompt).toContain('round_robin: 蓝队');
    expect(session.deliverable?.markdown).toContain('round_robin: 评审');
    expect(session.stopReason).toBe('workflow_completed');
    expect(session.messages.filter(message => message.senderType === 'agent').every(message => message.nodeId && message.nodeLabel)).toBe(true);
    expect(session.currentNodeId).toBe('n4');
    expect(test.dispose).toHaveBeenCalledTimes(3);
  });

  it('votes on a generated candidate when the graph has no moderator synthesis', async () => {
    const test = scripted((member, task) => task === 'vote' ? vote(true) : `${task}: ${member}`);
    const engine = useAdapter(test.adapter);
    const preset = store.savePreset(addVote('unanimous'));
    const { id } = await engine.createSession({ ...input, autoStart: true, workflowId: preset.id });
    const session = await state(id, completed);
    const prompts = test.calls.filter(call => call.task === 'vote').map(call => call.prompt);
    expect(prompts).toHaveLength(3);
    expect(prompts.every(prompt => prompt.includes('critique: 蓝队') && !prompt.includes('(draft pending)'))).toBe(true);
    expect(session).toMatchObject({ stopReason: 'consensus', currentNodeLabel: '终审定稿' });
    expect(session.deliverable?.markdown).toContain('critique: 评审');
  });

  it('runs quick-roundtable in speaking order using the built-in lookup', async () => {
    const test = scripted((member, task) => task === 'moderate' ? draft('# 汇总') : `圆桌发言「${member}」`);
    const engine = useAdapter(test.adapter, false);
    const { id } = await engine.createSession({ ...input, autoStart: true, workflowId: 'quick-roundtable' });
    const session = await state(id, completed);
    const speakers = test.calls.filter(call => call.task === 'round_robin');
    expect(speakers.map(call => call.member)).toEqual(['蓝队', '红队', '评审']);
    expect(speakers[0].prompt).not.toContain('圆桌发言「红队」');
    expect(speakers[1].prompt).toContain('圆桌发言「蓝队」');
    expect(speakers[2].prompt).toContain('圆桌发言「红队」');
    expect(session.deliverable?.markdown).toBe('# 汇总');
    expect(test.calls.some(call => call.task === 'finalize')).toBe(false);
  });

  it.each([['majority', 'consensus'], ['supermajority', 'consensus'], ['unanimous', 'max_rounds']] as const)(
    'applies the %s threshold and bounds repeated rejection', async (rule, expected) => {
      const test = scripted((member, task) => task === 'vote' ? vote(member !== '红队') : '候选意见');
      const engine = useAdapter(test.adapter);
      const preset = store.savePreset(addVote(rule, 2));
      const { id } = await engine.createSession({ ...input, maxRounds: 5, autoStart: true, workflowId: preset.id });
      const session = await state(id, completed);
      expect(session.stopReason).toBe(expected);
      expect(test.calls.filter(call => call.task === 'vote')).toHaveLength(expected === 'max_rounds' ? 9 : 3);
      expect(session.deliverable?.markdown).toContain('候选意见');
    },
  );

  it.each([['majority', 'consensus'], ['supermajority', 'workflow_completed']] as const)(
    'distinguishes 3 of 5 approvals under %s', async (rule, expected) => {
      const test = scripted((member, task) => task === 'vote' ? vote(!member.startsWith('异议')) : '候选意见');
      const engine = useAdapter(test.adapter);
      const preset = store.savePreset(addVote(rule));
      const members = [...input.members!, { ...member, displayName: '异议一' }, { ...member, displayName: '异议二' }];
      const { id } = await engine.createSession({ ...input, members, autoStart: true, workflowId: preset.id });
      const session = await state(id, completed);
      expect(session.stopReason).toBe(expected);
      expect(test.calls.filter(call => call.task === 'vote')).toHaveLength(5);
    },
  );

  it('rejects an otherwise unanimous vote with a blocker and uses the session cap when the edge has none', async () => {
    const test = scripted((member, task) => task === 'vote' ? vote(true, member === '红队' ? ['未覆盖回退'] : []) : '候选意见');
    const engine = useAdapter(test.adapter);
    const graph = addVote('unanimous', 1);
    delete graph.edges.at(-1)!.maxTraversals;
    const preset = store.savePreset(graph);
    const { id } = await engine.createSession({ ...input, autoStart: true, workflowId: preset.id, maxRounds: 1 });
    const session = await state(id, completed);
    expect(session.stopReason).toBe('max_rounds');
    expect(test.calls.filter(call => call.task === 'vote')).toHaveLength(6);
    expect(session.deliverable?.markdown).toContain('候选意见');
  });

  it('runs an open floor until a silent pass and hands on only the revised input and the memo', async () => {
    const floor = (value: object, prose = '') => [prose, block('parliament_floor', value)].filter(Boolean).join('\n\n');
    const test = scripted((member, task, prompt) => {
      if (task === 'free_discussion') {
        if (prompt.includes('pass 1 of') && member === '蓝队') {
          return floor({ speak: true, input: '# 改写稿\n\n```sh\nrollback\n```', memo: '备忘：先做数据快照' }, '秘密发言：回退前先快照');
        }
        if (prompt.includes('pass 1 of') && member === '红队') return '我补一句，没有协议块也算发言';
        return floor({ speak: false });
      }
      if (task === 'custom_stage') disposedBeforeNextStage ??= test.dispose.mock.calls.length;
      return `${task}: ${member}`;
    });
    let disposedBeforeNextStage: number | undefined;
    const engine = useAdapter(test.adapter);
    const preset = store.savePreset(linear('start', 'blind_draft', 'free_discussion', 'custom_stage', 'finalize'));
    const { id } = await engine.createSession({ ...input, workflowId: preset.id, autoStart: true });
    const session = await state(id, completed);

    const turns = test.calls.filter(call => call.task === 'free_discussion');
    expect(turns).toHaveLength(6);
    expect(turns[0].prompt).toContain('blind_draft: 蓝队');
    expect(turns[1].prompt).toContain('秘密发言');
    expect(turns[1].prompt).toContain('备忘：先做数据快照');
    expect(turns[1].prompt).not.toContain('parliament_floor\n{"speak":true');
    const later = test.calls.find(call => call.task === 'custom_stage')!.prompt;
    expect(later).toContain('备忘：先做数据快照');
    expect(later).not.toContain('秘密发言');
    expect(later).not.toContain('没有协议块也算发言');

    const memo = session.messages.find(message => message.floor?.kind === 'memo')!;
    expect(memo).toMatchObject({ senderType: 'system', content: '备忘：先做数据快照',
      floor: { kind: 'memo', passes: 2, speeches: 2, inputChanged: true } });
    expect(session.messages.filter(message => message.floor?.kind === 'pass')).toHaveLength(4);
    expect(session.deliverableHistory.some(version => version.markdown.startsWith('# 改写稿'))).toBe(true);
    // The floor's participants start their next stage from a fresh harness session.
    expect(disposedBeforeNextStage).toBe(3);
  });

  it('closes an open floor at its pass cap even when everyone keeps talking', async () => {
    const test = scripted((member, task) => task === 'free_discussion'
      ? `还有话说：${member}\n\n${block('parliament_floor', { speak: true })}` : `${task}: ${member}`);
    const engine = useAdapter(test.adapter);
    const graph = linear('start', 'free_discussion', 'finalize');
    graph.nodes[1].config.maxPasses = 2;
    const preset = store.savePreset(graph);
    const { id } = await engine.createSession({ ...input, workflowId: preset.id, autoStart: true });
    const session = await state(id, completed);
    expect(test.calls.filter(call => call.task === 'free_discussion')).toHaveLength(6);
    expect(session.messages.find(message => message.floor?.kind === 'memo')).toMatchObject({
      floor: { passes: 2, speeches: 6, inputChanged: false },
    });
  });

  it('routes an advance vote to refine again, then moves on once the majority is satisfied', async () => {
    let round = 0;
    const test = scripted((member, task) => {
      if (task === 'blind_draft' && member === '蓝队') round++;
      if (task === 'advance_vote') return round === 1 && member !== '蓝队' ? vote(false, ['缺少回退演练']) : vote(true);
      return `${task}: ${member} 第${round}版`;
    });
    const engine = useAdapter(test.adapter);
    const graph = linear('start', 'blind_draft', 'advance_vote', 'finalize');
    graph.edges.push({ id: 'refine', source: 'n2', target: 'n1', sourceHandle: 'rejected', maxTraversals: 2 });
    const preset = store.savePreset(graph);
    const { id } = await engine.createSession({ ...input, workflowId: preset.id, autoStart: true });
    const session = await state(id, completed);
    const prompts = test.calls.filter(call => call.task === 'advance_vote').map(call => call.prompt);
    expect(prompts).toHaveLength(6);
    expect(prompts[0]).toContain('blind_draft: 蓝队 第1版');
    expect(prompts[3]).toContain('blind_draft: 蓝队 第2版');
    expect(test.calls.filter(call => call.task === 'blind_draft')).toHaveLength(6);
    const votes = session.messages.flatMap(message => message.vote ? [message.vote] : []);
    expect(votes).toHaveLength(6);
    expect(votes.every(entry => entry.kind === 'advance')).toBe(true);
    expect(session.stopReason).toBe('workflow_completed');
  });

  it('answers directly after a run: the moderator by default, an @-mentioned member when named, without running the council', async () => {
    const test = scripted((member, task, prompt) => task === 'direct_reply' ? `直接回答：${member}` : `${task}: ${member}`);
    const engine = useAdapter(test.adapter);
    const preset = store.savePreset(linear('start', 'blind_draft', 'finalize'));
    const { id } = await engine.createSession({ ...input, workflowId: preset.id, autoStart: true });
    const finished = await state(id, completed);
    const deliverable = finished.deliverable?.markdown;
    const councilCalls = test.calls.length;
    // The first delivery switches the chamber to direct chat on its own
    expect(finished.conversationMode).toBe('direct');

    const references = [
      { source: 'Deliverable v2', start: 2, length: 4, text: '引用片段' },
      { source: 'Diff: src/a.ts', start: 0, length: 4, text: '-a\n+b' },
    ];
    await engine.dispatchPrompt(id, { message: '为什么这么设计？', references });
    expect(engine.busy).toBe(true);
    await state(id, session => session.phase === 'completed' && session.messages.at(-1)?.content === '直接回答：主持');
    await engine.dispatchPrompt(id, { message: '@红队 你同意吗' });
    const session = await state(id, session => session.phase === 'completed' && session.messages.at(-1)?.content === '直接回答：红队');

    const direct = test.calls.slice(councilCalls);
    expect(direct.map(call => [call.member, call.task])).toEqual([['主持', 'direct_reply'], ['红队', 'direct_reply']]);
    expect(engine.busy).toBe(false);
    expect(direct[0].prompt).toContain('Reference 1 from Deliverable v2');
    expect(direct[0].prompt).toContain('> 引用片段');
    expect(direct[0].prompt).toContain('Reference 2 from Diff: src/a.ts');
    expect(direct[0].prompt).toContain('> -a\n> +b');
    expect(session.messages.at(-4)).toMatchObject({ content: '为什么这么设计？', references });
    expect(direct[1].prompt).toContain('为什么这么设计？');
    expect(direct[1].prompt).toContain('直接回答：主持');
    expect(session.messages.slice(-4).map(message => message.phase)).toEqual(['direct_reply', 'direct_reply', 'direct_reply', 'direct_reply']);
    expect(session.deliverable?.markdown).toBe(deliverable);
    expect(session.stopReason).toBe(finished.stopReason);

    await engine.updateSession(id, { workflowId: preset.id });
    expect(engine.getSession(id)?.conversationMode).toBe('council');
    // A council run the user asked for again does not flip the chamber back to direct chat
    await engine.dispatchPrompt(id, { message: '再完整打磨一轮' });
    const rerun = await state(id, session => session.phase === 'completed' && test.calls.length > councilCalls + 2);
    expect(rerun.conversationMode).toBe('council');
  });

  it('stops a direct reply without ending the finished run', async () => {
    let release!: () => void;
    const hold = new Promise<void>(resolve => { release = resolve; });
    const test = scripted((member, task) => `${task}: ${member}`);
    const send = test.adapter.createSession.bind(test.adapter);
    test.adapter.createSession = async config => {
      const session = await send(config);
      const sendTurn = session.sendTurn.bind(session);
      session.sendTurn = async (prompt, callbacks, signal, attachments) => {
        if (prompt.startsWith('Parliament task: direct_reply')) {
          await new Promise<void>((resolve, reject) => {
            void hold.then(resolve);
            signal?.addEventListener('abort', () => reject(new Error('aborted')));
          });
        }
        return sendTurn(prompt, callbacks, signal, attachments);
      };
      return session;
    };
    const engine = useAdapter(test.adapter);
    const preset = store.savePreset(linear('start', 'blind_draft', 'finalize'));
    const { id } = await engine.createSession({ ...input, workflowId: preset.id, autoStart: true });
    await state(id, completed);
    await engine.updateSession(id, { conversationMode: 'direct' });
    await engine.dispatchPrompt(id, { message: '还在吗' });
    await state(id, session => session.phase === 'direct_reply');
    await expect(engine.dispatchPrompt(id, { message: '再问一句' })).rejects.toThrow();
    await engine.stopSession(id);
    const session = await state(id, completed);
    expect(session.messages.at(-1)).toMatchObject({ phase: 'direct_reply', error: 'Turn interrupted' });
    release();
  });

  it('accepts a reply whose CLI never ends the turn once its protocol block is written and output goes quiet', async () => {
    const test = scripted();
    const send = test.adapter.createSession.bind(test.adapter);
    let hung = 0;
    test.adapter.createSession = async config => {
      const session = await send(config);
      const sendTurn = session.sendTurn.bind(session);
      session.sendTurn = async (prompt, callbacks, signal, attachments) => {
        if (prompt.startsWith('Parliament task: vote') && config.memberName === '红队') {
          // Writes a complete vote, then never reports the end of the turn.
          hung += 1;
          callbacks?.onDelta?.(`看过了。\n${vote(true)}`);
          return new Promise((_resolve, reject) => signal?.addEventListener('abort', () => reject(new Error('aborted'))));
        }
        return sendTurn(prompt, callbacks, signal, attachments);
      };
      return session;
    };
    const engine = useAdapter(test.adapter);
    engine.timing.settleMs = 30;
    const preset = store.savePreset(addVote('unanimous'));
    const { id } = await engine.createSession({ ...input, workflowId: preset.id, autoStart: true });
    const session = await state(id, completed);
    expect(hung).toBe(1);
    const accepted = session.messages.find(message => message.senderName === '红队' && message.phase === 'consensus_gate');
    expect(accepted?.error).toBeUndefined();
    expect(session.votes[accepted!.memberId!]?.verdict).toBe('approve');
    expect(test.dispose).toHaveBeenCalled();
  });

  it('gives up on a turn that produces no output at all', async () => {
    const test = scripted();
    const send = test.adapter.createSession.bind(test.adapter);
    test.adapter.createSession = async config => {
      const session = await send(config);
      const sendTurn = session.sendTurn.bind(session);
      session.sendTurn = async (prompt, callbacks, signal, attachments) => {
        if (prompt.startsWith('Parliament task: blind_draft') && config.memberName === '蓝队') {
          return new Promise((_resolve, reject) => signal?.addEventListener('abort', () => reject(new Error('aborted'))));
        }
        return sendTurn(prompt, callbacks, signal, attachments);
      };
      return session;
    };
    const engine = useAdapter(test.adapter);
    engine.timing.settleMs = 20;
    engine.timing.stallMs = 60;
    const preset = store.savePreset(linear('start', 'blind_draft', 'finalize'));
    const { id } = await engine.createSession({ ...input, workflowId: preset.id, autoStart: true });
    const session = await state(id, completed);
    const stalled = session.messages.find(message => message.senderName === '蓝队' && message.phase === 'blind_draft');
    expect(stalled?.error).toContain('蓝队');
  });

  it('enforces the global step cap even without a cycle', async () => {
    const test = scripted();
    const engine = useAdapter(test.adapter);
    const stages = Array.from({ length: 24 }, (): WorkflowNodeType => 'custom_stage');
    const preset = store.savePreset(linear('start', ...stages, 'finalize'));
    const { id } = await engine.createSession({ ...input, autoStart: true, workflowId: preset.id, maxRounds: 1 });
    const session = await state(id, completed);
    expect(session.stopReason).toBe('max_rounds');
    expect(session.currentNodeId).toBe('n19');
    expect(test.calls).toHaveLength(19 * 3);
  });

  it('runs red then blue, waits for a rejection and resumes the same graph until approval', async () => {
    const test = scripted((member, task) => {
      if (task === 'red_team') return `攻防质疑：${member}`;
      if (task === 'moderate') return draft('# 攻防修订稿');
      return `回复：${member}`;
    });
    const engine = useAdapter(test.adapter);
    const preset = store.duplicatePreset('red-blue-human-gate');
    const { id } = await engine.createSession({ ...input, autoStart: true, workflowId: preset.id });
    const first = await state(id, session => Boolean(session.pendingHumanGate));
    expect(first.phase).toBe('paused');
    expect(sessions.getSession(id)?.pendingHumanGate?.nodeLabel).toBe('人类拍板');
    expect(first.deliverable?.markdown).toBe('# 攻防修订稿');
    expect(test.calls.find(call => call.task === 'red_team')?.member).toBe('红队');
    expect(test.calls.find(call => call.task === 'blue_team')?.prompt).toContain('攻防质疑：红队');
    expect((await engine.resumeSession(id)).phase).toBe('paused');

    store.savePreset({ ...preset, name: '后来编辑的版本' });
    await engine.updateSession(id, { workflowId: 'quick-roundtable' });
    await engine.resolveHumanGate(id, 'reject', '补充降级方案');
    const second = await state(id, session => Boolean(session.pendingHumanGate) && session.currentRound > first.currentRound);
    // One send-back is one more round, though it passes the debate, the revision and the gate again
    expect([first.currentRound, second.currentRound]).toEqual([1, 2]);
    expect(second.workflowSnapshot).toEqual(first.workflowSnapshot);
    expect(test.calls.filter(call => call.task === 'red_team')[1].prompt).toContain('补充降级方案');
    await engine.resolveHumanGate(id, 'approve');
    const done = await state(id, completed);
    expect(done).toMatchObject({ pendingHumanGate: null, stopReason: 'consensus', currentNodeLabel: '终审定稿' });
    const pausedRounds = events.flatMap(event => event.type === 'session_updated' && event.session.pendingHumanGate ? [event.session.currentRound] : []);
    expect([...new Set(pausedRounds)]).toEqual([first.currentRound, second.currentRound]);
    await expect(engine.resolveHumanGate(id, 'approve')).rejects.toThrow('没有等待拍板');
    await engine.dispatchPrompt(id, { message: '继续补充交付验收' });
    const followUp = await state(id, session => completed(session) && session.workflowSnapshot?.id === 'quick-roundtable');
    expect(followUp.currentRound).toBe(1);
    expect(followUp.stopReason).toBe('workflow_completed');
  });

  it('continues each seat in its own CLI conversation across runs of one session', async () => {
    const test = scripted();
    const opened: Array<{ member: string; resumeId?: string }> = [];
    let threads = 0;
    const adapter: HarnessAdapter = {
      ...test.adapter,
      async createSession(config) {
        opened.push({ member: config.memberName, resumeId: config.resumeId });
        const session = await test.adapter.createSession(config);
        return { ...session, resumeId: config.resumeId ?? `thread-${++threads}` };
      },
    };
    const engine = useAdapter(adapter);
    const { id } = await engine.createSession({ ...input, autoStart: true, workflowId: 'quick-roundtable' });
    const first = await state(id, completed);
    const firstThreads = { ...first.agentThreads };
    expect(Object.keys(firstThreads)).toHaveLength(input.members!.length);
    expect(opened.every(entry => entry.resumeId === undefined)).toBe(true);

    opened.length = 0;
    await engine.dispatchPrompt(id, { message: '再补充一下', workflowId: 'quick-roundtable' });
    const asked = (session: ParliamentSession) => session.messages.filter(message => message.senderType === 'user').length;
    const second = await state(id, session => completed(session) && asked(session) === asked(first) + 1);
    expect(opened.map(entry => entry.resumeId).sort()).toEqual(Object.values(firstThreads).map(thread => thread.id).sort());
    expect(second.agentThreads).toEqual(firstThreads);

    // A seat whose model changed starts a new conversation; the others carry on
    const edited = second.members.find(seat => seat.displayName === '评审')!;
    await engine.updateSession(id, { members: second.members.map(seat => seat.id === edited.id ? { ...seat, modelId: 'other' } : seat) });
    opened.length = 0;
    await engine.dispatchPrompt(id, { message: '最后确认', workflowId: 'quick-roundtable' });
    const third = await state(id, session => completed(session) && asked(session) === asked(first) + 2);
    expect(opened.find(entry => entry.member === '评审')?.resumeId).toBeUndefined();
    expect(opened.filter(entry => entry.resumeId).length).toBe(input.members!.length - 1);
    expect(third.agentThreads?.[edited.id]?.id).not.toBe(firstThreads[edited.id].id);
  });

  it('routes a regular chat reply through the rejected handle and can stop while waiting', async () => {
    const test = scripted();
    const engine = useAdapter(test.adapter);
    const preset = store.savePreset(linear('start', 'human_gate', 'finalize'));
    preset.edges.push({ id: 'revise', source: 'n1', target: 'n1', sourceHandle: 'rejected', maxTraversals: 1 });
    store.savePreset(preset);
    const { id } = await engine.createSession({ ...input, autoStart: true, workflowId: preset.id });
    await state(id, session => Boolean(session.pendingHumanGate));
    await engine.dispatchPrompt(id, { message: '请补充影响范围' });
    const paused = await state(id, session => Boolean(session.pendingHumanGate) && session.currentRound === 2);
    expect(paused.messages.find(message => message.senderType === 'user')).toMatchObject({ content: '请补充影响范围', nodeId: 'n1' });
    const stopped = await engine.stopSession(id);
    expect(stopped).toMatchObject({ phase: 'stopped', pendingHumanGate: null, stopReason: 'stopped_by_user' });
  });

  it('uses the moderator as blue defender when the only voting member is red', async () => {
    const test = scripted();
    const engine = useAdapter(test.adapter);
    const graph = linear('start', 'adversarial_debate', 'finalize');
    graph.nodes[1].config.debateExchanges = 2;
    const preset = store.savePreset(graph);
    const { id } = await engine.createSession({ ...input, members: input.members!.slice(0, 2), autoStart: true, workflowId: preset.id });
    await state(id, completed);
    expect(test.calls.map(({ member, task }) => [member, task])).toEqual([
      ['蓝队', 'red_team'], ['主持', 'blue_team'], ['蓝队', 'red_team'], ['主持', 'blue_team'],
    ]);
  });

  it('clears a stale graph gate when reopening an interrupted session from disk', async () => {
    const test = scripted();
    const engine = useAdapter(test.adapter);
    const preset = store.savePreset(linear('start', 'human_gate', 'finalize'));
    const { id } = await engine.createSession({ ...input, workflowId: preset.id });
    const stored = engine.getSession(id)!;
    sessions.saveSession({ ...stored, phase: 'paused', workflowSnapshot: preset,
      pendingHumanGate: { nodeId: 'n1', nodeLabel: '人类拍板', prompt: '请确认', requestedAt: Date.now() } });
    const recovered = useAdapter(test.adapter);
    expect(recovered.getSession(id)).toMatchObject({ phase: 'stopped', stopReason: 'interrupted_by_shutdown', pendingHumanGate: null });
    await recovered.dispatchPrompt(id, { message: '重启流程' });
    await state(id, session => Boolean(session.pendingHumanGate));
    await recovered.resolveHumanGate(id, 'approve');
    expect((await state(id, completed)).stopReason).toBe('consensus');
  });

  it('opens a persisted pre-workflow session on the legacy default path', async () => {
    const test = scripted((_member, task) => {
      if (task === 'moderate') return block('parliament_control', {
        action: 'CALL_VOTE', summary: '候选方案', deliverableMarkdown: '# 原有会话草稿',
      });
      if (task === 'vote') return vote(true);
      return '已评审';
    });
    const engine = useAdapter(test.adapter);
    const old = await engine.createSession(input);
    delete old.workflowId;
    sessions.saveSession(old);
    await engine.startSession(old.id);
    const session = await state(old.id, completed);
    expect(session).toMatchObject({
      workflowId: DEFAULT_WORKFLOW_ID, stopReason: 'consensus', currentNodeLabel: '终审定稿',
      deliverable: { markdown: '# 原有会话草稿' },
    });
    expect(test.calls.filter(call => call.task === 'finalize')).toHaveLength(1);
  });

  it('expands all custom stage variables and updates the candidate from its control block', async () => {
    const test = scripted((_member, task) => task === 'moderate' ? draft('# 基线草稿')
      : task === 'custom_stage' ? draft('# 自定义结果') : '独立意见');
    const engine = useAdapter(test.adapter);
    const graph = linear('start', 'blind_draft', 'moderator_synthesize', 'custom_stage', 'finalize');
    graph.nodes[3].config = {
      participants: 'role_match', roleKeyword: '蓝队', updateDeliverable: true,
      promptTemplate: '议题={{topic}} | 验收={{criteria}} | 草稿={{deliverable}} | 上一环节={{last_stage}}',
    };
    const preset = store.savePreset(graph);
    const { id } = await engine.createSession({ ...input, autoStart: true, workflowId: preset.id });
    const session = await state(id, completed);
    const calls = test.calls.filter(call => call.task === 'custom_stage');
    expect(calls.map(call => call.member)).toEqual(['蓝队']);
    expect(calls[0].prompt).toContain('议题=设计回退流程 | 验收=覆盖数据恢复 | 草稿=# 基线草稿 | 上一环节=## 主持');
    expect(calls[0].prompt).not.toContain('{{');
    expect(session.deliverable?.markdown).toBe('# 自定义结果');
  });
});
