import { useRef, type ReactNode } from 'react';
import { CodeXml, Trash2 } from 'lucide-react';
import { CHECK_DEFAULT_TIMEOUT_MINUTES, CHECK_MAX_TIMEOUT_MINUTES, FREE_DISCUSSION_DEFAULT_MAX_PASSES, FREE_DISCUSSION_MAX_PASSES_LIMIT, workflowKind, workflowNodeMetadata, type WorkflowEdge, type WorkflowKind, type WorkflowNode, type WorkflowNodeConfig, type WorkflowPreset, type WorkflowValidationResult } from '@shared/workflow';
import type { MessageKey } from '@shared/i18n';
import { approvalLabels, categoryStyle, nodeIcons, participantLabels, workflowDangerButton, workflowField } from './workflow-ui';
import { useT } from '../../store/useParliamentStore';
import { SelectMenu, selectTrigger } from '../SelectMenu';

function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="block space-y-1.5 text-[12px] font-medium text-zinc-700"><span>{label}</span>{children}</label>;
}

function Choice<T extends string>({ label, value, options, change }: {
  label: string; value: T; options: Record<T, string>; change: (value: T) => void;
}) {
  return (
    <Field label={label}>
      <SelectMenu value={value} onChange={change} className={`${selectTrigger} py-2!`}
        options={(Object.keys(options) as T[]).map(key => ({ value: key, label: options[key] }))} />
    </Field>
  );
}

function Toggle({ label, value, change }: { label: string; value: boolean; change: (value: boolean) => void }) {
  return (
    <label className="flex items-center gap-2 text-[12px] text-zinc-700">
      <input type="checkbox" className="accent-zinc-900" checked={value} onChange={event => change(event.target.checked)} />
      {label}
    </label>
  );
}

const PROMPT_VARIABLES: Array<{ token: string; label: MessageKey; hint: MessageKey }> = [
  { token: '{{topic}}', label: 'workflow.var.topic', hint: 'workflow.var.topicHint' },
  { token: '{{criteria}}', label: 'workflow.var.criteria', hint: 'workflow.var.criteriaHint' },
  { token: '{{deliverable}}', label: 'workflow.var.deliverable', hint: 'workflow.var.deliverableHint' },
  { token: '{{last_stage}}', label: 'workflow.var.lastStage', hint: 'workflow.var.lastStageHint' },
];

