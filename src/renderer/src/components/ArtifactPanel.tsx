import React, { useMemo, useState } from 'react';
import {
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardCheck,
  Copy,
  Crown,
  FileText,
  Plus,
  ShieldAlert,
  Sparkles,
  Trash2,
  Users,
} from 'lucide-react';
import type {
  EffortLevel,
  HarnessId,
  HarnessStatus,
  MemberConfig,
  ParliamentSession,
  SandboxMode,
} from '@shared/types';
import { useParliamentStore } from '../store/useParliamentStore';
import { EFFORT_SHORT, HARNESS_VISUAL, ROLE_PRESETS, getInitials } from '../theme';
import { MarkdownView } from './MarkdownView';

interface ArtifactPanelProps {
  session: ParliamentSession;
}

function defaultModelFor(harness: HarnessStatus | undefined): {
  modelId: string;
  effort: EffortLevel;
} {
  const first = harness?.models[0];
  return {
    modelId: first?.id ?? 'default',
    effort: first?.defaultEffort ?? first?.efforts[first.efforts.length - 1] ?? 'high',
  };
}

export const ArtifactPanel: React.FC<ArtifactPanelProps> = ({ session }) => {
  const { harnesses, updateSession } = useParliamentStore();

  const [tab, setTab] = useState<'members' | 'deliverable'>('members');
  const [expandedMemberId, setExpandedMemberId] = useState<string | null>(null);
  const [selectedVersion, setSelectedVersion] = useState<number | null>(null);
  const [copied, setCopied] = useState(false);

  const isRunning = [
    'briefing',
    'blind_draft',
    'critique_refine',
    'consensus_gate',
    'finalizing',
  ].includes(session.phase);
  const canEditMembers = !isRunning;

  const readyHarnesses = useMemo(
    () => harnesses.filter((h) => h.availability === 'ready'),
    [harnesses],
  );

  // Detect which member is actively streaming right now
  const streamingByMember = useMemo(() => {
    const map = new Map<string, 'thinking' | 'speaking'>();
    for (const msg of session.messages) {
      if (msg.streaming && msg.memberId) {
        map.set(msg.memberId, msg.content.length > 0 ? 'speaking' : 'thinking');
      }
    }
    return map;
  }, [session.messages]);

  const activeDeliverable =
    selectedVersion !== null
      ? session.deliverableHistory.find((d) => d.version === selectedVersion) ?? session.deliverable
      : session.deliverable;

  const nonModerators = session.members.filter((m) => !m.isModerator);
  const approvedCount = nonModerators.filter(
    (m) => session.votes[m.id]?.verdict === 'approve',
  ).length;

  const getHarness = (id: HarnessId) => harnesses.find((h) => h.id === id);

  const persistMembers = async (nextMembers: MemberConfig[], nextModeratorId?: string) => {
    await updateSession(session.id, {
      members: nextMembers,
      moderatorId: nextModeratorId ?? session.moderatorId,
    });
  };

  const handleAddMember = async () => {
    if (!canEditMembers) return;
    const pool = readyHarnesses.length > 0 ? readyHarnesses : harnesses;
    const picked = pool[session.members.length % Math.max(1, pool.length)];
    if (!picked) return;
    const def = defaultModelFor(picked);
    const isFirst = session.members.length === 0;
    const newMember: Omit<MemberConfig, 'id'> = {
      displayName: `${picked.shortName} ${isFirst ? '主持席' : `席位 #${session.members.length + 1}`}`,
      harnessId: picked.id,
      modelId: def.modelId,
      effort: def.effort,
      role: isFirst
        ? ROLE_PRESETS[0]
        : ROLE_PRESETS[(session.members.length % (ROLE_PRESETS.length - 1)) + 1],
      isModerator: isFirst,
      sandbox: 'read-only',
    };
    const updated = await updateSession(session.id, {
      members: [...session.members, newMember],
    });
    const added = updated.members[updated.members.length - 1];
    if (added) setExpandedMemberId(added.id);
  };

  const handleSeedPair = async () => {
    if (!canEditMembers) return;
    const agy = readyHarnesses.find((h) => h.id === 'antigravity');
    const codex = readyHarnesses.find((h) => h.id === 'codex');
    const mock = readyHarnesses.find((h) => h.id === 'mock');
    const first = agy ?? codex ?? mock ?? harnesses[0];
    const second =
      codex && codex.id !== first?.id
        ? codex
        : agy && agy.id !== first?.id
          ? agy
          : codex ?? mock ?? harnesses[0];
    if (!first || !second) return;
    const m1 = defaultModelFor(first);
    const m2 = defaultModelFor(second);
    await updateSession(session.id, {
      members: [
        {
          displayName: `${first.shortName} 主持席`,
          harnessId: first.id,
          modelId: m1.modelId,
          effort: m1.effort,
          role: '主持与架构统筹',
          isModerator: true,
          sandbox: 'read-only',
        },
        {
          displayName: `${second.shortName} 评审席`,
          harnessId: second.id,
          modelId: m2.modelId,
          effort: m2.effort,
          role: '毒舌红队审稿',
          isModerator: false,
          sandbox: 'read-only',
        },
      ],
    });
  };

  const handleUpdateMember = async (
    memberId: string,
    patch: Partial<MemberConfig>,
  ) => {
    if (!canEditMembers) return;
    const next = session.members.map((m) => (m.id === memberId ? { ...m, ...patch } : m));
    await persistMembers(next);
  };

  const handleSetModerator = async (memberId: string) => {
    if (!canEditMembers || memberId === session.moderatorId) return;
    await updateSession(session.id, { moderatorId: memberId });
  };

  const handleRemoveMember = async (memberId: string) => {
    if (!canEditMembers) return;
    const next = session.members.filter((m) => m.id !== memberId);
    if (expandedMemberId === memberId) setExpandedMemberId(null);
    await persistMembers(next);
  };

  const handleCopy = async () => {
    if (!activeDeliverable?.markdown) return;
    await navigator.clipboard.writeText(activeDeliverable.markdown);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <aside className="w-[356px] xl:w-[404px] shrink-0 border-l border-white/[0.06] bg-[#0D0F14] flex flex-col h-full">
      {/* Segmented Switcher */}
      <div className="px-4 h-13 border-b border-white/[0.06] flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center p-0.5 rounded-xl bg-white/[0.04] border border-white/[0.06]">
          <button
            type="button"
            onClick={() => setTab('members')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[10px] text-xs font-medium transition-all cursor-pointer ${
              tab === 'members'
                ? 'bg-[#1A1E29] text-[#F5F6F8] shadow-xs'
                : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            <Users className="w-3.5 h-3.5 text-[#E2B96F]" />
            <span>议会席位</span>
            <span className="font-mono text-[10.5px] text-zinc-400">{session.members.length}</span>
          </button>
          <button
            type="button"
            onClick={() => setTab('deliverable')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[10px] text-xs font-medium transition-all cursor-pointer ${
              tab === 'deliverable'
                ? 'bg-[#1A1E29] text-[#F5F6F8] shadow-xs'
                : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            <FileText className="w-3.5 h-3.5" />
            <span>交付文档</span>
            {activeDeliverable && (
              <span className="font-mono text-[10px] text-[#E2B96F]">
                v{activeDeliverable.version}
              </span>
            )}
          </button>
        </div>

        {tab === 'members' ? (
          <button
            type="button"
            onClick={() => void handleAddMember()}
            disabled={!canEditMembers}
            title={canEditMembers ? '添加议会成员' : '讨论进行中，暂停后可调整席位'}
            className="inline-flex items-center gap-1 text-xs font-medium px-2.5 py-1.5 rounded-lg bg-[#E2B96F]/[0.12] hover:bg-[#E2B96F]/[0.2] text-[#E2B96F] border border-[#E2B96F]/25 disabled:opacity-35 transition-colors cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            添加
          </button>
        ) : (
          activeDeliverable && (
            <button
              type="button"
              onClick={() => void handleCopy()}
              className="inline-flex items-center gap-1 text-[11px] px-2.5 py-1.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] text-zinc-300 cursor-pointer"
            >
              {copied ? (
                <>
                  <ClipboardCheck className="w-3.5 h-3.5 text-emerald-400" />
                  已复制
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  复制
                </>
              )}
            </button>
          )
        )}
      </div>

      {/* Tab 1: Members & Consensus */}
      {tab === 'members' ? (
        <div className="flex-1 overflow-y-auto p-4 space-y-3">
          {/* Consensus Progress Strip (when session has started or voted) */}
          {session.members.length >= 2 && (Object.keys(session.votes).length > 0 || session.phase === 'completed') && (
            <div className="rounded-xl px-3.5 py-2.5 bg-white/[0.03] border border-white/[0.06] flex items-center justify-between text-xs">
              <span className="text-zinc-400">全员共识进度</span>
              <span className="font-mono text-[11px] text-emerald-300">
                {approvedCount} / {nonModerators.length} 同意交付
              </span>
            </div>
          )}

          {/* Empty Roster CTA */}
          {session.members.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-white/[0.1] bg-white/[0.015] p-6 text-center space-y-3 mt-2">
              <div className="w-10 h-10 mx-auto rounded-xl bg-[#E2B96F]/[0.08] border border-[#E2B96F]/20 flex items-center justify-center">
                <Users className="w-5 h-5 text-[#E2B96F]" />
              </div>
              <div>
                <p className="text-sm font-medium text-zinc-200">邀请你的议会成员</p>
                <p className="text-xs text-zinc-500 mt-1 leading-relaxed">
                  至少添加 2 位成员并指定 1 位主持 Agent，随后在左侧聊天框输入议题即可开议。
                </p>
              </div>
              <div className="flex items-center justify-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => void handleSeedPair()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#ECEEF2] hover:bg-white text-[#090A0D] text-xs font-semibold cursor-pointer"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  一键配双席
                </button>
                <button
                  type="button"
                  onClick={() => void handleAddMember()}
                  className="inline-flex items-center gap-1 px-3 py-2 rounded-xl bg-white/[0.05] hover:bg-white/[0.09] text-zinc-200 text-xs cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  逐个添加
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-2.5">
              {session.members.map((member) => {
                const visual = HARNESS_VISUAL[member.harnessId];
                const harness = getHarness(member.harnessId);
                const modelObj =
                  harness?.models.find((x) => x.id === member.modelId) ?? harness?.models[0];
                const efforts: EffortLevel[] = modelObj?.efforts?.length
                  ? modelObj.efforts
                  : ['low', 'medium', 'high'];
                const expanded = expandedMemberId === member.id && canEditMembers;
                const liveState = streamingByMember.get(member.id);
                const vote = session.votes[member.id];

                return (
                  <div
                    key={member.id}
                    className={`rounded-xl transition-all border ${
                      liveState
                        ? 'bg-[#151822] border-[#E2B96F]/45 shadow-[0_0_0_1px_rgba(226,185,111,0.12)]'
                        : member.isModerator
                          ? 'bg-[#13161E] border-[#E2B96F]/25'
                          : 'bg-[#12141C] border-white/[0.065] hover:border-white/[0.11]'
                    }`}
                  >
                    {/* Summary Row */}
                    <div className="p-3 flex items-start gap-2.5">
                      {/* Avatar */}
                      <div
                        className={`relative w-8 h-8 rounded-lg bg-gradient-to-br border flex items-center justify-center text-xs font-semibold shrink-0 mt-0.5 ${visual.avatarBg} ${
                          liveState ? 'ring-2 ring-[#E2B96F]/60' : ''
                        }`}
                      >
                        {getInitials(member.displayName)}
                        <span
                          className={`absolute -bottom-0.5 -right-0.5 w-2 h-2 rounded-full border border-[#12141C] ${visual.dot}`}
                        />
                      </div>

                      {/* Info */}
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="text-[13px] font-medium text-[#F3F4F6] truncate">
                            {member.displayName}
                          </span>
                          {member.isModerator && (
                            <span className="inline-flex items-center gap-0.5 text-[10px] font-medium px-1.5 py-0.5 rounded bg-[#E2B96F]/15 text-[#E2B96F] border border-[#E2B96F]/25 shrink-0">
                              <Crown className="w-2.5 h-2.5" />
                              主持
                            </span>
                          )}
                        </div>

                        <div className="mt-0.5 flex items-center gap-1.5 text-[11px] font-mono text-zinc-400 truncate">
                          <span>{visual.label}</span>
                          <span className="text-zinc-600">·</span>
                          <span className="truncate text-zinc-300">{member.modelId}</span>
                          <span className="px-1 rounded bg-white/[0.05] text-[9.5px] text-zinc-400 shrink-0">
                            {EFFORT_SHORT[member.effort]}
                          </span>
                        </div>

                        <div className="mt-1 flex items-center justify-between gap-2 text-[11px] text-zinc-500">
                          <span className="truncate">{member.role}</span>
                          {liveState && (
                            <span className="text-[#E2B96F] text-[10.5px] shrink-0 animate-pulse">
                              {liveState === 'thinking' ? '思考中...' : '发言中...'}
                            </span>
                          )}
                        </div>
                      </div>

                      {/* Actions */}
                      <div className="flex items-center gap-0.5 shrink-0">
                        {canEditMembers && !member.isModerator && (
                          <button
                            type="button"
                            onClick={() => void handleSetModerator(member.id)}
                            title="设为主持 Agent"
                            className="p-1.5 rounded-lg text-zinc-500 hover:text-[#E2B96F] hover:bg-[#E2B96F]/10 transition-colors cursor-pointer"
                          >
                            <Crown className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {canEditMembers && (
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedMemberId(expanded ? null : member.id)
                            }
                            title="配置模型、思考档位与角色"
                            className="p-1.5 rounded-lg text-zinc-500 hover:text-zinc-200 hover:bg-white/[0.06] transition-colors cursor-pointer"
                          >
                            {expanded ? (
                              <ChevronUp className="w-3.5 h-3.5" />
                            ) : (
                              <ChevronDown className="w-3.5 h-3.5" />
                            )}
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Live Vote Footer */}
                    {vote && !expanded && (
                      <div
                        className={`mx-3 mb-3 rounded-lg px-2.5 py-2 text-[11px] border ${
                          vote.verdict === 'approve'
                            ? 'bg-emerald-500/[0.07] border-emerald-500/20 text-emerald-200'
                            : 'bg-amber-500/[0.07] border-amber-500/20 text-amber-200'
                        }`}
                      >
                        <div className="flex items-center gap-1.5 font-medium">
                          {vote.verdict === 'approve' ? (
                            <>
                              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                              已同意交付
                            </>
                          ) : (
                            <>
                              <ShieldAlert className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                              要求继续打磨 ({vote.blockingObjections.length})
                            </>
                          )}
                        </div>
                        {vote.summary && (
                          <p className="mt-1 text-zinc-300/90 leading-relaxed">{vote.summary}</p>
                        )}
                        {vote.blockingObjections.length > 0 && (
                          <ul className="mt-1 list-disc list-inside space-y-0.5 text-amber-200/85">
                            {vote.blockingObjections.map((obj, idx) => (
                              <li key={idx}>{obj}</li>
                            ))}
                          </ul>
                        )}
                      </div>
                    )}

                    {/* Inline Member Editor */}
                    {expanded && (
                      <div className="px-3 pb-3 pt-2.5 border-t border-white/[0.06] space-y-3 bg-[#0E1017]/80 rounded-b-xl">
                        {/* Display Name */}
                        <div>
                          <label className="block text-[10.5px] text-zinc-500 mb-1">席位名称</label>
                          <input
                            type="text"
                            value={member.displayName}
                            onChange={(e) =>
                              void handleUpdateMember(member.id, { displayName: e.target.value })
                            }
                            className="w-full rounded-lg bg-[#090A0D] border border-white/[0.08] px-2.5 py-1.5 text-xs text-zinc-100 focus:outline-none focus:border-[#E2B96F]/50"
                          />
                        </div>

                        {/* Harness + Model */}
                        <div className="grid grid-cols-2 gap-2">
                          <div>
                            <label className="block text-[10.5px] text-zinc-500 mb-1">
                              Harness 引擎
                            </label>
                            <select
                              value={member.harnessId}
                              onChange={(e) => {
                                const nextId = e.target.value as HarnessId;
                                const def = defaultModelFor(getHarness(nextId));
                                void handleUpdateMember(member.id, {
                                  harnessId: nextId,
                                  modelId: def.modelId,
                                  effort: def.effort,
                                });
                              }}
                              className="w-full rounded-lg bg-[#090A0D] border border-white/[0.08] px-2 py-1.5 text-xs text-zinc-100 focus:outline-none focus:border-[#E2B96F]/50"
                            >
                              {harnesses.map((opt) => (
                                <option
                                  key={opt.id}
                                  value={opt.id}
                                  disabled={opt.availability !== 'ready'}
                                >
                                  {opt.shortName}
                                  {opt.availability !== 'ready' ? ' (未就绪)' : ''}
                                </option>
                              ))}
                            </select>
                          </div>

                          <div>
                            <label className="block text-[10.5px] text-zinc-500 mb-1">模型</label>
                            <select
                              value={member.modelId}
                              onChange={(e) => {
                                const nextModelId = e.target.value;
                                const nextModel = harness?.models.find((x) => x.id === nextModelId);
                                void handleUpdateMember(member.id, {
                                  modelId: nextModelId,
                                  effort:
                                    nextModel?.defaultEffort ??
                                    nextModel?.efforts[nextModel.efforts.length - 1] ??
                                    member.effort,
                                });
                              }}
                              className="w-full rounded-lg bg-[#090A0D] border border-white/[0.08] px-2 py-1.5 text-xs text-zinc-100 focus:outline-none focus:border-[#E2B96F]/50"
                            >
                              {(harness?.models ?? []).map((opt) => (
                                <option key={opt.id} value={opt.id}>
                                  {opt.displayName}
                                </option>
                              ))}
                            </select>
                          </div>
                        </div>

                        {/* Effort Segmented Pills */}
                        <div>
                          <label className="block text-[10.5px] text-zinc-500 mb-1">思考档位</label>
                          <div className="grid grid-cols-4 gap-1 bg-[#090A0D] p-1 rounded-lg border border-white/[0.07]">
                            {(['low', 'medium', 'high', 'xhigh'] as EffortLevel[]).map((ef) => {
                              const supported = efforts.includes(ef);
                              const active = member.effort === ef;
                              return (
                                <button
                                  key={ef}
                                  type="button"
                                  disabled={!supported}
                                  onClick={() => void handleUpdateMember(member.id, { effort: ef })}
                                  className={`py-1 rounded-md text-[10.5px] font-mono transition-colors cursor-pointer disabled:opacity-25 disabled:cursor-not-allowed ${
                                    active
                                      ? 'bg-[#E2B96F]/20 text-[#E2B96F] font-semibold'
                                      : 'text-zinc-400 hover:text-zinc-200'
                                  }`}
                                >
                                  {EFFORT_SHORT[ef]}
                                </button>
                              );
                            })}
                          </div>
                        </div>

                        {/* Role + Presets */}
                        <div>
                          <label className="block text-[10.5px] text-zinc-500 mb-1">角色职责</label>
                          <input
                            type="text"
                            value={member.role}
                            onChange={(e) =>
                              void handleUpdateMember(member.id, { role: e.target.value })
                            }
                            placeholder="如：系统架构师 / 红队审稿"
                            className="w-full rounded-lg bg-[#090A0D] border border-white/[0.08] px-2.5 py-1.5 text-xs text-zinc-100 focus:outline-none focus:border-[#E2B96F]/50"
                          />
                          <div className="flex flex-wrap gap-1 mt-1.5">
                            {ROLE_PRESETS.map((preset) => (
                              <button
                                key={preset}
                                type="button"
                                onClick={() => void handleUpdateMember(member.id, { role: preset })}
                                className="text-[10px] px-2 py-0.5 rounded-md bg-white/[0.04] hover:bg-white/[0.08] text-zinc-400 hover:text-zinc-200 cursor-pointer"
                              >
                                {preset}
                              </button>
                            ))}
                          </div>
                        </div>

                        {/* Sandbox + Footer Actions */}
                        <div className="flex items-center justify-between gap-2 pt-1">
                          <div className="inline-flex bg-[#090A0D] p-0.5 rounded-lg border border-white/[0.07]">
                            {(
                              [
                                { id: 'read-only', label: '只读' },
                                { id: 'workspace-write', label: '可写' },
                              ] as { id: SandboxMode; label: string }[]
                            ).map((sb) => (
                              <button
                                key={sb.id}
                                type="button"
                                onClick={() =>
                                  void handleUpdateMember(member.id, { sandbox: sb.id })
                                }
                                className={`px-2.5 py-1 rounded-md text-[10.5px] transition-colors cursor-pointer ${
                                  member.sandbox === sb.id
                                    ? 'bg-white/[0.1] text-zinc-100'
                                    : 'text-zinc-500 hover:text-zinc-300'
                                }`}
                              >
                                {sb.label}
                              </button>
                            ))}
                          </div>

                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => void handleRemoveMember(member.id)}
                              className="inline-flex items-center gap-1 text-[11px] px-2 py-1 rounded-lg text-rose-300/80 hover:text-rose-200 hover:bg-rose-500/15 cursor-pointer"
                            >
                              <Trash2 className="w-3 h-3" />
                              移除
                            </button>
                            <button
                              type="button"
                              onClick={() => setExpandedMemberId(null)}
                              className="inline-flex items-center gap-1 text-[11px] px-2.5 py-1 rounded-lg bg-white/[0.08] hover:bg-white/[0.14] text-zinc-100 cursor-pointer"
                            >
                              <Check className="w-3 h-3" />
                              完成
                            </button>
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {session.members.length === 1 && (
            <div className="rounded-xl bg-[#E2B96F]/[0.07] border border-[#E2B96F]/20 px-3 py-2.5 text-[11px] text-[#E2B96F]/90">
              当前只有 1 位成员，再点击右上角「+ 添加」至少增加 1 位成员即可开议。
            </div>
          )}
        </div>
      ) : (
        /* Tab 2: Deliverable Document */
        <div className="flex-1 flex flex-col min-h-0">
          {session.deliverableHistory.length > 1 && (
            <div className="px-4 py-2 border-b border-white/[0.06] flex items-center gap-1.5 overflow-x-auto">
              <span className="text-[10.5px] text-zinc-500 shrink-0">版本</span>
              {session.deliverableHistory.map((d) => {
                const active = activeDeliverable?.version === d.version;
                return (
                  <button
                    key={d.version}
                    type="button"
                    onClick={() => setSelectedVersion(d.version)}
                    className={`text-[11px] font-mono px-2 py-0.5 rounded-md border shrink-0 transition-colors cursor-pointer ${
                      active
                        ? 'bg-[#E2B96F]/15 border-[#E2B96F]/40 text-[#E2B96F]'
                        : 'bg-white/[0.03] border-white/[0.06] text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    v{d.version} · R{d.round}
                  </button>
                );
              })}
            </div>
          )}

          <div className="flex-1 overflow-y-auto p-5">
            {activeDeliverable ? (
              <div className="space-y-4">
                <div className="flex items-center justify-between text-[11px] text-zinc-500 pb-2.5 border-b border-white/[0.06]">
                  <span>
                    执笔：{session.members.find((m) => m.id === activeDeliverable.updatedBy)?.displayName ?? activeDeliverable.updatedBy}
                  </span>
                  <span className="font-mono">Round {activeDeliverable.round}</span>
                </div>
                <MarkdownView content={activeDeliverable.markdown} />
              </div>
            ) : (
              <div className="h-full flex flex-col items-center justify-center text-center px-6 text-zinc-500">
                <FileText className="w-8 h-8 text-zinc-700 mb-3" />
                <p className="text-xs text-zinc-400">尚未生成中央交付文档</p>
                <p className="text-[11px] text-zinc-600 mt-1 leading-relaxed">
                  主持 Agent 在每轮汇聚多方观点后，会在此持续迭代最终方案，直至全员共识锁定。
                </p>
              </div>
            )}
          </div>
        </div>
      )}
    </aside>
  );
};
