import React, { useState, useEffect, useMemo } from 'react';
import { VoiceDictationButton } from '../../components/VoiceDictationButton';
import { SmartAutocompleteInput, SmartAutocompleteTextarea } from '../../components/common/SmartAutocompleteField';
import { 
  Stethoscope, 
  Calendar, 
  Clock, 
  User as UserIcon, 
  FileText, 
  Plus, 
  Search, 
  CheckCircle2, 
  AlertTriangle, 
  Baby, 
  Pill, 
  Beaker, 
  Heart, 
  Activity, 
  Scale, 
  Save, 
  Printer, 
  X, 
  ChevronRight, 
  ArrowLeft,
  CalendarCheck,
  Loader2,
  History,
  TrendingUp,
  Eye,
  Edit3,
  ShieldCheck,
  Thermometer,
  RotateCcw,
  BadgeCheck
} from 'lucide-react';
import { deductConsumablesForAct } from '../../src/utils/consumablesStock';
import { 
  collection, 
  doc, 
  setDoc, 
  updateDoc, 
  onSnapshot, 
  query, 
  where, 
  orderBy 
} from 'firebase/firestore';
import { db, sanitizeData } from '../../src/firebase';
import { getActiveTenantId, belongsToTenant, stampTenantData } from '../../src/utils/tenant';
import { resolvePatientPartnerAndPricing } from '../../src/utils/partenairesEngine';
import { evaluateActExemption } from '../../src/utils/actExemptionEngine';
import { offlineDb } from '../../src/offline/offlineDb';
import { 
  User, 
  PregnancyDossier, 
  CPNVisit, 
  PaymentRequest, 
  Medication 
} from '../../types';
import { useSettings } from '../../hooks/useSettings';

interface CpnTabProps {
  user: User;
  initialPatient?: any | null;
  onClearInitialPatient?: () => void;
  onAdmitForDelivery?: (patient: any, pregnancy?: any) => void;
  theme?: 'light' | 'dark';
}

interface CpnDbLabExam {
  id: string;
  name: string;
  category: string;
  price: number;
  code?: string;
  exemptionRules?: any[];
}

interface CpnDbMed {
  id: string;
  name: string;
  dosage: string;
  form?: string;
  price: number;
  stock: number;
  unit?: string;
}

const isLabOrExamCategory = (cat?: string, name?: string): boolean => {
  const c = String(cat || '').toLowerCase();
  const n = String(name || '').toLowerCase();
  if (/(lab|biolog|h[ée]mat|biochim|s[ée]rol|bact[ée]r|parasit|immun|imager|[ée]cho|radio|bilan|examen)/i.test(c)) {
    return true;
  }
  if (/(nfs|glyc[ée]m|s[ée]rol|vih|ecbu|[ée]cho|groupe sanguin|h[ée]patit|syphilis|palud|tdr|goutte|prot[ée]inurie|h[ée]moglob)/i.test(n)) {
    return true;
  }
  return false;
};