function PromptTemplate({ value, disabled, change }: { value: string; disabled: boolean; change: (value: string) => void }) {
  const t = useT();
  const field = useRef<HTMLTextAreaElement>(null);
  const insert = (token: string) => {
    const textarea = field.current;
    const focused = textarea && document.activeElement === textarea;
    const start = focused ? textarea.selectionStart : value.length;
    const end = focused ? textarea.selectionEnd : start;
    const text = !focused && /\S$/.test(value) ? ` ${token}` : token;
    change(value.slice(0, start) + text + value.slice(end));
    requestAnimationFrame(() => {
      textarea?.focus();
      textarea?.setSelectionRange(start + text.length, start + text.length);
    });
  };
  return (
    <div className="space-y-2">
      <Field label={t('workflow.inspector.promptTemplate')}>
        <textarea ref={field} rows={5} value={value} className={workflowField}
          placeholder={t('workflow.inspector.promptPlaceholder')} onChange={event => change(event.target.value)} />
      </Field>
      {!disabled && (
        <div className="space-y-1.5">
          <div>
            <div className="text-[11px] font-medium text-zinc-500">{t('workflow.inspector.quickInsert')}</div>
            <div className="text-[10px] text-zinc-400">{t('workflow.inspector.quickInsertHint')}</div>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {PROMPT_VARIABLES.map(item => (
              <button type="button" key={item.token} title={t('workflow.inspector.insertTitle', { hint: t(item.hint), token: item.token })}
                onMouseDown={event => event.preventDefault()} onClick={() => insert(item.token)}
                className="chip inline-flex cursor-pointer items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium hover:text-blue-700 disabled:opacity-45">
                + {t(item.label)}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

interface InspectorProps {
  preset: WorkflowPreset;
  node?: WorkflowNode;
  edge?: WorkflowEdge;
  validation: WorkflowValidationResult;
  readOnly: boolean;
  editPreset: (patch: Pick<Partial<WorkflowPreset>, 'name' | 'description'>) => void;
  editNode: (node: WorkflowNode) => void;
  editEdge: (edge: WorkflowEdge) => void;
  deleteSelected: () => void;
}

export function WorkflowInspector({ preset, node, edge, validation, readOnly, editPreset, editNode, editEdge, deleteSelected }: InspectorProps) {
  const t = useT();
  const metadata = node && workflowNodeMetadata(node.type);
  const Icon = node && nodeIcons[node.type];
  const source = edge && preset.nodes.find(node => node.id === edge.source);
  const target = edge && preset.nodes.find(node => node.id === edge.target);
  return (
    <aside className="w-52 xl:w-72 shrink-0 overflow-y-auto border-l border-zinc-100/90 bg-white p-3.5 xl:p-4" aria-label={t('workflow.inspector.label')}>
      <h2 className="mb-4 text-[12.5px] font-semibold tracking-[-0.01em] text-zinc-950">{node ? t('workflow.inspector.nodeProps') : edge ? t('workflow.inspector.edgeProps') : t('workflow.inspector.presetProps')}</h2>
      {metadata && Icon && (
        <div className="mb-4 flex gap-2.5 rounded-xl border border-zinc-200/65 bg-[var(--bg-inspector)] p-2.5">
          <span className={`shrink-0 self-start rounded-lg border p-1.5 ${categoryStyle[metadata.category].icon}`}><Icon size={15} /></span>
          <div>
            <div className="text-[12px] font-semibold text-zinc-900">{metadata.title}</div>
            <div className="mt-0.5 text-[11px] text-zinc-500 leading-relaxed">{metadata.shortDesc}</div>
          </div>
        </div>
      )}
      {edge && <p className="mb-4 break-words rounded-xl border border-zinc-200/65 bg-[var(--bg-inspector)] px-3 py-2 text-[12px] font-medium text-zinc-700">
        {source?.label} → {target?.label}
      </p>}
      <fieldset disabled={readOnly} className="min-w-0 space-y-4">
        {node ? <NodeFields node={node} kind={workflowKind(preset)} readOnly={readOnly} edit={editNode} /> : edge ? (
          <>
            <Field label={t('workflow.inspector.edgeLabel')}>
              <input className={workflowField} value={edge.label ?? ''} onChange={event => editEdge({ ...edge, label: event.target.value })} />
            </Field>
            <Field label={t('workflow.inspector.maxTraversals')}>
              <input type="number" min={1} placeholder={t('workflow.inspector.followSessionLimit')} className={workflowField} value={edge.maxTraversals ?? ''}
                onChange={event => editEdge({ ...edge, maxTraversals: event.target.value ? event.target.valueAsNumber : undefined })} />
            </Field>
          </>
        ) : (
          <>
            <Field label={t('workflow.presetName')}>
              <input className={workflowField} value={preset.name} onChange={event => editPreset({ name: event.target.value })} />
            </Field>
            <Field label={t('workflow.inspector.description')}>
              <textarea rows={4} className={workflowField} value={preset.description}
                onChange={event => editPreset({ description: event.target.value })} />
            </Field>
            <p className="rounded-xl border border-zinc-200/65 bg-[var(--bg-inspector)] px-3 py-2 text-[11px] font-medium tabular-nums text-zinc-600">
              {t('workflow.inspector.summary', { nodes: preset.nodes.length, edges: preset.edges.length, status: validation.valid ? t('workflow.status.valid') : t('workflow.status.needsFix') })}
            </p>
            {workflowKind(preset) === 'code' ? (
              <p className="flex items-start gap-1.5 rounded-xl border border-violet-200/70 bg-violet-50/60 px-3 py-2 text-[11px] leading-relaxed text-violet-800">
                <CodeXml size={13} className="mt-px shrink-0" />{t('workflow.kind.codeHint')}
              </p>
            ) : (
              <p className="px-1 text-[11px] leading-relaxed text-zinc-500">{t('workflow.kind.discussionHint')}</p>
            )}
          </>
        )}
        {!readOnly && (node || edge) && <button type="button" className={`${workflowDangerButton} px-2!`} onClick={deleteSelected}>
          <Trash2 size={14} />{node ? t('workflow.inspector.deleteNode') : t('workflow.inspector.deleteEdge')}
        </button>}
      </fieldset>
    </aside>
  );
}

function NodeFields({ node, kind, readOnly, edit }: { node: WorkflowNode; kind: WorkflowKind; readOnly: boolean; edit: (node: WorkflowNode) => void }) {
  const t = useT();
  const { type, config } = node;
  const participants = type === 'blind_draft' || type === 'round_robin' || type === 'free_discussion' || type === 'peer_critique' || type === 'custom_stage'
    || type === 'implement';
  const gate = type === 'consensus_vote' || type === 'advance_vote';
  const update = (patch: WorkflowNodeConfig) => edit({ ...node, config: { ...config, ...patch } });
  return (
    <>
      <Field label={t('workflow.inspector.nodeLabel')}>
        <input className={workflowField} value={node.label} onChange={event => edit({ ...node, label: event.target.value })} />
      </Field>
      {(participants || gate) && <Choice label={t('workflow.inspector.participants')} value={config.participants ?? (type === 'implement' ? 'writers' : 'non_moderators')} options={participantLabels(kind)}
        change={value => update({ participants: value })} />}
      {(participants || gate) && config.participants === 'role_match' && <Field label={t('workflow.inspector.roleKeyword')}>
        <input className={workflowField} placeholder={t('workflow.inspector.commaSeparated')} value={config.roleKeyword ?? ''}
          onChange={event => update({ roleKeyword: event.target.value })} />
      </Field>}
      {participants && type !== 'round_robin' && type !== 'free_discussion' && type !== 'implement' && <Choice label={t('workflow.inspector.executionMode')} value={config.executionMode ?? 'parallel'}
        options={{ parallel: t('workflow.execution.parallel'), sequential: t('workflow.execution.sequential') }} change={value => update({ executionMode: value })} />}
      {type === 'peer_critique' && <>
        <Choice label={t('workflow.inspector.critiqueTarget')} value={config.critiqueTarget ?? 'deliverable_and_last'}
          options={{ deliverable_and_last: t('workflow.critique.deliverable_and_last'), last_stage: t('workflow.critique.last_stage'), deliverable: t('workflow.critique.deliverable') }}
          change={value => update({ critiqueTarget: value })} />
        <Choice label={t('workflow.inspector.strictness')} value={config.strictness ?? 'constructive'} options={{ constructive: t('workflow.strictness.constructive'), strict: t('workflow.strictness.strict') }}
          change={value => update({ strictness: value })} />
      </>}
      {type === 'adversarial_debate' && <>
        <Field label={t('workflow.inspector.redTeamKeyword')}>
          <input className={workflowField} placeholder={t('workflow.inspector.commaSeparated')} value={config.redTeamKeyword ?? config.roleKeyword ?? ''}
            onChange={event => update({ redTeamKeyword: event.target.value, roleKeyword: undefined })} />
        </Field>
        <Field label={t('workflow.inspector.debateExchanges')}>
          <input type="number" min={1} max={3} className={workflowField} value={config.debateExchanges ?? 1}
            onChange={event => update({ debateExchanges: event.target.value ? event.target.valueAsNumber : undefined })} />
        </Field>
      </>}
      {(type === 'consensus_vote' || type === 'advance_vote') && <Choice label={t('workflow.inspector.approvalRule')}
        value={config.approvalRule ?? (type === 'advance_vote' ? 'majority' : 'unanimous')} options={approvalLabels()}
        change={value => update({ approvalRule: value })} />}
      {type === 'free_discussion' && <Field label={t('workflow.inspector.maxPasses')}>
        <input type="number" min={1} max={FREE_DISCUSSION_MAX_PASSES_LIMIT} className={workflowField}
          value={config.maxPasses ?? FREE_DISCUSSION_DEFAULT_MAX_PASSES}
          onChange={event => update({ maxPasses: Number.isFinite(event.target.valueAsNumber)
            ? Math.min(FREE_DISCUSSION_MAX_PASSES_LIMIT, Math.max(1, Math.round(event.target.valueAsNumber))) : undefined })} />
        <span className="block text-[10.5px] font-normal leading-relaxed text-zinc-400">{t('workflow.inspector.maxPassesHint')}</span>
      </Field>}
      {type === 'run_checks' && <>
        <Field label={t('workflow.inspector.checkCommand')}>
          <input className={`${workflowField} font-mono`} placeholder={t('workflow.inspector.checkCommandPlaceholder')} value={config.command ?? ''}
            onChange={event => update({ command: event.target.value })} />
          <span className="block text-[10.5px] font-normal leading-relaxed text-zinc-400">{t('workflow.inspector.checkCommandHint')}</span>
        </Field>
        <Field label={t('workflow.inspector.checkTimeout')}>
          <input type="number" min={1} max={CHECK_MAX_TIMEOUT_MINUTES} className={workflowField}
            value={config.timeoutMinutes ?? CHECK_DEFAULT_TIMEOUT_MINUTES}
            onChange={event => update({ timeoutMinutes: Number.isFinite(event.target.valueAsNumber)
              ? Math.min(CHECK_MAX_TIMEOUT_MINUTES, Math.max(1, Math.round(event.target.valueAsNumber))) : undefined })} />
        </Field>
      </>}
      {type === 'human_gate' && <Field label={t('workflow.inspector.humanPrompt')}>
        <textarea rows={4} className={workflowField} value={config.humanPrompt ?? ''}
          onChange={event => update({ humanPrompt: event.target.value })} />
      </Field>}
      {(participants || type === 'moderator_synthesize' || type === 'adversarial_debate') &&
        <PromptTemplate value={config.promptTemplate ?? ''} disabled={readOnly} change={value => update({ promptTemplate: value })} />}
      {(type === 'custom_stage' || type === 'moderator_synthesize') && <Toggle label={t('workflow.inspector.updateDeliverable')}
        value={config.updateDeliverable ?? type === 'moderator_synthesize'} change={value => update({ updateDeliverable: value })} />}
      {type === 'finalize' && <Toggle label={t('workflow.inspector.moderatorSignoff')} value={config.runModeratorSignoff !== false}
        change={value => update({ runModeratorSignoff: value })} />}
    </>
  );
}
