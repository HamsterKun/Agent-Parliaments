import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowRight, Check, ChevronDown, MessageCircle, Workflow } from 'lucide-react';
import { defaultWorkflowId, workflowKind } from '@shared/workflow';
import type { ParliamentSession } from '@shared/types';
import { useParliamentStore, useT } from '../../store/useParliamentStore';

export function WorkflowPresetPicker({ session, disabled, directAvailable }: {
  session: ParliamentSession;
  disabled: boolean;
  /** Direct chat (no council) can be picked once a run has finished */
  directAvailable: boolean;
}) {
  const t = useT();
  const allWorkflows = useParliamentStore(state => state.workflows);
  // Code sessions run code workflows only, discussions the rest
  const kind = session.kind === 'code' ? 'code' : 'discussion';
  const workflows = allWorkflows.filter(preset => workflowKind(preset) === kind);
  const updateSession = useParliamentStore(state => state.updateSession);
  const openWorkflowEditor = useParliamentStore(state => state.openWorkflowEditor);
  const [open, setOpen] = useState(false);
  /** The popover hangs left from the chip; when the toolbar collapses the chip moves left and
   *  the popover would be clipped by the chat column, so it then opens to the right instead. */
  const [alignLeft, setAlignLeft] = useState(false);
  const picker = useRef<HTMLDivElement>(null);
  const popover = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const chosen = workflows.find(workflow => workflow.id === session.workflowId)
    ?? workflows.find(workflow => workflow.id === defaultWorkflowId(kind)) ?? workflows[0] ?? allWorkflows[0];
  const current = disabled && session.workflowSnapshot ? session.workflowSnapshot : chosen;
  const direct = !disabled && directAvailable && session.conversationMode === 'direct';
  const title = direct ? t('workflow.picker.directDesc') : disabled ? t('workflow.picker.running', { name: current.name })
    : session.phase === 'paused' && session.workflowSnapshot ? t('workflow.picker.nextRun') : t('workflow.picker.current', { name: current.name });

  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      if (!picker.current?.contains(event.target as Node)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setOpen(false);
      trigger.current?.focus();
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [open]);

  useEffect(() => {
    if (disabled) setOpen(false);
  }, [disabled]);

  useLayoutEffect(() => {
    if (!open || !picker.current || !popover.current) return;
    let clip = picker.current.parentElement;
    while (clip && getComputedStyle(clip).overflowX === 'visible') clip = clip.parentElement;
    const bound = clip ? clip.getBoundingClientRect().left : 0;
    setAlignLeft(picker.current.getBoundingClientRect().right - popover.current.offsetWidth < bound + 8);
  }, [open]);

  return (
    <div className="relative min-w-0 shrink" ref={picker}>
      <button type="button" title={title} aria-label={direct ? t('workflow.picker.direct') : t('workflow.picker.current', { name: current.name })} aria-expanded={open} ref={trigger}
        disabled={disabled} onClick={() => setOpen(value => !value)}
        className="chip flex h-7 max-w-full items-center gap-1.5 rounded-lg px-2.5 @max-[46rem]:gap-1 @max-[46rem]:px-2 text-[11.5px] font-medium cursor-pointer disabled:cursor-default disabled:opacity-60">
        {direct ? <MessageCircle className="h-3.5 w-3.5 shrink-0 text-sky-600" /> : <Workflow className="h-3.5 w-3.5 shrink-0 text-zinc-400" />}
        {/* Label collapses with the rest of the composer toolbar (container query on the toolbar) */}
        <span className="truncate @max-[46rem]:hidden">{direct ? t('workflow.picker.direct') : current.name}</span>
        <ChevronDown className={`h-3 w-3 shrink-0 text-zinc-400 transition-transform duration-150 ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && !disabled && (
        <div ref={popover} className={`workflow-picker-popover anim-pop-in surface-float absolute bottom-full ${alignLeft ? 'left-0' : 'right-0'} z-20 mb-2 w-68 rounded-2xl p-1.5`}>
          <button type="button" aria-pressed={direct} disabled={!directAvailable} onClick={() => {
            setOpen(false);
            trigger.current?.focus();
            if (!direct) void updateSession(session.id, { conversationMode: 'direct' }).catch(() => {});
          }} className={`mb-1 flex w-full items-start gap-2.5 rounded-xl p-2 text-left transition-colors ${
            direct ? 'bg-sky-50/80' : directAvailable ? 'hover:bg-zinc-50 cursor-pointer' : 'cursor-not-allowed opacity-55'
          }`}>
            <span className={`mt-px flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-md ${
              direct ? 'bg-sky-600 text-white' : 'bg-sky-50 text-sky-600 ring-1 ring-sky-200/70'
            }`}>{direct ? <Check size={11} strokeWidth={2.5} /> : <MessageCircle size={11} />}</span>
            <span className="min-w-0">
              <span className="block truncate text-xs font-medium text-zinc-900">{t('workflow.picker.direct')}</span>
              <span className="mt-0.5 block text-[11px] leading-relaxed text-zinc-500">
                {directAvailable ? t('workflow.picker.directDesc') : t('workflow.picker.directLocked')}
              </span>
            </span>
          </button>
          <div className="border-t border-zinc-100 px-2 pb-1 pt-2 text-[10.5px] font-medium text-zinc-400">{t(kind === 'code' ? 'workflow.picker.codeGroup' : 'workflow.picker.councilGroup')}</div>
          <div className="max-h-60 overflow-y-auto space-y-0.5" role="group" aria-label={t('workflow.picker.group')}>
            {workflows.map(preset => {
              const selected = !direct && preset.id === chosen.id;
              return (
                <button key={preset.id} type="button" aria-pressed={selected} onClick={() => {
                  setOpen(false);
                  trigger.current?.focus();
                  if (!selected || session.workflowId !== preset.id || session.conversationMode === 'direct') {
                    void updateSession(session.id, { workflowId: preset.id }).catch(() => {});
                  }
                }} className={`flex w-full items-start gap-2.5 rounded-xl p-2 text-left transition-colors cursor-pointer ${
                  selected ? 'bg-zinc-100/80' : 'hover:bg-zinc-50'
                }`}>
                  <span className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border transition-colors ${
                    selected ? 'border-zinc-900 bg-zinc-900 text-white' : 'border-zinc-300 bg-white'
                  }`}>{selected && <Check size={10} strokeWidth={2.5} />}</span>
                  <span className="min-w-0">
                    <span className="block truncate text-xs font-medium text-zinc-900">{preset.name}</span>
                    {preset.description && <span className="mt-0.5 block text-[11px] leading-relaxed text-zinc-500">{preset.description}</span>}
                  </span>
                </button>
              );
            })}
          </div>
          <div className="mt-1 border-t border-zinc-100 pt-1">
            <button type="button" className="flex w-full items-center justify-between rounded-xl px-2.5 py-2 text-xs font-medium text-zinc-800 hover:bg-zinc-100/80 transition-colors cursor-pointer"
              onClick={() => openWorkflowEditor(chosen.id || defaultWorkflowId(kind))}>
              {t('workflow.picker.openEditor')} <ArrowRight size={13} className="text-zinc-400" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
