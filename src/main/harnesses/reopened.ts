import type { TurnCallbacks, TurnResult } from './types';

/**
 * The first turn in a conversation reopened by id, for CLIs that only say it is gone once they are given a prompt.
 * If that turn fails before anything came back, the conversation is taken to be lost and a new one is begun.
 */
export class Reopened {
  private unproven: boolean;

  /** @param forget drops the old id, so the next run begins a new conversation */
  constructor(resumeId: string | undefined, private readonly forget: () => void) {
    this.unproven = Boolean(resumeId);
  }

  async send(
    prompt: string, callbacks: TurnCallbacks, signal: AbortSignal | undefined,
    run: (prompt: string, callbacks: TurnCallbacks) => Promise<TurnResult>,
  ): Promise<TurnResult> {
    if (!this.unproven) return run(prompt, callbacks);
    let heard = false;
    try {
      const result = await run(prompt, {
        ...callbacks,
        onDelta: delta => { heard = true; callbacks.onDelta?.(delta); },
        onThinking: delta => { heard = true; callbacks.onThinking?.(delta); },
        onToolActivity: activity => { heard = true; callbacks.onToolActivity?.(activity); },
      });
      if (!result.aborted) this.unproven = false;
      return result;
    } catch (error) {
      if (heard || signal?.aborted) throw error;
      this.unproven = false;
      this.forget();
      return run(callbacks.restartPrompt ?? prompt, callbacks);
    }
  }
}
