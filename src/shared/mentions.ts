import type { MemberConfig } from './types';

const BOUNDARY_BEFORE = /(^|[\s(（[【「『"'“‘,，。.!！?？;；:：])$/;
const BOUNDARY_AFTER = /^($|[\s)）\]】」』"'”’,，。.!！?？;；:：、])/;

/**
 * The member a message is addressed to with "@Name", matched case-insensitively against display names.
 * The earliest mention wins; at one position the longest name wins ("@Claude Code" over "@Claude").
 */
export function findMentionedMember<T extends Pick<MemberConfig, 'displayName'>>(text: string, members: T[]): T | undefined {
  const lower = text.toLowerCase();
  const names = [...members].filter(member => member.displayName.trim())
    .sort((a, b) => b.displayName.length - a.displayName.length);
  for (let index = lower.indexOf('@'); index !== -1; index = lower.indexOf('@', index + 1)) {
    if (!BOUNDARY_BEFORE.test(lower.slice(0, index))) continue;
    const rest = lower.slice(index + 1);
    const member = names.find(candidate => {
      const name = candidate.displayName.trim().toLowerCase();
      return rest.startsWith(name) && BOUNDARY_AFTER.test(rest.slice(name.length));
    });
    if (member) return member;
  }
  return undefined;
}

/** The "@query" being typed right before the caret, for the mention picker; null when the caret is not in one. */
export function mentionQueryAt(text: string, caret: number): { start: number; query: string } | null {
  const before = text.slice(0, caret);
  const at = before.lastIndexOf('@');
  if (at === -1 || !BOUNDARY_BEFORE.test(before.slice(0, at))) return null;
  const query = before.slice(at + 1);
  if (/[\s\n]/.test(query) || query.length > 32) return null;
  return { start: at, query };
}
