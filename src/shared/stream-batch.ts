import type { ParliamentSession, ParliamentStreamEvent } from './types';

/** Text streamed into one message since the last flush. */
export interface PendingDelta {
  sessionId: string;
  messageId: string;
  content: string;
  thinking: string;
}

/**
 * Collects message and thinking deltas so the UI applies them once per frame instead of once per token:
 * a long reply streams thousands of deltas, and each separate update re-rendered the whole conversation.
 */
export class DeltaBatcher {
  private readonly pending = new Map<string, PendingDelta>();

  /** Queues a delta event; returns false for every other event, which the caller applies itself. */
  add(event: ParliamentStreamEvent): boolean {
    if (event.type !== 'message_delta' && event.type !== 'thinking_delta') return false;
    const key = `${event.sessionId}\u0000${event.messageId}`;
    let entry = this.pending.get(key);
    if (!entry) {
      entry = { sessionId: event.sessionId, messageId: event.messageId, content: '', thinking: '' };
      this.pending.set(key, entry);
    }
    if (event.type === 'message_delta') entry.content += event.delta;
    else entry.thinking += event.delta;
    return true;
  }

  get size(): number {
    return this.pending.size;
  }

  /** Hands over everything queued so far, in arrival order, and starts a new batch. */
  take(): PendingDelta[] {
    const entries = [...this.pending.values()];
    this.pending.clear();
    return entries;
  }
}

/** Appends a batch of deltas, touching only the sessions and messages it names. */
export function applyDeltaBatch(sessions: ParliamentSession[], entries: PendingDelta[]): ParliamentSession[] {
  if (!entries.length) return sessions;
  const bySession = new Map<string, Map<string, PendingDelta>>();
  for (const entry of entries) {
    let messages = bySession.get(entry.sessionId);
    if (!messages) bySession.set(entry.sessionId, messages = new Map());
    messages.set(entry.messageId, entry);
  }
  return sessions.map(session => {
    const messages = bySession.get(session.id);
    if (!messages) return session;
    return {
      ...session,
      messages: session.messages.map(message => {
        const entry = messages.get(message.id);
        if (!entry) return message;
        return {
          ...message,
          content: message.content + entry.content,
          thinking: message.thinking + entry.thinking,
          streaming: true,
        };
      }),
    };
  });
}
