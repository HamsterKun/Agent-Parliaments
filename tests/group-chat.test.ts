import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HarnessRegistry } from '../src/main/harnesses/registry';
import type { HarnessAdapter, HarnessSessionConfig } from '../src/main/harnesses/types';
import { ParliamentOrchestrator } from '../src/main/orchestrator/engine';
import { ParliamentStore } from '../src/main/storage/store';
import { uniqueName, withOwnFolders } from '../src/shared/group';
import { t } from '../src/shared/i18n';
import { findMentionedMembers, mentionsEveryone } from '../src/shared/mentions';
import type { MemberConfig, ParliamentSession, ParliamentStreamEvent } from '../src/shared/types';

type Reply = (name: string, prompt: string, signal?: AbortSignal) => string | Promise<string>;

/** An engine that can (or cannot) reopen a conversation, recording what each member was sent */
function engine(reply: Reply, resumable = true, id: 'codex' | 'claude' = 'codex') {
  const calls: { member: string; prompt: string; resumed: boolean; config: HarnessSessionConfig; conversation: string }[] = [];
  /** Conversations the engine no longer has */
  const gone = new Set<string>();
  const checkAuth = vi.fn(async () => 'ready' as const);
  let opened = 0;
  const adapter: HarnessAdapter = {
    id, name: 'Scripted', shortName: 'Scripted', checkAuth,
    probe: async () => ({ id, name: 'Scripted', shortName: 'Scripted', availability: 'ready', models: [], checkedAt: Date.now() }),
    async createSession(config) {
      let lost = Boolean(config.resumeId && gone.has(config.resumeId));
      const conversation = config.resumeId && !lost ? config.resumeId : `${id}-${++opened}`;
      return {
        harnessId: id, modelId: config.modelId, effort: config.effort, ...(resumable ? { resumeId: conversation } : {}),
        async sendTurn(given, callbacks, signal) {
          const prompt = lost ? callbacks?.restartPrompt ?? given : given;
          lost = false;
          calls.push({ member: config.memberName, prompt, resumed: Boolean(config.resumeId), config, conversation });
          const text = await reply(config.memberName, prompt, signal);
          callbacks?.onDelta?.(text);
          return { text, thinking: '', toolEvents: [] };
        },
        interrupt: async () => {}, dispose: async () => {},
      };
    },
  };
  return { adapter, calls, checkAuth, gone };
}

const seat = (displayName: string, role: string, sandbox: MemberConfig['sandbox'] = 'read-only') => ({
  displayName, role, sandbox, harnessId: 'codex', modelId: 'm', effort: 'low', isModerator: false,
} as const);
const TEAM = [seat('Ada', '统筹'), seat('Ben', '开发工程师', 'workspace-write'), seat('Cleo', '审核')];

let root: string;
let store: ParliamentStore;
beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'parliament-group-'));
  store = new ParliamentStore(root);
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

function start(...adapters: HarnessAdapter[]) {
  const events: ParliamentStreamEvent[] = [];
  return { engine: new ParliamentOrchestrator(new HarnessRegistry(adapters), store, event => events.push(event), root), events };
}
const until = (parliament: ParliamentOrchestrator, id: string, phase: ParliamentSession['phase']) =>
  vi.waitFor(() => {
    const session = parliament.getSession(id)!;
    expect(session.phase).toBe(phase);
    return session;
  }, { timeout: 8_000 });
const said = (session: ParliamentSession) => session.messages.filter(m => m.senderType === 'agent').map(m => `${m.senderName}: ${m.content}`);
const chat = (members = TEAM) => ({ kind: 'group' as const, title: '产品群', members: [...members], moderatorIndex: 0 });

describe('group mentions', () => {
  const members = [{ displayName: 'Claude', role: '审核' }, { displayName: 'Claude 2', role: '文案' }, { displayName: 'Codex', role: '文案' }, { displayName: '小克' }];
  const names = (text: string) => findMentionedMembers(text, members).map(member => member.displayName);

  it('finds every member called, in order, without spaces around them and inside emphasis', () => {
    expect(names('请@Codex看一下，再麻烦**@Claude**确认')).toEqual(['Codex', 'Claude']);
    expect(names('@Claude 2，@小克你也来')).toEqual(['Claude 2', '小克']);
    expect(names('@codex @Codex')).toEqual(['Codex']);
  });

  it('accepts a position only one member holds', () => {
    expect(names('@审核 看看')).toEqual(['Claude']);
    expect(names('@文案 看看')).toEqual([]);
  });

  it('does not take code, addresses or longer words for a call', () => {
    expect(names('`@Codex` 和\n```ts\n@Claude()\n```')).toEqual([]);
    expect(names('a@codex.com @codex/cli @Codexer x@Claude')).toEqual([]);
  });

  it('knows when the whole group is called', () => {
    expect(mentionsEveryone('@所有人 来一下')).toBe(true);
    expect(mentionsEveryone('hi @everyone!')).toBe(true);
    expect(mentionsEveryone('告诉所有人')).toBe(false);
  });

  it('keeps names apart, so an @ means one member', () => {
    expect(uniqueName('Claude', ['claude', 'Claude 2'])).toBe('Claude 3');
    expect(uniqueName('Codex', ['Claude'])).toBe('Codex');
  });
});

