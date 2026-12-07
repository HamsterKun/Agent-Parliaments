import React from 'react';
import { Plus, RefreshCw, Trash2, SlidersHorizontal } from 'lucide-react';
import type { ParliamentSession } from '@shared/types';
import { useParliamentStore } from '../store/useParliamentStore';
import { AVAILABILITY_DOT, HARNESS_VISUAL, PHASE_VISUAL } from '../theme';

const ParliamentSeal: React.FC<{ className?: string }> = ({ className = 'w-5 h-5' }) => (
  <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
    <path
      d="M12 3L4 8.5V10H20V8.5L12 3Z"
      stroke="#E2B96F"
      strokeWidth="1.5"
      strokeLinejoin="round"
    />
    <path
      d="M6.5 10V17.5M10.2 10V17.5M13.8 10V17.5M17.5 10V17.5"
      stroke="#E2B96F"
      strokeWidth="1.5"
      strokeLinecap="round"
    />
    <path
      d="M4 20H20"
      stroke="#E2B96F"
      strokeWidth="1.5"
      strokeLinecap="round"
    />
  </svg>
);

export const Sidebar: React.FC = () => {
  const {
    harnesses,
    harnessesLoading,
    sessions,
    activeSessionId,
    selectSession,
    deleteSession,
    refreshHarnesses,
    setCreateModalOpen,
    setHarnessDrawerOpen,
  } = useParliamentStore();

  const readyCount = harnesses.filter((h) => h.availability === 'ready').length;

  const renderSessionItem = (session: ParliamentSession) => {
    const active = session.id === activeSessionId;
    const phase = PHASE_VISUAL[session.phase];
    return (
      <div
        key={session.id}
        onClick={() => void selectSession(session.id)}
        className={`group relative rounded-xl px-3 py-2.5 cursor-pointer transition-all ${
          active
            ? 'bg-white/[0.065] text-[#F5F6F8] shadow-[inset_0_1px_0_rgba(255,255,255,0.05)]'
            : 'text-zinc-400 hover:bg-white/[0.03] hover:text-zinc-200'
        }`}
      >
        {active && (
          <span className="absolute left-0 top-2.5 bottom-2.5 w-[2px] rounded-full bg-[#E2B96F]" />
        )}

        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${phase.dot}`} />
            <span className="text-[13px] font-medium truncate">{session.title}</span>
          </div>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              void deleteSession(session.id);
            }}
            title="删除讨论组"
            className="opacity-0 group-hover:opacity-100 p-1 rounded-md hover:bg-rose-500/15 text-zinc-500 hover:text-rose-300 transition-all cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="mt-1 pl-3.5 flex items-center justify-between text-[11px] text-zinc-500">
          <span className="truncate max-w-[130px]">
            {session.topic ? session.topic : '等待下发议题'}
          </span>
          <span className="shrink-0 font-mono text-[10px] text-zinc-500">
            {session.members.length}席 · {phase.label}
          </span>
        </div>
      </div>
    );
  };

  return (
    <aside className="w-64 shrink-0 border-r border-white/[0.06] bg-[#0D0F14] flex flex-col h-full select-none">
      {/* Brand Header */}
      <div className="px-4 pt-4 pb-3">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-xl bg-[#E2B96F]/[0.08] border border-[#E2B96F]/25 flex items-center justify-center">
            <ParliamentSeal className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <h1 className="text-[13.5px] font-semibold tracking-tight text-[#F3F4F6]">
              Agent Parliaments
            </h1>
            <p className="text-[10.5px] text-zinc-500 tracking-wide">MULTI-HARNESS COUNCIL</p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setCreateModalOpen(true)}
          className="mt-4 w-full flex items-center justify-center gap-2 rounded-xl bg-[#ECEEF2] hover:bg-white active:scale-[0.99] text-[#090A0D] text-xs font-semibold py-2.5 px-3 transition-all shadow-sm cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5 stroke-[2.5]" />
          新建讨论组
        </button>
      </div>

      {/* Sessions */}
      <div className="flex-1 overflow-y-auto px-2.5 py-2 space-y-1">
        <div className="px-2 pb-1.5 flex items-center justify-between text-[10.5px] font-medium uppercase tracking-wider text-zinc-500">
          <span>议会列表</span>
          <span className="font-mono text-zinc-600">{sessions.length}</span>
        </div>

        {sessions.length === 0 ? (
          <div className="mx-1 mt-2 rounded-xl border border-dashed border-white/[0.08] px-3 py-5 text-center text-xs text-zinc-500 leading-relaxed">
            暂无讨论组
            <br />
            <span className="text-[11px] text-zinc-600">点击上方按钮起个标题即可进入</span>
          </div>
        ) : (
          sessions.map(renderSessionItem)
        )}
      </div>

      {/* Bottom Local Engines Dock */}
      <div className="p-3 border-t border-white/[0.06] bg-[#0B0C10]">
        <div className="flex items-center justify-between mb-2 px-1">
          <button
            type="button"
            onClick={() => setHarnessDrawerOpen(true)}
            className="inline-flex items-center gap-1.5 text-[11px] text-zinc-400 hover:text-zinc-100 transition-colors cursor-pointer"
          >
            <SlidersHorizontal className="w-3 h-3 text-[#E2B96F]/80" />
            <span>本地引擎</span>
            <span className="font-mono text-[10px] text-zinc-500">
              {readyCount}/{harnesses.length}
            </span>
          </button>
          <button
            type="button"
            onClick={() => void refreshHarnesses()}
            disabled={harnessesLoading}
            title="刷新本机 Harness 与模型清单"
            className="p-1 rounded-md text-zinc-500 hover:text-zinc-200 hover:bg-white/[0.06] disabled:opacity-40 transition-colors cursor-pointer"
          >
            <RefreshCw className={`w-3 h-3 ${harnessesLoading ? 'animate-spin' : ''}`} />
          </button>
        </div>

        <button
          type="button"
          onClick={() => setHarnessDrawerOpen(true)}
          className="w-full flex items-center justify-between gap-1 px-2 py-1.5 rounded-lg bg-white/[0.03] hover:bg-white/[0.06] border border-white/[0.05] transition-colors cursor-pointer"
        >
          {harnesses.map((h) => (
            <span
              key={h.id}
              title={`${h.name}: ${h.availability === 'ready' ? `${h.models.length} 模型就绪` : h.availability}`}
              className="inline-flex items-center gap-1 text-[10px] font-mono text-zinc-400"
            >
              <span className={`w-1.5 h-1.5 rounded-full ${AVAILABILITY_DOT[h.availability]}`} />
              {HARNESS_VISUAL[h.id].code}
            </span>
          ))}
        </button>
      </div>
    </aside>
  );
};
