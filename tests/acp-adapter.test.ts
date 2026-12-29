import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import { AcpSession, availableModels } from '../src/main/harnesses/acp-adapter';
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

const grokFixture = `
const { createInterface } = require('node:readline');
const send = message => console.log(JSON.stringify({ jsonrpc: '2.0', ...message }));
const options = (model, effort) => [
  { id: 'model', category: 'model', currentValue: model, options: [{ value: 'grok-4.6', name: 'Grok 4.6' }, { value: 'grok-code', name: 'Grok Code' }] },
  { id: 'reasoning_effort', category: 'thought_level', currentValue: effort,
    options: ['minimal', 'low', 'medium', 'high', 'xhigh'].map(value => ({ value, name: value })) },
];
const calls = [];
let prompt;
createInterface({ input: process.stdin }).on('line', line => {
  const { id, method, params, result } = JSON.parse(line);
  const reply = result => send({ id, result });
  if (method) calls.push(method === 'session/set_config_option' ? params.configId + '=' + params.value
    : method === 'session/set_mode' ? 'mode=' + params.modeId : method);
  if (method === 'initialize') reply({ protocolVersion: 1, agentCapabilities: {} });
  if (method === 'session/new') reply({ sessionId: 'grok-1', configOptions: options('grok-4.6', 'medium'),
    modes: { currentModeId: 'default', availableModes: [{ id: 'default' }, { id: 'plan' }, { id: 'ask' }] } });
  if (method === 'session/set_mode') reply({});
  if (method === 'session/set_config_option') reply({ configOptions: options(params.configId === 'model' ? params.value : 'grok-code', params.value) });
  if (method === 'session/prompt') {
    prompt = { id, params };
    send({ id: 'permission', method: 'session/request_permission', params: {
      sessionId: params.sessionId, toolCall: { kind: 'edit', locations: [{ path: 'file.txt' }] },
      options: [{ kind: 'allow_once', optionId: 'allow' }, { kind: 'reject_once', optionId: 'reject' }]
    }});
  }
  if (id === 'permission') {
    send({ method: 'session/update', params: { sessionId: 'grok-1', update: { sessionUpdate: 'agent_message_chunk',
      content: { type: 'text', text: [result.outcome.optionId, ...calls].join('|') } } } });
    send({ id: prompt.id, result: { stopReason: 'end_turn' } });
  }
});
`;

it.each([
  ['read-only', 'reject'],
  ['workspace-write', 'allow'],
] as const)('runs Grok in its default mode with the chosen model and effort (%s seat)', async (sandbox, answer) => {
  const cwd = await mkdtemp(path.join(tmpdir(), 'ap-grok-test-'));
  const entry = path.join(cwd, 'fixture.cjs');
  await writeFile(entry, grokFixture);
  const config: HarnessSessionConfig = {
    sessionKey: 'test', memberId: 'member', memberName: 'Member', modelId: 'grok-code',
    effort: 'high', cwd, sandbox, systemInstructions: 'Role prompt',
  };
  const session = new AcpSession('grok', { file: process.execPath, args: [entry] }, config, () => {});
  try {
    const turn = await session.sendTurn('Hello');
    expect(turn.text).toBe(`${answer}|initialize|session/new|mode=default|model=grok-code|reasoning_effort=high|session/prompt`);
    expect(session.resumeId).toBe('grok-1');
  } finally {
    await session.dispose();
    await rm(cwd, { recursive: true, force: true });
  }
});

it.each([
  ['a file in the group folder', "'read', locations: [{ path: '../task.md' }]", true, 'allow'],
  ['a file beyond the group folder', "'read', locations: [{ path: '../../task.md' }]", true, 'reject'],
  ['a change in the group folder', "'edit', locations: [{ path: '../task.md' }]", true, 'reject'],
  ['a file outside a shared workspace', "'read', locations: [{ path: '../task.md' }]", false, 'reject'],
])('answers a member in a folder of its own that asks for %s', async (_what, call, own, answer) => {
  const group = await mkdtemp(path.join(tmpdir(), 'ap-own-test-'));
  const cwd = path.join(group, 'kimi');
  await mkdir(cwd);
  const entry = path.join(cwd, 'fixture.cjs');
  const fixture = grokFixture.replace("'edit', locations: [{ path: 'file.txt' }]", call);
  expect(fixture).not.toBe(grokFixture);
  await writeFile(entry, fixture);
  const session = new AcpSession('grok', { file: process.execPath, args: [entry] }, {
    sessionKey: 'test', memberId: 'member', memberName: 'Member', modelId: 'default', effort: 'high', cwd,
    sandbox: 'workspace-write', allowCommands: true, systemInstructions: '', ...(own ? { readableDir: group } : {}),
  }, () => {});
  try {
    expect((await session.sendTurn('Hello')).text.split('|')[0]).toBe(answer);
  } finally {
    await session.dispose();
    await rm(group, { recursive: true, force: true });
  }
});

it('offers the efforts an ACP agent lists for its models', () => {
  const models = availableModels({ configOptions: [
    { id: 'model', category: 'model', options: [{ value: 'grok-4.6', name: 'Grok 4.6' }] },
    { id: 'reasoning_effort', category: 'thought_level', currentValue: 'high',
      options: ['minimal', 'low', 'medium', 'high', 'xhigh'].map(value => ({ value, name: value })) },
  ] });
  expect(models.map(model => model.id)).toEqual(['default', 'grok-4.6']);
  expect(models[1]).toMatchObject({ displayName: 'Grok 4.6', efforts: ['low', 'medium', 'high', 'xhigh'], defaultEffort: 'high' });
  expect(availableModels({})[0]).toMatchObject({ efforts: ['medium'], defaultEffort: 'medium' });
});
