import { useCallback, useEffect, useRef, useState } from 'react';
import { FolderInput, FolderOpen, HardDrive, Loader2 } from 'lucide-react';
import { CLEARABLE_STORAGE, formatBytes, type StorageItemId, type StorageReport } from '@shared/storage';
import type { MessageKey } from '@shared/i18n';
import { useParliamentStore, useT } from '../store/useParliamentStore';

const ITEM_LABEL: Record<StorageItemId, MessageKey> = {
  sessions: 'storage.item.sessions',
  activityLogs: 'storage.item.activityLogs',
  systemLogs: 'storage.item.systemLogs',
  workspaces: 'storage.item.workspaces',
  attachments: 'storage.item.attachments',
  engines: 'storage.item.engines',
  updateCache: 'storage.item.updateCache',
  webCache: 'storage.item.webCache',
};

const ITEM_HINT: Record<StorageItemId, MessageKey> = {
  sessions: 'storage.hint.sessions',
  activityLogs: 'storage.hint.activityLogs',
  systemLogs: 'storage.hint.systemLogs',
  workspaces: 'storage.hint.workspaces',
  attachments: 'storage.hint.attachments',
  engines: 'storage.hint.engines',
  updateCache: 'storage.hint.updateCache',
  webCache: 'storage.hint.webCache',
};

const TOP_SESSIONS = 5;

