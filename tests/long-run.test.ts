import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { applyDeltaBatch, DeltaBatcher } from '../src/shared/stream-batch';
import { addUsage, formatTokenCount, readTokenUsage, totalUsage, usageSince } from '../src/shared/usage';
import { formatBytes } from '../src/shared/storage';
import type { ParliamentMessage, ParliamentSession } from '../src/shared/types';
import { compactLogEvent, ParliamentStore } from '../src/main/storage/store';
import { buildStorageReport, pathSize } from '../src/main/storage/storage-report';
import { hasCompleteProtocolBlock } from '../src/main/orchestrator/parser';
import { extractOpenAiStreamChunk } from '../src/main/harnesses/custom-api-adapter';
import { parseStreamJsonLine } from '../src/main/harnesses/stream-json-session';

function message(id: string, content = ''): ParliamentMessage {
  return {
    id, sessionId: 's1', round: 1, phase: 'critique_refine', senderType: 'agent', senderName: id,
    content, thinking: '', toolEvents: [], createdAt: 1,
  };
}

function session(id: string, messages: ParliamentMessage[]): ParliamentSession {
  return {
    id, title: id, topic: '', acceptanceCriteria: '', workspaceDir: '', maxRounds: 3, currentRound: 1, phase: 'critique_refine',
    members: [], moderatorId: '', messages, votes: {}, deliverable: null, deliverableHistory: [], createdAt: 1, updatedAt: 1,
  };
}

describe('streamed text batching', () => {
  it('folds many deltas into one update and leaves untouched messages as they were', () => {
    const batcher = new DeltaBatcher();
    for (const delta of ['一', '二', '三']) batcher.add({ type: 'message_delta', sessionId: 's1', messageId: 'b', delta });
    batcher.add({ type: 'thinking_delta', sessionId: 's1', messageId: 'b', delta: '想' });
    expect(batcher.add({ type: 'phase_changed', sessionId: 's1', phase: 'consensus_gate' } as never)).toBe(false);
    expect(batcher.size).toBe(1);

    const a = message('a', '已完成');
    const other = session('s2', [message('x')]);
    const before = [session('s1', [a, message('b', '零')]), other];
    const after = applyDeltaBatch(before, batcher.take());
    expect(batcher.size).toBe(0);
    expect(after[0].messages[1]).toMatchObject({ content: '零一二三', thinking: '想', streaming: true });
    expect(after[0].messages[0]).toBe(a);
    expect(after[1]).toBe(other);
  });
});

describe('token usage', () => {
  it('reads the shapes each engine reports', () => {
    // Claude Code result: cache reads and writes sit apart from input_tokens
    expect(readTokenUsage({ type: 'result', usage: { input_tokens: 10, cache_read_input_tokens: 900, cache_creation_input_tokens: 90, output_tokens: 50 } }))
      .toEqual({ input: 1000, output: 50, cached: 900 });
    // Codex thread totals
    expect(readTokenUsage({ inputTokens: 5000, cachedInputTokens: 4000, outputTokens: 300, reasoningOutputTokens: 120 }))
      .toEqual({ input: 5000, output: 300, cached: 4000, reasoning: 120 });
    // OpenAI-compatible / DeepSeek API
    expect(readTokenUsage({ usage: { prompt_tokens: 800, completion_tokens: 40, prompt_cache_hit_tokens: 600 } }))
      .toEqual({ input: 800, output: 40, cached: 600 });
    // Gemini usage metadata: thinking counted apart from the visible output
    expect(readTokenUsage({ usageMetadata: { promptTokenCount: 70, candidatesTokenCount: 20, thoughtsTokenCount: 30 } }))
      .toEqual({ input: 70, output: 50, reasoning: 30 });
    expect(readTokenUsage({ type: 'text', text: 'hi' })).toBeUndefined();
  });

  it('turns running totals into one turn and sums turns', () => {
    expect(usageSince({ input: 9000, output: 500, cached: 7000 }, { input: 5000, output: 300, cached: 4000 }))
      .toEqual({ input: 4000, output: 200, cached: 3000 });
    expect(addUsage({ input: 1, output: 2 }, { input: 3, output: 4, cached: 1 })).toEqual({ input: 4, output: 6, cached: 1 });
    expect(totalUsage([{}, { usage: { input: 10, output: 1 } }, { usage: { input: 5, output: 2 } }])).toEqual({ input: 15, output: 3 });
    expect(totalUsage([{}])).toBeUndefined();
    expect([formatTokenCount(950), formatTokenCount(12_400), formatTokenCount(3_250_000)]).toEqual(['950', '12.4k', '3.25M']);
  });

  it('picks usage off the final events of the stream-json and OpenAI-compatible engines', () => {
    const result = parseStreamJsonLine(JSON.stringify({ type: 'result', subtype: 'success', result: '好', usage: { input_tokens: 3, output_tokens: 4 } }));
    expect(result).toMatchObject({ done: true, usage: { input: 3, output: 4 } });
    expect(extractOpenAiStreamChunk(JSON.stringify({ choices: [], usage: { prompt_tokens: 12, completion_tokens: 6 } })))
      .toEqual({ usage: { input: 12, output: 6 } });
  });
});

