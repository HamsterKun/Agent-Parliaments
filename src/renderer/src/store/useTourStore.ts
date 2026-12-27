import { create } from 'zustand';

/**
 * The guided first visit to group chats: find the switch (switch, menu, home), then take part in a practice group
 * (send, watch, mention, reply) and decide what to do next (done).
 */
export type TourStep = 'switch' | 'menu' | 'home' | 'send' | 'watch' | 'mention' | 'reply' | 'done';

/** Set when the tour starts by itself after an update: it only ever does that once */
const TOUR_KEY = 'ap.tour.groupChats';

interface TourState {
  step: TourStep | null;
  /** Text the tour puts into the practice group's composer */
  draft: { text: string } | null;
  begin: (from?: TourStep) => void;
  go: (step: TourStep) => void;
  fill: (text: string) => void;
  end: () => void;
}

export const useTourStore = create<TourState>(set => ({
  step: null,
  draft: null,
  begin: (from = 'switch') => set({ step: from, draft: null }),
  go: step => set({ step }),
  fill: text => set({ draft: { text } }),
  end: () => set({ step: null, draft: null }),
}));

/** After an update: starts the tour if this user has not had it yet, and says whether it did */
export function tourAfterUpdate(): boolean {
  if (localStorage.getItem(TOUR_KEY)) return false;
  localStorage.setItem(TOUR_KEY, 'shown');
  useTourStore.getState().begin();
  return true;
}