/** Top-bar Storage popover: what the app keeps on disk, where, and the caches that are safe to empty. */
export function StorageMenu() {
  const t = useT();
  const setError = useParliamentStore(state => state.setError);
  const [open, setOpen] = useState(false);
  const [statistics, setStatistics] = useState<boolean | null>(null);
  const [report, setReport] = useState<StorageReport | null>(null);
  const [busy, setBusy] = useState<StorageItemId | null>(null);
  const [confirming, setConfirming] = useState<StorageItemId | null>(null);
  const menu = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);

  const refresh = useCallback(() => {
    window.parliaments.storageReport().then(setReport, error => setError(error instanceof Error ? error.message : String(error)));
  }, [setError]);

  useEffect(() => {
    if (!open) return;
    refresh();
    void window.parliaments.startupStatistics().then(setStatistics, () => setStatistics(null));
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
      setConfirming(null);
    };
  }, [open, refresh]);

  const openFolder = (target: Parameters<typeof window.parliaments.openStorage>[0]) => {
    window.parliaments.openStorage(target).catch(error => setError(error instanceof Error ? error.message : String(error)));
  };

  const migrate = async () => {
    setBusy('engines');
    setConfirming(null);
    try {
      await window.parliaments.migrateEngines();
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error));
    } finally {
      refresh();
      setBusy(null);
    }
  };

  const clear = async (id: StorageItemId) => {
    if (confirming !== id) {
      setConfirming(id);
      return;
    }
    setConfirming(null);
    setBusy(id);
    try {
      setReport(await window.parliaments.clearStorage(id));
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="relative" ref={menu}>
      <button
        type="button"
        ref={trigger}
        onClick={() => setOpen(value => !value)}
        aria-expanded={open}
        aria-haspopup="dialog"
        title={t('storage.menuTitle')}
        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[12px] font-medium transition-all cursor-pointer ${
          open
            ? 'bg-white text-zinc-950 shadow-[0_0_0_1px_rgba(15,23,42,0.06),0_1px_2px_rgba(15,23,42,0.06)]'
            : 'text-zinc-600 hover:text-zinc-950 hover:bg-black/[0.045]'
        }`}
      >
        <HardDrive className={`w-3.5 h-3.5 ${open ? 'text-zinc-900' : 'text-zinc-500'}`} />
        <span>{t('storage.title')}</span>
      </button>
      {open && (
        <div
          role="dialog"
          aria-label={t('storage.title')}
          className="anim-pop-in surface-float absolute right-0 top-full z-40 mt-1.5 flex w-[23rem] max-h-[calc(100vh-4.5rem)] flex-col rounded-2xl p-1.5"
        >
          <div className="flex shrink-0 items-center justify-between gap-2 px-2.5 pb-2 pt-1.5">
            <div className="min-w-0">
              <div className="text-[12.5px] font-semibold text-zinc-950">{t('storage.title')}</div>
              <div className="text-[11px] text-zinc-500 tabular-nums">
                {report ? t('storage.total', { size: formatBytes(report.totalBytes) }) : t('storage.loading')}
              </div>
            </div>
            <button
              type="button"
              onClick={() => openFolder('data')}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-lg px-2 py-1 text-[11.5px] font-medium text-zinc-700 hover:bg-zinc-100 hover:text-zinc-950 transition-colors cursor-pointer"
            >
              <FolderOpen className="w-3.5 h-3.5 text-zinc-500" />
              {t('storage.openData')}
            </button>
          </div>

          {/* Only this part scrolls, so the popover never outgrows the window however many discussions there are */}
          <div className="min-h-0 flex-1 overflow-y-auto">
          {!report ? (
            <div className="flex items-center justify-center gap-2 py-8 text-[11.5px] text-zinc-400">
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              {t('storage.loading')}
            </div>
          ) : (
            <>
              <ul className="space-y-0.5">
                {report.items.map(item => {
                  const clearable = CLEARABLE_STORAGE.includes(item.id);
                  return (
                    <li key={item.id} className="group flex items-center gap-2 rounded-xl px-2.5 py-1.5 hover:bg-zinc-50">
                      <div className="min-w-0 flex-1" title={t(ITEM_HINT[item.id])}>
                        <div className="flex items-baseline gap-1.5">
                          <span className="truncate text-[12px] font-medium text-zinc-900">{t(ITEM_LABEL[item.id])}</span>
                          {item.count !== undefined && (
                            <span className="shrink-0 text-[10.5px] text-zinc-400 tabular-nums">{t('storage.count', { count: item.count })}</span>
                          )}
                        </div>
                        <div className="truncate text-[10.5px] text-zinc-400" title={item.path}>
                          {item.id === 'engines' ? item.path : t(ITEM_HINT[item.id])}
                        </div>
                      </div>
                      <span className="shrink-0 text-[11.5px] font-medium text-zinc-700 tabular-nums">{formatBytes(item.bytes)}</span>
                      {item.id === 'engines' && (
                        <button type="button" disabled={busy !== null} onClick={() => void migrate()}
                          title={t('storage.chooseEngines')}
                          className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-lg px-2 py-0.5 text-[11px] font-medium text-zinc-700 ring-1 ring-zinc-200 hover:bg-white disabled:opacity-50">
                          {busy === 'engines' ? <Loader2 size={12} className="animate-spin" /> : <FolderInput size={12} />}
                          {t('storage.migrate')}
                        </button>
                      )}
                      {clearable && (
                        <button
                          type="button"
                          disabled={busy !== null || item.bytes === 0}
                          onClick={() => void clear(item.id)}
                          className={`shrink-0 rounded-lg px-2 py-0.5 text-[11px] font-medium transition-colors cursor-pointer disabled:cursor-default disabled:opacity-40 ${
                            confirming === item.id
                              ? 'bg-rose-50 text-rose-700 ring-1 ring-rose-200 hover:bg-rose-100'
                              : 'text-zinc-700 ring-1 ring-zinc-200 hover:bg-white hover:text-zinc-950'
                          }`}
                        >
                          {busy === item.id ? <Loader2 className="w-3 h-3 animate-spin" /> : confirming === item.id ? t('storage.confirmClear') : t('storage.clear')}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => openFolder(item.id)}
                        title={t('storage.openFolder')}
                        aria-label={t('storage.openFolder')}
                        className="shrink-0 rounded-lg p-1 text-zinc-400 hover:bg-white hover:text-zinc-800 transition-colors cursor-pointer"
                      >
                        <FolderOpen className="w-3.5 h-3.5" />
                      </button>
                    </li>
                  );
                })}
              </ul>

              {statistics !== null && (
                <label className="flex cursor-pointer items-start gap-2 border-t border-zinc-100 px-2.5 py-2">
                  <input type="checkbox" checked={statistics} className="mt-0.5 accent-zinc-900"
                    onChange={event => void window.parliaments.startupStatistics(event.target.checked)
                      .then(setStatistics, error => setError(String(error)))} />
                  <span className="text-xs font-medium text-zinc-800">{t('storage.statistics')}
                    <span className="mt-1 block text-[11px] font-normal leading-relaxed text-zinc-500">{t('storage.statisticsHint')}</span>
                  </span>
                </label>
              )}

              {report.sessions.length > 0 && (
                <div className="mt-1.5 border-t border-zinc-100 pt-1.5">
                  <div className="px-2.5 pb-1 text-[10.5px] font-medium text-zinc-400">{t('storage.topSessions')}</div>
                  <ul className="space-y-0.5">
                    {report.sessions.slice(0, TOP_SESSIONS).map(item => (
                      <li key={item.id} className="flex items-center gap-2 rounded-xl px-2.5 py-1 hover:bg-zinc-50">
                        <span className="min-w-0 flex-1 truncate text-[11.5px] text-zinc-800">{item.title}</span>
                        {item.workspaceBytes > 0 && (
                          <span className="shrink-0 text-[10.5px] text-zinc-400 tabular-nums">
                            {t('storage.workspaceOf', { size: formatBytes(item.workspaceBytes) })}
                          </span>
                        )}
                        <span className="shrink-0 text-[11px] font-medium text-zinc-700 tabular-nums">{formatBytes(item.bytes)}</span>
                      </li>
                    ))}
                  </ul>
                  <p className="px-2.5 pt-1 text-[10.5px] leading-relaxed text-zinc-400">{t('storage.deleteHint')}</p>
                </div>
              )}

              <p className="mt-1.5 border-t border-zinc-100 px-2.5 pb-1 pt-2 text-[10.5px] leading-relaxed text-zinc-400">
                {t('storage.external')}
              </p>
            </>
          )}
          </div>
        </div>
      )}
    </div>
  );
}
