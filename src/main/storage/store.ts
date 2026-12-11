import fs from 'node:fs';
import path from 'node:path';
import type { ParliamentSession, ParliamentStreamEvent } from '../../shared/types';

/** What the activity log keeps of a stream event, or null for events it skips. */
export function compactLogEvent(event: ParliamentStreamEvent): object | null {
  if (event.type === 'message_delta' || event.type === 'thinking_delta') return null;
  if (event.type === 'session_updated') {
    const { session } = event;
    return { type: 'session_updated', sessionId: session.id, phase: session.phase, round: session.currentRound, node: session.currentNodeLabel };
  }
  return event;
}

export class ParliamentStore {
  private readonly baseDir: string;
  private readonly sessionsDir: string;
  private readonly eventsDir: string;
  private readonly workspacesDir: string;

  constructor(baseDir: string) {
    this.baseDir = path.resolve(baseDir);
    this.sessionsDir = path.join(this.baseDir, 'sessions');
    this.eventsDir = path.join(this.baseDir, 'events');
    this.workspacesDir = path.join(this.baseDir, 'workspaces');
    fs.mkdirSync(this.sessionsDir, { recursive: true });
    fs.mkdirSync(this.eventsDir, { recursive: true });
  }

  private sessionFile(sessionId: string): string {
    const safe = sessionId.replace(/[^a-zA-Z0-9_-]/g, '_');
    return path.join(this.sessionsDir, `${safe}.json`);
  }

  /** Where a discussion without a chosen folder works: its own folder under the app's data. */
  managedWorkspacePath(sessionId: string): string {
    return path.join(this.workspacesDir, sessionId.replace(/[^a-zA-Z0-9_-]/g, '_'));
  }

  /** Creates the discussion's own workspace; null if it cannot be created. */
  managedWorkspace(sessionId: string): string | null {
    const dir = this.managedWorkspacePath(sessionId);
    try {
      fs.mkdirSync(dir, { recursive: true });
      return dir;
    } catch {
      return null;
    }
  }

  /** A code session's private change history, for a workspace outside any git repository */
  codeHistoryPath(sessionId: string): string {
    return path.join(this.baseDir, 'code-history', `${sessionId.replace(/[^a-zA-Z0-9_-]/g, '_')}.git`);
  }

  get paths() {
    return { base: this.baseDir, sessions: this.sessionsDir, events: this.eventsDir, workspaces: this.workspacesDir };
  }

  sessionFiles(sessionId: string): { session: string; log: string; workspace: string } {
    return { session: this.sessionFile(sessionId), log: this.eventLogFile(sessionId), workspace: this.managedWorkspacePath(sessionId) };
  }

  /** Deletes every activity log; returns how many were removed. They are rebuilt from the next event on. */
  clearActivityLogs(): number {
    let removed = 0;
    for (const entry of fs.readdirSync(this.eventsDir)) {
      if (!entry.endsWith('.jsonl')) continue;
      try {
        fs.unlinkSync(path.join(this.eventsDir, entry));
        removed += 1;
      } catch {
        // A log another process holds open stays; it is small now that streamed text is not logged
      }
    }
    return removed;
  }

  private eventLogFile(sessionId: string): string {
    const safe = sessionId.replace(/[^a-zA-Z0-9_-]/g, '_');
    return path.join(this.eventsDir, `${safe}.jsonl`);
  }

  saveSession(session: ParliamentSession): void {
    const file = this.sessionFile(session.id);
    const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(session, null, 2), 'utf8');
    fs.renameSync(tmp, file);
  }

  /**
   * Appends to the session's activity log (a record for troubleshooting; the app never replays it).
   * Streamed text is left out, since the finished message carries all of it, and so are full-session
   * snapshots, which the session file already holds: together they made up most of a long run's log.
   */
  appendEvent(sessionId: string, event: ParliamentStreamEvent): void {
    const entry = compactLogEvent(event);
    if (!entry) return;
    const line = JSON.stringify({ ts: Date.now(), event: entry }) + '\n';
    fs.appendFileSync(this.eventLogFile(sessionId), line, 'utf8');
  }

  getSession(sessionId: string): ParliamentSession | null {
    const file = this.sessionFile(sessionId);
    if (!fs.existsSync(file)) return null;
    try {
      return JSON.parse(fs.readFileSync(file, 'utf8')) as ParliamentSession;
    } catch {
      return null;
    }
  }

  listSessions(): ParliamentSession[] {
    if (!fs.existsSync(this.sessionsDir)) return [];
    const sessions: ParliamentSession[] = [];
    for (const entry of fs.readdirSync(this.sessionsDir)) {
      if (!entry.endsWith('.json')) continue;
      try {
        const raw = fs.readFileSync(path.join(this.sessionsDir, entry), 'utf8');
        sessions.push(JSON.parse(raw) as ParliamentSession);
      } catch {
        // Ignore corrupted individual files
      }
    }
    sessions.sort((a, b) => b.updatedAt - a.updatedAt);
    return sessions;
  }

  deleteSession(sessionId: string): boolean {
    const file = this.sessionFile(sessionId);
    const log = this.eventLogFile(sessionId);
    let existed = false;
    if (fs.existsSync(file)) {
      fs.unlinkSync(file);
      existed = true;
    }
    if (fs.existsSync(log)) {
      fs.unlinkSync(log);
    }
    // The discussion's own workspace goes with it; a folder the user chose is never touched.
    fs.rmSync(this.managedWorkspacePath(sessionId), { recursive: true, force: true });
    fs.rmSync(this.codeHistoryPath(sessionId), { recursive: true, force: true });
    return existed;
  }
}
