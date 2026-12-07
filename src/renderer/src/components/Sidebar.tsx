import React from 'react';
import {
  Crown,
  Plus,
  RefreshCw,
  Server,
  Trash2,
  CheckCircle2,
  PauseCircle,
  PlayCircle,
  AlertCircle,
  StopCircle,
  Sparkles,
} from 'lucide-react';
import type { HarnessId, HarnessStatus, ParliamentPhase, ParliamentSession } from '@shared/types';
import { useParliamentStore } from '../store/useParliamentStore';

const PHASE_META: Record<
  ParliamentPhase,
  { label: string; color: string; icon: React.ReactNode }
> = {
  idle: { label: '待启动', color: 'text-slate-400 bg-slate-800/80', icon: <PlayCircle className="w-3 h-3" /> },
  briefing: { label: '立项中', color: 'text-sky-300 bg-sky-950/80', icon: <Sparkles className="w-3 h-3 animate-pulse" /> },
  blind_draft: { label: '盲写提案', color: 'text-indigo-300 bg-indigo-950/80', icon: <Sparkles className="w-3 h-3 animate-pulse" /> },
  critique_refine: { label: '交叉打磨', color: 'text-violet-300 bg-violet-950/80', icon: <Sparkles className="w-3 h-3 animate-pulse" /> },
  consensus_gate: { label: '共识表决', color: 'text-amber-300 bg-amber-950/80', icon: <Crown className="w-3 h-3 animate-pulse" /> },
  finalizing: { label: '终审交付', color: 'text-emerald-300 bg-emerald-950/80', icon: <CheckCircle2 className="w-3 h-3 animate-pulse" /> },
  completed: { label: '已交付', color: 'text-emerald-300 bg-emerald-950/80 border border-emerald-700/40', icon: <CheckCircle2 className="w-3 h-3" /> },
  paused: { label: '已暂停', color: 'text-amber-300 bg-amber-950/80', icon: <PauseCircle className="w-3 h-3" /> },
  stopped: { label: '已停止', color: 'text-slate-300 bg-slate-800/80', icon: <StopCircle className="w-3 h-3" /> },
  error: { label: '异常', color: 'text-rose-300 bg-rose-950/80', icon: <AlertCircle className="w-3 h-3" /> },
};

const HARNESS_DOT: Record<HarnessStatus['availability'], string> = {
  ready: 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.6)]',
  missing: 'bg-amber-400',
  coming_soon: 'bg-slate-600',
  error: 'bg-rose-500',
};

export const HARNESS_BADGE_STYLE: Record<HarnessId, string> = {
  antigravity: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
  codex: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  claude: 'bg-orange-500/15 text-orange-300 border-orange-500/30',
  deepseek: 'bg-blue-500/15 text-blue-300 border-blue-500/30',
  mock: 'bg-fuchsia-500/15 text-fuchsia-300 border-fuchsia-500/30',
};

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

  const renderSessionCard = (session: ParliamentSession) => {
    const active = session.id === activeSessionId;
    const meta = PHASE_META[session.phase];
    return (
      <div
        key={session.id}
        onClick={() => void selectSession(session.id)}
        className={`group relative rounded-xl p-3 cursor-pointer transition-all border ${
          active
            ? 'bg-indigo-950/40 border-indigo-500/50 shadow-sm'
            : 'bg-slate-900/40 border-slate-800/70 hover:bg-slate-900/80 hover:border-slate-700'
        }`}
      >
        <div className="flex items-start justify-between gap-2">
          <div className="font-medium text-sm text-slate-100 line-clamp-1">
            {session.title}
          </div>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              void deleteSession(session.id);
            }}
            title="删除讨论组"
            className="opacity-0 group-hover:opacity-100 p-1 rounded hover:bg-rose-500/20 text-slate-500 hover:text-rose-300 transition-opacity"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>

        <p className="text-xs text-slate-400 line-clamp-1 mt-1">{session.topic}</p>

        <div className="flex items-center justify-between mt-2.5 text-[11px]">
          <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full ${meta.color}`}>
            {meta.icon}
            {meta.label}
          </span>
          <span className="text-slate-500">
            {session.members.length} 席 · R{session.currentRound}/{session.maxRounds}
          </span>
        </div>
      </div>
    );
  };

  return (
    <aside className="w-72 shrink-0 border-r border-slate-800/90 bg-slate-950/95 flex flex-col h-full">
      {/* Brand */}
      <div className="p-4 border-b border-slate-800/80">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-indigo-500 to-violet-600 flex items-center justify-center shadow-lg shadow-indigo-500/20">
            <Crown className="w-4 h-4 text-white" />
          </div>
          <div>
            <h1 className="text-sm font-semibold tracking-tight text-slate-100">
              Agent Parliaments
            </h1>
            <p className="text-[11px] text-slate-400">多引擎圆桌议会</p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setCreateModalOpen(true)}
          className="mt-3.5 w-full flex items-center justify-center gap-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 active:bg-indigo-700 text-white text-xs font-medium py-2.5 px-3 transition-colors shadow-sm shadow-indigo-600/25 cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          新建讨论组
        </button>
      </div>

      {/* Harness Status Strip */}
      <div className="px-4 py-3 border-b border-slate-800/80">
        <div className="flex items-center justify-between mb-2">
          <button
            type="button"
            onClick={() => setHarnessDrawerOpen(true)}
            className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wider text-slate-400 hover:text-slate-200 cursor-pointer"
          >
            <Server className="w-3.5 h-3.5" />
            本地 Harness 引擎
          </button>
          <button
            type="button"
            onClick={() => void refreshHarnesses()}
            disabled={harnessesLoading}
            title="重新探测本地 Harness 与模型列表"
            className="p-1 rounded text-slate-400 hover:text-slate-200 hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${harnessesLoading ? 'animate-spin' : ''}`} />
          </button>
        </div>

        <div className="grid grid-cols-2 gap-1.5">
          {harnesses.map((h) => (
            <button
              key={h.id}
              type="button"
              onClick={() => setHarnessDrawerOpen(true)}
              className="flex items-center gap-2 px-2 py-1.5 rounded-lg bg-slate-900/70 hover:bg-slate-800/90 border border-slate-800/80 text-left transition-colors cursor-pointer"
            >
              <span className={`w-2 h-2 rounded-full shrink-0 ${HARNESS_DOT[h.availability]}`} />
              <div className="min-w-0">
                <div className="text-xs text-slate-200 truncate">{h.shortName}</div>
                <div className="text-[10px] text-slate-500 truncate">
                  {h.availability === 'ready'
                    ? `${h.models.length} 模型`
                    : h.availability === 'coming_soon'
                      ? '规划中'
                      : '未就绪'}
                </div>
              </div>
            </button>
          ))}
        </div>
      </div>

      {/* Session List */}
      <div className="flex-1 overflow-y-auto p-3 space-y-2">
        <div className="px-1 text-[11px] font-medium uppercase tracking-wider text-slate-500">
          讨论组 ({sessions.length})
        </div>
        {sessions.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-800 p-4 text-center text-xs text-slate-500 mt-2">
            还没有讨论组。点击上方「新建讨论组」召集你的 Agent 议会。
          </div>
        ) : (
          sessions.map(renderSessionCard)
        )}
      </div>
    </aside>
  );
};
