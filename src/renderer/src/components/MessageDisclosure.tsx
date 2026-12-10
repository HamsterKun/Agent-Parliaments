import React, { useLayoutEffect, useRef } from 'react';
import {
  Check, ChevronDown, FilePenLine, Info, Lightbulb, ListChecks, Loader2, Search, Terminal, Wrench, X,
  type LucideIcon,
} from 'lucide-react';
import type { ToolActivity } from '@shared/types';
import { useT } from '../store/useParliamentStore';
import { groupToolEvents, isGenericToolLabel, type ToolRun } from '@shared/tool-activity';

/** A collapsible strip on an agent message, styled like the app's cards rather than a raw log pane */
const Disclosure: React.FC<{
  icon: LucideIcon;
  label: string;
  meta?: string;
  live?: boolean;
  open: boolean;
  onToggle: () => void;
  children: React.ReactNode;
}> = ({ icon: Icon, label, meta, live, open, onToggle, children }) => (
  <div
    className={`rounded-xl border transition-[background-color,border-color,box-shadow] duration-200 ${
      open
        ? 'w-full border-zinc-950/[0.07] bg-zinc-50/70'
        : 'w-fit max-w-full border-zinc-950/[0.06] bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)] hover:border-zinc-950/[0.1] hover:bg-zinc-50/70'
    }`}
  >
    <button
      type="button"
      aria-expanded={open}
      onClick={onToggle}
      className="flex w-full items-center gap-2 rounded-xl py-1.5 pl-1.5 pr-2.5 text-left cursor-pointer"
    >
      <span className="grid h-5 w-5 shrink-0 place-items-center rounded-md bg-white text-zinc-500 ring-1 ring-zinc-950/[0.07]">
        <Icon className="h-3 w-3" />
      </span>
      <span className="text-[12px] font-medium text-zinc-700">{label}</span>
      {meta && <span className="kbd-meta text-[10.5px] text-zinc-400">{meta}</span>}
      {live && <span className="live-dot h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-500" aria-hidden="true" />}
      <ChevronDown
        className={`ml-auto h-3.5 w-3.5 shrink-0 text-zinc-400 transition-transform duration-200 ${open ? '' : '-rotate-90'}`}
      />
    </button>
    {/* inline-size containment: the folded body must not widen the collapsed pill to the text's width */}
    <div className={`grid [contain:inline-size] transition-[grid-template-rows] duration-200 ease-out ${open ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]'}`}>
      <div className="min-h-0 overflow-hidden" inert={!open}>
        <div className="border-t border-zinc-950/[0.06]">{children}</div>
      </div>
    </div>
  </div>
);

export const ThinkingDisclosure: React.FC<{
  thinking: string;
  active: boolean;
  open: boolean;
  onToggle: () => void;
}> = ({ thinking, active, open, onToggle }) => {
  const t = useT();
  const body = useRef<HTMLDivElement>(null);
  // Follow the stream while the model is still thinking, so the newest reasoning stays in view
  useLayoutEffect(() => {
    if (active && open && body.current) body.current.scrollTop = body.current.scrollHeight;
  }, [thinking, active, open]);

  return (
    <Disclosure
      icon={Lightbulb}
      label={active ? t('chat.thinkingNow') : t('chat.thinkingProcess')}
      meta={t('chat.thinkingChars', { count: thinking.length })}
      live={active}
      open={open}
      onToggle={onToggle}
    >
      <div
        ref={body}
        className="max-h-72 overflow-y-auto px-3.5 py-2.5 text-[12.5px] leading-[1.7] text-zinc-500 whitespace-pre-wrap break-words"
      >
        {thinking}
      </div>
    </Disclosure>
  );
};

const KIND_ICON: Record<ToolActivity['kind'], LucideIcon> = {
  cmd: Terminal, patch: FilePenLine, tool: Wrench, search: Search, plan: ListChecks, info: Info,
};

const RunStatus: React.FC<{ run: ToolRun; streaming: boolean }> = ({ run, streaming }) => {
  const t = useT();
  if (run.state === 'done') return <Check className="h-3.5 w-3.5 shrink-0 text-emerald-600" aria-label={t('chat.tool.done')} />;
  if (run.state === 'failed') return <X className="h-3.5 w-3.5 shrink-0 text-rose-500" aria-label={t('chat.tool.failed')} />;
  if (run.state === 'running' && streaming) {
    return <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-zinc-400" aria-label={t('chat.tool.running')} />;
  }
  return null;
};

export const ToolActivityDisclosure: React.FC<{
  events: ToolActivity[];
  streaming: boolean;
  open: boolean;
  onToggle: () => void;
}> = ({ events, streaming, open, onToggle }) => {
  const t = useT();
  const runs = groupToolEvents(events);
  const live = streaming && runs.some(run => run.state === 'running');

  return (
    <Disclosure
      icon={Wrench}
      label={t('chat.toolCalls')}
      meta={t('chat.toolCount', { count: runs.length })}
      live={live}
      open={open}
      onToggle={onToggle}
    >
      <ul className="max-h-56 overflow-y-auto py-1">
        {runs.map((run, index) => {
          const Icon = KIND_ICON[run.kind] ?? Wrench;
          return (
            <li key={run.id} className="flex items-center gap-2.5 px-3 py-1.5 text-[12px]">
              <Icon className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
              <span className="min-w-0 flex-1 truncate text-zinc-600" title={run.label}>
                {isGenericToolLabel(run.label) ? t('chat.tool.unnamed', { index: index + 1 }) : run.label}
              </span>
              <RunStatus run={run} streaming={streaming} />
            </li>
          );
        })}
      </ul>
    </Disclosure>
  );
};
