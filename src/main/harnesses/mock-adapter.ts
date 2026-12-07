import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { CONTROL_BLOCK_FENCE, VOTE_BLOCK_FENCE } from '../../shared/protocol';
import type { HarnessStatus, ModelInfo, ToolActivity } from '../../shared/types';
import type { HarnessAdapter, HarnessAgentSession, HarnessSessionConfig, TurnCallbacks, TurnResult } from './types';

const models: ModelInfo[] = [
  { id: 'council-sim-pro', displayName: 'Council Sim Pro', efforts: ['low', 'medium', 'high'], defaultEffort: 'medium' },
  { id: 'council-sim-fast', displayName: 'Council Sim Fast', efforts: ['low', 'medium', 'high'], defaultEffort: 'low' },
];

function response(prompt: string): string {
  const task = /^Parliament task: (\w+)/.exec(prompt)?.[1];
  const round = Number(/^Round: (\d+)/m.exec(prompt)?.[1] ?? '1');
  const topic = /# Topic\n([\s\S]*?)\n\n# Acceptance criteria/.exec(prompt)?.[1] ?? prompt;
  const criteria = /# Acceptance criteria\n([\s\S]*?)\n\n/.exec(prompt)?.[1];
  const candidate = /# Current deliverable\n([\s\S]*?)\n\n(?:# Prior member feedback|All voting members approved)/.exec(prompt)?.[1];
  const deliverableMarkdown = [
    '# 议会交付方案', `## 目标\n${topic}`, '## 实施步骤\n1. 确认负责人和最小交付范围。\n2. 先完成可演示的最小版本，再按验收结果迭代。',
    `## 验收\n${criteria && criteria !== '(none supplied)' ? `${criteria}\n\n` : ''}为每项标准记录验证步骤、预期结果与实际结果。检查正常流程、失败路径及恢复行为，复核未通过项后再交付。`,
    '## 风险与回退\n保留上一版可用产物。验收失败时停止发布，记录原因并回退，修复后重跑验收。',
  ].join('\n\n');
  if (task === 'vote' || task === 'blind_draft') {
    const approve = task === 'vote' && round > 1;
    const summary = approve ? '方案包含可执行步骤、验收与回退。' : '补上失败时的回退步骤，以及可重复执行的验收清单。';
    const proposal = task === 'blind_draft' ? '先确认最小交付范围，明确实施人和审查人。完成一次演示后，由审查人按清单逐项验收。\n\n' : '';
    return `${proposal}${summary}\n\n\`\`\`${VOTE_BLOCK_FENCE}\n${JSON.stringify({
      verdict: approve ? 'approve' : 'request_changes', summary, blockingObjections: approve ? [] : [summary],
    })}\n\`\`\``;
  }
  if (task === 'critique') return '请给每项验收标准配一项可复查的结果，并明确失败后如何恢复到上一版。';
  if (task === 'moderate' || task === 'finalize') {
    const action = task === 'finalize' ? 'FINALIZE' : round === 1 ? 'CONTINUE' : 'CALL_VOTE';
    const summary = action === 'FINALIZE' ? '全员通过，交付最终方案。'
      : action === 'CONTINUE' ? '合并初稿，下一轮重点复核验收与回退。' : '已合并修订，提交全员表决。';
    return `${summary}\n\n\`\`\`${CONTROL_BLOCK_FENCE}\n${JSON.stringify({
      action, summary, deliverableMarkdown: task === 'finalize' ? candidate ?? deliverableMarkdown
        : round === 1 ? `# 初稿\n\n${topic}\n\n先划定最小交付范围，下一轮补齐验收与回退。` : deliverableMarkdown,
      finalReason: action === 'FINALIZE' ? summary : undefined,
    })}\n\`\`\``;
  }
  return deliverableMarkdown;
}

class MockSession implements HarnessAgentSession {
  readonly harnessId = 'mock';
  private controller?: AbortController;
  private disposed = false;

  constructor(readonly modelId: string, readonly effort: HarnessSessionConfig['effort'], private readonly onDispose: () => void) {}

  async sendTurn(prompt: string, callbacks: TurnCallbacks = {}, signal?: AbortSignal): Promise<TurnResult> {
    if (this.disposed) throw new Error('Simulator session closed');
    if (this.controller) throw new Error('A simulator turn is already active');
    const result: TurnResult = { text: '', thinking: '', toolEvents: [] };
    if (signal?.aborted) return { ...result, aborted: true };
    const controller = new AbortController();
    const abort = () => controller.abort();
    this.controller = controller;
    signal?.addEventListener('abort', abort, { once: true });
    try {
      for (const part of ['读取本轮议题。', '检查验收条件。']) {
        await delay(2, undefined, { signal: controller.signal });
        result.thinking += part;
        callbacks.onThinking?.(part);
      }
      const activity: ToolActivity = { id: randomUUID(), kind: 'plan', text: '比对方案与验收条件', timestamp: Date.now() };
      result.toolEvents.push(activity);
      callbacks.onToolActivity?.(activity);
      for (const part of response(prompt).match(/[\s\S]{1,32}/gu) ?? []) {
        await delay(2, undefined, { signal: controller.signal });
        result.text += part;
        callbacks.onDelta?.(part);
      }
    } catch (error) {
      if (!controller.signal.aborted) throw error;
      result.aborted = true;
    } finally {
      signal?.removeEventListener('abort', abort);
      this.controller = undefined;
    }
    return result;
  }

  async interrupt(): Promise<void> { this.controller?.abort(); }

  async dispose(): Promise<void> {
    this.disposed = true;
    await this.interrupt();
    this.onDispose();
  }
}

export class MockHarnessAdapter implements HarnessAdapter {
  readonly id = 'mock';
  readonly name = 'Council Simulator (离线演练)';
  readonly shortName = 'Simulator';
  private readonly sessions = new Set<MockSession>();

  async probe(): Promise<HarnessStatus> {
    return { id: this.id, name: this.name, shortName: this.shortName, availability: 'ready', models, checkedAt: Date.now() };
  }

  async createSession(config: HarnessSessionConfig): Promise<HarnessAgentSession> {
    const session = new MockSession(config.modelId, config.effort, () => this.sessions.delete(session));
    this.sessions.add(session);
    return session;
  }

  async dispose(): Promise<void> {
    await Promise.all([...this.sessions].map(session => session.dispose()));
  }
}
