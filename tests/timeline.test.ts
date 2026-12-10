import { describe, expect, it } from 'vitest';
import type { ParliamentMessage } from '../src/shared/types';
import { buildTimeline, previewText } from '../src/shared/timeline';

let clock = 0;
const message = (patch: Partial<ParliamentMessage>): ParliamentMessage => ({
  id: `m${++clock}`, sessionId: 's', round: 1, phase: 'blind_draft', senderType: 'agent', senderName: 'Codex',
  content: '', thinking: '', toolEvents: [], createdAt: clock, ...patch,
});

describe('buildTimeline', () => {
  it('groups each workflow module into one stop and keeps user messages and direct replies apart', () => {
    clock = 0;
    const segments = buildTimeline([
      message({ senderType: 'user', senderName: 'User', content: '设计回退流程', phase: 'idle' }),
      message({ senderType: 'system', senderName: 'Parliament', content: '设计回退流程', nodeId: 'n0', nodeLabel: '议题立项', phase: 'briefing' }),
      message({ nodeId: 'n1', nodeLabel: '意见盲提', content: '## 方案\n先做**快照**' }),
      message({ nodeId: 'n1', nodeLabel: '意见盲提', senderName: 'Claude', content: '补充' }),
      message({ nodeId: 'n2', nodeLabel: '方案表决', phase: 'consensus_gate', content: '```parliament_vote\n{"verdict":"approve","summary":"ok","blockingObjections":[]}\n```' }),
      message({ nodeId: 'n2', nodeLabel: '方案表决', phase: 'consensus_gate', senderName: 'Claude', content: '同意。' }),
      message({ nodeId: 'n1', nodeLabel: '意见盲提', round: 2, content: '第二轮' }),
      message({ senderType: 'user', senderName: 'User', content: '为什么？', phase: 'direct_reply' }),
      message({ phase: 'direct_reply', senderName: 'Antigravity', content: '因为……' }),
    ]);
    expect(segments.map(segment => [segment.kind, segment.label, segment.count, segment.senders.join(',')])).toEqual([
      ['user', undefined, 1, ''],
      ['stage', '议题立项', 1, ''],
      ['stage', '意见盲提', 2, 'Codex,Claude'],
      ['stage', '方案表决', 2, 'Codex,Claude'],
      ['stage', '意见盲提', 1, 'Codex'],
      ['user', undefined, 1, ''],
      ['direct', undefined, 1, 'Antigravity'],
    ]);
    expect(segments[2]).toMatchObject({ messageId: 'm3', preview: '方案 先做快照' });
    expect(segments[3].preview).toBe('同意。');
  });
});

describe('previewText', () => {
  it('flattens Markdown and truncates long text', () => {
    expect(previewText('> 引用\n- [链接](https://x.y) `code`')).toBe('引用 链接 code');
    expect(previewText('长'.repeat(200))).toHaveLength(161);
  });
});
