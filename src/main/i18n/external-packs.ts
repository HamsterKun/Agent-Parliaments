import fs from 'node:fs';
import path from 'node:path';
import { registerLocalePack, type LocalePack } from '../../shared/i18n';

const MAX_PACK_BYTES = 2 * 1024 * 1024;

/**
 * Loads user-supplied locale packs (`<dir>/*.json`) so a language can be added or corrected without
 * rebuilding the app. Packs are registered here and returned so the renderer can register them too.
 */
export function loadExternalLocalePacks(dir: string): LocalePack[] {
  try {
    fs.mkdirSync(dir, { recursive: true });
  } catch {
    return [];
  }
  const loaded: LocalePack[] = [];
  for (const entry of fs.readdirSync(dir).filter(name => name.toLowerCase().endsWith('.json')).sort()) {
    const file = path.join(dir, entry);
    try {
      if (fs.statSync(file).size > MAX_PACK_BYTES) continue;
      const pack = registerLocalePack(JSON.parse(fs.readFileSync(file, 'utf8').replace(/^﻿/, '')));
      if (pack) loaded.push(pack);
      else console.warn(`[i18n] Ignored locale pack without valid meta/messages: ${file}`);
    } catch (error) {
      console.warn(`[i18n] Failed to load locale pack ${file}:`, error);
    }
  }
  return loaded;
}
