import { z } from 'zod';
import { t, type MessageKey } from './i18n';

const nodeTypes = [
  'start', 'blind_draft', 'round_robin', 'free_discussion', 'peer_critique', 'adversarial_debate', 'custom_stage',
  'moderator_synthesize', 'consensus_vote', 'advance_vote', 'human_gate', 'finalize',
  // Code sessions: members edit the workspace, and the app runs the project's checks
  'implement', 'run_checks',
] as const;

export type WorkflowNodeType = typeof nodeTypes[number];
export type WorkflowNodeCategory = 'lifecycle' | 'collaboration' | 'governance' | 'control';

export const FREE_DISCUSSION_MAX_PASSES_LIMIT = 10;
export const FREE_DISCUSSION_DEFAULT_MAX_PASSES = 5;
export const CHECK_DEFAULT_TIMEOUT_MINUTES = 10;
export const CHECK_MAX_TIMEOUT_MINUTES = 120;

const configSchema = z.object({
  /** Code sessions: writers are the developer seats, reviewers the reviewer seats. Discussions: seats with and without write access */
  participants: z.enum(['non_moderators', 'all', 'moderator', 'role_match', 'writers', 'reviewers']).optional(),
  roleKeyword: z.string().optional(),
  executionMode: z.enum(['parallel', 'sequential']).optional(),
  promptTemplate: z.string().optional(),
  critiqueTarget: z.enum(['deliverable_and_last', 'last_stage', 'deliverable']).optional(),
  strictness: z.enum(['constructive', 'strict']).optional(),
  redTeamKeyword: z.string().optional(),
  debateExchanges: z.number().int().min(1).max(3).optional(),
  updateDeliverable: z.boolean().optional(),
  approvalRule: z.enum(['unanimous', 'majority', 'supermajority']).optional(),
  humanPrompt: z.string().optional(),
  runModeratorSignoff: z.boolean().optional(),
  /** Open floor: safety cap on how many times the floor goes round before it closes anyway */
  maxPasses: z.number().int().min(1).max(FREE_DISCUSSION_MAX_PASSES_LIMIT).optional(),
  /** Checks: the shell command to run in the workspace; empty = detect it from the project */
  command: z.string().optional(),
  timeoutMinutes: z.number().int().min(1).max(CHECK_MAX_TIMEOUT_MINUTES).optional(),
});

const sourceHandleSchema = z.enum(['default', 'approved', 'rejected']);
const nodeSchema = z.object({
  id: z.string().min(1),
  type: z.enum(nodeTypes),
  label: z.string().trim().min(1),
  position: z.object({ x: z.number().finite(), y: z.number().finite() }),
  config: configSchema,
});
export const WORKFLOW_ROUTE_OFFSET_LIMIT = 1200;
export const WORKFLOW_COLUMN_STEP = 316;
export const WORKFLOW_ROW_STEP = 184;

const edgeSchema = z.object({
  id: z.string().min(1),
  source: z.string().min(1),
  sourceHandle: sourceHandleSchema.optional(),
  target: z.string().min(1),
  label: z.string().optional(),
  maxTraversals: z.number().int().positive().optional(),
  routeOffsetY: z.number().finite().min(-WORKFLOW_ROUTE_OFFSET_LIMIT).max(WORKFLOW_ROUTE_OFFSET_LIMIT).optional(),
});

export const WorkflowPresetSchema = z.object({
  id: z.string().regex(/^[a-zA-Z0-9_-]+$/),
  name: z.string().trim().min(1),
  description: z.string(),
  isBuiltIn: z.boolean(),
  version: z.number().int().positive(),
  nodes: z.array(nodeSchema),
  edges: z.array(edgeSchema),
  createdAt: z.number().int().nonnegative(),
  updatedAt: z.number().int().nonnegative(),
});

