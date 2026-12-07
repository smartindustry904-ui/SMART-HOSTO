import React from 'react';
import { HelpCircle, X } from 'lucide-react';
import { useGuideOverlay } from '../../contexts/GuideOverlayContext';

interface GuideToggleButtonProps {
  variant?: 'pill' | 'compact';
  theme?: 'light' | 'dark';
  className?: string;
}

export const GuideToggleButton: React.FC<GuideToggleButtonProps> = ({
  variant = 'compact',
  theme = 'light',
  className = '',
}) => {
  const { isGuideActive, toggleGuide } = useGuideOverlay();
  const isDark = theme === 'dark';

  if (variant === 'pill') {
    return (
      <button
        type="button"
        onClick={toggleGuide}
        aria-pressed={isGuideActive}
        title={isGuideActive ? 'Fermer les annotations du Guide' : 'Annoter les fonctionnalités de cette page'}
        className={`inline-flex items-center gap-1.5 h-11 px-3.5 rounded-2xl border text-xs font-extrabold transition-all cursor-pointer select-none ${
          isGuideActive
            ? 'bg-rose-600 text-white border-rose-500 shadow-[0_0_16px_rgba(225,29,72,0.4)]'
            : isDark
            ? 'bg-gradient-to-b from-zinc-800 to-zinc-900 text-zinc-200 border-white/15 hover:border-rose-400/60 hover:text-rose-300'
            : 'bg-white text-slate-700 border-slate-200/90 hover:border-rose-400 hover:text-rose-600 shadow-sm'
        } ${className}`}
      >
        {isGuideActive ? <X size={15} /> : <HelpCircle size={15} />}
        <span className="hidden sm:inline">{isGuideActive ? 'Quitter Guide' : 'Guide'}</span>
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={toggleGuide}
      aria-pressed={isGuideActive}
      title={isGuideActive ? 'Fermer les annotations du Guide' : 'Annoter les fonctionnalités de cette page'}
      className={`inline-flex items-center gap-1 h-7 px-2 rounded-xl border text-[11px] font-bold transition-all cursor-pointer select-none ${
        isGuideActive
          ? 'bg-rose-600 text-white border-rose-500 shadow-sm'
          : isDark
          ? 'bg-zinc-800/90 text-zinc-200 border-white/15 hover:border-rose-400/60 hover:text-rose-300'
          : 'bg-white text-slate-700 border-slate-200/90 hover:border-rose-400 hover:text-rose-600'
      } ${className}`}
    >
      {isGuideActive ? <X size={12} /> : <HelpCircle size={12} />}
      <span className="hidden lg:inline">{isGuideActive ? 'Fermer' : 'Guide'}</span>
    </button>
  );
};
