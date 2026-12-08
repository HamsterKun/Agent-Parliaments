import React, { useEffect, useRef, useState } from 'react';
import { AlertCircle, ArrowRight, PanelRight, SlidersHorizontal, X } from 'lucide-react';
import { useParliamentStore } from './store/useParliamentStore';
import { Sidebar } from './components/Sidebar';
import { ChatStream } from './components/ChatStream';
import { ArtifactPanel } from './components/ArtifactPanel';
import { HarnessDrawer } from './components/HarnessDrawer';
import { HarnessLogo } from './components/HarnessLogo';
import { AppLogo } from './components/AppLogo';
import { WorkflowEditor } from './components/workflow/WorkflowEditor';

export const App: React.FC = () => {
  const {
    sessions,
    activeSessionId,
    activeView,
    errorBanner,
    subscribeStream,
    loadInitialData,
    createSession,
    setError,
    setHarnessDrawerOpen,
  } = useParliamentStore();

  const [inspectorOpen, setInspectorOpen] = useState(true);
  const [newTitle, setNewTitle] = useState('');
  const [creating, setCreating] = useState(false);
  const titleInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const unsubscribe = subscribeStream();
    void loadInitialData();
    return unsubscribe;
  }, [subscribeStream, loadInitialData]);

  const activeSession = activeView === 'session' ? sessions.find((s) => s.id === activeSessionId) : undefined;

  useEffect(() => {
    if (activeView !== 'home') return;
    const timeout = setTimeout(() => titleInputRef.current?.focus(), 40);
    return () => clearTimeout(timeout);
  }, [activeView]);

  const handleQuickCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (creating) return;
    const title =
      newTitle.trim() ||
      `新讨论组 ${new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}`;
    setCreating(true);
    try {
      await createSession({
        title,
        members: [],
        moderatorIndex: 0,
        autoStart: false,
      });
      setNewTitle('');
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="h-screen w-screen flex flex-col bg-[#F4F5F7] text-[#18181B] overflow-hidden">
      {/* Unified Frameless Top Bar (Windows titleBarOverlay occupies right ~138px) */}
      <div className="h-[38px] shrink-0 px-4 pr-[148px] flex items-center justify-between app-drag select-none">
        <div className="flex items-center gap-2">
          <AppLogo className="w-[22px] h-[22px] shrink-0 drop-shadow-[0_1px_1px_rgba(15,23,42,0.08)]" />
          <span className="text-[12.5px] font-semibold tracking-[-0.02em] text-zinc-900">
            Agent Parliaments
          </span>
        </div>

        <div className="flex items-center gap-1 app-no-drag">
          <button
            type="button"
            onClick={() => setHarnessDrawerOpen(true)}
            title="本地 Harness 引擎状态"
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[12px] font-medium text-zinc-600 hover:text-zinc-950 hover:bg-black/[0.045] transition-colors cursor-pointer"
          >
            <SlidersHorizontal className="w-3.5 h-3.5 text-zinc-500" />
            <span>引擎</span>
          </button>
          {activeSession && (
            <button
              type="button"
              onClick={() => setInspectorOpen((v) => !v)}
              title={inspectorOpen ? '收起右侧议会栏' : '展开右侧议会栏'}
              className={`p-1.5 rounded-lg transition-all cursor-pointer ${
                inspectorOpen
                  ? 'bg-white text-zinc-900 shadow-[0_0_0_1px_rgba(15,23,42,0.06),0_1px_2px_rgba(15,23,42,0.06)]'
                  : 'text-zinc-500 hover:text-zinc-950 hover:bg-black/[0.045]'
              }`}
            >
              <PanelRight className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {errorBanner && (
        <div className="anim-fade-in mx-3 mb-2 px-3.5 py-2 rounded-xl bg-rose-50/95 border border-rose-200/80 shadow-[0_1px_2px_rgba(225,29,72,0.06)] text-xs text-rose-700 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <AlertCircle className="w-3.5 h-3.5 text-rose-500 shrink-0" />
            <span className="truncate">{errorBanner}</span>
          </div>
          <button
            type="button"
            onClick={() => setError(null)}
            className="p-0.5 rounded-md text-rose-500 hover:text-rose-800 hover:bg-rose-100/80 transition-colors cursor-pointer shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Main Body: Airy Left Rail + Floating Pure White Sheet */}
      <div className="flex-1 flex min-h-0">
        <Sidebar />

        <div className="flex-1 min-w-0 mr-2.5 mb-2.5 rounded-2xl app-sheet flex overflow-hidden">
          {activeView === 'workflow-editor' ? (
            <WorkflowEditor />
          ) : activeSession ? (
            <>
              <ChatStream key={activeSession.id} session={activeSession} />
              {inspectorOpen && <ArtifactPanel session={activeSession} />}
            </>
          ) : (
            /* Home / New Chamber Start Page — always reachable via "新建讨论组" */
            <main className="relative flex-1 flex flex-col items-center justify-center p-10 text-center hero-backdrop overflow-hidden">
              <div className="relative z-10 w-full flex flex-col items-center anim-rise-in">
                <div className="flex items-center -space-x-2 mb-6">
                  <HarnessLogo
                    harnessId="antigravity"
                    size="lg"
                    className="ring-[2.5px] ring-white shadow-[0_4px_12px_-3px_rgba(15,23,42,0.12)] transition-transform duration-200 hover:-translate-y-0.5 hover:z-10"
                  />
                  <HarnessLogo
                    harnessId="codex"
                    size="lg"
                    className="ring-[2.5px] ring-white shadow-[0_4px_12px_-3px_rgba(15,23,42,0.12)] transition-transform duration-200 hover:-translate-y-0.5 hover:z-10"
                  />
                  <HarnessLogo
                    harnessId="claude"
                    size="lg"
                    className="ring-[2.5px] ring-white shadow-[0_4px_12px_-3px_rgba(217,119,87,0.18)] transition-transform duration-200 hover:-translate-y-0.5 hover:z-10"
                  />
                  <HarnessLogo
                    harnessId="deepseek"
                    size="lg"
                    className="ring-[2.5px] ring-white shadow-[0_4px_12px_-3px_rgba(77,107,254,0.18)] transition-transform duration-200 hover:-translate-y-0.5 hover:z-10"
                  />
                  <HarnessLogo
                    harnessId="workbuddy"
                    size="lg"
                    className="ring-[2.5px] ring-white shadow-[0_4px_12px_-3px_rgba(14,199,168,0.18)] transition-transform duration-200 hover:-translate-y-0.5 hover:z-10"
                  />
                </div>

                <h2 className="text-[27px] font-semibold tracking-[-0.028em] text-zinc-950">
                  召集你的 Agent 议会
                </h2>
                <p className="text-[13.5px] text-zinc-500 max-w-[448px] mt-2.5 leading-[1.7]">
                  起个标题直接进入房间，在右侧自由搭配各家本地模型与思考档位，像常规 Harness 一样直接下发任务，达成共识后自动交付。
                </p>

                {/* Inline Start-Page Quick-Create Bar */}
                <form
                  onSubmit={handleQuickCreate}
                  className="w-full max-w-[500px] mt-8 space-y-3"
                >
                  <div className="composer-dock rounded-2xl p-1.5 pl-4 flex items-center gap-2">
                    <input
                      ref={titleInputRef}
                      type="text"
                      value={newTitle}
                      onChange={(e) => setNewTitle(e.target.value)}
                      placeholder="给新讨论组起个标题（例如：支付系统架构评审）..."
                      className="flex-1 bg-transparent py-2 text-[13.5px] text-zinc-900 placeholder:text-zinc-400 focus:outline-none"
                    />
                    <button
                      type="submit"
                      disabled={creating}
                      className="btn-primary inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-medium shrink-0 cursor-pointer"
                    >
                      <span>{creating ? '创建中...' : '进入讨论组'}</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </form>
              </div>
            </main>
          )}
        </div>
      </div>

      <HarnessDrawer />
    </div>
  );
};
