import React from 'react';
import { Home, ArrowLeft, LucideIcon, Wifi, WifiOff, RefreshCw } from 'lucide-react';
import { Breadcrumbs, BreadcrumbItem } from './Breadcrumbs';
import { Avatar } from './Avatar';
import { HospitalBrandLogo } from './HospitalBrandLogo';
import { useSettings } from '../../hooks/useSettings';
import { useHospitalBranding } from '../../src/utils/hospitalBranding';
import { getActiveTenantId } from '../../src/utils/tenant';
import { useFestiveAmbiance } from '../../contexts/FestiveAmbianceContext';
import { FestiveToggleButton } from '../festive/FestiveToggleButton';
import { DesktopNotificationToggle } from './DesktopNotificationToggle';
import { GuideToggleButton } from '../guide/GuideToggleButton';
import { HospitalNotificationsBell } from './HospitalNotificationsBell';
import { useOfflineSyncStatus } from '../../src/offline/offlineSyncEngine';

export interface QuickStatItem {
  label: string;
  value: string | number;
  color?: string;
  onClick?: () => void;
  active?: boolean;
}

interface MicroHeaderProps {
  icon?: LucideIcon | React.ElementType;
  title?: string;
  subtitle?: string;
  breadcrumbs?: BreadcrumbItem[];
  onHomeClick?: () => void;
  onBackClick?: () => void;
  actions?: React.ReactNode;
  quickStats?: QuickStatItem[];
  user?: { name?: string; role?: string; profile_image_url?: string; profileImage?: string } | null;
  theme?: 'light' | 'dark';
  className?: string;
}

