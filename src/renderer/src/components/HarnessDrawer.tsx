import React, { useEffect, useState } from 'react';
import { CircleAlert, Puzzle, Trash2, Download, LoaderCircle, LogIn, RotateCw, X, RefreshCw, Terminal } from 'lucide-react';
import { ONE_CLICK_INSTALLABLE, type HarnessInstallOptions, type InstallableHarnessId } from '@shared/harness-install';
import type { HarnessId } from '@shared/types';
import { useParliamentStore, useT } from '../store/useParliamentStore';
import { installPercent, isInstallBusy, useInstallStore, type InstallJob } from '../store/useInstallStore';
import { AVAILABILITY_DOT } from '../theme';
import { HarnessLogo } from './HarnessLogo';
import { QuotaBars, useQuotas } from './Quota';
import { EngineExtensionsDialog } from './EngineExtensionsDialog';
import { HarnessLoginDialog } from './HarnessInstallDialog';

/** Background install shown in place of the card's install/login button */
const InstallJobView: React.FC<{
  job: InstallJob;
}> = ({ job }) => {
  const t = useT();
  const { start, cancel, dismiss } = useInstallStore();

  if (job.state === 'failed') {
    return (
      <div role="alert" className="space-y-2 rounded-lg border border-rose-200/80 bg-rose-50/80 px-2.5 py-2">
        <div className="flex items-start gap-2">
          <CircleAlert className="mt-px h-3.5 w-3.5 shrink-0 text-rose-600" />
          <div className="min-w-0 flex-1">
            <p className="text-[11.5px] font-medium text-rose-800">{t('install.failedTitle')}</p>
            {job.error && <p className="mt-0.5 max-h-20 overflow-auto whitespace-pre-wrap break-words text-[11px] leading-relaxed text-rose-700">{job.error}</p>}
          </div>
          <button type="button" aria-label={t('common.close')} onClick={() => dismiss(job.id)}
            className="shrink-0 rounded-md p-0.5 text-rose-400 hover:bg-rose-100 hover:text-rose-700 transition-colors cursor-pointer">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
        <button type="button" onClick={() => start(job.id)}
          className="btn-secondary inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium cursor-pointer">
          <RotateCw className="h-3.5 w-3.5 text-zinc-500" />{t('install.retry')}
        </button>
      </div>
    );
  }

  const pct = job.state === 'running' ? installPercent(job.progress) : undefined;
  const detail = job.state === 'queued' ? t('install.queued')
    : job.state === 'cancelling' ? t('install.cancelling')
      : job.progress?.detail ?? t('install.preparingShort');
  // Large engines download for a long time: the size shows it is still moving
  const megabytes = (bytes: number) => Math.round(bytes / 1_000_000);
  const amount = pct !== undefined && job.progress?.totalBytes
    ? `${pct}% · ${megabytes(job.progress.downloadedBytes ?? 0)}/${megabytes(job.progress.totalBytes)} MB`
    : pct !== undefined ? `${pct}%`
    : job.state === 'running' && job.progress?.downloadedBytes !== undefined ? `${Math.round(job.progress.downloadedBytes / 1_000_000)} MB` : undefined;

  return (
    <div className="space-y-2 rounded-lg border border-zinc-200/70 bg-zinc-50/80 px-2.5 py-2" role="status" aria-live="polite">
      <div className="flex items-center gap-2 text-[11.5px] text-zinc-600">
        <LoaderCircle className={`h-3.5 w-3.5 shrink-0 text-zinc-500 ${job.state === 'queued' ? '' : 'animate-spin'}`} />
        <span className="min-w-0 flex-1 truncate" title={detail}>{detail}</span>
        {amount && <span className="kbd-meta shrink-0 font-medium text-zinc-700">{amount}</span>}
        <button type="button" disabled={job.state === 'cancelling'} onClick={() => cancel(job.id)}
          className="shrink-0 rounded-md px-1.5 py-0.5 text-[11px] font-medium text-zinc-500 hover:bg-zinc-200/70 hover:text-zinc-900 transition-colors cursor-pointer disabled:cursor-default disabled:opacity-50">
          {t('common.cancel')}
        </button>
      </div>
      <div className="h-1 w-full overflow-hidden rounded-full bg-zinc-200/70" role="progressbar"
        aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
        {pct !== undefined
          ? <div className="h-full rounded-full bg-zinc-900" style={{ width: `${pct}%` }} />
          : job.state !== 'queued' && <div className="progress-indeterminate h-full rounded-full bg-zinc-900" />}
      </div>
    </div>
  );
};

