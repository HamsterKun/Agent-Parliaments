import { execFile, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { CodeChangedFile, CodeChanges, CodeCheckResult } from '../../shared/types';

/**
 * What a code session's changes are measured against, without touching the user's repository state.
 *
 * Snapshots are trees written through a throwaway index (GIT_INDEX_FILE), so the user's index, branch, stash and
 * working tree are never modified. A workspace inside a git repository uses that repository's object store (and its
 * .gitignore); any other folder gets a private repository in the app's data, so no `.git` is ever added to it.
 */
interface GitTarget {
  /** Where git commands run: the repository's top level, or the workspace itself for a private store */
  cwd: string;
  /** Extra arguments that select the private store */
  base: string[];
  /** The workspace, relative to `cwd`, in git's forward-slash form ('' when it is the top level) */
  prefix: string;
}

const GIT_TIMEOUT_MS = 120_000;
const PATCH_LIMIT = 400_000;
/** Kept out of a private store: dependencies and build output nobody wants counted as "changes" */
const PRIVATE_EXCLUDES = [
  'node_modules/', '.venv/', 'venv/', '__pycache__/', '.pytest_cache/', 'dist/', 'build/', 'out/', 'target/', '.next/',
  '.turbo/', '.cache/', 'coverage/', '.gradle/', '.idea/', '.vs/', '*.log', '.DS_Store', 'Thumbs.db',
];

function run(args: string[], cwd: string, env?: NodeJS.ProcessEnv, maxBuffer = 64 * 1024 * 1024): Promise<string> {
  return new Promise((resolve, reject) => {
    // Byte-exact snapshots: with line-ending conversion on (core.autocrlf, common on Windows) a revert would write
    // files back with different line endings than they had.
    execFile('git', ['-c', 'core.autocrlf=false', '-c', 'core.safecrlf=false', ...args], {
      cwd, env: { ...process.env, ...env, GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C' }, windowsHide: true, timeout: GIT_TIMEOUT_MS, maxBuffer,
    }, (error, stdout, stderr) => {
      if (error) reject(new Error((stderr || error.message).trim()));
      else resolve(stdout);
    });
  });
}

const tempIndex = () => path.join(os.tmpdir(), `agent-parliaments-index-${randomUUID()}`);

export class WorkspaceGit {
  /** @param historyDir where the private store of a folder outside any repository goes */
  private readonly workspace: string;

  constructor(workspace: string, private readonly historyDir: string) {
    this.workspace = path.resolve(workspace);
  }

  private target?: Promise<GitTarget>;

  private resolveTarget(): Promise<GitTarget> {
    this.target ??= (async () => {
      try {
        const reported = (await run(['rev-parse', '--show-toplevel'], this.workspace)).trim();
        // git answers with forward slashes; compare and join in the platform's form
        const top = reported ? path.resolve(reported) : '';
        if (top) {
          const prefix = (await run(['rev-parse', '--show-prefix'], this.workspace)).trim().replace(/\/$/, '');
          return { cwd: top, base: [], prefix };
        }
      } catch { /* Not a repository: use a private store. */ }
      if (!fs.existsSync(path.join(this.historyDir, 'HEAD'))) {
        fs.mkdirSync(this.historyDir, { recursive: true });
        await run(['init', '--quiet'], this.workspace, { GIT_DIR: this.historyDir });
        fs.mkdirSync(path.join(this.historyDir, 'info'), { recursive: true });
        fs.writeFileSync(path.join(this.historyDir, 'info', 'exclude'), `${PRIVATE_EXCLUDES.join('\n')}\n`);
      }
      return { cwd: this.workspace, base: [`--git-dir=${this.historyDir}`, `--work-tree=${this.workspace}`], prefix: '' };
    })();
    this.target.catch(() => { this.target = undefined; });
    return this.target;
  }

  /** Whether the workspace sits inside a git repository (otherwise a private store is used) */
  async inRepository(): Promise<boolean> {
    return !(await this.resolveTarget()).base.length;
  }

  /** Writes the workspace's current files as a tree and returns its id; nothing the user sees changes. */
  async snapshot(): Promise<string> {
    const target = await this.resolveTarget();
    const index = tempIndex();
    const env = { GIT_INDEX_FILE: index };
    try {
      const hasHead = await run([...target.base, 'rev-parse', '--verify', '--quiet', 'HEAD'], target.cwd).then(() => true, () => false);
      await run([...target.base, 'read-tree', ...(hasHead ? ['HEAD'] : ['--empty'])], target.cwd, env);
      await run([...target.base, 'add', '--all', '--', target.prefix || '.'], target.cwd, env);
      return (await run([...target.base, 'write-tree'], target.cwd, env)).trim();
    } finally {
      fs.rmSync(index, { force: true });
    }
  }

  /** Takes the baseline and pins it under a ref, so garbage collection keeps it for as long as the session lives. */
  async baseline(sessionId: string): Promise<string> {
    const target = await this.resolveTarget();
    const tree = await this.snapshot();
    const identity = { GIT_AUTHOR_NAME: 'Agent Parliaments', GIT_AUTHOR_EMAIL: 'agent-parliaments@localhost',
      GIT_COMMITTER_NAME: 'Agent Parliaments', GIT_COMMITTER_EMAIL: 'agent-parliaments@localhost' };
    try {
      const commit = (await run([...target.base, 'commit-tree', tree, '-m', 'Agent Parliaments baseline'], target.cwd, identity)).trim();
      await run([...target.base, 'update-ref', baselineRef(sessionId), commit], target.cwd);
    } catch { /* Only protects against gc; the tree itself is enough. */ }
    return tree;
  }

  private relative(target: GitTarget, file: string): string {
    return target.prefix && file.startsWith(`${target.prefix}/`) ? file.slice(target.prefix.length + 1) : file;
  }

  /** Everything changed in the workspace since `base`, with the patch (cut at `patchLimit` characters). */
  async changes(base: string, patchLimit = PATCH_LIMIT): Promise<CodeChanges> {
    const target = await this.resolveTarget();
    const current = await this.snapshot();
    if (current === base) return { files: [], patch: '', truncated: false, added: 0, removed: 0 };
    const diff = [...target.base, 'diff', '--no-renames', '--no-color', '--no-ext-diff', base, current];
    const [numstat, status, patch] = await Promise.all([
      run([...diff, '--numstat', '-z'], target.cwd),
      run([...diff, '--name-status', '-z'], target.cwd),
      run(diff, target.cwd).catch(() => ''),
    ]);
    const kinds = new Map<string, CodeChangedFile['status']>();
    const statusParts = status.split('\0').filter(Boolean);
    for (let i = 0; i + 1 < statusParts.length; i += 2) {
      const code = statusParts[i][0];
      kinds.set(statusParts[i + 1], code === 'A' ? 'added' : code === 'D' ? 'deleted' : 'modified');
    }
    const files: CodeChangedFile[] = numstat.split('\0').filter(Boolean).map(line => {
      const [added, removed, ...rest] = line.split('\t');
      const file = rest.join('\t');
      const binary = added === '-';
      return {
        path: this.relative(target, file), status: kinds.get(file) ?? 'modified',
        added: binary ? 0 : Number(added) || 0, removed: binary ? 0 : Number(removed) || 0, ...(binary ? { binary } : {}),
      };
    });
    return {
      files,
      patch: patch.length > patchLimit ? patch.slice(0, patchLimit) : patch,
      truncated: patch.length > patchLimit,
      added: files.reduce((sum, file) => sum + file.added, 0),
      removed: files.reduce((sum, file) => sum + file.removed, 0),
    };
  }

  /**
   * Puts every file changed since `base` back as it was: changed and deleted files are restored, files added since
   * are removed. Files nobody touched are left alone. Returns how many files were put back.
   */
  async revert(base: string): Promise<number> {
    const target = await this.resolveTarget();
    const current = await this.snapshot();
    if (current === base) return 0;
    const status = await run([...target.base, 'diff', '--no-renames', '--name-status', '-z', base, current], target.cwd);
    const parts = status.split('\0').filter(Boolean);
    const restore: string[] = [];
    const remove: string[] = [];
    for (let i = 0; i + 1 < parts.length; i += 2) (parts[i][0] === 'A' ? remove : restore).push(parts[i + 1]);

    const workTree = target.base.length ? this.workspace : target.cwd;
    for (const file of remove) {
      const full = path.join(workTree, file);
      fs.rmSync(full, { force: true });
      // Drop folders the removed files leave empty, but never the workspace itself
      for (let dir = path.dirname(full); dir.startsWith(this.workspace) && dir !== this.workspace; dir = path.dirname(dir)) {
        try { fs.rmdirSync(dir); } catch { break; }
      }
    }
    if (restore.length) {
      const index = tempIndex();
      try {
        const env = { GIT_INDEX_FILE: index };
        await run([...target.base, 'read-tree', base], target.cwd, env);
        // A long list goes through stdin-free batches to stay under the command-line limit
        for (let i = 0; i < restore.length; i += 200) {
          await run([...target.base, 'checkout-index', '--force', '--', ...restore.slice(i, i + 200)], target.cwd, env);
        }
      } finally {
        fs.rmSync(index, { force: true });
      }
    }
    return restore.length + remove.length;
  }

  /** Removes the baseline ref (and a private store) when the session is deleted. */
  async forget(sessionId: string): Promise<void> {
    const target = await this.resolveTarget().catch(() => undefined);
    if (target && !target.base.length) await run(['update-ref', '-d', baselineRef(sessionId)], target.cwd).catch(() => undefined);
    fs.rmSync(this.historyDir, { recursive: true, force: true });
  }
}

const baselineRef = (sessionId: string) => `refs/agent-parliaments/${sessionId.replace(/[^a-zA-Z0-9_-]/g, '_')}/baseline`;

/** Picks the project's test command from the files at its root; undefined when nothing recognisable is there. */
export function detectCheckCommand(dir: string): string | undefined {
  const has = (name: string) => fs.existsSync(path.join(dir, name));
  if (has('package.json')) {
    try {
      const scripts = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')).scripts ?? {};
      const test = typeof scripts.test === 'string' ? scripts.test : '';
      // npm init's placeholder always fails, so it is not a real test suite
      if (test && !/no test specified/i.test(test)) {
        const runner = has('pnpm-lock.yaml') ? 'pnpm' : has('yarn.lock') ? 'yarn' : has('bun.lockb') || has('bun.lock') ? 'bun' : 'npm';
        return `${runner} test`;
      }
      if (typeof scripts.build === 'string') return `${has('pnpm-lock.yaml') ? 'pnpm' : has('yarn.lock') ? 'yarn' : 'npm'} run build`;
    } catch { /* Unreadable package.json: try the others. */ }
  }
  if (has('Cargo.toml')) return 'cargo test';
  if (has('go.mod')) return 'go test ./...';
  if (has('pytest.ini') || has('pyproject.toml') || has('setup.cfg') || has('tox.ini')) return 'python -m pytest';
  if (has('pom.xml')) return 'mvn -q test';
  if (has('gradlew') || has('gradlew.bat')) return process.platform === 'win32' ? 'gradlew.bat test' : './gradlew test';
  if (has('Makefile')) return 'make test';
  return undefined;
}

const OUTPUT_LIMIT = 16_000;

function killTree(pid: number | undefined): void {
  if (!pid) return;
  if (process.platform === 'win32') {
    execFile('taskkill.exe', ['/PID', String(pid), '/T', '/F'], { windowsHide: true }, () => undefined);
  } else {
    try { process.kill(-pid, 'SIGKILL'); } catch { try { process.kill(pid, 'SIGKILL'); } catch { /* Already gone. */ } }
  }
}

/** Runs a check command in the workspace through the shell, keeping the end of its output. */
export function runCheckCommand(dir: string, command: string, timeoutMs: number, signal?: AbortSignal): Promise<CodeCheckResult> {
  const startedAt = Date.now();
  return new Promise(resolve => {
    let output = '';
    let timedOut = false;
    let settled = false;
    const child = spawn(command, {
      cwd: dir, shell: true, windowsHide: true, detached: process.platform !== 'win32',
      env: { ...process.env, CI: '1', FORCE_COLOR: '0', NO_COLOR: '1' },
    });
    const keep = (chunk: Buffer) => {
      output += chunk.toString('utf8');
      if (output.length > OUTPUT_LIMIT * 2) output = output.slice(-OUTPUT_LIMIT);
    };
    child.stdout?.on('data', keep);
    child.stderr?.on('data', keep);
    const finish = (exitCode: number | null, error?: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      const text = output.length > OUTPUT_LIMIT ? `…${output.slice(-OUTPUT_LIMIT)}` : output;
      resolve({
        command, exitCode, passed: exitCode === 0 && !timedOut && !error,
        output: text.replace(/\x1b\[[0-9;]*[A-Za-z]/g, '').trimEnd(),
        durationMs: Date.now() - startedAt, ...(timedOut ? { timedOut } : {}), ...(error ? { error } : {}),
        finishedAt: Date.now(),
      });
    };
    const timer = setTimeout(() => { timedOut = true; killTree(child.pid); }, timeoutMs);
    const onAbort = () => { killTree(child.pid); finish(null, 'aborted'); };
    signal?.addEventListener('abort', onAbort, { once: true });
    child.on('error', error => finish(null, error.message));
    child.on('close', code => finish(code));
  });
}
