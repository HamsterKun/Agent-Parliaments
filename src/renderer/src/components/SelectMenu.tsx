import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown } from 'lucide-react';

export interface SelectOption<T extends string> {
  value: T;
  label: ReactNode;
  /** Muted text after the label (e.g. "not ready") */
  hint?: ReactNode;
  disabled?: boolean;
  /** Options sharing a group are listed under that heading, in first-seen order */
  group?: string;
}

interface SelectMenuProps<T extends string> {
  value: T;
  options: SelectOption<T>[];
  onChange: (value: T) => void;
  /** Shown in the trigger when no option matches the value */
  placeholder?: ReactNode;
  ariaLabel?: string;
  disabled?: boolean;
  /** Trigger classes, replacing the default field look (keep layout: flex, items-center, justify-between) */
  className?: string;
  /** Monospace option text, for model IDs */
  mono?: boolean;
}

export const selectTrigger =
  'flex w-full min-w-0 items-center justify-between gap-2 rounded-lg border border-zinc-200/90 bg-white px-2.5 py-1.5 text-left text-[12px] text-zinc-900 transition-colors cursor-pointer hover:border-zinc-300 focus-visible:outline-none focus-visible:border-zinc-400 aria-expanded:border-zinc-400 disabled:cursor-default disabled:bg-zinc-50/80 disabled:text-zinc-500 disabled:hover:border-zinc-200/90';

const GAP = 6;
const VIEWPORT_MARGIN = 8;
const MAX_WIDTH = 320;

/**
 * Drop-in replacement for a native <select>, whose Windows popup ignores the app's look. The list is
 * a floating card like the app's other menus, rendered in a portal with fixed positioning so panels
 * that clip or scroll cannot cut it off; it opens upward when there is no room below.
 */
