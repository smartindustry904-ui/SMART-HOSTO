import React from 'react';
import { Snowflake } from 'lucide-react';
import { useFestiveAmbiance } from '../../contexts/FestiveAmbianceContext';

export const SidebarPineDecor: React.FC = () => {
  const { isFestive } = useFestiveAmbiance();
  if (!isFestive) return null;

  return (
    <div
      aria-hidden="true"
      className="absolute inset-x-0 bottom-0 h-20 pointer-events-none z-0 overflow-hidden opacity-85 print:hidden"
    >
      <svg
        viewBox="0 0 284 80"
        preserveAspectRatio="none"
        className="w-full h-full block"
      >
        <defs>
          <linearGradient id="sidebar-pines-bg" x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor="#12264D" stopOpacity="0.55" />
            <stop offset="100%" stopColor="#060C1B" stopOpacity="0.95" />
          </linearGradient>
          <linearGradient id="sidebar-pines-fg" x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor="#0C1C38" stopOpacity="0.9" />
            <stop offset="100%" stopColor="#050A16" stopOpacity="1" />
          </linearGradient>
        </defs>

        {/* Background fir silhouettes */}
        <path
          d="M0 80 L0 64 L18 36 L36 62 L58 26 L80 62 L106 38 L130 66 L160 28 L186 64 L214 34 L240 62 L264 30 L284 58 L284 80 Z"
          fill="url(#sidebar-pines-bg)"
        />

        {/* Foreground fir silhouettes */}
        <path
          d="M0 80 L0 68 L28 42 L52 68 L84 34 L112 68 L144 40 L172 70 L204 36 L232 68 L258 42 L284 68 L284 80 Z"
          fill="url(#sidebar-pines-fg)"
        />

        {/* Snow-dusted pine tips */}
        <g fill="#E0F2FE" fillOpacity="0.32">
          <polygon points="28,42 22,50 34,50" />
          <polygon points="84,34 78,43 90,43" />
          <polygon points="144,40 138,48 150,48" />
          <polygon points="204,36 198,45 210,45" />
          <polygon points="258,42 252,50 264,50" />
        </g>

        {/* Slowly pulsing warm-gold and emerald fairy light dots */}
        <circle cx="28" cy="57" r="1.8" fill="#fbbf24" className="festive-glint" style={{ animationDelay: '0s' }} />
        <circle cx="84" cy="52" r="2.0" fill="#34d399" className="festive-glint" style={{ animationDelay: '0.9s' }} />
        <circle cx="144" cy="56" r="1.8" fill="#fde68a" className="festive-glint" style={{ animationDelay: '1.6s' }} />
        <circle cx="204" cy="53" r="2.0" fill="#fbbf24" className="festive-glint" style={{ animationDelay: '0.5s' }} />
        <circle cx="258" cy="58" r="1.8" fill="#34d399" className="festive-glint" style={{ animationDelay: '1.3s' }} />
      </svg>
    </div>
  );
};

export const FestiveLogoAccent: React.FC = () => {
  const { isFestive } = useFestiveAmbiance();
  if (!isFestive) return null;

  return (
    <span
      aria-hidden="true"
      className="absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full bg-gradient-to-br from-sky-200 via-white to-amber-200 text-[#0c1b36] border border-amber-300/80 shadow-[0_0_10px_rgba(251,191,36,0.55)] flex items-center justify-center pointer-events-none"
    >
      <Snowflake size={11} strokeWidth={2.5} />
    </span>
  );
};
