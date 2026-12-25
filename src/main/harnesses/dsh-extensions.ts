import fs from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { dump, load } from 'js-yaml';
import type { EngineExtension, EngineExtensionSelection } from '../../shared/types';
import { t } from '../../shared/i18n';
import { logger } from '../logger';
import { asRecord, firstString, type HarnessCommand } from './codex-adapter';
import { dshHomeDir, dshSchema, readDshEntryConfig } from './dsh-config';
import { runInstallProcess } from './harness-distributions';

/**
 * DSH keeps plugins and extra skill folders per profile. Council turns run in the headless one, so what the user
 * added in the desktop app (or the web UI) is missing there until it is brought over.
 */
const COUNCIL_PROFILE = 'headless';
const USER_PROFILES = ['desktop', 'web'] as const;
const INSTALL_TIMEOUT = 5 * 60_000;

const PACKAGE_NAME = /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/i;
const SKILL_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const EXACT_VERSION = /^\d+\.\d+\.\d+[\w.+-]*$/;
/** What a dependency spec may contain: it reaches a command line, on Windows through cmd.exe */
const SAFE_SPEC = /^[\w@:/.\\+#~= -]+$/;

const profileDir = (dshHome: string, profile: string) => path.join(dshHome, 'profiles', profile);

function readJson(file: string): Record<string, unknown> {
  try {
    return asRecord(JSON.parse(fs.readFileSync(file, 'utf8')));
  } catch {
    return {};
  }
}

/** Plugins a profile loads, without the ones DSH ships itself */
function profilePlugins(dshHome: string, profile: string): string[] {
  const bundles = asRecord(asRecord(readJson(path.join(profileDir(dshHome, profile), 'package.json')).dsh).profile).bundles;
  return (Array.isArray(bundles) ? bundles : [])
    .filter((name): name is string => typeof name === 'string' && PACKAGE_NAME.test(name) && !name.startsWith('@deepseek-ai/'));
}

const installedPackage = (dshHome: string, profile: string, name: string) =>
  readJson(path.join(profileDir(dshHome, profile), 'node_modules', name, 'package.json'));

/** What to pass to `add` for the same plugin the user has: that version, or the folder or repository it came from */
function pluginSpec(dshHome: string, profile: string, name: string): string {
  const dir = profileDir(dshHome, profile);
  const spec = firstString(asRecord(readJson(path.join(dir, 'package.json')).dependencies)[name])?.trim() ?? '';
  const local = /^(file|link):(.+)$/.exec(spec);
  if (local) return `${name}@${local[1]}:${path.resolve(dir, local[2])}`;
  if (/[:/]/.test(spec)) return `${name}@${spec}`;
  const version = firstString(installedPackage(dshHome, profile, name).version);
  return version && EXACT_VERSION.test(version) ? `${name}@${version}` : name;
}

function listPlugins(dshHome: string): EngineExtension[] {
  const enabled = new Set(profilePlugins(dshHome, COUNCIL_PROFILE));
  const plugins = new Map<string, EngineExtension>();
  for (const profile of [...USER_PROFILES, COUNCIL_PROFILE] as const) {
    for (const name of profilePlugins(dshHome, profile)) {
      if (plugins.has(name)) continue;
      const manifest = installedPackage(dshHome, profile, name);
      plugins.set(name, {
        kind: 'plugin', name, enabled: enabled.has(name), source: profile === COUNCIL_PROFILE ? 'council' : profile,
        version: firstString(manifest.version), description: firstString(manifest.description),
      });
    }
  }
  return [...plugins.values()];
}

interface FoundSkill { name: string; description?: string; entry: string }

/** Skills directly in a folder, the way DSH finds them: `<name>/SKILL.md` or `<name>.md` */
function skillsIn(root: string): FoundSkill[] {
  let names: string[];
  try {
    names = fs.readdirSync(root).filter(name => !name.startsWith('.')).sort();
  } catch {
    return [];
  }
  return names.flatMap(entry => {
    const file = path.join(root, entry);
    try {
      const text = fs.readFileSync(/\.md$/i.test(entry) ? file : path.join(file, 'SKILL.md'), 'utf8');
      const front = asRecord(load(/^\uFEFF?---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1] ?? '', { schema: dshSchema }));
      const name = firstString(front.name);
      return name && SKILL_NAME.test(name) && firstString(front.description)
        ? [{ name, description: firstString(front.description), entry: file }] : [];
    } catch {
      return [];
    }
  });
}

const councilSkillsDir = (dshHome: string) => path.join(dshHome, 'parliament-skills');

const customSkillDirs = (config: Record<string, unknown>) =>
  (Array.isArray(config.customSkillDirs) ? config.customSkillDirs : []).filter((dir): dir is string => typeof dir === 'string');

const skillConfig = (dshHome: string, profile: string) => ({
  ...readDshEntryConfig(path.join(dshHome, 'cordis.patch.yml'), 'skill-filesystem'),
  ...readDshEntryConfig(path.join(profileDir(dshHome, profile), 'cordis.patch.yml'), 'skill-filesystem'),
});

