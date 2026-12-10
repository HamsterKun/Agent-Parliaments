import { CONTROL_BLOCK_FENCE, FLOOR_BLOCK_FENCE, VOTE_BLOCK_FENCE } from '../../shared/protocol';
import type { ChatAttachment, MemberConfig, ParliamentMessage, ParliamentSession } from '../../shared/types';
import type { ApprovalRule, WorkflowNode, WorkflowNodeConfig } from '../../shared/workflow';

type Task = 'blind_draft' | 'critique' | 'moderate' | 'vote' | 'finalize' | 'round_robin' | 'red_team' | 'blue_team' | 'custom_stage'
  | 'free_discussion' | 'advance_vote' | 'direct_reply';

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
    'Think for yourself: bring your own perspective instead of the most predictable answer, and do not simply echo other members.',
    'Unless the current task asks for a protocol block, no format is required. Choose the structure and length that suit the topic.',
    'Protocol blocks are read and hidden by the app. Never mention or introduce them, or their field names, in your prose.',
    member.sandbox === 'read-only' ? 'Keep the workspace read-only. Propose changes in your response.' : '',
    member.customInstructions,
  ].filter(Boolean).join('\n');
}

// Divergent stages (drafts, critique, round robin) leave the form to the agent: a fixed template flattens
// every member into the same answer. Only the convergent stages (moderation, votes) need a protocol.
const BLIND_DRAFT_TASK = 'Give your own independent answer; you cannot see the other members yet, so work from your own angle. '
  + 'You may take a bold position, reframe the question, or propose unconventional ideas when they serve the topic. '
  + 'No structure is required: use whatever form and length fit the question, and cover steps, trade-offs or validation only where they genuinely help.';

const FREE_FORM = 'No fixed format is required; be specific where it matters.';

export function blindDraftPrompt(session: ParliamentSession): string {
  return `${brief(session, 'blind_draft')}\n\n${BLIND_DRAFT_TASK}`;
}

export function critiquePrompt(session: ParliamentSession, focus?: string): string {
  return [brief(session, 'critique'), candidate(session),
    `Respond in your own way: point out what is wrong or missing, say what works and should stay, or argue for a different direction if you think the current one is off. New ideas the others have not considered are welcome. ${FREE_FORM}${focus ? ` Focus: ${focus}` : ''}`,
  ].join('\n\n');
}

const CONTROL_FORMAT = `End with one fenced \`${CONTROL_BLOCK_FENCE}\` block containing a JSON object. Use \`action\` and a nonempty \`summary\`. Optional fields are \`deliverableMarkdown\` (the complete candidate, JSON-escaped), \`nextSpeakers\` (an array of {"memberId":"...","focusPrompt":"..."}), \`questionForUser\`, and \`finalReason\`. The app reads and hides this block, so do not mention it or its field names in your prose.`;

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
    'You may explain your review in prose first. End your reply with this block, with verdict set to one of approve, request_changes or abstain. The app reads and hides it, so do not mention or introduce it:',
    `\`\`\`${VOTE_BLOCK_FENCE}\n{"verdict":"approve|request_changes|abstain","summary":"your explanation","blockingObjections":["specific blockers, if any"]}\n\`\`\``,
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
    `Build on, extend or push back on the earlier speakers. Add a perspective, idea or decision that has not been covered yet instead of repeating what was said. ${FREE_FORM}`,
    customPrompt].filter(Boolean).join('\n\n');
}

export function peerCritiqueStagePrompt(session: ParliamentSession, last: ParliamentMessage[], config: WorkflowNodeConfig): string {
  return [brief(session, 'critique'),
    config.critiqueTarget !== 'last_stage' ? candidate(session) : '',
    config.critiqueTarget !== 'deliverable' ? stageMessages('Previous workflow stage', last) : '',
    config.strictness === 'strict'
      ? `Challenge unsupported claims and identify concrete failure cases, blockers, and mandatory revisions. If you think the whole direction is wrong, say so and say what you would do instead. ${FREE_FORM}`
      : `Suggest improvements, alternatives or fresh ideas, including ones that depart from the current direction, and note their trade-offs where it matters. ${FREE_FORM}`,
    config.promptTemplate].filter(Boolean).join('\n\n');
}

