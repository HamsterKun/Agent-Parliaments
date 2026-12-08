import type { EffortLevel, HarnessId, HarnessStatus, ParliamentPhase } from '@shared/types';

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
    pill: 'bg-[#FDF4F0] text-[#B85838] border-[#F0D5C8]',
  },
  deepseek: {
    label: 'DeepSeek',
    code: 'DSH',
    dot: 'bg-[#4D6BFE]',
    pill: 'bg-[#EEF3FF] text-[#3551D6] border-[#D3E0FF]',
  },
  workbuddy: {
    label: 'WorkBuddy',
    code: 'WB',
    dot: 'bg-violet-500',
    pill: 'bg-violet-50 text-violet-700 border-violet-200/80',
  },
  'custom-api': {
    label: '自定义 API',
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
    label: '筹备中',
    dot: 'bg-zinc-400',
    text: 'text-zinc-600',
    pill: 'bg-zinc-100 border-zinc-200/80',
    active: false,
  },
  briefing: {
    label: '立项中',
    dot: 'bg-blue-500 animate-pulse',
    text: 'text-blue-700',
    pill: 'bg-blue-50 border-blue-200/80',
    active: true,
  },
  blind_draft: {
    label: '独立提案',
    dot: 'bg-blue-500 animate-pulse',
    text: 'text-blue-700',
    pill: 'bg-blue-50 border-blue-200/80',
    active: true,
  },
  critique_refine: {
    label: '交叉打磨',
    dot: 'bg-amber-500 animate-pulse',
    text: 'text-amber-700',
    pill: 'bg-amber-50 border-amber-200/80',
    active: true,
  },
  consensus_gate: {
    label: '共识表决',
    dot: 'bg-amber-500 animate-pulse',
    text: 'text-amber-700',
    pill: 'bg-amber-50 border-amber-200/80',
    active: true,
  },
  finalizing: {
    label: '终审锁定',
    dot: 'bg-emerald-500 animate-pulse',
    text: 'text-emerald-700',
    pill: 'bg-emerald-50 border-emerald-200/80',
    active: true,
  },
  completed: {
    label: '已交付',
    dot: 'bg-emerald-500',
    text: 'text-emerald-700',
    pill: 'bg-emerald-50 border-emerald-200/80',
    active: false,
  },
  paused: {
    label: '已暂停',
    dot: 'bg-amber-500',
    text: 'text-amber-700',
    pill: 'bg-amber-50 border-amber-200/80',
    active: false,
  },
  stopped: {
    label: '已停止',
    dot: 'bg-zinc-400',
    text: 'text-zinc-600',
    pill: 'bg-zinc-100 border-zinc-200/80',
    active: false,
  },
  error: {
    label: '异常',
    dot: 'bg-rose-500',
    text: 'text-rose-700',
    pill: 'bg-rose-50 border-rose-200/80',
    active: false,
  },
};

export const EFFORT_SHORT: Record<EffortLevel, string> = {
  low: 'LOW',
  medium: 'MED',
  high: 'HIGH',
  xhigh: 'XHIGH',
};

export const ROLE_PRESETS = [
  '主持与架构统筹',
  '系统架构师',
  '毒舌红队审稿',
  '产品与体验设计',
  '工程落地与安全',
];

export function formatShortPath(fullPath: string): string {
  if (!fullPath) return '选择目录';
  const normalized = fullPath.replace(/\\/g, '/').replace(/\/+$/, '');
  const parts = normalized.split('/').filter(Boolean);
  return parts[parts.length - 1] || normalized;
}
