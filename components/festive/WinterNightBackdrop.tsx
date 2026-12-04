import React from 'react';
import { useFestiveAmbiance } from '../../contexts/FestiveAmbianceContext';

interface WinterNightBackdropProps {
  variant: 'landing' | 'app';
}

// Deterministic starfield positions across the upper sky
const STARS = [
  { top: '6%', left: '8%', size: 2, delay: '0s', dur: '3.6s' },
  { top: '11%', left: '16%', size: 1.5, delay: '1.1s', dur: '4.4s' },
  { top: '8%', left: '27%', size: 2.2, delay: '0.6s', dur: '5.1s' },
  { top: '16%', left: '34%', size: 1.5, delay: '2.0s', dur: '3.9s' },
  { top: '5%', left: '43%', size: 2.5, delay: '0.3s', dur: '4.7s' },
  { top: '14%', left: '52%', size: 1.5, delay: '1.7s', dur: '3.8s' },
  { top: '9%', left: '61%', size: 2, delay: '0.9s', dur: '5.3s' },
  { top: '18%', left: '70%', size: 1.5, delay: '2.4s', dur: '4.2s' },
  { top: '7%', left: '78%', size: 2.2, delay: '1.4s', dur: '3.5s' },
  { top: '21%', left: '12%', size: 1.5, delay: '1.9s', dur: '4.9s' },
  { top: '24%', left: '23%', size: 2, delay: '0.4s', dur: '4.1s' },
  { top: '27%', left: '46%', size: 1.5, delay: '2.2s', dur: '5.0s' },
  { top: '22%', left: '58%', size: 2.2, delay: '0.8s', dur: '3.7s' },
  { top: '29%', left: '83%', size: 1.5, delay: '1.5s', dur: '4.6s' },
  { top: '13%', left: '92%', size: 2, delay: '0.2s', dur: '4.0s' },
  { top: '34%', left: '6%', size: 1.5, delay: '2.7s', dur: '5.2s' },
  { top: '36%', left: '38%', size: 1.8, delay: '1.3s', dur: '4.3s' },
  { top: '32%', left: '66%', size: 1.5, delay: '0.5s', dur: '3.9s' },
];

// Subtle warm-gold & emerald fairy-light glints on the fir-tree horizon
const FAIRY_GLINTS = [
  { cx: 74, cy: 148, r: 2.1, color: '#fbbf24', delay: '0s' },
  { cx: 118, cy: 132, r: 1.8, color: '#34d399', delay: '1.2s' },
  { cx: 196, cy: 142, r: 2.0, color: '#fde68a', delay: '0.6s' },
  { cx: 282, cy: 150, r: 1.8, color: '#34d399', delay: '2.1s' },
  { cx: 368, cy: 136, r: 2.1, color: '#fbbf24', delay: '1.5s' },
  { cx: 472, cy: 146, r: 1.8, color: '#fde68a', delay: '0.4s' },
  { cx: 618, cy: 148, r: 2.0, color: '#34d399', delay: '1.8s' },
  { cx: 744, cy: 138, r: 2.1, color: '#fbbf24', delay: '0.9s' },
  { cx: 868, cy: 144, r: 1.8, color: '#34d399', delay: '2.3s' },
  { cx: 988, cy: 134, r: 2.2, color: '#fde68a', delay: '0.7s' },
  { cx: 1118, cy: 146, r: 1.9, color: '#fbbf24', delay: '1.6s' },
  { cx: 1244, cy: 138, r: 2.0, color: '#34d399', delay: '0.3s' },
  { cx: 1356, cy: 144, r: 2.1, color: '#fde68a', delay: '1.9s' },
];

