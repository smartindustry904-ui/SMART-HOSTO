import React, { useEffect, useMemo, useState } from 'react';
import {
  Handshake,
  Plus,
  Search,
  Building2,
  Users,
  TrendingUp,
  Percent,
  ArrowLeft,
  ChevronDown,
  ChevronRight,
  Download,
  FileText,
  Edit3,
  Trash2,
  CheckCircle2,
  XCircle,
  Loader2,
  X,
  Calendar,
  Phone,
  Mail,
  ShieldCheck,
  Filter,
} from 'lucide-react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
  Cell,
} from 'recharts';
import {
  collection,
  onSnapshot,
  addDoc,
  updateDoc,
  deleteDoc,
  doc,
  writeBatch,
  getDocs,
  query,
  where,
} from 'firebase/firestore';
import { db, sanitizeData } from '../src/firebase';
import { belongsToTenant, getActiveTenantId } from '../src/utils/tenant';
import { useSettings, useHospitalServices } from '../hooks/useSettings';
import MicroHeader from '../components/common/MicroHeader';
import {
  PARTENAIRE_MODULES,
  Partenaire,
  PartenaireAvantageRule,
  PartenaireCreanceRecord,
  PartenaireModeAvantage,
  PartenaireModuleCode,
  PartenaireStatut,
  PartenaireType,
} from '../src/types/partenaires';
import {
  isPartnerConventionValid,
  isPartnerExpired,
  normalizeToPartnerModuleCode,
} from '../src/utils/partenairesEngine';
import { generateExecutivePdf } from '../src/utils/executiveDocumentEngine';

interface PartenairesProps {
  user?: any;
  onBackToDashboard: () => void;
  theme: 'light' | 'dark';
  embedded?: boolean;
}

interface CatalogActOption {
  id: string;
  label: string;
  moduleCode: PartenaireModuleCode;
  price?: number;
}

const CHART_COLORS = ['#4f46e5', '#0ea5e9', '#10b981', '#f59e0b', '#ec4899', '#8b5cf6', '#14b8a6'];

const TYPE_BADGE: Record<PartenaireType, string> = {
  Assurance: 'bg-blue-500/15 text-blue-600 dark:text-sky-300 border-blue-500/25',
  Entreprise: 'bg-indigo-500/15 text-indigo-600 dark:text-indigo-300 border-indigo-500/25',
  ONG: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300 border-emerald-500/25',
  Mutuelle: 'bg-teal-500/15 text-teal-600 dark:text-teal-300 border-teal-500/25',
  Autre: 'bg-slate-500/15 text-slate-600 dark:text-slate-300 border-slate-500/25',
};

const fmtCFA = (v: number) => `${Math.round(v || 0).toLocaleString('fr-FR')} FCFA`;