export type WorkflowNodeConfig = z.infer<typeof configSchema>;
export type ParticipantScope = NonNullable<WorkflowNodeConfig['participants']>;
export type ExecutionMode = NonNullable<WorkflowNodeConfig['executionMode']>;
export type ApprovalRule = NonNullable<WorkflowNodeConfig['approvalRule']>;
export type CritiqueStrictness = NonNullable<WorkflowNodeConfig['strictness']>;
export type WorkflowSourceHandle = z.infer<typeof sourceHandleSchema>;
export type WorkflowNode = z.infer<typeof nodeSchema>;
export type WorkflowEdge = z.infer<typeof edgeSchema>;
export type WorkflowPreset = z.infer<typeof WorkflowPresetSchema>;
export type SaveWorkflowInput = Omit<WorkflowPreset, 'id' | 'createdAt' | 'updatedAt' | 'isBuiltIn'> & { id?: string };
export type HumanGateDecision = 'approve' | 'reject';

export const DEFAULT_WORKFLOW_ID = 'standard-consensus';
/** What a new code session runs: plan, implement, check, review, deliver */
export const CODE_WORKFLOW_ID = 'code-dev-loop';

/** Which sessions a workflow serves: one that edits or checks code belongs to code sessions only, any other to discussions */
export type WorkflowKind = 'discussion' | 'code';

export function workflowKind(preset: { nodes: Array<{ type: string }> }): WorkflowKind {
  return preset.nodes.some(node => node.type === 'implement' || node.type === 'run_checks') ? 'code' : 'discussion';
}

export function defaultWorkflowId(kind: WorkflowKind = 'discussion'): string {
  return kind === 'code' ? CODE_WORKFLOW_ID : DEFAULT_WORKFLOW_ID;
}
// Matching is language-independent, so the default covers role names written in any supported language.
export const DEFAULT_RED_TEAM_KEYWORDS = '红队,审稿,质疑,反方,critic,red,audit,レッド,批評,反論';

interface WorkflowOutput {
  handle: WorkflowSourceHandle;
  label: string;
  tone: 'neutral' | 'emerald' | 'amber';
}

interface WorkflowNodeMetadata {
  type: WorkflowNodeType;
  title: string;
  shortDesc: string;
  category: WorkflowNodeCategory;
  defaultConfig: WorkflowNodeConfig;
  hasInput: boolean;
  outputs: WorkflowOutput[];
}

const next = (): WorkflowOutput[] => [{ handle: 'default', label: t('workflow.output.next'), tone: 'neutral' }];
const branches = (approve: MessageKey, reject: MessageKey) => (): WorkflowOutput[] => [
  { handle: 'approved', label: t(approve), tone: 'emerald' },
  { handle: 'rejected', label: t(reject), tone: 'amber' },
];
const parallel = { participants: 'non_moderators', executionMode: 'parallel' } as const;

// Titles, descriptions and output labels are getters, so they follow the current UI language.
function catalogEntry(
  type: WorkflowNodeType, category: WorkflowNodeCategory, defaultConfig: WorkflowNodeConfig,
  hasInput: boolean, outputs: () => WorkflowOutput[],
): WorkflowNodeMetadata {
  return {
    type, category, defaultConfig, hasInput,
    get title() { return t(`workflow.node.${type}.title` as MessageKey); },
    get shortDesc() { return t(`workflow.node.${type}.desc` as MessageKey); },
    get outputs() { return outputs(); },
  };
}

