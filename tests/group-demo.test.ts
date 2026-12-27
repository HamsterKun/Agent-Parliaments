import { afterEach, describe, expect, it } from 'vitest';
import { castDemo, DEMO_SESSION_ID, GroupDemo } from '../src/renderer/src/demo/group-demo';
import { availableLocales, setLocale, SOURCE_LOCALE } from '../src/shared/i18n';
import type { HarnessStatus, ParliamentSession, ParliamentStreamEvent } from '../src/shared/types';

const engine = (id: HarnessStatus['id'], availability: HarnessStatus['availability'] = 'ready'): HarnessStatus =>
  ({ id, name: id, shortName: id, availability, models: [], checkedAt: 0 });

/** Plays without waiting; the events are what the window would get */
function stage(harnesses: HarnessStatus[] = [], wait: (ms: number) => Promise<void> = async () => {}) {
  const events: ParliamentStreamEvent[] = [];
  const demo = new GroupDemo(event => events.push(event), castDemo(harnesses), wait);
  const settle = async (): Promise<ParliamentSession> => {
    for (let i = 0; i < 20_000 && !demo.quiet; i++) await Promise.resolve();
    expect(demo.quiet).toBe(true);
    return demo.snapshot();
  };
  return { demo, events, settle };
}
const lines = (session: ParliamentSession, from = 0) => session.messages.slice(from).map(m => `${m.senderType === 'user' ? 'User' : m.memberId}`);

afterEach(() => setLocale(SOURCE_LOCALE));

describe('practice group', () => {
  it('casts the user’s own engines first and fills up with stand-ins', () => {
    expect(castDemo([engine('kimi'), engine('codex'), engine('grok', 'missing'), engine('custom-api')]).map(actor => actor.id)).toEqual(['kimi', 'codex', 'claude']);
    expect(castDemo([]).map(actor => actor.id)).toEqual(['claude', 'codex', 'deepseek']);
  });

  // In every language: a name that did not match its "@" would leave the script hanging halfway
  it.each(availableLocales().map(locale => locale.code))('plays the whole script through (%s)', async locale => {
    setLocale(locale);
    const { demo, events, settle } = stage();
    expect(demo.changes()).toEqual({ state: 'no_baseline' });
    demo.say({ message: demo.opening });
    const first = await settle();
    expect(lines(first)).toEqual(['User', 'demo-lead', 'demo-planner', 'demo-reviewer']);

    demo.say({ message: demo.question });
    const second = await settle();
    expect(lines(second, 4)).toEqual(['User', 'demo-reviewer', 'demo-lead', 'demo-planner']);
    expect(second).toMatchObject({ phase: 'idle', groupQueue: [] });
    expect(second.messages.every(message => !message.streaming && !/[{}]/.test(message.content))).toBe(true);
    const changes = demo.changes();
    expect(changes.state === 'ready' && changes.changes.files[0]).toMatchObject({ status: 'added', added: 6 });
    expect(demo.revert()).toEqual({ files: 1 });
    expect(demo.changes()).toEqual({ state: 'no_baseline' });

    // The window builds the same text from the deltas as the finished message holds
    const last = second.messages.at(-1)!;
    expect(events.flatMap(event => (event.type === 'message_delta' && event.messageId === last.id ? [event.delta] : [])).join('')).toBe(last.content);
  });

  it('answers whoever is called, whatever is asked, and still gets to the end', async () => {
    for (const message of ['@所有人 你们是谁', '@codex 讲个笑话', '随便聊聊']) {
      const { demo, settle } = stage();
      demo.say({ message: demo.opening });
      await settle();
      demo.say({ message });
      const session = await settle();
      expect(session.messages.at(-1)?.content).toContain('周五活动.md');
      demo.say({ message: '还在吗' });
      expect((await settle()).messages.at(-1)).toMatchObject({ memberId: 'demo-lead' });
    }
  });

  it('can be stopped, paused and rearranged like a real group', async () => {
    const { demo, settle, events } = stage([], () => new Promise(resolve => setTimeout(resolve, 0)));
    demo.say({ message: demo.opening });
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(demo.pause().phase).toBe('paused');
    const held = demo.snapshot().messages.at(-1)!.content;
    await new Promise(resolve => setTimeout(resolve, 30));
    expect(demo.snapshot().messages.at(-1)!.content.length).toBeLessThanOrEqual(held.length + 3);
    expect(demo.resume().phase).toBe('group_chat');
    const stopped = demo.stop();
    expect(stopped).toMatchObject({ phase: 'idle', groupQueue: [] });
    const count = events.length;
    await new Promise(resolve => setTimeout(resolve, 30));
    expect(events).toHaveLength(count);

    const { members } = demo.snapshot();
    const changed = demo.update({ members: [...members.slice(1), { ...members[1], id: undefined }], title: '新名字' });
    expect(changed.members.map(member => member.displayName)).toEqual(['Codex', 'DeepSeek', 'Codex 2']);
    expect(changed).toMatchObject({ id: DEMO_SESSION_ID, title: '新名字', moderatorId: 'demo-planner' });
    demo.say({ message: '在吗' });
    for (let i = 0; i < 400 && !demo.quiet; i++) await new Promise(resolve => setTimeout(resolve, 2));
    expect(demo.snapshot().messages.at(-1)).toMatchObject({ memberId: 'demo-planner', streaming: false });
    void settle;
  });
});
