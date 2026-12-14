/**
 * Language-agnostic i18n engine.
 *
 * The engine knows nothing about concrete languages: every language ships as a self-describing
 * locale pack (`{ meta, messages }`), registered at runtime. Built-in packs live in `src/locales/*.json`
 * and are discovered at build time; extra packs can be dropped into the user's `locales` folder.
 */
import type sourcePack from '../../locales/zh-CN.json';

/** Message keys come from the source pack, so a typo in `t('...')` fails type-checking. */
export type MessageKey = Extract<keyof (typeof sourcePack)['messages'], string>;
export type MessageParams = Record<string, string | number>;

export interface LocaleMeta {
  /** BCP 47 tag, e.g. `en`, `ja`, `zh-CN` */
  code: string;
  /** English name of the language, shown next to the native name */
  name: string;
  /** Name in the language itself, shown in the language menu */
  nativeName: string;
  /** Pack to consult for missing keys before the source pack, e.g. `zh-TW` → `zh-CN` */
  fallback?: string;
}

export interface LocalePack {
  meta: LocaleMeta;
  messages: Record<string, string>;
}

/** The pack every key is defined in; the last resort of every lookup. */
export const SOURCE_LOCALE = 'zh-CN';

const packs = new Map<string, LocalePack>();
const listeners = new Set<(locale: string) => void>();
const pluralRules = new Map<string, Intl.PluralRules>();
let current = SOURCE_LOCALE;

/** Validates untrusted pack data (it may come from a user-supplied file). Returns null when unusable. */
export function parseLocalePack(data: unknown): LocalePack | null {
  if (!data || typeof data !== 'object') return null;
  const { meta, messages } = data as Partial<LocalePack>;
  if (!meta || typeof meta !== 'object' || !messages || typeof messages !== 'object') return null;
  const code = typeof meta.code === 'string' ? meta.code.trim() : '';
  if (!/^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/.test(code)) return null;
  const clean: Record<string, string> = {};
  for (const [key, value] of Object.entries(messages)) {
    if (typeof value === 'string') clean[key] = value;
  }
  return {
    meta: {
      code,
      name: typeof meta.name === 'string' && meta.name.trim() ? meta.name : code,
      nativeName: typeof meta.nativeName === 'string' && meta.nativeName.trim() ? meta.nativeName : code,
      fallback: typeof meta.fallback === 'string' && meta.fallback.trim() ? meta.fallback.trim() : undefined,
    },
    messages: clean,
  };
}

/** Registers a pack. A pack for an already-known code is layered on top of it (override or extend). */
export function registerLocalePack(data: unknown): LocalePack | null {
  const pack = parseLocalePack(data);
  if (!pack) return null;
  const existing = packs.get(pack.meta.code);
  packs.set(pack.meta.code, existing
    ? { meta: { ...existing.meta, ...pack.meta }, messages: { ...existing.messages, ...pack.messages } }
    : pack);
  return pack;
}

export function availableLocales(): LocaleMeta[] {
  return [...packs.values()].map(pack => pack.meta);
}

export function hasLocale(code: string): boolean {
  return packs.has(code);
}

export function getLocale(): string {
  return current;
}

/** Picks the best registered locale for a list of preferences (exact tag, then same language). */
export function matchLocale(preferences: readonly (string | null | undefined)[], defaultLocale = SOURCE_LOCALE): string {
  const codes = [...packs.keys()];
  for (const raw of preferences) {
    if (!raw) continue;
    const wanted = raw.trim().replace(/_/g, '-').toLowerCase();
    const exact = codes.find(code => code.toLowerCase() === wanted);
    if (exact) return exact;
    const language = wanted.split('-')[0];
    const sameLanguage = codes.find(code => code.toLowerCase().split('-')[0] === language);
    if (sameLanguage) return sameLanguage;
  }
  return packs.has(defaultLocale) ? defaultLocale : SOURCE_LOCALE;
}

export function setLocale(code: string): string {
  const next = packs.has(code) ? code : matchLocale([code]);
  if (next !== current) {
    current = next;
    listeners.forEach(listener => listener(next));
  }
  return current;
}

export function onLocaleChange(listener: (locale: string) => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function lookupChain(locale: string): LocalePack[] {
  const chain: LocalePack[] = [];
  const seen = new Set<string>();
  let code: string | undefined = locale;
  while (code && !seen.has(code)) {
    seen.add(code);
    const pack = packs.get(code);
    if (!pack) break;
    chain.push(pack);
    code = pack.meta.fallback;
  }
  const source = packs.get(SOURCE_LOCALE);
  if (source && !seen.has(SOURCE_LOCALE)) chain.push(source);
  return chain;
}

function pluralCategory(locale: string, count: number): string {
  let rules = pluralRules.get(locale);
  if (!rules) {
    try {
      rules = new Intl.PluralRules(locale);
    } catch {
      rules = new Intl.PluralRules('en');
    }
    pluralRules.set(locale, rules);
  }
  return rules.select(count);
}

/**
 * Translates a key in the current locale, falling back along the pack's `fallback` chain and finally
 * the source pack. `{name}` placeholders are filled from `params`. When `params.count` is a number,
 * a plural variant `key#one` / `key#other` (Intl.PluralRules categories) is preferred if the pack has one.
 */
export function t(key: MessageKey, params?: MessageParams): string {
  return translate(current, key, params);
}

export function translate(locale: string, key: MessageKey, params?: MessageParams): string {
  const count = params?.count;
  let template: string | undefined;
  for (const pack of lookupChain(locale)) {
    if (typeof count === 'number') {
      template = pack.messages[`${key}#${pluralCategory(pack.meta.code, count)}`];
      if (template !== undefined) break;
    }
    template = pack.messages[key];
    if (template !== undefined) break;
  }
  if (template === undefined) return key;
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    Object.prototype.hasOwnProperty.call(params, name) ? String(params[name]) : match);
}

/** Lists the `{placeholders}` used by a message, for pack validation. */
export function messagePlaceholders(message: string): string[] {
  return [...new Set([...message.matchAll(/\{(\w+)\}/g)].map(match => match[1]))].sort();
}