export const WORKFLOW_NODE_CATALOG: WorkflowNodeMetadata[] = [
  catalogEntry('start', 'lifecycle', {}, false, next),
  catalogEntry('finalize', 'lifecycle', { runModeratorSignoff: true }, true, () => []),
  catalogEntry('blind_draft', 'collaboration', parallel, true, next),
  catalogEntry('round_robin', 'collaboration', { ...parallel, executionMode: 'sequential' }, true, next),
  catalogEntry('free_discussion', 'collaboration', { participants: 'non_moderators', maxPasses: FREE_DISCUSSION_DEFAULT_MAX_PASSES }, true, next),
  catalogEntry('peer_critique', 'collaboration', { ...parallel, critiqueTarget: 'deliverable_and_last', strictness: 'constructive' }, true, next),
  catalogEntry('adversarial_debate', 'collaboration', { redTeamKeyword: DEFAULT_RED_TEAM_KEYWORDS, debateExchanges: 1 }, true, next),
  catalogEntry('custom_stage', 'collaboration', { ...parallel, updateDeliverable: false }, true, next),
  catalogEntry('moderator_synthesize', 'governance', { updateDeliverable: true }, true, next),
  catalogEntry('consensus_vote', 'governance', { approvalRule: 'unanimous' }, true, branches('workflow.output.passed', 'workflow.output.failed')),
  catalogEntry('advance_vote', 'governance', { approvalRule: 'majority' }, true, branches('workflow.output.advance', 'workflow.output.refine')),
  catalogEntry('human_gate', 'control', {}, true, branches('workflow.output.release', 'workflow.output.sendBack')),
  catalogEntry('implement', 'collaboration', { participants: 'writers', executionMode: 'sequential' }, true, next),
  catalogEntry('run_checks', 'control', { command: '', timeoutMinutes: CHECK_DEFAULT_TIMEOUT_MINUTES }, true,
    branches('workflow.output.checksPassed', 'workflow.output.checksFailed')),
];

export function workflowNodeMetadata(type: WorkflowNodeType): WorkflowNodeMetadata {
  return WORKFLOW_NODE_CATALOG.find(node => node.type === type)!;
}

export interface WorkflowValidationIssue {
  severity: 'error' | 'warning';
  code: string;
  message: string;
  nodeId?: string;
  edgeId?: string;
}

export interface WorkflowValidationResult {
  valid: boolean;
  issues: WorkflowValidationIssue[];
}

// Edges to a node on the current DFS path mark cycles, including self-loops.
export function workflowBackEdges({ nodes, edges }: Pick<WorkflowPreset, 'nodes' | 'edges'>): Set<string> {
  const backEdges = new Set<string>();
  const visited = new Set<string>();
  const path = new Set<string>();
  const visit = (id: string) => {
    if (visited.has(id)) return;
    visited.add(id);
    path.add(id);
    for (const edge of edges.filter(edge => edge.source === id)) {
      if (path.has(edge.target)) backEdges.add(edge.id);
      else visit(edge.target);
    }
    path.delete(id);
  };
  const start = nodes.find(node => node.type === 'start');
  if (start) visit(start.id);
  nodes.forEach(node => visit(node.id));
  return backEdges;
}

