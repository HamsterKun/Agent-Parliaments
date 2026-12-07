import React from 'react';
import { X, RefreshCw, Terminal } from 'lucide-react';
import { useParliamentStore } from '../store/useParliamentStore';
import { AVAILABILITY_DOT, HARNESS_VISUAL } from '../theme';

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
      className="fixed inset-0 z-50 flex justify-end bg-black/60 backdrop-blur-xs"
      onClick={() => setHarnessDrawerOpen(false)}
    >
      <div
        className="w-full max-w-md bg-[#0E1016] border-l border-white/[0.07] h-full flex flex-col shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-white/[0.06] flex items-center justify-between">
          <div>
            <h2 className="text-sm font-semibold text-[#F4F5F7]">本地 Agent Harness 引擎</h2>
            <p className="text-[11px] text-zinc-500 mt-0.5">
              自动探测本机 CLI / App Server 二进制与实时模型列表
            </p>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => void refreshHarnesses()}
              disabled={harnessesLoading}
              className="inline-flex items-center gap-1.5 text-xs px-2.5 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.1] text-zinc-200 disabled:opacity-40 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${harnessesLoading ? 'animate-spin' : ''}`} />
              刷新
            </button>
            <button
              type="button"
              onClick={() => setHarnessDrawerOpen(false)}
              className="p-1.5 rounded-lg text-zinc-500 hover:text-zinc-200 hover:bg-white/[0.06] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-3">
          {harnesses.map((h) => {
            const visual = HARNESS_VISUAL[h.id];
            return (
              <div
                key={h.id}
                className="rounded-xl surface-card p-3.5 space-y-2.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className={`text-[11px] font-medium px-2 py-0.5 rounded-md border ${visual.pill}`}>
                      {h.name}
                    </span>
                    {h.version && (
                      <span className="text-[10.5px] font-mono text-zinc-500">{h.version}</span>
                    )}
                  </div>
                  <span className="inline-flex items-center gap-1.5 text-[11px] text-zinc-300">
                    <span className={`w-1.5 h-1.5 rounded-full ${AVAILABILITY_DOT[h.availability]}`} />
                    {STATUS_TEXT[h.availability]}
                  </span>
                </div>

                {h.binaryPath && (
                  <div className="flex items-center gap-1.5 text-[10.5px] text-zinc-400 font-mono bg-[#090A0D] px-2.5 py-1.5 rounded-lg border border-white/[0.05] break-all">
                    <Terminal className="w-3 h-3 shrink-0 text-zinc-600" />
                    {h.binaryPath}
                  </div>
                )}

                {h.error && (
                  <div className="text-[11px] text-rose-300 bg-rose-500/10 border border-rose-500/20 rounded-lg px-2.5 py-1.5">
                    {h.error}
                  </div>
                )}

                {h.installHint && h.availability !== 'ready' && (
                  <div className="text-[11px] text-[#E2B96F]/90 bg-[#E2B96F]/[0.07] border border-[#E2B96F]/20 rounded-lg px-2.5 py-2 font-mono break-all">
                    {h.installHint}
                  </div>
                )}

                {h.models.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 pt-0.5">
                    {h.models.map((m) => (
                      <span
                        key={m.id}
                        className="text-[10.5px] font-mono px-2 py-0.5 rounded-md bg-white/[0.03] border border-white/[0.06] text-zinc-300"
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
    </div>
  );
};
