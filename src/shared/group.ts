import type { MemberConfig, ParliamentSession, SandboxMode } from './types';
import type { MessageKey } from './i18n';

/** How many turns members may pass among themselves before the group waits for the user */
export const GROUP_RELAY_LIMIT = 20;
export const GROUP_RELAY_LIMITS = [10, 20, 40];

interface GroupPosition {
  role: MessageKey;
  sandbox: SandboxMode;
}

/** The positions new members start with, in order: someone to take messages, someone to do the work, someone to check it */
const STARTING_POSITIONS: GroupPosition[] = [
  { role: 'group.position.coordinator', sandbox: 'read-only' },
  { role: 'group.position.maker', sandbox: 'workspace-write' },
  { role: 'group.position.reviewer', sandbox: 'read-only' },
];

/** Offered under the position field; picking one also sets the file access the job usually needs */
export const GROUP_POSITIONS: GroupPosition[] = [
  { role: 'group.position.coordinator', sandbox: 'read-only' },
  { role: 'group.position.product', sandbox: 'read-only' },
  { role: 'group.position.architect', sandbox: 'read-only' },
  { role: 'group.position.developer', sandbox: 'workspace-write' },
  { role: 'group.position.tester', sandbox: 'workspace-write' },
  { role: 'group.position.designer', sandbox: 'workspace-write' },
  { role: 'group.position.writer', sandbox: 'workspace-write' },
  { role: 'group.position.researcher', sandbox: 'read-only' },
  { role: 'group.position.reviewer', sandbox: 'read-only' },
];

export function startingPosition(index: number): GroupPosition {
  return STARTING_POSITIONS[index] ?? { role: 'group.position.member', sandbox: 'read-only' };
}

export const isGroup = (session: Pick<ParliamentSession, 'kind'>) => session.kind === 'group';

/** Sessions whose members work on the files in the workspace: their changes are recorded and can be reverted */
export const tracksChanges = (session: Pick<ParliamentSession, 'kind'>) => session.kind === 'code' || session.kind === 'group';

/** A name nobody in the group has yet: "Claude", then "Claude 2", "Claude 3"... An @ has to mean one member. */
export function uniqueName(name: string, taken: Iterable<string>): string {
  const used = new Set([...taken].map(other => other.trim().toLowerCase()));
  if (!used.has(name.trim().toLowerCase())) return name;
  for (let index = 2; ; index++) {
    const candidate = `${name} ${index}`;
    if (!used.has(candidate.toLowerCase())) return candidate;
  }
}

export function withUniqueNames(members: MemberConfig[]): MemberConfig[] {
  const taken: string[] = [];
  return members.map(member => {
    const displayName = uniqueName(member.displayName, taken);
    taken.push(displayName);
    return displayName === member.displayName ? member : { ...member, displayName };
  });
}