export function validateWorkflowPreset({ nodes, edges }: Pick<WorkflowPreset, 'nodes' | 'edges'>): WorkflowValidationResult {
  const issues: WorkflowValidationIssue[] = [];
  const report = (severity: WorkflowValidationIssue['severity'], code: string, message: string, nodeId?: string, edgeId?: string) => {
    issues.push({ severity, code, message, nodeId, edgeId });
  };
  const starts = nodes.filter(node => node.type === 'start');
  const finals = nodes.filter(node => node.type === 'finalize');
  const byId = new Map(nodes.map(node => [node.id, node]));
  const outgoing = new Map<string, WorkflowEdge[]>();
  if (!starts.length) report('error', 'missing_start', t('workflow.issue.missingStart'));
  if (starts.length > 1) report('error', 'duplicate_start', t('workflow.issue.duplicateStart'), starts[1].id);
  if (!finals.length) report('error', 'missing_finalize', t('workflow.issue.missingFinalize'));
  if (byId.size !== nodes.length) report('error', 'duplicate_node_id', t('workflow.issue.duplicateNodeId'));
  if (new Set(edges.map(edge => edge.id)).size !== edges.length) report('error', 'duplicate_edge_id', t('workflow.issue.duplicateEdgeId'));

  for (const edge of edges) {
    const source = byId.get(edge.source);
    const target = byId.get(edge.target);
    if (!source || !target) {
      report('error', 'invalid_edge_reference', t('workflow.issue.invalidEdgeReference'), undefined, edge.id);
      continue;
    }
    if (source === target && (source.type === 'start' || source.type === 'finalize')) {
      report('error', 'invalid_self_loop', t('workflow.issue.invalidSelfLoop'), source.id, edge.id);
    }
    if (target.type === 'start') report('error', 'start_has_incoming', t('workflow.issue.startHasIncoming'), target.id, edge.id);
    if (source.type === 'finalize') report('error', 'finalize_has_outgoing', t('workflow.issue.finalizeHasOutgoing'), source.id, edge.id);
    const links = outgoing.get(source.id) ?? [];
    links.push(edge);
    outgoing.set(source.id, links);
  }

  for (const start of starts) {
    if (!outgoing.has(start.id)) report('error', 'start_no_outgoing', t('workflow.issue.startNoOutgoing'), start.id);
  }
  if (starts.length === 1) {
    const reachable = new Set([starts[0].id]);
    const queue = [...reachable];
    for (const id of queue) {
      for (const edge of outgoing.get(id) ?? []) {
        if (!reachable.has(edge.target)) {
          reachable.add(edge.target);
          queue.push(edge.target);
        }
      }
    }
    if (!finals.some(node => reachable.has(node.id))) report('error', 'unreachable_finalize', t('workflow.issue.unreachableFinalize'));
    for (const node of nodes) {
      if (!reachable.has(node.id)) report('warning', 'unreachable_node', t('workflow.issue.unreachableNode', { label: node.label }), node.id);
      else if (node.type !== 'finalize' && !outgoing.has(node.id)) report('error', 'dead_end_node', t('workflow.issue.deadEndNode', { label: node.label }), node.id);
    }
  }

  for (const node of nodes.filter(node => workflowNodeMetadata(node.type).outputs.length === 2)) {
    const links = outgoing.get(node.id) ?? [];
    if (!links.some(edge => edge.sourceHandle === 'approved')) report('error', 'missing_approved_branch', t('workflow.issue.missingApprovedBranch', { label: node.label }), node.id);
    if (!links.some(edge => edge.sourceHandle === 'rejected')) report('warning', 'missing_rejected_branch', t('workflow.issue.missingRejectedBranch', { label: node.label }), node.id);
  }

  // Cycles are allowed. The runner bounds repeated traversal even without an explicit edge limit.
  return { valid: !issues.some(issue => issue.severity === 'error'), issues };
}

function preset(
  id: string, name: string, description: string,
  steps: Array<[WorkflowNodeType, string?, WorkflowNodeConfig?]>,
): WorkflowPreset {
  const nodes = steps.map(([type, label, config], index): WorkflowNode => {
    const metadata = workflowNodeMetadata(type);
    return { id: `${type}-${index}`, type, label: label ?? metadata.title,
      position: { x: index * WORKFLOW_COLUMN_STEP, y: 0 }, config: { ...metadata.defaultConfig, ...config } };
  });
  const edges = nodes.slice(1).map((node, index): WorkflowEdge => {
    const source = nodes[index];
    return { id: `${source.id}-${node.id}`, source: source.id, target: node.id,
      sourceHandle: workflowNodeMetadata(source.type).outputs[0].handle };
  });
  for (const edge of edges.filter(edge => edge.sourceHandle === 'approved')) {
    edge.label = workflowNodeMetadata(nodes.find(node => node.id === edge.source)!.type).outputs[0].label;
  }
  return { id, name, description, isBuiltIn: true, version: 1, nodes, edges, createdAt: 0, updatedAt: 0 };
}

