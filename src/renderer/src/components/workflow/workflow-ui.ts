import { ChevronsRight, CodeXml, Flag, FlaskConical, GitPullRequest, Layers3, ListOrdered, MessageSquare, MessagesSquare, Play, Shield, UserCheck, Vote, WandSparkles } from 'lucide-react';
import type { ApprovalRule, ParticipantScope, WorkflowKind } from '@shared/workflow';
import { t } from '@shared/i18n';

export const categoryStyle = {
  lifecycle: {
    get title() { return t('workflow.category.lifecycle'); }, accent: 'bg-zinc-500', icon: 'bg-zinc-50 border-zinc-200 text-zinc-700', color: '#71717a',
    header: 'from-zinc-100/90 via-zinc-50/70 to-white border-zinc-100',
  },
  collaboration: {
    get title() { return t('workflow.category.collaboration'); }, accent: 'bg-blue-500', icon: 'bg-blue-50 border-blue-200/80 text-blue-700', color: '#3b82f6',
    header: 'from-blue-50/90 via-sky-50/50 to-white border-blue-100/70',
  },
  governance: {
    get title() { return t('workflow.category.governance'); }, accent: 'bg-amber-500', icon: 'bg-amber-50 border-amber-200/80 text-amber-700', color: '#f59e0b',
    header: 'from-amber-50/95 via-orange-50/45 to-white border-amber-100/75',
  },
  control: {
    get title() { return t('workflow.category.control'); }, accent: 'bg-violet-500', icon: 'bg-violet-50 border-violet-200/80 text-violet-700', color: '#8b5cf6',
    header: 'from-violet-50/95 via-fuchsia-50/40 to-white border-violet-100/75',
  },
};

export const workflowIconBadge = 'flex h-7 w-7 shrink-0 items-center justify-center rounded-xl border shadow-[0_1px_2px_rgba(15,23,42,0.05),inset_0_1px_0_var(--inset-highlight)]';

export const nodeIcons = {
  start: Play, finalize: Flag, blind_draft: MessageSquare, round_robin: ListOrdered, free_discussion: MessagesSquare, peer_critique: GitPullRequest,
  adversarial_debate: Shield, custom_stage: WandSparkles, moderator_synthesize: Layers3, consensus_vote: Vote, advance_vote: ChevronsRight, human_gate: UserCheck,
  implement: CodeXml, run_checks: FlaskConical,
};

/** In a code workflow, writers and reviewers are parts of the team; in a discussion, seats by their file access */
export function participantLabels(kind: WorkflowKind = 'discussion'): Record<ParticipantScope, string> {
  const code = kind === 'code';
  return {
    non_moderators: t('workflow.participants.non_moderators'), all: t('workflow.participants.all'),
    moderator: t('workflow.participants.moderator'), role_match: t('workflow.participants.role_match'),
    writers: t(code ? 'workflow.participants.developers' : 'workflow.participants.writers'),
    reviewers: t(code ? 'workflow.participants.codeReviewers' : 'workflow.participants.reviewers'),
  };
}

export function approvalLabels(): Record<ApprovalRule, string> {
  return {
    unanimous: t('workflow.approval.unanimous'), majority: t('workflow.approval.majority'),
    supermajority: t('workflow.approval.supermajority'),
  };
}

export const workflowField = 'w-full min-w-0 rounded-lg border border-zinc-200/90 bg-white px-2.5 py-2 text-[12px] text-zinc-900 focus:outline-none focus:border-zinc-400 disabled:bg-zinc-50/80 disabled:text-zinc-500';
const workflowButtonBase = 'inline-flex items-center justify-center gap-1.5 shrink-0 rounded-lg px-2.5 py-1.5 text-[12px] font-medium transition-all cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed';

export const workflowButton = `${workflowButtonBase} text-zinc-600 hover:bg-zinc-100/90 hover:text-zinc-950`;
export const workflowPrimaryButton = `${workflowButtonBase} btn-primary`;
export const workflowDangerButton = `${workflowButtonBase} text-rose-600 hover:bg-rose-50 hover:text-rose-700`;
