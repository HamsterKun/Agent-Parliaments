import type { EffortLevel, HarnessId, HarnessStatus, ParliamentPhase, ParliamentSession } from '@shared/types';
import { t } from '@shared/i18n';

export interface HarnessVisual {
  label: string;
  code: string;
  dot: string;
  pill: string;
}

export const HARNESS_VISUAL: Record<HarnessId, HarnessVisual> = {
  antigravity: {
    label: 'Antigravity',
    code: 'AGY',
    dot: 'bg-blue-500',
    pill: 'bg-blue-50 text-blue-700 border-blue-200/80',
  },
  codex: {
    label: 'Codex',
    code: 'CDX',
    dot: 'bg-emerald-500',
    pill: 'bg-zinc-100 text-zinc-800 border-zinc-200/90',
  },
  claude: {
    label: 'Claude Code',
    code: 'CLD',
    dot: 'bg-[#D97757]',
    pill: 'bg-[#FDF4F0] text-[#B85838] border-[#F0D5C8] dark:bg-[color-mix(in_oklab,#D97757_13%,#1d1e23)] dark:border-[color-mix(in_oklab,#D97757_30%,#1d1e23)] dark:text-[#F0A88C]',
  },
  deepseek: {
    label: 'DeepSeek',
    code: 'DSH',
    dot: 'bg-[#4D6BFE]',
    pill: 'bg-[#EEF3FF] text-[#3551D6] border-[#D3E0FF] dark:bg-[color-mix(in_oklab,#4D6BFE_13%,#1d1e23)] dark:border-[color-mix(in_oklab,#4D6BFE_30%,#1d1e23)] dark:text-[#9DB0FF]',
  },
  workbuddy: {
    label: 'WorkBuddy',
    code: 'WB',
    dot: 'bg-[#0EC7A8]',
    pill: 'bg-[#F0FDF9] text-[#059669] border-[#C6F3E5] dark:bg-[color-mix(in_oklab,#0EC7A8_13%,#1d1e23)] dark:border-[color-mix(in_oklab,#0EC7A8_30%,#1d1e23)] dark:text-[#5EE3C9]',
  },
  qoder: {
    get label() { return t('harness.qoder.name'); },
    code: 'QDR',
    dot: 'bg-[#16A34A]',
    pill: 'bg-[#F2FBF4] text-[#15803D] border-[#CBEBD3] dark:bg-[color-mix(in_oklab,#16A34A_13%,#1d1e23)] dark:border-[color-mix(in_oklab,#16A34A_30%,#1d1e23)] dark:text-[#6EE7A0]',
  },
  qodercn: {
    get label() { return t('harness.qodercn.name'); },
    code: 'QCN',
    dot: 'bg-[#EA580C]',
    pill: 'bg-[#FFF5EE] text-[#C2410C] border-[#FBD9C2] dark:bg-[color-mix(in_oklab,#EA580C_13%,#1d1e23)] dark:border-[color-mix(in_oklab,#EA580C_30%,#1d1e23)] dark:text-[#FDBA74]',
  },
  zcode: {
    label: 'ZCode',
    code: 'ZC',
    dot: 'bg-[#2F5BEA]',
    pill: 'bg-[#F3F6FF] text-[#2948C7] border-[#D5DEFF] dark:bg-[color-mix(in_oklab,#2F5BEA_13%,#1d1e23)] dark:border-[color-mix(in_oklab,#2F5BEA_30%,#1d1e23)] dark:text-[#9DB4FF]',
  },
  kimi: {
    label: 'Kimi Code', code: 'KIM', dot: 'bg-sky-500',
    pill: 'bg-sky-50 text-sky-700 border-sky-200/80',
  },
  qwen: {
    label: 'Qwen Code', code: 'QW', dot: 'bg-violet-500',
    pill: 'bg-violet-50 text-violet-700 border-violet-200/80',
  },
  grok: {
    label: 'Grok Build', code: 'GRK', dot: 'bg-zinc-900',
    pill: 'bg-zinc-100 text-zinc-900 border-zinc-300/80',
  },
  'custom-api': {
    get label() { return t('harness.customApi.name'); },
    code: 'API',
    dot: 'bg-teal-500',
    pill: 'bg-teal-50 text-teal-700 border-teal-200/80',
  },
};

