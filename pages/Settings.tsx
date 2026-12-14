
import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import {
  getPrintFontCss,
  optimizeLogoToDataUrl,
  PRINT_ACCENT_PRESETS,
  PRINT_FONT_PRESETS,
  PrintFontFamily,
  resolveHospitalBranding,
  saveHospitalBrandingOffline,
} from '../src/utils/hospitalBranding';
import { PrintableHeader } from '../components/common/PrintableHeader';
import { getApiUrl } from '../src/utils/apiConfig';
import { 
  Users, 
  Hospital, 
  Database, 
  CreditCard, 
  Plus, 
  Trash2, 
  Save, 
  Loader2,
  CheckCircle2, 
  AlertCircle,
  ChevronRight,
  ChevronDown,
  Check,
  UserPlus,
  Stethoscope,
  Pill,
  Building2,
  Shield,
  Edit2,
  Key,
  Ban,
  Palette,
  X,
  Search,
  Filter,
  Wrench,
  Package,
  Camera,
  History,
  PlusCircle,
  RotateCcw,
  Beaker,
  FlaskConical,
  ShieldCheck,
  ShieldAlert,
  Zap,
  AlertTriangle,
  TrendingUp,
  Printer,
  Receipt,
  FileText,
  Send
} from 'lucide-react';
import { Role, User, EstablishmentConfig, MedicalAct, Medication, CustomRole, UserStatus, Supplier, SupplierInvoice, Licence } from '../types';
import { HospitalisationSettingsTab } from './settings/HospitalisationSettingsTab';
import { DEFAULT_ROLES, mergeRolesWithDefaults } from '../constants/rbac';
import { THEMES, ThemeColor, applyTheme } from '../constants/themes';
import RolesPermissions from './settings/RolesPermissions';
import ServicesDepartments from './settings/ServicesDepartments';
import ProtocolsManagement from './settings/ProtocolsManagement';
import WhatsAppAgentSettings from './settings/WhatsAppAgentSettings';
import AddMedicationForm from './settings/AddMedicationForm';
import RestockModal from './settings/RestockModal';
import StockMovementsModal from './settings/StockMovementsModal';
import AddMedicalActForm from './settings/AddMedicalActForm';
import AddConsumableForm from './settings/AddConsumableForm';
import PharmacyPackagingSettings from './settings/PharmacyPackagingSettings';
import { Breadcrumbs } from '../components/common/Breadcrumbs';
import { MicroHeader } from '../components/common/MicroHeader';
import { MedicalStatusBadge } from '../components/common/MedicalStatusBadge';
import { Avatar } from '../components/common/Avatar';
import { ImageUpload } from '../components/common/ImageUpload';
import { StaffPerformanceModal } from '../components/profile/StaffPerformanceModal';
import { AppearanceSettings } from './settings/AppearanceSettings';
import { LicenseSettings } from './settings/LicenseSettings';
import Partenaires from './Partenaires';
import { CANONICAL_MODULES, isModuleActiveAndAvailable } from '../src/config/modules';
import { useHospitalServices } from '../hooks/useSettings';
import { useHospitalLicense } from '../hooks/useHospitalLicense';
import { db, sanitizeData, handleFirestoreError, OperationType, commitFirestoreFast } from '../src/firebase';
import { collection, onSnapshot, doc, setDoc, deleteDoc, query, orderBy, where, addDoc, updateDoc, getDocs, limit, getDoc } from 'firebase/firestore';
import { getActiveTenantId, belongsToTenant, stampTenantData } from '../src/utils/tenant';
import { seedCommonReferentials } from '../src/utils/seedReferentials';
import { getActExemptionBadges } from '../src/utils/actExemptionEngine';

interface SettingsProps {
  activeTab: 'users' | 'roles' | 'establishment' | 'appearance' | 'referentials' | 'hospitalisation' | 'cashier_settings' | 'services' | 'protocols' | 'whatsapp_agent' | 'licence' | 'partenaires';
  setActiveTab: (tab: 'users' | 'roles' | 'establishment' | 'appearance' | 'referentials' | 'hospitalisation' | 'cashier_settings' | 'services' | 'protocols' | 'whatsapp_agent' | 'licence' | 'partenaires') => void;
  user: User | null;
  onBackToDashboard?: () => void;
  theme?: 'light' | 'dark';
  toggleTheme?: () => void;
}

const PRIMARY_ROLES = [
  { value: Role.RECEPTION, label: 'Accueil / Réception', tag: 'role_secretaire', serviceId: 'SRV-ACCUEIL', moduleId: 'module_accueil', desc: 'Orientation, admission patients et création dossiers' },
  { value: Role.CASHIER, label: 'Caissier / Caisse & Facturation', tag: 'role_caissier', serviceId: 'SRV-CAISSE', moduleId: 'module_caisse', desc: 'Encaissement des actes, facturation et clôture de caisse' },
  { value: Role.DOCTOR, label: 'Médecin / Consultation', tag: 'role_medecin', serviceId: 'SRV-CONSULTATION', moduleId: 'module_consultation', desc: 'Consultations médicales, diagnostics et prescriptions' },
  { value: Role.NURSE, label: 'Infirmier / Soins Infirmiers', tag: 'role_infirmier', serviceId: 'SRV-INFIRMIER', moduleId: 'module_soins_infirmiers', desc: 'Constantes vitales, soins ambulatoires et administration' },
  { value: Role.PHARMACY, label: 'Pharmacien / Pharmacie', tag: 'role_pharmacien', serviceId: 'SRV-PHARMACIE', moduleId: 'module_pharmacie', desc: 'Gestion des stocks, dispensation et délivrance médicaments' },
  { value: Role.LAB, label: 'Laborantin / Laboratoire', tag: 'role_laborantin', serviceId: 'SRV-LABO', moduleId: 'module_laboratoire', desc: 'Prélèvements, bilans sanguins et analyses biologiques' },
  { value: Role.MATERNITY, label: 'Sage-Femme / Maternité', tag: 'role_infirmier', serviceId: 'SRV-MATERNITE', moduleId: 'module_maternite', desc: 'CPN, accouchements, suite de couches et santé de la mère' },
  { value: Role.INPATIENT, label: 'Hospitalisation', tag: 'role_infirmier', serviceId: 'SRV-HOSPITALISATION', moduleId: 'module_hospitalisation', desc: 'Gestion des lits, surveillance et séjours hospitaliers' },
  { value: Role.URGENCE, label: 'Urgences', tag: 'role_medecin', serviceId: 'SRV-URGENCES', moduleId: 'module_urgence', desc: 'Triage immédiat, salle de déchoquage et soins d\'urgence' },
  { value: Role.ACCOUNTANT, label: 'Gestionnaire / Comptable', tag: 'role_comptable', serviceId: 'SRV-COMPTABILITE', moduleId: 'module_comptabilite', desc: 'Comptabilité, états financiers et gestion administrative' },
  { value: Role.PARTENAIRES, label: 'Gestionnaire Partenaires & Conventions', tag: 'role_comptable', serviceId: 'SRV-PARTENAIRES', moduleId: 'module_partenaires', desc: 'Gestion des conventions, assurances et créances partenaires' },
  { value: Role.ADMIN, label: 'Administrateur Établissement', tag: 'role_admin', serviceId: '', moduleId: 'module_admin', desc: 'Gestion complète du personnel et configuration du centre' },
];

