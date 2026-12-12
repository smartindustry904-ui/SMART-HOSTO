import React, { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Avatar } from '../components/common/Avatar';
import { HospitalBrandLogo } from '../components/common/HospitalBrandLogo';
import { useHospitalBranding } from '../src/utils/hospitalBranding';
import { getActiveTenantId } from '../src/utils/tenant';
import {
  Users,
  Stethoscope,
  BedDouble,
  Baby,
  Pill,
  CreditCard,
  LayoutDashboard,
  Settings,
  Activity,
  ShieldAlert,
  Microscope,
  TrendingUp,
  ChevronRight,
  ChevronLeft,
  LogOut,
  Heart,
  Loader2,
  Sparkles,
  Home,
  Search,
  X,
  Sun,
  Moon,
  Bell,
  BriefcaseMedical,
  Building2,
  ArrowUpRight,
  Handshake,
} from 'lucide-react';
import { useFestiveAmbiance } from '../contexts/FestiveAmbianceContext';
import { FestiveToggleButton } from '../components/festive/FestiveToggleButton';
import { WinterNightBackdrop } from '../components/festive/WinterNightBackdrop';
import { DesktopNotificationToggle } from '../components/common/DesktopNotificationToggle';
import { GuideToggleButton } from '../components/guide/GuideToggleButton';
import { Role, User } from '../types';
import { useSystemAlerts } from '../hooks/useSystemAlerts';
import { SystemAlertsDropdown } from '../components/SystemAlertsDropdown';
import { useHospitalServices, useSettings } from '../hooks/useSettings';
import {
  CANONICAL_MODULES,
  CanonicalModule,
  isModuleActiveAndAvailable,
  isUserAuthorizedForModule,
} from '../src/config/modules';
import { useCustomRoles } from '../hooks/useCustomRoles';
import { clampSidebarIconSize, getStoredSidebarIconSize } from '../constants/themes';

interface ModuleSelectorProps {
  user: User;
  onSelectModule: (role: Role) => void;
  onLogout: () => void;
  onOpenProfile?: () => void;
  theme: 'light' | 'dark';
  toggleTheme: () => void;
}

type RailCategory = 'home' | 'clinical' | 'technical' | 'finance' | 'direction';

interface ModuleVisualTheme {
  category: Exclude<RailCategory, 'home'>;
  categoryLabel: string;
  badgeCode: string;
  heroBg: string;
  orbBg: string;
  iconBg: string;
  featureBg: string;
  accentHex: string;
  tagline: string;
}

const CLINICAL_ROLES = new Set<string>([
  Role.RECEPTION,
  Role.DOCTOR,
  Role.NURSE,
  Role.INPATIENT,
  Role.URGENCE,
  Role.MATERNITY,
]);

const TECHNICAL_ROLES = new Set<string>([Role.LAB, Role.PHARMACY]);
const FINANCE_ROLES = new Set<string>([Role.CASHIER, Role.ACCOUNTANT]);
const DIRECTION_ROLES = new Set<string>([Role.ADMIN, 'SETTING']);

const MODULE_VISUALS: Record<string, ModuleVisualTheme> = {
  [Role.RECEPTION]: {
    category: 'clinical',
    categoryLabel: 'Parcours Clinique',
    badgeCode: 'ACC',
    heroBg: 'from-[#0066d6] via-[#0142a8] to-[#00256e]',
    orbBg: 'from-[#2da4ff] to-[#0058d6]',
    iconBg: 'from-[#1a8cff] to-[#005ad6]',
    featureBg: 'from-[#0284c7] via-[#1d4ed8] to-[#1e1b4b]',
    accentHex: '#2da4ff',
    tagline: 'Enregistrement rapide, files temps réel & confirmation WhatsApp',
  },
  [Role.DOCTOR]: {
    category: 'clinical',
    categoryLabel: 'Parcours Clinique',
    badgeCode: 'MED',
    heroBg: 'from-[#2563eb] via-[#1e40af] to-[#172554]',
    orbBg: 'from-[#60a5fa] to-[#2563eb]',
    iconBg: 'from-[#4f46e5] to-[#312e81]',
    featureBg: 'from-[#4f46e5] via-[#3730a3] to-[#0f172a]',
    accentHex: '#6366f1',
    tagline: 'Dossier médical unifié, diagnostics & ordonnances numériques',
  },
  [Role.NURSE]: {
    category: 'clinical',
    categoryLabel: 'Parcours Clinique',
    badgeCode: 'SOI',
    heroBg: 'from-[#0d9488] via-[#0f766e] to-[#042f2e]',
    orbBg: 'from-[#2dd4bf] to-[#0d9488]',
    iconBg: 'from-[#14b8a6] to-[#0f766e]',
    featureBg: 'from-[#0d9488] via-[#0369a1] to-[#082f49]',
    accentHex: '#14b8a6',
    tagline: 'Triage infirmier, constantes vitales & soins ambulatoires',
  },
  [Role.INPATIENT]: {
    category: 'clinical',
    categoryLabel: 'Parcours Clinique',
    badgeCode: 'HOS',
    heroBg: 'from-[#4338ca] via-[#312e81] to-[#17153b]',
    orbBg: 'from-[#818cf8] to-[#4338ca]',
    iconBg: 'from-[#6366f1] to-[#3730a3]',
    featureBg: 'from-[#6366f1] via-[#4338ca] to-[#1e1b4b]',
    accentHex: '#818cf8',
    tagline: 'Gestion temps réel des lits, séjours & surveillance clinique',
  },
  [Role.URGENCE]: {
    category: 'clinical',
    categoryLabel: 'Soins Critiques',
    badgeCode: 'URG',
    heroBg: 'from-[#e11d48] via-[#9f1239] to-[#4c0519]',
    orbBg: 'from-[#fb7185] to-[#e11d48]',
    iconBg: 'from-[#f43f5e] to-[#be123c]',
    featureBg: 'from-[#e11d48] via-[#b91c1c] to-[#450a0a]',
    accentHex: '#f43f5e',
    tagline: 'Triage prioritaire immédiat & prise en charge vitale',
  },
  [Role.MATERNITY]: {
    category: 'clinical',
    categoryLabel: 'Mère & Enfant',
    badgeCode: 'MAT',
    heroBg: 'from-[#db2777] via-[#9d174d] to-[#500724]',
    orbBg: 'from-[#f472b6] to-[#db2777]',
    iconBg: 'from-[#ec4899] to-[#be185d]',
    featureBg: 'from-[#ec4899] via-[#a21caf] to-[#3b0764]',
    accentHex: '#ec4899',
    tagline: 'Consultations prénatales, accouchements & suivi post-partum',
  },
  [Role.LAB]: {
    category: 'technical',
    categoryLabel: 'Plateau Technique',
    badgeCode: 'LAB',
    heroBg: 'from-[#d97706] via-[#92400e] to-[#451a03]',
    orbBg: 'from-[#fbbf24] to-[#d97706]',
    iconBg: 'from-[#f59e0b] to-[#b45309]',
    featureBg: 'from-[#f59e0b] via-[#c2410c] to-[#431407]',
    accentHex: '#f59e0b',
    tagline: 'Paillasse biomédicale, saisie & validation des résultats',
  },
  [Role.PHARMACY]: {
    category: 'technical',
    categoryLabel: 'Plateau Technique',
    badgeCode: 'PHR',
    heroBg: 'from-[#059669] via-[#047857] to-[#022c22]',
    orbBg: 'from-[#34d399] to-[#059669]',
    iconBg: 'from-[#10b981] to-[#047857]',
    featureBg: 'from-[#10b981] via-[#0f766e] to-[#042f2e]',
    accentHex: '#10b981',
    tagline: 'Dispensation sécurisée, inventaire & alertes de stock',
  },
  [Role.CASHIER]: {
    category: 'finance',
    categoryLabel: 'Finances & Recettes',
    badgeCode: 'CAI',
    heroBg: 'from-[#16a34a] via-[#15803d] to-[#052e16]',
    orbBg: 'from-[#4ade80] to-[#16a34a]',
    iconBg: 'from-[#22c55e] to-[#15803d]',
    featureBg: 'from-[#22c55e] via-[#047857] to-[#064e3b]',
    accentHex: '#22c55e',
    tagline: 'Facturation instantanée, encaissements & reçus patients',
  },
  [Role.ACCOUNTANT]: {
    category: 'finance',
    categoryLabel: 'Finances & RH',
    badgeCode: 'CPT',
    heroBg: 'from-[#ea580c] via-[#9a3412] to-[#431407]',
    orbBg: 'from-[#fb923c] to-[#ea580c]',
    iconBg: 'from-[#f97316] to-[#c2410c]',
    featureBg: 'from-[#f97316] via-[#b45309] to-[#451a03]',
    accentHex: '#f97316',
    tagline: 'Trésorerie, rapprochements bancaires & gestion RH',
  },
  [Role.PARTENAIRES]: {
    category: 'finance',
    categoryLabel: 'Conventions & Assurances',
    badgeCode: 'PRT',
    heroBg: 'from-[#4f46e5] via-[#3730a3] to-[#1e1b4b]',
    orbBg: 'from-[#818cf8] to-[#4f46e5]',
    iconBg: 'from-[#6366f1] to-[#4338ca]',
    featureBg: 'from-[#6366f1] via-[#3730a3] to-[#1e1b4b]',
    accentHex: '#6366f1',
    tagline: 'Assurances, entreprises, ONG, règles d’avantages (%) & suivi créances',
  },
  [Role.ADMIN]: {
    category: 'direction',
    categoryLabel: 'Pilotage & IA',
    badgeCode: 'BI+',
    heroBg: 'from-[#0067d5] via-[#003f9a] to-[#001d54]',
    orbBg: 'from-[#38bdf8] to-[#0284c7]',
    iconBg: 'from-[#0ea5e9] to-[#0369a1]',
    featureBg: 'from-[#0284c7] via-[#1d4ed8] to-[#0f172a]',
    accentHex: '#38bdf8',
    tagline: 'Indicateurs temps réel, studio analytique & copilote IA',
  },
  ['SETTING']: {
    category: 'direction',
    categoryLabel: 'Administration SIH',
    badgeCode: 'CFG',
    heroBg: 'from-[#334155] via-[#1e293b] to-[#090d16]',
    orbBg: 'from-[#94a3b8] to-[#475569]',
    iconBg: 'from-[#475569] to-[#1e293b]',
    featureBg: 'from-[#475569] via-[#334155] to-[#0f172a]',
    accentHex: '#94a3b8',
    tagline: 'Services, utilisateurs, WhatsApp Business & référentiels',
  },
};

