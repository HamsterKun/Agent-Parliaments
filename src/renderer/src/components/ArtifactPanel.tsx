import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardCheck,
  Copy,
  Crown,
  Eye,
  EyeOff,
  FileText,
  KeyRound,
  Link2,
  Plus,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Trash2,
  Users,
} from 'lucide-react';
import type {
  CustomApiConfig,
  EffortLevel,
  HarnessId,
  HarnessStatus,
  MemberConfig,
  ModelInfo,
  ParliamentSession,
  SandboxMode,
} from '@shared/types';
import { useParliamentStore } from '../store/useParliamentStore';
import { EFFORT_SHORT, HARNESS_VISUAL, ROLE_PRESETS } from '../theme';
import { HarnessLogo } from './HarnessLogo';
import { MarkdownView } from './MarkdownView';
import { WorkflowConfirmDialog } from './workflow/WorkflowConfirmDialog';

interface ArtifactPanelProps {
  session: ParliamentSession;
}

function defaultModelFor(harness: HarnessStatus | undefined): {
  modelId: string;
  effort: EffortLevel;
  apiConfig?: CustomApiConfig;
} {
  if (harness?.id === 'custom-api') {
    return {
      modelId: '',
      effort: 'medium',
      apiConfig: { baseUrl: '', apiKey: '' },
    };
  }
  const first = harness?.models[0];
  return {
    modelId: first?.id ?? 'default',
    effort: first?.defaultEffort ?? first?.efforts[first.efforts.length - 1] ?? 'high',
    apiConfig: undefined,
  };
}

function formatApiHost(rawUrl: string | undefined): string {
  if (!rawUrl?.trim()) return '';
  try {
    return new URL(rawUrl.trim()).host;
  } catch {
    return rawUrl.trim();
  }
}

interface MemberTextInputProps {
  value: string;
  fallbackValue: string;
  placeholder?: string;
  onCommit: (next: string) => void;
}

const MemberTextInput: React.FC<MemberTextInputProps> = ({
  value,
  fallbackValue,
  placeholder,
  onCommit,
}) => {
  const [draft, setDraft] = useState(value);

  useEffect(() => {
    setDraft((prev) => (prev.trim() === value ? prev : value));
  }, [value]);

  return (
    <input
      type="text"
      value={draft}
      placeholder={placeholder}
      onChange={(e) => {
        const next = e.target.value;
        setDraft(next);
        if (next.trim()) {
          onCommit(next);
        }
      }}
      onBlur={() => {
        const trimmed = draft.trim();
        if (!trimmed) {
          setDraft(fallbackValue);
          if (fallbackValue !== value) {
            onCommit(fallbackValue);
          }
        } else if (trimmed !== value) {
          setDraft(trimmed);
          onCommit(trimmed);
        }
      }}
      className="w-full rounded-lg bg-white border border-zinc-200 px-2.5 py-1.5 text-xs text-zinc-900 focus:outline-none focus:border-zinc-400"
    />
  );
};

interface CustomApiEditorProps {
  member: MemberConfig;
  fetchedModels: ModelInfo[];
  onModelsFetched: (models: ModelInfo[]) => void;
  onChange: (patch: Partial<MemberConfig>) => Promise<void>;
}

