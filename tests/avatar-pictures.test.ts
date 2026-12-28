import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const KEY = 'ap.avatars.uploaded';
const picture = (name: string) => ({ name, data: `data:image/webp;base64,${Buffer.from(name).toString('base64')}` });
let saved: Map<string, string>;

/** The store as the app finds it after a start */
const load = async () => {
  vi.resetModules();
  return (await import('../src/renderer/src/store/useAvatarStore')).useAvatarStore;
};

beforeEach(() => {
  saved = new Map();
  vi.stubGlobal('localStorage', { getItem: (key: string) => saved.get(key) ?? null, setItem: (key: string, value: string) => { saved.set(key, value); } });
});
afterEach(() => vi.unstubAllGlobals());

it('keeps uploaded pictures across restarts until they are deleted, each of them once', async () => {
  const first = await load();
  for (const name of ['a', 'b', 'a']) first.getState().add(picture(name));
  expect((await load()).getState().pictures).toEqual([picture('a'), picture('b')]);
  first.getState().remove(picture('a').data);
  expect((await load()).getState().pictures).toEqual([picture('b')]);
});

it('starts empty from unreadable data, and still offers a picture that could not be stored', async () => {
  saved.set(KEY, '{broken');
  expect((await load()).getState().pictures).toEqual([]);
  saved.set(KEY, JSON.stringify([null, { name: 'x', data: 'https://example.com/x.png' }, picture('ok')]));
  const store = await load();
  expect(store.getState().pictures).toEqual([picture('ok')]);
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => { throw new Error('QuotaExceededError'); } });
  store.getState().add(picture('new'));
  expect(store.getState().pictures).toEqual([picture('ok'), picture('new')]);
});
