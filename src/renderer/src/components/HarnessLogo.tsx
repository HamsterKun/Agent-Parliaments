import React, { useId } from 'react';
import type { HarnessId } from '@shared/types';
import qoderLogo from '../assets/harnesses/qoder.svg';
import workBuddyLogo from '../assets/harnesses/workbuddy.svg';
import zcodeLogo from '../assets/harnesses/zcode.svg';
import kimiCodeLogo from '../assets/harnesses/kimi-code.svg';
import qwenCodeLogo from '../assets/harnesses/qwen-code.svg';
import grokLogo from '../assets/harnesses/grok.svg';

export interface HarnessLogoProps {
  harnessId: HarnessId;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  className?: string;
}

export const BOX_SIZE = {
  xs: 'w-4 h-4 rounded-[5px]',
  sm: 'w-6 h-6 rounded-lg',
  md: 'w-8 h-8 rounded-[10px]',
  lg: 'w-11 h-11 rounded-2xl',
  xl: 'w-14 h-14 rounded-[19px]',
} as const;

const ICON_SIZE = {
  xs: 'w-3 h-3',
  sm: 'w-3.5 h-3.5',
  md: 'w-[18px] h-[18px]',
  lg: 'w-6 h-6',
  xl: 'w-[30px] h-[30px]',
} as const;

const BRAND_IMAGES: Partial<Record<HarnessId, string>> = {
  workbuddy: workBuddyLogo, // Robot-cat silhouette from the WorkBuddy Brand Center
  qoder: qoderLogo, // The mark inside the favicon shared by both Qoder sites
  qodercn: qoderLogo,
  zcode: zcodeLogo, // Standalone Z glyph from the ZCode site header
  kimi: kimiCodeLogo,
  qwen: qwenCodeLogo,
  grok: grokLogo, // The glyph from grok.com's favicon
};

/** Official OpenAI / Codex hexagonal blossom knot */
const OpenAiMark: React.FC<{ className?: string }> = ({ className }) => (
  <svg viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
    <path d="M22.282 9.821a5.985 5.985 0 0 0-.516-4.91 6.046 6.046 0 0 0-6.51-2.9A6.065 6.065 0 0 0 4.981 4.18a5.985 5.985 0 0 0-3.998 2.9 6.046 6.046 0 0 0 .743 7.097 5.98 5.98 0 0 0 .51 4.911 6.051 6.051 0 0 0 6.515 2.9A5.985 5.985 0 0 0 13.26 24a6.056 6.056 0 0 0 5.772-4.206 5.99 5.99 0 0 0 3.997-2.9 6.056 6.056 0 0 0-.747-7.073zM13.26 22.43a4.476 4.476 0 0 1-2.876-1.04l.141-.081 4.779-2.758a.795.795 0 0 0 .392-.681v-6.737l2.02 1.168a.071.071 0 0 1 .038.052v5.583a4.504 4.504 0 0 1-4.494 4.494zM3.6 18.304a4.47 4.47 0 0 1-.535-3.014l.142.085 4.783 2.759a.771.771 0 0 0 .78 0l5.843-3.369v2.332a.08.08 0 0 1-.033.062L9.74 19.95a4.5 4.5 0 0 1-6.14-1.646zM2.34 7.896a4.485 4.485 0 0 1 2.366-1.973V11.6a.766.766 0 0 0 .388.676l5.815 3.355-2.02 1.168a.076.076 0 0 1-.071 0l-4.83-2.786A4.504 4.504 0 0 1 2.34 7.872zm16.597 3.855l-5.833-3.387L15.119 7.2a.076.076 0 0 1 .071 0l4.83 2.791a4.494 4.494 0 0 1-.676 8.105v-5.678a.79.79 0 0 0-.407-.667zm2.01-3.023l-.141-.085-4.774-2.782a.776.776 0 0 0-.785 0L9.409 9.23V6.897a.066.066 0 0 1 .028-.061l4.83-2.787a4.5 4.5 0 0 1 6.68 4.66zm-12.64 4.135l-2.02-1.164a.08.08 0 0 1-.038-.057V6.075a4.5 4.5 0 0 1 7.375-3.453l-.142.08L8.704 5.46a.795.795 0 0 0-.393.681zm1.097-2.365l2.602-1.5 2.607 1.5v2.999l-2.597 1.5-2.607-1.5z" />
  </svg>
);

