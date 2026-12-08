import { memo } from 'react';
import { Handle, Position, type Node, type NodeProps } from '@xyflow/react';
import { workflowNodeMetadata, type WorkflowNode } from '@shared/workflow';
import { approvalLabels, categoryStyle, nodeIcons, participantLabels, workflowIconBadge } from './workflow-ui';

export type CanvasNode = Node<{ node: WorkflowNode }, 'workflow'>;
export const WORKFLOW_CARD_WIDTH = 236;

function configBadges({ type, config }: WorkflowNode): string[] {
  switch (type) {
    case 'start': return ['从用户议题启动'];
    case 'finalize': return ['锁定定稿并交付', config.runModeratorSignoff === false ? '直接交付' : '主持签核'];
    case 'consensus_vote': return [approvalLabels[config.approvalRule ?? 'unanimous'], '表决判定'];
    case 'human_gate': return ['人工介入', '暂停等待拍板'];
    case 'adversarial_debate': return ['串行攻防', '非主持席位', `红蓝 ${config.debateExchanges ?? 1} 轮`];
    case 'moderator_synthesize': return ['主持席位', config.updateDeliverable === false ? '仅汇总发言' : '更新中央交付稿'];
    default:
      return [type === 'round_robin' || config.executionMode === 'sequential' ? '串行' : '并行',
        participantLabels[config.participants ?? 'non_moderators']];
  }
}

const branchStyle = {
  neutral: 'bg-slate-500',
  emerald: 'bg-emerald-500',
  amber: 'bg-amber-500',
};

export const WorkflowNodeCard = memo(function WorkflowNodeCard({ data: { node }, selected }: NodeProps<CanvasNode>) {
  const metadata = workflowNodeMetadata(node.type);
  const style = categoryStyle[metadata.category];
  const Icon = nodeIcons[node.type];
  const label = node.label || metadata.title;
  const hasBranches = metadata.outputs.length === 2;
  return (
    <div style={{ width: WORKFLOW_CARD_WIDTH }} className={`group relative rounded-2xl bg-white transition-shadow duration-150 ${
      selected
        ? 'shadow-[0_0_0_1.5px_#18181b,0_0_0_4px_rgba(24,24,27,0.09),0_14px_30px_-10px_rgba(15,23,42,0.2)]'
        : 'shadow-[0_0_0_1px_rgba(15,23,42,0.08),0_4px_14px_-4px_rgba(15,23,42,0.08),0_1px_2px_rgba(15,23,42,0.04)] hover:shadow-[0_0_0_1px_rgba(15,23,42,0.14),0_10px_24px_-8px_rgba(15,23,42,0.14),0_2px_4px_rgba(15,23,42,0.05)]'
    }`}>
      <div className={`flex items-center gap-2.5 rounded-t-2xl border-b bg-linear-to-r px-3 py-2.5 ${style.header}`}>
        <span className={`${workflowIconBadge} ${style.icon}`}><Icon size={15} /></span>
        <div className="min-w-0">
          <div className="truncate text-[13px] font-semibold tracking-[-0.01em] leading-tight text-zinc-950" title={label}>{label}</div>
          <div className="mt-0.5 truncate text-[10px] font-medium text-zinc-500">
            {label === metadata.title ? style.title : metadata.title}
          </div>
        </div>
      </div>
      <div className="space-y-2 px-3 py-2.5">
        <div className="flex flex-wrap gap-1">
          {configBadges(node).map(badge => (
            <span key={badge} className="rounded-full bg-zinc-100/85 ring-1 ring-inset ring-zinc-950/[0.04] px-2 py-0.5 text-[10px] font-medium text-zinc-600">{badge}</span>
          ))}
        </div>
        {node.config.promptTemplate?.trim() && <p className="text-[10px] text-zinc-500">已自定义提示词</p>}
        {hasBranches && (
          <div className="space-y-1 border-t border-zinc-100 pt-1.5">
            {metadata.outputs.map(output => (
              <div key={output.handle} className="relative flex min-h-5 items-center justify-end gap-1.5 text-[11px] font-medium text-zinc-700">
                <span className={`h-1.5 w-1.5 rounded-full ${branchStyle[output.tone]}`} />
                {output.label}
                <Handle id={output.handle} type="source" position={Position.Right} aria-label={output.label}
                  className={`workflow-handle-${output.tone}`} style={{ right: -12 }} />
              </div>
            ))}
          </div>
        )}
      </div>
      {metadata.hasInput && <Handle type="target" position={Position.Left} aria-label="输入" />}
      {!hasBranches && metadata.outputs.map(output => (
        <Handle key={output.handle} id={output.handle} type="source" position={Position.Right} aria-label={output.label} />
      ))}
    </div>
  );
});
