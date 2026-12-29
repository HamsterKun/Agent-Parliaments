import { CONTROL_BLOCK_FENCE, FLOOR_BLOCK_FENCE, VOTE_BLOCK_FENCE } from '../../shared/protocol';
import type {
  ChatAttachment, CodeChanges, CodeCheckResult, MemberConfig, ParliamentMessage, ParliamentSession, SessionKind,
} from '../../shared/types';
import type { ApprovalRule, WorkflowNode, WorkflowNodeConfig } from '../../shared/workflow';
import { canEditWorkspace, codePartOf } from '../../shared/code-seats';
import { ownFolderOf } from '../../shared/group';

type Task = 'blind_draft' | 'critique' | 'moderate' | 'vote' | 'finalize' | 'round_robin' | 'red_team' | 'blue_team' | 'custom_stage'
  | 'free_discussion' | 'advance_vote' | 'direct_reply' | 'implement' | 'code_review';

/**
 * A code session's view of the workspace (changes since the baseline, latest checks), refreshed by the engine
 * before each step and read by every prompt of that step. Kept off the session, which is saved and sent to the UI.
 */
const codeContexts = new WeakMap<ParliamentSession, string>();

export function setCodeContext(session: ParliamentSession, context: string | undefined): void {
  if (context) codeContexts.set(session, context);
  else codeContexts.delete(session);
}

const isCode = (session: Pick<ParliamentSession, 'kind'>) => session.kind === 'code';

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