export const HarnessDrawer: React.FC = () => {
  const {
    harnesses,
    harnessesLoading,
    harnessDrawerOpen,
    setHarnessDrawerOpen,
    refreshHarnesses,
    quotas,
    loadQuota,
  } = useParliamentStore();
  const t = useT();
  const ready = harnesses.filter(h => h.availability === 'ready' && h.id !== 'custom-api');
  useQuotas(harnessDrawerOpen ? ready.map(h => ({ id: h.id })) : [], undefined, false);
  const { jobs, start, dismiss } = useInstallStore();
  const [options, setOptions] = useState<HarnessInstallOptions>();
  const [optionsError, setOptionsError] = useState('');
  const [removing, setRemoving] = useState<InstallableHarnessId>();
  const remove = async (id: InstallableHarnessId) => {
    setRemoving(id);
    setOptionsError('');
    try {
      if (await window.parliaments.uninstallHarness(id)) dismiss(id);
      setOptions(await window.parliaments.harnessInstallOptions());
    } catch (error) {
      setOptionsError(error instanceof Error ? error.message : String(error));
    } finally {
      setRemoving(undefined);
    }
  };
  const finishedInstalls = Object.values(jobs).filter(job => job?.state === 'done').length;
  const [dialog, setDialog] = useState<{ id: InstallableHarnessId; name: string }>();
  const [extensionsOf, setExtensionsOf] = useState<{ id: HarnessId; name: string }>();

  useEffect(() => {
    if (!harnessDrawerOpen) return;
    let current = true;
    setOptionsError('');
    void window.parliaments.harnessInstallOptions().then(
      result => { if (current) setOptions(result); },
      error => { if (current) setOptionsError(String(error)); },
    );
    return () => { current = false; };
  }, [harnessDrawerOpen, finishedInstalls]);

  // The dialogs opened from here handle their own Esc first.
  useEffect(() => {
    if (!harnessDrawerOpen || dialog || extensionsOf) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented) setHarnessDrawerOpen(false);
    };
    document.addEventListener('keydown', closeOnEscape);
    return () => document.removeEventListener('keydown', closeOnEscape);
  }, [harnessDrawerOpen, dialog, extensionsOf, setHarnessDrawerOpen]);

  if (!harnessDrawerOpen) return null;

  return (
    <div
      className="anim-fade-in fixed inset-x-0 top-[38px] bottom-0 z-50 flex justify-end bg-zinc-950/20 backdrop-blur-[2px]"
      onClick={() => setHarnessDrawerOpen(false)}
    >
      <div
        className="anim-slide-in-right w-full max-w-md bg-white border-t border-l border-zinc-200/80 rounded-tl-2xl h-full flex flex-col shadow-[-16px_0_44px_-16px_rgba(15,23,42,0.2)] overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-zinc-100/90 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-[14px] font-semibold tracking-[-0.015em] text-zinc-950">
              {t('engines.title')}
            </h2>
            <p className="text-[11px] text-zinc-500 mt-0.5">
              {t('engines.subtitle')}
            </p>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => {
                void refreshHarnesses();
                ready.forEach(h => void loadQuota(h.id, undefined, true));
              }}
              disabled={harnessesLoading}
              className="btn-secondary inline-flex items-center gap-1.5 text-xs font-medium px-2.5 py-1.5 rounded-lg disabled:opacity-40 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 text-zinc-500 ${harnessesLoading ? 'animate-spin' : ''}`} />
              {t('common.refresh')}
            </button>
            <button
              type="button"
              onClick={() => setHarnessDrawerOpen(false)}
              className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-800 hover:bg-zinc-100/90 transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-2.5 bg-[var(--bg-inspector)]">
          {optionsError && <p role="alert" className="text-xs text-rose-700">{optionsError}</p>}
          {harnesses.map((h) => {
            const installId = h.id === 'custom-api' ? undefined : h.id;
            const isConnected = h.availability === 'ready';
            const isCustomApi = h.id === 'custom-api';
            const embeddedWorkBuddy = h.id === 'workbuddy' && h.binaryPath?.endsWith('codebuddy-lite-wb.mjs');
            const canInstall = options?.supported && Boolean(installId && ONE_CLICK_INSTALLABLE.includes(installId)) && (!h.binaryPath || embeddedWorkBuddy);
            const canLogin = options?.supported && h.id !== 'custom-api' && h.binaryPath && !embeddedWorkBuddy;
            const installHint = (options || optionsError) && !canInstall && !isConnected ? h.installHint : undefined;
            const job = installId ? jobs[installId] : undefined;
            const showJob = job && (isInstallBusy(job) || job.state === 'failed');
            const managed = installId && options?.managed.includes(installId);
            const hasDetails =
              isConnected && (Boolean(h.binaryPath) || Boolean(h.description) || h.models.length > 0);
            const hasWarning = Boolean(h.error || installHint);
            const statusPill = isConnected
              ? 'bg-emerald-50/80 border-emerald-200/70 text-emerald-700'
              : h.availability === 'missing'
                ? 'bg-amber-50/80 border-amber-200/75 text-amber-700'
                : h.availability === 'error'
                  ? 'bg-rose-50/80 border-rose-200/75 text-rose-700'
                  : 'bg-zinc-100/80 border-zinc-200/70 text-zinc-500';

            return (
              <div
                key={h.id}
                className={`surface-card transition-shadow ${
                  hasDetails || hasWarning || canInstall || canLogin || showJob
                    ? 'rounded-xl p-3.5 space-y-2.5'
                    : 'rounded-full px-3.5 py-2'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <HarnessLogo
                      harnessId={h.id}
                      size="sm"
                      className={isConnected ? '' : 'opacity-65 grayscale-[30%]'}
                    />
                    <div className="min-w-0">
                      <div className="text-[13px] font-semibold tracking-[-0.01em] text-zinc-950 truncate">
                        {h.name}
                      </div>
                      {h.version && (
                        <div className="text-[10.5px] kbd-meta text-zinc-400 truncate">
                          {h.version}
                        </div>
                      )}
                    </div>
                  </div>
                  <span
                    className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full border text-[10.5px] font-medium shrink-0 ${statusPill}`}
                  >
                    <span
                      className={`w-1.5 h-1.5 rounded-full ${AVAILABILITY_DOT[h.availability]}`}
                    />
                    {isCustomApi ? t('engines.openaiCompatible') : t(`availability.${h.availability}` as const)}
                  </span>
                </div>

                {isConnected && h.description && (
                  <p className="text-[11px] text-zinc-500 leading-relaxed">{h.description}</p>
                )}

                {isConnected && h.binaryPath && (
                  <div className="flex items-center gap-1.5 text-[10.5px] text-zinc-600 font-mono bg-zinc-50/90 px-2.5 py-1.5 rounded-lg border border-zinc-200/65 break-all">
                    <Terminal className="w-3 h-3 shrink-0 text-zinc-400" />
                    {h.binaryPath}
                  </div>
                )}

                {isConnected && quotas[h.id] && <QuotaBars quota={quotas[h.id]} />}

                {h.error && (
                  <div className="text-[11px] text-rose-700 bg-rose-50/85 border border-rose-200/80 rounded-lg px-2.5 py-1.5">
                    {h.error}
                  </div>
                )}

                {installHint && (
                  <div className="text-[11px] text-amber-800 bg-amber-50/85 border border-amber-200/80 rounded-lg px-2.5 py-2 font-mono break-all">
                    {installHint}
                  </div>
                )}

                {job && showJob ? (
                  <InstallJobView job={job} />
                ) : installId && (canInstall || canLogin || managed || h.extensionsAvailable !== undefined) && (
                  <>
                    {job?.state === 'done' && (
                      <div className="flex items-center gap-2 text-[11.5px] text-emerald-700">
                        {t('install.installedNote')}
                        <button type="button" aria-label={t('common.close')} onClick={() => dismiss(installId)} className="cursor-pointer"><X size={12} /></button>
                      </div>
                    )}
                    <div className="flex flex-wrap items-center gap-2">
                      {(canLogin || canInstall) && (
                        <button type="button" disabled={!!removing}
                          title={canInstall && installId === 'zcode' ? t('install.zcodeNote') : undefined}
                          onClick={() => {
                            if (!canLogin) return start(installId);
                            dismiss(installId);
                            setDialog({ id: installId, name: h.name });
                          }}
                          className="btn-secondary inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium cursor-pointer">
                          {canLogin ? <LogIn size={14} /> : <Download size={14} />}
                          {canLogin ? t('engines.login') : t('engines.installCli')}
                        </button>
                      )}
                      {isConnected && h.extensionsAvailable !== undefined && (
                        <button type="button" disabled={!!removing} onClick={() => setExtensionsOf({ id: h.id, name: h.name })}
                          title={h.extensionsAvailable ? t('engines.extensions.pending', { count: h.extensionsAvailable }) : undefined}
                          className="btn-secondary inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium cursor-pointer">
                          <Puzzle size={14} />
                          {t('engines.extensions.manage')}
                          {h.extensionsAvailable > 0 && (
                            <span className="kbd-meta rounded-full bg-amber-100 px-1.5 text-[10px] leading-4 text-amber-800">{h.extensionsAvailable}</span>
                          )}
                        </button>
                      )}
                      {managed && (
                        <button type="button" onClick={() => void remove(installId)}
                          disabled={!!removing || Object.values(jobs).some(isInstallBusy)}
                          className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium text-rose-600 hover:bg-rose-50 disabled:opacity-40">
                          {removing === installId ? <LoaderCircle className="animate-spin" size={14} /> : <Trash2 size={14} />}
                          {t('common.delete')}
                        </button>
                      )}
                    </div>
                  </>
                )}

                {isConnected && h.models.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 pt-0.5">
                    {h.models.map((m) => (
                      <span
                        key={m.id}
                        className="text-[11px] font-medium px-2 py-0.5 rounded-md bg-zinc-50/90 border border-zinc-200/70 text-zinc-700"
                        title={`Efforts: ${m.efforts.join(', ')}`}
                      >
                        {m.displayName}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
      {extensionsOf && <EngineExtensionsDialog key={extensionsOf.id} engine={extensionsOf} onClose={() => setExtensionsOf(undefined)} />}
      {dialog && options && (
        <HarnessLoginDialog
          key={dialog.id}
          engine={dialog}
          onRefresh={() => refreshHarnesses(dialog.id)}
          onClose={() => setDialog(undefined)}
        />
      )}
    </div>
  );
};
