import { create } from 'zustand';
import { DEFAULT_UI_LOCALE, startupLocale, availableLocales, registerLocalePack, t, type LocaleMeta } from '@shared/i18n';
import { builtInWorkflowPresets, DEFAULT_WORKFLOW_ID, type HumanGateDecision, type SaveWorkflowInput, type WorkflowPreset } from '@shared/workflow';
import type {
  ChatAttachment,
  CustomApiConfig,
  CreateParliamentInput,
  TextReference,
  DispatchPromptInput,
  HarnessId,
  HarnessStatus,
  ParliamentSession,
  ParliamentStreamEvent,
  UpdateParliamentInput,
} from '@shared/types';
import { applyLocale, persistLocale, storedLocale } from '../i18n';
import { applyDeltaBatch, DeltaBatcher } from '@shared/stream-batch';
import type { HarnessAuthIssue } from '@shared/harness-install';
import type { SessionLaunchReply } from '@shared/ipc';
import type { EngineQuota } from '@shared/quota';
import { castDemo, DEMO_SESSION_ID, demoFor, GroupDemo, isDemo, setDemo } from '../demo/group-demo';

// Module-level singleton guard prevents duplicate IPC listeners under React StrictMode or Vite HMR
let activeStreamUnsubscribe: (() => void) | null = null;
let pendingHarnessRequests = 0;

/**
 * Streamed text is applied at most once per frame. While the window is hidden or minimized there are no frames,
 * so a slower timer keeps the conversation current without re-rendering it for every token in the background.
 */
const deltaBatcher = new DeltaBatcher();
let deltaFrame: number | null = null;
let deltaTimer: ReturnType<typeof setTimeout> | null = null;
const VISIBLE_FLUSH_FALLBACK_MS = 120;
const HIDDEN_FLUSH_MS = 1_000;

/** Built-in presets are generated in the UI language; user presets keep the names they were saved with. */
function localizeWorkflows(workflows: WorkflowPreset[]): WorkflowPreset[] {
  return [...builtInWorkflowPresets(), ...workflows.filter(workflow => !workflow.isBuiltIn)];
}

/** The app's two halves, each with its own home page and list of sessions */
export type AppMode = 'parliament' | 'group';
const MODE_KEY = 'ap.mode';

export const modeOf = (session: Pick<ParliamentSession, 'kind'>): AppMode => session.kind === 'group' ? 'group' : 'parliament';

function rememberMode(mode: AppMode): AppMode {
  localStorage.setItem(MODE_KEY, mode);
  return mode;
}

/** Engines have one account each; a custom API seat's quota belongs to its key */
export function quotaKey(id: HarnessId, api?: CustomApiConfig): string {
  return id === 'custom-api' ? JSON.stringify([id, api?.baseUrl.trim(), api?.apiKey.trim()]) : id;
}

interface ParliamentUIState {
  mode: AppMode;
  /** What is left per engine or API key (see `quotaKey`), for those that tell */
  quotas: Record<string, EngineQuota>;
  locale: string;
  locales: LocaleMeta[];
  harnesses: HarnessStatus[];
  harnessesLoading: boolean;
  sessions: ParliamentSession[];
  activeSessionId: string | null;
  activeView: 'home' | 'session' | 'workflow-editor';
  workflows: WorkflowPreset[];
  editingWorkflowId: string | null;
  createModalOpen: boolean;
  harnessDrawerOpen: boolean;
  errorBanner: string | null;
  authIssues: HarnessAuthIssue[] | null;

