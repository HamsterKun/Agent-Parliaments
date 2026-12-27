#!/usr/bin/env node
/**
 * The brand titles are set in a handwritten face per language, all SIL OFL 1.1. The CJK ones are several MB
 * each and only a handful of fixed titles use them, so instead of bundling whole families this fetches, for
 * each, a subset holding exactly its titles' characters (plus Latin letters and digits) from Google Fonts,
 * which serves the same OFL fonts:
 *   Chinese  Ma Shan Zheng (马善政毛笔楷书)
 *   Japanese Yuji Boku (佑字朴)
 * English uses Kaushan Script unmodified from Fontsource (main.tsx): its license reserves the font name for
 * unmodified copies, and the Latin file is small anyway.
 *
 *   node scripts/subset-brand-font.mjs
 *
 * Re-run it whenever a title in BRAND_KEYS changes; tests/brand-font.test.ts fails until you do.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

export const BRAND_KEYS = ['home.heading', 'home.code.heading', 'home.group.heading', 'chat.empty.heading', 'chat.code.empty.heading', 'chat.group.empty.heading'];
export const BRAND_FONTS = [
  { locale: 'zh-CN', family: 'Ma Shan Zheng', file: 'ma-shan-zheng-brand' },
  { locale: 'ja', family: 'Yuji Boku', file: 'yuji-boku-brand' },
];
const LATIN = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
const root = path.resolve(import.meta.dirname, '..');
const outDir = path.join(root, 'src', 'renderer', 'src', 'assets', 'fonts');
// A current browser user agent gets woff2
const userAgent = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36';

// fonts.googleapis.com is unreachable from mainland China; Google serves the same fonts from googleapis.cn
// (whose CSS points at fonts.gstatic.cn).
async function googleFontsCss(query) {
  let lastError;
  for (const host of ['fonts.googleapis.com', 'fonts.googleapis.cn']) {
    try {
      const response = await fetch(`https://${host}/${query}`, { headers: { 'User-Agent': userAgent }, signal: AbortSignal.timeout(20_000) });
      if (response.ok) return await response.text();
      lastError = new Error(`${host} answered ${response.status}`);
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError;
}

mkdirSync(outDir, { recursive: true });
for (const { locale, family, file } of BRAND_FONTS) {
  const messages = JSON.parse(readFileSync(path.join(root, 'src', 'locales', `${locale}.json`), 'utf8')).messages;
  const chars = new Set(LATIN);
  for (const key of BRAND_KEYS) {
    if (typeof messages[key] !== 'string') throw new Error(`${locale} has no ${key}`);
    for (const char of messages[key]) if (char.trim()) chars.add(char);
  }
  const text = [...chars].sort().join('');

  const css = await googleFontsCss(`css2?family=${family.replaceAll(' ', '+')}&text=${encodeURIComponent(text)}`);
  const url = css.match(/url\((https:[^)]+)\)\s*format\('woff2'\)/)?.[1];
  if (!url) throw new Error(`No woff2 for ${family} in the Google Fonts response:\n${css}`);
  const response = await fetch(url, { headers: { 'User-Agent': userAgent }, signal: AbortSignal.timeout(60_000) });
  if (!response.ok) throw new Error(`${url} answered ${response.status}`);
  const font = Buffer.from(await response.arrayBuffer());

  writeFileSync(path.join(outDir, `${file}.woff2`), font);
  writeFileSync(path.join(outDir, `${file}.json`), `${JSON.stringify({ family, locale, keys: BRAND_KEYS, text }, null, 2)}\n`);
  console.log(`${family}: ${font.length} bytes, ${chars.size} characters`);
}
