import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AlertCircle, ArrowRight, CodeXml, LoaderCircle, MessageSquareHeart, MessagesSquare, Minus, Square, PanelRight, SlidersHorizontal, X } from 'lucide-react';
import { useParliamentStore, useT } from './store/useParliamentStore';
import { installPercent, useInstallStore } from './store/useInstallStore';
import { formatClockTime } from './i18n';
import { LanguageMenu } from './components/LanguageMenu';
import { ThemeMenu } from './components/ThemeMenu';
import { WhatsNewDialog } from './components/WhatsNewDialog';
import { FeedbackDialog, useFeedbackStore } from './components/FeedbackDialog';
import { WinterScene } from './components/WinterScene';
import { TooltipLayer } from './components/TooltipLayer';
import { UpdateMenu } from './components/UpdateMenu';
import { StorageMenu } from './components/StorageMenu';
import { Sidebar } from './components/Sidebar';
import { ReferenceProvider } from './components/References';
import { ChatStream } from './components/ChatStream';
import { ArtifactPanel } from './components/ArtifactPanel';
import { HarnessDrawer } from './components/HarnessDrawer';
import { DockReward } from './components/DockReward';
import { ScrambleText } from './components/ScrambleText';
import { DockStack } from './components/DockStack';
import { GroupTour } from './components/GroupTour';
import { ModeSwitch } from './components/ModeSwitch';
import { useTourStore } from './store/useTourStore';
import { WorkflowEditor } from './components/workflow/WorkflowEditor';
import { WorkflowConfirmDialog } from './components/workflow/WorkflowConfirmDialog';

const HOME_KIND_KEY = 'ap.home.kind';
/** What a council can be opened as; group chats have a home page of their own */
type CouncilKind = 'discussion' | 'code';

