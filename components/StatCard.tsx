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
}) => {
  const isDark = theme === 'dark';

  return (
    <div
      onClick={onClick}
      role={onClick ? 'button' : undefined}
      tabIndex={onClick ? 0 : undefined}
      onKeyDown={(e) => {
        if (onClick && (e.key === 'Enter' || e.key === ' ')) {
          e.preventDefault();
          onClick();
        }
      }}
      className={`px-3.5 py-2.5 rounded-2xl border transition-all duration-200 relative overflow-hidden group select-none flex items-center justify-between gap-3 ${
        onClick ? 'cursor-pointer hover:-translate-y-0.5 active:scale-[0.99]' : ''
      } ${
        active
          ? isDark
            ? 'bg-[#121622] border-blue-500/80 ring-1 ring-blue-400/40 shadow-[0_0_14px_rgba(59,130,246,0.22)]'
            : 'bg-blue-50/70 border-blue-500 ring-1 ring-blue-500/30 shadow-xs'
          : isDark
            ? 'bg-[#10131d] border-white/10 hover:border-blue-500/40 shadow-[inset_0_1px_0_0_rgba(255,255,255,0.06)]'
            : 'bg-white border-slate-200/85 hover:border-blue-300 shadow-2xs'
      }`}
    >
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          <h3 className={`${isDark ? 'text-zinc-400' : 'text-slate-500'} text-[10px] font-black uppercase tracking-wider truncate`}>
            {title}
          </h3>
          {active && (
            <span className="px-1.5 py-0.2 rounded-full text-[9px] font-black uppercase bg-blue-600 text-white inline-flex items-center gap-0.5 shrink-0">
              <Check size={9} /> Actif
            </span>
          )}
        </div>
        <div className="flex items-baseline gap-2 mt-0.5">
          <p className={`text-xl sm:text-2xl font-black tabular-nums leading-none tracking-tight ${isDark ? 'text-white' : 'text-slate-900'}`}>
            {value}
          </p>
          {change && (
            <span
              className={`px-1.5 py-0.5 rounded-md text-[9.5px] font-black inline-flex items-center gap-0.5 shrink-0 ${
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
            <span className={`${isDark ? 'text-zinc-500' : 'text-slate-400'} text-[10px] font-semibold truncate hidden xl:inline`}>
              {subtext}
            </span>
          )}
        </div>
      </div>

      <div className={`w-9 h-9 rounded-xl ${color} text-white flex items-center justify-center shrink-0 shadow-xs ring-1 ring-white/15`}>
        <Icon size={17} />
      </div>
    </div>
  );
};

export default StatCard;