const CustomApiEditor: React.FC<CustomApiEditorProps> = ({
  member,
  fetchedModels,
  onModelsFetched,
  onChange,
}) => {
  const [baseUrl, setBaseUrl] = useState(member.apiConfig?.baseUrl ?? '');
  const [apiKey, setApiKey] = useState(member.apiConfig?.apiKey ?? '');
  const [modelId, setModelId] = useState(member.modelId ?? '');
  const [showKey, setShowKey] = useState(false);
  const [loadingModels, setLoadingModels] = useState(false);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [modelFilter, setModelFilter] = useState('');

  useEffect(() => {
    setBaseUrl(member.apiConfig?.baseUrl ?? '');
    setApiKey(member.apiConfig?.apiKey ?? '');
    setModelId(member.modelId ?? '');
    setFetchError(null);
    setModelFilter('');
  }, [member.id]);

  const persistApi = async (nextUrl = baseUrl, nextKey = apiKey, nextModel = modelId) => {
    await onChange({
      apiConfig: { baseUrl: nextUrl.trim(), apiKey: nextKey.trim() },
      modelId: nextModel.trim(),
    });
  };

  const handleFetchModels = async () => {
    const trimmedUrl = baseUrl.trim();
    if (!trimmedUrl) {
      setFetchError('请先填写 API 地址 (Base URL)');
      return;
    }
    setLoadingModels(true);
    setFetchError(null);
    try {
      await persistApi(trimmedUrl, apiKey, modelId);
      const models = await window.parliaments.listCustomApiModels({
        baseUrl: trimmedUrl,
        apiKey: apiKey.trim(),
      });
      onModelsFetched(models);
      if (!modelId.trim() && models[0]) {
        setModelId(models[0].id);
        await persistApi(trimmedUrl, apiKey, models[0].id);
      }
    } catch (err) {
      setFetchError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoadingModels(false);
    }
  };

  const filteredModels = useMemo(() => {
    const q = modelFilter.trim().toLowerCase();
    if (!q) return fetchedModels;
    return fetchedModels.filter(
      (m) => m.id.toLowerCase().includes(q) || m.displayName.toLowerCase().includes(q),
    );
  }, [fetchedModels, modelFilter]);

  const needsSetup = !baseUrl.trim() || !modelId.trim();

  return (
    <div className="space-y-2.5 rounded-xl bg-white border border-teal-200/80 p-2.5">
      {needsSetup && (
        <div className="text-[11px] text-teal-800 bg-teal-50/80 border border-teal-200/70 rounded-lg px-2.5 py-1.5 leading-relaxed">
          请填入 OpenAI 兼容的 API 地址与 API Key，点击「获取模型」拉取列表，或直接输入模型 ID。
        </div>
      )}

      <div>
        <label className="flex items-center gap-1 text-[10.5px] font-medium text-zinc-500 mb-1">
          <Link2 className="w-3 h-3 text-zinc-400" />
          API 地址 (Base URL)
        </label>
        <input
          type="text"
          value={baseUrl}
          onChange={(e) => {
            const val = e.target.value;
            setBaseUrl(val);
            void persistApi(val, apiKey, modelId);
          }}
          placeholder="https://api.openai.com/v1"
          className="w-full rounded-lg bg-zinc-50/60 border border-zinc-200 px-2.5 py-1.5 text-xs font-mono text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:bg-white focus:border-zinc-400"
        />
      </div>

      <div>
        <label className="flex items-center gap-1 text-[10.5px] font-medium text-zinc-500 mb-1">
          <KeyRound className="w-3 h-3 text-zinc-400" />
          API Key
        </label>
        <div className="relative">
          <input
            type={showKey ? 'text' : 'password'}
            value={apiKey}
            onChange={(e) => {
              const val = e.target.value;
              setApiKey(val);
              void persistApi(baseUrl, val, modelId);
            }}
            placeholder="sk-...（本地接口可留空）"
            className="w-full rounded-lg bg-zinc-50/60 border border-zinc-200 pl-2.5 pr-8 py-1.5 text-xs font-mono text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:bg-white focus:border-zinc-400"
          />
          <button
            type="button"
            onClick={() => setShowKey((v) => !v)}
            title={showKey ? '隐藏 API Key' : '显示 API Key'}
            className="absolute right-1.5 top-1/2 -translate-y-1/2 p-1 rounded text-zinc-400 hover:text-zinc-700 cursor-pointer"
          >
            {showKey ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
          </button>
        </div>
      </div>

      <div className="space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <label className="text-[10.5px] font-medium text-zinc-500">模型</label>
          <button
            type="button"
            onClick={() => void handleFetchModels()}
            disabled={loadingModels || !baseUrl.trim()}
            className="inline-flex items-center gap-1 text-[10.5px] font-medium px-2 py-0.5 rounded-md bg-teal-50 hover:bg-teal-100/80 border border-teal-200/80 text-teal-800 disabled:opacity-40 transition-colors cursor-pointer"
          >
            <RefreshCw className={`w-3 h-3 ${loadingModels ? 'animate-spin' : ''}`} />
            {loadingModels
              ? '拉取中...'
              : fetchedModels.length > 0
                ? `刷新模型 (${fetchedModels.length})`
                : '获取模型'}
          </button>
        </div>

        {fetchError && (
          <div className="text-[11px] text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-2 py-1.5 leading-relaxed break-all">
            {fetchError}
          </div>
        )}

        {fetchedModels.length > 0 && (
          <div className="space-y-1.5">
            {fetchedModels.length > 10 && (
              <input
                type="text"
                value={modelFilter}
                onChange={(e) => setModelFilter(e.target.value)}
                placeholder={`筛选已获取的 ${fetchedModels.length} 个模型...`}
                className="w-full rounded-lg bg-zinc-50 border border-zinc-200 px-2.5 py-1 text-[11px] text-zinc-800 placeholder:text-zinc-400 focus:outline-none focus:bg-white focus:border-zinc-400"
              />
            )}
            <select
              value={filteredModels.some((m) => m.id === modelId) ? modelId : ''}
              onChange={(e) => {
                const picked = e.target.value;
                if (!picked) return;
                setModelId(picked);
                void persistApi(baseUrl, apiKey, picked);
              }}
              className="w-full rounded-lg bg-white border border-zinc-200 px-2 py-1.5 text-xs font-mono text-zinc-900 focus:outline-none focus:border-zinc-400"
            >
              <option value="">
                {filteredModels.length > 0
                  ? `— 从接口返回的 ${filteredModels.length} 个模型中选择 —`
                  : '无匹配模型，可在下方手动输入'}
              </option>
              {filteredModels.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.displayName}
                </option>
              ))}
            </select>
          </div>
        )}

        <input
          type="text"
          value={modelId}
          onChange={(e) => {
            const val = e.target.value;
            setModelId(val);
            void persistApi(baseUrl, apiKey, val);
          }}
          placeholder="输入或选择模型 ID（如 gpt-4o / deepseek-chat）"
          className="w-full rounded-lg bg-zinc-50/60 border border-zinc-200 px-2.5 py-1.5 text-xs font-mono text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:bg-white focus:border-zinc-400"
        />
      </div>
    </div>
  );
};

