import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowUp,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Crown,
  Flag,
  FolderOpen,
  Pause,
  Play,
  Repeat,
  ShieldAlert,
  Sparkles,
  Square,
  Target,
  Terminal,
} from 'lucide-react';
import type { ParliamentMessage, ParliamentPhase, ParliamentSession } from '@shared/types';
import { useParliamentStore } from '../store/useParliamentStore';
import {
  EFFORT_SHORT,
  HARNESS_VISUAL,
  PHASE_VISUAL,
  formatShortPath,
  getInitials,
} from '../theme';
import { MarkdownView } from './MarkdownView';

interface ChatStreamProps {
  session: ParliamentSession;
}

const PHASE_TAG: Partial<Record<ParliamentPhase, string>> = {
  blind_draft: '独立提案',
  critique_refine: '交叉评审',
  consensus_gate: '共识表决',
  finalizing: '终审交付',
};

const STARTER_PROMPTS = [
  {
    title: '系统架构评审',
    text: '请评审并设计一个高可用、可扩展的后端架构方案，重点对比数据一致性、故障降级和运维成本，最终产出可落地的架构设计文档。',
  },
  {
    title: '技术选型辩论',
    text: '请针对当前工作区项目，从性能、工程复杂度、团队长期维护成本三个维度辩论技术方案选型，并给出带风险缓解措施的最终决策建议。',
  },
  {
    title: '方案与代码打磨',
    text: '请结合工作区代码，梳理核心模块的潜在瓶颈与架构坏味道，讨论分阶段重构计划与验收清单，直到各方无阻塞异议后定稿。',
  },
];