export const CpnTab: React.FC<CpnTabProps> = ({
  user,
  initialPatient,
  onClearInitialPatient,
  onAdmitForDelivery,
  theme = 'light'
}) => {
  const { establishment } = useSettings();
  const currency = establishment?.currency || 'FCFA';

  // Active Patient for CPN
  const [selectedPatient, setSelectedPatient] = useState<any | null>(initialPatient || null);
  const [patientSearch, setPatientSearch] = useState('');
  const [patientSearchResults, setPatientSearchResults] = useState<any[]>([]);
  const [isSearchingPatient, setIsSearchingPatient] = useState(false);

  // Active Pregnancy Dossiers from Firestore
  const [activePregnancies, setActivePregnancies] = useState<PregnancyDossier[]>([]);
  const [selectedPregnancy, setSelectedPregnancy] = useState<PregnancyDossier | null>(null);

  // All CPN visits from Firestore
  const [cpnVisitsHistory, setCpnVisitsHistory] = useState<CPNVisit[]>([]);
  const [selectedVisitModal, setSelectedVisitModal] = useState<CPNVisit | null>(null);

  // Patient-Centric Sub-Navigation (3 strictly defined tabs when patient is opened)
  // 'previous_visits' | 'current_visit' | 'pregnancy_history'
  const [patientSubTab, setPatientSubTab] = useState<'previous_visits' | 'current_visit' | 'pregnancy_history'>('current_visit');

  // Currently loaded visit for editing (if editing an existing visit instead of drafting a new one)
  const [activeVisitId, setActiveVisitId] = useState<string | null>(null);

  // Form State: Informations sur la grossesse
  const [pregnancyForm, setPregnancyForm] = useState({
    ddr: '',
    dpa: '',
    gestationalAgeWeeks: 0,
    pregnancyType: 'SINGLE' as 'SINGLE' | 'MULTIPLE',
    gestity: 1,
    parity: 0,
    previousMiscarriages: 0,
    previousNeonatalDeaths: 0,
    previousCesareans: 0,
    previousComplications: '',
    obstetricalHistory: ''
  });

  // Form State: Constantes & Examen obstétrical & Symptômes
  const [visitForm, setVisitForm] = useState({
    visitNumber: 1,
    date: new Date().toISOString().split('T')[0],
    time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    motif: 'Consultation Prénatale de Suivi',
    // Constantes
    weight: 60,
    bpSys: 110,
    bpDia: 70,
    pulse: 78,
    temp: 36.8,
    respiratoryRate: 18,
    spo2: 99,
    // Examen obstétrical
    fundalHeight: 24,
    fetalMovements: 'Présents',
    bcf: 140,
    presentation: 'Céphalique',
    position: 'Antérieure',
    edema: 'Absents',
    proteinuria: 'Négative',
    glycemia: 0.85,
    obstetricalObservations: '',
    // Symptômes / Observations
    complaints: '',
    symptoms: '',
    clinicalNotes: '',
    eventsSinceLastVisit: '',
    // Antécédents obstétricaux
    obstetricalAntecedents: '',
    // Conseils
    dietaryAdvice: 'Alimentation variée et équilibrée, riche en fer et calcium. Bonne hydratation (2L d’eau/jour).',
    supplementation: 'Supplémentation martiale et acide folique quotidienne.',
    hygieneAdvice: 'Repos suffisant, marche douce quotidienne, éviter les charges lourdes et longs trajets en piste.',
    surveillanceAdvice: 'Consulter d’urgence en cas de : saignements vaginaux, céphalées intenses avec troubles visuels, fièvre, diminution des mouvements de l’enfant ou pertes de liquide.',
    generalAdvice: '',
    // Conclusion
    conclusion: 'Grossesse d’évolution favorable.',
    finalObservations: '',
    diagnosis: 'Grossesse mono-fœtale évolutive',
    actionPlan: 'Poursuite de la supplémentation, bilans du trimestre, CPN suivante dans 4 semaines.',
    nextVisitDate: new Date(Date.now() + 28 * 24 * 3600 * 1000).toISOString().split('T')[0]
  });

  // Prescribed exams list for this CPN (real DB exams + external/custom isolated exams)
  const [selectedExams, setSelectedExams] = useState<any[]>([]);
  const [dbLabExams, setDbLabExams] = useState<CpnDbLabExam[]>([]);
  const [examSearch, setExamSearch] = useState('');
  const [customExamName, setCustomExamName] = useState('');

  // Prescriptions list for this CPN (real pharmacy_inventory + external/custom isolated meds)
  const [prescriptionsList, setPrescriptionsList] = useState<any[]>([]);
  const [dbMeds, setDbMeds] = useState<CpnDbMed[]>([]);
  const [medSearch, setMedSearch] = useState('');
  const [selectedDbMed, setSelectedDbMed] = useState<CpnDbMed | null>(null);
  const [newMedName, setNewMedName] = useState('');
  const [newMedDosage, setNewMedDosage] = useState('');
  const [newMedFrequency, setNewMedFrequency] = useState('');
  const [newMedDuration, setNewMedDuration] = useState('');
  const [newMedQuantity, setNewMedQuantity] = useState(1);

  // Submitting state & feedback
  const [isSaving, setIsSaving] = useState(false);
  const [isScheduling, setIsScheduling] = useState(false);
  const [saveSuccessMessage, setSaveSuccessMessage] = useState<string | null>(null);

  // Appointment scheduling modal/state
  const [showAppointmentModal, setShowAppointmentModal] = useState(false);
  const [appointmentDate, setAppointmentDate] = useState(
    new Date(Date.now() + 28 * 24 * 3600 * 1000).toISOString().split('T')[0]
  );
  const [appointmentTime, setAppointmentTime] = useState('09:00');
  const [appointmentReason, setAppointmentReason] = useState('Prochaine CPN');

  // Load active pregnancies from Firestore (strictly scoped to current hospital tenant)
  const activeTenantId = getActiveTenantId(user, establishment);

  // Live subscription to tenant Référentiels LABO (`medical_acts`) with offline IndexedDB fallback
  useEffect(() => {
    let active = true;
    offlineDb.referentiels
      .where('hospital_id')
      .equals(activeTenantId)
      .toArray()
      .then((cached) => {
        if (!active || cached.length === 0) return;
        const exams = cached
          .filter((r: any) => isLabOrExamCategory(r.categorie || r.category, r.nom || r.name))
          .map((r: any) => ({
            id: r.id,
            name: r.nom || r.name || 'Examen',
            category: r.categorie || r.category || 'Laboratoire',
            price: Number(r.prix_unitaire ?? r.price ?? 0) || 0,
            code: r.code || '',
            exemptionRules: r.exemptionRules || [],
          }));
        if (exams.length > 0) {
          setDbLabExams((prev) => (prev.length === 0 ? exams : prev));
        }
      })
      .catch(() => {});

    const unsub = onSnapshot(collection(db, 'medical_acts'), (snap) => {
      const list: CpnDbLabExam[] = snap.docs
        .map((d) => ({ id: d.id, ...(d.data() as any) }))
        .filter((a) => belongsToTenant(a, activeTenantId) && a.active !== false)
        .filter((a) => isLabOrExamCategory(a.category || a.categorie || a.service, a.name || a.label))
        .map((a) => ({
          id: a.id,
          name: String(a.name || a.label || '').trim(),
          category: String(a.category || a.categorie || 'Laboratoire').trim(),
          price: Number(a.price ?? a.prixBase ?? a.tarif ?? 0) || 0,
          code: a.code || '',
          exemptionRules: Array.isArray(a.exemptionRules) ? a.exemptionRules : [],
        }))
        .filter((a) => Boolean(a.name))
        .sort((a, b) => a.name.localeCompare(b.name, 'fr'));
      setDbLabExams(list);
    });
    return () => {
      active = false;
      unsub();
    };
  }, [activeTenantId]);

  // Live subscription to tenant Pharmacie inventory (`pharmacy_inventory`) with offline IndexedDB fallback
  useEffect(() => {
    let active = true;
    offlineDb.produits_pharmacie
      .where('hospital_id')
      .equals(activeTenantId)
      .toArray()
      .then((cached) => {
        if (!active || cached.length === 0) return;
        const meds: CpnDbMed[] = cached
          .map((p: any) => ({
            id: p.id,
            name: String(p.nom || p.name || '').trim(),
            dosage: String(p.dosage || p.forme || '').trim(),
            form: String(p.forme || '').trim(),
            price: Number(p.prix_vente_unitaire ?? p.price ?? 0) || 0,
            stock: Number(p.stock_actuel_base ?? p.stock ?? 0) || 0,
            unit: String(p.unite_base || 'Unité'),
          }))
          .filter((m) => Boolean(m.name));
        if (meds.length > 0) {
          setDbMeds((prev) => (prev.length === 0 ? meds : prev));
        }
      })
      .catch(() => {});

    const unsub = onSnapshot(collection(db, 'pharmacy_inventory'), (snap) => {
      const list: CpnDbMed[] = snap.docs
        .map((d) => ({ id: d.id, ...(d.data() as any) }))
        .filter((m) => belongsToTenant(m, activeTenantId))
        .map((m) => ({
          id: m.id,
          name: String(m.name || m.nom || '').trim(),
          dosage: String(m.dosage || m.strength || '').trim(),
          form: String(m.form || m.forme || m.category || '').trim(),
          price: Number(m.price ?? m.unitPrice ?? m.prix_vente_unitaire ?? 0) || 0,
          stock: Number(m.stock_actuel_base ?? m.stock ?? m.quantity ?? 0) || 0,
          unit: String(m.unite_base || m.unit || 'Unité'),
        }))
        .filter((m) => Boolean(m.name))
        .sort((a, b) => a.name.localeCompare(b.name, 'fr'));
      setDbMeds(list);
    });
    return () => {
      active = false;
      unsub();
    };
  }, [activeTenantId]);
  useEffect(() => {
    const q = query(collection(db, 'pregnancy_dossiers'), orderBy('updatedAt', 'desc'));
    const unsub = onSnapshot(q, (snapshot) => {
      const list = snapshot.docs
        .map(d => ({ ...d.data(), id: d.id } as PregnancyDossier))
        .filter(d => belongsToTenant(d, activeTenantId));
      setActivePregnancies(list);
    });
    return () => unsub();
  }, [activeTenantId]);

  // Load all CPN visits history (strictly scoped to current hospital tenant)
  useEffect(() => {
    const q = query(collection(db, 'cpn_visits'), orderBy('date', 'desc'));
    const unsub = onSnapshot(q, (snapshot) => {
      const list = snapshot.docs
        .map(d => ({ ...d.data(), id: d.id } as CPNVisit))
        .filter(d => belongsToTenant(d, activeTenantId));
      setCpnVisitsHistory(list);
    });
    return () => unsub();
  }, [activeTenantId]);

  // Calculate gestational age from DDR
  const calculateGestationalAge = (ddrString: string): number => {
    if (!ddrString) return 0;
    const ddrDate = new Date(ddrString);
    if (isNaN(ddrDate.getTime())) return 0;
    const now = new Date();
    const diffMs = now.getTime() - ddrDate.getTime();
    if (diffMs <= 0) return 0;
    return Math.floor(diffMs / (1000 * 60 * 60 * 24 * 7));
  };

  // Calculate DPA (Date Prévue d'Accouchement: DDR + 287 jours / 41 SA)
  const calculateDPA = (ddrString: string): string => {
    if (!ddrString) return '';
    const ddrDate = new Date(ddrString);
    if (isNaN(ddrDate.getTime())) return '';
    const dpaDate = new Date(ddrDate.getTime() + 287 * 24 * 60 * 60 * 1000);
    return dpaDate.toISOString().split('T')[0];
  };

  // Synchronize initialPatient prop if passed from parent
  useEffect(() => {
    if (initialPatient) {
      setSelectedPatient(initialPatient);
      setPatientSubTab('current_visit');
    }
  }, [initialPatient]);

  // Visits specifically for the current active pregnancy (STRICT ISOLATION)
  const currentPregnancyVisits = useMemo(() => {
    if (!selectedPatient) return [];
    const patientId = selectedPatient.id || selectedPatient.dmeId;
    const pregnancyId = selectedPregnancy?.id;

    return cpnVisitsHistory.filter(v => {
      if (pregnancyId && v.pregnancyId) {
        return v.pregnancyId === pregnancyId;
      }
      return v.patientId === patientId;
    });
  }, [selectedPatient, selectedPregnancy, cpnVisitsHistory]);

  // Chronologically sorted visits (DESC: most recent first for Previous Visits)
  const visitsSortedDesc = useMemo(() => {
    return [...currentPregnancyVisits].sort((a, b) => {
      const timeA = new Date(`${a.date}T${a.time || '00:00'}`).getTime();
      const timeB = new Date(`${b.date}T${b.time || '00:00'}`).getTime();
      return timeB - timeA;
    });
  }, [currentPregnancyVisits]);

  // Chronologically sorted visits (ASC: chronological sequence for Timeline)
  const visitsSortedAsc = useMemo(() => {
    return [...currentPregnancyVisits].sort((a, b) => {
      const numA = Number(a.visitNumber) || 0;
      const numB = Number(b.visitNumber) || 0;
      if (numA !== numB) return numA - numB;
      const timeA = new Date(`${a.date}T${a.time || '00:00'}`).getTime();
      const timeB = new Date(`${b.date}T${b.time || '00:00'}`).getTime();
      return timeA - timeB;
    });
  }, [currentPregnancyVisits]);

  // Robust calculation of Next Available CPN Number (Section 4)
  const calculatedNextVisitNumber = useMemo(() => {
    const existingNums = currentPregnancyVisits
      .map(v => Number(v.visitNumber) || 0)
      .filter(n => n > 0);
    if (existingNums.length === 0) return 1;
    return Math.max(...existingNums) + 1;
  }, [currentPregnancyVisits]);

  // When selected patient changes, find active pregnancy and configure forms
  useEffect(() => {
    if (!selectedPatient) {
      setSelectedPregnancy(null);
      setActiveVisitId(null);
      return;
    }

    const patientId = selectedPatient.id || selectedPatient.dmeId;
    const existingPreg = activePregnancies.find(p => p.patientId === patientId && p.status !== 'TERMINEE');

    if (existingPreg) {
      setSelectedPregnancy(existingPreg);
      setPregnancyForm({
        ddr: existingPreg.ddr || '',
        dpa: existingPreg.dpa || (existingPreg.ddr ? calculateDPA(existingPreg.ddr) : ''),
        gestationalAgeWeeks: existingPreg.ddr ? calculateGestationalAge(existingPreg.ddr) : (existingPreg.gestationalAgeWeeks || 0),
        pregnancyType: existingPreg.pregnancyType || 'SINGLE',
        gestity: existingPreg.gestity || 1,
        parity: existingPreg.parity || 0,
        previousMiscarriages: existingPreg.previousMiscarriages || 0,
        previousNeonatalDeaths: existingPreg.previousNeonatalDeaths || 0,
        previousCesareans: existingPreg.previousCesareans || 0,
        previousComplications: existingPreg.previousComplications || '',
        obstetricalHistory: existingPreg.obstetricalHistory || ''
      });

      // Prepare default new visit with correctly computed sequential number
      const nextNum = calculatedNextVisitNumber;
      setVisitForm(prev => ({
        ...prev,
        visitNumber: nextNum,
        motif: `Consultation Prénatale CPN ${nextNum}`
      }));
    } else {
      setSelectedPregnancy(null);
      setPregnancyForm({
        ddr: '',
        dpa: '',
        gestationalAgeWeeks: 0,
        pregnancyType: 'SINGLE',
        gestity: 1,
        parity: 0,
        previousMiscarriages: 0,
        previousNeonatalDeaths: 0,
        previousCesareans: 0,
        previousComplications: '',
        obstetricalHistory: 'Première consultation prénatale'
      });
      setVisitForm(prev => ({
        ...prev,
        visitNumber: 1,
        motif: 'Consultation Prénatale CPN 1'
      }));
    }
  }, [selectedPatient, activePregnancies, calculatedNextVisitNumber]);

  // Handle patient directory search
  const handleSearchPatient = async (term: string) => {
    setPatientSearch(term);
    if (!term.trim() || term.length < 2) {
      setPatientSearchResults([]);
      return;
    }

    setIsSearchingPatient(true);
    try {
      const q = query(collection(db, 'patients'));
      const unsub = onSnapshot(q, (snapshot) => {
        const patients = snapshot.docs
          .map(doc => ({ id: doc.id, ...doc.data() }))
          .filter(p => belongsToTenant(p, activeTenantId));
        const filtered = patients.filter((p: any) => {
          const full = `${p.lastName || ''} ${p.firstName || ''} ${p.phone || ''} ${p.id || ''} ${p.dmeId || ''}`.toLowerCase();
          return full.includes(term.toLowerCase());
        });
        setPatientSearchResults(filtered.slice(0, 6));
        setIsSearchingPatient(false);
      });
      return () => unsub();
    } catch (e) {
      console.warn('Patient search error:', e);
      setIsSearchingPatient(false);
    }
  };

  // Change DDR -> recalculate term & DPA
  const handleDdrChange = (val: string) => {
    const weeks = calculateGestationalAge(val);
    const dpaVal = calculateDPA(val);
    setPregnancyForm(prev => ({
      ...prev,
      ddr: val,
      gestationalAgeWeeks: weeks,
      dpa: dpaVal
    }));
  };

  // Filtered DB Lab exams for searchable CPN picker (evaluates pregnant-woman exemption rules live)
  const filteredDbLabExams = useMemo(() => {
    const q = examSearch.trim().toLowerCase();
    const source = q
      ? dbLabExams.filter(
          (e) =>
            e.name.toLowerCase().includes(q) ||
            e.category.toLowerCase().includes(q) ||
            (e.code || '').toLowerCase().includes(q)
        )
      : dbLabExams;
    return source.slice(0, 16);
  }, [dbLabExams, examSearch]);

  // Filtered DB Pharmacy medications for searchable CPN picker
  const filteredDbMeds = useMemo(() => {
    const q = medSearch.trim().toLowerCase();
    if (!q) return dbMeds.slice(0, 10);
    return dbMeds
      .filter(
        (m) =>
          m.name.toLowerCase().includes(q) ||
          m.dosage.toLowerCase().includes(q) ||
          (m.form || '').toLowerCase().includes(q)
      )
      .slice(0, 12);
  }, [dbMeds, medSearch]);

  const computeEffectiveExamPrice = (exam: CpnDbLabExam) => {
    const evalRes = evaluateActExemption(exam, {
      age: selectedPatient?.age,
      birthDate: selectedPatient?.birthDate,
      gender: 'F',
      isPregnant: true,
      serviceName: 'Maternité CPN',
      department: 'Maternité',
    });
    return {
      effectivePrice: evalRes.effectivePrice,
      originalPrice: evalRes.originalPrice,
      isExempt: evalRes.isExempt,
      exemptionReason: evalRes.reason,
    };
  };

  // Toggle DB Exam in prescription list (Labo Interne)
  const toggleExam = (exam: CpnDbLabExam) => {
    const exists = selectedExams.some(
      (e) =>
        (e.acte_id && e.acte_id === exam.id) ||
        (e.id === exam.id && !e.est_externe) ||
        (e.name.toLowerCase() === exam.name.toLowerCase() && !e.est_externe)
    );
    if (exists) {
      setSelectedExams(
        selectedExams.filter(
          (e) =>
            !(
              (e.acte_id && e.acte_id === exam.id) ||
              (e.id === exam.id && !e.est_externe) ||
              (e.name.toLowerCase() === exam.name.toLowerCase() && !e.est_externe)
            )
        )
      );
    } else {
      const pricing = computeEffectiveExamPrice(exam);
      setSelectedExams([
        ...selectedExams,
        {
          id: exam.id,
          acte_id: exam.id,
          name: exam.name,
          category: exam.category || 'Laboratoire',
          price: pricing.effectivePrice,
          originalPrice: pricing.originalPrice,
          isExempt: pricing.isExempt,
          exemptionReason: pricing.exemptionReason,
          est_externe: false,
          isExternal: false,
        },
      ]);
    }
  };

  // Add Free-Text Custom Exam (strictly isolated: est_externe = true, no price, excluded from Labo & Caisse)
  const addCustomExam = () => {
    const trimmed = customExamName.trim();
    if (!trimmed) return;
    if (selectedExams.some((e) => e.name.toLowerCase() === trimmed.toLowerCase())) {
      setCustomExamName('');
      return;
    }
    setSelectedExams([
      ...selectedExams,
      {
        id: `ext-exam-${Date.now()}`,
        name: trimmed,
        category: 'Externe / Hors système',
        price: 0,
        est_externe: true,
        isExternal: true,
      },
    ]);
    setCustomExamName('');
  };

  const removeExam = (examIdOrName: string) => {
    setSelectedExams(
      selectedExams.filter((e) => e.id !== examIdOrName && e.name !== examIdOrName)
    );
  };

  // Select a medication from real pharmacy_inventory
  const handleSelectDbMed = (med: CpnDbMed) => {
    setSelectedDbMed(med);
    setNewMedName(med.name);
    setNewMedDosage(med.dosage || med.form || '');
    setMedSearch('');
  };

  // Add Medication to prescription (Internal DB product OR External/Custom isolated item)
  const addMedication = (forceExternal = false) => {
    const trimmedName = newMedName.trim();
    if (!trimmedName) return;

    const matchedDb =
      !forceExternal &&
      (selectedDbMed && selectedDbMed.name.toLowerCase() === trimmedName.toLowerCase()
        ? selectedDbMed
        : dbMeds.find((m) => m.name.toLowerCase() === trimmedName.toLowerCase()) || null);

    const isExternal = forceExternal || !matchedDb;

    setPrescriptionsList([
      ...prescriptionsList,
      {
        id: matchedDb ? matchedDb.id : `ext-med-${Date.now()}`,
        produit_id: matchedDb ? matchedDb.id : undefined,
        name: matchedDb ? matchedDb.name : trimmedName,
        dosage: newMedDosage.trim() || matchedDb?.dosage || 'Standard',
        frequency: newMedFrequency.trim() || '1 prise/jour',
        duration: newMedDuration.trim() || '30 jours',
        quantity: Math.max(1, Number(newMedQuantity) || 1),
        price: isExternal ? 0 : Number(matchedDb?.price || 0),
        est_externe: isExternal,
        isExternal,
      },
    ]);
    setSelectedDbMed(null);
    setNewMedName('');
    setNewMedDosage('');
    setNewMedFrequency('');
    setNewMedDuration('');
    setNewMedQuantity(1);
  };

  const removeMedication = (index: number) => {
    setPrescriptionsList(prescriptionsList.filter((_, i) => i !== index));
  };

  // Load an existing visit into the active editor WITHOUT changing its visit number
  const handleLoadVisitForEditing = (visit: CPNVisit) => {
    setActiveVisitId(visit.id);
    setVisitForm({
      visitNumber: visit.visitNumber || 1,
      date: visit.date || new Date().toISOString().split('T')[0],
      time: visit.time || new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      motif: visit.motif || `Consultation Prénatale CPN ${visit.visitNumber || 1}`,
      weight: visit.weight || 60,
      bpSys: visit.bpSys || 110,
      bpDia: visit.bpDia || 70,
      pulse: visit.pulse || 78,
      temp: visit.temp || 36.8,
      respiratoryRate: visit.respiratoryRate || 18,
      spo2: visit.spo2 || 99,
      fundalHeight: visit.fundalHeight || 24,
      fetalMovements: (visit.fetalMovements as string) || 'Présents',
      bcf: visit.bcf || 140,
      presentation: visit.presentation || 'Céphalique',
      position: visit.position || 'Antérieure',
      edema: (visit.edema as string) || 'Absents',
      proteinuria: visit.proteinuria || 'Négative',
      glycemia: visit.glycemia || 0.85,
      obstetricalObservations: visit.obstetricalObservations || '',
      complaints: Array.isArray(visit.complaints) ? visit.complaints.join(', ') : (visit.complaints || ''),
      symptoms: visit.symptoms || '',
      clinicalNotes: visit.clinicalNotes || '',
      eventsSinceLastVisit: visit.eventsSinceLastVisit || '',
      obstetricalAntecedents: visit.obstetricalAntecedents || '',
      dietaryAdvice: visit.dietaryAdvice || '',
      supplementation: visit.supplementation || '',
      hygieneAdvice: visit.hygieneAdvice || '',
      surveillanceAdvice: visit.surveillanceAdvice || '',
      generalAdvice: visit.generalAdvice || '',
      conclusion: visit.conclusion || '',
      finalObservations: visit.finalObservations || '',
      diagnosis: visit.diagnosis || '',
      actionPlan: visit.actionPlan || '',
      nextVisitDate: visit.nextVisitDate || new Date(Date.now() + 28 * 24 * 3600 * 1000).toISOString().split('T')[0]
    });

    if (visit.prescribedExams && Array.isArray(visit.prescribedExams)) {
      setSelectedExams(visit.prescribedExams);
    }
    if (visit.prescriptions && Array.isArray(visit.prescriptions)) {
      setPrescriptionsList(visit.prescriptions);
    }

    setPatientSubTab('current_visit');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  // Reset to create a fresh new CPN
  const handleStartFreshVisit = () => {
    setActiveVisitId(null);
    const nextNum = calculatedNextVisitNumber;
    setVisitForm(prev => ({
      ...prev,
      visitNumber: nextNum,
      date: new Date().toISOString().split('T')[0],
      time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      motif: `Consultation Prénatale CPN ${nextNum}`,
      conclusion: 'Grossesse d’évolution favorable.',
      diagnosis: 'Grossesse mono-fœtale évolutive',
      actionPlan: 'Poursuite du suivi prénatal et supplémentation.'
    }));
    setSelectedExams([]);
    setPrescriptionsList([]);
    setSelectedDbMed(null);
    setPatientSubTab('current_visit');
  };

  // Save the entire CPN consultation
  const handleSaveCpn = async () => {
    if (isSaving) return;
    if (!selectedPatient) {
      alert('Veuillez sélectionner une patiente avant d’enregistrer.');
      return;
    }

    setIsSaving(true);
    try {
      const patientId = selectedPatient.id || selectedPatient.dmeId;
      const patientFullName = `${selectedPatient.lastName || ''} ${selectedPatient.firstName || ''}`.trim() || 'Patiente Maternité';
      const patientDossier = selectedPatient.dmeId || selectedPatient.id || '';
      const nowIso = new Date().toISOString();

      // 1. Ensure Pregnancy Dossier exists or create/update it
      let pregId = selectedPregnancy?.id;
      if (!pregId) {
        pregId = `PREG-${Date.now()}`;
        const newPregnancyDoc: PregnancyDossier = {
          id: pregId,
          patientId: patientId,
          patientName: patientFullName,
          patientDossierNum: patientDossier,
          patientAge: selectedPatient.age,
          gestity: Number(pregnancyForm.gestity) || 1,
          parity: Number(pregnancyForm.parity) || 0,
          previousMiscarriages: Number(pregnancyForm.previousMiscarriages) || 0,
          previousNeonatalDeaths: Number(pregnancyForm.previousNeonatalDeaths) || 0,
          previousCesareans: Number(pregnancyForm.previousCesareans) || 0,
          previousComplications: pregnancyForm.previousComplications,
          obstetricalHistory: pregnancyForm.obstetricalHistory || 'Grossesse enregistrée',
          pregnancyType: pregnancyForm.pregnancyType,
          ddr: pregnancyForm.ddr,
          dpa: pregnancyForm.dpa,
          gestationalAgeWeeks: Number(pregnancyForm.gestationalAgeWeeks) || 0,
          riskFactors: [],
          status: 'A_JOUR',
          cpnCount: 1,
          lastCpnDate: visitForm.date,
          createdAt: nowIso,
          updatedAt: nowIso
        };
        await setDoc(doc(db, 'pregnancy_dossiers', pregId), sanitizeData(stampTenantData(newPregnancyDoc, user, establishment)));
        setSelectedPregnancy(newPregnancyDoc);
      } else {
        const updatedCount = activeVisitId 
          ? (selectedPregnancy.cpnCount || currentPregnancyVisits.length) 
          : (currentPregnancyVisits.length + 1);

        await updateDoc(doc(db, 'pregnancy_dossiers', pregId), sanitizeData({
          gestity: Number(pregnancyForm.gestity) || 1,
          parity: Number(pregnancyForm.parity) || 0,
          previousMiscarriages: Number(pregnancyForm.previousMiscarriages) || 0,
          previousNeonatalDeaths: Number(pregnancyForm.previousNeonatalDeaths) || 0,
          previousCesareans: Number(pregnancyForm.previousCesareans) || 0,
          previousComplications: pregnancyForm.previousComplications,
          obstetricalHistory: pregnancyForm.obstetricalHistory,
          pregnancyType: pregnancyForm.pregnancyType,
          ddr: pregnancyForm.ddr,
          dpa: pregnancyForm.dpa,
          gestationalAgeWeeks: Number(pregnancyForm.gestationalAgeWeeks) || 0,
          cpnCount: updatedCount,
          lastCpnDate: visitForm.date,
          updatedAt: nowIso
        }));
      }

      // 2. Save CPN Visit Document in 'cpn_visits'
      const visitId = activeVisitId || `CPN-${Date.now()}`;
      const cpnVisitDoc: CPNVisit = {
        id: visitId,
        pregnancyId: pregId,
        patientId: patientId,
        patientName: patientFullName,
        patientDossierNum: patientDossier,
        patientAge: selectedPatient.age,
        date: visitForm.date,
        time: visitForm.time,
        visitNumber: visitForm.visitNumber,
        status: 'VALIDEE',
        week: Number(pregnancyForm.gestationalAgeWeeks) || 0,
        motif: visitForm.motif,
        complaints: visitForm.complaints ? [visitForm.complaints] : [],
        symptoms: visitForm.symptoms,
        clinicalNotes: visitForm.clinicalNotes,
        eventsSinceLastVisit: visitForm.eventsSinceLastVisit,
        bpSys: Number(visitForm.bpSys) || 120,
        bpDia: Number(visitForm.bpDia) || 80,
        weight: Number(visitForm.weight) || 60,
        temp: Number(visitForm.temp) || 37,
        pulse: Number(visitForm.pulse) || 75,
        respiratoryRate: Number(visitForm.respiratoryRate) || 18,
        spo2: Number(visitForm.spo2) || 98,
        fundalHeight: Number(visitForm.fundalHeight) || 0,
        bcf: Number(visitForm.bcf) || 140,
        fetalMovements: visitForm.fetalMovements,
        presentation: visitForm.presentation,
        position: visitForm.position,
        edema: visitForm.edema,
        proteinuria: visitForm.proteinuria,
        glycemia: Number(visitForm.glycemia) || 0,
        obstetricalObservations: visitForm.obstetricalObservations,
        obstetricalAntecedents: pregnancyForm.obstetricalHistory,
        prescribedExams: selectedExams,
        prescriptions: prescriptionsList,
        dietaryAdvice: visitForm.dietaryAdvice,
        supplementation: visitForm.supplementation,
        hygieneAdvice: visitForm.hygieneAdvice,
        surveillanceAdvice: visitForm.surveillanceAdvice,
        generalAdvice: visitForm.generalAdvice,
        conclusion: visitForm.conclusion,
        finalObservations: visitForm.finalObservations,
        diagnosis: visitForm.diagnosis,
        actionPlan: visitForm.actionPlan,
        nextVisitDate: visitForm.nextVisitDate,
        userId: user.id || 'maternity_user',
        userName: user.name || 'Sage-femme',
        practitionerId: user.id || 'maternity_user',
        practitionerName: user.name || user.username || 'Sage-femme',
        practitionerRole: user.role || 'SAGE_FEMME',
        performedBy: user.name || user.username || 'Sage-femme',
        performedById: user.id || '',
        createdAt: nowIso
      };

      await setDoc(doc(db, 'cpn_visits', visitId), sanitizeData(stampTenantData(cpnVisitDoc, user, establishment)), { merge: true });
      deductConsumablesForAct({
        actName: 'Consultation Prénatale (CPN)',
        user,
        moduleSource: 'Maternité (CPN)'
      }).catch(() => {});

      // 3. Integration with Laboratory (`lab_requests`) + Caisse (`payment_requests`)
      // STRICT ISOLATION: Only internal DB exams (!est_externe && !isExternal) are routed to Laboratoire & Caisse
      const internalExams = selectedExams.filter((e) => !e.est_externe && !e.isExternal);
      if (internalExams.length > 0) {
        const labRequestId = `LAB-CPN-${Date.now()}`;
        const labTotal = internalExams.reduce((sum, e) => sum + (Number(e.price) || 0), 0);
        await setDoc(doc(db, 'lab_requests', labRequestId), sanitizeData(stampTenantData({
          id: labRequestId,
          visite_id: selectedPatient?.visite_id || '',
          patientId: patientId,
          patientName: patientFullName,
          consultationId: visitId,
          cpnId: visitId,
          prescriberId: user.id || 'maternity',
          prescriberName: user.name || 'Sage-femme',
          practitionerId: user.id || 'maternity',
          practitionerName: user.name || 'Sage-femme',
          practitionerRole: user.role || 'SAGE_FEMME',
          department: 'Maternité',
          requestingService: 'Maternité (CPN)',
          date: nowIso,
          status: 'en attente',
          priority: 'normal',
          exams: internalExams.map(e => ({
            id: e.acte_id || e.id,
            acte_id: e.acte_id || e.id,
            name: e.name,
            category: e.category || 'CPN',
            price: Number(e.price) || 0,
            urgent: false,
            est_externe: false,
            practitionerId: user.id || 'maternity',
            practitionerName: user.name || 'Sage-femme'
          })),
          totalAmount: labTotal,
          billingStatus: labTotal > 0 ? 'pending' : 'exonéré',
          createdAt: nowIso
        }, user, establishment)));

        if (labTotal > 0) {
          const invoiceId = `PR-LAB-${Date.now()}`;
          const labPartnerEval = await resolvePatientPartnerAndPricing({
            tenantId: activeTenantId,
            patientId,
            visiteId: selectedPatient?.visite_id || '',
            patientRecord: selectedPatient,
            moduleCode: 'LABORATOIRE',
            prixInitial: labTotal,
          });
          const labPricing = labPartnerEval.pricing;
          const finalLabTotal = labPricing ? labPricing.net_a_payer_patient : labTotal;
          const labInvoice: any = {
            id: invoiceId,
            visite_id: selectedPatient?.visite_id || '',
            patientId: patientId,
            patientName: patientFullName,
            requestingService: 'Maternité',
            sourceModule: 'Maternité',
            type: 'LABORATOIRE',
            items: internalExams.map((e, idx) => ({
              id: `item-lab-${invoiceId}-${idx}`,
              acte_id: e.acte_id || e.id,
              name: `Examen Lab CPN : ${e.name}`,
              quantity: 1,
              unitPrice: Number(e.price) || 0,
              totalPrice: Number(e.price) || 0,
              practitionerId: user.id || 'maternity',
              practitionerName: user.name || 'Sage-femme',
              practitionerRole: user.role || 'SAGE_FEMME'
            })),
            totalAmount: finalLabTotal,
            amountPaid: 0,
            status: finalLabTotal <= 0 ? 'PAID' : 'PENDING',
            ...(labPricing
              ? {
                  partenaire_id: labPricing.partenaire_id,
                  partenaire_nom: labPricing.partenaire_nom,
                  partenaire_code: labPricing.partenaire_code,
                  partenaire_matricule: labPartnerEval.matricule || '',
                  mode_avantage: labPricing.mode_avantage,
                  partenaire_module_code: 'LABORATOIRE',
                  prix_unitaire_initial: labPricing.prix_unitaire_initial,
                  taux_avantage_applique: labPricing.taux_avantage_applique,
                  montant_avantage: labPricing.montant_avantage,
                  net_a_payer_patient: labPricing.net_a_payer_patient,
                }
              : {}),
            createdAt: nowIso,
            createdBy: user.name || 'Sage-femme',
            createdById: user.id || '',
            practitionerId: user.id || '',
            practitionerName: user.name || 'Sage-femme',
            practitionerRole: user.role || 'SAGE_FEMME',
            requestedBy: user.name || 'Sage-femme',
            requestedById: user.id || ''
          };
          await setDoc(doc(db, 'payment_requests', invoiceId), sanitizeData(stampTenantData(labInvoice, user, establishment)));
        }
      }

      // 4. Integration with Pharmacy (`pending_prescriptions`) + Caisse (`payment_requests`)
      // STRICT ISOLATION: Only internal pharmacy products (!est_externe && !isExternal) route to Pharmacie & Caisse
      const internalMeds = prescriptionsList.filter((p) => !p.est_externe && !p.isExternal);
      if (internalMeds.length > 0) {
        const prescId = `RX-CPN-${Date.now()}`;
        await setDoc(doc(db, 'pending_prescriptions', prescId), sanitizeData(stampTenantData({
          id: prescId,
          visite_id: selectedPatient?.visite_id || '',
          patientId: patientId,
          patientName: patientFullName,
          consultationId: visitId,
          cpnId: visitId,
          prescriberName: user.name || 'Sage-femme',
          prescriberId: user.id || '',
          practitionerId: user.id || '',
          practitionerName: user.name || 'Sage-femme',
          practitionerRole: user.role || 'SAGE_FEMME',
          sourceService: 'Maternité',
          date: nowIso,
          items: internalMeds.map(p => ({
            id: p.produit_id || p.id,
            produit_id: p.produit_id || p.id,
            name: p.name,
            dosage: p.dosage,
            frequency: p.frequency,
            duration: p.duration,
            quantity: p.quantity || 1,
            price: Number(p.price) || 0,
            est_externe: false,
            practitionerId: user.id || '',
            practitionerName: user.name || 'Sage-femme'
          })),
          status: 'pending',
          createdAt: nowIso
        }, user, establishment)));

        const medsTotal = internalMeds.reduce((sum, p) => sum + ((Number(p.price) || 0) * (p.quantity || 1)), 0);
        if (medsTotal > 0) {
          const pharmInvoiceId = `PR-PHARM-${Date.now()}`;
          const medsPartnerEval = await resolvePatientPartnerAndPricing({
            tenantId: activeTenantId,
            patientId,
            visiteId: selectedPatient?.visite_id || '',
            patientRecord: selectedPatient,
            moduleCode: 'PHARMACIE',
            prixInitial: medsTotal,
          });
          const medsPricing = medsPartnerEval.pricing;
          const finalMedsTotal = medsPricing ? medsPricing.net_a_payer_patient : medsTotal;
          const pharmInvoice: any = {
            id: pharmInvoiceId,
            visite_id: selectedPatient?.visite_id || '',
            patientId: patientId,
            patientName: patientFullName,
            requestingService: 'Maternité',
            sourceModule: 'Maternité',
            type: 'PHARMACIE',
            items: internalMeds.map((p, idx) => ({
              id: `item-rx-${pharmInvoiceId}-${idx}`,
              produit_id: p.produit_id || p.id,
              name: `Médicament CPN : ${p.name}${p.dosage ? ` ${p.dosage}` : ''}`,
              quantity: p.quantity || 1,
              unitPrice: Number(p.price) || 0,
              totalPrice: (Number(p.price) || 0) * (p.quantity || 1),
              practitionerId: user.id || '',
              practitionerName: user.name || 'Sage-femme',
              practitionerRole: user.role || 'SAGE_FEMME'
            })),
            totalAmount: finalMedsTotal,
            amountPaid: 0,
            status: finalMedsTotal <= 0 ? 'PAID' : 'PENDING',
            ...(medsPricing
              ? {
                  partenaire_id: medsPricing.partenaire_id,
                  partenaire_nom: medsPricing.partenaire_nom,
                  partenaire_code: medsPricing.partenaire_code,
                  partenaire_matricule: medsPartnerEval.matricule || '',
                  mode_avantage: medsPricing.mode_avantage,
                  partenaire_module_code: 'PHARMACIE',
                  prix_unitaire_initial: medsPricing.prix_unitaire_initial,
                  taux_avantage_applique: medsPricing.taux_avantage_applique,
                  montant_avantage: medsPricing.montant_avantage,
                  net_a_payer_patient: medsPricing.net_a_payer_patient,
                }
              : {}),
            createdAt: nowIso,
            createdBy: user.name || 'Sage-femme',
            createdById: user.id || '',
            practitionerId: user.id || '',
            practitionerName: user.name || 'Sage-femme',
            practitionerRole: user.role || 'SAGE_FEMME',
            requestedBy: user.name || 'Sage-femme',
            requestedById: user.id || ''
          };
          await setDoc(doc(db, 'payment_requests', pharmInvoiceId), sanitizeData(stampTenantData(pharmInvoice, user, establishment)));
        }
      }

      // 5. Update patient queue status if present
      if (selectedPatient.queueDocId) {
        try {
          await updateDoc(doc(db, 'service_queues', selectedPatient.queueDocId), sanitizeData({
            status: 'ready_for_discharge',
            completedAt: nowIso
          }));
        } catch (queueErr) {
          console.warn('Queue update warning:', queueErr);
        }
      }

      setSaveSuccessMessage(`La CPN n° ${visitForm.visitNumber} a été enregistrée et validée pour ${patientFullName}.`);
      setAppointmentDate(visitForm.nextVisitDate || appointmentDate);
      setShowAppointmentModal(true);

      // Reset active editing ID
      setActiveVisitId(null);

    } catch (err) {
      console.error('Erreur lors de l’enregistrement de la CPN:', err);
      alert('Une erreur est survenue lors de l’enregistrement de la consultation.');
    } finally {
      setIsSaving(false);
    }
  };

  // Schedule Next CPN Appointment in 'appointments'
  const handleScheduleAppointment = async () => {
    if (isScheduling) return;
    if (!selectedPatient) return;
    setIsScheduling(true);
    try {
      const patientId = selectedPatient.id || selectedPatient.dmeId;
      const patientFullName = `${selectedPatient.lastName || ''} ${selectedPatient.firstName || ''}`.trim();
      const apptId = `APPT-${Date.now()}`;

      await setDoc(doc(db, 'appointments', apptId), sanitizeData(stampTenantData({
        id: apptId,
        patientId: patientId,
        patient: patientFullName,
        age: selectedPatient.age ? String(selectedPatient.age) : '',
        gender: 'F',
        reason: appointmentReason || `CPN n° ${(visitForm.visitNumber || 1) + 1}`,
        doctor: user.name || 'Sage-femme Maternité',
        service: 'Maternité',
        type: 'CPN',
        date: appointmentDate,
        time: appointmentTime,
        status: 'PENDING',
        createdAt: new Date().toISOString()
      }, user, establishment)));

      window.dispatchEvent(new CustomEvent('app-notification', {
        detail: `Rendez-vous CPN programmé pour le ${new Date(appointmentDate).toLocaleDateString('fr-FR')} à ${appointmentTime}.`
      }));

      setShowAppointmentModal(false);
      setPatientSubTab('previous_visits');
    } catch (err) {
      console.error('Erreur programmation RDV:', err);
      alert('Erreur lors de la programmation du rendez-vous.');
    } finally {
      setIsScheduling(false);
    }
  };

  // Clinical term status helper for header
  const pregnancyTermDisplay = useMemo(() => {
    const ddr = pregnancyForm.ddr || selectedPregnancy?.ddr;
    if (!ddr) return { text: 'Non calculable', badge: 'bg-slate-100 text-slate-600' };
    const weeks = calculateGestationalAge(ddr);
    if (weeks <= 0) return { text: 'Non calculable', badge: 'bg-slate-100 text-slate-600' };
    if (weeks >= 37 && weeks <= 41) {
      return { text: `${weeks} SA (À terme)`, badge: 'bg-emerald-100 text-emerald-800 border border-emerald-200' };
    }
    if (weeks > 41) {
      return { text: `${weeks} SA (Terme dépassé)`, badge: 'bg-rose-100 text-rose-800 border border-rose-200' };
    }
    return { text: `${weeks} SA (Grossesse évolutive)`, badge: 'bg-pink-100 text-pink-800 border border-pink-200' };
  }, [pregnancyForm.ddr, selectedPregnancy?.ddr]);

  return (
    <div className="space-y-6">
      {/* =========================================================================
          CONDITION 1: AUCUNE PATIENTE OUVERTE -> ÉCRAN D'ACCUEIL & SÉLECTION
          ========================================================================= */}
      {!selectedPatient ? (
        <div className="space-y-6">
          {/* Hero Banner Recherche & Sélection Patiente */}
          <div className="bg-white rounded-3xl border border-slate-200 p-8 shadow-sm text-center">
            <div className="w-16 h-16 rounded-3xl bg-pink-50 text-pink-600 flex items-center justify-center mx-auto mb-4 shadow-xs">
              <Stethoscope size={28} />
            </div>
            <h3 className="text-xl font-black text-slate-900 mb-1">Espace de Suivi Obstétrical & CPN</h3>
            <p className="text-xs text-slate-500 mb-6 max-w-lg mx-auto">
              Sélectionnez une patiente pour ouvrir son dossier obstétrical et accéder à son historique, ses consultations précédentes et sa CPN en cours.
            </p>

            {/* Barre de recherche patiente */}
            <div className="max-w-md mx-auto relative mb-4">
              <Search size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                placeholder="Rechercher par nom, prénom, N° dossier/DME..."
                value={patientSearch}
                onChange={e => handleSearchPatient(e.target.value)}
                className="w-full pl-10 pr-4 py-3 bg-slate-50 border border-slate-200 rounded-2xl text-xs font-semibold outline-none focus:border-pink-500 focus:bg-white transition-all shadow-xs"
              />
            </div>

            {isSearchingPatient && <p className="text-xs text-slate-400 animate-pulse">Recherche dans la base patiente...</p>}

            {patientSearchResults.length > 0 && (
              <div className="max-w-md mx-auto border border-slate-200 rounded-2xl overflow-hidden divide-y divide-slate-100 bg-white shadow-xl text-left">
                {patientSearchResults.map(p => (
                  <div
                    key={p.id}
                    onClick={() => {
                      setSelectedPatient(p);
                      setPatientSearchResults([]);
                    }}
                    className="p-3.5 hover:bg-pink-50/60 cursor-pointer flex justify-between items-center transition-colors"
                  >
                    <div>
                      <p className="font-bold text-slate-900 text-xs">{p.lastName} {p.firstName}</p>
                      <p className="text-[10px] text-slate-400 font-mono">
                        Dossier N° {p.dmeId || p.id} {p.age ? `• ${p.age} ans` : ''} {p.phone ? `• ${p.phone}` : ''}
                      </p>
                    </div>
                    <button className="px-3 py-1.5 bg-pink-600 text-white rounded-xl text-xs font-bold hover:bg-pink-700 shadow-xs">
                      Ouvrir le dossier CPN
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Registre des Grossesses Actives pour Sélection Directe */}
          <div className="space-y-3">
            <div className="flex items-center justify-between px-1">
              <div>
                <h4 className="font-black text-slate-900 text-sm flex items-center gap-2">
                  <Baby className="text-pink-600" size={18} />
                  Dossiers de Grossesses Actives ({activePregnancies.filter(p => p.status !== 'TERMINEE').length})
                </h4>
                <p className="text-xs text-slate-500">Accès direct au dossier obstétrical individuel de chaque parturiente</p>
              </div>
            </div>

            {activePregnancies.filter(p => p.status !== 'TERMINEE').length === 0 ? (
              <div className="bg-white rounded-3xl border border-slate-200 p-8 text-center text-slate-400 text-xs">
                Aucune grossesse active répertoriée. Utilisez la recherche ci-dessus pour initialiser un dossier.
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {activePregnancies.filter(p => p.status !== 'TERMINEE').map(preg => {
                  const currentWeeks = preg.ddr ? calculateGestationalAge(preg.ddr) : preg.gestationalAgeWeeks;

                  return (
                    <div
                      key={preg.id}
                      className="bg-white rounded-3xl border border-slate-200 p-5 shadow-sm hover:border-pink-300 transition-all flex flex-col justify-between"
                    >
                      <div>
                        <div className="flex items-start justify-between gap-2 mb-3">
                          <div className="flex items-center gap-2.5">
                            <div className="w-10 h-10 rounded-2xl bg-pink-100 text-pink-600 flex items-center justify-center font-black text-xs">
                              {(preg.patientName?.[0] || 'P')}
                            </div>
                            <div>
                              <h4 className="font-bold text-slate-900 text-sm">{preg.patientName || 'Patiente'}</h4>
                              <p className="text-[10px] text-slate-400 font-mono">Dossier N° {preg.patientDossierNum || preg.patientId}</p>
                            </div>
                          </div>
                          <span className="px-2.5 py-1 bg-pink-50 text-pink-700 font-black text-xs rounded-xl">
                            {currentWeeks ? `${currentWeeks} SA` : 'En cours'}
                          </span>
                        </div>

                        <div className="bg-slate-50 rounded-2xl p-3 space-y-1 text-xs text-slate-600 mb-4">
                          <div className="flex justify-between">
                            <span className="text-slate-400">DDR :</span>
                            <span className="font-semibold">{preg.ddr ? new Date(preg.ddr).toLocaleDateString('fr-FR') : 'Non renseignée'}</span>
                          </div>
                          <div className="flex justify-between">
                            <span className="text-slate-400">DPA (Terme prévu) :</span>
                            <span className="font-semibold text-pink-700">{preg.dpa ? new Date(preg.dpa).toLocaleDateString('fr-FR') : 'Non renseignée'}</span>
                          </div>
                          <div className="flex justify-between">
                            <span className="text-slate-400">Gestité / Parité :</span>
                            <span className="font-semibold">G{preg.gestity} P{preg.parity}</span>
                          </div>
                          <div className="flex justify-between">
                            <span className="text-slate-400">CPN réalisées :</span>
                            <span className="font-bold text-emerald-600">{preg.cpnCount || 0} visite{(preg.cpnCount || 0) > 1 ? 's' : ''}</span>
                          </div>
                        </div>
                      </div>

                      <button
                        onClick={() => {
                          setSelectedPatient({
                            id: preg.patientId,
                            dmeId: preg.patientDossierNum || preg.patientId,
                            lastName: preg.patientName?.split(' ')[0] || '',
                            firstName: preg.patientName?.split(' ').slice(1).join(' ') || '',
                            age: preg.patientAge
                          });
                          setSelectedPregnancy(preg);
                          setPatientSubTab('current_visit');
                        }}
                        className="w-full py-2.5 bg-pink-600 text-white rounded-xl text-xs font-bold hover:bg-pink-700 flex items-center justify-center gap-1.5 cursor-pointer shadow-xs"
                      >
                        <Stethoscope size={14} />
                        Ouvrir le suivi CPN de la patiente
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      ) : (
        /* =========================================================================
           CONDITION 2: PATIENTE OUVERTE -> ESPACE DE SUIVI OBSTÉTRICAL CENTRÉ
           ========================================================================= */
        <div className="space-y-6 animate-in fade-in duration-200">
          
          {/* =======================================================================
              3.A. EN-TÊTE DU DOSSIER OBSTÉTRICAL
              ======================================================================= */}
          <div className="bg-white rounded-3xl border border-slate-200 p-6 shadow-sm relative overflow-hidden">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
              
              {/* Identité patiente & Dossier */}
              <div className="flex items-start gap-4">
                <div className="w-14 h-14 rounded-2xl bg-gradient-to-br from-pink-500 to-rose-600 text-white flex items-center justify-center font-black text-xl shadow-md shrink-0">
                  {selectedPatient.lastName?.[0] || 'P'}
                </div>
                <div>
                  <div className="flex items-center gap-2.5 flex-wrap">
                    <h2 className="text-lg font-black text-slate-900">
                      {selectedPatient.lastName || ''} {selectedPatient.firstName || ''}
                    </h2>
                    <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-pink-100 text-pink-700">
                      Dossier Obstétrical Actif
                    </span>
                  </div>

                  <div className="flex items-center gap-3 text-xs text-slate-500 mt-1 flex-wrap font-medium">
                    <span>
                      Identifiant : <strong className="text-slate-800 font-mono">{selectedPatient.id || selectedPatient.dmeId || 'Non renseigné'}</strong>
                    </span>
                    <span>•</span>
                    <span>
                      Dossier DME : <strong className="text-slate-800 font-mono">{selectedPatient.dmeId || selectedPregnancy?.patientDossierNum || 'Non renseigné'}</strong>
                    </span>
                    <span>•</span>
                    <span>
                      Âge : <strong className="text-slate-800">{selectedPatient.age ? `${selectedPatient.age} ans` : 'Non renseigné'}</strong>
                    </span>
                  </div>
                </div>
              </div>

              {/* Paramètres Clés de la Grossesse (DDR, Terme, DPA, Statut, CPN Active) */}
              <div className="flex items-center gap-3 flex-wrap">
                <div className="bg-slate-50 border border-slate-100 px-3.5 py-2 rounded-2xl text-xs">
                  <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">DDR (Référence)</span>
                  <span className="font-bold text-slate-800">
                    {pregnancyForm.ddr ? new Date(pregnancyForm.ddr).toLocaleDateString('fr-FR') : (selectedPregnancy?.ddr ? new Date(selectedPregnancy.ddr).toLocaleDateString('fr-FR') : 'Non renseigné')}
                  </span>
                </div>

                <div className="bg-slate-50 border border-slate-100 px-3.5 py-2 rounded-2xl text-xs">
                  <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">Terme (SA)</span>
                  <span className={`px-2 py-0.5 rounded-lg text-xs font-black inline-block mt-0.5 ${pregnancyTermDisplay.badge}`}>
                    {pregnancyTermDisplay.text}
                  </span>
                </div>

                <div className="bg-slate-50 border border-slate-100 px-3.5 py-2 rounded-2xl text-xs">
                  <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">DPA (Terme prévu)</span>
                  <span className="font-bold text-pink-700">
                    {pregnancyForm.dpa ? new Date(pregnancyForm.dpa).toLocaleDateString('fr-FR') : (selectedPregnancy?.dpa ? new Date(selectedPregnancy.dpa).toLocaleDateString('fr-FR') : 'Non renseigné')}
                  </span>
                </div>

                <div className="bg-pink-50/80 border border-pink-200 px-3.5 py-2 rounded-2xl text-xs">
                  <span className="text-[10px] font-black text-pink-600 uppercase tracking-wider block">CPN Active</span>
                  <span className="font-black text-pink-700">
                    CPN n° {visitForm.visitNumber}
                  </span>
                </div>

                {/* Actions globales sur la patiente */}
                <div className="flex items-center gap-1.5 pl-2 border-l border-slate-200">
                  {onAdmitForDelivery && (
                    <button
                      onClick={() => onAdmitForDelivery(selectedPatient, selectedPregnancy)}
                      className="px-3 py-2 bg-purple-600 hover:bg-purple-700 text-white rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 shadow-xs cursor-pointer"
                      title="Admettre la parturiente en Salle d'Accouchement"
                    >
                      <Baby size={14} />
                      Admettre en Accouchement
                    </button>
                  )}

                  <button
                    onClick={() => {
                      setSelectedPatient(null);
                      setSelectedPregnancy(null);
                      setActiveVisitId(null);
                      if (onClearInitialPatient) onClearInitialPatient();
                    }}
                    className="p-2 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-xl transition-colors cursor-pointer"
                    title="Fermer le dossier et changer de patiente"
                  >
                    <X size={18} />
                  </button>
                </div>

              </div>

            </div>
          </div>

          {/* =======================================================================
              3.B. MENU DE NAVIGATION PROPRE À LA PATIENTE (3 RUBRIQUES STRICTES)
              ======================================================================= */}
          <div className="bg-white rounded-2xl border border-slate-200 p-2 shadow-sm flex items-center gap-2 overflow-x-auto">
            <button
              onClick={() => setPatientSubTab('previous_visits')}
              className={`px-4 py-2.5 rounded-xl text-xs font-bold transition-all flex items-center gap-2 cursor-pointer ${
                patientSubTab === 'previous_visits'
                  ? 'bg-pink-600 text-white shadow-md shadow-pink-600/20'
                  : 'bg-slate-50 text-slate-700 hover:bg-slate-100'
              }`}
            >
              <History size={15} />
              1. Consultations précédentes
              <span className={`px-2 py-0.5 rounded-full text-[10px] font-black ${
                patientSubTab === 'previous_visits' ? 'bg-white/20 text-white' : 'bg-pink-100 text-pink-700'
              }`}>
                {currentPregnancyVisits.length}
              </span>
            </button>

            <button
              onClick={() => setPatientSubTab('current_visit')}
              className={`px-4 py-2.5 rounded-xl text-xs font-bold transition-all flex items-center gap-2 cursor-pointer ${
                patientSubTab === 'current_visit'
                  ? 'bg-pink-600 text-white shadow-md shadow-pink-600/20'
                  : 'bg-slate-50 text-slate-700 hover:bg-slate-100'
              }`}
            >
              <Stethoscope size={15} />
              2. Consultation en cours (CPN n° {visitForm.visitNumber})
              {activeVisitId ? (
                <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-amber-400 text-slate-900">
                  Édition
                </span>
              ) : (
                <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-emerald-400 text-slate-900">
                  Nouvelle
                </span>
              )}
            </button>

            <button
              onClick={() => setPatientSubTab('pregnancy_history')}
              className={`px-4 py-2.5 rounded-xl text-xs font-bold transition-all flex items-center gap-2 cursor-pointer ${
                patientSubTab === 'pregnancy_history'
                  ? 'bg-pink-600 text-white shadow-md shadow-pink-600/20'
                  : 'bg-slate-50 text-slate-700 hover:bg-slate-100'
              }`}
            >
              <TrendingUp size={15} />
              3. Historique de la grossesse (Chronologie)
              <span className={`px-2 py-0.5 rounded-full text-[10px] font-black ${
                patientSubTab === 'pregnancy_history' ? 'bg-white/20 text-white' : 'bg-slate-200 text-slate-700'
              }`}>
                {currentPregnancyVisits.length}
              </span>
            </button>
          </div>

          {/* =======================================================================
              RUBRIQUE 1 : CONSULTATIONS PRÉCÉDENTES DE LA GROSSESSE ACTIVE
              ======================================================================= */}
          {patientSubTab === 'previous_visits' && (
            <div className="space-y-4 animate-in fade-in duration-150">
              <div className="bg-white rounded-3xl border border-slate-200 p-6 shadow-sm flex items-center justify-between">
                <div>
                  <h3 className="text-base font-black text-slate-900 flex items-center gap-2">
                    <History className="text-pink-600" size={18} />
                    Consultations Prénatales Précédentes de la Grossesse
                  </h3>
                  <p className="text-xs text-slate-500">
                    Liste ordonnée de la plus récente à la plus ancienne ({visitsSortedDesc.length} visite{visitsSortedDesc.length > 1 ? 's' : ''})
                  </p>
                </div>

                <button
                  onClick={handleStartFreshVisit}
                  className="px-4 py-2 bg-pink-600 text-white rounded-xl text-xs font-bold hover:bg-pink-700 flex items-center gap-1.5 shadow-sm cursor-pointer"
                >
                  <Plus size={14} /> Démarrer la CPN n° {calculatedNextVisitNumber}
                </button>
              </div>

              {visitsSortedDesc.length === 0 ? (
                <div className="bg-white rounded-3xl border border-slate-200 p-12 text-center text-slate-400 space-y-3">
                  <Stethoscope size={36} className="mx-auto text-pink-300 opacity-60" />
                  <p className="text-sm font-bold text-slate-700">Aucune CPN précédente pour cette grossesse</p>
                  <p className="text-xs text-slate-400 max-w-sm mx-auto">
                    La patiente n'a pas encore de visite prénatale enregistrée pour ce dossier de grossesse.
                  </p>
                  <button
                    onClick={handleStartFreshVisit}
                    className="mt-2 px-5 py-2.5 bg-pink-600 hover:bg-pink-700 text-white rounded-xl text-xs font-bold shadow-sm"
                  >
                    Démarrer la première CPN (CPN n° 1)
                  </button>
                </div>
              ) : (
                <div className="space-y-3">
                  {visitsSortedDesc.map((visit) => (
                    <div
                      key={visit.id}
                      className="bg-white rounded-3xl border border-slate-200 p-5 shadow-sm hover:border-pink-200 transition-all flex flex-col md:flex-row items-start md:items-center justify-between gap-4"
                    >
                      <div className="space-y-2 flex-1">
                        <div className="flex items-center gap-3 flex-wrap">
                          <span className="px-3 py-1 rounded-xl bg-pink-100 text-pink-700 font-black text-xs">
                            CPN n° {visit.visitNumber || 1}
                          </span>
                          <span className="text-xs font-bold text-slate-900 flex items-center gap-1">
                            <Calendar size={13} className="text-slate-400" />
                            {visit.date ? new Date(visit.date).toLocaleDateString('fr-FR') : 'Date non renseignée'}
                            {visit.time && <span className="text-slate-400 text-[11px]">à {visit.time}</span>}
                          </span>
                          <span className="px-2 py-0.5 rounded-lg text-[10px] font-black uppercase bg-emerald-100 text-emerald-800 flex items-center gap-1">
                            <BadgeCheck size={12} /> {visit.status || 'Validée'}
                          </span>
                          <span className="text-xs text-slate-500 font-medium">
                            Praticien : <strong>{visit.userName || 'Sage-femme'}</strong>
                          </span>
                        </div>

                        {/* Paramètres cliniques résumés */}
                        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 bg-slate-50 p-3 rounded-2xl text-xs text-slate-700">
                          <div>
                            <span className="text-slate-400 text-[10px] block">Terme</span>
                            <span className="font-bold text-pink-600">{visit.week ? `${visit.week} SA` : '-'}</span>
                          </div>
                          <div>
                            <span className="text-slate-400 text-[10px] block">Tension Artérielle</span>
                            <span className="font-bold">{visit.bpSys}/{visit.bpDia} mmHg</span>
                          </div>
                          <div>
                            <span className="text-slate-400 text-[10px] block">Poids & HU</span>
                            <span className="font-bold">{visit.weight} kg • HU {visit.fundalHeight} cm</span>
                          </div>
                          <div>
                            <span className="text-slate-400 text-[10px] block">BCF (Cœur fœtal)</span>
                            <span className="font-bold text-emerald-600">{visit.bcf ? `${visit.bcf} bpm` : '-'}</span>
                          </div>
                          <div>
                            <span className="text-slate-400 text-[10px] block">Examens / Trait.</span>
                            <span className="font-bold">
                              {(visit.prescribedExams?.length || 0)} bilan(s) • {(visit.prescriptions?.length || 0)} méd.
                            </span>
                          </div>
                        </div>

                        {visit.conclusion && (
                          <p className="text-xs text-slate-600 italic bg-pink-50/40 px-3 py-1.5 rounded-xl border border-pink-100/50">
                            Conclusion : {visit.conclusion}
                          </p>
                        )}
                      </div>

                      {/* Actions sur la visite */}
                      <div className="flex items-center gap-2 self-end md:self-center shrink-0">
                        <button
                          onClick={() => setSelectedVisitModal(visit)}
                          className="px-3.5 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer"
                        >
                          <Eye size={13} />
                          Consulter
                        </button>

                        <button
                          onClick={() => handleLoadVisitForEditing(visit)}
                          className="px-3.5 py-2 bg-pink-50 hover:bg-pink-100 text-pink-700 border border-pink-200 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer"
                          title="Reprendre les données de cette consultation dans la zone en cours"
                        >
                          <Edit3 size={13} />
                          Charger / Modifier
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* =======================================================================
              RUBRIQUE 2 : CONSULTATION EN COURS (LE FORMULAIRE CLINIQUE CPN COMPLET)
              ======================================================================= */}
          {patientSubTab === 'current_visit' && (
            <div className="space-y-6 animate-in fade-in duration-150">
              
              {/* Bandeau d'état de la visite en cours */}
              <div className="bg-gradient-to-r from-pink-50 via-rose-50 to-pink-50 border border-pink-200 p-4 rounded-3xl flex items-center justify-between gap-4 flex-wrap">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-2xl bg-pink-600 text-white flex items-center justify-center font-black text-sm shadow-xs">
                    {visitForm.visitNumber}
                  </div>
                  <div>
                    <h3 className="text-sm font-black text-slate-900 flex items-center gap-2">
                      <span>CPN n° {visitForm.visitNumber} — Consultation en cours</span>
                      {activeVisitId && (
                        <span className="px-2 py-0.5 rounded-md text-[10px] font-black uppercase bg-amber-200 text-amber-900">
                          Mode Modification
                        </span>
                      )}
                    </h3>
                    <p className="text-xs text-slate-500">
                      Rattachée au dossier de grossesse N° <strong className="font-mono text-slate-700">{selectedPregnancy?.id || 'Nouveau'}</strong> • Patiente : <strong className="text-slate-800">{selectedPatient.lastName} {selectedPatient.firstName}</strong>
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  {activeVisitId && (
                    <button
                      onClick={handleStartFreshVisit}
                      className="px-3.5 py-2 bg-white border border-slate-200 text-slate-700 hover:bg-slate-50 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer"
                    >
                      <RotateCcw size={13} />
                      Repartir sur une nouvelle CPN (n° {calculatedNextVisitNumber})
                    </button>
                  )}
                  <span className="text-xs font-bold text-slate-400">
                    Date : <strong className="text-slate-800">{visitForm.date}</strong>
                  </span>
                </div>
              </div>

              {/* Form Card 1: Informations sur la grossesse & Antécédents obstétricaux */}
              <div className="bg-white rounded-3xl border border-slate-200 p-6 shadow-sm">
                <div className="flex items-center justify-between mb-4 border-b border-slate-100 pb-3">
                  <h3 className="text-sm font-black text-slate-900 uppercase tracking-wide flex items-center gap-2">
                    <Baby size={18} className="text-pink-600" />
                    Informations sur la Grossesse & Antécédents
                  </h3>
                  {selectedPregnancy && (
                    <span className="text-[10px] font-bold bg-pink-100 text-pink-700 px-2.5 py-1 rounded-lg">
                      Dossier Grossesse ({currentPregnancyVisits.length} CPN enregistrée{currentPregnancyVisits.length > 1 ? 's' : ''})
                    </span>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-4">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      DDR (Date des Dernières Règles)
                    </label>
                    <input
                      type="date"
                      value={pregnancyForm.ddr}
                      onChange={e => handleDdrChange(e.target.value)}
                      className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs outline-none focus:border-pink-500 font-medium"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      Terme / Âge Gestationnel (SA)
                    </label>
                    <div className="flex items-center gap-2">
                      <input
                        type="number"
                        min="1"
                        max="44"
                        value={pregnancyForm.gestationalAgeWeeks}
                        onChange={e => setPregnancyForm({ ...pregnancyForm, gestationalAgeWeeks: Number(e.target.value) })}
                        className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs outline-none focus:border-pink-500 font-bold text-pink-600"
                      />
                      <span className="text-xs font-bold text-slate-400">SA</span>
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      DPA (Date Prévue d'Accouchement)
                    </label>
                    <input
                      type="date"
                      value={pregnancyForm.dpa}
                      onChange={e => setPregnancyForm({ ...pregnancyForm, dpa: e.target.value })}
                      className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs outline-none focus:border-pink-500 font-medium"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      Type de Grossesse
                    </label>
                    <select
                      value={pregnancyForm.pregnancyType}
                      onChange={e => setPregnancyForm({ ...pregnancyForm, pregnancyType: e.target.value as any })}
                      className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs outline-none focus:border-pink-500 font-medium"
                    >
                      <option value="SINGLE">Grossesse Simple (1 fœtus)</option>
                      <option value="MULTIPLE">Grossesse Multiple (Jumeaux / +)</option>
                    </select>
                  </div>
                </div>

                {/* Section Antécédents Obstétricaux */}
                <div className="mt-6 pt-4 border-t border-slate-100">
                  <h4 className="text-xs font-black text-slate-400 uppercase tracking-widest mb-3">
                    Antécédents Obstétricaux (Gestité / Parité)
                  </h4>
                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 mb-1">Gestité (G)</label>
                      <input
                        type="number"
                        min="1"
                        value={pregnancyForm.gestity}
                        onChange={e => setPregnancyForm({ ...pregnancyForm, gestity: Number(e.target.value) })}
                        className="w-full p-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 mb-1">Parité (P)</label>
                      <input
                        type="number"
                        min="0"
                        value={pregnancyForm.parity}
                        onChange={e => setPregnancyForm({ ...pregnancyForm, parity: Number(e.target.value) })}
                        className="w-full p-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 mb-1">Fausses Couches</label>
                      <input
                        type="number"
                        min="0"
                        value={pregnancyForm.previousMiscarriages}
                        onChange={e => setPregnancyForm({ ...pregnancyForm, previousMiscarriages: Number(e.target.value) })}
                        className="w-full p-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 mb-1">Césariennes</label>
                      <input
                        type="number"
                        min="0"
                        value={pregnancyForm.previousCesareans}
                        onChange={e => setPregnancyForm({ ...pregnancyForm, previousCesareans: Number(e.target.value) })}
                        className="w-full p-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 mb-1">Décès néonatals</label>
                      <input
                        type="number"
                        min="0"
                        value={pregnancyForm.previousNeonatalDeaths}
                        onChange={e => setPregnancyForm({ ...pregnancyForm, previousNeonatalDeaths: Number(e.target.value) })}
                        className="w-full p-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800"
                      />
                    </div>
                  </div>

                  <div className="mt-3">
                    <input
                      type="text"
                      placeholder="Notes antécédents ou complications antérieures (ex: HTA gravidique en 2021, hémorragie...)"
                      value={pregnancyForm.previousComplications}
                      onChange={e => setPregnancyForm({ ...pregnancyForm, previousComplications: e.target.value })}
                      className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs outline-none focus:border-pink-500"
                    />
                  </div>
                </div>
              </div>

              {/* Form Card 2: Constantes & Examen Obstétrical & Symptômes */}
              <div className="bg-white rounded-3xl border border-slate-200 p-6 shadow-sm space-y-6">
                <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                  <h3 className="text-sm font-black text-slate-900 uppercase tracking-wide flex items-center gap-2">
                    <Activity size={18} className="text-pink-600" />
                    Données Cliniques de la Consultation (CPN {visitForm.visitNumber})
                  </h3>
                  <div className="flex items-center gap-2 text-xs">
                    <span className="text-slate-400 font-bold">Date de la visite :</span>
                    <input
                      type="date"
                      value={visitForm.date}
                      onChange={e => setVisitForm({ ...visitForm, date: e.target.value })}
                      className="p-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs font-bold"
                    />
                  </div>
                </div>

                {/* Constantes Maternelles */}
                <div>
                  <h4 className="text-xs font-black text-slate-400 uppercase tracking-widest mb-3 flex items-center gap-1.5">
                    <Scale size={14} className="text-slate-400" />
                    Constantes Maternelles
                  </h4>
                  <div className="grid grid-cols-2 sm:grid-cols-6 gap-3">
                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 mb-1">Poids (kg)</label>
                      <input
                        type="number"
                        step="0.1"
                        value={visitForm.weight}
                        onChange={e => setVisitForm({ ...visitForm, weight: Number(e.target.value) })}
                        className="w-full p-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 mb-1">TA Systolique</label>
                      <input
                        type="number"
                        value={visitForm.bpSys}
                        onChange={e => setVisitForm({ ...visitForm, bpSys: Number(e.target.value) })}
                        className="w-full p-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 mb-1">TA Diastolique</label>
                      <input
                        type="number"
                        value={visitForm.bpDia}
                        onChange={e => setVisitForm({ ...visitForm, bpDia: Number(e.target.value) })}
                        className="w-full p-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 mb-1">Pouls (bpm)</label>
                      <input
                        type="number"
                        value={visitForm.pulse}
                        onChange={e => setVisitForm({ ...visitForm, pulse: Number(e.target.value) })}
                        className="w-full p-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 mb-1">Température (°C)</label>
                      <input
                        type="number"
                        step="0.1"
                        value={visitForm.temp}
                        onChange={e => setVisitForm({ ...visitForm, temp: Number(e.target.value) })}
                        className="w-full p-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 mb-1">SpO2 (%)</label>
                      <input
                        type="number"
                        value={visitForm.spo2}
                        onChange={e => setVisitForm({ ...visitForm, spo2: Number(e.target.value) })}
                        className="w-full p-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold"
                      />
                    </div>
                  </div>
                </div>

                {/* Examen Obstétrical */}
                <div className="pt-4 border-t border-slate-100">
                  <h4 className="text-xs font-black text-slate-400 uppercase tracking-widest mb-3 flex items-center gap-1.5">
                    <Heart size={14} className="text-pink-500" />
                    Examen Obstétrical
                  </h4>
                  <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-4">
                    <div>
                      <label className="block text-xs font-bold text-slate-700 mb-1">
                        Hauteur Utérine (cm)
                      </label>
                      <input
                        type="number"
                        value={visitForm.fundalHeight}
                        onChange={e => setVisitForm({ ...visitForm, fundalHeight: Number(e.target.value) })}
                        className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-900"
                        placeholder="Ex: 28 cm"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-bold text-slate-700 mb-1">
                        Bruits du Cœur Fœtal (BCF bpm)
                      </label>
                      <input
                        type="number"
                        value={visitForm.bcf}
                        onChange={e => setVisitForm({ ...visitForm, bcf: Number(e.target.value) })}
                        className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-emerald-600"
                        placeholder="Ex: 140 bpm"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-bold text-slate-700 mb-1">
                        Mouvements Fœtaux
                      </label>
                      <select
                        value={visitForm.fetalMovements}
                        onChange={e => setVisitForm({ ...visitForm, fetalMovements: e.target.value })}
                        className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium"
                      >
                        <option value="Présents">Présents et vifs</option>
                        <option value="Diminués">Diminués (À surveiller)</option>
                        <option value="Absents">Absents (Urgence)</option>
                        <option value="Non perçus">Non encore perçus (&lt; 18 SA)</option>
                      </select>
                    </div>

                    <div>
                      <label className="block text-xs font-bold text-slate-700 mb-1">
                        Présentation Fœtale
                      </label>
                      <select
                        value={visitForm.presentation}
                        onChange={e => setVisitForm({ ...visitForm, presentation: e.target.value })}
                        className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium"
                      >
                        <option value="Céphalique">Céphalique (Tête en bas)</option>
                        <option value="Siège">Siège</option>
                        <option value="Transverse">Transverse / Oblique</option>
                        <option value="Indéterminée">Indéterminée (&lt; 28 SA)</option>
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mt-4">
                    <div>
                      <label className="block text-xs font-bold text-slate-700 mb-1">
                        Œdèmes des membres inférieurs
                      </label>
                      <select
                        value={visitForm.edema}
                        onChange={e => setVisitForm({ ...visitForm, edema: e.target.value })}
                        className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium"
                      >
                        <option value="Absents">Absents</option>
                        <option value="Discrets (+)">Discrets (+)</option>
                        <option value="Modérés (++)">Modérés (++)</option>
                        <option value="Majeurs (+++)">Majeurs (+++ à risque pré-éclampsie)</option>
                      </select>
                    </div>

                    <div>
                      <label className="block text-xs font-bold text-slate-700 mb-1">
                        Protéinurie (Bandelette Urinaire)
                      </label>
                      <select
                        value={visitForm.proteinuria}
                        onChange={e => setVisitForm({ ...visitForm, proteinuria: e.target.value })}
                        className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium"
                      >
                        <option value="Négative">Négative</option>
                        <option value="Traces">Traces</option>
                        <option value="+ (0.3g/L)">+ (0.3 g/L)</option>
                        <option value="++ (1g/L)">++ (1.0 g/L)</option>
                        <option value="+++ (3g/L)">+++ (3.0 g/L - Alerte)</option>
                      </select>
                    </div>

                    <div>
                      <label className="block text-xs font-bold text-slate-700 mb-1">
                        Glycémie capillaire (g/L)
                      </label>
                      <input
                        type="number"
                        step="0.01"
                        value={visitForm.glycemia}
                        onChange={e => setVisitForm({ ...visitForm, glycemia: Number(e.target.value) })}
                        className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold"
                        placeholder="0.85"
                      />
                    </div>
                  </div>
                </div>

                {/* Symptômes, Plaintes & Notes Cliniques (avec Dictée Vocale Directe) */}
                <div className="pt-4 border-t border-slate-100 space-y-4">
                  <div className="flex items-center justify-between gap-2">
                    <h4 className="text-xs font-black text-slate-400 uppercase tracking-widest">
                      Motif CPN, Plaintes &amp; Observations Cliniques
                    </h4>
                  </div>

                  {/* Champ principal d'observation clinique / Motif CPN avec dictée audio */}
                  <div>
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <label className="block text-xs font-bold text-slate-700">
                        Observation Clinique Principale &amp; Motif CPN
                      </label>
                      <VoiceDictationButton
                        currentValue={visitForm.clinicalNotes}
                        onTranscript={(txt) => setVisitForm((prev) => ({ ...prev, clinicalNotes: txt }))}
                        fieldLabel="Observation CPN"
                      />
                    </div>
                    <SmartAutocompleteTextarea
                      domain="maternite"
                      rows={3}
                      value={visitForm.clinicalNotes}
                      onValueChange={(val) => setVisitForm((prev) => ({ ...prev, clinicalNotes: val }))}
                      className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs outline-none focus:border-pink-500"
                      placeholder="Dictez ou saisissez les observations cliniques principales de cette CPN, le motif détaillé et l'examen..."
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <div className="flex items-center justify-between gap-2 mb-1">
                        <label className="block text-xs font-bold text-slate-700">Plaintes ou Symptômes exprimés</label>
                        <VoiceDictationButton
                          currentValue={visitForm.complaints}
                          onTranscript={(txt) => setVisitForm((prev) => ({ ...prev, complaints: txt }))}
                          fieldLabel="Plaintes CPN"
                        />
                      </div>
                      <SmartAutocompleteInput
                        domain="maternite"
                        value={visitForm.complaints}
                        onValueChange={(val) => setVisitForm((prev) => ({ ...prev, complaints: val }))}
                        className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs outline-none focus:border-pink-500"
                        placeholder="Ex: Douleurs pelviennes légères, nausées matinales, fatigue..."
                      />
                    </div>
                    <div>
                      <div className="flex items-center justify-between gap-2 mb-1">
                        <label className="block text-xs font-bold text-slate-700">Événements depuis la dernière visite</label>
                        <VoiceDictationButton
                          currentValue={visitForm.eventsSinceLastVisit}
                          onTranscript={(txt) => setVisitForm((prev) => ({ ...prev, eventsSinceLastVisit: txt }))}
                          fieldLabel="Événements CPN"
                        />
                      </div>
                      <SmartAutocompleteInput
                        domain="maternite"
                        value={visitForm.eventsSinceLastVisit}
                        onValueChange={(val) => setVisitForm((prev) => ({ ...prev, eventsSinceLastVisit: val }))}
                        className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs outline-none focus:border-pink-500"
                        placeholder="Ex: Épisode fébrile traité il y a 2 semaines, voyage..."
                      />
                    </div>
                  </div>
                </div>
              </div>

              {/* Form Card 3: Examens Complémentaires (Hybride Référentiels LABO + Externe Isolé + Aperçu Temps Réel) */}
              <div className="bg-white rounded-3xl border border-slate-200 p-6 shadow-sm space-y-4">
                <div className="flex items-center justify-between border-b border-slate-100 pb-3 flex-wrap gap-2">
                  <h3 className="text-sm font-black text-slate-900 uppercase tracking-wide flex items-center gap-2">
                    <Beaker size={18} className="text-blue-600" />
                    Bilans &amp; Examens Biologiques (Liaison Laboratoire)
                  </h3>
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-bold text-blue-600 bg-blue-50 px-2.5 py-1 rounded-xl">
                      {selectedExams.filter((e) => !e.est_externe && !e.isExternal).length} Labo Interne
                    </span>
                    {selectedExams.some((e) => e.est_externe || e.isExternal) && (
                      <span className="text-xs font-bold text-amber-700 bg-amber-50 border border-amber-200 px-2.5 py-1 rounded-xl">
                        {selectedExams.filter((e) => e.est_externe || e.isExternal).length} Externe
                      </span>
                    )}
                  </div>
                </div>

                {/* Recherche dans le Référentiel Laboratoire de l'établissement */}
                <div className="space-y-2.5">
                  <div className="relative">
                    <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                    <input
                      type="text"
                      placeholder="Rechercher un examen du Référentiel Laboratoire (ex: NFS, VIH, Glycémie, ECBU, Écho...)"
                      value={examSearch}
                      onChange={(e) => setExamSearch(e.target.value)}
                      className="w-full pl-9 pr-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium outline-none focus:border-blue-500"
                    />
                  </div>

                  {dbLabExams.length === 0 ? (
                    <div className="p-3 bg-slate-50 border border-dashed border-slate-200 rounded-2xl text-xs text-slate-500">
                      Aucun examen configuré dans les Référentiels Laboratoire de cet établissement. Vous pouvez ajouter des examens externes ci-dessous.
                    </div>
                  ) : filteredDbLabExams.length === 0 ? (
                    <div className="p-3 bg-slate-50 border border-slate-200 rounded-2xl text-xs text-slate-500">
                      Aucun examen trouvé pour « {examSearch} » dans le référentiel interne. Utilisez l'ajout externe ci-dessous si nécessaire.
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-2 max-h-56 overflow-y-auto pr-1">
                      {filteredDbLabExams.map((exam) => {
                        const isSelected = selectedExams.some(
                          (e) =>
                            (e.acte_id && e.acte_id === exam.id) ||
                            (e.id === exam.id && !e.est_externe) ||
                            (e.name.toLowerCase() === exam.name.toLowerCase() && !e.est_externe)
                        );
                        const pricing = computeEffectiveExamPrice(exam);
                        return (
                          <button
                            type="button"
                            key={exam.id}
                            onClick={() => toggleExam(exam)}
                            className={`p-2.5 rounded-2xl border text-left transition-all text-xs flex flex-col justify-between gap-1 cursor-pointer ${
                              isSelected
                                ? 'bg-blue-600 text-white border-blue-600 shadow-sm'
                                : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-blue-50/50 hover:border-blue-300'
                            }`}
                          >
                            <div className="flex items-start justify-between gap-1">
                              <span className="font-bold leading-snug line-clamp-2">{exam.name}</span>
                              {isSelected && <CheckCircle2 size={14} className="shrink-0 mt-0.5" />}
                            </div>
                            <div className="flex items-center justify-between gap-1 text-[10px]">
                              <span className={isSelected ? 'text-blue-100 truncate' : 'text-slate-400 truncate'}>
                                {exam.category}
                              </span>
                              <span className={`font-black shrink-0 ${
                                isSelected
                                  ? 'text-white'
                                  : pricing.isExempt
                                  ? 'text-emerald-600'
                                  : 'text-slate-700'
                              }`}>
                                {pricing.effectivePrice === 0
                                  ? 'Gratuit'
                                  : `${pricing.effectivePrice.toLocaleString('fr-FR')} ${currency}`}
                              </span>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Ajout d'un examen libre EXTERNE / HORS SYSTÈME (exclu Labo & Caisse, sans prix) */}
                <div className="p-3.5 bg-amber-50/70 border border-amber-200 rounded-2xl space-y-2">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <span className="text-[11px] font-black text-amber-900 uppercase tracking-wide">
                      Examen Externe / Hors système (non facturé à la Caisse ni transmis au Labo)
                    </span>
                    <span className="text-[10px] font-bold text-amber-700 bg-amber-100 px-2 py-0.5 rounded-full">
                      Dossier CPN &amp; Bilan imprimable uniquement
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      placeholder="Saisir un examen non référencé (ex: Caryotype, Écho 3D externe...)"
                      value={customExamName}
                      onChange={(e) => setCustomExamName(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          addCustomExam();
                        }
                      }}
                      className="flex-1 p-2.5 bg-white border border-amber-200 rounded-xl text-xs outline-none focus:border-amber-500"
                    />
                    <button
                      type="button"
                      onClick={addCustomExam}
                      disabled={!customExamName.trim()}
                      className="px-4 py-2.5 bg-amber-600 text-white font-bold text-xs rounded-xl hover:bg-amber-700 disabled:opacity-40 shrink-0 cursor-pointer"
                    >
                      + Ajouter (Externe)
                    </button>
                  </div>
                </div>

                {/* APERÇU DES EXAMENS SÉLECTIONNÉS (Live Preview Summary Panel) */}
                <div className="rounded-2xl border border-blue-200 bg-blue-50/40 p-4 space-y-3">
                  <div className="flex items-center justify-between flex-wrap gap-2">
                    <h4 className="text-xs font-black text-slate-900 uppercase tracking-wide flex items-center gap-1.5">
                      <Eye size={14} className="text-blue-600" />
                      Aperçu des examens sélectionnés ({selectedExams.length})
                    </h4>
                    {selectedExams.some((e) => !e.est_externe && !e.isExternal) && (
                      <span className="text-xs font-black text-blue-700">
                        Total Labo Interne :{' '}
                        {selectedExams
                          .filter((e) => !e.est_externe && !e.isExternal)
                          .reduce((sum, e) => sum + (Number(e.price) || 0), 0)
                          .toLocaleString('fr-FR')}{' '}
                        {currency}
                      </span>
                    )}
                  </div>

                  {selectedExams.length === 0 ? (
                    <p className="text-xs text-slate-500 italic">
                      Aucun examen sélectionné pour le moment. Sélectionnez un examen du référentiel ci-dessus ou ajoutez un examen externe.
                    </p>
                  ) : (
                    <div className="space-y-1.5">
                      {selectedExams.map((exam, idx) => {
                        const isExt = Boolean(exam.est_externe || exam.isExternal);
                        return (
                          <div
                            key={exam.id || `${exam.name}-${idx}`}
                            className={`flex items-center justify-between gap-3 px-3 py-2 rounded-xl border text-xs ${
                              isExt
                                ? 'bg-amber-50/80 border-amber-200'
                                : 'bg-white border-blue-100'
                            }`}
                          >
                            <div className="flex items-center gap-2 min-w-0 flex-wrap">
                              <span className="font-bold text-slate-900 truncate">{exam.name}</span>
                              {isExt ? (
                                <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-amber-100 text-amber-800 border border-amber-300 shrink-0">
                                  Externe / Hors système
                                </span>
                              ) : (
                                <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-blue-100 text-blue-800 border border-blue-200 shrink-0">
                                  Labo Interne
                                </span>
                              )}
                              {exam.exemptionReason && !isExt && (
                                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800 shrink-0">
                                  {exam.exemptionReason}
                                </span>
                              )}
                            </div>
                            <div className="flex items-center gap-2.5 shrink-0">
                              <span className={`font-black text-xs ${isExt ? 'text-amber-700 italic' : 'text-slate-800'}`}>
                                {isExt
                                  ? 'Sans tarif'
                                  : Number(exam.price || 0) === 0
                                  ? 'Gratuit (0)'
                                  : `${Number(exam.price).toLocaleString('fr-FR')} ${currency}`}
                              </span>
                              <button
                                type="button"
                                onClick={() => removeExam(exam.id || exam.name)}
                                className="p-1 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition-colors cursor-pointer"
                                title="Retirer cet examen"
                              >
                                <X size={14} />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>

              {/* Form Card 4: Prescriptions Médicamenteuses (Hybride Pharmacie DB + Externe Isolé) */}
              <div className="bg-white rounded-3xl border border-slate-200 p-6 shadow-sm space-y-4">
                <div className="flex items-center justify-between border-b border-slate-100 pb-3 flex-wrap gap-2">
                  <h3 className="text-sm font-black text-slate-900 uppercase tracking-wide flex items-center gap-2">
                    <Pill size={18} className="text-indigo-600" />
                    Prescriptions &amp; Supplémentations (Liaison Pharmacie)
                  </h3>
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-bold text-indigo-600 bg-indigo-50 px-2.5 py-1 rounded-xl">
                      {prescriptionsList.filter((m) => !m.est_externe && !m.isExternal).length} Pharmacie Interne
                    </span>
                    {prescriptionsList.some((m) => m.est_externe || m.isExternal) && (
                      <span className="text-xs font-bold text-amber-700 bg-amber-50 border border-amber-200 px-2.5 py-1 rounded-xl">
                        {prescriptionsList.filter((m) => m.est_externe || m.isExternal).length} Externe
                      </span>
                    )}
                  </div>
                </div>

                {/* Recherche directe dans le stock Pharmacie de l'établissement */}
                <div className="space-y-2">
                  <div className="relative">
                    <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                    <input
                      type="text"
                      placeholder="Rechercher un produit disponible en Pharmacie (ex: Fer, Acide folique, Paracétamol...)"
                      value={medSearch}
                      onChange={(e) => setMedSearch(e.target.value)}
                      className="w-full pl-9 pr-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium outline-none focus:border-indigo-500"
                    />
                  </div>

                  {medSearch.trim().length > 0 && (
                    <div className="border border-indigo-200 rounded-2xl bg-white shadow-sm overflow-hidden max-h-48 overflow-y-auto divide-y divide-slate-100">
                      {filteredDbMeds.length === 0 ? (
                        <div className="p-3 text-xs text-slate-500 flex items-center justify-between gap-2">
                          <span>Aucun produit « {medSearch} » en stock Pharmacie.</span>
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedDbMed(null);
                              setNewMedName(medSearch.trim());
                              setMedSearch('');
                            }}
                            className="px-2.5 py-1 bg-amber-100 text-amber-900 rounded-lg font-bold text-[11px] hover:bg-amber-200 cursor-pointer shrink-0"
                          >
                            Saisir comme Externe
                          </button>
                        </div>
                      ) : (
                        filteredDbMeds.map((med) => (
                          <button
                            key={med.id}
                            type="button"
                            onClick={() => handleSelectDbMed(med)}
                            className="w-full px-3.5 py-2.5 text-left hover:bg-indigo-50/70 flex items-center justify-between gap-2 text-xs cursor-pointer transition-colors"
                          >
                            <div className="min-w-0">
                              <span className="font-bold text-slate-900">{med.name}</span>
                              {med.dosage && <span className="text-slate-500 ml-1.5">{med.dosage}</span>}
                              <span className="ml-2 text-[10px] font-bold text-emerald-700 bg-emerald-50 px-1.5 py-0.5 rounded">
                                Stock: {med.stock} {med.unit}
                              </span>
                            </div>
                            <span className="font-black text-indigo-700 shrink-0">
                              {med.price.toLocaleString('fr-FR')} {currency}
                            </span>
                          </button>
                        ))
                      )}
                    </div>
                  )}
                </div>

                {/* Formulaire d'ajout (Interne si sélectionné en DB, sinon Externe / Hors système) */}
                <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-2xl space-y-2.5">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <span className="text-[11px] font-bold text-slate-700">
                      {selectedDbMed
                        ? `Produit Pharmacie sélectionné : ${selectedDbMed.name} (${selectedDbMed.price.toLocaleString('fr-FR')} ${currency})`
                        : 'Saisie libre (si hors stock Pharmacie → enregistré comme Externe / Hors système sans tarif)'}
                    </span>
                    {selectedDbMed && (
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedDbMed(null);
                          setNewMedName('');
                          setNewMedDosage('');
                        }}
                        className="text-[11px] font-bold text-slate-500 hover:text-rose-600 cursor-pointer"
                      >
                        Effacer sélection DB
                      </button>
                    )}
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-6 gap-2">
                    <input
                      type="text"
                      placeholder="Médicament..."
                      value={newMedName}
                      onChange={(e) => {
                        setNewMedName(e.target.value);
                        if (selectedDbMed && e.target.value.trim().toLowerCase() !== selectedDbMed.name.toLowerCase()) {
                          setSelectedDbMed(null);
                        }
                      }}
                      className="sm:col-span-2 p-2 bg-white border border-slate-200 rounded-xl text-xs outline-none focus:border-indigo-500"
                    />
                    <input
                      type="text"
                      placeholder="Posologie (ex: 1 cp/j)"
                      value={newMedFrequency}
                      onChange={(e) => setNewMedFrequency(e.target.value)}
                      className="p-2 bg-white border border-slate-200 rounded-xl text-xs outline-none focus:border-indigo-500"
                    />
                    <input
                      type="text"
                      placeholder="Durée (ex: 30j)"
                      value={newMedDuration}
                      onChange={(e) => setNewMedDuration(e.target.value)}
                      className="p-2 bg-white border border-slate-200 rounded-xl text-xs outline-none focus:border-indigo-500"
                    />
                    <input
                      type="number"
                      min={1}
                      placeholder="Qté"
                      value={newMedQuantity}
                      onChange={(e) => setNewMedQuantity(Math.max(1, Number(e.target.value) || 1))}
                      className="p-2 bg-white border border-slate-200 rounded-xl text-xs font-bold outline-none focus:border-indigo-500"
                    />
                    <button
                      type="button"
                      onClick={() => addMedication(false)}
                      disabled={!newMedName.trim()}
                      className={`p-2 font-bold text-xs rounded-xl cursor-pointer disabled:opacity-40 text-white ${
                        selectedDbMed ? 'bg-indigo-600 hover:bg-indigo-700' : 'bg-amber-600 hover:bg-amber-700'
                      }`}
                    >
                      {selectedDbMed ? '+ Pharmacie' : '+ Externe'}
                    </button>
                  </div>
                </div>

                {/* Liste des prescriptions */}
                {prescriptionsList.length === 0 ? (
                  <p className="text-xs text-slate-400 italic">
                    Aucun médicament prescrit pour cette consultation. Recherchez un produit en stock ou ajoutez une prescription externe.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {prescriptionsList.map((med, idx) => {
                      const isExt = Boolean(med.est_externe || med.isExternal);
                      return (
                        <div
                          key={med.id || idx}
                          className={`flex items-center justify-between gap-2 p-3 rounded-2xl border text-xs ${
                            isExt ? 'bg-amber-50/70 border-amber-200' : 'bg-slate-50 border-slate-200'
                          }`}
                        >
                          <div className="flex items-center gap-2 flex-wrap min-w-0">
                            <span className="font-bold text-slate-900">{med.name}</span>
                            {isExt ? (
                              <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-amber-100 text-amber-800 border border-amber-300">
                                Externe / Hors système
                              </span>
                            ) : (
                              <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-indigo-100 text-indigo-800 border border-indigo-200">
                                Pharmacie Interne
                              </span>
                            )}
                            {med.dosage && <span className="text-indigo-700 font-semibold">{med.dosage}</span>}
                            <span className="text-slate-600">
                              • Qté: <strong>{med.quantity || 1}</strong> • {med.frequency} ({med.duration})
                            </span>
                            {!isExt && Number(med.price || 0) > 0 && (
                              <span className="font-bold text-slate-700">
                                • {(Number(med.price) * (med.quantity || 1)).toLocaleString('fr-FR')} {currency}
                              </span>
                            )}
                          </div>
                          <button
                            type="button"
                            onClick={() => removeMedication(idx)}
                            className="text-slate-400 hover:text-rose-600 p-1 cursor-pointer shrink-0"
                          >
                            <X size={14} />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Form Card 5: Conseils Hygiéno-Diététiques & Signes d'Alerte */}
              <div className="bg-white rounded-3xl border border-slate-200 p-6 shadow-sm space-y-4">
                <h3 className="text-sm font-black text-slate-900 uppercase tracking-wide flex items-center gap-2 border-b border-slate-100 pb-3">
                  <ShieldCheck size={18} className="text-emerald-600" />
                  Conseils Hygiéno-Diététiques & Signes d'Alerte
                </h3>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      Alimentation & Hygiène de vie
                    </label>
                    <SmartAutocompleteTextarea
                      domain="maternite"
                      rows={2}
                      value={visitForm.dietaryAdvice}
                      onValueChange={(val) => setVisitForm({ ...visitForm, dietaryAdvice: val })}
                      className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs outline-none focus:border-emerald-500"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      Signes de danger à surveiller (Consignes d'urgence)
                    </label>
                    <SmartAutocompleteTextarea
                      domain="maternite"
                      rows={2}
                      value={visitForm.surveillanceAdvice}
                      onValueChange={(val) => setVisitForm({ ...visitForm, surveillanceAdvice: val })}
                      className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs outline-none focus:border-emerald-500"
                    />
                  </div>
                </div>
              </div>

              {/* Form Card 6: Conclusion, Diagnostic & Enregistrement */}
              <div className="bg-white rounded-3xl border border-slate-200 p-6 shadow-sm space-y-4">
                <h3 className="text-sm font-black text-slate-900 uppercase tracking-wide flex items-center gap-2 border-b border-slate-100 pb-3">
                  <CheckCircle2 size={18} className="text-pink-600" />
                  Conclusion de la Consultation Prénatale & Conduite à Tenir
                </h3>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      Diagnostic / Situation Obstétricale
                    </label>
                    <SmartAutocompleteInput
                      domain="maternite"
                      value={visitForm.diagnosis}
                      onValueChange={(val) => setVisitForm({ ...visitForm, diagnosis: val })}
                      className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold"
                      placeholder="Ex: Grossesse mono-fœtale évolutive de 24 SA sans anomalie"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      Date Prévue de la Prochaine CPN
                    </label>
                    <input
                      type="date"
                      value={visitForm.nextVisitDate}
                      onChange={e => setVisitForm({ ...visitForm, nextVisitDate: e.target.value })}
                      className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-pink-600"
                    />
                  </div>

                  <div className="md:col-span-2">
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <label className="block text-xs font-bold text-slate-700">
                        Conclusion Générale &amp; Plan d'Action
                      </label>
                      <VoiceDictationButton
                        currentValue={visitForm.actionPlan}
                        onTranscript={(txt) => setVisitForm(prev => ({ ...prev, actionPlan: txt }))}
                        fieldLabel="Conclusion CPN"
                      />
                    </div>
                    <SmartAutocompleteTextarea
                      domain="maternite"
                      rows={2}
                      value={visitForm.actionPlan}
                      onValueChange={(val) => setVisitForm({ ...visitForm, actionPlan: val })}
                      className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs outline-none focus:border-pink-500"
                      placeholder="Conduite à tenir, résultats attendus, suivi..."
                    />
                  </div>
                </div>

                {/* Bouton Enregistrer Final */}
                <div className="flex flex-col sm:flex-row items-center justify-between gap-4 pt-4 border-t border-slate-100">
                  <span className="text-xs text-slate-500 font-medium">
                    Validation CPN n° {visitForm.visitNumber} avec synchronisation laboratoire, pharmacie et facturation.
                  </span>

                  <button
                    type="button"
                    onClick={handleSaveCpn}
                    disabled={isSaving}
                    className="w-full sm:w-auto px-8 py-3.5 bg-pink-600 hover:bg-pink-700 text-white font-black text-xs uppercase tracking-wider rounded-2xl shadow-lg shadow-pink-600/25 flex items-center justify-center gap-2 cursor-pointer transition-all disabled:opacity-50"
                  >
                    {isSaving ? (
                      <>
                        <Loader2 size={18} className="animate-spin" />
                        Enregistrement en cours...
                      </>
                    ) : (
                      <>
                        <Save size={18} />
                        VALIDER ET ENREGISTRER LA CPN N° {visitForm.visitNumber}
                      </>
                    )}
                  </button>
                </div>
              </div>

            </div>
          )}

          {/* =======================================================================
              RUBRIQUE 3 : HISTORIQUE CHRONOLOGIQUE DE LA GROSSESSE ACTIF (TIMELINE)
              ======================================================================= */}
          {patientSubTab === 'pregnancy_history' && (
            <div className="space-y-6 animate-in fade-in duration-150">
              <div className="bg-white rounded-3xl border border-slate-200 p-6 shadow-sm flex items-center justify-between">
                <div>
                  <h3 className="text-base font-black text-slate-900 flex items-center gap-2">
                    <TrendingUp className="text-pink-600" size={18} />
                    Historique Chronologique de la Grossesse Active
                  </h3>
                  <p className="text-xs text-slate-500">
                    Suivi évolutif de toutes les consultations de cette grossesse ({visitsSortedAsc.length} visite{visitsSortedAsc.length > 1 ? 's' : ''})
                  </p>
                </div>

                <button
                  onClick={handleStartFreshVisit}
                  className="px-4 py-2 bg-pink-600 text-white rounded-xl text-xs font-bold hover:bg-pink-700 flex items-center gap-1.5 shadow-sm cursor-pointer"
                >
                  <Plus size={14} /> Nouvelle CPN n° {calculatedNextVisitNumber}
                </button>
              </div>

              {visitsSortedAsc.length === 0 ? (
                <div className="bg-white rounded-3xl border border-slate-200 p-12 text-center text-slate-400 space-y-3">
                  <TrendingUp size={36} className="mx-auto text-pink-300 opacity-60" />
                  <p className="text-sm font-bold text-slate-700">Aucun historique disponible pour cette grossesse</p>
                  <p className="text-xs text-slate-400">
                    L'historique chronologique se construira automatiquement à mesure que les consultations prénatales seront enregistrées.
                  </p>
                </div>
              ) : (
                <div className="relative pl-6 sm:pl-8 border-l-2 border-pink-200 space-y-8 my-4 ml-2">
                  {visitsSortedAsc.map((visit, index) => (
                    <div key={visit.id} className="relative group">
                      {/* Timeline Dot Indicator */}
                      <div className="absolute -left-[31px] sm:-left-[39px] top-1.5 w-7 h-7 rounded-full bg-pink-600 text-white flex items-center justify-center font-black text-xs shadow-md border-4 border-white">
                        {visit.visitNumber || (index + 1)}
                      </div>

                      <div className="bg-white rounded-3xl border border-slate-200 p-5 shadow-sm hover:border-pink-300 transition-all space-y-4">
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100 pb-3">
                          <div className="flex items-center gap-3">
                            <span className="px-3 py-1 bg-pink-100 text-pink-800 font-black text-xs rounded-xl">
                              CPN n° {visit.visitNumber || (index + 1)}
                            </span>
                            <span className="font-bold text-slate-900 text-sm">
                              {visit.date ? new Date(visit.date).toLocaleDateString('fr-FR') : 'Date non renseignée'}
                              {visit.time && <span className="text-slate-400 font-normal text-xs ml-1.5">à {visit.time}</span>}
                            </span>
                            <span className="font-bold text-pink-600 text-xs">
                              {visit.week ? `(${visit.week} SA)` : ''}
                            </span>
                          </div>

                          <div className="flex items-center gap-2">
                            <span className="text-xs text-slate-500 font-medium">
                              Par : <strong>{visit.userName || 'Sage-femme'}</strong>
                            </span>
                            <button
                              onClick={() => setSelectedVisitModal(visit)}
                              className="px-3 py-1.5 bg-slate-100 hover:bg-pink-100 hover:text-pink-700 text-slate-700 rounded-xl text-xs font-bold transition-colors cursor-pointer"
                            >
                              Détail complet
                            </button>
                          </div>
                        </div>

                        {/* Paramètres mesurés lors de cette étape */}
                        <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 gap-2 text-xs">
                          <div className="bg-slate-50 p-2.5 rounded-xl border border-slate-100">
                            <span className="text-[10px] text-slate-400 block font-bold">Poids</span>
                            <span className="font-bold text-slate-900">{visit.weight} kg</span>
                          </div>
                          <div className="bg-slate-50 p-2.5 rounded-xl border border-slate-100">
                            <span className="text-[10px] text-slate-400 block font-bold">Tension (TA)</span>
                            <span className="font-bold text-slate-900">{visit.bpSys}/{visit.bpDia} mmHg</span>
                          </div>
                          <div className="bg-slate-50 p-2.5 rounded-xl border border-slate-100">
                            <span className="text-[10px] text-slate-400 block font-bold">Hauteur Utérine</span>
                            <span className="font-bold text-slate-900">{visit.fundalHeight} cm</span>
                          </div>
                          <div className="bg-slate-50 p-2.5 rounded-xl border border-slate-100">
                            <span className="text-[10px] text-slate-400 block font-bold">BCF Fœtal</span>
                            <span className="font-bold text-emerald-600">{visit.bcf ? `${visit.bcf} bpm` : '-'}</span>
                          </div>
                          <div className="bg-slate-50 p-2.5 rounded-xl border border-slate-100">
                            <span className="text-[10px] text-slate-400 block font-bold">Présentation</span>
                            <span className="font-bold text-slate-900">{visit.presentation || '-'}</span>
                          </div>
                          <div className="bg-slate-50 p-2.5 rounded-xl border border-slate-100">
                            <span className="text-[10px] text-slate-400 block font-bold">Protéinurie</span>
                            <span className="font-bold text-slate-900">{visit.proteinuria || 'Négative'}</span>
                          </div>
                        </div>

                        {/* Observations & Conclusion de cette CPN */}
                        <div className="space-y-1.5 text-xs">
                          {visit.diagnosis && (
                            <p className="font-semibold text-slate-800">
                              Diagnostic : <span className="text-slate-600 font-normal">{visit.diagnosis}</span>
                            </p>
                          )}
                          {visit.conclusion && (
                            <p className="font-semibold text-slate-800">
                              Conclusion : <span className="text-slate-600 font-normal">{visit.conclusion}</span>
                            </p>
                          )}
                          {visit.prescriptions && visit.prescriptions.length > 0 && (
                            <p className="text-slate-500 text-[11px]">
                              💊 Traitements prescrits : {visit.prescriptions.map((p: any) => p.name).join(', ')}
                            </p>
                          )}
                          {visit.prescribedExams && visit.prescribedExams.length > 0 && (
                            <p className="text-slate-500 text-[11px]">
                              🔬 Examens demandés : {visit.prescribedExams.map((e: any) => e.name).join(', ')}
                            </p>
                          )}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

        </div>
      )}

      {/* =======================================================================
          MODAL 1: PROGRAMMER LA PROCHAINE CPN
          ======================================================================= */}
      {showAppointmentModal && selectedPatient && (
        <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl space-y-4 animate-in zoom-in-95 duration-150">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <div className="flex items-center gap-2 text-pink-600 font-bold">
                <CalendarCheck size={20} />
                <h3>Programmer la Prochaine CPN</h3>
              </div>
              <button onClick={() => setShowAppointmentModal(false)} className="text-slate-400 hover:text-slate-600 cursor-pointer">
                <X size={18} />
              </button>
            </div>

            <div className="bg-emerald-50 border border-emerald-200 p-3.5 rounded-2xl text-xs text-emerald-900 font-semibold">
              {saveSuccessMessage}
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="block font-bold text-slate-700 mb-1">Patiente</label>
                <p className="font-bold text-sm text-slate-900">{selectedPatient.lastName} {selectedPatient.firstName}</p>
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">Date du prochain rendez-vous CPN</label>
                <input
                  type="date"
                  value={appointmentDate}
                  onChange={e => setAppointmentDate(e.target.value)}
                  className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl font-bold text-slate-900"
                />
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">Heure</label>
                <input
                  type="time"
                  value={appointmentTime}
                  onChange={e => setAppointmentTime(e.target.value)}
                  className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl font-bold text-slate-900"
                />
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">Motif</label>
                <input
                  type="text"
                  value={appointmentReason}
                  onChange={e => setAppointmentReason(e.target.value)}
                  className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-slate-900"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
              <button
                onClick={() => setShowAppointmentModal(false)}
                className="px-4 py-2 bg-slate-100 text-slate-600 rounded-xl text-xs font-bold hover:bg-slate-200 cursor-pointer"
              >
                Fermer sans programmer
              </button>
              <button
                type="button"
                disabled={isScheduling}
                onClick={handleScheduleAppointment}
                className="px-5 py-2.5 bg-pink-600 hover:bg-pink-700 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 transition-all disabled:opacity-50 cursor-pointer shadow-md shadow-pink-600/20"
              >
                {isScheduling ? (
                  <>
                    <Loader2 size={14} className="animate-spin" />
                    Enregistrement...
                  </>
                ) : (
                  'Confirmer le Rendez-vous'
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* =======================================================================
          MODAL 2: DÉTAIL COMPLET DE CPN ARCHIVÉE EN LECTURE SEULE
          ======================================================================= */}
      {selectedVisitModal && (
        <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-3xl w-full max-h-[90vh] overflow-y-auto p-6 shadow-2xl space-y-5 animate-in zoom-in-95 duration-150">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <div>
                <div className="flex items-center gap-2">
                  <h3 className="font-black text-base text-slate-900">
                    Fiche Consultation Prénatale CPN n° {selectedVisitModal.visitNumber || 1}
                  </h3>
                  <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase bg-emerald-100 text-emerald-800">
                    {selectedVisitModal.status || 'Validée'}
                  </span>
                </div>
                <p className="text-xs text-slate-500 mt-0.5">
                  Patiente : <strong>{selectedVisitModal.patientName}</strong> • Date : <strong>{selectedVisitModal.date ? new Date(selectedVisitModal.date).toLocaleDateString('fr-FR') : 'Non renseignée'}</strong> {selectedVisitModal.time ? `à ${selectedVisitModal.time}` : ''} • Terme : <strong>{selectedVisitModal.week} SA</strong>
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => window.print()}
                  className="p-2 text-slate-500 hover:text-slate-800 hover:bg-slate-100 rounded-xl transition-colors cursor-pointer"
                  title="Imprimer cette fiche CPN"
                >
                  <Printer size={18} />
                </button>
                <button onClick={() => setSelectedVisitModal(null)} className="text-slate-400 hover:text-slate-600 p-2 cursor-pointer">
                  <X size={20} />
                </button>
              </div>
            </div>

            {/* Constantes cliniques */}
            <div>
              <h4 className="text-xs font-black text-slate-400 uppercase tracking-widest mb-2">Constantes & Paramètres Maternels</h4>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-slate-50 p-4 rounded-2xl text-xs">
                <div>
                  <span className="text-slate-400 text-[10px] block">Poids</span>
                  <p className="font-bold text-slate-900">{selectedVisitModal.weight} kg</p>
                </div>
                <div>
                  <span className="text-slate-400 text-[10px] block">Tension Artérielle</span>
                  <p className="font-bold text-slate-900">{selectedVisitModal.bpSys}/{selectedVisitModal.bpDia} mmHg</p>
                </div>
                <div>
                  <span className="text-slate-400 text-[10px] block">Pouls & Température</span>
                  <p className="font-bold text-slate-900">{selectedVisitModal.pulse || '-'} bpm • {selectedVisitModal.temp || '-'} °C</p>
                </div>
                <div>
                  <span className="text-slate-400 text-[10px] block">SpO2</span>
                  <p className="font-bold text-slate-900">{selectedVisitModal.spo2 || '-'} %</p>
                </div>
              </div>
            </div>

            {/* Examen obstétrical */}
            <div>
              <h4 className="text-xs font-black text-slate-400 uppercase tracking-widest mb-2">Examen Obstétrical</h4>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-slate-50 p-4 rounded-2xl text-xs">
                <div>
                  <span className="text-slate-400 text-[10px] block">Hauteur Utérine</span>
                  <p className="font-bold text-slate-900">{selectedVisitModal.fundalHeight} cm</p>
                </div>
                <div>
                  <span className="text-slate-400 text-[10px] block">Bruits du Cœur Fœtal</span>
                  <p className="font-bold text-emerald-600">{selectedVisitModal.bcf ? `${selectedVisitModal.bcf} bpm` : '-'}</p>
                </div>
                <div>
                  <span className="text-slate-400 text-[10px] block">Mouvements Fœtaux</span>
                  <p className="font-bold text-slate-900">{selectedVisitModal.fetalMovements || 'Présents'}</p>
                </div>
                <div>
                  <span className="text-slate-400 text-[10px] block">Présentation</span>
                  <p className="font-bold text-slate-900">{selectedVisitModal.presentation || '-'}</p>
                </div>
                <div>
                  <span className="text-slate-400 text-[10px] block">Œdèmes</span>
                  <p className="font-bold text-slate-900">{selectedVisitModal.edema || 'Absents'}</p>
                </div>
                <div>
                  <span className="text-slate-400 text-[10px] block">Protéinurie</span>
                  <p className="font-bold text-slate-900">{selectedVisitModal.proteinuria || 'Négative'}</p>
                </div>
                <div>
                  <span className="text-slate-400 text-[10px] block">Glycémie</span>
                  <p className="font-bold text-slate-900">{selectedVisitModal.glycemia ? `${selectedVisitModal.glycemia} g/L` : '-'}</p>
                </div>
                <div>
                  <span className="text-slate-400 text-[10px] block">Praticien</span>
                  <p className="font-bold text-slate-900">{selectedVisitModal.userName || 'Sage-femme'}</p>
                </div>
              </div>
            </div>

            {/* Diagnostic & Conduite à tenir */}
            {selectedVisitModal.conclusion && (
              <div className="space-y-1 text-xs">
                <span className="font-bold text-slate-700">Diagnostic & Conclusion :</span>
                <div className="bg-pink-50/70 p-3.5 rounded-2xl border border-pink-100 text-slate-800 space-y-1">
                  {selectedVisitModal.diagnosis && (
                    <p className="font-bold text-pink-900">Diagnostic : {selectedVisitModal.diagnosis}</p>
                  )}
                  <p>{selectedVisitModal.conclusion}</p>
                  {selectedVisitModal.actionPlan && (
                    <p className="text-slate-600 mt-1 pt-1 border-t border-pink-200/50">Plan d'action : {selectedVisitModal.actionPlan}</p>
                  )}
                </div>
              </div>
            )}

            {/* Examens demandés */}
            {selectedVisitModal.prescribedExams && selectedVisitModal.prescribedExams.length > 0 && (
              <div className="space-y-1.5 text-xs">
                <span className="font-bold text-slate-700">Examens Biologiques Prescrits :</span>
                <div className="bg-slate-50 p-3 rounded-2xl border border-slate-100 flex flex-wrap gap-2">
                  {selectedVisitModal.prescribedExams.map((e: any, i: number) => {
                    const isExt = Boolean(e.est_externe || e.isExternal);
                    return (
                      <span
                        key={i}
                        className={`px-2.5 py-1 rounded-lg text-xs font-bold ${
                          isExt
                            ? 'bg-amber-100 text-amber-800 border border-amber-200'
                            : 'bg-blue-100 text-blue-800'
                        }`}
                      >
                        {e.name} {isExt ? '(Externe)' : ''}
                      </span>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Médicaments prescrits */}
            {selectedVisitModal.prescriptions && selectedVisitModal.prescriptions.length > 0 && (
              <div className="space-y-1.5 text-xs">
                <span className="font-bold text-slate-700">Prescriptions Médicamenteuses :</span>
                <div className="bg-slate-50 p-3 rounded-2xl border border-slate-100 space-y-1">
                  {selectedVisitModal.prescriptions.map((p: any, i: number) => {
                    const isExt = Boolean(p.est_externe || p.isExternal);
                    return (
                      <p key={i} className="text-slate-800">
                        • <strong>{p.name}</strong> {p.dosage} — {p.frequency} ({p.duration})
                        {isExt && (
                          <span className="ml-1.5 px-1.5 py-0.5 bg-amber-100 text-amber-800 rounded text-[10px] font-bold">
                            Externe / Hors système
                          </span>
                        )}
                      </p>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Conseils consignés */}
            {(selectedVisitModal.dietaryAdvice || selectedVisitModal.surveillanceAdvice) && (
              <div className="space-y-1 text-xs">
                <span className="font-bold text-slate-700">Consignes & Surveillance :</span>
                <div className="bg-emerald-50/60 p-3 rounded-2xl border border-emerald-100 text-slate-700 text-xs space-y-1">
                  {selectedVisitModal.dietaryAdvice && <p>• {selectedVisitModal.dietaryAdvice}</p>}
                  {selectedVisitModal.surveillanceAdvice && <p className="text-rose-700 font-semibold">• {selectedVisitModal.surveillanceAdvice}</p>}
                </div>
              </div>
            )}

            <div className="flex justify-between items-center pt-3 border-t border-slate-100">
              <span className="text-xs text-slate-400">
                Prochaine CPN prévue le : <strong>{selectedVisitModal.nextVisitDate ? new Date(selectedVisitModal.nextVisitDate).toLocaleDateString('fr-FR') : 'Non renseignée'}</strong>
              </span>
              <button
                onClick={() => setSelectedVisitModal(null)}
                className="px-5 py-2 bg-slate-900 text-white rounded-xl text-xs font-bold hover:bg-slate-800 cursor-pointer"
              >
                Fermer
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default CpnTab;
