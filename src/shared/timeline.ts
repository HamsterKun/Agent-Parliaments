import { stripProtocolBlocks } from './protocol-text';
import type { ParliamentMessage, ParliamentPhase } from './types';

/** One stop on the chat timeline: a user message, one workflow module's stretch of messages, or a direct reply */
export interface TimelineSegment {
  /** The first message of the stretch, used as the jump target */
  messageId: string;
  kind: 'user' | 'stage' | 'direct';
  /** The workflow module's label, when the messages came from a graph node */
  label?: string;
  phase: ParliamentPhase;
  round: number;
  /** Speakers in order of first appearance */
  senders: string[];
  preview: string;
  at: number;
  count: number;
}

const PREVIEW_LENGTH = 160;

/** Plain one-line text for a hover preview: protocol blocks, Markdown markers and extra whitespace removed */
/** The timeline is rebuilt while a reply streams; finished messages keep their object identity, so their preview is reused. */
const previewCache = new WeakMap<ParliamentMessage, string>();

export function cachedPreview(message: ParliamentMessage): string {
  let preview = previewCache.get(message);
  if (preview === undefined) {
    preview = previewText(message.content);
    previewCache.set(message, preview);
  }
  return preview;
}

export function previewText(content: string): string {
  const text = stripProtocolBlocks(content)
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^\s{0,3}(?:#{1,6}|>|[-*+]|\d+[.)])\s+/gm, '')
    .replace(/[*_`~|]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return text.length > PREVIEW_LENGTH ? `${text.slice(0, PREVIEW_LENGTH).trimEnd()}…` : text;
}

/**
 * Splits a chat into timeline stops. Consecutive agent and system messages of the same workflow module
 * (node and round) form one stop, so the timeline follows the workflow; each user message and each direct
 * reply is a stop of its own.
 */
export function buildTimeline(messages: ParliamentMessage[]): TimelineSegment[] {
  const segments: TimelineSegment[] = [];
  let stageKey: string | undefined;

  for (const message of messages) {
    const preview = message.floor?.kind === 'pass' ? '' : cachedPreview(message);
    const sender = message.senderType === 'agent' ? message.senderName : undefined;

    if (message.senderType === 'user' || message.phase === 'direct_reply' || (message.phase === 'group_chat' && sender)) {
      stageKey = undefined;
      const kind = message.senderType === 'user' ? 'user' : 'direct';
      segments.push({
        messageId: message.id, kind, phase: message.phase, round: message.round, senders: sender ? [sender] : [],
        preview: preview || (message.attachments ?? []).map(att => att.name).join(', '), at: message.createdAt, count: 1,
      });
      continue;
    }

    const key = `${message.nodeId ?? message.phase}|${message.round}`;
    const last = segments.at(-1);
    if (last?.kind === 'stage' && key === stageKey) {
      last.count++;
      if (sender && !last.senders.includes(sender)) last.senders.push(sender);
      if (!last.preview && preview) last.preview = preview;
      continue;
    }
    stageKey = key;
    segments.push({
      messageId: message.id, kind: 'stage', label: message.nodeLabel, phase: message.phase, round: message.round,
      senders: sender ? [sender] : [], preview, at: message.createdAt, count: 1,
    });
  }
  return segments;
}
