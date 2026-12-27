import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { buildTimeline, type TimelineSegment } from '@shared/timeline';
import type { ParliamentMessage } from '@shared/types';
import { useT } from '../store/useParliamentStore';
import { PHASE_VISUAL } from '../theme';

/** Rail step per stop; the rail shrinks the step once the stops would not fit */
const STEP = 12;
/** A stop counts as current once its first message is this close to the top of the chat */
const ACTIVE_OFFSET = 96;

export const anchorAttribute = 'data-message-anchor';

const time = (at: number) => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

/**
 * A rail of dots on the chat's left edge, one per workflow module (or user message / direct reply).
 * Hover previews a stop, click scrolls to it; the stop in view is filled.
 */
export const ChatTimeline: React.FC<{
  messages: ParliamentMessage[];
  scroller: React.RefObject<HTMLDivElement | null>;
  onJump?: () => void;
}> = ({ messages, scroller, onJump }) => {
  const t = useT();
  const segments = useMemo(() => buildTimeline(messages), [messages]);
  const [active, setActive] = useState(-1);
  const [hovered, setHovered] = useState<{ index: number; top: number } | null>(null);
  const frame = useRef(0);

  const anchor = useCallback((segment: TimelineSegment) =>
    scroller.current?.querySelector<HTMLElement>(`[${anchorAttribute}="${CSS.escape(segment.messageId)}"]`) ?? null, [scroller]);

  // Read through a ref so streaming text (which rebuilds the segments) does not re-subscribe or re-measure.
  const segmentsRef = useRef(segments);
  segmentsRef.current = segments;

  const track = useCallback(() => {
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => {
      const container = scroller.current;
      if (!container) return;
      const segments = segmentsRef.current;
      const top = container.getBoundingClientRect().top + ACTIVE_OFFSET;
      let current = 0;
      segments.forEach((segment, index) => {
        const element = anchor(segment);
        if (element && element.getBoundingClientRect().top <= top) current = index;
      });
      // Scrolled to the end: the last stop is current even when it is too short to reach the top
      if (container.scrollHeight - container.scrollTop - container.clientHeight < 4) current = segments.length - 1;
      setActive(current);
    });
  }, [anchor, scroller]);

  useEffect(() => {
    const container = scroller.current;
    if (!container) return;
    container.addEventListener('scroll', track, { passive: true });
    return () => {
      container.removeEventListener('scroll', track);
      cancelAnimationFrame(frame.current);
    };
  }, [scroller, track]);

  // A new stop (not every streamed token) is what can move the current one.
  useEffect(track, [segments.length, track]);

  if (segments.length < 2) return null;

  const jump = (segment: TimelineSegment) => {
    const container = scroller.current;
    const element = anchor(segment);
    if (!container || !element) return;
    onJump?.();
    // Rows off screen skip layout (content-visibility) and only have estimated heights. Lay every row out once
    // for the jump so the target's position is exact; afterwards each row keeps its measured height.
    container.classList.add('chat-rows-measure');
    container.scrollTop += element.getBoundingClientRect().top - container.getBoundingClientRect().top - 16;
    container.classList.remove('chat-rows-measure');
    // Images or late layout can still move it by a little; settle on the anchor over the next frames.
    let attempts = 0;
    const settle = () => {
      const offset = element.getBoundingClientRect().top - container.getBoundingClientRect().top - 16;
      if (Math.abs(offset) < 2 || attempts++ > 3) return;
      container.scrollTop += offset;
      requestAnimationFrame(settle);
    };
    requestAnimationFrame(settle);
  };

  const title = (segment: TimelineSegment) => segment.kind === 'user'
    ? t('timeline.user')
    : segment.phase === 'group_chat' && segment.senders[0]
      ? segment.senders[0]
    : segment.kind === 'direct'
      ? t('timeline.direct', { name: segment.senders[0] ?? '' })
      : segment.label ?? PHASE_VISUAL[segment.phase].label;

  const shown = hovered && segments[hovered.index];
  return (
    <nav
      aria-label={t('timeline.label')}
      className="absolute left-2 top-1/2 z-10 flex w-4 -translate-y-1/2 flex-col"
      style={{ height: `min(${segments.length * STEP}px, calc(100% - 48px))` }}
      onMouseLeave={() => setHovered(null)}
    >
      {segments.map((segment, index) => {
        const current = index === active;
        return (
          <button
            key={segment.messageId}
            type="button"
            aria-label={`${title(segment)} · ${t('timeline.position', { index: index + 1, total: segments.length })}`}
            aria-current={current ? 'step' : undefined}
            onClick={() => jump(segment)}
            onMouseEnter={event => setHovered({ index, top: event.currentTarget.offsetTop + event.currentTarget.offsetHeight / 2 })}
            onFocus={event => setHovered({ index, top: event.currentTarget.offsetTop + event.currentTarget.offsetHeight / 2 })}
            onBlur={() => setHovered(null)}
            className="group/dot flex min-h-0 flex-1 items-center justify-center cursor-pointer outline-none"
          >
            <span
              className={`block rounded-full transition-all duration-150 ${
                current
                  ? 'h-[7px] w-[7px] bg-zinc-900'
                  : segment.kind === 'user'
                    ? 'h-[5px] w-[5px] border border-zinc-400 bg-white group-hover/dot:border-zinc-700 group-focus-visible/dot:border-zinc-700'
                    : segment.kind === 'direct'
                      ? 'h-[5px] w-[5px] bg-sky-300 group-hover/dot:bg-sky-500 group-focus-visible/dot:bg-sky-500'
                      : 'h-[5px] w-[5px] bg-zinc-300 group-hover/dot:bg-zinc-600 group-focus-visible/dot:bg-zinc-600'
              } group-hover/dot:scale-125`}
            />
          </button>
        );
      })}

      {shown && hovered && (
        <div
          role="tooltip"
          className="anim-fade-in surface-float pointer-events-none absolute left-6 w-64 -translate-y-1/2 rounded-xl p-3"
          style={{ top: hovered.top }}
        >
          <div className="flex items-center gap-1.5">
            <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${
              shown.kind === 'user' ? 'border border-zinc-500' : shown.kind === 'direct' ? 'bg-sky-500' : 'bg-zinc-400'
            }`} />
            <span className="min-w-0 flex-1 truncate text-[12.5px] font-semibold text-zinc-900">{title(shown)}</span>
            {shown.kind === 'stage' && shown.round > 0 && <span className="kbd-meta shrink-0 text-[10.5px] text-zinc-400">R{shown.round}</span>}
          </div>
          {shown.kind !== 'user' && shown.phase !== 'group_chat' && shown.senders.length > 0 && (
            <div className="mt-0.5 truncate pl-3 text-[11px] text-zinc-500">{shown.senders.join(' · ')}</div>
          )}
          {shown.preview && (
            <p className="mt-1.5 line-clamp-3 text-[11.5px] leading-relaxed text-zinc-600">{shown.preview}</p>
          )}
          <div className="kbd-meta mt-2 flex items-center justify-between text-[10.5px] text-zinc-400">
            <span>{t('timeline.position', { index: hovered.index + 1, total: segments.length })}</span>
            <span>{time(shown.at)}</span>
          </div>
        </div>
      )}
    </nav>
  );
};
