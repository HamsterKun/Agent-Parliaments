import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  CheckCircle2,
  ChevronDown,
  CircleAlert,
  Info,
  LoaderCircle,
  PlugZap,
  ChevronUp,
  ClipboardCheck,
  Copy,
  Download,
  Crown,
  Eye,
  EyeOff,
  FileText,
  GitCompareArrows,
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
  CodePart,
  ContextWindowOptions,
  CustomApiConfig,
  CustomApiTestResult,
  EffortLevel,
  HarnessId,
  HarnessStatus,
  MemberConfig,
  ModelInfo,
  ParliamentMessage,
  ParliamentSession,
  SandboxMode,
  UpdateParliamentInput,
} from '@shared/types';
import { useParliamentStore } from '../store/useParliamentStore';
import { findModel } from '@shared/types';
import { EFFORT_SHORT, HARNESS_VISUAL } from '../theme';
import { t, type MessageKey } from '@shared/i18n';
import { useT } from '../store/useParliamentStore';
import { AvatarPicker } from './AvatarPicker';
import { HarnessLogo } from './HarnessLogo';
import { Quotable, useReferences } from './References';
import { MarkdownView } from './MarkdownView';
import { SpeakingLabel } from './SpeakingLabel';
import { CodeChangesView } from './CodeChangesView';
import { CODE_SEATS, canEditWorkspace, codePartOf, isDefaultCodeRole, nextCodeSeat } from '@shared/code-seats';
import { GROUP_POSITIONS, isGroup, ownFolderOf, startingPosition, uniqueName } from '@shared/group';
import { QuotaChip, useQuotas } from './Quota';
import { isDemo } from '../demo/group-demo';
import { SelectMenu } from './SelectMenu';
import { WorkflowConfirmDialog } from './workflow/WorkflowConfirmDialog';
import { memberUsage, usageTooltip } from './RunStats';
import { formatTokenCount, type TokenUsage } from '@shared/usage';
import { CHAT_MIN_WIDTH, INSPECTOR_MIN_WIDTH, PanelResizeHandle, useInspectorWidth } from './PanelResizeHandle';

interface ArtifactPanelProps {
  session: ParliamentSession;
}

const CONTEXT_WINDOW_LEVELS = [undefined, 400_000, 600_000, 1_000_000];