const DEFAULT_VISUAL: ModuleVisualTheme = {
  category: 'clinical',
  categoryLabel: 'Module SIH',
  badgeCode: 'SIH',
  heroBg: 'from-[#0066d6] via-[#0142a8] to-[#00256e]',
  orbBg: 'from-[#38bdf8] to-[#0284c7]',
  iconBg: 'from-[#2563eb] to-[#1d4ed8]',
  featureBg: 'from-[#2563eb] via-[#1e40af] to-[#0f172a]',
  accentHex: '#3b82f6',
  tagline: 'Espace opérationnel SmartHosto connecté en temps réel',
};

const ModuleSelector: React.FC<ModuleSelectorProps> = ({
  user,
  onSelectModule,
  onLogout,
  onOpenProfile,
  theme,
  toggleTheme,
}) => {
  const { isFestive } = useFestiveAmbiance();
  const isDark = theme === 'dark' || isFestive;
  const [searchTerm, setSearchTerm] = useState('');
  const [activeCategory, setActiveCategory] = useState<RailCategory>('home');
  const [showAlerts, setShowAlerts] = useState(false);
  const [heroIndex, setHeroIndex] = useState(0);
  const [heroPaused, setHeroPaused] = useState(false);

  const { alerts, criticalCount, totalCount, navigateToAlert } = useSystemAlerts(user);
  const { services, loading: servicesLoading } = useHospitalServices();
  const { establishment } = useSettings();
  const hospitalBranding = useHospitalBranding(establishment, getActiveTenantId(user, establishment));
  const { roles: customRoles } = useCustomRoles(user);
  const [sidebarIconSize, setSidebarIconSize] = useState<number>(() =>
    establishment?.sidebarIconSize
      ? clampSidebarIconSize(establishment.sidebarIconSize)
      : getStoredSidebarIconSize()
  );

  useEffect(() => {
    if (establishment?.sidebarIconSize) {
      setSidebarIconSize(clampSidebarIconSize(establishment.sidebarIconSize));
    }
  }, [establishment?.sidebarIconSize]);

  useEffect(() => {
    const onPrefs = (e: any) => {
      if (e?.detail?.sidebarIconSize) {
        setSidebarIconSize(clampSidebarIconSize(e.detail.sidebarIconSize));
      } else {
        setSidebarIconSize(getStoredSidebarIconSize());
      }
    };
    window.addEventListener('appearance-prefs-updated', onPrefs);
    return () => window.removeEventListener('appearance-prefs-updated', onPrefs);
  }, []);

  const moduleIcons: Record<string, any> = {
    [Role.RECEPTION]: Users,
    [Role.NURSE]: Heart,
    [Role.INPATIENT]: BedDouble,
    [Role.CASHIER]: CreditCard,
    [Role.DOCTOR]: Stethoscope,
    [Role.URGENCE]: ShieldAlert,
    [Role.MATERNITY]: Baby,
    [Role.LAB]: Microscope,
    [Role.PHARMACY]: Pill,
    [Role.ACCOUNTANT]: TrendingUp,
    [Role.PARTENAIRES]: Handshake,
    [Role.SUPER_ADMIN]: ShieldAlert,
    ['SETTING']: Settings,
    [Role.ADMIN]: LayoutDashboard,
  };

  // All strictly authorized & active modules (before search/category filters)
  const authorizedModules = useMemo<CanonicalModule[]>(() => {
    return CANONICAL_MODULES.filter((m) => {
      if (m.role === Role.SUPER_ADMIN || m.id === 'super_admin') return false;
      if (m.role === Role.PARTENAIRES || m.id === 'partenaires') return false;
      if (m.status !== 'IMPLEMENTED') return false;
      if (!isModuleActiveAndAvailable(m.role, services, establishment)) return false;
      return isUserAuthorizedForModule(user, m.role, customRoles);
    });
  }, [services, user, customRoles]);

  // Filtered list: when typing in the search bar, ALWAYS search globally across ALL authorized modules
  // (never restricted to the currently selected rail category)
  const filteredModules = useMemo<CanonicalModule[]>(() => {
    const norm = (s?: string) =>
      String(s || '')
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .trim();
    const q = norm(searchTerm);
    return authorizedModules.filter((m) => {
      if (q) {
        const visual = MODULE_VISUALS[m.role as string] || DEFAULT_VISUAL;
        const haystack = norm(
          `${m.label || ''} ${m.description || ''} ${visual.categoryLabel} ${visual.tagline} ${visual.badgeCode} ${m.role || ''}`
        );
        return haystack.includes(q);
      }
      if (activeCategory === 'clinical') return CLINICAL_ROLES.has(m.role as string);
      if (activeCategory === 'technical') return TECHNICAL_ROLES.has(m.role as string);
      if (activeCategory === 'finance') return FINANCE_ROLES.has(m.role as string);
      if (activeCategory === 'direction') return DIRECTION_ROLES.has(m.role as string);
      return true;
    });
  }, [authorizedModules, searchTerm, activeCategory]);

  // Directory buckets for the bottom two-column Fluent Mica panels
  const clinicalModules = useMemo(
    () => authorizedModules.filter((m) => CLINICAL_ROLES.has(m.role as string)),
    [authorizedModules]
  );

  const opsAndDirectionModules = useMemo(
    () => authorizedModules.filter((m) => !CLINICAL_ROLES.has(m.role as string)),
    [authorizedModules]
  );

  // Curated Bento picks (spotlight top-right, 2 colorful cards bottom-right, hero carousel left)
  const { heroSlides, spotlightModule, featureCards } = useMemo(() => {
    if (authorizedModules.length === 0) {
      return {
        heroSlides: [] as CanonicalModule[],
        spotlightModule: null as CanonicalModule | null,
        featureCards: [] as CanonicalModule[],
      };
    }

    // Top-right obsidian spotlight (like ChatGPT card): prioritize Admin BI Copilot or Reception/Doctor
    const spotlightPriority: Array<Role | string> = [
      Role.ADMIN,
      Role.DOCTOR,
      Role.PHARMACY,
      Role.CASHIER,
      Role.RECEPTION,
    ];
    let spotlight: CanonicalModule | null = null;
    if (authorizedModules.length >= 2) {
      for (const r of spotlightPriority) {
        const found = authorizedModules.find((m) => m.role === r);
        if (found) {
          spotlight = found;
          break;
        }
      }
      if (!spotlight) spotlight = authorizedModules[1];
    }

    // Hero carousel slides (like Zoom Workplace blue showcase): distinct from spotlight when possible
    const heroPriority: Array<Role | string> = [
      Role.RECEPTION,
      Role.DOCTOR,
      Role.URGENCE,
      Role.INPATIENT,
      Role.PHARMACY,
      Role.LAB,
      Role.CASHIER,
      Role.MATERNITY,
      Role.ADMIN,
      'SETTING',
    ];
    const orderedForHero = [...authorizedModules].sort((a, b) => {
      const ia = heroPriority.indexOf(a.role);
      const ib = heroPriority.indexOf(b.role);
      return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
    });
    const slides = orderedForHero
      .filter((m) => !spotlight || m.id !== spotlight.id)
      .slice(0, 6);
    const finalSlides = slides.length > 0 ? slides : orderedForHero.slice(0, 1);

    // Bottom-right 2 vibrant feature cards (like Minecraft Dungeons & Fortnite)
    const featurePriority: Array<Role | string> = [
      Role.URGENCE,
      Role.PHARMACY,
      Role.INPATIENT,
      Role.LAB,
      Role.MATERNITY,
      Role.CASHIER,
      Role.NURSE,
      Role.ACCOUNTANT,
      'SETTING',
    ];
    const usedPrimaryId = finalSlides[0]?.id;
    const candidates = [...authorizedModules]
      .filter((m) => m.id !== spotlight?.id && m.id !== usedPrimaryId)
      .sort((a, b) => {
        const ia = featurePriority.indexOf(a.role);
        const ib = featurePriority.indexOf(b.role);
        return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
      });

    return {
      heroSlides: finalSlides,
      spotlightModule: spotlight,
      featureCards: candidates.slice(0, 2),
    };
  }, [authorizedModules]);

  // Keep heroIndex in bounds
  useEffect(() => {
    if (heroIndex >= heroSlides.length) {
      setHeroIndex(0);
    }
  }, [heroSlides.length, heroIndex]);

  // Smooth auto-rotate for hero carousel
  useEffect(() => {
    if (heroSlides.length <= 1 || heroPaused || activeCategory !== 'home' || searchTerm.trim()) {
      return;
    }
    const timer = window.setInterval(() => {
      setHeroIndex((prev) => (prev + 1) % heroSlides.length);
    }, 6500);
    return () => window.clearInterval(timer);
  }, [heroSlides.length, heroPaused, activeCategory, searchTerm]);

  // Dynamic rail items — show only categories that actually have authorized modules
  const railItems = useMemo(() => {
    const items: Array<{ id: RailCategory; label: string; icon: any; count: number }> = [
      { id: 'home', label: 'Accueil', icon: Home, count: authorizedModules.length },
    ];
    if (clinicalModules.length > 0) {
      items.push({ id: 'clinical', label: 'Clinique', icon: BriefcaseMedical, count: clinicalModules.length });
    }
    const techCount = authorizedModules.filter((m) => TECHNICAL_ROLES.has(m.role as string)).length;
    if (techCount > 0) {
      items.push({ id: 'technical', label: 'Plateau', icon: Microscope, count: techCount });
    }
    const finCount = authorizedModules.filter((m) => FINANCE_ROLES.has(m.role as string)).length;
    if (finCount > 0) {
      items.push({ id: 'finance', label: 'Finances', icon: CreditCard, count: finCount });
    }
    const dirCount = authorizedModules.filter((m) => DIRECTION_ROLES.has(m.role as string)).length;
    if (dirCount > 0) {
      items.push({ id: 'direction', label: 'Direction', icon: Sparkles, count: dirCount });
    }
    return items;
  }, [authorizedModules, clinicalModules.length]);

  const currentHero = heroSlides[heroIndex] || heroSlides[0];
  const isBentoHome = activeCategory === 'home' && !searchTerm.trim();

  const categoryTitles: Record<RailCategory, string> = {
    home: 'Tous les modules actifs',
    clinical: 'Parcours Clinique & Soins',
    technical: 'Plateau Technique (Laboratoire & Pharmacie)',
    finance: 'Finances, Caisse & Comptabilité',
    direction: 'Direction, Pilotage IA & Paramétrage',
  };

  const renderStoreAppTile = (mod: CanonicalModule, idx: number) => {
    const IconComp = moduleIcons[mod.role as string] || Activity;
    const visual = MODULE_VISUALS[mod.role as string] || DEFAULT_VISUAL;

    return (
      <motion.button
        key={mod.id}
        initial={{ opacity: 0, y: 6 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.18, delay: idx * 0.025 }}
        onClick={() => onSelectModule(mod.role as Role)}
        className={`group flex items-center gap-3.5 p-2.5 sm:p-3 rounded-xl text-left transition-all duration-200 cursor-pointer border ${
          isFestive
            ? 'bg-white/[0.03] border-white/[0.06] hover:bg-white/[0.09] hover:border-sky-300/35'
            : isDark
              ? 'bg-transparent border-transparent hover:bg-white/[0.06] hover:border-white/[0.07]'
              : 'bg-transparent border-transparent hover:bg-slate-100/90 hover:border-slate-200/80'
        }`}
      >
        {/* Fluent Squircle App Icon */}
        <div
          className={`w-14 h-14 rounded-xl shrink-0 bg-gradient-to-br ${visual.iconBg} flex items-center justify-center shadow-[0_6px_16px_rgba(0,0,0,0.28),inset_0_1px_0_rgba(255,255,255,0.3)] group-hover:scale-[1.04] transition-transform`}
        >
          <IconComp size={26} className="text-white drop-shadow-sm" />
        </div>

        {/* Name, subtitle & compact Fluent 'Ouvrir' pill */}
        <div className="min-w-0 flex-1 flex flex-col justify-between self-stretch py-0.5">
          <div>
            <h4
              className={`text-[13.5px] font-semibold tracking-tight truncate transition-colors ${
                isDark
                  ? 'text-zinc-100 group-hover:text-white'
                  : 'text-slate-900 group-hover:text-blue-700'
              }`}
            >
              {mod.label}
            </h4>
            <p
              className={`text-[11.5px] truncate mt-0.5 ${
                isDark ? 'text-zinc-400' : 'text-slate-500'
              }`}
            >
              {visual.tagline}
            </p>
          </div>
          <div className="flex items-center justify-between gap-2 mt-1.5">
            <span
              className={`text-[10px] font-medium truncate ${
                isDark ? 'text-zinc-500' : 'text-slate-400'
              }`}
            >
              {visual.categoryLabel}
            </span>
            <span
              className={`px-2.5 py-0.5 rounded-[5px] text-[11px] font-medium shrink-0 transition-colors ${
                isDark
                  ? 'bg-white/[0.09] text-zinc-200 group-hover:bg-[#3b9eff] group-hover:text-white'
                  : 'bg-slate-200/80 text-slate-700 group-hover:bg-[#0078d4] group-hover:text-white'
              }`}
            >
              Ouvrir
            </span>
          </div>
        </div>
      </motion.button>
    );
  };

  return (
    <div
      className={`h-screen max-h-screen overflow-hidden relative flex flex-col font-sans selection:bg-[#3b9eff]/25 transition-colors duration-300 ${
        isFestive
          ? 'bg-[#060a17] text-slate-100'
          : isDark
            ? 'bg-[#1f1f21] text-zinc-100'
            : 'bg-[#f3f4f8] text-slate-900'
      }`}
    >
      {/* Festive Starry Night OR Soft Windows 11 Mica Ambient Tint */}
      {isFestive ? (
        <WinterNightBackdrop variant="landing" />
      ) : (
        <div className="fixed inset-0 pointer-events-none z-0 overflow-hidden">
          <div
            className={`absolute -top-48 left-1/4 w-[640px] h-[420px] rounded-full blur-[160px] ${
              isDark ? 'bg-[#0078d4]/[0.07]' : 'bg-[#0078d4]/[0.08]'
            }`}
          />
          <div
            className={`absolute bottom-0 right-1/4 w-[520px] h-[360px] rounded-full blur-[160px] ${
              isDark ? 'bg-indigo-500/[0.06]' : 'bg-sky-400/[0.09]'
            }`}
          />
        </div>
      )}

      {/* TOP FLUENT CHROME BAR (Title left • Centered Search • Compact Utilities & Profile right) */}
      <header
        className={`relative z-50 h-14 px-3 sm:px-5 flex items-center justify-between gap-3 shrink-0 ${
          isFestive
            ? 'bg-[#091024]/80 backdrop-blur-xl border-b border-sky-300/15'
            : isDark
              ? 'bg-[#1f1f21]/95'
              : 'bg-[#f3f4f8]/95'
        }`}
      >
        {/* Left Hospital Brand Mark */}
        <div className="flex items-center gap-2.5 min-w-0 shrink-0 max-w-[34%]">
          <button
            type="button"
            onClick={() => {
              setActiveCategory('home');
              setSearchTerm('');
            }}
            className="flex items-center gap-2.5 cursor-pointer group min-w-0"
            title={`Accueil — ${hospitalBranding.name}`}
          >
            <HospitalBrandLogo
              establishment={establishment}
              size="xs"
              isDark={isDark || isFestive}
              className="group-hover:scale-[1.04]"
            />
            <div className="flex items-baseline gap-1.5 min-w-0">
              <span
                className={`text-[13.5px] font-bold tracking-tight truncate ${
                  isDark ? 'text-zinc-100' : 'text-slate-900'
                }`}
              >
                {hospitalBranding.name}
              </span>
              <span
                className={`hidden xl:inline text-[11px] font-medium shrink-0 ${
                  isDark ? 'text-zinc-400' : 'text-slate-500'
                }`}
              >
                • Bonjour {user.name || user.username}
              </span>
            </div>
          </button>
        </div>

        {/* Centered Microsoft Store Style Search Bar */}
        <div className="flex-1 max-w-[520px] mx-auto">
          <div className="relative">
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              data-guide-title="Recherche de Module"
              data-guide-desc="Filtre instantanément les services hospitaliers affichés par nom ou fonctionnalité."
              placeholder="Rechercher un service, module ou fonctionnalité..."
              className={`w-full h-9 rounded-lg pl-3.5 pr-9 text-[13px] font-normal transition-all outline-none border ${
                isFestive
                  ? 'bg-white/[0.08] border-sky-200/20 text-white placeholder:text-slate-400 focus:border-[#60cdff] focus:bg-white/[0.12]'
                  : isDark
                    ? 'bg-[#2c2c2f] border-white/[0.08] text-zinc-100 placeholder:text-zinc-400 focus:bg-[#323236] focus:border-[#60cdff]/70 border-b-white/[0.18]'
                    : 'bg-white border-slate-200/90 text-slate-900 placeholder:text-slate-400 shadow-[0_1px_2px_rgba(15,23,42,0.04)] focus:border-[#0078d4] focus:ring-2 focus:ring-[#0078d4]/15'
              }`}
            />
            {searchTerm ? (
              <button
                type="button"
                onClick={() => setSearchTerm('')}
                className={`absolute right-2.5 top-1/2 -translate-y-1/2 p-0.5 rounded hover:bg-white/10 cursor-pointer ${
                  isDark ? 'text-zinc-400 hover:text-white' : 'text-slate-400 hover:text-slate-700'
                }`}
                title="Effacer la recherche"
              >
                <X size={14} />
              </button>
            ) : (
              <Search
                size={15}
                className={`absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none ${
                  isDark ? 'text-zinc-400' : 'text-slate-400'
                }`}
              />
            )}
          </div>
        </div>

        {/* Right Compact Utility Bar */}
        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          <div className="hidden lg:flex items-center gap-1.5">
            <GuideToggleButton variant="pill" theme={theme} />
            <FestiveToggleButton variant="pill" theme={theme} />
            <DesktopNotificationToggle variant="pill" theme={theme} />
          </div>

          {/* Real-Time Role Alerts Popover Anchor */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setShowAlerts((prev) => !prev)}
              data-guide-title="Alertes Temps Réel"
              data-guide-desc="Affiche les alertes urgentes liées à votre rôle (urgences, ruptures pharmacie, examens labo, lits) avec accès direct en 1 clic."
              className={`w-9 h-9 rounded-full flex items-center justify-center transition-all relative cursor-pointer border ${
                totalCount > 0
                  ? criticalCount > 0
                    ? 'bg-rose-500/15 text-rose-400 border-rose-500/35 hover:bg-rose-500/25'
                    : 'bg-amber-500/15 text-amber-400 border-amber-500/35 hover:bg-amber-500/25'
                  : isDark
                    ? 'bg-white/[0.05] text-zinc-300 border-white/[0.08] hover:bg-white/[0.11] hover:text-white'
                    : 'bg-white text-slate-600 border-slate-200/90 hover:bg-slate-100 hover:text-slate-900'
              }`}
              title="Alertes système en temps réel"
            >
              <Bell size={16} className={criticalCount > 0 ? 'animate-bounce' : ''} />
              {totalCount > 0 && (
                <span
                  className={`absolute -top-0.5 -right-0.5 min-w-[16px] h-4 px-1 rounded-full text-[10px] font-bold flex items-center justify-center text-white ${
                    criticalCount > 0 ? 'bg-rose-600 animate-pulse' : 'bg-amber-500'
                  }`}
                >
                  {totalCount}
                </span>
              )}
            </button>

            <SystemAlertsDropdown
              alerts={alerts}
              user={user}
              theme={theme}
              isOpen={showAlerts}
              onClose={() => setShowAlerts(false)}
              onSelectAlert={(alert) => {
                setShowAlerts(false);
                navigateToAlert(alert);
              }}
            />
          </div>

          {/* Mobile theme & logout shortcuts (on desktop these live in the left Fluent rail) */}
          <button
            type="button"
            onClick={toggleTheme}
            className={`md:hidden w-9 h-9 rounded-full flex items-center justify-center border cursor-pointer ${
              isDark
                ? 'bg-white/[0.05] text-amber-300 border-white/[0.08]'
                : 'bg-white text-slate-700 border-slate-200'
            }`}
            title="Changer le thème"
          >
            {theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}
          </button>

          {/* Circular User Profile Button (Microsoft Store top-right circle) */}
          <button
            type="button"
            onClick={() =>
              onOpenProfile
                ? onOpenProfile()
                : window.dispatchEvent(new CustomEvent('open-user-profile'))
            }
            className={`flex items-center gap-2 p-0.5 rounded-full transition-all cursor-pointer ring-1 ${
              isDark
                ? 'ring-white/15 hover:ring-[#60cdff]/70'
                : 'ring-slate-300/90 hover:ring-[#0078d4]'
            }`}
            title={`${user.name || user.username} (${user.profession || user.role}) — Mon Profil`}
          >
            <Avatar user={user} size={32} roundedClassName="rounded-full" />
          </button>
        </div>
      </header>

      {/* BODY SHELL: Sculpted Shiny Left Fluent Rail + Pronounced Elevated Main Content Pane */}
      <div className="relative z-10 flex-1 flex overflow-hidden md:px-2 md:pb-2 md:gap-3">
        {/* LEFT VERTICAL FLUENT RAIL (Desktop / Tablet) */}
        <aside
          className={`fluent-rail relative hidden md:flex w-[78px] shrink-0 flex-col items-center justify-between py-2.5 px-1.5 select-none rounded-[22px] border overflow-hidden ${
            isFestive
              ? 'bg-gradient-to-b from-[#0f1c38]/95 to-[#070e1f]/95 border-sky-300/30 shadow-[10px_0_32px_-4px_rgba(2,6,23,0.88),inset_0_1px_0_rgba(253,230,138,0.28)] backdrop-blur-xl'
              : isDark
                ? 'bg-gradient-to-b from-[#2b2b30] to-[#1e1e21] border-white/[0.18] shadow-[10px_0_32px_-4px_rgba(0,0,0,0.72),0_14px_34px_-8px_rgba(0,0,0,0.65),inset_0_1px_0_rgba(255,255,255,0.26)]'
                : 'bg-gradient-to-b from-white to-[#f4f6fb] border-slate-300/90 shadow-[8px_0_26px_-4px_rgba(15,23,42,0.14),inset_0_1px_0_#ffffff]'
          }`}
        >
          {/* Top specular shine & pronounced right-edge separator highlight */}
          <div className={`absolute top-0 inset-x-3 h-[1.5px] pointer-events-none ${isDark ? 'bg-gradient-to-r from-transparent via-white/40 to-transparent' : 'bg-gradient-to-r from-transparent via-[#0078d4]/30 to-transparent'}`} />
          <div className={`absolute inset-y-4 right-0 w-[2px] pointer-events-none ${isDark ? 'bg-gradient-to-b from-transparent via-[#60cdff]/70 to-transparent' : 'bg-gradient-to-b from-transparent via-[#0078d4]/45 to-transparent'}`} />

          {/* Top Navigation Categories */}
          <nav className="w-full flex flex-col items-center gap-1.5 relative z-10">
            {railItems.map((item) => {
              const IconComp = item.icon;
              const isActive = activeCategory === item.id && !searchTerm.trim();
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setActiveCategory(item.id);
                    setSearchTerm('');
                  }}
                  className={`relative w-full py-2.5 rounded-xl flex flex-col items-center justify-center gap-1 transition-all cursor-pointer group border ${
                    isActive
                      ? isDark
                        ? 'bg-white/[0.11] text-[#60cdff] border-white/[0.18] shadow-[0_4px_14px_rgba(0,0,0,0.35),inset_0_1px_0_rgba(255,255,255,0.2)]'
                        : 'bg-white text-[#0067c0] border-slate-300/90 shadow-[0_3px_10px_rgba(15,23,42,0.08),inset_0_1px_0_#ffffff]'
                      : isDark
                        ? 'border-transparent text-zinc-400 hover:bg-white/[0.06] hover:border-white/[0.1] hover:text-zinc-100'
                        : 'border-transparent text-slate-600 hover:bg-white/80 hover:border-slate-200 hover:text-slate-900'
                  }`}
                  title={`${item.label} (${item.count})`}
                >
                  {/* Signature Windows 11 3.5px Active Blue Vertical Pill */}
                  {isActive && (
                    <span
                      className={`absolute left-0.5 top-1/2 -translate-y-1/2 w-[3.5px] h-5 rounded-full shadow-[0_0_8px_rgba(96,205,255,0.7)] ${
                        isDark ? 'bg-[#60cdff]' : 'bg-[#0067c0]'
                      }`}
                    />
                  )}
                  <IconComp size={sidebarIconSize} strokeWidth={isActive ? 2.15 : 1.85} />
                  <span
                    className={`text-[10px] leading-none font-medium tracking-tight ${
                      isActive
                        ? isDark
                          ? 'text-white'
                          : 'text-[#0067c0]'
                        : isDark
                          ? 'text-zinc-400 group-hover:text-zinc-200'
                          : 'text-slate-600'
                    }`}
                  >
                    {item.label}
                  </span>
                </button>
              );
            })}
          </nav>

          {/* Bottom Rail Actions (Alertes, Thème, Déconnexion) */}
          <div className={`w-full flex flex-col items-center gap-1 pt-2 border-t relative z-10 ${isDark ? 'border-white/[0.12]' : 'border-slate-200/90'}`}>
            <button
              type="button"
              onClick={() => setShowAlerts((prev) => !prev)}
              className={`relative w-full py-2 rounded-xl flex flex-col items-center justify-center gap-1 transition-all cursor-pointer ${
                isDark
                  ? 'text-zinc-400 hover:bg-white/[0.07] hover:text-zinc-100'
                  : 'text-slate-600 hover:bg-white hover:text-slate-900'
              }`}
              title="Alertes temps réel"
            >
              <div className="relative">
                <ShieldAlert
                  size={sidebarIconSize}
                  className={criticalCount > 0 ? 'text-rose-400' : undefined}
                />
                {totalCount > 0 && (
                  <span
                    className={`absolute -top-1 -right-1.5 w-2 h-2 rounded-full ${
                      criticalCount > 0 ? 'bg-rose-500 animate-ping' : 'bg-[#60cdff]'
                    }`}
                  />
                )}
              </div>
              <span className="text-[10px] leading-none font-medium">Alertes</span>
            </button>

            <button
              type="button"
              onClick={toggleTheme}
              className={`w-full py-2 rounded-xl flex flex-col items-center justify-center gap-1 transition-all cursor-pointer ${
                isDark
                  ? 'text-zinc-400 hover:bg-white/[0.07] hover:text-amber-300'
                  : 'text-slate-600 hover:bg-white hover:text-blue-600'
              }`}
              title={theme === 'dark' ? 'Passer en mode clair' : 'Passer en mode sombre'}
            >
              {theme === 'dark' ? <Sun size={sidebarIconSize} /> : <Moon size={sidebarIconSize} />}
              <span className="text-[10px] leading-none font-medium">
                {theme === 'dark' ? 'Clair' : 'Sombre'}
              </span>
            </button>

            <button
              type="button"
              onClick={onLogout}
              className={`w-full py-2 rounded-xl flex flex-col items-center justify-center gap-1 transition-all cursor-pointer ${
                isDark
                  ? 'text-zinc-400 hover:bg-rose-500/15 hover:text-rose-400'
                  : 'text-slate-600 hover:bg-rose-50 hover:text-rose-600'
              }`}
              title="Se déconnecter"
            >
              <LogOut size={sidebarIconSize} />
              <span className="text-[10px] leading-none font-medium">Sortir</span>
            </button>
          </div>
        </aside>

        {/* MAIN FLUENT SCROLLABLE WORKSPACE PANE */}
        <main
          className={`flex-1 flex flex-col overflow-hidden md:rounded-[22px] border-t md:border transition-all ${
            isFestive
              ? 'bg-[#091124]/70 backdrop-blur-md border-sky-300/25 shadow-[0_16px_40px_-8px_rgba(2,6,23,0.85),inset_0_1px_0_rgba(253,230,138,0.18)]'
              : isDark
                ? 'bg-[#242426] border-white/[0.15] shadow-[0_14px_38px_-8px_rgba(0,0,0,0.6),inset_0_1px_0_rgba(255,255,255,0.16)]'
                : 'bg-[#f8f9fc] border-slate-300/85 shadow-[0_10px_30px_-8px_rgba(15,23,42,0.1),inset_0_1px_0_#ffffff]'
          }`}
        >
          {/* Mobile Horizontal Category Strip */}
          <div
            className={`md:hidden flex items-center gap-1.5 px-3 py-2 overflow-x-auto border-b shrink-0 ${
              isDark ? 'border-white/[0.07]' : 'border-slate-200/80'
            }`}
          >
            {railItems.map((item) => {
              const IconComp = item.icon;
              const isActive = activeCategory === item.id && !searchTerm.trim();
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setActiveCategory(item.id);
                    setSearchTerm('');
                  }}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium shrink-0 transition-all cursor-pointer ${
                    isActive
                      ? 'bg-[#0078d4] text-white'
                      : isDark
                        ? 'bg-white/[0.06] text-zinc-300'
                        : 'bg-white text-slate-700 border border-slate-200'
                  }`}
                >
                  <IconComp size={13} />
                  {item.label}
                </button>
              );
            })}
            <button
              type="button"
              onClick={onLogout}
              className="ml-auto flex items-center gap-1 px-2.5 py-1.5 rounded-full text-xs font-medium text-rose-400 bg-rose-500/10 shrink-0"
            >
              <LogOut size={13} />
              Sortir
            </button>
          </div>

          {/* Scrollable Content */}
          <div className="flex-1 overflow-y-auto px-4 sm:px-6 lg:px-7 py-5 custom-scrollbar">
            <div className="max-w-[1540px] mx-auto pb-10">
              {/* Festive Ribbon if enabled */}
              {isFestive && (
                <div className="mb-4 flex items-center justify-between gap-3 px-4 py-2 rounded-xl bg-amber-300/10 border border-amber-200/25 text-amber-100 text-xs font-medium">
                  <span className="inline-flex items-center gap-2">
                    <Sparkles size={14} className="text-amber-300" />
                    Joyeuses Fêtes de fin d&apos;année — Portail Clinique SmartHosto
                  </span>
                  <span className="opacity-80 capitalize hidden sm:inline">
                    {new Date().toLocaleDateString('fr-FR', {
                      weekday: 'long',
                      day: 'numeric',
                      month: 'long',
                    })}
                  </span>
                </div>
              )}

              {servicesLoading ? (
                <div className="py-28 flex flex-col items-center justify-center gap-3 text-center">
                  <Loader2 size={34} className="animate-spin text-[#3b9eff]" />
                  <p className={`text-sm font-medium ${isDark ? 'text-zinc-400' : 'text-slate-500'}`}>
                    Chargement de vos modules hospitaliers...
                  </p>
                </div>
              ) : authorizedModules.length === 0 ? (
                <div
                  className={`py-20 text-center rounded-2xl border border-dashed p-8 ${
                    isDark ? 'bg-[#2b2b2e] border-white/15' : 'bg-white border-slate-300'
                  }`}
                >
                  <ShieldAlert size={36} className="mx-auto text-slate-400 mb-3" />
                  <h3 className={`text-lg font-bold ${isDark ? 'text-white' : 'text-slate-900'}`}>
                    Aucun module disponible
                  </h3>
                  <p className={`text-sm mt-1 max-w-md mx-auto ${isDark ? 'text-zinc-400' : 'text-slate-500'}`}>
                    Les modules correspondants sont actuellement désactivés dans Paramètres &gt; Services &amp; Départements ou votre profil n&apos;a pas les autorisations nécessaires.
                  </p>
                </div>
              ) : isBentoHome ? (
                /* ===================== MICROSOFT STORE FLUENT BENTO HOME ===================== */
                <div
                  data-guide-title="Modules Autorisés (RBAC)"
                  data-guide-desc="Affiche uniquement les modules activés pour cet hôpital et autorisés pour votre rôle. Cliquez sur n'importe quelle carte pour ouvrir son espace."
                  className="space-y-5"
                >
                  {/* ROW 1: ASYMMETRIC 7:5 HERO BENTO SHOWCASE */}
                  <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
                    {/* LEFT: LARGE VIBRANT FLUENT HERO CAROUSEL (like Zoom Workplace showcase) */}
                    {currentHero && (
                      <div
                        onMouseEnter={() => setHeroPaused(true)}
                        onMouseLeave={() => setHeroPaused(false)}
                        className={`${
                          spotlightModule ? 'xl:col-span-7' : 'xl:col-span-12'
                        } relative min-h-[320px] sm:min-h-[355px] rounded-[22px] overflow-hidden shadow-[0_18px_46px_-8px_rgba(0,0,0,0.42),inset_0_1px_0_rgba(255,255,255,0.28)] border border-white/[0.22] group`}
                      >
                        <AnimatePresence mode="wait">
                          {(() => {
                            const visual =
                              MODULE_VISUALS[currentHero.role as string] || DEFAULT_VISUAL;
                            const HeroIcon =
                              moduleIcons[currentHero.role as string] || Activity;
                            return (
                              <motion.div
                                key={currentHero.id}
                                initial={{ opacity: 0.35, scale: 1.015 }}
                                animate={{ opacity: 1, scale: 1 }}
                                exit={{ opacity: 0.35, scale: 0.99 }}
                                transition={{ duration: 0.32 }}
                                onClick={() => onSelectModule(currentHero.role as Role)}
                                className={`absolute inset-0 bg-gradient-to-br ${visual.heroBg} p-7 sm:p-10 flex flex-col justify-between cursor-pointer`}
                              >
                                {/* Subtle radial spotlight glow */}
                                <div className="absolute -right-12 -top-12 w-96 h-96 rounded-full bg-white/[0.12] blur-[90px] pointer-events-none" />
                                <div className="absolute left-1/3 bottom-0 w-72 h-72 rounded-full bg-black/25 blur-[90px] pointer-events-none" />

                                {/* Center Content Split */}
                                <div className="relative z-10 flex-1 flex items-center justify-between gap-6">
                                  {/* Left Copy + CTA */}
                                  <div className="max-w-md">
                                    <h1 className="text-3xl sm:text-[36px] font-bold tracking-tight text-white leading-[1.12] drop-shadow-sm">
                                      {currentHero.label}
                                    </h1>
                                    <p className="text-[13.5px] sm:text-[14.5px] text-white/85 mt-2.5 leading-relaxed line-clamp-2">
                                      {currentHero.description}
                                    </p>

                                    <div className="mt-6 flex items-center gap-3">
                                      <span className="inline-flex items-center justify-center px-9 py-2 rounded-md bg-[#3b9eff] hover:bg-[#53abff] text-white text-[13.5px] font-semibold shadow-[0_6px_20px_rgba(0,0,0,0.28)] transition-all">
                                        Ouvrir
                                      </span>
                                    </div>

                                    {/* Bottom Institutional Rating-Style Metadata Strip */}
                                    <div className="mt-7 flex items-center gap-3">
                                      <div className="w-9 h-9 rounded-md bg-white/15 border border-white/25 backdrop-blur-sm flex items-center justify-center text-[11px] font-black tracking-wider text-white shrink-0">
                                        {visual.badgeCode}
                                      </div>
                                      <div className="min-w-0">
                                        <p className="text-[10.5px] font-bold uppercase tracking-wider text-white/95 truncate">
                                          {visual.categoryLabel} • Temps Réel
                                        </p>
                                        <p className="text-[11px] text-white/70 truncate">
                                          Synchronisé Firestore • Accès {user.profession || user.role}
                                        </p>
                                      </div>
                                    </div>
                                  </div>

                                  {/* Right Floating Luminous Squircle Orb (Zoom-style focal emblem) */}
                                  <div className="hidden sm:flex items-center justify-center shrink-0 pr-3 lg:pr-6">
                                    <div
                                      className={`w-44 h-44 lg:w-52 lg:h-52 rounded-[44px] bg-gradient-to-br ${visual.orbBg} shadow-[0_24px_60px_rgba(0,0,0,0.42),inset_0_2px_0_rgba(255,255,255,0.4)] flex flex-col items-center justify-center gap-2.5 transform group-hover:scale-[1.03] transition-transform duration-300 border border-white/20`}
                                    >
                                      <HeroIcon
                                        size={68}
                                        strokeWidth={1.7}
                                        className="text-white drop-shadow-[0_6px_16px_rgba(0,0,0,0.25)]"
                                      />
                                      <span className="text-[12px] font-bold tracking-wide text-white/95 px-3 truncate max-w-[90%]">
                                        {currentHero.label}
                                      </span>
                                    </div>
                                  </div>
                                </div>
                              </motion.div>
                            );
                          })()}
                        </AnimatePresence>

                        {/* Carousel Left/Right Arrows */}
                        {heroSlides.length > 1 && (
                          <>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setHeroIndex(
                                  (prev) => (prev - 1 + heroSlides.length) % heroSlides.length
                                );
                              }}
                              className="absolute left-2.5 top-1/2 -translate-y-1/2 z-20 w-8 h-8 rounded-full bg-black/35 hover:bg-black/60 text-white flex items-center justify-center backdrop-blur-sm opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer"
                              aria-label="Slide précédent"
                            >
                              <ChevronLeft size={16} />
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setHeroIndex((prev) => (prev + 1) % heroSlides.length);
                              }}
                              className="absolute right-2.5 top-1/2 -translate-y-1/2 z-20 w-8 h-8 rounded-full bg-black/35 hover:bg-black/60 text-white flex items-center justify-center backdrop-blur-sm opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer"
                              aria-label="Slide suivant"
                            >
                              <ChevronRight size={16} />
                            </button>

                            {/* Bottom Center Pagination Dots */}
                            <div className="absolute bottom-3 left-1/2 -translate-x-1/2 z-20 flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-black/20 backdrop-blur-sm">
                              {heroSlides.map((slide, idx) => (
                                <button
                                  key={slide.id}
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setHeroIndex(idx);
                                  }}
                                  aria-label={`Afficher ${slide.label}`}
                                  className={`h-1.5 rounded-full transition-all cursor-pointer ${
                                    idx === heroIndex
                                      ? 'w-4 bg-white'
                                      : 'w-1.5 bg-white/45 hover:bg-white/75'
                                  }`}
                                />
                              ))}
                            </div>
                          </>
                        )}
                      </div>
                    )}

                    {/* RIGHT STACK: OBSIDIAN SPOTLIGHT CARD + 2 VIBRANT FEATURE TILES */}
                    {spotlightModule && (
                      <div className="xl:col-span-5 flex flex-col gap-4">
                        {/* Top-Right Obsidian Spotlight (like ChatGPT dark card with white squircle icon) */}
                        {(() => {
                          const spotVisual =
                            MODULE_VISUALS[spotlightModule.role as string] || DEFAULT_VISUAL;
                          const SpotIcon =
                            moduleIcons[spotlightModule.role as string] || LayoutDashboard;
                          const isBiDashboard = spotlightModule.role === Role.ADMIN;

                          return (
                            <button
                              type="button"
                              onClick={() => onSelectModule(spotlightModule.role as Role)}
                              className={`group relative rounded-[22px] overflow-hidden text-left p-6 flex items-center justify-between gap-4 border border-white/[0.2] shadow-[0_16px_40px_-8px_rgba(0,0,0,0.48),inset_0_1px_0_rgba(255,255,255,0.25)] cursor-pointer transition-transform duration-200 hover:-translate-y-0.5 ${
                                featureCards.length > 0 ? 'min-h-[192px]' : 'flex-1 min-h-[320px]'
                              } bg-[radial-gradient(ellipse_at_top_left,#34353c_0%,#15161a_52%,#08080a_100%)]`}
                            >
                              <div className="relative z-10 min-w-0 flex-1">
                                <h2 className="text-[22px] sm:text-2xl font-bold tracking-tight text-white truncate">
                                  {spotlightModule.label}
                                </h2>

                                <div className="mt-3.5">
                                  <span className="inline-flex items-center justify-center px-8 py-1.5 rounded-md bg-white/[0.22] group-hover:bg-white/[0.32] backdrop-blur-md text-white text-[13px] font-medium transition-colors">
                                    Ouvrir
                                  </span>
                                </div>

                                <div className="mt-5 flex items-center gap-2.5">
                                  <span
                                    className="w-7 h-7 rounded flex items-center justify-center text-[10px] font-black text-white shrink-0"
                                    style={{
                                      backgroundColor: isBiDashboard
                                        ? '#10b981'
                                        : spotVisual.accentHex,
                                    }}
                                  >
                                    {isBiDashboard ? 'IA' : spotVisual.badgeCode}
                                  </span>
                                  <div className="min-w-0">
                                    <p className="text-[10.5px] font-bold text-white/90 truncate">
                                      {isBiDashboard
                                        ? 'Studio Analytique & Copilote BI'
                                        : spotVisual.categoryLabel}
                                    </p>
                                    <p className="text-[10.5px] text-zinc-400 truncate">
                                      {spotVisual.tagline}
                                    </p>
                                  </div>
                                </div>
                              </div>

                              {/* Iconic High-Contrast Crisp White Squircle Tile (ChatGPT card homage) */}
                              <div className="fluent-spotlight-tile relative z-10 w-24 h-24 sm:w-28 sm:h-28 rounded-[24px] bg-white shadow-[0_18px_40px_rgba(0,0,0,0.6)] flex items-center justify-center shrink-0 group-hover:scale-[1.04] transition-transform duration-300">
                                <SpotIcon
                                  size={48}
                                  strokeWidth={1.8}
                                  className="text-[#111318]"
                                />
                              </div>
                            </button>
                          );
                        })()}

                        {/* Bottom-Right 2 Side-by-Side Vibrant Feature Cards */}
                        {featureCards.length > 0 && (
                          <div
                            className={`grid gap-4 flex-1 ${
                              featureCards.length === 2 ? 'grid-cols-2' : 'grid-cols-1'
                            }`}
                          >
                            {featureCards.map((mod) => {
                              const visual =
                                MODULE_VISUALS[mod.role as string] || DEFAULT_VISUAL;
                              const ModIcon = moduleIcons[mod.role as string] || Activity;
                              return (
                                <button
                                  key={mod.id}
                                  type="button"
                                  onClick={() => onSelectModule(mod.role as Role)}
                                  className={`group relative min-h-[142px] rounded-[20px] overflow-hidden text-left p-4 flex flex-col justify-between bg-gradient-to-br ${visual.featureBg} border border-white/[0.22] shadow-[0_12px_32px_-6px_rgba(0,0,0,0.35),inset_0_1px_0_rgba(255,255,255,0.28)] cursor-pointer transition-all duration-200 hover:-translate-y-0.5 hover:border-white/40`}
                                >
                                  {/* Artistic Floating Watermark Emblem */}
                                  <ModIcon
                                    size={84}
                                    strokeWidth={1.4}
                                    className="absolute -right-3 -top-2 text-white/[0.18] rotate-6 group-hover:scale-110 group-hover:rotate-3 transition-transform duration-300 pointer-events-none"
                                  />
                                  {/* Bottom Dark Legibility Scrim */}
                                  <div className="absolute inset-x-0 bottom-0 h-20 bg-gradient-to-t from-black/75 via-black/35 to-transparent pointer-events-none" />

                                  <div className="relative z-10 flex items-center justify-between">
                                    <div className="w-8 h-8 rounded-lg bg-white/15 backdrop-blur-md border border-white/20 flex items-center justify-center">
                                      <ModIcon size={16} className="text-white" />
                                    </div>
                                    <ArrowUpRight
                                      size={15}
                                      className="text-white/60 group-hover:text-white group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-all"
                                    />
                                  </div>

                                  <div className="relative z-10 mt-auto">
                                    <h3 className="text-[14.5px] font-bold text-white tracking-tight leading-snug truncate">
                                      {mod.label}
                                    </h3>
                                    <p className="text-[11px] text-white/75 truncate mt-0.5">
                                      {visual.categoryLabel}
                                    </p>
                                  </div>
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  {/* ROW 2: TWO SIDE-BY-SIDE FLUENT MICA DIRECTORY PANELS (like 'Trending games >' & 'Trending apps >') */}
                  <div
                    className={`grid grid-cols-1 gap-4 ${
                      clinicalModules.length > 0 && opsAndDirectionModules.length > 0
                        ? 'xl:grid-cols-2'
                        : ''
                    }`}
                  >
                    {/* Panel 1: Clinical & Patient Journey */}
                    {clinicalModules.length > 0 && (
                      <section
                        className={`rounded-[22px] p-5 border transition-all ${
                          isFestive
                            ? 'bg-[#0e1933]/85 border-sky-300/25 backdrop-blur-md shadow-[0_14px_34px_-8px_rgba(2,6,23,0.75),inset_0_1px_0_rgba(253,230,138,0.2)]'
                            : isDark
                              ? 'bg-gradient-to-b from-[#2f2f34] to-[#26262a] border-white/[0.16] shadow-[0_12px_30px_-6px_rgba(0,0,0,0.52),inset_0_1px_0_rgba(255,255,255,0.22)]'
                              : 'bg-white border-slate-300/85 shadow-[0_8px_24px_-6px_rgba(15,23,42,0.08),inset_0_1px_0_#ffffff]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 mb-4 px-1">
                          <button
                            type="button"
                            onClick={() => setActiveCategory('clinical')}
                            className="inline-flex items-center gap-1.5 group cursor-pointer"
                          >
                            <h2
                              className={`text-[16px] font-bold tracking-tight ${
                                isDark ? 'text-white' : 'text-slate-900'
                              }`}
                            >
                              Parcours Clinique &amp; Soins
                            </h2>
                            <ChevronRight
                              size={18}
                              className={`transition-transform group-hover:translate-x-0.5 ${
                                isDark ? 'text-zinc-400 group-hover:text-white' : 'text-slate-400 group-hover:text-slate-800'
                              }`}
                            />
                          </button>
                          <span
                            className={`text-[11px] font-medium px-2 py-0.5 rounded-full ${
                              isDark
                                ? 'bg-white/[0.07] text-zinc-400'
                                : 'bg-slate-100 text-slate-500'
                            }`}
                          >
                            {clinicalModules.length} actif{clinicalModules.length > 1 ? 's' : ''}
                          </span>
                        </div>

                        <div
                          className={`grid grid-cols-1 sm:grid-cols-2 gap-1.5 ${
                            opsAndDirectionModules.length === 0 ? 'lg:grid-cols-3' : ''
                          }`}
                        >
                          {clinicalModules.map((mod, idx) => renderStoreAppTile(mod, idx))}
                        </div>
                      </section>
                    )}

                    {/* Panel 2: Technical Plateau, Finances & Direction */}
                    {opsAndDirectionModules.length > 0 && (
                      <section
                        className={`rounded-[22px] p-5 border transition-all ${
                          isFestive
                            ? 'bg-[#0e1933]/85 border-sky-300/25 backdrop-blur-md shadow-[0_14px_34px_-8px_rgba(2,6,23,0.75),inset_0_1px_0_rgba(253,230,138,0.2)]'
                            : isDark
                              ? 'bg-gradient-to-b from-[#2f2f34] to-[#26262a] border-white/[0.16] shadow-[0_12px_30px_-6px_rgba(0,0,0,0.52),inset_0_1px_0_rgba(255,255,255,0.22)]'
                              : 'bg-white border-slate-300/85 shadow-[0_8px_24px_-6px_rgba(15,23,42,0.08),inset_0_1px_0_#ffffff]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 mb-4 px-1">
                          <button
                            type="button"
                            onClick={() =>
                              setActiveCategory(
                                opsAndDirectionModules.some((m) =>
                                  DIRECTION_ROLES.has(m.role as string)
                                )
                                  ? 'direction'
                                  : opsAndDirectionModules.some((m) =>
                                        TECHNICAL_ROLES.has(m.role as string)
                                      )
                                    ? 'technical'
                                    : 'finance'
                              )
                            }
                            className="inline-flex items-center gap-1.5 group cursor-pointer"
                          >
                            <h2
                              className={`text-[16px] font-bold tracking-tight ${
                                isDark ? 'text-white' : 'text-slate-900'
                              }`}
                            >
                              Plateau Technique, Finances &amp; Direction
                            </h2>
                            <ChevronRight
                              size={18}
                              className={`transition-transform group-hover:translate-x-0.5 ${
                                isDark ? 'text-zinc-400 group-hover:text-white' : 'text-slate-400 group-hover:text-slate-800'
                              }`}
                            />
                          </button>
                          <span
                            className={`text-[11px] font-medium px-2 py-0.5 rounded-full ${
                              isDark
                                ? 'bg-white/[0.07] text-zinc-400'
                                : 'bg-slate-100 text-slate-500'
                            }`}
                          >
                            {opsAndDirectionModules.length} actif
                            {opsAndDirectionModules.length > 1 ? 's' : ''}
                          </span>
                        </div>

                        <div
                          className={`grid grid-cols-1 sm:grid-cols-2 gap-1.5 ${
                            clinicalModules.length === 0 ? 'lg:grid-cols-3' : ''
                          }`}
                        >
                          {opsAndDirectionModules.map((mod, idx) => renderStoreAppTile(mod, idx))}
                        </div>
                      </section>
                    )}
                  </div>
                </div>
              ) : (
                /* ===================== FILTERED CATEGORY / SEARCH RESULTS VIEW ===================== */
                <div className="space-y-5">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h1
                        className={`text-xl sm:text-2xl font-bold tracking-tight ${
                          isDark ? 'text-white' : 'text-slate-900'
                        }`}
                      >
                        {searchTerm.trim()
                          ? `Résultats pour « ${searchTerm.trim()} »`
                          : categoryTitles[activeCategory]}
                      </h1>
                      <p
                        className={`text-xs mt-1 ${
                          isDark ? 'text-zinc-400' : 'text-slate-500'
                        }`}
                      >
                        {filteredModules.length} module{filteredModules.length > 1 ? 's' : ''}{' '}
                        disponible{filteredModules.length > 1 ? 's' : ''} pour votre profil
                      </p>
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        setActiveCategory('home');
                        setSearchTerm('');
                      }}
                      className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-medium cursor-pointer transition-colors border ${
                        isDark
                          ? 'bg-white/[0.07] border-white/[0.08] text-zinc-200 hover:bg-white/[0.12]'
                          : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      <Home size={13} />
                      Retour à l&apos;accueil
                    </button>
                  </div>

                  {filteredModules.length === 0 ? (
                    <div
                      className={`py-16 text-center rounded-xl border border-dashed p-8 ${
                        isDark ? 'bg-[#2b2b2e] border-white/15' : 'bg-white border-slate-300'
                      }`}
                    >
                      <Building2 size={32} className="mx-auto text-zinc-400 mb-3" />
                      <h3 className={`text-base font-semibold ${isDark ? 'text-white' : 'text-slate-900'}`}>
                        Aucun module trouvé
                      </h3>
                      <p className={`text-xs mt-1 ${isDark ? 'text-zinc-400' : 'text-slate-500'}`}>
                        Aucun service actif ne correspond à « {searchTerm} ».
                      </p>
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                      {filteredModules.map((mod, idx) => {
                        const IconComp = moduleIcons[mod.role as string] || Activity;
                        const visual = MODULE_VISUALS[mod.role as string] || DEFAULT_VISUAL;
                        return (
                          <motion.button
                            key={mod.id}
                            initial={{ opacity: 0, y: 8 }}
                            animate={{ opacity: 1, y: 0 }}
                            transition={{ delay: idx * 0.025 }}
                            onClick={() => onSelectModule(mod.role as Role)}
                            className={`group flex flex-col p-5 rounded-[20px] border text-left transition-all duration-200 cursor-pointer hover:-translate-y-0.5 ${
                              isFestive
                                ? 'bg-[#0e1933]/85 border-sky-300/25 hover:border-sky-300/60 shadow-[0_12px_28px_-6px_rgba(2,6,23,0.7),inset_0_1px_0_rgba(253,230,138,0.18)]'
                                : isDark
                                  ? 'bg-gradient-to-b from-[#2f2f34] to-[#26262a] border-white/[0.16] hover:border-[#60cdff]/50 shadow-[0_12px_28px_-6px_rgba(0,0,0,0.5),inset_0_1px_0_rgba(255,255,255,0.22)]'
                                  : 'bg-white border-slate-300/85 hover:border-[#0078d4]/60 shadow-[0_8px_22px_-6px_rgba(15,23,42,0.08),inset_0_1px_0_#ffffff]'
                            }`}
                          >
                            <div className="flex items-start gap-4">
                              <div
                                className={`w-14 h-14 rounded-xl shrink-0 bg-gradient-to-br ${visual.iconBg} flex items-center justify-center shadow-[0_8px_20px_rgba(0,0,0,0.28)] group-hover:scale-105 transition-transform`}
                              >
                                <IconComp size={26} className="text-white" />
                              </div>
                              <div className="min-w-0 flex-1">
                                <span
                                  className={`text-[10px] font-semibold uppercase tracking-wider ${
                                    isDark ? 'text-[#60cdff]' : 'text-[#0067c0]'
                                  }`}
                                >
                                  {visual.categoryLabel}
                                </span>
                                <h3
                                  className={`text-[16px] font-bold tracking-tight mt-0.5 ${
                                    isDark ? 'text-white' : 'text-slate-900'
                                  }`}
                                >
                                  {mod.label}
                                </h3>
                              </div>
                            </div>

                            <p
                              className={`text-[12.5px] leading-relaxed mt-3.5 line-clamp-2 ${
                                isDark ? 'text-zinc-400' : 'text-slate-600'
                              }`}
                            >
                              {mod.description}
                            </p>

                            <div
                              className={`mt-4 pt-3 border-t flex items-center justify-between ${
                                isDark ? 'border-white/[0.07]' : 'border-slate-100'
                              }`}
                            >
                              <span
                                className={`text-[11px] font-medium ${
                                  isDark ? 'text-zinc-500' : 'text-slate-400'
                                }`}
                              >
                                Temps réel • {visual.badgeCode}
                              </span>
                              <span
                                className={`px-3 py-1 rounded-md text-xs font-medium transition-colors ${
                                  isDark
                                    ? 'bg-white/[0.09] text-zinc-100 group-hover:bg-[#3b9eff] group-hover:text-white'
                                    : 'bg-slate-100 text-slate-700 group-hover:bg-[#0078d4] group-hover:text-white'
                                }`}
                              >
                                Ouvrir
                              </span>
                            </div>
                          </motion.button>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </main>
      </div>
    </div>
  );
};

export default ModuleSelector;
