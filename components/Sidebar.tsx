
import React from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { Avatar } from './common/Avatar';
import { 
  Users, 
  Stethoscope, 
  Beaker, 
  BedDouble, 
  Baby, 
  Pill, 
  CreditCard, 
  LayoutDashboard,
  LogOut,
  UserCheck,
  TrendingUp,
  ChevronLeft,
  Settings,
  ShieldAlert,
  Shield,
  Hospital,
  Building2,
  Wrench,
  ArrowLeft,
  Activity,
  HeartPulse,
  Database,
  Calendar,
  History,
  AlertCircle,
  Bell,
  Eye,
  Clock,
  Navigation,
  Calculator,
  Landmark,
  Search,
  ClipboardList,
  ShieldCheck,
  Printer,
  Package,
  DollarSign,
  Percent,
  Truck,
  FileText,
  Zap,
  Grid,
  Lock,
  Unlock,
  CheckSquare,
  Heart,
  Syringe,
  Home,
  MessageSquare,
  Palette,
  Sun,
  Moon
} from 'lucide-react';
import { Role, User, EmergencySubMenu, NurseSubMenu, ReceptionSubMenu, CashierSubMenu, LabSubMenu, InpatientSubMenu, PharmacySubMenu, AccountingSubMenu, MaternitySubMenu, ConsultationSubMenu } from '../types';
import { useSystemAlerts } from '../hooks/useSystemAlerts';
import { useHospitalServices, useSettings } from '../hooks/useSettings';
import { isModuleActiveAndAvailable, isUserAuthorizedForModule } from '../src/config/modules';
import { useCustomRoles } from '../hooks/useCustomRoles';
import { useFestiveAmbiance } from '../contexts/FestiveAmbianceContext';
import { SidebarPineDecor, FestiveLogoAccent } from './festive/SidebarPineDecor';

interface SidebarProps {
  user: User;
  currentRole: Role | 'DASHBOARD' | 'SETTING' | 'IMAGERIE'; 
  setRole: (role: any) => void;
  onLogout: () => void;
  isOpen: boolean;
  onClose: () => void;
  isExpanded: boolean;
  onToggleExpand: (expanded: boolean) => void;
  isLocked: boolean;
  onToggleLock: () => void;
  theme: 'light' | 'dark';
  toggleTheme: () => void;
  activeSettingsTab?: 'users' | 'roles' | 'establishment' | 'appearance' | 'referentials' | 'cashier_settings' | 'services' | 'protocols' | 'hospitalization' | 'whatsapp_agent';
  setActiveSettingsTab?: (tab: 'users' | 'roles' | 'establishment' | 'appearance' | 'referentials' | 'cashier_settings' | 'services' | 'protocols' | 'hospitalization' | 'whatsapp_agent') => void;
  activeMaternityTab?: MaternitySubMenu;
  setActiveMaternityTab?: (tab: MaternitySubMenu) => void;
  activeConsultationTab?: ConsultationSubMenu;
  setActiveConsultationTab?: (tab: ConsultationSubMenu) => void;
  activeEmergencyTab?: EmergencySubMenu;
  setActiveEmergencyTab?: (tab: EmergencySubMenu) => void;
  activeReceptionTab?: ReceptionSubMenu;
  setActiveReceptionTab?: (tab: ReceptionSubMenu) => void;
  activeNurseTab?: NurseSubMenu;
  setActiveNurseTab?: (tab: NurseSubMenu) => void;
  activeCashierTab?: CashierSubMenu;
  setActiveCashierTab?: (tab: CashierSubMenu) => void;
  activeLabTab?: LabSubMenu;
  setActiveLabTab?: (tab: LabSubMenu) => void;
  activeInpatientTab?: InpatientSubMenu;
  setActiveInpatientTab?: (tab: InpatientSubMenu) => void;
  activePharmacyTab?: PharmacySubMenu;
  setActivePharmacyTab?: (tab: PharmacySubMenu) => void;
  activeAccountingTab?: AccountingSubMenu;
  setActiveAccountingTab?: (tab: AccountingSubMenu) => void;
  onOpenProfile?: () => void;
}

