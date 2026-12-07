import React, { useEffect } from 'react';
import { Plus, SlidersHorizontal, X } from 'lucide-react';
import { useParliamentStore } from './store/useParliamentStore';
import { Sidebar } from './components/Sidebar';
import { ChatStream } from './components/ChatStream';
import { ArtifactPanel } from './components/ArtifactPanel';
import { CreateSessionModal } from './components/CreateSessionModal';
import { HarnessDrawer } from './components/HarnessDrawer';

export const App: React.FC = () => {
  const {
    sessions,
    activeSessionId,
    errorBanner,
    subscribeStream,
    loadInitialData,
    setError,
    setCreateModalOpen,
    setHarnessDrawerOpen,
  } = useParliamentStore();

  // Subscribe synchronously so React StrictMode double-mount tears down cleanly without duplicating deltas
  useEffect(() => {
    const unsubscribe = subscribeStream();
    void loadInitialData();
    return unsubscribe;
  }, [subscribeStream, loadInitialData]);

  const activeSession = sessions.find((s) => s.id === activeSessionId) ?? null;

  return (
    <div className="h-screen w-screen flex flex-col bg-[#090A0D] text-[#ECEEF2] overflow-hidden">
      {errorBanner && (
        <div className="px-4 py-2 bg-rose-500/15 border-b border-rose-500/25 text-xs text-rose-200 flex items-center justify-between shrink-0">
          <span>{errorBanner}</span>
          <button
            type="button"
            onClick={() => setError(null)}
            className="p-0.5 rounded hover:bg-rose-500/20 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      <div className="flex-1 flex min-h-0">
        <Sidebar />

        {activeSession ? (
          <>
            <ChatStream session={activeSession} />
            <ArtifactPanel session={activeSession} />
          </>
        ) : (
          <main className="flex-1 flex flex-col items-center justify-center p-10 text-center chamber-ambient">
            <div className="w-14 h-14 rounded-2xl bg-[#E2B96F]/[0.08] border border-[#E2B96F]/25 flex items-center justify-center shadow-[0_0_40px_rgba(226,185,111,0.12)] mb-6">
              <svg viewBox="0 0 24 24" fill="none" className="w-7 h-7" aria-hidden="true">
                <path
                  d="M12 3L4 8.5V10H20V8.5L12 3Z"
                  stroke="#E2B96F"
                  strokeWidth="1.5"
                  strokeLinejoin="round"
                />
                <path
                  d="M6.5 10V17.5M10.2 10V17.5M13.8 10V17.5M17.5 10V17.5"
                  stroke="#E2B96F"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                />
                <path d="M4 20H20" stroke="#E2B96F" strokeWidth="1.5" strokeLinecap="round" />
              </svg>
            </div>

            <h2 className="text-2xl font-semibold tracking-tight text-[#F5F6F8]">
              Agent Parliaments
            </h2>
            <p className="text-sm text-zinc-400 max-w-md mt-2.5 leading-relaxed">
              召集本机的 Antigravity、Codex、Claude Code 与 DeepSeek Harness 同台议事。起个标题即可建房，在右侧自由排布席位，像常规 Harness 一样直接下发任务。
            </p>

            <div className="flex items-center gap-3 mt-7">
              <button
                type="button"
                onClick={() => setCreateModalOpen(true)}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#ECEEF2] hover:bg-white text-[#090A0D] text-xs font-semibold transition-all shadow-sm cursor-pointer"
              >
                <Plus className="w-4 h-4 stroke-[2.5]" />
                新建首个讨论组
              </button>
              <button
                type="button"
                onClick={() => setHarnessDrawerOpen(true)}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] text-xs text-zinc-200 transition-colors cursor-pointer"
              >
                <SlidersHorizontal className="w-3.5 h-3.5 text-[#E2B96F]" />
                查看本地引擎
              </button>
            </div>
          </main>
        )}
      </div>

      <CreateSessionModal />
      <HarnessDrawer />
    </div>
  );
};
