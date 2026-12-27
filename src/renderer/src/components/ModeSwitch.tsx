import { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown } from 'lucide-react';
import type { MessageKey } from '@shared/i18n';
import { isSessionRunning } from '@shared/session-state';
import { modeOf, useParliamentStore, useT, type AppMode } from '../store/useParliamentStore';
import { AppLogo } from './AppLogo';

/** Product names, the same in every language */
const MODES: Array<{ mode: AppMode; name: string; description: MessageKey }> = [
  { mode: 'parliament', name: 'Parliaments', description: 'mode.parliament.desc' },
  { mode: 'group', name: 'GroupChats', description: 'mode.group.desc' },
];

/** The wordmark in the title bar, which is also the switch between the app's two halves: councils and group chats */
export function ModeSwitch() {
  const t = useT();
  const mode = useParliamentStore(state => state.mode);
  const setMode = useParliamentStore(state => state.setMode);
  // Work going on in the half that is not shown would otherwise be out of sight
  const busyModes = useParliamentStore(state => MODES.filter(item =>
    state.sessions.some(session => modeOf(session) === item.mode && isSessionRunning(session))).map(item => item.mode).join());
  const busyElsewhere = MODES.some(item => item.mode !== mode && busyModes.split(',').includes(item.mode));
  const [open, setOpen] = useState(false);
  const menu = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      if (!menu.current?.contains(event.target as Node)) setOpen(false);
    };
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
        trigger.current?.focus();
      } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        const items = [...menu.current!.querySelectorAll<HTMLElement>('[role="menuitemradio"]')];
        const index = items.indexOf(document.activeElement as HTMLElement);
        items[(index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus();
      }
    };
    // The title bar around the menu drags the window, and clicks there never reach the page
    const blur = () => setOpen(false);
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', key);
    window.addEventListener('blur', blur);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', key);
      window.removeEventListener('blur', blur);
    };
  }, [open]);

  return (
    <div className="app-no-drag relative -ml-1.5" ref={menu}>
      <button type="button" ref={trigger} data-tour="mode-switch" onClick={() => setOpen(value => !value)} aria-expanded={open} aria-haspopup="menu"
        title={open ? undefined : busyElsewhere ? `${t('mode.menuTitle')} · ${t('mode.busy')}` : t('mode.menuTitle')}
        className={`relative flex items-center gap-2 rounded-lg py-0.5 pl-1.5 pr-2 transition-colors cursor-pointer ${open ? 'bg-black/[0.06]' : 'hover:bg-black/[0.045]'}`}>
        <AppLogo className="w-[22px] h-[22px] shrink-0 drop-shadow-[0_1px_1px_rgba(15,23,42,0.08)]" />
        <span key={mode} className="brand-wordmark anim-fade-in text-zinc-900">{MODES.find(item => item.mode === mode)!.name}</span>
        <ChevronDown className={`h-3.5 w-3.5 text-zinc-500 transition-transform duration-150 ${open ? 'rotate-180' : ''}`} />
        {busyElsewhere && <span aria-hidden="true" className="live-dot absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-emerald-500" />}
      </button>
      {open && (
        <div role="menu" aria-label={t('mode.menuTitle')}
          className="anim-pop-in surface-float absolute left-0 top-full z-40 mt-1.5 w-64 origin-top-left rounded-2xl p-1.5 space-y-0.5">
          {MODES.map(item => {
            const selected = item.mode === mode;
            return (
              <button key={item.mode} type="button" data-tour={`mode-${item.mode}`} role="menuitemradio" aria-checked={selected} autoFocus={selected}
                onClick={() => {
                  setOpen(false);
                  trigger.current?.focus();
                  if (!selected) setMode(item.mode);
                }}
                className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left outline-none transition-colors cursor-pointer ${
                  selected ? 'bg-zinc-100/80' : 'hover:bg-zinc-50 focus-visible:bg-zinc-50'}`}>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-1.5">
                    <span className="brand-wordmark text-zinc-900">{item.name}</span>
                    {busyModes.split(',').includes(item.mode) && (
                      <span title={t('mode.busy')} className="live-dot h-1.5 w-1.5 rounded-full bg-emerald-500" />
                    )}
                  </span>
                  <span className="mt-1 block text-[11.5px] leading-snug text-zinc-500">{t(item.description)}</span>
                </span>
                {selected && <Check className="h-4 w-4 shrink-0 text-zinc-700" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
