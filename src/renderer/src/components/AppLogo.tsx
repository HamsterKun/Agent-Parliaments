import React, { useId } from 'react';

interface AppLogoProps {
  className?: string;
}

/** Agent Parliaments brand icon (H3 Ice-Blue Glass Gavel Spark) */
export const AppLogo: React.FC<AppLogoProps> = ({ className = 'w-5 h-5' }) => {
  const uid = useId();
  const bg = `${uid}-bg`;
  const glow = `${uid}-glow`;
  const head = `${uid}-head`;
  const blue = `${uid}-blue`;
  const sh = `${uid}-sh`;
  const bsh = `${uid}-bsh`;

  return (
    <svg
      viewBox="0 0 128 128"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={bg} x1="64" y1="4" x2="64" y2="124" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FFFFFF" />
          <stop offset="100%" stopColor="#EEF2FA" />
        </linearGradient>
        <radialGradient id={glow} cx="93" cy="43" r="32" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#3B82F6" stopOpacity="0.22" />
          <stop offset="100%" stopColor="#3B82F6" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={head} x1="30" y1="24" x2="74" y2="62" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#475569" />
          <stop offset="45%" stopColor="#1E293B" />
          <stop offset="100%" stopColor="#0F172A" />
        </linearGradient>
        <linearGradient id={blue} x1="80" y1="24" x2="108" y2="60" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#60A5FA" />
          <stop offset="50%" stopColor="#2563EB" />
          <stop offset="100%" stopColor="#1D4ED8" />
        </linearGradient>
        <filter id={sh} x="-20%" y="-20%" width="140%" height="150%">
          <feDropShadow dx="0" dy="5" stdDeviation="4.5" floodColor="#1E3A8A" floodOpacity="0.16" />
        </filter>
        <filter id={bsh} x="-30%" y="-30%" width="160%" height="170%">
          <feDropShadow dx="0" dy="4" stdDeviation="4" floodColor="#2563EB" floodOpacity="0.32" />
        </filter>
      </defs>
      <rect x="3" y="3" width="122" height="122" rx="30" fill={`url(#${bg})`} stroke="#DCE4F2" strokeWidth="2.5" />
      <circle cx="93" cy="43" r="32" fill={`url(#${glow})`} />
      <g filter={`url(#${sh})`}>
        <rect x="26" y="90" width="46" height="12.5" rx="6.25" fill={`url(#${head})`} />
        <rect x="28" y="91.3" width="42" height="2.2" rx="1.1" fill="#93C5FD" fillOpacity="0.35" />
        <g transform="rotate(-38 54 54)">
          <rect x="48.5" y="54" width="11" height="44" rx="5.5" fill="#94A3B8" />
          <rect x="50.5" y="55" width="2.8" height="41" rx="1.4" fill="#FFFFFF" fillOpacity="0.45" />
          <rect x="31" y="30" width="46" height="25" rx="8.5" fill={`url(#${head})`} />
          <rect x="33" y="31.5" width="42" height="6.5" rx="3.25" fill="#BFDBFE" fillOpacity="0.28" />
        </g>
      </g>
      <g filter={`url(#${bsh})`}>
        <path
          d="M93 26C94.5 35.8 99.8 41.1 109.5 42.5C99.8 43.9 94.5 49.2 93 59C91.5 49.2 86.2 43.9 76.5 42.5C86.2 41.1 91.5 35.8 93 26Z"
          fill={`url(#${blue})`}
        />
        <path
          d="M93 28.5C94.2 35.8 97.8 39.8 104.5 42C97.8 41.4 94.2 37.8 93 28.5Z"
          fill="#FFFFFF"
          fillOpacity="0.5"
        />
      </g>
    </svg>
  );
};
