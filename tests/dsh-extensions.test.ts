import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { load } from 'js-yaml';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { applyDshExtensions, dshSkillPatch, listDshExtensions } from '../src/main/harnesses/dsh-extensions';
import type { runInstallProcess } from '../src/main/harnesses/harness-distributions';

const command = { file: 'dsh', args: [] };
let root: string;
let home: string;

const write = (file: string, content: string) => {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, content, 'utf8');
};
const profile = (name: string, bundles: string[], dependencies: Record<string, string> = {}) =>
  write(path.join(home, 'profiles', name, 'package.json'),
    JSON.stringify({ dependencies, dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', ...bundles] } } }));
const installed = (name: string, version: string) =>
  write(path.join(home, 'profiles', 'desktop', 'node_modules', name, 'package.json'), JSON.stringify({ name, version, description: `About ${name}` }));
const skill = (dir: string, name: string) => write(path.join(dir, name, 'SKILL.md'), `---\nname: ${name}\ndescription: Does ${name}\n---\nBody of ${name}\n`);
const desktopSkills = (dir: string) => write(path.join(home, 'profiles', 'desktop', 'cordis.patch.yml'),
  `- id: skill-filesystem\n  config:\n    customSkillDirs:\n      - ${JSON.stringify(dir)}\n`);

/** Stands in for `dsh plugin`: changes the headless profile's plugin list, or fails */
const dsh = (failing?: string) => vi.fn(async (_command, args: string[]) => {
  const [, , , action, ...specs] = args;
  if (failing && specs[0].startsWith(failing)) throw new Error('ERR_PNPM_FETCH_404');
  const file = path.join(home, 'profiles', 'headless', 'package.json');
  const current: string[] = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')).dsh.profile.bundles : [];
  const names = specs.map(spec => spec.replace(/(?<=.)@.*$/, ''));
  profile('headless', action === 'add' ? [...current, ...names] : current.filter(name => !names.includes(name)));
  return '';
}) satisfies typeof runInstallProcess;

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'parliament-dsh-ext-'));
  home = path.join(root, 'dsh');
  vi.stubEnv('DSH_AGENTS_HOME', path.join(root, 'agents'));
});
afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true, force: true });
});

it('lists the plugins of the desktop app and web UI, without DSH’s own, and what the council already loads', () => {
  expect(listDshExtensions(home)).toEqual([]);
  profile('desktop', ['@openviking/dsh-memory-plugin', 'both', 'bad"; calc']);
  profile('web', ['both', 'web-only']);
  profile('headless', ['both', 'council-only']);
  installed('@openviking/dsh-memory-plugin', '1.0.13');
  expect(listDshExtensions(home)).toMatchObject([
    { name: '@openviking/dsh-memory-plugin', source: 'desktop', enabled: false, version: '1.0.13', description: 'About @openviking/dsh-memory-plugin' },
    { name: 'both', source: 'desktop', enabled: true },
    { name: 'web-only', source: 'web', enabled: false },
    { name: 'council-only', source: 'council', enabled: true },
  ]);
});

it('adds the chosen plugins as the user has them, and takes the others out', async () => {
  profile('desktop', ['@openviking/dsh-memory-plugin', 'local', 'from-git', 'skipped'],
    { '@openviking/dsh-memory-plugin': '^1.0.0', local: 'file:../../my plugin', 'from-git': 'git+https://git.test/a/b.git#abc' });
  installed('@openviking/dsh-memory-plugin', '1.0.13');
  profile('headless', ['old']);
  const run = dsh();
  await applyDshExtensions(command, { plugins: ['@openviking/dsh-memory-plugin', 'local', 'from-git'], skills: [] }, home, run);
  expect(run.mock.calls.map(call => call[1].slice(3))).toEqual([
    ['remove', 'old'],
    ['add', '@openviking/dsh-memory-plugin@1.0.13'],
    ['add', `local@file:${path.join(home, 'my plugin')}`],
    ['add', 'from-git@git+https://git.test/a/b.git#abc'],
  ]);
  expect(run.mock.calls.every(call => call[1].slice(0, 3).join(' ') === 'plugin --profile headless')).toBe(true);

  run.mockClear();
  await applyDshExtensions(command, { plugins: ['@openviking/dsh-memory-plugin', 'local', 'from-git'], skills: [] }, home, run);
  expect(run).not.toHaveBeenCalled();
});

it('reports a plugin that cannot be added and still adds the rest', async () => {
  profile('desktop', ['missing', 'unsafe', 'fine'], { unsafe: 'https://host.test/a.tgz?x=1&calc' });
  const run = dsh('missing');
  await expect(applyDshExtensions(command, { plugins: ['missing', 'unsafe', 'fine'], skills: [] }, home, run))
    .rejects.toThrow(/missing: ERR_PNPM_FETCH_404\nunsafe: /);
  expect(run.mock.calls.some(call => call[1].join(' ').includes('calc'))).toBe(false);
  expect(listDshExtensions(home).filter(extension => extension.enabled).map(extension => extension.name)).toEqual(['fine']);
});

it('imports skills only the desktop app reads; shared ones are always on', async () => {
  const own = path.join(root, 'my skills');
  skill(own, 'review-code');
  write(path.join(own, 'flat.md'), '---\nname: flat\ndescription: One file\n---\nBody\n');
  write(path.join(own, 'broken', 'SKILL.md'), 'no front matter');
  skill(path.join(home, 'skills'), 'shared-one');
  skill(path.join(root, 'agents', 'skills'), 'agents-one');
  desktopSkills(own);
  const state = () => Object.fromEntries(listDshExtensions(home).map(item => [item.name, `${item.source} ${item.enabled}`]));
  expect(state()).toEqual({ 'shared-one': 'shared true', 'agents-one': 'shared true', flat: 'desktop false', 'review-code': 'desktop false' });
  expect(dshSkillPatch(home)).toBe('');

  const run = dsh();
  await applyDshExtensions(command, { plugins: [], skills: ['review-code', 'flat'] }, home, run);
  expect(run).not.toHaveBeenCalled();
  expect(state()).toMatchObject({ flat: 'desktop true', 'review-code': 'desktop true' });
  expect(lstatSync(path.join(home, 'parliament-skills', 'review-code')).isSymbolicLink()).toBe(true);

  // What the user set for the headless profile stays
  write(path.join(home, 'profiles', 'headless', 'cordis.patch.yml'),
    "- id: skill-filesystem\n  config:\n    watch: false\n    agentsHome: !!js env('X')\n    customSkillDirs:\n      - /mine\n");
  const patch = dshSkillPatch(home);
  expect(patch).toMatch(/agentsHome: !!js.*env/);
  expect(load(patch.replace(/!!js/g, ''))).toMatchObject([
    { id: 'skill-filesystem', config: { watch: false, customSkillDirs: ['/mine', path.join(home, 'parliament-skills')] } },
  ]);

  // Taking a skill out removes the link, never the user's folder behind it
  await applyDshExtensions(command, { plugins: [], skills: ['flat'] }, home, run);
  expect(state()).toMatchObject({ flat: 'desktop true', 'review-code': 'desktop false' });
  expect(readFileSync(path.join(own, 'review-code', 'SKILL.md'), 'utf8')).toContain('Body of review-code');
});
