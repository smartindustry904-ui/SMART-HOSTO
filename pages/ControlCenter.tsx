import React, { useState, useEffect } from 'react';
import { 
  Building2, 
  ShieldCheck, 
  CreditCard, 
  LayoutDashboard, 
  Settings, 
  Activity, 
  Users, 
  Key, 
  Sliders, 
  Layers, 
  Bell, 
  DollarSign, 
  LogOut, 
  ShieldAlert, 
  CheckCircle2, 
  AlertCircle, 
  ChevronRight, 
  Menu, 
  X,
  RefreshCw,
  Sparkles,
  Sun,
  Moon,
  PanelLeftClose,
  PanelLeftOpen
} from 'lucide-react';
import { Role, User as UserType, Service } from '../types';
import { db, sanitizeData } from '../src/firebase';
import { collection, onSnapshot, query, orderBy, limit } from 'firebase/firestore';
import { SAAS_PLANS, SaaSPlanId } from '../src/config/plans';

// Subcomponents for the 6 core menus
import { SuperAdminDashboard } from '../components/superadmin/SuperAdminDashboard';
import { SuperAdminUsers } from '../components/superadmin/SuperAdminUsers';
import { SuperAdminLicenses, CommercialPlanRecord } from '../components/superadmin/SuperAdminLicenses';
import { SuperAdminFinances } from '../components/superadmin/SuperAdminFinances';
import { StructureServicesManager } from '../components/superadmin/StructureServicesManager';
import { SuperAdminSettings } from '../components/superadmin/SuperAdminSettings';

// Exported interfaces for SaaS multi-tenant model
export interface ClinicTenant {
  id: string; // Tenant unique ID
  name: string;
  logoUrl?: string;
  address: string;
  city: string;
  country: string;
  phone: string;
  email: string;
  responsibleUser: string;
  createdAt: string;
  status: 'ACTIVE' | 'SUSPENDED' | 'EXPIRED' | 'DEMO' | 'MAINTENANCE';
  licence_id?: string; // Foreign key referencing Licence(id)
  licenceId?: string;
  nom_licence?: string;
  licenseType: 'DEMO' | 'BASIC' | 'STANDARD' | 'PREMIUM' | 'ENTERPRISE';
  licenseStart: string;
  licenseEnd: string;
  licensePrice: number;
  autoRenew: boolean;
  structureType?: 'Cabinet médical' | 'Centre médical' | 'Clinique' | 'Hôpital' | 'Maternité' | 'Laboratoire' | 'Centre spécialisé';
  websiteUrl?: string;

  // Technical monitoring fields
  dbReadsToday?: number;
  dbReadsThisMonth?: number;
  dbReadsCumulative?: number;
  dbWritesToday?: number;
  dbWritesThisMonth?: number;
  dbWritesCumulative?: number;
  bandwidthUsedMB?: number;
  dataTransferredGB?: number;
  lastConnection?: string;

  // Quotas Configuration
  quotas: {
    maxUsers: number;
    maxPatients: number;
    maxStorageGB: number;
    maxSites: number;
    maxMonthlyConsultations: number;
    maxMonthlyHospitalizations: number;
  };
  
  // Current Usage Values
  usage: {
    activeUsers: number;
    totalPatients: number;
    storageUsedGB: number;
    sitesUsed: number;
    monthlyConsultations: number;
    monthlyHospitalizations: number;
    monthlyPrescriptions: number;
    totalExams: number;
    dailyConnections: number;
  };

  // Licensed modules and tools
  activatedModules: Record<string, boolean>;
  activatedTools: Record<string, boolean>;
  servicesConfig?: Record<string, any>;
}

export interface SupportTicket {
  id: string;
  clinicId: string;
  clinicName: string;
  category: 'TECH' | 'BILLING' | 'CLINICAL' | 'ONBOARDING' | 'BUG';
  priority: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
  status: 'OPEN' | 'IN_PROGRESS' | 'RESOLVED' | 'CLOSED';
  title: string;
  description: string;
  createdAt: string;
  assignedTechnician?: string;
  messages: {
    sender: string;
    message: string;
    timestamp: string;
    isAdmin: boolean;
  }[];
}