export const App: React.FC = () => {
  const {
    mode,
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
  const [newKind, setNewKind] = useState<CouncilKind>(() =>
    (localStorage.getItem(HOME_KIND_KEY) === 'code' ? 'code' : 'discussion'));
  // The title only animates on a switch, not when the page first appears in a mode
  const [kindSwitched, setKindSwitched] = useState(false);
  // The engine logos glitch like a TV changing channel on every switch (restarted if one is still running)
  const logosRef = useRef<HTMLDivElement>(null);
  const glitchLogos = () => {
    const logos = logosRef.current;
    if (!logos || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    logos.classList.remove('glitching');
    void logos.offsetWidth;
    logos.classList.add('glitching');
  };
  const group = mode === 'group';
  const homeKind = group ? 'group' : newKind;
  const homeText = group ? 'home.group' : newKind === 'code' ? 'home.code' : 'home';
  // Councils and group chats switch like the two council kinds do
  const shownMode = useRef(mode);
  const modeSwitched = shownMode.current !== mode;
  useEffect(() => {
    if (shownMode.current === mode) return;
    shownMode.current = mode;
    setKindSwitched(true);
    glitchLogos();
    titleInputRef.current?.focus();
  }, [mode]);
  const chooseKind = (kind: CouncilKind) => {
    if (kind !== newKind) {
      setKindSwitched(true);
      glitchLogos();
    }
    setNewKind(kind);
    localStorage.setItem(HOME_KIND_KEY, kind);
    titleInputRef.current?.focus();
  };
  const [creating, setCreating] = useState(false);
  const titleInputRef = useRef<HTMLInputElement>(null);
  // The mode switch's highlight slides between the two options; measured, since the labels differ in width
  const modeTabs = useRef<Partial<Record<CouncilKind, HTMLButtonElement | null>>>({});
  const [modePill, setModePill] = useState<{ left: number; width: number }>();
  const locale = useParliamentStore(state => state.locale);
  useLayoutEffect(() => {
    const tab = modeTabs.current[newKind];
    if (!tab) return;
    const measure = () => setModePill({ left: tab.offsetLeft, width: tab.offsetWidth });
    measure();
    // Labels change width when the bundled fonts finish loading (and with the language)
    const observer = new ResizeObserver(measure);
    Object.values(modeTabs.current).forEach(element => element && observer.observe(element));
    return () => observer.disconnect();
  }, [newKind, mode, locale, activeSessionId, activeView]);

  useEffect(() => {
    const unsubscribe = subscribeStream();
    const unsubscribeHarnesses = window.parliaments.onHarnessStatus(useParliamentStore.getState().applyHarnessStatuses);
    void loadInitialData();
    return () => {
      unsubscribeHarnesses();
      unsubscribe();
    };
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
      t(group ? 'app.newGroupTitle' : 'app.newSessionTitle', { time: formatClockTime(new Date()) });
    setCreating(true);
    try {
      await createSession({
        kind: homeKind,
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
    <div className="h-screen w-screen flex flex-col bg-[var(--bg-chrome)] text-[var(--ink)] overflow-hidden">
      <WhatsNewDialog />
      <FeedbackDialog />
      <TooltipLayer />
      <GroupTour />
      {/* Unified frameless title bar */}
      <div className="relative h-[38px] shrink-0 px-4 pr-[148px] flex items-center justify-between app-drag select-none">
        <ModeSwitch />

        <div className="flex items-center gap-1 app-no-drag">
          <button type="button" onClick={() => useFeedbackStore.getState().show()} title={t('feedback.openTitle')}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[12px] font-medium text-zinc-600 hover:text-zinc-950 hover:bg-black/[0.045] transition-all cursor-pointer">
            <MessageSquareHeart className="w-3.5 h-3.5 text-zinc-500" />
            <span>{t('feedback.open')}</span>
          </button>
          <UpdateMenu />
          <LanguageMenu />
          <ThemeMenu />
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
              title={t(inspectorOpen
                ? group ? 'app.inspector.group.collapse' : 'app.inspector.collapse'
                : group ? 'app.inspector.group.expand' : 'app.inspector.expand')}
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
        {window.parliaments.customCaption && (
          <div className="app-no-drag absolute inset-y-0 right-0 flex text-zinc-700">
            {(['minimize', 'maximize', 'close'] as const).map(action => (
              <button key={action} type="button" aria-label={t(`window.${action}`)}
                onClick={() => void window.parliaments.windowAction(action)}
                className={`grid w-[46px] place-items-center ${action === 'close' ? 'hover:bg-red-600 hover:text-white' : 'hover:bg-black/5'}`}>
                {action === 'minimize' ? <Minus size={14} /> : action === 'maximize' ? <Square size={12} /> : <X size={15} />}
              </button>
            ))}
          </div>
        )}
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
            <ReferenceProvider key={activeSession.id} session={activeSession} openPanel={() => setInspectorOpen(true)}>
              <ChatStream session={activeSession} />
              {inspectorOpen && <ArtifactPanel session={activeSession} />}
            </ReferenceProvider>
          ) : (
            /* Home / New Chamber Start Page — always reachable via the sidebar's "new chamber" item */
            <main
              data-kind={homeKind}
              className="hero-stage relative flex-1 flex flex-col items-center justify-center p-10 text-center overflow-hidden"
            >
              {/* Discussion: soft breathing light. Code: a quiet graphite backdrop that dissolves in over it. */}
              <div aria-hidden="true" className="hero-light">
                <span className="hero-orb hero-orb-a" />
                <span className="hero-orb hero-orb-b" />
                <span className="hero-orb hero-orb-c" />
              </div>
              <div aria-hidden="true" className="hero-code">
                <span className="hero-code-glow hero-code-glow-a" />
                <span className="hero-code-glow hero-code-glow-b" />
                <span className="hero-code-dots" />
              </div>
              <div className="relative z-10 w-full flex flex-col items-center anim-rise-in">
                <div
                  ref={logosRef}
                  className="hero-logos mb-6"
                  onAnimationEnd={event => {
                    if (event.animationName === 'ap-hero-glitch') event.currentTarget.classList.remove('glitching');
                  }}
                >
                <DockStack>
                  <DockReward harnessId="antigravity" />
                  <DockReward harnessId="codex" />
                  <DockReward harnessId="claude" />
                  <DockReward harnessId="deepseek" />
                  <DockReward harnessId="grok" />
                </DockStack>
                </div>

                <div key={homeKind} className={`${kindSwitched || modeSwitched ? 'hero-swap ' : ''}flex flex-col items-center`}>
                  <h2 className="hero-heading text-[27px] text-zinc-950"><span className="brand-display">
                    {/* Entering code mode the title decodes into place; going back it simply fades in */}
                    {homeKind === 'code' && kindSwitched ? <ScrambleText text={t('home.code.heading')} /> : t(`${homeText}.heading`)}
                    {homeKind === 'code' && <span aria-hidden="true" className="hero-caret" />}
                  </span></h2>
                  <p className="hero-subtitle text-[13.5px] text-zinc-500 max-w-[448px] mt-2.5 leading-[1.7]">
                    {t(`${homeText}.subtitle`)}
                  </p>
                </div>

                {/* Inline Start-Page Quick-Create Bar */}
                <form
                  onSubmit={handleQuickCreate}
                  // Without the discussion/code switch, the snowman on the composer needs the room it took
                  className={`w-full max-w-[500px] ${group ? 'mt-15' : 'mt-8'} flex flex-col items-center gap-3`}
                >
                  {!group && <div role="radiogroup" aria-label={t('home.mode.label')} className="segmented hero-segmented relative flex items-center p-0.5 rounded-xl">
                    {modePill && (
                      <span aria-hidden="true" className="hero-pill" style={{ width: modePill.width, transform: `translateX(${modePill.left}px)` }} />
                    )}
                    {([['discussion', MessagesSquare, 'home.mode.discussion'], ['code', CodeXml, 'home.mode.code']] as const).map(([kind, Icon, label]) => (
                      <button
                        key={kind}
                        type="button"
                        role="radio"
                        aria-checked={newKind === kind}
                        ref={element => { modeTabs.current[kind] = element; }}
                        onClick={() => chooseKind(kind)}
                        className="hero-tab relative z-10 inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-[9px] text-[12px] font-medium cursor-pointer"
                      >
                        <Icon className={`w-3.5 h-3.5 ${newKind === kind && kind === 'code' ? 'hero-code-icon' : ''}`} />
                        {t(label)}
                      </button>
                    ))}
                  </div>}
                  <div data-tour="home-composer" className="composer-dock hero-composer relative w-full rounded-2xl p-1.5 pl-4 flex items-center gap-2">
                    <input
                      ref={titleInputRef}
                      type="text"
                      value={newTitle}
                      onChange={(e) => setNewTitle(e.target.value)}
                      placeholder={t(`${homeText}.titlePlaceholder`)}
                      className="hero-input flex-1 bg-transparent py-2 text-[13.5px] text-zinc-900 placeholder:text-zinc-400 focus:outline-none"
                    />
                    <button
                      type="submit"
                      disabled={creating}
                      className="btn-primary hero-submit relative isolate inline-flex items-center gap-1.5 px-[15px] py-[7px] rounded-xl text-xs font-medium shrink-0 cursor-pointer"
                    >
                      <span>{creating ? t('home.creating') : t(`${homeText}.enter`)}</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                    <WinterScene />
                  </div>
                  {group && (
                    <button type="button" onClick={() => { useParliamentStore.getState().openDemo(); useTourStore.getState().begin('send'); }}
                      className="mt-1 rounded-lg px-2.5 py-1 text-[12px] text-zinc-500 underline-offset-4 hover:text-zinc-900 hover:underline cursor-pointer">
                      {t('tour.replay')}
                    </button>
                  )}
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