  initI18n: () => Promise<void>;
  setMode: (mode: AppMode) => void;
  loadQuota: (id: HarnessId, api?: CustomApiConfig, fresh?: boolean) => Promise<void>;
  setLocale: (locale: string) => void;
  subscribeStream: () => () => void;
  loadInitialData: () => Promise<void>;
  refreshHarnesses: (harnessId?: HarnessId) => Promise<void>;
  applyHarnessStatuses: (statuses: HarnessStatus[]) => void;
  selectSession: (sessionId: string) => Promise<void>;
  openHome: () => void;
  /** Opens the practice group (see demo/group-demo.ts), from the start */
  openDemo: () => void;
  closeDemo: () => void;
  openWorkflowEditor: (presetId?: string) => void;
  loadWorkflows: () => Promise<void>;
  saveWorkflow: (preset: SaveWorkflowInput) => Promise<WorkflowPreset>;
  duplicateWorkflow: (id: string, newName?: string) => Promise<WorkflowPreset>;
  deleteWorkflow: (id: string) => Promise<void>;
  resolveHumanGate: (sessionId: string, decision: HumanGateDecision, feedback?: string, references?: TextReference[]) => Promise<void>;
  createSession: (input: CreateParliamentInput) => Promise<ParliamentSession>;
  updateSession: (sessionId: string, patch: UpdateParliamentInput) => Promise<ParliamentSession>;
  dispatchPrompt: (sessionId: string, input: DispatchPromptInput) => Promise<ParliamentSession>;
  startSession: (sessionId: string) => Promise<void>;
  pauseSession: (sessionId: string) => Promise<void>;
  resumeSession: (sessionId: string) => Promise<void>;
  stopSession: (sessionId: string, reason?: string) => Promise<void>;
  interjectSession: (
    sessionId: string,
    message: string,
    attachments?: ChatAttachment[],
  ) => Promise<void>;
  forceFinalizeSession: (sessionId: string) => Promise<void>;
  deleteSession: (sessionId: string) => Promise<void>;
  setCreateModalOpen: (open: boolean) => void;
  setHarnessDrawerOpen: (open: boolean) => void;
  setError: (msg: string | null) => void;
  dismissAuthIssues: () => void;
  applyStreamEvent: (event: ParliamentStreamEvent) => void;
}

function upsertSession(
  sessions: ParliamentSession[],
  updated: ParliamentSession,
): ParliamentSession[] {
  const idx = sessions.findIndex((s) => s.id === updated.id);
  const next =
    idx >= 0
      ? sessions.map((s) => (s.id === updated.id ? updated : s))
      : [updated, ...sessions];
  return next.sort((a, b) => b.updatedAt - a.updatedAt);
}

function updateSessionById(
  sessions: ParliamentSession[],
  sessionId: string,
  updater: (session: ParliamentSession) => ParliamentSession,
): ParliamentSession[] {
  return sessions.map((s) => (s.id === sessionId ? updater(s) : s));
}

// Live events may arrive before the IPC reply. Keep the session already advanced by those events.
function applySessionReply(state: ParliamentUIState, previous: ParliamentSession | undefined, update: ParliamentSession) {
  const current = state.sessions.find(session => session.id === update.id);
  return current === previous ? { sessions: upsertSession(state.sessions, update) } : state;
}

function upsertWorkflow(workflows: WorkflowPreset[], preset: WorkflowPreset): WorkflowPreset[] {
  return [
    ...workflows.filter(workflow => workflow.isBuiltIn),
    preset,
    ...workflows.filter(workflow => !workflow.isBuiltIn && workflow.id !== preset.id),
  ];
}

class LaunchBlocked extends Error {
  constructor(readonly issues: HarnessAuthIssue[]) {
    super(t('authCheck.description'));
  }
}

function launchedSession(reply: SessionLaunchReply): ParliamentSession {
  if ('authIssues' in reply) throw new LaunchBlocked(reply.authIssues);
  return reply;
}

function launchErrorState(error: unknown): Pick<ParliamentUIState, 'authIssues' | 'errorBanner'> {
  return error instanceof LaunchBlocked
    ? { authIssues: error.issues, errorBanner: null }
    : { authIssues: null, errorBanner: error instanceof Error ? error.message : String(error) };
}

