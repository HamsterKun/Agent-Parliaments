import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { HarnessAuthStatus } from '../../shared/harness-install';
import type { HarnessAgentSession, HarnessAuthTarget, HarnessSessionConfig } from './types';

export const AUTH_TIMEOUT_MS = 15_000;
export const LOGIN_REQUIRED = /\b(?:ACCOUNT_SIGN_IN_REQUIRED|MISSING_CREDENTIALS?|UNAUTHENTICATED|unauthorized|401|invalid[_ -](?:api[_ -]key|token)|authentication required|not (?:logged|signed) in|signed out|no (?:active )?(?:auth(?:entication)?|credentials)|please (?:sign|log) in|please (?:run|use) \/login)\b/i;

/** For CLIs without an auth status command, check the selected model in an empty workspace. */
export async function checkCredentialTurn(
  target: HarnessAuthTarget,
  create: (config: HarnessSessionConfig) => HarnessAgentSession | Promise<HarnessAgentSession>,
): Promise<HarnessAuthStatus> {
  const root = path.resolve(tmpdir());
  const cwd = await mkdtemp(path.join(root, 'parliaments-auth-'));
  let agent: HarnessAgentSession | undefined;
  try {
    agent = await create({ ...target, cwd, sessionKey: randomUUID(), memberId: 'auth-check', memberName: 'Auth check',
      sandbox: 'read-only', systemInstructions: '' });
    const signal = AbortSignal.timeout(AUTH_TIMEOUT_MS);
    const result = await agent.sendTurn('Reply with OK only. Do not use tools.', {}, signal);
    if (result.aborted || signal.aborted) return 'unverified';
    if (LOGIN_REQUIRED.test(result.text)) return 'login-required';
    return result.text.trim() ? 'ready' : 'unverified';
  } catch (error) {
    return LOGIN_REQUIRED.test(error instanceof Error ? error.message : String(error)) ? 'login-required' : 'unverified';
  } finally {
    try {
      await agent?.dispose();
    } finally {
      if (path.dirname(cwd) === root) await rm(cwd, { recursive: true, force: true, maxRetries: 2 }).catch(() => {});
    }
  }
}
