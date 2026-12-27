import { useEffect, useRef, useState } from 'react';
import { Check, Monitor, Moon, Sun, type LucideIcon } from 'lucide-react';
import type { ThemePreference } from '@shared/types';
import type { MessageKey } from '@shared/i18n';
import { useParliamentStore, useT } from '../store/useParliamentStore';
import { useDarkMode } from '../useColorScheme';

const OPTIONS: Array<{ value: ThemePreference; icon: LucideIcon; label: MessageKey }> = [
  { value: 'system', icon: Monitor, label: 'theme.system' },
  { value: 'light', icon: Sun, label: 'theme.light' },
  { value: 'dark', icon: Moon, label: 'theme.dark' },
];

/** Title-bar appearance switch: light, dark, or the system's */
export function ThemeMenu() {
  const t = useT();
  const setError = useParliamentStore(state => state.setError);
  const [theme, setTheme] = useState<ThemePreference>('system');
  const [open, setOpen] = useState(false);
  const menu = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    void window.parliaments.getTheme().then(setTheme, () => undefined);
  }, []);

  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      if (!menu.current?.contains(event.target as Node)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setOpen(false);
      trigger.current?.focus();
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [open]);

  const choose = (value: ThemePreference) => {
    setOpen(false);
    trigger.current?.focus();
    if (value === theme) return;
    setTheme(value);
    void window.parliaments.setTheme(value).then(setTheme, error => setError(String(error)));
  };

  // A sun or a moon, whatever was chosen: a computer icon for "system" does not say that this is about the theme
  const Current = useDarkMode() ? Moon : Sun;
  const chosen = OPTIONS.find(option => option.value === theme);
  return (
    <div className="relative" ref={menu}>
      <button type="button" ref={trigger} onClick={() => setOpen(value => !value)} aria-expanded={open} aria-haspopup="menu"
        title={chosen ? `${t('theme.menuTitle')} · ${t(chosen.label)}` : t('theme.menuTitle')} aria-label={t('theme.menuTitle')}
        className={`inline-flex items-center rounded-lg p-1.5 transition-all cursor-pointer ${
          open
            ? 'bg-white text-zinc-950 shadow-[0_0_0_1px_rgba(15,23,42,0.06),0_1px_2px_rgba(15,23,42,0.06)]'
            : 'text-zinc-500 hover:text-zinc-950 hover:bg-black/[0.045]'
        }`}>
        <Current className="w-3.5 h-3.5" />
      </button>
      {open && (
        <div role="menu" aria-label={t('theme.menuTitle')}
          className="anim-pop-in surface-float absolute right-0 top-full z-40 mt-1.5 w-40 space-y-0.5 rounded-2xl p-1.5">
          {OPTIONS.map(({ value, icon: Icon, label }) => {
            const selected = value === theme;
            return (
              <button key={value} type="button" role="menuitemradio" aria-checked={selected} onClick={() => choose(value)}
                className={`flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left transition-colors cursor-pointer ${
                  selected ? 'bg-zinc-100/80' : 'hover:bg-zinc-50'
                }`}>
                <Icon className={`h-3.5 w-3.5 shrink-0 ${selected ? 'text-zinc-900' : 'text-zinc-500'}`} />
                <span className="min-w-0 flex-1 truncate text-xs font-medium text-zinc-900">{t(label)}</span>
                {selected && <Check size={12} strokeWidth={2.5} className="shrink-0 text-zinc-900" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
