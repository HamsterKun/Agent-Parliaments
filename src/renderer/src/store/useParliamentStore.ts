import { create } from 'zustand';
import type {
  ChatAttachment,
  CreateParliamentInput,
  DispatchPromptInput,
  HarnessId,
  HarnessStatus,
  ParliamentSession,
  ParliamentStreamEvent,
  UpdateParliamentInput,
} from '@shared/types';

// Module-level singleton guard prevents duplicate IPC listeners under React StrictMode or Vite HMR
let activeStreamUnsubscribe: (() => void) | null = null;

interface ParliamentUIState {
  harnesses: HarnessStatus[];
  harnessesLoading: boolean;
  sessions: ParliamentSession[];
  activeSessionId: string | null;
  createModalOpen: boolean;
  harnessDrawerOpen: boolean;
  errorBanner: string | null;

  subscribeStream: () => () => void;
  loadInitialData: () => Promise<void>;
  refreshHarnesses: (harnessId?: HarnessId) => Promise<void>;
  selectSession: (sessionId: string) => Promise<void>;
  openHome: () => void;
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

export const useParliamentStore = create<ParliamentUIState>((set, get) => ({
  harnesses: [],
  harnessesLoading: false,
  sessions: [],
  activeSessionId: null,
  createModalOpen: false,
  harnessDrawerOpen: false,
  errorBanner: null,

  subscribeStream: () => {
    if (activeStreamUnsubscribe) {
      activeStreamUnsubscribe();
      activeStreamUnsubscribe = null;
    }
    const unsub = window.parliaments.onEvent((event) => {
      get().applyStreamEvent(event);
    });
    activeStreamUnsubscribe = unsub;
    return () => {
      if (activeStreamUnsubscribe === unsub) {
        activeStreamUnsubscribe = null;
      }
      unsub();
    };
  },

  loadInitialData: async () => {
    set({ harnessesLoading: true, errorBanner: null });
    try {
      const [harnesses, sessions] = await Promise.all([
        window.parliaments.listHarnesses(),
        window.parliaments.listSessions(),
      ]);
      set((state) => ({
        harnesses,
        sessions,
        activeSessionId:
          state.activeSessionId && sessions.some((s) => s.id === state.activeSessionId)
            ? state.activeSessionId
            : null,
        harnessesLoading: false,
      }));
    } catch (err) {
      set({
        harnessesLoading: false,
        errorBanner: err instanceof Error ? err.message : String(err),
      });
    }
  },

  refreshHarnesses: async (harnessId) => {
    set({ harnessesLoading: true, errorBanner: null });
    try {
      const harnesses = await window.parliaments.refreshHarnesses(harnessId);
      set({ harnesses, harnessesLoading: false });
    } catch (err) {
      set({
        harnessesLoading: false,
        errorBanner: err instanceof Error ? err.message : String(err),
      });
    }
  },

  selectSession: async (sessionId) => {
    set({ activeSessionId: sessionId, errorBanner: null });
    try {
      const latest = await window.parliaments.getSession(sessionId);
      if (latest) {
        set((state) => ({ sessions: upsertSession(state.sessions, latest) }));
      }
    } catch {
      // keep cached copy
    }
  },

  openHome: () => {
    set({ activeSessionId: null, errorBanner: null });
  },

  createSession: async (input) => {
    set({ errorBanner: null });
    const session = await window.parliaments.createSession(input);
    set((state) => ({
      sessions: upsertSession(state.sessions, session),
      activeSessionId: session.id,
      createModalOpen: false,
    }));
    return session;
  },

  updateSession: async (sessionId, patch) => {
    set({ errorBanner: null });
    try {
      const session = await window.parliaments.updateSession(sessionId, patch);
      set((state) => ({ sessions: upsertSession(state.sessions, session) }));
      return session;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      set({ errorBanner: msg });
      throw err;
    }
  },

  dispatchPrompt: async (sessionId, input) => {
    set({ errorBanner: null });
    try {
      const session = await window.parliaments.dispatchPrompt(sessionId, input);
      set((state) => ({ sessions: upsertSession(state.sessions, session) }));
      return session;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      set({ errorBanner: msg });
      throw err;
    }
  },

  startSession: async (sessionId) => {
    try {
      const session = await window.parliaments.startSession(sessionId);
      set((state) => ({ sessions: upsertSession(state.sessions, session) }));
    } catch (err) {
      set({ errorBanner: err instanceof Error ? err.message : String(err) });
    }
  },

  pauseSession: async (sessionId) => {
    try {
      const session = await window.parliaments.pauseSession(sessionId);
      set((state) => ({ sessions: upsertSession(state.sessions, session) }));
    } catch (err) {
      set({ errorBanner: err instanceof Error ? err.message : String(err) });
    }
  },

  resumeSession: async (sessionId) => {
    try {
      const session = await window.parliaments.resumeSession(sessionId);
      set((state) => ({ sessions: upsertSession(state.sessions, session) }));
    } catch (err) {
      set({ errorBanner: err instanceof Error ? err.message : String(err) });
    }
  },

  stopSession: async (sessionId, reason) => {
    try {
      const session = await window.parliaments.stopSession(sessionId, reason);
      set((state) => ({ sessions: upsertSession(state.sessions, session) }));
    } catch (err) {
      set({ errorBanner: err instanceof Error ? err.message : String(err) });
    }
  },

  interjectSession: async (sessionId, message, attachments) => {
    try {
      const session = await window.parliaments.interjectSession(sessionId, message, attachments);
      set((state) => ({ sessions: upsertSession(state.sessions, session) }));
    } catch (err) {
      set({ errorBanner: err instanceof Error ? err.message : String(err) });
    }
  },

  forceFinalizeSession: async (sessionId) => {
    try {
      const session = await window.parliaments.forceFinalizeSession(sessionId);
      set((state) => ({ sessions: upsertSession(state.sessions, session) }));
    } catch (err) {
      set({ errorBanner: err instanceof Error ? err.message : String(err) });
    }
  },

  deleteSession: async (sessionId) => {
    try {
      await window.parliaments.deleteSession(sessionId);
      set((state) => {
        const remaining = state.sessions.filter((s) => s.id !== sessionId);
        return {
          sessions: remaining,
          activeSessionId:
            state.activeSessionId === sessionId ? (remaining[0]?.id ?? null) : state.activeSessionId,
        };
      });
    } catch (err) {
      set({ errorBanner: err instanceof Error ? err.message : String(err) });
    }
  },

  setCreateModalOpen: (open) => set({ createModalOpen: open }),
  setHarnessDrawerOpen: (open) => set({ harnessDrawerOpen: open }),
  setError: (msg) => set({ errorBanner: msg }),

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
