import React from 'react';
import { X, RefreshCw, CheckCircle2, AlertTriangle, Clock, Terminal } from 'lucide-react';
import { useParliamentStore } from '../store/useParliamentStore';
import { HARNESS_BADGE_STYLE } from './Sidebar';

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
    <div className="fixed inset-0 z-50 flex justify-end bg-black/60 backdrop-blur-xs">
      <div className="w-full max-w-lg bg-slate-950 border-l border-slate-800 h-full flex flex-col shadow-2xl">
        <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between">
          <div>
            <h2 className="text-base font-semibold text-slate-100">本地 Agent Harness 状态</h2>
            <p className="text-xs text-slate-400 mt-0.5">
              自动探测本机 CLI/App Server 二进制与可用模型清单
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void refreshHarnesses()}
              disabled={harnessesLoading}
              className="inline-flex items-center gap-1.5 text-xs px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${harnessesLoading ? 'animate-spin' : ''}`} />
              全部刷新
            </button>
            <button
              type="button"
              onClick={() => setHarnessDrawerOpen(false)}
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {harnesses.map((h) => (
            <div
              key={h.id}
              className="rounded-xl border border-slate-800 bg-slate-900/60 p-4 space-y-2.5"
            >
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <span
                    className={`text-xs font-medium px-2 py-0.5 rounded-md border ${HARNESS_BADGE_STYLE[h.id]}`}
                  >
                    {h.name}
                  </span>
                  {h.version && <span className="text-[11px] text-slate-500">{h.version}</span>}
                </div>
                <div className="flex items-center gap-1.5 text-xs">
                  {h.availability === 'ready' && (
                    <span className="inline-flex items-center gap-1 text-emerald-400">
                      <CheckCircle2 className="w-3.5 h-3.5" /> 已就绪
                    </span>
                  )}
                  {h.availability === 'missing' && (
                    <span className="inline-flex items-center gap-1 text-amber-400">
                      <AlertTriangle className="w-3.5 h-3.5" /> 未检测到 CLI
                    </span>
                  )}
                  {h.availability === 'coming_soon' && (
                    <span className="inline-flex items-center gap-1 text-slate-400">
                      <Clock className="w-3.5 h-3.5" /> 即将接入
                    </span>
                  )}
                  {h.availability === 'error' && (
                    <span className="inline-flex items-center gap-1 text-rose-400">
                      <AlertTriangle className="w-3.5 h-3.5" /> 探测异常
                    </span>
                  )}
                </div>
              </div>

              {h.binaryPath && (
                <div className="flex items-center gap-1.5 text-[11px] text-slate-400 font-mono bg-slate-950/80 px-2.5 py-1.5 rounded-lg border border-slate-800/80 break-all">
                  <Terminal className="w-3.5 h-3.5 shrink-0 text-slate-500" />
                  {h.binaryPath}
                </div>
              )}

              {h.error && (
                <div className="text-xs text-rose-300 bg-rose-950/40 border border-rose-900/50 rounded-lg px-3 py-2">
                  {h.error}
                </div>
              )}

              {h.installHint && h.availability !== 'ready' && (
                <div className="text-xs text-amber-200/90 bg-amber-950/30 border border-amber-800/40 rounded-lg px-3 py-2 font-mono break-all">
                  {h.installHint}
                </div>
              )}

              {h.models.length > 0 && (
                <div>
                  <div className="text-[11px] text-slate-500 mb-1.5">
                    可用模型 ({h.models.length})
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {h.models.map((m) => (
                      <span
                        key={m.id}
                        className="text-[11px] px-2 py-0.5 rounded bg-slate-950 border border-slate-800 text-slate-300"
                        title={`Efforts: ${m.efforts.join(', ')}`}
                      >
                        {m.displayName}
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
