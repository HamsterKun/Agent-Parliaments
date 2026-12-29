import type { MemberConfig, ParliamentSession, SandboxMode } from './types';
import { canEditWorkspace } from './code-seats';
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

/** The folder a member keeps to instead of the whole workspace, so that it need not take turns with others who write */
export function ownFolderOf(member: Pick<MemberConfig, 'harnessId' | 'sandbox' | 'ownFolder'>): string | undefined {
  return canEditWorkspace(member) ? member.ownFolder : undefined;
}

/** What was typed, or a member's name, as the name of one folder that Windows accepts too */
function folderName(text: string): string {
  // eslint-disable-next-line no-control-regex
  const name = text.replace(/[<>:"/\\|?*\u0000-\u001f]+/g, '-').replace(/^[\s.]+/, '').slice(0, 60).replace(/[\s.]+$/, '');
  return /^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(name) ? `_${name}` : name || 'member';
}

/** Gives every member with a folder of its own a usable name for it that no other member has */
export function withOwnFolders(members: MemberConfig[]): MemberConfig[] {
  const taken: string[] = [];
  return members.map(({ ownFolder, ...member }) => {
    if (!ownFolder?.trim() || !canEditWorkspace(member)) return member;
    const folder = uniqueName(folderName(ownFolder), taken);
    taken.push(folder);
    return { ...member, ownFolder: folder };
  });
}