const Sidebar: React.FC<SidebarProps> = ({ 
  user, 
  currentRole, 
  setRole, 
  onLogout,
  onOpenProfile, 
  isOpen, 
  onClose,
  theme,
  toggleTheme,
  activeSettingsTab,
  setActiveSettingsTab,
  activeMaternityTab,
  setActiveMaternityTab,
  activeConsultationTab,
  setActiveConsultationTab,
  activeEmergencyTab,
  setActiveEmergencyTab,
  activeReceptionTab,
  setActiveReceptionTab,
  activeNurseTab,
  setActiveNurseTab,
  activeCashierTab,
  setActiveCashierTab,
  activeLabTab,
  setActiveLabTab,
  activeInpatientTab,
  setActiveInpatientTab,
  activePharmacyTab,
  setActivePharmacyTab,
  activeAccountingTab,
  setActiveAccountingTab,
  isExpanded,
  onToggleExpand,
  isLocked,
  onToggleLock
}) => {
  // Définition des accès par rôle (RBAC)
  const menuConfig = [
    { id: Role.RECEPTION, icon: Users, label: 'Accueil Patients', access: [Role.ADMIN, Role.SUPER_ADMIN, Role.RECEPTION, Role.DOCTOR, Role.NURSE] },
    { id: Role.NURSE, icon: Heart, label: 'Soins Infirmiers', access: [Role.ADMIN, Role.SUPER_ADMIN, Role.NURSE, Role.DOCTOR] },
    { id: Role.INPATIENT, icon: BedDouble, label: 'Hospitalisation', access: [Role.ADMIN, Role.SUPER_ADMIN, Role.DOCTOR, Role.NURSE, Role.INPATIENT] },
    { id: Role.URGENCE, icon: ShieldAlert, label: 'Urgences', access: [Role.ADMIN, Role.SUPER_ADMIN, Role.DOCTOR, Role.NURSE] },
    { id: Role.DOCTOR, icon: Stethoscope, label: 'Consultations', access: [Role.ADMIN, Role.SUPER_ADMIN, Role.DOCTOR] },
    { id: Role.LAB, icon: Beaker, label: 'Laboratoire', access: [Role.ADMIN, Role.SUPER_ADMIN, Role.LAB] },
    { id: Role.MATERNITY, icon: Baby, label: 'Maternité', access: [Role.ADMIN, Role.SUPER_ADMIN, Role.MATERNITY, Role.DOCTOR] },
    { id: Role.PHARMACY, icon: Pill, label: 'Pharmacie', access: [Role.ADMIN, Role.SUPER_ADMIN, Role.PHARMACY] },
    { id: Role.CASHIER, icon: CreditCard, label: 'Caisse & Facturation', access: [Role.ADMIN, Role.SUPER_ADMIN, Role.CASHIER, Role.ACCOUNTANT] },
    { id: Role.ACCOUNTANT, icon: TrendingUp, label: 'Gestion & Compta', access: [Role.ADMIN, Role.SUPER_ADMIN, Role.ACCOUNTANT] },
    { id: 'SETTING', icon: Settings, label: 'Paramétrage', access: [Role.ADMIN, Role.SUPER_ADMIN], special: true },
  ];

  const nurseMenu = [
    { id: 'triage', label: 'Triage & Constantes', icon: Stethoscope },
    { id: 'soins', label: 'Soins & Actes Prescrits', icon: Syringe },
    { id: 'historique', label: 'Historique Triages', icon: FileText },
    { id: 'dashboard', label: 'Vue d\'ensemble', icon: LayoutDashboard },
  ];

  const settingsMenu = [
    { id: 'users', label: 'Utilisateurs & RH', icon: Users },
    { id: 'roles', label: 'Rôles & Permissions', icon: Shield },
    { id: 'hospitalisation', label: 'Chambres & Lits', icon: BedDouble },
    { id: 'referentials', label: 'Référentiels', icon: Database },
    { id: 'services', label: 'Services & Tarification', icon: Hospital },
    { id: 'establishment', label: 'Établissement', icon: Settings },
    { id: 'cashier_settings', label: 'Paramètres de la caisse', icon: CreditCard },
    { id: 'protocols', label: 'Catalogue Protocoles', icon: FileText },
    { id: 'appearance', label: 'Thèmes & Couleurs', icon: Palette },
    { id: 'whatsapp_agent', label: 'WhatsApp', icon: MessageSquare },
  ];

  const maternityMenu = [
    { id: 'dashboard', label: 'Tableau de Bord', icon: LayoutDashboard },
    { id: 'waiting_room', label: 'Salle d\'Attente', icon: Users },
    { id: 'cpn', label: 'Espace CPN', icon: Stethoscope },
    { id: 'delivery_room', label: 'Salle d\'Accouchement', icon: Baby },
    { id: 'history', label: 'Historique Obstétrical', icon: History },
  ];

  const consultationMenu = [
    { id: 'WAITING_ROOM', label: 'Salle d\'attente', icon: Users },
    { id: 'HISTORY', label: 'Archives & Historique', icon: History },
    { id: 'APPOINTMENTS', label: 'Rendez-vous', icon: Calendar },
    { id: 'dashboard', label: 'Tableau de Bord', icon: LayoutDashboard },
  ];
  
  const emergencyMenu = [
    { id: 'patients', label: 'Patients aux urgences', icon: Users },
    { id: 'historique', label: 'Historique des passages', icon: History },
  ];

  const receptionMenu = [
    { id: 'dashboard', label: 'Tableau de Bord', icon: LayoutDashboard },
    { id: 'triage', label: 'Admissions', icon: Users },
    { id: 'historique', label: 'Historique Patient', icon: History },
    { id: 'sorties', label: 'Sorties Admin', icon: LogOut },
    { id: 'profil', label: 'Mon Profil', icon: UserCheck },
  ];

  const cashierMenu = [
    { id: 'dashboard', label: 'Tableau de Bord', icon: LayoutDashboard },
    { id: 'facturation', label: 'Facturation', icon: Calculator },
    { id: 'pending', label: 'Demandes en attente', icon: Clock },
    { id: 'dettes', label: 'Gestion des Dettes', icon: AlertCircle },
    { id: 'daily', label: 'Transactions du jour', icon: Landmark },
  ];

  const labMenu = [
    { id: 'dashboard', label: 'Tableau de Bord', icon: LayoutDashboard },
    { id: 'demandes', label: 'Demandes & Prélèvements', icon: ClipboardList },
    { id: 'resultats', label: 'Saisie & Publication', icon: Activity },
    { id: 'rapports', label: 'Rapports & Archives', icon: Printer },
  ];

  const inpatientMenu = [
    { id: 'beds', label: 'Lits d\'hospitalisation', icon: BedDouble },
    { id: 'requests', label: 'Demandes admission', icon: Bell },
    { id: 'history', label: 'Historique des séjours', icon: History },
  ];

  const pharmacyMenu = [
    { id: 'dashboard', label: 'Tableau de Bord', icon: LayoutDashboard },
    { id: 'prescriptions', label: 'Ordonnances', icon: ClipboardList },
    { id: 'sales', label: 'Vente Directe / Stock', icon: Package },
    { id: 'history', label: 'Historique & KPIs', icon: FileText },
  ];

  const accountingMenu = [
    { id: 'dashboard', label: 'Tableau de Bord', icon: LayoutDashboard },
    { id: 'tresorerie', label: 'Trésorerie & Caisses', icon: Landmark },
    { id: 'depenses', label: 'Dépenses & Paiements', icon: CreditCard },
    { id: 'creances', label: 'Comptes Clients', icon: AlertCircle },
    { id: 'fournisseurs', label: 'Fournisseurs & Achats', icon: Truck },
  ];

  const { services } = useHospitalServices();
  const { establishment } = useSettings();
  const { isFestive } = useFestiveAmbiance();

  const { roles: customRoles } = useCustomRoles(user);

  // Filtrer les menus selon le statut d'activation du service (ou licence Super Admin) et le rôle de l'utilisateur
  const filteredItems = menuConfig.filter(item => {
    // 1. Strict service activation check: a module linked to a service must be active in Firestore or Super Admin license
    if (!isModuleActiveAndAvailable(item.id, services, establishment)) {
      return false;
    }

    // 2. Strict RBAC Access check
    return isUserAuthorizedForModule(user, item.id, customRoles);
  });

  const { alerts } = useSystemAlerts(user);

  const getModuleAlertInfo = (modId: any) => {
    let modAlerts: any[] = [];
    if (modId === Role.PHARMACY) {
      modAlerts = alerts.filter(a => a.source === 'PHARMACY');
    } else if (modId === Role.LAB) {
      modAlerts = alerts.filter(a => a.source === 'LAB');
    } else if (modId === Role.URGENCE) {
      modAlerts = alerts.filter(a => a.source === 'EMERGENCY' || a.source === 'TRIAGE');
    } else if (modId === Role.NURSE) {
      modAlerts = alerts.filter(a => a.source === 'BEDS');
    }

    if (modAlerts.length === 0) return { count: 0, type: 'info' as const };
    const hasCritical = modAlerts.some(a => a.severity === 'critical');
    return {
      count: modAlerts.length,
      type: hasCritical ? ('critical' as const) : ('warning' as const)
    };
  };

  return (
    <>
      {/* Mobile Overlay */}
      <AnimatePresence>
        {isOpen && (
          <motion.div 
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 bg-black/60 backdrop-blur-sm z-40 md:hidden"
            onClick={onClose}
          />
        )}
      </AnimatePresence>

      <motion.div 
        initial={false}
        onMouseEnter={() => !isLocked && onToggleExpand(true)}
        onMouseLeave={() => !isLocked && onToggleExpand(false)}
        animate={{ 
          x: isOpen || window.innerWidth >= 768 ? 0 : -120,
          opacity: isOpen || window.innerWidth >= 768 ? 1 : 0,
          width: isExpanded ? 248 : 74,
          height: '100vh',
          top: '0px',
          left: '0px'
        }}
        className={`fluent-rail fixed z-50 transition-colors duration-200 select-none ${
          isFestive
            ? 'bg-[#081022]/92 border-r border-sky-300/15 backdrop-blur-xl'
            : theme === 'dark'
            ? 'bg-[#1f1f21]'
            : 'bg-[#f3f4f8]'
        } ${isExpanded ? (theme === 'dark' ? 'shadow-[12px_0_32px_rgba(0,0,0,0.45)] border-r border-white/[0.06]' : 'shadow-[12px_0_32px_rgba(15,23,42,0.08)] border-r border-slate-200/80') : ''} overflow-hidden flex flex-col`}
      >
        {/* Top Brand Mark (Harmonized with Microsoft Store Fluent Launcher) */}
        <div className={`pt-3 pb-2.5 flex flex-col ${isExpanded ? 'items-start px-3.5' : 'items-center px-1.5'} gap-2.5 relative z-10 transition-all`}>
          <div className={`flex items-center ${isExpanded ? 'justify-between w-full' : 'justify-center w-full'}`}>
            <button 
              onClick={() => setRole('DASHBOARD')}
              className="flex items-center gap-2.5 cursor-pointer group min-w-0"
              title="Accueil SmartHosto"
            >
              <div className="relative w-9 h-9 rounded-xl bg-gradient-to-br from-[#2899f5] to-[#005fb8] text-white flex items-center justify-center shrink-0 shadow-[0_3px_12px_rgba(0,120,212,0.42),inset_0_1px_0_rgba(255,255,255,0.32)] group-hover:scale-[1.04] transition-transform">
                <Activity size={18} />
                <FestiveLogoAccent />
              </div>
              {isExpanded && (
                <div className="flex flex-col text-left min-w-0">
                  <h1 className={`text-[13.5px] font-semibold tracking-tight leading-none truncate ${theme === 'dark' || isFestive ? 'text-zinc-100' : 'text-slate-900'}`}>
                    SmartHosto
                  </h1>
                  <span className={`text-[10.5px] font-medium mt-1 truncate ${theme === 'dark' || isFestive ? 'text-[#60cdff]' : 'text-[#0067c0]'}`}>
                    Portail Clinique
                  </span>
                </div>
              )}
            </button>

            {isExpanded && (
              <button 
                onClick={(e) => {
                  e.stopPropagation();
                  onToggleLock();
                }}
                className={`p-1.5 rounded-lg transition-all cursor-pointer border shrink-0 ${
                  isLocked 
                    ? 'bg-[#0078d4] text-white border-[#3b9eff]/50'
                    : (theme === 'dark' || isFestive ? 'bg-white/[0.06] text-zinc-400 border-white/[0.08] hover:text-white hover:bg-white/[0.1]' : 'bg-white text-slate-500 border-slate-200 hover:text-[#0067c0]')
                }`}
                title={isLocked ? "Déverrouiller le menu" : "Épingler le menu"}
              >
                {isLocked ? <Lock size={14} /> : <Unlock size={14} />}
              </button>
            )}
          </div>
        </div>
        
        {/* Navigation Items */}
        <nav className={`flex-1 ${isExpanded ? 'px-2.5 items-stretch' : 'px-1.5 items-center w-full'} space-y-1 overflow-y-auto no-scrollbar py-1 relative z-10 flex flex-col transition-all`}>
          {currentRole === 'DASHBOARD' ? (
            filteredItems.map((item) => {
              const alertInfo = getModuleAlertInfo(item.id);
              return (
                <NavIcon 
                  key={item.id} 
                  icon={item.icon} 
                  label={item.label} 
                  active={currentRole === item.id}
                  onClick={() => setRole(item.id)}
                  theme={theme}
                  isExpanded={isExpanded}
                  badgeCount={alertInfo.count}
                  badgeType={alertInfo.type}
                />
              );
            })
          ) : (
            <>
              {/* Home Navigation Item */}
              <NavIcon 
                icon={Home} 
                label="Accueil Principal" 
                active={currentRole === 'DASHBOARD'}
                onClick={() => setRole('DASHBOARD')}
                theme={theme}
                isExpanded={isExpanded}
              />
              <div className={`h-[1px] my-1 transition-all ${isExpanded ? 'w-full' : 'w-8 mx-auto'} ${theme === 'dark' ? 'bg-white/10' : 'bg-slate-100'}`} />
              {/* Module Sub-Menu Icons */}
              {currentRole === Role.URGENCE && emergencyMenu.map(item => (
                <NavIcon 
                  key={item.id} 
                  icon={item.icon} 
                  label={item.label} 
                  active={activeEmergencyTab === item.id}
                  onClick={() => setActiveEmergencyTab?.(item.id as any)}
                  theme={theme}
                  isExpanded={isExpanded}
                />
              ))}
              {currentRole === Role.NURSE && nurseMenu.map(item => (
                <NavIcon 
                  key={item.id} 
                  icon={item.icon} 
                  label={item.label} 
                  active={activeNurseTab === item.id}
                  onClick={() => setActiveNurseTab?.(item.id as any)}
                  theme={theme}
                  isExpanded={isExpanded}
                />
              ))}
              {(currentRole === Role.INPATIENT || (currentRole as any) === 'HOSPITALISATION') && inpatientMenu.map(item => (
                <NavIcon 
                  key={item.id} 
                  icon={item.icon} 
                  label={item.label} 
                  active={activeInpatientTab === item.id}
                  onClick={() => setActiveInpatientTab?.(item.id as any)}
                  theme={theme}
                  isExpanded={isExpanded}
                />
              ))}
              {currentRole === Role.DOCTOR && consultationMenu.map(item => (
                <NavIcon 
                  key={item.id} 
                  icon={item.icon} 
                  label={item.label} 
                  active={activeConsultationTab === item.id}
                  onClick={() => setActiveConsultationTab?.(item.id as any)}
                  theme={theme}
                  isExpanded={isExpanded}
                />
              ))}
              {currentRole === Role.MATERNITY && maternityMenu.map(item => (
                <NavIcon 
                  key={item.id} 
                  icon={item.icon} 
                  label={item.label} 
                  active={activeMaternityTab === item.id}
                  onClick={() => setActiveMaternityTab?.(item.id as any)}
                  theme={theme}
                  isExpanded={isExpanded}
                />
              ))}
              {currentRole === Role.PHARMACY && pharmacyMenu.map(item => (
                <NavIcon 
                  key={item.id} 
                  icon={item.icon} 
                  label={item.label} 
                  active={activePharmacyTab === item.id}
                  onClick={() => setActivePharmacyTab?.(item.id as any)}
                  theme={theme}
                  isExpanded={isExpanded}
                />
              ))}
              {currentRole === Role.LAB && labMenu.map(item => (
                <NavIcon 
                  key={item.id} 
                  icon={item.icon} 
                  label={item.label} 
                  active={activeLabTab === item.id}
                  onClick={() => setActiveLabTab?.(item.id as any)}
                  theme={theme}
                  isExpanded={isExpanded}
                />
              ))}
              {currentRole === Role.CASHIER && cashierMenu.map(item => (
                <NavIcon 
                  key={item.id} 
                  icon={item.icon} 
                  label={item.label} 
                  active={activeCashierTab === item.id}
                  onClick={() => setActiveCashierTab?.(item.id as any)}
                  theme={theme}
                  isExpanded={isExpanded}
                />
              ))}
              {currentRole === Role.RECEPTION && receptionMenu.map(item => (
                <NavIcon 
                  key={item.id} 
                  icon={item.icon} 
                  label={item.label} 
                  active={activeReceptionTab === item.id}
                  onClick={() => setActiveReceptionTab?.(item.id as any)}
                  theme={theme}
                  isExpanded={isExpanded}
                />
              ))}
              {currentRole === Role.ACCOUNTANT && accountingMenu.map(item => (
                <NavIcon 
                  key={item.id} 
                  icon={item.icon} 
                  label={item.label} 
                  active={activeAccountingTab === item.id}
                  onClick={() => setActiveAccountingTab?.(item.id as any)}
                  theme={theme}
                  isExpanded={isExpanded}
                />
              ))}
              {currentRole === 'SETTING' && settingsMenu.map(item => (
                <NavIcon 
                  key={item.id} 
                  icon={item.icon} 
                  label={item.label} 
                  active={activeSettingsTab === item.id}
                  onClick={() => setActiveSettingsTab?.(item.id as any)}
                  theme={theme}
                  isExpanded={isExpanded}
                />
              ))}
            </>
          )}
        </nav>

        {/* Bottom Fluent Rail Actions (Harmonized with ModuleSelector) */}
        <div className={`pb-3 pt-2 flex flex-col ${isExpanded ? 'items-stretch px-2.5' : 'items-center px-1.5'} gap-1 relative z-10 transition-all border-t ${theme === 'dark' || isFestive ? 'border-white/[0.06]' : 'border-slate-200/80'}`}>
          <button 
            onClick={toggleTheme}
            className={`w-full rounded-lg transition-all duration-150 cursor-pointer flex items-center ${
              isExpanded 
                ? 'px-3 py-2 justify-start gap-3' 
                : 'py-2 flex-col justify-center gap-1'
            } ${
              theme === 'dark' || isFestive
                ? 'text-zinc-400 hover:bg-white/[0.06] hover:text-amber-300'
                : 'text-slate-600 hover:bg-slate-200/70 hover:text-[#0067c0]'
            }`}
            title={theme === 'dark' ? 'Passer en mode clair' : 'Passer en mode sombre'}
          >
            {theme === 'dark' ? <Sun size={18} className="shrink-0" /> : <Moon size={18} className="shrink-0" />}
            <span className={isExpanded ? 'text-[12.5px] font-medium truncate' : 'text-[10px] leading-none font-medium'}>
              {isExpanded ? (theme === 'dark' ? 'Mode Clair' : 'Mode Sombre') : (theme === 'dark' ? 'Clair' : 'Sombre')}
            </span>
          </button>

          <button 
            onClick={onLogout}
            className={`w-full rounded-lg transition-all duration-150 cursor-pointer flex items-center ${
              isExpanded 
                ? 'px-3 py-2 justify-start gap-3' 
                : 'py-2 flex-col justify-center gap-1'
            } ${
              theme === 'dark' || isFestive
                ? 'text-zinc-400 hover:bg-rose-500/15 hover:text-rose-400'
                : 'text-slate-600 hover:bg-rose-50 hover:text-rose-600'
            }`}
            title="Se déconnecter"
          >
            <LogOut size={18} className="shrink-0" />
            <span className={isExpanded ? 'text-[12.5px] font-medium truncate' : 'text-[10px] leading-none font-medium'}>
              {isExpanded ? 'Déconnexion' : 'Sortir'}
            </span>
          </button>

          {/* Circular Fluent User Profile Trigger */}
          <button
            type="button"
            onClick={() => onOpenProfile ? onOpenProfile() : window.dispatchEvent(new CustomEvent('open-user-profile'))}
            className={`mt-1 w-full rounded-lg transition-all cursor-pointer flex items-center ${
              isExpanded
                ? `px-2.5 py-2 gap-2.5 ${theme === 'dark' || isFestive ? 'hover:bg-white/[0.06]' : 'hover:bg-slate-200/70'}`
                : 'py-1.5 justify-center'
            }`}
            title={`${user.name} (${user.role}) — Mon Profil`}
          >
            <div className={`p-0.5 rounded-full ring-1 shrink-0 ${theme === 'dark' || isFestive ? 'ring-white/15 hover:ring-[#60cdff]/70' : 'ring-slate-300 hover:ring-[#0078d4]'}`}>
              <Avatar user={user} size={30} roundedClassName="rounded-full" />
            </div>
            {isExpanded && (
              <div className="flex flex-col overflow-hidden text-left min-w-0">
                <p className={`text-[12.5px] font-semibold truncate ${theme === 'dark' || isFestive ? 'text-zinc-100' : 'text-slate-900'}`}>{user.name}</p>
                <p className={`text-[10.5px] font-medium truncate ${theme === 'dark' || isFestive ? 'text-[#60cdff]' : 'text-[#0067c0]'}`}>{user.role}</p>
              </div>
            )}
          </button>
        </div>

        {/* Minimalist Snow-Dusted Pine Trees & Warm Fairy Lights Silhouette */}
        <SidebarPineDecor />
      </motion.div>
    </>
  );
};