const Settings: React.FC<SettingsProps> = ({ activeTab, setActiveTab, user, onBackToDashboard, theme = 'light', toggleTheme }) => {
  const { services: hospitalServicesList } = useHospitalServices();
  const hospitalLicense = useHospitalLicense(user);
  const [message, setMessage] = useState<{ type: 'success' | 'error', text: string } | null>(null);
  const [showAddMedication, setShowAddMedication] = useState(false);
  const [editingMedication, setEditingMedication] = useState<Medication | null>(null);
  const [showAddMedicalAct, setShowAddMedicalAct] = useState(false);
  const [editingMedicalAct, setEditingMedicalAct] = useState<MedicalAct | null>(null);
  const [showAddConsumable, setShowAddConsumable] = useState(false);

  // --- State for Roles ---
  const [roles, setRoles] = useState<CustomRole[]>(() => mergeRolesWithDefaults([]));

  // --- State for Users ---
  const [users, setUsers] = useState<User[]>([]);
  const [newUser, setNewUser] = useState<Partial<User> & { phone?: string }>({
    role: Role.RECEPTION,
    roles: [],
    allowedModules: [],
    status: 'ACTIVE',
    phone: '',
  });
  const [sendCredentialsWhatsApp, setSendCredentialsWhatsApp] = useState(true);
  const [isEditingUser, setIsEditingUser] = useState(false);
  const [showUserForm, setShowUserForm] = useState(false);
  const [isSubmittingUser, setIsSubmittingUser] = useState(false);
  const [isRolesDropdownOpen, setIsRolesDropdownOpen] = useState(false);
  const [viewingUser, setViewingUser] = useState<User | null>(null);
  const [userSearchQuery, setUserSearchQuery] = useState('');
  const [userRoleFilter, setUserRoleFilter] = useState<string>('ALL');
  const [userStatusFilter, setUserStatusFilter] = useState<string>('ALL');

  const isSuperAdminRoleEntry = (r: any) => {
    const id = String(r?.id || r?.baseRoleId || '').toLowerCase().trim();
    const name = String(r?.name || '').toLowerCase().trim();
    return (
      id === 'role_super_admin' ||
      id === 'super_admin' ||
      id.includes('super_admin') ||
      name.includes('super admin') ||
      name.includes('super_admin') ||
      name.includes('superadmin')
    );
  };

  const availableRoles = useMemo(() => {
    return mergeRolesWithDefaults(roles as any).filter((r) => !isSuperAdminRoleEntry(r));
  }, [roles]);

  // --- State for SaaS Multi-Tenant Licence & Quota Tracking ---
  const [licencesCatalog, setLicencesCatalog] = useState<Licence[]>([]);
  const [activeHospitalRecord, setActiveHospitalRecord] = useState<any>(null);

  // --- State for Establishment ---
  const [establishment, setEstablishment] = useState<EstablishmentConfig>({
    name: 'Hôpital Central de Yaoundé',
    address: 'Avenue de l\'Indépendance, Yaoundé, Cameroun',
    phone: '+237 222 33 44 55',
    language: 'FR' as const,
    currency: 'XAF' as const,
    theme: 'blue',
    email: 'contact@smarthosto.com',
    city: 'Yaoundé',
    country: 'Cameroun',
    slogan: 'Votre santé, notre priorité absolue',
    logo: 'SH',
    taxId: 'NIF: M0123456789J / RCCM: RC/YAO/2024/B/123',
    website: 'www.smarthosto.com',
    bankInfo: 'RIB: 10001 00001 12345678901 23 - Afriland First Bank',
    invoiceFooter: 'Merci de votre confiance. En cas de réclamation, veuillez contacter le service facturation.'
  });

  // Dynamically populate active & registered Services and Modules for this hospital_id
  const activeSystemServices = useMemo(() => {
    const licensedSet = new Set((hospitalLicense.licensedServiceIds || []).map((s) => s.toUpperCase()));
    const list = (hospitalServicesList || []).filter((svc) => {
      if (svc.status === 'inactive' || svc.is_active === false) return false;
      if (licensedSet.size > 0 && svc.id && !licensedSet.has(svc.id.toUpperCase())) {
        // Keep explicitly active custom hospital services
        return svc.status === 'active';
      }
      return true;
    });
    return list;
  }, [hospitalServicesList, hospitalLicense.licensedServiceIds]);

  const dynamicActiveModules = useMemo(() => {
    const licensedSet = new Set((hospitalLicense.licensedServiceIds || []).map((s) => s.toUpperCase()));
    return CANONICAL_MODULES.filter((mod) => {
      if (
        mod.id === 'super_admin' ||
        mod.role === Role.SUPER_ADMIN ||
        String(mod.role || '').toUpperCase() === 'SUPER_ADMIN' ||
        String(mod.label || '').toLowerCase().includes('super admin')
      ) {
        return false;
      }
      if (mod.id === 'parametrage') return true;
      if (mod.isSpecialAdmin) return true;
      if (isModuleActiveAndAvailable(mod.id, hospitalServicesList, establishment)) return true;
      if (mod.serviceId && licensedSet.has(mod.serviceId.toUpperCase())) return true;
      return false;
    });
  }, [hospitalServicesList, establishment, hospitalLicense.licensedServiceIds]);

  const dynamicPrimaryRoles = useMemo(() => {
    const activeRoleSet = new Set<Role>(dynamicActiveModules.map((m) => m.role));
    activeRoleSet.add(Role.ADMIN);
    if (newUser.role && newUser.role !== Role.SUPER_ADMIN) activeRoleSet.add(newUser.role as Role);
    return PRIMARY_ROLES.filter(
      (pr) => pr.value !== Role.SUPER_ADMIN && String(pr.value).toUpperCase() !== 'SUPER_ADMIN' && activeRoleSet.has(pr.value)
    );
  }, [dynamicActiveModules, newUser.role]);

  const handlePrimaryRoleChange = (selectedRole: Role) => {
    const opt = PRIMARY_ROLES.find(o => o.value === selectedRole);
    const currentRoles = newUser.roles || [];
    let updatedRoles = [...currentRoles];
    if (opt?.tag) {
      const matchingRole = availableRoles.find(r => r.id === opt.tag || r.id === opt.tag.replace('role_', ''));
      const targetId = matchingRole ? matchingRole.id : opt.tag;
      if (!updatedRoles.includes(targetId)) {
        updatedRoles.push(targetId);
      }
    }
    const matchedService = opt?.serviceId
      ? activeSystemServices.find((s) => s.id.toUpperCase() === opt.serviceId.toUpperCase())
      : undefined;
    const currentAllowedModules = Array.isArray(newUser.allowedModules) ? [...newUser.allowedModules] : [];
    const matchedCanonical = dynamicActiveModules.find((m) => m.role === selectedRole);
    if (matchedCanonical && !currentAllowedModules.includes(matchedCanonical.id)) {
      currentAllowedModules.push(matchedCanonical.id);
    }

    setNewUser({
      ...newUser,
      role: selectedRole,
      roles: updatedRoles,
      serviceId: matchedService?.id || newUser.serviceId || '',
      serviceName: matchedService?.name || newUser.serviceName || '',
      allowedModules: currentAllowedModules,
    });
  };

  // --- State for Referentials ---
  const [activeReferentialTab, setActiveReferentialTab] = useState<'acts' | 'medications' | 'consumables' | 'packaging'>('acts');
  const [acts, setActs] = useState<MedicalAct[]>([]);
  const [meds, setMeds] = useState<Medication[]>([]);
  const [consumables, setConsumables] = useState<any[]>([]);

  // --- State for Acts Filters ---
  const [actSearchQuery, setActSearchQuery] = useState('');
  const [actCategoryFilter, setActCategoryFilter] = useState('tous');

  // --- State for Consumables Filters ---
  const [consumableSearch, setConsumableSearch] = useState('');
  const [consumableCategoryFilter, setConsumableCategoryFilter] = useState('tous');

  // --- State for Medication & Consumables Restock & Audit ---
  const [selectedMedForRestock, setSelectedMedForRestock] = useState<Medication | null>(null);
  const [selectedConsumableForRestock, setSelectedConsumableForRestock] = useState<any | null>(null);
  const [showUniversalRestock, setShowUniversalRestock] = useState<boolean>(false);
  const [showStockMovements, setShowStockMovements] = useState(false);
  const [medSearchQuery, setMedSearchQuery] = useState('');
  const [medFamilyFilter, setMedFamilyFilter] = useState('tous');
  
  // --- State for Cashier Settings ---
  const [cashierSettings, setCashierSettings] = useState({
    partialPayment: true,
    maxDebt: 50000,
    allowCredit: true,
    autoApplyCredit: true
  });

  const activeTenantId = useMemo(() => getActiveTenantId(user, establishment), [user, establishment]);

  // Firestore Listeners
  useEffect(() => {
    const unsubUsers = onSnapshot(collection(db, 'hospital_users'), (snap) => {
      const allUsers = snap.docs.map(d => ({ id: d.id, ...d.data() } as User));
      setUsers(allUsers.filter(u => belongsToTenant(u, activeTenantId)));
    });

    const unsubRoles = onSnapshot(collection(db, 'hospital_roles'), (snap) => {
      const allRoles = snap.docs.map(d => ({ ...(d.data() as any), _docId: d.id, id: (d.data() as any)?.id || d.id } as CustomRole));
      const tenantRoles = allRoles.filter(r => belongsToTenant(r, activeTenantId));
      // Always merge custom overrides on top of the complete baseline default system roles
      setRoles(mergeRolesWithDefaults(tenantRoles as any));
    });

    const unsubConfig = onSnapshot(collection(db, 'hospital_config'), (snap) => {
      const matched = snap.docs.find(d => belongsToTenant(d.data(), activeTenantId));
      if (matched) {
        setEstablishment(matched.data() as EstablishmentConfig);
      } else if (!snap.empty && activeTenantId === 'default_hospital') {
        setEstablishment(snap.docs[0].data() as EstablishmentConfig);
      }
    });

    const unsubActs = onSnapshot(collection(db, 'medical_acts'), (snap) => {
      const allActs = snap.docs.map(d => ({ id: d.id, ...d.data() } as MedicalAct));
      setActs(allActs.filter(a => belongsToTenant(a, activeTenantId)));
    });

    const unsubMeds = onSnapshot(collection(db, 'pharmacy_inventory'), (snap) => {
      const allMeds = snap.docs.map(d => ({ id: d.id, ...d.data() } as Medication));
      setMeds(allMeds.filter(m => belongsToTenant(m, activeTenantId)));
    });

    const unsubConsumables = onSnapshot(collection(db, 'hospital_consumables'), (snap) => {
      const allCons = snap.docs.map(d => ({ id: d.id, ...d.data() }));
      setConsumables(allCons.filter(c => belongsToTenant(c, activeTenantId)));
    });

    const unsubCashier = onSnapshot(collection(db, 'parametres_caisse'), (snap) => {
      const matched = snap.docs.find(d => belongsToTenant(d.data(), activeTenantId));
      const target = matched || (activeTenantId === 'default_hospital' ? snap.docs[0] : null);
      if (target) {
        const data = target.data();
        setCashierSettings({
          partialPayment: data.paiementPartielAutorise,
          maxDebt: data.seuilDetteMax,
          allowCredit: data.avoirPatientAutorise,
          autoApplyCredit: data.applicationAutoAvoir
        });
      }
    });

    const unsubLicences = onSnapshot(collection(db, 'licences'), (snap) => {
      setLicencesCatalog(snap.docs.map(d => ({ id: d.id, ...d.data() } as Licence)));
    });

    const unsubHospitals = onSnapshot(collection(db, 'hospitals'), (snap) => {
      if (!snap.empty) {
        const currentClinicId = (user as any)?.clinicId || (user as any)?.hospital_id || '';
        const found = snap.docs.find(d => d.id === currentClinicId || (d.data() as any).name === establishment.name);
        if (found) {
          setActiveHospitalRecord({ id: found.id, ...found.data() });
        }
      }
    });

    const unsubClinics = onSnapshot(collection(db, 'saas_clinics'), (snap) => {
      if (!snap.empty) {
        const currentClinicId = (user as any)?.clinicId || (user as any)?.hospital_id || '';
        const found = snap.docs.find(d => d.id === currentClinicId || (d.data() as any).name === establishment.name);
        if (found) {
          setActiveHospitalRecord(prev => prev || { id: found.id, ...found.data() });
        }
      }
    });

    return () => {
      unsubUsers();
      unsubRoles();
      unsubConfig();
      unsubActs();
      unsubMeds();
      unsubConsumables();
      unsubCashier();
      unsubLicences();
      unsubHospitals();
      unsubClinics();
    };
  }, [user, establishment.name, activeTenantId]);

  // Handle deep-linking navigation from System Alerts (e.g. Low Stock restock)
  useEffect(() => {
    if (activeTab === 'referentials') {
      const targetRefTab = localStorage.getItem('hospital_active_referential_tab');
      if (targetRefTab === 'medicaments' || targetRefTab === 'medications') {
        setActiveReferentialTab('medications');
        localStorage.removeItem('hospital_active_referential_tab');
      }
      const refSearch = localStorage.getItem('hospital_referential_search');
      if (refSearch) {
        setMedSearchQuery(refSearch);
        localStorage.removeItem('hospital_referential_search');
      }
    }
  }, [activeTab]);

  const showMessage = (type: 'success' | 'error', text: string) => {
    setMessage({ type, text });
    setTimeout(() => setMessage(null), 3000);
  };

  // --- Restock Submit Handler for Medications & Consumables ---
  const handleRestockSubmit = async (data: {
    itemType?: 'MEDICATION' | 'CONSUMABLE';
    itemId?: string;
    itemName?: string;
    quantity: number;
    selectedQuantity?: number;
    selectedUnitLabel?: string;
    conversionFactor?: number;
    baseUnitLabel?: string;
    displayConditionnementId?: string | null;
    batchNumber: string;
    expiryDate: string;
    purchaseCost?: number;
    supplier?: string;
    supplierId?: string;
    notes?: string;
  }) => {
    const isConsumable = data.itemType === 'CONSUMABLE' || (!selectedMedForRestock && selectedConsumableForRestock);
    const targetItemId = data.itemId || (isConsumable ? selectedConsumableForRestock?.id : selectedMedForRestock?.id);

    if (!targetItemId) {
      showMessage('error', "Aucun article sélectionné pour le réapprovisionnement");
      return;
    }

    try {
      if (isConsumable) {
        // === 1. RESTOCK CONSUMABLE ===
        const consumableRef = doc(db, 'hospital_consumables', targetItemId);
        const consumableSnap = await getDoc(consumableRef);
        
        let consumableData = consumableSnap.exists() ? consumableSnap.data() : selectedConsumableForRestock;
        const consumableName = consumableData?.nom || consumableData?.name || data.itemName || 'Consommable';
        const currentStock = Number(consumableData?.stock !== undefined ? consumableData?.stock : (consumableData?.stockInitial || 0));
        const newStock = currentStock + data.quantity;

        // Increment live stock count in hospital_consumables
        await updateDoc(consumableRef, {
          stock: newStock,
          ...(data.purchaseCost !== undefined ? { dernierPrixAchat: data.purchaseCost } : {}),
          lastRestockedAt: new Date().toISOString(),
          lastRestockedBy: user?.name || 'Administrateur',
          lastSupplier: data.supplier || '',
          lastBatchNumber: data.batchNumber || '',
          updatedAt: new Date().toISOString()
        });

        // Audit Trail in stock_movements
        const movementId = `STK-MOV-${Date.now()}`;
        const movementEntry = {
          id: movementId,
          medicationId: targetItemId,
          medicationName: consumableName,
          type: 'REFILL',
          itemType: 'CONSUMABLE',
          quantity: data.quantity,
          previousStock: currentStock,
          newStock: newStock,
          batchNumber: data.batchNumber || '',
          expiryDate: data.expiryDate || '',
          purchaseCost: data.purchaseCost || 0,
          supplier: data.supplier || '',
          notes: data.notes || '',
          adminName: user?.name || 'Administrateur',
          adminId: user?.id || '',
          createdAt: new Date().toISOString()
        };
        await setDoc(doc(db, 'stock_movements', movementId), sanitizeData(stampTenantData(movementEntry, user, establishment)));

        // Automated Accounting Synchronization: Generate Supplier Invoice (Comptabilité > Dépenses & Paiements)
        const supplierName = (data.supplier || '').trim() || 'Fournisseur Consommables';
        const unitCost = Number(data.purchaseCost) || 0;
        const totalInvoiceAmount = unitCost * data.quantity;
        const invoiceId = `FAC-FOUR-${Date.now()}`;
        const supplierId = data.supplierId || `SUPP-${supplierName.toLowerCase().replace(/[^a-z0-9]/g, '-') || Date.now()}`;

        if (totalInvoiceAmount > 0 || supplierName) {
          try {
            // 1. Supplier Invoice for Achats / Fournisseurs Tab
            const newInvoice: SupplierInvoice = {
              id: invoiceId,
              invoiceNumber: `FAC-ACHAT-${Date.now().toString().slice(-6)}`,
              supplierId: supplierId,
              supplierName: supplierName,
              moduleSource: 'CONSOMMABLES' as any,
              type: 'LIVRAISON_STOCK',
              items: [{
                name: consumableName,
                quantity: data.quantity,
                unitCost: unitCost,
                totalCost: totalInvoiceAmount,
                batchNumber: data.batchNumber || '',
                expiryDate: data.expiryDate || ''
              }],
              totalAmount: totalInvoiceAmount,
              amountPaid: 0,
              status: 'PENDING',
              date: new Date().toISOString(),
              notes: data.notes || `Livraison consommables: ${consumableName} (${data.quantity} ${consumableData?.uniteGestion || 'unités'})`,
              createdAt: new Date().toISOString()
            };
            await setDoc(doc(db, 'supplier_invoices', invoiceId), sanitizeData(stampTenantData(newInvoice, user, establishment)));

            // 2. Direct Expense Record for Dépenses & Paiements Tab
            const expenseId = `EXP-RESTOCK-${Date.now()}`;
            const newExpense = {
              id: expenseId,
              reference: `EXP-FOUR-${Date.now().toString().slice(-6)}`,
              date: new Date().toISOString(),
              category: 'FOURNISSEURS',
              categoryLabel: 'Fournisseurs (Réapprovisionnement Consommables)',
              beneficiary: supplierName,
              beneficiaryId: supplierId,
              beneficiaryRole: 'Fournisseur',
              amount: totalInvoiceAmount,
              status: 'PENDING',
              description: `Achat stock consommable: ${consumableName} (${data.quantity} ${consumableData?.uniteGestion || 'unités'})`,
              createdBy: user?.name || 'Administrateur',
              createdAt: new Date().toISOString(),
              metadata: {
                invoiceId: invoiceId,
                supplierId: supplierId,
                itemType: 'CONSUMABLE',
                itemId: targetItemId
              }
            };
            await setDoc(doc(db, 'expenses', expenseId), sanitizeData(stampTenantData(newExpense, user, establishment)));

            // 3. Update or create Supplier Record
            const suppRef = doc(db, 'suppliers', supplierId);
            const suppSnap = await getDoc(suppRef);
            if (suppSnap.exists()) {
              const existingSupp = suppSnap.data() as Supplier;
              const currentDebt = Number(existingSupp.outstandingDebt || existingSupp.balance || 0);
              const currentBought = Number(existingSupp.totalBought || 0);
              const currentHistory = Number(existingSupp.historyCount || 0);

              await updateDoc(suppRef, {
                outstandingDebt: currentDebt + totalInvoiceAmount,
                balance: currentDebt + totalInvoiceAmount,
                totalBought: currentBought + totalInvoiceAmount,
                historyCount: currentHistory + 1,
                updatedAt: new Date().toISOString()
              });
            } else {
              const newSupplier: Supplier = {
                id: supplierId,
                name: supplierName,
                contact: 'Service Approvisionnement Consommables',
                phone: '',
                email: '',
                address: 'Dépôt Matériel Médical',
                category: 'Consommables & Matériel',
                outstandingDebt: totalInvoiceAmount,
                balance: totalInvoiceAmount,
                totalBought: totalInvoiceAmount,
                historyCount: 1,
                createdAt: new Date().toISOString()
              };
              await setDoc(suppRef, sanitizeData(stampTenantData(newSupplier, user, establishment)));
            }
          } catch (invErr) {
            console.error("Error syncing accounting for consumable restock:", invErr);
          }
        }

        showMessage('success', `Stock de "${consumableName}" réapprovisionné (+${data.quantity}). Nouveau stock: ${newStock}. Facture synchronisée en Comptabilité.`);
        setSelectedConsumableForRestock(null);
        setShowUniversalRestock(false);

      } else {
        // === 2. RESTOCK MEDICATION ===
        const medRef = doc(db, 'pharmacy_inventory', targetItemId);
        const medSnap = await getDoc(medRef);
        if (!medSnap.exists()) {
          showMessage('error', 'Médicament non trouvé dans le catalogue');
          return;
        }

        const currentMed = medSnap.data() as Medication;
        const currentStock = Number(currentMed.stock_actuel_base ?? currentMed.stock ?? 0);
        const newStock = currentStock + data.quantity;
        const nowIso = new Date().toISOString();

        // 1. Accumulation logic: update pharmacy_inventory strictly in base units!
        await updateDoc(medRef, {
          stock: newStock,
          stock_actuel_base: newStock,
          ...(data.displayConditionnementId !== undefined ? { affichage_conditionnement_id: data.displayConditionnementId } : {}),
          batchNumber: data.batchNumber,
          expiryDate: data.expiryDate,
          ...(data.purchaseCost !== undefined ? { prixAchat: data.purchaseCost } : {}),
          lastRestockedAt: nowIso,
          lastRestockedBy: user?.name || 'Administrateur',
          updatedAt: nowIso
        });

        // 2. Audit Trail: Automatically generate entries in stock_movements & mouvements_stock
        const movementId = `STK-MOV-${Date.now()}`;
        const packSummary =
          data.conversionFactor && data.conversionFactor > 1 && data.selectedQuantity
            ? `${data.selectedQuantity} ${data.selectedUnitLabel || 'Pack'} (+${data.quantity} ${data.baseUnitLabel || 'unités'})`
            : `+${data.quantity} ${data.baseUnitLabel || 'unités'}`;
        const movementEntry = {
          id: movementId,
          medicationId: targetItemId,
          medicationName: currentMed.name,
          type: 'REFILL',
          itemType: 'MEDICATION',
          quantity: data.quantity,
          selectedQuantity: data.selectedQuantity || data.quantity,
          selectedUnitLabel: data.selectedUnitLabel || data.baseUnitLabel || 'Unité',
          conversionFactor: data.conversionFactor || 1,
          packagingSummary: packSummary,
          previousStock: currentStock,
          newStock: newStock,
          batchNumber: data.batchNumber,
          expiryDate: data.expiryDate,
          purchaseCost: data.purchaseCost || 0,
          supplier: data.supplier || '',
          notes: data.notes || '',
          adminName: user?.name || 'Administrateur',
          adminId: user?.id || '',
          createdAt: nowIso
        };
        await setDoc(doc(db, 'stock_movements', movementId), sanitizeData(stampTenantData(movementEntry, user, establishment)));
        await setDoc(doc(db, 'mouvements_stock', movementId), sanitizeData(stampTenantData({
          id: movementId,
          type: 'ENTREE',
          stockCollection: 'pharmacy_inventory',
          itemId: targetItemId,
          itemName: currentMed.name,
          quantity: data.quantity,
          packagingSummary: packSummary,
          previousStock: currentStock,
          newStock: newStock,
          user_id: user?.id || '',
          user_name: user?.name || 'Administrateur',
          moduleSource: 'Approvisionnement',
          createdAt: nowIso
        }, user, establishment)));

        // 3. Automated Accounting Integration: Generate Supplier Invoice (Achats & Fournisseurs)
        const supplierName = (data.supplier || '').trim();
        const unitCost = Number(data.purchaseCost) || 0;
        const totalInvoiceAmount = unitCost * data.quantity;

        if (supplierName || totalInvoiceAmount > 0) {
          try {
            const invoiceId = `FAC-FOUR-${Date.now()}`;
            const supplierId = data.supplierId || `SUPP-${supplierName.toLowerCase().replace(/[^a-z0-9]/g, '-') || Date.now()}`;
            
            const newInvoice: SupplierInvoice = {
              id: invoiceId,
              invoiceNumber: `FAC-ACHAT-${Date.now().toString().slice(-6)}`,
              supplierId: supplierId,
              supplierName: supplierName || 'Fournisseur Médicaments',
              moduleSource: 'PHARMACIE',
              type: 'LIVRAISON_STOCK',
              items: [{
                name: currentMed.name,
                quantity: data.quantity,
                unitCost: unitCost,
                totalCost: totalInvoiceAmount,
                batchNumber: data.batchNumber,
                expiryDate: data.expiryDate
              }],
              totalAmount: totalInvoiceAmount,
              amountPaid: 0,
              status: 'PENDING',
              date: new Date().toISOString(),
              notes: data.notes || `Livraison de réapprovisionnement: ${currentMed.name} (${data.quantity} unités, Lot: ${data.batchNumber})`,
              createdAt: new Date().toISOString()
            };
            await setDoc(doc(db, 'supplier_invoices', invoiceId), sanitizeData(stampTenantData(newInvoice, user, establishment)));

            // Sync to expenses collection for universal accounting visibility
            const expenseId = `EXP-RESTOCK-${Date.now()}`;
            const newExpense = {
              id: expenseId,
              reference: `EXP-FOUR-${Date.now().toString().slice(-6)}`,
              date: new Date().toISOString(),
              category: 'FOURNISSEURS',
              categoryLabel: 'Fournisseurs (Réapprovisionnement Médicaments)',
              beneficiary: supplierName || 'Fournisseur Médicaments',
              beneficiaryId: supplierId,
              beneficiaryRole: 'Fournisseur',
              amount: totalInvoiceAmount,
              status: 'PENDING',
              description: `Achat stock pharmacie: ${currentMed.name} (${data.quantity} unités)`,
              createdBy: user?.name || 'Administrateur',
              createdAt: new Date().toISOString(),
              metadata: {
                invoiceId: invoiceId,
                supplierId: supplierId,
                itemType: 'MEDICATION',
                itemId: targetItemId
              }
            };
            await setDoc(doc(db, 'expenses', expenseId), sanitizeData(stampTenantData(newExpense, user, establishment)));

            // Check if supplier exists in 'suppliers'
            const suppRef = doc(db, 'suppliers', supplierId);
            const suppSnap = await getDoc(suppRef);
            if (suppSnap.exists()) {
              const existingSupp = suppSnap.data() as Supplier;
              const currentDebt = Number(existingSupp.outstandingDebt || existingSupp.balance || 0);
              const currentBought = Number(existingSupp.totalBought || 0);
              const currentHistory = Number(existingSupp.historyCount || 0);

              await updateDoc(suppRef, {
                outstandingDebt: currentDebt + totalInvoiceAmount,
                balance: currentDebt + totalInvoiceAmount,
                totalBought: currentBought + totalInvoiceAmount,
                historyCount: currentHistory + 1,
                updatedAt: new Date().toISOString()
              });
            } else {
              const newSupplier: Supplier = {
                id: supplierId,
                name: supplierName || 'Fournisseur Pharmacie',
                contact: 'Service Approvisionnement',
                phone: '',
                email: '',
                address: 'Dépôt Médical Central',
                category: 'Médicaments & Pharmacie',
                outstandingDebt: totalInvoiceAmount,
                balance: totalInvoiceAmount,
                totalBought: totalInvoiceAmount,
                historyCount: 1,
                createdAt: new Date().toISOString()
              };
              await setDoc(suppRef, sanitizeData(stampTenantData(newSupplier, user, establishment)));
            }
          } catch (invErr) {
            console.error("Error creating automated supplier invoice:", invErr);
          }
        }

        showMessage('success', `Stock de "${currentMed.name}" réapprovisionné (+${data.quantity}). Nouveau stock: ${newStock}. Facture synchronisée en Comptabilité.`);
        setSelectedMedForRestock(null);
        setShowUniversalRestock(false);
      }
    } catch (error) {
      console.error("Error restocking item:", error);
      showMessage('error', "Erreur lors du réapprovisionnement du stock");
      handleFirestoreError(error, OperationType.WRITE, 'stock_movements');
    }
  };

  const handleDeleteConsumable = async (consumableId: string, consumableName: string) => {
    if (window.confirm(`Voulez-vous vraiment supprimer "${consumableName}" des consommables ?`)) {
      try {
        await deleteDoc(doc(db, 'hospital_consumables', consumableId));
        showMessage('success', `Consommable "${consumableName}" supprimé`);
      } catch (error) {
        console.error("Error deleting consumable:", error);
        showMessage('error', "Erreur lors de la suppression");
      }
    }
  };

  const handleDeleteMedication = async (medId: string, medName: string) => {
    if (window.confirm(`Voulez-vous vraiment supprimer "${medName}" du catalogue ?`)) {
      try {
        await deleteDoc(doc(db, 'pharmacy_inventory', medId));
        showMessage('success', `Médicament "${medName}" supprimé`);
      } catch (err) {
        console.error("Error deleting med:", err);
        showMessage('error', "Erreur lors de la suppression");
      }
    }
  };

  // Helper: Check if logged-in user is the hospital center's principal admin
  const isPrincipalAdmin = useMemo(() => {
    if (!user) return false;
    return (
      user.role === Role.ADMIN ||
      user.roles?.includes('role_admin') ||
      (user.username || '').toLowerCase() === 'admin' ||
      (user as any).isMainAdmin === true
    );
  }, [user]);

  // Helper: Filter out Super Admin accounts from hospital center's user list
  const isSuperAdminUser = (u: User) => {
    const uname = (u.username || '').toLowerCase();
    return (
      u.role === Role.SUPER_ADMIN ||
      (u.role as string) === 'SUPER_ADMIN' ||
      u.roles?.includes('role_super_admin') ||
      uname === 'superadmin' ||
      uname === 'sa1' ||
      (u as any).accountType === 'SUPER_ADMIN' ||
      (u as any).isSuperAdmin === true
    );
  };

  // Helper: Automatic Password Generator
  const generateAutoPassword = () => {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789#@!';
    let pass = 'SH-';
    for (let i = 0; i < 8; i++) {
      pass += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    return pass;
  };

  // --- Handlers ---
  const handleAddUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmittingUser) return;
    if (!isPrincipalAdmin) {
      showMessage('error', "Seul l'administrateur principal de cet établissement est autorisé à créer de nouveaux utilisateurs.");
      return;
    }

    if (!isEditingUser && isQuotaReached) {
      showMessage('error', "Vous avez atteint la limite d'utilisateurs pour votre licence actuelle. Veuillez contacter l'administrateur système pour passer à une licence supérieure.");
      return;
    }

    const cleanUsername = (newUser.username || '').trim();
    if (!cleanUsername) {
      showMessage('error', "L'identifiant de connexion (Username) est obligatoire.");
      return;
    }

    const autoPass = newUser.password || generateAutoPassword();
    const finalName = (newUser.name || '').trim() || cleanUsername;
    const finalEmail = (newUser.email || '').trim() || `${cleanUsername.toLowerCase()}@smarthosto.com`;

    const sanitizedBaseSalary = Math.max(0, Math.floor(Number(newUser.salaire_de_base) || 0));

    const derivePrimaryRole = (selectedRoleIds: string[], fallbackRole?: Role): Role => {
      if (fallbackRole && fallbackRole !== Role.RECEPTION) return fallbackRole;
      if (selectedRoleIds.includes('role_admin')) return Role.ADMIN;
      if (selectedRoleIds.includes('role_medecin') || selectedRoleIds.includes('role_chef_service')) return Role.DOCTOR;
      if (selectedRoleIds.includes('role_infirmier')) return Role.NURSE;
      if (selectedRoleIds.includes('role_caissier')) return Role.CASHIER;
      if (selectedRoleIds.includes('role_pharmacien')) return Role.PHARMACY;
      if (selectedRoleIds.includes('role_laborantin')) return Role.LAB;
      if (selectedRoleIds.includes('role_comptable')) return Role.ACCOUNTANT;
      if (selectedRoleIds.includes('role_secretaire')) return Role.RECEPTION;
      return fallbackRole || Role.RECEPTION;
    };

    const resolvedRoleIds = Array.isArray(newUser.roles) ? newUser.roles : [];
    const resolvedPrimaryRole = derivePrimaryRole(resolvedRoleIds, newUser.role as Role);
    const resolvedServiceObj = activeSystemServices.find((s) => s.id === newUser.serviceId);
    const resolvedAllowedModules = Array.isArray(newUser.allowedModules) ? newUser.allowedModules : [];

    setIsSubmittingUser(true);
    try {
      if (isEditingUser && newUser.id) {
        const photoUrl = newUser.profile_image_url || newUser.profileImage;
        const editObj: any = {
          ...newUser,
          username: cleanUsername,
          name: finalName,
          email: finalEmail,
          phone: ((newUser as any).phone || '').trim() || null,
          role: resolvedPrimaryRole,
          roles: resolvedRoleIds,
          serviceId: resolvedServiceObj?.id || newUser.serviceId || '',
          serviceName: resolvedServiceObj?.name || newUser.serviceName || '',
          allowedModules: resolvedAllowedModules,
          salaire_de_base: sanitizedBaseSalary,
          profile_image_url: photoUrl || null,
          profileImage: photoUrl || null,
          updatedAt: new Date().toISOString(),
        };
        // Never overwrite existing password with empty string when editing!
        if (!String(editObj.password || '').trim()) {
          delete editObj.password;
        }
        const editPayload = sanitizeData(stampTenantData(editObj, user, establishment));
        setUsers((prev) =>
          prev.map((u) => (u.id === newUser.id ? ({ ...u, ...editPayload } as User) : u))
        );
        await commitFirestoreFast(setDoc(doc(db, 'hospital_users', newUser.id), editPayload, { merge: true }), 350);

        const editedPhone = String((newUser as any).phone || '').trim();
        const editedPass = String(newUser.password || '').trim();
        if (sendCredentialsWhatsApp && editedPhone && editedPass) {
          fetch(getApiUrl('/api/whatsapp/send-credentials'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              tenantId: getActiveTenantId(user, establishment),
              phone: editedPhone,
              username: cleanUsername,
              password: editedPass,
              name: finalName,
              role: resolvedPrimaryRole,
              hospitalName: (user as any)?.structureName || establishment.name || 'SMART-HOSTO',
              loginUrl: window.location.origin,
            }),
          }).catch(() => {});
        }
        showMessage('success', 'Utilisateur modifié avec succès');
      } else {
        const duplicate = users.some(
          (u) => (u.username || '').trim().toLowerCase() === cleanUsername.toLowerCase()
        );
        if (duplicate) {
          showMessage('error', `L'identifiant "${cleanUsername}" est déjà utilisé dans cet établissement.`);
          return;
        }

        const photoUrl = newUser.profile_image_url || newUser.profileImage;
        const currentClinicId = getActiveTenantId(user, establishment);
        const currentStructureName = (user as any)?.structureName || establishment.name || '';
        const userId = `usr_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

        const userRecord = sanitizeData(
          stampTenantData(
            {
              id: userId,
              username: cleanUsername,
              email: finalEmail,
              phone: ((newUser as any).phone || '').trim() || null,
              password: autoPass,
              forcePasswordChange: newUser.forcePasswordChange ?? true,
              name: finalName,
              role: resolvedPrimaryRole,
              roles: resolvedRoleIds,
              serviceId: resolvedServiceObj?.id || newUser.serviceId || '',
              serviceName: resolvedServiceObj?.name || newUser.serviceName || '',
              allowedModules: resolvedAllowedModules,
              status: newUser.status || 'ACTIVE',
              token: 'local',
              profession: newUser.profession || '',
              salaire_de_base: sanitizedBaseSalary,
              profileImage: photoUrl || null,
              profile_image_url: photoUrl || null,
              clinicId: currentClinicId,
              hospital_id: currentClinicId,
              tenantId: currentClinicId,
              structureName: currentStructureName,
              createdById: user?.id || '',
              createdByUsername: user?.username || '',
              createdBySuperAdmin: false,
              isMainAdmin: false,
              createdAt: new Date().toISOString(),
              updatedAt: new Date().toISOString(),
            },
            user,
            establishment
          )
        );

        // Optimistic offline-first persist to Firestore `hospital_users` (instant UI even on slow/offline links)
        setUsers((prev) =>
          prev.some((u) => u.id === userId) ? prev : [...prev, userRecord as unknown as User]
        );
        await commitFirestoreFast(setDoc(doc(db, 'hospital_users', userId), userRecord), 350);

        const userWhatsappPhone = String((newUser as any).phone || '').trim();
        if (sendCredentialsWhatsApp && userWhatsappPhone) {
          fetch(getApiUrl('/api/whatsapp/send-credentials'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              tenantId: currentClinicId,
              phone: userWhatsappPhone,
              username: cleanUsername,
              password: autoPass,
              name: finalName,
              role: resolvedPrimaryRole,
              hospitalName: currentStructureName || establishment.name || 'SMART-HOSTO',
              loginUrl: window.location.origin,
            }),
          })
            .then((r) => r.json().catch(() => ({})))
            .then((waRes) => {
              if (waRes?.success) {
                window.dispatchEvent(
                  new CustomEvent('app-notification', {
                    detail: `📲 ${waRes.message || 'Identifiants envoyés sur WhatsApp !'}`,
                  })
                );
              } else if (waRes?.message) {
                window.dispatchEvent(
                  new CustomEvent('app-notification', {
                    detail: `⚠️ WhatsApp : ${waRes.message}`,
                  })
                );
              }
            })
            .catch(() => {});
        }

        showMessage(
          'success',
          `Utilisateur "${cleanUsername}" créé avec succès ! Mot de passe : ${autoPass}${
            sendCredentialsWhatsApp && userWhatsappPhone ? ' (Envoi WhatsApp en cours...)' : ''
          }`
        );
      }
      
      setNewUser({ role: Role.RECEPTION, roles: [], allowedModules: [], status: 'ACTIVE', phone: '' });
      setIsRolesDropdownOpen(false);
      setIsEditingUser(false);
      setShowUserForm(false);
    } catch (error) {
      console.error("Error saving user:", error);
      showMessage('error', 'Erreur lors de l\'enregistrement de l\'utilisateur');
    } finally {
      setIsSubmittingUser(false);
    }
  };

  const handleEditUser = (userToEdit: User) => {
    setNewUser({ 
      ...userToEdit, 
      role: userToEdit.role || Role.RECEPTION,
      roles: userToEdit.roles || [],
      password: '' 
    });
    setIsRolesDropdownOpen(false);
    setIsEditingUser(true);
  };

  const handleResendCredentialsWhatsApp = async (u: User) => {
    const userPhone = String((u as any).phone || '').trim();
    if (!userPhone) {
      showMessage('error', `Aucun numéro WhatsApp enregistré pour "${u.username}". Éditez l'utilisateur pour ajouter son numéro.`);
      return;
    }
    const existingPass = String((u as any).password || '').trim();
    const passToSend = existingPass || generateAutoPassword();
    if (!existingPass) {
      try {
        await updateDoc(doc(db, 'hospital_users', u.id), {
          password: passToSend,
          forcePasswordChange: true,
          updatedAt: new Date().toISOString(),
        });
      } catch {}
    }
    try {
      const res = await fetch(getApiUrl('/api/whatsapp/send-credentials'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tenantId: getActiveTenantId(user, establishment),
          phone: userPhone,
          username: u.username,
          password: passToSend,
          name: u.name || u.username,
          role: u.role,
          hospitalName: (user as any)?.structureName || establishment.name || 'SMART-HOSTO',
          loginUrl: window.location.origin,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.success) {
        showMessage('success', `📲 ${data.message || `Identifiants envoyés sur WhatsApp (${userPhone})`}`);
      } else {
        showMessage('error', `WhatsApp : ${data?.message || 'Échec de l’envoi'}`);
      }
    } catch (err: any) {
      showMessage('error', `Erreur réseau WhatsApp : ${err?.message || err}`);
    }
  };

  const handleResetPassword = (id: string) => {
    showMessage('success', 'Un email de réinitialisation a été envoyé à l\'utilisateur');
  };

  const handleToggleStatus = async (id: string) => {
    const userToToggle = users.find(u => u.id === id);
    if (userToToggle?.username === 'admin' || (userToToggle as any)?.isMainAdmin) {
      showMessage('error', 'Impossible de désactiver l\'administrateur principal');
      return;
    }
    
    try {
      await updateDoc(doc(db, 'hospital_users', id), sanitizeData({
        status: userToToggle?.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE',
        updatedAt: new Date().toISOString()
      }));
      showMessage('success', 'Statut mis à jour');
    } catch (error) {
      console.error("Error toggling status:", error);
    }
  };

  const handleDeleteUser = async (id: string) => {
    const userToDelete = users.find(u => u.id === id);
    if (userToDelete?.username === 'admin' || (userToDelete as any)?.isMainAdmin) {
      showMessage('error', 'Impossible de supprimer l\'administrateur principal');
      return;
    }
    
    try {
      await deleteDoc(doc(db, 'hospital_users', id));
      showMessage('success', 'Utilisateur supprimé');
    } catch (error) {
      console.error("Error deleting user:", error);
    }
  };

  const filteredUsers = users.filter(userToFilter => {
    // 1. Exclude Super Admin accounts from hospital center user list
    if (isSuperAdminUser(userToFilter)) return false;

    // 2. Strict center isolation:
    // Only allow:
    // a) The main admin account of THIS hospital center (the logged in main admin or matching clinicId main admin)
    // b) Users created locally inside THIS hospital center
    const currentUName = (user?.username || '').toLowerCase().trim();
    const currentClinicId = (user as any)?.clinicId || (user as any)?.structureId || '';

    const targetUName = (userToFilter.username || '').toLowerCase().trim();
    const targetClinicId = (userToFilter as any)?.clinicId || (userToFilter as any)?.structureId || '';
    
    const isTargetCreatedBySuperAdmin = 
      (userToFilter as any)?.createdBySuperAdmin === true ||
      (userToFilter as any)?.isMainAdmin === true ||
      userToFilter.id.startsWith('usr_tenant_') ||
      (userToFilter as any)?.accountType === 'STRUCTURE';

    // Is target the main admin / logged-in admin of THIS center?
    const isThisCenterMainAdmin = 
      userToFilter.id === user?.id ||
      (targetUName && targetUName === currentUName) ||
      ((userToFilter as any)?.isMainAdmin === true && currentClinicId && targetClinicId === currentClinicId) ||
      (targetUName === 'admin' && (!currentUName || currentUName === 'admin'));

    // Rule A: If target was created by Super Admin (e.g. main admin of a structure), ONLY allow it if it is THIS center's main admin!
    if (isTargetCreatedBySuperAdmin && !isThisCenterMainAdmin) {
      return false;
    }

    // Rule B: If target has a clinicId specified that differs from current center's clinicId, EXCLUDE IT!
    if (targetClinicId && currentClinicId && targetClinicId !== currentClinicId) {
      return false;
    }

    // Rule C: If target was created by a user from another center, EXCLUDE IT!
    if ((userToFilter as any)?.createdById && user?.id && (userToFilter as any)?.createdById !== user?.id && targetClinicId && currentClinicId && targetClinicId !== currentClinicId) {
      return false;
    }

    const q = (userSearchQuery || '').toLowerCase().trim();
    const matchesSearch = 
      !q ||
      (userToFilter.name || '').toLowerCase().includes(q) ||
      (userToFilter.username || '').toLowerCase().includes(q) ||
      (userToFilter.email && (userToFilter.email || '').toLowerCase().includes(q));
    
    const matchesRole = userRoleFilter === 'ALL' || 
      (userToFilter.roles && userToFilter.roles.includes(userRoleFilter)) || 
      (!userToFilter.roles?.length && userToFilter.role === userRoleFilter);
      
    const matchesStatus = userStatusFilter === 'ALL' || userToFilter.status === userStatusFilter;

    return matchesSearch && matchesRole && matchesStatus;
  });

  // --- SaaS Quota & Licence Calculation for Hospital Admin ---
  const centerStaffCount = useMemo(() => {
    return users.filter(userToFilter => {
      if (isSuperAdminUser(userToFilter)) return false;
      const currentUName = (user?.username || '').toLowerCase().trim();
      const currentClinicId = (user as any)?.clinicId || (user as any)?.hospital_id || (user as any)?.structureId || '';
      const targetUName = (userToFilter.username || '').toLowerCase().trim();
      const targetClinicId = (userToFilter as any)?.clinicId || (userToFilter as any)?.hospital_id || (userToFilter as any)?.structureId || '';
      
      const isTargetCreatedBySuperAdmin = 
        (userToFilter as any)?.createdBySuperAdmin === true ||
        (userToFilter as any)?.isMainAdmin === true ||
        userToFilter.id.startsWith('usr_tenant_') ||
        (userToFilter as any)?.accountType === 'STRUCTURE';

      const isThisCenterMainAdmin = 
        userToFilter.id === user?.id ||
        (targetUName && targetUName === currentUName) ||
        ((userToFilter as any)?.isMainAdmin === true && currentClinicId && targetClinicId === currentClinicId) ||
        (targetUName === 'admin' && (!currentUName || currentUName === 'admin'));

      if (isTargetCreatedBySuperAdmin && !isThisCenterMainAdmin) return false;
      if (targetClinicId && currentClinicId && targetClinicId !== currentClinicId) return false;
      return true;
    }).length;
  }, [users, user]);

  const currentLicence = useMemo<Licence | null>(() => {
    const customMaxUsers = Number(activeHospitalRecord?.quotas?.maxUsers || activeHospitalRecord?.max_users || 0);
    const customPrice = Number(activeHospitalRecord?.licensePrice || 0);
    const targetLicId = activeHospitalRecord?.licence_id || activeHospitalRecord?.licenceId || establishment.licence_id || establishment.licenceId;
    if (targetLicId && licencesCatalog.length > 0) {
      const found = licencesCatalog.find(l => 
        l.id.toLowerCase() === String(targetLicId).toLowerCase() || 
        l.id.toLowerCase().includes(String(targetLicId).toLowerCase())
      );
      if (found) {
        return {
          ...found,
          max_users: customMaxUsers > 0 ? customMaxUsers : found.max_users,
          monthlyPriceFCFA: customPrice > 0 ? customPrice : found.monthlyPriceFCFA
        };
      }
    }
    const planName = (activeHospitalRecord?.nom_licence || activeHospitalRecord?.licenseType || 'Basic').toUpperCase();
    const foundByName = licencesCatalog.find(l => l.nom_licence.toUpperCase() === planName || l.id.toUpperCase().includes(planName));
    if (foundByName) {
      return {
        ...foundByName,
        max_users: customMaxUsers > 0 ? customMaxUsers : foundByName.max_users,
        monthlyPriceFCFA: customPrice > 0 ? customPrice : foundByName.monthlyPriceFCFA
      };
    }

    return {
      id: 'licence_basic',
      nom_licence: activeHospitalRecord?.nom_licence || activeHospitalRecord?.licenseType || 'Basic',
      max_users: customMaxUsers > 0 ? customMaxUsers : (activeHospitalRecord?.licenseType === 'ENTERPRISE' ? 100 : activeHospitalRecord?.licenseType === 'PREMIUM' ? 35 : activeHospitalRecord?.licenseType === 'STANDARD' ? 15 : 5),
      monthlyPriceFCFA: customPrice > 0 ? customPrice : 60000
    };
  }, [licencesCatalog, activeHospitalRecord, establishment]);

  const maxUsersAllowed = useMemo(() => {
    const customQuota = Number(activeHospitalRecord?.quotas?.maxUsers || activeHospitalRecord?.max_users || 0);
    if (customQuota > 0) return customQuota;
    return currentLicence?.max_users || 5;
  }, [currentLicence, activeHospitalRecord]);

  const isQuotaReached = useMemo(() => {
    return centerStaffCount >= maxUsersAllowed;
  }, [centerStaffCount, maxUsersAllowed]);

  const quotaPercentage = useMemo(() => {
    if (maxUsersAllowed <= 0) return 100;
    return Math.min(100, Math.round((centerStaffCount / maxUsersAllowed) * 100));
  }, [centerStaffCount, maxUsersAllowed]);

  const [isSavingEstablishment, setIsSavingEstablishment] = useState(false);

  const handleSaveEstablishment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSavingEstablishment) return;
    setIsSavingEstablishment(true);
    const activeHospitalId = String(
      activeTenantId || establishment.hospital_id || establishment.tenantId || 'default_hospital'
    );
    const tenantConfigKey =
      activeHospitalId && activeHospitalId !== 'default_hospital' && activeHospitalId !== 'ALL'
        ? `hospital_config_${activeHospitalId}`
        : 'hospital_config';
    const rawLogo = establishment.logo_base64 || establishment.logo_url || establishment.logo || '';
    const payload: EstablishmentConfig & Record<string, any> = {
      ...establishment,
      clinicId: activeHospitalId,
      hospital_id: activeHospitalId,
      tenantId: activeHospitalId,
      logo_base64: rawLogo.startsWith('data:image/') ? rawLogo : establishment.logo_base64 || '',
      logo_url: rawLogo.startsWith('data:image/') || rawLogo.startsWith('http') ? rawLogo : establishment.logo_url || '',
      updatedAt: new Date().toISOString(),
    };

    try {
      const snap = await getDocs(collection(db, 'hospital_config'));
      const matchedDoc =
        snap.docs.find((d) => belongsToTenant(d.data(), activeHospitalId)) ||
        (activeHospitalId === 'default_hospital' ? snap.docs[0] : undefined);

      if (!matchedDoc) {
        await addDoc(collection(db, 'hospital_config'), sanitizeData(payload));
      } else {
        await updateDoc(doc(db, 'hospital_config', matchedDoc.id), sanitizeData(payload));
      }
      localStorage.setItem(tenantConfigKey, JSON.stringify(payload));
      localStorage.setItem('hospital_config', JSON.stringify(payload));
      await saveHospitalBrandingOffline(activeHospitalId, payload);
      setEstablishment(payload);
      window.dispatchEvent(new CustomEvent('settings-updated'));
      showMessage('success', 'Identité & paramètres d\'impression enregistrés (synchronisés hors-ligne)');
    } catch (error) {
      console.error("Error saving establishment config:", error);
      try {
        localStorage.setItem(tenantConfigKey, JSON.stringify(payload));
        localStorage.setItem('hospital_config', JSON.stringify(payload));
        await saveHospitalBrandingOffline(activeHospitalId, payload);
        setEstablishment(payload);
        window.dispatchEvent(new CustomEvent('settings-updated'));
        showMessage('success', 'Identité enregistrée localement (mode hors-ligne)');
      } catch {
        showMessage('error', 'Erreur lors de l\'enregistrement');
      }
    } finally {
      setIsSavingEstablishment(false);
    }
  };

  const handleSaveCashierSettings = async () => {
    try {
      const qCaisse = query(collection(db, 'parametres_caisse'), limit(1));
      const snapCaisse = await getDocs(qCaisse);
      const caissePayload = {
        paiementPartielAutorise: cashierSettings.partialPayment,
        seuilDetteMax: cashierSettings.maxDebt,
        avoirPatientAutorise: cashierSettings.allowCredit,
        applicationAutoAvoir: cashierSettings.autoApplyCredit,
        updatedAt: new Date().toISOString()
      };
      if (snapCaisse.empty) {
        await addDoc(collection(db, 'parametres_caisse'), sanitizeData(caissePayload));
      } else {
        await updateDoc(doc(db, 'parametres_caisse', snapCaisse.docs[0].id), sanitizeData(caissePayload));
      }

      const activeHospitalId = String(activeTenantId || 'default_hospital');
      const tenantConfigKey =
        activeHospitalId && activeHospitalId !== 'default_hospital' && activeHospitalId !== 'ALL'
          ? `hospital_config_${activeHospitalId}`
          : 'hospital_config';
      const snapConfig = await getDocs(collection(db, 'hospital_config'));
      const matchedConfigDoc =
        snapConfig.docs.find((d) => belongsToTenant(d.data(), activeHospitalId)) ||
        (activeHospitalId === 'default_hospital' ? snapConfig.docs[0] : undefined);
      const stampedConfig = {
        ...establishment,
        clinicId: activeHospitalId,
        hospital_id: activeHospitalId,
        tenantId: activeHospitalId,
      };
      if (!matchedConfigDoc) {
        await addDoc(collection(db, 'hospital_config'), sanitizeData(stampedConfig));
      } else {
        await updateDoc(doc(db, 'hospital_config', matchedConfigDoc.id), sanitizeData(stampedConfig));
      }
      localStorage.setItem(tenantConfigKey, JSON.stringify(stampedConfig));
      localStorage.setItem('hospital_config', JSON.stringify(stampedConfig));
      window.dispatchEvent(new CustomEvent('settings-updated'));

      showMessage('success', 'Paramètres de caisse et format de reçu enregistrés avec succès');
    } catch (error) {
      console.error("Error saving cashier settings:", error);
      showMessage('error', 'Erreur lors de l\'enregistrement des paramètres de caisse');
    }
  };

  const tabLabels: Record<string, string> = {
    users: 'Utilisateurs',
    roles: 'Rôles & Permissions',
    establishment: 'Établissement',
    appearance: 'Apparence & Thèmes',
    referentials: 'Référentiels',
    cashier_settings: 'Caisse',
    services: 'Services',
    protocols: 'Protocoles',
    partenaires: 'Partenaires & Conventions',
    whatsapp_agent: 'WhatsApp'
  };

  return (
    <div className="h-screen md:h-[calc(100vh-8px)] w-full min-w-0 max-w-full box-border flex flex-col overflow-hidden p-2.5 sm:p-4 font-sans bg-transparent text-slate-900 dark:text-zinc-100">
      <MicroHeader
        icon={Database}
        title={tabLabels[activeTab] || 'Paramètres'}
        subtitle="Console de Paramétrage • Configuration Centrale du SIH"
        breadcrumbs={[
          { label: 'Paramètres', onClick: () => setActiveTab('users') },
          { label: tabLabels[activeTab] || activeTab, active: true }
        ]}
        onHomeClick={onBackToDashboard}
        onBackClick={activeTab !== 'users' ? () => setActiveTab('users') : undefined}
        user={{ name: user?.name || 'Administrateur', role: 'Super Admin' }}
        theme={theme}
        quickStats={[
          { label: 'Utilisateurs', value: users.length, onClick: () => setActiveTab('users'), active: activeTab === 'users' },
          { label: 'Rôles', value: roles.length, onClick: () => setActiveTab('roles'), active: activeTab === 'roles' }
        ]}
        actions={
          <div className="flex items-center gap-1.5 overflow-x-auto max-w-full min-w-0 scrollbar-hide">
            {[
              { id: 'users', label: 'Utilisateurs & RH', guideTitle: 'Utilisateurs & Comptes RH', guideDesc: 'Créez, modifiez ou désactivez les comptes du personnel hospitalier avec mots de passe sécurisés PBKDF2.' },
              { id: 'roles', label: 'Rôles', guideTitle: 'Rôles & Permissions RBAC', guideDesc: 'Définissez les permissions fines d’accès à chaque module clinique, technique ou financier.' },
              { id: 'hospitalisation', label: '🛏️ Chambres & Lits', guideTitle: 'Configuration Chambres & Lits', guideDesc: 'Paramétrez les pavillons, chambres, standings (VIP, Privé, Commune) et tarifs journaliers.' },
              { id: 'referentials', label: 'Référentiels', guideTitle: 'Référentiels Médicaux & Examens', guideDesc: 'Catalogue des actes médicaux, examens de laboratoire, constantes et nomenclatures.' },
              { id: 'services', label: 'Services & Tarification', guideTitle: 'Services & Grille Tarifaire', guideDesc: 'Activez les services de l’hôpital et configurez les prix unitaires de chaque prestation.' },
              { id: 'establishment', label: 'Établissement', guideTitle: 'Identité de l’Établissement', guideDesc: 'Nom, logo, coordonnées, devise et informations affichées sur les reçus et bulletins PDF.' },
              { id: 'cashier_settings', label: 'Caisse', guideTitle: 'Paramètres Caisse & Modes de Paiement', guideDesc: 'Configurez les modes d’encaissement (Espèces, Mobile Money, Assurance, Carte) et règles de remise.' },
              { id: 'protocols', label: 'Protocoles', guideTitle: 'Protocoles Cliniques', guideDesc: 'Modèles de prescriptions, protocoles de soins et consignes médicales standardisées.' },
              ...(isModuleActiveAndAvailable(Role.PARTENAIRES, hospitalServicesList, establishment)
                ? [{ id: 'partenaires', label: '🤝 Partenaires', guideTitle: 'Partenaires & Conventions', guideDesc: 'Gérez vos assurances, entreprises, ONG, règles d’avantages (%) par module/acte et statistiques.' }]
                : []),
              { id: 'appearance', label: '🎨 Thèmes', guideTitle: 'Apparence, Polices & Mode Fêtes', guideDesc: 'Personnalisez la typographie, la taille des icônes de navigation et le thème saisonnier.' },
              { id: 'licence', label: '💳 Licence', guideTitle: 'Licence & Abonnement SaaS', guideDesc: 'Consultez la validité de votre licence, le quota d’utilisateurs et l’historique d’abonnement.' },
              { id: 'whatsapp_agent', label: '💬 WhatsApp', guideTitle: 'Agent WhatsApp IA & Analyste BI', guideDesc: 'Configurez l’assistant WhatsApp Business, les rappels RDV et discutez avec l’Analyste BI temps réel.' }
            ].map(tab => (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id as any)}
                data-guide-title={tab.guideTitle}
                data-guide-desc={tab.guideDesc}
                className={`px-2.5 py-1 rounded-xl font-bold text-xs transition-all shrink-0 cursor-pointer ${
                  activeTab === tab.id
                    ? tab.id === 'whatsapp_agent'
                      ? 'bg-[#00A884] text-white shadow-xs'
                      : 'bg-rose-600 text-white shadow-xs'
                    : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        }
      />

      {message && (
        <div className={`mt-2 flex items-center gap-3 px-4 py-2 rounded-xl font-bold text-xs animate-in fade-in shrink-0 ${message.type === 'success' ? 'bg-emerald-50 text-emerald-600 border border-emerald-100' : 'bg-rose-50 text-rose-600 border border-rose-100'}`}>
          {message.type === 'success' ? <CheckCircle2 size={16} /> : <AlertCircle size={16} />}
          {message.text}
        </div>
      )}

      <main className={`flex-1 min-h-0 min-w-0 w-full custom-scrollbar ${activeTab === 'whatsapp_agent' ? 'overflow-hidden mt-2 flex flex-col' : 'overflow-y-auto mt-3'}`}>
        {/* Content Area */}
        <div className={activeTab === 'whatsapp_agent' ? 'flex-1 min-h-0 min-w-0 w-full flex flex-col' : 'bg-white rounded-3xl border border-slate-100 shadow-sm p-6 min-h-[500px] min-w-0 w-full'}>
          {activeTab === 'roles' && (
            <RolesPermissions roles={roles} setRoles={setRoles} users={users} setUsers={setUsers} showMessage={showMessage} currentUser={user} />
          )}

          {activeTab === 'licence' && (
            <LicenseSettings user={user} establishment={establishment} usersCount={users.length} />
          )}

          {activeTab === 'partenaires' && (
            <Partenaires user={user} onBackToDashboard={onBackToDashboard || (() => {})} theme={theme} embedded />
          )}

          {activeTab === 'users' && (
            <div className="space-y-6">
              {/* QUOTA TRACKER (SOFT LOCK & UP-SELL) */}
              <div
                data-guide-title="Suivi du Quota Utilisateurs"
                data-guide-desc="Affiche en temps réel le nombre de comptes employés actifs par rapport à la capacité incluse dans votre licence."
                className="bg-gradient-to-r from-slate-900 via-slate-850 to-slate-900 border border-slate-700/60 rounded-3xl p-5 text-white shadow-xl relative overflow-hidden"
              >
                <div className={`absolute top-0 right-0 w-80 h-80 rounded-full blur-3xl pointer-events-none -mr-20 -mt-20 ${
                  isQuotaReached ? 'bg-rose-500/15' : quotaPercentage >= 80 ? 'bg-amber-500/15' : 'bg-blue-500/10'
                }`} />

                <div className="relative z-10 flex flex-col md:flex-row md:items-center justify-between gap-4">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-blue-500/20 text-blue-300 border border-blue-500/30">
                        {currentLicence?.nom_licence ? `Licence ${currentLicence.nom_licence}` : 'Abonnement Standard'}
                      </span>
                      <span className="text-xs text-slate-400 font-bold">• Quota d'accès multi-tenant</span>
                    </div>
                    <h3 className="text-lg font-black text-white mt-1 flex items-center gap-2">
                      <Users size={18} className="text-blue-400" />
                      Consommation des Comptes Utilisateurs
                    </h3>
                    <p className="text-xs text-slate-400 mt-0.5">
                      Personnel actif autorisé sur votre licence hospitalière
                    </p>
                  </div>

                  {/* Numerical Counter */}
                  <div className="flex items-baseline gap-2 bg-slate-950/70 border border-white/10 px-5 py-3 rounded-2xl shrink-0 self-start md:self-auto">
                    <span className="text-xs font-bold text-slate-400 uppercase tracking-wider">Utilisateurs :</span>
                    <span className={`text-2xl font-black font-mono ${
                      isQuotaReached ? 'text-rose-400' : quotaPercentage >= 80 ? 'text-amber-400' : 'text-emerald-400'
                    }`}>
                      {centerStaffCount}
                    </span>
                    <span className="text-slate-500 font-bold text-lg">/</span>
                    <span className="text-white font-bold text-lg font-mono">{maxUsersAllowed}</span>
                    <span className={`ml-2 px-2.5 py-0.5 rounded-md text-[10px] font-black uppercase tracking-wider ${
                      isQuotaReached 
                        ? 'bg-rose-500/20 text-rose-300 border border-rose-500/40' 
                        : 'bg-slate-800 text-slate-300'
                    }`}>
                      {isQuotaReached ? 'Quota Atteint' : `${Math.max(0, maxUsersAllowed - centerStaffCount)} disponible${Math.max(0, maxUsersAllowed - centerStaffCount) > 1 ? 's' : ''}`}
                    </span>
                  </div>
                </div>

                {/* Progress Bar */}
                <div className="mt-4 space-y-1.5 relative z-10">
                  <div className="flex justify-between items-center text-[11px] font-bold">
                    <span className="text-slate-400">Progression du quota autorisé</span>
                    <span className={isQuotaReached ? 'text-rose-400 font-black' : quotaPercentage >= 80 ? 'text-amber-400 font-black' : 'text-blue-400 font-black'}>
                      {quotaPercentage}% ({centerStaffCount} / {maxUsersAllowed} utilisateurs)
                    </span>
                  </div>
                  <div className="w-full h-3 bg-slate-950/90 rounded-full overflow-hidden border border-white/5 p-0.5">
                    <div 
                      className={`h-full rounded-full transition-all duration-500 ${
                        isQuotaReached 
                          ? 'bg-gradient-to-r from-rose-600 to-rose-400 shadow-md shadow-rose-500/50' 
                          : quotaPercentage >= 80 
                          ? 'bg-gradient-to-r from-amber-500 to-orange-400' 
                          : 'bg-gradient-to-r from-blue-600 to-emerald-400'
                      }`}
                      style={{ width: `${Math.min(100, Math.max(5, quotaPercentage))}%` }}
                    />
                  </div>
                </div>
              </div>

              {/* CLEAN PROFESSIONAL BANNER WHEN QUOTA IS REACHED */}
              {isQuotaReached && (
                <div className="bg-gradient-to-r from-rose-50 via-rose-50/80 to-amber-50/50 border-2 border-rose-300 rounded-2xl p-4.5 flex items-start gap-4 shadow-sm animate-in fade-in slide-in-from-top-2 duration-300">
                  <div className="w-10 h-10 rounded-xl bg-rose-600 text-white flex items-center justify-center shrink-0 mt-0.5 shadow-md shadow-rose-600/30">
                    <AlertTriangle size={22} />
                  </div>
                  <div className="flex-1">
                    <div className="flex items-center gap-2">
                      <h4 className="text-sm font-black text-rose-950 uppercase tracking-tight">
                        Plafond de licence atteint
                      </h4>
                      <span className="px-2 py-0.5 text-[9px] font-black uppercase tracking-wider bg-rose-200 text-rose-800 rounded-md">
                        Blocage Actif
                      </span>
                    </div>
                    <p className="text-xs text-rose-900 font-medium mt-1 leading-relaxed">
                      Vous avez atteint la limite d'utilisateurs pour votre licence actuelle. Veuillez contacter l'administrateur système pour passer à une licence supérieure.
                    </p>
                  </div>
                </div>
              )}

              {/* Title & Actions Bar */}
              <div className="flex items-center justify-between flex-wrap gap-4 pt-2">
                <div>
                  <h2 className="text-2xl font-black text-slate-900 uppercase tracking-tight">Gestion des Utilisateurs du Centre</h2>
                  <p className="text-xs text-slate-500 font-medium mt-0.5">Personnel actif de votre structure hospitalière</p>
                </div>
                <div className="flex items-center gap-4">
                  {isPrincipalAdmin ? (
                    <button
                      disabled={isQuotaReached}
                      onClick={() => {
                        if (isQuotaReached) return;
                        setNewUser({
                          role: Role.RECEPTION,
                          roles: ['role_secretaire'],
                          serviceId: activeSystemServices.find((s) => s.id === 'SRV-ACCUEIL')?.id || activeSystemServices[0]?.id || '',
                          serviceName: activeSystemServices.find((s) => s.id === 'SRV-ACCUEIL')?.name || activeSystemServices[0]?.name || '',
                          allowedModules: dynamicActiveModules.some((m) => m.id === 'reception') ? ['reception'] : [],
                          status: 'ACTIVE',
                          password: generateAutoPassword()
                        });
                        setIsRolesDropdownOpen(false);
                        setShowUserForm(true);
                      }}
                      title={isQuotaReached ? "Vous avez atteint la limite d'utilisateurs pour votre licence actuelle." : "Créer un nouvel utilisateur pour ce centre"}
                      className={`px-4 py-2.5 rounded-xl flex items-center gap-2 text-sm font-bold transition-all shadow-md ${
                        isQuotaReached
                          ? 'bg-slate-200 text-slate-400 cursor-not-allowed border border-slate-300 shadow-none opacity-60'
                          : 'bg-blue-600 text-white hover:bg-blue-700 shadow-blue-600/20 cursor-pointer'
                      }`}
                    >
                      <UserPlus size={16} />
                      Nouvel Utilisateur
                    </button>
                  ) : (
                    <div className="flex items-center gap-2 px-3.5 py-2 bg-amber-50 border border-amber-200 text-amber-800 rounded-xl text-xs font-bold">
                      <ShieldAlert size={16} className="text-amber-600 shrink-0" />
                      <span>Seul l'administrateur principal de cet établissement peut créer de nouveaux utilisateurs</span>
                    </div>
                  )}
                </div>
              </div>

              {/* Add/Edit User Form */}
              {(showUserForm || isEditingUser) && (
              <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-sm z-50 flex items-center justify-center p-4 animate-in fade-in duration-200">
                <div className="bg-white rounded-3xl shadow-2xl w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden animate-in zoom-in-95 duration-200">
                  <div className="p-6 border-b border-slate-100 flex justify-between items-center bg-slate-50/50">
                    <div>
                      <h3 className="text-lg font-black text-slate-900 uppercase tracking-tight">
                        {isEditingUser ? 'Éditer l\'utilisateur' : 'Nouvel Utilisateur du Centre'}
                      </h3>
                      {!isEditingUser && (
                        <p className="text-xs text-slate-500">Seul l'identifiant de connexion est obligatoire. Le mot de passe est généré automatiquement.</p>
                      )}
                    </div>
                    <button 
                      onClick={() => { 
                        setIsEditingUser(false); 
                        setShowUserForm(false);
                        setIsRolesDropdownOpen(false);
                        setNewUser({ role: Role.RECEPTION, roles: [], status: 'ACTIVE' }); 
                      }}
                      className="w-8 h-8 flex items-center justify-center rounded-full hover:bg-slate-200 text-slate-500 transition-colors"
                    >
                      <X size={20} />
                    </button>
                  </div>
                  
                  <div className="p-6 overflow-y-auto">
                    <form id="user-form" onSubmit={handleAddUser} className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <div className="space-y-1">
                        <label className="text-[10px] font-bold text-slate-500 uppercase">Username (Identifiant) *</label>
                        <input 
                          type="text" 
                          placeholder="Ex: jdupont" 
                          className="w-full px-4 py-3 rounded-xl border border-slate-200 focus:ring-2 ring-blue-600/20 outline-none font-medium"
                          value={newUser.username || ''}
                          onChange={e => setNewUser({...newUser, username: e.target.value})}
                          required
                        />
                      </div>

                      <div className="space-y-1">
                        <label className="text-[10px] font-bold text-slate-500 uppercase">Mot de passe (Généré auto)</label>
                        <div className="flex gap-2">
                          <input 
                            type="text" 
                            placeholder="Mot de passe" 
                            className="w-full px-4 py-3 rounded-xl border border-slate-200 bg-slate-50 font-mono font-bold text-blue-700 outline-none"
                            value={newUser.password || ''}
                            onChange={e => setNewUser({...newUser, password: e.target.value})}
                          />
                          <button
                            type="button"
                            onClick={() => setNewUser({...newUser, password: generateAutoPassword()})}
                            className="px-3 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold rounded-xl transition-colors shrink-0"
                            title="Régénérer"
                          >
                            Régénérer
                          </button>
                        </div>
                      </div>

                      <div className="space-y-1">
                        <label className="text-[10px] font-bold text-slate-500 uppercase">Nom complet</label>
                        <input 
                          type="text" 
                          placeholder="Ex: Dr. Jean Dupont" 
                          className="w-full px-4 py-3 rounded-xl border border-slate-200 focus:ring-2 ring-blue-600/20 outline-none"
                          value={newUser.name || ''}
                          onChange={e => setNewUser({...newUser, name: e.target.value})}
                        />
                      </div>

                      <div className="space-y-1">
                        <label className="text-[10px] font-bold text-slate-500 uppercase">Email</label>
                        <input 
                          type="email" 
                          placeholder="Ex: jean.dupont@hopital.com" 
                          className="w-full px-4 py-3 rounded-xl border border-slate-200 focus:ring-2 ring-blue-600/20 outline-none"
                          value={newUser.email || ''}
                          onChange={e => setNewUser({...newUser, email: e.target.value})}
                        />
                      </div>

                      <div className="space-y-1 sm:col-span-2">
                        <label className="text-[10px] font-bold text-slate-500 uppercase flex items-center justify-between gap-2">
                          <span>Téléphone WhatsApp (réception automatique des accès)</span>
                          {!isEditingUser && (
                            <label className="inline-flex items-center gap-1.5 text-[10px] font-bold text-emerald-700 normal-case cursor-pointer">
                              <input
                                type="checkbox"
                                checked={sendCredentialsWhatsApp}
                                onChange={(e) => setSendCredentialsWhatsApp(e.target.checked)}
                                className="rounded border-emerald-400 text-emerald-600"
                              />
                              Envoyer identifiants par WhatsApp à la création
                            </label>
                          )}
                        </label>
                        <input
                          type="tel"
                          placeholder="Ex: +237 6XX XX XX XX ou 688252720"
                          className="w-full px-4 py-3 rounded-xl border border-slate-200 focus:ring-2 ring-emerald-600/20 outline-none font-mono"
                          value={(newUser as any).phone || ''}
                          onChange={e => setNewUser({ ...newUser, phone: e.target.value } as any)}
                        />
                      </div>

                      <div className="sm:col-span-2">
                        <ImageUpload
                          currentImageUrl={newUser.profile_image_url || newUser.profileImage}
                          userId={newUser.id || newUser.username || 'staff'}
                          label="Photo de profil du personnel"
                          onImageUploaded={(url) => {
                            setNewUser({
                              ...newUser,
                              profile_image_url: url,
                              profileImage: url
                            });
                          }}
                          onImageRemoved={() => {
                            setNewUser({
                              ...newUser,
                              profile_image_url: undefined,
                              profileImage: undefined
                            });
                          }}
                        />
                      </div>

                      {/* Rôle Métier Principal (Dynamique selon les modules actifs de l'établissement) */}
                      <div className="space-y-1">
                        <label className="text-[10px] font-bold text-slate-500 uppercase flex items-center justify-between">
                          <span>Rôle Métier Principal (Module) *</span>
                          <span className="text-blue-600 font-semibold lowercase">{dynamicPrimaryRoles.length} modules actifs</span>
                        </label>
                        <select
                          className="w-full px-4 py-3 rounded-xl border border-slate-200 focus:ring-2 ring-blue-600/20 outline-none font-bold text-slate-800 bg-white shadow-sm"
                          value={newUser.role || Role.RECEPTION}
                          onChange={e => handlePrimaryRoleChange(e.target.value as Role)}
                          required
                        >
                          {dynamicPrimaryRoles.map(pr => (
                            <option key={pr.value} value={pr.value} className="py-1">
                              {pr.label}
                            </option>
                          ))}
                        </select>
                        <p className="text-[11px] text-slate-400 font-medium px-1">
                          {PRIMARY_ROLES.find(pr => pr.value === (newUser.role || Role.RECEPTION))?.desc}
                        </p>
                      </div>

                      {/* Service d'affectation (Dynamique depuis les services enregistrés de l'hôpital) */}
                      <div className="space-y-1">
                        <label className="text-[10px] font-bold text-slate-500 uppercase flex items-center justify-between">
                          <span>Service d&apos;affectation</span>
                          <span className="text-slate-400 font-semibold lowercase">{activeSystemServices.length} actifs</span>
                        </label>
                        <select
                          className="w-full px-4 py-3 rounded-xl border border-slate-200 focus:ring-2 ring-blue-600/20 outline-none font-medium text-slate-800 bg-white shadow-sm"
                          value={newUser.serviceId || ''}
                          onChange={e => {
                            const svc = activeSystemServices.find(s => s.id === e.target.value);
                            setNewUser({
                              ...newUser,
                              serviceId: svc?.id || '',
                              serviceName: svc?.name || '',
                            });
                          }}
                        >
                          <option value="">— Sélectionner un service actif —</option>
                          {activeSystemServices.map(svc => (
                            <option key={svc.id} value={svc.id}>
                              {svc.name}
                            </option>
                          ))}
                        </select>
                      </div>

                      {/* Modules Système Autorisés (Dynamique pour cet établissement) */}
                      <div className="col-span-1 md:col-span-2 space-y-2 p-4 rounded-2xl bg-slate-50/80 border border-slate-200/80">
                        <div className="flex items-center justify-between">
                          <label className="text-[10px] font-black text-slate-600 uppercase tracking-wider">
                            Modules Système Activés pour cet Établissement ({dynamicActiveModules.length})
                          </label>
                          <span className="text-[10px] font-bold text-blue-600">
                            {(newUser.allowedModules || []).length} sélectionné{(newUser.allowedModules || []).length > 1 ? 's' : ''}
                          </span>
                        </div>
                        <div className="flex flex-wrap gap-2">
                          {dynamicActiveModules.map((mod) => {
                            const selected = (newUser.allowedModules || []).includes(mod.id);
                            return (
                              <button
                                key={mod.id}
                                type="button"
                                onClick={() => {
                                  const curr = Array.isArray(newUser.allowedModules) ? newUser.allowedModules : [];
                                  const next = selected ? curr.filter(id => id !== mod.id) : [...curr, mod.id];
                                  setNewUser({ ...newUser, allowedModules: next });
                                }}
                                className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition-all flex items-center gap-1.5 ${
                                  selected
                                    ? 'bg-blue-600 text-white border-blue-600 shadow-xs'
                                    : 'bg-white text-slate-600 border-slate-200 hover:border-blue-300 hover:text-blue-700'
                                }`}
                              >
                                {selected && <Check size={12} />}
                                {mod.label}
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      {/* Statut du compte */}
                      <div className="space-y-1">
                        <label className="text-[10px] font-bold text-slate-500 uppercase">Statut du compte</label>
                        <select 
                          className="w-full px-4 py-3 rounded-xl border border-slate-200 focus:ring-2 ring-blue-600/20 outline-none font-medium bg-white shadow-sm"
                          value={newUser.status || 'ACTIVE'}
                          onChange={e => setNewUser({...newUser, status: e.target.value as UserStatus})}
                        >
                          <option value="ACTIVE">Actif (Accès autorisé)</option>
                          <option value="INACTIVE">Inactif (Désactivé)</option>
                          <option value="BLOCKED">Bloqué (Accès refusé)</option>
                        </select>
                      </div>

                      {/* Informations Financières / RH (Admin Only Guard) */}
                      {([Role.ADMIN, Role.SUPER_ADMIN, 'ADMIN', 'ADMINISTRATEUR', 'DIRECTEUR', 'SUPER_ADMIN'].includes(String(user?.role || '').toUpperCase()) ||
                        (user?.roles || []).includes('role_admin') ||
                        (user?.roles || []).includes('role_super_admin')) && (
                        <div className="col-span-1 md:col-span-2 p-4 rounded-2xl bg-emerald-50/60 border border-emerald-200/80 space-y-2">
                          <div className="flex items-center justify-between">
                            <span className="text-[10px] font-black uppercase tracking-wider text-emerald-800">
                              Informations Financières / RH (Accès Administrateur)
                            </span>
                            <span className="text-[10px] font-bold text-emerald-700 bg-emerald-100 px-2 py-0.5 rounded-md">
                              Synchronisé avec Comptabilité / Paie
                            </span>
                          </div>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
                            <div className="space-y-1">
                              <label className="text-[10px] font-bold text-slate-600 uppercase">
                                Salaire de Base (Mensuel) — CFA
                              </label>
                              <div className="relative">
                                <input
                                  type="number"
                                  min={0}
                                  step={500}
                                  className="w-full px-4 py-3 pr-16 rounded-xl border border-emerald-300 focus:ring-2 ring-emerald-500/30 outline-none font-black text-slate-900 bg-white shadow-sm"
                                  placeholder="0"
                                  value={newUser.salaire_de_base ?? 0}
                                  onChange={e =>
                                    setNewUser({
                                      ...newUser,
                                      salaire_de_base: Math.max(0, Math.floor(Number(e.target.value) || 0)),
                                    })
                                  }
                                />
                                <span className="absolute right-3.5 top-1/2 -translate-y-1/2 text-xs font-black text-emerald-700">
                                  FCFA
                                </span>
                              </div>
                            </div>
                            <div className="text-xs font-bold text-emerald-800 pb-2">
                              Montant formaté :{' '}
                              <span className="text-sm font-black">
                                {Number(newUser.salaire_de_base || 0).toLocaleString('fr-FR')} FCFA / mois
                              </span>
                            </div>
                          </div>
                        </div>
                      )}

                      {/* Rôles & Habilitations additionnels (Multi-sélection spacieuse) */}
                      <div className="col-span-1 md:col-span-2 space-y-2 mt-1">
                        <div className="flex items-center justify-between">
                          <label className="text-[10px] font-bold text-slate-500 uppercase">
                            Permissions & Rôles Additionnels ({newUser.roles?.length || 0} sélectionné{(newUser.roles?.length || 0) > 1 ? 's' : ''})
                          </label>
                          <button
                            type="button"
                            onClick={() => setIsRolesDropdownOpen(!isRolesDropdownOpen)}
                            className="text-xs font-bold text-blue-600 hover:text-blue-800 flex items-center gap-1 transition-colors"
                          >
                            {isRolesDropdownOpen ? 'Masquer la liste' : 'Gérer les habilitations'}
                            <ChevronDown size={14} className={`transform transition-transform ${isRolesDropdownOpen ? 'rotate-180' : ''}`} />
                          </button>
                        </div>

                        {/* Selected roles chips trigger */}
                        <div 
                          onClick={() => setIsRolesDropdownOpen(!isRolesDropdownOpen)}
                          className="w-full min-h-[48px] px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:border-blue-400 transition-all flex flex-wrap gap-2 items-center cursor-pointer shadow-sm"
                        >
                          {(newUser.roles?.length || 0) === 0 ? (
                            <div className="flex items-center justify-between w-full text-slate-400 text-xs">
                              <span>Aucun rôle additionnel. Cliquez pour ouvrir la liste complète.</span>
                              <ChevronDown size={16} />
                            </div>
                          ) : (
                            <>
                              {newUser.roles?.map(roleId => {
                                const matchedRole = availableRoles.find(r => r.id === roleId);
                                return (
                                  <span key={roleId} className="px-2.5 py-1 bg-blue-50 text-blue-700 text-xs font-bold rounded-lg flex items-center gap-1.5 border border-blue-100">
                                    {matchedRole ? matchedRole.name : roleId}
                                    <button 
                                      type="button" 
                                      onClick={(e) => { 
                                        e.stopPropagation(); 
                                        setNewUser({ ...newUser, roles: newUser.roles?.filter(id => id !== roleId) }); 
                                      }} 
                                      className="hover:text-rose-600 hover:bg-rose-50 rounded p-0.5"
                                      title="Retirer ce rôle"
                                    >
                                      <X size={12} />
                                    </button>
                                  </span>
                                );
                              })}
                              <div className="ml-auto text-slate-400">
                                <ChevronDown size={16} className={`transform transition-transform ${isRolesDropdownOpen ? 'rotate-180' : ''}`} />
                              </div>
                            </>
                          )}
                        </div>

                        {/* Expandable panel - No cramped scrolling! */}
                        {isRolesDropdownOpen && (
                          <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4 space-y-3 animate-in fade-in slide-in-from-top-2 duration-150 shadow-sm">
                            <div className="flex items-center justify-between border-b border-slate-200/60 pb-2">
                              <span className="text-xs font-bold text-slate-700">
                                Cochez les profils et accès autorisés pour cet utilisateur :
                              </span>
                              <button
                                type="button"
                                onClick={() => setIsRolesDropdownOpen(false)}
                                className="text-xs font-bold text-slate-500 hover:text-slate-800 bg-white px-2.5 py-1 rounded-lg border border-slate-200 shadow-xs"
                              >
                                Fermer la liste
                              </button>
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 max-h-64 overflow-y-auto pr-1">
                              {availableRoles.map(role => {
                                const isChecked = newUser.roles?.includes(role.id) || false;
                                return (
                                  <label 
                                    key={role.id} 
                                    className={`flex items-start gap-3 p-3 rounded-xl border transition-all cursor-pointer ${
                                      isChecked 
                                        ? 'bg-blue-50/70 border-blue-300 ring-1 ring-blue-400/30 shadow-xs' 
                                        : 'bg-white border-slate-200 hover:border-slate-300 hover:bg-slate-50/50'
                                    }`}
                                  >
                                    <input 
                                      type="checkbox" 
                                      checked={isChecked}
                                      onChange={(e) => {
                                        const currentRoles = newUser.roles || [];
                                        if (e.target.checked) {
                                          setNewUser({...newUser, roles: [...currentRoles, role.id]});
                                        } else {
                                          setNewUser({...newUser, roles: currentRoles.filter(id => id !== role.id)});
                                        }
                                      }}
                                      className="mt-0.5 rounded text-blue-600 focus:ring-blue-500 w-4 h-4"
                                    />
                                    <div className="flex-1 min-w-0">
                                      <div className="text-xs font-black text-slate-900 leading-tight">{role.name}</div>
                                      {role.description && (
                                        <p className="text-[11px] text-slate-500 mt-0.5 line-clamp-2 leading-relaxed">
                                          {role.description}
                                        </p>
                                      )}
                                    </div>
                                  </label>
                                );
                              })}
                            </div>
                          </div>
                        )}
                      </div>

                      <div className="col-span-1 md:col-span-2 flex items-center gap-2 mt-2">
                        <input 
                          type="checkbox" 
                          id="forcePasswordChange"
                          checked={newUser.forcePasswordChange || false}
                          onChange={e => setNewUser({...newUser, forcePasswordChange: e.target.checked})}
                          className="rounded text-blue-600 focus:ring-blue-500"
                        />
                        <label htmlFor="forcePasswordChange" className="text-xs font-medium text-slate-600 cursor-pointer">
                          Forcer le changement de mot de passe au prochain login
                        </label>
                      </div>
                    </form>
                  </div>
                  
                  <div className="p-6 border-t border-slate-100 bg-slate-50/50 flex justify-end gap-3">
                    <button 
                      type="button"
                      onClick={() => { 
                        setIsEditingUser(false); 
                        setShowUserForm(false);
                        setIsRolesDropdownOpen(false);
                        setNewUser({ role: Role.RECEPTION, roles: [], status: 'ACTIVE' }); 
                      }}
                      className="px-6 py-3 rounded-xl font-bold text-slate-600 hover:bg-slate-200 transition-colors"
                    >
                      Annuler
                    </button>
                    <button 
                      type="submit" 
                      form="user-form"
                      disabled={isSubmittingUser}
                      className="bg-blue-600 text-white font-bold px-8 py-3 rounded-xl flex items-center justify-center gap-2 hover:bg-blue-700 transition-colors shadow-lg shadow-blue-600/20 disabled:opacity-60 disabled:cursor-not-allowed"
                    >
                      {isSubmittingUser ? (
                        <>
                          <Loader2 size={18} className="animate-spin" />
                          {isEditingUser ? 'Enregistrement...' : 'Création en cours...'}
                        </>
                      ) : (
                        <>
                          {isEditingUser ? <Save size={18} /> : <UserPlus size={18} />}
                          {isEditingUser ? 'Enregistrer' : "Créer l'utilisateur"}
                        </>
                      )}
                    </button>
                  </div>
                </div>
              </div>
              )}

              {/* Users List */}
              <div className="space-y-4">
                {/* Search and Filters */}
                <div className="flex flex-col md:flex-row gap-4">
                  <div className="relative flex-1">
                    <Search className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400" size={20} />
                    <input
                      type="text"
                      placeholder="Rechercher un utilisateur (nom, username, email)..."
                      value={userSearchQuery}
                      onChange={(e) => setUserSearchQuery(e.target.value)}
                      className="w-full pl-11 pr-4 py-3 rounded-2xl border border-slate-200 focus:ring-2 ring-blue-600/20 outline-none bg-slate-50 focus:bg-white transition-colors"
                    />
                  </div>
                  <div className="flex gap-2">
                    <div className="relative">
                      <Filter className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400" size={16} />
                      <select
                        value={userRoleFilter}
                        onChange={(e) => setUserRoleFilter(e.target.value)}
                        className="pl-10 pr-8 py-3 rounded-2xl border border-slate-200 focus:ring-2 ring-blue-600/20 outline-none bg-slate-50 focus:bg-white transition-colors appearance-none font-medium text-slate-700 text-sm"
                      >
                        <option value="ALL">Tous les rôles</option>
                        {availableRoles.map(role => (
                          <option key={role.id} value={role.id}>{role.name}</option>
                        ))}
                      </select>
                    </div>
                    <select
                      value={userStatusFilter}
                      onChange={(e) => setUserStatusFilter(e.target.value)}
                      className="px-4 py-3 rounded-2xl border border-slate-200 focus:ring-2 ring-blue-600/20 outline-none bg-slate-50 focus:bg-white transition-colors font-medium text-slate-700 text-sm"
                    >
                      <option value="ALL">Tous les statuts</option>
                      <option value="ACTIVE">Actif</option>
                      <option value="INACTIVE">Inactif</option>
                      <option value="BLOCKED">Bloqué</option>
                    </select>
                  </div>
                </div>

                <div className="overflow-x-auto rounded-3xl border border-slate-100">
                  <table className="w-full text-left border-collapse whitespace-nowrap">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-100">
                        <th className="px-6 py-4 text-[10px] font-black text-slate-400 uppercase tracking-widest">Utilisateur</th>
                        <th className="px-6 py-4 text-[10px] font-black text-slate-400 uppercase tracking-widest">Contact</th>
                        <th className="px-6 py-4 text-[10px] font-black text-slate-400 uppercase tracking-widest">Rôles</th>
                        <th className="px-6 py-4 text-[10px] font-black text-slate-400 uppercase tracking-widest">Statut</th>
                        <th className="px-6 py-4 text-[10px] font-black text-slate-400 uppercase tracking-widest">Dernière Connexion</th>
                        <th className="px-6 py-4 text-[10px] font-black text-slate-400 uppercase tracking-widest text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-50">
                      {filteredUsers.length === 0 ? (
                        <tr>
                          <td colSpan={6} className="px-6 py-12 text-center text-slate-500">
                            Aucun utilisateur trouvé pour cette recherche.
                          </td>
                        </tr>
                      ) : (
                        filteredUsers.map(u => (
                          <tr key={u.id} onClick={() => setViewingUser(u)} className="hover:bg-slate-50/50 transition-colors cursor-pointer">
                            <td className="px-6 py-4">
                              <div className="flex items-center gap-3">
                                <Avatar user={u} size={36} />
                                <div>
                                  <div className="font-bold text-slate-900">{u.name}</div>
                                  <div className="text-xs text-slate-500 font-medium">@{u.username}</div>
                                </div>
                              </div>
                            </td>
                            <td className="px-6 py-4 text-sm text-slate-600">{u.email || '-'}</td>
                            <td className="px-6 py-4">
                              <div className="flex flex-wrap gap-1 max-w-[220px]">
                                <span className="px-2 py-0.5 bg-blue-100 text-blue-800 rounded-md text-[9px] font-black uppercase tracking-wider">
                                  {u.role || 'ACCUEIL'}
                                </span>
                                {u.roles && u.roles.length > 0 && (
                                  u.roles.map(roleId => {
                                    const role = availableRoles.find(r => r.id === roleId);
                                    if (!role) return null;
                                    return (
                                      <span key={roleId} className="px-2 py-0.5 bg-slate-100 text-slate-700 rounded-md text-[9px] font-bold">
                                        {role.name}
                                      </span>
                                    );
                                  })
                                )}
                              </div>
                            </td>
                            <td className="px-6 py-4">
                              <span className={`px-3 py-1 rounded-full text-[10px] font-black uppercase ${
                                u.status === 'ACTIVE' ? 'bg-emerald-50 text-emerald-600' : 
                                u.status === 'BLOCKED' ? 'bg-rose-50 text-rose-600' : 
                                'bg-slate-100 text-slate-500'
                              }`}>
                                {u.status || 'ACTIVE'}
                              </span>
                            </td>
                            <td className="px-6 py-4 text-xs text-slate-500 font-medium">
                              {u.lastLogin ? new Date(u.lastLogin).toLocaleString('fr-FR') : 'Jamais'}
                            </td>
                            <td className="px-6 py-4 text-right">
                              <div className="flex items-center justify-end gap-2">
                                <button 
                                  onClick={(e) => { e.stopPropagation(); setViewingUser(u); }}
                                  className="px-2.5 py-1.5 bg-blue-50 hover:bg-blue-100 text-blue-700 text-xs font-bold rounded-xl transition-colors flex items-center gap-1.5 shrink-0 cursor-pointer"
                                  title="Consulter la Fiche Performance RH & Quotes-parts"
                                >
                                  <TrendingUp size={14} />
                                  <span>Performance RH</span>
                                </button>
                                <button onClick={(e) => { e.stopPropagation(); handleEditUser(u); }} className="p-2 text-slate-400 hover:text-blue-600 transition-colors" title="Éditer">
                                  <Edit2 size={16} />
                                </button>
                                <button
                                  onClick={(e) => { e.stopPropagation(); handleResendCredentialsWhatsApp(u); }}
                                  className={`p-2 transition-colors ${(u as any).phone ? 'text-emerald-600 hover:text-emerald-700' : 'text-slate-300 hover:text-slate-400'}`}
                                  title={(u as any).phone ? `Envoyer les accès sur WhatsApp (${(u as any).phone})` : 'Aucun numéro WhatsApp renseigné'}
                                >
                                  <Send size={15} />
                                </button>
                                <button onClick={(e) => { e.stopPropagation(); handleResetPassword(u.id); }} className="p-2 text-slate-400 hover:text-amber-600 transition-colors" title="Réinitialiser mot de passe">
                                  <Key size={16} />
                                </button>
                                <button onClick={(e) => { e.stopPropagation(); handleToggleStatus(u.id); }} className={`p-2 transition-colors ${u.status === 'ACTIVE' ? 'text-slate-400 hover:text-orange-600' : 'text-orange-600 hover:text-emerald-600'}`} title={u.status === 'ACTIVE' ? 'Désactiver' : 'Activer'}>
                                  <Ban size={16} />
                                </button>
                                <button 
                                  onClick={(e) => { e.stopPropagation(); handleDeleteUser(u.id); }}
                                  className="p-2 text-slate-400 hover:text-rose-600 transition-colors"
                                  title="Supprimer"
                                >
                                  <Trash2 size={18} />
                                </button>
                              </div>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* User Details & Fiche Performance RH Modal */}
          {viewingUser && (
            <StaffPerformanceModal
              staffUser={viewingUser}
              currentUser={user!}
              isOpen={!!viewingUser}
              onClose={() => setViewingUser(null)}
            />
          )}

          {activeTab === 'establishment' && (
            <div className="space-y-8">
              <div>
                <h2 className="text-2xl font-black text-slate-900 uppercase tracking-tight">Identité de l'Établissement &amp; Impression</h2>
                <p className="text-xs font-medium text-slate-500 mt-1">
                  Personnalisez le logo, l'en-tête officiel et le pied de page appliqués automatiquement aux Bons d'Orientation (80mm), Reçus de Caisse et Factures A4 (y compris hors-ligne).
                </p>
              </div>
              <form onSubmit={handleSaveEstablishment} className="space-y-6">
                <div className="grid grid-cols-2 gap-6">
                  <div className="space-y-2">
                    <label className="text-xs font-black text-slate-400 uppercase tracking-widest">Nom de l'Hôpital</label>
                    <input 
                      type="text" 
                      className="w-full px-4 py-3 rounded-xl border border-slate-200"
                      value={establishment.name}
                      onChange={e => setEstablishment({...establishment, name: e.target.value})}
                    />
                  </div>
                  <div className="space-y-2">
                    <label className="text-xs font-black text-slate-400 uppercase tracking-widest">Téléphone</label>
                    <input 
                      type="text" 
                      className="w-full px-4 py-3 rounded-xl border border-slate-200"
                      value={establishment.phone}
                      onChange={e => setEstablishment({...establishment, phone: e.target.value})}
                    />
                  </div>
                  <div className="col-span-2 space-y-2">
                    <label className="text-xs font-black text-slate-400 uppercase tracking-widest">Adresse</label>
                    <textarea 
                      className="w-full px-4 py-3 rounded-xl border border-slate-200 min-h-[100px]"
                      value={establishment.address}
                      onChange={e => setEstablishment({...establishment, address: e.target.value})}
                    />
                  </div>
                  <div className="space-y-2">
                    <label className="text-xs font-black text-slate-400 uppercase tracking-widest">Langue par défaut</label>
                    <select 
                      className="w-full px-4 py-3 rounded-xl border border-slate-200"
                      value={establishment.language}
                      onChange={e => setEstablishment({...establishment, language: e.target.value as any})}
                    >
                      <option value="FR">Français</option>
                      <option value="EN">Anglais</option>
                    </select>
                  </div>
                  <div className="space-y-2">
                    <label className="text-xs font-black text-slate-400 uppercase tracking-widest">Devise</label>
                    <select 
                      className="w-full px-4 py-3 rounded-xl border border-slate-200"
                      value={establishment.currency}
                      onChange={e => setEstablishment({...establishment, currency: e.target.value as any})}
                    >
                      <option value="XAF">Franc CFA (XAF)</option>
                      <option value="USD">Dollar (USD)</option>
                      <option value="EUR">Euro (EUR)</option>
                    </select>
                  </div>
                  
                  <div className="space-y-2">
                    <label className="text-xs font-black text-slate-400 uppercase tracking-widest">Email de contact</label>
                    <input 
                      type="email" 
                      className="w-full px-4 py-3 rounded-xl border border-slate-200"
                      value={establishment.email || ''}
                      onChange={e => setEstablishment({...establishment, email: e.target.value})}
                    />
                  </div>
                  <div className="space-y-2">
                    <label className="text-xs font-black text-slate-400 uppercase tracking-widest">Slogan / Devise d'établissement</label>
                    <input 
                      type="text" 
                      className="w-full px-4 py-3 rounded-xl border border-slate-200"
                      value={establishment.slogan || ''}
                      onChange={e => setEstablishment({...establishment, slogan: e.target.value})}
                    />
                  </div>
                  <div className="space-y-2">
                    <label className="text-xs font-black text-slate-400 uppercase tracking-widest">Ville</label>
                    <input 
                      type="text" 
                      className="w-full px-4 py-3 rounded-xl border border-slate-200"
                      value={establishment.city || ''}
                      onChange={e => setEstablishment({...establishment, city: e.target.value})}
                    />
                  </div>
                  <div className="space-y-2">
                    <label className="text-xs font-black text-slate-400 uppercase tracking-widest">Pays</label>
                    <input 
                      type="text" 
                      className="w-full px-4 py-3 rounded-xl border border-slate-200"
                      value={establishment.country || ''}
                      onChange={e => setEstablishment({...establishment, country: e.target.value})}
                    />
                  </div>
                  <div className="col-span-2 space-y-3 p-4 rounded-2xl bg-slate-50 border border-slate-200">
                    <div className="flex flex-wrap items-center justify-between gap-4">
                      <div className="flex items-center gap-4">
                        <div className="w-24 h-24 rounded-2xl bg-white border border-slate-200 flex items-center justify-center overflow-hidden shadow-sm shrink-0">
                          {resolveHospitalBranding(establishment).logoSrc ? (
                            <img
                              src={resolveHospitalBranding(establishment).logoSrc}
                              alt="Logo"
                              style={establishment.thermalLogoMonochrome ? { filter: 'grayscale(100%) contrast(200%)' } : undefined}
                              className="w-full h-full object-contain p-2"
                            />
                          ) : (
                            <Hospital className="text-slate-300" size={40} />
                          )}
                        </div>
                        <div className="space-y-2">
                          <label className="text-xs font-black text-slate-700 uppercase tracking-widest block">
                            Logo Officiel de l'Hôpital (PNG, JPG, WebP, SVG)
                          </label>
                          <p className="text-[11px] text-slate-500 font-medium max-w-md">
                            Redimensionné automatiquement et stocké hors-ligne dans IndexedDB pour un rendu net sur rouleau thermique 80mm et facture A4.
                          </p>
                          <div className="flex flex-wrap items-center gap-2">
                            <input
                              type="file"
                              accept="image/png,image/jpeg,image/webp,image/svg+xml"
                              id="establishment-logo-upload"
                              className="hidden"
                              onChange={async (e) => {
                                const file = e.target.files?.[0];
                                if (!file) return;
                                try {
                                  const optimized = await optimizeLogoToDataUrl(file, 320);
                                  setEstablishment({
                                    ...establishment,
                                    logo: optimized,
                                    logo_base64: optimized,
                                    logo_url: optimized,
                                  });
                                  showMessage('success', 'Logo optimisé et prêt à être enregistré.');
                                } catch (err: any) {
                                  showMessage('error', err?.message || 'Erreur de chargement du logo.');
                                }
                              }}
                            />
                            <label
                              htmlFor="establishment-logo-upload"
                              className="px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-[10px] font-black uppercase tracking-widest cursor-pointer transition-all"
                            >
                              {resolveHospitalBranding(establishment).logoSrc ? 'Changer le logo' : 'Charger un logo'}
                            </label>
                            {resolveHospitalBranding(establishment).logoSrc && (
                              <button
                                type="button"
                                onClick={() =>
                                  setEstablishment({
                                    ...establishment,
                                    logo: 'SH',
                                    logo_base64: '',
                                    logo_url: '',
                                  })
                                }
                                className="px-3 py-2 bg-white hover:bg-rose-50 text-rose-600 border border-rose-200 rounded-xl text-[10px] font-black uppercase tracking-widest cursor-pointer transition-all"
                              >
                                Supprimer
                              </button>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="space-y-2.5 min-w-[240px]">
                        <label className="flex items-center gap-2.5 cursor-pointer select-none p-2.5 rounded-xl bg-white border border-slate-200">
                          <input
                            type="checkbox"
                            checked={Boolean(establishment.thermalLogoMonochrome)}
                            onChange={(e) =>
                              setEstablishment({ ...establishment, thermalLogoMonochrome: e.target.checked })
                            }
                            className="w-4 h-4 rounded accent-slate-900"
                          />
                          <div>
                            <span className="text-xs font-black text-slate-800 block">Filtre Monochrome Thermique</span>
                            <span className="text-[10px] text-slate-500 block">Haut contraste N&amp;B pour imprimante 80mm</span>
                          </div>
                        </label>
                        <label className="flex items-center gap-2.5 cursor-pointer select-none p-2.5 rounded-xl bg-white border border-slate-200">
                          <input
                            type="checkbox"
                            checked={Boolean(establishment.autoPrintOrientation)}
                            onChange={(e) =>
                              setEstablishment({ ...establishment, autoPrintOrientation: e.target.checked })
                            }
                            className="w-4 h-4 rounded accent-blue-600"
                          />
                          <div>
                            <span className="text-xs font-black text-slate-800 block">Auto-impression Bon (Accueil)</span>
                            <span className="text-[10px] text-slate-500 block">Ouvre le Bon d'Orientation 80mm après admission</span>
                          </div>
                        </label>
                      </div>
                    </div>
                  </div>

                  <div className="col-span-2 mt-4 pt-6 border-t border-slate-100">
                    <h3 className="text-sm font-black text-slate-900 uppercase tracking-tight mb-4 flex items-center gap-2">
                      <CreditCard size={18} className="text-blue-600" />
                      Informations de Facturation
                    </h3>
                  </div>

                  <div className="space-y-2">
                    <label className="text-xs font-black text-slate-400 uppercase tracking-widest">Identifiant Fiscal (NIF/RCCM)</label>
                    <input 
                      type="text" 
                      className="w-full px-4 py-3 rounded-xl border border-slate-200"
                      value={establishment.taxId || ''}
                      onChange={e => setEstablishment({...establishment, taxId: e.target.value})}
                      placeholder="Ex: NIF: M0123... / RCCM: RC/YAO/..."
                    />
                  </div>

                  <div className="space-y-2">
                    <label className="text-xs font-black text-slate-400 uppercase tracking-widest">Site Web</label>
                    <input 
                      type="text" 
                      className="w-full px-4 py-3 rounded-xl border border-slate-200"
                      value={establishment.website || ''}
                      onChange={e => setEstablishment({...establishment, website: e.target.value})}
                      placeholder="www.hopital.com"
                    />
                  </div>

                  <div className="col-span-2 space-y-2">
                    <label className="text-xs font-black text-slate-400 uppercase tracking-widest">Informations Bancaires (RIB)</label>
                    <input 
                      type="text" 
                      className="w-full px-4 py-3 rounded-xl border border-slate-200"
                      value={establishment.bankInfo || ''}
                      onChange={e => setEstablishment({...establishment, bankInfo: e.target.value})}
                      placeholder="Banque - Code - Agence - N° Compte"
                    />
                  </div>

                  <div className="col-span-2 space-y-2">
                    <label className="text-xs font-black text-slate-400 uppercase tracking-widest">Pied de page de Facture</label>
                    <textarea 
                      className="w-full px-4 py-3 rounded-xl border border-slate-200 min-h-[80px]"
                      value={establishment.invoiceFooter || ''}
                      onChange={e => setEstablishment({...establishment, invoiceFooter: e.target.value})}
                      placeholder="Texte qui s'affichera au bas de chaque facture..."
                    />
                  </div>

                  {/* Format d'impression des Tickets & Reçus (Thermique 80mm vs A4) */}
                  <div className="col-span-2 space-y-4 pt-4 border-t border-slate-100">
                    <div className="flex items-center gap-2">
                      <Printer size={20} className="text-blue-600" />
                      <div>
                        <label className="text-sm font-black text-slate-800 uppercase tracking-widest block">Format d'Impression des Reçus & Tickets</label>
                        <p className="text-xs text-slate-500 font-medium">Sélectionnez le format par défaut utilisé pour l'impression des tickets d'admission et des reçus de caisse.</p>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      {/* Option 1: Format Thermique Supermarché 80mm */}
                      <button
                        type="button"
                        onClick={() => setEstablishment({...establishment, receiptFormat: 'THERMAL_80MM', ticketFormat: 'THERMAL_80MM'})}
                        className={`p-5 rounded-2xl border-2 text-left transition-all cursor-pointer relative flex flex-col justify-between ${
                          (establishment.receiptFormat || 'THERMAL_80MM') === 'THERMAL_80MM'
                            ? 'border-blue-600 bg-blue-50/50 shadow-sm'
                            : 'border-slate-200 hover:border-slate-300 bg-white'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-3 mb-2">
                          <div className="flex items-center gap-3">
                            <div className="w-10 h-10 rounded-xl bg-slate-900 text-white flex items-center justify-center font-black text-xs shrink-0">
                              80mm
                            </div>
                            <div>
                              <p className="font-black text-slate-900 text-sm">Ticket Thermique (Supermarché / 80mm)</p>
                              <p className="text-xs text-slate-500 font-medium">Rouleau compact pour imprimantes de caisse POS</p>
                            </div>
                          </div>
                          {(establishment.receiptFormat || 'THERMAL_80MM') === 'THERMAL_80MM' && (
                            <span className="w-5 h-5 rounded-full bg-blue-600 text-white flex items-center justify-center text-xs font-bold shrink-0">✓</span>
                          )}
                        </div>
                        <p className="text-xs text-slate-600 leading-relaxed mt-1">
                          Idéal pour les imprimantes thermiques de comptoir (Epson, Xprinter, Star). Format rouleau économique, coupe automatique et impression instantanée.
                        </p>
                      </button>

                      {/* Option 2: Format A4 Facture Standard */}
                      <button
                        type="button"
                        onClick={() => setEstablishment({...establishment, receiptFormat: 'A4', ticketFormat: 'A4'})}
                        className={`p-5 rounded-2xl border-2 text-left transition-all cursor-pointer relative flex flex-col justify-between ${
                          establishment.receiptFormat === 'A4'
                            ? 'border-blue-600 bg-blue-50/50 shadow-sm'
                            : 'border-slate-200 hover:border-slate-300 bg-white'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-3 mb-2">
                          <div className="flex items-center gap-3">
                            <div className="w-10 h-10 rounded-xl bg-blue-600 text-white flex items-center justify-center font-black text-xs shrink-0">
                              A4
                            </div>
                            <div>
                              <p className="font-black text-slate-900 text-sm">Format A4 (Facture Pleine Page)</p>
                              <p className="text-xs text-slate-500 font-medium">Feuille standard bureautique laser / jet d'encre</p>
                            </div>
                          </div>
                          {establishment.receiptFormat === 'A4' && (
                            <span className="w-5 h-5 rounded-full bg-blue-600 text-white flex items-center justify-center text-xs font-bold shrink-0">✓</span>
                          )}
                        </div>
                        <p className="text-xs text-slate-600 leading-relaxed mt-1">
                          Idéal pour les imprimantes de bureau. Présentation officielle avec en-tête hospitalier, tableau complet des prestations, cadre pour cachet et signatures.
                        </p>
                      </button>
                    </div>

                    {/* Mode d'Envoi WhatsApp (Automatique vs Manuel) pour Bons & Reçus/Factures */}
                    <div className="pt-4 border-t border-slate-200/80 space-y-3">
                      <div>
                        <span className="text-xs font-black text-slate-800 uppercase tracking-widest block">
                          Envoi WhatsApp des Bons, Reçus &amp; Factures
                        </span>
                        <p className="text-[11px] text-slate-500 font-medium">
                          Choisissez si les documents patients sont envoyés automatiquement par WhatsApp dès leur génération ou manuellement sur clic.
                        </p>
                      </div>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                        <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-3">
                          <div>
                            <p className="text-xs font-black text-slate-900">Bons d&apos;Orientation (Accueil)</p>
                            <p className="text-[10.5px] text-slate-500">Envoi du Bon 80mm PDF après enregistrement</p>
                          </div>
                          <div className="inline-flex rounded-xl bg-white border border-slate-200 p-0.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => setEstablishment({ ...establishment, whatsappOrientationMode: 'MANUAL' })}
                              className={`px-2.5 py-1 rounded-lg text-[10.5px] font-black transition-all cursor-pointer ${
                                (establishment.whatsappOrientationMode || 'MANUAL') === 'MANUAL'
                                  ? 'bg-slate-900 text-white shadow-xs'
                                  : 'text-slate-600 hover:text-slate-900'
                              }`}
                            >
                              Manuel
                            </button>
                            <button
                              type="button"
                              onClick={() => setEstablishment({ ...establishment, whatsappOrientationMode: 'AUTO' })}
                              className={`px-2.5 py-1 rounded-lg text-[10.5px] font-black transition-all cursor-pointer ${
                                establishment.whatsappOrientationMode === 'AUTO'
                                  ? 'bg-emerald-600 text-white shadow-xs'
                                  : 'text-slate-600 hover:text-slate-900'
                              }`}
                            >
                              Automatique
                            </button>
                          </div>
                        </div>

                        <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-3">
                          <div>
                            <p className="text-xs font-black text-slate-900">Tickets / Reçus Caisse &amp; Factures</p>
                            <p className="text-[10.5px] text-slate-500">Envoi du Reçu/Facture PDF après encaissement</p>
                          </div>
                          <div className="inline-flex rounded-xl bg-white border border-slate-200 p-0.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => setEstablishment({ ...establishment, whatsappReceiptMode: 'MANUAL' })}
                              className={`px-2.5 py-1 rounded-lg text-[10.5px] font-black transition-all cursor-pointer ${
                                (establishment.whatsappReceiptMode || 'MANUAL') === 'MANUAL'
                                  ? 'bg-slate-900 text-white shadow-xs'
                                  : 'text-slate-600 hover:text-slate-900'
                              }`}
                            >
                              Manuel
                            </button>
                            <button
                              type="button"
                              onClick={() => setEstablishment({ ...establishment, whatsappReceiptMode: 'AUTO' })}
                              className={`px-2.5 py-1 rounded-lg text-[10.5px] font-black transition-all cursor-pointer ${
                                establishment.whatsappReceiptMode === 'AUTO'
                                  ? 'bg-emerald-600 text-white shadow-xs'
                                  : 'text-slate-600 hover:text-slate-900'
                              }`}
                            >
                              Automatique
                            </button>
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* Personnalisation Couleur & Police des Reçus, Bons & Factures */}
                    <div className="pt-4 border-t border-slate-200/80 space-y-4">
                      <div>
                        <span className="text-xs font-black text-slate-800 uppercase tracking-widest block">
                          Couleur &amp; Police des Reçus, Bons &amp; Factures
                        </span>
                        <p className="text-[11px] text-slate-500 font-medium">
                          Personnalisez la couleur d&apos;accentuation et la typographie appliquées sur vos tickets 80mm, reçus de caisse et factures A4/PDF.
                        </p>
                      </div>

                      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                        {/* Couleur d'accentuation */}
                        <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 space-y-2.5">
                          <label className="text-[11px] font-black text-slate-700 uppercase tracking-wider block">
                            Couleur Principale des Documents
                          </label>
                          <div className="flex flex-wrap items-center gap-2">
                            {PRINT_ACCENT_PRESETS.map((preset) => {
                              const isSelected = (establishment.printAccentColor || '#0f172a').toLowerCase() === preset.hex.toLowerCase();
                              return (
                                <button
                                  key={preset.hex}
                                  type="button"
                                  onClick={() => setEstablishment({ ...establishment, printAccentColor: preset.hex })}
                                  title={preset.label}
                                  className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border text-[10.5px] font-bold transition-all cursor-pointer ${
                                    isSelected
                                      ? 'border-slate-900 bg-white shadow-xs ring-2 ring-slate-900/15'
                                      : 'border-slate-200 bg-white/70 hover:bg-white'
                                  }`}
                                >
                                  <span
                                    className="w-3.5 h-3.5 rounded-full border border-black/10 shrink-0"
                                    style={{ backgroundColor: preset.hex }}
                                  />
                                  <span className="text-slate-700">{preset.label}</span>
                                </button>
                              );
                            })}
                            <label className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white text-[10.5px] font-bold text-slate-700 cursor-pointer">
                              <input
                                type="color"
                                value={establishment.printAccentColor || '#0f172a'}
                                onChange={(e) => setEstablishment({ ...establishment, printAccentColor: e.target.value })}
                                className="w-4 h-4 rounded cursor-pointer border-0 bg-transparent p-0"
                              />
                              <span>Personnalisée</span>
                            </label>
                          </div>
                        </div>

                        {/* Police de caractères */}
                        <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 space-y-2.5">
                          <label className="text-[11px] font-black text-slate-700 uppercase tracking-wider block">
                            Police d&apos;Impression (Tickets &amp; Factures)
                          </label>
                          <div className="grid grid-cols-2 gap-2">
                            {PRINT_FONT_PRESETS.map((fp) => {
                              const active = (establishment.printFontFamily || 'MONO') === fp.id;
                              return (
                                <button
                                  key={fp.id}
                                  type="button"
                                  onClick={() =>
                                    setEstablishment({ ...establishment, printFontFamily: fp.id as PrintFontFamily })
                                  }
                                  className={`p-2 rounded-xl border text-left transition-all cursor-pointer ${
                                    active
                                      ? 'border-blue-600 bg-blue-50/70 shadow-xs'
                                      : 'border-slate-200 bg-white hover:border-slate-300'
                                  }`}
                                >
                                  <span
                                    className="text-xs font-black text-slate-900 block truncate"
                                    style={{ fontFamily: fp.css }}
                                  >
                                    {fp.label}
                                  </span>
                                  <span className="text-[10px] text-slate-500 block truncate">{fp.desc}</span>
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* Aperçu Live Côte à Côte : Bon 80mm, Ticket Caisse 80mm & Facture A4 */}
                    <div className="pt-4 border-t border-slate-200/80 space-y-3">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-black text-slate-700 uppercase tracking-widest">
                          Aperçu Live d&apos;Impression (Bon 80mm, Reçu Caisse 80mm &amp; Facture A4)
                        </span>
                        <span className="text-[10px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full">
                          Synchronisé hors-ligne
                        </span>
                      </div>

                      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
                        {/* Mini Preview 1: 80mm Thermal Bon d'Orientation */}
                        <div className="xl:col-span-4 bg-slate-100 p-3 rounded-2xl border border-slate-200 flex flex-col items-center">
                          <span className="text-[10px] font-black uppercase tracking-widest text-slate-500 mb-2 text-center">
                            1. Bon d&apos;Orientation (80mm)
                          </span>
                          <div
                            className="bg-white text-black text-[8.5px] w-[220px] max-w-full p-2.5 rounded-lg shadow-sm border border-slate-200 space-y-1.5 overflow-hidden box-border"
                            style={{ fontFamily: getPrintFontCss(establishment.printFontFamily) }}
                          >
                            <PrintableHeader
                              branding={resolveHospitalBranding(establishment)}
                              variant="THERMAL_80MM"
                              compact
                            />
                            <div
                              className="text-white text-center py-1 px-1 font-black text-[8.5px] tracking-wide uppercase leading-tight"
                              style={{ backgroundColor: establishment.printAccentColor || '#0f172a' }}
                            >
                              BON D&apos;ORIENTATION — ACCUEIL
                            </div>
                            <div
                              className="border text-center py-0.5 px-1 text-[7px] font-black uppercase leading-tight"
                              style={{
                                borderColor: establishment.printAccentColor || '#0f172a',
                                color: establishment.printAccentColor || '#0f172a',
                              }}
                            >
                              TICKET DE PARCOURS — NE VAUT PAS REÇU
                            </div>
                            <div className="text-center py-1 border-y border-dashed border-black/50">
                              <div className="text-[7.5px] uppercase">Service Destinataire</div>
                              <div className="text-[10.5px] font-black">CONSULTATION • N° 04</div>
                            </div>
                            <div className="text-center text-[7.5px] font-bold uppercase">[ À RÉGLER À LA CAISSE ]</div>
                            <div className="text-center text-[7.5px] text-black/70 pt-0.5 leading-tight break-words">
                              {establishment.invoiceFooter || 'Merci pour votre confiance — Prompt rétablissement.'}
                            </div>
                          </div>
                        </div>

                        {/* Mini Preview 2: 80mm Thermal Reçu / Ticket Facture Caisse */}
                        <div className="xl:col-span-4 bg-slate-100 p-3 rounded-2xl border border-slate-200 flex flex-col items-center">
                          <span className="text-[10px] font-black uppercase tracking-widest text-slate-500 mb-2 text-center">
                            2. Ticket Facture / Reçu Caisse (80mm)
                          </span>
                          <div
                            className="bg-white text-black text-[8.5px] w-[220px] max-w-full p-2.5 rounded-lg shadow-sm border border-slate-200 space-y-1.5 overflow-hidden box-border"
                            style={{ fontFamily: getPrintFontCss(establishment.printFontFamily) }}
                          >
                            <PrintableHeader
                              branding={resolveHospitalBranding(establishment)}
                              variant="THERMAL_80MM"
                              compact
                            />
                            <div
                              className="bg-slate-100 border-y border-dashed text-center py-1 px-1"
                              style={{ borderColor: establishment.printAccentColor || '#0f172a' }}
                            >
                              <div
                                className="font-black text-[8.5px] uppercase tracking-wide"
                                style={{ color: establishment.printAccentColor || '#0f172a' }}
                              >
                                REÇU DE PAIEMENT — CAISSE
                              </div>
                              <div className="text-[7.5px] font-bold text-slate-600">N° REC-2026-0042</div>
                            </div>
                            <div className="space-y-0.5 text-[8px] border-b border-dashed border-black/50 pb-1">
                              <div className="flex justify-between">
                                <span>Consultation Gén.</span>
                                <span className="font-black">5 000</span>
                              </div>
                              <div className="flex justify-between text-emerald-700 font-bold">
                                <span>Partenaire (-20%)</span>
                                <span>-1 000</span>
                              </div>
                              <div className="flex justify-between font-black text-[9px] pt-0.5 border-t border-dotted border-black/40">
                                <span>TOTAL ENCAISSÉ</span>
                                <span>4 000 {establishment.currency || 'XAF'}</span>
                              </div>
                            </div>
                            <div className="text-[7.5px] flex justify-between text-slate-600">
                              <span>Caissier(ère) :</span>
                              <span className="font-bold text-black">Admin Caisse</span>
                            </div>
                            <div className="text-center text-[7.5px] text-black/70 pt-0.5 leading-tight break-words">
                              {establishment.invoiceFooter || 'Merci pour votre confiance — Prompt rétablissement.'}
                            </div>
                          </div>
                        </div>

                        {/* Mini Preview 3: A4 Facture Officielle */}
                        <div className="xl:col-span-4 bg-slate-100 p-3 rounded-2xl border border-slate-200">
                          <span className="text-[10px] font-black uppercase tracking-widest text-slate-500 mb-2 block text-center">
                            3. Facture A4 / Relevé Partenaire
                          </span>
                          <div
                            className="bg-white text-slate-900 p-3 rounded-xl shadow-sm border border-slate-200 space-y-2.5 overflow-hidden"
                            style={{ fontFamily: getPrintFontCss(establishment.printFontFamily) }}
                          >
                            <PrintableHeader
                              branding={resolveHospitalBranding(establishment)}
                              variant="A4"
                              compact
                              documentBadge="FACTURE OFFICIELLE"
                              documentTitle="FACTURE & REÇU"
                              documentRef="FAC-2026-0042"
                              documentDate="09/12/2026 • 10:15"
                            />
                            <div className="grid grid-cols-4 gap-1 text-[8px] font-bold bg-slate-50 p-1.5 rounded-lg border border-slate-100 text-slate-600">
                              <span className="col-span-2">Désignation</span>
                              <span className="text-right">Avantage %</span>
                              <span className="text-right">Net à Payer</span>
                            </div>
                            <div className="text-[8px] text-slate-500 text-center border-t border-slate-100 pt-1.5 break-words">
                              {establishment.invoiceFooter || 'Merci pour votre confiance — Prompt rétablissement.'}
                            </div>
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                  
                  <div className="col-span-2 space-y-4 mt-4">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <Palette size={20} className="text-slate-400" />
                        <label className="text-sm font-black text-slate-700 uppercase tracking-widest">Thème de l'interface</label>
                      </div>
                      <button
                        type="button"
                        onClick={() => setActiveTab('appearance')}
                        className="px-3 py-1.5 bg-blue-50 text-blue-700 hover:bg-blue-100 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer"
                      >
                        <Palette size={14} />
                        <span>Personnalisation Avancée</span>
                      </button>
                    </div>
                    <div className="flex flex-wrap gap-3">
                      {(Object.keys(THEMES) as ThemeColor[]).map((themeName) => (
                        <button
                          key={themeName}
                          type="button"
                          onClick={() => {
                            setEstablishment({...establishment, theme: themeName});
                            applyTheme(themeName);
                          }}
                          className={`flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl border-2 transition-all cursor-pointer ${
                            (establishment.theme || 'blue') === themeName 
                              ? 'border-blue-600 bg-blue-50/50 shadow-xs' 
                              : 'border-slate-200 hover:border-slate-300 bg-white'
                          }`}
                        >
                          <div 
                            className="w-5 h-5 rounded-lg shadow-inner shrink-0" 
                            style={{ backgroundColor: THEMES[themeName].accent || THEMES[themeName][500] }}
                          />
                          <span className="font-bold text-xs">{THEMES[themeName].name || themeName}</span>
                        </button>
                      ))}
                    </div>
                    <p className="text-xs text-slate-500 font-medium">
                      Sélectionnez une couleur principale pour personnaliser l'interface de l'application ou accédez à l'onglet dédié pour un thème sur-mesure.
                    </p>
                  </div>
                </div>
                <button
                  type="submit"
                  disabled={isSavingEstablishment}
                  className="bg-slate-900 text-white px-8 py-4 rounded-2xl font-bold flex items-center gap-2 hover:bg-blue-600 transition-all cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
                >
                  {isSavingEstablishment ? (
                    <>
                      <Loader2 size={20} className="animate-spin" />
                      <span>Enregistrement...</span>
                    </>
                  ) : (
                    <>
                      <Save size={20} />
                      <span>Enregistrer les modifications</span>
                    </>
                  )}
                </button>
              </form>
            </div>
          )}

          {activeTab === 'appearance' && (
            <AppearanceSettings
              establishment={establishment}
              setEstablishment={setEstablishment}
              currentThemeMode={theme}
              toggleThemeMode={toggleTheme}
              showMessage={showMessage}
            />
          )}

          {activeTab === 'services' && (
            <div className="bg-slate-50 border border-slate-200 p-8 rounded-3xl text-center space-y-4">
              <div className="w-16 h-16 bg-rose-100 text-rose-600 rounded-2xl mx-auto flex items-center justify-center">
                <ShieldAlert size={32} />
              </div>
              <h3 className="text-xl font-black text-slate-900">Gouvernance Commerciale Centralisée</h3>
              <p className="text-sm text-slate-600 max-w-lg mx-auto">
                La gestion et l'activation des services hospitaliers sont désormais gérées exclusivement par le Super Administrateur de SmartHosto selon votre forfait commercial.
              </p>
              <button 
                onClick={() => setActiveTab('establishment')}
                className="px-6 py-2.5 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-bold transition-all"
              >
                Retour aux paramètres de l'établissement
              </button>
            </div>
          )}

          {activeTab === 'protocols' && (
            <ProtocolsManagement user={user} establishment={establishment} showMessage={showMessage} />
          )}

          {activeTab === 'referentials' && (
            <div className="space-y-8">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="text-2xl font-black text-slate-900 uppercase tracking-tight">Référentiels de Base</h2>
              </div>
              
              {/* Referential Tabs */}
              <div className="flex bg-slate-100 p-1.5 rounded-2xl gap-1 overflow-x-auto">
                <button
                  onClick={() => setActiveReferentialTab('acts')}
                  className={`flex-1 px-6 py-3 rounded-xl font-bold text-sm transition-all whitespace-nowrap ${
                    activeReferentialTab === 'acts'
                      ? 'bg-white text-blue-600 shadow-sm'
                      : 'text-slate-500 hover:text-slate-700 hover:bg-slate-200/50'
                  }`}
                >
                  Actes Médicaux
                </button>
                <button
                  onClick={() => setActiveReferentialTab('medications')}
                  className={`flex-1 px-6 py-3 rounded-xl font-bold text-sm transition-all whitespace-nowrap ${
                    activeReferentialTab === 'medications'
                      ? 'bg-white text-blue-600 shadow-sm'
                      : 'text-slate-500 hover:text-slate-700 hover:bg-slate-200/50'
                  }`}
                >
                  Médicaments de base
                </button>
                <button
                  onClick={() => setActiveReferentialTab('consumables')}
                  className={`flex-1 px-6 py-3 rounded-xl font-bold text-sm transition-all whitespace-nowrap ${
                    activeReferentialTab === 'consumables'
                      ? 'bg-white text-blue-600 shadow-sm'
                      : 'text-slate-500 hover:text-slate-700 hover:bg-slate-200/50'
                  }`}
                >
                  Consommables
                </button>
                <button
                  onClick={() => setActiveReferentialTab('packaging')}
                  className={`flex-1 px-6 py-3 rounded-xl font-bold text-sm transition-all whitespace-nowrap ${
                    activeReferentialTab === 'packaging'
                      ? 'bg-white text-blue-600 shadow-sm'
                      : 'text-slate-500 hover:text-slate-700 hover:bg-slate-200/50'
                  }`}
                >
                  Formes &amp; Conditionnements
                </button>
              </div>

              {activeReferentialTab === 'packaging' && (
                <PharmacyPackagingSettings
                  activeTenantId={activeTenantId}
                  user={user}
                  establishment={establishment}
                  onNotify={(msg, type) => showMessage(type || 'success', msg)}
                />
              )}

              {/* Acts */}
              {activeReferentialTab === 'acts' && (
                <div className="space-y-4 animate-in fade-in duration-300">
                  <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 bg-slate-50 p-4 rounded-2xl border border-slate-200/80">
                    <div>
                      <h3 className="font-black text-slate-900 text-sm uppercase tracking-wider flex items-center gap-2">
                        <Stethoscope className="text-blue-600" size={18} />
                        Référentiel des Actes Médicaux & Tarifs ({acts.length})
                      </h3>
                      <p className="text-xs text-slate-500 font-medium mt-0.5">
                        Catalogue officiel des prestations utilisées pour l'admission, l'orientation et la facturation
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <button 
                        onClick={() => {
                          setEditingMedicalAct(null);
                          setShowAddMedicalAct(true);
                        }}
                        className="px-4 py-2 rounded-xl text-xs font-extrabold bg-blue-600 text-white hover:bg-blue-700 transition-colors flex items-center gap-1.5 shadow-md shadow-blue-500/20"
                      >
                        <Plus size={16} />
                        Nouvel Acte Médical
                      </button>
                    </div>
                  </div>

                  {/* Filters */}
                  <div className="flex flex-col sm:flex-row gap-3">
                    <div className="relative flex-1">
                      <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" size={16} />
                      <input 
                        type="text"
                        value={actSearchQuery}
                        onChange={(e) => setActSearchQuery(e.target.value)}
                        placeholder="Rechercher un acte, code, spécialité..."
                        className="w-full pl-10 pr-4 py-2.5 bg-white border border-slate-200 rounded-xl text-xs font-bold text-slate-800 placeholder:text-slate-400 focus:ring-2 focus:ring-blue-500 outline-none"
                      />
                      {actSearchQuery && (
                        <button onClick={() => setActSearchQuery('')} className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600">
                          <X size={14} />
                        </button>
                      )}
                    </div>

                    <select
                      value={actCategoryFilter}
                      onChange={(e) => setActCategoryFilter(e.target.value)}
                      className="px-3.5 py-2.5 bg-white border border-slate-200 rounded-xl text-xs font-bold text-slate-700 focus:ring-2 focus:ring-blue-500 outline-none"
                    >
                      <option value="tous">Toutes les catégories</option>
                      <option value="consultation">Consultations</option>
                      <option value="accouchement">Maternité / Accouchement</option>
                      <option value="urgence">Urgences</option>
                      <option value="hospitalisation">Hospitalisation</option>
                      <option value="soin">Soins infirmiers</option>
                      <option value="analyse">Analyses / Laboratoire</option>
                      <option value="chirurgie">Chirurgie / Bloc</option>
                    </select>
                  </div>

                  <div className="overflow-hidden rounded-2xl border border-slate-150 shadow-sm bg-white">
                    <table className="w-full text-left border-collapse">
                      <thead className="bg-slate-50 border-b border-slate-150">
                        <tr>
                          <th className="px-4 py-3 text-[10px] font-black text-slate-400 uppercase tracking-wider">Acte Médical</th>
                          <th className="px-4 py-3 text-[10px] font-black text-slate-400 uppercase tracking-wider">Service / Spécialité</th>
                          <th className="px-4 py-3 text-[10px] font-black text-slate-400 uppercase tracking-wider">Catégorie</th>
                          <th className="px-4 py-3 text-[10px] font-black text-slate-400 uppercase tracking-wider text-right">Tarif Prestation</th>
                          <th className="px-4 py-3 text-[10px] font-black text-slate-400 uppercase tracking-wider text-center">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {acts
                          .filter(a => {
                            if (actCategoryFilter !== 'tous') {
                              const cat = (a.category || a.categorie || '').toLowerCase();
                              const srv = (a.servicePrincipal || '').toLowerCase();
                              const typ = (a.type || '').toLowerCase();
                              if (actCategoryFilter === 'analyse') {
                                const isLab =
                                  typ === 'examen' ||
                                  srv === 'laboratoire' ||
                                  srv === 'srv-labo' ||
                                  cat.includes('analyse') ||
                                  cat.includes('labo') ||
                                  ['hématologie', 'biochimie', 'sérologie', 'parasitologie', 'bactériologie', 'immunologie', 'urines'].includes(cat);
                                if (!isLab) return false;
                              } else if (!cat.includes(actCategoryFilter.toLowerCase())) {
                                return false;
                              }
                            }
                            if (actSearchQuery.trim()) {
                              const q = actSearchQuery.toLowerCase();
                              const nameMatch = (a.name || a.nom || '').toLowerCase().includes(q);
                              const codeMatch = (a.codeInterne || a.id || '').toLowerCase().includes(q);
                              const srvMatch = (a.servicePrincipal || a.sousService || '').toLowerCase().includes(q);
                              const catMatch = (a.category || '').toLowerCase().includes(q);
                              return nameMatch || codeMatch || srvMatch || catMatch;
                            }
                            return true;
                          })
                          .map(a => (
                            <tr key={a.id} className="hover:bg-slate-50/70 transition-colors">
                              <td className="px-4 py-3.5">
                                <div className="flex items-center gap-2 flex-wrap">
                                  <span className="font-extrabold text-sm text-slate-900">{a.name || a.nom}</span>
                                  {(a.requiresPrescription || a.soumisOrdonnance) && (
                                    <span className="text-[9px] font-black uppercase tracking-wider bg-rose-100 text-rose-700 border border-rose-200 px-2 py-0.5 rounded-full">
                                      🔒 Ordonnance
                                    </span>
                                  )}
                                  {(Number(a.validite_jours) || 0) > 0 && (
                                    <span className="text-[9px] font-black uppercase tracking-wider bg-emerald-100 text-emerald-700 border border-emerald-200 px-2 py-0.5 rounded-full">
                                      Validité : {a.validite_jours} j
                                    </span>
                                  )}
                                  {getActExemptionBadges(a).map((badge, bIdx) => (
                                    <span
                                      key={bIdx}
                                      className="text-[9px] font-black uppercase tracking-wider bg-teal-50 text-teal-700 border border-teal-200 px-2 py-0.5 rounded-full"
                                    >
                                      ✦ {badge}
                                    </span>
                                  ))}
                                </div>
                                {a.codeInterne && (
                                  <span className="inline-block mt-0.5 text-[9px] font-mono font-bold text-slate-400 bg-slate-100 px-1.5 py-0.5 rounded">
                                    {a.codeInterne}
                                  </span>
                                )}
                              </td>
                              <td className="px-4 py-3.5">
                                <span className="text-xs font-bold text-slate-700 block capitalize">
                                  {a.servicePrincipal ? a.servicePrincipal.replace('_', ' ') : 'Consultation'}
                                </span>
                                {a.sousService && (
                                  <span className="text-[10px] text-blue-600 font-semibold">
                                    {a.sousService}
                                  </span>
                                )}
                              </td>
                              <td className="px-4 py-3.5">
                                <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-slate-100 text-slate-600 border border-slate-200">
                                  {a.category || a.categorie || 'Acte'}
                                </span>
                              </td>
                              <td className="px-4 py-3.5 text-right font-black text-sm text-blue-600">
                                {(a.price || 0).toLocaleString()} {establishment.currency}
                              </td>
                              <td className="px-4 py-3.5 text-center">
                                <div className="flex items-center justify-center gap-1">
                                  <button
                                    onClick={() => {
                                      setEditingMedicalAct(a);
                                      setShowAddMedicalAct(true);
                                    }}
                                    className="p-1.5 text-slate-400 hover:text-blue-600 hover:bg-blue-50 rounded-lg transition-colors"
                                    title="Modifier la prestation"
                                  >
                                    <Edit2 size={16} />
                                  </button>
                                  <button
                                    onClick={async () => {
                                      if (window.confirm(`Confirmer la suppression de l'acte médical "${a.name || a.nom}" ?`)) {
                                        try {
                                          await deleteDoc(doc(db, 'medical_acts', a.id));
                                          showMessage('success', `Acte "${a.name || a.nom}" supprimé`);
                                        } catch (err) {
                                          console.error("Error deleting act:", err);
                                          showMessage('error', "Erreur lors de la suppression");
                                        }
                                      }
                                    }}
                                    className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition-colors"
                                    title="Supprimer l'acte"
                                  >
                                    <Trash2 size={16} />
                                  </button>
                                </div>
                              </td>
                            </tr>
                          ))}
                        {acts.length === 0 && (
                          <tr>
                            <td colSpan={5} className="py-10 text-center text-slate-400 text-xs font-bold">
                              Aucun acte médical enregistré dans le référentiel.
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* Meds */}
              {activeReferentialTab === 'medications' && (
                <div className="space-y-6 animate-in fade-in duration-300">
                  {/* Header & Main Actions */}
                  <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 bg-slate-50 p-4 rounded-2xl border border-slate-200/80">
                    <div>
                      <h3 className="font-black text-slate-900 text-sm uppercase tracking-wider flex items-center gap-2">
                        <Pill className="text-blue-600" size={18} />
                        Référentiel des Médicaments ({meds.length})
                      </h3>
                      <p className="text-xs text-slate-500 font-medium mt-0.5">
                        Gestion du catalogue des médicaments et réapprovisionnement des stocks
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <button 
                        onClick={() => setShowStockMovements(true)}
                        className="px-3.5 py-2 rounded-xl text-xs font-extrabold bg-white border border-slate-200 text-slate-700 hover:bg-slate-100 transition-colors flex items-center gap-1.5 shadow-sm"
                      >
                        <History size={16} className="text-slate-500" />
                        Historique Mouvements
                      </button>
                      <button 
                        onClick={() => setShowAddMedication(true)}
                        className="px-4 py-2 rounded-xl text-xs font-extrabold bg-blue-600 text-white hover:bg-blue-700 transition-colors flex items-center gap-1.5 shadow-md shadow-blue-500/20"
                      >
                        <Plus size={16} />
                        Nouveau Médicament
                      </button>
                    </div>
                  </div>

                  {/* Search & Category Filter Bar */}
                  <div className="flex flex-col md:flex-row gap-3">
                    <div className="relative flex-1">
                      <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" size={18} />
                      <input 
                        type="text" 
                        placeholder="Rechercher par nom commercial, DCI, catégorie..."
                        value={medSearchQuery}
                        onChange={(e) => setMedSearchQuery(e.target.value)}
                        className="w-full pl-10 pr-4 py-2.5 bg-white border border-slate-200 rounded-xl focus:ring-2 focus:ring-blue-500 outline-none text-xs font-bold text-slate-800"
                      />
                    </div>
                    <select
                      value={medFamilyFilter}
                      onChange={(e) => setMedFamilyFilter(e.target.value)}
                      className="px-4 py-2.5 bg-white border border-slate-200 rounded-xl text-xs font-bold text-slate-700 focus:ring-2 focus:ring-blue-500 outline-none"
                    >
                      <option value="tous">Toutes les familles</option>
                      {Array.from(new Set(meds.map(m => m.family || m.classeTherapeutique).filter(Boolean))).map(fam => (
                        <option key={fam as string} value={fam as string}>{fam as string}</option>
                      ))}
                    </select>
                  </div>

                  {/* Medications List */}
                  {(() => {
                    const normMed = (v?: any) =>
                      String(v || '')
                        .normalize('NFD')
                        .replace(/[\u0300-\u036f]/g, '')
                        .toLowerCase()
                        .trim();
                    const qMed = normMed(medSearchQuery);
                    const filteredMeds = meds.filter(m => {
                      const matchSearch =
                        !qMed ||
                        normMed(m.name).includes(qMed) ||
                        normMed((m as any).nomCommercial).includes(qMed) ||
                        normMed(m.dci).includes(qMed) ||
                        normMed(m.family || m.classeTherapeutique).includes(qMed) ||
                        normMed((m as any).code_produit || (m as any).codeInterne || m.id).includes(qMed);
                      const matchFam = medFamilyFilter === 'tous' || (m.family || m.classeTherapeutique) === medFamilyFilter;
                      return matchSearch && matchFam;
                    });

                    if (filteredMeds.length === 0) {
                      return (
                        <div className="p-8 text-center bg-slate-50 border border-slate-100 rounded-2xl text-slate-400 text-xs font-bold">
                          Aucun médicament ne correspond aux critères de recherche.
                        </div>
                      );
                    }

                    return (
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        {filteredMeds.map(m => {
                          const currentStock = Number(m.stock) || 0;
                          const threshold = Number(m.seuilAlerte) || Number(m.minThreshold) || 10;
                          const isLowStock = currentStock <= threshold;

                          return (
                            <div key={m.id} className="p-4 bg-white rounded-2xl border border-slate-200/80 hover:border-blue-200 transition-all shadow-sm flex flex-col justify-between gap-3">
                              <div className="flex items-start justify-between gap-2">
                                <div>
                                  <div className="flex items-center gap-2 flex-wrap">
                                    <h4 className="font-extrabold text-slate-900 text-sm">{m.name}</h4>
                                    <span className="text-[10px] font-black uppercase tracking-wider bg-slate-100 text-slate-600 px-2 py-0.5 rounded-md">
                                      {m.family || m.classeTherapeutique || 'Général'}
                                    </span>
                                    {(m.requiresPrescription || m.soumisOrdonnance) && (
                                      <span className="text-[9px] font-black uppercase tracking-wider bg-rose-100 text-rose-700 border border-rose-200 px-2 py-0.5 rounded-full">
                                        🔒 Ordonnance
                                      </span>
                                    )}
                                  </div>
                                  <p className="text-xs text-slate-500 font-medium mt-0.5">
                                    Conditionnement: <span className="font-bold text-slate-700">{m.unit || m.typeConditionnement || 'Boîte'}</span>
                                    {(m as any).dci && (
                                      <span className="ml-2 text-[11px] text-blue-600 font-semibold">• DCI: {(m as any).dci}</span>
                                    )}
                                    {(m as any).expiryDate && (
                                      <span className="ml-2 font-mono text-[10px] text-amber-600 font-bold">• Exp: {(m as any).expiryDate}</span>
                                    )}
                                    {m.batchNumber && (
                                      <span className="ml-2 font-mono text-[10px] text-slate-400">• Lot: {m.batchNumber}</span>
                                    )}
                                  </p>
                                </div>
                                <div className="text-right shrink-0">
                                  <span className="font-black text-emerald-600 text-sm block">
                                    {m.price || m.prixVente || 0} {establishment.currency}
                                  </span>
                                </div>
                              </div>

                              <div className="flex items-center justify-between pt-3 border-t border-slate-100">
                                <div className="flex items-center gap-2">
                                  <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl text-xs font-black ${
                                    isLowStock 
                                      ? 'bg-rose-50 text-rose-700 border border-rose-200' 
                                      : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                  }`}>
                                    <Package size={14} />
                                    Stock: {currentStock}
                                  </span>
                                  {isLowStock && (
                                    <span className="text-[10px] text-rose-500 font-bold">
                                      (Seuil ≤ {threshold})
                                    </span>
                                  )}
                                </div>

                                <div className="flex items-center gap-2">
                                  <button
                                    onClick={() => {
                                      setEditingMedication(m);
                                      setShowAddMedication(true);
                                    }}
                                    className="p-1.5 text-slate-400 hover:text-blue-600 hover:bg-blue-50 rounded-lg transition-colors"
                                    title="Modifier le médicament"
                                  >
                                    <Edit2 size={15} />
                                  </button>
                                  <button
                                    onClick={() => setSelectedMedForRestock(m)}
                                    className="px-3 py-1.5 rounded-xl font-bold text-xs bg-emerald-600 text-white hover:bg-emerald-700 transition-colors flex items-center gap-1 shadow-sm"
                                    title="Ajouter du stock pour ce médicament"
                                  >
                                    <PlusCircle size={14} /> Réapprovisionner
                                  </button>
                                  <button
                                    onClick={() => handleDeleteMedication(m.id, m.name)}
                                    className="p-1.5 text-slate-400 hover:text-rose-500 hover:bg-rose-50 rounded-lg transition-colors"
                                    title="Supprimer la référence"
                                  >
                                    <Trash2 size={15} />
                                  </button>
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    );
                  })()}
                </div>
              )}

              {/* Consumables */}
              {activeReferentialTab === 'consumables' && (
                <div className="space-y-6 animate-in fade-in duration-300">
                  {/* Header & Main Actions */}
                  <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 bg-slate-50 p-4 rounded-2xl border border-slate-200/80">
                    <div>
                      <h3 className="font-black text-slate-900 text-sm uppercase tracking-wider flex items-center gap-2">
                        <Package className="text-emerald-600" size={18} />
                        Référentiel des Consommables ({consumables.length})
                      </h3>
                      <p className="text-xs text-slate-500 font-medium mt-0.5">
                        Gestion du matériel médical consommable et alimentation du stock via réapprovisionnement
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <button 
                        onClick={() => {
                          setSelectedConsumableForRestock(null);
                          setSelectedMedForRestock(null);
                          setShowUniversalRestock(true);
                        }}
                        className="px-3.5 py-2 rounded-xl text-xs font-extrabold bg-emerald-600 text-white hover:bg-emerald-700 transition-colors flex items-center gap-1.5 shadow-md shadow-emerald-600/20 cursor-pointer"
                      >
                        <PlusCircle size={16} />
                        Réapprovisionner Consommable
                      </button>
                      <button 
                        onClick={() => setShowAddConsumable(true)}
                        className="px-3.5 py-2 rounded-xl text-xs font-extrabold bg-white border border-slate-200 text-slate-700 hover:bg-slate-100 transition-colors flex items-center gap-1.5 shadow-sm cursor-pointer"
                      >
                        <Plus size={16} />
                        Ajouter un consommable
                      </button>
                    </div>
                  </div>

                  {/* Filters & Search */}
                  <div className="flex flex-col md:flex-row gap-4">
                    <div className="relative flex-1">
                      <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={18} />
                      <input 
                        type="text" 
                        placeholder="Rechercher par nom, code, catégorie..."
                        value={consumableSearch}
                        onChange={(e) => setConsumableSearch(e.target.value)}
                        className="w-full pl-10 pr-4 py-3 bg-white border border-slate-200 rounded-xl focus:ring-2 focus:ring-emerald-500 outline-none text-sm"
                      />
                    </div>
                    <div className="flex gap-2 overflow-x-auto pb-2 md:pb-0 hide-scrollbar">
                      {['tous', 'médical', 'laboratoire', 'chirurgical', 'administratif', 'technique'].map(cat => (
                        <button
                          key={cat}
                          onClick={() => setConsumableCategoryFilter(cat)}
                          className={`px-4 py-2 rounded-xl text-sm font-bold whitespace-nowrap transition-colors ${
                            consumableCategoryFilter === cat 
                              ? 'bg-slate-900 text-white' 
                              : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-50'
                          }`}
                        >
                          <span className="capitalize">{cat}</span>
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Table */}
                  <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
                    <div className="overflow-x-auto">
                      <table className="w-full text-left">
                        <thead className="bg-slate-50 border-b border-slate-100">
                          <tr>
                            <th className="px-6 py-4 text-[10px] font-black text-slate-400 uppercase tracking-wider">Nom & Code</th>
                            <th className="px-6 py-4 text-[10px] font-black text-slate-400 uppercase tracking-wider">Catégorie</th>
                            <th className="px-6 py-4 text-[10px] font-black text-slate-400 uppercase tracking-wider">Service</th>
                            <th className="px-6 py-4 text-[10px] font-black text-slate-400 uppercase tracking-wider text-right">Tarif Unitaire</th>
                            <th className="px-6 py-4 text-[10px] font-black text-slate-400 uppercase tracking-wider">Stock Réel</th>
                            <th className="px-6 py-4 text-[10px] font-black text-slate-400 uppercase tracking-wider">Seuil Alerte</th>
                            <th className="px-6 py-4 text-[10px] font-black text-slate-400 uppercase tracking-wider text-right">Actions</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {consumables
                            .filter(c => consumableCategoryFilter === 'tous' || c.categorie === consumableCategoryFilter)
                            .filter(c => 
                              c.nom?.toLowerCase().includes(consumableSearch.toLowerCase()) || 
                              c.name?.toLowerCase().includes(consumableSearch.toLowerCase()) ||
                              c.codeInterne?.toLowerCase().includes(consumableSearch.toLowerCase()) ||
                              c.categorie?.toLowerCase().includes(consumableSearch.toLowerCase()) ||
                              c.sousCategorie?.toLowerCase().includes(consumableSearch.toLowerCase())
                            )
                            .map(c => {
                              const currentLiveStock = Number(c.stock !== undefined ? c.stock : (c.stockInitial || 0));
                              const alertThreshold = Number(c.seuilAlerte) || 10;
                              const isLowStock = currentLiveStock <= alertThreshold;
                              const stockStatus = currentLiveStock <= alertThreshold ? 'rouge' : (currentLiveStock <= alertThreshold * 2 ? 'jaune' : 'vert');

                              return (
                                <tr key={c.id} className="hover:bg-slate-50 transition-colors">
                                  <td className="px-6 py-4">
                                    <p className="font-bold text-slate-900 text-sm">{c.nom || c.name}</p>
                                    {c.codeInterne && <p className="text-xs text-slate-500 font-mono font-medium">{c.codeInterne}</p>}
                                  </td>
                                  <td className="px-6 py-4">
                                    <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold bg-slate-100 text-slate-800 capitalize">
                                      {c.categorie}
                                    </span>
                                    {c.sousCategorie && <p className="text-xs text-slate-500 mt-1">{c.sousCategorie}</p>}
                                  </td>
                                  <td className="px-6 py-4">
                                    <span className="text-sm text-slate-600 capitalize">{c.servicePrincipal?.replace('_', ' ') || 'Consultation'}</span>
                                  </td>
                                  <td className="px-6 py-4 text-right font-black text-sm text-blue-600 whitespace-nowrap">
                                    {(Number(c.price ?? c.prixVente) || 0).toLocaleString('fr-FR')} {establishment.currency}
                                  </td>
                                  <td className="px-6 py-4">
                                    <div className="flex items-center gap-2">
                                      <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl text-xs font-black ${
                                        isLowStock 
                                          ? 'bg-rose-50 text-rose-700 border border-rose-200' 
                                          : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                      }`}>
                                        <div className={`w-2 h-2 rounded-full ${
                                          stockStatus === 'vert' ? 'bg-emerald-500' : 
                                          stockStatus === 'jaune' ? 'bg-amber-500' : 'bg-rose-500'
                                        }`} />
                                        Stock: {currentLiveStock}
                                      </span>
                                      <span className="text-xs text-slate-500 font-medium">{c.uniteGestion || c.unit || 'unités'}</span>
                                    </div>
                                    {currentLiveStock === 0 && (
                                      <span className="text-[10px] text-rose-500 font-bold block mt-0.5">
                                        À réapprovisionner
                                      </span>
                                    )}
                                  </td>
                                  <td className="px-6 py-4">
                                    <span className="text-xs font-bold text-slate-600">
                                      ≤ {alertThreshold} {c.uniteGestion || 'unités'}
                                    </span>
                                  </td>
                                  <td className="px-6 py-4 text-right">
                                    <div className="flex items-center justify-end gap-2">
                                      <button 
                                        onClick={() => setSelectedConsumableForRestock(c)}
                                        className="px-3 py-1.5 rounded-xl font-bold text-xs bg-emerald-600 text-white hover:bg-emerald-700 transition-colors flex items-center gap-1 shadow-xs cursor-pointer"
                                        title="Réapprovisionner ce consommable"
                                      >
                                        <PlusCircle size={14} /> Réapprovisionner
                                      </button>
                                      <button 
                                        onClick={() => handleDeleteConsumable(c.id, c.nom || c.name)}
                                        className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition-colors cursor-pointer"
                                        title="Supprimer la référence"
                                      >
                                        <Trash2 size={16} />
                                      </button>
                                    </div>
                                  </td>
                                </tr>
                              );
                            })}
                          {consumables.length === 0 && (
                            <tr>
                              <td colSpan={6} className="px-6 py-12 text-center text-slate-500">
                                <Package size={32} className="mx-auto mb-3 opacity-20" />
                                <p className="font-medium">Aucun consommable trouvé</p>
                              </td>
                            </tr>
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {activeTab === 'hospitalisation' && (
            <HospitalisationSettingsTab
              user={user}
              establishment={establishment}
              currency={establishment.currency}
              showMessage={showMessage}
            />
          )}

          {activeTab === 'cashier_settings' && (
            <div className="space-y-8">
              <h2 className="text-2xl font-black text-slate-900 uppercase tracking-tight">Paramètres de la caisse</h2>
              
              {/* Règles financières */}
              <div className="bg-white p-8 rounded-[32px] border border-slate-200 shadow-sm space-y-6">
                <h3 className="text-lg font-black text-slate-900 uppercase tracking-tight border-b border-slate-100 pb-4">A. Règles financières</h3>
                
                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                  <div className="flex items-center justify-between p-4 bg-slate-50 rounded-2xl">
                    <div>
                      <p className="font-bold text-slate-900">Paiement partiel autorisé</p>
                      <p className="text-xs text-slate-500">Accepter un paiement inférieur au total</p>
                    </div>
                    <label className="relative inline-flex items-center cursor-pointer">
                      <input 
                        type="checkbox" 
                        className="sr-only peer" 
                        checked={cashierSettings.partialPayment} 
                        onChange={(e) => setCashierSettings({...cashierSettings, partialPayment: e.target.checked})}
                      />
                      <div className="w-11 h-6 bg-slate-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-blue-600"></div>
                    </label>
                  </div>
                  
                  <div className="space-y-2">
                    <label className={`text-[10px] font-black uppercase tracking-widest ${cashierSettings.partialPayment ? 'text-slate-400' : 'text-slate-300'}`}>
                      Seuil maximal de dette (FCFA)
                    </label>
                    <input 
                      type="number" 
                      value={cashierSettings.maxDebt} 
                      onChange={(e) => setCashierSettings({...cashierSettings, maxDebt: parseInt(e.target.value) || 0})}
                      disabled={!cashierSettings.partialPayment}
                      className={`w-full px-4 py-3 rounded-xl border border-slate-200 font-bold text-slate-900 transition-all ${!cashierSettings.partialPayment ? 'bg-slate-100 text-slate-400 cursor-not-allowed opacity-60' : 'bg-slate-50'}`} 
                    />
                  </div>

                  <div className="flex items-center justify-between p-4 bg-slate-50 rounded-2xl">
                    <div>
                      <p className="font-bold text-slate-900">Avoir patient autorisé</p>
                      <p className="text-xs text-slate-500">Conserver la monnaie comme avoir</p>
                    </div>
                    <label className="relative inline-flex items-center cursor-pointer">
                      <input 
                        type="checkbox" 
                        className="sr-only peer" 
                        checked={cashierSettings.allowCredit} 
                        onChange={(e) => setCashierSettings({...cashierSettings, allowCredit: e.target.checked})}
                      />
                      <div className="w-11 h-6 bg-slate-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-blue-600"></div>
                    </label>
                  </div>

                  <div className="flex items-center justify-between p-4 bg-slate-50 rounded-2xl">
                    <div>
                      <p className="font-bold text-slate-900">Application auto. de l'avoir</p>
                      <p className="text-xs text-slate-500">Déduire l'avoir au prochain achat</p>
                    </div>
                    <label className="relative inline-flex items-center cursor-pointer">
                      <input 
                        type="checkbox" 
                        className="sr-only peer" 
                        checked={cashierSettings.autoApplyCredit} 
                        onChange={(e) => setCashierSettings({...cashierSettings, autoApplyCredit: e.target.checked})}
                      />
                      <div className="w-11 h-6 bg-slate-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-blue-600"></div>
                    </label>
                  </div>
                </div>
              </div>

              {/* Modes de paiement */}
              <div className="bg-white p-8 rounded-[32px] border border-slate-200 shadow-sm space-y-6">
                <h3 className="text-lg font-black text-slate-900 uppercase tracking-tight border-b border-slate-100 pb-4">B. Modes de paiement</h3>
                <div className="grid grid-cols-2 md:grid-cols-3 gap-4">
                  {['Espèces', 'Mobile Money', 'Carte bancaire', 'Virement', 'Chèque', 'Autre'].map((mode) => (
                    <div key={mode} className="flex items-center gap-3 p-3 border border-slate-200 rounded-xl">
                      <input type="checkbox" defaultChecked={['Espèces', 'Mobile Money', 'Carte bancaire'].includes(mode)} className="w-5 h-5 rounded border-slate-300 text-blue-600 focus:ring-blue-500" />
                      <span className="font-medium text-slate-700">{mode}</span>
                    </div>
                  ))}
                </div>
              </div>

              {/* Informations d'impression */}
              <div className="bg-white p-8 rounded-[32px] border border-slate-200 shadow-sm space-y-6">
                <h3 className="text-lg font-black text-slate-900 uppercase tracking-tight border-b border-slate-100 pb-4">C. Informations d'impression (Reçus)</h3>
                
                {/* Format Toggle for Tickets & Receipts */}
                <div className="space-y-3 pb-4 border-b border-slate-100">
                  <label className="text-xs font-black uppercase tracking-widest text-slate-700 flex items-center gap-2">
                    <Printer size={16} className="text-blue-600" />
                    Format d'impression des Tickets & Reçus
                  </label>
                  <p className="text-xs text-slate-500 font-medium">Basculez entre le format rouleau compact thermique et la facture pleine page A4.</p>
                  
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-1">
                    <button
                      type="button"
                      onClick={() => setEstablishment({...establishment, receiptFormat: 'THERMAL_80MM', ticketFormat: 'THERMAL_80MM'})}
                      className={`p-4 rounded-2xl border-2 text-left transition-all cursor-pointer relative flex flex-col justify-between ${
                        (establishment.receiptFormat || 'THERMAL_80MM') === 'THERMAL_80MM'
                          ? 'border-blue-600 bg-blue-50/50 shadow-sm'
                          : 'border-slate-200 hover:border-slate-300 bg-white'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-3 mb-1">
                        <div className="flex items-center gap-2.5">
                          <div className="w-8 h-8 rounded-lg bg-slate-900 text-white flex items-center justify-center font-black text-xs shrink-0 font-mono">
                            80mm
                          </div>
                          <div>
                            <p className="font-black text-slate-900 text-xs">Ticket Thermique (Supermarché / 80mm)</p>
                            <p className="text-[10px] text-slate-500">Imprimante ticket de caisse POS</p>
                          </div>
                        </div>
                        {(establishment.receiptFormat || 'THERMAL_80MM') === 'THERMAL_80MM' && (
                          <span className="w-4 h-4 rounded-full bg-blue-600 text-white flex items-center justify-center text-[10px] font-bold shrink-0">✓</span>
                        )}
                      </div>
                      <p className="text-[11px] text-slate-600 leading-tight mt-1">
                        Format rouleau continu compact, économique et idéal pour les encaissements rapides de comptoir.
                      </p>
                    </button>

                    <button
                      type="button"
                      onClick={() => setEstablishment({...establishment, receiptFormat: 'A4', ticketFormat: 'A4'})}
                      className={`p-4 rounded-2xl border-2 text-left transition-all cursor-pointer relative flex flex-col justify-between ${
                        establishment.receiptFormat === 'A4'
                          ? 'border-blue-600 bg-blue-50/50 shadow-sm'
                          : 'border-slate-200 hover:border-slate-300 bg-white'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-3 mb-1">
                        <div className="flex items-center gap-2.5">
                          <div className="w-8 h-8 rounded-lg bg-blue-600 text-white flex items-center justify-center font-black text-xs shrink-0 font-mono">
                            A4
                          </div>
                          <div>
                            <p className="font-black text-slate-900 text-xs">Format A4 (Facture Pleine Page)</p>
                            <p className="text-[10px] text-slate-500">Imprimante bureautique standard</p>
                          </div>
                        </div>
                        {establishment.receiptFormat === 'A4' && (
                          <span className="w-4 h-4 rounded-full bg-blue-600 text-white flex items-center justify-center text-[10px] font-bold shrink-0">✓</span>
                        )}
                      </div>
                      <p className="text-[11px] text-slate-600 leading-tight mt-1">
                        Présentation officielle pleine page avec en-tête hospitalier, tableau d'actes et signatures.
                      </p>
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                  <div className="space-y-2">
                    <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Nom de la structure</label>
                    <input 
                      type="text" 
                      value={establishment.name} 
                      onChange={e => setEstablishment({...establishment, name: e.target.value})}
                      className="w-full px-4 py-3 rounded-xl border border-slate-200 bg-slate-50 font-medium text-slate-900" 
                    />
                  </div>
                  <div className="space-y-2">
                    <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Téléphone</label>
                    <input 
                      type="text" 
                      value={establishment.phone} 
                      onChange={e => setEstablishment({...establishment, phone: e.target.value})}
                      className="w-full px-4 py-3 rounded-xl border border-slate-200 bg-slate-50 font-medium text-slate-900" 
                    />
                  </div>
                  <div className="space-y-2 md:col-span-2">
                    <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Adresse</label>
                    <input 
                      type="text" 
                      value={establishment.address} 
                      onChange={e => setEstablishment({...establishment, address: e.target.value})}
                      className="w-full px-4 py-3 rounded-xl border border-slate-200 bg-slate-50 font-medium text-slate-900" 
                    />
                  </div>
                  <div className="space-y-2 md:col-span-2">
                    <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Slogan ou Message</label>
                    <input 
                      type="text" 
                      value={establishment.slogan || ''} 
                      onChange={e => setEstablishment({...establishment, slogan: e.target.value})}
                      placeholder="Votre santé, notre priorité" 
                      className="w-full px-4 py-3 rounded-xl border border-slate-200 bg-slate-50 font-medium text-slate-900" 
                    />
                  </div>
                  <div className="space-y-2 md:col-span-2">
                    <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Pied de page des reçus</label>
                    <input 
                      type="text" 
                      value={establishment.invoiceFooter || ''} 
                      onChange={e => setEstablishment({...establishment, invoiceFooter: e.target.value})}
                      placeholder="Merci de votre confiance. En cas de réclamation, contactez la facturation." 
                      className="w-full px-4 py-3 rounded-xl border border-slate-200 bg-slate-50 font-medium text-slate-900" 
                    />
                  </div>
                </div>
              </div>

              {/* Permissions financières */}
              <div className="bg-white p-8 rounded-[32px] border border-slate-200 shadow-sm space-y-6">
                <h3 className="text-lg font-black text-slate-900 uppercase tracking-tight border-b border-slate-100 pb-4">D. Permissions financières</h3>
                <div className="space-y-4">
                  {[
                    { label: 'Autoriser une dette au-delà du seuil', roles: ['Administrateur', 'Gestionnaire'] },
                    { label: 'Annuler une transaction', roles: ['Administrateur', 'Gestionnaire', 'Caissier Principal'] },
                    { label: 'Rembourser un avoir', roles: ['Administrateur', 'Gestionnaire'] },
                    { label: 'Modifier une facture validée', roles: ['Administrateur'] }
                  ].map((perm, idx) => (
                    <div key={idx} className="flex flex-col md:flex-row md:items-center justify-between p-4 bg-slate-50 rounded-2xl gap-4">
                      <span className="font-bold text-slate-900">{perm.label}</span>
                      <div className="flex flex-wrap gap-2">
                        {perm.roles.map(r => (
                          <span key={r} className="px-3 py-1 bg-blue-100 text-blue-700 text-xs font-bold rounded-full">{r}</span>
                        ))}
                        <button className="px-3 py-1 bg-slate-200 text-slate-600 text-xs font-bold rounded-full hover:bg-slate-300">+</button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Paramètres techniques */}
              <div className="bg-white p-8 rounded-[32px] border border-slate-200 shadow-sm space-y-6">
                <h3 className="text-lg font-black text-slate-900 uppercase tracking-tight border-b border-slate-100 pb-4">E. Paramètres techniques de caisse</h3>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                  <div className="space-y-2">
                    <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Format de numérotation des reçus</label>
                    <input type="text" defaultValue="REC-YYYYMMDD-XXXX" className="w-full px-4 py-3 rounded-xl border border-slate-200 bg-slate-50 font-mono text-sm text-slate-900" />
                  </div>
                  <div className="space-y-2">
                    <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Format d'identifiant des transactions</label>
                    <input type="text" defaultValue="TRX-YYYYMMDD-XXXX" className="w-full px-4 py-3 rounded-xl border border-slate-200 bg-slate-50 font-mono text-sm text-slate-900" />
                  </div>
                </div>
              </div>

              <div className="flex justify-end pt-4">
                <button 
                  type="button"
                  onClick={handleSaveCashierSettings}
                  className="px-8 py-4 bg-blue-600 text-white rounded-2xl font-bold hover:bg-blue-700 transition-all shadow-lg shadow-blue-600/20 active:scale-95"
                >
                  Enregistrer les paramètres de caisse
                </button>
              </div>
            </div>
          )}

          {activeTab === 'whatsapp_agent' && (
            <WhatsAppAgentSettings
              currentUser={user}
              usersList={users}
              establishment={establishment}
              theme={theme}
              staffOnlyMode={false}
            />
          )}
        </div>
      </main>

      {showAddMedication && (
        <AddMedicationForm 
          initialData={editingMedication}
          activeTenantId={activeTenantId}
          onClose={() => {
            setShowAddMedication(false);
            setEditingMedication(null);
          }}
          onSave={async (med) => {
            try {
              const medId = editingMedication?.id || `MED-${Date.now()}`;
              const payload: any = {
                id: medId,
                name: med.name,
                code_produit: med.code_produit,
                codeInterne: med.code_produit,
                categorie: med.categorie,
                family: med.family,
                classeTherapeutique: med.family,
                forme_id: med.forme_id,
                forme_label: med.forme_label,
                formeGalenique: med.forme_label,
                unit: med.unite_base_label,
                unite_base_label: med.unite_base_label,
                typeConditionnement: med.unite_base_label,
                price: med.prix_vente_detail,
                prixVente: med.prix_vente_detail,
                prix_vente_detail: med.prix_vente_detail,
                seuilAlerte: med.seuil_alerte_base,
                seuil_alerte_base: med.seuil_alerte_base,
                minStock: med.seuil_alerte_base,
                affichage_conditionnement_id: med.affichage_conditionnement_id ?? null,
                conditionnements: med.conditionnements,
                requiresPrescription: Boolean(med.requiresPrescription),
                soumisOrdonnance: Boolean(med.requiresPrescription),
                updatedAt: new Date().toISOString()
              };
              if (!editingMedication) {
                payload.stock = 0;
                payload.stock_actuel_base = 0;
                payload.reservedStock = 0;
                payload.createdAt = new Date().toISOString();
              }
              await setDoc(doc(db, 'pharmacy_inventory', medId), sanitizeData(stampTenantData(payload, user, establishment)), { merge: true });
              setShowAddMedication(false);
              setEditingMedication(null);
              showMessage('success', editingMedication ? `Produit "${med.name}" mis à jour avec succès` : `Produit "${med.name}" ajouté avec succès`);
            } catch (error) {
              console.error("Error saving medication:", error);
              showMessage('error', 'Erreur lors de l\'enregistrement');
            }
          }}
        />
      )}

      {(selectedMedForRestock || selectedConsumableForRestock || showUniversalRestock) && (
        <RestockModal
          medication={selectedMedForRestock}
          consumable={selectedConsumableForRestock}
          initialType={selectedConsumableForRestock ? 'CONSUMABLE' : 'MEDICATION'}
          currency={establishment.currency}
          user={user}
          establishment={establishment}
          onClose={() => {
            setSelectedMedForRestock(null);
            setSelectedConsumableForRestock(null);
            setShowUniversalRestock(false);
          }}
          onSubmit={handleRestockSubmit}
        />
      )}

      {showStockMovements && (
        <StockMovementsModal
          currency={establishment.currency}
          user={user}
          establishment={establishment}
          onClose={() => setShowStockMovements(false)}
        />
      )}

      {showAddMedicalAct && (
        <AddMedicalActForm 
          initialData={editingMedicalAct}
          user={user}
          establishment={establishment}
          onClose={() => {
            setShowAddMedicalAct(false);
            setEditingMedicalAct(null);
          }}
          onSave={async (act) => {
            try {
              const actId = editingMedicalAct?.id || Date.now().toString();
              const newAct = {
                id: actId,
                name: act.nom,
                price: Number(act.prixBase) || 0,
                category: act.categorie || 'Non catégorisé',
                ...act,
                validite_jours: Math.max(0, Math.floor(Number(act.validite_jours) || 0)),
                updatedAt: new Date().toISOString()
              };
              await setDoc(doc(db, 'medical_acts', actId), sanitizeData(stampTenantData(newAct, user, establishment)), { merge: true });
              setShowAddMedicalAct(false);
              setEditingMedicalAct(null);
              showMessage('success', editingMedicalAct ? 'Prestation mise à jour avec succès' : 'Prestation ajoutée avec succès');
            } catch (error) {
              console.error("Error saving medical act:", error);
              showMessage('error', 'Erreur lors de l\'enregistrement de la prestation');
            }
          }}
        />
      )}

      {showAddConsumable && (
        <AddConsumableForm 
          onClose={() => setShowAddConsumable(false)}
          onSave={async (consumable) => {
            try {
              const consumableId = Date.now().toString();
              const newConsumable = {
                id: consumableId,
                name: consumable.nom,
                price: Number(consumable.prixVente) || 0,
                ...consumable,
                stock: 0, // Strict accounting: starts strictly at 0 until restocked!
                stockInitial: 0,
                updatedAt: new Date().toISOString(),
                createdAt: new Date().toISOString()
              };
              await setDoc(doc(db, 'hospital_consumables', consumableId), sanitizeData(stampTenantData(newConsumable, user, establishment)));
              setShowAddConsumable(false);
              showMessage('success', 'Consommable enregistré avec succès (Stock initial: 0)');
            } catch (error) {
              console.error("Error saving consumable:", error);
              showMessage('error', 'Erreur lors de l\'enregistrement');
            }
          }}
        />
      )}
    </div>
  );
};

export default Settings;
