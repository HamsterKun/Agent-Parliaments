import { describe, expect, it } from 'vitest';
import type { ToolActivity } from '../src/shared/types';
import { groupToolEvents } from '../src/shared/tool-activity';

const events = (...texts: Array<string | [ToolActivity['kind'], string]>): ToolActivity[] => texts.map((entry, index) => {
  const [kind, text] = typeof entry === 'string' ? ['tool' as const, entry] : entry;
  return { id: `e${index}`, kind, text, timestamp: index };
});

describe('groupToolEvents', () => {
  it('folds start and end events of the same tool into one run', () => {
    expect(groupToolEvents(events('search_web (ACTIVE)', 'search_web (DONE)', 'webSearch (started)')).map(run => [run.label, run.state]))
      .toEqual([['search_web', 'done'], ['webSearch', 'running']]);
  });

  it('pairs nameless calls with their completions in order', () => {
    expect(groupToolEvents(events('Tool (tool_call)', 'Tool (tool_call)', 'Tool (completed)', 'Tool (completed)')).map(run => run.state))
      .toEqual(['done', 'done']);
  });

  it('keeps a completion that has no matching start, and labels with unknown suffixes intact', () => {
    const runs = groupToolEvents(events(['search', 'HD 560S 价格 2026 (completed)'], 'read_file (failed)', 'fetch (site:example.com)'));
    expect(runs.map(run => [run.kind, run.label, run.state])).toEqual([
      ['search', 'HD 560S 价格 2026', 'done'],
      ['tool', 'read_file', 'failed'],
      ['tool', 'fetch (site:example.com)', 'unknown'],
    ]);
  });
});
