import fs from 'node:fs';
import path from 'node:path';
import type { ParliamentSession, ParliamentStreamEvent } from '../../shared/types';

export class ParliamentStore {
  private readonly baseDir: string;
  private readonly sessionsDir: string;
  private readonly eventsDir: string;

  constructor(baseDir: string) {
    this.baseDir = path.resolve(baseDir);
    this.sessionsDir = path.join(this.baseDir, 'sessions');
    this.eventsDir = path.join(this.baseDir, 'events');
    fs.mkdirSync(this.sessionsDir, { recursive: true });
    fs.mkdirSync(this.eventsDir, { recursive: true });
  }

  private sessionFile(sessionId: string): string {
    const safe = sessionId.replace(/[^a-zA-Z0-9_-]/g, '_');
    return path.join(this.sessionsDir, `${safe}.json`);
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

  appendEvent(sessionId: string, event: ParliamentStreamEvent): void {
    const line = JSON.stringify({ ts: Date.now(), event }) + '\n';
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
    return existed;
  }
}