function levelButtonClass(active: boolean): string {
  return `grid h-6 place-items-center rounded-md font-sans text-xs leading-none font-medium tabular-nums transition-all cursor-pointer disabled:text-zinc-400! disabled:cursor-not-allowed ${
    active ? 'segmented-active text-zinc-700!' : 'text-zinc-600 enabled:hover:text-zinc-700 enabled:hover:bg-white/60'
  }`;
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
      onChange={e => setDraft(e.target.value)}
      onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }}
      onBlur={event => {
        const trimmed = event.currentTarget.value.trim();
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

function RolePromptInput({ value, fallbackValue, placeholder, label, onCommit }: MemberTextInputProps & { label?: string }) {
  const [draft, setDraft] = useState(value || fallbackValue);
  useEffect(() => setDraft(value || fallbackValue), [value, fallbackValue]);

  return (
    <textarea
      aria-label={label ?? t('artifact.member.role')}
      placeholder={placeholder}
      value={draft}
      rows={2}
      onChange={event => setDraft(event.target.value)}
      onBlur={event => {
        const next = event.currentTarget.value.trim() || fallbackValue;
        setDraft(next);
        if (next !== value) onCommit(next);
      }}
      className="block w-full resize-y rounded-lg bg-white border border-zinc-200 px-2.5 py-1.5 text-xs text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:border-zinc-400"
    />
  );
}

function ContextWindowField({ options, value, onCommit }: {
  options: ContextWindowOptions;
  value?: number;
  onCommit: (value: number | undefined) => void;
}) {
  const label = t('artifact.member.contextWindow');

  return (
    <div>
      <div className="mb-1 flex items-center justify-between gap-2 text-[10.5px]">
        <span className="font-medium text-zinc-500">{label}</span>
        {value !== undefined && !CONTEXT_WINDOW_LEVELS.includes(value) && (
          <span className="text-zinc-400 tabular-nums">{value.toLocaleString()} tokens</span>
        )}
      </div>
      <div role="group" aria-label={label} className="segmented grid grid-cols-4 gap-1 p-0.5 rounded-lg">
        {CONTEXT_WINDOW_LEVELS.map(tokens => {
          const supported = tokens === undefined || ('choices' in options ? options.choices.includes(tokens) : tokens >= options.minimum);
          const active = value === tokens;
          return (
            <button
              key={tokens ?? 'auto'}
              type="button"
              disabled={!supported}
              aria-pressed={active}
              onClick={() => onCommit(tokens)}
              className={levelButtonClass(active)}
            >
              {tokens === undefined ? t('artifact.member.contextWindowAuto') : formatTokenCount(tokens).toUpperCase()}
            </button>
          );
        })}
      </div>
    </div>
  );
}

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
  useT();
  const [baseUrl, setBaseUrl] = useState(member.apiConfig?.baseUrl ?? '');
  const [apiKey, setApiKey] = useState(member.apiConfig?.apiKey ?? '');
  const [modelId, setModelId] = useState(member.modelId ?? '');
  const [showKey, setShowKey] = useState(false);
  const [loadingModels, setLoadingModels] = useState(false);
  const [fetchError, setFetchError] = useState<string | null>(null);
  /** The service answered but has no /models route: the model ID is typed by hand */
  const [modelsUnsupported, setModelsUnsupported] = useState(false);
  const [modelFilter, setModelFilter] = useState('');
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<CustomApiTestResult | null>(null);

  useEffect(() => {
    setBaseUrl(member.apiConfig?.baseUrl ?? '');
    setApiKey(member.apiConfig?.apiKey ?? '');
    setModelId(member.modelId ?? '');
    setFetchError(null);
    setModelsUnsupported(false);
    setModelFilter('');
    setTestResult(null);
  }, [member.id]);

  // Any change to what the test covered makes its result stale
  useEffect(() => {
    setTestResult(null);
  }, [baseUrl, apiKey, modelId]);

  const persistApi = async (nextUrl = baseUrl, nextKey = apiKey, nextModel = modelId) => {
    await onChange({
      apiConfig: { baseUrl: nextUrl.trim(), apiKey: nextKey.trim() },
      modelId: nextModel.trim(),
    });
  };

  const handleFetchModels = async () => {
    const trimmedUrl = baseUrl.trim();
    if (!trimmedUrl) {
      setFetchError(t('customApi.baseUrlRequired'));
      return;
    }
    setLoadingModels(true);
    setFetchError(null);
    setModelsUnsupported(false);
    try {
      await persistApi(trimmedUrl, apiKey, modelId);
      const result = await window.parliaments.listCustomApiModels({
        baseUrl: trimmedUrl,
        apiKey: apiKey.trim(),
      });
      if ('unsupported' in result) {
        setModelsUnsupported(true);
        onModelsFetched([]);
        return;
      }
      const { models } = result;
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

  const handleTest = async () => {
    if (!baseUrl.trim() || !modelId.trim() || testing) return;
    setTesting(true);
    setTestResult(null);
    try {
      await persistApi(baseUrl, apiKey, modelId);
      setTestResult(await window.parliaments.testCustomApi({ baseUrl: baseUrl.trim(), apiKey: apiKey.trim() }, modelId.trim()));
    } catch (err) {
      setTestResult({ ok: false, error: err instanceof Error ? err.message : String(err) });
    } finally {
      setTesting(false);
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
          {t('customApi.setupHint')}
        </div>
      )}

      <div>
        <label className="flex items-center gap-1 text-[10.5px] font-medium text-zinc-500 mb-1">
          <Link2 className="w-3 h-3 text-zinc-400" />
          {t('customApi.baseUrl')}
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
            placeholder={t('customApi.keyPlaceholder')}
            className="w-full rounded-lg bg-zinc-50/60 border border-zinc-200 pl-2.5 pr-8 py-1.5 text-xs font-mono text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:bg-white focus:border-zinc-400"
          />
          <button
            type="button"
            onClick={() => setShowKey((v) => !v)}
            title={showKey ? t('customApi.hideKey') : t('customApi.showKey')}
            className="absolute right-1.5 top-1/2 -translate-y-1/2 p-1 rounded text-zinc-400 hover:text-zinc-700 cursor-pointer"
          >
            {showKey ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
          </button>
        </div>
      </div>

      <div className="space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <label className="text-[10.5px] font-medium text-zinc-500">{t('common.model')}</label>
          <button
            type="button"
            onClick={() => void handleFetchModels()}
            disabled={loadingModels || !baseUrl.trim()}
            className="inline-flex items-center gap-1 text-[10.5px] font-medium px-2 py-0.5 rounded-md bg-teal-50 hover:bg-teal-100/80 border border-teal-200/80 text-teal-800 disabled:opacity-40 transition-colors cursor-pointer"
          >
            <RefreshCw className={`w-3 h-3 ${loadingModels ? 'animate-spin' : ''}`} />
            {loadingModels
              ? t('customApi.fetching')
              : fetchedModels.length > 0
                ? t('customApi.refreshModels', { count: fetchedModels.length })
                : t('customApi.fetchModels')}
          </button>
        </div>

        {fetchError && (
          <div className="text-[11px] text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-2 py-1.5 leading-relaxed break-words">
            {fetchError}
          </div>
        )}

        {modelsUnsupported && (
          <div className="flex items-start gap-1.5 text-[11px] text-zinc-600 bg-zinc-50 border border-zinc-200/80 rounded-lg px-2 py-1.5 leading-relaxed">
            <Info className="mt-px h-3.5 w-3.5 shrink-0 text-zinc-400" />
            <span>{t('customApi.modelsUnsupported')}</span>
          </div>
        )}

        {fetchedModels.length > 0 && (
          <div className="space-y-1.5">
            {fetchedModels.length > 10 && (
              <input
                type="text"
                value={modelFilter}
                onChange={(e) => setModelFilter(e.target.value)}
                placeholder={t('customApi.filterModels', { count: fetchedModels.length })}
                className="w-full rounded-lg bg-zinc-50 border border-zinc-200 px-2.5 py-1 text-[11px] text-zinc-800 placeholder:text-zinc-400 focus:outline-none focus:bg-white focus:border-zinc-400"
              />
            )}
            <SelectMenu
              mono
              value={filteredModels.some((m) => m.id === modelId) ? modelId : ''}
              onChange={(picked) => {
                setModelId(picked);
                void persistApi(baseUrl, apiKey, picked);
              }}
              placeholder={filteredModels.length > 0
                ? t('customApi.chooseModel', { count: filteredModels.length })
                : t('customApi.noMatch')}
              disabled={filteredModels.length === 0}
              options={filteredModels.map((opt) => ({ value: opt.id, label: opt.displayName }))}
            />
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
          placeholder={t('customApi.modelPlaceholder')}
          className="w-full rounded-lg bg-zinc-50/60 border border-zinc-200 px-2.5 py-1.5 text-xs font-mono text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:bg-white focus:border-zinc-400"
        />

        <div className="flex flex-wrap items-center gap-2 pt-0.5">
          <button
            type="button"
            onClick={() => void handleTest()}
            disabled={testing || !baseUrl.trim() || !modelId.trim()}
            className="btn-secondary inline-flex shrink-0 items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11px] font-medium cursor-pointer disabled:cursor-not-allowed disabled:opacity-40"
          >
            {testing ? <LoaderCircle className="h-3.5 w-3.5 animate-spin text-zinc-500" /> : <PlugZap className="h-3.5 w-3.5 text-zinc-500" />}
            {testing ? t('customApi.testing') : t('customApi.test')}
          </button>
          {testResult?.ok && (
            <span role="status" className="inline-flex min-w-0 items-center gap-1 text-[11px] font-medium text-emerald-700">
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
              {t('customApi.testOk', { ms: testResult.latencyMs })}
            </span>
          )}
        </div>
        {testResult && !testResult.ok && (
          <div role="alert" className="flex items-start gap-1.5 text-[11px] text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-2 py-1.5 leading-relaxed">
            <CircleAlert className="mt-px h-3.5 w-3.5 shrink-0" />
            <span className="min-w-0 break-words">{t('customApi.testFailed', { error: testResult.error })}</span>
          </div>
        )}
      </div>
    </div>
  );
};

export const ArtifactPanel: React.FC<ArtifactPanelProps> = ({ session }) => {
  useT();
  const panelRef = useRef<HTMLElement>(null);
  const { width: panelWidth, commit: commitPanelWidth } = useInspectorWidth();
  const { harnesses, updateSession } = useParliamentStore();
  const memberUpdates = useRef<Promise<unknown>>(Promise.resolve());

  const [tab, setTab] = useState<'members' | 'deliverable' | 'changes'>('members');
  const isCode = session.kind === 'code';
  const group = isGroup(session);
  // Three tabs do not fit a narrow panel: the ones not shown keep only their icon (and count)
  // (a group's documents are files, so it has no deliverable tab)
  const compactLabel = (active: boolean) => (isCode && !active ? '@max-[26rem]/tabs:hidden' : '');
  const [expandedMemberId, setExpandedMemberId] = useState<string | null>(null);
  // Removing a seat drops its model / role / API settings, so it asks first
  const [pendingRemoval, setPendingRemoval] = useState<MemberConfig | null>(null);
  const cancelRemoval = useCallback(() => setPendingRemoval(null), []);
  const [customModelsByMember, setCustomModelsByMember] = useState<Record<string, ModelInfo[]>>({});
  const [selectedVersion, setSelectedVersion] = useState<number | null>(null);
  const { jump, finishJump } = useReferences();
  useLayoutEffect(() => {
    if (!jump) return;
    const version = /^Deliverable v(\d+)$/.exec(jump.ref.source);
    if (version) {
      const target = Number(version[1]);
      if (session.deliverable?.version !== target && !session.deliverableHistory.some(d => d.version === target)) {
        finishJump();
        return;
      }
      setSelectedVersion(target);
      setTab('deliverable');
    } else if (jump.ref.source.startsWith('Diff: ')) {
      setTab('changes');
    }
  }, [jump, finishJump, session.deliverable, session.deliverableHistory]);

  const [copied, setCopied] = useState(false);

  const isRunning = [
    'briefing',
    'blind_draft',
    'critique_refine',
    'consensus_gate',
    'finalizing',
    'direct_reply',
    'group_chat',
  ].includes(session.phase);
  // A group takes changes at any time; only a member who is speaking has to finish first
  const canEditMembers = group || !isRunning;

  const readyHarnesses = useMemo(
    () => harnesses.filter((h) => h.availability === 'ready'),
    [harnesses],
  );

  const streamingByMember = useMemo(() => {
    const map = new Map<string, ParliamentMessage>();
    for (const msg of session.messages) {
      if (msg.streaming && msg.memberId) {
        map.set(msg.memberId, msg);
      }
    }
    return map;
  }, [session.messages]);

  // Tokens per seat; recomputed only when a turn finishes (streamed text never changes any usage).
  const finishedCount = session.messages.filter((msg) => !msg.streaming).length;
  const seatUsage = useMemo(() => {
    const map = new Map<string, TokenUsage>();
    for (const member of session.members) {
      const usage = memberUsage(session.messages, member.id);
      if (usage) map.set(member.id, usage);
    }
    return map;
  }, [session.members, finishedCount, session.id]);

  const demo = isDemo(session.id);
  useQuotas(demo ? [] : session.members.map((m) => ({ id: m.harnessId, ...(m.harnessId === 'custom-api' ? { api: m.apiConfig } : {}) })),
    `${session.id}:${finishedCount}`, isRunning);

  const activeDeliverable =
    selectedVersion !== null
      ? session.deliverableHistory.find((d) => d.version === selectedVersion) ?? session.deliverable
      : session.deliverable;

  const nonModerators = session.members.filter((m) => !m.isModerator);
  const missingPart = (['developer', 'reviewer'] as const).find((part) => !nonModerators.some((m) => codePartOf(m) === part));
  // The moderator only votes when a step names them, such as the architect reviewing for a team without a reviewer
  const electorate = session.votes[session.moderatorId] ? session.members.filter((m) => session.votes[m.id]) : nonModerators;
  const approvedCount = electorate.filter(
    (m) => session.votes[m.id]?.verdict === 'approve',
  ).length;
  // The latest round of votes came from an advance vote (move on vs. refine), not the final consensus vote
  const advanceRound = Object.values(session.votes).some((vote) => vote.kind === 'advance');

  const getHarness = (id: HarnessId) => harnesses.find((h) => h.id === id);

  const updateMembers = (patch: (current: ParliamentSession) => UpdateParliamentInput) => {
    // Editing a field can commit on blur just before another control changes the same roster.
    const update = memberUpdates.current.then(() => {
      const current = useParliamentStore.getState().sessions.find(item => item.id === session.id) ?? session;
      return updateSession(session.id, patch(current));
    }).catch(() => undefined); // updateSession already presents the error in the app banner.
    memberUpdates.current = update;
    return update;
  };

  const handleAddMember = async () => {
    if (!canEditMembers) return;
    const pool = readyHarnesses.length > 0 ? readyHarnesses : harnesses;
    const picked = pool[session.members.length % Math.max(1, pool.length)];
    if (!picked) return;
    const def = defaultModelFor(picked);
    const updated = await updateMembers(current => {
      const isModerator = current.members.length === 0;
      // A code team fills its parts in order: architect, developer, then reviewers
      const part = isCode ? nextCodeSeat(current.members) : undefined;
      const seat = group ? startingPosition(current.members.length) : part && CODE_SEATS[part];
      return { members: [...current.members, {
        displayName: group ? uniqueName(picked.shortName, current.members.map(m => m.displayName)) : picked.shortName,
        harnessId: picked.id,
        modelId: def.modelId,
        effort: def.effort,
        role: seat ? t(seat.role) : t(isModerator ? 'member.defaultModeratorRole' : 'member.defaultRole'),
        isModerator,
        sandbox: seat?.sandbox ?? 'read-only',
        ...(part && part !== 'architect' ? { codePart: part } : {}),
        apiConfig: def.apiConfig,
      }] };
    });
    const added = updated?.members.at(-1);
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
    if (group) {
      // Someone to take messages, someone to do the work and someone to check it, on different engines where there are enough
      const pool = readyClis.length ? readyClis : [first];
      const team: NonNullable<UpdateParliamentInput['members']> = [];
      for (let index = 0; index < 3; index++) {
        const harness = pool[index % pool.length];
        const model = defaultModelFor(harness);
        const position = startingPosition(index);
        team.push({
          displayName: uniqueName(harness.shortName, team.map(m => m.displayName)), harnessId: harness.id, modelId: model.modelId,
          effort: model.effort, role: t(position.role), isModerator: index === 0, sandbox: position.sandbox, apiConfig: model.apiConfig,
        });
      }
      await updateMembers(() => ({ members: team }));
      return;
    }
    if (isCode) {
      // Architect, developer and reviewer, on different engines where there are enough of them
      const pool = readyClis.length ? readyClis : [first];
      const team = (['architect', 'developer', 'reviewer'] as const).map((part, index) => {
        const harness = pool[index % pool.length];
        const model = defaultModelFor(harness);
        return {
          displayName: harness.shortName, harnessId: harness.id, modelId: model.modelId, effort: model.effort,
          role: t(CODE_SEATS[part].role), isModerator: index === 0, sandbox: CODE_SEATS[part].sandbox, apiConfig: model.apiConfig,
          ...(part !== 'architect' ? { codePart: part } : {}),
        };
      });
      await updateMembers(() => ({ members: team }));
      return;
    }
    await updateMembers(() => ({
      members: [
        {
          displayName: first.shortName,
          harnessId: first.id,
          modelId: m1.modelId,
          effort: m1.effort,
          role: t('member.defaultModeratorRole'),
          isModerator: true,
          sandbox: 'read-only',
          apiConfig: m1.apiConfig,
        },
        {
          displayName: second.shortName,
          harnessId: second.id,
          modelId: m2.modelId,
          effort: m2.effort,
          role: t('member.defaultRole'),
          isModerator: false,
          sandbox: 'read-only',
          apiConfig: m2.apiConfig,
        },
      ],
    }));
  };

  const handleUpdateMember = async (memberId: string, patch: Partial<MemberConfig>) => {
    if (!canEditMembers) return;
    await updateMembers(current => ({
      members: current.members.map(m => m.id === memberId ? { ...m, ...patch } : m),
      moderatorId: current.moderatorId,
    }));
  };

  /** A new part brings its usual file access, and its role name unless the user wrote their own */
  const handleSetCodePart = (member: MemberConfig, part: CodePart) => handleUpdateMember(member.id, {
    codePart: part,
    sandbox: CODE_SEATS[part].sandbox,
    ...(isDefaultCodeRole(member.role) ? { role: t(CODE_SEATS[part].role) } : {}),
  });

  const handleSetModerator = async (memberId: string) => {
    if (!canEditMembers || memberId === session.moderatorId) return;
    await updateMembers(() => ({ moderatorId: memberId }));
  };

  const handleRemoveMember = async (memberId: string) => {
    if (!canEditMembers) return;
    if (expandedMemberId === memberId) setExpandedMemberId(null);
    await updateMembers(current => ({
      members: current.members.filter(m => m.id !== memberId),
      moderatorId: current.moderatorId,
    }));
  };

  const [downloaded, setDownloaded] = useState(false);
  const handleDownload = async () => {
    if (!activeDeliverable?.markdown) return;
    const name = `${activeDeliverable.title || session.title || 'deliverable'} v${activeDeliverable.version}`;
    try {
      const saved = await window.parliaments.saveMarkdown(name, activeDeliverable.markdown, session.workspaceDir);
      if (!saved) return;
      setDownloaded(true);
      setTimeout(() => setDownloaded(false), 1800);
    } catch (error) {
      useParliamentStore.getState().setError(t('error.download.failed', { reason: error instanceof Error ? error.message : String(error) }));
    }
  };

  const handleCopy = async () => {
    if (!activeDeliverable?.markdown) return;
    await navigator.clipboard.writeText(activeDeliverable.markdown);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <aside
      ref={panelRef}
      className={`inspector-panel relative shrink-0 border-l border-zinc-100/90 bg-[var(--bg-inspector)] flex flex-col h-full ${panelWidth === null ? 'w-[348px] xl:w-[392px]' : ''}`}
      style={{ width: panelWidth ?? undefined, maxWidth: `calc(100% - ${CHAT_MIN_WIDTH}px)`, minWidth: INSPECTOR_MIN_WIDTH }}
    >
      <PanelResizeHandle panel={panelRef} width={panelWidth} onCommit={commitPanelWidth} />
      {/* Segmented Switcher */}
      <div className="@container/tabs px-4 h-12 border-b border-zinc-100/90 flex items-center justify-between gap-2 shrink-0 bg-white">
        <div className="segmented flex items-center p-0.5 rounded-xl min-w-0">
          <button
            type="button"
            onClick={() => setTab('members')}
            title={t(group ? 'artifact.group.members' : 'artifact.seats')}
            className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-[9px] text-xs font-medium whitespace-nowrap transition-all cursor-pointer ${
              tab === 'members'
                ? 'segmented-active'
                : 'text-zinc-800 hover:text-zinc-950 hover:bg-white/60'
            }`}
          >
            <Users className="w-3.5 h-3.5" />
            <span className={compactLabel(tab === 'members')}>{t(group ? 'artifact.group.members' : 'artifact.seats')}</span>
            <span className="kbd-meta text-[10.5px] text-zinc-500">{session.members.length}</span>
          </button>
          {!group && <button
            type="button"
            onClick={() => setTab('deliverable')}
            title={t('artifact.deliverable')}
            className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-[9px] text-xs font-medium whitespace-nowrap transition-all cursor-pointer ${
              tab === 'deliverable'
                ? 'segmented-active'
                : 'text-zinc-800 hover:text-zinc-950 hover:bg-white/60'
            }`}
          >
            <FileText className="w-3.5 h-3.5" />
            <span className={compactLabel(tab === 'deliverable')}>{t('artifact.deliverable')}</span>
            {activeDeliverable && (
              <span className="kbd-meta text-[10px] text-emerald-600 font-semibold">
                v{activeDeliverable.version}
              </span>
            )}
          </button>}
          {(isCode || group) && (
            <button
              type="button"
              onClick={() => setTab('changes')}
              title={t(group ? 'artifact.group.changes' : 'code.tab')}
              className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-[9px] text-xs font-medium whitespace-nowrap transition-all cursor-pointer ${
                tab === 'changes'
                  ? 'segmented-active'
                  : 'text-zinc-800 hover:text-zinc-950 hover:bg-white/60'
              }`}
            >
              <GitCompareArrows className="w-3.5 h-3.5" />
              <span className={compactLabel(tab === 'changes')}>{t(group ? 'artifact.group.changes' : 'code.tab')}</span>
            </button>
          )}
        </div>

        {tab === 'members' ? (
          <button
            type="button"
            onClick={() => void handleAddMember()}
            disabled={!canEditMembers}
            title={group ? t('artifact.group.addMember') : canEditMembers ? t('artifact.addMember') : t('artifact.addLocked')}
            className="btn-primary inline-flex items-center gap-1 text-xs font-medium whitespace-nowrap shrink-0 px-2.5 py-1.5 rounded-lg cursor-pointer disabled:cursor-not-allowed"
          >
            <Plus className="w-3.5 h-3.5" />
            {t('artifact.add')}
          </button>
        ) : (
          tab === 'deliverable' && activeDeliverable && (
            // In a narrow panel the two actions keep their icons and move their labels to the tooltip
            <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => void handleDownload()}
              title={t('artifact.downloadTitle')}
              className="btn-secondary inline-flex items-center gap-1 text-[11.5px] font-medium whitespace-nowrap px-2.5 py-1.5 @max-[24rem]/tabs:px-2 rounded-lg cursor-pointer"
            >
              {downloaded ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                  <span className="@max-[24rem]/tabs:sr-only">{t('artifact.downloaded')}</span>
                </>
              ) : (
                <>
                  <Download className="w-3.5 h-3.5 text-zinc-500" />
                  <span className="@max-[24rem]/tabs:sr-only">{t('artifact.download')}</span>
                </>
              )}
            </button>
            <button
              type="button"
              onClick={() => void handleCopy()}
              title={t('artifact.copy')}
              className="btn-secondary inline-flex items-center gap-1 text-[11.5px] font-medium whitespace-nowrap px-2.5 py-1.5 @max-[24rem]/tabs:px-2 rounded-lg cursor-pointer"
            >
              {copied ? (
                <>
                  <ClipboardCheck className="w-3.5 h-3.5 text-emerald-600" />
                  <span className="@max-[24rem]/tabs:sr-only">{t('artifact.copied')}</span>
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5 text-zinc-500" />
                  <span className="@max-[24rem]/tabs:sr-only">{t('artifact.copy')}</span>
                </>
              )}
            </button>
            </div>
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
                  <span className="text-zinc-500 font-medium">{t(advanceRound ? 'artifact.advanceProgress' : 'artifact.consensusProgress')}</span>
                  <span className="kbd-meta text-[11px] font-medium text-emerald-700">
                    {t(advanceRound ? 'artifact.advanceCount' : 'artifact.approvedCount', { approved: approvedCount, total: electorate.length })}
                  </span>
                </div>
                <div className="h-[3px] w-full rounded-full bg-zinc-100 overflow-hidden">
                  <div
                    className="h-full rounded-full bg-emerald-500 transition-all duration-300"
                    style={{
                      width: `${electorate.length > 0 ? Math.min(100, Math.round((approvedCount / electorate.length) * 100)) : 0}%`,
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
                <p className="text-sm font-semibold text-zinc-900">{t(group ? 'artifact.group.invite.title' : 'artifact.invite.title')}</p>
                <p className="text-xs text-zinc-500 mt-1 leading-relaxed">
                  {t(group ? 'artifact.group.invite.body' : 'artifact.invite.body')}
                </p>
              </div>
              <div className="flex items-center justify-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => void handleSeedPair()}
                  className="btn-primary inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-medium cursor-pointer"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  {t(group ? 'artifact.group.invite.seedTeam' : isCode ? 'artifact.invite.seedCodeTeam' : 'artifact.invite.seedPair')}
                </button>
                <button
                  type="button"
                  onClick={() => void handleAddMember()}
                  className="btn-secondary inline-flex items-center gap-1 px-3 py-2 rounded-xl text-xs font-medium cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  {t('artifact.invite.addOne')}
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-2.5">
              {session.members.map((member) => {
                const visual = HARNESS_VISUAL[member.harnessId];
                const harness = getHarness(member.harnessId);
                const modelObj =
                  findModel(harness?.models, member.modelId) ?? harness?.models[0];
                const contextWindow = harness?.availability === 'ready'
                  ? findModel(harness.models, member.modelId)?.contextWindow ?? harness.contextWindow
                  : undefined;
                const efforts: EffortLevel[] = modelObj?.efforts?.length
                  ? modelObj.efforts
                  : ['low', 'medium', 'high'];
                const expanded = expandedMemberId === member.id && canEditMembers;
                const liveMessage = streamingByMember.get(member.id);
                const liveState = liveMessage && (liveMessage.content ? 'speaking' : 'thinking');
                const speakingLocked = group && Boolean(liveState);
                const vote = session.votes[member.id];
                const isCustomApi = member.harnessId === 'custom-api';
                const customApiIncomplete =
                  isCustomApi && (!member.apiConfig?.baseUrl?.trim() || !member.modelId?.trim());
                const apiHost = isCustomApi ? formatApiHost(member.apiConfig?.baseUrl) : '';
                const part = isCode && !member.isModerator ? codePartOf(member) : undefined;
                const canWrite = canEditWorkspace(member);
                const ownFolder = group ? ownFolderOf(member) : undefined;
                const partHint: MessageKey | undefined = part === 'reviewer' && canWrite ? 'member.code.reviewerWritableHint'
                  : part === 'developer' && !canWrite ? 'member.code.developerReadOnlyHint' : undefined;

                const access = (
                  <div className={`segmented p-0.5 rounded-lg ${group ? 'flex' : 'inline-flex'}`}>
                    {(
                      [
                        { id: 'read-only', label: t('artifact.sandbox.readOnly') },
                        { id: 'workspace-write', label: t('artifact.sandbox.write') },
                        ...(group ? [{ id: 'workspace-write', own: true, label: t('artifact.sandbox.ownFolder') }] : []),
                      ] as { id: SandboxMode; own?: boolean; label: string }[]
                    ).map((sb) => (
                      <button
                        key={sb.label}
                        type="button"
                        onClick={() =>
                          // Keeps the part as shown: file access must not move a seat to another one
                          void handleUpdateMember(member.id, {
                            sandbox: sb.id, ...(part ? { codePart: part } : {}),
                            ownFolder: sb.own ? ownFolder ?? member.displayName : undefined,
                          })
                        }
                        className={`px-2.5 py-1 rounded-md text-[10.5px] transition-all cursor-pointer ${group ? 'flex-1 whitespace-nowrap' : ''} ${
                          member.sandbox === sb.id && Boolean(ownFolder) === Boolean(sb.own)
                            ? 'segmented-active font-medium'
                            : 'text-zinc-700 hover:text-zinc-950 hover:bg-white/60'
                        }`}
                      >
                        {sb.label}
                      </button>
                    ))}
                  </div>
                );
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
                      <AvatarPicker member={member} onChange={(avatar) => void updateMembers(() => ({ avatars: { [member.id]: avatar } }))} />

                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="text-[13px] font-semibold tracking-[-0.01em] text-zinc-950 truncate">
                            {member.displayName}
                          </span>
                          {member.isModerator && (
                            <span className="inline-flex items-center gap-0.5 text-[10px] font-medium px-1.5 py-0.5 rounded-md bg-amber-50/90 text-amber-700 border border-amber-200/75 shrink-0">
                              <Crown className="w-2.5 h-2.5" />
                              {t(group ? 'chat.group.lead' : 'chat.moderator')}
                            </span>
                          )}
                          {part && !isDefaultCodeRole(member.role) && (
                            <span className="text-[10px] font-medium px-1.5 py-0.5 rounded-md bg-zinc-100/90 text-zinc-600 shrink-0">
                              {t(CODE_SEATS[part].role)}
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
                              {t('artifact.member.configureApi')}
                            </button>
                          ) : (
                            <>
                              <span className="truncate font-medium text-zinc-700">
                                {findModel(harness?.models, member.modelId)?.id ?? (member.modelId || t('artifact.member.noModel'))}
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
                          {!demo && <QuotaChip member={member} />}
                        </div>

                        <div className="mt-1 flex items-center justify-between gap-2 text-[11px] text-zinc-500">
                          <span className="flex min-w-0 items-center gap-1.5">
                            <span className="min-w-0 truncate">{member.role}</span>
                            {seatUsage.has(member.id) && (
                              <span
                                title={`${t('stats.usage.member')}\n${usageTooltip(seatUsage.get(member.id)!, t)}`}
                                className="shrink-0 text-zinc-400 tabular-nums"
                              >
                                · {t('stats.usage.total', {
                                  count: formatTokenCount(seatUsage.get(member.id)!.input + seatUsage.get(member.id)!.output),
                                })}
                              </span>
                            )}
                          </span>
                          {liveMessage && (
                            <span className="inline-flex items-center gap-1.5 text-emerald-600 font-medium text-[10.5px] shrink-0">
                              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 live-dot" />
                              <SpeakingLabel key={liveMessage.id} message={liveMessage}
                                label={t(liveState === 'thinking' ? 'artifact.member.thinking' : 'artifact.member.speaking')} />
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
                            title={t(group ? 'artifact.group.makeLead' : 'artifact.member.makeModerator')}
                            className="p-1.5 rounded-lg text-zinc-400 hover:text-amber-600 hover:bg-amber-50/80 transition-colors cursor-pointer"
                          >
                            <Crown className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {canEditMembers && (
                          <button
                            type="button"
                            onClick={() => setExpandedMemberId(expanded ? null : member.id)}
                            disabled={speakingLocked && !expanded}
                            title={t(speakingLocked ? 'artifact.group.speakingLocked' : group ? 'artifact.group.configure' : 'artifact.member.configure')}
                            className="p-1.5 rounded-lg text-zinc-400 enabled:hover:text-zinc-800 enabled:hover:bg-zinc-100/90 disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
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
                        {/* Medium, not semibold: CJK UI fonts have no 600, and a full bold smears at this size */}
                        <div className="flex items-center gap-1.5 text-[11.5px] font-medium">
                          {vote.verdict === 'approve' ? (
                            <>
                              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                              {vote.kind === 'advance' ? t('artifact.vote.advance') : t('artifact.vote.approved')}
                            </>
                          ) : (
                            <>
                              <ShieldAlert className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                              {t(vote.kind === 'advance' ? 'artifact.vote.refine' : 'artifact.vote.changes', { count: vote.blockingObjections.length })}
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
                      <div className="px-3 pb-3 pt-2.5 border-t border-zinc-100 space-y-3 bg-[var(--bg-inspector)] rounded-b-xl">
                        <div>
                          <label className="block text-[10.5px] font-medium text-zinc-500 mb-1">
                            {t(group ? 'artifact.group.name' : 'artifact.member.seatName')}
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

                        {group && (
                          <div>
                            <label className="block text-[10.5px] font-medium text-zinc-500 mb-1">
                              {t('artifact.group.position')}
                            </label>
                            <MemberTextInput
                              key={`${member.id}-position`}
                              value={member.role}
                              fallbackValue={t('group.position.member')}
                              placeholder={t('group.position.member')}
                              onCommit={(role) => void handleUpdateMember(member.id, { role })}
                            />
                            <div className="mt-1.5 flex flex-wrap gap-1">
                              {GROUP_POSITIONS.map((position) => {
                                const role = t(position.role);
                                const active = member.role === role;
                                return (
                                  <button
                                    key={position.role}
                                    type="button"
                                    aria-pressed={active}
                                    // Keeps an edit in the field above from committing over the choice
                                    onMouseDown={(e) => e.preventDefault()}
                                    onClick={() => !active && void handleUpdateMember(member.id, { role, sandbox: position.sandbox })}
                                    className={`chip rounded-md px-2 py-0.5 text-[10.5px] cursor-pointer ${active ? 'chip-active font-medium' : ''}`}
                                  >
                                    {role}
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        )}

                        <div className={isCustomApi ? 'space-y-2.5' : 'grid grid-cols-2 gap-2'}>
                          <div>
                            <label className="block text-[10.5px] font-medium text-zinc-500 mb-1">
                              {t('artifact.member.harness')}
                            </label>
                            <SelectMenu
                              ariaLabel={t('artifact.member.harness')}
                              value={member.harnessId}
                              onChange={(nextId) => {
                                const nextHarness = getHarness(nextId);
                                const def = defaultModelFor(nextHarness);
                                const isDefaultName =
                                  !member.displayName.trim() ||
                                  member.displayName.trim() === (harness?.shortName ?? visual.label);
                                void handleUpdateMember(member.id, {
                                  harnessId: nextId,
                                  displayName:
                                    isDefaultName && nextHarness
                                      ? group
                                        ? uniqueName(nextHarness.shortName, session.members.filter(m => m.id !== member.id).map(m => m.displayName))
                                        : nextHarness.shortName
                                      : member.displayName,
                                  modelId: def.modelId,
                                  effort: def.effort,
                                  contextWindow: undefined,
                                  apiConfig:
                                    nextId === 'custom-api'
                                      ? member.apiConfig ?? def.apiConfig
                                      : undefined,
                                });
                              }}
                              options={harnesses.map((opt) => ({
                                value: opt.id,
                                label: opt.shortName,
                                disabled: opt.availability !== 'ready',
                                hint: opt.availability !== 'ready' ? t('artifact.member.notReady').trim() : undefined,
                              }))}
                            />
                          </div>

                          {!isCustomApi && (
                            <div>
                              <label className="block text-[10.5px] font-medium text-zinc-500 mb-1">
                                {t('common.model')}
                              </label>
                              <SelectMenu
                                ariaLabel={t('common.model')}
                                value={findModel(harness?.models, member.modelId)?.id ?? member.modelId}
                                onChange={(nextModelId) => {
                                  const nextModel = harness?.models.find(
                                    (x) => x.id === nextModelId,
                                  );
                                  void handleUpdateMember(member.id, {
                                    modelId: nextModelId,
                                    contextWindow: undefined,
                                    effort:
                                      nextModel?.defaultEffort ??
                                      nextModel?.efforts[nextModel.efforts.length - 1] ??
                                      member.effort,
                                  });
                                }}
                                options={(harness?.models ?? []).map((opt) => ({ value: opt.id, label: opt.displayName }))}
                              />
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
                              {t('artifact.member.effort')}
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
                                    className={levelButtonClass(active)}
                                  >
                                    {EFFORT_SHORT[ef]}
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        )}

                        {contextWindow && (
                          <ContextWindowField
                            options={contextWindow}
                            value={member.contextWindow}
                            onCommit={value => void handleUpdateMember(member.id, { contextWindow: value })}
                          />
                        )}

                        {part && (
                          <div>
                            <label className="block text-[10.5px] font-medium text-zinc-500 mb-1">
                              {t('member.code.part')}
                            </label>
                            <div role="group" aria-label={t('member.code.part')} className="segmented grid grid-cols-2 gap-1 p-0.5 rounded-lg">
                              {(['developer', 'reviewer'] as const).map((option) => (
                                <button
                                  key={option}
                                  type="button"
                                  aria-pressed={part === option}
                                  onClick={() => part !== option && void handleSetCodePart(member, option)}
                                  className={levelButtonClass(part === option)}
                                >
                                  {t(CODE_SEATS[option].role)}
                                </button>
                              ))}
                            </div>
                            {partHint && (
                              <p className="mt-1.5 text-[10.5px] leading-relaxed text-zinc-500">{t(partHint)}</p>
                            )}
                          </div>
                        )}

                        <div>
                          <label className="block text-[10.5px] font-medium text-zinc-500 mb-1">
                            {t(group ? 'artifact.group.duties' : 'artifact.member.role')}
                          </label>
                          {group ? (
                            <RolePromptInput
                              key={`${member.id}-duties`}
                              label={t('artifact.group.duties')}
                              value={member.customInstructions ?? ''}
                              fallbackValue=""
                              placeholder={t('artifact.group.dutiesPlaceholder')}
                              onCommit={(customInstructions) => void handleUpdateMember(member.id, { customInstructions })}
                            />
                          ) : (
                            <RolePromptInput
                              key={`${member.id}-role`}
                              value={member.role}
                              fallbackValue={t(member.isModerator ? 'member.defaultModeratorRole' : 'member.defaultRole')}
                              onCommit={(role) => void handleUpdateMember(member.id, { role })}
                            />
                          )}
                        </div>

                        {group && !isCustomApi && (
                          <div>
                            <label className="block text-[10.5px] font-medium text-zinc-500 mb-1">{t('artifact.group.access')}</label>
                            {access}
                          </div>
                        )}
                        {ownFolder && (
                          <div>
                            <label className="block text-[10.5px] font-medium text-zinc-500 mb-1">
                              {t('artifact.group.folderName')}
                            </label>
                            <MemberTextInput
                              key={`${member.id}-folder`}
                              value={ownFolder}
                              fallbackValue={member.displayName}
                              placeholder={member.displayName}
                              onCommit={(folder) => void handleUpdateMember(member.id, { ownFolder: folder })}
                            />
                          </div>
                        )}
                        {group && !isCustomApi && (
                          <p className="-mt-1 text-[10.5px] leading-relaxed text-zinc-500">
                            {t(ownFolder ? 'artifact.group.ownFolderHint' : canWrite ? 'artifact.group.writeHint' : 'artifact.group.readOnlyHint')}
                          </p>
                        )}
                        <div className="flex items-center justify-between gap-2 pt-1">
                          {!isCustomApi ? (group ? <span /> : access) : (
                            <span className="text-[10.5px] text-zinc-400">{t('artifact.member.openaiCompatible')}</span>
                          )}

                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => setPendingRemoval(member)}
                              disabled={speakingLocked}
                              title={speakingLocked ? t('artifact.group.speakingLocked') : undefined}
                              className="inline-flex items-center gap-1 text-[11px] font-medium px-2 py-1 rounded-lg text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer"
                            >
                              <Trash2 className="w-3 h-3" />
                              {t('artifact.member.remove')}
                            </button>
                            <button
                              type="button"
                              onClick={() => setExpandedMemberId(null)}
                              className="btn-primary inline-flex items-center gap-1 text-[11px] font-medium px-2.5 py-1 rounded-lg cursor-pointer"
                            >
                              <Check className="w-3 h-3" />
                              {t('artifact.member.done')}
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

          {!group && session.members.length === 1 && (
            <div className="rounded-xl bg-amber-50/85 border border-amber-200/80 px-3 py-2.5 text-[11px] text-amber-800">
              {t('artifact.oneMemberHint')}
            </div>
          )}
          {isCode && session.members.length > 1 && missingPart && (
            <div className="rounded-xl bg-amber-50/85 border border-amber-200/80 px-3 py-2.5 text-[11px] leading-relaxed text-amber-800">
              {t(missingPart === 'developer' ? 'member.code.noDeveloperHint' : 'member.code.noReviewerHint')}
            </div>
          )}
        </div>
      ) : tab === 'changes' && (isCode || group) ? (
        <CodeChangesView session={session} running={isRunning} />
      ) : (
        /* Tab 2: Deliverable Document */
        <div className="flex-1 flex flex-col min-h-0 bg-white">
          {session.deliverableHistory.length > 1 && (
            <div className="px-4 py-2 border-b border-zinc-100/90 flex items-center gap-1.5 overflow-x-auto bg-[var(--bg-inspector)]">
              <span className="text-[10.5px] font-medium text-zinc-400 shrink-0 mr-0.5">{t('artifact.version')}</span>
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
                    <span>{t('artifact.author')}</span>
                    <span className="font-medium text-zinc-700">
                      {session.members.find((m) => m.id === activeDeliverable.updatedBy)
                        ?.displayName ?? activeDeliverable.updatedBy}
                    </span>
                  </span>
                  <span className="kbd-meta px-2 py-0.5 rounded-full bg-zinc-100/80 text-zinc-500 text-[10.5px]">
                    Round {activeDeliverable.round}
                  </span>
                </div>
                <Quotable source={`Deliverable v${activeDeliverable.version}`} content={activeDeliverable.markdown}>
                  <MarkdownView content={activeDeliverable.markdown} />
                </Quotable>
              </div>
            ) : (
              <div className="h-full flex flex-col items-center justify-center text-center px-6 text-zinc-400">
                <div className="w-11 h-11 rounded-2xl bg-zinc-100/80 border border-zinc-200/60 flex items-center justify-center mb-3.5">
                  <FileText className="w-5 h-5 text-zinc-400" />
                </div>
                <p className="text-xs font-medium text-zinc-700">{t('artifact.noDeliverable.title')}</p>
                <p className="text-[11px] text-zinc-400 mt-1.5 leading-relaxed max-w-[240px]">
                  {t('artifact.noDeliverable.body')}
                </p>
              </div>
            )}
          </div>
        </div>
      )}

      {pendingRemoval && (
        <WorkflowConfirmDialog
          dialog={{
            title: t(group ? 'artifact.group.remove.title' : 'artifact.remove.title', { name: pendingRemoval.displayName }),
            description: `${
              pendingRemoval.isModerator ? t(group ? 'artifact.group.remove.leadWarning' : 'artifact.remove.moderatorWarning') : ''
            }${
              group ? t('artifact.group.remove.body') : pendingRemoval.harnessId === 'custom-api' ? t('artifact.remove.bodyCustomApi') : t('artifact.remove.body')
            }`,
            confirmLabel: t(group ? 'artifact.group.remove.confirm' : 'artifact.remove.confirm'),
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
