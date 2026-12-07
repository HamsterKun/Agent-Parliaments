import React, { useEffect, useRef, useState } from 'react';
import {
  Brain,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Crown,
  Pause,
  Play,
  Send,
  ShieldAlert,
  Square,
  Terminal,
  User,
  Flag,
} from 'lucide-react';
import type { ParliamentMessage, ParliamentSession } from '@shared/types';
import { useParliamentStore } from '../store/useParliamentStore';
import { MarkdownView } from './MarkdownView';
import { HARNESS_BADGE_STYLE } from './Sidebar';

interface ChatStreamProps {
  session: ParliamentSession;
}

const MessageCard: React.FC<{ msg: ParliamentMessage }> = ({ msg }) => {
  const [showThinking, setShowThinking] = useState(Boolean(msg.streaming && msg.thinking));
  const [showTools, setShowTools] = useState(false);

  if (msg.senderType === 'system') {
    return (
      <div className="flex items-center justify-center my-3">
        <div className="text-[11px] text-slate-400 bg-slate-900/90 border border-slate-800 px-3 py-1 rounded-full">
          {msg.content}
        </div>
      </div>
    );
  }

  if (msg.senderType === 'user') {
    return (
      <div className="flex justify-end">
        <div className="max-w-[82%] rounded-2xl rounded-tr-sm bg-indigo-600/20 border border-indigo-500/40 px-4 py-3">
          <div className="flex items-center gap-1.5 text-[11px] text-indigo-300 font-medium mb-1">
            <User className="w-3.5 h-3.5" />
            {msg.senderName} · R{msg.round}
          </div>
          <MarkdownView content={msg.content} />
        </div>
      </div>
    );
  }

  const badgeStyle = msg.harnessId
    ? HARNESS_BADGE_STYLE[msg.harnessId]
    : 'bg-slate-800 text-slate-300 border-slate-700';

  return (
    <div
      className={`rounded-2xl border p-4 transition-colors ${
        msg.isModerator
          ? 'bg-slate-900/85 border-amber-500/30 shadow-sm'
          : 'bg-slate-900/55 border-slate-800/90'
      }`}
    >
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
        <div className="flex items-center gap-2 min-w-0">
          {msg.isModerator && (
            <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-300 border border-amber-500/30">
              <Crown className="w-3 h-3" />
              主持
            </span>
          )}
          <span className="font-semibold text-sm text-slate-100 truncate">
            {msg.senderName}
          </span>
          {msg.harnessId && (
            <span className={`text-[10px] px-2 py-0.5 rounded-md border ${badgeStyle}`}>
              {msg.harnessId} · {msg.modelId} · {msg.effort}
            </span>
          )}
        </div>

        <div className="flex items-center gap-2 text-[11px] text-slate-500">
          <span>Round {msg.round}</span>
          {msg.streaming && (
            <span className="inline-flex items-center gap-1 text-indigo-400">
              <span className="w-1.5 h-1.5 rounded-full bg-indigo-400 animate-ping" />
              发言中
            </span>
          )}
        </div>
      </div>

      {/* Collapsible Thinking */}
      {msg.thinking && (
        <div className="mb-3 rounded-xl bg-slate-950/75 border border-slate-800/80 overflow-hidden">
          <button
            type="button"
            onClick={() => setShowThinking((v) => !v)}
            className="w-full flex items-center justify-between px-3 py-1.5 text-[11px] text-slate-400 hover:text-slate-200 cursor-pointer"
          >
            <span className="inline-flex items-center gap-1.5">
              <Brain className="w-3.5 h-3.5 text-violet-400" />
              思考过程 ({msg.thinking.length} 字)
            </span>
            {showThinking ? (
              <ChevronDown className="w-3.5 h-3.5" />
            ) : (
              <ChevronRight className="w-3.5 h-3.5" />
            )}
          </button>
          {showThinking && (
            <pre className="px-3 pb-2.5 text-[11px] leading-relaxed text-slate-400 whitespace-pre-wrap font-mono border-t border-slate-800/60 pt-2 max-h-56 overflow-y-auto">
              {msg.thinking}
            </pre>
          )}
        </div>
      )}

      {/* Collapsible Tool Events */}
      {msg.toolEvents.length > 0 && (
        <div className="mb-3 rounded-xl bg-slate-950/75 border border-slate-800/80 overflow-hidden">
          <button
            type="button"
            onClick={() => setShowTools((v) => !v)}
            className="w-full flex items-center justify-between px-3 py-1.5 text-[11px] text-slate-400 hover:text-slate-200 cursor-pointer"
          >
            <span className="inline-flex items-center gap-1.5">
              <Terminal className="w-3.5 h-3.5 text-emerald-400" />
              工具调用记录 ({msg.toolEvents.length})
            </span>
            {showTools ? (
              <ChevronDown className="w-3.5 h-3.5" />
            ) : (
              <ChevronRight className="w-3.5 h-3.5" />
            )}
          </button>
          {showTools && (
            <div className="px-3 pb-2.5 pt-2 border-t border-slate-800/60 space-y-1 max-h-44 overflow-y-auto">
              {msg.toolEvents.map((ev) => (
                <div key={ev.id} className="text-[11px] font-mono text-slate-400 flex gap-2">
                  <span className="text-emerald-400 uppercase shrink-0">[{ev.kind}]</span>
                  <span className="break-all">{ev.text}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Body */}
      {msg.content ? (
        <MarkdownView content={msg.content} />
      ) : msg.streaming ? (
        <div className="text-xs text-slate-500 italic">正在组织观点...</div>
      ) : null}

      {/* Vote Banner */}
      {msg.vote && (
        <div
          className={`mt-3 rounded-xl px-3 py-2 border text-xs ${
            msg.vote.verdict === 'approve'
              ? 'bg-emerald-950/40 border-emerald-700/40 text-emerald-200'
              : 'bg-amber-950/40 border-amber-700/40 text-amber-200'
          }`}
        >
          <div className="flex items-center gap-1.5 font-medium">
            {msg.vote.verdict === 'approve' ? (
              <>
                <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                共识表决：同意交付
              </>
            ) : (
              <>
                <ShieldAlert className="w-4 h-4 text-amber-400" />
                共识表决：要求继续打磨 ({msg.vote.blockingObjections.length} 项阻塞异议)
              </>
            )}
          </div>
          {msg.vote.summary && <p className="mt-1 text-slate-300">{msg.vote.summary}</p>}
          {msg.vote.blockingObjections.length > 0 && (
            <ul className="mt-1.5 list-disc list-inside space-y-0.5 text-amber-100/90">
              {msg.vote.blockingObjections.map((obj, idx) => (
                <li key={idx}>{obj}</li>
              ))}
            </ul>
          )}
        </div>
      )}

      {msg.error && (
        <div className="mt-2.5 text-xs text-rose-300 bg-rose-950/50 border border-rose-800/60 rounded-lg px-3 py-2">
          执行错误：{msg.error}
        </div>
      )}
    </div>
  );
};

export const ChatStream: React.FC<ChatStreamProps> = ({ session }) => {
  const {
    startSession,
    pauseSession,
    resumeSession,
    stopSession,
    interjectSession,
    forceFinalizeSession,
  } = useParliamentStore();

  const [input, setInput] = useState('');
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [session.messages.length, session.messages[session.messages.length - 1]?.content.length]);

  const isRunning = [
    'briefing',
    'blind_draft',
    'critique_refine',
    'consensus_gate',
    'finalizing',
  ].includes(session.phase);
  const isTerminal = session.phase === 'completed' || session.phase === 'stopped';

  const handleInterject = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = input.trim();
    if (!trimmed) return;
    setInput('');
    await interjectSession(session.id, trimmed);
  };

  return (
    <section className="flex-1 min-w-0 flex flex-col h-full bg-slate-950">
      {/* Session Header */}
      <header className="px-5 py-3.5 border-b border-slate-800/90 bg-slate-950/95 flex items-center justify-between gap-4">
        <div className="min-w-0">
          <div className="flex items-center gap-2.5">
            <h2 className="text-base font-semibold text-slate-100 truncate">{session.title}</h2>
            <span className="text-[11px] px-2 py-0.5 rounded-full bg-slate-800 text-slate-300 shrink-0">
              Round {session.currentRound} / {session.maxRounds}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
            {session.members.map((m) => (
              <span
                key={m.id}
                className={`inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-md border ${HARNESS_BADGE_STYLE[m.harnessId]}`}
              >
                {m.isModerator && <Crown className="w-3 h-3 text-amber-300" />}
                {m.displayName} ({m.modelId} · {m.effort})
              </span>
            ))}
          </div>
        </div>

        {/* Action Controls */}
        <div className="flex items-center gap-2 shrink-0">
          {session.phase === 'idle' && (
            <button
              type="button"
              onClick={() => void startSession(session.id)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-xs font-medium text-white cursor-pointer"
            >
              <Play className="w-3.5 h-3.5" />
              开始讨论
            </button>
          )}
          {isRunning && (
            <>
              <button
                type="button"
                onClick={() => void pauseSession(session.id)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-slate-200 cursor-pointer"
              >
                <Pause className="w-3.5 h-3.5" />
                暂停
              </button>
              <button
                type="button"
                onClick={() => void forceFinalizeSession(session.id)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/40 text-xs text-emerald-300 cursor-pointer"
              >
                <Flag className="w-3.5 h-3.5" />
                提前终审
              </button>
            </>
          )}
          {session.phase === 'paused' && (
            <button
              type="button"
              onClick={() => void resumeSession(session.id)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-xs font-medium text-white cursor-pointer"
            >
              <Play className="w-3.5 h-3.5" />
              继续讨论
            </button>
          )}
          {!isTerminal && session.phase !== 'idle' && (
            <button
              type="button"
              onClick={() => void stopSession(session.id, '用户手动停止讨论组')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-600/20 hover:bg-rose-600/30 border border-rose-500/40 text-xs text-rose-300 cursor-pointer"
            >
              <Square className="w-3.5 h-3.5" />
              停止
            </button>
          )}
        </div>
      </header>

      {/* Topic Banner */}
      <div className="px-5 py-2.5 bg-slate-900/50 border-b border-slate-800/70 text-xs text-slate-300 flex items-start justify-between gap-4">
        <div className="line-clamp-2">
          <span className="text-slate-500 font-medium mr-1.5">议题：</span>
          {session.topic}
        </div>
        {session.workspaceDir && (
          <span className="text-[11px] font-mono text-slate-500 shrink-0 max-w-xs truncate">
            {session.workspaceDir}
          </span>
        )}
      </div>

      {/* Messages */}
      <div className="flex-1 overflow-y-auto px-5 py-4 space-y-3.5">
        {session.messages.length === 0 ? (
          <div className="h-full flex items-center justify-center text-sm text-slate-500">
            点击右上角「开始讨论」，各席位 Agent 将开始独立盲写提案并展开交叉评审。
          </div>
        ) : (
          session.messages.map((msg) => <MessageCard key={msg.id} msg={msg} />)
        )}

        {session.phase === 'completed' && (
          <div className="rounded-2xl bg-emerald-950/40 border border-emerald-600/40 p-4 text-sm text-emerald-100">
            <div className="flex items-center gap-2 font-semibold text-emerald-300 mb-1">
              <CheckCircle2 className="w-4 h-4" />
              议会已完成交付并自动停止
            </div>
            <p className="text-xs text-emerald-200/90">
              {session.stopReason === 'consensus'
                ? '全体非主持成员一致同意且无阻塞异议，主持 Agent 已确认交付并自动停止讨论组。'
                : session.stopReason === 'max_rounds'
                  ? '已达到最大打磨轮次上限，主持 Agent 已归档当前最优交付产物并停止讨论组。'
                  : session.stopReason === 'force_finalized'
                    ? '已按人工指令提前终审交付，并自动停止所有 Agent 进程。'
                    : session.stopReason ||
                      '主持 Agent 已确认全员共识并锁定最终交付产物，讨论组已自动停止。'}
            </p>
            {session.finalSummary && (
              <div className="mt-2 pt-2 border-t border-emerald-800/50 text-xs text-slate-200">
                {session.finalSummary}
              </div>
            )}
          </div>
        )}

        {session.phase === 'error' && session.error && (
          <div className="rounded-2xl bg-rose-950/50 border border-rose-700/50 p-4 text-xs text-rose-200">
            讨论组异常中止：{session.error}
          </div>
        )}

        <div ref={endRef} />
      </div>

      {/* Human Interjection Input */}
      <form
        onSubmit={handleInterject}
        className="p-3.5 border-t border-slate-800/90 bg-slate-950/95"
      >
        <div className="flex items-center gap-2">
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            disabled={isTerminal}
            placeholder={
              isTerminal
                ? '讨论组已结束并归档'
                : session.phase === 'paused'
                  ? '输入你的拍板意见或补充约束（发送后将自动继续讨论）...'
                  : '随时向议会插话、补充约束或纠正方向（将在下一环节注入全员上下文）...'
            }
            className="flex-1 rounded-xl bg-slate-900 border border-slate-800 px-3.5 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-indigo-500 disabled:opacity-50"
          />
          <button
            type="submit"
            disabled={isTerminal || !input.trim()}
            className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 text-xs font-medium text-white cursor-pointer"
          >
            <Send className="w-3.5 h-3.5" />
            插话引导
          </button>
        </div>
      </form>
    </section>
  );
};
