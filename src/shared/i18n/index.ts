/// <reference types="vite/client" />
/**
 * Entry point of the i18n layer. Importing it registers every built-in locale pack found in
 * `src/locales/*.json`: adding a language is adding a JSON file there (or, without rebuilding,
 * dropping one into the app's user `locales` folder). No code names a concrete language.
 */
import { registerLocalePack } from './core';

const builtInPacks = import.meta.glob<unknown>('../../locales/*.json', { eager: true, import: 'default' });
for (const pack of Object.values(builtInPacks)) registerLocalePack(pack);

/** UI language for systems whose language has no pack. */
export const DEFAULT_UI_LOCALE = 'en';

export * from './core';