export const AVAILABILITY_DOT: Record<HarnessStatus['availability'], string> = {
  ready: 'bg-emerald-500',
  missing: 'bg-amber-400',
  coming_soon: 'bg-zinc-300',
  error: 'bg-rose-500',
};

export const PHASE_VISUAL: Record<
  ParliamentPhase,
  { label: string; dot: string; text: string; pill: string; active: boolean }
> = {
  idle: {
    get label() { return t('phase.idle'); },
    dot: 'bg-zinc-400',
    text: 'text-zinc-600',
    pill: 'bg-zinc-100/80 border-zinc-200/75',
    active: false,
  },
  briefing: {
    get label() { return t('phase.briefing'); },
    dot: 'bg-blue-500 animate-pulse',
    text: 'text-blue-700',
    pill: 'bg-blue-50/80 border-blue-200/70',
    active: true,
  },
  blind_draft: {
    get label() { return t('phase.blind_draft'); },
    dot: 'bg-blue-500 animate-pulse',
    text: 'text-blue-700',
    pill: 'bg-blue-50/80 border-blue-200/70',
    active: true,
  },
  critique_refine: {
    get label() { return t('phase.critique_refine'); },
    dot: 'bg-amber-500 animate-pulse',
    text: 'text-amber-700',
    pill: 'bg-amber-50/80 border-amber-200/75',
    active: true,
  },
  consensus_gate: {
    get label() { return t('phase.consensus_gate'); },
    dot: 'bg-amber-500 animate-pulse',
    text: 'text-amber-700',
    pill: 'bg-amber-50/80 border-amber-200/75',
    active: true,
  },
  finalizing: {
    get label() { return t('phase.finalizing'); },
    dot: 'bg-emerald-500 live-dot',
    text: 'text-emerald-700',
    pill: 'bg-emerald-50/80 border-emerald-200/70',
    active: true,
  },
  direct_reply: {
    get label() { return t('phase.direct_reply'); },
    dot: 'bg-sky-500 live-dot',
    text: 'text-sky-700',
    pill: 'bg-sky-50/80 border-sky-200/70',
    active: true,
  },
  group_chat: {
    get label() { return t('phase.group_chat'); },
    dot: 'bg-emerald-500 live-dot',
    text: 'text-emerald-700',
    pill: 'bg-emerald-50/80 border-emerald-200/70',
    active: true,
  },
  completed: {
    get label() { return t('phase.completed'); },
    dot: 'bg-emerald-500',
    text: 'text-emerald-700',
    pill: 'bg-emerald-50/75 border-emerald-200/70',
    active: false,
  },
  paused: {
    get label() { return t('phase.paused'); },
    dot: 'bg-amber-500',
    text: 'text-amber-700',
    pill: 'bg-amber-50/80 border-amber-200/75',
    active: false,
  },
  stopped: {
    get label() { return t('phase.stopped'); },
    dot: 'bg-zinc-400',
    text: 'text-zinc-600',
    pill: 'bg-zinc-100/80 border-zinc-200/75',
    active: false,
  },
  error: {
    get label() { return t('phase.error'); },
    dot: 'bg-rose-500',
    text: 'text-rose-700',
    pill: 'bg-rose-50/85 border-rose-200/75',
    active: false,
  },
};

/** A group is never "being prepared": when nobody is speaking it waits for the user */
export function phaseVisual(session: Pick<ParliamentSession, 'phase' | 'kind'>) {
  const visual = PHASE_VISUAL[session.phase];
  return session.kind === 'group' && session.phase === 'idle' ? { ...visual, label: t('phase.group_idle') } : visual;
}

export const EFFORT_SHORT: Record<EffortLevel, string> = {
  low: 'LOW',
  medium: 'MED',
  high: 'HIGH',
  xhigh: 'XHIGH',
};

export function formatShortPath(fullPath: string): string {
  if (!fullPath) return t('common.chooseFolder');
  const normalized = fullPath.replace(/\\/g, '/').replace(/\/+$/, '');
  const parts = normalized.split('/').filter(Boolean);
  return parts[parts.length - 1] || normalized;
}
