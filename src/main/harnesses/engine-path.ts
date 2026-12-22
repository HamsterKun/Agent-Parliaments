import { execFile } from 'node:child_process';
import path from 'node:path';
import { promisify } from 'node:util';
import { loginShell } from './harness-distributions';

export type Moves = Map<string, string | null>;

export function within(root: string, file: string): boolean {
  const rel = path.relative(root, file);
  return !path.isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + path.sep);
}

export function relocate(file: string, moves: Moves): string | null {
  for (const [from, to] of moves) {
    if (within(from, file)) return to && path.join(to, path.relative(from, file));
  }
  return file;
}

/** Keep ordering, quotes, variable references and unrelated PATH entries intact. */
export function remapPath(value: string, moves: Moves, directory?: [string, string]): string {
  return value.split(path.delimiter).flatMap(entry => {
    const raw = entry.trim().replace(/^"(.*)"$/, '$1');
    const expanded = raw.replace(/%([^%]+)%/g, (token, key) => process.env[key] ?? token);
    if (!path.isAbsolute(expanded)) return [entry];
    const rootEntry = directory && path.relative(directory[0], directory[1]) && !path.relative(directory[0], expanded);
    const next = rootEntry ? directory[1] : relocate(expanded, moves);
    if (!next) return [];
    return [next === expanded ? entry : entry.replace(raw, () => next)];
  }).join(path.delimiter);
}

// The installer never adds to the global PATH. Update only existing user entries, never machine PATH.
// Read the unexpanded registry value and preserve its type. Refuse to overwrite a concurrent edit.
async function userPath(change?: { before: string; after: string }, timeout = 15_000): Promise<string> {
  const script = `
    $ErrorActionPreference = 'Stop'
    $key = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Environment', ${change ? '$true' : '$false'})
    if (!$key) { return }
    $raw = [string]$key.GetValue('Path', '', [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)
    $encoded = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($raw))
    if ($env:AP_PATH_WRITE) {
      if ($encoded -cne [string]$env:AP_PATH_BEFORE) { throw 'PATH changed during migration' }
      $next = [Text.Encoding]::Unicode.GetString([Convert]::FromBase64String([string]$env:AP_PATH_AFTER))
      $key.SetValue('Path', $next, $key.GetValueKind('Path'))
      # Notify Explorer so new terminals inherit the change.
      try {
        Add-Type -Namespace AP -Name EnvironmentNotify -MemberDefinition @"
[DllImport("user32.dll", CharSet=CharSet.Unicode)]
public static extern IntPtr SendMessageTimeout(IntPtr window, uint message, UIntPtr wParam, string lParam, uint flags, uint timeout, out UIntPtr result);
"@
        $result = [UIntPtr]::Zero
        [void][AP.EnvironmentNotify]::SendMessageTimeout([IntPtr]65535, 26, [UIntPtr]::Zero, 'Environment', 2, 500, [ref]$result)
      } catch {}
    } else { [Console]::Write($encoded) }
  `;
  const encode = (s: string) => Buffer.from(s, 'utf16le').toString('base64');
  const { stdout } = await promisify(execFile)(loginShell(), [
    '-NoProfile', '-NonInteractive', '-EncodedCommand', encode(script),
  ], {
    windowsHide: true, timeout,
    env: { ...process.env, AP_PATH_WRITE: change ? '1' : '', AP_PATH_BEFORE: encode(change?.before ?? ''), AP_PATH_AFTER: encode(change?.after ?? '') },
  });
  return Buffer.from(stdout.trim(), 'base64').toString('utf16le');
}

// Explorer and already-running apps may still have the PATH from before a CLI was installed.
export async function currentUserPath(): Promise<string[]> {
  if (process.platform !== 'win32') return [];
  const raw = await userPath(undefined, 3000).catch(() => '');
  return raw.split(';').map(entry => entry.trim().replace(/^"|"$/g, '')
    .replace(/%([^%]+)%/g, (token, key) => process.env[key] ?? token)).filter(entry => path.isAbsolute(entry));
}

export async function updateEnginePath(moves: Moves, directory?: [string, string]): Promise<() => Promise<void>> {
  const before = process.platform === 'win32' ? await userPath() : '';
  const after = remapPath(before, moves, directory);
  if (before !== after) await userPath({ before, after });
  const original = process.env.PATH;
  if (original) process.env.PATH = remapPath(original, moves, directory);
  return async () => {
    if (original) process.env.PATH = original;
    if (before !== after) await userPath({ before: after, after: before });
  };
}
