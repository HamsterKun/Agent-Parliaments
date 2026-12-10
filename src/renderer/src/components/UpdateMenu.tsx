import { useEffect, useRef, useState } from 'react';
import { CircleAlert, CircleArrowUp, CircleCheck, Download, ExternalLink, LoaderCircle, RotateCw, TriangleAlert } from 'lucide-react';
import type { UpdateState } from '@shared/update';
import type { ParliamentPhase } from '@shared/types';
import { useParliamentStore, useT } from '../store/useParliamentStore';
import { formatBytes, formatClockTime, formatDate } from '../i18n';

const RUNNING_PHASES: ParliamentPhase[] = ['briefing', 'blind_draft', 'critique_refine', 'consensus_gate', 'finalizing', 'direct_reply'];

/**
 * Top-bar software update menu. The main process checks GitHub Releases in the background; this
 * stays a quiet icon until a newer version exists, then turns into a highlighted "new version"
 * pill. Updating downloads the installer and restarts the app into it.
 */
export function UpdateMenu() {
  const t = useT();
  const setError = useParliamentStore(state => state.setError);
  const running = useParliamentStore(state => state.sessions.filter(session => RUNNING_PHASES.includes(session.phase)).length);
  const [update, setUpdate] = useState<UpdateState>();
  const [open, setOpen] = useState(false);
  const menu = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    let alive = true;
    window.parliaments.getUpdateState().then(state => { if (alive) setUpdate(state); }, () => undefined);
    const unsubscribe = window.parliaments.onUpdateState(setUpdate);
    return () => {
      alive = false;
      unsubscribe();
    };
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

  if (!update) return null;
  const { status } = update;
  const percent = Math.round(update.progress?.percent ?? 0);
  const highlighted = status === 'available' || status === 'downloading' || status === 'downloaded';
  const reportError = (error: unknown) => setError(error instanceof Error ? error.message : String(error));
  const check = () => { window.parliaments.checkForUpdates().then(setUpdate, reportError); };
  const install = () => { window.parliaments.installUpdate().then(setUpdate, reportError); };

  const pillLabel = status === 'downloading' ? t('update.pill.downloading', { percent })
    : status === 'downloaded' ? t('update.pill.ready')
      : status === 'available' ? t('update.pill.available', { version: update.version ?? '' })
        : '';

  return (
    <div className="relative" ref={menu}>
      <button
        type="button"
        ref={trigger}
        onClick={() => setOpen(value => !value)}
        aria-expanded={open}
        aria-haspopup="dialog"
        title={t('update.menuTitle', { version: update.currentVersion })}
        aria-label={highlighted ? pillLabel : t('update.menuTitle', { version: update.currentVersion })}
        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[12px] font-medium transition-all cursor-pointer ${
          highlighted
            ? 'bg-emerald-50 text-emerald-800 shadow-[0_0_0_1px_rgba(16,185,129,0.28)] hover:bg-emerald-100/80'
            : open
              ? 'bg-white text-zinc-950 shadow-[0_0_0_1px_rgba(15,23,42,0.06),0_1px_2px_rgba(15,23,42,0.06)]'
              : 'text-zinc-500 hover:text-zinc-950 hover:bg-black/[0.045]'
        }`}
      >
        {status === 'downloading'
          ? <LoaderCircle className="w-3.5 h-3.5 animate-spin" />
          : <CircleArrowUp className={`w-3.5 h-3.5 ${highlighted ? 'text-emerald-600' : ''}`} />}
        {highlighted && <span>{pillLabel}</span>}
      </button>

      {open && (
        <div role="dialog" aria-label={t('update.title')}
          className="anim-pop-in surface-float absolute right-0 top-full z-40 mt-1.5 w-80 rounded-2xl p-3.5">
          <div className="flex items-baseline justify-between gap-3">
            <h2 className="text-[13px] font-semibold text-zinc-950">{t('update.title')}</h2>
            <span className="kbd-meta text-[11px] text-zinc-400">{t('update.current', { version: update.currentVersion })}</span>
          </div>

          <div className="mt-3 text-xs text-zinc-600">
            {status === 'unsupported' && <p className="leading-relaxed">{t('update.unsupported')}</p>}

            {status === 'idle' && <p className="leading-relaxed">{t('update.idle')}</p>}

            {status === 'checking' && (
              <p className="flex items-center gap-2"><LoaderCircle size={14} className="animate-spin text-zinc-400" />{t('update.checking')}</p>
            )}

            {status === 'up-to-date' && (
              <div className="flex items-start gap-2">
                <CircleCheck size={15} className="mt-px shrink-0 text-emerald-600" />
                <div>
                  <p className="font-medium text-zinc-900">{t('update.upToDate')}</p>
                  {update.checkedAt && <p className="mt-0.5 text-[11px] text-zinc-400">{t('update.checkedAt', { time: formatClockTime(new Date(update.checkedAt)) })}</p>}
                </div>
              </div>
            )}

            {status === 'error' && (
              <div className="flex items-start gap-2">
                <CircleAlert size={15} className="mt-px shrink-0 text-rose-600" />
                <div className="min-w-0">
                  <p className="font-medium text-zinc-900">{t('update.checkFailed')}</p>
                  {update.error && <p className="mt-0.5 break-words text-[11px] leading-relaxed text-zinc-500">{update.error}</p>}
                </div>
              </div>
            )}

            {(status === 'available' || status === 'downloading' || status === 'downloaded') && (
              <div className="space-y-2.5">
                <div>
                  <p className="font-medium text-zinc-900">
                    {status === 'downloaded' ? t('update.downloaded', { version: update.version ?? '' }) : t('update.available', { version: update.version ?? '' })}
                  </p>
                  {update.releaseDate && <p className="mt-0.5 text-[11px] text-zinc-400">{t('update.releasedOn', { date: formatDate(update.releaseDate) })}</p>}
                </div>
                {update.releaseNotes && (
                  <div className="max-h-40 overflow-y-auto whitespace-pre-wrap break-words rounded-xl bg-zinc-50/90 px-2.5 py-2 text-[11.5px] leading-relaxed text-zinc-600 ring-1 ring-zinc-200/70">
                    {update.releaseNotes}
                  </div>
                )}
                {status === 'downloading' && (
                  <div>
                    <div className="h-1.5 overflow-hidden rounded-full bg-zinc-100" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
                      {/* No width transition: progress events are frequent, and a restarting transition lags far behind */}
                      <div className="h-full rounded-full bg-emerald-500" style={{ width: `${percent}%` }} />
                    </div>
                    <p className="mt-1.5 flex justify-between text-[11px] text-zinc-400">
                      <span>{update.progress?.total
                        ? t('update.progress', { transferred: formatBytes(update.progress.transferred), total: formatBytes(update.progress.total) })
                        : t('update.preparing')}</span>
                      <span className="kbd-meta">{percent}%</span>
                    </p>
                  </div>
                )}
                {update.error && status === 'available' && (
                  <p className="flex items-start gap-1.5 text-[11px] leading-relaxed text-rose-700">
                    <CircleAlert size={13} className="mt-px shrink-0" />
                    <span className="min-w-0 break-words">{t('update.downloadFailed', { error: update.error })}</span>
                  </p>
                )}
                {running > 0 && (
                  <p className="flex items-start gap-1.5 rounded-lg bg-amber-50/90 px-2.5 py-1.5 text-[11px] leading-relaxed text-amber-800 ring-1 ring-amber-200/70">
                    <TriangleAlert size={13} className="mt-px shrink-0" />
                    <span>{t('update.runningWarning', { count: running })}</span>
                  </p>
                )}
                <p className="text-[11px] leading-relaxed text-zinc-400">
                  {status === 'downloading' ? t('update.restartWhenDone')
                    : status === 'downloaded' ? t('update.restartReady')
                      : t('update.restartNote')}
                </p>
              </div>
            )}
          </div>

          <div className="mt-3.5 flex items-center justify-between gap-2">
            <button type="button" onClick={() => { window.parliaments.openReleasesPage().catch(reportError); }}
              className="inline-flex items-center gap-1 rounded-lg px-1.5 py-1 text-[11px] font-medium text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100/80 transition-colors cursor-pointer">
              <ExternalLink size={12} />{t('update.releases')}
            </button>
            {status === 'available' && (
              <button type="button" onClick={install}
                className="btn-primary inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium cursor-pointer">
                <Download size={13} />{t('update.install')}
              </button>
            )}
            {status === 'downloaded' && (
              <button type="button" onClick={install}
                className="btn-primary inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium cursor-pointer">
                <RotateCw size={13} />{t('update.restartNow')}
              </button>
            )}
            {(status === 'idle' || status === 'up-to-date' || status === 'error' || status === 'checking') && (
              <button type="button" onClick={check} disabled={status === 'checking'}
                className="btn-secondary inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium cursor-pointer disabled:cursor-default disabled:opacity-60">
                <RotateCw size={13} className={status === 'checking' ? 'animate-spin' : ''} />{t('update.check')}
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
