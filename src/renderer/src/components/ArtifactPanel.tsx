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
import { EFFORT_SHORT, HARNESS_VISUAL, ROLE_PRESETS } from '../theme';
import { HarnessLogo } from './HarnessLogo';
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

  const handleUpdateMember = async (memberId: string, patch: Partial<MemberConfig>) => {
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
    <aside className="w-[348px] xl:w-[392px] shrink-0 border-l border-zinc-100 bg-[#FAFAFB] flex flex-col h-full">
      {/* Segmented Switcher */}
      <div className="px-4 h-12 border-b border-zinc-100 flex items-center justify-between gap-2 shrink-0 bg-white">
        <div className="flex items-center p-0.5 rounded-xl bg-zinc-100/90 border border-zinc-200/60">
          <button
            type="button"
            onClick={() => setTab('members')}
            className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-[9px] text-xs font-medium transition-all cursor-pointer ${
              tab === 'members'
                ? 'bg-white text-zinc-900 shadow-[0_1px_2px_rgba(15,23,42,0.06)]'
                : 'text-zinc-500 hover:text-zinc-800'
            }`}
          >
            <Users className="w-3.5 h-3.5" />
            <span>议会席位</span>
            <span className="font-mono text-[10.5px] text-zinc-400">{session.members.length}</span>
          </button>
          <button
            type="button"
            onClick={() => setTab('deliverable')}
            className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-[9px] text-xs font-medium transition-all cursor-pointer ${
              tab === 'deliverable'
                ? 'bg-white text-zinc-900 shadow-[0_1px_2px_rgba(15,23,42,0.06)]'
                : 'text-zinc-500 hover:text-zinc-800'
            }`}
          >
            <FileText className="w-3.5 h-3.5" />
            <span>交付文档</span>
            {activeDeliverable && (
              <span className="font-mono text-[10px] text-emerald-600">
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
            className="inline-flex items-center gap-1 text-xs font-medium px-2.5 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-white disabled:opacity-30 transition-colors cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            添加
          </button>
        ) : (
          activeDeliverable && (
            <button
              type="button"
              onClick={() => void handleCopy()}
              className="inline-flex items-center gap-1 text-[11px] px-2.5 py-1.5 rounded-lg bg-zinc-100 hover:bg-zinc-200/80 text-zinc-700 cursor-pointer"
            >
              {copied ? (
                <>
                  <ClipboardCheck className="w-3.5 h-3.5 text-emerald-600" />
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
        <div className="flex-1 overflow-y-auto p-3.5 space-y-2.5">
          {session.members.length >= 2 &&
            (Object.keys(session.votes).length > 0 || session.phase === 'completed') && (
              <div className="rounded-xl px-3.5 py-2.5 bg-white border border-zinc-200/80 flex items-center justify-between text-xs shadow-[0_1px_2px_rgba(15,23,42,0.02)]">
                <span className="text-zinc-500">全员共识进度</span>
                <span className="font-mono text-[11px] font-medium text-emerald-700">
                  {approvedCount} / {nonModerators.length} 同意交付
                </span>
              </div>
            )}

          {session.members.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-zinc-300/90 bg-white/70 p-6 text-center space-y-3 mt-2">
              <div className="flex items-center justify-center -space-x-1.5">
                <HarnessLogo harnessId="antigravity" size="md" className="ring-2 ring-white" />
                <HarnessLogo harnessId="codex" size="md" className="ring-2 ring-white" />
              </div>
              <div>
                <p className="text-sm font-medium text-zinc-800">邀请你的议会成员</p>
                <p className="text-xs text-zinc-500 mt-1 leading-relaxed">
                  至少添加 2 位成员并指定 1 位主持 Agent，随后在左侧聊天框输入议题即可开议。
                </p>
              </div>
              <div className="flex items-center justify-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => void handleSeedPair()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-zinc-900 hover:bg-zinc-800 text-white text-xs font-medium cursor-pointer"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  一键配双席
                </button>
                <button
                  type="button"
                  onClick={() => void handleAddMember()}
                  className="inline-flex items-center gap-1 px-3 py-2 rounded-xl bg-zinc-100 hover:bg-zinc-200/80 text-zinc-700 text-xs cursor-pointer"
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
                    className={`rounded-xl bg-white transition-all border shadow-[0_1px_2px_rgba(15,23,42,0.03)] ${
                      liveState
                        ? 'border-zinc-900/35 ring-2 ring-zinc-900/[0.06]'
                        : member.isModerator
                          ? 'border-amber-300/80'
                          : 'border-zinc-200/80 hover:border-zinc-300'
                    }`}
                  >
                    {/* Summary Row */}
                    <div className="p-3 flex items-start gap-2.5">
                      <HarnessLogo
                        harnessId={member.harnessId}
                        size="md"
                        className="mt-0.5"
                      />

                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="text-[13px] font-semibold text-zinc-900 truncate">
                            {member.displayName}
                          </span>
                          {member.isModerator && (
                            <span className="inline-flex items-center gap-0.5 text-[10px] font-medium px-1.5 py-0.5 rounded bg-amber-50 text-amber-700 border border-amber-200/80 shrink-0">
                              <Crown className="w-2.5 h-2.5" />
                              主持
                            </span>
                          )}
                        </div>

                        <div className="mt-0.5 flex items-center gap-1.5 text-[11px] font-mono text-zinc-500 truncate">
                          <span>{visual.label}</span>
                          <span className="text-zinc-300">·</span>
                          <span className="truncate text-zinc-700">{member.modelId}</span>
                          <span className="px-1 rounded bg-zinc-100 text-[9.5px] text-zinc-600 shrink-0">
                            {EFFORT_SHORT[member.effort]}
                          </span>
                        </div>

                        <div className="mt-1 flex items-center justify-between gap-2 text-[11px] text-zinc-500">
                          <span className="truncate">{member.role}</span>
                          {liveState && (
                            <span className="text-emerald-600 font-medium text-[10.5px] shrink-0 animate-pulse">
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
                            className="p-1.5 rounded-lg text-zinc-400 hover:text-amber-600 hover:bg-amber-50 transition-colors cursor-pointer"
                          >
                            <Crown className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {canEditMembers && (
                          <button
                            type="button"
                            onClick={() => setExpandedMemberId(expanded ? null : member.id)}
                            title="配置模型、思考档位与角色"
                            className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-800 hover:bg-zinc-100 transition-colors cursor-pointer"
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
                            ? 'bg-emerald-50/80 border-emerald-200/80 text-emerald-900'
                            : 'bg-amber-50/80 border-amber-200/80 text-amber-900'
                        }`}
                      >
                        <div className="flex items-center gap-1.5 font-medium">
                          {vote.verdict === 'approve' ? (
                            <>
                              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                              已同意交付
                            </>
                          ) : (
                            <>
                              <ShieldAlert className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                              要求继续打磨 ({vote.blockingObjections.length})
                            </>
                          )}
                        </div>
                        {vote.summary && (
                          <p className="mt-1 text-zinc-700 leading-relaxed">{vote.summary}</p>
                        )}
                        {vote.blockingObjections.length > 0 && (
                          <ul className="mt-1 list-disc list-inside space-y-0.5 text-amber-800">
                            {vote.blockingObjections.map((obj, idx) => (
                              <li key={idx}>{obj}</li>
                            ))}
                          </ul>
                        )}
                      </div>
                    )}

                    {/* Inline Member Editor */}
                    {expanded && (
                      <div className="px-3 pb-3 pt-2.5 border-t border-zinc-100 space-y-3 bg-[#FAFAFB] rounded-b-xl">
                        <div>
                          <label className="block text-[10.5px] font-medium text-zinc-500 mb-1">
                            席位名称
                          </label>
                          <input
                            type="text"
                            value={member.displayName}
                            onChange={(e) =>
                              void handleUpdateMember(member.id, { displayName: e.target.value })
                            }
                            className="w-full rounded-lg bg-white border border-zinc-200 px-2.5 py-1.5 text-xs text-zinc-900 focus:outline-none focus:border-zinc-400"
                          />
                        </div>

                        <div className="grid grid-cols-2 gap-2">
                          <div>
                            <label className="block text-[10.5px] font-medium text-zinc-500 mb-1">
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
                              className="w-full rounded-lg bg-white border border-zinc-200 px-2 py-1.5 text-xs text-zinc-900 focus:outline-none focus:border-zinc-400"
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
                            <label className="block text-[10.5px] font-medium text-zinc-500 mb-1">
                              模型
                            </label>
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
                              className="w-full rounded-lg bg-white border border-zinc-200 px-2 py-1.5 text-xs text-zinc-900 focus:outline-none focus:border-zinc-400"
                            >
                              {(harness?.models ?? []).map((opt) => (
                                <option key={opt.id} value={opt.id}>
                                  {opt.displayName}
                                </option>
                              ))}
                            </select>
                          </div>
                        </div>

                        <div>
                          <label className="block text-[10.5px] font-medium text-zinc-500 mb-1">
                            思考档位
                          </label>
                          <div className="grid grid-cols-4 gap-1 bg-zinc-100 p-1 rounded-lg border border-zinc-200/70">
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
                                      ? 'bg-white text-zinc-900 font-semibold shadow-2xs'
                                      : 'text-zinc-500 hover:text-zinc-800'
                                  }`}
                                >
                                  {EFFORT_SHORT[ef]}
                                </button>
                              );
                            })}
                          </div>
                        </div>

                        <div>
                          <label className="block text-[10.5px] font-medium text-zinc-500 mb-1">
                            角色职责
                          </label>
                          <input
                            type="text"
                            value={member.role}
                            onChange={(e) =>
                              void handleUpdateMember(member.id, { role: e.target.value })
                            }
                            placeholder="如：系统架构师 / 红队审稿"
                            className="w-full rounded-lg bg-white border border-zinc-200 px-2.5 py-1.5 text-xs text-zinc-900 focus:outline-none focus:border-zinc-400"
                          />
                          <div className="flex flex-wrap gap-1 mt-1.5">
                            {ROLE_PRESETS.map((preset) => (
                              <button
                                key={preset}
                                type="button"
                                onClick={() => void handleUpdateMember(member.id, { role: preset })}
                                className="text-[10px] px-2 py-0.5 rounded-md bg-white hover:bg-zinc-100 border border-zinc-200/80 text-zinc-600 cursor-pointer"
                              >
                                {preset}
                              </button>
                            ))}
                          </div>
                        </div>

                        <div className="flex items-center justify-between gap-2 pt-1">
                          <div className="inline-flex bg-zinc-100 p-0.5 rounded-lg border border-zinc-200/70">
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
                                    ? 'bg-white text-zinc-900 font-medium shadow-2xs'
                                    : 'text-zinc-500 hover:text-zinc-800'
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
                              className="inline-flex items-center gap-1 text-[11px] px-2 py-1 rounded-lg text-rose-600 hover:bg-rose-50 cursor-pointer"
                            >
                              <Trash2 className="w-3 h-3" />
                              移除
                            </button>
                            <button
                              type="button"
                              onClick={() => setExpandedMemberId(null)}
                              className="inline-flex items-center gap-1 text-[11px] px-2.5 py-1 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-white cursor-pointer"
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
            <div className="rounded-xl bg-amber-50 border border-amber-200/80 px-3 py-2.5 text-[11px] text-amber-800">
              当前只有 1 位成员，再点击右上角「+ 添加」至少增加 1 位成员即可开议。
            </div>
          )}
        </div>
      ) : (
        /* Tab 2: Deliverable Document */
        <div className="flex-1 flex flex-col min-h-0 bg-white">
          {session.deliverableHistory.length > 1 && (
            <div className="px-4 py-2 border-b border-zinc-100 flex items-center gap-1.5 overflow-x-auto bg-[#FAFAFB]">
              <span className="text-[10.5px] text-zinc-400 shrink-0">版本</span>
              {session.deliverableHistory.map((d) => {
                const active = activeDeliverable?.version === d.version;
                return (
                  <button
                    key={d.version}
                    type="button"
                    onClick={() => setSelectedVersion(d.version)}
                    className={`text-[11px] font-mono px-2 py-0.5 rounded-md border shrink-0 transition-colors cursor-pointer ${
                      active
                        ? 'bg-zinc-900 border-zinc-900 text-white'
                        : 'bg-white border-zinc-200 text-zinc-600 hover:text-zinc-900'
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
                <div className="flex items-center justify-between text-[11px] text-zinc-400 pb-2.5 border-b border-zinc-100">
                  <span>
                    执笔：
                    {session.members.find((m) => m.id === activeDeliverable.updatedBy)
                      ?.displayName ?? activeDeliverable.updatedBy}
                  </span>
                  <span className="font-mono">Round {activeDeliverable.round}</span>
                </div>
                <MarkdownView content={activeDeliverable.markdown} />
              </div>
            ) : (
              <div className="h-full flex flex-col items-center justify-center text-center px-6 text-zinc-400">
                <FileText className="w-8 h-8 text-zinc-300 mb-3" />
                <p className="text-xs text-zinc-600">尚未生成中央交付文档</p>
                <p className="text-[11px] text-zinc-400 mt-1 leading-relaxed">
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