const MessageRow: React.FC<{ msg: ParliamentMessage }> = ({ msg }) => {
  const [thinkingOpen, setThinkingOpen] = useState(Boolean(msg.streaming && !msg.content));
  const [toolsOpen, setToolsOpen] = useState(false);

  // Auto-open thinking while actively thinking; keep user toggle control afterwards
  const prevThinkingActive = useRef(Boolean(msg.streaming && msg.thinking && !msg.content));
  useEffect(() => {
    const active = Boolean(msg.streaming && msg.thinking && !msg.content);
    if (active && !prevThinkingActive.current) {
      setThinkingOpen(true);
    }
    prevThinkingActive.current = active;
  }, [msg.streaming, msg.thinking, msg.content]);

  if (msg.senderType === 'system') {
    return (
      <div className="flex items-center justify-center my-4">
        <div className="text-[11px] text-zinc-400 bg-white/[0.03] border border-white/[0.06] px-3.5 py-1 rounded-full">
          {msg.content}
        </div>
      </div>
    );
  }

  if (msg.senderType === 'user') {
    return (
      <div className="flex justify-end py-1">
        <div className="max-w-[82%] rounded-2xl rounded-br-md bg-[#181C27] border border-white/[0.09] px-4 py-3 shadow-sm">
          <div className="text-[10.5px] font-medium text-[#E2B96F]/90 mb-1 flex items-center justify-between gap-4">
            <span>你的指令</span>
            {msg.round > 0 && <span className="font-mono text-zinc-500">R{msg.round}</span>}
          </div>
          <MarkdownView content={msg.content} />
        </div>
      </div>
    );
  }

  const visual = msg.harnessId ? HARNESS_VISUAL[msg.harnessId] : HARNESS_VISUAL.mock;
  const phaseTag = PHASE_TAG[msg.phase];
  const isActivelyThinking = Boolean(msg.streaming && msg.thinking && !msg.content);

  return (
    <article className="group py-4 border-b border-white/[0.045] last:border-b-0">
      <div className="flex items-start gap-3.5">
        {/* Monogram Avatar */}
        <div
          className={`relative w-8 h-8 rounded-xl bg-gradient-to-br border flex items-center justify-center text-xs font-semibold shrink-0 mt-0.5 ${visual.avatarBg}`}
        >
          {getInitials(msg.senderName)}
          <span
            className={`absolute -bottom-0.5 -right-0.5 w-2 h-2 rounded-full border border-[#090A0D] ${visual.dot}`}
          />
        </div>

        <div className="min-w-0 flex-1 space-y-2.5">
          {/* Meta Header */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <span className="text-[13.5px] font-semibold text-[#F4F5F7] tracking-tight">
                {msg.senderName}
              </span>
              {msg.isModerator && (
                <span className="inline-flex items-center gap-1 text-[10px] font-medium px-1.5 py-0.5 rounded bg-[#E2B96F]/15 text-[#E2B96F] border border-[#E2B96F]/25">
                  <Crown className="w-2.5 h-2.5" />
                  主持
                </span>
              )}
              {msg.modelId && (
                <span className="text-[11px] font-mono text-zinc-500">
                  {msg.modelId}
                  {msg.effort ? ` · ${EFFORT_SHORT[msg.effort]}` : ''}
                </span>
              )}
            </div>

            <div className="flex items-center gap-2 text-[11px] text-zinc-500">
              {phaseTag && (
                <span className="px-2 py-0.5 rounded-full bg-white/[0.035] text-zinc-400 text-[10.5px]">
                  {phaseTag}
                </span>
              )}
              <span className="font-mono text-[10.5px] text-zinc-600">R{msg.round}</span>
              {msg.streaming && (
                <span className="inline-flex items-center gap-1.5 text-[#E2B96F]">
                  <span className="w-1.5 h-1.5 rounded-full bg-[#E2B96F] animate-pulse" />
                  <span className="text-[11px]">{isActivelyThinking ? '推理中' : '输出中'}</span>
                </span>
              )}
            </div>
          </div>

          {/* Minimalist Thinking Disclosure Rail */}
          {msg.thinking && (
            <div className="space-y-1.5">
              <button
                type="button"
                onClick={() => setThinkingOpen((v) => !v)}
                className="inline-flex items-center gap-1.5 text-[11.5px] text-zinc-500 hover:text-zinc-300 transition-colors cursor-pointer"
              >
                {thinkingOpen ? (
                  <ChevronDown className="w-3.5 h-3.5" />
                ) : (
                  <ChevronRight className="w-3.5 h-3.5" />
                )}
                <span>{isActivelyThinking ? '正在深度思考' : '思考过程'}</span>
                <span className="font-mono text-[10.5px] text-zinc-600">
                  ({msg.thinking.length} 字)
                </span>
              </button>
              {thinkingOpen && (
                <div className="border-l-2 border-white/[0.09] pl-3.5 py-0.5 text-[12px] leading-relaxed text-zinc-400 whitespace-pre-wrap max-h-60 overflow-y-auto">
                  {msg.thinking}
                </div>
              )}
            </div>
          )}

          {/* Compact Tool Activities */}
          {msg.toolEvents.length > 0 && (
            <div className="space-y-1">
              <button
                type="button"
                onClick={() => setToolsOpen((v) => !v)}
                className="inline-flex items-center gap-1.5 text-[11px] text-zinc-500 hover:text-zinc-300 transition-colors cursor-pointer"
              >
                <Terminal className="w-3 h-3 text-emerald-400/80" />
                <span>工具调用 ({msg.toolEvents.length})</span>
                {toolsOpen ? (
                  <ChevronDown className="w-3 h-3" />
                ) : (
                  <ChevronRight className="w-3 h-3" />
                )}
              </button>
              {toolsOpen && (
                <div className="border-l-2 border-emerald-500/25 pl-3 py-0.5 space-y-1 max-h-40 overflow-y-auto">
                  {msg.toolEvents.map((ev) => (
                    <div key={ev.id} className="text-[11px] font-mono text-zinc-400 flex gap-2">
                      <span className="text-emerald-400/80 uppercase shrink-0">[{ev.kind}]</span>
                      <span className="break-all">{ev.text}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Message Content */}
          {msg.content ? (
            <MarkdownView content={msg.content} />
          ) : msg.streaming && !msg.thinking ? (
            <div className="text-xs text-zinc-500 animate-pulse">正在连接引擎并组织见解...</div>
          ) : null}

          {/* Vote Strip */}
          {msg.vote && (
            <div
              className={`rounded-xl px-3.5 py-2.5 border text-xs ${
                msg.vote.verdict === 'approve'
                  ? 'bg-emerald-500/[0.06] border-emerald-500/20 text-emerald-200'
                  : 'bg-amber-500/[0.06] border-amber-500/20 text-amber-200'
              }`}
            >
              <div className="flex items-center gap-1.5 font-medium">
                {msg.vote.verdict === 'approve' ? (
                  <>
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                    共识表决 · 同意交付
                  </>
                ) : (
                  <>
                    <ShieldAlert className="w-3.5 h-3.5 text-amber-400" />
                    共识表决 · 要求修改（{msg.vote.blockingObjections.length} 项阻塞异议）
                  </>
                )}
              </div>
              {msg.vote.summary && <p className="mt-1 text-zinc-300">{msg.vote.summary}</p>}
              {msg.vote.blockingObjections.length > 0 && (
                <ul className="mt-1.5 list-disc list-inside space-y-0.5 text-amber-100/85">
                  {msg.vote.blockingObjections.map((obj, idx) => (
                    <li key={idx}>{obj}</li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {msg.error && (
            <div className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded-xl px-3 py-2">
              {msg.error}
            </div>
          )}
        </div>
      </div>
    </article>
  );
};

export const ChatStream: React.FC<ChatStreamProps> = ({ session }) => {
  const {
    updateSession,
    dispatchPrompt,
    pauseSession,
    resumeSession,
    stopSession,
    forceFinalizeSession,
  } = useParliamentStore();

  const [input, setInput] = useState('');
  const [showCriteria, setShowCriteria] = useState(Boolean(session.acceptanceCriteria));
  const [criteriaDraft, setCriteriaDraft] = useState(session.acceptanceCriteria);
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState(session.title);
  const [sending, setSending] = useState(false);

  const endRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    setTitleDraft(session.title);
    setCriteriaDraft(session.acceptanceCriteria);
    setShowCriteria(Boolean(session.acceptanceCriteria));
  }, [session.id, session.title, session.acceptanceCriteria]);

  const lastMsg = session.messages[session.messages.length - 1];
  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [session.messages.length, lastMsg?.content.length, lastMsg?.thinking.length]);

  const isRunning = [
    'briefing',
    'blind_draft',
    'critique_refine',
    'consensus_gate',
    'finalizing',
  ].includes(session.phase);
  const isTerminal = session.phase === 'completed' || session.phase === 'stopped' || session.phase === 'error';
  const phaseVisual = PHASE_VISUAL[session.phase];
  const rosterReady = session.members.length >= 2;

  const handleTitleCommit = async () => {
    setEditingTitle(false);
    const trimmed = titleDraft.trim();
    if (trimmed && trimmed !== session.title) {
      await updateSession(session.id, { title: trimmed });
    } else {
      setTitleDraft(session.title);
    }
  };

  const handlePickWorkspace = async () => {
    const picked = await window.parliaments.selectDirectory();
    if (picked) {
      await updateSession(session.id, { workspaceDir: picked });
    }
  };

  const handleCycleRounds = async () => {
    const presets = [3, 5, 8, 12];
    const next = presets.find((n) => n > session.maxRounds) ?? presets[0];
    await updateSession(session.id, { maxRounds: next });
  };

  const handleSend = async () => {
    const trimmed = input.trim();
    if (!trimmed || sending) return;
    setSending(true);
    try {
      await dispatchPrompt(session.id, {
        message: trimmed,
        acceptanceCriteria: showCriteria ? criteriaDraft : undefined,
      });
      setInput('');
      if (textareaRef.current) {
        textareaRef.current.style.height = 'auto';
      }
    } finally {
      setSending(false);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void handleSend();
    }
  };

  const sendLabel =
    session.phase === 'idle'
      ? '发布并开议'
      : isTerminal
        ? '追加打磨'
        : session.phase === 'paused'
          ? '回复并继续'
          : '发送引导';

  return (
    <section className="flex-1 min-w-0 flex flex-col h-full chamber-ambient">
      {/* Top Bar */}
      <header className="h-13 px-6 border-b border-white/[0.06] flex items-center justify-between gap-4 shrink-0 bg-[#090A0D]/75 backdrop-blur-md">
        <div className="flex items-center gap-3 min-w-0">
          {editingTitle ? (
            <input
              autoFocus
              value={titleDraft}
              onChange={(e) => setTitleDraft(e.target.value)}
              onBlur={() => void handleTitleCommit()}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void handleTitleCommit();
                if (e.key === 'Escape') {
                  setTitleDraft(session.title);
                  setEditingTitle(false);
                }
              }}
              className="bg-white/[0.06] border border-[#E2B96F]/40 rounded-lg px-2.5 py-1 text-sm font-semibold text-[#F4F5F7] focus:outline-none w-64"
            />
          ) : (
            <button
              type="button"
              onClick={() => setEditingTitle(true)}
              title="点击重命名讨论组"
              className="text-sm font-semibold text-[#F4F5F7] hover:text-[#E2B96F] transition-colors truncate cursor-pointer"
            >
              {session.title}
            </button>
          )}

          <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-white/[0.04] border border-white/[0.07] text-[11px] shrink-0">
            <span className={`w-1.5 h-1.5 rounded-full ${phaseVisual.dot}`} />
            <span className={phaseVisual.text}>{phaseVisual.label}</span>
          </span>

          {session.currentRound > 0 && (
            <span className="text-[11px] font-mono text-zinc-500 shrink-0">
              R{session.currentRound}/{session.maxRounds}
            </span>
          )}
        </div>

        {/* Live Session Controls */}
        <div className="flex items-center gap-1.5 shrink-0">
          {isRunning && (
            <>
              <button
                type="button"
                onClick={() => void pauseSession(session.id)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] text-xs text-zinc-200 transition-colors cursor-pointer"
              >
                <Pause className="w-3.5 h-3.5" />
                暂停
              </button>
              <button
                type="button"
                onClick={() => void forceFinalizeSession(session.id)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#E2B96F]/[0.12] hover:bg-[#E2B96F]/[0.2] border border-[#E2B96F]/25 text-xs text-[#E2B96F] transition-colors cursor-pointer"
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
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#ECEEF2] hover:bg-white text-xs font-semibold text-[#090A0D] cursor-pointer"
            >
              <Play className="w-3.5 h-3.5" />
              继续讨论
            </button>
          )}
          {(isRunning || session.phase === 'paused') && (
            <button
              type="button"
              onClick={() => void stopSession(session.id, '用户手动停止讨论组')}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/25 text-xs text-rose-300 transition-colors cursor-pointer"
            >
              <Square className="w-3 h-3" />
              停止
            </button>
          )}
        </div>
      </header>

      {/* Main Scroll Canvas */}
      <div className="flex-1 overflow-y-auto px-6">
        <div className="max-w-3xl mx-auto py-7">
          {session.messages.length === 0 ? (
            /* Sculptural Empty Chamber Canvas */
            <div className="py-12 flex flex-col items-center text-center">
              <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#E2B96F]/[0.08] border border-[#E2B96F]/20 text-[11px] text-[#E2B96F] mb-5">
                <Sparkles className="w-3 h-3" />
                {rosterReady
                  ? `议会已就位 · ${session.members.length} 席待命`
                  : '请在右侧「议会席位」添加至少 2 位成员'}
              </div>

              <h3 className="text-2xl font-semibold tracking-tight text-[#F5F6F8]">
                {session.title}
              </h3>
              <p className="text-sm text-zinc-400 max-w-lg mt-2 leading-relaxed">
                在下方直接输入议题、架构问题或项目需求，议会成员将先独立盲写提案、再交叉评审打磨，直到全员无异议并由主持 Agent 确认交付。
              </p>

              {/* Seated Member Preview Pills */}
              {session.members.length > 0 && (
                <div className="flex flex-wrap items-center justify-center gap-2 mt-6">
                  {session.members.map((m) => {
                    const vis = HARNESS_VISUAL[m.harnessId];
                    return (
                      <div
                        key={m.id}
                        className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-white/[0.03] border border-white/[0.07] text-xs"
                      >
                        <span className={`w-1.5 h-1.5 rounded-full ${vis.dot}`} />
                        {m.isModerator && <Crown className="w-3 h-3 text-[#E2B96F]" />}
                        <span className="text-zinc-200 font-medium">{m.displayName}</span>
                        <span className="font-mono text-[10.5px] text-zinc-500">
                          {m.modelId} · {EFFORT_SHORT[m.effort]}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Starter Prompt Cards */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 w-full mt-9 text-left">
                {STARTER_PROMPTS.map((item) => (
                  <button
                    key={item.title}
                    type="button"
                    onClick={() => {
                      setInput(item.text);
                      textareaRef.current?.focus();
                    }}
                    className="group rounded-xl p-3.5 bg-white/[0.025] hover:bg-white/[0.05] border border-white/[0.06] hover:border-[#E2B96F]/30 transition-all cursor-pointer"
                  >
                    <div className="text-xs font-medium text-zinc-200 group-hover:text-[#E2B96F] transition-colors">
                      {item.title}
                    </div>
                    <p className="text-[11px] text-zinc-500 line-clamp-2 mt-1 leading-relaxed">
                      {item.text}
                    </p>
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div>
              {session.messages.map((msg) => (
                <MessageRow key={msg.id} msg={msg} />
              ))}

              {session.phase === 'completed' && (
                <div className="mt-6 rounded-2xl bg-gradient-to-r from-[#E2B96F]/[0.09] via-emerald-500/[0.06] to-transparent border border-[#E2B96F]/25 p-4">
                  <div className="flex items-center gap-2 text-xs font-semibold text-[#E2B96F]">
                    <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                    议会已完成交付并自动停止
                  </div>
                  <p className="text-xs text-zinc-300 mt-1.5 leading-relaxed">
                    {session.stopReason === 'consensus'
                      ? '全体非主持成员一致同意且无阻塞异议，主持 Agent 已锁定最终交付文档并自动停止讨论组。'
                      : session.stopReason === 'max_rounds'
                        ? '已达到最大轮次上限，主持 Agent 已归档当前最优交付版本。你可以在下方输入追问继续新一轮打磨。'
                        : session.stopReason === 'force_finalized'
                          ? '已按你的指令提前终审并锁定交付产物。'
                          : session.stopReason || '讨论组已完成并归档。'}
                  </p>
                  {session.finalSummary && (
                    <p className="mt-2 pt-2 border-t border-white/[0.07] text-xs text-zinc-400">
                      {session.finalSummary}
                    </p>
                  )}
                </div>
              )}

              {session.phase === 'error' && session.error && (
                <div className="mt-5 rounded-2xl bg-rose-500/10 border border-rose-500/25 p-4 text-xs text-rose-200">
                  讨论组异常中止：{session.error}
                </div>
              )}
            </div>
          )}

          <div ref={endRef} />
        </div>
      </div>

      {/* Floating Harness-Native Composer Dock */}
      <div className="px-6 pb-5 pt-2 shrink-0">
        <div className="max-w-3xl mx-auto composer-dock rounded-2xl transition-all overflow-hidden">
          {/* Optional Acceptance Criteria Drawer inside Composer */}
          {showCriteria && (
            <div className="px-4 py-2 border-b border-white/[0.06] bg-white/[0.015] flex items-center gap-2">
              <Target className="w-3.5 h-3.5 text-[#E2B96F]/80 shrink-0" />
              <input
                type="text"
                value={criteriaDraft}
                onChange={(e) => setCriteriaDraft(e.target.value)}
                onBlur={() => {
                  if (criteriaDraft !== session.acceptanceCriteria) {
                    void updateSession(session.id, { acceptanceCriteria: criteriaDraft });
                  }
                }}
                placeholder="交付验收标准（可选，例如：给出完整接口契约、风险清单与分阶段落地计划）"
                className="flex-1 bg-transparent text-xs text-zinc-200 placeholder:text-zinc-600 focus:outline-none"
              />
            </div>
          )}

          <textarea
            ref={textareaRef}
            rows={session.messages.length === 0 ? 3 : 2}
            value={input}
            onChange={(e) => {
              setInput(e.target.value);
              e.target.style.height = 'auto';
              e.target.style.height = `${Math.min(e.target.scrollHeight, 180)}px`;
            }}
            onKeyDown={handleKeyDown}
            placeholder={
              session.phase === 'idle'
                ? '描述你要议会共同打磨的议题或项目目标（Enter 发送并开议，Shift+Enter 换行）...'
                : isTerminal
                  ? '输入新的修改意见或追加需求，唤醒议会继续打磨...'
                  : session.phase === 'paused'
                    ? '输入你的拍板决定或补充信息，发送后自动继续讨论...'
                    : '随时向议会插话引导、补充约束或纠正方向...'
            }
            className="w-full resize-none bg-transparent px-4 pt-3.5 pb-2 text-[13.5px] leading-relaxed text-[#F3F4F6] placeholder:text-zinc-500 focus:outline-none"
          />

          {/* Composer Toolbar */}
          <div className="px-3 pb-2.5 pt-1 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 flex-wrap">
              <button
                type="button"
                onClick={() => void handlePickWorkspace()}
                title={session.workspaceDir || '选择工作区目录'}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white/[0.035] hover:bg-white/[0.075] border border-white/[0.06] text-[11px] text-zinc-400 hover:text-zinc-200 transition-colors cursor-pointer"
              >
                <FolderOpen className="w-3 h-3 text-zinc-500" />
                <span className="font-mono max-w-[170px] truncate">
                  {formatShortPath(session.workspaceDir)}
                </span>
              </button>

              <button
                type="button"
                onClick={() => void handleCycleRounds()}
                title="点击切换最大打磨轮次上限（防死循环熔断）"
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/[0.035] hover:bg-white/[0.075] border border-white/[0.06] text-[11px] text-zinc-400 hover:text-zinc-200 transition-colors cursor-pointer"
              >
                <Repeat className="w-3 h-3 text-zinc-500" />
                <span className="font-mono">上限 {session.maxRounds} 轮</span>
              </button>

              <button
                type="button"
                onClick={() => setShowCriteria((v) => !v)}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[11px] transition-colors cursor-pointer ${
                  showCriteria
                    ? 'bg-[#E2B96F]/[0.12] border-[#E2B96F]/30 text-[#E2B96F]'
                    : 'bg-white/[0.035] hover:bg-white/[0.075] border-white/[0.06] text-zinc-400 hover:text-zinc-200'
                }`}
              >
                <Target className="w-3 h-3" />
                <span>验收标准</span>
              </button>
            </div>

            <div className="flex items-center gap-2.5">
              {session.phase === 'idle' && !rosterReady && (
                <span className="text-[11px] text-amber-300/80">先在右侧配置 ≥2 席</span>
              )}
              <button
                type="button"
                onClick={() => void handleSend()}
                disabled={!input.trim() || sending || (session.phase === 'idle' && !rosterReady)}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-[#ECEEF2] hover:bg-white disabled:bg-white/[0.08] disabled:text-zinc-500 text-[#090A0D] text-xs font-semibold transition-all cursor-pointer disabled:cursor-not-allowed"
              >
                <span>{sending ? '发送中...' : sendLabel}</span>
                <ArrowUp className="w-3.5 h-3.5 stroke-[2.5]" />
              </button>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};
