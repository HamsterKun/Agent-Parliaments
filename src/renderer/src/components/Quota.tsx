import React, { useEffect } from 'react';
import { Hourglass } from 'lucide-react';
import { getLocale } from '@shared/i18n';
import {
  percentLevel, remainingPercent, tightestWindow, windowsFor, type EngineQuota, type QuotaBalance, type QuotaLevel, type QuotaWindow,
} from '@shared/quota';
import type { CustomApiConfig, HarnessId, MemberConfig } from '@shared/types';
import { quotaKey, useParliamentStore, useT } from '../store/useParliamentStore';

type Translate = ReturnType<typeof useT>;

const LEVEL_TEXT: Record<QuotaLevel, string> = { ok: 'text-zinc-500', low: 'text-amber-700', out: 'text-rose-700' };
const LEVEL_BAR: Record<QuotaLevel, string> = { ok: 'bg-emerald-500', low: 'bg-amber-500', out: 'bg-rose-500' };
const LEVEL_CHIP: Record<QuotaLevel, string> = {
  ok: 'bg-zinc-100/90 text-zinc-600', low: 'bg-amber-50 text-amber-800 ring-1 ring-amber-200/70', out: 'bg-rose-50 text-rose-700 ring-1 ring-rose-200/70',
};

/** "18:20", or with the date when that is not today */
export function resetTime(at: number): string {
  const today = new Date(at).toDateString() === new Date().toDateString();
  return new Intl.DateTimeFormat(getLocale(), {
    ...(today ? {} : { month: 'numeric', day: 'numeric' }), hour: '2-digit', minute: '2-digit',
  }).format(at);
}

function windowName(window: QuotaWindow, t: Translate): string {
  const { minutes } = window;
  if (!minutes) return t('quota.limit');
  if (minutes >= 40_000) return t('quota.month');
  if (minutes >= 10_000) return t('quota.week');
  return t('quota.hours', { count: Math.round(minutes / 60) });
}

/** Rounded down, except that a sliver still left is not shown as nothing */
const percent = (window: QuotaWindow) => {
  const left = remainingPercent(window);
  return left >= 1 ? Math.floor(left) : 0;
};

function balanceText({ amount, currency }: QuotaBalance, t: Translate): string {
  if (currency === 'credits') return t('quota.credits', { amount: new Intl.NumberFormat(getLocale(), { maximumFractionDigits: 0 }).format(amount) });
  try {
    return new Intl.NumberFormat(getLocale(), { style: 'currency', currency }).format(amount);
  } catch {
    return `${amount} ${currency}`;
  }
}

function windowLine(window: QuotaWindow, t: Translate): string {
  return [
    `${window.scope ? `${window.scope} · ` : ''}${windowName(window, t)} · ${t('quota.left', { percent: percent(window) })}`,
    window.resetsAt && window.resetsAt > Date.now() ? t('quota.resets', { time: resetTime(window.resetsAt) }) : '',
  ].filter(Boolean).join(' · ');
}

/** What is left for one seat, in a word: its tightest limit or its balance. Nothing at all where the engine does not tell. */
export const QuotaChip: React.FC<{ member: MemberConfig }> = ({ member }) => {
  const t = useT();
  const quota = useParliamentStore(state => state.quotas[quotaKey(member.harnessId, member.apiConfig)]);
  if (!quota) return null;
  const window = tightestWindow(quota, member.modelId);
  const balance = quota.balance ?? [];
  if (!window && !balance.length && !quota.exhausted) return null;
  // Bought credits carry on where a plan's limit ends
  const spent = quota.exhausted || (window && percentLevel(remainingPercent(window)) === 'out' && !balance.some(item => item.amount > 0));
  const level: QuotaLevel = spent ? 'out' : window ? percentLevel(Math.max(1, remainingPercent(window))) : 'ok';
  const lines = [...windowsFor(quota, member.modelId).map(item => windowLine(item, t)),
    ...balance.map(item => t('quota.balance', { amount: balanceText(item, t) }))];
  return (
    <span title={[t('quota.title'), ...lines].join('\n')}
      className={`shrink-0 rounded px-1.5 py-px text-[10px] font-medium tabular-nums ${LEVEL_CHIP[level]}`}>
      {spent ? t('quota.out') : window ? t('quota.left', { percent: percent(window) }) : t('quota.balance', { amount: balanceText(balance[0], t) })}
    </span>
  );
};

