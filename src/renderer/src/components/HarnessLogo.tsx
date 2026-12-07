import React from 'react';
import type { HarnessId } from '@shared/types';

interface HarnessLogoProps {
  harnessId: HarnessId;
  size?: 'xs' | 'sm' | 'md' | 'lg';
  className?: string;
}

const BOX_SIZE = {
  xs: 'w-4 h-4 rounded-[5px]',
  sm: 'w-6 h-6 rounded-lg',
  md: 'w-8 h-8 rounded-[10px]',
  lg: 'w-10 h-10 rounded-xl',
} as const;

const ICON_SIZE = {
  xs: 'w-3 h-3',
  sm: 'w-3.5 h-3.5',
  md: 'w-[18px] h-[18px]',
  lg: 'w-5 h-5',
} as const;

/** OpenAI / Codex hexagonal blossom knot */
const OpenAiMark: React.FC<{ className?: string }> = ({ className }) => (
  <svg viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
    <path d="M22.282 9.821a5.985 5.985 0 0 0-.516-4.91 6.046 6.046 0 0 0-6.51-2.9A6.065 6.065 0 0 0 4.981 4.18a5.985 5.985 0 0 0-3.998 2.9 6.046 6.046 0 0 0 .743 7.097 5.98 5.98 0 0 0 .51 4.911 6.051 6.051 0 0 0 6.515 2.9A5.985 5.985 0 0 0 13.26 24a6.056 6.056 0 0 0 5.772-4.206 5.99 5.99 0 0 0 3.997-2.9 6.056 6.056 0 0 0-.747-7.073zM13.26 22.43a4.476 4.476 0 0 1-2.876-1.04l.141-.081 4.779-2.758a.795.795 0 0 0 .392-.681v-6.737l2.02 1.168a.071.071 0 0 1 .038.052v5.583a4.504 4.504 0 0 1-4.494 4.494zM3.6 18.304a4.47 4.47 0 0 1-.535-3.014l.142.085 4.783 2.759a.771.771 0 0 0 .78 0l5.843-3.369v2.332a.08.08 0 0 1-.033.062L9.74 19.95a4.5 4.5 0 0 1-6.14-1.646zM2.34 7.896a4.485 4.485 0 0 1 2.366-1.973V11.6a.766.766 0 0 0 .388.676l5.815 3.355-2.02 1.168a.076.076 0 0 1-.071 0l-4.83-2.786A4.504 4.504 0 0 1 2.34 7.872zm16.597 3.855l-5.833-3.387L15.119 7.2a.076.076 0 0 1 .071 0l4.83 2.791a4.494 4.494 0 0 1-.676 8.105v-5.678a.79.79 0 0 0-.407-.667zm2.01-3.023l-.141-.085-4.774-2.782a.776.776 0 0 0-.785 0L9.409 9.23V6.897a.066.066 0 0 1 .028-.061l4.83-2.787a4.5 4.5 0 0 1 6.68 4.66zm-12.64 4.135l-2.02-1.164a.08.08 0 0 1-.038-.057V6.075a4.5 4.5 0 0 1 7.375-3.453l-.142.08L8.704 5.46a.795.795 0 0 0-.393.681zm1.097-2.365l2.602-1.5 2.607 1.5v2.999l-2.597 1.5-2.607-1.5z" />
  </svg>
);

/** Antigravity / Google Gemini four-point star sparkle */
const AntigravityMark: React.FC<{ className?: string }> = ({ className }) => (
  <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
    <defs>
      <linearGradient id="agy-gemini-grad" x1="2" y1="2" x2="22" y2="22" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#4285F4" />
        <stop offset="52%" stopColor="#7B61FF" />
        <stop offset="100%" stopColor="#06B6D4" />
      </linearGradient>
    </defs>
    <path
      d="M12 1.8C12.8 7.5 16.5 11.2 22.2 12C16.5 12.8 12.8 16.5 12 22.2C11.2 16.5 7.5 12.8 1.8 12C7.5 11.2 11.2 7.5 12 1.8Z"
      fill="url(#agy-gemini-grad)"
    />
  </svg>
);

