import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import notes from '../src/renderer/src/release-notes.json';
import { WhatsNew } from '../src/main/whats-new';

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ap-update-'));
});
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

it('ships translated notes for the package being built', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '../package.json'), 'utf8'));
  expect(notes.version).toBe(pkg.version);
  for (const items of [notes['zh-CN'], notes.en, notes.ja]) {
    expect(items.length).toBeGreaterThan(0);
    expect(items.every(item => item.trim())).toBe(true);
  }
});

it('skips first install, shows an upgrade once and remembers the highest shown version', () => {
  expect(new WhatsNew(dir, '1.9.0').get()).toBeNull();
  expect(new WhatsNew(dir, '1.9.0').get()).toBeNull();
  const upgrade = new WhatsNew(dir, '1.10.0');
  expect(upgrade.get()).toBe('1.10.0');
  upgrade.markShown();
  expect(upgrade.get()).toBeNull();
  for (const version of ['1.10.0', '1.9.0', '1.10.0']) {
    expect(new WhatsNew(dir, version).get()).toBeNull();
  }
});

it('supports offline manual upgrades from a legacy installation', () => {
  fs.mkdirSync(path.join(dir, 'sessions'));
  const upgrade = new WhatsNew(dir, '2.1.0');
  expect(upgrade.get()).toBe('2.1.0');
  upgrade.markShown();
  expect(new WhatsNew(dir, '2.1.0').get()).toBeNull();
});
