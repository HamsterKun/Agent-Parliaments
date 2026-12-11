import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import ja from '../src/locales/ja.json';
import zh from '../src/locales/zh-CN.json';

// The Chinese and Japanese brand titles are set in subsets of handwritten fonts (scripts/subset-brand-font.mjs).
// A title with a character outside its subset would show that character in the fallback font.
const SUBSETS = [
  { file: 'ma-shan-zheng-brand', messages: zh.messages },
  { file: 'yuji-boku-brand', messages: ja.messages },
];

describe('brand font subsets', () => {
  for (const { file, messages } of SUBSETS) {
    it(`${file} covers every character of the titles set in it`, () => {
      const manifest = JSON.parse(readFileSync(path.resolve(__dirname, `../src/renderer/src/assets/fonts/${file}.json`), 'utf8')) as {
        keys: string[];
        text: string;
      };
      const strings = messages as Record<string, string>;
      const missing = manifest.keys.flatMap(key => [...strings[key]].filter(char => char.trim() && !manifest.text.includes(char)));
      // Run `node scripts/subset-brand-font.mjs` after changing one of these titles
      expect(missing).toEqual([]);
    });
  }
});
