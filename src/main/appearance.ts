import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { nativeTheme } from 'electron';
import type { ThemePreference } from '../shared/types';
import { logger } from './logger';

const THEMES: ThemePreference[] = ['system', 'light', 'dark'];
export const WINDOW_BACKGROUND = { light: '#F4F5F7', dark: '#0F1013' } as const;

/**
 * Light, dark or the system's appearance, kept in the user data folder. nativeTheme.themeSource drives
 * prefers-color-scheme in every window, so the page, native controls and the tray menu all follow it.
 */
export class Appearance {
  private readonly file: string;

  constructor(userData: string) {
    this.file = path.join(userData, 'appearance.json');
    let theme: ThemePreference = 'system';
    try {
      const stored = JSON.parse(readFileSync(this.file, 'utf8'))?.theme;
      if (THEMES.includes(stored)) theme = stored;
    } catch {
      // First run, or an unreadable file: follow the system
    }
    nativeTheme.themeSource = theme;
  }

  get theme(): ThemePreference {
    return nativeTheme.themeSource;
  }

  get dark(): boolean {
    return nativeTheme.shouldUseDarkColors;
  }

  get background(): string {
    return this.dark ? WINDOW_BACKGROUND.dark : WINDOW_BACKGROUND.light;
  }

  set(theme: unknown): ThemePreference {
    if (!THEMES.includes(theme as ThemePreference)) throw new Error(`Unknown theme: ${String(theme)}`);
    nativeTheme.themeSource = theme as ThemePreference;
    try {
      writeFileSync(this.file, JSON.stringify({ theme }));
    } catch (error) {
      logger.warn('app', 'Cannot save the appearance', error);
    }
    return nativeTheme.themeSource;
  }
}