describe('group chat', () => {
  it('gives an unaddressed message to the lead, then lets members call each other until nobody is called', async () => {
    const { adapter, calls } = engine(name => name === 'Ada' ? '@Ben 请写初稿' : name === 'Ben' ? '写好了，@Cleo 审一下' : '没问题，Ada 可以交付了');
    const { engine: parliament, events } = start(adapter);
    const created = await parliament.createSession(chat());
    expect(created).toMatchObject({ kind: 'group', phase: 'idle', maxRounds: 20 });
    expect(created.workflowId).toBeUndefined();

    await parliament.dispatchPrompt(created.id, { message: '写份产品介绍' });
    const session = await until(parliament, created.id, 'idle');
    // Whoever starts speaking is no longer shown as waiting
    for (const [index, event] of events.entries()) {
      if (event.type !== 'message_started' || event.message.senderType !== 'agent') continue;
      const shown = events.slice(0, index).filter(earlier => earlier.type === 'session_updated').at(-1);
      expect(shown?.type === 'session_updated' && shown.session.groupQueue?.some(call => call.memberId === event.message.memberId)).toBe(false);
    }
    expect(said(session)).toEqual(['Ada: @Ben 请写初稿', 'Ben: 写好了，@Cleo 审一下', 'Cleo: 没问题，Ada 可以交付了']);
    expect(session.messages.find(m => m.senderName === 'Ben')).toMatchObject({ phase: 'group_chat', role: '开发工程师' });
    expect(session.groupQueue).toEqual([]);
    expect(parliament.busy).toBe(false);

    // Everyone gets the member list with positions, and reads what was said before them
    for (const call of calls) expect(call.prompt).toMatch(/@Ada — 统筹[\s\S]*@Ben — 开发工程师[\s\S]*@Cleo — 审核/);
    expect(calls[0].prompt).toContain('you are the lead');
    expect(calls[2].prompt).toContain('@Ben called you');
    expect(calls[2].prompt).toContain('写份产品介绍');
    expect(calls[1].config).toMatchObject({ sandbox: 'workspace-write', allowCommands: true });
    expect(calls[2].config.allowCommands).toBeUndefined();
  });

  it('says that the working folder is gone, not that the CLI or git is', async () => {
    const work = path.join(root, 'moved-away');
    mkdirSync(work);
    const { adapter } = engine(() => { throw new Error('spawn C:\\node\\node.exe ENOENT'); });
    const { engine: parliament } = start(adapter);
    const { id } = await parliament.createSession({ ...chat(), workspaceDir: work });
    rmSync(work, { recursive: true });
    await parliament.dispatchPrompt(id, { message: '@Ben 开工' });
    const failed = await vi.waitFor(() => {
      const message = parliament.getSession(id)!.messages.find(item => item.error);
      expect(message).toBeDefined();
      return message!;
    }, { timeout: 8_000 });
    expect(failed.error).toBe(t('error.workspace.missing', { dir: work }));
    expect(parliament.getSession(id)!.code?.unavailable).toBe(t('error.workspace.missing', { dir: work }));
  });

  it('calls only the members the user names, or everyone at the same time', async () => {
    let speaking = 0;
    let most = 0;
    const { adapter, calls } = engine(async () => {
      most = Math.max(most, ++speaking);
      await new Promise(resolve => setTimeout(resolve, 50));
      speaking--;
      return '好';
    });
    const { engine: parliament } = start(adapter);
    const { id } = await parliament.createSession(chat(TEAM.map(member => ({ ...member, sandbox: 'read-only' as const }))));
    await parliament.dispatchPrompt(id, { message: '@Cleo 你觉得呢' });
    await until(parliament, id, 'idle');
    expect(calls.map(call => call.member)).toEqual(['Cleo']);
    await parliament.dispatchPrompt(id, { message: '@所有人 各说一句' });
    await until(parliament, id, 'idle');
    expect(calls.map(call => call.member).sort()).toEqual(['Ada', 'Ben', 'Cleo', 'Cleo']);
    expect(most).toBe(3);
  });

  it('lets members who can write take turns, while the others go ahead', async () => {
    const writing: string[] = [];
    const order: string[] = [];
    const { adapter } = engine(async name => {
      order.push(`+${name}`);
      if (name !== 'Ada') { writing.push(name); expect(writing).toHaveLength(1); }
      await new Promise(resolve => setTimeout(resolve, name === 'Ada' ? 150 : 40));
      if (name !== 'Ada') writing.pop();
      order.push(`-${name}`);
      return '好';
    });
    const { engine: parliament } = start(adapter);
    const { id } = await parliament.createSession(chat([seat('Ben', '开发', 'workspace-write'), seat('Dev', '测试', 'workspace-write'), seat('Ada', '统筹')]));
    await parliament.dispatchPrompt(id, { message: '@所有人 开工' });
    await until(parliament, id, 'idle');
    expect(order.filter(step => !step.includes('Ada'))).toEqual(['+Ben', '-Ben', '+Dev', '-Dev']);
    expect(order.indexOf('+Ada')).toBeLessThan(order.indexOf('-Ben'));
  });

  describe('members with folders of their own', () => {
    const own = (name: string, ownFolder = name) => ({ ...seat(name, '开发', 'workspace-write'), ownFolder });

    it('work at the same time, each in their own, next to one member in the shared folder', async () => {
      let sharing = 0;
      let most = 0;
      let speaking = 0;
      const { adapter, calls } = engine(async name => {
        most = Math.max(most, ++speaking);
        if (['Ben', 'Dev'].includes(name)) expect(++sharing).toBe(1);
        const { cwd } = calls.find(call => call.member === name)!.config;
        writeFileSync(path.join(cwd, `${name}.txt`), 'a');
        await new Promise(resolve => setTimeout(resolve, 150));
        if (['Ben', 'Dev'].includes(name)) sharing--;
        speaking--;
        return '好';
      });
      const { engine: parliament } = start(adapter);
      const created = await parliament.createSession(chat([
        own('Kimi', 'solution/kimi'), own('Deep'), seat('Ben', '开发', 'workspace-write'), seat('Dev', '测试', 'workspace-write'),
      ]));
      const { id, workspaceDir: work } = created;
      expect(created.members.map(member => member.ownFolder)).toEqual(['solution-kimi', 'Deep', undefined, undefined]);
      await parliament.dispatchPrompt(id, { message: '@所有人 各做一版' });
      const session = await until(parliament, id, 'idle');
      expect(said(session)).toHaveLength(4);
      expect(session.messages.every(message => !message.error)).toBe(true);
      expect(most).toBe(3);

      const kimi = calls.find(call => call.member === 'Kimi')!;
      expect(kimi.config).toMatchObject({ cwd: path.join(work, 'solution-kimi'), readableDir: work, allowCommands: true });
      expect(kimi.config.systemInstructions).toContain('solution-kimi/, which is yours alone');
      expect(kimi.prompt).toContain(`Your own folder and working directory: ${path.join(work, 'solution-kimi')}`);
      const ben = calls.find(call => call.member === 'Ben')!;
      expect(ben.config.cwd).toBe(work);
      expect(ben.config.readableDir).toBeUndefined();
      expect(ben.prompt).toContain('works in a folder of its own: Deep/');

      // Recorded and taken back together with everything else in the group, from one baseline
      const changes = await parliament.codeChanges(id);
      expect(changes.state === 'ready' && changes.changes.files.map(file => file.path).sort())
        .toEqual(['Ben.txt', 'Deep/Deep.txt', 'Dev.txt', 'solution-kimi/Kimi.txt']);
      expect(await parliament.revertCodeChanges(id)).toBe(4);
      expect(existsSync(path.join(work, 'Deep', 'Deep.txt'))).toBe(false);
    });

    it('get usable names nobody else has, and lose the folder with write access', async () => {
      const names = (...folders: string[]) =>
        withOwnFolders(folders.map((folder, index) => ({ ...own(`M${index}`, folder), id: `${index}` }))).map(member => member.ownFolder);
      expect(names('Kimi', 'kimi', '..', '../../etc', 'a\\b:c?', 'CON', '  ', '方案 1.')).toEqual(
        ['Kimi', 'kimi 2', 'member', '-..-etc', 'a-b-c-', '_CON', undefined, '方案 1']);
      expect(withOwnFolders([{ ...own('A'), id: 'a', sandbox: 'read-only' }])[0]).not.toHaveProperty('ownFolder');

      const { engine: parliament } = start(engine(() => '好').adapter);
      const { id, members } = await parliament.createSession(chat([seat('Ada', '统筹'), own('Kimi')]));
      const [ada, kimi] = members;
      // Another name leaves the folder where it is
      let session = await parliament.updateSession(id, { members: [ada, { ...kimi, displayName: 'Kimi K3' }] });
      expect(session.members[1]).toMatchObject({ displayName: 'Kimi K3', ownFolder: 'Kimi' });
      session = await parliament.updateSession(id, { members: [ada, { ...kimi, sandbox: 'read-only' }] });
      expect(session.members[1].ownFolder).toBeUndefined();
    });

    it('leave a file that has the folder\'s name alone, and say why they cannot start', async () => {
      const { adapter, calls } = engine(() => '好');
      const { engine: parliament } = start(adapter);
      const { id, workspaceDir: work } = await parliament.createSession(chat([own('Kimi')]));
      writeFileSync(path.join(work, 'Kimi'), 'mine');
      await parliament.dispatchPrompt(id, { message: '开工' });
      const session = await until(parliament, id, 'idle');
      expect(session.messages.at(-1)?.error).toBe(t('error.group.folderTaken', { name: 'Kimi' }));
      expect(calls).toHaveLength(0);
      expect(readFileSync(path.join(work, 'Kimi'), 'utf8')).toBe('mine');
    });

    it('do not bring back a group folder that is gone', async () => {
      const work = path.join(root, 'moved');
      mkdirSync(work);
      const { engine: parliament } = start(engine(() => '好').adapter);
      const { id } = await parliament.createSession({ ...chat([own('Kimi')]), workspaceDir: work });
      rmSync(work, { recursive: true });
      await parliament.dispatchPrompt(id, { message: '开工' });
      const session = await until(parliament, id, 'idle');
      expect(session.messages.at(-1)?.error).toBe(t('error.workspace.missing', { dir: work }));
      expect(existsSync(work)).toBe(false);
    });
  });

  it('gives whoever a batch reports back to one turn, with everyone\'s part, and nothing is missed or repeated', async () => {
    const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
    const { adapter, calls } = engine(async (name, prompt) => {
      if (name === 'Ada') return prompt.includes('甲做完') ? '汇总好了' : prompt.includes('再来') ? '@Ben @Cleo 再各说一句' : '@Ben 做甲 @Cleo 做乙';
      await wait(name === 'Ben' ? 20 : 120);
      return prompt.includes('再各说') ? `${name} 第二次` : `${name === 'Ben' ? '甲做完' : '乙做完'}，@Ada 收一下`;
    });
    const { engine: parliament } = start(adapter);
    const { id } = await parliament.createSession(chat([seat('Ada', '统筹'), seat('Ben', '调研'), seat('Cleo', '审核')]));
    await parliament.dispatchPrompt(id, { message: '开始' });
    await until(parliament, id, 'idle');
    expect(calls.map(call => call.member)).toEqual(['Ada', 'Ben', 'Cleo', 'Ada']);
    expect(calls[3].prompt).toMatch(/甲做完[\s\S]*乙做完/);
    expect(calls[2].prompt).toContain('working at the same time as you or after you: @Ben');

    // Ben finished while Cleo was speaking, and Cleo began while Ben was: each still gets the other's message, once
    await parliament.dispatchPrompt(id, { message: '再来' });
    await until(parliament, id, 'idle');
    const [ben, cleo] = ['Ben', 'Cleo'].map(name => calls.filter(call => call.member === name)[1].prompt);
    expect(ben).toContain('乙做完');
    expect(cleo).toContain('甲做完');
    expect(ben).not.toContain('做甲 @Cleo');
    expect(cleo).not.toContain('做甲 @Cleo');
    expect(parliament.getSession(id)!.agentThreads).toBeTruthy();
  });

  it('finishes with everyone who is speaking before it waits at the limit, and stops all of them at once', async () => {
    let held = true;
    const { adapter, calls } = engine(async (name, _prompt, signal) => {
      if (name === 'Ada') return '@Ben @Cleo 你们说';
      if (name === 'Cleo' && held) await new Promise<void>(resolve => { signal?.addEventListener('abort', () => resolve()); });
      return '@Ada 你说';
    });
    const { engine: parliament } = start(adapter);
    const { id } = await parliament.createSession({ ...chat([seat('Ada', '统筹'), seat('Ben', '调研'), seat('Cleo', '审核')]), maxRounds: 2 });
    await parliament.dispatchPrompt(id, { message: '开始' });
    await vi.waitFor(() => expect(parliament.getSession(id)!.groupQueue).toHaveLength(1));
    expect(parliament.getSession(id)!.phase).toBe('group_chat');
    await parliament.stopSession(id);
    expect(parliament.getSession(id)).toMatchObject({ phase: 'idle', groupQueue: [] });
    expect(parliament.getSession(id)!.messages.some(message => message.streaming)).toBe(false);
    expect(parliament.busy).toBe(false);

    held = false;
    calls.length = 0;
    await parliament.dispatchPrompt(id, { message: '再来' });
    const waiting = await until(parliament, id, 'paused');
    expect(calls.map(call => call.member)).toEqual(['Ada', 'Ben', 'Cleo']);
    expect(waiting.messages.some(message => message.streaming)).toBe(false);
  });

  it.each([[true, 'reopens'], [false, 'keeps open']])('only sends a member what is new since their last turn (resumable: %s)', async resumable => {
    const { adapter, calls } = engine(name => `${name} 的回答`, resumable);
    const { engine: parliament } = start(adapter);
    const { id } = await parliament.createSession(chat());
    await parliament.dispatchPrompt(id, { message: '第一个问题' });
    await until(parliament, id, 'idle');
    await parliament.dispatchPrompt(id, { message: '@Ben 第二个问题' });
    await until(parliament, id, 'idle');
    await parliament.dispatchPrompt(id, { message: '第三个问题' });
    await until(parliament, id, 'idle');

    const last = calls.at(-1)!;
    expect(last.member).toBe('Ada');
    expect(last.prompt).toContain('New since your last message');
    expect(last.prompt).toContain('第二个问题');
    expect(last.prompt).toContain('Ben 的回答');
    expect(last.prompt).toContain('第三个问题');
    expect(last.prompt).not.toContain('第一个问题');
    expect(last.prompt).not.toContain('Ada 的回答');
    // Someone who has not spoken yet reads the chat from the start
    expect(calls[1].prompt).toContain('The chat so far');
    expect(calls[1].prompt).toContain('第一个问题');
  });

  it('carries on in the engine conversation after a restart, and gives the chat again where the engine cannot', async () => {
    for (const resumable of [true, false]) {
      const first = engine(() => '记住了', resumable);
      const before = start(first.adapter).engine;
      const { id } = await before.createSession(chat());
      await before.dispatchPrompt(id, { message: '暗号是芒果' });
      await until(before, id, 'idle');
      await before.disposeAll();

      const second = engine(() => '芒果', resumable);
      const after = start(second.adapter).engine;
      await after.dispatchPrompt(id, { message: '暗号是什么' });
      await until(after, id, 'idle');
      expect(second.calls[0].resumed).toBe(resumable);
      expect(second.calls[0].prompt.includes('暗号是芒果')).toBe(!resumable);
    }
  });

  it('stops members who keep calling each other at the limit, and goes on when the user says so', async () => {
    const { adapter, calls } = engine(name => name === 'Ada' ? '@Ben 你说' : '@Ada 你说');
    const { engine: parliament } = start(adapter);
    const { id } = await parliament.createSession({ ...chat(), maxRounds: 3 });
    await parliament.dispatchPrompt(id, { message: '开始' });
    const waiting = await until(parliament, id, 'paused');
    expect(calls).toHaveLength(4);
    expect(waiting.messages.at(-1)).toMatchObject({ senderType: 'system' });
    expect(waiting.groupQueue).toHaveLength(1);

    await parliament.resumeSession(id);
    await vi.waitFor(() => expect(calls).toHaveLength(7));
    await until(parliament, id, 'paused');
    await parliament.dispatchPrompt(id, { message: '@Cleo 你来收个尾' });
    await vi.waitFor(() => expect(calls.slice(7).map(call => call.member)).toContain('Cleo'));
    await parliament.stopSession(id);
    expect(parliament.getSession(id)).toMatchObject({ phase: 'idle', groupQueue: [] });
  });

  it('lets the user cut in while someone speaks: whoever they call starts at once', async () => {
    let finish!: () => void;
    const held = new Promise<void>(resolve => { finish = resolve; });
    const { adapter, calls } = engine(async (name, prompt) => {
      if (name === 'Ada' && !prompt.includes('插一句')) { await held; return '@Ben 你来'; }
      return '好';
    });
    const { engine: parliament } = start(adapter);
    const { id } = await parliament.createSession(chat());
    await parliament.dispatchPrompt(id, { message: '开始' });
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    await parliament.dispatchPrompt(id, { message: '插一句，@Cleo 先说' });
    await vi.waitFor(() => expect(calls).toHaveLength(2));
    expect(calls[1].prompt).toContain('working at the same time as you or after you: @Ada');
    // Someone who is speaking gets another turn afterwards
    await parliament.dispatchPrompt(id, { message: '插一句，@Ada 你说完再答' });
    finish();
    await until(parliament, id, 'idle');
    expect(calls.map(call => call.member).slice(0, 2)).toEqual(['Ada', 'Cleo']);
    expect(calls.slice(2).map(call => call.member).sort()).toEqual(['Ada', 'Ben']);
  });

  it('takes new members mid-chat, but leaves the one speaking alone', async () => {
    let finish!: () => void;
    const held = new Promise<void>(resolve => { finish = resolve; });
    const { adapter, calls } = engine(async name => { if (name === 'Ada') { await held; return '@Dana 你看看'; } return '看过了'; });
    const { engine: parliament } = start(adapter);
    const { id } = await parliament.createSession(chat());
    await parliament.dispatchPrompt(id, { message: '开始' });
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    const { members } = parliament.getSession(id)!;
    await expect(parliament.updateSession(id, { members: members.slice(1) })).rejects.toThrow('Ada');
    const updated = await parliament.updateSession(id, { members: [...members, seat('Dana', '法务'), seat('ben', '法务')] });
    expect(updated.members.map(member => member.displayName)).toEqual(['Ada', 'Ben', 'Cleo', 'Dana', 'ben 2']);
    finish();
    const session = await until(parliament, id, 'idle');
    expect(said(session).at(-1)).toBe('Dana: 看过了');
    expect(calls[1].prompt).toContain('@Dana — 法务');
  });

  it('keeps positions as they are when the lead changes, and hands over when the lead leaves', async () => {
    const { adapter, calls } = engine(() => '好');
    const { engine: parliament } = start(adapter);
    const { id, members } = await parliament.createSession(chat());
    const moved = await parliament.updateSession(id, { moderatorId: members[2].id });
    expect(moved.members.map(member => member.role)).toEqual(['统筹', '开发工程师', '审核']);
    await parliament.dispatchPrompt(id, { message: '谁接' });
    await until(parliament, id, 'idle');
    expect(calls[0].member).toBe('Cleo');
    await parliament.updateSession(id, { members: members.slice(0, 2), moderatorId: members[2].id });
    await parliament.dispatchPrompt(id, { message: '现在谁接' });
    await until(parliament, id, 'idle');
    expect(calls[1].member).toBe('Ada');
  });

  it.each(['group', 'discussion'] as const)('gives a member a picture in this %s only, also while it runs, and keeps it through other edits', async kind => {
    let finish!: () => void;
    const held = new Promise<void>(resolve => { finish = resolve; });
    const { adapter, calls } = engine(async () => { await held; return '好'; });
    const { engine: parliament } = start(adapter);
    const { id, members } = await parliament.createSession({ ...chat(), kind, topic: '议题' });
    const other = await parliament.createSession({ ...chat(), kind, topic: '议题' });
    await parliament.dispatchPrompt(id, { message: '开始' });
    await vi.waitFor(() => expect(calls.length).toBeGreaterThan(0));
    const picture = `data:image/webp;base64,${Buffer.from('picture').toString('base64')}`;
    await parliament.updateSession(id, { avatars: { [members[0].id]: 'builtin:very-cat', [members[1].id]: picture, [members[2].id]: 'https://example.com/a.png' } });
    const shown = () => store.getSession(id)!.members.map(member => member.avatar);
    expect(shown()).toEqual(['builtin:very-cat', picture, undefined]);
    expect(parliament.getSession(id)!.phase).not.toBe('idle');
    finish();
    await parliament.stopSession(id);

    // An edit based on a list from before the pictures leaves them alone; so does changing who leads
    await parliament.updateSession(id, { members: members.map(member => ({ ...member, customInstructions: '简短' })) });
    await parliament.updateSession(id, { moderatorId: members[1].id });
    expect(shown()).toEqual(['builtin:very-cat', picture, undefined]);
    await parliament.updateSession(id, { avatars: { [members[0].id]: null } });
    expect(shown()).toEqual([undefined, picture, undefined]);
    expect(parliament.getSession(other.id)!.members.every(member => !member.avatar)).toBe(true);
    for (const { prompt } of calls) expect(prompt).not.toContain('base64');
  });

  it('works with a single member, refuses an empty group, and checks sign-in once per engine', async () => {
    const { adapter, checkAuth } = engine(() => '好');
    const { engine: parliament } = start(adapter);
    const empty = await parliament.createSession(chat([]));
    await expect(parliament.dispatchPrompt(empty.id, { message: '有人吗' })).rejects.toThrow();
    const { id } = await parliament.createSession(chat(TEAM.slice(0, 1)));
    for (const message of ['一', '二', '三']) {
      await parliament.dispatchPrompt(id, { message });
      await until(parliament, id, 'idle');
    }
    expect(checkAuth).toHaveBeenCalledTimes(1);
  });

  it('reports a failed turn in the chat and does not follow its mentions', async () => {
    const { adapter, calls } = engine(name => { if (name === 'Ada') throw new Error('not signed in'); return '好'; });
    const { engine: parliament } = start(adapter);
    const { id } = await parliament.createSession(chat());
    await parliament.dispatchPrompt(id, { message: '开始' });
    const session = await until(parliament, id, 'idle');
    expect(session.messages.at(-1)).toMatchObject({ senderName: 'Ada', error: 'not signed in' });
    await parliament.dispatchPrompt(id, { message: '@Ben 你来' });
    await until(parliament, id, 'idle');
    expect(calls.at(-1)!.prompt).toContain('This reply was cut short: not signed in');
  });

  it('records what members change in the folder, can take it back, and cleans up when deleted', async () => {
    const { adapter } = engine(name => {
      if (name !== 'Ben') return '@Ben 写文件';
      writeFileSync(path.join(folder, 'intro.md'), '# 介绍\n');
      return '写好了 intro.md';
    });
    const { engine: parliament } = start(adapter);
    const { id, workspaceDir: folder } = await parliament.createSession(chat());
    expect(await parliament.codeChanges(id)).toEqual({ state: 'no_baseline' });
    await parliament.dispatchPrompt(id, { message: '写介绍' });
    await until(parliament, id, 'idle');
    expect(await parliament.codeChanges(id)).toMatchObject({ state: 'ready', changes: { files: [{ path: 'intro.md', status: 'added' }] } });
    expect(await parliament.revertCodeChanges(id)).toBe(1);
    expect(existsSync(path.join(folder, 'intro.md'))).toBe(false);
    await parliament.deleteSession(id);
    expect(existsSync(folder)).toBe(false);
  });

  describe('conversations in the engine', () => {
    const edit = async (parliament: ParliamentOrchestrator, id: string, name: string, patch: Partial<MemberConfig>) => {
      const { members } = parliament.getSession(id)!;
      await parliament.updateSession(id, { members: members.map(member => member.displayName === name ? { ...member, ...patch } : member) });
    };
    const ask = async (parliament: ParliamentOrchestrator, id: string, message: string) => {
      await parliament.dispatchPrompt(id, { message });
      return until(parliament, id, 'idle');
    };

    it('stays in one per member through edits, a new folder and a restart, and tells the member what changed', async () => {
      const { adapter, calls } = engine(() => '好');
      const { engine: parliament } = start(adapter);
      const { id } = await parliament.createSession(chat());
      await ask(parliament, id, '@所有人 第一句');
      await edit(parliament, id, 'Ben', { role: '后端', modelId: 'other', effort: 'high', sandbox: 'read-only', customInstructions: '负责接口' });
      await ask(parliament, id, '@Ben 第二句');
      const edited = calls.at(-1)!;
      expect(edited).toMatchObject({ resumed: true, config: { modelId: 'other', sandbox: 'read-only' } });
      expect(edited.prompt).toMatch(/^# Your settings have changed[\s\S]*Your position in the group: 后端[\s\S]*负责接口[\s\S]*第二句/);
      expect(edited.prompt).not.toContain('第一句');
      await ask(parliament, id, '@Ben 第三句');
      expect(calls.at(-1)!.prompt).not.toContain('Your settings have changed');

      const elsewhere = path.join(root, 'elsewhere');
      mkdirSync(elsewhere);
      await parliament.updateSession(id, { workspaceDir: elsewhere });
      await ask(parliament, id, '@Ben 第四句');
      expect(calls.at(-1)!.config.cwd).toBe(elsewhere);
      // An engine may keep conversations by folder, so the member reads the chat again there
      expect(calls.at(-1)!.prompt).toContain('第一句');
      await parliament.disposeAll();

      const reopened = engine(() => '好');
      await ask(start(reopened.adapter).engine, id, '@Ben 第五句');
      const conversations = new Set([...calls, ...reopened.calls].filter(call => call.member === 'Ben').map(call => call.conversation));
      expect([...conversations]).toHaveLength(1);
      expect(new Set(calls.map(call => call.conversation)).size).toBe(3);
    });

    it('carries on after a first turn that was stopped or failed', async () => {
      let mode: 'hang' | 'fail' | 'ok' = 'hang';
      const { adapter, calls } = engine(() => mode === 'hang' ? new Promise<string>(() => {}) : mode === 'fail' ? Promise.reject(new Error('busy')) : '好');
      const { engine: parliament } = start(adapter);
      const { id } = await parliament.createSession(chat(TEAM.slice(0, 1)));
      await parliament.dispatchPrompt(id, { message: '一' });
      await vi.waitFor(() => expect(calls).toHaveLength(1));
      await parliament.stopSession(id);
      mode = 'fail';
      await ask(parliament, id, '二');
      mode = 'ok';
      await ask(parliament, id, '三');
      expect(calls.map(call => call.conversation)).toEqual(['codex-1', 'codex-1', 'codex-1']);
      // Nothing it had not finished answering is lost on the way
      expect(calls[2].prompt).toMatch(/一[\s\S]*二[\s\S]*三/);
    });

    it('gives up a conversation that keeps failing, and gives the whole chat to a new one', async () => {
      let failing = false;
      const { adapter, calls } = engine(() => { if (failing) throw new Error('too long'); return '好'; });
      const { engine: parliament } = start(adapter);
      const { id } = await parliament.createSession(chat(TEAM.slice(0, 1)));
      await ask(parliament, id, '开头');
      failing = true;
      for (const message of ['一', '二', '三']) await ask(parliament, id, message);
      failing = false;
      await ask(parliament, id, '四');
      expect(calls.map(call => call.conversation)).toEqual(['codex-1', 'codex-1', 'codex-1', 'codex-1', 'codex-2']);
      expect(calls.at(-1)!.prompt).toContain('开头');
    });

    it('gives the whole chat to a new conversation when the user deleted the old one in the engine', async () => {
      const first = engine(() => '好');
      const before = start(first.adapter).engine;
      const { id } = await before.createSession(chat());
      await ask(before, id, '暗号是芒果');
      await before.disposeAll();
      const second = engine(() => '芒果');
      second.gone.add(first.calls[0].conversation);
      const after = start(second.adapter).engine;
      await ask(after, id, '暗号是什么');
      expect(second.calls[0].prompt).toContain('暗号是芒果');
      await ask(after, id, '再说一遍');
      expect(second.calls[1].conversation).toBe(second.calls[0].conversation);
      expect(second.calls[1].prompt).not.toContain('暗号是芒果');
    });

    it('keeps one per engine for a member who changes engines and comes back', async () => {
      const codex = engine(() => 'Codex 说的');
      const claude = engine(() => 'Claude 说的', true, 'claude');
      const { engine: parliament } = start(codex.adapter, claude.adapter);
      const { id } = await parliament.createSession(chat(TEAM.slice(0, 1)));
      await ask(parliament, id, '一');
      await edit(parliament, id, 'Ada', { harnessId: 'claude' });
      await ask(parliament, id, '二');
      await edit(parliament, id, 'Ada', { harnessId: 'codex' });
      await ask(parliament, id, '三');
      expect(codex.calls.map(call => call.conversation)).toEqual(['codex-1', 'codex-1']);
      expect(claude.calls).toHaveLength(1);
      // Back on the first engine, it reads what it said itself on the other
      expect(codex.calls[1].prompt).toContain('Claude 说的');
      expect(codex.calls[1].prompt).not.toContain('Codex 说的');
      const members = parliament.getSession(id)!.members;
      await parliament.updateSession(id, { members: [{ ...members[0], id: undefined }] });
      expect(parliament.getSession(id)!.agentThreads).toEqual({});
    });
  });

  it('comes back idle, with nobody called, after the app closed in the middle', async () => {
    const { adapter } = engine(() => new Promise<string>(() => {}));
    const { engine: parliament } = start(adapter);
    const { id } = await parliament.createSession(chat());
    await parliament.dispatchPrompt(id, { message: '@所有人 开始' });
    const reopened = start(engine(() => '好').adapter).engine.getSession(id)!;
    expect(reopened).toMatchObject({ phase: 'idle', groupQueue: [] });
    expect(reopened.messages.some(message => message.streaming)).toBe(false);
    await parliament.disposeAll();
  });
});
