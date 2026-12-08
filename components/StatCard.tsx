import React from 'react';
import { TrendingUp, Check } from 'lucide-react';

interface StatCardProps {
  title: string;
  value: string;
  change?: string;
  icon: React.ElementType;
  color: string;
  subtext?: string;
  theme: 'light' | 'dark';
  onClick?: () => void;
  active?: boolean;
  guideTitle?: string;
  guideDesc?: string;
}

const StatCard: React.FC<StatCardProps> = ({
  title,
  value,
  change,
  icon: Icon,
  color,
  subtext,
  theme,
  onClick,
  active = false,
  guideTitle,
  guideDesc,
}) => {
  const isDark = theme === 'dark';

  return (
    <div
      onClick={onClick}
      role={onClick ? 'button' : undefined}
      tabIndex={onClick ? 0 : undefined}
      data-guide-title={guideTitle}
      data-guide-desc={guideDesc}
      onKeyDown={(e) => {
        if (onClick && (e.key === 'Enter' || e.key === ' ')) {
          e.preventDefault();
          onClick();
        }
      }}
      className={`px-4 py-3.5 rounded-[20px] border transition-all duration-200 relative overflow-hidden group select-none flex items-center justify-between gap-3 ${
        onClick ? 'cursor-pointer hover:-translate-y-0.5 active:scale-[0.99]' : ''
      } ${
        active
          ? isDark
            ? 'bg-gradient-to-b from-[#35353b] to-[#2a2a30] border-[#60cdff]/75 ring-1 ring-[#60cdff]/35 shadow-[0_12px_28px_-6px_rgba(0,0,0,0.58),0_0_18px_-4px_rgba(96,205,255,0.25),inset_0_1px_0_rgba(255,255,255,0.28)]'
            : 'bg-blue-50/75 border-[#0078d4] ring-1 ring-[#0078d4]/25 shadow-[0_8px_22px_-6px_rgba(0,120,212,0.18),inset_0_1px_0_#ffffff]'
          : isDark
            ? 'bg-gradient-to-b from-[#2f2f34] to-[#26262a] border-white/[0.17] hover:border-[#60cdff]/45 shadow-[0_10px_26px_-6px_rgba(0,0,0,0.52),inset_0_1px_0_rgba(255,255,255,0.22)]'
            : 'bg-gradient-to-b from-white to-[#fafbfe] border-slate-300/85 hover:border-[#0078d4]/55 shadow-[0_8px_22px_-6px_rgba(15,23,42,0.08),inset_0_1px_0_#ffffff]'
      }`}
    >
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          <h3 className={`${isDark ? 'text-zinc-400' : 'text-slate-500'} text-[10.5px] font-semibold uppercase tracking-wider truncate`}>
            {title}
          </h3>
          {active && (
            <span className="px-1.5 py-0.2 rounded-md text-[9.5px] font-bold uppercase bg-[#0078d4] text-white inline-flex items-center gap-0.5 shrink-0">
              <Check size={9} /> Actif
            </span>
          )}
        </div>
        <div className="flex items-baseline gap-2 mt-1">
          <p className={`text-xl sm:text-2xl font-bold tabular-nums leading-none tracking-tight ${isDark ? 'text-white' : 'text-slate-900'}`}>
            {value}
          </p>
          {change && (
            <span
              className={`px-1.5 py-0.5 rounded-md text-[10px] font-semibold inline-flex items-center gap-0.5 shrink-0 ${
                parseFloat(change) >= 0
                  ? isDark
                    ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/25'
                    : 'bg-emerald-50 text-emerald-700'
                  : isDark
                    ? 'bg-rose-500/15 text-rose-400 border border-rose-500/25'
                    : 'bg-rose-50 text-rose-700'
              }`}
            >
              <TrendingUp size={10} className={parseFloat(change) < 0 ? 'rotate-180' : ''} />
              {change}
            </span>
          )}
          {!change && subtext && (
            <span className={`${isDark ? 'text-zinc-500' : 'text-slate-400'} text-[11px] font-medium truncate hidden xl:inline`}>
              {subtext}
            </span>
          )}
        </div>
      </div>

      <div className={`w-10 h-10 rounded-xl ${color} text-white flex items-center justify-center shrink-0 shadow-[0_6px_16px_rgba(0,0,0,0.22),inset_0_1px_0_rgba(255,255,255,0.28)] group-hover:scale-[1.04] transition-transform`}>
        <Icon size={18} />
      </div>
    </div>
  );
};

export default StatCard;
