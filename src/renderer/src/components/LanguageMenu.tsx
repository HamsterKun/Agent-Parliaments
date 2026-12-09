import { useEffect, useRef, useState } from 'react';
import { Check, FolderOpen, Languages } from 'lucide-react';
import { useParliamentStore, useT } from '../store/useParliamentStore';

/** Top-bar language switcher. Lists every registered locale pack, built-in or user-supplied. */
export function LanguageMenu() {
  const t = useT();
  const locale = useParliamentStore(state => state.locale);
  const locales = useParliamentStore(state => state.locales);
  const setLocale = useParliamentStore(state => state.setLocale);
  const setError = useParliamentStore(state => state.setError);
  const [open, setOpen] = useState(false);
  const menu = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const current = locales.find(item => item.code === locale);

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

  return (
    <div className="relative" ref={menu}>
      <button
        type="button"
        ref={trigger}
        onClick={() => setOpen(value => !value)}
        aria-expanded={open}
        aria-haspopup="menu"
        title={t('language.menuTitle')}
        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[12px] font-medium transition-all cursor-pointer ${
          open
            ? 'bg-white text-zinc-950 shadow-[0_0_0_1px_rgba(15,23,42,0.06),0_1px_2px_rgba(15,23,42,0.06)]'
            : 'text-zinc-600 hover:text-zinc-950 hover:bg-black/[0.045]'
        }`}
      >
        <Languages className={`w-3.5 h-3.5 ${open ? 'text-zinc-900' : 'text-zinc-500'}`} />
        <span>{current?.nativeName ?? locale}</span>
      </button>
      {open && (
        <div role="menu" aria-label={t('language.menuTitle')}
          className="anim-pop-in surface-float absolute right-0 top-full z-40 mt-1.5 w-56 rounded-2xl p-1.5">
          <div className="max-h-72 overflow-y-auto space-y-0.5">
            {locales.map(item => {
              const selected = item.code === locale;
              return (
                <button key={item.code} type="button" role="menuitemradio" aria-checked={selected} lang={item.code}
                  onClick={() => {
                    setOpen(false);
                    trigger.current?.focus();
                    if (!selected) setLocale(item.code);
                  }}
                  className={`flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left transition-colors cursor-pointer ${
                    selected ? 'bg-zinc-100/80' : 'hover:bg-zinc-50'
                  }`}>
                  <span className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full border transition-colors ${
                    selected ? 'border-zinc-900 bg-zinc-900 text-white' : 'border-zinc-300 bg-white'
                  }`}>{selected && <Check size={10} strokeWidth={2.5} />}</span>
                  <span className="min-w-0 flex-1 truncate text-xs font-medium text-zinc-900">{item.nativeName}</span>
                  {item.name !== item.nativeName && <span className="shrink-0 text-[10.5px] text-zinc-400">{item.name}</span>}
                </button>
              );
            })}
          </div>
          <div className="mt-1 border-t border-zinc-100 pt-1">
            <button type="button" role="menuitem"
              title={t('language.openPacksFolderHint')}
              onClick={() => {
                setOpen(false);
                window.parliaments.openLocalePacksDir().catch((error: unknown) =>
                  setError(error instanceof Error ? error.message : String(error)));
              }}
              className="flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-xs font-medium text-zinc-700 hover:bg-zinc-100/80 transition-colors cursor-pointer">
              <FolderOpen size={13} className="text-zinc-400" />
              {t('language.openPacksFolder')}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