export const MicroHeader: React.FC<MicroHeaderProps> = ({
  icon: Icon,
  title,
  subtitle,
  breadcrumbs,
  onHomeClick,
  onBackClick,
  actions,
  quickStats = [],
  user,
  theme = 'light',
  className = ''
}) => {
  const { isFestive } = useFestiveAmbiance();
  const isDark = theme === 'dark' || isFestive;
  const { isOnline, pendingCount, isSyncing, triggerSyncNow } = useOfflineSyncStatus();
  const { establishment } = useSettings();
  const hospitalBranding = useHospitalBranding(establishment, getActiveTenantId(null, establishment));

  return (
    <header 
      className={`micro-header-compact relative h-[48px] min-h-[48px] sm:h-[52px] sm:min-h-[52px] flex items-center justify-between px-3 sm:px-4 rounded-2xl border mb-3 shrink-0 transition-all duration-200 z-20 gap-2.5 overflow-hidden ${
        isFestive
          ? 'bg-[#0e1933]/88 border-sky-300/28 text-slate-100 backdrop-blur-md shadow-[0_8px_22px_-6px_rgba(2,6,23,0.8),inset_0_1px_0_rgba(253,230,138,0.22)]'
          : isDark 
          ? 'bg-gradient-to-b from-[#2f2f34] to-[#26262a] border-white/[0.17] text-zinc-100 shadow-[0_8px_24px_-6px_rgba(0,0,0,0.52),inset_0_1px_0_rgba(255,255,255,0.24)]' 
          : 'bg-gradient-to-b from-white to-[#fafbfe] border-slate-300/85 text-slate-900 shadow-[0_6px_18px_-5px_rgba(15,23,42,0.08),inset_0_1px_0_#ffffff]'
      } ${className}`}
    >
      {/* Left side: Navigation & Clean Context */}
      <div className="flex items-center gap-2 min-w-0 shrink-0 max-w-[44%] relative z-10">
        {onHomeClick && (
          <button
            onClick={onHomeClick}
            className={`w-8 h-8 rounded-lg transition-all flex items-center justify-center shrink-0 cursor-pointer border ${
              isDark 
                ? 'bg-white/[0.06] text-zinc-200 hover:bg-[#3b9eff] hover:text-white border-white/[0.08] hover:border-[#3b9eff]' 
                : 'bg-slate-100 text-slate-700 hover:bg-[#0078d4] hover:text-white border-slate-200/80'
            }`}
            title={`Accueil — ${hospitalBranding.name}`}
          >
            <Home size={15} />
          </button>
        )}

        {onBackClick && (
          <button
            onClick={onBackClick}
            className={`w-8 h-8 rounded-lg transition-all flex items-center justify-center shrink-0 cursor-pointer border ${
              isDark 
                ? 'bg-white/[0.06] text-zinc-200 hover:text-white hover:bg-white/[0.12] border-white/[0.08]' 
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200/80 border-slate-200/80'
            }`}
            title="Retour"
          >
            <ArrowLeft size={15} />
          </button>
        )}

        <HospitalBrandLogo
          establishment={establishment}
          size="sm"
          isDark={isDark}
          className="hidden sm:flex"
        />

        {Icon && (
          <span className={`w-7 h-7 rounded-lg shrink-0 hidden md:flex items-center justify-center border ${
            isDark
              ? 'bg-white/[0.07] text-[#60cdff] border-white/[0.1]'
              : 'bg-blue-50 text-[#0067c0] border-blue-100'
          }`}>
            <Icon size={14} />
          </span>
        )}

        {/* Compact Context Title or Breadcrumb */}
        <div className="min-w-0 flex items-center gap-2">
          {breadcrumbs && breadcrumbs.length > 1 ? (
            <Breadcrumbs items={breadcrumbs} className="!py-0 !px-0 text-xs font-semibold" />
          ) : (
            <h1 className={`text-[14px] font-bold tracking-tight truncate leading-none ${isDark ? 'text-white' : 'text-slate-900'}`}>
              {title || (breadcrumbs && breadcrumbs[0]?.label) || ''}
            </h1>
          )}
          <span
            className={`hidden xl:inline-flex items-center px-2 py-0.5 rounded-md text-[10.5px] font-semibold border truncate max-w-[180px] ${
              isDark
                ? 'bg-white/[0.06] text-zinc-300 border-white/[0.1]'
                : 'bg-slate-100/90 text-slate-600 border-slate-200/80'
            }`}
            title={hospitalBranding.name}
          >
            {hospitalBranding.name}
          </span>
        </div>
      </div>

      {/* Right side: Essential Actions, Sync Badge & User Identity */}
      <div className="flex items-center justify-end gap-2 flex-1 min-w-0 relative z-10 [&_button]:!text-xs [&_button]:!py-1 [&_button]:!px-2.5 [&_button]:!rounded-lg">
        {/* Custom Actions (Navigation tabs, Action triggers) */}
        {actions && (
          <div className="flex items-center gap-1.5 min-w-0 max-w-full overflow-x-auto scrollbar-hide">
            {actions}
          </div>
        )}

        {/* Quick Filter Badges (if provided and actions not overflowing) */}
        {quickStats.length > 0 && !actions && (
          <div className={`hidden lg:flex items-center gap-1 p-1 rounded-lg border text-[11px] ${
            isDark 
              ? 'bg-[#1f1f21] border-white/[0.07] text-zinc-200' 
              : 'bg-slate-100/90 border-slate-200/80 text-slate-700'
          }`}>
            {quickStats.map((stat, idx) => (
              <button
                key={idx}
                onClick={stat.onClick}
                disabled={!stat.onClick}
                className={`px-2 py-0.5 rounded-md font-semibold text-[11px] transition-all flex items-center gap-1.5 ${
                  stat.onClick ? 'cursor-pointer' : 'cursor-default'
                } ${
                  stat.active 
                    ? isDark 
                      ? 'bg-[#3b9eff] text-white' 
                      : 'bg-white text-[#0067c0] shadow-2xs ring-1 ring-slate-200' 
                    : stat.onClick 
                    ? isDark 
                      ? 'text-zinc-300 hover:text-white hover:bg-white/[0.06]' 
                      : 'text-slate-600 hover:text-slate-900 hover:bg-white/80' 
                    : isDark ? 'text-zinc-300' : 'text-slate-600'
                }`}
              >
                <span>{stat.label}</span>
                <span className={`px-1.5 py-0.2 rounded text-[10px] font-bold tabular-nums ${
                  stat.color || (isDark ? 'bg-white/[0.08] text-zinc-200' : 'bg-slate-200/80 text-slate-800')
                }`}>
                  {stat.value}
                </span>
              </button>
            ))}
          </div>
        )}

        {/* Live Offline-First Sync Status Pill */}
        <button
          type="button"
          onClick={() => {
            if (isOnline && pendingCount > 0) triggerSyncNow();
          }}
          title={
            isSyncing
              ? 'Synchronisation des données locales et du cloud en cours...'
              : isOnline
              ? pendingCount > 0
                ? `${pendingCount} action(s) en attente — cliquez pour synchroniser`
                : 'En ligne — Synchronisation temps réel active (IndexedDB + Cloud Firestore)'
              : `Mode Hors-Ligne actif${pendingCount > 0 ? ` (${pendingCount} action(s) en file d'attente)` : ''} : vos actions sont sauvegardées localement et synchronisées au retour du réseau`
          }
          className={`hidden sm:inline-flex shrink-0 items-center gap-1.5 !px-2.5 !py-1 !rounded-lg border text-[11px] font-semibold select-none ${
            isSyncing
              ? isDark
                ? 'bg-sky-500/15 border-sky-400/30 text-sky-300'
                : 'bg-sky-50 border-sky-200 text-sky-700'
              : isOnline
              ? isDark
                ? 'bg-emerald-500/12 border-emerald-400/25 text-emerald-300'
                : 'bg-emerald-50 border-emerald-200 text-emerald-700'
              : isDark
              ? 'bg-amber-500/15 border-amber-400/30 text-amber-300'
              : 'bg-amber-50 border-amber-300 text-amber-800'
          } ${isOnline && pendingCount > 0 ? 'cursor-pointer' : 'cursor-default'}`}
        >
          {isSyncing ? (
            <>
              <RefreshCw size={12} className="animate-spin" />
              <span>Synchronisation...</span>
            </>
          ) : isOnline ? (
            <>
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
              <Wifi size={12} />
              <span>
                {pendingCount > 0 ? `En ligne (${pendingCount} en attente)` : 'En ligne'}
              </span>
            </>
          ) : (
            <>
              <span className="w-1.5 h-1.5 rounded-full bg-amber-500" />
              <WifiOff size={12} />
              <span>
                {pendingCount > 0
                  ? `Hors-ligne (${pendingCount} action${pendingCount > 1 ? 's' : ''} en attente)`
                  : 'Hors-ligne'}
              </span>
            </>
          )}
        </button>

        {/* Global Real-time Notifications Bell (WhatsApp RDV & Hospital Alerts) */}
        <HospitalNotificationsBell user={user} theme={theme} />

        {/* Interactive In-App Guide / Annotate Toggle */}
        <GuideToggleButton variant="compact" theme={theme} />

        {/* Native Windows / Desktop Notification Toggle */}
        <DesktopNotificationToggle variant="compact" theme={theme} />

        {/* Global Mode Fêtes Toggle next to User Profile */}
        <FestiveToggleButton variant="compact" theme={theme} />

        {/* User Profile Pill (Clickable -> Opens Mon Profil & Mes Finances) */}
        {user?.name && (
          <button
            type="button"
            onClick={() => window.dispatchEvent(new CustomEvent('open-user-profile'))}
            title="Ouvrir Mon Profil & Mes Activités"
            className={`inline-flex shrink-0 items-center gap-2 !px-2 !py-1 !rounded-full border transition-all cursor-pointer ${
              isDark 
                ? 'bg-white/[0.06] border-white/[0.1] text-zinc-100 hover:border-[#60cdff]/60 hover:bg-white/[0.1]' 
                : 'bg-slate-50 border-slate-200/90 text-slate-800 hover:border-[#0078d4] hover:bg-blue-50/40'
            }`}
          >
            <Avatar user={user} size={22} iconSize={12} roundedClassName="rounded-full" />
            <span className="text-xs font-semibold hidden md:inline truncate max-w-[115px] pr-1">{user.name}</span>
          </button>
        )}
      </div>
    </header>
  );
};

export default MicroHeader;