describe('protocol completion', () => {
  it('recognizes a closed vote, control or floor block and nothing less', () => {
    expect(hasCompleteProtocolBlock('看过了。\n```parliament_vote\n{"verdict":"approve","summary":"好","blockingObjections":[]}\n```')).toBe(true);
    expect(hasCompleteProtocolBlock('```parliament_floor\n{"speak": false}\n```')).toBe(true);
    expect(hasCompleteProtocolBlock('```parliament_vote\n{"verdict":"approve","summary":"好"')).toBe(false);
    expect(hasCompleteProtocolBlock('只是一段普通的发言。')).toBe(false);
  });
});

describe('storage', () => {
  let directory: string;
  beforeEach(() => { directory = mkdtempSync(path.join(tmpdir(), 'parliament-storage-')); });
  afterEach(() => rmSync(directory, { recursive: true, force: true }));

  it('keeps streamed text and full snapshots out of the activity log', () => {
    expect(compactLogEvent({ type: 'message_delta', sessionId: 's', messageId: 'm', delta: 'x' })).toBeNull();
    expect(compactLogEvent({ type: 'session_updated', session: session('s1', [message('a', '很长的内容')]) }))
      .toEqual({ type: 'session_updated', sessionId: 's1', phase: 'critique_refine', round: 1, node: undefined });
    const store = new ParliamentStore(directory);
    store.appendEvent('s1', { type: 'message_delta', sessionId: 's1', messageId: 'm', delta: 'x' });
    expect(existsSync(store.sessionFiles('s1').log)).toBe(false);
    store.appendEvent('s1', { type: 'phase_changed', sessionId: 's1', phase: 'completed' } as never);
    expect(readFileSync(store.sessionFiles('s1').log, 'utf8')).toContain('phase_changed');
    expect(store.clearActivityLogs()).toBe(1);
    expect(existsSync(store.sessionFiles('s1').log)).toBe(false);
  });

  it('measures each kind and discussion, and deletes a discussion with its own workspace only', async () => {
    const store = new ParliamentStore(directory);
    const workspace = store.managedWorkspace('s1')!;
    writeFileSync(path.join(workspace, 'notes.md'), 'x'.repeat(2048));
    store.saveSession({ ...session('s1', [message('a', '内容')]), workspaceDir: workspace, workspaceManaged: true });
    const chosen = path.join(directory, 'my-project');
    mkdirSync(chosen);
    writeFileSync(path.join(chosen, 'keep.txt'), 'keep');
    store.saveSession({ ...session('s2', []), workspaceDir: chosen });

    const logs = path.join(directory, 'logs');
    mkdirSync(logs);
    writeFileSync(path.join(logs, 'main.log'), 'y'.repeat(300));
    const report = await buildStorageReport({
      store, attachments: path.join(directory, 'attachments'), engines: path.join(directory, 'engines'),
      logs, updateCache: path.join(directory, 'updater'), webCaches: [],
    });
    expect(report.items.find(item => item.id === 'sessions')).toMatchObject({ count: 2 });
    expect(report.items.find(item => item.id === 'systemLogs')).toMatchObject({ count: 1, bytes: 300, path: logs });
    expect(report.items.find(item => item.id === 'workspaces')?.bytes).toBe(2048);
    expect(report.sessions[0]).toMatchObject({ id: 's1', workspaceBytes: 2048 });
    expect(report.sessions[0].bytes).toBeGreaterThan(2048);

    store.deleteSession('s1');
    store.deleteSession('s2');
    expect(existsSync(workspace)).toBe(false);
    expect(existsSync(path.join(chosen, 'keep.txt'))).toBe(true);
    expect(await pathSize(path.join(directory, 'missing'))).toBe(0);
    expect(formatBytes(52_428_800)).toBe('50 MB');
  });
});