// Sub-component for Windows 11 Fluent Navigation Rail Items
interface NavIconProps {
  icon: any;
  label: string;
  active?: boolean;
  onClick: () => void;
  theme: 'light' | 'dark';
  isExpanded: boolean;
  badgeCount?: number;
  badgeType?: 'critical' | 'warning' | 'info';
}

const NavIcon: React.FC<NavIconProps> = ({ icon: Icon, label, active, onClick, theme, isExpanded, badgeCount, badgeType }) => {
  const isDark = theme === 'dark';
  const compactLabel = label.split(/\s+/)[0].replace(/['’]$/, '').slice(0, 10);

  return (
    <div className="relative group/nav w-full">
      <button
        onClick={onClick}
        title={!isExpanded ? label : undefined}
        className={`relative w-full rounded-lg flex items-center transition-all duration-150 cursor-pointer ${
          isExpanded
            ? 'px-3 py-2.5 justify-start gap-3'
            : 'py-2 px-1 flex-col justify-center gap-1'
        } ${
          active
            ? isDark
              ? 'bg-white/[0.08] text-[#60cdff]'
              : 'bg-white text-[#0067c0] shadow-[0_1px_3px_rgba(15,23,42,0.08)]'
            : isDark
            ? 'text-zinc-400 hover:bg-white/[0.05] hover:text-zinc-100'
            : 'text-slate-600 hover:bg-slate-200/70 hover:text-slate-900'
        }`}
      >
        {/* Signature Windows 11 3px Active Blue Vertical Pill */}
        {active && (
          <span
            className={`absolute left-0.5 top-1/2 -translate-y-1/2 w-[3px] h-5 rounded-full ${
              isDark ? 'bg-[#60cdff]' : 'bg-[#0067c0]'
            }`}
          />
        )}

        <div className="relative shrink-0 flex items-center justify-center">
          <Icon size={19} strokeWidth={active ? 2.2 : 1.8} />
          {badgeCount && badgeCount > 0 && !isExpanded && (
            <span className={`absolute -top-1 -right-1.5 w-2 h-2 rounded-full ${badgeType === 'critical' ? 'bg-rose-500 animate-pulse' : 'bg-[#60cdff]'}`} />
          )}
        </div>

        {isExpanded ? (
          <div className="flex items-center justify-between flex-1 min-w-0 pr-0.5">
            <span className={`text-[12.5px] font-medium tracking-tight truncate leading-none ${
              active ? (isDark ? 'text-white font-semibold' : 'text-[#0067c0] font-semibold') : ''
            }`}>
              {label}
            </span>
            {badgeCount && badgeCount > 0 && (
              <span className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold text-white ${badgeType === 'critical' ? 'bg-rose-500 animate-pulse' : 'bg-amber-500'}`}>
                {badgeCount}
              </span>
            )}
          </div>
        ) : (
          <span className={`text-[10px] leading-none font-medium tracking-tight max-w-full truncate ${
            active
              ? isDark ? 'text-white' : 'text-[#0067c0]'
              : isDark ? 'text-zinc-400 group-hover/nav:text-zinc-200' : 'text-slate-600'
          }`}>
            {compactLabel}
          </span>
        )}
      </button>
    </div>
  );
};

export default Sidebar;
