import React, { useState, useMemo, useEffect, useRef } from 'react';
import {
  LayoutDashboard,
  Users,
  Stethoscope,
  ShieldAlert,
  BedDouble,
  Baby,
  Syringe,
  Microscope,
  Pill,
  CreditCard,
  TrendingUp,
  Settings2,
  Pin,
  PinOff,
  Check,
  Calendar,
  Building2,
  ArrowUpRight,
  BarChart3,
  Table2,
  X,
  Sparkles,
} from 'lucide-react';
import { AdminStudioWorkspace } from '../components/dashboard/AdminStudioWorkspace';
import { MinsanteSurveillanceBoard } from '../components/dashboard/MinsanteSurveillanceBoard';
import { HospitalBrandLogo } from '../components/common/HospitalBrandLogo';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  Cell,
} from 'recharts';
import { Role } from '../types';
import { useSettings, useHospitalServices } from '../hooks/useSettings';
import { isModuleActiveAndAvailable } from '../src/config/modules';
import { getActiveTenantId } from '../src/utils/tenant';
import {
  useAdminDashboardData,
  AdminModuleKey,
  DashboardPeriod,
  DashboardKpi,
} from '../hooks/useAdminDashboardData';
import { GuideToggleButton } from '../components/guide/GuideToggleButton';

interface ModuleFilterDef {
  key: AdminModuleKey;
  label: string;
  role?: Role;
  icon: React.ElementType;
  color: string;
}

const ALL_MODULE_DEFS: ModuleFilterDef[] = [
  { key: 'overview', label: 'Vue Générale', icon: LayoutDashboard, color: '#2563eb' },
  { key: 'accueil', label: 'Accueil', role: Role.RECEPTION, icon: Users, color: '#0284c7' },
  { key: 'consultation', label: 'Consultation', role: Role.DOCTOR, icon: Stethoscope, color: '#4f46e5' },
  { key: 'urgences', label: 'Urgences', role: Role.URGENCE, icon: ShieldAlert, color: '#e11d48' },
  { key: 'hospitalisation', label: 'Hospitalisation', role: Role.INPATIENT, icon: BedDouble, color: '#6366f1' },
  { key: 'maternite', label: 'Maternité', role: Role.MATERNITY, icon: Baby, color: '#db2777' },
  { key: 'soins_infirmiers', label: 'Soins Infirmiers', role: Role.NURSE, icon: Syringe, color: '#0d9488' },
  { key: 'laboratoire', label: 'Laboratoire', role: Role.LAB, icon: Microscope, color: '#d97706' },
  { key: 'pharmacie', label: 'Pharmacie', role: Role.PHARMACY, icon: Pill, color: '#059669' },
  { key: 'caisse', label: 'Caisse', role: Role.CASHIER, icon: CreditCard, color: '#10b981' },
  { key: 'comptabilite', label: 'Comptabilité', role: Role.ACCOUNTANT, icon: TrendingUp, color: '#7c3aed' },
];

interface AdminDashboardPrefs {
  pinnedKeys: AdminModuleKey[];
  defaultModule: AdminModuleKey;
}

const ACCENT_STYLES: Record<
  DashboardKpi['accent'],
  { rim: string; iconBg: string; badge: string }
> = {
  blue: {
    rim: 'via-blue-500/60',
    iconBg: 'bg-blue-500/12 text-blue-600 dark:text-blue-400 border-blue-500/25',
    badge: 'bg-blue-500/15 text-blue-600 dark:text-blue-300',
  },
  emerald: {
    rim: 'via-emerald-500/60',
    iconBg: 'bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 border-emerald-500/25',
    badge: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300',
  },
  amber: {
    rim: 'via-amber-500/60',
    iconBg: 'bg-amber-500/12 text-amber-600 dark:text-amber-400 border-amber-500/25',
    badge: 'bg-amber-500/15 text-amber-600 dark:text-amber-300',
  },
  rose: {
    rim: 'via-rose-500/60',
    iconBg: 'bg-rose-500/12 text-rose-600 dark:text-rose-400 border-rose-500/25',
    badge: 'bg-rose-500/15 text-rose-600 dark:text-rose-300',
  },
  indigo: {
    rim: 'via-indigo-500/60',
    iconBg: 'bg-indigo-500/12 text-indigo-600 dark:text-indigo-400 border-indigo-500/25',
    badge: 'bg-indigo-500/15 text-indigo-600 dark:text-indigo-300',
  },
  teal: {
    rim: 'via-teal-500/60',
    iconBg: 'bg-teal-500/12 text-teal-600 dark:text-teal-400 border-teal-500/25',
    badge: 'bg-teal-500/15 text-teal-600 dark:text-teal-300',
  },
  violet: {
    rim: 'via-violet-500/60',
    iconBg: 'bg-violet-500/12 text-violet-600 dark:text-violet-400 border-violet-500/25',
    badge: 'bg-violet-500/15 text-violet-600 dark:text-violet-300',
  },
};

