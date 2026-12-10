import { describe, expect, it } from 'vitest';
import type { MemberConfig, ParliamentSession } from '../src/shared/types';
import { stripProtocolBlocks } from '../src/shared/protocol-text';
import { parseFloorTurn, parseMemberVote } from '../src/main/orchestrator/parser';
import {
  blindDraftPrompt, critiquePrompt, peerCritiqueStagePrompt, systemInstructions, votePrompt,
} from '../src/main/orchestrator/prompts';

const vote = '```parliament_vote\n{"verdict":"approve","summary":"成立。","blockingObjections":[]}\n```';

describe('stripProtocolBlocks', () => {
  it('drops a lead-in line that names the protocol and the heading it leaves empty', () => {
    const raw = `## 评审结论\n\n可以投赞成。\n\n## 投票\n\nfenced \`parliament_vote\` block:\n\n${vote}`;
    expect(stripProtocolBlocks(raw)).toBe('## 评审结论\n\n可以投赞成。');
  });

  it('keeps prose that merely ends in a colon when content follows it', () => {
    const raw = `理由如下：\n- 语境明确\n- 可以验证\n\n${vote}`;
    expect(stripProtocolBlocks(raw)).toBe('理由如下：\n- 语境明确\n- 可以验证');
  });

  it('does not touch protocol names inside an ordinary code block', () => {
    const raw = '示例：\n\n```text\nparliament_vote 是投票块的名字\n```\n\n结束。';
    expect(stripProtocolBlocks(raw)).toBe(raw);
  });

  it('returns an empty string for a protocol-only reply', () => {
    expect(stripProtocolBlocks(vote)).toBe('');
  });

  it('still parses the vote from a reply that introduced its block', () => {
    expect(parseMemberVote(`投票如下：\n\n${vote}`)?.verdict).toBe('approve');
  });
});

describe('divergent-stage prompts', () => {
  const member = {
    id: 'm1', displayName: 'Codex', harnessId: 'codex', modelId: 'gpt', effort: 'high', role: '架构师',
    isModerator: false, sandbox: 'read-only', customInstructions: '',
  } as unknown as MemberConfig;
  const session = {
    id: 's', title: 't', topic: '给出一句问候', acceptanceCriteria: '', currentRound: 1, messages: [], votes: {},
    members: [member], moderatorId: 'm0', deliverable: { version: 1, round: 1, title: 't', markdown: '# 草稿', updatedBy: 'm0', updatedAt: 0 },
  } as unknown as ParliamentSession;

  it('no longer forces a steps / trade-offs / validation template on drafts and critiques', () => {
    for (const prompt of [blindDraftPrompt(session), critiquePrompt(session),
      peerCritiqueStagePrompt(session, [], { strictness: 'constructive' })]) {
      expect(prompt).not.toMatch(/Include concrete steps, trade-offs, and validation/);
      expect(prompt).toMatch(/No (structure|fixed format) is required/);
    }
  });

  it('tells members that protocol blocks are hidden and must not be introduced', () => {
    expect(systemInstructions(member)).toMatch(/Never mention or introduce them/);
    expect(votePrompt(session)).toContain('do not mention or introduce it');
    expect(votePrompt(session)).toContain('```parliament_vote\n{"verdict"');
  });
});

describe('open floor protocol', () => {
  const turn = '```parliament_floor\n{"speak":true,"input":"# 新稿\\n\\n```js\\nx()\\n```","memo":"要点"}\n```';

  it('parses a floor turn whose rewritten input contains its own code fence', () => {
    expect(parseFloorTurn(`我的看法。\n\n${turn}`)).toEqual({ speak: true, input: '# 新稿\n\n```js\nx()\n```', memo: '要点' });
    expect(parseFloorTurn('```parliament_floor\n{"speak":false}\n```')).toEqual({ speak: false });
    expect(parseFloorTurn('没有协议块')).toBeNull();
  });

  it('hides the floor block, including a bare pass, from the chat', () => {
    expect(stripProtocolBlocks(`我的看法。\n\n${turn}`)).toBe('我的看法。');
    expect(stripProtocolBlocks('```parliament_floor\n{"speak":false}\n```')).toBe('');
    expect(stripProtocolBlocks('{"speak": false}')).toBe('');
  });
});
