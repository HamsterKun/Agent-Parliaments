import React, { useRef, useState } from 'react';
import { useT } from '../store/useParliamentStore';

const STORAGE_KEY = 'ap.inspectorWidth';
export const INSPECTOR_MIN_WIDTH = 320;
const INSPECTOR_MAX_WIDTH = 880;
/** The chat column never gets narrower than this while the panel is dragged */
export const CHAT_MIN_WIDTH = 440;
const KEYBOARD_STEP = 24;

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), Math.max(min, max));

/** The inspector's width in px, or null for the responsive default; a dragged width is remembered across launches. */
export function useInspectorWidth() {
  const [width, setWidth] = useState<number | null>(() => {
    const stored = Number(localStorage.getItem(STORAGE_KEY));
    return Number.isFinite(stored) && stored >= INSPECTOR_MIN_WIDTH ? stored : null;
  });
  const commit = (value: number | null) => {
    setWidth(value);
    if (value === null) localStorage.removeItem(STORAGE_KEY);
    else localStorage.setItem(STORAGE_KEY, String(Math.round(value)));
  };
  return { width, setWidth, commit };
}

/**
 * Drag handle on the inspector's left edge: drag to trade width between the chat and the panel,
 * double-click to restore the default, arrow keys when focused.
 *
 * While dragging, the panel's width is written straight to the element once per frame; React only hears
 * about the final width. Re-rendering the panel on every pointer move made long conversations stutter.
 */
export const PanelResizeHandle: React.FC<{
  panel: React.RefObject<HTMLElement | null>;
  width: number | null;
  onCommit: (width: number | null) => void;
}> = ({ panel, width, onCommit }) => {
  const t = useT();
  const [dragging, setDragging] = useState(false);
  const drag = useRef<{ x: number; width: number; max: number; last: number; frame: number | null } | null>(null);

  const bounds = () => {
    const element = panel.current;
    const container = element?.parentElement?.getBoundingClientRect().width ?? window.innerWidth;
    return { current: element?.getBoundingClientRect().width ?? INSPECTOR_MIN_WIDTH, max: Math.min(INSPECTOR_MAX_WIDTH, container - CHAT_MIN_WIDTH) };
  };

  const end = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!drag.current) return;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    const { last, width: start, frame } = drag.current;
    if (frame !== null) cancelAnimationFrame(frame);
    drag.current = null;
    setDragging(false);
    document.body.classList.remove('is-resizing-x');
    if (last !== start) {
      if (panel.current) panel.current.style.width = `${last}px`;
      onCommit(last);
    } else if (width === null && panel.current) {
      // A click without a move keeps the responsive default width.
      panel.current.style.width = '';
    }
  };

  const { current, max } = bounds();
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={t('artifact.resizeHandle')}
      aria-valuemin={INSPECTOR_MIN_WIDTH}
      aria-valuemax={Math.round(max)}
      aria-valuenow={Math.round(width ?? current)}
      title={t('artifact.resizeHandle')}
      tabIndex={0}
      onPointerDown={event => {
        if (event.button !== 0) return;
        event.preventDefault();
        const { current: start, max: limit } = bounds();
        drag.current = { x: event.clientX, width: start, max: limit, last: start, frame: null };
        event.currentTarget.setPointerCapture(event.pointerId);
        setDragging(true);
        document.body.classList.add('is-resizing-x');
      }}
      onPointerMove={event => {
        const state = drag.current;
        if (!state) return;
        state.last = Math.round(clamp(state.width + state.x - event.clientX, INSPECTOR_MIN_WIDTH, state.max));
        state.frame ??= requestAnimationFrame(() => {
          state.frame = null;
          if (drag.current === state && panel.current) panel.current.style.width = `${state.last}px`;
        });
      }}
      onPointerUp={end}
      onPointerCancel={end}
      onLostPointerCapture={end}
      onDoubleClick={() => onCommit(null)}
      onKeyDown={event => {
        const delta = event.key === 'ArrowLeft' ? KEYBOARD_STEP : event.key === 'ArrowRight' ? -KEYBOARD_STEP : 0;
        if (!delta) return;
        event.preventDefault();
        const { current: start, max: limit } = bounds();
        onCommit(Math.round(clamp(start + delta, INSPECTOR_MIN_WIDTH, limit)));
      }}
      className="group/resize absolute inset-y-0 -left-[5px] z-20 w-[10px] cursor-col-resize outline-none"
    >
      {dragging && <div aria-hidden="true" className="resize-shield" />}
      <span
        aria-hidden="true"
        className={`absolute inset-y-0 left-1/2 w-px -translate-x-1/2 transition-colors duration-150 ${
          dragging
            ? 'bg-zinc-400'
            : 'bg-transparent group-hover/resize:bg-zinc-300 group-hover/resize:delay-100 group-focus-visible/resize:bg-zinc-400'
        }`}
      />
      <span
        aria-hidden="true"
        className={`absolute left-1/2 top-1/2 h-9 w-[5px] -translate-x-1/2 -translate-y-1/2 rounded-full border border-zinc-950/[0.08] bg-white shadow-[0_1px_3px_rgba(15,23,42,0.12)] transition-opacity duration-150 ${
          dragging ? 'opacity-100' : 'opacity-0 group-hover/resize:opacity-100 group-hover/resize:delay-100 group-focus-visible/resize:opacity-100'
        }`}
      />
    </div>
  );
};
