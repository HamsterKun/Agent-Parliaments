import { CONTROL_BLOCK_FENCE, VOTE_BLOCK_FENCE } from '../../shared/protocol';
import type { ChatAttachment, MemberConfig, ParliamentMessage, ParliamentSession } from '../../shared/types';
import type { ApprovalRule, WorkflowNode, WorkflowNodeConfig } from '../../shared/workflow';

type Task = 'blind_draft' | 'critique' | 'moderate' | 'vote' | 'finalize' | 'round_robin' | 'red_team' | 'blue_team' | 'custom_stage';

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

function recentVotes(session: ParliamentSession): string {
  const objections = Object.values(session.votes).map(vote =>
    `- ${session.members.find(member => member.id === vote.memberId)?.displayName ?? vote.memberId} (${vote.verdict}): ${vote.summary}${vote.blockingObjections.length ? ` — ${vote.blockingObjections.join('; ')}` : ''}`);
  return objections.length ? `# Most recent votes\n${objections.join('\n')}` : '';
}

export function moderatorPrompt(session: ParliamentSession, messages: ParliamentMessage[], afterUserReply: boolean): string {
  return [
    brief(session, 'moderate'), candidate(session),
    `# Prior member feedback\n${transcript(messages) || '(none yet)'}`,
    recentVotes(session),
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

function stageMessages(title: string, messages: ParliamentMessage[]): string {
  return `# ${title}\n${transcript(messages) || '(none yet)'}`;
}

export function blindDraftStagePrompt(session: ParliamentSession, last: ParliamentMessage[], customPrompt?: string): string {
  return [blindDraftPrompt(session), candidate(session), stageMessages('Previous workflow stage', last), customPrompt]
    .filter(Boolean).join('\n\n');
}

export function roundRobinPrompt(session: ParliamentSession, prior: ParliamentMessage[], last: ParliamentMessage[], customPrompt?: string): string {
  return [brief(session, 'round_robin'), candidate(session), stageMessages('Previous workflow stage', last),
    stageMessages('Earlier speakers in this round', prior),
    'Build on the earlier speakers. Add concrete decisions, revisions, or checks that move the proposal forward.',
    customPrompt].filter(Boolean).join('\n\n');
}

export function peerCritiqueStagePrompt(session: ParliamentSession, last: ParliamentMessage[], config: WorkflowNodeConfig): string {
  return [brief(session, 'critique'),
    config.critiqueTarget !== 'last_stage' ? candidate(session) : '',
    config.critiqueTarget !== 'deliverable' ? stageMessages('Previous workflow stage', last) : '',
    config.strictness === 'strict'
      ? 'Challenge unsupported claims and identify concrete failure cases, blockers, and mandatory revisions.'
      : 'Identify actionable improvements and propose specific revisions with their trade-offs.',
    config.promptTemplate].filter(Boolean).join('\n\n');
}

export function debateRedPrompt(session: ParliamentSession, last: ParliamentMessage[], prior: ParliamentMessage[], customPrompt?: string): string {
  return [brief(session, 'red_team'), candidate(session), stageMessages('Previous workflow stage', last),
    stageMessages('Earlier debate exchanges', prior),
    'You are on the red team. Find the strongest counterexamples, failure modes, and unmet acceptance criteria.',
    customPrompt].filter(Boolean).join('\n\n');
}

export function debateBluePrompt(session: ParliamentSession, red: ParliamentMessage[], last: ParliamentMessage[], customPrompt?: string): string {
  return [brief(session, 'blue_team'), candidate(session), stageMessages('Previous workflow stage', last),
    stageMessages('Red-team challenges', red),
    'You are on the blue team. Answer each challenge, concede valid objections, and propose concrete revisions.',
    customPrompt].filter(Boolean).join('\n\n');
}

export function expandWorkflowPrompt(template: string | undefined, session: ParliamentSession, last: ParliamentMessage[]): string | undefined {
  const values = { topic: session.topic, criteria: session.acceptanceCriteria,
    deliverable: session.deliverable?.markdown ?? '', last_stage: transcript(last) };
  return template?.replace(/\{\{(topic|criteria|deliverable|last_stage)\}\}/g, (_, key: keyof typeof values) => values[key]);
}

export function customStagePrompt(session: ParliamentSession, last: ParliamentMessage[], node: WorkflowNode): string {
  return [brief(session, 'custom_stage'), candidate(session), stageMessages('Previous workflow stage', last),
    expandWorkflowPrompt(node.config.promptTemplate, session, last) || 'Contribute a concrete response to the current topic.',
    node.config.updateDeliverable ? `Use CONTINUE and include the updated candidate in deliverableMarkdown. ${CONTROL_FORMAT}` : '',
  ].filter(Boolean).join('\n\n');
}

export function moderatorSynthesizeStagePrompt(session: ParliamentSession, last: ParliamentMessage[], customPrompt?: string, updateDeliverable = true): string {
  return [brief(session, 'moderate'), candidate(session), stageMessages('Previous workflow stage', last),
    recentVotes(session), customPrompt,
    updateDeliverable ? `Synthesize a complete updated candidate in deliverableMarkdown. Use CONTINUE. ${CONTROL_FORMAT}`
      : 'Summarize the discussion and identify the decisions and remaining objections.',
  ].filter(Boolean).join('\n\n');
}

export function voteStagePrompt(session: ParliamentSession, candidateText: string, rule: ApprovalRule): string {
  return [votePrompt({ ...session, deliverable: session.deliverable ?? {
    version: 0, round: session.currentRound, title: session.title, markdown: candidateText, updatedBy: '', updatedAt: 0,
  } }), `The workflow aggregates votes using the ${rule} rule.`].join('\n\n');
}

export function finalizeStagePrompt(session: ParliamentSession, last: ParliamentMessage[]): string {
  return [brief(session, 'finalize'), candidate(session), stageMessages('Previous workflow stage', last),
    'Provide a concise sign-off. Use FINALIZE with a summary and optional finalReason. If you include deliverableMarkdown, provide the entire final candidate.',
    CONTROL_FORMAT].join('\n\n');
}
