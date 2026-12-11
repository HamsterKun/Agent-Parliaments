import React, { useEffect, useRef, useState } from 'react';
import { AlertCircle, ArrowRight, CodeXml, LoaderCircle, MessagesSquare, PanelRight, SlidersHorizontal, X } from 'lucide-react';
import type { SessionKind } from '@shared/types';
import { useParliamentStore, useT } from './store/useParliamentStore';
import { installPercent, useInstallStore } from './store/useInstallStore';
import { formatClockTime } from './i18n';
import { LanguageMenu } from './components/LanguageMenu';
import { UpdateMenu } from './components/UpdateMenu';
import { StorageMenu } from './components/StorageMenu';
import { Sidebar } from './components/Sidebar';
import { ChatStream } from './components/ChatStream';
import { ArtifactPanel } from './components/ArtifactPanel';
import { HarnessDrawer } from './components/HarnessDrawer';
import { DockReward } from './components/DockReward';
import { DockStack } from './components/DockStack';
import { AppLogo } from './components/AppLogo';
import { WorkflowEditor } from './components/workflow/WorkflowEditor';
import { WorkflowConfirmDialog } from './components/workflow/WorkflowConfirmDialog';

const HOME_KIND_KEY = 'ap.home.kind';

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
    harnessDrawerOpen,
    setHarnessDrawerOpen,
    harnesses,
    authIssues,
    dismissAuthIssues,
  } = useParliamentStore();
  const t = useT();
  // A CLI installing in the background keeps the Engines button spinning, even with the panel closed
  const installingEngine = useInstallStore(state =>
    Object.values(state.jobs).find(job => job?.state === 'running' || job?.state === 'cancelling'));
  const installingPercent = installPercent(installingEngine?.progress);

  const [inspectorOpen, setInspectorOpen] = useState(true);
  const [newTitle, setNewTitle] = useState('');
  // What the home page creates next; remembered, since people tend to stay in one mode
  const [newKind, setNewKind] = useState<SessionKind>(() =>
    (localStorage.getItem(HOME_KIND_KEY) === 'code' ? 'code' : 'discussion'));
  const chooseKind = (kind: SessionKind) => {
    setNewKind(kind);
    localStorage.setItem(HOME_KIND_KEY, kind);
    titleInputRef.current?.focus();
  };
  const [creating, setCreating] = useState(false);
  const titleInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const unsubscribe = subscribeStream();
    void loadInitialData();
    return unsubscribe;
  }, [subscribeStream, loadInitialData]);

  // The tray menu lists running discussions; picking one opens it here
  useEffect(() => window.parliaments.onOpenSession(sessionId => {
    void useParliamentStore.getState().selectSession(sessionId);
  }), []);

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
      t('app.newSessionTitle', { time: formatClockTime(new Date()) });
    setCreating(true);
    try {
      await createSession({
        kind: newKind,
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
          <UpdateMenu />
          <LanguageMenu />
          <StorageMenu />
          <button
            type="button"
            onClick={() => setHarnessDrawerOpen(!harnessDrawerOpen)}
            aria-pressed={harnessDrawerOpen}
            title={installingEngine
              ? t('app.engines.installing', { name: harnesses.find(h => h.id === installingEngine.id)?.name ?? installingEngine.id })
              : harnessDrawerOpen ? t('app.engines.collapse') : t('app.engines.open')}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[12px] font-medium transition-all cursor-pointer ${
              harnessDrawerOpen
                ? 'bg-white text-zinc-950 shadow-[0_0_0_1px_rgba(15,23,42,0.06),0_1px_2px_rgba(15,23,42,0.06)]'
                : 'text-zinc-600 hover:text-zinc-950 hover:bg-black/[0.045]'
            }`}
          >
            {installingEngine
              ? <LoaderCircle className="w-3.5 h-3.5 animate-spin text-zinc-500" />
              : <SlidersHorizontal className={`w-3.5 h-3.5 ${harnessDrawerOpen ? 'text-zinc-900' : 'text-zinc-500'}`} />}
            <span>{t('app.engines')}</span>
            {installingPercent !== undefined && <span className="kbd-meta text-[11px] text-zinc-400">{installingPercent}%</span>}
          </button>
          {activeSession && (
            <button
              type="button"
              onClick={() => setInspectorOpen((v) => !v)}
              title={inspectorOpen ? t('app.inspector.collapse') : t('app.inspector.expand')}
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
            aria-label={t('common.dismiss')}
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
            /* Home / New Chamber Start Page — always reachable via the sidebar's "new chamber" item */
            <main className="relative flex-1 flex flex-col items-center justify-center p-10 text-center hero-backdrop overflow-hidden">
              <div className="relative z-10 w-full flex flex-col items-center anim-rise-in">
                <DockStack className="mb-6">
                  <DockReward harnessId="antigravity" />
                  <DockReward harnessId="codex" />
                  <DockReward harnessId="claude" />
                  <DockReward harnessId="deepseek" />
                  <DockReward harnessId="zcode" />
                </DockStack>

                <h2 className="text-[27px] font-semibold tracking-[-0.028em] text-zinc-950">
                  {t(newKind === 'code' ? 'home.code.heading' : 'home.heading')}
                </h2>
                <p className="text-[13.5px] text-zinc-500 max-w-[448px] mt-2.5 leading-[1.7]">
                  {t(newKind === 'code' ? 'home.code.subtitle' : 'home.subtitle')}
                </p>

                {/* Inline Start-Page Quick-Create Bar */}
                <form
                  onSubmit={handleQuickCreate}
                  className="w-full max-w-[500px] mt-8 flex flex-col items-center gap-3"
                >
                  <div role="radiogroup" aria-label={t('home.mode.label')} className="segmented flex items-center p-0.5 rounded-xl">
                    {([['discussion', MessagesSquare, 'home.mode.discussion'], ['code', CodeXml, 'home.mode.code']] as const).map(([kind, Icon, label]) => (
                      <button
                        key={kind}
                        type="button"
                        role="radio"
                        aria-checked={newKind === kind}
                        onClick={() => chooseKind(kind)}
                        className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-[9px] text-[12px] font-medium transition-all cursor-pointer ${
                          newKind === kind ? 'segmented-active' : 'text-zinc-600 hover:text-zinc-950 hover:bg-white/60'
                        }`}
                      >
                        <Icon className={`w-3.5 h-3.5 ${newKind === kind && kind === 'code' ? 'text-violet-600' : ''}`} />
                        {t(label)}
                      </button>
                    ))}
                  </div>
                  <div className="composer-dock w-full rounded-2xl p-1.5 pl-4 flex items-center gap-2">
                    <input
                      ref={titleInputRef}
                      type="text"
                      value={newTitle}
                      onChange={(e) => setNewTitle(e.target.value)}
                      placeholder={t(newKind === 'code' ? 'home.code.titlePlaceholder' : 'home.titlePlaceholder')}
                      className="flex-1 bg-transparent py-2 text-[13.5px] text-zinc-900 placeholder:text-zinc-400 focus:outline-none"
                    />
                    <button
                      type="submit"
                      disabled={creating}
                      className="btn-primary inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-medium shrink-0 cursor-pointer"
                    >
                      <span>{creating ? t('home.creating') : t(newKind === 'code' ? 'home.code.enter' : 'home.enter')}</span>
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
      {authIssues && (
        <WorkflowConfirmDialog onCancel={dismissAuthIssues} dialog={{
          title: t('authCheck.title'),
          description: (
            <>
              <p>{t('authCheck.description')}</p>
              <ul className="mt-2 max-h-[40vh] space-y-2 overflow-y-auto">
                {authIssues.map((issue, index) => (
                  <li key={`${issue.harnessId}-${issue.status}-${index}`}>
                    <div className="font-semibold text-zinc-800">{issue.harnessName} · {t(`authCheck.${issue.status}`)}</div>
                    <div>{issue.memberNames.join(t('session.listSeparator'))}</div>
                    {issue.detail && (
                      <div className="mt-1 max-h-28 overflow-y-auto whitespace-pre-wrap break-words rounded-lg bg-rose-50/80 px-2 py-1.5 text-[11.5px] leading-relaxed text-rose-800 ring-1 ring-rose-200/70">
                        {issue.detail}
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            </>
          ),
          cancelLabel: t('common.close'),
          confirmLabel: t('authCheck.openEngines'),
          onConfirm: () => {
            dismissAuthIssues();
            setHarnessDrawerOpen(true);
          },
        }} />
      )}
    </div>
  );
};
