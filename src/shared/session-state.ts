import type { ParliamentPhase, ParliamentSession } from './types';

/** Phases in which agents are working: quitting or restarting the app interrupts them */
export const RUNNING_PHASES: readonly ParliamentPhase[] = [
  'briefing',
  'blind_draft',
  'critique_refine',
  'consensus_gate',
  'finalizing',
  'direct_reply',
  'group_chat',
];

export function isSessionRunning(session: Pick<ParliamentSession, 'phase'>): boolean {
  return RUNNING_PHASES.includes(session.phase);
}