export const useParliamentStore = create<ParliamentUIState>((set, get) => ({
  mode: localStorage.getItem(MODE_KEY) === 'group' ? 'group' : 'parliament',
  quotas: {},
  // Set before the first render (see main.tsx), so the UI never flashes in another language
  locale: DEFAULT_UI_LOCALE,
  locales: availableLocales(),
  harnesses: [],
  harnessesLoading: false,
  sessions: [],
  activeSessionId: null,
  activeView: 'home',
  workflows: builtInWorkflowPresets(),
  editingWorkflowId: null,
  createModalOpen: false,
  harnessDrawerOpen: false,
  errorBanner: null,
  authIssues: null,

  initI18n: async () => {
    const saved = storedLocale();
    let requested: string;
    try {
      const init = await window.parliaments.i18nInit(saved);
      init.externalPacks.forEach(pack => registerLocalePack(pack));
      requested = init.locale;
    } catch {
      // An IPC failure must not overwrite a preference for an external language pack.
      requested = startupLocale(saved, () => navigator.languages);
    }
    const locale = applyLocale(requested);
    if (!saved) persistLocale(locale);
    set(state => ({ locale, locales: availableLocales(), workflows: localizeWorkflows(state.workflows) }));
  },

  loadQuota: async (id, api, fresh) => {
    const key = quotaKey(id, api);
    const quota = await window.parliaments.harnessQuota(id, api, fresh).catch(() => null);
    set(state => {
      if (quota) return state.quotas[key]?.checkedAt === quota.checkedAt ? state : { quotas: { ...state.quotas, [key]: quota } };
      if (!(key in state.quotas)) return state;
      const { [key]: _gone, ...quotas } = state.quotas;
      return { quotas };
    });
  },

  setMode: (mode) => {
    if (mode === get().mode) return;
    set({ mode: rememberMode(mode), activeView: 'home', activeSessionId: null, errorBanner: null });
  },

  setLocale: (requested) => {
    const locale = applyLocale(requested);
    persistLocale(locale);
    set(state => ({ locale, workflows: localizeWorkflows(state.workflows) }));
    // Main-process text (errors, engine descriptions) follows; re-probe so engine descriptions switch too
    void window.parliaments.setLocale(locale).then(() => get().refreshHarnesses(), () => undefined);
  },

  subscribeStream: () => {
    if (activeStreamUnsubscribe) {
      activeStreamUnsubscribe();
      activeStreamUnsubscribe = null;
    }
    const flushDeltas = () => {
      if (deltaFrame !== null) cancelAnimationFrame(deltaFrame);
      if (deltaTimer !== null) clearTimeout(deltaTimer);
      deltaFrame = null;
      deltaTimer = null;
      if (!deltaBatcher.size) return;
      const entries = deltaBatcher.take();
      set(state => ({ sessions: applyDeltaBatch(state.sessions, entries) }));
    };
    const scheduleFlush = () => {
      if (deltaTimer !== null) return;
      const hidden = document.visibilityState === 'hidden';
      deltaTimer = setTimeout(flushDeltas, hidden ? HIDDEN_FLUSH_MS : VISIBLE_FLUSH_FALLBACK_MS);
      if (!hidden) deltaFrame = requestAnimationFrame(flushDeltas);
    };
    const onVisibility = () => {
      // Coming back from the background: show everything that streamed meanwhile in one update.
      if (document.visibilityState === 'visible') flushDeltas();
    };
    document.addEventListener('visibilitychange', onVisibility);
    const stop = window.parliaments.onEvent((event) => {
      if (deltaBatcher.add(event)) {
        scheduleFlush();
        return;
      }
      // Anything else (a message completing, a phase change) lands after the text that preceded it.
      flushDeltas();
      get().applyStreamEvent(event);
    });
    const unsub = () => {
      stop();
      document.removeEventListener('visibilitychange', onVisibility);
      flushDeltas();
    };
    activeStreamUnsubscribe = unsub;
    return () => {
      if (activeStreamUnsubscribe === unsub) {
        activeStreamUnsubscribe = null;
      }
      unsub();
    };
  },

  applyHarnessStatuses: (statuses) => set(state => {
    const previous = new Map(state.harnesses.map(status => [status.id, status]));
    const updated = statuses.map(status => {
      const existing = previous.get(status.id);
      previous.delete(status.id);
      return existing && existing.checkedAt > status.checkedAt ? existing : status;
    });
    return { harnesses: [...updated, ...previous.values()] };
  }),

  loadInitialData: async () => {
    set({ errorBanner: null });
    const harnesses = trackHarnessRequest(() => window.parliaments.listHarnesses());
    const previousSessions = get().sessions;
    try {
      await Promise.all([
        harnesses,
        window.parliaments.listSessions().then(sessions => set(state => {
          const activeIds = new Set(state.sessions.map(session => session.id));
          const deleted = new Set(previousSessions.filter(session => !activeIds.has(session.id)).map(session => session.id));
          const live = state.sessions.filter(session => !previousSessions.includes(session));
          const snapshot = sessions.filter(session => !deleted.has(session.id));
          return { sessions: live.reduce(upsertSession, snapshot) };
        })),
        get().loadWorkflows(),
      ]);
    } catch (err) {
      set({ errorBanner: err instanceof Error ? err.message : String(err) });
    }
  },

  refreshHarnesses: async (harnessId) => {
    set({ errorBanner: null });
    try {
      await trackHarnessRequest(() => window.parliaments.refreshHarnesses(harnessId));
    } catch (err) {
      set({ errorBanner: err instanceof Error ? err.message : String(err) });
    }
  },

  selectSession: async (sessionId) => {
    const previous = get().sessions.find(session => session.id === sessionId);
    // The tray opens sessions of either half
    const mode = previous ? rememberMode(modeOf(previous)) : get().mode;
    set({ activeView: 'session', activeSessionId: sessionId, mode, errorBanner: null });
    if (isDemo(sessionId)) return;
    try {
      const latest = await window.parliaments.getSession(sessionId);
      if (latest) set(state => applySessionReply(state, previous, latest));
    } catch {
      // keep cached copy
    }
  },

  openDemo: () => {
    get().closeDemo();
    const demo = new GroupDemo(event => get().applyStreamEvent(event), castDemo(get().harnesses));
    setDemo(demo);
    set(state => ({
      sessions: upsertSession(state.sessions, demo.snapshot()), mode: rememberMode('group'),
      activeView: 'session', activeSessionId: DEMO_SESSION_ID, errorBanner: null,
    }));
  },

  closeDemo: () => {
    demoFor(DEMO_SESSION_ID)?.stop();
    setDemo(undefined);
    set(state => ({
      sessions: state.sessions.filter(session => !isDemo(session.id)),
      ...(isDemo(state.activeSessionId) ? { activeView: 'home' as const, activeSessionId: null } : {}),
    }));
  },

  openHome: () => {
    set({ activeView: 'home', activeSessionId: null, errorBanner: null });
  },

  openWorkflowEditor: (presetId) => {
    set({ activeView: 'workflow-editor', editingWorkflowId: presetId ?? get().workflows[0]?.id ?? DEFAULT_WORKFLOW_ID, errorBanner: null });
  },

  loadWorkflows: async () => {
    try {
      set({ workflows: localizeWorkflows(await window.parliaments.listWorkflows()) });
    } catch (err) {
      set({ errorBanner: err instanceof Error ? err.message : String(err) });
    }
  },

  saveWorkflow: async (input) => {
    const preset = await window.parliaments.saveWorkflow(input);
    set(state => ({ workflows: upsertWorkflow(state.workflows, preset) }));
    return preset;
  },

  duplicateWorkflow: async (id, newName) => {
    const preset = await window.parliaments.duplicateWorkflow(id, newName);
    set(state => ({ workflows: upsertWorkflow(state.workflows, preset) }));
    return preset;
  },

  deleteWorkflow: async (id) => {
    await window.parliaments.deleteWorkflow(id);
    set(state => ({ workflows: state.workflows.filter(workflow => workflow.id !== id) }));
  },

  resolveHumanGate: async (sessionId, decision, feedback, references) => {
    const previous = get().sessions.find(session => session.id === sessionId);
    set({ errorBanner: null });
    try {
      const session = await window.parliaments.resolveHumanGate(sessionId, decision, feedback, references);
      set(state => applySessionReply(state, previous, session));
    } catch (err) {
      set({ errorBanner: err instanceof Error ? err.message : String(err) });
      throw err;
    }
  },

  createSession: async (input) => {
    set({ errorBanner: null });
    try {
      const session = launchedSession(await window.parliaments.createSession(input));
      set((state) => ({
        sessions: state.sessions.some(current => current.id === session.id) ? state.sessions : upsertSession(state.sessions, session),
        activeSessionId: session.id,
        activeView: 'session',
        createModalOpen: false,
      }));
      return session;
    } catch (error) {
      set(launchErrorState(error));
      throw error;
    }
  },

  updateSession: async (sessionId, patch) => {
    const demo = demoFor(sessionId);
    if (demo) return demo.update(patch);
    const previous = get().sessions.find(session => session.id === sessionId);
    set({ errorBanner: null });
    try {
      const session = await window.parliaments.updateSession(sessionId, patch);
      set(state => applySessionReply(state, previous, session));
      return session;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      set({ errorBanner: msg });
      throw err;
    }
  },

  dispatchPrompt: async (sessionId, input) => {
    const demo = demoFor(sessionId);
    if (demo) return demo.say(input);
    const previous = get().sessions.find(session => session.id === sessionId);
    set({ errorBanner: null });
    try {
      const session = launchedSession(await window.parliaments.dispatchPrompt(sessionId, input));
      set(state => applySessionReply(state, previous, session));
      return session;
    } catch (err) {
      set(launchErrorState(err));
      throw err;
    }
  },

  startSession: async (sessionId) => {
    const previous = get().sessions.find(session => session.id === sessionId);
    try {
      const session = launchedSession(await window.parliaments.startSession(sessionId));
      set(state => applySessionReply(state, previous, session));
    } catch (err) {
      set(launchErrorState(err));
    }
  },

  pauseSession: async (sessionId) => {
    if (isDemo(sessionId)) return void demoFor(sessionId)?.pause();
    const previous = get().sessions.find(session => session.id === sessionId);
    try {
      const session = await window.parliaments.pauseSession(sessionId);
      set(state => applySessionReply(state, previous, session));
    } catch (err) {
      set({ errorBanner: err instanceof Error ? err.message : String(err) });
    }
  },

  resumeSession: async (sessionId) => {
    if (isDemo(sessionId)) return void demoFor(sessionId)?.resume();
    const previous = get().sessions.find(session => session.id === sessionId);
    try {
      const session = launchedSession(await window.parliaments.resumeSession(sessionId));
      set(state => applySessionReply(state, previous, session));
    } catch (err) {
      set(launchErrorState(err));
    }
  },

  stopSession: async (sessionId, reason) => {
    if (isDemo(sessionId)) return void demoFor(sessionId)?.stop();
    const previous = get().sessions.find(session => session.id === sessionId);
    try {
      const session = await window.parliaments.stopSession(sessionId, reason);
      set(state => applySessionReply(state, previous, session));
    } catch (err) {
      set({ errorBanner: err instanceof Error ? err.message : String(err) });
    }
  },

  interjectSession: async (sessionId, message, attachments) => {
    const previous = get().sessions.find(session => session.id === sessionId);
    try {
      const session = launchedSession(await window.parliaments.interjectSession(sessionId, message, attachments));
      set(state => applySessionReply(state, previous, session));
    } catch (err) {
      set(launchErrorState(err));
    }
  },

  forceFinalizeSession: async (sessionId) => {
    const previous = get().sessions.find(session => session.id === sessionId);
    try {
      const session = await window.parliaments.forceFinalizeSession(sessionId);
      set(state => applySessionReply(state, previous, session));
    } catch (err) {
      set({ errorBanner: err instanceof Error ? err.message : String(err) });
    }
  },

  deleteSession: async (sessionId) => {
    if (isDemo(sessionId)) return get().closeDemo();
    try {
      await window.parliaments.deleteSession(sessionId);
      set((state) => {
        const remaining = state.sessions.filter((s) => s.id !== sessionId);
        const next = remaining.find((s) => modeOf(s) === state.mode);
        return {
          sessions: remaining,
          activeView: state.activeView === 'session' && state.activeSessionId === sessionId && !next
            ? 'home' : state.activeView,
          activeSessionId:
            state.activeSessionId === sessionId ? (next?.id ?? null) : state.activeSessionId,
        };
      });
    } catch (err) {
      set({ errorBanner: err instanceof Error ? err.message : String(err) });
    }
  },

  setCreateModalOpen: (open) => set({ createModalOpen: open }),
  setHarnessDrawerOpen: (open) => set({ harnessDrawerOpen: open }),
  setError: (msg) => set({ errorBanner: msg }),
  dismissAuthIssues: () => set({ authIssues: null }),

  applyStreamEvent: (event) => {
    set((state) => {
      switch (event.type) {
        case 'session_updated':
          return { sessions: upsertSession(state.sessions, event.session) };

        case 'message_started':
          return {
            sessions: updateSessionById(state.sessions, event.sessionId, (s) => {
              const exists = s.messages.some((m) => m.id === event.message.id);
              return {
                ...s,
                updatedAt: Date.now(),
                messages: exists
                  ? s.messages.map((m) => (m.id === event.message.id ? event.message : m))
                  : [...s.messages, event.message],
              };
            }),
          };

        case 'message_delta':
          return {
            sessions: updateSessionById(state.sessions, event.sessionId, (s) => ({
              ...s,
              messages: s.messages.map((m) =>
                m.id === event.messageId
                  ? { ...m, content: m.content + event.delta, streaming: true }
                  : m,
              ),
            })),
          };

        case 'thinking_delta':
          return {
            sessions: updateSessionById(state.sessions, event.sessionId, (s) => ({
              ...s,
              messages: s.messages.map((m) =>
                m.id === event.messageId
                  ? { ...m, thinking: m.thinking + event.delta, streaming: true }
                  : m,
              ),
            })),
          };

        case 'tool_activity':
          return {
            sessions: updateSessionById(state.sessions, event.sessionId, (s) => ({
              ...s,
              messages: s.messages.map((m) =>
                m.id === event.messageId
                  ? { ...m, toolEvents: [...m.toolEvents, event.activity] }
                  : m,
              ),
            })),
          };

        case 'message_completed':
          return {
            sessions: updateSessionById(state.sessions, event.sessionId, (s) => ({
              ...s,
              updatedAt: Date.now(),
              messages: s.messages.map((m) =>
                m.id === event.message.id ? event.message : m,
              ),
            })),
          };

        case 'phase_changed':
          return {
            sessions: updateSessionById(state.sessions, event.sessionId, (s) => ({
              ...s,
              phase: event.phase,
              currentRound: event.round,
              currentNodeId: event.nodeId,
              currentNodeLabel: event.nodeLabel,
              updatedAt: Date.now(),
            })),
          };

        case 'deliverable_updated':
          return {
            sessions: updateSessionById(state.sessions, event.sessionId, (s) => ({
              ...s,
              deliverable: event.deliverable,
              deliverableHistory: [
                ...s.deliverableHistory.filter((d) => d.version !== event.deliverable.version),
                event.deliverable,
              ],
              updatedAt: Date.now(),
            })),
          };

        case 'vote_recorded':
          return {
            sessions: updateSessionById(state.sessions, event.sessionId, (s) => ({
              ...s,
              votes: {
                ...s.votes,
                [event.vote.memberId]: event.vote,
              },
              updatedAt: Date.now(),
            })),
          };

        case 'session_completed':
          return {
            sessions: updateSessionById(state.sessions, event.sessionId, (s) => ({
              ...s,
              phase: 'completed',
              finalSummary: event.summary,
              stopReason: event.stopReason,
              completedAt: Date.now(),
              updatedAt: Date.now(),
            })),
          };

        case 'session_error':
          return {
            sessions: updateSessionById(state.sessions, event.sessionId, (s) => ({
              ...s,
              phase: 'error',
              error: event.error,
              updatedAt: Date.now(),
            })),
          };

        default:
          return state;
      }
    });
  },
}));

async function trackHarnessRequest(request: () => Promise<HarnessStatus[]>): Promise<void> {
  pendingHarnessRequests += 1;
  useParliamentStore.setState({ harnessesLoading: true });
  try {
    useParliamentStore.getState().applyHarnessStatuses(await request());
  } finally {
    pendingHarnessRequests -= 1;
    useParliamentStore.setState({ harnessesLoading: pendingHarnessRequests > 0 });
  }
}

/**
 * Returns the translate function and re-renders the caller when the UI language changes.
 * Components that render translated text should use this rather than importing `t` directly.
 */
export function useT(): typeof t {
  useParliamentStore(state => state.locale);
  return t;
}
