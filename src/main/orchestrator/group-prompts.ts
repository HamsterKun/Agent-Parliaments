import path from 'node:path';
import { canEditWorkspace } from '../../shared/code-seats';
import { ownFolderOf } from '../../shared/group';
import type { ChatAttachment, GroupCall, MemberConfig, ParliamentMessage, ParliamentSession } from '../../shared/types';
import { formatAttachmentsSection, systemInstructions } from './prompts';

/** How much of the chat one prompt carries, newest messages first; and how much of any single message */
const HISTORY_CHARS = 60_000;
const MESSAGE_CHARS = 12_000;

function clip(text: string): string {
  if (text.length <= MESSAGE_CHARS) return text;
  const half = Math.floor(MESSAGE_CHARS / 2);
  return `${text.slice(0, half)}\n\n[... ${text.length - half * 2} characters left out ...]\n\n${text.slice(-half)}`;
}

function sayer(message: ParliamentMessage, reader: MemberConfig): string {
  if (message.senderType === 'user') return 'User';
  return `@${message.senderName}${message.role ? ` (${message.role})` : ''}${message.memberId === reader.id ? ', you' : ''}`;
}

function entry(message: ParliamentMessage, reader: MemberConfig): string {
  const quotes = (message.references ?? []).map(({ source, text }) => `[Quoting ${source}]\n> ${text.replaceAll('\n', '\n> ')}`);
  const files = message.attachments?.length ? `[Attached: ${message.attachments.map(att => att.name).join(', ')}]` : '';
  const failed = message.error ? `[This reply was cut short: ${message.error.split('\n')[0].slice(0, 300)}]` : '';
  const body = [...quotes, clip(message.content.trim()), files, failed].filter(Boolean).join('\n\n');
  return `<message from="${sayer(message, reader).replaceAll('"', "'")}">\n${body}\n</message>`;
}

function roster(session: ParliamentSession, reader: MemberConfig, spent?: Set<string>): string {
  return session.members.map(member => {
    const folder = ownFolderOf(member);
    const notes = [
      member.harnessId === 'custom-api' ? 'chat only, no file access'
        : folder ? `works in a folder of its own: ${folder}/` : canEditWorkspace(member) ? 'can edit files' : 'read-only',
      ...(member.id === reader.id ? ['you'] : []),
      ...(member.id === session.moderatorId ? ['lead'] : []),
      ...(spent?.has(member.id) ? ['out of quota: cannot answer for now, do not call'] : []),
    ];
    const duties = member.customInstructions?.trim().replace(/\s+/g, ' ');
    return `- @${member.displayName} — ${member.role} (${notes.join(', ')})${duties ? `. ${duties.length > 200 ? `${duties.slice(0, 200)}…` : duties}` : ''}`;
  }).join('\n');
}

function reason(session: ParliamentSession, member: MemberConfig, call: GroupCall): string {
  if (call.by) {
    const caller = session.members.find(candidate => candidate.id === call.by)?.displayName ?? 'A former member';
    return `@${caller} called you. Answer what they asked of you.`;
  }
  return call.unaddressed
    ? 'The user called nobody by name, and you are the lead, so the message comes to you first. Answer it yourself, or @ the member whose job it is.'
    : 'The user called you.';
}

export interface GroupPrompt {
  prompt: string;
  attachments: ChatAttachment[];
  /** What the member has read once this prompt has been given */
  read?: ReadMark;
}

/** How far a member has read. Members speak at the same time, so a message before `upTo` may have been unfinished. */
export interface ReadMark {
  upTo: string;
  unread?: string[];
}

/**
 * One turn in a group chat. A member whose conversation is still open is only given what was posted since their last
 * turn (`since`); anyone else gets the recent chat. The member list always comes along, since people join, leave and
 * change position at any time.
 *
 * `changed`: the member carries on in a conversation that began under other settings (another position, model, file
 * access...). Most CLIs only take standing instructions when a conversation begins, so the new ones go in the prompt.
 */
export function groupPrompt(session: ParliamentSession, member: MemberConfig, call: GroupCall, { since, changed, spent }: {
  since?: ReadMark;
  changed?: boolean;
  /** Members whose engine has nothing left */
  spent?: Set<string>;
} = {}): GroupPrompt {
  const from = since ? session.messages.findIndex(message => message.id === since.upTo) : -1;
  const catchingUp = from >= 0;
  const unread = new Set(catchingUp ? since?.unread : []);
  const posted = session.messages.filter((message, index) => (index > from || unread.has(message.id))
    && message.senderType !== 'system' && !message.streaming
    && (message.content.trim() || message.attachments?.length || message.error)
    // Their own words are already in their conversation, except those said while they were on another engine
    && !(catchingUp && message.memberId === member.id && message.harnessId === member.harnessId));

  const shown: string[] = [];
  let used = 0;
  for (let index = posted.length - 1; index >= 0; index--) {
    const text = entry(posted[index], member);
    if (shown.length && used + text.length > HISTORY_CHARS) break;
    shown.unshift(text);
    used += text.length;
  }
  const omitted = posted.length - shown.length;
  const attachments = posted.slice(omitted).flatMap(message => message.attachments ?? []);
  const unfinished = session.messages.filter(message => message.streaming);
  const busy = new Set([...unfinished, ...(session.groupQueue ?? [])].map(({ memberId }) => memberId));
  const others = session.members.filter(candidate => busy.has(candidate.id) && candidate.id !== member.id);
  const last = session.messages.at(-1);
  const folder = ownFolderOf(member);

  return {
    prompt: [
      changed ? `# Your settings have changed\nFrom now on the following replaces your earlier instructions.\n${systemInstructions(member, 'group')}` : '',
      `# Group\n${session.title}\nShared folder: ${session.workspaceDir}${folder ? `\nYour own folder and working directory: ${path.join(session.workspaceDir, folder)}` : ''}`,
      `# Members\n${roster(session, member, spent)}`,
      [
        catchingUp ? '# New since your last message' : '# The chat so far',
        omitted ? `(${omitted} earlier message(s) left out)` : '',
        shown.join('\n\n') || '(nothing new)',
      ].filter(Boolean).join('\n'),
      formatAttachmentsSection(attachments),
      [
        `# Your turn, ${member.displayName}`,
        reason(session, member, call),
        others.length ? `Also called, and working at the same time as you or after you: ${others.map(other => `@${other.displayName}`).join(', ')}. What they have not posted yet you will see on your next turn. No need to call them again.` : '',
      ].filter(Boolean).join('\n'),
    ].filter(Boolean).join('\n\n'),
    attachments,
    read: last && { upTo: last.id, ...(unfinished.length ? { unread: unfinished.map(message => message.id) } : {}) },
  };
}
