import React, { useEffect, useState } from 'react';
import { Clock3, Gauge } from 'lucide-react';
import type { ParliamentMessage, ParliamentSession } from '@shared/types';
import { durationParts, formatTokenCount, totalUsage, type TokenUsage } from '@shared/usage';
import { useT } from '../store/useParliamentStore';

type Translate = ReturnType<typeof useT>;

/** Re-renders once a second while `active`, so live timers count up. */
function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(timer);
  }, [active]);
  return active ? now : Date.now();
}

/** A long span as a clock: 4:07, 1:02:09 */
export function formatClock(ms: number): string {
  const { hours, minutes, seconds } = durationParts(ms);
  const pad = (value: number) => String(value).padStart(2, '0');
  return hours ? `${hours}:${pad(minutes)}:${pad(seconds)}` : `${minutes}:${pad(seconds)}`;
}

/** A short span in words: 43 秒, 2 分 05 秒, 1 小时 4 分 */
export function formatSpan(ms: number, t: Translate): string {
  const { hours, minutes, seconds } = durationParts(ms);
  if (hours) return t('stats.span.hours', { hours, minutes });
  if (minutes) return t('stats.span.minutes', { minutes, seconds: String(seconds).padStart(2, '0') });
  return t('stats.span.seconds', { seconds });
}

export function usageTooltip(usage: TokenUsage, t: Translate): string {
  const lines = [t('stats.usage.input', { count: formatTokenCount(usage.input) })];
  if (usage.cached) lines.push(t('stats.usage.cached', { count: formatTokenCount(usage.cached) }));
  lines.push(t('stats.usage.output', { count: formatTokenCount(usage.output) }));
  if (usage.reasoning) lines.push(t('stats.usage.reasoning', { count: formatTokenCount(usage.reasoning) }));
  return lines.join('\n');
}

/** Phases in which no council run is going: the clock shows the finished run instead of counting. */
const STILL_PHASES = new Set<ParliamentSession['phase']>(['idle', 'completed', 'stopped', 'error', 'direct_reply']);

/** When the latest council run began (older sessions: their first message). */
function runStart(session: ParliamentSession): number | undefined {
  return session.runStartedAt ?? session.messages.find(message => message.senderType === 'user')?.createdAt;
}

/** Header chips: how long the current run has been going (or took), and the tokens the council has used. */
export const RunStats: React.FC<{ session: ParliamentSession; divider?: boolean }> = ({ session, divider = false }) => {
  const t = useT();
  const start = runStart(session);
  const running = !STILL_PHASES.has(session.phase);
  const now = useNow(Boolean(start) && running);
  const usage = totalUsage(session.messages);

  const end = running ? now : session.completedAt;
  const elapsed = start && end && end >= start ? end - start : undefined;

  if (elapsed === undefined && !usage) return null;
  return (
    // A narrow header gives the title the room: tokens go first, then the clock.
    <span className="inline-flex items-center gap-2.5 shrink-0 text-[11px] leading-none text-zinc-500 tabular-nums @max-[38rem]/header:hidden">
      {elapsed !== undefined && (
        <span
          title={running ? t('stats.runTime.live') : t('stats.runTime.done')}
          className="inline-flex items-center gap-1 shrink-0"
        >
          <Clock3 className="w-3 h-3 text-zinc-400 shrink-0" />
          {formatClock(elapsed)}
        </span>
      )}
      {usage && (
        <span
          title={`${t('stats.usage.title')}\n${usageTooltip(usage, t)}`}
          className="inline-flex items-center gap-1 shrink-0 @max-[48rem]/header:hidden"
        >
          <Gauge className="w-3 h-3 text-zinc-400 shrink-0" />
          {t('stats.usage.total', { count: formatTokenCount(usage.input + usage.output) })}
        </span>
      )}
      {/* While the run's controls follow, a hairline keeps the figures apart from the buttons */}
      {divider && <span aria-hidden="true" className="ml-1 mr-1.5 h-4 w-px bg-zinc-200" />}
    </span>
  );
};

/** A member's share of the session's usage, for the seat cards. */
export function memberUsage(messages: ParliamentMessage[], memberId: string): TokenUsage | undefined {
  return totalUsage(messages.filter(message => message.memberId === memberId));
}

/** "43 秒 · 12.4k" after a finished turn: how long it took and, when reported, the tokens it used. */
export const TurnMeta: React.FC<{ message: ParliamentMessage }> = ({ message }) => {
  const t = useT();
  if (message.streaming || !message.completedAt || message.senderType !== 'agent') return null;
  const took = message.completedAt - message.createdAt;
  const parts = [formatSpan(took, t)];
  if (message.usage) parts.push(t('stats.usage.total', { count: formatTokenCount(message.usage.input + message.usage.output) }));
  return (
    <span
      title={message.usage ? usageTooltip(message.usage, t) : t('stats.turnTime')}
      className="text-[10.5px] leading-none text-zinc-400 tabular-nums"
    >
      {parts.join(' · ')}
    </span>
  );
};
