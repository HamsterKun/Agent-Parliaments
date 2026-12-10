import type { ToolActivity } from './types';

export type ToolRunState = 'running' | 'done' | 'failed' | 'unknown';

export interface ToolRun {
  id: string;
  kind: ToolActivity['kind'];
  /** What the tool was called with, or the tool's name when that is all the harness reported */
  label: string;
  state: ToolRunState;
}

const RUNNING = new Set(['tool_call', 'tool_use', 'call', 'started', 'start', 'active', 'running', 'in_progress', 'pending', 'queued']);
const DONE = new Set(['completed', 'complete', 'done', 'success', 'succeeded', 'ok', 'tool_result', 'result', 'finished']);
const FAILED = new Set(['failed', 'failure', 'error', 'errored', 'cancelled', 'canceled', 'aborted', 'interrupted', 'rejected']);
/** Harnesses fall back to this when an event carries no tool name */
const GENERIC = new Set(['tool', 'tools']);

export const isGenericToolLabel = (label: string): boolean => GENERIC.has(label.trim().toLowerCase());

function split(text: string): { label: string; state: ToolRunState } {
  const match = /^(.*?)\s*\(([^()]+)\)\s*$/.exec(text.trim());
  const status = match?.[2].trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (!match || !status) return { label: text.trim(), state: 'unknown' };
  const state: ToolRunState = RUNNING.has(status) ? 'running' : DONE.has(status) ? 'done' : FAILED.has(status) ? 'failed' : 'unknown';
  // An unrecognised suffix is part of the label, e.g. "search (site:example.com)"
  return state === 'unknown' ? { label: text.trim(), state } : { label: match[1].trim() || text.trim(), state };
}

/**
 * Harnesses stream a tool's start and end as separate events ("search_web (ACTIVE)" then "search_web (DONE)",
 * or a nameless "Tool (tool_call)" then "Tool (completed)"). Fold each pair into one run with its latest state.
 */
export function groupToolEvents(events: ToolActivity[]): ToolRun[] {
  const runs: ToolRun[] = [];
  for (const event of events) {
    const { label, state } = split(event.text);
    if (state === 'done' || state === 'failed') {
      const generic = isGenericToolLabel(label);
      let open: ToolRun | undefined;
      for (let index = runs.length - 1; index >= 0 && !open; index--) {
        const run = runs[index];
        if (run.state === 'running' && (run.label === label || (generic && isGenericToolLabel(run.label)))) open = run;
      }
      if (open) {
        open.state = state;
        continue;
      }
    }
    runs.push({ id: event.id, kind: event.kind, label, state });
  }
  return runs;
}
