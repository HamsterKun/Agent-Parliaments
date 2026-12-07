import React from 'react';
import { X, RefreshCw, Terminal } from 'lucide-react';
import { useParliamentStore } from '../store/useParliamentStore';
import { AVAILABILITY_DOT } from '../theme';
import { HarnessLogo } from './HarnessLogo';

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

        <div className="flex-1 overflow-y-auto p-4 space-y-3 bg-[#FAFAFB]">
          {harnesses.map((h) => (
            <div
              key={h.id}
              className="rounded-xl bg-white border border-zinc-200/80 p-3.5 space-y-2.5 shadow-[0_1px_2px_rgba(15,23,42,0.03)]"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <HarnessLogo harnessId={h.id} size="sm" />
                  <div>
                    <div className="text-[13px] font-semibold text-zinc-900">{h.name}</div>
                    {h.version && (
                      <div className="text-[10.5px] font-mono text-zinc-400">{h.version}</div>
                    )}
                  </div>
                </div>
                <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-zinc-600">
                  <span className={`w-1.5 h-1.5 rounded-full ${AVAILABILITY_DOT[h.availability]}`} />
                  {STATUS_TEXT[h.availability]}
                </span>
              </div>

              {h.binaryPath && (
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

              {h.installHint && h.availability !== 'ready' && (
                <div className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200/80 rounded-lg px-2.5 py-2 font-mono break-all">
                  {h.installHint}
                </div>
              )}

              {h.models.length > 0 && (
                <div className="flex flex-wrap gap-1.5 pt-0.5">
                  {h.models.map((m) => (
                    <span
                      key={m.id}
                      className="text-[10.5px] font-mono px-2 py-0.5 rounded-md bg-zinc-50 border border-zinc-200/80 text-zinc-700"
                      title={`Efforts: ${m.efforts.join(', ')}`}
                    >
                      {m.displayName}
                    </span>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
