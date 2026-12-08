import React, { useEffect, useState } from 'react';
import { Download, LogIn, X, RefreshCw, Terminal } from 'lucide-react';
import type { HarnessInstallOptions, InstallableHarnessId } from '@shared/harness-install';
import { useParliamentStore } from '../store/useParliamentStore';
import { AVAILABILITY_DOT } from '../theme';
import { HarnessLogo } from './HarnessLogo';
import { HarnessInstallDialog } from './HarnessInstallDialog';

const STATUS_TEXT = {
  ready: '已就绪',
  missing: '未安装 CLI',
  coming_soon: '即将接入',
  error: '探测异常',
} as const;

export const HarnessDrawer: React.FC = () => {
  const {
    harnesses,
    harnessesLoading,
    harnessDrawerOpen,
    setHarnessDrawerOpen,
    refreshHarnesses,
  } = useParliamentStore();

  const [options, setOptions] = useState<HarnessInstallOptions>();
  const [optionsError, setOptionsError] = useState('');
  const [dialog, setDialog] = useState<{ id: InstallableHarnessId; name: string; mode: 'install' | 'login' }>();

  useEffect(() => {
    if (!harnessDrawerOpen) return;
    let current = true;
    setOptionsError('');
    void window.parliaments.harnessInstallOptions().then(
      result => { if (current) setOptions(result); },
      error => { if (current) setOptionsError(String(error)); },
    );
    return () => { current = false; };
  }, [harnessDrawerOpen]);

  if (!harnessDrawerOpen) return null;

  return (
    <div
      className="fixed inset-x-0 top-[38px] bottom-0 z-50 flex justify-end bg-zinc-950/15 backdrop-blur-[1.5px]"
      onClick={() => setHarnessDrawerOpen(false)}
    >
      <div
        className="w-full max-w-md bg-white border-t border-l border-zinc-200/90 rounded-tl-2xl h-full flex flex-col shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-zinc-100 flex items-center justify-between">
          <div>
            <h2 className="text-sm font-semibold text-zinc-900">本地 Agent Harness 引擎</h2>
            <p className="text-[11px] text-zinc-500 mt-0.5">
              自动探测本机 CLI / App Server 二进制与实时模型清单
            </p>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => void refreshHarnesses()}
              disabled={harnessesLoading}
              className="inline-flex items-center gap-1.5 text-xs px-2.5 py-1.5 rounded-lg bg-zinc-100 hover:bg-zinc-200/80 text-zinc-700 disabled:opacity-40 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${harnessesLoading ? 'animate-spin' : ''}`} />
              刷新
            </button>
            <button
              type="button"
              onClick={() => setHarnessDrawerOpen(false)}
              className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-700 hover:bg-zinc-100 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-2.5 bg-[#FAFAFB]">
          {optionsError && <p role="alert" className="text-xs text-rose-700">{optionsError}</p>}
          {harnesses.map((h) => {
            const installId = h.id === 'custom-api' ? undefined : h.id;
            const isConnected = h.availability === 'ready';
            const isCustomApi = h.id === 'custom-api';
            const embeddedWorkBuddy = h.id === 'workbuddy' && h.binaryPath?.endsWith('codebuddy-lite-wb.mjs');
            const canInstall = options?.supported && h.id !== 'custom-api' && (!h.binaryPath || embeddedWorkBuddy);
            const canLogin = options?.supported && h.id !== 'custom-api' && h.binaryPath && !embeddedWorkBuddy;
            const installHint = (options || optionsError) && !canInstall && !isConnected ? h.installHint : undefined;
            const hasDetails =
              isConnected && (Boolean(h.binaryPath) || Boolean(h.description) || h.models.length > 0);
            const hasWarning = Boolean(h.error || installHint);

            return (
              <div
                key={h.id}
                className={`bg-white border border-zinc-200/80 shadow-[0_1px_2px_rgba(15,23,42,0.03)] ${
                  hasDetails || hasWarning || canInstall || canLogin
                    ? 'rounded-xl p-3.5 space-y-2.5'
                    : 'rounded-full px-3.5 py-2'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <HarnessLogo
                      harnessId={h.id}
                      size="sm"
                      className={isConnected ? '' : 'opacity-70'}
                    />
                    <div className="min-w-0">
                      <div className="text-[13px] font-semibold text-zinc-900 truncate">
                        {h.name}
                      </div>
                      {h.version && (
                        <div className="text-[10.5px] font-mono text-zinc-400 truncate">
                          {h.version}
                        </div>
                      )}
                    </div>
                  </div>
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-zinc-600 shrink-0">
                    <span
                      className={`w-1.5 h-1.5 rounded-full ${AVAILABILITY_DOT[h.availability]}`}
                    />
                    {isCustomApi ? 'OpenAI 兼容' : STATUS_TEXT[h.availability]}
                  </span>
                </div>

                {isConnected && h.description && (
                  <p className="text-[11px] text-zinc-500 leading-relaxed">{h.description}</p>
                )}

                {isConnected && h.binaryPath && (
                  <div className="flex items-center gap-1.5 text-[10.5px] text-zinc-600 font-mono bg-zinc-50 px-2.5 py-1.5 rounded-lg border border-zinc-200/70 break-all">
                    <Terminal className="w-3 h-3 shrink-0 text-zinc-400" />
                    {h.binaryPath}
                  </div>
                )}

                {h.error && (
                  <div className="text-[11px] text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-2.5 py-1.5">
                    {h.error}
                  </div>
                )}

                {installHint && (
                  <div className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200/80 rounded-lg px-2.5 py-2 font-mono break-all">
                    {installHint}
                  </div>
                )}

                {installId && (canInstall || canLogin) && (
                  <button
                    type="button"
                    onClick={() => setDialog({ id: installId, name: h.name, mode: canLogin ? 'login' : 'install' })}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50"
                  >
                    {canLogin ? <LogIn className="h-3.5 w-3.5" /> : <Download className="h-3.5 w-3.5" />}
                    {canLogin ? '登录 / 重新登录' : '安装 CLI'}
                  </button>
                )}

                {isConnected && h.models.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 pt-0.5">
                    {h.models.map((m) => (
                      <span
                        key={m.id}
                        className="text-[11px] font-medium px-2 py-0.5 rounded-md bg-zinc-50 border border-zinc-200/80 text-zinc-700"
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
      {dialog && options && (
        <HarnessInstallDialog
          key={dialog.id}
          engine={dialog}
          defaultDirectory={options.directory}
          initialMode={dialog.mode}
          onInstalled={(statuses, directory) => {
            useParliamentStore.setState({ harnesses: statuses });
            setOptions({ ...options, directory });
          }}
          onRefresh={() => refreshHarnesses(dialog.id)}
          onClose={() => setDialog(undefined)}
        />
      )}
    </div>
  );
};