export function debateRedPrompt(session: ParliamentSession, last: ParliamentMessage[], prior: ParliamentMessage[], customPrompt?: string): string {
  return [brief(session, 'red_team'), candidate(session), stageMessages('Previous workflow stage', last),
    stageMessages('Earlier debate exchanges', prior),
    'You are on the red team. Find the strongest counterexamples, failure modes, and unmet acceptance criteria. Unconventional angles of attack are welcome.',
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

export interface OpenFloorState {
  /** The content under discussion: the deliverable, or the previous stage's output when there is none yet */
  input: string;
  memo: string;
  /** What has been said on this floor so far (passes excluded) */
  speeches: ParliamentMessage[];
  pass: number;
  maxPasses: number;
}

export function freeDiscussionPrompt(session: ParliamentSession, floor: OpenFloorState, customPrompt?: string): string {
  return [brief(session, 'free_discussion'),
    `# Input under discussion\n${floor.input.trim() || '(empty)'}`,
    `# Shared memo\n${floor.memo.trim() || '(empty)'}`,
    stageMessages('Said on this open floor so far', floor.speeches),
    [
      `This is an open floor (pass ${floor.pass} of at most ${floor.maxPasses}). Members take turns; the floor closes once a full pass goes by with nobody speaking.`,
      'First decide whether you have something genuinely worth adding right now: a new idea, an objection, a correction, a question. If not, pass. Passing is normal and expected once the discussion has run its course; do not speak just to agree or repeat.',
      'If you speak, say whatever you think is worth saying, in any form and length. You may also rewrite the input under discussion, or the shared memo, by giving its complete new text.',
      'Only the input and the memo leave this floor: later stages never see this conversation. So keep the memo current with what matters: conclusions, open disagreements, decisions, open questions. Write it for a reader who was not here.',
    ].join(' '),
    customPrompt,
    `End your reply with this block. The app reads and hides it, so do not mention or introduce it. To pass, reply with only \`{"speak": false}\` inside it. Include "input" and/or "memo" only when you change them, each with the complete new text:\n\`\`\`${FLOOR_BLOCK_FENCE}\n{"speak": true, "input": "complete revised input (optional)", "memo": "complete updated memo (optional)"}\n\`\`\``,
  ].filter(Boolean).join('\n\n');
}

export function advanceVotePrompt(session: ParliamentSession, last: ParliamentMessage[], rule: ApprovalRule): string {
  return [brief(session, 'advance_vote'), candidate(session), stageMessages('Previous workflow stage', last),
    'Decide whether the material above is complete enough for the workflow to move on, or whether it needs another round of work first. This is not the final sign-off: judge readiness for the next step, not perfection.',
    'Vote approve to move on, or request_changes to refine it again. If you ask for another round, list in blockingObjections what is still missing or wrong, so the next round knows what to work on.',
    `The workflow aggregates votes using the ${rule} rule.`,
    'You may explain your view in prose first. End your reply with this block, with verdict set to one of approve, request_changes or abstain. The app reads and hides it, so do not mention or introduce it:',
    `\`\`\`${VOTE_BLOCK_FENCE}\n{"verdict":"approve|request_changes|abstain","summary":"your explanation","blockingObjections":["what is still missing, if any"]}\n\`\`\``,
  ].join('\n\n');
}

/** How many recent chat messages a direct reply sees */
export const DIRECT_REPLY_HISTORY = 16;

export function directReplyPrompt(session: ParliamentSession, member: MemberConfig, recent: ParliamentMessage[]): string {
  return [brief(session, 'direct_reply'), candidate(session), stageMessages('Recent conversation (oldest first)', recent),
    [
      `The council workflow is not running right now: the user is talking to you directly, ${member.isModerator ? 'as the moderator' : 'having picked you by name'}.`,
      "Answer the user's latest message yourself, in your own voice. Reply the way a knowledgeable colleague would in chat: to the point, no longer than the question needs.",
      'Use the deliverable and the conversation above as context. You cannot change the deliverable from here; if the question calls for reworking it, say what you would change, and the user can run the council again.',
      'No protocol blocks are needed.',
    ].join(' '),
  ].join('\n\n');
}