const Partenaires: React.FC<PartenairesProps> = ({ user, onBackToDashboard, theme, embedded = false }) => {
  const isDark = theme === 'dark';
  const { establishment } = useSettings();
  const { services: hospitalServices } = useHospitalServices();
  const tenantId = useMemo(() => getActiveTenantId(user, establishment), [user, establishment]);

  // Core Firestore data
  const [partners, setPartners] = useState<Partenaire[]>([]);
  const [rules, setRules] = useState<PartenaireAvantageRule[]>([]);
  const [patients, setPatients] = useState<any[]>([]);
  const [visites, setVisites] = useState<any[]>([]);
  const [paymentRequests, setPaymentRequests] = useState<any[]>([]);
  const [creances, setCreances] = useState<PartenaireCreanceRecord[]>([]);
  const [pharmacyInventory, setPharmacyInventory] = useState<any[]>([]);
  const [rooms, setRooms] = useState<any[]>([]);

  // List view filters
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'ACTIF' | 'INACTIF' | 'EXPIRE'>('ALL');
  const [selectedPartnerId, setSelectedPartnerId] = useState<string | null>(null);

  // Detail view filters
  const [detailModuleFilter, setDetailModuleFilter] = useState<string>('ALL');
  const [detailDateFrom, setDetailDateFrom] = useState<string>('');
  const [detailDateTo, setDetailDateTo] = useState<string>('');

  // Modal state (2-step partner + rule configurator)
  const [showModal, setShowModal] = useState(false);
  const [modalStep, setModalStep] = useState<1 | 2>(1);
  const [editingPartner, setEditingPartner] = useState<Partenaire | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [toast, setToast] = useState<{ type: 'success' | 'error'; msg: string } | null>(null);

  // Form Step 1
  const todayIso = new Date().toISOString().split('T')[0];
  const nextYearIso = new Date(Date.now() + 365 * 86400000).toISOString().split('T')[0];
  const [formNom, setFormNom] = useState('');
  const [formCode, setFormCode] = useState('');
  const [formType, setFormType] = useState<PartenaireType>('Assurance');
  const [formContact, setFormContact] = useState('');
  const [formPhone, setFormPhone] = useState('');
  const [formEmail, setFormEmail] = useState('');
  const [formDateDebut, setFormDateDebut] = useState(todayIso);
  const [formDateFin, setFormDateFin] = useState(nextYearIso);
  const [formStatut, setFormStatut] = useState<PartenaireStatut>('ACTIF');
  const [formMode, setFormMode] = useState<PartenaireModeAvantage>('PRISE_EN_CHARGE');

  // Form Step 2 (Advantage Rules Matrix)
  const [formUseGranular, setFormUseGranular] = useState(false);
  const [formGlobalRate, setFormGlobalRate] = useState<number>(20);
  const [formModuleRates, setFormModuleRates] = useState<Record<PartenaireModuleCode, string>>({
    CONSULTATION: '',
    SOINS_INFIRMIERS: '',
    LABORATOIRE: '',
    PHARMACIE: '',
    HOSPITALISATION: '',
    MATERNITE: '',
    URGENCES: '',
  });
  const [formActOverrides, setFormActOverrides] = useState<
    { module_code: PartenaireModuleCode; acte_id: string; acte_label: string; pourcentage_avantage: number }[]
  >([]);
  const [expandedModule, setExpandedModule] = useState<PartenaireModuleCode | null>('CONSULTATION');
  const [newActChoice, setNewActChoice] = useState<string>('');
  const [newActCustomLabel, setNewActCustomLabel] = useState<string>('');
  const [newActPct, setNewActPct] = useState<number>(0);

  const notify = (msg: string, type: 'success' | 'error' = 'success') => {
    setToast({ msg, type });
    window.setTimeout(() => setToast(null), 3500);
  };

  // Real-time Firestore listeners scoped by tenantId
  useEffect(() => {
    const unsubs = [
      onSnapshot(collection(db, 'partenaires'), (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as any) } as Partenaire))
          .filter((p) => belongsToTenant(p, tenantId))
          .sort((a, b) => (a.nom || '').localeCompare(b.nom || '', 'fr'));
        setPartners(list);
      }),
      onSnapshot(collection(db, 'partenaire_avantages'), (snap) => {
        setRules(
          snap.docs
            .map((d) => ({ id: d.id, ...(d.data() as any) } as PartenaireAvantageRule))
            .filter((r) => belongsToTenant(r, tenantId))
        );
      }),
      onSnapshot(collection(db, 'patients'), (snap) => {
        setPatients(
          snap.docs
            .map((d) => ({ id: d.id, ...(d.data() as any) }))
            .filter((p) => belongsToTenant(p, tenantId))
        );
      }),
      onSnapshot(collection(db, 'visites'), (snap) => {
        setVisites(
          snap.docs
            .map((d) => ({ id: d.id, ...(d.data() as any) }))
            .filter((v) => belongsToTenant(v, tenantId))
        );
      }),
      onSnapshot(collection(db, 'payment_requests'), (snap) => {
        setPaymentRequests(
          snap.docs
            .map((d) => ({ id: d.id, ...(d.data() as any) }))
            .filter((r) => belongsToTenant(r, tenantId))
        );
      }),
      onSnapshot(collection(db, 'partenaire_creances'), (snap) => {
        setCreances(
          snap.docs
            .map((d) => ({ id: d.id, ...(d.data() as any) } as PartenaireCreanceRecord))
            .filter((c) => belongsToTenant(c, tenantId))
        );
      }),
      onSnapshot(collection(db, 'pharmacy_inventory'), (snap) => {
        setPharmacyInventory(
          snap.docs
            .map((d) => ({ id: d.id, ...(d.data() as any) }))
            .filter((m) => belongsToTenant(m, tenantId))
        );
      }),
      onSnapshot(collection(db, 'rooms'), (snap) => {
        setRooms(
          snap.docs
            .map((d) => ({ id: d.id, ...(d.data() as any) }))
            .filter((r) => belongsToTenant(r, tenantId))
        );
      }),
    ];
    return () => unsubs.forEach((u) => u());
  }, [tenantId]);

  // Registered hospital acts/products/room tiers grouped by module for Step 2 act-level overrides
  const catalogActsByModule = useMemo(() => {
    const map: Record<PartenaireModuleCode, CatalogActOption[]> = {
      CONSULTATION: [],
      SOINS_INFIRMIERS: [],
      LABORATOIRE: [],
      PHARMACIE: [],
      HOSPITALISATION: [],
      MATERNITE: [],
      URGENCES: [],
    };
    const seen = new Set<string>();

    (hospitalServices || []).forEach((srv: any) => {
      const mod = normalizeToPartnerModuleCode(srv.name || srv.category || srv.id);
      const acts = Array.isArray(srv.acts) ? srv.acts : Array.isArray(srv.prestations) ? srv.prestations : [];
      acts.forEach((a: any, idx: number) => {
        const label = String(a.name || a.label || a.title || '').trim();
        if (!label) return;
        const id = String(a.id || `${srv.id}-act-${idx}`);
        const key = `${mod}::${label.toLowerCase()}`;
        if (seen.has(key)) return;
        seen.add(key);
        map[mod].push({ id, label, moduleCode: mod, price: Number(a.price ?? a.fee ?? a.tarif ?? 0) });
      });
      if (srv.name && !seen.has(`${mod}::${String(srv.name).toLowerCase()}`)) {
        seen.add(`${mod}::${String(srv.name).toLowerCase()}`);
        map[mod].push({ id: String(srv.id), label: String(srv.name), moduleCode: mod, price: Number(srv.baseFee ?? srv.fee ?? 0) });
      }
    });

    pharmacyInventory.slice(0, 80).forEach((m: any) => {
      const label = String(m.name || m.nom || '').trim();
      if (!label) return;
      const key = `PHARMACIE::${label.toLowerCase()}`;
      if (seen.has(key)) return;
      seen.add(key);
      map.PHARMACIE.push({ id: String(m.id), label, moduleCode: 'PHARMACIE', price: Number(m.price ?? m.unitPrice ?? 0) });
    });

    rooms.forEach((r: any) => {
      const label = String(r.type || r.standard || r.name || 'Chambre Standard').trim();
      const key = `HOSPITALISATION::${label.toLowerCase()}`;
      if (seen.has(key)) return;
      seen.add(key);
      map.HOSPITALISATION.push({ id: String(r.id), label, moduleCode: 'HOSPITALISATION', price: Number(r.dailyRate ?? r.price ?? 0) });
    });

    return map;
  }, [hospitalServices, pharmacyInventory, rooms]);

  // Compute per-partner live metrics
  const partnerMetricsMap = useMemo(() => {
    const map: Record<
      string,
      {
        affiliatedPatients: number;
        totalVisits: number;
        grossVolume: number;
        totalAdvantage: number;
        netPaid: number;
        ruleSummary: string;
        entries: {
          id: string;
          date: string;
          patientName: string;
          patientId: string;
          matricule: string;
          moduleCode: PartenaireModuleCode;
          serviceLabel: string;
          grossAmount: number;
          ratePct: number;
          advantageAmount: number;
          netAmount: number;
          status: string;
        }[];
      }
    > = {};

    partners.forEach((p) => {
      const pRules = rules.filter((r) => r.partenaire_id === p.id);
      const modCount = pRules.filter((r) => r.niveau === 'MODULE').length;
      const actCount = pRules.filter((r) => r.niveau === 'ACTE').length;
      const ruleSummary = !p.use_granular_rules
        ? `${p.global_rate_pct || 0}% Global (Tous modules)`
        : `${p.global_rate_pct || 0}% Défaut • ${modCount} module(s) • ${actCount} acte(s)`;

      const affiliatedSet = new Set<string>();
      patients.forEach((pt) => {
        if (pt.partenaire_id === p.id) affiliatedSet.add(String(pt.id || pt.patientId));
      });

      const partnerVisites = visites.filter((v) => v.partenaire_id === p.id);
      partnerVisites.forEach((v) => {
        if (v.patientId) affiliatedSet.add(String(v.patientId));
      });

      const partnerReqs = paymentRequests.filter((r) => r.partenaire_id === p.id);
      const entries = partnerReqs.map((r) => {
        const gross = Number(r.prix_unitaire_initial ?? r.montant_brut ?? r.totalAmount ?? r.amount ?? 0);
        const adv = Number(r.montant_avantage ?? 0);
        const net = Number(r.net_a_payer_patient ?? Math.max(0, gross - adv));
        const rate = Number(r.taux_avantage_applique ?? (gross > 0 ? Math.round((adv / gross) * 100) : 0));
        if (r.patientId) affiliatedSet.add(String(r.patientId));
        return {
          id: String(r.id),
          date: String(r.createdAt || r.date || '').split('T')[0] || todayIso,
          patientName: String(r.patientName || 'Patient'),
          patientId: String(r.patientId || '—'),
          matricule: String(r.partenaire_matricule || '—'),
          moduleCode: normalizeToPartnerModuleCode(r.partenaire_module_code || r.sourceModule || r.requestingService || r.type),
          serviceLabel: String(r.serviceName || r.requestingService || r.type || 'Prestation'),
          grossAmount: gross,
          ratePct: rate,
          advantageAmount: adv,
          netAmount: net,
          status: String(r.status || 'PENDING'),
        };
      });

      // Include creances that may not have a matching payment_request entry
      const seenReqIds = new Set(entries.map((e) => e.id));
      creances
        .filter((c) => c.partenaire_id === p.id && (!c.payment_request_id || !seenReqIds.has(c.payment_request_id)))
        .forEach((c) => {
          affiliatedSet.add(String(c.patient_id));
          entries.push({
            id: c.id,
            date: String(c.createdAt || '').split('T')[0] || todayIso,
            patientName: c.patient_name,
            patientId: c.patient_id,
            matricule: c.partenaire_matricule || '—',
            moduleCode: c.module_code,
            serviceLabel: c.service_label,
            grossAmount: c.montant_brut,
            ratePct: c.taux_avantage,
            advantageAmount: c.montant_partenaire,
            netAmount: c.net_patient,
            status: c.statut,
          });
        });

      entries.sort((a, b) => b.date.localeCompare(a.date));

      const grossVolume = entries.reduce((s, e) => s + e.grossAmount, 0);
      const totalAdvantage = entries.reduce((s, e) => s + e.advantageAmount, 0);
      const netPaid = entries.reduce((s, e) => s + e.netAmount, 0);

      map[p.id] = {
        affiliatedPatients: affiliatedSet.size,
        totalVisits: Math.max(partnerVisites.length, entries.length),
        grossVolume,
        totalAdvantage,
        netPaid,
        ruleSummary,
        entries,
      };
    });

    return map;
  }, [partners, rules, patients, visites, paymentRequests, creances, todayIso]);

  const filteredPartners = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return partners.filter((p) => {
      if (q) {
        const match =
          (p.nom || '').toLowerCase().includes(q) ||
          (p.code_partenaire || '').toLowerCase().includes(q) ||
          (p.type_partenaire || '').toLowerCase().includes(q) ||
          (p.contact_nom || '').toLowerCase().includes(q);
        if (!match) return false;
      }
      const expired = isPartnerExpired(p);
      if (statusFilter === 'ACTIF') return p.statut === 'ACTIF' && !expired;
      if (statusFilter === 'INACTIF') return p.statut === 'INACTIF';
      if (statusFilter === 'EXPIRE') return expired;
      return true;
    });
  }, [partners, searchQuery, statusFilter]);

  const selectedPartner = useMemo(
    () => partners.find((p) => p.id === selectedPartnerId) || null,
    [partners, selectedPartnerId]
  );

  const openCreateModal = () => {
    setEditingPartner(null);
    setModalStep(1);
    setFormNom('');
    setFormCode(`PRT-${Math.floor(1000 + Math.random() * 9000)}`);
    setFormType('Assurance');
    setFormContact('');
    setFormPhone('');
    setFormEmail('');
    setFormDateDebut(todayIso);
    setFormDateFin(nextYearIso);
    setFormStatut('ACTIF');
    setFormMode('PRISE_EN_CHARGE');
    setFormUseGranular(false);
    setFormGlobalRate(20);
    setFormModuleRates({
      CONSULTATION: '',
      SOINS_INFIRMIERS: '',
      LABORATOIRE: '',
      PHARMACIE: '',
      HOSPITALISATION: '',
      MATERNITE: '',
      URGENCES: '',
    });
    setFormActOverrides([]);
    setExpandedModule('CONSULTATION');
    setShowModal(true);
  };

  const openEditModal = (p: Partenaire, initialStep: 1 | 2 = 1) => {
    setEditingPartner(p);
    setModalStep(initialStep);
    setFormNom(p.nom || '');
    setFormCode(p.code_partenaire || '');
    setFormType(p.type_partenaire || 'Assurance');
    setFormContact(p.contact_nom || '');
    setFormPhone(p.telephone || '');
    setFormEmail(p.email || '');
    setFormDateDebut(p.date_debut_convention || todayIso);
    setFormDateFin(p.date_fin_convention || nextYearIso);
    setFormStatut(p.statut || 'ACTIF');
    setFormMode(p.mode_avantage || 'PRISE_EN_CHARGE');
    setFormUseGranular(Boolean(p.use_granular_rules));
    setFormGlobalRate(Number(p.global_rate_pct ?? 0));

    const pRules = rules.filter((r) => r.partenaire_id === p.id);
    const modRates: Record<PartenaireModuleCode, string> = {
      CONSULTATION: '',
      SOINS_INFIRMIERS: '',
      LABORATOIRE: '',
      PHARMACIE: '',
      HOSPITALISATION: '',
      MATERNITE: '',
      URGENCES: '',
    };
    pRules
      .filter((r) => r.niveau === 'MODULE' && r.module_code)
      .forEach((r) => {
        modRates[r.module_code!] = String(r.pourcentage_avantage);
      });
    setFormModuleRates(modRates);
    setFormActOverrides(
      pRules
        .filter((r) => r.niveau === 'ACTE' && r.module_code)
        .map((r) => ({
          module_code: r.module_code!,
          acte_id: r.acte_id || '',
          acte_label: r.acte_label || r.acte_id || 'Acte',
          pourcentage_avantage: Number(r.pourcentage_avantage ?? 0),
        }))
    );
    setExpandedModule('CONSULTATION');
    setShowModal(true);
  };

  const handleSavePartner = async () => {
    if (isSaving) return;
    if (!formNom.trim()) {
      notify('Veuillez saisir le nom du partenaire.', 'error');
      setModalStep(1);
      return;
    }
    setIsSaving(true);
    try {
      const now = new Date().toISOString();
      const clampedGlobal = Math.max(0, Math.min(100, Number(formGlobalRate) || 0));
      const partnerPayload = sanitizeData({
        hospital_id: tenantId,
        clinicId: tenantId,
        nom: formNom.trim(),
        code_partenaire: (formCode.trim() || `PRT-${Date.now().toString().slice(-4)}`).toUpperCase(),
        type_partenaire: formType,
        contact_nom: formContact.trim(),
        telephone: formPhone.trim(),
        email: formEmail.trim(),
        date_debut_convention: formDateDebut,
        date_fin_convention: formDateFin,
        statut: formStatut,
        mode_avantage: formMode,
        global_rate_pct: clampedGlobal,
        use_granular_rules: formUseGranular,
        updatedAt: now,
        ...(editingPartner ? {} : { createdAt: now }),
      });

      let partnerId = editingPartner?.id || '';
      if (editingPartner) {
        await updateDoc(doc(db, 'partenaires', editingPartner.id), partnerPayload);
      } else {
        const ref = await addDoc(collection(db, 'partenaires'), partnerPayload);
        partnerId = ref.id;
      }

      // Atomically replace partenaire_avantages rules for this partner
      const existingSnap = await getDocs(
        query(collection(db, 'partenaire_avantages'), where('partenaire_id', '==', partnerId))
      );
      const batch = writeBatch(db);
      existingSnap.docs.forEach((d) => batch.delete(d.ref));

      // 1. Global rule
      const globalRef = doc(collection(db, 'partenaire_avantages'));
      batch.set(
        globalRef,
        sanitizeData({
          hospital_id: tenantId,
          clinicId: tenantId,
          partenaire_id: partnerId,
          niveau: 'GLOBAL',
          pourcentage_avantage: clampedGlobal,
          createdAt: now,
          updatedAt: now,
        })
      );

      // 2. Module & Act rules if granular enabled
      if (formUseGranular) {
        PARTENAIRE_MODULES.forEach((m) => {
          const rawVal = formModuleRates[m.code];
          if (rawVal !== '' && rawVal !== undefined) {
            const pct = Math.max(0, Math.min(100, Number(rawVal) || 0));
            const modRef = doc(collection(db, 'partenaire_avantages'));
            batch.set(
              modRef,
              sanitizeData({
                hospital_id: tenantId,
                clinicId: tenantId,
                partenaire_id: partnerId,
                niveau: 'MODULE',
                module_code: m.code,
                pourcentage_avantage: pct,
                createdAt: now,
                updatedAt: now,
              })
            );
          }
        });

        formActOverrides.forEach((ov) => {
          const actRef = doc(collection(db, 'partenaire_avantages'));
          batch.set(
            actRef,
            sanitizeData({
              hospital_id: tenantId,
              clinicId: tenantId,
              partenaire_id: partnerId,
              niveau: 'ACTE',
              module_code: ov.module_code,
              acte_id: ov.acte_id || ov.acte_label,
              acte_label: ov.acte_label,
              pourcentage_avantage: Math.max(0, Math.min(100, Number(ov.pourcentage_avantage) || 0)),
              createdAt: now,
              updatedAt: now,
            })
          );
        });
      }

      await batch.commit();
      setShowModal(false);
      notify(editingPartner ? 'Partenaire et règles mis à jour.' : 'Nouveau partenaire créé avec succès.');
    } catch (err) {
      console.error('Save partner error:', err);
      notify("Erreur lors de l'enregistrement du partenaire.", 'error');
    } finally {
      setIsSaving(false);
    }
  };

  const handleToggleStatus = async (p: Partenaire) => {
    try {
      const next: PartenaireStatut = p.statut === 'ACTIF' ? 'INACTIF' : 'ACTIF';
      await updateDoc(doc(db, 'partenaires', p.id), { statut: next, updatedAt: new Date().toISOString() });
      notify(`${p.nom} passé en ${next}.`);
    } catch {
      notify('Impossible de modifier le statut.', 'error');
    }
  };

  const handleDeletePartner = async (p: Partenaire) => {
    if (!window.confirm(`Supprimer le partenaire « ${p.nom} » et ses règles d'avantages ?`)) return;
    try {
      await deleteDoc(doc(db, 'partenaires', p.id));
      const rSnap = await getDocs(
        query(collection(db, 'partenaire_avantages'), where('partenaire_id', '==', p.id))
      );
      const batch = writeBatch(db);
      rSnap.docs.forEach((d) => batch.delete(d.ref));
      await batch.commit();
      if (selectedPartnerId === p.id) setSelectedPartnerId(null);
      notify('Partenaire supprimé.');
    } catch {
      notify('Erreur lors de la suppression.', 'error');
    }
  };

  const addActOverride = (modCode: PartenaireModuleCode) => {
    const opts = catalogActsByModule[modCode] || [];
    const chosen = opts.find((o) => o.id === newActChoice);
    const label = chosen ? chosen.label : newActCustomLabel.trim();
    const id = chosen ? chosen.id : label;
    if (!label) return;
    setFormActOverrides((prev) => [
      ...prev.filter((x) => !(x.module_code === modCode && x.acte_label.toLowerCase() === label.toLowerCase())),
      {
        module_code: modCode,
        acte_id: id,
        acte_label: label,
        pourcentage_avantage: Math.max(0, Math.min(100, Number(newActPct) || 0)),
      },
    ]);
    setNewActChoice('');
    setNewActCustomLabel('');
    setNewActPct(0);
  };

  // Detail View computations
  const detailData = useMemo(() => {
    if (!selectedPartner) return null;
    const base = partnerMetricsMap[selectedPartner.id] || {
      affiliatedPatients: 0,
      totalVisits: 0,
      grossVolume: 0,
      totalAdvantage: 0,
      netPaid: 0,
      ruleSummary: '',
      entries: [],
    };
    const filteredEntries = base.entries.filter((e) => {
      if (detailModuleFilter !== 'ALL' && e.moduleCode !== detailModuleFilter) return false;
      if (detailDateFrom && e.date < detailDateFrom) return false;
      if (detailDateTo && e.date > detailDateTo) return false;
      return true;
    });

    const modVolumeMap: Record<string, { name: string; count: number; gross: number; advantage: number }> = {};
    const actCountMap: Record<string, { label: string; count: number; gross: number }> = {};
    filteredEntries.forEach((e) => {
      const mLabel = PARTENAIRE_MODULES.find((m) => m.code === e.moduleCode)?.shortLabel || e.moduleCode;
      if (!modVolumeMap[e.moduleCode]) {
        modVolumeMap[e.moduleCode] = { name: mLabel, count: 0, gross: 0, advantage: 0 };
      }
      modVolumeMap[e.moduleCode].count += 1;
      modVolumeMap[e.moduleCode].gross += e.grossAmount;
      modVolumeMap[e.moduleCode].advantage += e.advantageAmount;

      if (!actCountMap[e.serviceLabel]) {
        actCountMap[e.serviceLabel] = { label: e.serviceLabel, count: 0, gross: 0 };
      }
      actCountMap[e.serviceLabel].count += 1;
      actCountMap[e.serviceLabel].gross += e.grossAmount;
    });

    const moduleChart = Object.values(modVolumeMap).sort((a, b) => b.gross - a.gross);
    const topActs = Object.values(actCountMap)
      .sort((a, b) => b.count - a.count || b.gross - a.gross)
      .slice(0, 6);

    const partnerRules = rules.filter((r) => r.partenaire_id === selectedPartner.id);
    return { base, filteredEntries, moduleChart, topActs, partnerRules };
  }, [selectedPartner, partnerMetricsMap, detailModuleFilter, detailDateFrom, detailDateTo, rules]);

  const handleExportPartnerCsv = () => {
    if (!selectedPartner || !detailData) return;
    const headers = ['Date', 'Patient', 'ID Patient', 'Matricule', 'Module', 'Service / Acte', 'Montant Brut', 'Taux (%)', 'Avantage / PEC', 'Net Patient', 'Statut'];
    const rows = detailData.filteredEntries.map((e) => [
      e.date,
      `"${e.patientName.replace(/"/g, '""')}"`,
      e.patientId,
      e.matricule,
      e.moduleCode,
      `"${e.serviceLabel.replace(/"/g, '""')}"`,
      e.grossAmount,
      e.ratePct,
      e.advantageAmount,
      e.netAmount,
      e.status,
    ]);
    const csv = '\uFEFF' + [headers.join(';'), ...rows.map((r) => r.join(';'))].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Partenaire_${selectedPartner.code_partenaire || selectedPartner.nom}_${todayIso}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleExportPartnerPdf = () => {
    if (!selectedPartner || !detailData) return;
    const md = `## Synthèse Partenariat — ${selectedPartner.nom} (${selectedPartner.code_partenaire})
- **Type :** ${selectedPartner.type_partenaire} • **Mode :** ${selectedPartner.mode_avantage === 'PRISE_EN_CHARGE' ? 'Prise en charge (Tiers-payant)' : 'Remise directe'}
- **Validité convention :** ${selectedPartner.date_debut_convention || '—'} au ${selectedPartner.date_fin_convention || '—'}
- **Règles actives :** ${detailData.base.ruleSummary}

## Bénéficiaires & Consommations
Liste consolidée des passages enregistrés sous cette convention (${detailData.filteredEntries.length} ligne(s)).`;

    generateExecutivePdf({
      title: `Rapport Partenaire — ${selectedPartner.nom}`,
      subtitle: `${establishment?.name || 'SmartHosto'} • Convention ${selectedPartner.code_partenaire}`,
      hospitalName: establishment?.name || 'SmartHosto',
      markdownContent: md,
      kpis: [
        { label: 'Patients Affiliés', value: String(detailData.base.affiliatedPatients), accent: 'blue' },
        { label: 'Passages Totaux', value: String(detailData.base.totalVisits), accent: 'indigo' },
        { label: 'Volume Brut', value: fmtCFA(detailData.base.grossVolume), accent: 'emerald' },
        { label: 'Total Avantages / PEC', value: fmtCFA(detailData.base.totalAdvantage), accent: 'amber' },
      ],
      table: {
        title: 'Détail des Bénéficiaires & Passages',
        columns: [
          { key: 'date', label: 'Date' },
          { key: 'patientName', label: 'Patient' },
          { key: 'matricule', label: 'Matricule' },
          { key: 'serviceLabel', label: 'Service / Acte' },
          { key: 'grossAmount', label: 'Brut (FCFA)' },
          { key: 'ratePct', label: 'Taux %' },
          { key: 'advantageAmount', label: 'Avantage' },
          { key: 'netAmount', label: 'Net Patient' },
        ],
        rows: detailData.filteredEntries,
      },
    });
  };

  return (
    <div className={`${embedded ? 'w-full flex flex-col space-y-3' : 'h-screen md:h-[calc(100vh-8px)] flex flex-col overflow-hidden p-3 sm:p-5'} font-sans ${isDark ? 'bg-transparent text-zinc-100' : 'bg-transparent text-slate-900'}`}>
      {toast && (
        <div
          className={`fixed top-5 right-5 z-[200] px-4 py-2.5 rounded-xl shadow-xl text-xs font-bold flex items-center gap-2 ${
            toast.type === 'success' ? 'bg-emerald-600 text-white' : 'bg-rose-600 text-white'
          }`}
        >
          {toast.type === 'success' ? <CheckCircle2 size={15} /> : <XCircle size={15} />}
          <span>{toast.msg}</span>
        </div>
      )}

      {/* Header: Compact inline bar when embedded in Paramètres, full MicroHeader when standalone */}
      {embedded ? (
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-200/80 dark:border-white/10">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-indigo-600 text-white flex items-center justify-center shrink-0">
              <Handshake size={18} />
            </div>
            <div>
              <h2 className="text-base font-black tracking-tight">
                {selectedPartner ? `Partenaire : ${selectedPartner.nom}` : 'Partenaires & Conventions'}
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-zinc-400">
                Assurances, entreprises, ONG, règles d&apos;avantages (%) & statistiques
              </p>
            </div>
          </div>
          {selectedPartner ? (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setSelectedPartnerId(null)}
                data-guide-title="Retour à la Liste des Partenaires"
                data-guide-desc="Revient à la vue globale de tous les partenaires et conventions de l'établissement."
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold border cursor-pointer ${
                  isDark ? 'bg-slate-800 border-slate-700 text-slate-200 hover:bg-slate-700' : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                }`}
              >
                <ArrowLeft size={13} />
                <span>Retour aux partenaires</span>
              </button>
              <button
                type="button"
                onClick={() => openEditModal(selectedPartner, 2)}
                data-guide-title="Modifier les Règles d'Avantages"
                data-guide-desc="Ouvre directement la matrice des pourcentages par module et par acte pour ce partenaire."
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold cursor-pointer"
              >
                <Percent size={13} />
                <span>Modifier les règles</span>
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={openCreateModal}
              data-guide-title="Nouveau Partenaire / Convention"
              data-guide-desc="Crée une nouvelle convention (Assurance, Entreprise, ONG, Mutuelle) avec ses règles de réduction ou prise en charge (%)."
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold shadow-xs cursor-pointer"
            >
              <Plus size={14} />
              <span>Nouveau Partenaire</span>
            </button>
          )}
        </div>
      ) : (
      <MicroHeader
        icon={Handshake}
        breadcrumbs={
          selectedPartner
            ? [
                { label: 'Partenaires', onClick: () => setSelectedPartnerId(null) },
                { label: selectedPartner.nom, active: true },
              ]
            : [{ label: 'Partenaires & Conventions', active: true }]
        }
        onHomeClick={onBackToDashboard}
        onBackClick={selectedPartner ? () => setSelectedPartnerId(null) : undefined}
        user={{ name: user?.name || 'Admin' }}
        theme={theme}
        actions={
          selectedPartner ? (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setSelectedPartnerId(null)}
                data-guide-title="Retour à la Liste des Partenaires"
                data-guide-desc="Revient à la vue globale de tous les partenaires et conventions de l'établissement."
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold border cursor-pointer ${
                  isDark ? 'bg-slate-800 border-slate-700 text-slate-200 hover:bg-slate-700' : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                }`}
              >
                <ArrowLeft size={13} />
                <span>Retour aux partenaires</span>
              </button>
              <button
                type="button"
                onClick={() => openEditModal(selectedPartner, 2)}
                data-guide-title="Modifier les Règles d'Avantages"
                data-guide-desc="Ouvre directement la matrice des pourcentages par module et par acte pour ce partenaire."
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold cursor-pointer"
              >
                <Percent size={13} />
                <span>Modifier les règles</span>
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={openCreateModal}
              data-guide-title="Nouveau Partenaire / Convention"
              data-guide-desc="Crée une nouvelle convention (Assurance, Entreprise, ONG, Mutuelle) avec ses règles de réduction ou prise en charge (%)."
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold shadow-xs cursor-pointer"
            >
              <Plus size={14} />
              <span>Nouveau Partenaire</span>
            </button>
          )
        }
      />
      )}

      {/* MAIN BODY */}
      <main className={`${embedded ? 'space-y-4' : 'flex-1 min-h-0 overflow-y-auto custom-scrollbar pt-3 space-y-4'}`}>
        {!selectedPartner ? (
          <>
            {/* Compact Filter Bar */}
            <div
              className={`p-3 rounded-2xl border flex flex-wrap items-center justify-between gap-3 ${
                isDark ? 'bg-[#242426] border-white/[0.1]' : 'bg-white border-slate-200/90 shadow-2xs'
              }`}
            >
              <div className="relative flex-1 min-w-[220px]">
                <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  data-guide-title="Rechercher un Partenaire"
                  data-guide-desc="Filtre les partenaires par nom, code convention, type (Assurance, ONG, Entreprise) ou contact."
                  placeholder="Rechercher un partenaire, code, type ou contact..."
                  className={`w-full pl-9 pr-3 py-2 rounded-xl text-xs font-semibold border outline-none ${
                    isDark
                      ? 'bg-[#1c1c1e] border-white/10 text-white focus:border-indigo-400'
                      : 'bg-slate-50 border-slate-200 text-slate-800 focus:border-indigo-500 focus:bg-white'
                  }`}
                />
              </div>

              <div
                data-guide-title="Filtres Statut Convention"
                data-guide-desc="Affiche tous les partenaires, ou uniquement les conventions Actives, Inactives ou Expirées."
                className="flex items-center gap-1.5"
              >
                {([
                  { id: 'ALL', label: `Tous (${partners.length})` },
                  { id: 'ACTIF', label: `Actifs (${partners.filter((p) => p.statut === 'ACTIF' && !isPartnerExpired(p)).length})` },
                  { id: 'INACTIF', label: `Inactifs (${partners.filter((p) => p.statut === 'INACTIF').length})` },
                  { id: 'EXPIRE', label: `Expirés (${partners.filter((p) => isPartnerExpired(p)).length})` },
                ] as const).map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setStatusFilter(f.id)}
                    className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer border ${
                      statusFilter === f.id
                        ? 'bg-indigo-600 text-white border-indigo-600'
                        : isDark
                        ? 'bg-white/[0.04] border-white/10 text-zinc-300 hover:bg-white/[0.08]'
                        : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Compact 1-Row-Per-Partner Table */}
            <div
              data-guide-title="Annuaire des Partenaires & Conventions"
              data-guide-desc="Vue synthétique des partenaires : type, règles d'avantages, patients affiliés, volume généré, statut actif/inactif et accès aux statistiques détaillées."
              className={`rounded-2xl border overflow-hidden ${
                isDark ? 'bg-[#242426] border-white/[0.1]' : 'bg-white border-slate-200/90 shadow-2xs'
              }`}
            >
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className={isDark ? 'bg-[#1c1c1e] text-zinc-400 border-b border-white/10' : 'bg-slate-50 text-slate-500 border-b border-slate-200'}>
                    <tr>
                      <th className="px-4 py-3 font-extrabold uppercase text-[10px] tracking-wider">Partenaire</th>
                      <th className="px-4 py-3 font-extrabold uppercase text-[10px] tracking-wider">Type & Mode</th>
                      <th className="px-4 py-3 font-extrabold uppercase text-[10px] tracking-wider">Règles d&apos;Avantages</th>
                      <th className="px-4 py-3 font-extrabold uppercase text-[10px] tracking-wider text-right">Patients Affiliés</th>
                      <th className="px-4 py-3 font-extrabold uppercase text-[10px] tracking-wider text-right">Volume Généré</th>
                      <th className="px-4 py-3 font-extrabold uppercase text-[10px] tracking-wider text-center">Statut</th>
                      <th className="px-4 py-3 font-extrabold uppercase text-[10px] tracking-wider text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className={`divide-y ${isDark ? 'divide-white/[0.06]' : 'divide-slate-100'}`}>
                    {filteredPartners.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="px-6 py-14 text-center">
                          <Handshake size={32} className="mx-auto text-slate-300 dark:text-zinc-600 mb-2" />
                          <p className="text-sm font-bold text-slate-500 dark:text-zinc-400">
                            Aucun partenaire trouvé
                          </p>
                          <p className="text-xs text-slate-400 mt-0.5">
                            Cliquez sur « Nouveau Partenaire » pour enregistrer une assurance, entreprise, mutuelle ou ONG.
                          </p>
                        </td>
                      </tr>
                    ) : (
                      filteredPartners.map((p) => {
                        const m = partnerMetricsMap[p.id];
                        const expired = isPartnerExpired(p);
                        return (
                          <tr
                            key={p.id}
                            className={`transition-colors ${isDark ? 'hover:bg-white/[0.03]' : 'hover:bg-slate-50/80'}`}
                          >
                            <td className="px-4 py-3">
                              <button
                                type="button"
                                onClick={() => setSelectedPartnerId(p.id)}
                                className="text-left group cursor-pointer"
                              >
                                <p className="font-extrabold text-sm group-hover:text-indigo-500 transition-colors">
                                  {p.nom}
                                </p>
                                <p className="text-[11px] font-mono text-slate-400">
                                  {p.code_partenaire} {p.date_fin_convention ? `• Fin ${p.date_fin_convention}` : ''}
                                </p>
                              </button>
                            </td>
                            <td className="px-4 py-3">
                              <div className="flex flex-col items-start gap-1">
                                <span className={`px-2 py-0.5 rounded-md text-[10px] font-extrabold border ${TYPE_BADGE[p.type_partenaire] || TYPE_BADGE.Autre}`}>
                                  {p.type_partenaire}
                                </span>
                                <span className="text-[10px] font-semibold text-slate-400">
                                  {p.mode_avantage === 'PRISE_EN_CHARGE' ? 'Prise en charge' : 'Remise directe'}
                                </span>
                              </div>
                            </td>
                            <td className="px-4 py-3">
                              <span className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold border ${
                                isDark ? 'bg-indigo-500/10 border-indigo-500/25 text-indigo-300' : 'bg-indigo-50 border-indigo-200/80 text-indigo-700'
                              }`}>
                                <Percent size={11} />
                                {m?.ruleSummary || `${p.global_rate_pct || 0}%`}
                              </span>
                            </td>
                            <td className="px-4 py-3 text-right font-extrabold tabular-nums">
                              {m?.affiliatedPatients || 0}
                            </td>
                            <td className="px-4 py-3 text-right font-extrabold tabular-nums text-emerald-600 dark:text-emerald-400">
                              {fmtCFA(m?.grossVolume || 0)}
                            </td>
                            <td className="px-4 py-3 text-center">
                              <button
                                type="button"
                                onClick={() => handleToggleStatus(p)}
                                title="Cliquer pour activer / désactiver"
                                className={`px-2.5 py-1 rounded-full text-[10px] font-black uppercase border cursor-pointer ${
                                  expired
                                    ? 'bg-amber-500/15 text-amber-600 dark:text-amber-300 border-amber-500/30'
                                    : p.statut === 'ACTIF'
                                    ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300 border-emerald-500/30'
                                    : 'bg-slate-500/15 text-slate-500 border-slate-500/30'
                                }`}
                              >
                                {expired ? 'Expiré' : p.statut}
                              </button>
                            </td>
                            <td className="px-4 py-3 text-right">
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => openEditModal(p, 1)}
                                  className={`p-1.5 rounded-lg border cursor-pointer ${
                                    isDark ? 'border-white/10 text-zinc-300 hover:bg-white/10' : 'border-slate-200 text-slate-600 hover:bg-slate-100'
                                  }`}
                                  title="Modifier le partenaire & ses règles"
                                >
                                  <Edit3 size={13} />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDeletePartner(p)}
                                  className="p-1.5 rounded-lg border border-rose-500/20 text-rose-500 hover:bg-rose-500/10 cursor-pointer"
                                  title="Supprimer"
                                >
                                  <Trash2 size={13} />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setSelectedPartnerId(p.id)}
                                  className="px-2.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-[11px] font-bold cursor-pointer"
                                >
                                  Voir Détails
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </>
        ) : (
          /* ============================================================= */
          /* PARTNER DETAIL & STATISTICS WORKSPACE                         */
          /* ============================================================= */
          detailData && (
            <div className="space-y-4 pb-8">
              {/* Partner Identity Strip */}
              <div
                className={`p-4 rounded-2xl border flex flex-wrap items-center justify-between gap-3 ${
                  isDark ? 'bg-[#242426] border-white/[0.1]' : 'bg-white border-slate-200'
                }`}
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-11 h-11 rounded-2xl bg-indigo-600 text-white flex items-center justify-center shrink-0">
                    <Building2 size={20} />
                  </div>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-base sm:text-lg font-black truncate">{selectedPartner.nom}</h2>
                      <span className={`px-2 py-0.5 rounded-md text-[10px] font-extrabold border ${TYPE_BADGE[selectedPartner.type_partenaire]}`}>
                        {selectedPartner.type_partenaire}
                      </span>
                      <span className="px-2 py-0.5 rounded-md text-[10px] font-mono font-bold bg-slate-500/10 text-slate-500 dark:text-zinc-300">
                        {selectedPartner.code_partenaire}
                      </span>
                      <span className={`px-2 py-0.5 rounded-md text-[10px] font-black border ${
                        isPartnerConventionValid(selectedPartner)
                          ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300 border-emerald-500/30'
                          : 'bg-rose-500/15 text-rose-600 dark:text-rose-300 border-rose-500/30'
                      }`}>
                        {isPartnerConventionValid(selectedPartner) ? 'Convention Valide' : isPartnerExpired(selectedPartner) ? 'Expirée' : 'Inactive'}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-500 dark:text-zinc-400 mt-1">
                      <span className="inline-flex items-center gap-1">
                        <Calendar size={11} /> {selectedPartner.date_debut_convention || '—'} → {selectedPartner.date_fin_convention || '—'}
                      </span>
                      {selectedPartner.contact_nom && <span>Contact : <strong>{selectedPartner.contact_nom}</strong></span>}
                      {selectedPartner.telephone && (
                        <span className="inline-flex items-center gap-1"><Phone size={11} /> {selectedPartner.telephone}</span>
                      )}
                      {selectedPartner.email && (
                        <span className="inline-flex items-center gap-1"><Mail size={11} /> {selectedPartner.email}</span>
                      )}
                    </div>
                  </div>
                </div>
                <span className={`px-3 py-1 rounded-xl text-xs font-extrabold border ${
                  selectedPartner.mode_avantage === 'PRISE_EN_CHARGE'
                    ? 'bg-amber-500/12 text-amber-700 dark:text-amber-300 border-amber-500/30'
                    : 'bg-blue-500/12 text-blue-700 dark:text-sky-300 border-blue-500/30'
                }`}>
                  {selectedPartner.mode_avantage === 'PRISE_EN_CHARGE'
                    ? 'Mode : Prise en Charge (Créances Partenaires)'
                    : 'Mode : Remise Directe Patient'}
                </span>
              </div>

              {/* 4 Compact KPI Cards */}
              <div
                data-guide-title="Indicateurs Clés du Partenaire"
                data-guide-desc="Synthèse en temps réel des patients affiliés, passages totaux, volume brut généré et total des avantages / prises en charge accordés."
                className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3"
              >
                {[
                  { label: 'Patients Affiliés', val: String(detailData.base.affiliatedPatients), sub: 'Bénéficiaires uniques', icon: Users, tone: 'text-blue-600 bg-blue-500/12' },
                  { label: 'Visites / Passages Totaux', val: String(detailData.base.totalVisits), sub: 'Cycles enregistrés', icon: ShieldCheck, tone: 'text-indigo-600 bg-indigo-500/12' },
                  { label: 'Volume Brut Généré', val: fmtCFA(detailData.base.grossVolume), sub: 'Tarif initial avant avantage', icon: TrendingUp, tone: 'text-emerald-600 bg-emerald-500/12' },
                  {
                    label: selectedPartner.mode_avantage === 'PRISE_EN_CHARGE' ? 'Total Prises en Charge' : 'Total Remises Accordées',
                    val: fmtCFA(detailData.base.totalAdvantage),
                    sub: `Net patient : ${fmtCFA(detailData.base.netPaid)}`,
                    icon: Percent,
                    tone: 'text-amber-600 bg-amber-500/12',
                  },
                ].map((k, i) => {
                  const Icon = k.icon;
                  return (
                    <div
                      key={i}
                      className={`p-4 rounded-2xl border flex items-center justify-between gap-3 ${
                        isDark ? 'bg-[#242426] border-white/[0.1]' : 'bg-white border-slate-200'
                      }`}
                    >
                      <div className="min-w-0">
                        <p className="text-[10.5px] font-bold uppercase tracking-wider text-slate-400 truncate">{k.label}</p>
                        <p className="text-xl font-black tabular-nums mt-1 truncate">{k.val}</p>
                        <p className="text-[11px] text-slate-500 dark:text-zinc-400 truncate mt-0.5">{k.sub}</p>
                      </div>
                      <div className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${k.tone}`}>
                        <Icon size={18} />
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Module Breakdown Chart + Active Rules Summary */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                <div
                  data-guide-title="Répartition par Module & Top Actes"
                  data-guide-desc="Visualise les modules hospitaliers les plus consommés par les patients de ce partenaire et les actes principaux."
                  className={`lg:col-span-7 p-4 rounded-2xl border ${
                    isDark ? 'bg-[#242426] border-white/[0.1]' : 'bg-white border-slate-200'
                  }`}
                >
                  <h3 className="text-xs font-black uppercase tracking-wider mb-3">
                    Consommation par Module (Volume Brut FCFA)
                  </h3>
                  {detailData.moduleChart.length === 0 ? (
                    <p className="text-xs text-slate-400 py-10 text-center">Aucune facturation enregistrée sur cette sélection.</p>
                  ) : (
                    <div className="h-[210px]">
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart data={detailData.moduleChart} margin={{ top: 8, right: 12, left: -10, bottom: 4 }}>
                          <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={isDark ? 'rgba(255,255,255,0.08)' : '#e2e8f0'} />
                          <XAxis dataKey="name" tick={{ fontSize: 11, fill: isDark ? '#94a3b8' : '#64748b' }} axisLine={false} tickLine={false} />
                          <YAxis tick={{ fontSize: 11, fill: isDark ? '#94a3b8' : '#64748b' }} axisLine={false} tickLine={false} />
                          <Tooltip formatter={(val: any) => [fmtCFA(Number(val || 0)), 'Volume Brut']} />
                          <Bar dataKey="gross" radius={[6, 6, 0, 0]} maxBarSize={40}>
                            {detailData.moduleChart.map((_, idx) => (
                              <Cell key={idx} fill={CHART_COLORS[idx % CHART_COLORS.length]} />
                            ))}
                          </Bar>
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  )}

                  {detailData.topActs.length > 0 && (
                    <div className="mt-3 pt-3 border-t border-slate-100 dark:border-white/10">
                      <p className="text-[10.5px] font-bold uppercase text-slate-400 mb-2">Top Actes / Prestations Utilisés</p>
                      <div className="flex flex-wrap gap-1.5">
                        {detailData.topActs.map((a, idx) => (
                          <span
                            key={idx}
                            className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border ${
                              isDark ? 'bg-white/5 border-white/10 text-zinc-200' : 'bg-slate-50 border-slate-200 text-slate-700'
                            }`}
                          >
                            {a.label} • <strong className="text-indigo-500">{a.count}×</strong> ({fmtCFA(a.gross)})
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                </div>

                {/* Active Rules Summary Card */}
                <div
                  data-guide-title="Synthèse des Règles d'Avantages Actives"
                  data-guide-desc="Récapitulatif en lecture seule des taux (%) configurés par niveau (Global, Module, Acte spécifique) avec accès rapide à l'édition."
                  className={`lg:col-span-5 p-4 rounded-2xl border flex flex-col justify-between ${
                    isDark ? 'bg-[#242426] border-white/[0.1]' : 'bg-white border-slate-200'
                  }`}
                >
                  <div className="space-y-3">
                    <div className="flex items-center justify-between">
                      <h3 className="text-xs font-black uppercase tracking-wider">Règles Actives (Précédence)</h3>
                      <button
                        type="button"
                        onClick={() => openEditModal(selectedPartner, 2)}
                        className="text-[11px] font-bold text-indigo-500 hover:underline cursor-pointer"
                      >
                        Modifier →
                      </button>
                    </div>

                    <div className={`p-3 rounded-xl border ${isDark ? 'bg-indigo-500/10 border-indigo-500/25' : 'bg-indigo-50 border-indigo-200'}`}>
                      <p className="text-[10px] font-bold uppercase text-indigo-600 dark:text-indigo-300">Niveau Global (Défaut hôpital)</p>
                      <p className="text-lg font-black text-indigo-700 dark:text-indigo-200">{selectedPartner.global_rate_pct || 0}%</p>
                    </div>

                    {selectedPartner.use_granular_rules && (
                      <div className="space-y-2 max-h-[190px] overflow-y-auto custom-scrollbar pr-1">
                        {detailData.partnerRules
                          .filter((r) => r.niveau === 'MODULE')
                          .map((r) => (
                            <div key={r.id} className={`px-3 py-1.5 rounded-lg border flex items-center justify-between text-xs ${isDark ? 'bg-white/[0.03] border-white/10' : 'bg-slate-50 border-slate-200'}`}>
                              <span className="font-bold">
                                Module : {PARTENAIRE_MODULES.find((m) => m.code === r.module_code)?.label || r.module_code}
                              </span>
                              <span className="font-black text-emerald-600 dark:text-emerald-400">{r.pourcentage_avantage}%</span>
                            </div>
                          ))}
                        {detailData.partnerRules
                          .filter((r) => r.niveau === 'ACTE')
                          .map((r) => (
                            <div key={r.id} className={`px-3 py-1.5 rounded-lg border flex items-center justify-between text-xs ${isDark ? 'bg-white/[0.03] border-white/10' : 'bg-slate-50 border-slate-200'}`}>
                              <span className="truncate pr-2">
                                <span className="text-[10px] font-bold uppercase text-slate-400 mr-1.5">[{r.module_code}]</span>
                                <strong>{r.acte_label || r.acte_id}</strong>
                              </span>
                              <span className={`font-black shrink-0 ${r.pourcentage_avantage === 0 ? 'text-rose-500' : 'text-blue-600 dark:text-sky-300'}`}>
                                {r.pourcentage_avantage === 0 ? '0% (Exclu)' : `${r.pourcentage_avantage}%`}
                              </span>
                            </div>
                          ))}
                      </div>
                    )}
                  </div>
                  <p className="text-[10.5px] text-slate-400 pt-2 border-t border-slate-100 dark:border-white/10 mt-3">
                    Ordre de calcul : Acte spécifique → Module → Global partenaire → 0%.
                  </p>
                </div>
              </div>

              {/* Filterable Beneficiaries & Visits Table + CSV/PDF Export */}
              <div
                data-guide-title="Liste des Bénéficiaires & Passages"
                data-guide-desc="Tableau filtrable (période & module) de tous les passages sous convention avec montants bruts, taux appliqué, part partenaire, net payé et export CSV/PDF."
                className={`rounded-2xl border overflow-hidden ${
                  isDark ? 'bg-[#242426] border-white/[0.1]' : 'bg-white border-slate-200'
                }`}
              >
                <div className="p-3.5 border-b border-slate-100 dark:border-white/10 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center gap-1.5 text-xs font-black">
                      <Filter size={13} className="text-indigo-500" />
                      Bénéficiaires & Passages ({detailData.filteredEntries.length})
                    </span>
                    <select
                      value={detailModuleFilter}
                      onChange={(e) => setDetailModuleFilter(e.target.value)}
                      className={`px-2.5 py-1.5 rounded-lg text-xs font-bold border outline-none ${
                        isDark ? 'bg-[#1c1c1e] border-white/10 text-white' : 'bg-slate-50 border-slate-200 text-slate-700'
                      }`}
                    >
                      <option value="ALL">Tous les modules</option>
                      {PARTENAIRE_MODULES.map((m) => (
                        <option key={m.code} value={m.code}>{m.label}</option>
                      ))}
                    </select>
                    <input
                      type="date"
                      value={detailDateFrom}
                      onChange={(e) => setDetailDateFrom(e.target.value)}
                      className={`px-2.5 py-1 rounded-lg text-xs font-semibold border outline-none ${
                        isDark ? 'bg-[#1c1c1e] border-white/10 text-white' : 'bg-slate-50 border-slate-200 text-slate-700'
                      }`}
                    />
                    <input
                      type="date"
                      value={detailDateTo}
                      onChange={(e) => setDetailDateTo(e.target.value)}
                      className={`px-2.5 py-1 rounded-lg text-xs font-semibold border outline-none ${
                        isDark ? 'bg-[#1c1c1e] border-white/10 text-white' : 'bg-slate-50 border-slate-200 text-slate-700'
                      }`}
                    />
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={handleExportPartnerCsv}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer"
                    >
                      <Download size={13} />
                      <span>CSV</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleExportPartnerPdf}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold cursor-pointer"
                    >
                      <FileText size={13} />
                      <span>PDF</span>
                    </button>
                  </div>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead className={isDark ? 'bg-[#1c1c1e] text-zinc-400' : 'bg-slate-50 text-slate-500'}>
                      <tr>
                        <th className="px-4 py-2.5 text-[10px] font-extrabold uppercase">Date</th>
                        <th className="px-4 py-2.5 text-[10px] font-extrabold uppercase">Patient</th>
                        <th className="px-4 py-2.5 text-[10px] font-extrabold uppercase">Matricule</th>
                        <th className="px-4 py-2.5 text-[10px] font-extrabold uppercase">Module / Service</th>
                        <th className="px-4 py-2.5 text-[10px] font-extrabold uppercase text-right">Facture Brute</th>
                        <th className="px-4 py-2.5 text-[10px] font-extrabold uppercase text-right">Avantage</th>
                        <th className="px-4 py-2.5 text-[10px] font-extrabold uppercase text-right">Net Patient</th>
                      </tr>
                    </thead>
                    <tbody className={`divide-y ${isDark ? 'divide-white/[0.06]' : 'divide-slate-100'}`}>
                      {detailData.filteredEntries.length === 0 ? (
                        <tr>
                          <td colSpan={7} className="px-4 py-10 text-center text-slate-400">
                            Aucun passage enregistré sous ce partenariat sur cette période.
                          </td>
                        </tr>
                      ) : (
                        detailData.filteredEntries.map((e) => (
                          <tr key={e.id} className={isDark ? 'hover:bg-white/[0.03]' : 'hover:bg-slate-50'}>
                            <td className="px-4 py-2.5 font-mono text-[11px]">{e.date}</td>
                            <td className="px-4 py-2.5 font-bold">{e.patientName}</td>
                            <td className="px-4 py-2.5 font-mono text-[11px] text-slate-400">{e.matricule}</td>
                            <td className="px-4 py-2.5">
                              <span className="font-semibold">{e.serviceLabel}</span>
                              <span className="ml-1.5 text-[10px] text-slate-400">({e.moduleCode})</span>
                            </td>
                            <td className="px-4 py-2.5 text-right tabular-nums">{fmtCFA(e.grossAmount)}</td>
                            <td className="px-4 py-2.5 text-right tabular-nums font-bold text-indigo-600 dark:text-indigo-300">
                              -{fmtCFA(e.advantageAmount)} ({e.ratePct}%)
                            </td>
                            <td className="px-4 py-2.5 text-right tabular-nums font-black text-emerald-600 dark:text-emerald-400">
                              {fmtCFA(e.netAmount)}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )
        )}
      </main>

      {/* 2-STEP CREATE / EDIT PARTNER & ADVANTAGE RULE CONFIGURATOR MODAL */}
      {showModal && (
        <div className="fixed inset-0 z-[120] bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div
            className={`w-full max-w-2xl max-h-[88vh] flex flex-col rounded-2xl border shadow-2xl overflow-hidden ${
              isDark ? 'bg-[#202124] border-white/15 text-zinc-100' : 'bg-white border-slate-200 text-slate-900'
            }`}
          >
            {/* Modal Header */}
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-white/10 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-black">
                  {editingPartner ? `Modifier : ${editingPartner.nom}` : 'Nouveau Partenaire / Convention'}
                </h3>
                <div className="flex items-center gap-2 mt-1">
                  <button
                    type="button"
                    onClick={() => setModalStep(1)}
                    className={`px-2 py-0.5 rounded-md text-[11px] font-bold cursor-pointer ${
                      modalStep === 1 ? 'bg-indigo-600 text-white' : 'text-slate-400 hover:text-slate-600'
                    }`}
                  >
                    1. Infos & Convention
                  </button>
                  <button
                    type="button"
                    onClick={() => setModalStep(2)}
                    className={`px-2 py-0.5 rounded-md text-[11px] font-bold cursor-pointer ${
                      modalStep === 2 ? 'bg-indigo-600 text-white' : 'text-slate-400 hover:text-slate-600'
                    }`}
                  >
                    2. Matrice des Avantages (%)
                  </button>
                </div>
              </div>
              <button type="button" onClick={() => setShowModal(false)} className="p-1.5 rounded-lg hover:bg-slate-500/10 cursor-pointer">
                <X size={16} />
              </button>
            </div>

            {/* Modal Body */}
            <div className="flex-1 overflow-y-auto p-5 space-y-4 custom-scrollbar">
              {modalStep === 1 ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div className="sm:col-span-2">
                    <label className="block text-[11px] font-bold uppercase text-slate-400 mb-1">Nom du Partenaire *</label>
                    <input
                      type="text"
                      value={formNom}
                      onChange={(e) => setFormNom(e.target.value)}
                      placeholder="Ex: AXA Assurances, Orange Cameroun, Croix-Rouge..."
                      className={`w-full px-3 py-2 rounded-xl border text-xs font-semibold outline-none ${
                        isDark ? 'bg-[#17181b] border-white/12 text-white' : 'bg-slate-50 border-slate-200'
                      }`}
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold uppercase text-slate-400 mb-1">Code Partenaire</label>
                    <input
                      type="text"
                      value={formCode}
                      onChange={(e) => setFormCode(e.target.value)}
                      className={`w-full px-3 py-2 rounded-xl border text-xs font-mono font-bold outline-none ${
                        isDark ? 'bg-[#17181b] border-white/12 text-white' : 'bg-slate-50 border-slate-200'
                      }`}
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold uppercase text-slate-400 mb-1">Type de Partenaire</label>
                    <select
                      value={formType}
                      onChange={(e) => setFormType(e.target.value as PartenaireType)}
                      className={`w-full px-3 py-2 rounded-xl border text-xs font-bold outline-none ${
                        isDark ? 'bg-[#17181b] border-white/12 text-white' : 'bg-slate-50 border-slate-200'
                      }`}
                    >
                      {(['Assurance', 'Entreprise', 'ONG', 'Mutuelle', 'Autre'] as PartenaireType[]).map((t) => (
                        <option key={t} value={t}>{t}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold uppercase text-slate-400 mb-1">Mode d&apos;Avantage</label>
                    <select
                      value={formMode}
                      onChange={(e) => setFormMode(e.target.value as PartenaireModeAvantage)}
                      className={`w-full px-3 py-2 rounded-xl border text-xs font-bold outline-none ${
                        isDark ? 'bg-[#17181b] border-white/12 text-white' : 'bg-slate-50 border-slate-200'
                      }`}
                    >
                      <option value="PRISE_EN_CHARGE">Prise en charge (Tiers-payant / Créances)</option>
                      <option value="REMISE_DIRECTE">Remise directe (Réduction immédiate)</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold uppercase text-slate-400 mb-1">Statut</label>
                    <select
                      value={formStatut}
                      onChange={(e) => setFormStatut(e.target.value as PartenaireStatut)}
                      className={`w-full px-3 py-2 rounded-xl border text-xs font-bold outline-none ${
                        isDark ? 'bg-[#17181b] border-white/12 text-white' : 'bg-slate-50 border-slate-200'
                      }`}
                    >
                      <option value="ACTIF">ACTIF</option>
                      <option value="INACTIF">INACTIF</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold uppercase text-slate-400 mb-1">Début Convention</label>
                    <input
                      type="date"
                      value={formDateDebut}
                      onChange={(e) => setFormDateDebut(e.target.value)}
                      className={`w-full px-3 py-2 rounded-xl border text-xs font-semibold outline-none ${
                        isDark ? 'bg-[#17181b] border-white/12 text-white' : 'bg-slate-50 border-slate-200'
                      }`}
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold uppercase text-slate-400 mb-1">Fin Convention</label>
                    <input
                      type="date"
                      value={formDateFin}
                      onChange={(e) => setFormDateFin(e.target.value)}
                      className={`w-full px-3 py-2 rounded-xl border text-xs font-semibold outline-none ${
                        isDark ? 'bg-[#17181b] border-white/12 text-white' : 'bg-slate-50 border-slate-200'
                      }`}
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold uppercase text-slate-400 mb-1">Nom du Contact</label>
                    <input
                      type="text"
                      value={formContact}
                      onChange={(e) => setFormContact(e.target.value)}
                      placeholder="Responsable convention"
                      className={`w-full px-3 py-2 rounded-xl border text-xs font-semibold outline-none ${
                        isDark ? 'bg-[#17181b] border-white/12 text-white' : 'bg-slate-50 border-slate-200'
                      }`}
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold uppercase text-slate-400 mb-1">Téléphone</label>
                    <input
                      type="text"
                      value={formPhone}
                      onChange={(e) => setFormPhone(e.target.value)}
                      placeholder="+237 6XX XXX XXX"
                      className={`w-full px-3 py-2 rounded-xl border text-xs font-semibold outline-none ${
                        isDark ? 'bg-[#17181b] border-white/12 text-white' : 'bg-slate-50 border-slate-200'
                      }`}
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-[11px] font-bold uppercase text-slate-400 mb-1">Email</label>
                    <input
                      type="email"
                      value={formEmail}
                      onChange={(e) => setFormEmail(e.target.value)}
                      placeholder="facturation@partenaire.com"
                      className={`w-full px-3 py-2 rounded-xl border text-xs font-semibold outline-none ${
                        isDark ? 'bg-[#17181b] border-white/12 text-white' : 'bg-slate-50 border-slate-200'
                      }`}
                    />
                  </div>
                </div>
              ) : (
                /* STEP 2: MATRICE DES AVANTAGES (%) */
                <div className="space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <button
                      type="button"
                      onClick={() => setFormUseGranular(false)}
                      className={`p-3 rounded-xl border text-left cursor-pointer transition-all ${
                        !formUseGranular
                          ? 'bg-indigo-600/12 border-indigo-500 ring-1 ring-indigo-500/30'
                          : isDark
                          ? 'bg-white/[0.03] border-white/10'
                          : 'bg-slate-50 border-slate-200'
                      }`}
                    >
                      <p className="text-xs font-black">Pourcentage unique (Tout l&apos;hôpital)</p>
                      <p className="text-[11px] text-slate-400 mt-0.5">Applique un taux fixe sur chaque prestation.</p>
                    </button>
                    <button
                      type="button"
                      onClick={() => setFormUseGranular(true)}
                      className={`p-3 rounded-xl border text-left cursor-pointer transition-all ${
                        formUseGranular
                          ? 'bg-indigo-600/12 border-indigo-500 ring-1 ring-indigo-500/30'
                          : isDark
                          ? 'bg-white/[0.03] border-white/10'
                          : 'bg-slate-50 border-slate-200'
                      }`}
                    >
                      <p className="text-xs font-black">Par Module & Par Acte Spécifique</p>
                      <p className="text-[11px] text-slate-400 mt-0.5">Personnalise chaque module et exclut/ajuste des actes.</p>
                    </button>
                  </div>

                  {/* Global Default % */}
                  <div className={`p-3.5 rounded-xl border flex items-center justify-between gap-3 ${isDark ? 'bg-white/[0.03] border-white/10' : 'bg-slate-50 border-slate-200'}`}>
                    <div>
                      <p className="text-xs font-black">Taux Global par Défaut (%)</p>
                      <p className="text-[11px] text-slate-400">Utilisé si aucune règle spécifique au module ou à l&apos;acte n&apos;est définie.</p>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <input
                        type="number"
                        min={0}
                        max={100}
                        value={formGlobalRate}
                        onChange={(e) => setFormGlobalRate(Math.max(0, Math.min(100, Number(e.target.value) || 0)))}
                        className={`w-20 px-2.5 py-1.5 rounded-lg border text-right font-black text-sm outline-none ${
                          isDark ? 'bg-[#17181b] border-white/15 text-white' : 'bg-white border-slate-300'
                        }`}
                      />
                      <span className="text-xs font-black">%</span>
                    </div>
                  </div>

                  {/* Granular Module & Act Matrix */}
                  {formUseGranular && (
                    <div className="space-y-2">
                      {PARTENAIRE_MODULES.map((m) => {
                        const isOpen = expandedModule === m.code;
                        const modOverrides = formActOverrides.filter((o) => o.module_code === m.code);
                        const catalogOpts = catalogActsByModule[m.code] || [];
                        return (
                          <div
                            key={m.code}
                            className={`rounded-xl border overflow-hidden ${
                              isDark ? 'bg-[#17181b] border-white/10' : 'bg-white border-slate-200'
                            }`}
                          >
                            <div className="px-3.5 py-2.5 flex items-center justify-between gap-3">
                              <button
                                type="button"
                                onClick={() => setExpandedModule(isOpen ? null : m.code)}
                                className="flex items-center gap-2 text-xs font-extrabold cursor-pointer flex-1 text-left"
                              >
                                {isOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                                <span>{m.label}</span>
                                {modOverrides.length > 0 && (
                                  <span className="px-1.5 py-0.5 rounded bg-indigo-500/15 text-indigo-500 text-[10px] font-bold">
                                    {modOverrides.length} acte(s)
                                  </span>
                                )}
                              </button>
                              <div className="flex items-center gap-1.5 shrink-0">
                                <span className="text-[10px] text-slate-400">Taux module :</span>
                                <input
                                  type="number"
                                  min={0}
                                  max={100}
                                  placeholder={`${formGlobalRate}`}
                                  value={formModuleRates[m.code]}
                                  onChange={(e) =>
                                    setFormModuleRates((prev) => ({ ...prev, [m.code]: e.target.value }))
                                  }
                                  className={`w-16 px-2 py-1 rounded-lg border text-right text-xs font-bold outline-none ${
                                    isDark ? 'bg-[#242426] border-white/15 text-white' : 'bg-slate-50 border-slate-200'
                                  }`}
                                />
                                <span className="text-xs font-bold">%</span>
                              </div>
                            </div>

                            {isOpen && (
                              <div className="px-3.5 pb-3 pt-2 border-t border-slate-100 dark:border-white/8 space-y-2.5">
                                {modOverrides.length > 0 && (
                                  <div className="space-y-1">
                                    {modOverrides.map((ov, idx) => (
                                      <div
                                        key={`${ov.acte_label}-${idx}`}
                                        className={`px-2.5 py-1.5 rounded-lg flex items-center justify-between text-xs ${
                                          isDark ? 'bg-white/[0.04]' : 'bg-slate-50'
                                        }`}
                                      >
                                        <span className="font-semibold truncate pr-2">{ov.acte_label}</span>
                                        <div className="flex items-center gap-2 shrink-0">
                                          <span className={`font-black ${ov.pourcentage_avantage === 0 ? 'text-rose-500' : 'text-emerald-600'}`}>
                                            {ov.pourcentage_avantage === 0 ? '0% (Exclu)' : `${ov.pourcentage_avantage}%`}
                                          </span>
                                          <button
                                            type="button"
                                            onClick={() =>
                                              setFormActOverrides((prev) =>
                                                prev.filter((x) => !(x.module_code === m.code && x.acte_label === ov.acte_label))
                                              )
                                            }
                                            className="text-rose-400 hover:text-rose-600 cursor-pointer"
                                          >
                                            <X size={12} />
                                          </button>
                                        </div>
                                      </div>
                                    ))}
                                  </div>
                                )}

                                <div className="flex flex-wrap items-center gap-1.5">
                                  {catalogOpts.length > 0 ? (
                                    <select
                                      value={newActChoice}
                                      onChange={(e) => setNewActChoice(e.target.value)}
                                      className={`flex-1 min-w-[160px] px-2.5 py-1.5 rounded-lg border text-xs font-semibold outline-none ${
                                        isDark ? 'bg-[#242426] border-white/12 text-white' : 'bg-slate-50 border-slate-200'
                                      }`}
                                    >
                                      <option value="">Choisir un acte du référentiel...</option>
                                      {catalogOpts.map((o) => (
                                        <option key={o.id} value={o.id}>
                                          {o.label}{o.price ? ` (${o.price.toLocaleString()} F)` : ''}
                                        </option>
                                      ))}
                                    </select>
                                  ) : null}
                                  <input
                                    type="text"
                                    value={newActCustomLabel}
                                    onChange={(e) => setNewActCustomLabel(e.target.value)}
                                    placeholder={catalogOpts.length > 0 ? 'Ou saisir un acte...' : 'Nom de l’acte / examen / produit...'}
                                    className={`flex-1 min-w-[140px] px-2.5 py-1.5 rounded-lg border text-xs font-semibold outline-none ${
                                      isDark ? 'bg-[#242426] border-white/12 text-white' : 'bg-slate-50 border-slate-200'
                                    }`}
                                  />
                                  <input
                                    type="number"
                                    min={0}
                                    max={100}
                                    value={newActPct}
                                    onChange={(e) => setNewActPct(Math.max(0, Math.min(100, Number(e.target.value) || 0)))}
                                    title="0% pour exclure cet acte"
                                    className={`w-16 px-2 py-1.5 rounded-lg border text-right text-xs font-bold outline-none ${
                                      isDark ? 'bg-[#242426] border-white/12 text-white' : 'bg-slate-50 border-slate-200'
                                    }`}
                                  />
                                  <button
                                    type="button"
                                    onClick={() => addActOverride(m.code)}
                                    className="px-2.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold cursor-pointer"
                                  >
                                    + Règle
                                  </button>
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Modal Footer */}
            <div className="px-5 py-3 border-t border-slate-200 dark:border-white/10 flex items-center justify-between gap-2">
              {modalStep === 2 ? (
                <button
                  type="button"
                  onClick={() => setModalStep(1)}
                  className="px-3.5 py-2 rounded-xl border border-slate-300 dark:border-white/15 text-xs font-bold cursor-pointer"
                >
                  ← Précédent
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setShowModal(false)}
                  className="px-3.5 py-2 rounded-xl border border-slate-300 dark:border-white/15 text-xs font-bold cursor-pointer"
                >
                  Annuler
                </button>
              )}

              {modalStep === 1 ? (
                <button
                  type="button"
                  onClick={() => setModalStep(2)}
                  disabled={!formNom.trim()}
                  className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs font-extrabold cursor-pointer"
                >
                  Suivant : Matrice Avantages →
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleSavePartner}
                  disabled={isSaving}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-extrabold cursor-pointer"
                >
                  {isSaving && <Loader2 size={14} className="animate-spin" />}
                  <span>{isSaving ? 'Enregistrement...' : 'Enregistrer le Partenaire'}</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default Partenaires;
