import React from 'react';
import { RefreshCw, SquarePen, Trash2 } from 'lucide-react';
import type { ParliamentSession } from '@shared/types';
import { useParliamentStore } from '../store/useParliamentStore';
import { AVAILABILITY_DOT, PHASE_VISUAL } from '../theme';
import { HarnessLogo } from './HarnessLogo';

export const Sidebar: React.FC = () => {
  const {
    harnesses,
    harnessesLoading,
    sessions,
    activeSessionId,
    selectSession,
    openHome,
    deleteSession,
    refreshHarnesses,
    setHarnessDrawerOpen,
  } = useParliamentStore();

  const readyCount = harnesses.filter((h) => h.availability === 'ready').length;
  const isHome = activeSessionId === null;

  const renderSessionItem = (session: ParliamentSession) => {
    const active = session.id === activeSessionId;
    const phase = PHASE_VISUAL[session.phase];
    return (
      <div
        key={session.id}
        onClick={() => void selectSession(session.id)}
        className={`group relative rounded-xl px-3 py-2 cursor-pointer transition-all ${
          active
            ? 'bg-black/[0.06] text-zinc-950 font-medium'
            : 'text-zinc-600 hover:bg-black/[0.035] hover:text-zinc-900'
        }`}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${phase.dot}`} />
            <span className="text-[13px] truncate">{session.title}</span>
          </div>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              void deleteSession(session.id);
            }}
            title="删除讨论组"
            className="opacity-0 group-hover:opacity-100 p-1 rounded-md hover:bg-rose-100/80 text-zinc-400 hover:text-rose-600 transition-all cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="mt-0.5 pl-3.5 flex items-center justify-between text-[11px] font-normal text-zinc-400">
          <span className="truncate max-w-[125px]">
            {session.topic ? session.topic : '等待下发议题'}
          </span>
          <span className="shrink-0 text-[10.5px] text-zinc-400">
            {session.members.length}席 · {phase.label}
          </span>
        </div>
      </div>
    );
  };

  return (
    <aside className="w-60 shrink-0 bg-[#F4F5F7] flex flex-col h-full select-none px-3 pt-2 pb-3">
      {/* Airy, Borderless "New Chamber" Nav Item (mirrors Codex Desktop's 新聊天) */}
      <button
        type="button"
        onClick={openHome}
        className={`w-full flex items-center gap-2.5 rounded-xl px-3 py-2 text-[13px] font-medium transition-colors cursor-pointer ${
          isHome
            ? 'bg-black/[0.06] text-zinc-950'
            : 'text-zinc-700 hover:bg-black/[0.04] hover:text-zinc-950'
        }`}
      >
        <SquarePen className="w-4 h-4 text-zinc-500" />
        <span>新建讨论组</span>
      </button>

      {/* Sessions */}
      <div className="flex-1 overflow-y-auto pt-5 space-y-1">
        <div className="px-3 pb-1.5 flex items-center justify-between text-[11px] font-medium text-zinc-400">
          <span>最近讨论组</span>
          <span className="font-mono text-[10.5px]">{sessions.length}</span>
        </div>

        {sessions.length === 0 ? (
          <div className="px-3 py-3 text-xs text-zinc-400 leading-relaxed">
            暂无历史讨论组
          </div>
        ) : (
          <div className="space-y-0.5">{sessions.map(renderSessionItem)}</div>
        )}
      </div>

      {/* Bottom Compact Local Engines Strip */}
      <div className="pt-3 mt-2 border-t border-zinc-200/80">
        <div className="flex items-center justify-between px-1.5 mb-2">
          <button
            type="button"
            onClick={() => setHarnessDrawerOpen(true)}
            className="text-[11px] font-medium text-zinc-500 hover:text-zinc-900 transition-colors cursor-pointer"
          >
            本地引擎 · {readyCount}/{harnesses.length}
          </button>
          <button
            type="button"
            onClick={() => void refreshHarnesses()}
            disabled={harnessesLoading}
            title="刷新本机 Harness 与模型清单"
            className="p-1 rounded-md text-zinc-400 hover:text-zinc-800 hover:bg-black/[0.05] disabled:opacity-40 transition-colors cursor-pointer"
          >
            <RefreshCw className={`w-3 h-3 ${harnessesLoading ? 'animate-spin' : ''}`} />
          </button>
        </div>

        <button
          type="button"
          onClick={() => setHarnessDrawerOpen(true)}
          className="w-full flex items-center justify-between gap-1 px-2.5 py-2 rounded-xl bg-white/80 hover:bg-white border border-zinc-200/70 transition-colors cursor-pointer"
        >
          {harnesses.map((h) => (
            <div
              key={h.id}
              title={`${h.name}: ${
                h.availability === 'ready'
                  ? h.id === 'custom-api'
                    ? 'OpenAI 兼容接口（添加席位时配置）'
                    : `${h.models.length} 模型就绪`
                  : h.availability
              }`}
              className="relative"
            >
              <HarnessLogo
                harnessId={h.id}
                size="sm"
                className={h.availability === 'ready' ? '' : 'opacity-45 grayscale'}
              />
              <span
                className={`absolute -bottom-0.5 -right-0.5 w-2 h-2 rounded-full ring-2 ring-white ${AVAILABILITY_DOT[h.availability]}`}
              />
            </div>
          ))}
        </button>
      </div>
    </aside>
  );
};