export const WinterNightBackdrop: React.FC<WinterNightBackdropProps> = ({ variant }) => {
  const { isFestive } = useFestiveAmbiance();
  if (!isFestive) return null;

  const isLanding = variant === 'landing';

  return (
    <div
      aria-hidden="true"
      className="fixed inset-0 pointer-events-none z-0 overflow-hidden print:hidden"
      style={{
        background: isLanding
          ? 'linear-gradient(180deg, #060A17 0%, #0A132B 52%, #0F1B38 100%)'
          : 'linear-gradient(180deg, #060A17 0%, #0A1124 55%, #0E1629 100%)',
      }}
    >
      {/* Soft lunar aurora wash */}
      <div
        className="absolute -top-24 right-[-6%] w-[480px] h-[480px] rounded-full blur-[120px] opacity-35"
        style={{
          background: 'radial-gradient(circle, rgba(186,230,253,0.38) 0%, rgba(56,189,248,0.12) 45%, transparent 72%)',
        }}
      />
      <div
        className="absolute -bottom-32 -left-24 w-[520px] h-[360px] rounded-full blur-[130px] opacity-25"
        style={{
          background: 'radial-gradient(circle, rgba(16,185,129,0.22) 0%, rgba(30,58,138,0.16) 50%, transparent 75%)',
        }}
      />

      {/* Slowly twinkling stars across upper sky */}
      {STARS.map((star, idx) => (
        <span
          key={idx}
          className="festive-star absolute rounded-full bg-sky-100"
          style={{
            top: star.top,
            left: star.left,
            width: `${star.size}px`,
            height: `${star.size}px`,
            animationDelay: star.delay,
            animationDuration: star.dur,
            boxShadow: '0 0 6px rgba(224, 242, 254, 0.75)',
            opacity: isLanding ? 0.85 : 0.45,
          }}
        />
      ))}

      {/* Luminous Crescent Moon (Lune d'hiver) in upper-right corner */}
      <div
        className={`absolute ${
          isLanding ? 'top-20 right-10 sm:right-16 w-24 h-24 sm:w-28 sm:h-28' : 'top-8 right-10 w-20 h-20 opacity-55'
        }`}
      >
        <div
          className="absolute inset-0 rounded-full blur-2xl"
          style={{
            background: 'radial-gradient(circle, rgba(254,243,199,0.45) 0%, rgba(186,230,253,0.18) 55%, transparent 75%)',
          }}
        />
        <svg viewBox="0 0 120 120" className="relative w-full h-full drop-shadow-[0_0_18px_rgba(254,243,199,0.45)]">
          <defs>
            <linearGradient id={`lunar-grad-${variant}`} x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#FFFBEB" />
              <stop offset="55%" stopColor="#FDE68A" />
              <stop offset="100%" stopColor="#BAE6FD" />
            </linearGradient>
          </defs>
          <path
            d="M72 18C49.9 22.8 34 42.4 34 65.8C34 92.8 55.9 114.6 82.8 114.6C92.5 114.6 101.6 111.7 109.2 106.8C99.7 110.2 89.2 110.6 79 107.1C56.8 99.5 44.9 75.3 52.5 53.1C56.4 41.7 64.9 32.8 75.5 28.2C79.4 26.5 83.4 25.4 87.5 24.8C82.6 21.3 77.4 19 72 18Z"
            fill={`url(#lunar-grad-${variant})`}
          />
        </svg>
      </div>

      {/* Multi-layered Snow-Dusted Fir-Tree Skyline (Landing & Home Overview only) */}
      {isLanding && (
        <div className="absolute inset-x-0 bottom-0 h-40 sm:h-48 overflow-hidden">
          <svg
            viewBox="0 0 1440 180"
            preserveAspectRatio="none"
            className="w-full h-full block"
          >
            <defs>
              <linearGradient id="fir-back" x1="0%" y1="0%" x2="0%" y2="100%">
                <stop offset="0%" stopColor="#13254A" stopOpacity="0.68" />
                <stop offset="100%" stopColor="#091329" stopOpacity="0.95" />
              </linearGradient>
              <linearGradient id="fir-front" x1="0%" y1="0%" x2="0%" y2="100%">
                <stop offset="0%" stopColor="#0C1B36" stopOpacity="0.92" />
                <stop offset="100%" stopColor="#050A16" stopOpacity="1" />
              </linearGradient>
            </defs>

            {/* Distant misty ridge + back-layer pines */}
            <path
              d="M0 180 L0 145 L32 104 L58 142 L92 92 L126 140 L166 108 L202 145 L248 96 L288 144 L338 112 L378 145 L428 94 L468 142 L520 116 L562 148 L616 102 L658 144 L718 92 L762 142 L820 108 L864 146 L924 94 L970 144 L1032 106 L1078 146 L1140 96 L1184 144 L1246 104 L1292 144 L1352 94 L1398 140 L1440 110 L1440 180 Z"
              fill="url(#fir-back)"
            />

            {/* Foreground crisp layered fir silhouettes */}
            <path
              d="M0 180 L0 154 L22 126 L44 152 L74 108 L104 152 L118 112 L148 156 L196 116 L232 158 L282 122 L318 158 L368 106 L408 156 L472 120 L512 160 L570 132 L618 118 L660 158 L744 108 L788 156 L868 118 L912 158 L988 104 L1034 156 L1118 118 L1162 158 L1244 110 L1288 156 L1356 114 L1398 154 L1440 128 L1440 180 Z"
              fill="url(#fir-front)"
            />

            {/* Delicate snow-dusted tips on foreground pines */}
            <g fill="#E0F2FE" fillOpacity="0.28">
              <polygon points="74,108 65,121 83,121" />
              <polygon points="118,112 110,124 126,124" />
              <polygon points="196,116 187,128 205,128" />
              <polygon points="368,106 358,120 378,120" />
              <polygon points="618,118 609,130 627,130" />
              <polygon points="744,108 734,122 754,122" />
              <polygon points="868,118 859,130 877,130" />
              <polygon points="988,104 978,118 998,118" />
              <polygon points="1118,118 1109,130 1127,130" />
              <polygon points="1244,110 1235,123 1253,123" />
              <polygon points="1356,114 1347,126 1365,126" />
            </g>

            {/* Warm-gold & emerald pinpoint glints (guirlandes lumineuses) */}
            {FAIRY_GLINTS.map((g, i) => (
              <circle
                key={i}
                cx={g.cx}
                cy={g.cy}
                r={g.r}
                fill={g.color}
                className="festive-glint"
                style={{ animationDelay: g.delay }}
              />
            ))}
          </svg>
        </div>
      )}
    </div>
  );
};
