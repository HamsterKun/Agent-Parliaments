import { useRef, type ReactNode } from 'react';
import { Trash2 } from 'lucide-react';
import { workflowNodeMetadata, type WorkflowEdge, type WorkflowNode, type WorkflowNodeConfig, type WorkflowPreset, type WorkflowValidationResult } from '@shared/workflow';
import { approvalLabels, categoryStyle, nodeIcons, participantLabels, workflowDangerButton, workflowField } from './workflow-ui';

function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="block space-y-1.5 text-[12px] font-medium text-zinc-700"><span>{label}</span>{children}</label>;
}

function Choice<T extends string>({ label, value, options, change }: {
  label: string; value: T; options: Record<T, string>; change: (value: T) => void;
}) {
  return (
    <Field label={label}>
      <select className={workflowField} value={value} onChange={event => change(event.target.value as T)}>
        {(Object.keys(options) as T[]).map(key => <option key={key} value={key}>{options[key]}</option>)}
      </select>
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

const PROMPT_VARIABLES = [
  { token: '{{topic}}', label: '议题内容', hint: '运行时自动替换为当前讨论组的核心议题' },
  { token: '{{criteria}}', label: '验收标准', hint: '运行时自动替换为设定的交付验收标准' },
  { token: '{{deliverable}}', label: '当前交付稿', hint: '运行时自动替换为右侧最新的中央交付文档' },
  { token: '{{last_stage}}', label: '上一环节发言', hint: '运行时自动替换为上一个节点全体成员的发言内容' },
] as const;

function PromptTemplate({ value, disabled, change }: { value: string; disabled: boolean; change: (value: string) => void }) {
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
      <Field label="提示词模板">
        <textarea ref={field} rows={5} value={value} className={workflowField}
          placeholder="为这个环节补充任务和输出要求" onChange={event => change(event.target.value)} />
      </Field>
      {!disabled && (
        <div className="space-y-1.5">
          <div>
            <div className="text-[11px] font-medium text-zinc-500">快捷插入上下文</div>
            <div className="text-[10px] text-zinc-400">点击插入，运行时自动替换为对应内容</div>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {PROMPT_VARIABLES.map(item => (
              <button type="button" key={item.token} title={`${item.hint}（插入 ${item.token}）`}
                onMouseDown={event => event.preventDefault()} onClick={() => insert(item.token)}
                className="chip inline-flex cursor-pointer items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium hover:text-blue-700 disabled:opacity-45">
                + {item.label}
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
  const metadata = node && workflowNodeMetadata(node.type);
  const Icon = node && nodeIcons[node.type];
  const source = edge && preset.nodes.find(node => node.id === edge.source);
  const target = edge && preset.nodes.find(node => node.id === edge.target);
  return (
    <aside className="w-52 xl:w-72 shrink-0 overflow-y-auto border-l border-zinc-100/90 bg-white p-3.5 xl:p-4" aria-label="属性检查器">
      <h2 className="mb-4 text-[12.5px] font-semibold tracking-[-0.01em] text-zinc-950">{node ? '节点属性' : edge ? '连线属性' : '预设属性'}</h2>
      {metadata && Icon && (
        <div className="mb-4 flex gap-2.5 rounded-xl border border-zinc-200/65 bg-[#FAFAFB] p-2.5">
          <span className={`shrink-0 self-start rounded-lg border p-1.5 ${categoryStyle[metadata.category].icon}`}><Icon size={15} /></span>
          <div>
            <div className="text-[12px] font-semibold text-zinc-900">{metadata.title}</div>
            <div className="mt-0.5 text-[11px] text-zinc-500 leading-relaxed">{metadata.shortDesc}</div>
          </div>
        </div>
      )}
      {edge && <p className="mb-4 break-words rounded-xl border border-zinc-200/65 bg-[#FAFAFB] px-3 py-2 text-[12px] font-medium text-zinc-700">
        {source?.label} → {target?.label}
      </p>}
      <fieldset disabled={readOnly} className="min-w-0 space-y-4">
        {node ? <NodeFields node={node} readOnly={readOnly} edit={editNode} /> : edge ? (
          <>
            <Field label="连线标签">
              <input className={workflowField} value={edge.label ?? ''} onChange={event => editEdge({ ...edge, label: event.target.value })} />
            </Field>
            <Field label="回环次数上限">
              <input type="number" min={1} placeholder="跟随讨论组上限" className={workflowField} value={edge.maxTraversals ?? ''}
                onChange={event => editEdge({ ...edge, maxTraversals: event.target.value ? event.target.valueAsNumber : undefined })} />
            </Field>
          </>
        ) : (
          <>
            <Field label="预设名称">
              <input className={workflowField} value={preset.name} onChange={event => editPreset({ name: event.target.value })} />
            </Field>
            <Field label="描述">
              <textarea rows={4} className={workflowField} value={preset.description}
                onChange={event => editPreset({ description: event.target.value })} />
            </Field>
            <p className="rounded-xl border border-zinc-200/65 bg-[#FAFAFB] px-3 py-2 text-[11px] font-medium tabular-nums text-zinc-600">
              {preset.nodes.length} 个节点 · {preset.edges.length} 条连线 · {validation.valid ? '流程有效' : '待修正'}
            </p>
          </>
        )}
        {!readOnly && (node || edge) && <button type="button" className={`${workflowDangerButton} px-2!`} onClick={deleteSelected}>
          <Trash2 size={14} />{node ? '删除节点' : '删除连线'}
        </button>}
      </fieldset>
    </aside>
  );
}

function NodeFields({ node, readOnly, edit }: { node: WorkflowNode; readOnly: boolean; edit: (node: WorkflowNode) => void }) {
  const { type, config } = node;
  const participants = type === 'blind_draft' || type === 'round_robin' || type === 'peer_critique' || type === 'custom_stage';
  const update = (patch: WorkflowNodeConfig) => edit({ ...node, config: { ...config, ...patch } });
  return (
    <>
      <Field label="节点标签">
        <input className={workflowField} value={node.label} onChange={event => edit({ ...node, label: event.target.value })} />
      </Field>
      {participants && <Choice label="参与席位" value={config.participants ?? 'non_moderators'} options={participantLabels}
        change={value => update({ participants: value })} />}
      {participants && config.participants === 'role_match' && <Field label="角色或席位名称关键词">
        <input className={workflowField} placeholder="用逗号分隔" value={config.roleKeyword ?? ''}
          onChange={event => update({ roleKeyword: event.target.value })} />
      </Field>}
      {participants && type !== 'round_robin' && <Choice label="执行方式" value={config.executionMode ?? 'parallel'}
        options={{ parallel: '并行', sequential: '串行' }} change={value => update({ executionMode: value })} />}
      {type === 'peer_critique' && <>
        <Choice label="评审对象" value={config.critiqueTarget ?? 'deliverable_and_last'}
          options={{ deliverable_and_last: '草稿和上一环节', last_stage: '上一环节', deliverable: '交付草稿' }}
          change={value => update({ critiqueTarget: value })} />
        <Choice label="评审强度" value={config.strictness ?? 'constructive'} options={{ constructive: '建设性', strict: '严格' }}
          change={value => update({ strictness: value })} />
      </>}
      {type === 'adversarial_debate' && <>
        <Field label="红队关键词">
          <input className={workflowField} placeholder="用逗号分隔" value={config.redTeamKeyword ?? config.roleKeyword ?? ''}
            onChange={event => update({ redTeamKeyword: event.target.value, roleKeyword: undefined })} />
        </Field>
        <Field label="攻防轮数">
          <input type="number" min={1} max={3} className={workflowField} value={config.debateExchanges ?? 1}
            onChange={event => update({ debateExchanges: event.target.value ? event.target.valueAsNumber : undefined })} />
        </Field>
      </>}
      {type === 'consensus_vote' && <Choice label="通过规则" value={config.approvalRule ?? 'unanimous'} options={approvalLabels}
        change={value => update({ approvalRule: value })} />}
      {type === 'human_gate' && <Field label="拍板时提示">
        <textarea rows={4} className={workflowField} value={config.humanPrompt ?? ''}
          onChange={event => update({ humanPrompt: event.target.value })} />
      </Field>}
      {(participants || type === 'moderator_synthesize' || type === 'adversarial_debate') &&
        <PromptTemplate value={config.promptTemplate ?? ''} disabled={readOnly} change={value => update({ promptTemplate: value })} />}
      {(type === 'custom_stage' || type === 'moderator_synthesize') && <Toggle label="更新交付草稿"
        value={config.updateDeliverable ?? type === 'moderator_synthesize'} change={value => update({ updateDeliverable: value })} />}
      {type === 'finalize' && <Toggle label="由主持签核" value={config.runModeratorSignoff !== false}
        change={value => update({ runModeratorSignoff: value })} />}
    </>
  );
}
