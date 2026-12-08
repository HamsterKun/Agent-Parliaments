import { z } from 'zod';

const nodeTypes = [
  'start', 'blind_draft', 'round_robin', 'peer_critique', 'adversarial_debate', 'custom_stage',
  'moderator_synthesize', 'consensus_vote', 'human_gate', 'finalize',
] as const;

export type WorkflowNodeType = typeof nodeTypes[number];
export type WorkflowNodeCategory = 'lifecycle' | 'collaboration' | 'governance' | 'control';

const configSchema = z.object({
  participants: z.enum(['non_moderators', 'all', 'moderator', 'role_match']).optional(),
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
export const DEFAULT_RED_TEAM_KEYWORDS = '红队,审稿,质疑,反方,critic,red,audit';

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

const next: WorkflowOutput[] = [{ handle: 'default', label: '下一步', tone: 'neutral' }];
const branches = (approve: string, reject: string): WorkflowOutput[] => [
  { handle: 'approved', label: approve, tone: 'emerald' },
  { handle: 'rejected', label: reject, tone: 'amber' },
];
const parallel = { participants: 'non_moderators', executionMode: 'parallel' } as const;

export const WORKFLOW_NODE_CATALOG: WorkflowNodeMetadata[] = [
  { type: 'start', title: '议题立项', shortDesc: '从用户议题开始', category: 'lifecycle', defaultConfig: {}, hasInput: false, outputs: next },
  { type: 'finalize', title: '终审定稿', shortDesc: '锁定草稿并交付', category: 'lifecycle', defaultConfig: { runModeratorSignoff: true }, hasInput: true, outputs: [] },
  { type: 'blind_draft', title: '意见盲提', shortDesc: '独立提交初步方案', category: 'collaboration', defaultConfig: parallel, hasInput: true, outputs: next },
  { type: 'round_robin', title: '轮流发言', shortDesc: '接续上一位的观点', category: 'collaboration', defaultConfig: { ...parallel, executionMode: 'sequential' }, hasInput: true, outputs: next },
  { type: 'peer_critique', title: '交叉评审', shortDesc: '互评方案并建议修订', category: 'collaboration', defaultConfig: { ...parallel, critiqueTarget: 'deliverable_and_last', strictness: 'constructive' }, hasInput: true, outputs: next },
  { type: 'adversarial_debate', title: '红蓝攻防', shortDesc: '红队质疑，蓝队回应', category: 'collaboration', defaultConfig: { redTeamKeyword: DEFAULT_RED_TEAM_KEYWORDS, debateExchanges: 1 }, hasInput: true, outputs: next },
  { type: 'custom_stage', title: '自定义环节', shortDesc: '用提示词定义发言任务', category: 'collaboration', defaultConfig: { ...parallel, updateDeliverable: false }, hasInput: true, outputs: next },
  { type: 'moderator_synthesize', title: '主持综合', shortDesc: '汇总发言并更新草稿', category: 'governance', defaultConfig: { updateDeliverable: true }, hasInput: true, outputs: next },
  { type: 'consensus_vote', title: '方案表决', shortDesc: '按规则决定通过或打回', category: 'governance', defaultConfig: { approvalRule: 'unanimous' }, hasInput: true, outputs: branches('通过', '未通过') },
  { type: 'human_gate', title: '人类拍板', shortDesc: '暂停并等待用户决定', category: 'control', defaultConfig: {}, hasInput: true, outputs: branches('放行', '打回') },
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
  if (!starts.length) report('error', 'missing_start', '请添加一个起点。');
  if (starts.length > 1) report('error', 'duplicate_start', '流程只能有一个起点。', starts[1].id);
  if (!finals.length) report('error', 'missing_finalize', '请添加至少一个终审定稿节点。');
  if (byId.size !== nodes.length) report('error', 'duplicate_node_id', '存在重复的节点 ID。');
  if (new Set(edges.map(edge => edge.id)).size !== edges.length) report('error', 'duplicate_edge_id', '存在重复的连线 ID。');

  for (const edge of edges) {
    const source = byId.get(edge.source);
    const target = byId.get(edge.target);
    if (!source || !target) {
      report('error', 'invalid_edge_reference', '连线指向了不存在的节点。', undefined, edge.id);
      continue;
    }
    if (source === target && (source.type === 'start' || source.type === 'finalize')) {
      report('error', 'invalid_self_loop', '起点和终点不能连接到自身。', source.id, edge.id);
    }
    if (target.type === 'start') report('error', 'start_has_incoming', '起点不能有入线。', target.id, edge.id);
    if (source.type === 'finalize') report('error', 'finalize_has_outgoing', '终点不能有出线。', source.id, edge.id);
    const links = outgoing.get(source.id) ?? [];
    links.push(edge);
    outgoing.set(source.id, links);
  }

  for (const start of starts) {
    if (!outgoing.has(start.id)) report('error', 'start_no_outgoing', '请从起点连出至少一条线。', start.id);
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
    if (!finals.some(node => reachable.has(node.id))) report('error', 'unreachable_finalize', '起点必须能到达一个终点。');
    for (const node of nodes) {
      if (!reachable.has(node.id)) report('warning', 'unreachable_node', `起点无法到达「${node.label}」。`, node.id);
      else if (node.type !== 'finalize' && !outgoing.has(node.id)) report('error', 'dead_end_node', `「${node.label}」没有后续节点。`, node.id);
    }
  }

  for (const node of nodes.filter(node => node.type === 'consensus_vote' || node.type === 'human_gate')) {
    const links = outgoing.get(node.id) ?? [];
    if (!links.some(edge => edge.sourceHandle === 'approved')) report('error', 'missing_approved_branch', `请连接「${node.label}」的通过出口。`, node.id);
    if (!links.some(edge => edge.sourceHandle === 'rejected')) report('warning', 'missing_rejected_branch', `「${node.label}」没有打回分支，打回时流程将结束。`, node.id);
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

const standard = preset(DEFAULT_WORKFLOW_ID, '标准共识议会', '独立提案、主持整合，全票通过后定稿。', [
  ['start'], ['blind_draft'], ['moderator_synthesize'], ['consensus_vote'], ['finalize'],
]);
const synthesis = standard.nodes[2];
const vote = standard.nodes[3];
const critique: WorkflowNode = { id: 'peer_critique-5', type: 'peer_critique', label: '交叉评审',
  position: { x: synthesis.position.x, y: WORKFLOW_ROW_STEP }, config: { ...workflowNodeMetadata('peer_critique').defaultConfig } };
standard.nodes.push(critique);
standard.edges.push(
  { id: 'vote-rejected', source: vote.id, target: critique.id, sourceHandle: 'rejected', label: '有异议 · 回到评审', maxTraversals: 4 },
  { id: 'critique-synthesis', source: critique.id, target: synthesis.id, sourceHandle: 'default' },
);

const redBlue = preset('red-blue-human-gate', '红蓝攻防 · 人类拍板', '先攻防再修订，放行后交付，也可打回继续打磨。', [
  ['start'], ['blind_draft', '独立提案'], ['moderator_synthesize', '整合基线'], ['adversarial_debate'],
  ['moderator_synthesize', '修订方案'], ['human_gate', '人类拍板', { humanPrompt: '请审阅红蓝攻防后的修订方案，确认放行交付或提出修改意见打回。' }],
  ['finalize'],
]);
redBlue.edges.push({ id: 'human-rejected', source: redBlue.nodes[5].id, target: redBlue.nodes[3].id,
  sourceHandle: 'rejected', label: '打回重攻防', maxTraversals: 3 });

export const BUILT_IN_WORKFLOW_PRESETS = [
  standard,
  preset('quick-roundtable', '极速圆桌模式', '逐席发言，主持汇总后直接交付。', [
    ['start'], ['round_robin'], ['moderator_synthesize', '主持汇总成稿'], ['finalize', '直接交付', { runModeratorSignoff: false }],
  ]),
  redBlue,
  preset('deep-collab-chain', '深度直连打磨', '盲提、交叉评审和圆桌讨论直接衔接，再由主持汇总。', [
    ['start'], ['blind_draft'], ['peer_critique', '交叉挑刺'], ['round_robin', '圆桌补充'], ['moderator_synthesize', '主持终稿'], ['finalize'],
  ]),
];
