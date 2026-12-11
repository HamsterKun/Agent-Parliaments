import type { MemberConfig, SandboxMode } from './types';
import type { MessageKey } from './i18n';

export type CodeSeat = 'architect' | 'developer' | 'reviewer';

/** What each part of a code team defaults to: its role name, and whether it may edit the workspace */
export const CODE_SEATS: Record<CodeSeat, { role: MessageKey; sandbox: SandboxMode }> = {
  architect: { role: 'member.code.architectRole', sandbox: 'read-only' },
  developer: { role: 'member.code.developerRole', sandbox: 'workspace-write' },
  reviewer: { role: 'member.code.reviewerRole', sandbox: 'read-only' },
};

/**
 * The part a new seat takes in a code session: whatever the team still lacks, in the order a team needs them
 * (someone to plan and chair, someone to write the code, then reviewers).
 */
export function nextCodeSeat(members: Pick<MemberConfig, 'isModerator' | 'sandbox'>[]): CodeSeat {
  if (!members.some(member => member.isModerator)) return 'architect';
  if (!members.some(member => !member.isModerator && member.sandbox === 'workspace-write')) return 'developer';
  return 'reviewer';
}
