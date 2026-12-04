import React from 'react';
import { Snowflake, Moon, Sparkles } from 'lucide-react';
import { useFestiveAmbiance } from '../../contexts/FestiveAmbianceContext';

interface FestiveToggleButtonProps {
  variant?: 'pill' | 'compact';
  theme?: 'light' | 'dark';
  className?: string;
}

export const FestiveToggleButton: React.FC<FestiveToggleButtonProps> = ({
  variant = 'pill',
  theme = 'light',
  className = '',
}) => {
  const { isFestive, toggleFestive } = useFestiveAmbiance();
  const isDark = theme === 'dark' || isFestive;

  if (variant === 'compact') {
    return (
      <button
        type="button"
        onClick={toggleFestive}
        title="Activer / Désactiver l'ambiance Fêtes"
        aria-pressed={isFestive}
        className={`inline-flex items-center gap-1.5 h-7 px-2.5 rounded-xl border text-[11px] font-bold transition-all cursor-pointer select-none ${
          isFestive
            ? 'bg-gradient-to-r from-[#132145] via-[#1a2c5a] to-[#132145] text-amber-200 border-amber-300/40 shadow-[0_0_14px_rgba(251,191,36,0.22),inset_0_1px_0_rgba(255,255,255,0.2)] hover:border-amber-200/70'
            : isDark
            ? 'bg-zinc-800/90 text-sky-300 border-white/15 hover:border-sky-400/50 hover:text-sky-200'
            : 'bg-sky-50/80 text-sky-700 border-sky-200/90 hover:bg-sky-100/80 hover:border-sky-300'
        } ${className}`}
      >
        {isFestive ? (
          <>
            <Moon size={12} className="text-amber-300 shrink-0" />
            <span className="hidden xl:inline">Mode Fêtes</span>
          </>
        ) : (
          <>
            <Snowflake size={12} className="text-sky-500 dark:text-sky-300 shrink-0" />
            <span className="hidden xl:inline">Fêtes</span>
          </>
        )}
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={toggleFestive}
      title="Activer / Désactiver l'ambiance Fêtes"
      aria-pressed={isFestive}
      className={`inline-flex items-center gap-2 h-11 px-3.5 sm:px-4 rounded-2xl border text-xs font-extrabold transition-all cursor-pointer select-none ${
        isFestive
          ? 'bg-gradient-to-r from-[#122042] via-[#192b59] to-[#111e3d] text-amber-100 border-amber-200/40 shadow-[0_0_20px_rgba(251,191,36,0.22),inset_0_1px_0_rgba(255,255,255,0.2)] hover:border-amber-200/70'
          : isDark
          ? 'bg-gradient-to-b from-zinc-800 to-zinc-900 text-sky-200 border-white/15 hover:border-sky-400/50 shadow-[0_4px_12px_rgba(0,0,0,0.5),inset_0_1px_0_0_rgba(255,255,255,0.15)]'
          : 'bg-white text-slate-700 border-slate-200/90 hover:border-sky-400/70 hover:text-sky-700 shadow-sm'
      } ${className}`}
    >
      {isFestive ? (
        <>
          <Moon size={16} className="text-amber-300 shrink-0" />
          <span className="hidden sm:inline">Mode Fêtes</span>
          <Sparkles size={13} className="text-sky-300 shrink-0 hidden sm:inline" />
        </>
      ) : (
        <>
          <Snowflake size={16} className="text-sky-500 dark:text-sky-300 shrink-0" />
          <span className="hidden sm:inline">Mode Fêtes</span>
        </>
      )}
    </button>
  );
};
