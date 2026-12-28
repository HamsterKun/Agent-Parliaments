import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowUp,
  Ban,
  CheckCircle2,
  Check,
  ChevronRight,
  CodeXml,
  Crown,
  FlaskConical,
  FilePenLine,
  Flag,
  NotebookPen,
  FolderOpen,
  Hourglass,
  MessageCircle,
  Paperclip,
  Pause,
  Play,
  Repeat,
  ShieldAlert,
  Sparkles,
  Square,
  Target,
  Upload,
  UsersRound,
  X,
} from 'lucide-react';
import { isDragMimeLikelySupported } from '@shared/attachments';
import { DEFAULT_WORKFLOW_ID, type HumanGateDecision } from '@shared/workflow';
import type {
  AttachmentStageInput,
  ChatAttachment,
  MemberConfig,
  ParliamentMessage,
  ParliamentPhase,
  ParliamentSession,
} from '@shared/types';
import { useParliamentStore } from '../store/useParliamentStore';
import { EFFORT_SHORT, formatShortPath, phaseVisual as phaseVisualOf } from '../theme';
import { t, type MessageKey } from '@shared/i18n';
import { useT } from '../store/useParliamentStore';
import { ThinkingDisclosure, ToolActivityDisclosure } from './MessageDisclosure';
import { anchorAttribute, ChatTimeline } from './ChatTimeline';
import { RunStats, TurnMeta } from './RunStats';
import { MemberAvatar } from './MemberAvatar';
import { isDemo } from '../demo/group-demo';
import { useTourStore } from '../store/useTourStore';
import { QuotaFailure } from './Quota';
import { WinterScene } from './WinterScene';
import { CheckBadge } from './CodeChangesView';
import { FileTypeIcon } from './FileTypeIcon';
import { DockStack } from './DockStack';
import { ReferenceTags, useReferences } from './References';
import { MarkdownView } from './MarkdownView';
import { SpeakingLabel } from './SpeakingLabel';
import { TerminalOutput } from './TerminalOutput';
import { WorkflowPresetPicker } from './workflow/WorkflowPresetPicker';
import { findMentionedMember, findMentionedMembers, mentionQueryAt, mentionsEveryone } from '@shared/mentions';
import { GROUP_RELAY_LIMITS, isGroup } from '@shared/group';

interface ChatStreamProps {
  session: ParliamentSession;
}

const PHASE_TAG: Partial<Record<ParliamentPhase, MessageKey>> = {
  blind_draft: 'chat.phaseTag.blind_draft',
  critique_refine: 'chat.phaseTag.critique_refine',
  consensus_gate: 'chat.phaseTag.consensus_gate',
  finalizing: 'chat.phaseTag.finalizing',
  direct_reply: 'chat.phaseTag.direct_reply',
};

const STARTER_PROMPTS: Array<{ title: MessageKey; text: MessageKey }> = [
  { title: 'chat.starter.architecture.title', text: 'chat.starter.architecture.text' },
  { title: 'chat.starter.techChoice.title', text: 'chat.starter.techChoice.text' },
  { title: 'chat.starter.refactor.title', text: 'chat.starter.refactor.text' },
];

const CODE_STARTER_PROMPTS: Array<{ title: MessageKey; text: MessageKey }> = [
  { title: 'chat.code.starter.feature.title', text: 'chat.code.starter.feature.text' },
  { title: 'chat.code.starter.bugfix.title', text: 'chat.code.starter.bugfix.text' },
  { title: 'chat.code.starter.tests.title', text: 'chat.code.starter.tests.text' },
];

const GROUP_STARTER_PROMPTS: Array<{ title: MessageKey; text: MessageKey }> = [
  { title: 'chat.group.starter.doc.title', text: 'chat.group.starter.doc.text' },
  { title: 'chat.group.starter.code.title', text: 'chat.group.starter.code.text' },
  { title: 'chat.group.starter.idea.title', text: 'chat.group.starter.idea.text' },
];

/** One entry of the "@" picker: a member, or the whole group */
interface MentionOption {
  id: string;
  name: string;
  member?: MemberConfig;
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function getFileExt(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot >= 0 ? name.slice(dot + 1).toUpperCase() : 'FILE';
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      resolve(result);
    };
    reader.onerror = () => reject(reader.error ?? new Error(t('chat.readFileFailed')));
    reader.readAsDataURL(file);
  });
}

const AttachmentCard: React.FC<{
  att: ChatAttachment;
  removable?: boolean;
  onRemove?: () => void;
  onPreviewImage?: (att: ChatAttachment) => void;
}> = ({ att, removable, onRemove, onPreviewImage }) => {
  const t = useT();
  const ext = getFileExt(att.name);

  if (att.kind === 'image' && att.previewDataUrl) {
    return (
      <div className="group/att relative shrink-0 rounded-xl overflow-hidden border border-zinc-200/85 bg-zinc-100 w-16 h-16 shadow-[0_1px_2px_rgba(15,23,42,0.06)]">
        <button
          type="button"
          onClick={() => onPreviewImage?.(att)}
          title={t('chat.attachment.previewImage', { name: att.name, size: formatFileSize(att.size) })}
          className="w-full h-full block cursor-pointer overflow-hidden"
        >
          <img
            src={att.previewDataUrl}
            alt={att.name}
            className="w-full h-full object-cover transition-transform duration-200 group-hover/att:scale-105"
          />
        </button>
        {removable && onRemove && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onRemove();
            }}
            title={t('chat.attachment.remove')}
            className="absolute top-1 right-1 w-4 h-4 rounded-full bg-zinc-900/75 hover:bg-zinc-900 text-white flex items-center justify-center opacity-0 group-hover/att:opacity-100 transition-opacity cursor-pointer"
          >
            <X className="w-2.5 h-2.5" />
          </button>
        )}
      </div>
    );
  }

  return (
    <div
      className="group/att relative h-12 inline-flex items-center gap-2 max-w-[240px] rounded-xl surface-card hover:shadow-[0_0_0_1px_rgba(15,23,42,0.12),0_2px_6px_-2px_rgba(15,23,42,0.08)] px-2.5 transition-shadow"
    >
      <button
        type="button"
        onClick={() => void window.parliaments.openPath(att.path)}
        title={t('chat.attachment.openWithSystem', { name: att.name, path: att.path })}
        className="flex items-center gap-2.5 min-w-0 h-full text-left cursor-pointer"
      >
        <FileTypeIcon ext={ext} kind={att.kind} className="h-[30px] w-[25px] shrink-0 drop-shadow-[0_1px_1px_rgba(15,23,42,0.06)]" />
        <div className="min-w-0 flex flex-col justify-center gap-[3px] leading-none">
          <div className="text-[12px] font-medium text-zinc-800 truncate leading-tight">
            {att.name}
          </div>
          <div className="flex items-center gap-1.5 text-[10.5px] text-zinc-400 leading-tight">
            <span className="kbd-meta">{formatFileSize(att.size)}</span>
            {att.extractedText && (
              <span className="inline-flex items-center gap-0.5 rounded-full bg-emerald-50 px-1.5 py-px text-[10px] font-medium text-emerald-700 ring-1 ring-emerald-600/15">
                <Check className="h-2.5 w-2.5" strokeWidth={2.5} />
                {t('chat.attachment.parsed')}
              </span>
            )}
          </div>
        </div>
      </button>

      {removable && onRemove && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onRemove();
          }}
          title={t('chat.attachment.remove')}
          className="w-5 h-5 inline-flex items-center justify-center rounded-md text-zinc-400 hover:text-zinc-800 hover:bg-zinc-200/70 transition-colors cursor-pointer shrink-0"
        >
          <X className="w-3 h-3" />
        </button>
      )}
    </div>
  );
};