export interface SubscriptionInvoice {
  id: string;
  _docId?: string;
  clinicId: string;
  clinicName: string;
  plan: string;
  amount: number;
  currency: string;
  dueDate: string;
  paidDate?: string;
  status: 'PAID' | 'PENDING' | 'OVERDUE' | 'CANCELLED';
  paymentMethod?: string;
  userCount?: number;
  createdAt?: string;
}

export interface SaaSLog {
  id: string;
  timestamp: string;
  user: string;
  clinicId?: string;
  clinicName?: string;
  action: string;
  details: string;
  category: 'LOGIN' | 'LICENSE' | 'QUOTA' | 'MODULE' | 'TOOL' | 'SECURITY';
}

interface ControlCenterProps {
  onBackToDashboard: () => void;
  currentUser: UserType | null;
  onInspectTenant?: (clinic: ClinicTenant) => void;
  theme?: 'light' | 'dark';
  toggleTheme?: () => void;
}

export const ControlCenter: React.FC<ControlCenterProps> = ({
  onBackToDashboard,
  currentUser,
  onInspectTenant,
  theme: externalTheme,
  toggleTheme: externalToggleTheme
}) => {
  // Local fallback theme state if ControlCenter is ever rendered without external theme props
  const [localTheme, setLocalTheme] = useState<'light' | 'dark'>(() => {
    try {
      const saved = localStorage.getItem('smarthosto_theme');
      if (saved === 'dark' || saved === 'light') return saved;
    } catch {}
    return 'light';
  });
  const effectiveTheme: 'light' | 'dark' = externalTheme ?? localTheme;
  const isDark = effectiveTheme === 'dark';
  const handleToggleTheme = () => {
    if (externalToggleTheme) {
      externalToggleTheme();
    } else {
      setLocalTheme(prev => {
        const next = prev === 'light' ? 'dark' : 'light';
        try { localStorage.setItem('smarthosto_theme', next); } catch {}
        return next;
      });
    }
  };

  // Navigation State: the 6 core menus of Super Admin
  const [activeMenu, setActiveMenu] = useState<'DASHBOARD' | 'USERS' | 'LICENSES' | 'FINANCES' | 'SERVICES' | 'SETTINGS'>('DASHBOARD');
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // Shortcut for opening a specific clinic in Services manager
  const [targetClinicForServices, setTargetClinicForServices] = useState<string | null>(null);

  // Toast Notification State
  const [toast, setToast] = useState<{ message: string; type: 'success' | 'error' | 'info' } | null>(null);

  const showToast = (message: string, type: 'success' | 'error' | 'info' = 'success') => {
    setToast({ message, type });
    setTimeout(() => setToast(null), 4000);
  };

  // --- FIRESTORE PERSISTED DATA ---
  const [rawClinics, setRawClinics] = useState<ClinicTenant[]>([]);
  const [invoices, setInvoices] = useState<SubscriptionInvoice[]>([]);
  const [logs, setLogs] = useState<SaaSLog[]>([]);
  const [hospitalUsers, setHospitalUsers] = useState<UserType[]>([]);
  const [plans, setPlans] = useState<Record<string, CommercialPlanRecord>>(() => {
    const initial: Record<string, CommercialPlanRecord> = {};
    Object.keys(SAAS_PLANS).forEach((k) => {
      const p = SAAS_PLANS[k as SaaSPlanId];
      initial[k] = {
        ...p,
        nom_licence: p.label,
        status: 'ACTIVE',
        durationLabel: '1 Mois / 1 An renouvelable',
        createdAt: '2024-01-01',
        updatedAt: '2024-01-01'
      };
    });
    return initial;
  });
  const [globalConfig, setGlobalConfig] = useState<any>({
    defaultCurrency: 'FCFA',
    defaultLanguage: 'Français',
    platformName: 'SmartHosto Cloud SaaS'
  });

  // Listeners
  useEffect(() => {
    const unsubClinics = onSnapshot(collection(db, 'saas_clinics'), (snap) => {
      setRawClinics(snap.docs.map(d => ({ ...(d.data() as any), id: d.id } as ClinicTenant)));
    }, (err) => console.warn('Error reading clinics:', err));

    const unsubInvoices = onSnapshot(query(collection(db, 'saas_invoices'), orderBy('dueDate', 'desc')), (snap) => {
      setInvoices(snap.docs.map(d => {
        const data = d.data() as any;
        return {
          ...data,
          id: data.id || d.id,
          _docId: d.id
        } as SubscriptionInvoice;
      }));
    }, (err) => console.warn('Error reading invoices:', err));

    const unsubLogs = onSnapshot(query(collection(db, 'saas_logs'), orderBy('timestamp', 'desc'), limit(150)), (snap) => {
      setLogs(snap.docs.map(d => ({ ...(d.data() as any), id: d.id } as SaaSLog)));
    }, (err) => console.warn('Error reading logs:', err));

    const unsubUsers = onSnapshot(collection(db, 'hospital_users'), (snap) => {
      setHospitalUsers(snap.docs.map(d => ({ ...(d.data() as any), id: d.id } as UserType)));
    }, (err) => console.warn('Error reading users:', err));

    const unsubPlans = onSnapshot(collection(db, 'saas_plans'), (snap) => {
      if (!snap.empty) {
        const dbPlans: Record<string, CommercialPlanRecord> = {};
        snap.forEach((docSnap) => {
          const data = docSnap.data() as any;
          const id = (data.id || docSnap.id).toUpperCase();
          const fallback = SAAS_PLANS[id as SaaSPlanId] || SAAS_PLANS.STANDARD;
          dbPlans[id] = {
            ...fallback,
            ...data,
            id,
            max_users: Number(data.max_users) || fallback.max_users,
            pricePerExtraUserFCFA: data.pricePerExtraUserFCFA !== undefined ? Number(data.pricePerExtraUserFCFA) : fallback.pricePerExtraUserFCFA,
            monthlyPriceFCFA: data.monthlyPriceFCFA !== undefined ? Number(data.monthlyPriceFCFA) : fallback.monthlyPriceFCFA,
            includedServiceIds: Array.isArray(data.includedServiceIds) && data.includedServiceIds.length > 0 ? data.includedServiceIds : fallback.includedServiceIds,
            status: data.status || 'ACTIVE',
            durationLabel: data.durationLabel || `${data.durationValue || 1} ${data.durationUnit || 'Années'}`
          };
        });
        setPlans(prev => ({ ...prev, ...dbPlans }));
      }
    }, (err) => console.warn('Error reading saas_plans:', err));

    const unsubConfig = onSnapshot(collection(db, 'saas_global_config'), (snap) => {
      if (!snap.empty) {
        setGlobalConfig(snap.docs[0].data());
      }
    }, (err) => console.warn('Error reading config:', err));

    return () => {
      unsubClinics();
      unsubInvoices();
      unsubLogs();
      unsubUsers();
      unsubPlans();
      unsubConfig();
    };
  }, []);

  // Synchronize live active user counts per structure from hospitalUsers
  const clinics = React.useMemo<ClinicTenant[]>(() => {
    return rawClinics.map(c => {
      const clinicStaffCount = hospitalUsers.filter(u => {
        const isSuper =
          u.role === Role.SUPER_ADMIN ||
          String(u.role || '').toUpperCase() === 'SUPER_ADMIN' ||
          u.roles?.includes('role_super_admin') ||
          (u.username || '').toLowerCase() === 'superadmin' ||
          (u.username || '').toLowerCase() === 'sa1' ||
          (u.id || '').toLowerCase() === 'super_admin_id' ||
          (u.id || '').toLowerCase() === 'sa1_superadmin';
        if (isSuper) return false;
        const userHosp = (u as any).clinicId || (u as any).hospital_id || (u as any).structureId;
        if (userHosp && userHosp === c.id) return true;
        if (u.id === `usr_${c.id}_admin`) return true;
        return false;
      }).length;

      const planDef = plans[(c.licenseType || 'STANDARD').toUpperCase()] || SAAS_PLANS[c.licenseType as SaaSPlanId] || SAAS_PLANS.STANDARD;
      const effectiveMaxUsers = Number(c.quotas?.maxUsers) || Number(planDef.max_users) || 15;

      return {
        ...c,
        quotas: {
          ...(c.quotas || {
            maxPatients: 5000,
            maxStorageGB: 50,
            maxSites: 1,
            maxMonthlyConsultations: 1000,
            maxMonthlyHospitalizations: 100
          }),
          maxUsers: effectiveMaxUsers
        },
        usage: {
          ...(c.usage || {
            totalPatients: 0,
            storageUsedGB: 0.1,
            sitesUsed: 1,
            monthlyConsultations: 0,
            monthlyHospitalizations: 0,
            monthlyPrescriptions: 0,
            totalExams: 0,
            dailyConnections: 1
          }),
          activeUsers: Math.max(clinicStaffCount, c.usage?.activeUsers || 1)
        }
      };
    }).sort((a, b) => {
      const dateA = new Date(a.createdAt || 0).getTime() || 0;
      const dateB = new Date(b.createdAt || 0).getTime() || 0;
      if (dateB !== dateA) return dateB - dateA;
      return String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
    });
  }, [rawClinics, hospitalUsers, plans]);

  // Compute counts for Super Admin badges
  const superAdminsCount = hospitalUsers.filter(
    u =>
      u.role === Role.SUPER_ADMIN ||
      String(u.role || '').toUpperCase() === 'SUPER_ADMIN' ||
      u.roles?.includes('role_super_admin') ||
      (u.username || '').toLowerCase() === 'superadmin' ||
      (u.username || '').toLowerCase() === 'sa1' ||
      (u.id || '').toLowerCase() === 'super_admin_id' ||
      (u.id || '').toLowerCase() === 'sa1_superadmin'
  ).length || 1;

  const totalHospitalUsersCount = hospitalUsers.filter(
    u =>
      u.role !== Role.SUPER_ADMIN &&
      String(u.role || '').toUpperCase() !== 'SUPER_ADMIN' &&
      !u.roles?.includes('role_super_admin') &&
      (u.username || '').toLowerCase() !== 'superadmin' &&
      (u.username || '').toLowerCase() !== 'sa1'
  ).length;

  // Handle Switch to Services tab with a specific clinic selected
  const handleNavigateToServicesForClinic = (clinicId: string) => {
    setTargetClinicForServices(clinicId);
    setActiveMenu('SERVICES');
  };

  // Handle Tenant Context Switch (impersonation/inspection)
  const handleSwitchTenantContext = (clinic: ClinicTenant) => {
    const tenantConfig = {
      name: clinic.name,
      address: clinic.address,
      phone: clinic.phone,
      logo: '',
      language: 'FR',
      currency: clinic.licenseType === 'DEMO' ? 'XAF' : 'FCFA',
      theme: 'rose',
      tenantId: clinic.id
    };
    localStorage.setItem('hospital_config', JSON.stringify(tenantConfig));
    showToast(`Contexte basculé vers: ${clinic.name}. Ouverture de l'accueil hospitalier...`, 'info');
    if (onInspectTenant) {
      onInspectTenant(clinic);
    }
  };

  // Nav items definition (The requested 6 menus)
  const navMenuItems = [
    {
      id: 'DASHBOARD' as const,
      label: 'Tableau de bord',
      icon: LayoutDashboard,
      badge: null
    },
    {
      id: 'USERS' as const,
      label: 'Utilisateurs & Structures',
      icon: Users,
      badge: `${clinics.length}`
    },
    {
      id: 'LICENSES' as const,
      label: 'Gestion des Licences',
      icon: Key,
      badge: 'Quotas'
    },
    {
      id: 'FINANCES' as const,
      label: 'Paramètres financiers',
      icon: CreditCard,
      badge: null
    },
    {
      id: 'SERVICES' as const,
      label: 'Services et départements',
      icon: Layers,
      badge: 'Par structure'
    },
    {
      id: 'SETTINGS' as const,
      label: 'Paramètres de la plateforme',
      icon: Settings,
      badge: null
    }
  ];

  const activeClinicsCount = clinics.filter(c => c.status === 'ACTIVE').length;

  return (
    <div
      className={`superadmin-shell ${
        isDark ? 'superadmin-dark' : 'superadmin-light'
      } min-h-screen flex flex-col font-sans transition-colors duration-300 selection:bg-rose-500/25 ${
        isDark ? 'bg-[#171923] text-slate-100' : 'bg-[#f3f5fa] text-slate-900'
      }`}
    >
      
      {/* TOAST NOTIFICATION CONTAINER */}
      {toast && (
        <div className="fixed top-5 right-5 z-50 animate-in fade-in slide-in-from-top-4">
          <div className={`px-4 py-3 rounded-2xl shadow-2xl flex items-center gap-2.5 border text-xs font-bold backdrop-blur-xl ${
            isDark
              ? toast.type === 'success' 
                ? 'bg-[#232634] border-emerald-400/45 text-emerald-200 shadow-emerald-950/50' 
                : toast.type === 'error'
                ? 'bg-[#232634] border-rose-400/45 text-rose-200 shadow-rose-950/50'
                : 'bg-[#232634] border-sky-400/45 text-sky-200 shadow-sky-950/50'
              : toast.type === 'success'
                ? 'bg-white border-emerald-300 text-emerald-800 shadow-[0_12px_28px_-6px_rgba(16,185,129,0.22)]'
                : toast.type === 'error'
                ? 'bg-white border-rose-300 text-rose-800 shadow-[0_12px_28px_-6px_rgba(225,29,72,0.22)]'
                : 'bg-white border-blue-300 text-blue-800 shadow-[0_12px_28px_-6px_rgba(37,99,235,0.2)]'
          }`}>
            {toast.type === 'success' ? <CheckCircle2 size={15} className="shrink-0" /> : <AlertCircle size={15} className="shrink-0" />}
            <span>{toast.message}</span>
          </div>
        </div>
      )}

      {/* ELEVATED SHINY TOP COMMAND HEADER */}
      <header
        className={`h-16 border-b backdrop-blur-xl px-4 md:px-6 flex items-center justify-between sticky top-0 z-40 transition-colors duration-300 ${
          isDark
            ? 'bg-gradient-to-b from-[#252836]/95 to-[#1d202b]/95 border-white/[0.14] shadow-[0_10px_28px_-6px_rgba(0,0,0,0.55),inset_0_1px_0_0_rgba(255,255,255,0.18)]'
            : 'bg-white/95 border-slate-200/90 shadow-[0_6px_24px_-6px_rgba(15,23,42,0.08),inset_0_1px_0_0_#ffffff]'
        }`}
      >
        
        {/* Left: Branding & Cockpit Title */}
        <div className="flex items-center gap-3">
          <button 
            type="button"
            onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
            className={`md:hidden p-2 rounded-xl border transition-colors cursor-pointer ${
              isDark
                ? 'bg-white/[0.06] border-white/15 text-slate-200 hover:bg-white/10'
                : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
            }`}
          >
            {mobileMenuOpen ? <X size={18} /> : <Menu size={18} />}
          </button>

          <button
            type="button"
            onClick={() => setIsSidebarCollapsed(v => !v)}
            title={isSidebarCollapsed ? 'Déplier la barre latérale' : 'Réduire la barre latérale'}
            className={`hidden md:flex p-2 rounded-xl border transition-all cursor-pointer ${
              isDark
                ? 'bg-white/[0.06] border-white/15 text-slate-200 hover:text-white hover:bg-white/10'
                : 'bg-slate-50/90 border-slate-200/90 text-slate-600 hover:text-slate-900 hover:bg-slate-100 shadow-2xs'
            }`}
          >
            {isSidebarCollapsed ? <PanelLeftOpen size={16} /> : <PanelLeftClose size={16} />}
          </button>

          <div className="w-9 h-9 rounded-2xl bg-gradient-to-br from-rose-500 via-rose-600 to-indigo-600 border border-white/30 flex items-center justify-center shadow-[0_6px_16px_rgba(225,29,72,0.38),inset_0_1px_0_0_rgba(255,255,255,0.45)] sa-keep-white shrink-0">
            <ShieldCheck size={19} className="text-white" />
          </div>

          <div className="flex items-center gap-2.5 min-w-0">
            <span className={`font-extrabold text-[15px] tracking-tight ${isDark ? 'text-white' : 'text-slate-900'}`}>
              SmartHosto
            </span>
            <span
              className={`px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider border ${
                isDark
                  ? 'bg-rose-500/20 text-rose-200 border-rose-400/40'
                  : 'bg-rose-50 text-rose-700 border-rose-200'
              }`}
            >
              Super Admin
            </span>
            <span
              className={`text-xs font-semibold hidden lg:inline border-l pl-3 ${
                isDark ? 'text-slate-300 border-white/15' : 'text-slate-500 border-slate-200'
              }`}
            >
              Gouvernance Commerciale & Multi-Tenant
            </span>
          </div>
        </div>

        {/* Right: White/Dark Theme Switcher, User Profile & Logout */}
        <div className="flex items-center gap-2.5">
          {/* Crisp Light / Dark Mode Switcher */}
          <button
            type="button"
            onClick={handleToggleTheme}
            title={isDark ? 'Passer en Mode Clair (Blanc)' : 'Passer en Mode Sombre'}
            className={`px-3 py-1.5 rounded-xl border text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer ${
              isDark
                ? 'bg-amber-400/15 hover:bg-amber-400/25 text-amber-200 border-amber-300/35 shadow-[0_4px_14px_rgba(251,191,36,0.16),inset_0_1px_0_0_rgba(255,255,255,0.18)]'
                : 'bg-slate-900 hover:bg-slate-800 text-white border-slate-800 shadow-[0_4px_14px_rgba(15,23,42,0.18)] sa-keep-white'
            }`}
          >
            {isDark ? <Sun size={14} className="text-amber-300" /> : <Moon size={14} className="text-sky-300" />}
            <span className="hidden sm:inline">{isDark ? 'Mode Clair' : 'Mode Sombre'}</span>
          </button>

          <div
            className={`hidden sm:flex items-center gap-2 px-3 py-1.5 rounded-xl border transition-colors ${
              isDark
                ? 'bg-[#262a38] border-white/15 shadow-[inset_0_1px_0_0_rgba(255,255,255,0.15)]'
                : 'bg-slate-50/90 border-slate-200/90 shadow-[inset_0_1px_0_0_#ffffff]'
            }`}
          >
            <div className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse shadow-[0_0_8px_rgba(16,185,129,0.7)]" />
            <span className={`text-xs font-bold ${isDark ? 'text-white' : 'text-slate-800'}`}>
              {currentUser?.name || 'Éditeur SmartHosto'}
            </span>
            <span className={`text-[11px] font-mono font-bold ${isDark ? 'text-indigo-300' : 'text-indigo-600'}`}>
              (@{currentUser?.username || 'superadmin'})
            </span>
          </div>

          <button
            type="button"
            onClick={onBackToDashboard}
            data-guide-title="Déconnexion Super Admin"
            data-guide-desc="Ferme la session du Centre de Contrôle multi-tenant et retourne à l'écran de connexion."
            className={`px-3.5 py-1.5 rounded-xl border text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer ${
              isDark
                ? 'bg-[#262a38] hover:bg-rose-600/30 text-slate-100 hover:text-white border-white/15 hover:border-rose-400/50 shadow-[0_4px_12px_rgba(0,0,0,0.35),inset_0_1px_0_0_rgba(255,255,255,0.14)]'
                : 'bg-white hover:bg-rose-50 text-slate-700 hover:text-rose-700 border-slate-300/90 hover:border-rose-300 shadow-[0_3px_10px_rgba(15,23,42,0.06)]'
            }`}
            title="Quitter la session d'administration"
          >
            <LogOut size={13} />
            <span className="hidden xs:inline">Déconnexion</span>
          </button>
        </div>

      </header>

      {/* MAIN LAYOUT: ELEVATED FLOATING SIDEBAR + CRISP WORKSPACE */}
      <div className="flex-1 flex overflow-hidden relative">
        
        {/* Mobile Backdrop */}
        {mobileMenuOpen && (
          <div
            onClick={() => setMobileMenuOpen(false)}
            className="fixed inset-0 top-16 bg-slate-950/45 backdrop-blur-xs z-30 md:hidden"
          />
        )}

        {/* SCULPTED FLOATING SHINY SIDEBAR NAVIGATION */}
        <aside
          className={`${
            isSidebarCollapsed ? 'w-[78px]' : 'w-64'
          } flex flex-col justify-between shrink-0 transition-all duration-300 md:my-3 md:ml-3 md:rounded-[1.4rem] border ${
            isDark
              ? 'bg-gradient-to-b from-[#252836] to-[#1d202b] border-white/[0.16] shadow-[0_18px_42px_-8px_rgba(0,0,0,0.65),inset_0_1px_0_0_rgba(255,255,255,0.22)]'
              : 'bg-gradient-to-b from-white to-[#f9fbff] border-slate-200/95 shadow-[0_14px_38px_-8px_rgba(15,23,42,0.13),inset_0_1px_0_0_#ffffff]'
          } ${
            mobileMenuOpen
              ? 'fixed inset-y-16 left-0 z-40 w-64 rounded-none my-0 ml-0'
              : 'hidden md:flex'
          }`}
        >
          
          {/* Menu Items */}
          <div className="p-3 space-y-1.5 overflow-y-auto">
            {!isSidebarCollapsed && (
              <div
                className={`px-3 py-1.5 text-[10px] font-black uppercase tracking-widest ${
                  isDark ? 'text-slate-400' : 'text-slate-500'
                }`}
              >
                Navigation Plateforme
              </div>
            )}

            {navMenuItems.map((item) => {
              const isActive = activeMenu === item.id;
              const Icon = item.icon;

              return (
                <button
                  key={item.id}
                  type="button"
                  title={isSidebarCollapsed ? item.label : undefined}
                  onClick={() => {
                    setActiveMenu(item.id);
                    setMobileMenuOpen(false);
                    if (item.id !== 'SERVICES') {
                      setTargetClinicForServices(null);
                    }
                  }}
                  data-guide-title={`Super Admin — ${item.label}`}
                  data-guide-desc={`Ouvre la section ${item.label} du Centre de Contrôle pour piloter les établissements, licences et services SaaS.`}
                  className={`w-full ${
                    isSidebarCollapsed ? 'px-2 py-3 justify-center' : 'px-3.5 py-2.5 justify-between'
                  } rounded-2xl text-xs font-bold transition-all flex items-center text-left cursor-pointer group ${
                    isActive
                      ? 'bg-gradient-to-r from-rose-600 via-rose-600 to-indigo-600 text-white shadow-[0_8px_20px_-4px_rgba(225,29,72,0.45),inset_0_1px_0_0_rgba(255,255,255,0.35)] border border-rose-400/45 sa-keep-white'
                      : isDark
                      ? 'text-slate-200 hover:text-white hover:bg-white/[0.08] border border-transparent hover:border-white/[0.12]'
                      : 'text-slate-700 hover:text-slate-950 hover:bg-slate-100/90 border border-transparent hover:border-slate-200/80'
                  }`}
                >
                  <div className={`flex items-center ${isSidebarCollapsed ? 'justify-center' : 'gap-2.5 min-w-0'}`}>
                    <div
                      className={`p-1.5 rounded-xl transition-colors shrink-0 ${
                        isActive
                          ? 'bg-white/20 text-white'
                          : isDark
                          ? 'bg-white/[0.06] text-slate-300 group-hover:text-rose-300 group-hover:bg-rose-500/15'
                          : 'bg-slate-100 text-slate-600 group-hover:text-rose-600 group-hover:bg-rose-50'
                      }`}
                    >
                      <Icon size={16} />
                    </div>
                    {!isSidebarCollapsed && <span className="truncate">{item.label}</span>}
                  </div>

                  {!isSidebarCollapsed && item.badge && (
                    <span
                      className={`px-2 py-0.5 rounded-lg text-[10px] font-black shrink-0 ${
                        isActive
                          ? 'bg-white/22 text-white'
                          : isDark
                          ? 'bg-white/10 text-slate-200 border border-white/10'
                          : 'bg-slate-100 text-slate-700 border border-slate-200/80'
                      }`}
                    >
                      {item.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {/* Bottom Portfolio Card in Sidebar */}
          <div className={`p-3 border-t ${isDark ? 'border-white/12' : 'border-slate-200/80'}`}>
            {isSidebarCollapsed ? (
              <div
                title={`${clinics.length} structures (${activeClinicsCount} actives)`}
                className={`p-2 rounded-2xl border flex flex-col items-center justify-center ${
                  isDark
                    ? 'bg-rose-500/15 border-rose-400/30 text-rose-200'
                    : 'bg-rose-50 border-rose-200 text-rose-700'
                }`}
              >
                <span className="text-sm font-black leading-none">{clinics.length}</span>
                <span className="text-[9px] font-bold mt-0.5">Hôp.</span>
              </div>
            ) : (
              <div
                data-guide-title="Portefeuille Établissements Multi-Tenant"
                data-guide-desc="Synthèse du nombre total d'hôpitaux/cliniques hébergés sur la plateforme avec isolation stricte des données par tenant."
                className={`p-3.5 rounded-2xl border text-[11px] transition-colors ${
                  isDark
                    ? 'bg-[#1b1e29] border-white/14 text-slate-200 shadow-[inset_0_1px_0_0_rgba(255,255,255,0.12)]'
                    : 'bg-gradient-to-br from-slate-50 to-indigo-50/60 border-slate-200/90 text-slate-700 shadow-[inset_0_1px_0_0_#ffffff]'
                }`}
              >
                <div className="flex items-center justify-between mb-1.5">
                  <span className={`font-extrabold ${isDark ? 'text-white' : 'text-slate-900'}`}>
                    Portefeuille Clients
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded-full font-black text-[10px] border ${
                      isDark
                        ? 'bg-rose-500/20 border-rose-400/35 text-rose-200'
                        : 'bg-rose-100 border-rose-200 text-rose-700'
                    }`}
                  >
                    {clinics.length}
                  </span>
                </div>
                <div className="flex items-center justify-between text-[11px]">
                  <span className={isDark ? 'text-emerald-300 font-bold' : 'text-emerald-700 font-bold'}>
                    ● {activeClinicsCount} actives
                  </span>
                  <span className={isDark ? 'text-slate-400 font-semibold' : 'text-slate-500 font-semibold'}>
                    {superAdminsCount} Super Admin{superAdminsCount > 1 ? 's' : ''}
                  </span>
                </div>
                <p className={`text-[10.5px] mt-1.5 ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
                  Isolation multi-tenant active & sécurisée.
                </p>
              </div>
            )}
          </div>

        </aside>

        {/* CONTENT WORKSPACE */}
        <main
          className={`flex-1 overflow-y-auto p-4 md:p-6 transition-colors duration-300 ${
            isDark ? 'bg-[#171923]' : 'bg-[#f3f5fa]'
          }`}
        >
          <div className="max-w-7xl mx-auto">
            
            {/* 1. Tableau de bord */}
            {activeMenu === 'DASHBOARD' && (
              <SuperAdminDashboard 
                clinics={clinics}
                invoices={invoices}
                plans={plans}
                superAdminsCount={superAdminsCount}
                totalHospitalUsersCount={totalHospitalUsersCount}
                theme={effectiveTheme}
                onInspectTenant={handleSwitchTenantContext}
                onNavigateToTab={(tab) => {
                  if (tab === 'USERS') setActiveMenu('USERS');
                  else if (tab === 'LICENSES') setActiveMenu('LICENSES');
                  else if (tab === 'FINANCES') setActiveMenu('FINANCES');
                  else if (tab === 'SERVICES') setActiveMenu('SERVICES');
                  else if (tab === 'SETTINGS') setActiveMenu('SETTINGS');
                }}
              />
            )}

            {/* 2. Utilisateurs */}
            {activeMenu === 'USERS' && (
              <SuperAdminUsers 
                clinics={clinics}
                hospitalUsers={hospitalUsers}
                plans={plans}
                currentUser={currentUser}
                showToast={showToast}
                onNavigateToServices={handleNavigateToServicesForClinic}
              />
            )}

            {/* 3. Licences */}
            {activeMenu === 'LICENSES' && (
              <SuperAdminLicenses 
                clinics={clinics}
                plans={plans}
                setPlans={setPlans}
                currentUser={currentUser}
                showToast={showToast}
                onNavigateToServices={handleNavigateToServicesForClinic}
              />
            )}

            {/* 4. Paramètres financiers */}
            {activeMenu === 'FINANCES' && (
              <SuperAdminFinances 
                clinics={clinics}
                invoices={invoices}
                plans={plans}
                currentUser={currentUser}
                showToast={showToast}
              />
            )}

            {/* 5. Services et départements (gestion par structure) */}
            {activeMenu === 'SERVICES' && (
              <StructureServicesManager 
                clinics={clinics}
                plans={plans}
                currentUser={currentUser}
                onSwitchTenantContext={handleSwitchTenantContext}
                showToast={showToast}
                initialSelectedClinicId={targetClinicForServices}
              />
            )}

            {/* 6. Paramètres de la plateforme */}
            {activeMenu === 'SETTINGS' && (
              <SuperAdminSettings 
                clinics={clinics}
                logs={logs}
                globalConfig={globalConfig}
                currentUser={currentUser}
                showToast={showToast}
                onSwitchTenantContext={handleSwitchTenantContext}
              />
            )}

          </div>
        </main>

      </div>

    </div>
  );
};