export function SelectMenu<T extends string>({
  value, options, onChange, placeholder, ariaLabel, disabled, className, mono,
}: SelectMenuProps<T>) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [position, setPosition] = useState<CSSProperties>();
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const listId = useId();
  const selected = options.find(option => option.value === value);
  const enabled = options.map((option, index) => (option.disabled ? -1 : index)).filter(index => index >= 0);

  const close = (refocus = true) => {
    setOpen(false);
    setPosition(undefined);
    if (refocus) trigger.current?.focus();
  };
  const openMenu = () => {
    if (disabled || !options.length) return;
    const current = options.findIndex(option => option.value === value && !option.disabled);
    setActive(current >= 0 ? current : enabled[0] ?? -1);
    setOpen(true);
  };
  const choose = (index: number) => {
    const option = options[index];
    if (!option || option.disabled) return;
    close();
    if (option.value !== value) onChange(option.value);
  };

  // Place the list under (or above) the trigger once its height is known
  useLayoutEffect(() => {
    if (!open || !trigger.current || !menu.current) return;
    const rect = trigger.current.getBoundingClientRect();
    // As wide as the longest option (CSS max-content), at least the trigger, at most MAX_WIDTH
    const sizing: CSSProperties = { width: 'max-content', minWidth: rect.width, maxWidth: Math.max(rect.width, MAX_WIDTH) };
    Object.assign(menu.current.style, { width: 'max-content', minWidth: `${rect.width}px`, maxWidth: `${Math.max(rect.width, MAX_WIDTH)}px` });
    const height = menu.current.offsetHeight;
    const width = menu.current.offsetWidth;
    const below = window.innerHeight - rect.bottom - GAP - VIEWPORT_MARGIN;
    const above = rect.top - GAP - VIEWPORT_MARGIN;
    const upward = height > below && above > below;
    const left = Math.min(rect.left, window.innerWidth - width - VIEWPORT_MARGIN);
    setPosition({
      ...sizing,
      left: Math.max(VIEWPORT_MARGIN, left),
      maxHeight: Math.max(120, upward ? above : below),
      ...(upward ? { bottom: window.innerHeight - rect.top + GAP } : { top: rect.bottom + GAP }),
    });
  }, [open]);

  // Keep the keyboard-active option in view
  useEffect(() => {
    if (!open || active < 0) return;
    menu.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [open, active, position]);

  // Dismiss on outside press, on scrolling anything else, and on resize
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!menu.current?.contains(target) && !trigger.current?.contains(target)) close(false);
    };
    const scroll = (event: Event) => {
      if (!menu.current?.contains(event.target as Node)) close(false);
    };
    const resize = () => close(false);
    document.addEventListener('pointerdown', outside);
    window.addEventListener('scroll', scroll, true);
    window.addEventListener('resize', resize);
    return () => {
      document.removeEventListener('pointerdown', outside);
      window.removeEventListener('scroll', scroll, true);
      window.removeEventListener('resize', resize);
    };
  }, [open]);

  const move = (step: number) => {
    if (!enabled.length) return;
    const at = enabled.indexOf(active);
    const next = at < 0 ? (step > 0 ? 0 : enabled.length - 1) : Math.min(enabled.length - 1, Math.max(0, at + step));
    setActive(enabled[next]);
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (!open) {
      if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(event.key)) {
        event.preventDefault();
        openMenu();
      }
      return;
    }
    switch (event.key) {
      case 'ArrowDown': event.preventDefault(); move(1); break;
      case 'ArrowUp': event.preventDefault(); move(-1); break;
      case 'Home': event.preventDefault(); setActive(enabled[0] ?? -1); break;
      case 'End': event.preventDefault(); setActive(enabled[enabled.length - 1] ?? -1); break;
      case 'Enter':
      case ' ': event.preventDefault(); choose(active); break;
      case 'Escape': event.preventDefault(); event.stopPropagation(); close(); break;
      case 'Tab': close(false); break;
    }
  };

  // Group headings in first-seen order; ungrouped options come first
  const groups: Array<{ name?: string; items: number[] }> = [];
  options.forEach((option, index) => {
    let group = groups.find(item => item.name === option.group);
    if (!group) {
      group = { name: option.group, items: [] };
      if (option.group === undefined) groups.unshift(group); else groups.push(group);
    }
    group.items.push(index);
  });

  return (
    <>
      <button
        ref={trigger}
        type="button"
        role="combobox"
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-activedescendant={open && active >= 0 ? `${listId}-${active}` : undefined}
        disabled={disabled}
        onClick={() => (open ? close() : openMenu())}
        onKeyDown={onKeyDown}
        className={className ?? selectTrigger}
      >
        <span className={`min-w-0 truncate ${selected ? '' : 'text-zinc-400'} ${mono ? 'font-mono' : ''}`}>
          {selected ? selected.label : placeholder}
        </span>
        <ChevronDown className={`h-3.5 w-3.5 shrink-0 text-zinc-400 transition-transform duration-150 ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && createPortal(
        <div
          ref={menu}
          id={listId}
          role="listbox"
          aria-label={ariaLabel}
          onKeyDown={onKeyDown}
          style={{ position: 'fixed', visibility: position ? 'visible' : 'hidden', left: 0, top: 0, ...position }}
          className="anim-pop-in surface-float z-[90] overflow-y-auto rounded-xl p-1"
        >
          {groups.map((group, groupIndex) => (
            <div key={group.name ?? ''} role={group.name ? 'group' : undefined} aria-label={group.name}
              className={groupIndex > 0 ? 'mt-1 border-t border-zinc-100 pt-1' : undefined}>
              {group.name && (
                <div className="px-2.5 pb-1 pt-1.5 text-[10.5px] font-semibold tracking-[0.02em] text-zinc-400">{group.name}</div>
              )}
              {group.items.map(index => {
                const option = options[index];
                const isSelected = option.value === value;
                return (
                  <div
                    key={option.value}
                    id={`${listId}-${index}`}
                    data-index={index}
                    role="option"
                    aria-selected={isSelected}
                    aria-disabled={option.disabled || undefined}
                    onPointerMove={() => { if (!option.disabled && active !== index) setActive(index); }}
                    onClick={() => choose(index)}
                    className={`flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-[12px] ${
                      option.disabled ? 'cursor-not-allowed text-zinc-400' : 'cursor-pointer text-zinc-800'
                    } ${active === index && !option.disabled ? 'bg-zinc-100/90' : ''} ${isSelected ? 'font-medium text-zinc-950' : ''}`}
                  >
                    <span className={`min-w-0 flex-1 truncate ${mono ? 'font-mono' : ''}`}>{option.label}</span>
                    {option.hint && <span className="shrink-0 text-[10.5px] font-normal text-zinc-400">{option.hint}</span>}
                    <Check className={`h-3.5 w-3.5 shrink-0 ${isSelected ? 'text-zinc-900' : 'invisible'}`} strokeWidth={2.25} />
                  </div>
                );
              })}
            </div>
          ))}
        </div>,
        document.body,
      )}
    </>
  );
}