function buildBuiltInPresets(): WorkflowPreset[] {
  const standard = preset(DEFAULT_WORKFLOW_ID, t('workflow.preset.standard.name'), t('workflow.preset.standard.desc'), [
    ['start'], ['blind_draft'], ['moderator_synthesize'], ['consensus_vote'], ['finalize'],
  ]);
  const synthesis = standard.nodes[2];
  const vote = standard.nodes[3];
  const critique: WorkflowNode = { id: 'peer_critique-5', type: 'peer_critique', label: workflowNodeMetadata('peer_critique').title,
    position: { x: synthesis.position.x, y: WORKFLOW_ROW_STEP }, config: { ...workflowNodeMetadata('peer_critique').defaultConfig } };
  standard.nodes.push(critique);
  standard.edges.push(
    { id: 'vote-rejected', source: vote.id, target: critique.id, sourceHandle: 'rejected', label: t('workflow.preset.standard.rejectedEdge'), maxTraversals: 4 },
    { id: 'critique-synthesis', source: critique.id, target: synthesis.id, sourceHandle: 'default' },
  );

  const redBlue = preset('red-blue-human-gate', t('workflow.preset.redBlue.name'), t('workflow.preset.redBlue.desc'), [
    ['start'], ['blind_draft', t('workflow.preset.redBlue.draft')], ['moderator_synthesize', t('workflow.preset.redBlue.baseline')], ['adversarial_debate'],
    ['moderator_synthesize', t('workflow.preset.redBlue.revise')], ['human_gate', t('workflow.node.human_gate.title'), { humanPrompt: t('workflow.preset.redBlue.humanPrompt') }],
    ['finalize'],
  ]);
  redBlue.edges.push({ id: 'human-rejected', source: redBlue.nodes[5].id, target: redBlue.nodes[3].id,
    sourceHandle: 'rejected', label: t('workflow.preset.redBlue.rejectedEdge'), maxTraversals: 3 });

  // Code: the architect plans, developers implement, the app runs the checks, reviewers judge the real diff, and
  // anything sent back returns to the implementation step.
  const code = preset(CODE_WORKFLOW_ID, t('workflow.preset.code.name'), t('workflow.preset.code.desc'), [
    ['start'],
    ['moderator_synthesize', t('workflow.preset.code.plan')],
    ['implement'],
    ['run_checks'],
    ['advance_vote', t('workflow.preset.code.review'), { participants: 'reviewers', approvalRule: 'unanimous' }],
    ['consensus_vote', t('workflow.preset.code.deliveryVote')],
    ['finalize', t('workflow.preset.code.finalize')],
  ]);
  const [, , implement, checks, review, delivery] = code.nodes;
  code.edges.push(
    { id: 'checks-failed', source: checks.id, target: implement.id, sourceHandle: 'rejected', label: t('workflow.preset.code.checksFailedEdge'), maxTraversals: 6 },
    { id: 'review-rejected', source: review.id, target: implement.id, sourceHandle: 'rejected', label: t('workflow.preset.code.reviewRejectedEdge'), maxTraversals: 6, routeOffsetY: 56 },
    { id: 'delivery-rejected', source: delivery.id, target: implement.id, sourceHandle: 'rejected', label: t('workflow.preset.code.deliveryRejectedEdge'), maxTraversals: 3, routeOffsetY: 112 },
  );

  return [
    standard,
    code,
    preset('quick-roundtable', t('workflow.preset.roundtable.name'), t('workflow.preset.roundtable.desc'), [
      ['start'], ['round_robin'], ['moderator_synthesize', t('workflow.preset.roundtable.synthesize')], ['finalize', t('workflow.preset.roundtable.finalize'), { runModeratorSignoff: false }],
    ]),
    redBlue,
    preset('deep-collab-chain', t('workflow.preset.deepChain.name'), t('workflow.preset.deepChain.desc'), [
      ['start'], ['blind_draft'], ['peer_critique', t('workflow.preset.deepChain.critique')], ['round_robin', t('workflow.preset.deepChain.roundtable')], ['moderator_synthesize', t('workflow.preset.deepChain.synthesize')], ['finalize'],
    ]),
  ];
}

export const BUILT_IN_WORKFLOW_IDS = buildBuiltInPresets().map(preset => preset.id);

/** Built-in presets, with names and labels in the current UI language. */
export function builtInWorkflowPresets(): WorkflowPreset[] {
  return buildBuiltInPresets();
}

export function isBuiltInWorkflowId(id: string): boolean {
  return BUILT_IN_WORKFLOW_IDS.includes(id.toLowerCase());
}