/** Every limit of an engine's account, as bars */
export const QuotaBars: React.FC<{ quota: EngineQuota }> = ({ quota }) => {
  const t = useT();
  const scopes = [...new Set(quota.windows.map(window => window.scope))];
  return (
    <div className="space-y-2 rounded-lg border border-zinc-200/65 bg-zinc-50/90 px-2.5 py-2">
      <div className="flex items-center justify-between gap-2 text-[11px]">
        <span className="font-medium text-zinc-700">{t('quota.title')}</span>
        {quota.exhausted
          ? <span className="font-medium text-rose-700">{t('quota.out')}</span>
          : quota.plan && <span className="kbd-meta text-[10.5px] uppercase text-zinc-400">{quota.plan}</span>}
      </div>
      {/* One grid for every row, so the bars line up whatever the text beside them */}
      <div className="grid grid-cols-[auto_minmax(2rem,1fr)_auto_auto] items-center gap-x-2 gap-y-1.5 text-[11px] tabular-nums">
        {scopes.map(scope => (
          <React.Fragment key={scope ?? ''}>
            {scope && <div className="col-span-4 text-[10.5px] text-zinc-500">{scope}</div>}
            {quota.windows.filter(window => window.scope === scope).map((window, index) => {
              const left = remainingPercent(window);
              const level = percentLevel(left);
              const name = windowName(window, t);
              return (
                <React.Fragment key={index}>
                  <span className="text-zinc-600">{name}</span>
                  <span role="progressbar" aria-label={`${scope ? `${scope} ` : ''}${name}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent(window)}
                    className="h-1.5 overflow-hidden rounded-full bg-zinc-200/80">
                    <span className={`block h-full rounded-full ${LEVEL_BAR[level]}`} style={{ width: `${left}%` }} />
                  </span>
                  <span className={`text-right font-medium ${LEVEL_TEXT[level]}`}>{t('quota.left', { percent: percent(window) })}</span>
                  <span className="text-right text-[10.5px] text-zinc-400">
                    {window.resetsAt && window.resetsAt > Date.now() ? t('quota.resets', { time: resetTime(window.resetsAt) }) : ''}
                  </span>
                </React.Fragment>
              );
            })}
          </React.Fragment>
        ))}
      </div>
      {quota.balance?.map(item => (
        <div key={item.currency} className="text-[11px] tabular-nums text-zinc-600">{t('quota.balance', { amount: balanceText(item, t) })}</div>
      ))}
    </div>
  );
};

/** In place of a raw error: the turn failed because the account has nothing left */
export const QuotaFailure: React.FC<{ name: string; resetsAt?: number; error: string }> = ({ name, resetsAt, error }) => {
  const t = useT();
  return (
    <div className="rounded-xl border border-amber-200/80 bg-amber-50/85 px-3.5 py-2.5 text-xs text-amber-900">
      <div className="flex items-center gap-1.5 font-medium">
        <Hourglass className="h-3.5 w-3.5 shrink-0 text-amber-600" />
        {t('chat.quota.title', { name })}
        {resetsAt && <span className="font-normal text-amber-800/80">· {t('quota.resets', { time: resetTime(resetsAt) })}</span>}
      </div>
      <details className="mt-1.5 text-[11px] text-amber-800/80">
        <summary className="cursor-pointer select-none">{t('chat.quota.detail')}</summary>
        <div className="mt-1 whitespace-pre-wrap break-words">{error}</div>
      </details>
    </div>
  );
};

interface QuotaTarget {
  id: HarnessId;
  api?: CustomApiConfig;
}

/**
 * Keeps the quotas of the given engines current while something shows them: when it appears, a moment after every
 * change of `trigger` (a finished turn), and now and then while `active`. The main process limits how often an
 * engine is really asked.
 */
export function useQuotas(targets: QuotaTarget[], trigger: unknown, active: boolean): void {
  const loadQuota = useParliamentStore(state => state.loadQuota);
  const wanted = JSON.stringify([...new Map(targets.map(target => [quotaKey(target.id, target.api), target])).values()]);
  useEffect(() => {
    const load = () => (JSON.parse(wanted) as QuotaTarget[]).forEach(target => void loadQuota(target.id, target.api));
    const soon = setTimeout(load, 600);
    // A reading stands for a minute: ask again once a change made just now can show
    const later = setTimeout(load, 62_000);
    const repeat = active ? setInterval(load, 180_000) : undefined;
    return () => {
      clearTimeout(soon);
      clearTimeout(later);
      clearInterval(repeat);
    };
  }, [wanted, trigger, active, loadQuota]);
}