/** Official Google Gemini / Antigravity 4-color star */
const AntigravityMark: React.FC<{ className?: string }> = ({ className }) => {
  const uid = useId();
  const g0 = `${uid}-g0`;
  const g1 = `${uid}-g1`;
  const g2 = `${uid}-g2`;
  const starPath =
    'M20.616 10.835a14.147 14.147 0 01-4.45-3.001 14.111 14.111 0 01-3.678-6.452.503.503 0 00-.975 0 14.134 14.134 0 01-3.679 6.452 14.155 14.155 0 01-4.45 3.001c-.65.28-1.318.505-2.002.678a.502.502 0 000 .975c.684.172 1.35.397 2.002.677a14.147 14.147 0 014.45 3.001 14.112 14.112 0 013.679 6.453.502.502 0 00.975 0c.172-.685.397-1.351.677-2.003a14.145 14.145 0 013.001-4.45 14.113 14.113 0 016.453-3.678.503.503 0 000-.975 13.245 13.245 0 01-2.003-.678z';
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <path d={starPath} fill="#3186FF" />
      <path d={starPath} fill={`url(#${g0})`} />
      <path d={starPath} fill={`url(#${g1})`} />
      <path d={starPath} fill={`url(#${g2})`} />
      <defs>
        <linearGradient id={g0} x1="7" y1="15.5" x2="11" y2="12" gradientUnits="userSpaceOnUse">
          <stop stopColor="#08B962" />
          <stop offset="1" stopColor="#08B962" stopOpacity="0" />
        </linearGradient>
        <linearGradient id={g1} x1="8" y1="5.5" x2="11.5" y2="11" gradientUnits="userSpaceOnUse">
          <stop stopColor="#F94543" />
          <stop offset="1" stopColor="#F94543" stopOpacity="0" />
        </linearGradient>
        <linearGradient id={g2} x1="3.5" y1="13.5" x2="17.5" y2="12" gradientUnits="userSpaceOnUse">
          <stop stopColor="#FABC12" />
          <stop offset="0.46" stopColor="#FABC12" stopOpacity="0" />
        </linearGradient>
      </defs>
    </svg>
  );
};

/** Official Anthropic Claude organic star mark */
const ClaudeMark: React.FC<{ className?: string }> = ({ className }) => (
  <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
    <path
      d="M4.709 15.955l4.72-2.647.08-.23-.08-.128H9.2l-.79-.048-2.698-.073-2.339-.097-2.266-.122-.571-.121L0 11.784l.055-.352.48-.321.686.06 1.52.103 2.278.158 1.652.097 2.449.255h.389l.055-.157-.134-.098-.103-.097-2.358-1.596-2.552-1.688-1.336-.972-.724-.491-.364-.462-.158-1.008.656-.722.881.06.225.061.893.686 1.908 1.476 2.491 1.833.365.304.145-.103.019-.073-.164-.274-1.355-2.446-1.446-2.49-.644-1.032-.17-.619a2.97 2.97 0 01-.104-.729L6.283.134 6.696 0l.996.134.42.364.62 1.414 1.002 2.229 1.555 3.03.456.898.243.832.091.255h.158V9.01l.128-1.706.237-2.095.23-2.695.08-.76.376-.91.747-.492.584.28.48.685-.067.444-.286 1.851-.559 2.903-.364 1.942h.212l.243-.242.985-1.306 1.652-2.064.73-.82.85-.904.547-.431h1.033l.76 1.129-.34 1.166-1.064 1.347-.881 1.142-1.264 1.7-.79 1.36.073.11.188-.02 2.856-.606 1.543-.28 1.841-.315.833.388.091.395-.328.807-1.969.486-2.309.462-3.439.813-.042.03.049.061 1.549.146.662.036h1.622l3.02.225.79.522.474.638-.079.485-1.215.62-1.64-.389-3.829-.91-1.312-.329h-.182v.11l1.093 1.068 2.006 1.81 2.509 2.33.127.578-.322.455-.34-.049-2.205-1.657-.851-.747-1.926-1.62h-.128v.17l.444.649 2.345 3.521.122 1.08-.17.353-.608.213-.668-.122-1.374-1.925-1.415-2.167-1.143-1.943-.14.08-.674 7.254-.316.37-.729.28-.607-.461-.322-.747.322-1.476.389-1.924.315-1.53.286-1.9.17-.632-.012-.042-.14.018-1.434 1.967-2.18 2.945-1.726 1.845-.414.164-.717-.37.067-.662.401-.589 2.388-3.036 1.44-1.882.93-1.086-.006-.158h-.055L4.132 18.56l-1.13.146-.487-.456.061-.746.231-.243 1.908-1.312-.006.006z"
      fill="#D97757"
      fillRule="nonzero"
    />
  </svg>
);

