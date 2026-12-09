import { DEFAULT_UI_LOCALE, getLocale, hasLocale, matchLocale, setLocale } from '@shared/i18n';

const STORAGE_KEY = 'agent-parliaments.locale';

export function storedLocale(): string | null {
  try {
    const value = localStorage.getItem(STORAGE_KEY);
    return value && hasLocale(value) ? value : null;
  } catch {
    return null;
  }
}

export function persistLocale(locale: string): void {
  try {
    localStorage.setItem(STORAGE_KEY, locale);
  } catch {
    // storage unavailable: the choice lasts for this run only
  }
}

/** Applies a locale to the engine and the document; returns the locale actually used. */
export function applyLocale(locale: string): string {
  const applied = setLocale(locale);
  document.documentElement.lang = applied;
  return applied;
}

/** The user's saved choice, else the best match for the system languages. */
export function preferredLocale(systemLocales: readonly string[] = []): string {
  return storedLocale() ?? matchLocale([...systemLocales, ...navigator.languages], DEFAULT_UI_LOCALE);
}

export function formatClockTime(date: Date): string {
  return date.toLocaleTimeString(getLocale(), { hour: '2-digit', minute: '2-digit' });
}

export function formatDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleDateString(getLocale(), { year: 'numeric', month: 'short', day: 'numeric' });
}

export function formatBytes(bytes: number): string {
  const units = ['B', 'KB', 'MB', 'GB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${new Intl.NumberFormat(getLocale(), { maximumFractionDigits: unit ? 1 : 0 }).format(value)} ${units[unit]}`;
}
