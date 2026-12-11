import { createInterface } from 'node:readline';
import { killHarnessTree, spawnHarness, type HarnessCommand } from './codex-adapter';

/** An absolute safety cap only: the orchestrator ends turns that go quiet much sooner */
const TURN_TIMEOUT = 30 * 60_000;

export interface OneShotOutcome {
  code: number | null;
  signal: NodeJS.Signals | null;
  /** The last few KB of stderr, for error messages */
  stderr: string;
  aborted: boolean;
}

/**
 * Runs one CLI process for one turn (for CLIs whose sessions are resumed by ID rather than kept open): writes the
 * prompt to stdin when given, hands every stdout line to `onLine`, and settles when the process exits.
 */
export function runOneShotTurn(options: {
  command: HarnessCommand;
  args: string[];
  cwd: string;
  stdin?: string;
  signal?: AbortSignal;
  onLine: (line: string) => void;
  /** Lets the session stop the process (interrupt / dispose) */
  onSpawn?: (stop: () => Promise<void>) => void;
}): Promise<OneShotOutcome> {
  return new Promise<OneShotOutcome>((resolve, reject) => {
    if (options.signal?.aborted) {
      resolve({ code: null, signal: null, stderr: '', aborted: true });
      return;
    }
    const child = spawnHarness(options.command, options.args, options.cwd);
    let stderr = '';
    let aborted = false;
    let settled = false;
    const stop = () => killHarnessTree(child);
    const finish = (outcome: { code: number | null; signal: NodeJS.Signals | null } | Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      options.signal?.removeEventListener('abort', onAbort);
      if (outcome instanceof Error) reject(outcome);
      else resolve({ ...outcome, stderr: stderr.trim(), aborted });
    };
    const onAbort = () => {
      aborted = true;
      void stop();
    };
    const timer = setTimeout(() => {
      void stop().finally(() => finish(new Error(`Turn timed out after ${TURN_TIMEOUT / 60_000} minutes`)));
    }, TURN_TIMEOUT);

    child.stderr.setEncoding('utf8').on('data', (text: string) => { stderr = (stderr + text).slice(-4_096); });
    createInterface({ input: child.stdout, crlfDelay: Infinity }).on('line', line => {
      if (!aborted && !settled) options.onLine(line);
    });
    child.on('error', error => finish(error));
    child.on('close', (code, signal) => finish({ code, signal }));
    options.signal?.addEventListener('abort', onAbort, { once: true });
    options.onSpawn?.(stop);

    child.stdin.on('error', () => { /* the CLI may exit before reading all of stdin */ });
    if (options.stdin !== undefined) child.stdin.end(options.stdin);
    else child.stdin.end();
  });
}

/** Pulls a session ID out of a JSON event, whatever the CLI calls the field */
export function sessionIdOf(event: Record<string, unknown>): string | undefined {
  for (const key of ['session_id', 'sessionId']) {
    const value = event[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return undefined;
}

/** Windows cannot spawn a .cmd/.bat shim without a shell: find the Node script an npm-style shim launches */
export function scriptBehindShim(shim: string, readFile: (file: string) => string): string | undefined {
  let content: string;
  try {
    content = readFile(shim);
  } catch {
    return undefined;
  }
  const match = /"%(?:~?dp0|_prog)%\\?([^"]+?\.(?:c?js|mjs))"/i.exec(content) ?? /"%dp0%\\([^"]+?\.(?:c?js|mjs))"/i.exec(content);
  if (!match) return undefined;
  const dir = shim.replace(/[\\/][^\\/]*$/, '');
  return `${dir}\\${match[1].replace(/^\\+/, '')}`;
}
