import { describe, expect, it } from 'vitest';
import { findMentionedMember, mentionQueryAt } from '../src/shared/mentions';

const members = [{ displayName: 'Claude' }, { displayName: 'Claude Code' }, { displayName: 'DeepSeek' }, { displayName: '红队' }];

describe('findMentionedMember', () => {
  it('finds the earliest mention, preferring the longest name at a position', () => {
    expect(findMentionedMember('@Claude Code 你怎么看？', members)?.displayName).toBe('Claude Code');
    expect(findMentionedMember('问一下 @deepseek，再问 @Claude', members)?.displayName).toBe('DeepSeek');
    expect(findMentionedMember('@红队：这个风险大吗', members)?.displayName).toBe('红队');
  });

  it('ignores e-mail addresses, partial names and plain text', () => {
    expect(findMentionedMember('mail me at a@Claude.com', members)).toBeUndefined();
    expect(findMentionedMember('@DeepSeeker 是谁', members)).toBeUndefined();
    expect(findMentionedMember('没有点名', members)).toBeUndefined();
  });
});

describe('mentionQueryAt', () => {
  it('reports the query being typed before the caret', () => {
    expect(mentionQueryAt('请 @Dee', 6)).toEqual({ start: 2, query: 'Dee' });
    expect(mentionQueryAt('@', 1)).toEqual({ start: 0, query: '' });
    expect(mentionQueryAt('@DeepSeek 你好', 12)).toBeNull();
    expect(mentionQueryAt('a@b', 3)).toBeNull();
  });
});
