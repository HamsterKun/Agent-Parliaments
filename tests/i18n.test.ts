import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  availableLocales, getLocale, matchLocale, messagePlaceholders, parseLocalePack, registerLocalePack,
  setLocale, SOURCE_LOCALE, startupLocale, t, translate, type MessageKey,
} from '../src/shared/i18n';
import { builtInWorkflowPresets, validateWorkflowPreset, WORKFLOW_NODE_CATALOG } from '../src/shared/workflow';
import { loadExternalLocalePacks } from '../src/main/i18n/external-packs';

const localesDir = path.join(__dirname, '..', 'src', 'locales');
const packFiles = fs.readdirSync(localesDir).filter(file => file.endsWith('.json'));
const readPack = (file: string) => JSON.parse(fs.readFileSync(path.join(localesDir, file), 'utf8'));
const source = readPack(`${SOURCE_LOCALE}.json`);
const sourceKeys = Object.keys(source.messages);
const PLURAL_CATEGORIES = new Set(['zero', 'one', 'two', 'few', 'many', 'other']);

afterEach(() => {
  setLocale(SOURCE_LOCALE);
});

describe('built-in locale packs', () => {
  it('registers every pack in src/locales, including English and Japanese', () => {
    const codes = availableLocales().map(meta => meta.code);
    expect(codes).toEqual(expect.arrayContaining(['zh-CN', 'en', 'ja']));
    expect(packFiles.map(file => file.replace(/\.json$/, '')).sort()).toEqual(expect.arrayContaining(['zh-CN', 'en', 'ja']));
  });

  for (const file of packFiles) {
    describe(file, () => {
      const pack = readPack(file);

      it('names its code after the file and has display names', () => {
        expect(pack.meta.code).toBe(file.replace(/\.json$/, ''));
        expect(pack.meta.name).toBeTruthy();
        expect(pack.meta.nativeName).toBeTruthy();
      });

      it('translates every source key and nothing else', () => {
        const keys = Object.keys(pack.messages);
        expect(sourceKeys.filter(key => !keys.includes(key))).toEqual([]);
        const unknown = keys.filter(key => {
          const [base, category] = key.split('#');
          return !sourceKeys.includes(base) || (category !== undefined && !PLURAL_CATEGORIES.has(category));
        });
        expect(unknown).toEqual([]);
      });

      it('keeps the same placeholders as the source text', () => {
        const mismatched = Object.entries(pack.messages as Record<string, string>).filter(([key, value]) => {
          const base = key.split('#')[0];
          return messagePlaceholders(value).join() !== messagePlaceholders(source.messages[base]).join();
        }).map(([key]) => key);
        expect(mismatched).toEqual([]);
      });

      it('has no empty messages', () => {
        expect(Object.entries(pack.messages).filter(([, value]) => !String(value).trim()).map(([key]) => key)).toEqual([]);
      });
    });
  }
});

describe('i18n engine', () => {
  it('only consults the OS when there is no saved language', () => {
    const never = (): string[] => { throw new Error('unexpected system language lookup'); };
    expect(startupLocale('ja', never)).toBe('ja');
    expect(startupLocale('missing', never)).toBe('en');
    expect(startupLocale(null, () => ['fr-FR', 'zh_Hans_CN'])).toBe('zh-CN');
    expect(startupLocale(null, () => ['ja-JP'])).toBe('ja');
    expect(startupLocale(null, () => ['fr-FR'])).toBe('en');
    expect(startupLocale(null, () => [])).toBe('en');
  });

  it('interpolates parameters and leaves unknown placeholders alone', () => {
    setLocale('en');
    expect(t('workflow.copyName', { name: 'Plan' })).toBe('Plan (copy)');
    expect(translate('en', 'workflow.copyName')).toBe('{name} (copy)');
  });

  it('picks plural variants with Intl.PluralRules', () => {
    setLocale('en');
    expect(t('sidebar.seatsAndPhase', { count: 1, phase: 'Paused' })).toBe('1 seat · Paused');
    expect(t('sidebar.seatsAndPhase', { count: 3, phase: 'Paused' })).toBe('3 seats · Paused');
    setLocale('ja');
    expect(t('sidebar.seatsAndPhase', { count: 1, phase: '停止' })).toBe('1 席 · 停止');
  });

  it('falls back along the pack chain and then to the source pack', () => {
    registerLocalePack({ meta: { code: 'en-GB', name: 'English (UK)', nativeName: 'English (UK)', fallback: 'en' }, messages: { 'common.cancel': 'Cancel it' } });
    registerLocalePack({ meta: { code: 'xx', name: 'Test', nativeName: 'Test' }, messages: {} });
    setLocale('en-GB');
    expect(t('common.cancel')).toBe('Cancel it');
    expect(t('common.close')).toBe('Close');
    setLocale('xx');
    expect(t('common.close')).toBe('关闭');
  });

  it('matches system languages to registered packs', () => {
    expect(matchLocale(['ja-JP'])).toBe('ja');
    expect(matchLocale(['zh-Hans-CN'])).toBe('zh-CN');
    expect(matchLocale(['en-US'])).toBe('en');
    expect(matchLocale(['fr-FR'], 'en')).toBe('en');
    expect(setLocale('ja-JP')).toBe('ja');
    expect(getLocale()).toBe('ja');
  });

  it('rejects malformed packs and drops non-string messages', () => {
    expect(parseLocalePack(null)).toBeNull();
    expect(parseLocalePack({ meta: { code: '../evil' }, messages: {} })).toBeNull();
    expect(parseLocalePack({ meta: { code: 'de' } })).toBeNull();
    const pack = parseLocalePack({ meta: { code: 'de' }, messages: { 'common.close': 'Schließen', 'common.cancel': 42 } });
    expect(pack?.messages).toEqual({ 'common.close': 'Schließen' });
    expect(pack?.meta.nativeName).toBe('de');
  });

  it('gives every workflow node type a translated title and description in every pack', () => {
    for (const meta of availableLocales()) {
      setLocale(meta.code);
      for (const node of WORKFLOW_NODE_CATALOG) {
        expect(node.title).not.toContain('workflow.node.');
        expect(node.shortDesc).not.toContain('workflow.node.');
      }
    }
  });

  it('builds the built-in presets in the UI language, with stable IDs and valid graphs', () => {
    setLocale(SOURCE_LOCALE);
    const zh = builtInWorkflowPresets();
    setLocale('en');
    const en = builtInWorkflowPresets();
    expect(en.map(preset => preset.id)).toEqual(zh.map(preset => preset.id));
    expect(en[0].name).toBe('Standard consensus');
    expect(en[0].nodes[0].label).toBe(t('workflow.node.start.title' as MessageKey));
    for (const preset of en) expect(validateWorkflowPreset(preset).valid).toBe(true);
  });
});

describe('external locale packs', () => {
  it('loads valid JSON packs from the user folder and skips broken ones', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ap-locales-'));
    try {
      fs.writeFileSync(path.join(dir, 'ko.json'), `﻿${JSON.stringify({ meta: { code: 'ko', name: 'Korean', nativeName: '한국어' }, messages: { 'common.close': '닫기' } })}`);
      fs.writeFileSync(path.join(dir, 'broken.json'), '{ not json');
      fs.writeFileSync(path.join(dir, 'nometa.json'), JSON.stringify({ messages: {} }));
      const loaded = loadExternalLocalePacks(dir);
      expect(loaded.map(pack => pack.meta.code)).toEqual(['ko']);
      setLocale('ko');
      expect(t('common.close')).toBe('닫기');
      expect(t('common.cancel')).toBe('取消');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