/** Official DeepSeek blue whale mark */
const DeepSeekMark: React.FC<{ className?: string }> = ({ className }) => (
  <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
    <path
      d="M23.748 4.482c-.254-.124-.364.113-.512.234-.051.039-.094.09-.137.136-.372.397-.806.657-1.373.626-.829-.046-1.537.214-2.163.848-.133-.782-.575-1.248-1.247-1.548-.352-.156-.708-.311-.955-.65-.172-.241-.219-.51-.305-.774-.055-.16-.11-.323-.293-.35-.2-.031-.278.136-.356.276-.313.572-.434 1.202-.422 1.84.027 1.436.633 2.58 1.838 3.393.137.093.172.187.129.323-.082.28-.18.552-.266.833-.055.179-.137.217-.329.14a5.526 5.526 0 01-1.736-1.18c-.857-.828-1.631-1.742-2.597-2.458a11.365 11.365 0 00-.689-.471c-.985-.957.13-1.743.388-1.836.27-.098.093-.432-.779-.428-.872.004-1.67.295-2.687.684a3.055 3.055 0 01-.465.137 9.597 9.597 0 00-2.883-.102c-1.885.21-3.39 1.102-4.497 2.623C.082 8.606-.231 10.684.152 12.85c.403 2.284 1.569 4.175 3.36 5.653 1.858 1.533 3.997 2.284 6.438 2.14 1.482-.085 3.133-.284 4.994-1.86.47.234.962.327 1.78.397.63.059 1.236-.03 1.705-.128.735-.156.684-.837.419-.961-2.155-1.004-1.682-.595-2.113-.926 1.096-1.296 2.746-2.642 3.392-7.003.05-.347.007-.565 0-.845-.004-.17.035-.237.23-.256a4.173 4.173 0 001.545-.475c1.396-.763 1.96-2.015 2.093-3.517.02-.23-.004-.467-.247-.588zM11.581 18c-2.089-1.642-3.102-2.183-3.52-2.16-.392.024-.321.471-.235.763.09.288.207.486.371.739.114.167.192.416-.113.603-.673.416-1.842-.14-1.897-.167-1.361-.802-2.5-1.86-3.301-3.307-.774-1.393-1.224-2.887-1.298-4.482-.02-.386.093-.522.477-.592a4.696 4.696 0 011.529-.039c2.132.312 3.946 1.265 5.468 2.774.868.86 1.525 1.887 2.202 2.891.72 1.066 1.494 2.082 2.48 2.914.348.292.625.514.891.677-.802.09-2.14.11-3.054-.614zm1-6.44a.306.306 0 01.415-.287.302.302 0 01.2.288.306.306 0 01-.31.307.303.303 0 01-.304-.308zm3.11 1.596c-.2.081-.399.151-.59.16a1.245 1.245 0 01-.798-.254c-.274-.23-.47-.358-.552-.758a1.73 1.73 0 01.016-.588c.07-.327-.008-.537-.239-.727-.187-.156-.426-.199-.688-.199a.559.559 0 01-.254-.078c-.11-.054-.2-.19-.114-.358.028-.054.16-.186.192-.21.356-.202.767-.136 1.146.016.352.144.618.408 1.001.782.391.451.462.576.685.914.176.265.336.537.445.848.067.195-.019.354-.25.452z"
      fill="#4D6BFE"
    />
  </svg>
);

