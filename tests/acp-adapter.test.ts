import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import { AcpSession } from '../src/main/harnesses/acp-adapter';
import type { HarnessSessionConfig } from '../src/main/harnesses/types';

const fixture = `
const { createInterface } = require('node:readline');
const send = message => console.log(JSON.stringify({ jsonrpc: '2.0', ...message }));
const update = (sessionId, sessionUpdate, text) => send({ method: 'session/update', params: {
  sessionId, update: { sessionUpdate, content: { type: 'text', text } }
}});
let mode, prompt;
createInterface({ input: process.stdin }).on('line', line => {
  const { id, method, params, result } = JSON.parse(line);
  const reply = result => send({ id, result });
  if (method === 'initialize') reply({ protocolVersion: 1, agentCapabilities: { loadSession: true } });
  if (method === 'session/load') {
    update(params.sessionId, 'agent_message_chunk', 'historical text');
    reply({ modes: { availableModes: [{ id: 'plan' }] } });
  }
  if (method === 'session/set_mode') {
    mode = params.modeId;
    reply({});
  }
  if (method === 'session/prompt') {
    prompt = { id, params };
    send({ id: 'permission', method: 'session/request_permission', params: {
      sessionId: params.sessionId, toolCall: { kind: 'edit', locations: [{ path: 'file.txt' }] },
      options: [{ kind: 'allow_once', optionId: 'allow' }, { kind: 'reject_once', optionId: 'reject' }]
    }});
  }
  if (id === 'permission') {
    update(prompt.params.sessionId, 'agent_thought_chunk', 'reasoning');
    update(prompt.params.sessionId, 'agent_message_chunk', [mode, result.outcome.optionId, prompt.params.prompt[0].text].join('|'));
    send({ id: prompt.id, result: { stopReason: 'end_turn' } });
  }
});
`;

it.each(['kimi', 'qwen'] as const)('streams %s responses after restoring a read-only session', async id => {
  const cwd = await mkdtemp(path.join(tmpdir(), 'ap-acp-test-'));
  const entry = path.join(cwd, 'fixture.cjs');
  await writeFile(entry, fixture);
  const config: HarnessSessionConfig = {
    sessionKey: 'test', memberId: 'member', memberName: 'Member', modelId: 'default',
    effort: 'medium', cwd, sandbox: 'read-only', systemInstructions: 'Role prompt', resumeId: 'existing',
  };
  const session = new AcpSession(id, { file: process.execPath, args: [entry] }, config, () => {});
  try {
    const first = await session.sendTurn('Hello');
    expect(first.text).toBe('plan|reject|Role prompt\n\nHello');
    expect(first.thinking).toBe('reasoning');
    expect(session.resumeId).toBe('existing');
    expect((await session.sendTurn('Follow-up')).text).toBe('plan|reject|Follow-up');
  } finally {
    await session.dispose();
    await rm(cwd, { recursive: true, force: true });
  }
});