/** Every skill the user has for DSH. Those every profile reads, council turns included, are there without importing. */
function listSkills(dshHome: string): Array<EngineExtension & { entry: string }> {
  const skills = new Map<string, EngineExtension & { entry: string }>();
  const add = (found: FoundSkill[], source: EngineExtension['source'], enabled: (skill: FoundSkill) => boolean) => {
    for (const skill of found) {
      if (!skills.has(skill.name)) skills.set(skill.name, { kind: 'skill', ...skill, source, enabled: enabled(skill) });
    }
  };
  const shared = [...customSkillDirs(skillConfig(dshHome, COUNCIL_PROFILE)), path.join(dshHome, 'skills'),
    path.join(process.env.DSH_AGENTS_HOME || path.join(homedir(), '.agents'), 'skills')];
  for (const root of shared) add(skillsIn(root), 'shared', () => true);
  const imported = skillsIn(councilSkillsDir(dshHome));
  const importedNames = new Set(imported.map(skill => skill.name));
  for (const profile of USER_PROFILES) {
    for (const root of customSkillDirs(skillConfig(dshHome, profile))) {
      if (path.isAbsolute(root)) add(skillsIn(root), profile, skill => importedNames.has(skill.name));
    }
  }
  // Imported earlier and gone from the desktop app since: still listed, so it can be taken out
  add(imported, 'council', () => true);
  return [...skills.values()];
}

export function listDshExtensions(dshHome = dshHomeDir()): EngineExtension[] {
  return [...listPlugins(dshHome), ...listSkills(dshHome).map(({ entry: _entry, ...skill }) => skill)];
}

/** Takes an imported skill out: only ever the link or copy made here, never the user's own folder it points to */
function removeImportedSkill(dshHome: string, name: string): void {
  for (const skill of skillsIn(councilSkillsDir(dshHome))) {
    if (skill.name === name) fs.unlinkSync(skill.entry);
  }
}

function importSkill(dshHome: string, skill: FoundSkill): void {
  const dir = councilSkillsDir(dshHome);
  fs.mkdirSync(dir, { recursive: true });
  if (/\.md$/i.test(skill.entry)) {
    fs.copyFileSync(skill.entry, path.join(dir, `${skill.name}.md`));
  } else {
    // A link, so later edits to the skill reach the council too; a junction needs no administrator rights on Windows
    const link = path.join(dir, skill.name);
    if (fs.lstatSync(link, { throwIfNoEntry: false })?.isSymbolicLink()) fs.unlinkSync(link);
    fs.symlinkSync(skill.entry, link, 'junction');
  }
}

/** Makes council turns load exactly the listed plugins and importable skills */
export async function applyDshExtensions(command: HarnessCommand, selection: EngineExtensionSelection, dshHome = dshHomeDir(),
  run: typeof runInstallProcess = runInstallProcess): Promise<void> {
  const plugins = listPlugins(dshHome);
  const wantedPlugins = new Set(selection.plugins);
  const added = plugins.filter(plugin => wantedPlugins.has(plugin.name) && !plugin.enabled);
  const removed = plugins.filter(plugin => !wantedPlugins.has(plugin.name) && plugin.enabled);
  const manage = (...args: string[]) =>
    run(command, ['plugin', '--profile', COUNCIL_PROFILE, ...args], AbortSignal.timeout(INSTALL_TIMEOUT), dshHome);

  const wantedSkills = new Set(selection.skills);
  for (const skill of listSkills(dshHome)) {
    if (skill.source === 'shared' || wantedSkills.has(skill.name) === skill.enabled) continue;
    if (skill.enabled) removeImportedSkill(dshHome, skill.name);
    else importSkill(dshHome, skill);
  }
  if (removed.length) await manage('remove', ...removed.map(plugin => plugin.name));
  // One at a time: a plugin that cannot be added does not keep the others out
  const failures: string[] = [];
  for (const plugin of added) {
    try {
      const spec = pluginSpec(dshHome, plugin.source, plugin.name);
      if (!SAFE_SPEC.test(spec)) throw new Error(t('engines.extensions.unsupportedSource'));
      await manage('add', spec);
      if (!profilePlugins(dshHome, COUNCIL_PROFILE).includes(plugin.name)) throw new Error(t('engines.extensions.notEnabled'));
    } catch (error) {
      logger.warn('dsh', `Adding plugin ${plugin.name} to the ${COUNCIL_PROFILE} profile failed`, error);
      failures.push(`${plugin.name}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  if (failures.length) throw new Error(failures.join('\n'));
}

/** Runtime patch entry that lets a council turn see the imported skills, or nothing when there are none */
export function dshSkillPatch(dshHome = dshHomeDir()): string {
  const dir = councilSkillsDir(dshHome);
  if (!skillsIn(dir).length) return '';
  // An overlay replaces the entry's whole config: keep what the user set there
  const config = skillConfig(dshHome, COUNCIL_PROFILE);
  return dump([{ id: 'skill-filesystem', config: { ...config, customSkillDirs: [...customSkillDirs(config), dir] } }],
    { schema: dshSchema, noRefs: true });
}
