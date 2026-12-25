import { memo } from 'react';
import { Handle, Position, useStore, type Node, type NodeProps } from '@xyflow/react';
import { CHECK_DEFAULT_TIMEOUT_MINUTES, FREE_DISCUSSION_DEFAULT_MAX_PASSES, workflowKind, workflowNodeMetadata, type WorkflowKind, type WorkflowNode } from '@shared/workflow';
import { t } from '@shared/i18n';
import { approvalLabels, categoryStyle, nodeIcons, participantLabels, workflowIconBadge } from './workflow-ui';
import { useT } from '../../store/useParliamentStore';

export type CanvasNode = Node<{ node: WorkflowNode }, 'workflow'>;
export const WORKFLOW_CARD_WIDTH = 236;

function configBadges({ type, config }: WorkflowNode, kind: WorkflowKind): string[] {
  switch (type) {
    case 'start': return [t('workflow.badge.startFromTopic')];
    case 'finalize': return [t('workflow.badge.lockAndDeliver'), config.runModeratorSignoff === false ? t('workflow.badge.deliverDirectly') : t('workflow.badge.moderatorSignoff')];
    case 'consensus_vote': return [approvalLabels()[config.approvalRule ?? 'unanimous'], t('workflow.badge.voteDecision'),
      ...(config.participants ? [participantLabels(kind)[config.participants]] : [])];
    case 'advance_vote': return [approvalLabels()[config.approvalRule ?? 'majority'], t('workflow.badge.advanceDecision'),
      ...(config.participants ? [participantLabels(kind)[config.participants]] : [])];
    case 'implement': return [t('workflow.badge.writersInTurn'), participantLabels(kind)[config.participants ?? 'writers']];
    case 'run_checks': return [config.command?.trim() || t('workflow.badge.autoDetectCommand'),
      t('workflow.badge.checkTimeout', { count: config.timeoutMinutes ?? CHECK_DEFAULT_TIMEOUT_MINUTES })];
    case 'free_discussion': return [t('workflow.badge.speakWhenReady'), participantLabels(kind)[config.participants ?? 'non_moderators'],
      t('workflow.badge.maxPasses', { count: config.maxPasses ?? FREE_DISCUSSION_DEFAULT_MAX_PASSES }), t('workflow.badge.outputsMemo')];
    case 'human_gate': return [t('workflow.badge.humanIntervention'), t('workflow.badge.pauseForDecision')];
    case 'adversarial_debate': return [t('workflow.badge.sequentialDebate'), t('workflow.participants.non_moderators'), t('workflow.badge.debateRounds', { count: config.debateExchanges ?? 1 })];
    case 'moderator_synthesize': return [t('workflow.badge.moderatorSeat'), config.updateDeliverable === false ? t('workflow.badge.summarizeOnly') : t('workflow.badge.updateDeliverable')];
    default:
      return [type === 'round_robin' || config.executionMode === 'sequential' ? t('workflow.execution.sequential') : t('workflow.execution.parallel'),
        participantLabels(kind)[config.participants ?? 'non_moderators']];
  }
}

const branchStyle = {
  neutral: 'bg-slate-500',
  emerald: 'bg-emerald-500',
  amber: 'bg-amber-500',
};

export const WorkflowNodeCard = memo(function WorkflowNodeCard({ data: { node }, selected }: NodeProps<CanvasNode>) {
  useT(); // memoized by React Flow: re-render on language change
  const kind = useStore(state => workflowKind({ nodes: state.nodes.map(item => (item as CanvasNode).data.node) }));
  const metadata = workflowNodeMetadata(node.type);
  const style = categoryStyle[metadata.category];
  const Icon = nodeIcons[node.type];
  const label = node.label || metadata.title;
  const hasBranches = metadata.outputs.length === 2;
  return (
    <div style={{ width: WORKFLOW_CARD_WIDTH }} className={`group relative rounded-2xl bg-white transition-shadow duration-150 ${
      selected
        ? 'shadow-[0_0_0_1.5px_#18181b,0_0_0_4px_rgba(24,24,27,0.09),0_14px_30px_-10px_rgba(15,23,42,0.2)] dark:shadow-[0_0_0_1.5px_#e7e8eb,0_0_0_4px_rgba(255,255,255,0.08),0_14px_30px_-10px_rgba(0,0,0,0.6)]'
        : 'shadow-[0_0_0_1px_rgba(15,23,42,0.08),0_4px_14px_-4px_rgba(15,23,42,0.08),0_1px_2px_rgba(15,23,42,0.04)] hover:shadow-[0_0_0_1px_rgba(15,23,42,0.14),0_10px_24px_-8px_rgba(15,23,42,0.14),0_2px_4px_rgba(15,23,42,0.05)] dark:shadow-[0_0_0_1px_rgba(255,255,255,0.08),0_4px_14px_-4px_rgba(0,0,0,0.5)] dark:hover:shadow-[0_0_0_1px_rgba(255,255,255,0.15),0_10px_24px_-8px_rgba(0,0,0,0.6)]'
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
          {configBadges(node, kind).map(badge => (
            <span key={badge} className="rounded-full bg-zinc-100/85 ring-1 ring-inset ring-zinc-950/[0.04] px-2 py-0.5 text-[10px] font-medium text-zinc-600">{badge}</span>
          ))}
        </div>
        {node.config.promptTemplate?.trim() && <p className="text-[10px] text-zinc-500">{t('workflow.badge.customPrompt')}</p>}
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
      {metadata.hasInput && <Handle type="target" position={Position.Left} aria-label={t('workflow.handle.input')} />}
      {!hasBranches && metadata.outputs.map(output => (
        <Handle key={output.handle} id={output.handle} type="source" position={Position.Right} aria-label={output.label} />
      ))}
    </div>
  );
});
