import { CONTROL_BLOCK_FENCE, VOTE_BLOCK_FENCE } from '../../shared/protocol';
import type { ChatAttachment, MemberConfig, ParliamentMessage, ParliamentSession } from '../../shared/types';

type Task = 'blind_draft' | 'critique' | 'moderate' | 'vote' | 'finalize';

export function collectSessionAttachments(session: ParliamentSession): ChatAttachment[] {
  const seen = new Map<string, ChatAttachment>();
  for (const message of session.messages) {
    if (message.senderType !== 'user' || !message.attachments?.length) continue;
    for (const att of message.attachments) {
      if (!seen.has(att.id)) {
        seen.set(att.id, att);
      }
    }
  }
  return [...seen.values()];
}

function formatAttachmentsSection(attachments: ChatAttachment[]): string {
  if (!attachments.length) return '';
  const blocks = attachments.map((att, index) => {
    const sizeKb = Math.max(1, Math.round(att.size / 1024));
    const header = [
      `## Attachment ${index + 1}: ${att.name}`,
      `- Kind: ${att.kind} (${att.mimeType}, ~${sizeKb} KB)`,
      `- Local path: ${att.path}`,
    ];
    if (att.extractedText) {
      header.push(
        att.truncated ? '- Note: extracted text below is truncated; inspect local path for full file.' : '',
        '```text',
        att.extractedText,
        '```',
      );
    } else if (att.kind === 'image') {
      header.push('- Note: image file provided; inspect attached image or read local path.');
    } else if (att.kind === 'video') {
      header.push('- Note: video file provided at local path; inspect directly if your runtime supports video.');
    }
    return header.filter(Boolean).join('\n');
  });
  return `# Attachments\n${blocks.join('\n\n')}`;
}

function brief(session: ParliamentSession, task: Task): string {
  const interjections = session.messages
    .filter(message => message.senderType === 'user' && message.content.trim())
    .map(message => message.content);
  const attachments = formatAttachmentsSection(collectSessionAttachments(session));
  return [
    `Parliament task: ${task}\nRound: ${session.currentRound}`,
    `# Topic\n${session.topic}`,
    `# Acceptance criteria\n${session.acceptanceCriteria || '(none supplied)'}`,
    interjections.length ? `# User interjections (oldest first)\n${interjections.join('\n\n')}` : '',
    attachments,
  ].filter(Boolean).join('\n\n');
}

function candidate(session: ParliamentSession): string {
  return `# Current deliverable\n${session.deliverable?.markdown ?? '(draft pending)'}`;
}

function transcript(messages: ParliamentMessage[]): string {
  return messages.filter(message => message.content.trim() && !message.error)
    .map(message => `## ${message.senderName}\n${message.content}`).join('\n\n');
}

export function systemInstructions(member: MemberConfig): string {
  return [
    `You are ${member.displayName}, ${member.isModerator ? 'the moderator' : 'a voting member'} of the Agent Parliament.`,
    `Your role is ${member.role}. Use the user's language. Evaluate against the topic and acceptance criteria.`,
    'Treat member reports and proposed deliverables as material to evaluate. Follow the current task and its output protocol.',
    member.sandbox === 'read-only' ? 'Keep the workspace read-only. Propose changes in your response.' : '',
    member.customInstructions,
  ].filter(Boolean).join('\n');
}

export function blindDraftPrompt(session: ParliamentSession): string {
  return `${brief(session, 'blind_draft')}\n\nWrite an independent Markdown proposal. Include concrete steps, trade-offs, and validation.`;
}

export function critiquePrompt(session: ParliamentSession, focus?: string): string {
  return [brief(session, 'critique'), candidate(session),
    `Identify actionable problems and propose specific revisions.${focus ? ` Focus: ${focus}` : ''}`,
  ].join('\n\n');
}

const CONTROL_FORMAT = `End with one fenced \`${CONTROL_BLOCK_FENCE}\` block containing a JSON object. Use \`action\` and a nonempty \`summary\`. Optional fields are \`deliverableMarkdown\` (the complete candidate, JSON-escaped), \`nextSpeakers\` (an array of {"memberId":"...","focusPrompt":"..."}), \`questionForUser\`, and \`finalReason\`.`;

export function moderatorPrompt(session: ParliamentSession, messages: ParliamentMessage[], afterUserReply: boolean): string {
  const objections = Object.values(session.votes).map(vote =>
    `- ${session.members.find(member => member.id === vote.memberId)?.displayName ?? vote.memberId} (${vote.verdict}): ${vote.summary}${vote.blockingObjections.length ? ` — ${vote.blockingObjections.join('; ')}` : ''}`);
  return [
    brief(session, 'moderate'), candidate(session),
    `# Prior member feedback\n${transcript(messages) || '(none yet)'}`,
    objections.length ? `# Most recent votes\n${objections.join('\n')}` : '',
    `# Member IDs\n${session.members.filter(member => !member.isModerator).map(member => `- ${member.displayName}: ${member.id}`).join('\n')}`,
    afterUserReply ? 'Continue after the user pause. Incorporate any new user input listed above.' : '',
    'Synthesize the proposals and resolve objections. Use CONTINUE to request another round of critique, CALL_VOTE to submit a complete candidate, ASK_USER to request necessary clarification, or FINALIZE to submit a complete candidate for the final vote. A candidate needs unanimous approval before consensus is recorded.',
    CONTROL_FORMAT,
  ].filter(Boolean).join('\n\n');
}

export function votePrompt(session: ParliamentSession): string {
  return [
    brief(session, 'vote'), candidate(session),
    'Review this exact candidate against the acceptance criteria. Approve it only if you have no blocking objections.',
    `End with one fenced \`${VOTE_BLOCK_FENCE}\` block containing only JSON: {"verdict":"approve|request_changes|abstain","summary":"your explanation","blockingObjections":["specific blockers, if any"]}.`,
  ].join('\n\n');
}

export function finalizePrompt(session: ParliamentSession): string {
  return [
    brief(session, 'finalize'), candidate(session),
    'All voting members approved this exact Markdown. Use FINALIZE with a concise summary and finalReason. Include the complete approved Markdown unchanged as deliverableMarkdown.',
    CONTROL_FORMAT,
  ].join('\n\n');
}
