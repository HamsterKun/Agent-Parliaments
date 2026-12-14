import fs from 'node:fs';
import path from 'node:path';
import { gt, valid } from 'semver';
import { logger } from './logger';

/** Keep the highest version shown, even across rollbacks. Older builds only created the sessions directory. */
export class WhatsNew {
  private readonly file: string;
  private pending = false;

  constructor(dataDir: string, private readonly version: string) {
    let seen: string | null = null;
    this.file = path.join(dataDir, 'release-history.json');
    try {
      if (fs.existsSync(this.file)) {
        const stored = JSON.parse(fs.readFileSync(this.file, 'utf8'));
        seen = valid(stored?.seen);
      }
    } catch (error) {
      logger.warn('update', 'Cannot read release history', error);
    }
    this.pending = seen ? gt(version, seen) : fs.existsSync(path.join(dataDir, 'sessions'));
    if (!seen && !this.pending) this.saveVersion();
  }

  get(): string | null {
    return this.pending ? this.version : null;
  }

  markShown(): void {
    if (!this.pending) return;
    this.pending = false;
    this.saveVersion();
  }

  private saveVersion(): void {
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      fs.writeFileSync(this.file, JSON.stringify({ seen: this.version }));
    } catch (error) {
      logger.warn('update', 'Cannot save release history', error);
    }
  }
}