const BADGE_TONES: Record<string, string> = {
  emerald: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300 border-emerald-500/25',
  amber: 'bg-amber-500/15 text-amber-600 dark:text-amber-300 border-amber-500/25',
  rose: 'bg-rose-500/15 text-rose-600 dark:text-rose-300 border-rose-500/25',
  blue: 'bg-blue-500/15 text-blue-600 dark:text-blue-300 border-blue-500/25',
  indigo: 'bg-indigo-500/15 text-indigo-600 dark:text-indigo-300 border-indigo-500/25',
  slate: 'bg-slate-500/15 text-slate-600 dark:text-slate-300 border-slate-500/25',
};

const CHART_COLORS = ['#2563eb', '#10b981', '#6366f1', '#f59e0b', '#ec4899', '#06b6d4'];

const Dashboard: React.FC<{ theme: 'light' | 'dark'; user?: any }> = ({ theme, user }) => {
  const isDark = theme === 'dark';
  const { establishment } = useSettings();
  const { services: hospitalServices } = useHospitalServices();
  const activeTenantId = useMemo(() => getActiveTenantId(user, establishment), [user, establishment]);

  // Tenant-scoped active modules (Vue Générale + only modules activated for this hospital)
  const availableModules = useMemo(() => {
    return ALL_MODULE_DEFS.filter((m) => {
      if (m.key === 'overview') return true;
      if (!m.role) return true;
      return isModuleActiveAndAvailable(m.role, hospitalServices, establishment);
    });
  }, [hospitalServices, establishment]);

  // Per-Admin user preferences (pinned pills + default landing module)
  const prefsStorageKey = `smart_hosto_admin_dash_prefs_${user?.id || user?.username || 'default'}`;
  const [prefs, setPrefs] = useState<AdminDashboardPrefs>(() => {
    try {
      const raw = localStorage.getItem(prefsStorageKey);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed.pinnedKeys) && parsed.defaultModule) {
          return parsed;
        }
      }
    } catch {}
    return {
      pinnedKeys: ALL_MODULE_DEFS.map((m) => m.key),
      defaultModule: 'overview',
    };
  });

  const [activeModule, setActiveModule] = useState<AdminModuleKey>(prefs.defaultModule || 'overview');
  const [dashboardMode, setDashboardMode] = useState<'standard' | 'studio' | 'surveillance'>(() => {
    try {
      const saved = localStorage.getItem(`smart_hosto_admin_dash_mode_${user?.id || user?.username || 'default'}`);
      return saved === 'studio' ? 'studio' : 'standard';
    } catch {
      return 'standard';
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem(`smart_hosto_admin_dash_mode_${user?.id || user?.username || 'default'}`, dashboardMode);
    } catch {}
  }, [dashboardMode, user]);

  // Auto-enter Mode Studio IA when user clicks a Studio IA page directly from the Sidebar
  useEffect(() => {
    try {
      if (sessionStorage.getItem('smart_hosto_pending_studio_page')) {
        setDashboardMode('studio');
      }
    } catch {}
    const onSelectStudioPage = () => {
      setDashboardMode('studio');
    };
    window.addEventListener('smarthosto:studio-select-page', onSelectStudioPage);
    return () => window.removeEventListener('smarthosto:studio-select-page', onSelectStudioPage);
  }, []);
  const [period, setPeriod] = useState<DashboardPeriod>('today');
  const [customStart, setCustomStart] = useState<string>(() => {
    const d = new Date();
    d.setDate(d.getDate() - 7);
    return d.toISOString().split('T')[0];
  });
  const [customEnd, setCustomEnd] = useState<string>(() => new Date().toISOString().split('T')[0]);
  const [showCustomize, setShowCustomize] = useState(false);
  const [morphing, setMorphing] = useState(false);
  const popoverRef = useRef<HTMLDivElement | null>(null);

  // Save prefs on change
  useEffect(() => {
    try {
      localStorage.setItem(prefsStorageKey, JSON.stringify(prefs));
    } catch {}
  }, [prefs, prefsStorageKey]);

  // Ensure activeModule is still available for the current hospital
  useEffect(() => {
    if (!availableModules.some((m) => m.key === activeModule)) {
      setActiveModule('overview');
    }
  }, [availableModules, activeModule]);

  // Close customization popover on outside click
  useEffect(() => {
    if (!showCustomize) return;
    const onDown = (e: MouseEvent) => {
      if (popoverRef.current && !popoverRef.current.contains(e.target as Node)) {
        setShowCustomize(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [showCustomize]);

  const visiblePills = useMemo(() => {
    return availableModules.filter((m) => m.key === 'overview' || prefs.pinnedKeys.includes(m.key));
  }, [availableModules, prefs.pinnedKeys]);

  const handleSelectModule = (key: AdminModuleKey) => {
    if (key === activeModule) return;
    setMorphing(true);
    setActiveModule(key);
    window.setTimeout(() => setMorphing(false), 160);
  };

  const togglePinModule = (key: AdminModuleKey) => {
    if (key === 'overview') return;
    setPrefs((prev) => {
      const exists = prev.pinnedKeys.includes(key);
      const nextPinned = exists
        ? prev.pinnedKeys.filter((k) => k !== key)
        : [...prev.pinnedKeys, key];
      return {
        ...prev,
        pinnedKeys: nextPinned,
        defaultModule: !exists || prev.defaultModule !== key ? prev.defaultModule : 'overview',
      };
    });
  };

  const setDefaultModule = (key: AdminModuleKey) => {
    setPrefs((prev) => ({
      pinnedKeys: prev.pinnedKeys.includes(key) ? prev.pinnedKeys : [...prev.pinnedKeys, key],
      defaultModule: key,
    }));
  };

  const { viewModel, isLoading } = useAdminDashboardData(
    activeTenantId,
    activeModule,
    period,
    customStart,
    customEnd
  );

  const activeModuleDef = useMemo(
    () => ALL_MODULE_DEFS.find((m) => m.key === activeModule) || ALL_MODULE_DEFS[0],
    [activeModule]
  );
  const ActiveModIcon = activeModuleDef.icon;
  const showSkeleton = isLoading || morphing;

  return (
    <div className={`px-4 sm:px-6 py-3 max-w-[1600px] mx-auto min-h-[calc(100vh-16px)] flex flex-col gap-3 ${isDark ? 'text-zinc-100' : 'text-slate-900'}`}>
      {/* ===================================================================== */}
      {/* 1. COMPACT SINGLE-LINE TOP BAR (52px max)                             */}
      {/* ===================================================================== */}
      <header
        className={`relative h-[52px] px-4 rounded-2xl border flex items-center justify-between gap-3 shrink-0 z-30 ${
          isDark
            ? 'bg-gradient-to-b from-[#2f2f34] to-[#26262a] border-white/[0.17] shadow-[0_8px_24px_-6px_rgba(0,0,0,0.52),inset_0_1px_0_rgba(255,255,255,0.24)]'
            : 'bg-gradient-to-b from-white to-[#fafbfe] border-slate-300/85 shadow-[0_6px_18px_-5px_rgba(15,23,42,0.08),inset_0_1px_0_#ffffff]'
        }`}
      >
        {/* Left: Hospital Logo + Title + Active Hospital Badge */}
        <div className="flex items-center gap-2.5 min-w-0">
          <HospitalBrandLogo establishment={establishment} size="sm" isDark={isDark} />
          <h1 className="text-sm sm:text-[15px] font-bold tracking-tight truncate">
            Tableau de Bord Administration
          </h1>
          <span
            className={`hidden md:inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-lg text-[11px] font-semibold border truncate max-w-[200px] ${
              isDark
                ? 'bg-emerald-500/12 text-emerald-300 border-emerald-500/25'
                : 'bg-emerald-50 text-emerald-700 border-emerald-200'
            }`}
          >
            <Building2 size={11} className="shrink-0" />
            <span className="truncate">{establishment?.name || 'Établissement'}</span>
          </span>

          {/* Dual-Mode Segmented Switcher: Mode Standard | Mode Studio IA */}
          <div
            data-guide-title="Mode Standard / Mode Studio IA"
            data-guide-desc="Basculez entre le Tableau de Bord Standard et le Mode Studio IA (canevas 12 colonnes personnalisable + Assistant IA Flottant)."
            className={`inline-flex items-center p-0.5 rounded-lg border shrink-0 ${
              isDark ? 'bg-[#1f1f21] border-white/[0.07]' : 'bg-slate-100 border-slate-200'
            }`}
          >
            <button
              type="button"
              onClick={() => setDashboardMode('standard')}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-semibold transition-all cursor-pointer whitespace-nowrap ${
                dashboardMode === 'standard'
                  ? 'bg-[#0078d4] text-white'
                  : isDark
                  ? 'text-zinc-400 hover:text-white'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <BarChart3 size={12} />
              <span>Mode Standard</span>
            </button>
            <button
              type="button"
              onClick={() => setDashboardMode('studio')}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-semibold transition-all cursor-pointer whitespace-nowrap ${
                dashboardMode === 'studio'
                  ? 'bg-[#0078d4] text-white'
                  : isDark
                  ? 'text-[#60cdff] hover:text-white'
                  : 'text-[#0067c0] hover:text-[#005a9e]'
              }`}
            >
              <Sparkles size={12} />
              <span>Mode Studio IA</span>
            </button>
            <button
              type="button"
              onClick={() => setDashboardMode('surveillance')}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-semibold transition-all cursor-pointer whitespace-nowrap ${
                dashboardMode === 'surveillance'
                  ? 'bg-teal-600 text-white'
                  : isDark
                  ? 'text-teal-400 hover:text-white'
                  : 'text-teal-700 hover:text-teal-900'
              }`}
            >
              <ShieldAlert size={12} />
              <span>Surveillance MINSANTE</span>
            </button>
          </div>
        </div>

        {/* Right: Period Filter + Customize Popover + Guide Toggle */}
        <div className="flex items-center gap-2 shrink-0">
          {dashboardMode === 'standard' && (
          <div
            data-guide-title="Filtre de Période"
            data-guide-desc="Actualise tous les KPIs, graphiques et tableaux sur Aujourd'hui, 7 jours, 30 jours ou une plage de dates personnalisée."
            className={`flex items-center gap-0.5 p-0.5 rounded-lg border ${
              isDark ? 'bg-[#1f1f21] border-white/[0.07]' : 'bg-slate-100 border-slate-200'
            }`}
          >
            {(
              [
                { id: 'today', label: "Aujourd'hui" },
                { id: '7d', label: '7 jours' },
                { id: '30d', label: '30 jours' },
                { id: 'custom', label: 'Personnalisé' },
              ] as { id: DashboardPeriod; label: string }[]
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setPeriod(opt.id)}
                className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-all cursor-pointer whitespace-nowrap ${
                  period === opt.id
                    ? 'bg-[#0078d4] text-white'
                    : isDark
                    ? 'text-zinc-400 hover:text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
          )}

          {dashboardMode === 'standard' && period === 'custom' && (
            <div className="hidden xl:flex items-center gap-1.5">
              <input
                type="date"
                value={customStart}
                onChange={(e) => setCustomStart(e.target.value)}
                className={`h-8 px-2 rounded-lg text-[11px] font-semibold border ${
                  isDark ? 'bg-[#0b0d14] border-white/15 text-zinc-100' : 'bg-white border-slate-300 text-slate-800'
                }`}
              />
              <span className="text-xs opacity-50">→</span>
              <input
                type="date"
                value={customEnd}
                onChange={(e) => setCustomEnd(e.target.value)}
                className={`h-8 px-2 rounded-lg text-[11px] font-semibold border ${
                  isDark ? 'bg-[#0b0d14] border-white/15 text-zinc-100' : 'bg-white border-slate-300 text-slate-800'
                }`}
              />
            </div>
          )}

          {/* Customize Popover Trigger (Mode Standard only) */}
          {dashboardMode === 'standard' && (
          <div className="relative" ref={popoverRef}>
            <button
              type="button"
              onClick={() => setShowCustomize((v) => !v)}
              data-guide-title="Personnaliser le Cockpit"
              data-guide-desc="Permet d'épingler ou masquer des modules dans votre barre de filtres et de définir votre vue par défaut à l'ouverture."
              className={`h-8 px-2.5 rounded-xl border text-[11px] font-bold inline-flex items-center gap-1.5 transition-all cursor-pointer ${
                showCustomize
                  ? 'bg-blue-600 text-white border-blue-500'
                  : isDark
                  ? 'bg-zinc-800/90 text-zinc-200 border-white/15 hover:border-blue-400/50'
                  : 'bg-white text-slate-700 border-slate-200 hover:border-blue-400'
              }`}
              title="Personnaliser la barre de modules et la vue par défaut"
            >
              <Settings2 size={13} />
              <span className="hidden sm:inline">Personnaliser</span>
            </button>

            {showCustomize && (
              <div
                className={`absolute right-0 mt-2 w-80 rounded-2xl border p-4 shadow-2xl z-50 ${
                  isDark
                    ? 'bg-[#121624] border-white/15 text-zinc-100'
                    : 'bg-white border-slate-200 text-slate-900'
                }`}
              >
                <div className="flex items-center justify-between pb-2.5 mb-3 border-b border-slate-200 dark:border-white/10">
                  <div>
                    <p className="text-xs font-black uppercase tracking-wider">Personnaliser le Cockpit</p>
                    <p className="text-[11px] text-slate-500 dark:text-zinc-400">
                      Épinglez vos modules et choisissez la vue par défaut
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowCustomize(false)}
                    className="p-1 rounded-lg hover:bg-slate-100 dark:hover:bg-white/10 cursor-pointer"
                  >
                    <X size={14} />
                  </button>
                </div>

                {/* Default landing view selector */}
                <div className="mb-3">
                  <label className="block text-[11px] font-bold text-slate-500 dark:text-zinc-400 mb-1">
                    Vue par défaut à l’ouverture
                  </label>
                  <select
                    value={prefs.defaultModule}
                    onChange={(e) => setDefaultModule(e.target.value as AdminModuleKey)}
                    className={`w-full px-2.5 py-1.5 rounded-xl text-xs font-bold border ${
                      isDark
                        ? 'bg-[#0a0d16] border-white/15 text-white'
                        : 'bg-slate-50 border-slate-200 text-slate-900'
                    }`}
                  >
                    {availableModules.map((m) => (
                      <option key={m.key} value={m.key}>
                        {m.label}
                      </option>
                    ))}
                  </select>
                </div>

                {/* Pin / unpin module pills */}
                <div className="space-y-1 max-h-56 overflow-y-auto pr-1">
                  <p className="text-[11px] font-bold text-slate-500 dark:text-zinc-400 mb-1">
                    Modules épinglés ({visiblePills.length}/{availableModules.length})
                  </p>
                  {availableModules.map((mod) => {
                    const isPinned = mod.key === 'overview' || prefs.pinnedKeys.includes(mod.key);
                    const Icon = mod.icon;
                    return (
                      <button
                        key={mod.key}
                        type="button"
                        disabled={mod.key === 'overview'}
                        onClick={() => togglePinModule(mod.key)}
                        className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-xl text-xs font-bold transition-colors ${
                          mod.key === 'overview'
                            ? 'opacity-60 cursor-default'
                            : isDark
                            ? 'hover:bg-white/5 cursor-pointer'
                            : 'hover:bg-slate-100 cursor-pointer'
                        }`}
                      >
                        <span className="flex items-center gap-2">
                          <Icon size={14} style={{ color: mod.color }} />
                          <span>{mod.label}</span>
                        </span>
                        {isPinned ? (
                          <span className="inline-flex items-center gap-1 text-[10px] text-emerald-500 font-extrabold">
                            <Pin size={11} /> Épinglé
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-[10px] text-slate-400 font-semibold">
                            <PinOff size={11} /> Masqué
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
          )}

          <GuideToggleButton variant="compact" theme={theme} />
        </div>
      </header>

      {dashboardMode === 'studio' ? (
        <AdminStudioWorkspace
          tenantId={activeTenantId}
          userId={String(user?.id || user?.username || 'admin')}
          hospitalName={establishment?.name || 'Établissement'}
          isDark={isDark}
        />
      ) : dashboardMode === 'surveillance' ? (
        <MinsanteSurveillanceBoard
          tenantId={activeTenantId}
          hospitalName={establishment?.name || 'Établissement'}
          user={user}
          establishment={establishment}
          isDark={isDark}
        />
      ) : (
      <>

      {/* Mobile custom date range row if selected */}
      {period === 'custom' && (
        <div className="flex xl:hidden items-center gap-2 px-1">
          <Calendar size={14} className="text-blue-500" />
          <input
            type="date"
            value={customStart}
            onChange={(e) => setCustomStart(e.target.value)}
            className={`h-8 px-2 rounded-lg text-xs font-semibold border ${
              isDark ? 'bg-[#0b0d14] border-white/15 text-zinc-100' : 'bg-white border-slate-300 text-slate-800'
            }`}
          />
          <span className="text-xs opacity-60">→</span>
          <input
            type="date"
            value={customEnd}
            onChange={(e) => setCustomEnd(e.target.value)}
            className={`h-8 px-2 rounded-lg text-xs font-semibold border ${
              isDark ? 'bg-[#0b0d14] border-white/15 text-zinc-100' : 'bg-white border-slate-300 text-slate-800'
            }`}
          />
        </div>
      )}

      {/* ===================================================================== */}
      {/* 2. CUSTOMIZABLE MODULE FILTER BAR (Tenant-Scoped Single Row)          */}
      {/* ===================================================================== */}
      <nav
        aria-label="Filtrer par module"
        data-guide-title="Filtres par Module"
        data-guide-desc="Cliquez sur un module activé pour transformer instantanément les 4 KPIs, le graphique et le tableau en vue spécialisée."
        className="flex items-center gap-1.5 overflow-x-auto pb-0.5 shrink-0 no-scrollbar"
      >
        {visiblePills.map((mod) => {
          const Icon = mod.icon;
          const isActive = activeModule === mod.key;
          return (
            <button
              key={mod.key}
              type="button"
              onClick={() => handleSelectModule(mod.key)}
              className={`inline-flex items-center gap-1.5 h-8 px-3 rounded-lg text-xs font-semibold border transition-all shrink-0 cursor-pointer ${
                isActive
                  ? 'bg-[#0078d4] text-white border-[#3b9eff]/50'
                  : isDark
                  ? 'bg-[#2b2b2e] text-zinc-300 border-white/[0.07] hover:bg-[#323236] hover:text-white'
                  : 'bg-white text-slate-700 border-slate-200/90 hover:border-[#0078d4]/50 hover:text-[#0067c0]'
              }`}
            >
              <Icon size={13} style={{ color: isActive ? '#ffffff' : mod.color }} />
              <span>{mod.label}</span>
              {prefs.defaultModule === mod.key && !isActive && (
                <Check size={11} className="text-emerald-500" />
              )}
            </button>
          );
        })}

        {activeModuleDef.role && (
          <button
            type="button"
            onClick={() =>
              window.dispatchEvent(new CustomEvent('change-module', { detail: activeModuleDef.role }))
            }
            className={`ml-auto inline-flex items-center gap-1 h-8 px-3 rounded-xl text-xs font-bold border shrink-0 transition-all cursor-pointer ${
              isDark
                ? 'bg-white/5 text-blue-300 border-blue-400/25 hover:bg-blue-500/15'
                : 'bg-blue-50 text-blue-700 border-blue-200 hover:bg-blue-100'
            }`}
          >
            <span>Ouvrir {activeModuleDef.label}</span>
            <ArrowUpRight size={13} />
          </button>
        )}
      </nav>

      {/* ===================================================================== */}
      {/* 3. STRICT 4-CARD KPI GRID (Identical Fixed Height, Zero Wrapping)     */}
      {/* ===================================================================== */}
      <section
        data-guide-title="4 Indicateurs Clés (KPI)"
        data-guide-desc="Compteurs temps réel calculés sur les données de l'établissement et la période choisie. S'adaptent automatiquement au module filtré."
        className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5 shrink-0"
      >
        {viewModel.kpis.map((kpi, idx) => {
          const st = ACCENT_STYLES[kpi.accent] || ACCENT_STYLES.blue;
          return (
            <div
              key={`${activeModule}-kpi-${idx}`}
              className={`relative h-[96px] px-4 py-3 rounded-[20px] border overflow-hidden flex flex-col justify-between transition-all ${
                isDark
                  ? 'bg-gradient-to-b from-[#2f2f34] to-[#26262a] border-white/[0.17] hover:border-[#60cdff]/45 shadow-[0_10px_26px_-6px_rgba(0,0,0,0.52),inset_0_1px_0_rgba(255,255,255,0.22)]'
                  : 'bg-gradient-to-b from-white to-[#fafbfe] border-slate-300/85 hover:border-[#0078d4]/50 shadow-[0_8px_22px_-6px_rgba(15,23,42,0.08),inset_0_1px_0_#ffffff]'
              }`}
            >
              {/* Subtle top specular accent line */}
              <div
                className={`absolute inset-x-4 top-0 h-[1.5px] bg-gradient-to-r from-transparent ${st.rim} to-transparent pointer-events-none`}
              />

              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-zinc-400 truncate">
                  {kpi.label}
                </span>
                <span className={`w-7 h-7 rounded-lg border flex items-center justify-center shrink-0 ${st.iconBg}`}>
                  <ActiveModIcon size={14} />
                </span>
              </div>

              {showSkeleton ? (
                <div className="space-y-1.5 animate-pulse">
                  <div className="h-6 w-24 rounded-md bg-slate-200 dark:bg-white/10" />
                  <div className="h-3 w-36 rounded bg-slate-100 dark:bg-white/5" />
                </div>
              ) : (
                <div>
                  <div className="flex items-baseline justify-between gap-2">
                    <p className="text-xl sm:text-2xl font-black tracking-tight tabular-nums truncate">
                      {kpi.value}
                    </p>
                    {kpi.badge && (
                      <span className={`px-1.5 py-0.5 rounded-md text-[10px] font-extrabold ${st.badge}`}>
                        {kpi.badge}
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] font-medium text-slate-500 dark:text-zinc-400 truncate mt-0.5">
                    {kpi.sublabel}
                  </p>
                </div>
              )}
            </div>
          );
        })}
      </section>

      {/* ===================================================================== */}
      {/* 4. MAIN CHARTS & OPERATIONAL DETAIL TABLE (>=70% OF VIEWPORT)         */}
      {/* ===================================================================== */}
      <section className="flex-1 grid grid-cols-1 lg:grid-cols-12 gap-4 min-h-[420px]">
        {/* Left Panel (5 cols): Primary Breakdown Chart */}
        <div
          data-guide-title="Graphique Analytique"
          data-guide-desc="Répartition visuelle temps réel (recettes par service, activité médecins, triage, standing chambres ou stocks) sur la période active."
          className={`lg:col-span-5 rounded-[20px] border p-4 flex flex-col min-h-[380px] ${
            isDark
              ? 'bg-gradient-to-b from-[#2f2f34] to-[#26262a] border-white/[0.17] shadow-[0_12px_30px_-6px_rgba(0,0,0,0.55),inset_0_1px_0_rgba(255,255,255,0.22)]'
              : 'bg-gradient-to-b from-white to-[#fafbfe] border-slate-300/85 shadow-[0_8px_24px_-6px_rgba(15,23,42,0.08),inset_0_1px_0_#ffffff]'
          }`}
        >
          <div className="flex items-center justify-between gap-2 mb-3 shrink-0">
            <div className="min-w-0">
              <h2 className="text-sm font-black tracking-tight flex items-center gap-2 truncate">
                <BarChart3 size={15} className="text-blue-500 shrink-0" />
                <span className="truncate">{viewModel.chartTitle}</span>
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-zinc-400 truncate">
                {viewModel.chartSubtitle}
              </p>
            </div>
            <span className="text-[10px] font-extrabold uppercase tracking-wider px-2 py-0.5 rounded-md bg-blue-500/10 text-blue-600 dark:text-blue-300 shrink-0">
              {activeModuleDef.label}
            </span>
          </div>

          <div className="flex-1 min-h-[280px] w-full flex items-center justify-center">
            {showSkeleton ? (
              <div className="w-full h-full flex items-end gap-3 px-4 pb-4 animate-pulse">
                {[55, 80, 40, 68, 50].map((h, i) => (
                  <div
                    key={i}
                    style={{ height: `${h}%` }}
                    className="flex-1 rounded-t-xl bg-slate-200 dark:bg-white/10"
                  />
                ))}
              </div>
            ) : viewModel.chartData.length === 0 || viewModel.chartData.every((d) => d.value === 0) ? (
              <div className="text-center px-6 py-10">
                <BarChart3 size={28} className="mx-auto text-slate-400 dark:text-zinc-600 mb-2" />
                <p className="text-xs font-bold text-slate-500 dark:text-zinc-400">
                  Aucune donnée chiffrée sur cette période
                </p>
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={viewModel.chartData}
                  margin={{ top: 10, right: 12, left: -12, bottom: 8 }}
                >
                  <CartesianGrid
                    strokeDasharray="3 3"
                    vertical={false}
                    stroke={isDark ? 'rgba(255,255,255,0.08)' : '#e2e8f0'}
                  />
                  <XAxis
                    dataKey="name"
                    tick={{ fill: isDark ? '#94a3b8' : '#64748b', fontSize: 11, fontWeight: 600 }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <YAxis
                    tick={{ fill: isDark ? '#94a3b8' : '#64748b', fontSize: 11 }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip
                    cursor={{ fill: isDark ? 'rgba(255,255,255,0.04)' : 'rgba(15,23,42,0.04)' }}
                    contentStyle={{
                      backgroundColor: isDark ? '#0f172a' : '#ffffff',
                      borderColor: isDark ? 'rgba(255,255,255,0.15)' : '#e2e8f0',
                      borderRadius: '12px',
                      fontSize: '12px',
                      fontWeight: 700,
                      color: isDark ? '#f8fafc' : '#0f172a',
                    }}
                    formatter={(val: any) => [
                      `${Number(val).toLocaleString('fr-FR')}${viewModel.chartValueSuffix || ''}`,
                      viewModel.chartTitle,
                    ]}
                  />
                  <Bar dataKey="value" radius={[8, 8, 0, 0]} maxBarSize={44}>
                    {viewModel.chartData.map((entry, idx) => (
                      <Cell
                        key={`bar-${idx}`}
                        fill={entry.color || CHART_COLORS[idx % CHART_COLORS.length]}
                      />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>

        {/* Right Panel (7 cols): Operational Detail Table */}
        <div
          data-guide-title="Tableau Opérationnel Temps Réel"
          data-guide-desc="Liste détaillée des activités prioritaires du module sélectionné avec montants, horodatage, agent responsable et badges de statut."
          className={`lg:col-span-7 rounded-[20px] border p-4 flex flex-col min-h-[380px] overflow-hidden ${
            isDark
              ? 'bg-gradient-to-b from-[#2f2f34] to-[#26262a] border-white/[0.17] shadow-[0_12px_30px_-6px_rgba(0,0,0,0.55),inset_0_1px_0_rgba(255,255,255,0.22)]'
              : 'bg-gradient-to-b from-white to-[#fafbfe] border-slate-300/85 shadow-[0_8px_24px_-6px_rgba(15,23,42,0.08),inset_0_1px_0_#ffffff]'
          }`}
        >
          <div className="flex items-center justify-between gap-2 mb-3 shrink-0">
            <div className="min-w-0">
              <h2 className="text-sm font-black tracking-tight flex items-center gap-2 truncate">
                <Table2 size={15} className="text-emerald-500 shrink-0" />
                <span className="truncate">{viewModel.tableTitle}</span>
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-zinc-400 truncate">
                {viewModel.tableSubtitle}
              </p>
            </div>
            <span className="text-[11px] font-extrabold tabular-nums px-2 py-0.5 rounded-md bg-slate-100 dark:bg-white/10 text-slate-600 dark:text-zinc-300 shrink-0">
              {viewModel.rows.length} ligne{viewModel.rows.length > 1 ? 's' : ''}
            </span>
          </div>

          <div className="flex-1 overflow-auto rounded-xl border border-slate-200/80 dark:border-white/10">
            {showSkeleton ? (
              <div className="p-4 space-y-2.5 animate-pulse">
                {[1, 2, 3, 4, 5].map((n) => (
                  <div key={n} className="h-9 rounded-lg bg-slate-100 dark:bg-white/5" />
                ))}
              </div>
            ) : viewModel.rows.length === 0 ? (
              <div className="h-full min-h-[240px] flex flex-col items-center justify-center text-center p-6">
                <Table2 size={28} className="text-slate-400 dark:text-zinc-600 mb-2" />
                <p className="text-xs font-bold text-slate-500 dark:text-zinc-400">
                  {viewModel.emptyMessage}
                </p>
              </div>
            ) : (
              <table className="w-full text-left border-collapse">
                <thead
                  className={`sticky top-0 z-10 text-[11px] font-bold uppercase tracking-wider border-b ${
                    isDark
                      ? 'bg-[#242426] text-zinc-400 border-white/[0.07]'
                      : 'bg-slate-50 text-slate-500 border-slate-200'
                  }`}
                >
                  <tr>
                    {viewModel.columns.map((col) => (
                      <th
                        key={col.key}
                        className={`px-3.5 py-2.5 whitespace-nowrap ${
                          col.align === 'right'
                            ? 'text-right'
                            : col.align === 'center'
                            ? 'text-center'
                            : 'text-left'
                        }`}
                      >
                        {col.label}
                      </th>
                    ))}
                    <th className="px-3.5 py-2.5 text-right whitespace-nowrap">Statut</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-white/8 text-xs">
                  {viewModel.rows.map((row) => (
                    <tr
                      key={row.id}
                      className={`transition-colors ${
                        isDark ? 'hover:bg-white/[0.03]' : 'hover:bg-slate-50/80'
                      }`}
                    >
                      {viewModel.columns.map((col, cIdx) => (
                        <td
                          key={col.key}
                          className={`px-3.5 py-2.5 whitespace-nowrap ${
                            cIdx === 0 ? 'font-bold' : 'font-medium text-slate-600 dark:text-zinc-300'
                          } ${
                            col.align === 'right'
                              ? 'text-right tabular-nums'
                              : col.align === 'center'
                              ? 'text-center tabular-nums'
                              : 'text-left'
                          }`}
                        >
                          <span className="block truncate max-w-[200px]">
                            {row.cells[col.key] ?? '—'}
                          </span>
                        </td>
                      ))}
                      <td className="px-3.5 py-2.5 text-right whitespace-nowrap">
                        {row.badge ? (
                          <span
                            className={`inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-extrabold border ${
                              BADGE_TONES[row.badge.tone] || BADGE_TONES.slate
                            }`}
                          >
                            {row.badge.text}
                          </span>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      </section>
      </>
      )}
    </div>
  );
};

export default Dashboard;
