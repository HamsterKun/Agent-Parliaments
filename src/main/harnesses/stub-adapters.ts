import type { HarnessId, HarnessStatus, ModelInfo } from '../../shared/types';
import { findOnPath } from './codex-adapter';
import type { HarnessAdapter, HarnessAgentSession } from './types';

abstract class StubAdapter implements HarnessAdapter {
  abstract readonly id: HarnessId;
  abstract readonly name: string;
  abstract readonly shortName: string;
  protected abstract readonly command: string;
  protected abstract readonly models: ModelInfo[];

  async probe(): Promise<HarnessStatus> {
    return {
      id: this.id, name: this.name, shortName: this.shortName, availability: 'coming_soon',
      binaryPath: findOnPath(this.command, true), models: this.models, checkedAt: Date.now(),
    };
  }

  async createSession(): Promise<HarnessAgentSession> {
    throw new Error(`${this.name} integration is coming soon`);
  }
}

export class ClaudeStubAdapter extends StubAdapter {
  readonly id = 'claude';
  readonly name = 'Claude Code';
  readonly shortName = 'Claude';
  protected readonly command = 'claude';
  protected readonly models: ModelInfo[] = [];
}

export class DeepSeekStubAdapter extends StubAdapter {
  readonly id = 'deepseek';
  readonly name = 'DeepSeek Harness';
  readonly shortName = 'DeepSeek';
  protected readonly command = 'dsh';
  protected readonly models: ModelInfo[] = [];
}