/** Claude / Anthropic sunburst spark */
const ClaudeMark: React.FC<{ className?: string }> = ({ className }) => (
  <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
    <g stroke="#D97757" strokeWidth="2.1" strokeLinecap="round">
      <line x1="12" y1="2.5" x2="12" y2="21.5" />
      <line x1="2.5" y1="12" x2="21.5" y2="12" />
      <line x1="5.2" y1="5.2" x2="18.8" y2="18.8" />
      <line x1="18.8" y1="5.2" x2="5.2" y2="18.8" />
      <line x1="8.3" y1="3.3" x2="15.7" y2="20.7" strokeWidth="1.5" />
      <line x1="20.7" y1="8.3" x2="3.3" y2="15.7" strokeWidth="1.5" />
    </g>
    <circle cx="12" cy="12" r="2.2" fill="#D97757" />
  </svg>
);

/** DeepSeek whale emblem */
const DeepSeekMark: React.FC<{ className?: string }> = ({ className }) => (
  <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
    <path
      d="M20.5 12.2C20.5 8.1 17.1 5 12.6 5C8.5 5 5.4 7.7 4.7 11.3C3.7 10.9 2.7 10.1 2.2 9C1.8 10.6 2.1 12.5 3.3 13.8C2.6 14.3 2 15.1 1.8 16C3 16.2 4.3 15.9 5.2 15.1C6.8 17.5 9.6 19 13 19C17.4 19 20.5 16.1 20.5 12.2Z"
      fill="#4D6BFE"
    />
    <circle cx="15.4" cy="10.6" r="1.25" fill="#FFFFFF" />
    <path
      d="M11 14.5C12.2 15.4 14.4 15.6 16.4 14.7"
      stroke="#FFFFFF"
      strokeWidth="1.4"
      strokeLinecap="round"
    />
  </svg>
);

/** Simulator geometric prism mark */
const SimulatorMark: React.FC<{ className?: string }> = ({ className }) => (
  <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
    <path
      d="M12 3.2L20 7.8V16.2L12 20.8L4 16.2V7.8L12 3.2Z"
      stroke="#7C3AED"
      strokeWidth="1.75"
      strokeLinejoin="round"
      fill="rgba(124, 58, 237, 0.08)"
    />
    <path d="M12 3.2V12M12 12L20 7.8M12 12L4 7.8" stroke="#7C3AED" strokeWidth="1.4" />
  </svg>
);

const CONTAINER_STYLE: Record<HarnessId, string> = {
  codex: 'bg-white text-zinc-900 border-zinc-200/90 shadow-[0_1px_2px_rgba(0,0,0,0.05)]',
  antigravity: 'bg-gradient-to-br from-blue-50 to-indigo-50/70 border-blue-200/80 shadow-[0_1px_2px_rgba(37,99,235,0.08)]',
  claude: 'bg-[#FDF6F3] border-[#F0D5C8] shadow-[0_1px_2px_rgba(217,119,87,0.08)]',
  deepseek: 'bg-[#F0F4FF] border-[#D3E0FF] shadow-[0_1px_2px_rgba(77,107,254,0.08)]',
  mock: 'bg-violet-50/80 border-violet-200/80 shadow-[0_1px_2px_rgba(124,58,237,0.08)]',
};

export const HarnessLogo: React.FC<HarnessLogoProps> = ({
  harnessId,
  size = 'md',
  className = '',
}) => {
  const iconCls = ICON_SIZE[size];
  const mark =
    harnessId === 'codex' ? (
      <OpenAiMark className={iconCls} />
    ) : harnessId === 'antigravity' ? (
      <AntigravityMark className={iconCls} />
    ) : harnessId === 'claude' ? (
      <ClaudeMark className={iconCls} />
    ) : harnessId === 'deepseek' ? (
      <DeepSeekMark className={iconCls} />
    ) : (
      <SimulatorMark className={iconCls} />
    );

  return (
    <div
      className={`inline-flex items-center justify-center border shrink-0 select-none ${BOX_SIZE[size]} ${CONTAINER_STYLE[harnessId]} ${className}`}
    >
      {mark}
    </div>
  );
};