export const ArtifactPanel: React.FC<ArtifactPanelProps> = ({ session }) => {
  const { harnesses, updateSession } = useParliamentStore();

  const [tab, setTab] = useState<'members' | 'deliverable'>('members');
  const [expandedMemberId, setExpandedMemberId] = useState<string | null>(null);
  // Removing a seat drops its model / role / API settings, so it asks first
  const [pendingRemoval, setPendingRemoval] = useState<MemberConfig | null>(null);
  const cancelRemoval = useCallback(() => setPendingRemoval(null), []);
  const [customModelsByMember, setCustomModelsByMember] = useState<Record<string, ModelInfo[]>>({});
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
      displayName: picked.shortName,
      harnessId: picked.id,
      modelId: def.modelId,
      effort: def.effort,
      role: isFirst
        ? ROLE_PRESETS[0]
        : ROLE_PRESETS[(session.members.length % (ROLE_PRESETS.length - 1)) + 1],
      isModerator: isFirst,
      sandbox: 'read-only',
      apiConfig: def.apiConfig,
    };
    const updated = await updateSession(session.id, {
      members: [...session.members, newMember],
    });
    const added = updated.members[updated.members.length - 1];
    if (added) setExpandedMemberId(added.id);
  };

  const handleSeedPair = async () => {
    if (!canEditMembers) return;
    const readyClis = readyHarnesses.filter((h) => h.id !== 'custom-api');
    const customApi = readyHarnesses.find((h) => h.id === 'custom-api');
    const first = readyClis[0] ?? customApi ?? harnesses[0];
    const second = readyClis[1] ?? readyClis[0] ?? customApi ?? harnesses[0];
    if (!first || !second) return;
    const m1 = defaultModelFor(first);
    const m2 = defaultModelFor(second);
    await updateSession(session.id, {
      members: [
        {
          displayName: first.shortName,
          harnessId: first.id,
          modelId: m1.modelId,
          effort: m1.effort,
          role: '主持与架构统筹',
          isModerator: true,
          sandbox: 'read-only',
          apiConfig: m1.apiConfig,
        },
        {
          displayName: second.shortName,
          harnessId: second.id,
          modelId: m2.modelId,
          effort: m2.effort,
          role: '毒舌红队审稿',
          isModerator: false,
          sandbox: 'read-only',
          apiConfig: m2.apiConfig,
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
    <aside className="w-[348px] xl:w-[392px] shrink-0 border-l border-zinc-100/90 bg-[#FAFAFB] flex flex-col h-full">
      {/* Segmented Switcher */}
      <div className="px-4 h-12 border-b border-zinc-100/90 flex items-center justify-between gap-2 shrink-0 bg-white">
        <div className="segmented flex items-center p-0.5 rounded-xl">
          <button
            type="button"
            onClick={() => setTab('members')}
            className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-[9px] text-xs font-medium transition-all cursor-pointer ${
              tab === 'members'
                ? 'segmented-active'
                : 'text-zinc-500 hover:text-zinc-800'
            }`}
          >
            <Users className="w-3.5 h-3.5" />
            <span>议会席位</span>
            <span className="kbd-meta text-[10.5px] text-zinc-400">{session.members.length}</span>
          </button>
          <button
            type="button"
            onClick={() => setTab('deliverable')}
            className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-[9px] text-xs font-medium transition-all cursor-pointer ${
              tab === 'deliverable'
                ? 'segmented-active'
                : 'text-zinc-500 hover:text-zinc-800'
            }`}
          >
            <FileText className="w-3.5 h-3.5" />
            <span>交付文档</span>
            {activeDeliverable && (
              <span className="kbd-meta text-[10px] text-emerald-600 font-semibold">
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
            className="btn-primary inline-flex items-center gap-1 text-xs font-medium px-2.5 py-1.5 rounded-lg cursor-pointer disabled:cursor-not-allowed"
          >
            <Plus className="w-3.5 h-3.5" />
            添加
          </button>
        ) : (
          activeDeliverable && (
            <button
              type="button"
              onClick={() => void handleCopy()}
              className="btn-secondary inline-flex items-center gap-1 text-[11.5px] font-medium px-2.5 py-1.5 rounded-lg cursor-pointer"
            >
              {copied ? (
                <>
                  <ClipboardCheck className="w-3.5 h-3.5 text-emerald-600" />
                  已复制
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5 text-zinc-500" />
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
              <div className="rounded-xl px-3.5 py-2.5 surface-card space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-zinc-500 font-medium">全员共识进度</span>
                  <span className="kbd-meta text-[11px] font-semibold text-emerald-700">
                    {approvedCount} / {nonModerators.length} 同意交付
                  </span>
                </div>
                <div className="h-[3px] w-full rounded-full bg-zinc-100 overflow-hidden">
                  <div
                    className="h-full rounded-full bg-emerald-500 transition-all duration-300"
                    style={{
                      width: `${nonModerators.length > 0 ? Math.min(100, Math.round((approvedCount / nonModerators.length) * 100)) : 0}%`,
                    }}
                  />
                </div>
              </div>
            )}

          {session.members.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-zinc-300/85 bg-white/80 p-6 text-center space-y-3 mt-2">
              <div className="flex items-center justify-center -space-x-1.5">
                <HarnessLogo harnessId="antigravity" size="md" className="ring-2 ring-white" />
                <HarnessLogo harnessId="codex" size="md" className="ring-2 ring-white" />
              </div>
              <div>
                <p className="text-sm font-semibold text-zinc-900">邀请你的议会成员</p>
                <p className="text-xs text-zinc-500 mt-1 leading-relaxed">
                  至少添加 2 位成员并指定 1 位主持 Agent，随后在左侧聊天框输入议题即可开议。
                </p>
              </div>
              <div className="flex items-center justify-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => void handleSeedPair()}
                  className="btn-primary inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-medium cursor-pointer"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  一键配双席
                </button>
                <button
                  type="button"
                  onClick={() => void handleAddMember()}
                  className="btn-secondary inline-flex items-center gap-1 px-3 py-2 rounded-xl text-xs font-medium cursor-pointer"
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
                const isCustomApi = member.harnessId === 'custom-api';
                const customApiIncomplete =
                  isCustomApi && (!member.apiConfig?.baseUrl?.trim() || !member.modelId?.trim());
                const apiHost = isCustomApi ? formatApiHost(member.apiConfig?.baseUrl) : '';

                return (
                  <div
                    key={member.id}
                    className={`flow-root rounded-xl bg-white transition-all duration-150 ${
                      liveState
                        ? 'shadow-[0_0_0_1px_rgba(16,185,129,0.45),0_0_0_4px_rgba(16,185,129,0.08),0_2px_8px_-2px_rgba(15,23,42,0.06)]'
                        : customApiIncomplete
                          ? 'shadow-[0_0_0_1px_rgba(245,158,11,0.5),0_1px_2px_rgba(245,158,11,0.08)]'
                          : member.isModerator
                            ? 'shadow-[0_0_0_1px_rgba(217,119,6,0.28),0_1px_3px_rgba(217,119,6,0.07)] bg-gradient-to-b from-amber-50/25 via-white to-white'
                            : 'surface-card hover:shadow-[0_0_0_1px_rgba(15,23,42,0.11),0_3px_10px_-4px_rgba(15,23,42,0.08)]'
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
                          <span className="text-[13px] font-semibold tracking-[-0.01em] text-zinc-950 truncate">
                            {member.displayName}
                          </span>
                          {member.isModerator && (
                            <span className="inline-flex items-center gap-0.5 text-[10px] font-medium px-1.5 py-0.5 rounded-md bg-amber-50/90 text-amber-700 border border-amber-200/75 shrink-0">
                              <Crown className="w-2.5 h-2.5" />
                              主持
                            </span>
                          )}
                        </div>

                        <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-zinc-500 truncate">
                          <span>{visual.label}</span>
                          <span className="text-zinc-300">·</span>
                          {customApiIncomplete ? (
                            <button
                              type="button"
                              onClick={() => canEditMembers && setExpandedMemberId(member.id)}
                              className="text-amber-700 hover:text-amber-900 underline underline-offset-2 cursor-pointer"
                            >
                              点击填写 API 与模型
                            </button>
                          ) : (
                            <>
                              <span className="truncate font-medium text-zinc-700">
                                {member.modelId || '未选模型'}
                              </span>
                              {!isCustomApi ? (
                                <span className="kbd-meta px-1.5 py-px rounded bg-zinc-100/90 text-[9.5px] font-medium text-zinc-600 shrink-0">
                                  {EFFORT_SHORT[member.effort]}
                                </span>
                              ) : apiHost ? (
                                <span className="kbd-meta px-1.5 py-px rounded bg-teal-50 text-[9.5px] text-teal-700 shrink-0 truncate max-w-[110px]">
                                  {apiHost}
                                </span>
                              ) : null}
                            </>
                          )}
                        </div>

                        <div className="mt-1 flex items-center justify-between gap-2 text-[11px] text-zinc-500">
                          <span className="truncate">{member.role}</span>
                          {liveState && (
                            <span className="inline-flex items-center gap-1.5 text-emerald-600 font-medium text-[10.5px] shrink-0">
                              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 live-dot" />
                              {liveState === 'thinking' ? '思考中' : '发言中'}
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
                            className="p-1.5 rounded-lg text-zinc-400 hover:text-amber-600 hover:bg-amber-50/80 transition-colors cursor-pointer"
                          >
                            <Crown className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {canEditMembers && (
                          <button
                            type="button"
                            onClick={() => setExpandedMemberId(expanded ? null : member.id)}
                            title="配置模型、思考档位与角色"
                            className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-800 hover:bg-zinc-100/90 transition-colors cursor-pointer"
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
                            ? 'bg-emerald-50/55 border-emerald-200/75 text-emerald-950'
                            : 'bg-amber-50/65 border-amber-200/80 text-amber-950'
                        }`}
                      >
                        <div className="flex items-center gap-1.5 font-semibold">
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
                          <MemberTextInput
                            key={`${member.id}-name`}
                            value={member.displayName}
                            fallbackValue={harness?.shortName ?? visual.label}
                            placeholder={harness?.shortName ?? visual.label}
                            onCommit={(displayName) =>
                              void handleUpdateMember(member.id, { displayName })
                            }
                          />
                        </div>

                        <div className={isCustomApi ? 'space-y-2.5' : 'grid grid-cols-2 gap-2'}>
                          <div>
                            <label className="block text-[10.5px] font-medium text-zinc-500 mb-1">
                              Harness 引擎
                            </label>
                            <select
                              value={member.harnessId}
                              onChange={(e) => {
                                const nextId = e.target.value as HarnessId;
                                const nextHarness = getHarness(nextId);
                                const def = defaultModelFor(nextHarness);
                                const isDefaultName =
                                  !member.displayName.trim() ||
                                  member.displayName.trim() === (harness?.shortName ?? visual.label);
                                void handleUpdateMember(member.id, {
                                  harnessId: nextId,
                                  displayName:
                                    isDefaultName && nextHarness
                                      ? nextHarness.shortName
                                      : member.displayName,
                                  modelId: def.modelId,
                                  effort: def.effort,
                                  apiConfig:
                                    nextId === 'custom-api'
                                      ? member.apiConfig ?? def.apiConfig
                                      : undefined,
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

                          {!isCustomApi && (
                            <div>
                              <label className="block text-[10.5px] font-medium text-zinc-500 mb-1">
                                模型
                              </label>
                              <select
                                value={member.modelId}
                                onChange={(e) => {
                                  const nextModelId = e.target.value;
                                  const nextModel = harness?.models.find(
                                    (x) => x.id === nextModelId,
                                  );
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
                          )}
                        </div>

                        {isCustomApi ? (
                          <CustomApiEditor
                            member={member}
                            fetchedModels={customModelsByMember[member.id] ?? []}
                            onModelsFetched={(models) =>
                              setCustomModelsByMember((prev) => ({
                                ...prev,
                                [member.id]: models,
                              }))
                            }
                            onChange={(patch) => handleUpdateMember(member.id, patch)}
                          />
                        ) : (
                          <div>
                            <label className="block text-[10.5px] font-medium text-zinc-500 mb-1">
                              思考档位
                            </label>
                            <div className="segmented grid grid-cols-4 gap-1 p-0.5 rounded-lg">
                              {(['low', 'medium', 'high', 'xhigh'] as EffortLevel[]).map((ef) => {
                                const supported = efforts.includes(ef);
                                const active = member.effort === ef;
                                return (
                                  <button
                                    key={ef}
                                    type="button"
                                    disabled={!supported}
                                    onClick={() =>
                                      void handleUpdateMember(member.id, { effort: ef })
                                    }
                                    className={`py-1 rounded-md text-[10.5px] kbd-meta transition-all cursor-pointer disabled:opacity-25 disabled:cursor-not-allowed ${
                                      active
                                        ? 'segmented-active font-semibold'
                                        : 'text-zinc-500 hover:text-zinc-800'
                                    }`}
                                  >
                                    {EFFORT_SHORT[ef]}
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        )}

                        <div>
                          <label className="block text-[10.5px] font-medium text-zinc-500 mb-1">
                            角色职责
                          </label>
                          <MemberTextInput
                            key={`${member.id}-role`}
                            value={member.role}
                            fallbackValue="评审专家"
                            placeholder="如：系统架构师 / 红队审稿"
                            onCommit={(role) => void handleUpdateMember(member.id, { role })}
                          />
                          <div className="flex flex-wrap gap-1 mt-1.5">
                            {ROLE_PRESETS.map((preset) => (
                              <button
                                key={preset}
                                type="button"
                                onClick={() => void handleUpdateMember(member.id, { role: preset })}
                                className="chip text-[10px] px-2 py-0.5 rounded-md cursor-pointer"
                              >
                                {preset}
                              </button>
                            ))}
                          </div>
                        </div>

                        <div className="flex items-center justify-between gap-2 pt-1">
                          {!isCustomApi ? (
                            <div className="segmented inline-flex p-0.5 rounded-lg">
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
                                  className={`px-2.5 py-1 rounded-md text-[10.5px] transition-all cursor-pointer ${
                                    member.sandbox === sb.id
                                      ? 'segmented-active font-medium'
                                      : 'text-zinc-500 hover:text-zinc-800'
                                  }`}
                                >
                                  {sb.label}
                                </button>
                              ))}
                            </div>
                          ) : (
                            <span className="text-[10.5px] text-zinc-400">OpenAI 兼容接口</span>
                          )}

                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => setPendingRemoval(member)}
                              className="inline-flex items-center gap-1 text-[11px] font-medium px-2 py-1 rounded-lg text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer"
                            >
                              <Trash2 className="w-3 h-3" />
                              移除
                            </button>
                            <button
                              type="button"
                              onClick={() => setExpandedMemberId(null)}
                              className="btn-primary inline-flex items-center gap-1 text-[11px] font-medium px-2.5 py-1 rounded-lg cursor-pointer"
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
            <div className="rounded-xl bg-amber-50/85 border border-amber-200/80 px-3 py-2.5 text-[11px] text-amber-800">
              当前只有 1 位成员，再点击右上角「+ 添加」至少增加 1 位成员即可开议。
            </div>
          )}
        </div>
      ) : (
        /* Tab 2: Deliverable Document */
        <div className="flex-1 flex flex-col min-h-0 bg-white">
          {session.deliverableHistory.length > 1 && (
            <div className="px-4 py-2 border-b border-zinc-100/90 flex items-center gap-1.5 overflow-x-auto bg-[#FAFAFB]">
              <span className="text-[10.5px] font-medium text-zinc-400 shrink-0 mr-0.5">版本</span>
              {session.deliverableHistory.map((d) => {
                const active = activeDeliverable?.version === d.version;
                return (
                  <button
                    key={d.version}
                    type="button"
                    onClick={() => setSelectedVersion(d.version)}
                    className={`chip text-[11px] kbd-meta px-2.5 py-0.5 rounded-md shrink-0 cursor-pointer ${
                      active ? 'chip-active font-medium' : ''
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
                <div className="flex items-center justify-between text-[11px] text-zinc-400 pb-3 border-b border-zinc-100/90">
                  <span className="inline-flex items-center gap-1.5">
                    <span>执笔</span>
                    <span className="font-medium text-zinc-700">
                      {session.members.find((m) => m.id === activeDeliverable.updatedBy)
                        ?.displayName ?? activeDeliverable.updatedBy}
                    </span>
                  </span>
                  <span className="kbd-meta px-2 py-0.5 rounded-full bg-zinc-100/80 text-zinc-500 text-[10.5px]">
                    Round {activeDeliverable.round}
                  </span>
                </div>
                <MarkdownView content={activeDeliverable.markdown} />
              </div>
            ) : (
              <div className="h-full flex flex-col items-center justify-center text-center px-6 text-zinc-400">
                <div className="w-11 h-11 rounded-2xl bg-zinc-100/80 border border-zinc-200/60 flex items-center justify-center mb-3.5">
                  <FileText className="w-5 h-5 text-zinc-400" />
                </div>
                <p className="text-xs font-medium text-zinc-700">尚未生成中央交付文档</p>
                <p className="text-[11px] text-zinc-400 mt-1.5 leading-relaxed max-w-[240px]">
                  主持 Agent 在每轮汇聚多方观点后，会在此持续迭代最终方案，直至全员共识锁定。
                </p>
              </div>
            )}
          </div>
        </div>
      )}

      {pendingRemoval && (
        <WorkflowConfirmDialog
          dialog={{
            title: `移除席位「${pendingRemoval.displayName}」？`,
            description: `${
              pendingRemoval.isModerator ? '它是当前的主持席位，移除后请重新指定主持。' : ''
            }该席位的模型、思考档位与角色设定${
              pendingRemoval.harnessId === 'custom-api' ? '，以及 API 地址、密钥和模型配置' : ''
            }都会一并清除，之后可以重新添加。`,
            confirmLabel: '移除席位',
            destructive: true,
            onConfirm: () => {
              const memberId = pendingRemoval.id;
              setPendingRemoval(null);
              void handleRemoveMember(memberId);
            },
          }}
          onCancel={cancelRemoval}
        />
      )}
    </aside>
  );
};
