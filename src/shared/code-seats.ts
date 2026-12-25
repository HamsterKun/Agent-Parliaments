import type { CodePart, MemberConfig, SandboxMode } from './types';
import { availableLocales, translate, type MessageKey } from './i18n';

export type CodeSeat = 'architect' | CodePart;

/** What each part of a code team defaults to: its role name, and whether it may edit the workspace */
export const CODE_SEATS: Record<CodeSeat, { role: MessageKey; sandbox: SandboxMode }> = {
  architect: { role: 'member.code.architectRole', sandbox: 'read-only' },
  developer: { role: 'member.code.developerRole', sandbox: 'workspace-write' },
  reviewer: { role: 'member.code.reviewerRole', sandbox: 'read-only' },
};

type Seat = Pick<MemberConfig, 'isModerator' | 'sandbox' | 'codePart' | 'role'>;

/** Whether a role prompt is just this part's default name, in any language */
function isDefaultRole(role: string, part: CodeSeat): boolean {
  return availableLocales().some(locale => translate(locale.code, CODE_SEATS[part].role) === role.trim());
}

/** Whether a role prompt is one the app filled in for a code seat, so changing the seat's part may replace it */
export function isDefaultCodeRole(role: string): boolean {
  return !role.trim() || (Object.keys(CODE_SEATS) as CodeSeat[]).some(part => isDefaultRole(role, part));
}

/**
 * The part a voting seat takes in a code session. The seat's own choice decides; file access only says what it may do.
 * Seats from before the choice existed go by a default role name, then by their file access as they used to.
 */
export function codePartOf(member: Seat): CodePart {
  if (member.codePart) return member.codePart;
  if (isDefaultRole(member.role, 'reviewer')) return 'reviewer';
  if (isDefaultRole(member.role, 'developer')) return 'developer';
  return member.sandbox === 'workspace-write' ? 'developer' : 'reviewer';
}

/** Whether a seat can really change files: an API seat has no tools, whatever its setting says */
export function canEditWorkspace(member: Pick<MemberConfig, 'harnessId' | 'sandbox'>): boolean {
  return member.sandbox === 'workspace-write' && member.harnessId !== 'custom-api';
}

/**
 * The part a new seat takes in a code session: whatever the team still lacks, in the order a team needs them
 * (someone to plan and chair, someone to write the code, then reviewers).
 */
export function nextCodeSeat(members: Seat[]): CodeSeat {
  if (!members.some(member => member.isModerator)) return 'architect';
  if (!members.some(member => !member.isModerator && codePartOf(member) === 'developer')) return 'developer';
  return 'reviewer';
}