export function formatAttachmentsSection(attachments: ChatAttachment[]): string {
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

/** The closing block a convergent turn must produce */
export type ProtocolKind = 'vote' | 'control' | 'floor';

export const PROTOCOL_FENCE: Record<ProtocolKind, string> = {
  vote: VOTE_BLOCK_FENCE, control: CONTROL_BLOCK_FENCE, floor: FLOOR_BLOCK_FENCE,
};

/**
 * Said at the top of the prompt as well as at the end: in long, tool-heavy turns, or once a CLI compacts its
 * context, the closing format at the end of the prompt is what weaker models forget first.
 */
function contract(kind: ProtocolKind): string {
  return `Required output: finish this reply with one fenced \`${PROTOCOL_FENCE[kind]}\` block, in the format given at the end of this message. Without it your reply cannot be recorded, however good the rest is.`;
}

function brief(session: ParliamentSession, task: Task, protocol?: ProtocolKind): string {
  const interjections = session.messages
    .filter(message => message.senderType === 'user' && message.content.trim())
    .map(message => [
      ...(message.references ?? []).map(({ source, text }, index) =>
        `[Reference ${index + 1} from ${source} — quoted context]\n> ${text.replaceAll('\n', '\n> ')}`),
      message.content,
    ].join('\n'));
  const attachments = formatAttachmentsSection(collectSessionAttachments(session));
  return [
    `Parliament task: ${task}\nRound: ${session.currentRound}`,
    protocol ? contract(protocol) : '',
    `# Topic\n${session.topic}`,
    `# Acceptance criteria\n${session.acceptanceCriteria || '(none supplied)'}`,
    interjections.length ? `# User interjections (oldest first)\n${interjections.join('\n\n')}` : '',
    attachments,
    isCode(session) ? `# Workspace\nThe project lives in ${session.workspaceDir}. All file paths below are relative to it.` : '',
    isCode(session) ? codeContexts.get(session) ?? '' : '',
  ].filter(Boolean).join('\n\n');
}

function candidate(session: ParliamentSession): string {
  return isCode(session)
    ? `# Implementation plan (the deliverable)\n${session.deliverable?.markdown ?? '(no plan yet)'}`
    : `# Current deliverable\n${session.deliverable?.markdown ?? '(draft pending)'}`;
}

function transcript(messages: ParliamentMessage[]): string {
  return messages.filter(message => message.content.trim() && !message.error)
    .map(message => `## ${message.senderName}\n${message.content}`).join('\n\n');
}

/** What each seat does in a code session: its part follows from its seat, and its file access says how it may go about it */
function codeSeatInstructions(member: MemberConfig): string {
  if (member.isModerator) {
    return 'This is a software project. You are its architect: you read the code, plan the work, integrate the feedback and sign off the delivery. You do not edit files yourself.';
  }
  const canWrite = canEditWorkspace(member);
  if (codePartOf(member) === 'developer') {
    if (!canWrite) return 'This is a software project. You are a developer with read-only access: you cannot edit files, so give the exact changes to make in your reply.';
    return [
      'This is a software project. You are a developer: you implement the plan directly in the workspace, editing files and running builds and tests as needed.',
      'Make focused changes that follow the project\'s existing conventions. Do not commit, push, switch branches or rewrite git history: the app tracks your changes itself.',
    ].join(' ');
  }
  if (canWrite) {
    return [
      'This is a software project. You are a reviewer, not a developer: you judge the actual code changes, not descriptions of them.',
      'Base your review on the diff and the check results the app provides, open files in the workspace when the diff is not enough, and run builds and tests when that settles a question.',
      'Your write access is only for running them. Do not edit the project\'s files or fix problems yourself: report them, and the developers will fix them. Do not commit, push or switch branches.',
    ].join(' ');
  }
  return [
    'This is a software project. You are a reviewer with read-only access: you judge the actual code changes, not descriptions of them.',
    'Base your review on the diff and the check results the app provides, and open files in the workspace when the diff is not enough. Do not edit files.',
  ].join(' ');
}

/**
 * A group chat member's standing instructions. The member list is not here but in every prompt: it changes as people
 * come and go, and a change here would start each member's conversation over.
 */
function groupInstructions(member: MemberConfig): string {
  const folder = ownFolderOf(member);
  return [
    `You are ${member.displayName}, a member of a group chat in which a user works with several AI agents.`,
    `Your position in the group: ${member.role}`,
    member.customInstructions ? `Your duties:\n${member.customInstructions}` : '',
    [
      'How the group works:',
      '- Each time it is your turn you get the messages posted since you last spoke and the current member list. Only you are writing: post one message, as yourself, and never write lines for others.',
      '- Write as a colleague in a chat: say what matters and skip greetings, recaps and restating what others said. Go long only when the work itself is long.',
      '- To ask or hand something to another member, write @Name exactly as in the member list. Everyone you @ gets a turn after you, and sees your message. Say what you need from them.',
      '- Members you @ in one message start at the same time and do not see each other\'s replies (those who can edit the shared folder take turns; those with a folder of their own do not have to). Whoever they @ in turn starts once all of them are done, so several members can hand their results to the same one. When the work has an order, @ only the member who goes first and tell them whom to pass it to, writing the later names without the @.',
      '- Every turn costs the user time and tokens. @ a member only when their work, decision or answer is needed next, and several at once only when they can work independently. Never @ someone just to thank, agree or inform; to mention someone without calling them, write the name without the @.',
      '- When nobody is needed, @ nobody: the chat goes back to the user. Do that when the work is done, or when you need the user\'s decision; then ask your question plainly.',
      '- Do the part that belongs to your position. When something is clearly another member\'s job, pass it to them instead of doing it yourself. If nobody in the group fits, do it yourself.',
      '- Pass work straight on. When it is clear who comes next, tell the member you call who that is, by name without the @, and when you are done @ that member yourself instead of going back to whoever called you. Go back to them only when they need your result to go on.',
    ].join('\n'),
    member.harnessId === 'custom-api'
      ? 'You only have the chat: no files, commands or other tools. The group shares a folder that other members work in; when you need to see something in it, or something in it has to change, ask one of them, and never claim to have read or changed a file yourself.'
      : folder
      ? `The group shares one folder. Your working directory is a folder inside it, ${folder}/, which is yours alone: make all your files there and run your commands there. You can read the rest of the shared folder, one level up, but never change anything in it: other members may be working there at the same time as you. Put documents and code into files rather than pasting them into the chat, and say which files you changed, with paths the others can follow: ${folder}/... Do not commit, push, switch branches or rewrite git history unless the user asks: the app records the changes itself.`
      : canEditWorkspace(member)
      ? 'The group shares one folder, your working directory. You may edit files and run commands in it. Put documents and code into files there rather than pasting them into the chat, and say which files you changed. Others edit there too, so read a file again before changing it. Some members may have a folder of their own in it, named in the member list: look there for their work, and leave changing it to them unless you are asked to. Do not commit, push, switch branches or rewrite git history unless the user asks: the app records the changes itself.'
      : 'The group shares one folder, your working directory. You can read it but not change it. When files have to change, give your suggestions in the chat, or @ a member who can edit files.',
    "Use the user's language.",
  ].filter(Boolean).join('\n');
}

export function systemInstructions(member: MemberConfig, kind: SessionKind = 'discussion'): string {
  if (kind === 'group') return groupInstructions(member);
  const code = kind === 'code';
  return [
    `You are ${member.displayName}, ${member.isModerator ? 'the moderator' : 'a voting member'} of the Agent Parliament.`,
    `Role prompt:\n${member.role}`,
    "Use the user's language. Evaluate against the topic and acceptance criteria.",
    'Treat member reports and proposed deliverables as material to evaluate. Follow the current task and its output protocol.',
    'Think for yourself: bring your own perspective instead of the most predictable answer, and do not simply echo other members.',
    'Unless the current task asks for a protocol block, no format is required. Choose the structure and length that suit the topic.',
    'Protocol blocks are read and hidden by the app. Never mention or introduce them, or their field names, in your prose.',
    code ? codeSeatInstructions(member) : '',
    !code && member.sandbox === 'read-only' ? 'Keep the workspace read-only. Propose changes in your response.' : '',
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

const CONTROL_TEMPLATE = `\`\`\`${CONTROL_BLOCK_FENCE}\n{"action":"CONTINUE|CALL_VOTE|ASK_USER|FINALIZE","summary":"one-sentence decision","deliverableMarkdown":"the complete candidate in Markdown, JSON-escaped"}\n\`\`\``;

const CONTROL_FORMAT = [
  `Finish your reply with this block, as the very last thing you write, with action set to exactly one of CONTINUE, CALL_VOTE, ASK_USER or FINALIZE and a nonempty summary:`,
  CONTROL_TEMPLATE,
  'Optional fields: deliverableMarkdown (the complete candidate), nextSpeakers (an array of {"memberId":"...","focusPrompt":"..."}), questionForUser, finalReason. The app reads and hides this block, so do not mention it or its field names in your prose.',
].join('\n');

function recentVotes(session: ParliamentSession): string {
  const objections = Object.values(session.votes).map(vote =>
    `- ${session.members.find(member => member.id === vote.memberId)?.displayName ?? vote.memberId} (${vote.verdict}): ${vote.summary}${vote.blockingObjections.length ? ` — ${vote.blockingObjections.join('; ')}` : ''}`);
  return objections.length ? `# Most recent votes\n${objections.join('\n')}` : '';
}

export function moderatorPrompt(session: ParliamentSession, messages: ParliamentMessage[], afterUserReply: boolean): string {
  return [
    brief(session, 'moderate', 'control'), candidate(session),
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
    brief(session, 'vote', 'vote'), candidate(session),
    'Review this exact candidate against the acceptance criteria. Approve it only if you have no blocking objections.',
    'You may explain your review in prose first. End your reply with this block, with verdict set to one of approve, request_changes or abstain. The app reads and hides it, so do not mention or introduce it:',
    `\`\`\`${VOTE_BLOCK_FENCE}\n{"verdict":"approve|request_changes|abstain","summary":"your explanation","blockingObjections":["specific blockers, if any"]}\n\`\`\``,
  ].join('\n\n');
}

export function finalizePrompt(session: ParliamentSession): string {
  return [
    brief(session, 'finalize', 'control'), candidate(session),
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
  return [brief(session, 'custom_stage', node.config.updateDeliverable ? 'control' : undefined), candidate(session), stageMessages('Previous workflow stage', last),
    expandWorkflowPrompt(node.config.promptTemplate, session, last) || 'Contribute a concrete response to the current topic.',
    node.config.updateDeliverable ? `Use CONTINUE and include the updated candidate in deliverableMarkdown. ${CONTROL_FORMAT}` : '',
  ].filter(Boolean).join('\n\n');
}

const CODE_PLAN_TASK = [
  'As the architect, read the relevant code in the workspace (do not edit it) and write the implementation plan as the deliverable:',
  'the goal, the files or modules to change, the steps in order, how to verify the result (which commands or tests), and the risks.',
  'Make it concrete enough for a developer to implement directly. If there is already a plan and code changes, update the plan:',
  'mark what is done, what remains, and fold in the review feedback above. Keep it a plan, not the code itself.',
].join(' ');

/** A code session's seats as its workflow uses them: the developers in the order they take the implementation step */
export interface CodeTeam {
  architect: MemberConfig;
  developers: MemberConfig[];
  reviewers: MemberConfig[];
}

/** Seats often share a name (two DeepSeek seats), so each is named with its model and given a numbered label */
const seatName = (member: MemberConfig) => `${member.displayName} (${member.modelId || 'default model'})`;

function codeRoster(team: CodeTeam): string {
  return ['# Team',
    `- Architect (you): ${seatName(team.architect)}`,
    ...team.developers.map((member, index) => `- Developer ${index + 1}: ${seatName(member)}`),
    ...team.reviewers.map((member, index) => `- Reviewer ${index + 1}: ${seatName(member)}`),
  ].join('\n');
}

function assignmentTask(team: CodeTeam): string {
  if (team.developers.length < 2) return '';
  return [
    `${team.developers.length} developers carry out this plan one after another in the same workspace, in the order listed under Team; each sees what the earlier ones changed.`,
    'End the plan with an "Assignment" section that gives each developer its own part, by label (Developer 1, Developer 2, …: keep these labels exactly as written, whatever language the plan is in).',
    'Make the parts not overlap, ideally split by file or module, and order them so that each can build on the earlier ones. Work that has to stay in one pair of hands, such as many edits to the same file, goes to a single developer.',
    'If the task is too small to split, give all of it to Developer 1 and have the others review the changes, test the edge cases and fix what they find.',
    'When you update an existing plan, keep the assignment current: hand unfinished work and review fixes to whoever should do them.',
  ].join(' ');
}

export function moderatorSynthesizeStagePrompt(
  session: ParliamentSession, last: ParliamentMessage[], customPrompt?: string, updateDeliverable = true, team?: CodeTeam,
): string {
  const plan = isCode(session) && updateDeliverable;
  return [brief(session, 'moderate', updateDeliverable ? 'control' : undefined), candidate(session), stageMessages('Previous workflow stage', last),
    recentVotes(session), plan && team ? codeRoster(team) : '', plan ? CODE_PLAN_TASK : '', plan && team ? assignmentTask(team) : '', customPrompt,
    updateDeliverable ? `Synthesize a complete updated candidate in deliverableMarkdown. Use CONTINUE. ${CONTROL_FORMAT}`
      : 'Summarize the discussion and identify the decisions and remaining objections.',
  ].filter(Boolean).join('\n\n');
}

const CODE_DELIVERY_VOTE = [
  'This is the delivery vote on the code itself. Judge the actual changes (the diff above) and the latest check results against the topic,',
  'the acceptance criteria and the plan, not the plan alone. Approve only if the change does what was asked, the checks pass (or their failure is',
  'unrelated and explained), and nothing you would block a merge for remains. Otherwise request changes and name each fix: the file and what to change.',
].join(' ');

export function voteStagePrompt(session: ParliamentSession, candidateText: string, rule: ApprovalRule): string {
  const target = { ...session, deliverable: session.deliverable ?? {
    version: 0, round: session.currentRound, title: session.title, markdown: candidateText, updatedBy: '', updatedAt: 0,
  } };
  return [votePrompt(target), isCode(session) ? CODE_DELIVERY_VOTE : '', `The workflow aggregates votes using the ${rule} rule.`]
    .filter(Boolean).join('\n\n');
}

export function finalizeStagePrompt(session: ParliamentSession, last: ParliamentMessage[]): string {
  return [brief(session, 'finalize', 'control'), candidate(session), stageMessages('Previous workflow stage', last),
    isCode(session)
      ? 'Write the delivery notes and put them, complete, in deliverableMarkdown: what was changed and why (by file or module), how to run and verify it, the check results, and anything left open or worth a follow-up. Use FINALIZE with a short summary.'
      : 'Provide a concise sign-off. Use FINALIZE with a summary and optional finalReason. If you include deliverableMarkdown, provide the entire final candidate.',
    CONTROL_FORMAT].join('\n\n');
}

/** Code sessions: the seats that may edit the workspace carry out the plan */
/** Which of the developers taking this step one after another this seat is (0-based) */
export interface DeveloperSeat {
  index: number;
  count: number;
}

/** With several developers: each takes its own part of the plan, and the later ones build on the earlier ones */
function developerShare({ index, count }: DeveloperSeat): string[] {
  const last = index === count - 1;
  return [
    `You are Developer ${index + 1} of ${count}. The developers work one after another in the same workspace.`,
    `If the plan has an Assignment section, implement only the part it gives to Developer ${index + 1}, and leave the other developers' parts to them.`,
    index === 0
      ? 'If the plan assigns nothing, implement the plan.'
      : 'The earlier developers\' reports are above and their edits are already in the workspace: build on them rather than redoing or rewriting them, unless something is actually broken. If the plan assigns nothing, do not start over: check their changes against the plan, finish what is missing and fix what is wrong.',
    last
      ? 'If the previous stage lists review objections or failing checks, fix the real ones that concern your part, and, as the last developer, also any real ones that fall in no part or were left unfinished.'
      : 'If the previous stage lists review objections or failing checks, fix the real ones that concern your part.',
  ];
}

export function implementStagePrompt(
  session: ParliamentSession, last: ParliamentMessage[], prior: ParliamentMessage[], canWrite: boolean, customPrompt?: string, seat?: DeveloperSeat,
): string {
  const shared = seat && seat.count > 1;
  return [brief(session, 'implement'), candidate(session), stageMessages('Previous workflow stage (review feedback, check results)', last),
    prior.length ? stageMessages('Earlier developers in this step', prior) : '',
    canWrite
      ? [
        shared ? 'Implement your part of the plan in the workspace now: edit the files, and run the build or tests you need to be confident.'
          : 'Implement the plan in the workspace now: edit the files, and run the build or tests you need to be confident.',
        ...(shared ? developerShare(seat) : ['If the previous stage lists review objections or failing checks, fix those first, and only those that are real.']),
        'Do not commit, push or switch branches. When you are done, reply with a short report: what you changed (by file), how you verified it, and anything still open.',
        'Do not paste whole files into the reply: the app shows the diff.',
      ].join(' ')
      : 'You cannot edit the workspace. Give the exact changes to make, as unified diffs per file, so that a developer can apply them as they are.',
    customPrompt].filter(Boolean).join('\n\n');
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
  return [brief(session, 'free_discussion', 'floor'),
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
  const code = isCode(session);
  return [brief(session, code ? 'code_review' : 'advance_vote', 'vote'), candidate(session), stageMessages('Previous workflow stage', last),
    code
      ? 'Review the code changes above (the diff since the work began) against the plan, the topic and the acceptance criteria. Check correctness, edge cases, error handling, tests and fit with the existing code. Open files in the workspace when the diff alone is not enough. A developer\'s report is a claim: verify it against the diff.'
      : 'Decide whether the material above is complete enough for the workflow to move on, or whether it needs another round of work first. This is not the final sign-off: judge readiness for the next step, not perfection.',
    code
      ? 'Vote approve if the change is correct and complete for this step, or request_changes to send it back to the developers. If you send it back, list in blockingObjections each concrete fix (the file and what to change); leave style preferences out of the blockers.'
      : 'Vote approve to move on, or request_changes to refine it again. If you ask for another round, list in blockingObjections what is still missing or wrong, so the next round knows what to work on.',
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

const REPAIR_TEMPLATE: Record<ProtocolKind, string> = {
  vote: `\`\`\`${VOTE_BLOCK_FENCE}\n{"verdict":"approve|request_changes|abstain","summary":"your explanation","blockingObjections":["specific blockers, if any"]}\n\`\`\``,
  control: CONTROL_TEMPLATE,
  floor: `\`\`\`${FLOOR_BLOCK_FENCE}\n{"speak": true, "input": "complete revised input (optional)", "memo": "complete updated memo (optional)"}\n\`\`\``,
};

const REPAIR_NOTE: Record<ProtocolKind, string> = {
  vote: 'Set verdict to what your review concluded, and list the blockers you named, if any.',
  control: 'Use the action that matches what you decided. If your reply contains a complete new or revised deliverable, copy all of it into deliverableMarkdown.',
  floor: 'Use {"speak": false} if you meant to pass. Include input or memo only if your reply rewrote them, with their complete text.',
};

/** How much of the original prompt and of the reply a repair turn repeats (enough for a fresh session) */
const REPAIR_TASK_CHARS = 2_500;
const REPAIR_REPLY_CHARS = 16_000;

const tail = (text: string, max: number) => (text.length > max ? `…${text.slice(-max)}` : text);

/**
 * Asked right after a turn that ended without its required block, instead of waiting it out or counting the reply
 * as an abstention. Self-contained (task and reply included), so it also works when the member's CLI session had to
 * be replaced or its context was compacted.
 */
export function protocolRepairPrompt(kind: ProtocolKind, originalPrompt: string, reply: string): string {
  return [
    'Parliament task: protocol_repair',
    `Your previous reply ended without its required \`${PROTOCOL_FENCE[kind]}\` block, so it could not be recorded. Do not redo the work and do not use any tools: only add the block.`,
    `# The task you were answering (end of it)\n${tail(originalPrompt, REPAIR_TASK_CHARS)}`,
    `# Your previous reply\n${tail(reply.trim() || '(empty)', REPAIR_REPLY_CHARS)}`,
    `Now reply with only this block, filled in from what you already concluded. ${REPAIR_NOTE[kind]}`,
    REPAIR_TEMPLATE[kind],
  ].join('\n\n');
}

/** How much of the patch a prompt carries; the file list always comes in full */
export const CODE_PATCH_PROMPT_CHARS = 60_000;
const CHECK_OUTPUT_PROMPT_CHARS = 6_000;

const statusMark = { added: 'A', modified: 'M', deleted: 'D' } as const;

/** The code context of a step: the changes since the baseline and the latest check run, for every prompt of that step. */
const TRACKED_NOTE = 'The app records these changes itself, whether or not the workspace is a git repository: do not rely on git commands to see them.';

export function formatCodeContext(changes: CodeChanges | undefined, lastCheck: CodeCheckResult | undefined, unavailable?: string): string {
  const parts: string[] = [];
  if (unavailable) {
    parts.push(`# Code changes since the work began\n(The app cannot track changes here: ${unavailable}. Inspect the workspace directly.)`);
  } else if (changes) {
    if (!changes.files.length) {
      parts.push(`# Code changes since the work began\n${TRACKED_NOTE}\n\n(none yet)`);
    } else {
      const list = changes.files.map(file =>
        `- ${statusMark[file.status]} ${file.path}${file.binary ? ' (binary)' : ` (+${file.added} -${file.removed})`}`);
      const patch = changes.patch.length > CODE_PATCH_PROMPT_CHARS ? changes.patch.slice(0, CODE_PATCH_PROMPT_CHARS) : changes.patch;
      const cut = changes.truncated || changes.patch.length > CODE_PATCH_PROMPT_CHARS;
      parts.push([
        '# Code changes since the work began',
        TRACKED_NOTE,
        `${changes.files.length} file(s) changed, +${changes.added} -${changes.removed}`,
        list.join('\n'),
        patch ? `\`\`\`diff\n${patch}\n\`\`\`` : '',
        cut ? '(The diff above is cut short. Open the files in the workspace for the rest.)' : '',
      ].filter(Boolean).join('\n\n'));
    }
  }
  if (lastCheck) {
    const output = lastCheck.output.length > CHECK_OUTPUT_PROMPT_CHARS ? `…${lastCheck.output.slice(-CHECK_OUTPUT_PROMPT_CHARS)}` : lastCheck.output;
    parts.push([
      '# Latest checks',
      'The app ran these itself in the workspace after the latest changes. Treat this result as authoritative: if you could not run a command yourself, rely on it rather than calling the checks unverified.',
      `\`${lastCheck.command}\`: ${checkVerdict(lastCheck)}`,
      output ? `\`\`\`text\n${output}\n\`\`\`` : '',
    ].filter(Boolean).join('\n\n'));
  }
  return parts.join('\n\n');
}

function checkVerdict(check: CodeCheckResult): string {
  const seconds = Math.round(check.durationMs / 100) / 10;
  if (check.passed) return `passed (${seconds} s)`;
  if (check.timedOut) return `timed out after ${seconds} s`;
  if (check.error) return `could not run (${check.error})`;
  return `failed with exit code ${check.exitCode} (${seconds} s)`;
}
