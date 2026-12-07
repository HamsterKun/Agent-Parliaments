import React, { useEffect, useState } from 'react';
import { PanelRight, Plus, SlidersHorizontal, X } from 'lucide-react';
import { useParliamentStore } from './store/useParliamentStore';
import { Sidebar } from './components/Sidebar';
import { ChatStream } from './components/ChatStream';
import { ArtifactPanel } from './components/ArtifactPanel';
import { CreateSessionModal } from './components/CreateSessionModal';
import { HarnessDrawer } from './components/HarnessDrawer';
import { HarnessLogo } from './components/HarnessLogo';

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

  const [inspectorOpen, setInspectorOpen] = useState(true);

  useEffect(() => {
    const unsubscribe = subscribeStream();
    void loadInitialData();
    return unsubscribe;
  }, [subscribeStream, loadInitialData]);

  const activeSession = sessions.find((s) => s.id === activeSessionId) ?? null;

  return (
    <div className="h-screen w-screen flex flex-col bg-[#F4F5F7] text-[#18181B] overflow-hidden">
      {/* Unified Frameless Top Bar (Windows titleBarOverlay occupies right ~138px) */}
      <div className="h-[38px] shrink-0 px-3.5 pr-[148px] flex items-center justify-between app-drag select-none">
        <div className="flex items-center gap-2">
          <div className="w-5 h-5 rounded-md bg-zinc-900 text-white flex items-center justify-center shadow-2xs">
            <svg viewBox="0 0 24 24" fill="none" className="w-3.5 h-3.5" aria-hidden="true">
              <path
                d="M12 3.5L4.5 8.5V10H19.5V8.5L12 3.5Z"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinejoin="round"
              />
              <path
                d="M7 10V17M10.3 10V17M13.7 10V17M17 10V17M4.5 19.5H19.5"
                stroke="currentColor"
                strokeWidth="1.7"
                strokeLinecap="round"
              />
            </svg>
          </div>
          <span className="text-[12.5px] font-semibold tracking-tight text-zinc-800">
            Agent Parliaments
          </span>
        </div>

        <div className="flex items-center gap-1 app-no-drag">
          <button
            type="button"
            onClick={() => setHarnessDrawerOpen(true)}
            title="本地 Harness 引擎状态"
            className="inline-flex items-center gap-1.5 px-2 py-1 rounded-md text-[11.5px] text-zinc-500 hover:text-zinc-900 hover:bg-black/[0.05] transition-colors cursor-pointer"
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            <span>引擎</span>
          </button>
          {activeSession && (
            <button
              type="button"
              onClick={() => setInspectorOpen((v) => !v)}
              title={inspectorOpen ? '收起右侧议会栏' : '展开右侧议会栏'}
              className={`p-1.5 rounded-md transition-colors cursor-pointer ${
                inspectorOpen
                  ? 'text-zinc-800 bg-black/[0.06]'
                  : 'text-zinc-500 hover:text-zinc-900 hover:bg-black/[0.05]'
              }`}
            >
              <PanelRight className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {errorBanner && (
        <div className="mx-3 mb-2 px-3.5 py-2 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700 flex items-center justify-between shrink-0">
          <span>{errorBanner}</span>
          <button
            type="button"
            onClick={() => setError(null)}
            className="p-0.5 rounded hover:bg-rose-100 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Main Body: Airy Left Rail + Floating Pure White Sheet */}
      <div className="flex-1 flex min-h-0">
        <Sidebar />

        <div className="flex-1 min-w-0 mr-2.5 mb-2.5 rounded-2xl bg-white border border-zinc-200/80 shadow-[0_1px_4px_rgba(15,23,42,0.04)] flex overflow-hidden">
          {activeSession ? (
            <>
              <ChatStream session={activeSession} />
              {inspectorOpen && <ArtifactPanel session={activeSession} />}
            </>
          ) : (
            <main className="flex-1 flex flex-col items-center justify-center p-10 text-center bg-white">
              <div className="flex items-center -space-x-2 mb-6">
                <HarnessLogo harnessId="antigravity" size="lg" className="ring-2 ring-white" />
                <HarnessLogo harnessId="codex" size="lg" className="ring-2 ring-white" />
                <HarnessLogo harnessId="claude" size="lg" className="ring-2 ring-white" />
                <HarnessLogo harnessId="deepseek" size="lg" className="ring-2 ring-white" />
              </div>

              <h2 className="text-2xl font-semibold tracking-tight text-zinc-900">
                召集你的 Agent 议会
              </h2>
              <p className="text-sm text-zinc-500 max-w-md mt-2 leading-relaxed">
                起个标题直接建房，在右侧自由搭配各家本地模型与思考档位，像常规 Harness 一样在聊天框下发任务，达成共识后自动交付。
              </p>

              <div className="flex items-center gap-2.5 mt-7">
                <button
                  type="button"
                  onClick={() => setCreateModalOpen(true)}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 text-white text-xs font-medium transition-all shadow-xs cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  新建首个讨论组
                </button>
                <button
                  type="button"
                  onClick={() => setHarnessDrawerOpen(true)}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-zinc-100 hover:bg-zinc-200/80 text-zinc-700 text-xs font-medium transition-colors cursor-pointer"
                >
                  <SlidersHorizontal className="w-3.5 h-3.5" />
                  查看本地引擎
                </button>
              </div>
            </main>
          )}
        </div>
      </div>

      <CreateSessionModal />
      <HarnessDrawer />
    </div>
  );
};
