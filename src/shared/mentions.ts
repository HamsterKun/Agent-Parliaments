import type { MemberConfig } from './types';

type Named = Pick<MemberConfig, 'displayName'> & Partial<Pick<MemberConfig, 'role'>>;

/**
 * What may not touch a mention. Everything else may, since Chinese and Japanese put no spaces around names
 * ("请@Claude看一下") and members write "**@Claude**"; letters, digits and address punctuation mean the "@" belongs
 * to an e-mail, a package name or a longer word.
 */
const JOINED_BEFORE = /[A-Za-z0-9_+\-/@`]$/;
const JOINED_AFTER = /^(?:[A-Za-z0-9_/@]|[.\-][A-Za-z0-9])/;
/** "@everyone", in the languages the app speaks */
const EVERYONE = ['所有人', '全体成员', '大家', 'everyone', 'all', '全員', 'みんな'];
/** A position longer than this is a prompt, not something anyone is called by */
const MAX_ROLE_NAME = 24;

/** Code never calls anyone: decorators, package scopes and quoted commands are full of "@" */
function withoutCode(text: string): string {
  return text.replace(/(`{3,}|~{3,})[\s\S]*?(?:\1|$)/g, ' ').replace(/`[^`\n]*`/g, ' ');
}

/** Every "@" that could start a mention, with the lower-cased text after it */
function* mentionStarts(text: string): Generator<string> {
  const lower = withoutCode(text).toLowerCase();
  for (let index = lower.indexOf('@'); index !== -1; index = lower.indexOf('@', index + 1)) {
    if (!JOINED_BEFORE.test(lower.slice(0, index))) yield lower.slice(index + 1);
  }
}

const startsWithName = (rest: string, name: string) => rest.startsWith(name) && !JOINED_AFTER.test(rest.slice(name.length));

/** What each member answers to: their name, and their position where only one member holds it. Longest first. */
function callNames<T extends Named>(members: T[]): Array<{ name: string; member: T }> {
  const names = members.map(member => ({ name: member.displayName.trim().toLowerCase(), member }));
  const taken = new Set(names.map(entry => entry.name));
  const roles = members.map(member => ({ name: member.role?.trim().toLowerCase() ?? '', member }));
  const usable = roles.filter(({ name }) => name.length <= MAX_ROLE_NAME && !taken.has(name)
    && roles.filter(other => other.name === name).length === 1);
  return [...names, ...usable].filter(entry => entry.name).sort((a, b) => b.name.length - a.name.length);
}

/**
 * The members a message calls with "@Name", in the order they are called. Names match case-insensitively, and at one
 * position the longest wins ("@Claude Code" over "@Claude").
 */
export function findMentionedMembers<T extends Named>(text: string, members: T[]): T[] {
  const names = callNames(members);
  const found = new Set<T>();
  for (const rest of mentionStarts(text)) {
    const match = names.find(({ name }) => startsWithName(rest, name));
    if (match) found.add(match.member);
  }
  return [...found];
}

/** The member a message is addressed to: the first one it mentions */
export function findMentionedMember<T extends Named>(text: string, members: T[]): T | undefined {
  return findMentionedMembers(text, members)[0];
}

/** The mention a text starts with ("@Claude" in "@Claude 看一下"), for display */
export function leadingMention(text: string, names: string[]): string | undefined {
  if (!text.startsWith('@')) return undefined;
  const rest = text.slice(1).toLowerCase();
  const match = [...names, ...EVERYONE].sort((a, b) => b.length - a.length).find(name => name && startsWithName(rest, name.toLowerCase()));
  return match && text.slice(0, match.length + 1);
}

/** Where the next "@" that could start a mention is */
export function nextMention(text: string): number {
  for (let index = text.indexOf('@'); index !== -1; index = text.indexOf('@', index + 1)) {
    if (!JOINED_BEFORE.test(text.slice(0, index))) return index;
  }
  return -1;
}

/** Whether a message calls the whole group ("@所有人", "@everyone") */
export function mentionsEveryone(text: string): boolean {
  for (const rest of mentionStarts(text)) if (EVERYONE.some(name => startsWithName(rest, name))) return true;
  return false;
}

/** The "@query" being typed right before the caret, for the mention picker; null when the caret is not in one. */
export function mentionQueryAt(text: string, caret: number): { start: number; query: string } | null {
  const before = text.slice(0, caret);
  const at = before.lastIndexOf('@');
  if (at === -1 || JOINED_BEFORE.test(before.slice(0, at))) return null;
  const query = before.slice(at + 1);
  if (/[\s\n]/.test(query) || query.length > 32) return null;
  return { start: at, query };
}