const MessageRowView: React.FC<{
  msg: ParliamentMessage;
  onPreviewImage: (att: ChatAttachment) => void;
  /** Group chat: the members' names, one per line, so a call to one of them stands out */
  mentionNames?: string;
  /** The sender's picture in this chat */
  avatar?: string;
}> = ({ msg, onPreviewImage, mentionNames, avatar }) => {
  const t = useT();
  // Reasoning stays folded, even while it streams: the pill's live dot and character count show progress
  const [thinkingOpen, setThinkingOpen] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(false);

  // Open floor: the memo that closes it, as a card (it is what flows on to the next stage)
  if (msg.floor?.kind === 'memo') {
    return (
      <div className="my-5 rounded-2xl border border-blue-200/70 bg-blue-50/35 px-4 py-3.5 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
        <div className="mb-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px]">
          <NotebookPen className="w-3.5 h-3.5 text-blue-600 shrink-0" />
          <span className="font-semibold text-zinc-900">{t('chat.floor.memo')}</span>
          {msg.nodeLabel && <span className="text-zinc-400">· {msg.nodeLabel}</span>}
          <span className="kbd-meta ml-auto text-[10.5px] text-zinc-400">
            {t('chat.floor.memoStats', { passes: msg.floor.passes, speeches: msg.floor.speeches })}
          </span>
        </div>
        <MarkdownView content={msg.content} className="text-[13px]" />
        {msg.floor.inputChanged && (
          <p className="mt-2.5 flex items-center gap-1.5 border-t border-blue-100 pt-2 text-[11.5px] font-medium text-blue-700">
            <FilePenLine className="w-3.5 h-3.5 shrink-0" />{t('chat.floor.inputChanged')}
          </p>
        )}
      </div>
    );
  }

  // Open floor: a member who had nothing to add this time round
  if (msg.floor?.kind === 'pass' && !msg.streaming) {
    return (
      <div className="flex items-center gap-2 py-1.5 pl-1 text-[11.5px] text-zinc-400">
        <MemberAvatar avatar={avatar} harnessId={msg.harnessId ?? 'custom-api'} size="xs" />
        {t('chat.floor.pass', { name: msg.senderName })}
      </div>
    );
  }

  // A check run by the app in a code session: the verdict up front, the output on demand
  if (msg.check) {
    const { check } = msg;
    const skipped = check.error === 'no_command';
    return (
      <div className="my-4 rounded-2xl border border-zinc-200/70 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)] overflow-hidden">
        <div className="flex items-center gap-2.5 px-3.5 py-2.5 min-w-0">
          <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border ${
            check.passed && !skipped ? 'bg-emerald-50 border-emerald-200/80 text-emerald-600'
              : skipped ? 'bg-zinc-50 border-zinc-200/80 text-zinc-500' : 'bg-rose-50 border-rose-200/80 text-rose-600'}`}>
            <FlaskConical className="w-3.5 h-3.5" />
          </span>
          <span className="text-[12.5px] font-semibold text-zinc-900 shrink-0">{msg.nodeLabel ?? t('chat.check.title')}</span>
          <CheckBadge check={check} />
          {check.command && <code className="min-w-0 truncate text-[11px] font-mono text-zinc-500" title={check.command}>{check.command}</code>}
          {!skipped && (
            <span className="ml-auto shrink-0 text-[10.5px] leading-none text-zinc-400 tabular-nums">
              {t('stats.span.seconds', { seconds: Math.max(1, Math.round(check.durationMs / 1000)) })}
            </span>
          )}
        </div>
        {skipped ? (
          <p className="border-t border-zinc-100 px-3.5 py-2 text-[11.5px] text-zinc-500">{t('chat.check.skipped')}</p>
        ) : (
          <details className="group border-t border-zinc-100" open={!check.passed}>
            <summary className="flex items-center gap-1 px-3.5 py-1.5 text-[11px] text-zinc-500 cursor-pointer select-none hover:text-zinc-800 list-none">
              <ChevronRight className="w-3 h-3 transition-transform group-open:rotate-90" />
              {t('chat.check.output')}
            </summary>
            <TerminalOutput command={check.command} output={check.output} exitCode={check.timedOut ? undefined : check.exitCode}
              emptyLabel={t('chat.check.noOutput')} />
          </details>
        )}
      </div>
    );
  }

  // Worth more than the thin line other notices get, since it says what to do next
  if (msg.senderType === 'system' && msg.attention) {
    return (
      <div role="status" className="my-5 flex items-start gap-2.5 rounded-2xl border border-amber-200/85 bg-amber-50/85 px-4 py-3 text-[12.5px] leading-relaxed text-amber-950">
        <Hourglass className="mt-[3px] h-4 w-4 shrink-0 text-amber-600" />
        <span className="min-w-0 break-words">{msg.content}</span>
      </div>
    );
  }

  if (msg.senderType === 'system') {
    return (
      <div className="flex items-center gap-3 my-5">
        <div className="flex-1 h-px bg-zinc-100" />
        <div className="text-[11px] font-medium text-zinc-500 bg-zinc-50/90 border border-zinc-200/65 px-3 py-0.5 rounded-full">
          {msg.content}
        </div>
        <div className="flex-1 h-px bg-zinc-100" />
      </div>
    );
  }

  if (msg.senderType === 'user') {
    return (
      <div className="flex justify-end py-2">
        <div className="max-w-[82%] rounded-2xl rounded-br-md bg-[#F5F6F8] dark:bg-[#222328] border border-zinc-950/[0.06] shadow-[0_1px_2px_rgba(15,23,42,0.03)] px-4 py-3 space-y-2">
          {mentionNames === undefined && <div className="text-[10.5px] font-medium text-zinc-400 flex items-center justify-between gap-4">
            <span>{t('chat.yourInstruction')}</span>
            {msg.round > 0 && <span className="kbd-meta text-zinc-400">R{msg.round}</span>}
          </div>}
          {msg.attachments && msg.attachments.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {msg.attachments.map((att) => (
                <AttachmentCard key={att.id} att={att} onPreviewImage={onPreviewImage} />
              ))}
            </div>
          )}
          {msg.references?.length ? <ReferenceTags items={msg.references} /> : null}
          {msg.content.trim() && <MarkdownView content={msg.content} mentionNames={mentionNames} />}
        </div>
      </div>
    );
  }

  const phaseTagKey = PHASE_TAG[msg.phase];
  const phaseTag = msg.nodeLabel ?? (phaseTagKey && t(phaseTagKey));
  const isActivelyThinking = Boolean(msg.streaming && msg.thinking && !msg.content);

  return (
    <article className="group py-5 border-b border-zinc-100/90 last:border-b-0">
      <div className="flex items-start gap-3.5">
        {/* Official Brand Logo Avatar; a halo orbits it while the seat is still producing output */}
        <span className={`relative mt-0.5 flex shrink-0 rounded-[10px] ${msg.streaming ? 'live-halo' : ''}`}>
          <MemberAvatar avatar={avatar} harnessId={msg.harnessId ?? 'custom-api'} size="md" />
        </span>

        <div className="min-w-0 flex-1 space-y-2.5">
          {/* Meta Header */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-baseline gap-2 min-w-0">
              <span className="text-[13.5px] font-semibold text-zinc-950 tracking-[-0.015em]">
                {msg.senderName}
              </span>
              {msg.isModerator && (
                <span className="inline-flex items-center gap-1 text-[10px] font-medium px-1.5 py-0.5 rounded-md bg-amber-50/90 text-amber-700 border border-amber-200/70">
                  <Crown className="w-2.5 h-2.5" />
                  {t('chat.moderator')}
                </span>
              )}
              {msg.role && (
                <span className="max-w-60 truncate text-[10.5px] font-medium px-1.5 py-0.5 rounded-md bg-zinc-100/90 text-zinc-600">
                  {msg.role}
                </span>
              )}
              {msg.modelId && (
                <span className="text-[11px] kbd-meta text-zinc-400">
                  {msg.modelId}
                  {msg.effort ? ` · ${EFFORT_SHORT[msg.effort]}` : ''}
                </span>
              )}
            </div>

            <div className="flex items-center gap-2 text-[11px] text-zinc-400">
              {phaseTag && (
                <span className="px-2 py-0.5 rounded-full bg-zinc-100/80 border border-zinc-200/55 text-zinc-500 text-[10.5px] font-medium">
                  {phaseTag}
                </span>
              )}
              <TurnMeta message={msg} />
              {msg.phase !== 'group_chat' && <span className="text-[10.5px] leading-none text-zinc-400 tabular-nums">R{msg.round}</span>}
              {msg.streaming && (
                <span className="inline-flex items-center gap-1.5 text-zinc-700 font-medium">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 live-dot" />
                  <span className="text-[11px]"><SpeakingLabel key={msg.id} message={msg} label={t(isActivelyThinking ? 'chat.reasoning' : 'chat.outputting')} /></span>
                </span>
              )}
            </div>
          </div>

          {(msg.thinking || msg.toolEvents.length > 0) && (
            <div className="flex flex-col items-start gap-1.5">
              {msg.thinking && (
                <ThinkingDisclosure thinking={msg.thinking} active={isActivelyThinking}
                  open={thinkingOpen} onToggle={() => setThinkingOpen((v) => !v)} />
              )}
              {msg.toolEvents.length > 0 && (
                <ToolActivityDisclosure events={msg.toolEvents} streaming={Boolean(msg.streaming)}
                  open={toolsOpen} onToggle={() => setToolsOpen((v) => !v)} />
              )}
            </div>
          )}

          {/* Message Content (strips leaked raw vote/control JSON blocks cleanly) */}
          {msg.content ? (
            <MarkdownView content={msg.content} hideProtocolOnly={Boolean(msg.vote)} mentionNames={mentionNames} />
          ) : msg.streaming && !msg.thinking ? (
            <div className="text-xs text-zinc-400 animate-pulse">{t('chat.connecting')}</div>
          ) : null}

          {/* Vote Strip */}
          {msg.vote && (
            <div
              className={`rounded-xl px-3.5 py-3 border text-xs shadow-[0_1px_2px_rgba(15,23,42,0.03)] ${
                msg.vote.verdict === 'approve'
                  ? 'bg-emerald-50/60 border-emerald-200/75 text-emerald-950'
                  : 'bg-amber-50/65 border-amber-200/80 text-amber-950'
              }`}
            >
              <div className="flex items-center gap-1.5 font-semibold">
                {msg.vote.verdict === 'approve' ? (
                  <>
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                    {msg.vote.kind === 'advance' ? t('chat.vote.advance') : t('chat.vote.approve')}
                  </>
                ) : (
                  <>
                    <ShieldAlert className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                    {t(msg.vote.kind === 'advance' ? 'chat.vote.refine' : 'chat.vote.requestChanges', { count: msg.vote.blockingObjections.length })}
                  </>
                )}
              </div>
              {msg.vote.summary && (
                <p className="mt-1.5 text-zinc-700 leading-relaxed">{msg.vote.summary}</p>
              )}
              {msg.vote.blockingObjections.length > 0 && (
                <ul className="mt-1.5 list-disc list-inside space-y-0.5 text-amber-800">
                  {msg.vote.blockingObjections.map((obj, idx) => (
                    <li key={idx}>{obj}</li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {msg.error && msg.quota && <QuotaFailure name={msg.senderName} resetsAt={msg.quota.resetsAt} error={msg.error} />}
          {msg.error && !msg.quota && (
            <div className="text-xs text-rose-700 bg-rose-50/85 border border-rose-200/80 rounded-xl px-3.5 py-2.5">
              {msg.error}
            </div>
          )}
        </div>
      </div>
    </article>
  );
};

/** Rows only re-render when their own message changes: a streaming reply no longer redraws the whole conversation. */
const MessageRow = React.memo(MessageRowView);

export const ChatStream: React.FC<ChatStreamProps> = ({ session }) => {
  const {
    updateSession,
    dispatchPrompt,
    pauseSession,
    resumeSession,
    stopSession,
    forceFinalizeSession,
    resolveHumanGate,
    closeDemo,
  } = useParliamentStore();
  const demo = isDemo(session.id);
  const t = useT();

  const [input, setInput] = useState('');
  /** The "@query" being typed (direct and group chat) and the highlighted member in the picker */
  const [mention, setMention] = useState<{ start: number; query: string } | null>(null);
  const [mentionIndex, setMentionIndex] = useState(0);
  const [pendingAttachments, setPendingAttachments] = useState<ChatAttachment[]>([]);
  const [stagingFiles, setStagingFiles] = useState(false);
  const [dragState, setDragState] = useState<'none' | 'valid' | 'invalid'>('none');
  const [unsupportedFiles, setUnsupportedFiles] = useState<string[]>([]);
  const [lightboxImage, setLightboxImage] = useState<ChatAttachment | null>(null);
  const [showCriteria, setShowCriteria] = useState(Boolean(session.acceptanceCriteria));
  const [criteriaDraft, setCriteriaDraft] = useState(session.acceptanceCriteria);
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState(session.title);
  const [sending, setSending] = useState(false);

  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const { draft, setDraft } = useReferences();
  useLayoutEffect(() => {
    if (draft.length) textareaRef.current?.focus();
  }, [draft]);
  const tourDraft = useTourStore((state) => state.draft);
  const touring = useTourStore((state) => state.step !== null) && demo;
  useEffect(() => {
    if (!demo || !tourDraft) return;
    setInput(tourDraft.text);
    setMention(null);
    // Written by the tour, for the user to send as it is or change
    if (useTourStore.getState().step === 'mention') textareaRef.current?.focus();
  }, [demo, tourDraft]);
  const dragCounterRef = useRef(0);
  const shouldAutoFollowRef = useRef(true);
  const prevStreamStateRef = useRef({
    sessionId: session.id,
    count: session.messages.length,
    contentLen: session.messages[session.messages.length - 1]?.content.length ?? 0,
    thinkingLen: session.messages[session.messages.length - 1]?.thinking.length ?? 0,
  });

  useEffect(() => {
    setTitleDraft(session.title);
    setCriteriaDraft(session.acceptanceCriteria);
    setShowCriteria(Boolean(session.acceptanceCriteria));
  }, [session.id, session.title, session.acceptanceCriteria]);

  useEffect(() => {
    setPendingAttachments([]);
  }, [session.id]);

  const lastMsg = session.messages[session.messages.length - 1];
  const workspaceName = session.workspaceManaged ? t('chat.workspace.managed') : formatShortPath(session.workspaceDir);
  const lastContentLen = lastMsg?.content.length ?? 0;
  const lastThinkingLen = lastMsg?.thinking.length ?? 0;

  useLayoutEffect(() => {
    shouldAutoFollowRef.current = true;
    prevStreamStateRef.current = {
      sessionId: session.id,
      count: session.messages.length,
      contentLen: lastContentLen,
      thinkingLen: lastThinkingLen,
    };
    const el = scrollContainerRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [session.id]);

  useEffect(() => {
    const prev = prevStreamStateRef.current;
    const next = {
      sessionId: session.id,
      count: session.messages.length,
      contentLen: lastContentLen,
      thinkingLen: lastThinkingLen,
    };
    prevStreamStateRef.current = next;

    if (prev.sessionId !== next.sessionId) return;
    const hasNewMessage = next.count > prev.count;
    const hasStreamDelta = next.contentLen !== prev.contentLen || next.thinkingLen !== prev.thinkingLen;
    if (!hasNewMessage && !hasStreamDelta) return;
    if (!shouldAutoFollowRef.current) return;

    const el = scrollContainerRef.current;
    if (!el) return;
    // Always an instant jump: a smooth scroll started while the window is in the background can be left
    // half-finished, and it fights the per-frame follow while a reply streams.
    el.scrollTop = el.scrollHeight;
  }, [session.id, session.messages.length, lastContentLen, lastThinkingLen]);

  useEffect(() => {
    // Back from a minimized or hidden window: catch up with what streamed meanwhile in one step.
    const onVisible = () => {
      if (document.visibilityState !== 'visible' || !shouldAutoFollowRef.current) return;
      const el = scrollContainerRef.current;
      if (el) el.scrollTop = el.scrollHeight;
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, []);

  const handleMessagesScroll = () => {
    const el = scrollContainerRef.current;
    if (!el) return;
    shouldAutoFollowRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
  };

  const group = isGroup(session);
  const isRunning = [
    'group_chat',
    'briefing',
    'blind_draft',
    'critique_refine',
    'consensus_gate',
    'finalizing',
  ].includes(session.phase);
  const isTerminal =
    session.phase === 'completed' || session.phase === 'stopped' || session.phase === 'error';
  const phaseVisual = phaseVisualOf(session);
  const humanGate = session.phase === 'paused' ? session.pendingHumanGate : null;
  const usesGraph = Boolean(session.workflowSnapshot && session.workflowSnapshot.id !== DEFAULT_WORKFLOW_ID);
  const minMembers = group ? 1 : 2;
  const rosterReady = session.members.length >= minMembers;
  const isDirectReply = session.phase === 'direct_reply';
  const showCompletion = session.phase === 'completed' || (isDirectReply && Boolean(session.finalSummary));
  const completionAnchor = session.messages.reduce((last, message, index) => message.phase === 'direct_reply' ? last : index, -1);
  const completionCard = (
    <div className="mt-6 mb-2 rounded-2xl bg-emerald-50/55 border border-emerald-200/75 shadow-[0_1px_2px_rgba(16,185,129,0.06)] p-4">
      <div className="flex items-center gap-2 text-xs font-semibold text-emerald-900">
        <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
        {t('chat.completed.title')}
      </div>
      <p className="text-xs text-emerald-900/75 mt-1.5 leading-relaxed">
        {session.stopReason === 'consensus'
          ? usesGraph ? t('chat.completed.consensusGraph') : t('chat.completed.consensus')
          : session.stopReason === 'max_rounds'
            ? usesGraph ? t('chat.completed.limitGraph') : t('chat.completed.maxRounds')
            : session.stopReason === 'force_finalized'
              ? t('chat.completed.forceFinalized')
              : session.stopReason === 'workflow_completed'
                ? t('chat.completed.workflow')
                : session.stopReason || t('chat.completed.default')}
      </p>
      {session.finalSummary && (
        <p className="mt-2.5 pt-2.5 border-t border-emerald-200/65 text-xs text-zinc-600 leading-relaxed">
          {session.finalSummary}
        </p>
      )}
    </div>
  );
  const unconfiguredCustomApi = session.members.find(
    (m) => m.harnessId === 'custom-api' && (!m.apiConfig?.baseUrl?.trim() || !m.modelId?.trim()),
  );
  // A group can talk while one member still lacks a model; only calling that member is refused
  const blockedByApi = !group && Boolean(unconfiguredCustomApi);
  const toolbarHintShown = session.phase === 'idle' && (!rosterReady || blockedByApi);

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
    const presets = group ? GROUP_RELAY_LIMITS : [3, 5, 8, 12];
    const next = presets.find((n) => n > session.maxRounds) ?? presets[0];
    await updateSession(session.id, { maxRounds: next });
  };

  const handlePickFiles = async () => {
    if (stagingFiles) return;
    setStagingFiles(true);
    try {
      const result = await window.parliaments.selectFiles();
      if (result.attachments.length > 0) {
        setPendingAttachments((prev) => [...prev, ...result.attachments]);
      }
      if (result.unsupported.length > 0) {
        setUnsupportedFiles(result.unsupported);
      }
    } finally {
      setStagingFiles(false);
    }
  };

  const stageDomFiles = async (files: File[]) => {
    if (!files.length || stagingFiles || demo) return;
    setStagingFiles(true);
    try {
      const inputs: AttachmentStageInput[] = [];
      for (const file of files) {
        const localPath = window.parliaments.getFilePath(file);
        if (localPath) {
          inputs.push({ filePath: localPath, name: file.name, mimeType: file.type });
        } else {
          const dataBase64 = await fileToBase64(file);
          const fallbackExt = file.type.split('/')[1]?.replace(/[^a-z0-9]/gi, '') || 'bin';
          inputs.push({
            name: file.name || `pasted-${Date.now()}.${fallbackExt}`,
            mimeType: file.type,
            dataBase64,
          });
        }
      }
      const result = await window.parliaments.stageAttachments(inputs);
      if (result.attachments.length > 0) {
        setPendingAttachments((prev) => [...prev, ...result.attachments]);
      }
      if (result.unsupported.length > 0) {
        setUnsupportedFiles(result.unsupported);
      }
    } finally {
      setStagingFiles(false);
    }
  };

  const inspectDragValidity = (dataTransfer: DataTransfer): 'valid' | 'invalid' => {
    const fileItems = Array.from(dataTransfer.items ?? []).filter((item) => item.kind === 'file');
    if (fileItems.length === 0) return 'valid';
    const hasUnsupported = fileItems.some((item) => !isDragMimeLikelySupported(item.type));
    return hasUnsupported ? 'invalid' : 'valid';
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const files = Array.from(e.clipboardData.files ?? []);
    if (files.length > 0) {
      e.preventDefault();
      void stageDomFiles(files);
    }
  };

  const handleDragEnter = (e: React.DragEvent<HTMLElement>) => {
    if (!e.dataTransfer.types.includes('Files')) return;
    e.preventDefault();
    dragCounterRef.current += 1;
    setDragState(inspectDragValidity(e.dataTransfer));
  };

  const handleDragOver = (e: React.DragEvent<HTMLElement>) => {
    if (!e.dataTransfer.types.includes('Files')) return;
    e.preventDefault();
    const state = inspectDragValidity(e.dataTransfer);
    setDragState(state);
    e.dataTransfer.dropEffect = state === 'invalid' ? 'none' : 'copy';
  };

  const handleDragLeave = (e: React.DragEvent<HTMLElement>) => {
    if (!e.dataTransfer.types.includes('Files')) return;
    e.preventDefault();
    dragCounterRef.current = Math.max(0, dragCounterRef.current - 1);
    if (dragCounterRef.current === 0) {
      setDragState('none');
    }
  };

  const handleDrop = (e: React.DragEvent<HTMLElement>) => {
    e.preventDefault();
    dragCounterRef.current = 0;
    setDragState('none');
    const files = Array.from(e.dataTransfer.files ?? []);
    if (files.length > 0) {
      void stageDomFiles(files);
    }
  };

  const handleSend = async () => {
    const trimmed = input.trim() || (draft.length ? t('quote.question') : '');
    if ((!trimmed && pendingAttachments.length === 0) || sending || stagingFiles) return;
    shouldAutoFollowRef.current = true;
    setSending(true);
    try {
      await dispatchPrompt(session.id, {
        message: trimmed,
        references: draft.length ? draft : undefined,
        attachments: pendingAttachments.length > 0 ? pendingAttachments : undefined,
        acceptanceCriteria: showCriteria ? criteriaDraft : undefined,
      });
      setInput('');
      setDraft(current => current.filter(item => !draft.includes(item)));
      setPendingAttachments([]);
      if (textareaRef.current) {
        textareaRef.current.style.height = 'auto';
      }
    } catch {
      // The store displays the error. Keep the input available for retry.
    } finally {
      setSending(false);
    }
  };

  const handleHumanGate = async (decision: HumanGateDecision) => {
    if (!humanGate || sending) return;
    setSending(true);
    try {
      const feedback = input.trim() || (draft.length ? t('quote.question') : decision === 'reject' ? t('session.defaultRejectFeedback') : undefined);
      await resolveHumanGate(session.id, decision, feedback, draft.length ? draft : undefined);
      setInput('');
      setDraft(current => current.filter(item => !draft.includes(item)));
      if (textareaRef.current) textareaRef.current.style.height = 'auto';
    } catch {
      // The store displays the error. Keep the feedback available for retry.
    } finally {
      setSending(false);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (mentionOpen && !e.nativeEvent.isComposing) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const step = e.key === 'ArrowDown' ? 1 : -1;
        setMentionIndex((i) => (i + step + mentionCandidates.length) % mentionCandidates.length);
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        pickMention(mentionCandidates[Math.min(mentionIndex, mentionCandidates.length - 1)]);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        setMention(null);
        return;
      }
    }
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void handleSend();
    }
  };

  // Direct chat: after a run, a message goes to the moderator (or the @-mentioned member) instead of the council
  const directMode = isTerminal && session.conversationMode === 'direct';
  const moderator = session.members.find((m) => m.id === session.moderatorId) ?? session.members[0];
  // Shown until the first direct question, so the switch to direct chat after delivery is noticed
  const [directHintDismissed, setDirectHintDismissed] = useState(false);
  const showDirectHint = directMode && !directHintDismissed && !session.messages.some((m) => m.phase === 'direct_reply');
  const directTarget = directMode ? findMentionedMember(input, session.members) ?? moderator : undefined;
  const canMention = directMode || group;
  const mentionOptions: MentionOption[] = [
    ...session.members.map((m) => ({ id: m.id, name: m.displayName, member: m })),
    ...(group && session.members.length > 1 ? [{ id: 'everyone', name: t('chat.group.everyone') }] : []),
  ];
  // In a group, typing a position finds whoever holds it
  const mentionCandidates = canMention && mention
    ? mentionOptions.filter(({ name, member }) => {
        const query = mention.query.toLowerCase();
        return name.toLowerCase().includes(query) || (group && member?.role.toLowerCase().includes(query));
      })
    : [];
  const mentionOpen = mentionCandidates.length > 0;
  const lead = moderator;
  const groupTargets = !group || !session.members.length ? []
    : mentionsEveryone(input) ? session.members
      : findMentionedMembers(input, session.members).length ? findMentionedMembers(input, session.members) : [lead];
  const targetNames = groupTargets.length > 1 && groupTargets.length === session.members.length
    ? t('chat.group.everyone') : groupTargets.map((m) => m.displayName).join(t('session.listSeparator'));
  const avatars = new Map(session.members.map((m) => [m.id, m.avatar]));
  const mentionNames = group ? session.members.map((m) => m.displayName).join('\n') : undefined;
  // Those waiting, and those being called right now: a call only counts once its message is finished
  const upNext = group && (isRunning || session.phase === 'paused') ? [...new Set([
    ...(session.groupQueue ?? []).flatMap((call) => session.members.find((m) => m.id === call.memberId) ?? []),
    ...session.messages.filter((msg) => msg.streaming)
      .flatMap((msg) => findMentionedMembers(msg.content, session.members).filter((m) => m.id !== msg.memberId)),
  ])] : [];

  const trackMention = (value: string, caret: number | null) => {
    const next = canMention && caret !== null ? mentionQueryAt(value, caret) : null;
    setMention((prev) => (prev?.start === next?.start && prev?.query === next?.query ? prev : next));
    if (!next || next.start !== mention?.start) setMentionIndex(0);
  };

  const pickMention = (option: MentionOption) => {
    const el = textareaRef.current;
    if (!mention || !el) return;
    const end = mention.start + 1 + mention.query.length;
    const inserted = `@${option.name} `;
    const value = input.slice(0, mention.start) + inserted + input.slice(end).replace(/^ /, '');
    setInput(value);
    setMention(null);
    requestAnimationFrame(() => {
      const caret = mention.start + inserted.length;
      el.focus();
      el.setSelectionRange(caret, caret);
    });
  };

  const isCode = session.kind === 'code';
  const starters = group ? GROUP_STARTER_PROMPTS : isCode ? CODE_STARTER_PROMPTS : STARTER_PROMPTS;
  const sendLabel = group ? t('chat.group.send')
    : session.phase === 'idle'
      ? t(isCode ? 'chat.code.send.start' : 'chat.send.start')
      : directMode
        ? t('chat.send.ask')
      : isTerminal
        ? t(isCode ? 'chat.code.send.refine' : 'chat.send.refine')
        : session.phase === 'paused'
          ? humanGate ? t('chat.send.sendBack') : t('chat.send.replyContinue')
          : t('chat.send.guide');

  return (
    <section
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className="relative flex-1 min-w-0 flex flex-col h-full bg-white"
    >
      {dragState !== 'none' && (
        <div
          className={`absolute inset-3 z-40 rounded-2xl border-2 border-dashed backdrop-blur-[2px] flex flex-col items-center justify-center gap-2.5 pointer-events-none transition-colors ${
            dragState === 'invalid'
              ? 'border-rose-400 bg-rose-50/90'
              : 'border-zinc-400 bg-white/90'
          }`}
        >
          <div
            className={`w-12 h-12 rounded-2xl border flex items-center justify-center ${
              dragState === 'invalid'
                ? 'bg-rose-100/90 border-rose-200 text-rose-600'
                : 'bg-zinc-100 border-zinc-200 text-zinc-700'
            }`}
          >
            {dragState === 'invalid' ? (
              <Ban className="w-5 h-5" />
            ) : (
              <Upload className="w-5 h-5" />
            )}
          </div>
          <div
            className={`text-sm font-semibold ${
              dragState === 'invalid' ? 'text-rose-700' : 'text-zinc-900'
            }`}
          >
            {dragState === 'invalid' ? t('chat.drop.invalid') : t('chat.drop.valid')}
          </div>
        </div>
      )}
      {/* Subtle Clean Sheet Header */}
      <header className="@container/header h-12 px-6 border-b border-zinc-100/90 bg-white/95 backdrop-blur-xs flex items-center justify-between gap-4 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          {session.kind === 'code' && (
            <span title={t('sidebar.kind.code')} aria-label={t('sidebar.kind.code')}
              className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg border border-violet-200/80 bg-violet-50 text-violet-600">
              <CodeXml className="w-3.5 h-3.5" />
            </span>
          )}
          {group && (
            <span aria-label={t('sidebar.kind.group')}
              className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg border border-emerald-200/80 bg-emerald-50 text-emerald-600">
              <UsersRound className="w-3.5 h-3.5" />
            </span>
          )}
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
              className="bg-zinc-50 border border-zinc-300 rounded-lg px-2.5 py-1 text-sm font-semibold text-zinc-950 focus:outline-none focus:border-zinc-500 w-64"
            />
          ) : (
            <button
              type="button"
              onClick={() => setEditingTitle(true)}
              title={t(group ? 'chat.group.renameTitle' : 'chat.renameTitle')}
              className="text-[14px] font-semibold tracking-[-0.015em] text-zinc-950 hover:bg-zinc-100/80 px-1.5 -ml-1.5 py-0.5 rounded-md transition-colors truncate cursor-pointer"
            >
              {session.title}
            </button>
          )}

          <span
            className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full border text-[11px] font-medium shrink-0 ${phaseVisual.pill}`}
          >
            <span className={`w-1.5 h-1.5 rounded-full ${phaseVisual.dot}`} />
            <span className={phaseVisual.text}>{phaseVisual.label}</span>
          </span>
          {isRunning && session.currentNodeLabel && (
            <span
              title={session.currentNodeLabel}
              className="truncate max-w-36 rounded-full bg-zinc-100/80 border border-zinc-200/60 px-2.5 py-0.5 text-[11px] text-zinc-600"
            >
              {t('chat.currentNode', { label: session.currentNodeLabel })}
            </span>
          )}

          {session.currentRound > 0 && (
            <span className="shrink-0 text-[11px] leading-none text-zinc-400 tabular-nums">
              R{session.currentRound}{!usesGraph && `/${session.maxRounds}`}
            </span>
          )}
        </div>

        {/* Live Session Controls, with the run's time and usage at their left */}
        <div className="flex items-center gap-1.5 shrink-0">
          {demo && (
            <>
              <span title={t('demo.badge.title')} className="rounded-full border border-sky-200/80 bg-sky-50 px-2.5 py-0.5 text-[11px] font-medium text-sky-800">
                {t('demo.badge')}
              </span>
              <button type="button" onClick={closeDemo} className="btn-secondary rounded-lg px-2.5 py-1.5 text-xs font-medium cursor-pointer">
                {t('tour.exit')}
              </button>
            </>
          )}
          <RunStats session={session} divider={isRunning} />
          {isRunning && (
            <>
              <button
                type="button"
                onClick={() => void pauseSession(session.id)}
                className="btn-secondary inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium cursor-pointer"
              >
                <Pause className="w-3.5 h-3.5" />
                {t('chat.pause')}
              </button>
              {!group && <button
                type="button"
                onClick={() => void forceFinalizeSession(session.id)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-amber-50/90 hover:bg-amber-100/80 border border-amber-200/80 text-xs font-medium text-amber-800 transition-colors cursor-pointer"
              >
                <Flag className="w-3.5 h-3.5" />
                {t('chat.forceFinalize')}
              </button>}
            </>
          )}
          {session.phase === 'paused' && !humanGate && (
            <button
              type="button"
              onClick={() => void resumeSession(session.id)}
              className="btn-primary inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer"
            >
              <Play className="w-3.5 h-3.5" />
              {t(group ? 'chat.group.resume' : 'chat.resume')}
            </button>
          )}
          {(isRunning || isDirectReply || session.phase === 'paused') && (
            <button
              type="button"
              onClick={() => void stopSession(session.id, t('chat.stopReason.manual'))}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-rose-50/90 hover:bg-rose-100/80 border border-rose-200/80 text-xs font-medium text-rose-700 transition-colors cursor-pointer"
            >
              <Square className="w-3 h-3" />
              {t('chat.stop')}
            </button>
          )}
        </div>
      </header>

      {/* Main Scroll Canvas, with the timeline rail on its left edge */}
      <div className="relative flex-1 min-h-0 flex flex-col">
      <ChatTimeline
        messages={session.messages}
        scroller={scrollContainerRef}
        onJump={() => { shouldAutoFollowRef.current = false; }}
      />
      <div
        ref={scrollContainerRef}
        onScroll={handleMessagesScroll}
        className="flex-1 overflow-y-auto px-6"
      >
        <div className="max-w-3xl mx-auto pt-7 pb-13">
          {session.messages.length === 0 ? (
            /* Airy Empty Chamber Canvas (inspired by Codex Desktop) */
            <div className="py-12 flex flex-col items-center text-center anim-rise-in">
              <DockStack className="mb-5" restOverlap={-8} interactive={false}>
                {session.members.map((m) => (
                  <MemberAvatar
                    key={m.id}
                    avatar={m.avatar}
                    harnessId={m.harnessId}
                    size="xl"
                  />
                ))}
                {Array.from({ length: Math.max(0, minMembers - session.members.length) }).map((_, idx) => (
                  <div
                    key={`placeholder-${idx}`}
                    title={t(group ? 'chat.group.memberPlaceholder' : 'chat.memberPlaceholder')}
                    className="w-14 h-14 rounded-[19px] border-[1.5px] border-dashed border-zinc-300/90 bg-zinc-50/90 text-zinc-400 inline-flex items-center justify-center shrink-0 select-none"
                  >
                    <svg viewBox="0 0 24 24" fill="none" className="w-6 h-6" aria-hidden="true">
                      <path
                        d="M9.5 9.25a2.75 2.75 0 0 1 5.25 1.1c0 1.65-2.25 2.15-2.25 3.65"
                        stroke="currentColor"
                        strokeWidth="1.9"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                      <circle cx="12.5" cy="17.5" r="1.05" fill="currentColor" />
                    </svg>
                  </div>
                ))}
              </DockStack>

              <h3 className="text-[25px] text-zinc-950">
                <span className="brand-display">{t(group ? 'chat.group.empty.heading' : isCode ? 'chat.code.empty.heading' : 'chat.empty.heading')}</span>
              </h3>
              <p className="text-[13.5px] text-zinc-500 max-w-lg mt-2.5 leading-[1.7]">
                {t(group ? 'chat.group.empty.subtitle' : isCode ? 'chat.code.empty.subtitle' : 'chat.empty.subtitle')}
              </p>

              {/* Starter Prompt Cards */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3 w-full mt-9 text-left">
                {starters.map((item) => (
                  <button
                    key={item.title}
                    type="button"
                    onClick={() => {
                      setInput(t(item.text));
                      textareaRef.current?.focus();
                    }}
                    className="group rounded-xl p-4 surface-card hover:shadow-[0_0_0_1px_rgba(15,23,42,0.12),0_10px_24px_-12px_rgba(15,23,42,0.14)] hover:-translate-y-0.5 transition-all duration-150 cursor-pointer"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[12.5px] font-semibold text-zinc-800 group-hover:text-zinc-950 tracking-[-0.01em]">
                        {t(item.title)}
                      </span>
                      <ChevronRight className="w-3.5 h-3.5 text-zinc-300 group-hover:text-zinc-600 group-hover:translate-x-0.5 transition-all shrink-0" />
                    </div>
                    <p className="text-[11.5px] text-zinc-500 line-clamp-2 mt-1.5 leading-relaxed">
                      {t(item.text)}
                    </p>
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div>
              {session.messages.map((msg, index) => (
                <React.Fragment key={msg.id}>
                  <div {...{ [anchorAttribute]: msg.id }} aria-hidden="true" className="h-0" />
                  <div className="chat-row">
                    <MessageRow msg={msg} onPreviewImage={setLightboxImage} mentionNames={mentionNames}
                      avatar={msg.memberId ? avatars.get(msg.memberId) : undefined} />
                  </div>
                  {/* The run's outcome sits right after the run; direct follow-up questions come below it */}
                  {showCompletion && index === completionAnchor && completionCard}
                </React.Fragment>
              ))}

              {upNext.length > 0 && (
                <div role="status" className="flex flex-wrap items-center gap-x-3 gap-y-1.5 pt-4 text-[11.5px] text-zinc-500">
                  <span>{t('chat.group.next')}</span>
                  {upNext.map((m) => (
                    <span key={m.id} className="inline-flex items-center gap-1.5 font-medium text-zinc-700">
                      <MemberAvatar avatar={m.avatar} harnessId={m.harnessId} size="xs" />{m.displayName}
                    </span>
                  ))}
                </div>
              )}

              {session.phase === 'error' && session.error && (
                <div className="mt-5 rounded-2xl bg-rose-50/85 border border-rose-200/80 p-4 text-xs text-rose-700">
                  {t('chat.errorStopped', { error: session.error })}
                </div>
              )}
            </div>
          )}

          <div ref={endRef} />
        </div>
      </div>
      </div>

      {/* Floating composer dock. It overlaps the messages by its top gap and the corner radius, so scrolled text
          disappears behind the composer's edge instead of being cut off in the open above it. */}
      <div className="relative -mt-6 px-6 pb-5 pt-2 shrink-0 bg-[linear-gradient(to_bottom,transparent_24px,var(--bg-sheet)_24px)]">
        {humanGate && (
          <div role="status" className="anim-rise-in max-w-3xl mx-auto mb-2.5 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-200/85 bg-amber-50 shadow-[0_2px_8px_-2px_rgba(245,158,11,0.12)] px-4 py-3">
            <div className="flex flex-1 min-w-40 items-start gap-2.5">
              <Flag className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
              <div className="min-w-0">
                <div className="text-xs font-semibold text-amber-950">{humanGate.nodeLabel}</div>
                <p className="mt-1 max-h-24 overflow-y-auto whitespace-pre-wrap break-words text-[12px] leading-relaxed text-amber-900/90">{humanGate.prompt}</p>
              </div>
            </div>
            <div className="flex shrink-0 gap-2">
              <button type="button" disabled={sending} onClick={() => void handleHumanGate('reject')}
                className="rounded-lg border border-amber-300/90 bg-white px-3 py-1.5 text-xs font-medium text-amber-900 hover:bg-amber-100/70 transition-colors cursor-pointer disabled:opacity-50">{t('chat.humanGate.reject')}</button>
              <button type="button" disabled={sending} onClick={() => void handleHumanGate('approve')}
                className="rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-medium text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.15),0_1px_2px_rgba(4,120,87,0.25)] hover:bg-emerald-800 transition-colors cursor-pointer disabled:opacity-50">{t('chat.humanGate.approve')}</button>
            </div>
          </div>
        )}
        {showDirectHint && (
          <div role="status" className="anim-rise-in max-w-3xl mx-auto mb-2.5 flex items-center gap-3 rounded-2xl border border-sky-200/80 bg-sky-50 px-3.5 py-2.5">
            <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-white text-sky-600 ring-1 ring-sky-200/80">
              <MessageCircle className="h-3.5 w-3.5" />
            </span>
            <div className="min-w-0 flex-1">
              <div className="text-xs font-semibold text-sky-950">{t('chat.directHint.title')}</div>
              <p className="mt-0.5 text-[11.5px] leading-relaxed text-sky-900/80">{t('chat.directHint.body')}</p>
            </div>
            <button
              type="button"
              onClick={() => void updateSession(session.id, { conversationMode: 'council' }).catch(() => {})}
              className="btn-secondary shrink-0 rounded-lg px-2.5 py-1.5 text-[11.5px] font-medium cursor-pointer"
            >
              {t('chat.directHint.backToCouncil')}
            </button>
            <button
              type="button"
              onClick={() => setDirectHintDismissed(true)}
              aria-label={t('common.dismiss')}
              className="shrink-0 rounded-md p-1 text-sky-700/70 transition-colors hover:bg-sky-100 hover:text-sky-900 cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
        <div data-tour="composer" className="relative max-w-3xl mx-auto composer-dock rounded-2xl">
          {mentionOpen && (
            <div
              role="listbox"
              aria-label={t(group ? 'chat.group.mentionTitle' : 'chat.mention.title')}
              className="anim-pop-in surface-float absolute bottom-full left-3 z-30 mb-2 max-h-72 w-72 overflow-y-auto rounded-2xl p-1.5"
            >
              <div className="px-2 pb-1 pt-0.5 text-[10.5px] font-medium text-zinc-400">{t(group ? 'chat.group.mentionTitle' : 'chat.mention.title')}</div>
              {mentionCandidates.map((option, idx) => (
                <button
                  key={option.id}
                  type="button"
                  role="option"
                  aria-selected={idx === mentionIndex}
                  onMouseDown={(e) => e.preventDefault()}
                  onMouseEnter={() => setMentionIndex(idx)}
                  onClick={() => pickMention(option)}
                  className={`flex w-full items-center gap-2.5 rounded-xl px-2 py-1.5 text-left transition-colors cursor-pointer ${
                    idx === mentionIndex ? 'bg-zinc-100/80' : ''
                  }`}
                >
                  {option.member ? <MemberAvatar avatar={option.member.avatar} harnessId={option.member.harnessId} size="xs" />
                    : <UsersRound className="h-5 w-5 shrink-0 p-0.5 text-zinc-500" />}
                  <span className="min-w-0 flex-1 truncate text-[12.5px] font-medium text-zinc-900">{option.name}</span>
                  {group && option.member && (
                    <span className="max-w-28 shrink-0 truncate text-[11px] text-zinc-500">{option.member.role}</span>
                  )}
                  {option.id === session.moderatorId && (
                    <span className="shrink-0 rounded-md bg-amber-50 px-1.5 py-0.5 text-[10px] font-medium text-amber-700 ring-1 ring-amber-200/70">
                      {t(group ? 'chat.group.lead' : 'chat.mention.moderator')}
                    </span>
                  )}
                </button>
              ))}
            </div>
          )}
          {showCriteria && (
            <div className="px-4 py-3 rounded-t-[15px] border-b border-zinc-200/65 bg-[var(--bg-inspector)] space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="inline-flex items-center gap-1.5 text-[11.5px] font-medium text-zinc-700">
                  <Target className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
                  <span>{t('chat.criteria.title')}</span>
                  <span className="text-[10.5px] font-normal text-zinc-400">{t('chat.criteria.optional')}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setShowCriteria(false)}
                  title={t('chat.criteria.collapse')}
                  className="p-0.5 rounded-md text-zinc-400 hover:text-zinc-700 hover:bg-zinc-200/60 transition-colors cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              <textarea
                rows={3}
                value={criteriaDraft}
                onChange={(e) => {
                  setCriteriaDraft(e.target.value);
                  e.target.style.height = 'auto';
                  e.target.style.height = `${Math.min(Math.max(e.target.scrollHeight, 72), 180)}px`;
                }}
                onBlur={() => {
                  if (criteriaDraft !== session.acceptanceCriteria) {
                    void updateSession(session.id, { acceptanceCriteria: criteriaDraft });
                  }
                }}
                placeholder={t('chat.criteria.placeholder')}
                className="w-full resize-none rounded-xl bg-white border border-zinc-200/80 px-3 py-2 text-xs leading-relaxed text-zinc-800 placeholder:text-zinc-400 focus:outline-none focus:border-zinc-400"
              />
            </div>
          )}

          {(pendingAttachments.length > 0 || stagingFiles) && (
            <div
              className={`px-3.5 py-2.5 flex flex-wrap items-center gap-2 border-b border-zinc-100 bg-[var(--bg-inspector)] ${
                showCriteria ? '' : 'rounded-t-[15px]'
              }`}
            >
              {pendingAttachments.map((att) => (
                <AttachmentCard
                  key={att.id}
                  att={att}
                  removable
                  onPreviewImage={setLightboxImage}
                  onRemove={() =>
                    setPendingAttachments((prev) => prev.filter((item) => item.id !== att.id))
                  }
                />
              ))}
              {stagingFiles && (
                <span className="text-[11px] text-zinc-400 animate-pulse px-1">
                  {t('chat.attachments.staging')}
                </span>
              )}
            </div>
          )}

          {draft.length > 0 && (
            <div className="max-h-24 overflow-y-auto px-4 pt-3 pb-0.5">
              <ReferenceTags items={draft} remove={index => setDraft(list => list.filter((_, i) => i !== index))} />
            </div>
          )}
          <textarea
            ref={textareaRef}
            rows={session.messages.length === 0 ? 3 : 2}
            value={input}
            onChange={(e) => {
              setInput(e.target.value);
              trackMention(e.target.value, e.target.selectionStart);
              e.target.style.height = 'auto';
              e.target.style.height = `${Math.min(e.target.scrollHeight, 180)}px`;
            }}
            onSelect={(e) => trackMention(e.currentTarget.value, e.currentTarget.selectionStart)}
            onBlur={() => setMention(null)}
            onKeyDown={handleKeyDown}
            onPaste={handlePaste}
            placeholder={
              group ? t(isRunning ? 'chat.group.placeholder.running' : 'chat.group.placeholder.idle')
              : session.phase === 'idle'
                ? t(isCode ? 'chat.code.placeholder.idle' : 'chat.placeholder.idle')
                : directMode
                  ? t('chat.placeholder.direct')
                : isTerminal
                  ? t(isCode ? 'chat.code.placeholder.terminal' : 'chat.placeholder.terminal')
                  : session.phase === 'paused'
                    ? humanGate ? t('chat.placeholder.humanGate') : t('chat.placeholder.paused')
                    : t('chat.placeholder.running')
            }
            className="w-full resize-none bg-transparent px-4 pt-3.5 pb-2 text-[13.5px] leading-relaxed text-zinc-900 placeholder:text-zinc-400 focus:outline-none"
          />

          {/* Toolbar adapts to the composer's own width (container queries), not the window's:
              ≤46rem chip labels collapse to icons, ≤29rem the send button collapses to an icon too. */}
          <div className="@container">
          <div className="px-3 pb-2.5 pt-1 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 min-w-0">
              {!demo && <button
                type="button"
                onClick={() => void handlePickFiles()}
                disabled={stagingFiles}
                title={t('chat.addAttachment')}
                className="chip h-7 w-7 inline-flex items-center justify-center rounded-lg disabled:opacity-40 cursor-pointer shrink-0"
              >
                <Paperclip className="w-3.5 h-3.5" />
              </button>}

              {!demo && <button
                type="button"
                onClick={() => void handlePickWorkspace()}
                title={session.workspaceDir || t('chat.chooseWorkspace')}
                aria-label={t('chat.workspace', { name: workspaceName })}
                className="chip h-7 inline-flex items-center justify-center gap-1.5 px-2.5 @max-[46rem]:w-7 @max-[46rem]:px-0 rounded-lg text-[11.5px] font-medium cursor-pointer min-w-0 shrink-0"
              >
                <FolderOpen className="w-3.5 h-3.5 shrink-0 text-zinc-400" />
                <span className="max-w-[160px] truncate @max-[46rem]:hidden">
                  {workspaceName}
                </span>
              </button>}

              <button
                type="button"
                onClick={() => void handleCycleRounds()}
                title={t(group ? 'chat.group.relayTitle' : usesGraph ? 'chat.limit.toggleGraph' : 'chat.limit.toggleRounds')}
                className="chip h-7 inline-flex items-center gap-1.5 px-2.5 rounded-lg text-[11.5px] font-medium tabular-nums cursor-pointer shrink-0"
              >
                <Repeat className="w-3.5 h-3.5 shrink-0 text-zinc-400" />
                <span className="@max-[46rem]:hidden">{t(group ? 'chat.group.relay' : usesGraph ? 'chat.limit.graph' : 'chat.limit.rounds', { count: session.maxRounds })}</span>
                <span className="hidden @max-[46rem]:inline">{t(group ? 'chat.group.relayShort' : usesGraph ? 'chat.limit.graphShort' : 'chat.limit.roundsShort', { count: session.maxRounds })}</span>
              </button>

              {!group && <button
                type="button"
                onClick={() => setShowCriteria((v) => !v)}
                title={t('chat.criteria.short')}
                aria-pressed={showCriteria}
                className={`chip h-7 inline-flex items-center justify-center gap-1.5 px-2.5 @max-[46rem]:w-7 @max-[46rem]:px-0 rounded-lg text-[11.5px] font-medium cursor-pointer shrink-0 ${
                  showCriteria ? 'chip-active' : ''
                }`}
              >
                <Target className={`w-3.5 h-3.5 shrink-0 ${showCriteria ? 'text-white/80' : 'text-zinc-400'}`} />
                <span className="@max-[46rem]:hidden">{t('chat.criteria.short')}</span>
              </button>}
              {!group && <WorkflowPresetPicker session={session} disabled={isRunning || isDirectReply} directAvailable={isTerminal} />}
            </div>

            <div className="ml-auto flex items-center gap-2 shrink-0">
              {session.phase === 'idle' && !rosterReady && (
                <span
                  title={t(group ? 'chat.group.needMembers.title' : 'chat.needMembers.title')}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-full bg-amber-50/90 border border-amber-200/80 text-[11px] font-medium text-amber-800 whitespace-nowrap"
                >
                  <Sparkles className="w-3 h-3 shrink-0" />
                  {t(group ? 'chat.group.needMembers' : 'chat.needMembers')}
                </span>
              )}
              {session.phase === 'idle' && rosterReady && blockedByApi && unconfiguredCustomApi && (
                <span
                  title={t('chat.customApiIncomplete.title', { name: unconfiguredCustomApi.displayName })}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-full bg-amber-50/90 border border-amber-200/80 text-[11px] font-medium text-amber-800 whitespace-nowrap"
                >
                  <Sparkles className="w-3 h-3 shrink-0" />
                  {t('chat.customApiIncomplete')}
                </span>
              )}
              {groupTargets.length > 0 && (
                <span
                  title={t('chat.group.targetTitle', { names: targetNames })}
                  className="inline-flex max-w-60 items-center gap-1.5 rounded-full border border-sky-200/80 bg-sky-50/80 py-0.5 pl-0.5 pr-2 text-[11px] font-medium text-sky-800 whitespace-nowrap"
                >
                  <span className="flex shrink-0 -space-x-1.5">
                    {groupTargets.slice(0, 3).map((m) => <MemberAvatar key={m.id} avatar={m.avatar} harnessId={m.harnessId} size="xs" />)}
                  </span>
                  <span className="truncate @max-[29rem]:hidden">{t('chat.group.target', { names: targetNames })}</span>
                </span>
              )}
              {directTarget && (
                <span
                  title={t('chat.direct.targetTitle', { name: directTarget.displayName })}
                  className="inline-flex max-w-44 items-center gap-1.5 rounded-full border border-sky-200/80 bg-sky-50/80 py-0.5 pl-0.5 pr-2 text-[11px] font-medium text-sky-800 whitespace-nowrap"
                >
                  <MemberAvatar avatar={directTarget.avatar} harnessId={directTarget.harnessId} size="xs" />
                  <span className="truncate @max-[29rem]:hidden">{t('chat.direct.target', { name: directTarget.displayName })}</span>
                </span>
              )}
              <button
                type="button"
                data-tour="send"
                onClick={() => void handleSend()}
                disabled={
                  (!input.trim() && !draft.length && pendingAttachments.length === 0) ||
                  isDirectReply ||
                  sending ||
                  stagingFiles ||
                  (group ? !rosterReady : session.phase === 'idle' && (!rosterReady || blockedByApi))
                }
                title={sending ? t('chat.sending') : sendLabel}
                aria-label={sending ? t('chat.sending') : sendLabel}
                className={`btn-primary inline-flex items-center gap-1.5 px-3.5 py-1.5 ${toolbarHintShown ? '@max-[29rem]:px-2' : ''} rounded-xl text-xs font-medium cursor-pointer disabled:cursor-not-allowed`}
              >
                {/* Only the narrowest toolbar with a hint pill needs the send label folded away */}
                <span className={toolbarHintShown ? '@max-[29rem]:hidden' : undefined}>{sending ? t('chat.sending') : sendLabel}</span>
                <ArrowUp className="w-3.5 h-3.5 stroke-[2.2]" />
              </button>
            </div>
          </div>
          </div>
          <WinterScene snowman={!humanGate && !showDirectHint && !touring} />
        </div>
      </div>

      {/* Unsupported File Alert Modal */}
      {unsupportedFiles.length > 0 && (
        <div
          className="anim-fade-in fixed inset-0 z-50 bg-zinc-950/30 backdrop-blur-[2px] flex items-center justify-center p-6"
          onClick={() => setUnsupportedFiles([])}
        >
          <div
            className="anim-pop-in w-full max-w-sm rounded-2xl surface-float p-5 space-y-3.5"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-xl bg-rose-50 border border-rose-200/80 text-rose-600 flex items-center justify-center shrink-0">
                <AlertCircle className="w-4 h-4" />
              </div>
              <div className="min-w-0 flex-1">
                <h3 className="text-sm font-semibold text-zinc-950">{t('chat.unsupported.title')}</h3>
                <p className="text-xs text-zinc-500 mt-0.5 leading-relaxed">
                  {t('chat.unsupported.body')}
                </p>
              </div>
            </div>

            <div className="rounded-xl bg-rose-50/60 border border-rose-200/70 px-3 py-2 max-h-36 overflow-y-auto space-y-1">
              {unsupportedFiles.map((name, idx) => (
                <div key={`${name}-${idx}`} className="text-xs font-mono text-rose-800 truncate">
                  • {name}
                </div>
              ))}
            </div>

            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setUnsupportedFiles([])}
                className="btn-primary px-4 py-1.5 rounded-xl text-xs font-medium cursor-pointer"
              >
                {t('common.gotIt')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Image Preview Lightbox */}
      {lightboxImage?.previewDataUrl && (
        <div
          className="anim-fade-in fixed inset-0 z-50 bg-zinc-950/75 backdrop-blur-xs flex items-center justify-center p-8"
          onClick={() => setLightboxImage(null)}
        >
          <div
            className="anim-pop-in relative max-w-[85vw] max-h-[85vh] flex flex-col items-center gap-3"
            onClick={(e) => e.stopPropagation()}
          >
            <img
              src={lightboxImage.previewDataUrl}
              alt={lightboxImage.name}
              className="max-w-full max-h-[78vh] rounded-2xl shadow-2xl border border-white/15 object-contain bg-zinc-900"
            />
            <div className="flex items-center gap-3 text-xs text-zinc-200 bg-zinc-900/90 border border-white/10 backdrop-blur-md px-3.5 py-1.5 rounded-full">
              <span className="truncate max-w-[360px]">{lightboxImage.name}</span>
              <span className="kbd-meta text-zinc-400">{formatFileSize(lightboxImage.size)}</span>
              <button
                type="button"
                onClick={() => setLightboxImage(null)}
                className="p-0.5 rounded-full hover:bg-white/15 transition-colors cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
