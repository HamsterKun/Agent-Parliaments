import type { EffortLevel, HarnessId, HarnessStatus, ParliamentPhase } from '@shared/types';

export interface HarnessVisual {
  label: string;
  code: string;
  dot: string;
  ring: string;
  pill: string;
  avatarBg: string;
}

export const HARNESS_VISUAL: Record<HarnessId, HarnessVisual> = {
  antigravity: {
    label: 'Antigravity',
    code: 'AGY',
    dot: 'bg-sky-400',
    ring: 'ring-sky-400/35',
    pill: 'bg-sky-400/[0.09] text-sky-300 border-sky-400/20',
    avatarBg: 'from-sky-500/25 to-blue-600/10 text-sky-200 border-sky-400/25',
  },
  codex: {
    label: 'Codex',
    code: 'CDX',
    dot: 'bg-emerald-400',
    ring: 'ring-emerald-400/35',
    pill: 'bg-emerald-400/[0.09] text-emerald-300 border-emerald-400/20',
    avatarBg: 'from-emerald-500/25 to-teal-600/10 text-emerald-200 border-emerald-400/25',
  },
  claude: {
    label: 'Claude Code',
    code: 'CLD',
    dot: 'bg-orange-400',
    ring: 'ring-orange-400/35',
    pill: 'bg-orange-400/[0.09] text-orange-300 border-orange-400/20',
    avatarBg: 'from-orange-500/25 to-amber-600/10 text-orange-200 border-orange-400/25',
  },
  deepseek: {
    label: 'DeepSeek',
    code: 'DSH',
    dot: 'bg-indigo-400',
    ring: 'ring-indigo-400/35',
    pill: 'bg-indigo-400/[0.09] text-indigo-300 border-indigo-400/20',
    avatarBg: 'from-indigo-500/25 to-violet-600/10 text-indigo-200 border-indigo-400/25',
  },
  mock: {
    label: 'Simulator',
    code: 'SIM',
    dot: 'bg-fuchsia-400',
    ring: 'ring-fuchsia-400/35',
    pill: 'bg-fuchsia-400/[0.09] text-fuchsia-300 border-fuchsia-400/20',
    avatarBg: 'from-fuchsia-500/25 to-purple-600/10 text-fuchsia-200 border-fuchsia-400/25',
  },
};

export const AVAILABILITY_DOT: Record<HarnessStatus['availability'], string> = {
  ready: 'bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.65)]',
  missing: 'bg-amber-400/80',
  coming_soon: 'bg-zinc-600',
  error: 'bg-rose-400',
};

export const PHASE_VISUAL: Record<
  ParliamentPhase,
  { label: string; dot: string; text: string; active: boolean }
> = {
  idle: { label: '筹备中', dot: 'bg-zinc-500', text: 'text-zinc-400', active: false },
  briefing: { label: '立项', dot: 'bg-sky-400 animate-pulse', text: 'text-sky-300', active: true },
  blind_draft: { label: '独立提案', dot: 'bg-sky-400 animate-pulse', text: 'text-sky-300', active: true },
  critique_refine: { label: '交叉打磨', dot: 'bg-[#E2B96F] animate-pulse', text: 'text-[#E2B96F]', active: true },
  consensus_gate: { label: '共识表决', dot: 'bg-amber-400 animate-pulse', text: 'text-amber-300', active: true },
  finalizing: { label: '终审锁定', dot: 'bg-emerald-400 animate-pulse', text: 'text-emerald-300', active: true },
  completed: { label: '已交付', dot: 'bg-emerald-400', text: 'text-emerald-300', active: false },
  paused: { label: '已暂停', dot: 'bg-amber-400', text: 'text-amber-300', active: false },
  stopped: { label: '已停止', dot: 'bg-zinc-500', text: 'text-zinc-400', active: false },
  error: { label: '异常', dot: 'bg-rose-400', text: 'text-rose-300', active: false },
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
  if (!fullPath) return '未指定目录';
  const normalized = fullPath.replace(/\\/g, '/');
  const parts = normalized.split('/').filter(Boolean);
  if (parts.length <= 2) return normalized;
  return `…/${parts.slice(-2).join('/')}`;
}

export function getInitials(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) return '?';
  if (/[\u4e00-\u9fa5]/.test(trimmed)) return trimmed.slice(0, 1);
  return trimmed
    .split(/\s+/)
    .slice(0, 2)
    .map((s) => s[0]?.toUpperCase() ?? '')
    .join('');
}
