import fs from 'node:fs';
import path from 'node:path';
import { inspect } from 'node:util';

export type LogLevel = 'info' | 'warn' | 'error';

const LOG_FILE = 'main.log';
/** Rotate past this size; main.log plus ROTATIONS older files are kept */
const MAX_BYTES = 5 * 1024 * 1024;
const ROTATIONS = 2;
const MAX_PENDING = 500;

let directory: string | undefined;
let pending: string[] = [];

/**
 * Strips secrets before anything reaches the log: bearer tokens, sk-/ak- style keys, and the values of
 * key-like fields (apiKey, token, secret, password, authorization) in JSON, YAML or key=value text.
 */
export function redactSecrets(text: string): string {
  return text
    .replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]{6,}/gi, '$1***')
    .replace(/\b((?:sk|ak|pk|rk)-)[A-Za-z0-9_-]{8,}/g, '$1***')
    .replace(
      /(["']?\b[\w-]*(?:api[-_]?key|apikey|access[-_]?token|refresh[-_]?token|secret|password|authorization)[\w-]*["']?\s*[:=]\s*)(["']?)[^"'\s,}\]]+\2/gi,
      '$1$2***$2',
    );
}

function describe(details: unknown): string {
  if (details instanceof Error) {
    const cause = (details as { cause?: unknown }).cause;
    return (details.stack ?? `${details.name}: ${details.message}`) + (cause ? `\n  cause: ${describe(cause)}` : '');
  }
  if (typeof details === 'string') return details;
  return inspect(details, { depth: 4, breakLength: Infinity, maxStringLength: 4000, maxArrayLength: 50 });
}

export function formatLogLine(level: LogLevel, scope: string, message: string, details?: unknown, now = new Date()): string {
  const extra = details === undefined ? '' : `\n  ${describe(details).replace(/\n/g, '\n  ')}`;
  return `${now.toISOString()} [${level.toUpperCase()}] [${scope}] ${redactSecrets(message)}${redactSecrets(extra)}\n`;
}

function rotate(file: string): void {
  let size = 0;
  try {
    size = fs.statSync(file).size;
  } catch {
    return;
  }
  if (size < MAX_BYTES) return;
  const base = file.replace(/\.log$/, '');
  fs.rmSync(`${base}.${ROTATIONS}.log`, { force: true });
  for (let index = ROTATIONS - 1; index >= 1; index--) {
    if (fs.existsSync(`${base}.${index}.log`)) fs.renameSync(`${base}.${index}.log`, `${base}.${index + 1}.log`);
  }
  fs.renameSync(file, `${base}.1.log`);
}

function write(line: string): void {
  if (!directory) {
    pending.push(line);
    if (pending.length > MAX_PENDING) pending.shift();
    return;
  }
  try {
    fs.mkdirSync(directory, { recursive: true });
    const file = path.join(directory, LOG_FILE);
    rotate(file);
    fs.appendFileSync(file, line, 'utf8');
  } catch {
    // Logging must never take the app down
  }
}

/** Starts writing to <dir>/main.log; anything logged earlier is flushed first. */
export function initLogger(logsDir: string): void {
  directory = logsDir;
  const early = pending;
  pending = [];
  for (const line of early) write(line);
}

export function logsDirectory(): string | undefined {
  return directory;
}

export function log(level: LogLevel, scope: string, message: string, details?: unknown): void {
  write(formatLogLine(level, scope, message, details));
}

/**
 * System log: what happens around the discussions (engine failures, CLI errors, installs, updates,
 * crashes). Conversations themselves are recorded per session in the activity log.
 */
export const logger = {
  info: (scope: string, message: string, details?: unknown) => log('info', scope, message, details),
  warn: (scope: string, message: string, details?: unknown) => log('warn', scope, message, details),
  error: (scope: string, message: string, details?: unknown) => log('error', scope, message, details),
};

/** Mirrors console.warn / console.error into the log, and records uncaught errors without changing how they behave. */
export function captureProcessOutput(): void {
  for (const level of ['warn', 'error'] as const) {
    const original = console[level].bind(console);
    console[level] = (...args: unknown[]) => {
      original(...args);
      const [first, ...rest] = args;
      // Electron reports every failed ipcMain.handle call here too; the IPC wrapper has logged it already
      if (typeof first === 'string' && first.startsWith('Error occurred in handler for ')) return;
      log(level, 'console', typeof first === 'string' ? first : describe(first), rest.length ? rest.map(describe).join(' ') : undefined);
    };
  }
  // The *Monitor event observes without replacing Electron's own handling (dialog / crash)
  process.on('uncaughtExceptionMonitor', error => logger.error('process', 'Uncaught exception', error));
  process.on('unhandledRejection', reason => logger.error('process', 'Unhandled promise rejection', reason));
}