/** Custom OpenAI-compatible API endpoint mark */
const CustomApiMark: React.FC<{ className?: string }> = ({ className }) => (
  <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
    <path
      d="M8.5 7.5L4 12L8.5 16.5M15.5 7.5L20 12L15.5 16.5M13.5 5.5L10.5 18.5"
      stroke="#0D9488"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

/** Brand marks drawn in black: shown in white on the dark theme's tiles */
const DARK_GLYPH = new Set<HarnessId>(['grok', 'qoder', 'zcode']);

const CONTAINER_STYLE: Record<HarnessId, string> = {
  codex: 'bg-white text-zinc-900 border-zinc-200/85 shadow-[0_1px_2px_rgba(15,23,42,0.06),inset_0_1px_0_var(--inset-highlight)]',
  antigravity: 'bg-white border-zinc-200/85 shadow-[0_1px_2px_rgba(15,23,42,0.06),inset_0_1px_0_var(--inset-highlight)]',
  claude: 'bg-[#FFF9F6] border-[#F0D9CE] shadow-[0_1px_2px_rgba(217,119,87,0.1),inset_0_1px_0_var(--inset-highlight)] dark:bg-[color-mix(in_oklab,#D97757_13%,#1d1e23)] dark:border-[color-mix(in_oklab,#D97757_30%,#1d1e23)]',
  deepseek: 'bg-[#F5F8FF] border-[#D8E4FF] shadow-[0_1px_2px_rgba(77,107,254,0.1),inset_0_1px_0_var(--inset-highlight)] dark:bg-[color-mix(in_oklab,#4D6BFE_13%,#1d1e23)] dark:border-[color-mix(in_oklab,#4D6BFE_30%,#1d1e23)]',
  workbuddy: 'bg-[#F0FDF9] border-[#C5F1E2] shadow-[0_1px_2px_rgba(14,199,168,0.12),inset_0_1px_0_var(--inset-highlight)] dark:bg-[color-mix(in_oklab,#0EC7A8_13%,#1d1e23)] dark:border-[color-mix(in_oklab,#0EC7A8_30%,#1d1e23)]',
  qoder: 'bg-[#F2FBF4] border-[#CBEBD3] shadow-[0_1px_2px_rgba(22,163,74,0.1),inset_0_1px_0_var(--inset-highlight)] dark:bg-[color-mix(in_oklab,#16A34A_13%,#1d1e23)] dark:border-[color-mix(in_oklab,#16A34A_30%,#1d1e23)]',
  qodercn: 'bg-[#FFF5EE] border-[#FBD9C2] shadow-[0_1px_2px_rgba(234,88,12,0.1),inset_0_1px_0_var(--inset-highlight)] dark:bg-[color-mix(in_oklab,#EA580C_13%,#1d1e23)] dark:border-[color-mix(in_oklab,#EA580C_30%,#1d1e23)]',
  zcode: 'bg-[#F3F6FF] border-[#D5DEFF] shadow-[0_1px_2px_rgba(47,91,234,0.1),inset_0_1px_0_var(--inset-highlight)] dark:bg-[color-mix(in_oklab,#2F5BEA_13%,#1d1e23)] dark:border-[color-mix(in_oklab,#2F5BEA_30%,#1d1e23)]',
  kimi: 'bg-sky-50 text-sky-800 border-sky-200/80',
  qwen: 'bg-violet-50 text-violet-800 border-violet-200/80',
  grok: 'bg-white border-zinc-200/85 shadow-[0_1px_2px_rgba(15,23,42,0.06),inset_0_1px_0_var(--inset-highlight)]',
  'custom-api': 'bg-teal-50/90 border-teal-200/80 shadow-[0_1px_2px_rgba(13,148,136,0.1),inset_0_1px_0_var(--inset-highlight)]',
};

export const HarnessLogo: React.FC<HarnessLogoProps> = ({
  harnessId,
  size = 'md',
  className = '',
}) => {
  const iconCls = ICON_SIZE[size];
  const brandImage = BRAND_IMAGES[harnessId];
  const mark =
    brandImage ? (
      <img
        src={brandImage}
        className={`${iconCls} object-contain ${harnessId === 'workbuddy' ? 'scale-110' : ''} ${DARK_GLYPH.has(harnessId) ? 'dark:invert' : ''}`}
        alt=""
        draggable={false}
      />
    ) : harnessId === 'codex' ? (
      <OpenAiMark className={iconCls} />
    ) : harnessId === 'antigravity' ? (
      <AntigravityMark className={iconCls} />
    ) : harnessId === 'claude' ? (
      <ClaudeMark className={iconCls} />
    ) : harnessId === 'deepseek' ? (
      <DeepSeekMark className={iconCls} />
    ) : (
      <CustomApiMark className={iconCls} />
    );

  return (
    <div
      className={`inline-flex items-center justify-center border shrink-0 select-none ${BOX_SIZE[size]} ${CONTAINER_STYLE[harnessId]} ${className}`}
    >
      {mark}
    </div>
  );
};
