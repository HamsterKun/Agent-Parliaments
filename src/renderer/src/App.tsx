import React, { useEffect } from 'react';
import { Crown, Plus, Server, X } from 'lucide-react';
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
    initialize,
    clearError,
    setCreateModalOpen,
    setHarnessDrawerOpen,
  } = useParliamentStore();

  useEffect(() => {
    let cleanup: (() => void) | undefined;
    void initialize().then((unsub) => {
      cleanup = unsub;
    });
    return () => {
      cleanup?.();
    };
  }, [initialize]);

  const activeSession = sessions.find((s) => s.id === activeSessionId) ?? null;

  return (
    <div className="h-screen w-screen flex flex-col bg-slate-950 text-slate-100 overflow-hidden">
      {errorBanner && (
        <div className="px-4 py-2 bg-rose-950/90 border-b border-rose-800/70 text-xs text-rose-200 flex items-center justify-between">
          <span>{errorBanner}</span>
          <button
            type="button"
            onClick={clearError}
            className="p-0.5 rounded hover:bg-rose-800/50 cursor-pointer"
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
          <main className="flex-1 flex flex-col items-center justify-center p-8 text-center bg-gradient-to-b from-slate-950 via-slate-950 to-indigo-950/20">
            <div className="w-16 h-16 rounded-2xl bg-gradient-to-br from-indigo-500 to-violet-600 flex items-center justify-center shadow-2xl shadow-indigo-500/25 mb-5">
              <Crown className="w-8 h-8 text-white" />
            </div>
            <h2 className="text-2xl font-semibold tracking-tight text-slate-100">
              欢迎来到 Agent Parliaments
            </h2>
            <p className="text-sm text-slate-400 max-w-md mt-2.5 leading-relaxed">
              连接本机的 Antigravity、Codex、Claude Code 与 DeepSeek Harness，自由编组不同模型与思考档位，在主持 Agent 的引导下多轮打磨议题直至达成共识自动交付。
            </p>
            <div className="flex items-center gap-3 mt-6">
              <button
                type="button"
                onClick={() => setCreateModalOpen(true)}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-sm font-medium text-white shadow-lg shadow-indigo-600/25 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                新建首个讨论组
              </button>
              <button
                type="button"
                onClick={() => setHarnessDrawerOpen(true)}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-800 text-sm text-slate-200 cursor-pointer"
              >
                <Server className="w-4 h-4" />
                查看本地引擎状态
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
