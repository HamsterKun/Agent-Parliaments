/** App self-update state, shared by the main-process UpdateService and the top-bar update menu. */

export type UpdateStatus =
  /** Not a packaged build (dev mode): there is nothing to update */
  | 'unsupported'
  /** No check has finished yet */
  | 'idle'
  | 'checking'
  | 'up-to-date'
  /** A newer release exists and has not been downloaded */
  | 'available'
  | 'downloading'
  /** The installer is on disk; restarting installs it */
  | 'downloaded'
  | 'error';

export interface UpdateProgress {
  /** 0–100 */
  percent: number;
  transferred: number;
  total: number;
  bytesPerSecond: number;
}

export interface UpdateState {
  status: UpdateStatus;
  currentVersion: string;
  /** Version of the newer release, once one has been found */
  version?: string;
  /** Release notes as plain text */
  releaseNotes?: string;
  /** ISO date of the newer release */
  releaseDate?: string;
  progress?: UpdateProgress;
  error?: string;
  /** When the last check finished, ms since epoch */
  checkedAt?: number;
  /** The user asked to install: the app restarts as soon as the download finishes */
  installRequested?: boolean;
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'" };

/**
 * GitHub release notes arrive as rendered HTML (or, with full changelogs, as one note per version).
 * The update menu shows them as plain text: block tags become line breaks, list items get a bullet,
 * every other tag is dropped and entities are decoded. Nothing from the notes is rendered as HTML.
 */
export function releaseNotesText(
  notes: string | ReadonlyArray<{ version: string; note: string | null }> | null | undefined,
): string | undefined {
  if (!notes) return undefined;
  if (typeof notes !== 'string') {
    const parts = notes
      .map(item => ({ version: item.version, text: releaseNotesText(item.note) }))
      .filter(item => item.text);
    return parts.length ? parts.map(item => `v${item.version}\n${item.text}`).join('\n\n') : undefined;
  }
  const text = notes
    .replace(/\r\n?/g, '\n')
    .replace(/<\s*(script|style)[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi, '')
    .replace(/<\s*li[^>]*>/gi, '\n• ')
    .replace(/<\s*br\s*\/?>/gi, '\n')
    .replace(/<\s*\/?\s*(p|div|ul|ol|h[1-6]|pre|blockquote|table|tr)[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&(#\d+|#x[0-9a-f]+|[a-z]+\d*);/gi, (entity, name: string) => {
      const lower = name.toLowerCase();
      if (lower.startsWith('#x')) return String.fromCodePoint(parseInt(lower.slice(2), 16));
      if (lower.startsWith('#') && lower !== '#39') return String.fromCodePoint(parseInt(lower.slice(1), 10));
      return ENTITIES[lower] ?? entity;
    })
    .split('\n')
    .map(line => line.replace(/[ \t]+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return text || undefined;
}

/** Keeps updater errors readable: the first line only (they can carry whole HTTP response bodies). */
export function updateErrorText(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  const firstLine = message.split(/\r?\n/).find(line => line.trim())?.trim() ?? message;
  return firstLine.length > 300 ? `${firstLine.slice(0, 297)}...` : firstLine;
}
