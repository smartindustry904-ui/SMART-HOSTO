import React, { useState, useEffect, useRef, useMemo } from 'react';
import { 
  ClipboardList, Pill, TestTube, Brain, History, 
  LayoutDashboard, LogOut, ChevronRight, UserCheck,
  Activity, Thermometer, AlertTriangle, Calendar, BedDouble,
  TrendingUp, X, Check, MapPin, Clock, User, Heart, AlertCircle, FileText, RefreshCw, Loader2, Home, ArrowLeft,
  MoreVertical, Stethoscope, Syringe, Edit3, Zap
} from 'lucide-react';
import WaitingRoom from './consultation/WaitingRoom';
import ActiveConsultation from './consultation/ActiveConsultation';
import HistoryTab from './consultation/History';
import Appointments from './consultation/Appointments';
import PatientDirectory from './consultation/PatientDirectory';
import VueGenerale from './consultation/VueGenerale';
import OrdonnanceTab from './consultation/OrdonnanceTab';
import ExamensTab from './consultation/ExamensTab';
import PrescriptionSoinsTab from './consultation/PrescriptionSoinsTab';
import DigitalPrescription from './tools/DigitalPrescription';
import LabExamRequestForm from '../components/LabExamRequestForm';
import ConsultationDashboard from '../components/ConsultationDashboard';
import { Breadcrumbs } from '../components/common/Breadcrumbs';
import { MedicalStatusBadge } from '../components/common/MedicalStatusBadge';
import { MicroHeader } from '../components/common/MicroHeader';
import { User as UserType, PaymentRequest } from '../types';
import { useHospitalServices, useSettings, useMedicalActs, getDefaultMedicalActs } from '../hooks/useSettings';
import { db, sanitizeData, commitFirestoreFast } from '../src/firebase';
import { collection, doc, setDoc, getDocs, query, where, updateDoc, onSnapshot, getDoc, writeBatch } from 'firebase/firestore';
import { getActiveTenantId, belongsToTenant, stampTenantData } from '../src/utils/tenant';
import {
  isBedLibre,
  findActiveInpatientLocationFromLists,
  ROOM_TYPE_OPTIONS,
  resolveRoomTypeLabel,
  resolveBedEffectiveRate,
  formatBedPricingOptionLabel,
  syncInpatientProRataBilling,
} from '../src/utils/hospitalisation';
import { findActiveVisitForPatient, flagActiveVisitForUrgences } from '../src/utils/visitCycle';
import { resolvePatientPartnerAndPricing } from '../src/utils/partenairesEngine';
import { offlineDb } from '../src/offline/offlineDb';
import { deductConsumablesForAct } from '../src/utils/consumablesStock';
import { getApiUrl } from '../src/utils/apiConfig';
import {
  atomicSyncPatientTransferToHospitalisation,
  detectPatientActiveLocation,
  DetectedActiveLocation,
  executeAtomicPatientTransfer,
  formatStageDisplayName,
  mapServiceNameToStage,
  navigateToInpatientPatientFile,
  reconcileHospitalisationSplitBrain,
  subscribeUnifiedActiveHospitalisations,
} from '../src/utils/patientAtomicity';
import { TransferConfirmationModal } from '../components/common/TransferConfirmationModal';
import {
  SimplifiedConsultationWorkspace,
  ClinicalSharedDraft,
} from '../components/consultation/SimplifiedConsultationWorkspace';
import { QuickClosureDiagnosticModal } from '../components/consultation/QuickClosureDiagnosticModal';

interface ConsultationProps {
  user?: UserType;
  waitingQueue?: any[];
  setWaitingQueue?: React.Dispatch<React.SetStateAction<any[]>>;
  paymentRequests?: PaymentRequest[];
  setPaymentRequests?: React.Dispatch<React.SetStateAction<PaymentRequest[]>>;
  activeMenu: 'dashboard' | 'WAITING_ROOM' | 'CONSULTATION' | 'HISTORY' | 'APPOINTMENTS' | 'PATIENT_DIRECTORY';
  setActiveMenu: (menu: 'dashboard' | 'WAITING_ROOM' | 'CONSULTATION' | 'HISTORY' | 'APPOINTMENTS' | 'PATIENT_DIRECTORY') => void;
  onBackToDashboard: () => void;
  theme?: 'light' | 'dark';
}

type ConsultationTab = 'GENERAL' | 'MEDICAL' | 'PRESCRIPTION' | 'EXAMS' | 'SOINS' | 'HISTORY';

const Consultation: React.FC<ConsultationProps> = ({ 
  user, 
  waitingQueue = [], 
  setWaitingQueue, 
  paymentRequests = [], 
  setPaymentRequests,
  activeMenu,
  setActiveMenu,
  onBackToDashboard,
  theme = 'light'
}) => {
  const [activePatient, setActivePatient] = useState<any | null>(null);
  const { establishment } = useSettings();
  const activeTenantId = useMemo(() => {
    const tid = getActiveTenantId(user, establishment);
    if (tid === 'ALL') {
      const estId = establishment?.tenantId || (establishment as any)?.hospital_id || (establishment as any)?.clinicId || (establishment as any)?.id;
      return (estId && estId !== 'ALL') ? String(estId).trim() : 'default_hospital';
    }
    return tid;
  }, [user, establishment]);
  const { services: hospitalServices } = useHospitalServices();
  const { acts: medicalActs } = useMedicalActs();
  const consultationActs = useMemo(() => {
    const source = (medicalActs && medicalActs.length > 0) ? medicalActs : getDefaultMedicalActs();
    const filtered = source.filter((a: any) => {
      const cat = String(a.category || a.type || '').toLowerCase();
      const name = String(a.name || '').toLowerCase();
      return cat.includes('consult') || name.includes('consult') || cat === 'général' || cat === 'spécialisé';
    });
    return filtered.length > 0 ? filtered : source.slice(0, 10);
  }, [medicalActs]);
  const [showConsultationTypeModal, setShowConsultationTypeModal] = useState<false | 'SELECT' | 'EDIT'>(false);
  const [pendingConsultPatient, setPendingConsultPatient] = useState<any | null>(null);
  const [selectedConsultActId, setSelectedConsultActId] = useState<string>('');
  const [isUpdatingConsultType, setIsUpdatingConsultType] = useState(false);
  const [selectedSpecialty, setSelectedSpecialty] = useState<string>('ALL');
  const isSendingPrescriptionRef = useRef(false);
  const isSendingExamsRef = useRef(false);
  const isClosingRef = useRef(false);

  const handleStartConsultationFromAppointment = (rdv: any) => {
    // 1. INSTANT OPTIMISTIC UI TRANSITION (Zero latency)
    const initialPatientData = {
      id: rdv.patientId || rdv.id,
      patientId: rdv.patientId || rdv.id,
      dmeId: rdv.patientId || rdv.id,
      lastName: rdv.lastName || rdv.patient || 'Patient',
      firstName: rdv.firstName || '',
      age: rdv.age || 30,
      gender: rdv.gender || 'M',
      vitals: rdv.vitals || {},
      motif: rdv.reason || rdv.motif || 'CONSULTATION',
      ...rdv
    };
    setActivePatient(initialPatientData);
    setConsultationTab('MEDICAL');
    setActiveMenu('CONSULTATION');

    // 2. BACKGROUND FIRESTORE SYNC (Non-blocking)
    (async () => {
      if (rdv.id) {
        try {
          await updateDoc(doc(db, 'appointments', rdv.id), {
            status: 'IN_PROGRESS',
            doctor: user?.name || rdv.doctor || 'Médecin',
            doctorId: user?.id || rdv.doctorId || ''
          });
          const waPhone = rdv.phone || rdv.contact;
          if (waPhone) {
            fetch(getApiUrl('/api/whatsapp/notify-appointment-update'), {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                phone: waPhone,
                patientName: rdv.patient || `${rdv.lastName || ''} ${rdv.firstName || ''}`.trim(),
                rdvId: rdv.id,
                eventType: 'IN_PROGRESS',
                date: rdv.date,
                time: rdv.time,
                department: rdv.department || rdv.speciality || 'Consultation',
                doctor: user?.name || rdv.doctor,
                tenantId: activeTenantId
              })
            }).catch(() => {});
          }
        } catch (err) {
          console.error("Error updating appointment status on start:", err);
        }
      }

      // Ensure patient exists in service_queues as in_consultation so they appear in waiting room / active queue
      try {
        const patientId = rdv.patientId || rdv.id;
        if (patientId) {
          const qSq = query(collection(db, 'service_queues'), where('patientId', '==', patientId));
          const sqSnap = await getDocs(qSq);
          if (!sqSnap.empty) {
            for (const d of sqSnap.docs) {
              await updateDoc(doc(db, 'service_queues', d.id), {
                status: 'in_consultation',
                takenInCharge: true,
                attente_module: 'EN_COURS',
                calledAt: new Date().toISOString()
              });
            }
          } else {
            await setDoc(doc(collection(db, 'service_queues')), sanitizeData(stampTenantData({
              patientId: patientId,
              dmeId: patientId,
              firstName: rdv.firstName || '',
              lastName: rdv.lastName || rdv.patient || 'Patient',
              age: rdv.age || 30,
              gender: rdv.gender || 'M',
              time: rdv.time || new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }),
              motif: rdv.reason || rdv.motif || 'CONSULTATION',
              service: 'Médecine Générale',
              status: 'in_consultation',
              paymentStatus: 'SOLDE',
              priority: 'normal',
              createdAt: new Date().toISOString()
            }, user)));
          }
        }
      } catch (e) {
        console.error("Error syncing service_queues for appointment start:", e);
      }

      if (rdv.patientId) {
        try {
          const patientSnap = await getDoc(doc(db, 'patients', rdv.patientId));
          if (patientSnap.exists()) {
            setActivePatient(prev => ({ ...(prev || {}), id: patientSnap.id, ...patientSnap.data() }));
          }
        } catch (err) {
          console.error("Error fetching patient for appointment:", err);
        }
      }
    })();
  };

  // Listen to activePatient's actual record from Firestore in real-time
  useEffect(() => {
    const targetPatientId = activePatient?.docId || activePatient?.id || activePatient?.patientId;
    if (!targetPatientId) return;
    
    try {
      const unsubscribe = onSnapshot(doc(db, 'patients', targetPatientId), (docSnap) => {
        if (docSnap.exists()) {
          const data = docSnap.data();
          setActivePatient(prev => {
            if (!prev) return { id: docSnap.id, docId: docSnap.id, ...data };
            return {
              ...prev,
              ...data,
              id: prev.id || docSnap.id,
              docId: docSnap.id,
              vitals: { ...(data.vitals || {}), ...(prev.vitals || {}) },
              allergies: Array.isArray(data.allergies) && data.allergies.length > 0 ? data.allergies : prev.allergies,
              antecedents: data.antecedents || prev.antecedents
            };
          });
        }
      });
      return () => unsubscribe();
    } catch (e) {
      console.error("Error listening to active patient:", e);
    }
  }, [activePatient?.id, activePatient?.patientId, activePatient?.docId]);

  // Synchronize activePatient in real-time with waitingQueue updates (from nurse triage, reception, cashier)
  useEffect(() => {
    if (!activePatient) return;
    const currentInQueue = (waitingQueue || []).find((p: any) => 
      p.id === activePatient.id || 
      p.queueDocId === (activePatient as any).queueDocId || 
      (p.patientId && p.patientId === activePatient.id) ||
      (activePatient.patientId && (p.id === activePatient.patientId || p.patientId === activePatient.patientId))
    );
    if (currentInQueue) {
      setActivePatient(prev => {
        if (!prev) return currentInQueue;
        const mergedVitals = { ...(prev.vitals || {}), ...(currentInQueue.vitals || {}) };
        return {
          ...prev,
          ...currentInQueue,
          vitals: mergedVitals,
          status: prev.status || currentInQueue.status
        };
      });
    }
  }, [waitingQueue]);
  const [consultationTab, setConsultationTab] = useState<ConsultationTab>('GENERAL');
  const [planningPatient, setPlanningPatient] = useState<any | null>(null);

  // Dual Consultation Mode: 'SIMPLIFIED' (Consultation Simplifiée / Libre) vs 'STRUCTURED' (Consultation Structurée)
  const modeStorageKey = `smarthosto_consultation_mode_${user?.id || 'default'}`;
  const [consultationMode, setConsultationMode] = useState<'SIMPLIFIED' | 'STRUCTURED'>(() => {
    try {
      const saved = localStorage.getItem(modeStorageKey);
      if (saved === 'SIMPLIFIED' || saved === 'STRUCTURED') return saved;
    } catch {}
    return 'SIMPLIFIED';
  });
  const handleSelectConsultationMode = (nextMode: 'SIMPLIFIED' | 'STRUCTURED') => {
    setConsultationMode(nextMode);
    try {
      localStorage.setItem(modeStorageKey, nextMode);
    } catch {}
  };

  // Shared clinical draft preserved seamlessly when switching between Simplifiée & Structurée
  const [clinicalDraft, setClinicalDraft] = useState<ClinicalSharedDraft>({
    motif: '',
    observation: '',
    diagnosticPrincipal: '',
    diagnosticDifferentiel: '',
    examensDemandes: [],
    prescriptions: [],
    soinsDemandes: [],
  });
  const [quickClosurePatient, setQuickClosurePatient] = useState<any | null>(null);
  const [quickClosureFromSimplified, setQuickClosureFromSimplified] = useState(false);
  const [labStatusByPatient, setLabStatusByPatient] = useState<
    Record<string, { validatedCount: number; pendingCount: number }>
  >({});

  // Hydrate shared clinicalDraft when opening or switching activePatient
  useEffect(() => {
    if (!activePatient) return;
    const baseMotif = activePatient.motifLabel || activePatient.motif || '';
    const baseObs = activePatient.observation || '';
    const basePrincipal =
      activePatient.diagnostic_principal ||
      (activePatient.diagnosis &&
      activePatient.diagnosis !== 'Diagnostic non précisé' &&
      activePatient.diagnosis !== 'Consultation Clinique'
        ? activePatient.diagnosis
        : '');
    const baseDiff = activePatient.diagnostic_differentiel || '';

    setClinicalDraft({
      motif: baseMotif,
      observation: baseObs,
      diagnosticPrincipal: basePrincipal,
      diagnosticDifferentiel: baseDiff,
      examensDemandes: Array.isArray(activePatient.examensDemandes) ? activePatient.examensDemandes : [],
      prescriptions: Array.isArray(activePatient.prescriptions) ? activePatient.prescriptions : [],
      soinsDemandes: [],
    });

    const targetPid = activePatient.patientId || activePatient.id;
    if (!targetPid) return;
    let cancelled = false;
    getDocs(query(collection(db, 'consultations'), where('patientId', '==', targetPid)))
      .then((snap) => {
        if (cancelled) return;
        const docs = snap.docs
          .map((d) => ({ ...(d.data() as any), _docId: d.id }))
          .filter((d) => belongsToTenant(d, activeTenantId))
          .sort((a, b) =>
            String(b.updatedAt || b.createdAt || '').localeCompare(
              String(a.updatedAt || a.createdAt || '')
            )
          );
        const matched =
          (activePatient.consultationId &&
            docs.find((d) => d.id === activePatient.consultationId || d._docId === activePatient.consultationId)) ||
          docs.find((d) => d.status === 'draft' || d.statut === 'EN_COURS' || !d.isClotured);
        if (matched) {
          setClinicalDraft((prev) => ({
            motif: prev.motif || matched.motif || '',
            observation: prev.observation || matched.observation || '',
            diagnosticPrincipal:
              prev.diagnosticPrincipal ||
              matched.diagnostic_principal ||
              (matched.diagnosis &&
              matched.diagnosis !== 'Diagnostic non précisé' &&
              matched.diagnosis !== 'Consultation Clinique'
                ? matched.diagnosis
                : ''),
            diagnosticDifferentiel:
              prev.diagnosticDifferentiel || matched.diagnostic_differentiel || '',
            examensDemandes:
              prev.examensDemandes.length > 0
                ? prev.examensDemandes
                : Array.isArray(matched.examensDemandes)
                ? matched.examensDemandes
                : [],
            prescriptions:
              prev.prescriptions.length > 0
                ? prev.prescriptions
                : Array.isArray(matched.prescriptions)
                ? matched.prescriptions
                : [],
          }));
          if (!activePatient.consultationId && (matched.id || matched._docId)) {
            setActivePatient((prev: any) =>
              prev ? { ...prev, consultationId: matched.id || matched._docId } : null
            );
          }
        }
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [activePatient?.id, activePatient?.consultationId, activeTenantId]);

  // Live Lab status summary per patient for Patients en cours badges
  useEffect(() => {
    const unsub = onSnapshot(
      collection(db, 'lab_requests'),
      (snap) => {
        const map: Record<string, { validatedCount: number; pendingCount: number }> = {};
        const cutoffMs = Date.now() - 14 * 24 * 60 * 60 * 1000;
        snap.docs.forEach((d) => {
          const r = d.data() as any;
          if (!belongsToTenant(r, activeTenantId)) return;
          const created = new Date(r.createdAt || r.date || 0).getTime();
          if (created && created < cutoffMs) return;
          const keys = [r.patientId, r.dmeId].filter(Boolean).map(String);
          const st = String(r.status || '').toLowerCase();
          const isValidated = ['validé', 'valide', 'terminé', 'termine', 'completed', 'validated', 'published'].includes(st);
          keys.forEach((k) => {
            if (!map[k]) map[k] = { validatedCount: 0, pendingCount: 0 };
            if (isValidated) map[k].validatedCount += 1;
            else map[k].pendingCount += 1;
          });
        });
        setLabStatusByPatient(map);
      },
      () => {}
    );
    return () => unsub();
  }, [activeTenantId]);

  // Popup overlay states
  const [showHospitalizationDialog, setShowHospitalizationDialog] = useState(false);
  const [showClosureDialog, setShowClosureDialog] = useState(false);
  const [isClosing, setIsClosing] = useState(false);
  const [dispatchToPharmacy, setDispatchToPharmacy] = useState(true);
  const [dispatchToLab, setDispatchToLab] = useState(true);
  const [selectedClosurePharmaKeys, setSelectedClosurePharmaKeys] = useState<string[]>([]);
  const [selectedClosureLabKeys, setSelectedClosureLabKeys] = useState<string[]>([]);
  const [isEndingSession, setIsEndingSession] = useState(false);
  const [isHospitalizing, setIsHospitalizing] = useState(false);
  const [isSavingDraft, setIsSavingDraft] = useState(false);
  const [compilationData, setCompilationData] = useState<any | null>(null);
  const [closureUnpaidSummary, setClosureUnpaidSummary] = useState<{
    acts: any[];
    labs: any[];
    pharma: any[];
    totalGlobal: number;
    loading: boolean;
  }>({ acts: [], labs: [], pharma: [], totalGlobal: 0, loading: false });
  const [showReorientModal, setShowReorientModal] = useState(false);
  const [pendingActionConfirm, setPendingActionConfirm] = useState<{
    title: string;
    targetService: string;
    warningMessage: string;
    consequences: string[];
    confirmLabel: string;
    tone: 'rose' | 'blue' | 'emerald' | 'amber';
    onConfirm: () => Promise<void> | void;
  } | null>(null);
  const [isExecutingConfirmedAction, setIsExecutingConfirmedAction] = useState(false);

  const getCurrentCircuitPosition = (patient: any): string => {
    if (!patient) return 'Consultation Médicale';
    if (isCurrentlyHospitalized) {
      return `Hospitalisation (${currentHospLocation || 'Lit Occupé'}) • Cycle Actif`;
    }
    if (patient.status === 'ready_for_discharge') {
      return 'Consultation Clôturée • En attente d’orientation / Sortie';
    }
    const svc = patient.service || patient.queueName || 'Médecine Générale';
    return `Consultation (${svc}) • En cours`;
  };

  const executeConfirmedAction = async () => {
    if (!pendingActionConfirm || isExecutingConfirmedAction) return;
    setIsExecutingConfirmedAction(true);
    try {
      await pendingActionConfirm.onConfirm();
      setPendingActionConfirm(null);
    } catch (err) {
      console.error('Confirmed action execution error:', err);
    } finally {
      setIsExecutingConfirmedAction(false);
    }
  };
  const [activePatientAppointments, setActivePatientAppointments] = useState<any[]>([]);
  const [isCurrentlyHospitalized, setIsCurrentlyHospitalized] = useState(false);
  const [currentHospLocation, setCurrentHospLocation] = useState<string>('');
  const [appointments, setAppointments] = useState<any[]>([]);
  const [hospitalizedPatients, setHospitalizedPatients] = useState<any[]>([]);
  const [beds, setBeds] = useState<any[]>([]);
  const [rooms, setRooms] = useState<any[]>([]);
  const [showDirectAdmissionModal, setShowDirectAdmissionModal] = useState(false);
  const [showActionsDropdown, setShowActionsDropdown] = useState(false);
  const actionsMenuRef = useRef<HTMLDivElement>(null);

  // Auto-Redirect Guard: never display an empty Consultation detail screen without a selected patient
  useEffect(() => {
    if (activeMenu === 'CONSULTATION' && !activePatient) {
      setActiveMenu('WAITING_ROOM');
    }
  }, [activeMenu, activePatient, setActiveMenu]);

  // Close dropdown on outside click
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (actionsMenuRef.current && !actionsMenuRef.current.contains(event.target as Node)) {
        setShowActionsDropdown(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // Listen to rooms and beds for direct admission (Strict multi-tenant isolation)
  useEffect(() => {
    const unsubRooms = onSnapshot(collection(db, 'rooms'), (snap) => {
      setRooms(snap.docs.map(d => ({ id: d.id, ...d.data() })).filter(r => belongsToTenant(r, activeTenantId)));
    });
    const unsubBeds = onSnapshot(collection(db, 'beds'), (snap) => {
      setBeds(snap.docs.map(d => ({ id: d.id, ...d.data() })).filter(b => belongsToTenant(b, activeTenantId)));
    });
    return () => {
      unsubRooms();
      unsubBeds();
    };
  }, [activeTenantId]);

  // Listen to all appointments for dashboard (Strict multi-tenant isolation)
  useEffect(() => {
    const q = query(collection(db, 'appointments'));
    const unsubscribe = onSnapshot(q, (snapshot) => {
      const list = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() })).filter(a => belongsToTenant(a, activeTenantId));
      setAppointments(list);
    });
    return () => unsubscribe();
  }, [activeTenantId]);

  // Unified Hospitalised Patients Source (100% identical to Hospitalisation module — eliminates 5-vs-1 split-brain!)
  useEffect(() => {
    if (!activeTenantId) return;
    reconcileHospitalisationSplitBrain(activeTenantId).catch(() => {});
    const unsubUnified = subscribeUnifiedActiveHospitalisations(activeTenantId, (records) => {
      setHospitalizedPatients(records);
    });
    return () => unsubUnified();
  }, [activeTenantId]);

  // Listen to active patient's appointments
  useEffect(() => {
    if (activePatient?.id) {
      const q = query(collection(db, 'appointments'), where('patientId', '==', activePatient.id));
      const unsubscribe = onSnapshot(q, (snapshot) => {
        const list = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() })).filter(a => belongsToTenant(a, activeTenantId));
        // Sort by date/time
        list.sort((a: any, b: any) => {
          const dateCompare = (a.date || '').localeCompare(b.date || '');
          if (dateCompare !== 0) return dateCompare;
          return (a.time || '').localeCompare(b.time || '');
        });
        setActivePatientAppointments(list);
      });
      return () => unsubscribe();
    } else {
      setActivePatientAppointments([]);
    }
  }, [activePatient?.id, activeTenantId]);

  // Listen to active patient's hospitalization status
  useEffect(() => {
    if (activePatient?.id) {
      const q = query(
        collection(db, 'inpatient_records'),
        where('patientId', '==', activePatient.id),
        where('status', '==', 'admitted')
      );
      const unsubscribe = onSnapshot(q, (snapshot) => {
        const matches = snapshot.docs.filter(d => belongsToTenant(d.data(), activeTenantId));
        if (matches.length > 0) {
          const rec = matches[0].data() as any;
          const rName = rec.roomName || 'Chambre';
          const bName = rec.bedName || rec.bedNumber || 'Lit';
          setIsCurrentlyHospitalized(true);
          setCurrentHospLocation(`${rName} - ${bName}`);
        } else {
          const bedLoc = findActiveInpatientLocationFromLists({
            patientIds: [activePatient.id, activePatient.patientId, activePatient.dmeId].filter(Boolean),
            beds,
            rooms,
          });
          setIsCurrentlyHospitalized(Boolean(bedLoc));
          setCurrentHospLocation(bedLoc?.locationLabel || '');
        }
      });
      return () => unsubscribe();
    } else {
      setIsCurrentlyHospitalized(false);
      setCurrentHospLocation('');
    }
  }, [activePatient?.id, activeTenantId, beds, rooms]);

  useEffect(() => {
    if (!showClosureDialog || !activePatient) return;
    let cancelled = false;

    const loadSessionUnpaidSummary = async () => {
      setClosureUnpaidSummary(prev => ({ ...prev, loading: true }));
      try {
        const visiteId = activePatient.visite_id || '';
        const pids = [activePatient.patientId, activePatient.id, activePatient.dmeId].filter(Boolean) as string[];

        const resolveItemFinStatus = (d: any): 'PAID' | 'EXONERE' | 'PENDING' => {
          const ps = String(d.payment_status || d.paymentStatus || d.statut_financier || '').toUpperCase().trim();
          const st = String(d.status || '').toUpperCase().trim();
          const bs = String(d.billingStatus || '').toLowerCase().trim();
          if (d.isExonerated || d.isFreeFollowUp || ['EXONERE', 'EXONÉRÉ', 'ASSURANCE', 'PEC', 'GRATUIT', 'SUIVI'].includes(ps) || bs === 'exonéré') {
            return 'EXONERE';
          }
          if (d.isPaid === true || ['PAID', 'PAYE', 'PAYÉ', 'SOLDE', 'SOLDÉ'].includes(ps) || ['PAID', 'SOLDE'].includes(st) || bs === 'paid' || bs === 'payé') {
            return 'PAID';
          }
          if (d.paymentRequestId) {
            const linkedPr = (paymentRequests || []).find((pr: any) => pr.id === d.paymentRequestId);
            if (linkedPr) {
              const prSt = String(linkedPr.status || '').toUpperCase();
              if (['PAID', 'SOLDE', 'SOLDÉ'].includes(prSt)) return 'PAID';
              if (['EXONERE', 'EXONÉRÉ'].includes(prSt)) return 'EXONERE';
            }
          }
          return 'PENDING';
        };

        const matchesSession = (d: any) => {
          if (visiteId && d.visite_id) return d.visite_id === visiteId;
          return pids.includes(d.patientId) || pids.includes(d.patientDme) || pids.includes(d.dmeId);
        };

        const isNotCancelled = (d: any) =>
          !d.isCancelled &&
          !String(d.status || '').toUpperCase().includes('ANNUL') &&
          !String(d.status || '').toUpperCase().includes('CANCEL');

        const [actsSnap, labsSnap, pharmaSnap] = await Promise.all([
          getDocs(visiteId ? query(collection(db, 'nursing_acts'), where('visite_id', '==', visiteId)) : query(collection(db, 'nursing_acts'), where('patientId', '==', pids[0] || ''))),
          getDocs(visiteId ? query(collection(db, 'lab_requests'), where('visite_id', '==', visiteId)) : query(collection(db, 'lab_requests'), where('patientId', '==', pids[0] || ''))),
          getDocs(visiteId ? query(collection(db, 'pending_prescriptions'), where('visite_id', '==', visiteId)) : query(collection(db, 'pending_prescriptions'), where('patientId', '==', pids[0] || ''))),
        ]);

        // Group Actes & Soins (all prescribed items with live financial status)
        const actsSeen = new Set<string>();
        const actsList: any[] = [];
        actsSnap.docs.forEach(docSnap => {
          const d = { id: docSnap.id, ...(docSnap.data() as any) };
          if (!belongsToTenant(d, activeTenantId) || !matchesSession(d) || !isNotCancelled(d)) return;
          const groupKey = d.prescriptionGroupId || d.id;
          if (actsSeen.has(groupKey)) return;
          actsSeen.add(groupKey);
          const qty = Number(d.totalScheduledDoses || d.quantity || 1);
          const unitPrice = Number(d.unitPrice ?? d.price ?? 0);
          actsList.push({
            id: d.id,
            name: d.actName || d.name || 'Soin / Acte Infirmier',
            quantity: qty,
            unitPrice,
            totalPrice: Number(d.totalPrice ?? unitPrice * qty),
            finStatus: resolveItemFinStatus(d),
          });
        });

        // Examens Labo
        const labsList: any[] = [];
        labsSnap.docs.forEach(docSnap => {
          const d = { id: docSnap.id, ...(docSnap.data() as any) };
          if (!belongsToTenant(d, activeTenantId) || !matchesSession(d) || !isNotCancelled(d)) return;
          const finStatus = resolveItemFinStatus(d);
          if (Array.isArray(d.exams) && d.exams.length > 0) {
            d.exams.forEach((ex: any, i: number) => {
              const unitPrice = Number(ex.price ?? 0);
              labsList.push({
                id: `${d.id}-${i}`,
                name: ex.name || ex.examName || 'Examen Labo',
                quantity: 1,
                unitPrice,
                totalPrice: unitPrice,
                finStatus,
              });
            });
          } else {
            const unitPrice = Number(d.price ?? d.totalAmount ?? 0);
            labsList.push({
              id: d.id,
              name: d.examName || d.name || 'Examen Labo',
              quantity: 1,
              unitPrice,
              totalPrice: unitPrice,
              finStatus,
            });
          }
        });

        // Ordonnance (Pharmacie)
        const pharmaList: any[] = [];
        pharmaSnap.docs.forEach(docSnap => {
          const d = { id: docSnap.id, ...(docSnap.data() as any) };
          if (!belongsToTenant(d, activeTenantId) || !matchesSession(d) || !isNotCancelled(d)) return;
          const finStatus = resolveItemFinStatus(d);
          if (Array.isArray(d.items) && d.items.length > 0) {
            d.items.forEach((it: any, i: number) => {
              const qty = Number(it.quantity || 1);
              const unitPrice = Number(it.unitPrice ?? it.price ?? 0);
              pharmaList.push({
                id: `${d.id}-${i}`,
                name: it.name || it.medicationName || 'Médicament',
                quantity: qty,
                unitPrice,
                totalPrice: Number(it.totalPrice ?? unitPrice * qty),
                finStatus,
              });
            });
          } else {
            const qty = Number(d.quantity || 1);
            const unitPrice = Number(d.unitPrice ?? d.price ?? d.totalAmount ?? 0);
            pharmaList.push({
              id: d.id,
              name: d.medicationName || d.name || 'Ordonnance Pharmacie',
              quantity: qty,
              unitPrice,
              totalPrice: unitPrice * qty,
              finStatus,
            });
          }
        });

        // Merge unsaved local items from compilationData if not already in Firestore
        (compilationData?.prescriptions || []).forEach((p: any, idx: number) => {
          const exists = pharmaList.some(x => x.name.toLowerCase() === String(p.name || '').toLowerCase());
          if (!exists) {
            const qty = Number(p.quantity || p.totalBoxes || 1);
            const unitPrice = Number(p.price || 0);
            pharmaList.push({
              id: `local-ph-${idx}`,
              name: p.name,
              quantity: qty,
              unitPrice,
              totalPrice: unitPrice * qty,
              finStatus: resolveItemFinStatus(p),
            });
          }
        });
        (compilationData?.examensDemandes || []).forEach((e: any, idx: number) => {
          const exists = labsList.some(x => x.name.toLowerCase() === String(e.name || '').toLowerCase());
          if (!exists) {
            const unitPrice = Number(e.price || 0);
            labsList.push({
              id: `local-lab-${idx}`,
              name: e.name,
              quantity: 1,
              unitPrice,
              totalPrice: unitPrice,
              finStatus: resolveItemFinStatus(e),
            });
          }
        });

        const totalGlobal = [...actsList, ...labsList, ...pharmaList]
          .filter(item => item.finStatus === 'PENDING')
          .reduce((sum, item) => sum + Number(item.totalPrice || 0), 0);

        if (!cancelled) {
          setClosureUnpaidSummary({
            acts: actsList,
            labs: labsList,
            pharma: pharmaList,
            totalGlobal,
            loading: false,
          });
        }
      } catch (err) {
        console.warn('Error loading end-of-consultation recap:', err);
        if (!cancelled) {
          setClosureUnpaidSummary(prev => ({ ...prev, loading: false }));
        }
      }
    };

    loadSessionUnpaidSummary();
    return () => {
      cancelled = true;
    };
  }, [showClosureDialog, activePatient?.id, activePatient?.visite_id, activeTenantId]);

  const handleDischargeDirectly = async (patient: any) => {
    if (!patient) return;
    try {
      const today = new Date();
      const dateStr = today.toLocaleDateString('fr-FR');
      const timeStr = today.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
      const targetPid = patient.patientId || patient.id;
      const targetDmeId = patient.dmeId || targetPid;
      const isPaid = checkPatientIsPaid(patient);

      // 1. Mark status as 'consulted' in service_queues so they leave the doctor's queue entirely
      const targetIds = [patient.id, patient.patientId, patient.dmeId].filter(Boolean);
      for (const pid of targetIds) {
        const q = query(collection(db, 'service_queues'), where('patientId', '==', pid));
        const snaps = await getDocs(q);
        for (const dSnap of snaps.docs) {
          await updateDoc(doc(db, 'service_queues', dSnap.id), { 
            status: 'consulted',
            isClotured: true,
            consultedAt: today.toISOString()
          });
        }
      }
      if (patient.queueDocId) {
        try {
          await updateDoc(doc(db, 'service_queues', patient.queueDocId), { 
            status: 'consulted',
            isClotured: true,
            consultedAt: today.toISOString()
          });
        } catch (_) {}
      }

      // 2. Put into discharges_waiting so Reception can finalize their physical exit paper
      const dischargeId = `DIS-${targetPid}`;
      await setDoc(doc(db, 'discharges_waiting', dischargeId), sanitizeData(stampTenantData({
        id: dischargeId,
        docId: dischargeId,
        patientId: targetPid,
        dmeId: targetDmeId,
        name: `${patient.lastName || ''} ${patient.firstName || ''}`.trim(),
        patientName: `${patient.lastName || ''} ${patient.firstName || ''}`.trim(),
        admissionDate: patient.date || dateStr,
        department: patient.service || patient.queueName || 'Médecine Générale',
        status: 'READY_FOR_DISCHARGE',
        medicalClearance: true,
        hospitalizationClosed: true,
        financialClearance: isPaid,
        doctorName: user?.name || user?.username || 'Docteur',
        source: 'CONSULTATION',
        dischargedAt: today.toISOString(),
        createdAt: today.toISOString()
      }, user)), { merge: true });

      // 3. Trace in audit logs
      await setDoc(doc(collection(db, 'audit_logs')), {
        user: user?.name || user?.email || 'Docteur',
        role: 'DOCTOR',
        date: dateStr,
        time: timeStr,
        timestamp: today.toISOString(),
        action: `Libération du patient (Sortie directe domicile) - Patient : ${patient.lastName || ''} ${patient.firstName || ''}`,
        details: { patientId: targetPid, dischargeId },
        module: 'Consultation'
      });

      // 4. Update the local patients list
      if (setWaitingQueue) {
        setWaitingQueue(prev => prev.filter(p => p.id !== patient.id && p.patientId !== targetPid && p.queueDocId !== patient.queueDocId));
      }

      // 5. Clean active patient state and return
      setActivePatient(null);
      setActiveMenu('WAITING_ROOM');

      window.dispatchEvent(new CustomEvent('app-notification', { 
        detail: `✓ Patient libéré avec succès (Sortie Directe)` 
      }));
    } catch (e) {
      console.error("Discharge error: ", e);
    }
  };

  // Quick hospitalisation form states
  const [hospForm, setHospForm] = useState({
    motif: '',
    service: 'Médecine interne',
    priorite: 'Moyenne',
    duree: 3,
    observations: ''
  });

  // Keep hospitalisation form in sync with active patient
  useEffect(() => {
    if (activePatient) {
      setHospForm(prev => ({
        ...prev,
        motif: activePatient.motif || '',
        observations: ''
      }));
    }
  }, [activePatient]);

  // Robust verification of patient payment status including real-time cross-referencing with paymentRequests
  const checkPatientIsPaid = (patient: any): boolean => {
    if (!patient) return false;
    const pStatus = (patient.paymentStatus || '').toUpperCase();
    if (['SOLDE', 'PAID', 'PAYE', 'PAYÉ', 'VALIDE', 'EXONERE', 'ASSURANCE', 'PEC', 'ADVANCE', 'PARTIAL', 'TIERS_PAYANT', 'PRIS_EN_CHARGE'].includes(pStatus)) {
      return true;
    }
    const tStatus = (patient.ticketStatut || '').toUpperCase();
    if (['PAYE', 'PAYÉ', 'VALIDE', 'SOLDE', 'OK'].includes(tStatus)) {
      return true;
    }
    if (patient.hospitalizedOrigin || patient.isExempt || patient.fee === 0 || patient.emergencyBypass) {
      return true;
    }
    const pid = patient.id || patient.patientId || patient.dmeId;
    const pName = `${patient.lastName || ''} ${patient.firstName || ''}`.trim().toLowerCase();

    if (paymentRequests && paymentRequests.length > 0) {
      const hasPaid = paymentRequests.some(pr => {
        const matchesPatient = (pid && (pr.patientId === pid || (pr as any).dmeId === pid)) ||
          (pName.length > 3 && pr.patientName && pr.patientName.toLowerCase().includes(pName));
        const isHandled = pr.status === 'PAID' || pr.status === 'VALIDATED' || ((pr.amountPaid || 0) >= (pr.totalAmount || 0) && (pr.totalAmount || 0) > 0) || (pr.amountPaid || 0) > 0;
        return matchesPatient && isHandled;
      });
      if (hasPaid) return true;
    }
    return false;
  };

  const isGenericConsultationMotif = (val?: string) => {
    const s = String(val || '').trim().toLowerCase();
    if (!s) return true;
    return [
      'consultation',
      'consultation dossier patient',
      'parcours actif',
      'suivi',
      'réorientation',
      'transfert',
      'admission',
    ].includes(s);
  };

  // Start clinical workspace directly (Auto-Bypass when consultation act already exists)
  const enterConsultationWorkspace = (patient: any, resolvedMotif?: string, resolvedActId?: string) => {
    const finalPatient = {
      ...patient,
      status: 'in_consultation',
      ...(resolvedMotif ? { motif_consultation: resolvedMotif, motifLabel: resolvedMotif, motif: resolvedMotif } : {}),
      ...(resolvedActId ? { acte_id: resolvedActId } : {}),
    };

    if (setWaitingQueue) {
      setWaitingQueue(prev => prev.map(p =>
        (p.id === patient.id || p.queueDocId === patient.queueDocId || (patient.patientId && p.patientId === patient.patientId))
          ? { ...p, ...finalPatient, status: 'in_consultation' }
          : p
      ));
    }
    setActivePatient(finalPatient);
    setConsultationTab('MEDICAL');
    setActiveMenu('CONSULTATION');

    const isPaid = checkPatientIsPaid(finalPatient);
    const isEmergency = finalPatient.priority === 'critique' || finalPatient.priority === 'urgent';

    if (!isPaid) {
      window.dispatchEvent(new CustomEvent('app-notification', {
        detail: `⚠️ Information Caisse : Le ticket d'admission de ${finalPatient.lastName} ${finalPatient.firstName} est en attente de règlement. Dossier ouvert pour prise en charge médicale.`
      }));
    }

    // Background Firestore sync (non-blocking)
    (async () => {
      try {
        const today = new Date();
        const targetIds = [finalPatient.id, finalPatient.patientId, finalPatient.dmeId].filter(Boolean);
        for (const pid of targetIds) {
          const q = query(collection(db, 'service_queues'), where('patientId', '==', pid));
          const snaps = await getDocs(q);
          for (const dSnap of snaps.docs) {
            await updateDoc(doc(db, 'service_queues', dSnap.id), {
              status: 'in_consultation',
              takenInCharge: true,
              attente_module: 'EN_COURS',
              calledAt: today.toISOString(),
              emergencyBypass: !isPaid && isEmergency,
              ...(resolvedActId ? { acte_id: resolvedActId } : {}),
              ...(resolvedMotif ? { motif_consultation: resolvedMotif, motifLabel: resolvedMotif } : {}),
            });
          }

          const qDme = query(collection(db, 'service_queues'), where('dmeId', '==', pid));
          const snapsDme = await getDocs(qDme);
          for (const dSnap of snapsDme.docs) {
            await updateDoc(doc(db, 'service_queues', dSnap.id), {
              status: 'in_consultation',
              calledAt: today.toISOString(),
              emergencyBypass: !isPaid && isEmergency,
            });
          }
        }

        if (finalPatient.queueDocId) {
          try {
            await updateDoc(doc(db, 'service_queues', finalPatient.queueDocId), {
              status: 'in_consultation',
              calledAt: today.toISOString(),
              emergencyBypass: !isPaid && isEmergency,
            });
          } catch (_) {}
        }

        const actionText = (!isPaid && isEmergency)
          ? `⚡ Prise en charge d'URGENCE (Bypass Caisse / Dette) - Statut: En consultation`
          : `Appel Patient - Statut mis à jour: En consultation (in_consultation)`;

        await setDoc(doc(collection(db, 'audit_logs')), {
          user: user?.name || user?.email || 'Docteur',
          role: 'DOCTOR',
          date: today.toLocaleDateString('fr-FR'),
          time: today.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }),
          timestamp: today.toISOString(),
          action: actionText,
          details: {
            patientId: finalPatient.id,
            name: `${finalPatient.lastName} ${finalPatient.firstName}`,
            emergencyOverride: !isPaid && isEmergency,
            priority: finalPatient.priority || 'normal',
            acte_id: finalPatient.acte_id || null,
            motif_consultation: finalPatient.motif_consultation || finalPatient.motifLabel || finalPatient.motif || null,
          },
          module: 'Consultation'
        });
      } catch (e) {
        console.error("Error setting service_queues in_consultation status:", e);
      }
    })();
  };

  // Handle starting a consultation with auto-bypass when Accueil already defined the consultation act
  const handleStartConsultation = async (patient: any) => {
    const directActId = patient.acte_id || patient.actId || '';
    const directMotif = patient.motif_consultation || patient.motifLabel || patient.motif || '';

    if (directActId || !isGenericConsultationMotif(directMotif)) {
      // Fast-Track Bypass: drop doctor directly into Dossier Patient
      enterConsultationWorkspace(patient, directMotif, directActId);
      return;
    }

    // Inspect active visite_id payload in Firestore for pre-selected acte_id / motif_consultation
    try {
      let visitData: any = null;
      if (patient.visite_id) {
        const vSnap = await getDoc(doc(db, 'visites', patient.visite_id));
        if (vSnap.exists()) visitData = { id: vSnap.id, ...vSnap.data() };
      } else {
        visitData = await findActiveVisitForPatient(
          [patient.patientId, patient.id, patient.dmeId].filter(Boolean) as string[],
          activeTenantId
        );
      }

      if (visitData) {
        const dests = Array.isArray(visitData.destinations) ? visitData.destinations : [];
        const consultDest = [...dests].reverse().find((d: any) =>
          String(d.service || '').toLowerCase().includes('consult') || d.acte_id || d.motif_consultation
        );
        const vActId = visitData.acte_id || consultDest?.acte_id || '';
        const vMotif = visitData.motif_consultation || consultDest?.motifLabel || consultDest?.motif || '';
        if (vActId || !isGenericConsultationMotif(vMotif)) {
          enterConsultationWorkspace(
            { ...patient, visite_id: visitData.visite_id || visitData.id },
            vMotif,
            vActId
          );
          return;
        }
      }
    } catch (e) {
      console.warn('Could not inspect active visite_id for auto-bypass:', e);
    }

    // Fallback: No specific consultation act attached -> show "Choix de la consultation" modal
    setPendingConsultPatient(patient);
    setSelectedConsultActId(consultationActs[0]?.id || '');
    setShowConsultationTypeModal('SELECT');
  };

  // Save/Update Consultation Type (Fallback selection or "Modifier le type" Caisse sync)
  const handleConfirmConsultationType = async () => {
    const chosenAct = consultationActs.find((a: any) => a.id === selectedConsultActId);
    if (!chosenAct) return;
    const targetPt = showConsultationTypeModal === 'EDIT' ? activePatient : pendingConsultPatient;
    if (!targetPt) return;

    setIsUpdatingConsultType(true);
    try {
      const newMotif = chosenAct.name;
      const newPrice = Number(chosenAct.price || 0);
      const pids = [targetPt.patientId, targetPt.id, targetPt.dmeId].filter(Boolean) as string[];

      if (showConsultationTypeModal === 'SELECT') {
        setShowConsultationTypeModal(false);
        setPendingConsultPatient(null);
        enterConsultationWorkspace(
          { ...targetPt, consultationPrice: newPrice },
          newMotif,
          chosenAct.id
        );
        if (targetPt.visite_id) {
          updateDoc(doc(db, 'visites', targetPt.visite_id), {
            acte_id: chosenAct.id,
            motif_consultation: newMotif,
            updatedAt: new Date().toISOString(),
          }).catch(() => {});
        }
        return;
      }

      // EDIT mode: update activePatient, visite, service_queues & sync Caisse difference
      const oldPrice = Number(targetPt.consultationPrice || 0);
      const updatedPt = {
        ...targetPt,
        acte_id: chosenAct.id,
        motif_consultation: newMotif,
        motifLabel: newMotif,
        motif: newMotif,
        consultationPrice: newPrice,
      };
      setActivePatient(updatedPt);
      if (setWaitingQueue) {
        setWaitingQueue(prev => prev.map(p => (p.id === targetPt.id ? { ...p, ...updatedPt } : p)));
      }

      if (targetPt.visite_id) {
        await updateDoc(doc(db, 'visites', targetPt.visite_id), {
          acte_id: chosenAct.id,
          motif_consultation: newMotif,
          updatedAt: new Date().toISOString(),
        }).catch(() => {});
      }

      if (targetPt.queueDocId) {
        await updateDoc(doc(db, 'service_queues', targetPt.queueDocId), {
          acte_id: chosenAct.id,
          motif_consultation: newMotif,
          motifLabel: newMotif,
          motif: newMotif,
        }).catch(() => {});
      }

      // Sync with Caisse (payment_requests)
      const matchingPr = (paymentRequests || []).find((pr: any) => {
        const matchesVisit = targetPt.visite_id && pr.visite_id === targetPt.visite_id;
        const matchesPt = pids.includes(pr.patientId) || pids.includes(pr.patientDme);
        const isConsult = String(pr.type || '').toUpperCase() === 'CONSULTATION';
        return (matchesVisit || matchesPt) && isConsult;
      });

      if (matchingPr) {
        const prSt = String(matchingPr.status || '').toUpperCase();
        const prevUnit = Number(matchingPr.items?.[0]?.unitPrice ?? matchingPr.totalAmount ?? oldPrice);
        if (['PENDING', 'PARTIAL', 'EN_ATTENTE_CAISSE'].includes(prSt)) {
          const updatedItems = [
            {
              id: chosenAct.id,
              name: newMotif,
              quantity: 1,
              unitPrice: newPrice,
              totalPrice: newPrice,
            },
            ...(matchingPr.items || []).slice(1),
          ];
          const newTotal = updatedItems.reduce((s, it) => s + Number(it.totalPrice || 0), 0);
          const paidAmt = Number((matchingPr as any).amountPaid || 0);
          await updateDoc(doc(db, 'payment_requests', matchingPr.id), sanitizeData({
            items: updatedItems,
            totalAmount: newTotal,
            remainingAmount: Math.max(0, newTotal - paidAmt),
            updatedAt: new Date().toISOString(),
          }));
        } else if (newPrice > prevUnit) {
          const diff = newPrice - prevUnit;
          const suppRef = doc(collection(db, 'payment_requests'));
          await setDoc(suppRef, sanitizeData(stampTenantData({
            id: suppRef.id,
            patientId: targetPt.patientId || targetPt.id,
            patientName: `${targetPt.lastName || ''} ${targetPt.firstName || ''}`.trim(),
            visite_id: targetPt.visite_id || matchingPr.visite_id || '',
            requestingService: 'Consultation',
            sourceModule: 'Consultation',
            type: 'CONSULTATION',
            items: [{
              id: `DIFF-${chosenAct.id}`,
              name: `Ajustement Type Consultation (${newMotif})`,
              quantity: 1,
              unitPrice: diff,
              totalPrice: diff,
            }],
            totalAmount: diff,
            amountPaid: 0,
            remainingAmount: diff,
            status: 'PENDING',
            createdAt: new Date().toISOString(),
          }, user, establishment)));
        } else if (newPrice < prevUnit) {
          const diff = prevUnit - newPrice;
          const notifRef = doc(collection(db, 'notifications'));
          await setDoc(notifRef, sanitizeData(stampTenantData({
            id: notifRef.id,
            message: `Ajustement Caisse (-${diff.toLocaleString()} FCFA) : ${targetPt.lastName} ${targetPt.firstName} passé à ${newMotif}`,
            module: 'Consultation',
            targetModules: ['Cashier'],
            createdAt: new Date().toISOString(),
          }, user, establishment)));
        }
      }

      window.dispatchEvent(new CustomEvent('app-notification', {
        detail: `✅ Type de consultation mis à jour : ${newMotif} (synchronisé avec la Caisse).`
      }));
      setShowConsultationTypeModal(false);
    } catch (err) {
      console.error('Error updating consultation type:', err);
    } finally {
      setIsUpdatingConsultType(false);
    }
  };

  const handleEndSession = async () => {
    if (activePatient) {
      if(isEndingSession) return;
      setIsEndingSession(true);
      try {
        const today = new Date();
        const dateStr = today.toLocaleDateString('fr-FR');
        const timeStr = today.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
        const targetPid = activePatient.patientId || activePatient.id;
        const targetDmeId = activePatient.dmeId || targetPid;
        const practitionerName = user?.name || user?.username || 'Docteur';
        const practitionerId = user?.id || '';
        const isPaid = checkPatientIsPaid(activePatient);

        // 1. Mark status as 'consulted' in service_queues across all aliases
        const targetIds = [activePatient.id, activePatient.patientId, activePatient.dmeId].filter(Boolean);
        for (const pid of targetIds) {
          const q = query(collection(db, 'service_queues'), where('patientId', '==', pid));
          const snaps = await getDocs(q);
          for (const dSnap of snaps.docs) {
            await updateDoc(doc(db, 'service_queues', dSnap.id), { 
              status: 'consulted',
              isClotured: true,
              practitionerId,
              practitionerName,
              consultedAt: today.toISOString()
            });
          }
        }
        if ((activePatient as any).queueDocId) {
          try {
            await updateDoc(doc(db, 'service_queues', (activePatient as any).queueDocId), {
              status: 'consulted',
              isClotured: true,
              practitionerId,
              practitionerName,
              consultedAt: today.toISOString()
            });
          } catch (_) {}
        }
        
        // 2. Push/Update discharges_waiting for Reception so patient appears in Sorties Administratives
        if (activePatient.status !== 'hospitalized') {
          const dischargeId = `DIS-${targetPid}`;
          await setDoc(doc(db, 'discharges_waiting', dischargeId), sanitizeData(stampTenantData({
            id: dischargeId,
            docId: dischargeId,
            patientId: targetPid,
            dmeId: targetDmeId,
            name: `${activePatient.lastName || ''} ${activePatient.firstName || ''}`.trim(),
            patientName: `${activePatient.lastName || ''} ${activePatient.firstName || ''}`.trim(),
            admissionDate: activePatient.date || dateStr,
            dischargeDate: today.toISOString(),
            status: 'waiting',
            medicalClearance: true,
            financialClearance: isPaid,
            hospitalizationClosed: true,
            doctorName: practitionerName,
            source: 'CONSULTATION',
            department: activePatient.service || activePatient.queueName || 'Consultation',
            createdAt: today.toISOString()
          }, user)), { merge: true });
        }

        // 3. Ensure a consultation record exists in 'consultations' and 'patient_history'
        const consultationId = activePatient.consultationId || `CONS-${Math.floor(Math.random() * 1000000)}`;
        const consRef = doc(db, 'consultations', consultationId);
        const consSnap = await getDoc(consRef);
        if (!consSnap.exists()) {
          const nowIso = today.toISOString();
          const consPayload = stampTenantData({
            id: consultationId,
            patientId: targetPid,
            patientName: `${activePatient.lastName || ''} ${activePatient.firstName || ''}`.trim(),
            patient: `${activePatient.lastName || ''} ${activePatient.firstName || ''}`.trim(),
            dmeId: targetDmeId,
            age: activePatient.age,
            gender: activePatient.gender,
            date: dateStr,
            time: timeStr,
            doctor: practitionerName,
            doctorName: practitionerName,
            doctorId: practitionerId,
            practitionerId,
            practitionerName,
            practitionerRole: user?.role || 'MEDECIN',
            motif: activePatient.motif || 'Consultation clinique',
            diagnosis: 'Consultation conclue',
            observation: 'Session terminée par le praticien',
            type: 'Consultation Générale',
            status: 'cloture',
            isClotured: true,
            cloturedAt: nowIso,
            createdAt: nowIso
          }, user);
          await setDoc(consRef, sanitizeData(consPayload));
          deductConsumablesForAct({
            actId: (activePatient as any).actId,
            actName: activePatient.motifLabel || activePatient.motif || 'Consultation Générale',
            user,
            establishment,
            moduleSource: 'Consultation'
          }).catch(() => {});

          const historyId = `HIST-${targetPid}-${consultationId}`;
          await setDoc(doc(db, 'patient_history', historyId), sanitizeData(stampTenantData({
            id: historyId,
            patientId: targetPid,
            consultationId: consultationId,
            dmeId: targetDmeId,
            date: dateStr,
            time: timeStr,
            doctor: practitionerName,
            doctorId: practitionerId,
            practitionerId,
            practitionerName,
            motif: activePatient.motif || 'Consultation',
            diagnosis: 'Consultation conclue',
            status: 'cloture',
            isClotured: true,
            createdAt: nowIso
          }, user)));
        }

        window.dispatchEvent(new CustomEvent('app-notification', {
          detail: `Session terminée pour ${activePatient.firstName || ''} ${activePatient.lastName || ''}`
        }));
      } catch (e) {
        console.error("End session error: ", e);
      } finally {
        setIsEndingSession(false);
      }
    }
    if (setWaitingQueue && activePatient) {
      const pId = activePatient.id;
      const ptId = activePatient.patientId;
      const qDocId = (activePatient as any).queueDocId;
      setWaitingQueue(prev => prev.filter(p => 
        p.id !== pId && 
        p.patientId !== ptId && 
        (!qDocId || p.queueDocId !== qDocId)
      ));
    }
    setActivePatient(null);
    setActiveMenu('WAITING_ROOM');
  };

  // Callback to handle patient cancellation from wait room (Point 1.3)
  const handleCancelPatient = async (patient: any, reason: string) => {
    try {
      const today = new Date();
      const dateStr = today.toLocaleDateString('fr-FR');
      const timeStr = today.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });

      // 1. Audit trace
      await setDoc(doc(collection(db, 'audit_logs')), {
        user: user?.name || user?.email || 'Médecin d\'Orientation',
        role: 'DOCTOR',
        date: dateStr,
        time: timeStr,
        timestamp: today.toISOString(),
        action: `Annulation de patient en file d'attente - ${patient.lastName} ${patient.firstName}`,
        details: { patientId: patient.id, reason },
        module: 'Consultation'
      });

      // 2. Local queue removal
      if (setWaitingQueue) {
        setWaitingQueue(prev => prev.filter(p => p.id !== patient.id));
      }

      // 3. Sync into Firestore waiting list
      const q = query(collection(db, 'service_queues'), where('patientId', '==', patient.id));
      const snaps = await getDocs(q);
      snaps.forEach(async (dSnap) => {
        await updateDoc(doc(db, 'service_queues', dSnap.id), { status: 'cancelled', cancelReason: reason });
      });

      window.dispatchEvent(new CustomEvent('app-notification', { 
        detail: `Consultation annulée pour ${patient.lastName} ${patient.firstName}.` 
      }));
    } catch (e) {
      console.error("Cancel patient error: ", e);
    }
  };

  // Callback to handle patient reorientation with mandatory confirmation & atomic single-location transfer
  const [pendingReorientation, setPendingReorientation] = useState<{
    patient: any;
    targetService: string;
    targetLabel: string;
    detected: DetectedActiveLocation | null;
    currentLabel: string;
  } | null>(null);
  const [isExecutingReorientation, setIsExecutingReorientation] = useState(false);

  const executeConfirmedReorientation = async (
    patient: any,
    targetService: string,
    detected: DetectedActiveLocation | null
  ) => {
    setIsExecutingReorientation(true);
    try {
      const targetStage = mapServiceNameToStage(targetService);
      const targetLabel =
        targetStage === 'URGENCES'
          ? 'Urgences'
          : targetStage === 'MATERNITE'
          ? 'Maternité'
          : targetStage === 'SOINS'
          ? 'Soins Infirmiers'
          : targetService;
      const fullName = `${patient.lastName || ''} ${patient.firstName || ''}`.trim() || patient.patientName || 'Patient';

      await executeAtomicPatientTransfer({
        tenantId: activeTenantId,
        patientId: patient.patientId || patient.id,
        patientIds: [patient.id, patient.patientId, patient.dmeId],
        patientName: fullName,
        firstName: patient.firstName || '',
        lastName: patient.lastName || '',
        age: patient.age,
        gender: patient.gender,
        dmeId: patient.dmeId || patient.patientId || patient.id,
        visiteId: patient.visite_id || detected?.visiteId,
        targetStage,
        targetServiceLabel: targetLabel,
        sourceModule: 'Consultation',
        motif: patient.motif || `Réorientation médicale vers ${targetLabel}`,
        vitals: patient.vitals,
        user,
        establishment,
        detectedLocation: detected,
        createDestinationEntry: true,
      });

      if (setWaitingQueue) {
        setWaitingQueue((prev) =>
          prev.filter((p) => p.id !== patient.id && p.patientId !== (patient.patientId || patient.id))
        );
      }
      if (activePatient && (activePatient.id === patient.id || activePatient.patientId === patient.id)) {
        setActivePatient(null);
        setActiveMenu('WAITING_ROOM');
      }

      window.dispatchEvent(new CustomEvent('app-notification', {
        detail: `⚡ ${fullName} transféré(e) vers ${targetLabel} (transfert atomique validé).`
      }));
      setPendingReorientation(null);
    } catch (e) {
      console.error('Reorientation error: ', e);
    } finally {
      setIsExecutingReorientation(false);
    }
  };

  const handleReorientPatient = async (patient: any, targetService: string) => {
    try {
      const detected = await detectPatientActiveLocation({
        tenantId: activeTenantId,
        patientIds: [patient.id, patient.patientId, patient.dmeId],
        visiteId: patient.visite_id,
      });
      const targetStage = mapServiceNameToStage(targetService);
      const targetLabel =
        targetStage === 'URGENCES'
          ? 'Urgences'
          : targetStage === 'MATERNITE'
          ? 'Maternité'
          : targetStage === 'SOINS'
          ? 'Soins Infirmiers'
          : formatStageDisplayName(targetStage) || targetService;
      const currentLabel =
        detected?.fullLocationLabel ||
        patient.locationLabel ||
        patient.service ||
        'Consultation';

      setPendingReorientation({
        patient,
        targetService,
        targetLabel,
        detected,
        currentLabel,
      });
    } catch (e) {
      console.error('Reorientation pre-check error:', e);
    }
  };

  // Submit clinical hospitalization request (Point 7)
  const handleConfirmHospitalization = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activePatient || isHospitalizing) return;

    // Prevent double hospitalization
    try {
      const q = query(
        collection(db, 'inpatient_records'),
        where('patientId', '==', activePatient.id),
        where('status', '==', 'admitted')
      );
      const snapshot = await getDocs(q);
      
      if (!snapshot.empty) {
        window.dispatchEvent(new CustomEvent('app-notification', { 
          detail: `Erreur: ${activePatient.lastName} ${activePatient.firstName} est déjà hospitalisé.` 
        }));
        setShowHospitalizationDialog(false);
        return;
      }
    } catch (err) {
      console.error("Error checking existing hospitalization:", err);
    }

    setIsHospitalizing(true);
    const today = new Date();
    try {
      const hospReqId = `HOSP-${Math.floor(Math.random() * 1000000)}`;

      await setDoc(doc(db, 'hospitalisation_requests', hospReqId), sanitizeData(stampTenantData({
        id: hospReqId,
        patientId: activePatient.id,
        patientName: `${activePatient.lastName} ${activePatient.firstName}`,
        age: activePatient.age,
        gender: activePatient.gender,
        date: today.toLocaleDateString('fr-FR'),
        time: today.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }),
        service: hospForm.service,
        priority: hospForm.priorite,
        dureePrevisionnelle: hospForm.duree,
        motif: hospForm.motif,
        observations: hospForm.observations,
        status: 'pending',
        requestedBy: user?.name || user?.username || 'Docteur',
        requestedById: user?.id || '',
        doctor: user?.name || user?.username || 'Docteur',
        doctorId: user?.id || '',
        practitionerId: user?.id || '',
        practitionerName: user?.name || user?.username || 'Docteur',
        practitionerRole: user?.role || 'MEDECIN',
        createdAt: today.toISOString()
      }, user)));

      await setDoc(doc(collection(db, 'audit_logs')), {
        user: user?.name || user?.email || 'Docteur',
        role: 'DOCTOR',
        date: today.toLocaleDateString('fr-FR'),
        time: today.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }),
        timestamp: today.toISOString(),
        action: `Demande d'hospitalisation initiée - Patient: ${activePatient.lastName} ${activePatient.firstName}`,
        details: { hospReqId, service: hospForm.service, priority: hospForm.priorite },
        module: 'Consultation'
      });

      // Clear queue status in service_queues
      const q = query(collection(db, 'service_queues'), where('patientId', '==', activePatient.id));
      const snaps = await getDocs(q);
      for (const dSnap of snaps.docs) {
        await updateDoc(doc(db, 'service_queues', dSnap.id), { status: 'hospitalized' });
      }

      if (setWaitingQueue) {
        setWaitingQueue(prev => prev.filter(p => p.id !== activePatient.id));
      }

      setActivePatient(null);
      setShowHospitalizationDialog(false);
      setActiveMenu('WAITING_ROOM');

      window.dispatchEvent(new CustomEvent('app-notification', { 
        detail: `Demande d'hospitalisation créée pour ${activePatient.lastName} ${activePatient.firstName} (${hospForm.service}).` 
      }));
    } catch (e) {
      console.error("Inpatient write error: ", e);
    } finally {
      setIsHospitalizing(false);
    }
  };

  // Mandatory Clinical Validation & Closure (Point 9 & Point 8)
  const handleSave = async (data: any) => {
    if (!activePatient) return;

    // Handle generic button click without arguments (forward event to ConsultationActive)
    if (!data || data.nativeEvent) {
      if(isSavingDraft) return;
      setIsSavingDraft(true);
      window.dispatchEvent(new CustomEvent('trigger-consultation-save-draft'));
      return;
    }

    const today = new Date();
    const dateStr = today.toLocaleDateString('fr-FR');
    const timeStr = today.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });

    try {
      const consultationId = activePatient.consultationId || `CONS-${Math.floor(Math.random() * 1000000)}`;

      // 1. Create or update consultation in 'consultations'
      const consDocRef = doc(db, 'consultations', consultationId);
      const practitionerName = user?.name || user?.username || 'Dr. Sarr';
      const practitionerId = user?.id || '';
      const consultationPayload = {
        id: consultationId,
        patientId: activePatient.id,
        patient: `${activePatient.lastName} ${activePatient.firstName}`,
        patientName: `${activePatient.lastName} ${activePatient.firstName}`,
        patientIdRaw: activePatient.id,
        age: activePatient.age,
        gender: activePatient.gender,
        date: dateStr,
        time: timeStr,
        doctor: practitionerName,
        doctorName: practitionerName,
        doctorId: practitionerId,
        practitionerId: practitionerId,
        practitionerName: practitionerName,
        practitionerRole: user?.role || 'MEDECIN',
        doctorEmail: user?.email || '',
        motif: data.motif || clinicalDraft.motif || activePatient.motif || '',
        diagnosis: (data.hypotheses?.principal && data.hypotheses.principal !== 'Diagnostic non précisé')
          ? data.hypotheses.principal
          : (clinicalDraft.diagnosticPrincipal || data.motif || clinicalDraft.motif || activePatient.motif || 'Consultation Clinique'),
        diagnostic_principal: (data.hypotheses?.principal && data.hypotheses.principal !== 'Diagnostic non précisé')
          ? data.hypotheses.principal
          : (clinicalDraft.diagnosticPrincipal || ''),
        diagnostic_differentiel:
          (Array.isArray(data.hypotheses?.differentiels)
            ? data.hypotheses.differentiels.filter(Boolean).join(', ')
            : (data.hypotheses?.differentiel || data.diagnostic_differentiel)) ||
          clinicalDraft.diagnosticDifferentiel ||
          '',
        treatment: data.prescriptions?.map((p: any) => p.name).join(', ') || 'Néant',
        exams: data.examensDemandes?.map((e: any) => e.name).join(', ') || 'Néant',
        prescriptions: Array.isArray(data.prescriptions) ? data.prescriptions : [],
        examensDemandes: Array.isArray(data.examensDemandes) ? data.examensDemandes : [],
        observation: data.observation || clinicalDraft.observation || '',
        type: data.mode === 'gynecologie' ? 'Consultation Gynécologique' : data.mode === 'obstetrique' ? 'CPN / Maternité' : 'Consultation Générale',
        status: 'draft',
        statut: 'EN_COURS',
        updatedAt: today.toISOString(),
        createdAt: today.toISOString()
      };
      await commitFirestoreFast(
        setDoc(consDocRef, sanitizeData(stampTenantData(consultationPayload, user)), { merge: true }),
        350
      );

      // Keep consultationId stored inside activePatient so subsequent edits/closures reference the same doc
      setActivePatient((prev: any) => prev ? { ...prev, consultationId } : null);

      // 2. Write/update in 'patient_history' collection
      const historyId = `HIST-${activePatient.id}-${consultationId}`;
      await setDoc(doc(db, 'patient_history', historyId), sanitizeData(stampTenantData({
        id: historyId,
        patientId: activePatient.id,
        consultationId: consultationId,
        date: dateStr,
        time: timeStr,
        doctor: practitionerName,
        doctorName: practitionerName,
        doctorId: practitionerId,
        practitionerId: practitionerId,
        practitionerName: practitionerName,
        practitionerRole: user?.role || 'MEDECIN',
        motif: data.motif || clinicalDraft.motif || activePatient.motif || '',
        diagnosis: (data.hypotheses?.principal && data.hypotheses.principal !== 'Diagnostic non précisé')
          ? data.hypotheses.principal
          : (clinicalDraft.diagnosticPrincipal || data.motif || clinicalDraft.motif || activePatient.motif || 'Consultation Clinique'),
        diagnostic_principal: (data.hypotheses?.principal && data.hypotheses.principal !== 'Diagnostic non précisé')
          ? data.hypotheses.principal
          : (clinicalDraft.diagnosticPrincipal || ''),
        diagnostic_differentiel:
          (Array.isArray(data.hypotheses?.differentiels)
            ? data.hypotheses.differentiels.filter(Boolean).join(', ')
            : (data.hypotheses?.differentiel || data.diagnostic_differentiel)) ||
          clinicalDraft.diagnosticDifferentiel ||
          '',
        treatment: data.prescriptions || [],
        exams: data.examensDemandes || [],
        observation: data.observation || clinicalDraft.observation || '',
        status: 'draft',
        statut: 'EN_COURS',
        updatedAt: today.toISOString()
      }, user)), { merge: true });

      // 3. Create entry in 'audit_logs'
      await setDoc(doc(collection(db, 'audit_logs')), sanitizeData({
        user: user?.name || user?.email || 'Docteur',
        role: 'DOCTOR',
        date: dateStr,
        time: timeStr,
        timestamp: today.toISOString(),
        action: `Enregistrement de consultation (Brouillon) - Patient: ${activePatient.lastName} ${activePatient.firstName}`,
        details: { consultationId, diagnosis: data.hypotheses?.principal },
        module: 'Consultation'
      }));

      setCompilationData(data);

      window.dispatchEvent(new CustomEvent('app-notification', { 
        detail: `✓ Consultation enregistrée avec succès` 
      }));
    } catch (e) {
      console.error("Save draft failed: ", e);
      window.dispatchEvent(new CustomEvent('app-notification', { 
        detail: `✗ Échec de l'enregistrement de la consultation` 
      }));
    } finally {
      setIsSavingDraft(false);
    }
  };

  const handleCloturer = (data: any) => {
    if (!activePatient) return;

    if (!data || data.nativeEvent) {
      window.dispatchEvent(new CustomEvent('trigger-consultation-cloturer'));
      return;
    }

    const fallbackDiagnosis = (data.hypotheses?.principal && data.hypotheses.principal.trim() !== '' && data.hypotheses.principal !== 'Diagnostic non précisé')
      ? data.hypotheses.principal.trim()
      : (data.motif || activePatient.motif || 'Consultation Clinique');
    const fallbackObservation = (data.observation && data.observation.trim().length >= 10)
      ? data.observation
      : `Consultation réalisée par ${user?.name || 'Dr. Sarr'}. Motif : ${data.motif || activePatient.motif || 'Non précisé'}.`;

    const validatedData = {
      ...data,
      hypotheses: {
        ...data.hypotheses,
        principal: fallbackDiagnosis
      },
      observation: fallbackObservation
    };

    const getClosureItemKey = (it: any, idx: number) =>
      String(it?.id || it?.acte_id || it?.actId || it?.produit_id || it?.medicationId || `${it?.name || 'item'}_${idx}`);

    const untransmittedMeds = (validatedData.prescriptions || [])
      .map((p: any, idx: number) => ({ p, key: getClosureItemKey(p, idx) }))
      .filter(({ p }) => !p.isTransmitted && !p.est_externe && !p.isExternal);
    const untransmittedLabItems = (validatedData.examensDemandes || [])
      .map((e: any, idx: number) => ({ e, key: getClosureItemKey(e, idx) }))
      .filter(({ e }) => !e.isTransmitted && !e.est_externe && !e.isExternal);

    setCompilationData(validatedData);
    setSelectedClosurePharmaKeys(untransmittedMeds.map((x) => x.key));
    setSelectedClosureLabKeys(untransmittedLabItems.map((x) => x.key));
    setDispatchToPharmacy(untransmittedMeds.length > 0);
    setDispatchToLab(untransmittedLabItems.length > 0);
    setShowClosureDialog(true);
  };

  const handleConfirmClosure = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (isClosing) return;
    if (!compilationData || !activePatient) return;
    setIsClosing(true);

    const today = new Date();
    const dateStr = today.toLocaleDateString('fr-FR');
    const timeStr = today.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });

    try {
      const consultationId = activePatient.consultationId || `CONS-${Math.floor(Math.random() * 1000000)}`;

      const batch = writeBatch(db);

      // 1. Write the Clinical Observation document into 'consultations' as clotured & assigned to this practitioner
      const practitionerName = user?.name || user?.username || 'Médecin';
      const practitionerId = user?.id || '';
      const targetPid = activePatient.patientId || activePatient.id;
      const targetDmeId = activePatient.dmeId || targetPid;
      const consDocRef = doc(db, 'consultations', consultationId);
      const consultationPayload = {
        id: consultationId,
        patientId: targetPid,
        patientName: `${activePatient.lastName} ${activePatient.firstName}`,
        patient: `${activePatient.lastName} ${activePatient.firstName}`,
        patientIdRaw: targetPid,
        dmeId: targetDmeId,
        age: activePatient.age,
        gender: activePatient.gender,
        date: dateStr,
        time: timeStr,
        doctor: practitionerName,
        doctorName: practitionerName,
        doctorId: practitionerId,
        practitionerId: practitionerId,
        practitionerName: practitionerName,
        practitionerRole: user?.role || 'MEDECIN',
        doctorEmail: user?.email || '',
        motif: compilationData.motif || clinicalDraft.motif || activePatient?.motif || '',
        diagnosis: (compilationData.hypotheses?.principal && compilationData.hypotheses.principal !== 'Diagnostic non précisé')
          ? compilationData.hypotheses.principal
          : (clinicalDraft.diagnosticPrincipal || compilationData.motif || activePatient?.motif || 'Consultation Clinique'),
        diagnostic_principal: (compilationData.hypotheses?.principal && compilationData.hypotheses.principal !== 'Diagnostic non précisé')
          ? compilationData.hypotheses.principal
          : (clinicalDraft.diagnosticPrincipal || compilationData.motif || activePatient?.motif || 'Consultation Clinique'),
        diagnostic_differentiel:
          (Array.isArray(compilationData.hypotheses?.differentiels)
            ? compilationData.hypotheses.differentiels.filter(Boolean).join(', ')
            : (compilationData.hypotheses?.differentiel || compilationData.diagnostic_differentiel)) ||
          clinicalDraft.diagnosticDifferentiel ||
          '',
        treatment: compilationData.prescriptions?.map((p: any) => p.name).join(', ') || 'Néant',
        exams: compilationData.examensDemandes?.map((e: any) => e.name).join(', ') || 'Néant',
        observation: compilationData.observation || clinicalDraft.observation || '',
        type: compilationData.mode === 'gynecologie' ? 'Consultation Gynécologique' : compilationData.mode === 'obstetrique' ? 'CPN / Maternité' : 'Consultation Générale',
        status: 'cloture',
        statut: 'CLOTUREE',
        isClotured: true,
        date_cloture: today.toISOString(),
        cloturedAt: today.toISOString(),
        cloturedBy: practitionerName,
        cloturedById: practitionerId,
        createdAt: today.toISOString()
      };
      batch.set(consDocRef, sanitizeData(stampTenantData(consultationPayload, user)));

      // Write to patient_history collection with status 'cloture'
      const historyId = `HIST-${targetPid}-${consultationId}`;
      batch.set(doc(db, 'patient_history', historyId), sanitizeData(stampTenantData({
        id: historyId,
        patientId: targetPid,
        consultationId: consultationId,
        dmeId: targetDmeId,
        date: dateStr,
        time: timeStr,
        doctor: practitionerName,
        doctorId: practitionerId,
        practitionerId: practitionerId,
        practitionerName: practitionerName,
        motif: compilationData.motif || clinicalDraft.motif || activePatient?.motif || '',
        diagnosis: (compilationData.hypotheses?.principal && compilationData.hypotheses.principal !== 'Diagnostic non précisé')
          ? compilationData.hypotheses.principal
          : (clinicalDraft.diagnosticPrincipal || compilationData.motif || activePatient?.motif || 'Consultation Clinique'),
        diagnostic_principal: (compilationData.hypotheses?.principal && compilationData.hypotheses.principal !== 'Diagnostic non précisé')
          ? compilationData.hypotheses.principal
          : (clinicalDraft.diagnosticPrincipal || compilationData.motif || activePatient?.motif || 'Consultation Clinique'),
        diagnostic_differentiel:
          (Array.isArray(compilationData.hypotheses?.differentiels)
            ? compilationData.hypotheses.differentiels.filter(Boolean).join(', ')
            : (compilationData.hypotheses?.differentiel || compilationData.diagnostic_differentiel)) ||
          clinicalDraft.diagnosticDifferentiel ||
          '',
        treatment: compilationData.prescriptions || [],
        exams: compilationData.examensDemandes || [],
        observation: compilationData.observation || clinicalDraft.observation || '',
        status: 'cloture',
        statut: 'CLOTUREE',
        isClotured: true,
        date_cloture: today.toISOString(),
        cloturedAt: today.toISOString(),
        updatedAt: today.toISOString()
      }, user)));

      // 2. Create the Pharmacy Request document in 'pending_prescriptions' ONLY for selectively checked non-external items
      const getClosureKey = (it: any, idx: number) =>
        String(it?.id || it?.acte_id || it?.actId || it?.produit_id || it?.medicationId || `${it?.name || 'item'}_${idx}`);

      const untransmittedPrescriptions = dispatchToPharmacy
        ? (compilationData.prescriptions || []).filter((p: any, idx: number) => {
            if (p.isTransmitted || p.est_externe || p.isExternal) return false;
            return selectedClosurePharmaKeys.includes(getClosureKey(p, idx));
          })
        : [];
      if (untransmittedPrescriptions.length > 0) {
        const prescId = compilationData.prescriptionId || `ORD-${activePatient.id}-${consultationId}`;
        const pharmDocRef = doc(db, 'pending_prescriptions', prescId);
        batch.set(pharmDocRef, sanitizeData(stampTenantData({
          id: prescId,
          visite_id: activePatient.visite_id || '',
          consultationId,
          patientId: activePatient.id,
          dmeId: targetDmeId,
          patient: `${activePatient.lastName} ${activePatient.firstName}`,
          patientName: `${activePatient.lastName} ${activePatient.firstName}`,
          doctor: practitionerName,
          doctorName: practitionerName,
          doctorId: practitionerId,
          prescriberId: practitionerId,
          prescriberName: practitionerName,
          practitionerId: practitionerId,
          practitionerName: practitionerName,
          practitionerRole: user?.role || 'MEDECIN',
          date: dateStr,
          items: untransmittedPrescriptions.map((p: any) => ({
            id: p.id || p.produit_id || p.medicationId || '',
            produit_id: p.produit_id || p.medicationId || p.id || '',
            medicationId: p.medicationId || p.produit_id || p.id || '',
            name: p.name,
            posology: p.posologie || p.posology || '',
            quantity: Number(p.quantity) || 1,
            price: Number(p.price ?? p.unitPrice ?? 0) || 0,
            practitionerId: practitionerId,
            practitionerName: practitionerName
          })),
          createdAt: today.toISOString(),
          status: 'pending',
          statut: 'EN_ATTENTE_PHARMACIE'
        }, user, establishment)), { merge: true });
      }

      // 3. Create the Laboratory Exam Request document in 'lab_requests' ONLY for selectively checked lab exams
      let untransmittedExams = dispatchToLab
        ? (compilationData.examensDemandes || []).filter((e: any, idx: number) => {
            if (e.isTransmitted || e.est_externe || e.isExternal) return false;
            return selectedClosureLabKeys.includes(getClosureKey(e, idx));
          })
        : [];
      if (untransmittedExams.length > 0 && activePatient.visite_id) {
        try {
          const existingLabSnap = await getDocs(
            query(
              collection(db, 'lab_requests'),
              where('patientId', '==', activePatient.id),
              where('visite_id', '==', activePatient.visite_id)
            )
          );
          const alreadySentExamNames = new Set<string>();
          existingLabSnap.docs.forEach(d => {
            const data = d.data();
            const st = String(data.status || '').toUpperCase();
            if (data.isCancelled || st.includes('ANNUL') || st === 'CANCELLED') return;
            if (Array.isArray(data.exams)) {
              data.exams.forEach((ex: any) => {
                const n = String(ex?.name || '').trim().toLowerCase();
                if (n) alreadySentExamNames.add(n);
              });
            }
          });
          untransmittedExams = untransmittedExams.filter(
            (e: any) => !alreadySentExamNames.has(String(e.name || '').trim().toLowerCase())
          );
        } catch (err) {
          console.warn('Could not check existing lab_requests for deduplication:', err);
        }
      }
      if (untransmittedExams.length > 0) {
        const labId = compilationData.labRequestId || `LAB-${activePatient.id}-${consultationId}`;
        const labDocRef = doc(db, 'lab_requests', labId);
        const labComputedTotal = untransmittedExams.reduce(
          (sum: number, e: any) => sum + (Number(e.price ?? e.unitPrice ?? 0) || 0),
          0
        );
        const labPayload = sanitizeData(stampTenantData({
          id: labId,
          visite_id: activePatient.visite_id || '',
          consultationId,
          patientId: activePatient.id,
          dmeId: targetDmeId,
          patientName: `${activePatient.lastName} ${activePatient.firstName}`,
          requestingService: 'Consultation',
          department: 'Consultation',
          date: today.toISOString(),
          time: timeStr,
          doctor: practitionerName,
          doctorName: practitionerName,
          doctorId: practitionerId,
          prescriberId: practitionerId,
          prescriberName: practitionerName,
          practitionerId: practitionerId,
          practitionerName: practitionerName,
          practitionerRole: user?.role || 'MEDECIN',
          status: 'en attente',
          billingStatus: labComputedTotal === 0 ? 'exonéré' : 'pending',
          totalAmount: labComputedTotal,
          exams: untransmittedExams.map((e: any) => ({
            actId: e.acte_id || e.actId || e.id || '',
            acte_id: e.acte_id || e.actId || e.id || null,
            name: e.name,
            price: Number(e.price ?? e.unitPrice ?? 0) || 0,
            category: e.category || 'Laboratoire',
            urgent: e.urgent || false,
            practitionerId: practitionerId,
            practitionerName: practitionerName
          })),
          createdAt: today.toISOString()
        }, user, establishment));
        batch.set(labDocRef, labPayload, { merge: true });
        offlineDb.labo_demandes.put({
          pk: `${activeTenantId}::${labId}`,
          id: labId,
          hospital_id: activeTenantId,
          source_collection: 'lab_requests',
          updated_at: today.toISOString(),
          data: labPayload as any,
        }).catch(() => {});
      }

      // 3b. Route any untransmitted Soins Infirmiers (e.g. segmented from Catalogue Protocoles) to nursing_acts & Caisse
      let untransmittedSoins = Array.isArray(compilationData.soinsDemandes)
        ? compilationData.soinsDemandes.filter((s: any) => s && !s.isTransmitted)
        : [];
      if (untransmittedSoins.length > 0 && activePatient.visite_id) {
        try {
          const existingSoinsSnap = await getDocs(
            query(
              collection(db, 'nursing_acts'),
              where('patientId', '==', activePatient.id),
              where('visite_id', '==', activePatient.visite_id)
            )
          );
          const alreadySentNames = new Set(
            existingSoinsSnap.docs
              .map(d => d.data())
              .filter(d => !d.isCancelled && !String(d.status || '').toUpperCase().includes('ANNUL'))
              .map(d => String(d.actName || d.careName || d.name || d.actType || '').trim().toLowerCase())
              .filter(Boolean)
          );
          untransmittedSoins = untransmittedSoins.filter(
            (s: any) => !alreadySentNames.has(String(s.name || '').trim().toLowerCase())
          );
        } catch (err) {
          console.warn('Could not check existing nursing_acts for deduplication:', err);
        }
      }
      if (untransmittedSoins.length > 0) {
        const grossSoins = untransmittedSoins.reduce(
          (sum: number, s: any) => sum + Number(s.price || 0) * Math.max(1, Number(s.quantity || 1)),
          0
        );
        let soinsPrId = '';
        if (grossSoins > 0) {
          soinsPrId = `PR-SOIN-${Date.now()}`;
          const soinsPartnerEval = await resolvePatientPartnerAndPricing({
            tenantId: activeTenantId,
            patientId: activePatient.id,
            visiteId: activePatient.visite_id || '',
            patientRecord: activePatient,
            moduleCode: 'SOINS_INFIRMIERS',
            prixInitial: grossSoins,
          });
          const soinsPricing = soinsPartnerEval.pricing;
          const netSoins = soinsPricing ? soinsPricing.net_a_payer_patient : grossSoins;
          batch.set(
            doc(db, 'payment_requests', soinsPrId),
            sanitizeData(
              stampTenantData(
                {
                  id: soinsPrId,
                  visite_id: activePatient.visite_id || '',
                  patientId: activePatient.id,
                  patientName: `${activePatient.lastName} ${activePatient.firstName}`,
                  requestingService: 'Consultation',
                  sourceModule: 'Consultation',
                  type: 'SOIN',
                  items: untransmittedSoins.map((s: any, idx: number) => ({
                    id: `item-soin-${soinsPrId}-${idx}`,
                    acte_id: s.acte_id || s.id || null,
                    name: `Soin Infirmier : ${s.name}`,
                    quantity: Math.max(1, Number(s.quantity || 1)),
                    unitPrice: Number(s.price || 0),
                    totalPrice: Number(s.price || 0) * Math.max(1, Number(s.quantity || 1)),
                    practitionerId,
                    practitionerName,
                    practitionerRole: user?.role || 'MEDECIN',
                  })),
                  totalAmount: netSoins,
                  amountPaid: 0,
                  remainingAmount: netSoins,
                  status: netSoins <= 0 ? 'PAID' : 'PENDING',
                  ...(soinsPricing
                    ? {
                        partenaire_id: soinsPricing.partenaire_id,
                        partenaire_nom: soinsPricing.partenaire_nom,
                        partenaire_code: soinsPricing.partenaire_code,
                        partenaire_matricule: soinsPartnerEval.matricule || '',
                        mode_avantage: soinsPricing.mode_avantage,
                        partenaire_module_code: 'SOINS',
                        prix_unitaire_initial: soinsPricing.prix_unitaire_initial,
                        taux_avantage_applique: soinsPricing.taux_avantage_applique,
                        montant_avantage: soinsPricing.montant_avantage,
                        net_a_payer_patient: soinsPricing.net_a_payer_patient,
                      }
                    : {}),
                  createdAt: today.toISOString(),
                  createdBy: practitionerName,
                  practitionerId,
                  practitionerName,
                  practitionerRole: user?.role || 'MEDECIN',
                },
                user,
                establishment
              )
            )
          );
        }

        untransmittedSoins.forEach((s: any) => {
          const actRef = doc(collection(db, 'nursing_acts'));
          const lineGross = Number(s.price || 0) * Math.max(1, Number(s.quantity || 1));
          batch.set(
            actRef,
            sanitizeData(
              stampTenantData(
                {
                  id: actRef.id,
                  visite_id: activePatient.visite_id || '',
                  consultationId,
                  patientId: activePatient.id,
                  patientDme: targetDmeId,
                  patientName: `${activePatient.lastName} ${activePatient.firstName}`,
                  acte_id: s.acte_id || null,
                  careName: s.name,
                  actName: s.name,
                  name: s.name,
                  actType: s.name,
                  quantity: Math.max(1, Number(s.quantity || 1)),
                  unitPrice: Number(s.price || 0),
                  instructions: s.instructions || '',
                  source: 'CONSULTATION',
                  status: 'EN ATTENTE',
                  paymentStatus: lineGross > 0 ? 'AWAITING_PAYMENT' : 'EXONERE',
                  payment_status: lineGross > 0 ? 'EN_ATTENTE_CAISSE' : 'EXONERE',
                  paymentRequestId: soinsPrId,
                  prescriberId: practitionerId,
                  prescriberName: practitionerName,
                  createdAt: today.toISOString(),
                },
                user,
                establishment
              )
            )
          );
        });
      }

      // 4. Update appointment status to COMPLETED asynchronously (offline-first, non-blocking)
      const todayISO = today.toISOString().split('T')[0];
      const qApp = query(
        collection(db, 'appointments'), 
        where('patientId', '==', activePatient.id),
        where('date', '==', todayISO),
        where('status', 'in', ['PENDING', 'IN_PROGRESS'])
      );
      getDocs(qApp)
        .then(appSnaps => {
          appSnaps.docs.forEach(appDoc => {
            updateDoc(doc(db, 'appointments', appDoc.id), sanitizeData({
              status: 'COMPLETED',
              practitionerId: practitionerId,
              practitionerName: practitionerName,
              cloturedAt: today.toISOString()
            })).catch(() => {});
          });
        })
        .catch(() => {});

      // 5. Generate the Cashier Payment Invoice (PaymentRequest) with Strict Double-Billing Prevention
      const invoiceItems: any[] = [];
      
      // Check if consultation fee was already paid (e.g. at Reception / Accueil ticket)
      const todayStr = today.toISOString().split('T')[0];
      const patientIdVariants = [
        activePatient.id,
        activePatient.patientId,
        (activePatient as any).docId,
        (activePatient as any).dmeId
      ].filter(Boolean);

      const isPatientMatch = (targetId?: string) => {
        if (!targetId) return false;
        return patientIdVariants.some(pid => String(pid).toLowerCase() === String(targetId).toLowerCase());
      };

      const ticketAlreadyPaidAtAccueil = Boolean(
        activePatient.paymentStatus === 'SOLDE' || 
        activePatient.paymentStatus === 'PAID' || 
        activePatient.paymentStatus === 'payé' || 
        activePatient.status === 'SOLDE' || 
        activePatient.paid === true || 
        activePatient.isPaid === true || 
        activePatient.ticketStatut === 'PAYE' || 
        activePatient.ticketStatut === 'PAYÉ' || 
        activePatient.ticketStatut === 'VALIDE' ||
        activePatient.admissionFeePaid === true
      );

      const hasPaidConsultationInDB = (paymentRequests || []).some(pr => 
        isPatientMatch(pr.patientId) && 
        (pr.status === 'PAID' || pr.status === 'SOLDE' || (pr as any).isPaid === true) && 
        (
          pr.type === 'CONSULTATION' || 
          pr.type === 'ACCUEIL' || 
          pr.sourceModule === 'Accueil' || 
          pr.requestingService === 'Accueil' || 
          (pr.items || []).some((item: any) => /consultation|orientation|dossier|ticket|accueil|frais/i.test(item.name || ''))
        )
      );

      const hasPendingConsultationInDB = (paymentRequests || []).some(pr => 
        isPatientMatch(pr.patientId) && 
        (pr.status === 'PENDING' || pr.status === 'PARTIAL') && 
        (
          pr.type === 'CONSULTATION' || 
          pr.type === 'ACCUEIL' || 
          pr.sourceModule === 'Accueil' || 
          pr.requestingService === 'Accueil' || 
          (pr.items || []).some((item: any) => /consultation|orientation|dossier|ticket|accueil|frais/i.test(item.name || ''))
        )
      );

      const isConsultationPaid = ticketAlreadyPaidAtAccueil || hasPaidConsultationInDB;

      if (!isConsultationPaid && !hasPendingConsultationInDB) {
        invoiceItems.push({ id: 'item-consult', name: 'Consultation Médicale Clinique', quantity: 1, unitPrice: 10000, totalPrice: 10000, status: 'PENDING' });
      }
      
      // Check existing payment requests for this patient to avoid double billing transmitted prescriptions and exams
      const existingPendingOrPaidItems = new Set<string>();
      (paymentRequests || [])
        .filter(pr => isPatientMatch(pr.patientId))
        .forEach(pr => {
          pr.items?.forEach(it => {
            if (it.name) {
              const clean = it.name.toLowerCase().trim();
              existingPendingOrPaidItems.add(clean);
              existingPendingOrPaidItems.add(clean.replace(/^examen\s*(lab\s*)?:\s*/i, '').trim());
              existingPendingOrPaidItems.add(clean.replace(/^ordonnance\s*:\s*/i, '').trim());
            }
          });
        });

      let billCount = 1;
      const seenItemNamesInThisInvoice = new Set<string>();
      
      // NOTE: Medications are routed EXCLUSIVELY to Pharmacie (`EN_ATTENTE_PHARMACIE`).
      // Caisse medication lines are generated ONLY after Pharmacie validates stock & packaging (`VALIDE_PHARMACIE`).
      
      if (dispatchToLab && untransmittedExams.length > 0) {
        untransmittedExams.forEach((e: any) => {
          if (e.isTransmitted || e.status === 'PAID' || e.status === 'payé' || e.isPaid) return; // Strict filter on transmitted / paid exams
          const cleanName = (e.name || '').trim();
          if (!cleanName) return;
          const invoiceItemName = `Examen Lab : ${cleanName}`;
          const normalizedKey = invoiceItemName.toLowerCase();
          const bareKey = cleanName.toLowerCase();

          if (seenItemNamesInThisInvoice.has(normalizedKey) || existingPendingOrPaidItems.has(normalizedKey) || existingPendingOrPaidItems.has(bareKey)) {
            return; // Already added or already requested via transmit
          }
          seenItemNamesInThisInvoice.add(normalizedKey);

          const qty = Math.max(1, Number(e.quantity) || 1);
          const itemPrice = Number(e.price ?? e.unitPrice ?? 0);
          if (itemPrice <= 0) return;
          invoiceItems.push({
            id: e.acte_id || e.id || `item-exam-${billCount++}`,
            acte_id: e.acte_id || e.id || null,
            name: invoiceItemName,
            quantity: qty,
            unitPrice: itemPrice,
            totalPrice: itemPrice * qty,
            status: 'PENDING'
          });
        });
      }

      let totalAmount = 0;
      let invoiceId: string | undefined = undefined;

      // Also assign any existing admission/consultation payment requests for this patient today to the practitioner who closed it
      (paymentRequests || [])
        .filter(pr => pr.patientId === activePatient.id && pr.createdAt?.startsWith(todayStr))
        .forEach(pr => {
          batch.set(doc(db, 'payment_requests', pr.id), sanitizeData({
            practitionerId: practitionerId,
            practitionerName: practitionerName,
            practitionerRole: user?.role || 'MEDECIN',
            doctorId: practitionerId,
            doctor: practitionerName,
            isClotured: true,
            cloturedAt: today.toISOString(),
            cloturedBy: practitionerName
          }), { merge: true });
        });

      if (invoiceItems.length > 0) {
        const grossLabTotal = invoiceItems.reduce((sum, item) => sum + item.totalPrice, 0);
        if (grossLabTotal > 0) {
          const labPartnerEval = await resolvePatientPartnerAndPricing({
            tenantId: activeTenantId,
            patientId: activePatient.id,
            visiteId: activePatient.visite_id || '',
            patientRecord: activePatient,
            moduleCode: 'LABORATOIRE',
            prixInitial: grossLabTotal,
          });
          const labPricing = labPartnerEval.pricing;
          totalAmount = labPricing ? labPricing.net_a_payer_patient : grossLabTotal;
          invoiceId = `PR-${Math.floor(Math.random() * 1000000)}`;
          const newPaymentRequest: any = {
            id: invoiceId,
            visite_id: activePatient.visite_id || '',
            patientId: activePatient.id,
            patientName: `${activePatient.lastName} ${activePatient.firstName}`,
            requestingService: 'Consultation',
            sourceModule: 'Consultation',
            type: 'LABORATOIRE',
            items: invoiceItems,
            totalAmount: totalAmount,
            amountPaid: 0,
            status: totalAmount <= 0 ? 'PAID' : 'PENDING',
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
            createdAt: today.toISOString(),
            createdBy: practitionerName,
            practitionerId: practitionerId,
            practitionerName: practitionerName,
            practitionerRole: user?.role || 'MEDECIN',
            doctorId: practitionerId,
            doctor: practitionerName,
            isClotured: true,
            cloturedAt: today.toISOString()
          };

          batch.set(doc(db, 'payment_requests', invoiceId), sanitizeData(stampTenantData(newPaymentRequest, user, establishment)));
        }
      }

      // 6. Trace the final audit trail
      batch.set(doc(collection(db, 'audit_logs')), sanitizeData({
        user: practitionerName,
        role: 'DOCTOR',
        date: dateStr,
        time: timeStr,
        timestamp: today.toISOString(),
        action: `Clôture de consultation - Patient archivé : ${activePatient.lastName} ${activePatient.firstName}`,
        details: { consultationId, invoiceId, totalAmount, diagnosis: compilationData.hypotheses.principal, practitionerId },
        module: 'Consultation'
      }));

      // 7. Route patient to Reception's Sorties Administratives (discharges_waiting)
      const dischargeId = `DIS-${targetPid}`;
      const isPatientPaid = checkPatientIsPaid(activePatient);
      const dischargeDocRef = doc(db, 'discharges_waiting', dischargeId);
      batch.set(dischargeDocRef, sanitizeData(stampTenantData({
        id: dischargeId,
        docId: dischargeId,
        visite_id: (activePatient as any).visite_id || '',
        patientId: targetPid,
        dmeId: targetDmeId,
        name: `${activePatient.lastName || ''} ${activePatient.firstName || ''}`.trim(),
        patientName: `${activePatient.lastName || ''} ${activePatient.firstName || ''}`.trim(),
        department: activePatient.service || activePatient.queueName || 'Consultation',
        admissionDate: activePatient.date || dateStr,
        dischargeDate: today.toISOString(),
        status: 'waiting',
        medicalClearance: true,
        hospitalizationClosed: true,
        financialClearance: isPatientPaid,
        doctorName: practitionerName,
        source: 'CONSULTATION',
        consultationId: consultationId,
        createdAt: today.toISOString()
      }, user)), { merge: true });

      // 8. Optimistic Offline-First UI Update (0ms delay)
      const targetPatientId = activePatient.id;
      const targetQueueDocId = (activePatient as any).queueDocId;
      if (targetQueueDocId) {
        batch.set(doc(db, 'service_queues', targetQueueDocId), sanitizeData({
          status: 'ready_for_discharge',
          isClotured: true,
          practitionerId: practitionerId,
          practitionerName: practitionerName,
          cloturedAt: today.toISOString()
        }), { merge: true });
      }

      setWaitingQueue((prev: any[]) => prev.map(p =>
        (p.id === targetPatientId || p.patientId === targetPatientId)
          ? { ...p, status: 'ready_for_discharge', isClotured: true, practitionerId, practitionerName }
          : p
      ));
      setActivePatient(prev => prev ? { ...prev, status: 'ready_for_discharge', isClotured: true } : null);
      setConsultationTab('GENERAL');
      setShowClosureDialog(false);
      setIsClosing(false);
      setCompilationData(null);

      window.dispatchEvent(new CustomEvent('app-notification', { 
        detail: { message: '✓ Consultation clôturée et assignée au praticien avec succès', type: 'success' }
      }));

      // Commit local IndexedDB batch immediately & update remaining queue entries in background
      batch.commit().catch(err => console.warn("Background batch commit warning:", err));
      getDocs(query(collection(db, 'service_queues'), where('patientId', '==', targetPatientId)))
        .then(snaps => {
          snaps.docs.forEach(dSnap => {
            updateDoc(doc(db, 'service_queues', dSnap.id), sanitizeData({
              status: 'ready_for_discharge',
              isClotured: true,
              practitionerId: practitionerId,
              practitionerName: practitionerName,
              cloturedAt: today.toISOString()
            })).catch(() => {});
          });
        })
        .catch(() => {});
    } catch (e) {
      setIsClosing(false);
      console.error("Closure finalize failed: ", e);
      window.dispatchEvent(new CustomEvent('app-notification', { 
        detail: { message: "✗ Échec de la clôture de la consultation.", type: 'error' }
      }));
    }
  };

  const handleGenerateObservation = () => {
    console.log('Generating medical observation...');
  };

  const handleSendPrescription = async (data: any) => {
    if (!activePatient) return;
    if (isSendingPrescriptionRef.current) return;
    isSendingPrescriptionRef.current = true;
    setTimeout(() => { isSendingPrescriptionRef.current = false; }, 2000);

    if (!data || data.nativeEvent) {
      window.dispatchEvent(new CustomEvent('trigger-consultation-send-prescription'));
      return;
    }

    const rawPrescriptions = data.prescriptions || [];
    // Deduplicate medications by normalized name
    const prescrMap = new Map<string, any>();
    rawPrescriptions.forEach((p: any) => {
      const key = (p.name || '').toLowerCase().trim();
      if (key && !prescrMap.has(key)) {
        prescrMap.set(key, p);
      }
    });
    const prescriptions = Array.from(prescrMap.values());

    if (prescriptions.length === 0) {
      alert("⚠️ Erreur : Aucun médicament prescrit.");
      return;
    }

    const today = new Date();
    const dateStr = today.toLocaleDateString('fr-FR');
    const timeStr = today.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });

    try {
      const consultationId = activePatient.consultationId || `CONS-${Math.floor(Math.random() * 1000000)}`;
      const prescriptionId = `ORD-${Math.floor(Math.random() * 1000000)}`;

      // 1. Create entry in pending_prescriptions with strict multi-tenant isolation
      await setDoc(doc(db, 'pending_prescriptions', prescriptionId), sanitizeData(stampTenantData({
        id: prescriptionId,
        patientId: activePatient.id,
        patient: `${activePatient.lastName} ${activePatient.firstName}`,
        doctor: user?.name || user?.username || 'Dr. Sarr',
        doctorName: user?.name || user?.username || 'Dr. Sarr',
        doctorId: user?.id || '',
        prescriberId: user?.id || '',
        prescriberName: user?.name || user?.username || 'Dr. Sarr',
        practitionerId: user?.id || '',
        practitionerName: user?.name || user?.username || 'Dr. Sarr',
        practitionerRole: user?.role || 'MEDECIN',
        date: dateStr,
        items: prescriptions
          .filter((p: any) => !p.est_externe && !p.isExternal)
          .map((p: any) => ({
            produit_id: p.produit_id || p.medicationId || p.id || null,
            medicationId: p.produit_id || p.medicationId || p.id || null,
            name: p.name,
            quantity: Math.max(1, Number(p.quantity) || 1),
            posology: p.posologie || p.dosage || 'Selon prescription',
            price: Number(p.price ?? 0),
            practitionerId: user?.id || '',
            practitionerName: user?.name || user?.username || 'Dr. Référent'
          })),
        createdAt: today.toISOString(),
        status: 'pending',
        statut: 'EN_ATTENTE_PHARMACIE'
      }, user)));

      // 2. Create Audit Log (Medications are billed in Caisse ONLY after Pharmacie validates stock & packaging)
      await setDoc(doc(collection(db, 'audit_logs')), sanitizeData({
        user: user?.name || user?.email || 'Docteur',
        role: 'DOCTOR',
        date: dateStr,
        time: timeStr,
        timestamp: today.toISOString(),
        action: `Transmission ordonnance au comptoir Pharmacie - Patient: ${activePatient.lastName} ${activePatient.firstName}`,
        details: { prescriptionId, medsCount: prescriptions.length },
        module: 'Consultation'
      }));

      window.dispatchEvent(new CustomEvent('app-notification', { 
        detail: `✓ Ordonnance transmise à la Pharmacie et à la Caisse` 
      }));
    } catch (e) {
      console.error("Prescription dispatch failed: ", e);
      window.dispatchEvent(new CustomEvent('app-notification', { 
        detail: `✗ Échec de transmission` 
      }));
    }
  };

  const handleSendExams = async (data: any) => {
    if (!activePatient) return;
    if (isSendingExamsRef.current) return;
    isSendingExamsRef.current = true;
    setTimeout(() => { isSendingExamsRef.current = false; }, 2000);

    if (!data || data.nativeEvent) {
      window.dispatchEvent(new CustomEvent('trigger-consultation-send-exams'));
      return;
    }

    const rawExams = data.examensDemandes || [];
    // Deduplicate exams by normalized name
    const examMap = new Map<string, any>();
    rawExams.forEach((e: any) => {
      const key = (e.name || '').toLowerCase().trim();
      if (key && !examMap.has(key)) {
        examMap.set(key, e);
      }
    });
    const exams = Array.from(examMap.values());

    if (exams.length === 0) {
      alert("⚠️ Erreur : Aucun examen prescrit.");
      return;
    }

    const today = new Date();
    const dateStr = today.toLocaleDateString('fr-FR');
    const timeStr = today.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });

    try {
      const consultationId = activePatient.consultationId || `CONS-${Math.floor(Math.random() * 1000000)}`;
      const labRequestId = `LAB-${Math.floor(Math.random() * 1000000)}`;

      // 1. Create entry in lab_requests with strict multi-tenant isolation
      const practitionerName = user?.name || user?.username || 'Dr. Sarr';
      const practitionerId = user?.id || '';
      await setDoc(doc(db, 'lab_requests', labRequestId), sanitizeData(stampTenantData({
        id: labRequestId,
        patientId: activePatient.id,
        patientName: `${activePatient.lastName} ${activePatient.firstName}`,
        consultationId: consultationId,
        prescriberId: practitionerId,
        prescriberName: practitionerName,
        doctor: practitionerName,
        doctorName: practitionerName,
        doctorId: practitionerId,
        practitionerId: practitionerId,
        practitionerName: practitionerName,
        practitionerRole: user?.role || 'MEDECIN',
        date: today.toISOString(),
        time: timeStr,
        status: 'en attente',
        exams: exams.map((e: any) => ({
          name: e.name,
          urgent: e.urgent || false,
          category: e.category || 'Analyse',
          practitionerId: practitionerId,
          practitionerName: practitionerName
        })),
        createdAt: today.toISOString()
      }, user)));

      // 2. Also register billing for laboratory request so patient can pay
      const invoiceItems = exams.map((e: any, idx: number) => {
        const itemPrice = e.price || 2500;
        return {
          id: `item-exam-${labRequestId}-${idx}`,
          name: `Examen Lab : ${e.name}`,
          quantity: 1,
          unitPrice: itemPrice,
          totalPrice: itemPrice,
          practitionerId: practitionerId,
          practitionerName: practitionerName,
          practitionerRole: user?.role || 'MEDECIN'
        };
      });

      const totalAmount = invoiceItems.reduce((sum: number, item: any) => sum + item.totalPrice, 0);
      const invoiceId = `PR-${Math.floor(Math.random() * 1000000)}`;
      const paymentPayload: PaymentRequest = {
        id: invoiceId,
        patientId: activePatient.id,
        patientName: `${activePatient.lastName} ${activePatient.firstName}`,
        requestingService: 'Consultation',
        sourceModule: 'Consultation',
        type: 'LABORATOIRE',
        items: invoiceItems,
        totalAmount: totalAmount,
        amountPaid: 0,
        status: 'PENDING',
        createdAt: today.toISOString(),
        createdBy: practitionerName,
        createdById: practitionerId,
        practitionerId: practitionerId,
        practitionerName: practitionerName,
        practitionerRole: user?.role || 'MEDECIN',
        requestedBy: practitionerName,
        requestedById: practitionerId
      };

      await setDoc(doc(db, 'payment_requests', invoiceId), sanitizeData(stampTenantData(paymentPayload, user)));

      if (setPaymentRequests) {
        // setPaymentRequests is handled by onSnapshot in App.tsx
      }

      // 3. Create Audit Log
      await setDoc(doc(collection(db, 'audit_logs')), sanitizeData({
        user: user?.name || user?.email || 'Docteur',
        role: 'DOCTOR',
        date: dateStr,
        time: timeStr,
        timestamp: today.toISOString(),
        action: `Transmission examens au laboratoire - Patient: ${activePatient.lastName} ${activePatient.firstName}`,
        details: { labRequestId, invoiceId, examsCount: exams.length },
        module: 'Consultation'
      }));

      window.dispatchEvent(new CustomEvent('app-notification', { 
        detail: `✓ Examens transmis au laboratoire` 
      }));
    } catch (e) {
      console.error("Lab dispatch failed: ", e);
      window.dispatchEvent(new CustomEvent('app-notification', { 
        detail: `✗ Échec de transmission` 
      }));
    }
  };

  const [directAdmissionForm, setDirectAdmissionForm] = useState({
    bedId: '',
    reason: '',
    priority: 'Normal' as 'Normal' | 'Urgent' | 'Critique',
    service: 'Médecine Générale',
    stayType: 'HOSPITALISATION' as 'HOSPITALISATION' | 'OBSERVATION'
  });

  const handleConfirmDirectAdmission = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!activePatient || !directAdmissionForm.bedId) return;

    // Prevent double hospitalization
    try {
      const q = query(
        collection(db, 'inpatient_records'),
        where('patientId', '==', activePatient.id),
        where('status', '==', 'admitted')
      );
      const snapshot = await getDocs(q);
      
      if (!snapshot.empty) {
        const existingRec = snapshot.docs[0].data() as any;
        const locLabel = `${existingRec.roomName || 'Chambre'} - ${existingRec.bedName || existingRec.bedNumber || 'Lit'}`;
        alert(`❌ Ce patient est déjà hospitalisé (${locLabel}).`);
        window.dispatchEvent(new CustomEvent('app-notification', { 
          detail: `❌ Ce patient est déjà hospitalisé (${locLabel}).` 
        }));
        setShowDirectAdmissionModal(false);
        return;
      }
    } catch (err) {
      console.error("Error checking existing hospitalization:", err);
    }

    setIsHospitalizing(true);
    try {
      const batch = writeBatch(db);

      const selectedBedObj = beds.find(b => b.id === directAdmissionForm.bedId);
      const selectedRoomObj = rooms.find(r => r.id === selectedBedObj?.roomId);
      const nowIso = new Date().toISOString();
      const todayDate = nowIso.split('T')[0];
      const nowTime = new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });

      const isObservationStay = directAdmissionForm.stayType === 'OBSERVATION';

      // 1. Update bed status
      const bedRef = doc(db, 'beds', directAdmissionForm.bedId);
      batch.update(bedRef, {
        status: 'OCCUPÉ',
        admittedAt: nowIso,
        patientName: `${activePatient.lastName} ${activePatient.firstName}`,
        patientId: activePatient.id,
        admissionDate: todayDate,
        admissionTime: nowTime,
        admissionDoctor: user?.name || 'Docteur',
        admissionDoctorId: user?.id || '',
        admissionReason: directAdmissionForm.reason || activePatient.motif || '',
        stayBillingType: isObservationStay ? 'OBSERVATION' : 'FULL_DAY',
        lastUpdated: nowIso
      });

      // 2. Update patient status (use set+merge so missing patients/{id} doc never aborts the batch)
      const patientRef = doc(db, 'patients', activePatient.id);
      batch.set(patientRef, sanitizeData(stampTenantData({
        id: activePatient.id,
        firstName: activePatient.firstName || '',
        lastName: activePatient.lastName || '',
        hospitalizationStatus: 'en_cours',
        admittedBedId: directAdmissionForm.bedId,
        admittedBedName: selectedBedObj?.name || '',
        lastUpdated: nowIso
      }, user, establishment)), { merge: true });

      // 3. Create inpatient record with locked daily rate & room tier
      const inpatientId = `INP-${Math.floor(Math.random() * 1000000)}`;
      const lockedDailyRate = resolveBedEffectiveRate(selectedBedObj, selectedRoomObj);
      const lockedRoomType = selectedRoomObj?.roomType || selectedBedObj?.roomType || 'SEMI_PRIVEE';
      const lockedRoomTypeLabel = resolveRoomTypeLabel(lockedRoomType, selectedRoomObj?.roomTypeLabel || selectedBedObj?.roomTypeLabel);
      const lockedEquipements = (selectedRoomObj?.equipements && selectedRoomObj.equipements.length > 0)
        ? selectedRoomObj.equipements
        : (selectedBedObj?.equipements || []);
      const inpRef = doc(db, 'inpatient_records', inpatientId);
      const inpatientRecordPayload = {
        id: inpatientId,
        visite_id: (activePatient as any).visite_id || '',
        patientId: activePatient.id,
        patientName: `${activePatient.lastName} ${activePatient.firstName}`,
        bedId: directAdmissionForm.bedId,
        bedName: selectedBedObj?.name || '',
        roomId: selectedBedObj?.roomId || '',
        roomName: selectedRoomObj?.name || selectedBedObj?.roomName || '',
        roomType: lockedRoomType,
        roomTypeLabel: lockedRoomTypeLabel,
        equipements: lockedEquipements,
        dailyRate: lockedDailyRate,
        tarifJournalier: lockedDailyRate,
        admissionDate: nowIso,
        admittedAt: nowIso,
        status: 'admitted',
        doctorName: user?.name || 'Docteur',
        doctorId: user?.id || '',
        reason: directAdmissionForm.reason || activePatient.motif || '',
        priority: directAdmissionForm.priority,
        service: directAdmissionForm.service,
        stayBillingType: isObservationStay ? 'OBSERVATION' : 'FULL_DAY',
        admissionType: directAdmissionForm.stayType
      };
      batch.set(inpRef, sanitizeData(stampTenantData(inpatientRecordPayload, user, establishment)));

      // 4. Audit Log
      const auditRef = doc(collection(db, 'audit_logs'));
      batch.set(auditRef, {
        user: user?.name || 'Docteur',
        role: 'DOCTOR',
        date: new Date().toLocaleDateString('fr-FR'),
        time: new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }),
        timestamp: new Date().toISOString(),
        action: `${isObservationStay ? 'Mise en Observation' : 'Admission directe'} depuis consultation - Patient: ${activePatient.lastName} ${activePatient.firstName}`,
        details: { inpatientId, bedId: directAdmissionForm.bedId, dailyRate: lockedDailyRate, stayType: directAdmissionForm.stayType },
        module: 'Consultation'
      });

      // Only initialize Day 1 Pro-Rata Inpatient Billing for full hospitalisation;
      // Observation fee is set at discharge when freeing the bed.
      if (!isObservationStay) {
        syncInpatientProRataBilling({
          record: inpatientRecordPayload,
          user,
          establishment,
        }).catch((err) => console.warn('Initial direct admission pro-rata billing sync error:', err));
      }

      await batch.commit();

      // Atomic Patient-Location State Machine: update visite.service_actuel = 'HOSPITALISATION' & clear Consultation queue
      await atomicSyncPatientTransferToHospitalisation({
        tenantId: activeTenantId,
        visite_id: (activePatient as any).visite_id,
        patientId: activePatient.id,
        patientName: `${activePatient.lastName} ${activePatient.firstName}`.trim(),
        bedId: directAdmissionForm.bedId,
        roomName: selectedRoomObj?.name,
        bedName: selectedBedObj?.name,
        user,
        establishment,
      });

      setShowDirectAdmissionModal(false);
      setIsCurrentlyHospitalized(true);

      window.dispatchEvent(new CustomEvent('app-notification', { 
        detail: `Admission réussie pour ${activePatient.lastName} ${activePatient.firstName}` 
      }));
    } catch (e) {
      console.error("Direct admission error:", e);
      window.dispatchEvent(new CustomEvent('app-notification', { 
        detail: `Erreur lors de l'admission: ${e instanceof Error ? e.message : 'Erreur inconnue'}` 
      }));
    } finally {
      setIsHospitalizing(false);
    }
  };

  const handleHospitalize = (data?: any) => {
    if (!activePatient) return;
    if (isCurrentlyHospitalized || activePatient.hospitalizationStatus === 'en_cours' || activePatient.status === 'hospitalise') {
      const locMsg = currentHospLocation ? ` (${currentHospLocation})` : '';
      alert(`❌ Ce patient est déjà hospitalisé${locMsg}.`);
      window.dispatchEvent(new CustomEvent('app-notification', { 
        detail: `❌ Ce patient est déjà hospitalisé${locMsg}.` 
      }));
      return;
    }
    setDirectAdmissionForm(prev => ({
      ...prev,
      reason: data?.diagnosis || data?.motif || activePatient.motif || '',
      service: activePatient.service || 'Médecine Générale',
      stayType: 'HOSPITALISATION'
    }));
    setShowDirectAdmissionModal(true);
  };

  // Get current permanent context properties (Point 2)
  const getPermanentContext = (patient: any) => {
    if (!patient) return null;
    const defaultAllergies = patient.allergies && patient.allergies.length > 0 
      ? patient.allergies 
      : ['Aucune allergie connue'];
    
    const inputMotif = (patient.motif || '').toLowerCase();
    
    // Constant active medications (should be fetched from patient history in real scenarios)
    const defaultMeds = patient.currentMeds && patient.currentMeds.length > 0 
      ? patient.currentMeds 
      : ['Aucun traitement de fond actif'];

    // Pending exams list
    const pendingExams = patient.pendingExams && patient.pendingExams.length > 0 
      ? patient.pendingExams 
      : ['Aucun examen en attente'];

    // Structured programmed follow-ups
    const defaultAppointments = patient.appointments && patient.appointments.length > 0 
      ? patient.appointments 
      : ['Aucun rendez-vous programmé'];

    // Hospitalization status
    const hospStatus = patient.hospitalisationStatus || 'Patient Externe (Aucun lit)';

    // Pregnancy & Chronic alerts
    const pregnancyStatus = patient.pregnancyStatus || 'Aucune information de grossesse';

    const chronicPathologies = patient.chronicPathologies && patient.chronicPathologies.length > 0 
      ? patient.chronicPathologies 
      : ['Pas de pathologie chronique déclarée'];

    // Calculation of BMI if height & weight exist
    let weightVal = patient.vitals?.weight || 75;
    let heightVal = patient.vitals?.height || 178;
    let bmiValue = (weightVal / ((heightVal / 100) * (heightVal / 100))).toFixed(1);

    return {
      id: patient.id,
      firstName: patient.firstName,
      lastName: patient.lastName,
      age: patient.age,
      gender: patient.gender,
      allergies: defaultAllergies,
      meds: defaultMeds,
      pendingExams,
      appointments: defaultAppointments,
      hospStatus,
      pregnancyStatus,
      chronicPathologies,
      vitals: {
        temp: patient.vitals?.temp || '37.2',
        bp: patient.vitals?.bp || '120/80',
        pulse: patient.vitals?.pulse || '72',
        spo2: patient.vitals?.spo2 || '98',
        respRate: patient.vitals?.respRate || '18',
        weight: weightVal,
        height: heightVal,
        bmi: bmiValue
      }
    };
  };

  const contextData = getPermanentContext(activePatient);

  // Helper to match patients to specialty dynamically
  const matchesSpecialty = (patient: any, targetSpec: string): boolean => {
    if (!targetSpec || targetSpec === 'ALL') return true;

    const target = targetSpec.toLowerCase().trim();
    const patientSpec = (patient.speciality || '').toLowerCase().trim();
    const patientSrv = (patient.service || '').toLowerCase().trim();
    const patientMotif = (patient.motifLabel || patient.motif || '').toLowerCase().trim();
    const patientQueue = (patient.queueName || '').toLowerCase().trim();

    // 1. Pédiatrie
    if (target.includes('pédiatr') || target.includes('pediatr') || target.includes('enfant')) {
      if (patientSpec.includes('pédiatr') || patientSpec.includes('pediatr') || patientSpec.includes('enfant')) return true;
      if (patientSrv.includes('pédiatr') || patientSrv.includes('pediatr') || patientSrv.includes('enfant')) return true;
      if (patientMotif.includes('pédiatr') || patientMotif.includes('pediatr') || patientMotif.includes('enfant')) return true;
      if (patientQueue.includes('pédiatr') || patientQueue.includes('pediatr')) return true;
      if (Number(patient.age) < 15 && (patientSrv.includes('consult') || !patientSrv) && !patientSpec) {
        return true;
      }
      return false;
    }

    // 2. Gynécologie / Obstétrique / Maternité
    if (target.includes('gynéco') || target.includes('gyneco') || target.includes('maternit') || target.includes('obstétr')) {
      if (patientSpec.includes('gynéco') || patientSpec.includes('gyneco') || patientSpec.includes('maternit') || patientSpec.includes('obstétr') || patientSpec.includes('cpn')) return true;
      if (patientSrv.includes('gynéco') || patientSrv.includes('gyneco') || patientSrv.includes('maternit')) return true;
      if (patientMotif.includes('gynéco') || patientMotif.includes('gyneco') || patientMotif.includes('maternit') || patientMotif.includes('grossesse') || patientMotif.includes('cpn')) return true;
      if (patientQueue.includes('gynéco') || patientQueue.includes('gyneco') || patientQueue.includes('maternit')) return true;
      return false;
    }

    // 3. Médecine Générale
    if (target.includes('générale') || target.includes('generale') || target.includes('general')) {
      if (patientSpec.includes('général') || patientSpec.includes('general')) return true;
      if (patientSrv.includes('général') || patientSrv.includes('general') || patientSrv === 'consultation' || patientSrv === 'consultation externe') return true;
      if (patientMotif.includes('général') || patientMotif.includes('general')) return true;
      // Default to general medicine if no specific specialty was assigned and patient is not specialized
      if (!patientSpec && (!patientSrv || patientSrv.includes('consultation')) && !patientMotif.includes('pédiatr') && !patientMotif.includes('gynéco')) {
        return true;
      }
      return false;
    }

    // 4. Other clinical specialties (Cardiologie, Ophtalmologie, Dermatologie, etc.)
    return patientSpec.includes(target) || 
           target.includes(patientSpec) || 
           patientSrv.includes(target) || 
           patientMotif.includes(target) ||
           patientQueue.includes(target);
  };

  // Dynamically extract active clinical specialties from configured hospital services and active tickets
  const availableSpecialties = useMemo(() => {
    const specs = new Set<string>();

    if (hospitalServices && Array.isArray(hospitalServices)) {
      hospitalServices.forEach(s => {
        if (s.status === 'active' || !s.status) {
          const type = (s.type || '').toLowerCase();
          const name = (s.name || '').trim();
          const lowerName = name.toLowerCase();

          const isExcluded = ['laboratoire', 'pharmacie', 'caisse', 'comptabilité', 'accueil', 'admission', 'administration', 'rh', 'archives', 'imagerie'].some(ex => lowerName.includes(ex));
          
          if (!isExcluded && (type === 'clinique' || type === 'specialise' || type === 'medical')) {
            if (lowerName.includes('consultation')) {
              specs.add('Médecine Générale');
            } else if (lowerName.includes('maternité')) {
              specs.add('Gynécologie');
            } else {
              specs.add(name);
            }
          }
        }
      });
    }

    // Core guaranteed medical specialties
    ['Médecine Générale', 'Pédiatrie', 'Gynécologie'].forEach(core => specs.add(core));

    // Dynamic queue specialties if any
    (waitingQueue || []).forEach(p => {
      if (p.speciality && typeof p.speciality === 'string' && p.speciality.trim()) {
        const specTrimmed = p.speciality.trim();
        const formatted = specTrimmed.charAt(0).toUpperCase() + specTrimmed.slice(1);
        specs.add(formatted);
      }
    });

    return Array.from(specs).sort((a, b) => {
      const order = ['Médecine Générale', 'Pédiatrie', 'Gynécologie'];
      const idxA = order.indexOf(a);
      const idxB = order.indexOf(b);
      if (idxA !== -1 && idxB !== -1) return idxA - idxB;
      if (idxA !== -1) return -1;
      if (idxB !== -1) return 1;
      return a.localeCompare(b, 'fr');
    });
  }, [hospitalServices, waitingQueue]);

  // Filter queue to show patients for Consultation / Clinical Medical services and status 'waiting'
  const rawWaiting = (waitingQueue || []).filter(p => {
    const s = (p.service || '').toLowerCase();
    const m = (p.motif || '').toLowerCase();
    const spec = (p.speciality || '').toLowerCase();
    const sid = (p.serviceId || '').toLowerCase();
    const ml = (p.motifLabel || '').toLowerCase();
    
    // Explicitly exclude nursing care patients (must never appear in doctor consultation queue)
    const isSoinInfirmier = 
      s.includes('soin') || 
      s.includes('infirm') || 
      m.includes('soin') || 
      spec.includes('soin') || 
      sid.includes('infirmier') ||
      ml.includes('soin') ||
      ml.includes('pansement') ||
      ml.includes('injection');
    if (isSoinInfirmier) {
      return false;
    }

    // Explicitly exclude technical/support services
    if (['urgences', 'emergency', 'laboratoire', 'pharmacie', 'vaccination'].some(ex => s.includes(ex) || sid.includes(ex))) {
      return false;
    }
    
    // Dedicated maternity (CPN & Accouchement) belongs to Maternity module. Gynecological consultations belong here in Consultation!
    if (['maternité', 'maternity'].includes(s) && !spec.includes('gynéco') && !m.includes('gynéco') && !(p.queueName || '').toLowerCase().includes('gynéco')) {
      return false;
    }

    // Treat motif containing URGENCE as Emergency if no service is defined
    if (!p.service && m.includes('urg')) {
      return false;
    }
    
    // Strict Waiting Room Guard for Rendez-vous: must be cleared by Caisse (paid or free follow-up) AND Soins Infirmiers (vitals/triage done => status === 'waiting')
    if (p.isAppointment || p.appointmentId) {
      const pSt = String(p.paymentStatus || '').toUpperCase();
      const caisseCleared = Boolean(p.isFreeFollowUp) || ['PAID', 'SOLDE', 'PAYE', 'PAYÉ', 'VALIDE', 'EXONERE', 'ASSURANCE', 'PEC', 'TIERS_PAYANT'].includes(pSt) || checkPatientIsPaid(p);
      return p.status === 'waiting' && caisseCleared;
    }

    // Show both triaged patients ready for consultation (status === 'waiting')
    // AND patients currently waiting for vitals in Soins Infirmiers (status === 'waiting_triage')
    // so doctors can see them with a clear triage-pending alert and optionally bypass triage.
    return p.status === 'waiting' || p.status === 'waiting_triage';
  }).sort((a: any, b: any) => {
    const aTriage = a.status === 'waiting_triage' ? 1 : 0;
    const bTriage = b.status === 'waiting_triage' ? 1 : 0;
    return aTriage - bTriage;
  });

  // Strict Patient Atomicity: exclude patients currently occupying an active Hospitalisation bed
  const hospitalizedPatientIds = new Set(
    (hospitalizedPatients || [])
      .flatMap((h: any) => [h.patientId, h.dmeId, h.id].filter(Boolean))
      .map((x: any) => String(x))
  );

  const uniqueWaitingMap = new Map<string, any>();
  rawWaiting.forEach(p => {
    const pIds = [p.patientId, p.dmeId, p.id].filter(Boolean).map((x: any) => String(x));
    if (pIds.some(pid => hospitalizedPatientIds.has(pid))) return;
    const key = p.queueDocId || p.id;
    if (key && !uniqueWaitingMap.has(key)) {
      uniqueWaitingMap.set(key, p);
    }
  });
  const allConsultationWaitingQueue = Array.from(uniqueWaitingMap.values());

  // Filter queue by selected specialty
  const consultationWaitingQueue = selectedSpecialty === 'ALL'
    ? allConsultationWaitingQueue
    : allConsultationWaitingQueue.filter(p => matchesSpecialty(p, selectedSpecialty));

  // Map appointments that are IN_PROGRESS AND checked-in at Accueil to queue format
  const inProgressAppointmentPatients = (appointments || [])
    .filter(a => a.status === 'IN_PROGRESS' && Boolean(a.checkedInAt))
    .map(a => ({
      id: a.patientId || a.id,
      patientId: a.patientId || a.id,
      appointmentId: a.id,
      firstName: a.firstName || '',
      lastName: a.lastName || a.patient || 'Patient',
      age: a.age || 30,
      gender: a.gender || 'M',
      time: a.time || 'En cours',
      motif: a.reason || a.motif || 'CONSULTATION',
      service: 'Médecine Générale',
      status: 'in_consultation',
      priority: 'normal'
    }));

  // Filter queue to show patients with status 'in_consultation' or 'ready_for_discharge' plus IN_PROGRESS appointments
  const rawInProgress = (waitingQueue || []).filter(p => {
    const s = (p.service || '').toLowerCase();
    const m = (p.motif || '').toLowerCase();
    const spec = (p.speciality || '').toLowerCase();
    const sid = (p.serviceId || '').toLowerCase();
    const ml = (p.motifLabel || '').toLowerCase();
    
    // Explicitly exclude nursing care patients
    const isSoinInfirmier = 
      s.includes('soin') || 
      s.includes('infirm') || 
      m.includes('soin') || 
      spec.includes('soin') || 
      sid.includes('infirmier') ||
      ml.includes('soin') ||
      ml.includes('pansement') ||
      ml.includes('injection');
    if (isSoinInfirmier) {
      return false;
    }

    // Explicitly exclude other services
    if (['maternité', 'maternity', 'urgences', 'emergency', 'laboratoire', 'pharmacie', 'vaccination'].some(ex => s.includes(ex) || sid.includes(ex))) {
      return false;
    }
    
    // Treat motif containing URGENCE as Emergency if no service is defined
    if (!p.service && m.includes('urg')) {
      return false;
    }
    
    return p.status === 'in_consultation' || p.status === 'ready_for_discharge';
  });

  const uniqueInProgressMap = new Map<string, any>();
  [...rawInProgress, ...inProgressAppointmentPatients].forEach(p => {
    const rawPid = String(p.patientId || p.dmeId || p.id || '').trim();
    const key = rawPid
      ? rawPid.replace(/^(PAT|DME)-/i, 'CANON-').toUpperCase()
      : (p.queueDocId || p.appointmentId || '');
    if (!key) return;
    const existing = uniqueInProgressMap.get(key);
    if (!existing) {
      uniqueInProgressMap.set(key, p);
    } else {
      // Prefer the entry with recorded vitals & a valid non-zero age
      const existingScore = (existing.vitals ? 2 : 0) + (Number(existing.age) > 0 ? 1 : 0);
      const candidateScore = (p.vitals ? 2 : 0) + (Number(p.age) > 0 ? 1 : 0);
      if (candidateScore > existingScore) {
        uniqueInProgressMap.set(key, p);
      }
    }
  });
  const consultationInProgressQueue = Array.from(uniqueInProgressMap.values());

  return (
    <div className={`h-screen md:h-[calc(100vh-8px)] flex flex-col overflow-hidden p-3 sm:p-5 font-sans selection:bg-[#3b9eff]/25 ${theme === 'dark' ? 'bg-transparent text-zinc-100' : 'bg-transparent text-slate-900'}`}>
      <MicroHeader
        icon={ClipboardList}
        breadcrumbs={[
          { label: 'Consultation', onClick: () => setActiveMenu('dashboard') },
          { 
            label: activeMenu === 'dashboard' ? 'Tableau de Bord' :
                   activeMenu === 'WAITING_ROOM' ? 'Salle d\'Attente' : 
                   activeMenu === 'CONSULTATION' ? (activePatient ? `${activePatient.firstName || ''} ${activePatient.lastName || ''}`.trim() : 'Consultation') :
                   activeMenu === 'HISTORY' ? 'Archives & Historique' :
                   activeMenu === 'PATIENT_DIRECTORY' ? 'Annuaire Patients' :
                   activeMenu === 'APPOINTMENTS' ? 'Rendez-vous' : 'Répertoire',
            active: true
          }
        ]}
        onHomeClick={onBackToDashboard}
        onBackClick={activeMenu !== 'dashboard' ? () => setActiveMenu('dashboard') : undefined}
        user={{ name: user?.name || 'Dr. Sarr' }}
        theme={theme}
        actions={
          <div className="flex items-center gap-2 overflow-x-auto custom-scrollbar py-0.5">
            {/* Filtre par Spécialité */}
            <div className="flex items-center gap-1.5 bg-slate-50 dark:bg-zinc-900 border border-slate-200/90 dark:border-zinc-800 rounded-xl px-2.5 py-1.5 shadow-xs shrink-0">
              <Stethoscope size={14} className={selectedSpecialty === 'ALL' ? 'text-slate-400' : 'text-blue-600'} />
              <label htmlFor="specialty-filter" className="text-[10px] font-black uppercase tracking-wider text-slate-500 dark:text-zinc-400 hidden sm:inline">
                Spécialité :
              </label>
              <select
                id="specialty-filter"
                value={selectedSpecialty}
                onChange={(e) => setSelectedSpecialty(e.target.value)}
                className="bg-transparent text-xs font-bold text-slate-800 dark:text-zinc-100 outline-none cursor-pointer pr-1"
              >
                <option value="ALL">Toutes ({allConsultationWaitingQueue.length})</option>
                {availableSpecialties.map(spec => {
                  const count = allConsultationWaitingQueue.filter(p => matchesSpecialty(p, spec)).length;
                  return (
                    <option key={spec} value={spec}>
                      {spec} ({count})
                    </option>
                  );
                })}
              </select>
              {selectedSpecialty !== 'ALL' && (
                <button
                  type="button"
                  onClick={() => setSelectedSpecialty('ALL')}
                  title="Réinitialiser le filtre"
                  className="p-0.5 hover:bg-slate-200 dark:hover:bg-zinc-800 rounded text-slate-400 hover:text-slate-600 transition-colors cursor-pointer"
                >
                  <X size={12} />
                </button>
              )}
            </div>

            {/* Onglets Navigation */}
            <div className="flex items-center gap-1.5 shrink-0">
              {[
                { id: 'dashboard', label: 'Dashboard' },
                { id: 'WAITING_ROOM', label: `Attente (${consultationWaitingQueue.length})` },
                { id: 'APPOINTMENTS', label: `RDV (${appointments.filter(a => a.status !== 'CANCELLED' && a.status !== 'COMPLETED' && a.status !== 'AWAITING_VALIDATION' && (!a.date || a.date >= new Date().toISOString().split('T')[0] || a.status === 'CHECKED_IN' || a.status === 'IN_PROGRESS')).length})` },
                { id: 'HISTORY', label: 'Archives & Historique' }
              ].map(tab => (
                <button
                  key={tab.id}
                  onClick={() => setActiveMenu(tab.id as any)}
                  className={`px-3 py-1.5 rounded-xl font-bold text-xs transition-all cursor-pointer whitespace-nowrap ${
                    activeMenu === tab.id
                      ? 'bg-blue-600 text-white shadow-xs'
                      : 'bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 text-slate-700 dark:text-zinc-200 hover:bg-slate-50 dark:hover:bg-zinc-800'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>
        }
      />

      {/* Dynamic Content Section */}
      <main className="flex-1 min-h-0 overflow-y-auto custom-scrollbar">

          {activeMenu === 'dashboard' && (
            <ConsultationDashboard 
              theme={theme} 
              waitingQueue={consultationWaitingQueue} 
              appointments={appointments.filter(a => a.status !== 'CANCELLED' && a.status !== 'AWAITING_VALIDATION')} 
              hospitalizedCount={hospitalizedPatients.length}
              paymentRequests={paymentRequests}
              onNavigateMenu={(menu) => setActiveMenu(menu as any)}
              onStartConsultation={(patient) => handleStartConsultation(patient)}
            />
          )}

          {activeMenu === 'WAITING_ROOM' && (
            <WaitingRoom 
              waitingQueue={consultationWaitingQueue} 
              inProgressQueue={consultationInProgressQueue}
              hospitalizedQueue={hospitalizedPatients}
              paymentRequests={paymentRequests}
              onStartConsultation={handleStartConsultation} 
              onOpenInpatientFile={(p) =>
                navigateToInpatientPatientFile({
                  visite_id: p.visite_id,
                  patientId: p.patientId || p.id,
                  bedId: p.bedId,
                  recordId: p.inpatientRecordId || p.id,
                })
              }
              onCancelPatient={handleCancelPatient}
              onReorientPatient={handleReorientPatient}
              onResumeConsultation={(p) => {
                setActivePatient(p);
                setConsultationTab('MEDICAL');
                setActiveMenu('CONSULTATION');
              }}
              onQuickClose={(p) => {
                setQuickClosureFromSimplified(false);
                setQuickClosurePatient(p);
              }}
              labStatusByPatient={labStatusByPatient}
              onManageDischarge={(p) => {
                setActivePatient(p);
                setConsultationTab('GENERAL');
                setActiveMenu('CONSULTATION');
              }}
            />
          )}

          {activeMenu === 'CONSULTATION' && activePatient && (
              <div className="w-full flex flex-col h-full space-y-2.5 animate-in fade-in duration-150">
                {/* Compact Single-Row Patient Context Bar */}
                {contextData && (
                  <div className="bg-white dark:bg-slate-900/90 rounded-2xl border border-slate-200/80 dark:border-slate-800 px-3.5 py-2 shadow-xs flex flex-wrap items-center justify-between gap-2.5 shrink-0">
                    <div className="flex items-center gap-2.5 min-w-0 flex-wrap">
                      <div className="w-8 h-8 rounded-lg bg-blue-600 text-white flex items-center justify-center font-black text-xs shrink-0">
                        {(contextData.lastName?.[0] || 'P').toUpperCase()}
                      </div>
                      <div className="min-w-0 flex items-center gap-2 flex-wrap">
                        <h3 className="text-sm font-black text-slate-900 dark:text-white truncate">
                          {contextData.lastName} {contextData.firstName}
                        </h3>
                        <span className="text-[10px] font-mono font-bold text-slate-500 dark:text-slate-400 bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 rounded border border-slate-200/80 dark:border-slate-700">
                          {contextData.id}
                        </span>
                        <span className="text-[10px] font-bold text-slate-600 dark:text-slate-300">
                          {contextData.age} ans • {contextData.gender === 'F' ? '♀' : '♂'}
                        </span>
                        <span className="text-[10px] font-black text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-500/10 px-1.5 py-0.5 rounded border border-rose-200/80 dark:border-rose-500/30">
                          GS: {(activePatient as any).bloodGroup || (activePatient as any).groupeSanguin || 'N/R'}
                        </span>
                        <span className="text-[10px] font-bold text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-500/10 border border-blue-200/80 dark:border-blue-500/30 px-2 py-0.5 rounded">
                          {activePatient.motif_consultation || activePatient.motifLabel || activePatient.motif || 'Consultation Générale'}
                        </span>
                        {contextData.allergies && contextData.allergies.length > 0 && contextData.allergies[0] !== 'Aucune allergie connue' && (
                          <span className="inline-flex items-center gap-1 bg-rose-50 dark:bg-rose-500/10 text-rose-700 dark:text-rose-300 border border-rose-200/80 dark:border-rose-500/30 px-1.5 py-0.5 rounded text-[10px] font-black">
                            <AlertTriangle size={10} /> {contextData.allergies.join(', ')}
                          </span>
                        )}
                        {contextData.hospStatus && contextData.hospStatus !== 'Patient Externe (Aucun lit)' && (
                          <span className="text-[10px] font-black text-indigo-700 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-500/10 border border-indigo-200/80 dark:border-indigo-500/30 px-1.5 py-0.5 rounded flex items-center gap-1">
                            <MapPin size={10} /> {contextData.hospStatus}
                          </span>
                        )}
                        {!checkPatientIsPaid(activePatient) && (
                          <span
                            className="inline-flex items-center gap-1 text-[10px] font-black text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-500/10 border border-amber-200/90 dark:border-amber-500/30 px-2 py-0.5 rounded"
                            title="Ticket d'admission non encore encaissé à la Caisse — la consultation reste autorisée."
                          >
                            <AlertTriangle size={10} /> Facture en attente Caisse
                          </span>
                        )}
                        {activePatient.status === 'ready_for_discharge' && (
                          <span className="inline-flex items-center gap-1 text-[10px] font-black text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200/80 dark:border-emerald-500/30 px-2 py-0.5 rounded">
                            <Check size={10} className="stroke-[3]" /> Clôturée
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Compact Vitals Strip */}
                    <div
                      data-guide-title="Constantes Vitales du Triage"
                      data-guide-desc="Affiche les constantes relevées au triage (T°, TA, Pouls, SpO2, IMC) en permanence pendant l'examen clinique."
                      className="flex items-center gap-2 bg-slate-50/90 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-700/70 px-2.5 py-1 rounded-xl text-[11px] font-bold text-slate-700 dark:text-slate-200 flex-wrap"
                    >
                      <span title="Température"><Thermometer size={11} className="inline text-rose-500 mr-0.5" />{contextData.vitals.temp}°C</span>
                      <span className="text-slate-300 dark:text-slate-600">|</span>
                      <span title="Tension Artérielle"><Activity size={11} className="inline text-blue-500 mr-0.5" />{contextData.vitals.bp}</span>
                      <span className="text-slate-300 dark:text-slate-600">|</span>
                      <span title="Fréquence Cardiaque"><Heart size={11} className="inline text-emerald-500 mr-0.5" />{contextData.vitals.pulse}</span>
                      <span className="text-slate-300 dark:text-slate-600">|</span>
                      <span title="Saturation O2">SpO2 {contextData.vitals.spo2}%</span>
                      <span className="text-slate-300 dark:text-slate-600">|</span>
                      <span className="text-blue-600 dark:text-blue-400 font-black">IMC {contextData.vitals.bmi}</span>
                    </div>
                  </div>
                )}

                {/* Full-Width Clinical Workspace */}
                <div className="w-full flex flex-col flex-1 min-h-0 space-y-3">
                  {/* Unified Dossier Patient Tab Bar + Dual Mode Switcher + Single Consolidated Actions Dropdown */}
                  <div className="flex flex-wrap items-center justify-between gap-2 bg-white dark:bg-slate-900/90 px-2.5 py-1.5 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-xs shrink-0">
                    {/* Segmented Dual Consultation Mode Switcher */}
                    <div
                      className="inline-flex items-center p-0.5 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700 shrink-0"
                      title="Votre mode préféré est mémorisé automatiquement"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          handleSelectConsultationMode('SIMPLIFIED');
                          setConsultationTab('MEDICAL');
                        }}
                        className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[10px] font-black uppercase tracking-wider transition-all cursor-pointer whitespace-nowrap ${
                          consultationMode === 'SIMPLIFIED'
                            ? 'bg-blue-600 text-white shadow-xs'
                            : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                        }`}
                      >
                        <Zap size={12} /> Consultation Simplifiée
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          handleSelectConsultationMode('STRUCTURED');
                          setConsultationTab('MEDICAL');
                        }}
                        className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[10px] font-black uppercase tracking-wider transition-all cursor-pointer whitespace-nowrap ${
                          consultationMode === 'STRUCTURED'
                            ? 'bg-slate-900 dark:bg-blue-600 text-white shadow-xs'
                            : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                        }`}
                      >
                        <ClipboardList size={12} /> Consultation Structurée
                      </button>
                    </div>

                    <div
                      data-guide-title="Onglets du Dossier Clinique"
                      data-guide-desc="Accède aux volets métier isolés : Vue générale, Notes & Dictée vocale, Ordonnance Pharmacie, Examens Labo, Soins Infirmiers et Historique."
                      className="flex items-center gap-1 overflow-x-auto custom-scrollbar"
                    >
                      {[
                        { id: 'GENERAL', label: 'Vue générale', icon: LayoutDashboard },
                        { id: 'MEDICAL', label: 'Consultation', icon: ClipboardList },
                        { id: 'PRESCRIPTION', label: 'Ordonnance', icon: Pill },
                        { id: 'EXAMS', label: 'Examens', icon: TestTube },
                        { id: 'SOINS', label: 'Soins Infirmiers', icon: Syringe },
                        { id: 'HISTORY', label: 'Historique', icon: History },
                      ].map((tab) => (
                        <button
                          key={tab.id}
                          onClick={() => setConsultationTab(tab.id as ConsultationTab)}
                          className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-[10px] font-black uppercase tracking-wider transition-colors cursor-pointer whitespace-nowrap ${
                            consultationTab === tab.id 
                              ? 'bg-blue-600 text-white shadow-xs' 
                              : 'text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-800 dark:hover:text-slate-100'
                          }`}
                        >
                          <tab.icon size={13} />
                          {tab.label}
                        </button>
                      ))}
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {/* Single Consolidated Secondary Actions Dropdown */}
                      <div className="relative" ref={actionsMenuRef}>
                        <button
                          type="button"
                          onClick={() => setShowActionsDropdown(!showActionsDropdown)}
                          data-guide-title="Actions & Routage Patient"
                          data-guide-desc="Déclenche les transferts et décisions avec modale de confirmation : Hospitaliser, Transférer aux Urgences, Réorienter, RDV ou Sortie directe."
                          className="flex items-center gap-1.5 px-3 py-1.5 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 rounded-xl text-[10px] font-black uppercase tracking-wider border border-slate-200/80 dark:border-slate-700 transition-colors cursor-pointer whitespace-nowrap"
                          title="Actions dossier & orientation patient"
                        >
                          <span>Actions</span>
                          <MoreVertical size={13} className="text-slate-500" />
                        </button>

                        {showActionsDropdown && (
                          <div className="absolute right-0 top-full mt-1.5 w-64 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-xl py-1.5 z-50 animate-in fade-in slide-in-from-top-2 duration-150">
                            <div className="px-3 py-1 border-b border-slate-100 dark:border-slate-800 text-[9px] font-black text-slate-400 uppercase tracking-widest">
                              Dossier & Orientation
                            </div>
                            <button
                              type="button"
                              onClick={() => {
                                setShowActionsDropdown(false);
                                setSelectedConsultActId(activePatient.acte_id || consultationActs[0]?.id || '');
                                setShowConsultationTypeModal('EDIT');
                              }}
                              className="w-full px-3 py-2 text-left text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-blue-50 dark:hover:bg-slate-800 hover:text-blue-700 flex items-center gap-2 transition-colors cursor-pointer"
                            >
                              <div className="w-5 h-5 rounded-md bg-blue-100 text-blue-600 flex items-center justify-center shrink-0">
                                <Edit3 size={12} />
                              </div>
                              Modifier le type de consultation
                            </button>
                            <button 
                              type="button"
                              onClick={() => {
                                setShowActionsDropdown(false);
                                const pName = `${activePatient.lastName || ''} ${activePatient.firstName || ''}`.trim() || 'ce patient';
                                setPendingActionConfirm({
                                  title: 'Demander une Hospitalisation',
                                  targetService: 'Hospitalisation (Lit)',
                                  warningMessage: `⚠️ Attention : Vous êtes sur le point d'orienter ${pName} de la Consultation vers l'Hospitalisation. Cette action va ouvrir le sélecteur de lit LIBRE, verrouiller son tarif journalier et initialiser sa facturation Caisse.`,
                                  consequences: [
                                    'Conservation du cycle de visite actif (visite_id) et du dossier clinique',
                                    'Verrouillage du tarif journalier de la chambre choisie',
                                    'Synchronisation automatique avec la Caisse et le service Hospitalisation',
                                  ],
                                  confirmLabel: 'Confirmer & Choisir un Lit',
                                  tone: 'blue',
                                  onConfirm: () => handleHospitalize(),
                                });
                              }}
                              className={`w-full px-3 py-2 text-left text-xs font-bold flex items-center gap-2 transition-colors cursor-pointer ${
                                isCurrentlyHospitalized ? 'text-rose-600 bg-rose-50/70 hover:bg-rose-100' : 'text-slate-700 dark:text-slate-200 hover:bg-blue-50 dark:hover:bg-slate-800 hover:text-blue-700'
                              }`}
                            >
                              <div className={`w-5 h-5 rounded-md flex items-center justify-center shrink-0 ${isCurrentlyHospitalized ? 'bg-rose-100 text-rose-600' : 'bg-blue-100 text-blue-600'}`}>
                                <Activity size={12} />
                              </div>
                              {isCurrentlyHospitalized
                                ? `Déjà Hospitalisé (${currentHospLocation || 'Lit Occupé'})`
                                : 'Hospitaliser (Transfert)'}
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setShowActionsDropdown(false);
                                const pName = `${activePatient.lastName || ''} ${activePatient.firstName || ''}`.trim() || 'ce patient';
                                setPendingActionConfirm({
                                  title: 'Transfert vers les Urgences',
                                  targetService: 'Urgences (Triage)',
                                  warningMessage: `⚠️ Attention : Vous êtes sur le point de transférer ce patient (${pName}) de la Consultation vers les Urgences. Cette action va mettre à jour sa position dans le circuit de l'hôpital et notifier le service destinataire.`,
                                  consequences: [
                                    'Mise à jour immédiate du cycle actif (visite_id) vers la file Urgences',
                                    'Conservation intégrale des constantes, notes et facturation Caisse',
                                    'Notification en temps réel de l’équipe des Urgences',
                                  ],
                                  confirmLabel: 'Confirmer le transfert',
                                  tone: 'rose',
                                  onConfirm: () => handleReorientPatient(activePatient, 'Urgences'),
                                });
                              }}
                              className="w-full px-3 py-2 text-left text-xs font-bold text-rose-700 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/10 flex items-center gap-2 transition-colors cursor-pointer"
                            >
                              <div className="w-5 h-5 rounded-md bg-rose-100 text-rose-600 flex items-center justify-center shrink-0">
                                <AlertTriangle size={12} />
                              </div>
                              Transférer aux Urgences
                            </button>
                            <button 
                              type="button"
                              onClick={() => {
                                setShowActionsDropdown(false);
                                setPlanningPatient(activePatient);
                                setActiveMenu('APPOINTMENTS');
                              }}
                              className="w-full px-3 py-2 text-left text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-amber-50 dark:hover:bg-slate-800 hover:text-amber-700 flex items-center gap-2 transition-colors cursor-pointer"
                            >
                              <div className="w-5 h-5 rounded-md bg-amber-100 text-amber-600 flex items-center justify-center shrink-0">
                                <Calendar size={12} />
                              </div>
                              Programmer Rendez-vous
                            </button>
                            <button 
                              type="button"
                              onClick={() => {
                                setShowActionsDropdown(false);
                                setShowReorientModal(true);
                              }}
                              className="w-full px-3 py-2 text-left text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-2 transition-colors cursor-pointer"
                            >
                              <div className="w-5 h-5 rounded-md bg-slate-100 text-slate-600 flex items-center justify-center shrink-0">
                                <ChevronRight size={12} />
                              </div>
                              Réorienter vers Service
                            </button>
                            <div className="my-1 border-t border-slate-100 dark:border-slate-800" />
                            <button 
                              type="button"
                              onClick={() => {
                                setShowActionsDropdown(false);
                                const pName = `${activePatient.lastName || ''} ${activePatient.firstName || ''}`.trim() || 'ce patient';
                                setPendingActionConfirm({
                                  title: 'Sortie Directe (Domicile)',
                                  targetService: 'Sortie Administrative (Accueil / Caisse)',
                                  warningMessage: `⚠️ Attention : Vous êtes sur le point de libérer ${pName} de la Consultation vers la Sortie Administrative (Domicile). Cette action va clôturer sa présence en salle de consultation et notifier l'Accueil.`,
                                  consequences: [
                                    'Retrait du patient de la file d’attente Consultation',
                                    'Création de la fiche de Sortie Administrative (vérification Caisse requise)',
                                    'Enregistrement dans le journal d’audit médical',
                                  ],
                                  confirmLabel: 'Confirmer la sortie directe',
                                  tone: 'emerald',
                                  onConfirm: () => handleDischargeDirectly(activePatient),
                                });
                              }}
                              className="w-full px-3 py-2 text-left text-xs font-bold text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-500/10 flex items-center gap-2 transition-colors cursor-pointer"
                            >
                              <div className="w-5 h-5 rounded-md bg-emerald-100 text-emerald-600 flex items-center justify-center shrink-0">
                                <Check size={12} />
                              </div>
                              Sortie Directe (Domicile)
                            </button>
                          </div>
                        )}
                      </div>

                      <button 
                        type="button"
                        data-guide-title="Terminer la Consultation"
                        data-guide-desc="Clôture la consultation active après confirmation des conséquences, met à jour le circuit patient et retourne à la salle d'attente."
                        onClick={() => {
                          const pName = `${activePatient.lastName || ''} ${activePatient.firstName || ''}`.trim() || 'ce patient';
                          setPendingActionConfirm({
                            title: 'Terminer la session de consultation',
                            targetService: 'Sortie Administrative / Fin de Session',
                            warningMessage: `⚠️ Attention : Vous êtes sur le point de terminer la session de consultation pour ${pName}. Cette action va enregistrer la fin de prise en charge et mettre à jour sa position dans le circuit.`,
                            consequences: [
                              'Clôture de la session active dans votre espace Consultation',
                              'Synchronisation avec la Sortie Administrative (Accueil)',
                              'Retour à la Salle d’attente pour le patient suivant',
                            ],
                            confirmLabel: 'Confirmer & Terminer',
                            tone: 'amber',
                            onConfirm: () => handleEndSession(),
                          });
                        }}
                        disabled={isEndingSession || isExecutingConfirmedAction}
                        className="flex items-center justify-center gap-1.5 px-3 py-1.5 bg-rose-50 dark:bg-rose-500/10 text-rose-600 dark:text-rose-400 rounded-xl text-[10px] font-black uppercase tracking-wider hover:bg-rose-100 dark:hover:bg-rose-500/20 transition-colors border border-rose-200/80 dark:border-rose-500/30 cursor-pointer whitespace-nowrap disabled:opacity-50 disabled:cursor-not-allowed"
                      >
                        {isEndingSession ? (
                          <><Loader2 size={13} className="animate-spin" /> Traitement...</>
                        ) : (
                          <><LogOut size={13} /> Terminer</>
                        )}
                      </button>
                    </div>
                  </div>

                  {/* Tab Content */}
                  <div className="flex-1">
                    {consultationTab === 'GENERAL' && (
                      <VueGenerale 
                        patient={activePatient} 
                        onAction={(action) => {
                          if (action === 'HOSPITALIZE') handleHospitalize();
                          else if (action === 'APPOINTMENT') {
                            setPlanningPatient(activePatient);
                            setActiveMenu('APPOINTMENTS');
                          }
                          else setConsultationTab(action as ConsultationTab);
                        }} 
                      />
                    )}

                    {consultationTab === 'MEDICAL' && (
                      <ActiveConsultation 
                        activePatient={activePatient} 
                        user={user}
                        paymentRequests={paymentRequests}
                        setPaymentRequests={setPaymentRequests}
                        onSave={handleSave}
                        isSaving={isSavingDraft}
                        onCloturer={handleCloturer}
                        onGenerateObservation={handleGenerateObservation}
                        onSendPrescription={handleSendPrescription}
                        onSendExams={handleSendExams}
                        onHospitalize={handleHospitalize}
                        isCurrentlyHospitalized={isCurrentlyHospitalized || activePatient?.hospitalizationStatus === 'en_cours' || activePatient?.status === 'hospitalise'}
                        simplifiedMode={consultationMode === 'SIMPLIFIED'}
                        onChangeSimplifiedMode={(isSimp) =>
                          handleSelectConsultationMode(isSimp ? 'SIMPLIFIED' : 'STRUCTURED')
                        }
                        onClose={() => setConsultationTab('GENERAL')}
                      />
                    )}

                    {consultationTab === 'PRESCRIPTION' && (
                      <OrdonnanceTab patient={activePatient} user={user!} />
                    )}

                    {consultationTab === 'EXAMS' && (
                      <ExamensTab patient={activePatient} user={user!} />
                    )}

                    {consultationTab === 'SOINS' && (
                      <PrescriptionSoinsTab patient={activePatient} user={user!} />
                    )}

                    {consultationTab === 'HISTORY' && (
                      <div className="bg-white dark:bg-slate-900/90 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-4 sm:p-6 shadow-xs animate-in fade-in">
                        <HistoryTab patientId={activePatient.id} />
                      </div>
                    )}
                  </div>
                </div>

              </div>
          )}

          {(activeMenu === 'HISTORY' || activeMenu === 'PATIENT_DIRECTORY') && (
            <HistoryTab
              onOpenPatientFile={(p: any) => {
                const targetPatientId = p.id || p.patientId || p.docId;
                setActivePatient({
                  ...p,
                  id: targetPatientId,
                  patientId: p.patientId || targetPatientId,
                  docId: p.docId || targetPatientId,
                  dmeId: p.dmeId || targetPatientId,
                  vitals: p.vitals || {},
                  antecedents: p.antecedents || [],
                  allergies: p.allergies || [],
                  motif: p.motif || 'Consultation Dossier Patient',
                  time: p.time || new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })
                });
                setConsultationTab('GENERAL');
                setActiveMenu('CONSULTATION');
              }}
            />
          )}
          {activeMenu === 'APPOINTMENTS' && (
            <Appointments 
              user={user} 
              establishment={establishment}
              initialPatient={planningPatient} 
              onStartConsultation={handleStartConsultationFromAppointment}
            />
          )}
        </main>

      {/* 2. DIRECT ADMISSION MODAL (Updated Workflow) */}
      {showDirectAdmissionModal && activePatient && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm animate-in fade-in duration-300">
          <div className="bg-white w-full max-w-2xl rounded-[40px] shadow-2xl overflow-hidden border border-slate-200 animate-in zoom-in-95 duration-300">
            <div className="p-8 border-b border-slate-100 flex items-center justify-between bg-slate-50/50">
              <div className="flex items-center gap-4">
                <div className="w-12 h-12 bg-blue-600 text-white rounded-2xl flex items-center justify-center shadow-lg shadow-blue-600/20">
                  <Activity size={24} />
                </div>
                <div>
                  <h2 className="text-xl font-black text-slate-900 uppercase tracking-tight">Admission Directe</h2>
                  <p className="text-xs font-bold text-slate-500 uppercase tracking-widest">Hospitalisation immédiate • Consultation Active</p>
                </div>
              </div>
              <button 
                onClick={() => setShowDirectAdmissionModal(false)}
                className="p-3 text-slate-400 hover:text-slate-600 hover:bg-slate-100 rounded-2xl transition-all"
              >
                <X size={24} />
              </button>
            </div>

            <div className="p-8 max-h-[70vh] overflow-y-auto no-scrollbar">
              <div className="space-y-8">
                {/* Fixed Context Info */}
                <div className="space-y-2.5">
                  <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest ml-1">Type de Prise en Charge</label>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <button
                      type="button"
                      onClick={() => setDirectAdmissionForm({ ...directAdmissionForm, stayType: 'HOSPITALISATION' })}
                      className={`p-3.5 rounded-2xl border text-left transition-all cursor-pointer ${
                        directAdmissionForm.stayType === 'HOSPITALISATION'
                          ? 'bg-blue-600 text-white border-blue-600 shadow-md shadow-blue-600/20'
                          : 'bg-slate-50 text-slate-700 border-slate-200 hover:border-slate-300'
                      }`}
                    >
                      <div className="text-xs font-black uppercase tracking-tight">🛏️ Hospitalisation Complète</div>
                      <p className={`text-[10px] mt-0.5 font-semibold ${directAdmissionForm.stayType === 'HOSPITALISATION' ? 'text-blue-100' : 'text-slate-500'}`}>
                        Facturation au tarif journalier du lit dès l&apos;admission
                      </p>
                    </button>
                    <button
                      type="button"
                      onClick={() => setDirectAdmissionForm({ ...directAdmissionForm, stayType: 'OBSERVATION' })}
                      className={`p-3.5 rounded-2xl border text-left transition-all cursor-pointer ${
                        directAdmissionForm.stayType === 'OBSERVATION'
                          ? 'bg-amber-600 text-white border-amber-600 shadow-md shadow-amber-600/20'
                          : 'bg-slate-50 text-slate-700 border-slate-200 hover:border-slate-300'
                      }`}
                    >
                      <div className="text-xs font-black uppercase tracking-tight">🩺 Mise en Observation</div>
                      <p className={`text-[10px] mt-0.5 font-semibold ${directAdmissionForm.stayType === 'OBSERVATION' ? 'text-amber-100' : 'text-slate-500'}`}>
                        Montant défini lors de la libération du lit
                      </p>
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-6">
                  <div className="space-y-1">
                    <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest ml-1">Patient (Lecture seule)</label>
                    <div className="p-4 bg-slate-100 border border-slate-200 rounded-2xl flex items-center gap-3">
                      <User size={18} className="text-slate-400" />
                      <span className="font-black text-slate-600 uppercase tracking-tight">{activePatient.lastName} {activePatient.firstName}</span>
                    </div>
                  </div>
                  <div className="space-y-1">
                    <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest ml-1">Médecin Référent (Lecture seule)</label>
                    <div className="p-4 bg-slate-100 border border-slate-200 rounded-2xl flex items-center gap-3">
                      <Activity size={18} className="text-slate-400" />
                      <span className="font-black text-slate-600 uppercase tracking-tight">{user?.name || 'Dr. Sarr'}</span>
                    </div>
                  </div>
                </div>

                <div className="space-y-2.5">
                  <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest ml-1">Type de Prise en Charge</label>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <button
                      type="button"
                      onClick={() => setDirectAdmissionForm({ ...directAdmissionForm, stayType: 'HOSPITALISATION' })}
                      className={`p-3.5 rounded-2xl border text-left transition-all cursor-pointer ${
                        directAdmissionForm.stayType === 'HOSPITALISATION'
                          ? 'bg-blue-600 text-white border-blue-600 shadow-md shadow-blue-600/20'
                          : 'bg-slate-50 text-slate-700 border-slate-200 hover:border-slate-300'
                      }`}
                    >
                      <div className="text-xs font-black uppercase tracking-tight">🛏️ Hospitalisation Complète</div>
                      <p className={`text-[10px] mt-0.5 font-semibold ${directAdmissionForm.stayType === 'HOSPITALISATION' ? 'text-blue-100' : 'text-slate-500'}`}>
                        Facturation au tarif journalier du lit dès l&apos;admission
                      </p>
                    </button>
                    <button
                      type="button"
                      onClick={() => setDirectAdmissionForm({ ...directAdmissionForm, stayType: 'OBSERVATION' })}
                      className={`p-3.5 rounded-2xl border text-left transition-all cursor-pointer ${
                        directAdmissionForm.stayType === 'OBSERVATION'
                          ? 'bg-amber-600 text-white border-amber-600 shadow-md shadow-amber-600/20'
                          : 'bg-slate-50 text-slate-700 border-slate-200 hover:border-slate-300'
                      }`}
                    >
                      <div className="text-xs font-black uppercase tracking-tight">🩺 Mise en Observation</div>
                      <p className={`text-[10px] mt-0.5 font-semibold ${directAdmissionForm.stayType === 'OBSERVATION' ? 'text-amber-100' : 'text-slate-500'}`}>
                        Montant défini lors de la libération du lit
                      </p>
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-6">
                  {/* Bed Selection grouped by Room Type with transparent daily pricing */}
                  <div className="space-y-2.5 col-span-2">
                    <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest ml-1">Assignation Lit & Tarif Journalier (LIBRE uniquement)</label>
                    <select 
                      value={directAdmissionForm.bedId}
                      onChange={(e) => setDirectAdmissionForm({ ...directAdmissionForm, bedId: e.target.value })}
                      className="w-full px-4 py-3.5 bg-slate-50 border border-slate-200 rounded-2xl outline-none focus:ring-2 focus:ring-blue-500 font-bold text-xs text-slate-900"
                      required
                    >
                      <option value="">Choisir un lit disponible par type de chambre...</option>
                      {(() => {
                        const availableBeds = beds.filter(b => isBedLibre(b.status) && (!b.category || b.category === 'hospitalisation' || b.category === 'all'));
                        const knownCodes = new Set(ROOM_TYPE_OPTIONS.map(t => t.code));
                        const otherBeds = availableBeds.filter(b => {
                          const r = rooms.find(rm => rm.id === b.roomId);
                          const rt = r?.roomType || b.roomType;
                          return !rt || !knownCodes.has(rt as any);
                        });
                        return (
                          <>
                            {ROOM_TYPE_OPTIONS.map(tier => {
                              const tierBeds = availableBeds.filter(b => {
                                const r = rooms.find(rm => rm.id === b.roomId);
                                return (r?.roomType || b.roomType) === tier.code;
                              });
                              if (tierBeds.length === 0) return null;
                              return (
                                <optgroup key={tier.code} label={`${tier.label} (${tierBeds.length} libre${tierBeds.length > 1 ? 's' : ''})`}>
                                  {tierBeds.map(b => {
                                    const r = rooms.find(rm => rm.id === b.roomId);
                                    return (
                                      <option key={b.id} value={b.id}>
                                        {formatBedPricingOptionLabel(b, r)}
                                      </option>
                                    );
                                  })}
                                </optgroup>
                              );
                            })}
                            {otherBeds.length > 0 && (
                              <optgroup label={`Chambres Standards (${otherBeds.length})`}>
                                {otherBeds.map(b => {
                                  const r = rooms.find(rm => rm.id === b.roomId);
                                  return (
                                    <option key={b.id} value={b.id}>
                                      {formatBedPricingOptionLabel(b, r)}
                                    </option>
                                  );
                                })}
                              </optgroup>
                            )}
                          </>
                        );
                      })()}
                    </select>
                    {directAdmissionForm.bedId && (() => {
                      const selB = beds.find(b => b.id === directAdmissionForm.bedId);
                      if (!selB) return null;
                      const selR = rooms.find(r => r.id === selB.roomId);
                      const selRate = resolveBedEffectiveRate(selB, selR);
                      const selType = resolveRoomTypeLabel(selR?.roomType || selB.roomType, selR?.roomTypeLabel || selB.roomTypeLabel);
                      const selEquips = (selR?.equipements && selR.equipements.length > 0) ? selR.equipements : (selB.equipements || []);
                      return (
                        <div className="p-3 bg-indigo-50/80 border border-indigo-200 rounded-xl flex items-center justify-between gap-2 text-xs">
                          <div className="min-w-0">
                            <p className="font-black text-indigo-950 truncate">
                              {selR?.name || selB.roomName || 'Chambre'} — {selB.name} • {selType}
                            </p>
                            {selEquips.length > 0 && (
                              <p className="text-[10px] font-semibold text-indigo-700 truncate">{selEquips.join(' • ')}</p>
                            )}
                          </div>
                          <span className="px-3 py-1 bg-indigo-600 text-white rounded-lg font-black font-mono text-[11px] shrink-0">
                            {selRate.toLocaleString('fr-FR')} CFA / jour
                          </span>
                        </div>
                      );
                    })()}
                  </div>

                  {/* Priority */}
                  <div className="space-y-3">
                    <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest ml-1">Priorité Clinique</label>
                    <div className="grid grid-cols-3 gap-2">
                      {(['Normal', 'Urgent', 'Critique'] as const).map((p) => (
                        <button
                          key={p}
                          type="button"
                          onClick={() => setDirectAdmissionForm({ ...directAdmissionForm, priority: p })}
                          className={`py-3 rounded-xl text-[10px] font-black uppercase tracking-tight transition-all border ${
                            directAdmissionForm.priority === p 
                              ? (p === 'Critique' ? 'bg-rose-600 text-white border-rose-600' : p === 'Urgent' ? 'bg-amber-500 text-white border-amber-500' : 'bg-blue-600 text-white border-blue-600')
                              : 'bg-slate-50 text-slate-400 border-slate-200 hover:border-slate-300'
                          }`}
                        >
                          {p}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="space-y-2.5">
                  <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest ml-1">Type de Prise en Charge</label>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <button
                      type="button"
                      onClick={() => setDirectAdmissionForm({ ...directAdmissionForm, stayType: 'HOSPITALISATION' })}
                      className={`p-3.5 rounded-2xl border text-left transition-all cursor-pointer ${
                        directAdmissionForm.stayType === 'HOSPITALISATION'
                          ? 'bg-blue-600 text-white border-blue-600 shadow-md shadow-blue-600/20'
                          : 'bg-slate-50 text-slate-700 border-slate-200 hover:border-slate-300'
                      }`}
                    >
                      <div className="text-xs font-black uppercase tracking-tight">🛏️ Hospitalisation Complète</div>
                      <p className={`text-[10px] mt-0.5 font-semibold ${directAdmissionForm.stayType === 'HOSPITALISATION' ? 'text-blue-100' : 'text-slate-500'}`}>
                        Facturation au tarif journalier du lit dès l&apos;admission
                      </p>
                    </button>
                    <button
                      type="button"
                      onClick={() => setDirectAdmissionForm({ ...directAdmissionForm, stayType: 'OBSERVATION' })}
                      className={`p-3.5 rounded-2xl border text-left transition-all cursor-pointer ${
                        directAdmissionForm.stayType === 'OBSERVATION'
                          ? 'bg-amber-600 text-white border-amber-600 shadow-md shadow-amber-600/20'
                          : 'bg-slate-50 text-slate-700 border-slate-200 hover:border-slate-300'
                      }`}
                    >
                      <div className="text-xs font-black uppercase tracking-tight">🩺 Mise en Observation</div>
                      <p className={`text-[10px] mt-0.5 font-semibold ${directAdmissionForm.stayType === 'OBSERVATION' ? 'text-amber-100' : 'text-slate-500'}`}>
                        Montant défini lors de la libération du lit
                      </p>
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-6">
                  {/* Service */}
                  <div className="space-y-3">
                    <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest ml-1">Service de Destination</label>
                    <select 
                      value={directAdmissionForm.service}
                      onChange={(e) => setDirectAdmissionForm({ ...directAdmissionForm, service: e.target.value })}
                      className="w-full px-4 py-4 bg-slate-50 border border-slate-200 rounded-2xl outline-none focus:ring-2 focus:ring-blue-500 font-bold text-slate-900"
                    >
                      {['Médecine Générale', 'Chirurgie', 'Pédiatrie', 'Maternité', 'Soins Intensifs', 'Urgences'].map(srv => (
                        <option key={srv} value={srv}>{srv}</option>
                      ))}
                    </select>
                  </div>
                </div>

                {/* Reason */}
                <div className="space-y-3">
                  <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest ml-1">Motif d'Admission / Diagnostic Préliminaire</label>
                  <textarea 
                    value={directAdmissionForm.reason}
                    onChange={(e) => setDirectAdmissionForm({ ...directAdmissionForm, reason: e.target.value })}
                    placeholder="Précisez le motif de l'hospitalisation..."
                    rows={3}
                    className="w-full px-4 py-4 bg-slate-50 border border-slate-200 rounded-2xl outline-none focus:ring-2 focus:ring-blue-500 font-bold text-slate-900 resize-none"
                    required
                  />
                </div>
              </div>
            </div>

            <div className="p-8 border-t border-slate-100 bg-slate-50/50 flex items-center justify-end gap-4">
              <button 
                onClick={() => setShowDirectAdmissionModal(false)}
                className="px-8 py-4 bg-white border border-slate-200 text-slate-600 font-black text-[10px] uppercase tracking-widest rounded-2xl hover:bg-slate-50 transition-all"
              >
                Annuler
              </button>
              <button 
                onClick={() => handleConfirmDirectAdmission()}
                disabled={isHospitalizing || !directAdmissionForm.bedId || !directAdmissionForm.reason}
                className="px-10 py-4 bg-blue-600 text-white font-black text-[10px] uppercase tracking-widest rounded-2xl hover:bg-blue-700 transition-all shadow-lg shadow-blue-600/20 disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-3"
              >
                {isHospitalizing ? (
                  <><Loader2 size={18} className="animate-spin" /> En cours...</>
                ) : (
                  <>
                    <Check size={18} />
                    Confirmer l'Admission
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 2. ADVANCED HOSPITALISATION FORM DIALOG (Point 7) */}
      {showHospitalizationDialog && activePatient && (
        <div className="fixed inset-0 bg-slate-950/60 backdrop-blur-sm z-50 flex items-center justify-center p-4 animate-in fade-in duration-300">
          <form 
            onSubmit={handleConfirmHospitalization}
            className="bg-white rounded-[40px] border border-slate-200 w-full max-w-md p-10 shadow-2xl relative max-h-[90vh] overflow-y-auto"
          >
            <button 
              type="button"
              onClick={() => setShowHospitalizationDialog(false)} 
              className="absolute top-8 right-8 p-3 bg-slate-100 text-slate-500 rounded-2xl hover:bg-rose-50 hover:text-rose-600 transition-all"
            >
              <X size={18} />
            </button>

            <h3 className="text-2xl font-black text-slate-900 mb-1">Demande d'Hospitalisation</h3>
            <p className="text-slate-500 text-sm mb-6 font-medium italic">
              Formulaire de transmission pour {activePatient.lastName} {activePatient.firstName}.
            </p>

            <div className="space-y-4 mb-6">
              <div>
                <label className="text-[10px] font-black uppercase text-slate-500 tracking-wider block mb-1">Motif principal d'admission</label>
                <input
                  type="text"
                  value={hospForm.motif}
                  onChange={e => setHospForm({ ...hospForm, motif: e.target.value })}
                  className="w-full text-sm p-4 border border-slate-200 rounded-2xl outline-none focus:border-blue-500 font-bold"
                  placeholder="Ex. Surveillance paramètres cliniques, Réhydratation ..."
                  required
                />
              </div>

              <div>
                <label className="text-[10px] font-black uppercase text-slate-500 tracking-wider block mb-1">Service de destination</label>
                <select
                  value={hospForm.service}
                  onChange={e => setHospForm({ ...hospForm, service: e.target.value })}
                  className="w-full text-sm p-4 border border-slate-200 rounded-2xl outline-none focus:border-blue-500 bg-white font-bold"
                >
                  {['Médecine interne', 'Pédiatrie', 'Chirurgie', 'Gynécologie', 'Maternité', 'Urgences'].map(srv => (
                    <option key={srv} value={srv}>{srv}</option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="text-[10px] font-black uppercase text-slate-500 tracking-wider block mb-1">Priorité clinique</label>
                  <select
                    value={hospForm.priorite}
                    onChange={e => setHospForm({ ...hospForm, priorite: e.target.value })}
                    className="w-full text-sm p-4 border border-slate-200 rounded-2xl outline-none focus:border-blue-500 bg-white font-bold"
                  >
                    {['Haute', 'Moyenne', 'Basse'].map(pr => (
                      <option key={pr} value={pr}>{pr} priorité</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="text-[10px] font-black uppercase text-slate-500 tracking-wider block mb-1">Durée prévisionnelle (jours)</label>
                  <input
                    type="number"
                    min="1"
                    max="60"
                    value={hospForm.duree}
                    onChange={e => setHospForm({ ...hospForm, duree: parseInt(e.target.value) || 1 })}
                    className="w-full text-sm p-4 border border-slate-200 rounded-2xl outline-none focus:border-blue-500 font-bold"
                    required
                  />
                </div>
              </div>

              <div>
                <label className="text-[10px] font-black uppercase text-slate-500 tracking-wider block mb-1">Observations & remarques cliniques</label>
                <textarea
                  value={hospForm.observations}
                  onChange={e => setHospForm({ ...hospForm, observations: e.target.value })}
                  className="w-full text-sm p-4 border border-slate-200 rounded-2xl outline-none focus:border-blue-500 h-24 resize-none font-medium"
                  placeholder="Ex. À isoler si possible, perfusions ..."
                />
              </div>
            </div>

            <div className="flex gap-4">
              <button
                type="button"
                onClick={() => setShowHospitalizationDialog(false)}
                className="flex-1 py-4 bg-slate-100 text-slate-600 rounded-2xl text-xs font-black uppercase tracking-widest hover:bg-slate-200 transition-colors cursor-pointer"
              >
                Annuler
              </button>
              <button
                type="submit"
                disabled={isHospitalizing}
                className="flex-1 py-4 bg-blue-600 text-white rounded-2xl text-xs font-black uppercase tracking-widest hover:bg-blue-700 transition-colors shadow-lg shadow-blue-600/20 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer flex items-center justify-center gap-2"
              >
                {isHospitalizing ? (
                  <><Loader2 size={16} className="animate-spin" /> En cours...</>
                ) : (
                  "Transmettre"
                )}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* 3. SINGLE UNIFIED CLOSING MODAL (Modal de Clôture Unique — Atomic Transaction) */}
      {showClosureDialog && compilationData && activePatient && (
        <div className="fixed inset-0 bg-slate-950/65 backdrop-blur-sm z-[130] flex items-center justify-center p-3 sm:p-4 animate-in fade-in duration-200">
          <form
            onSubmit={handleConfirmClosure}
            className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 w-full max-w-2xl shadow-2xl relative max-h-[92vh] flex flex-col overflow-hidden"
          >
            {/* Modal Header */}
            <div className="px-6 py-4 border-b border-slate-200/80 dark:border-slate-800 flex items-center justify-between bg-slate-50/80 dark:bg-slate-900 shrink-0">
              <div>
                <h3 className="text-lg font-black text-slate-900 dark:text-white tracking-tight">
                  Clôture de Consultation — Validation Unique
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 font-medium mt-0.5">
                  Patient : <span className="font-bold text-slate-800 dark:text-slate-200">{activePatient.lastName} {activePatient.firstName}</span> • Tout est enregistré et transmis en une seule opération.
                </p>
              </div>
              <button 
                type="button"
                disabled={isClosing}
                onClick={() => setShowClosureDialog(false)} 
                className="p-2 bg-slate-100 dark:bg-slate-800 text-slate-500 rounded-xl hover:bg-rose-50 hover:text-rose-600 transition-colors cursor-pointer disabled:opacity-40"
                title="Fermer"
              >
                <X size={18} />
              </button>
            </div>

            {/* Scrollable All-in-One Body */}
            <div className="p-5 sm:p-6 overflow-y-auto custom-scrollbar space-y-5 flex-1">
              {(() => {
                const finalDiag = (compilationData.hypotheses?.principal && compilationData.hypotheses.principal !== 'Diagnostic non précisé')
                  ? compilationData.hypotheses.principal
                  : (compilationData.motif || activePatient?.motif || 'Consultation Clinique');

                const patientIdVariants = [
                  activePatient.id,
                  activePatient.patientId,
                  (activePatient as any).docId,
                  (activePatient as any).dmeId
                ].filter(Boolean);
                const isPatientMatch = (targetId?: string) =>
                  Boolean(targetId && patientIdVariants.some(pid => String(pid).toLowerCase() === String(targetId).toLowerCase()));

                const resolveItemFinStatus = (item: any): 'PAID' | 'EXONERE' | 'UNPAID' => {
                  const rawStatus = String(item.finStatus || item.paymentStatus || item.status || '').toUpperCase();
                  if (item.isExonerated || rawStatus === 'EXONERE' || rawStatus === 'EXONÉRÉ' || rawStatus === 'FREE') return 'EXONERE';
                  if (
                    item.isPaid === true ||
                    rawStatus === 'PAID' ||
                    rawStatus === 'SOLDE' ||
                    rawStatus === 'PAYÉ' ||
                    rawStatus === 'PAYE' ||
                    (paymentRequests || []).some(pr =>
                      isPatientMatch(pr.patientId) &&
                      (pr.status === 'PAID' || pr.status === 'SOLDE' || (pr as any).isPaid === true) &&
                      (pr.items || []).some((it: any) => it.name && item.name && it.name.toLowerCase().includes(item.name.toLowerCase()))
                    )
                  ) {
                    return 'PAID';
                  }
                  return 'UNPAID';
                };

                // Merge session items + already-loaded DB folio items without duplicates
                const mergeCategoryItems = (dbItems: any[], sessionItems: any[], defaultUnitPrice: number, prefix: string) => {
                  const map = new Map<string, any>();
                  (dbItems || []).forEach((it: any) => {
                    const key = String(it.name || '').replace(/^(examen\s*(lab\s*)?:|ordonnance\s*:)\s*/i, '').trim().toLowerCase();
                    if (!key) return;
                    map.set(key, {
                      id: it.id || `${prefix}-db-${key}`,
                      name: it.name,
                      quantity: Math.max(1, Number(it.quantity) || 1),
                      unitPrice: Number(it.unitPrice ?? it.totalPrice ?? 0),
                      totalPrice: Number(it.totalPrice ?? it.unitPrice ?? 0),
                      finStatus: it.finStatus || resolveItemFinStatus(it),
                      isTransmitted: true,
                    });
                  });
                  (sessionItems || []).forEach((it: any, idx: number) => {
                    const cleanName = String(it.name || '').trim();
                    const key = cleanName.toLowerCase();
                    if (!key || map.has(key)) return;
                    const qty = Math.max(1, Number(it.quantity) || 1);
                    const unit = (it.price !== undefined && it.price !== null && !isNaN(Number(it.price))) ? Number(it.price) : defaultUnitPrice;
                    map.set(key, {
                      id: `${prefix}-sess-${idx}-${key}`,
                      name: cleanName,
                      quantity: qty,
                      unitPrice: unit,
                      totalPrice: unit * qty,
                      finStatus: resolveItemFinStatus(it),
                      isTransmitted: Boolean(it.isTransmitted),
                    });
                  });
                  return Array.from(map.values());
                };

                const mergedLabs = mergeCategoryItems(closureUnpaidSummary.labs, compilationData.examensDemandes || [], 2500, 'lab');
                const mergedPharma = mergeCategoryItems(closureUnpaidSummary.pharma, compilationData.prescriptions || [], 1500, 'pharma');
                const mergedActs = closureUnpaidSummary.acts || [];

                const computeUnpaidTotal = (items: any[], included: boolean) =>
                  included
                    ? items.reduce((sum, it) => sum + (it.finStatus === 'UNPAID' ? Number(it.totalPrice || it.unitPrice || 0) : 0), 0)
                    : items.reduce((sum, it) => sum + (it.isTransmitted && it.finStatus === 'UNPAID' ? Number(it.totalPrice || it.unitPrice || 0) : 0), 0);

                const totalRemainingDue =
                  computeUnpaidTotal(mergedActs, true) +
                  computeUnpaidTotal(mergedLabs, dispatchToLab) +
                  computeUnpaidTotal(mergedPharma, dispatchToPharmacy);

                const untransmittedPharmaCount = (compilationData.prescriptions || []).filter((p: any) => !p.isTransmitted).length;
                const untransmittedLabsCount = (compilationData.examensDemandes || []).filter((e: any) => !e.isTransmitted).length;

                return (
                  <>
                    {/* SECTION 1: Final Clinical Diagnosis & Notes Recap */}
                    <div className="p-4 bg-slate-50 dark:bg-slate-800/60 rounded-2xl border border-slate-200/80 dark:border-slate-700/80 space-y-2.5">
                      <div className="flex items-center justify-between">
                        <h4 className="text-[11px] font-black text-slate-900 dark:text-white uppercase tracking-wider flex items-center gap-2">
                          <span className="w-5 h-5 rounded-full bg-blue-600 text-white flex items-center justify-center text-[10px]">1</span>
                          Diagnostic Final & Notes Cliniques
                        </h4>
                        <span className="text-[10px] font-bold text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/30 px-2 py-0.5 rounded-full">
                          ✓ Prêt à sceller
                        </span>
                      </div>
                      <div className="bg-white dark:bg-slate-900 rounded-xl p-3 border border-slate-200/70 dark:border-slate-800 space-y-1.5">
                        <p className="text-xs font-black text-blue-700 dark:text-blue-400 uppercase font-mono">
                          {finalDiag}
                        </p>
                        <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed line-clamp-3">
                          {compilationData.observation || 'Observation clinique enregistrée.'}
                        </p>
                      </div>
                    </div>

                    {/* SECTION 2: Complete Itemized Breakdown & Payment Status Badges */}
                    <div className="p-4 bg-slate-50 dark:bg-slate-800/60 rounded-2xl border border-slate-200/80 dark:border-slate-700/80 space-y-3.5">
                      <div className="flex items-center justify-between border-b border-slate-200/80 dark:border-slate-700 pb-2">
                        <h4 className="text-[11px] font-black text-slate-900 dark:text-white uppercase tracking-wider flex items-center gap-2">
                          <span className="w-5 h-5 rounded-full bg-blue-600 text-white flex items-center justify-center text-[10px]">2</span>
                          Actes, Prescriptions & Statut Caisse
                        </h4>
                        {closureUnpaidSummary.loading && (
                          <Loader2 size={14} className="animate-spin text-blue-600" />
                        )}
                      </div>

                      {[
                        { title: 'Examens de Laboratoire', icon: '🧪', items: mergedLabs },
                        { title: 'Médicaments / Pharmacie', icon: '💊', items: mergedPharma },
                        { title: 'Actes & Soins Infirmiers', icon: '💉', items: mergedActs },
                      ].map((group) => (
                        <div key={group.title} className="space-y-1.5">
                          <p className="text-[10px] font-black uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                            <span>{group.icon}</span>
                            <span>{group.title} ({group.items.length})</span>
                          </p>
                          {group.items.length === 0 ? (
                            <p className="text-[11px] text-slate-400 italic pl-2">Aucun élément prescrit</p>
                          ) : (
                            <div className="space-y-1.5">
                              {group.items.map((it: any) => (
                                <div key={it.id} className="flex justify-between items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 px-3 py-2 rounded-xl border border-slate-200/70 dark:border-slate-800">
                                  <span className="truncate flex-1">
                                    {it.name}
                                    <span className="ml-1.5 text-[10px] font-bold text-slate-400">×{it.quantity || 1}</span>
                                  </span>
                                  <span className="font-mono font-bold text-slate-900 dark:text-white shrink-0">
                                    {Number(it.totalPrice || it.unitPrice || 0).toLocaleString()} F
                                  </span>
                                  {it.finStatus === 'PAID' ? (
                                    <span className="px-2 py-0.5 rounded-full bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-500/30 text-[9px] font-black shrink-0">
                                      🟢 Payé
                                    </span>
                                  ) : it.finStatus === 'EXONERE' ? (
                                    <span className="px-2 py-0.5 rounded-full bg-blue-50 dark:bg-blue-500/10 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-500/30 text-[9px] font-black shrink-0">
                                      🔵 Exonéré
                                    </span>
                                  ) : (
                                    <span className="px-2 py-0.5 rounded-full bg-rose-50 dark:bg-rose-500/10 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-500/30 text-[9px] font-black shrink-0">
                                      🔴 En attente Caisse
                                    </span>
                                  )}
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      ))}

                      <div className="pt-3 border-t border-slate-200/80 dark:border-slate-700 flex items-center justify-between">
                        <span className="text-xs font-black text-slate-900 dark:text-white uppercase">Total Restant à Régler (Caisse) :</span>
                        <span className={`text-base font-black font-mono ${totalRemainingDue === 0 ? 'text-emerald-600' : 'text-rose-700 dark:text-rose-400'}`}>
                          {totalRemainingDue === 0 ? '0 FCFA (Soldé)' : `${totalRemainingDue.toLocaleString()} FCFA`}
                        </span>
                      </div>
                    </div>

                    {/* SECTION 3: Selective Destination Dispatch Checkboxes (Per-Item Confirmation) */}
                    {(() => {
                      const getKey = (it: any, idx: number) =>
                        String(it?.id || it?.acte_id || it?.actId || it?.produit_id || it?.medicationId || `${it?.name || 'item'}_${idx}`);
                      const selectablePharma = (compilationData.prescriptions || [])
                        .map((p: any, idx: number) => ({ item: p, key: getKey(p, idx) }))
                        .filter(({ item }) => !item.isTransmitted && !item.est_externe && !item.isExternal);
                      const selectableLabs = (compilationData.examensDemandes || [])
                        .map((e: any, idx: number) => ({ item: e, key: getKey(e, idx) }))
                        .filter(({ item }) => !item.isTransmitted);

                      const selectedPharmaCount = dispatchToPharmacy
                        ? selectablePharma.filter((x) => selectedClosurePharmaKeys.includes(x.key)).length
                        : 0;
                      const selectedLabCount = dispatchToLab
                        ? selectableLabs.filter((x) => selectedClosureLabKeys.includes(x.key)).length
                        : 0;

                      const toggleSinglePharma = (key: string) => {
                        setSelectedClosurePharmaKeys((prev) => {
                          const next = prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key];
                          setDispatchToPharmacy(next.length > 0);
                          return next;
                        });
                      };

                      const toggleSingleLab = (key: string) => {
                        setSelectedClosureLabKeys((prev) => {
                          const next = prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key];
                          setDispatchToLab(next.length > 0);
                          return next;
                        });
                      };

                      return (
                        <div className="p-4 bg-blue-50/60 dark:bg-blue-500/10 rounded-2xl border border-blue-200/80 dark:border-blue-500/30 space-y-3">
                          <h4 className="text-[11px] font-black text-blue-950 dark:text-blue-200 uppercase tracking-wider flex items-center gap-2">
                            <span className="w-5 h-5 rounded-full bg-blue-600 text-white flex items-center justify-center text-[10px]">3</span>
                            Transmission Sélective aux Services Destinataires
                          </h4>

                          {/* Pharmacie Master + Per-Medication Checkboxes */}
                          <div className="bg-white dark:bg-slate-900 rounded-xl border border-blue-100 dark:border-slate-800 overflow-hidden">
                            <label className={`flex items-center justify-between gap-3 p-2.5 ${selectablePharma.length === 0 ? 'opacity-60' : 'cursor-pointer hover:bg-blue-50/40'}`}>
                              <div className="flex items-center gap-2.5">
                                <input
                                  type="checkbox"
                                  checked={dispatchToPharmacy && selectedPharmaCount > 0}
                                  disabled={isClosing || selectablePharma.length === 0}
                                  onChange={(e) => {
                                    const checked = e.target.checked;
                                    setDispatchToPharmacy(checked);
                                    setSelectedClosurePharmaKeys(checked ? selectablePharma.map((x) => x.key) : []);
                                  }}
                                  className="w-4 h-4 rounded accent-blue-600 cursor-pointer"
                                />
                                <span className="text-xs font-bold text-slate-800 dark:text-slate-200">
                                  💊 Envoyer les médicaments sélectionnés à la Pharmacie
                                </span>
                              </div>
                              <span className="text-[10px] font-black text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-500/10 px-2 py-0.5 rounded-md">
                                {selectablePharma.length > 0
                                  ? `${selectedPharmaCount} / ${selectablePharma.length} sélectionné${selectedPharmaCount > 1 ? 's' : ''}`
                                  : 'Aucun / Déjà envoyé'}
                              </span>
                            </label>
                            {selectablePharma.length > 0 && (
                              <div className="px-3 pb-2.5 pt-1 border-t border-slate-100 dark:border-slate-800 space-y-1.5 bg-slate-50/60 dark:bg-slate-900/50">
                                {selectablePharma.map(({ item, key }) => {
                                  const isChecked = dispatchToPharmacy && selectedClosurePharmaKeys.includes(key);
                                  return (
                                    <label
                                      key={key}
                                      className={`flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border text-xs cursor-pointer transition-colors ${
                                        isChecked
                                          ? 'bg-white dark:bg-slate-800 border-blue-200 dark:border-blue-500/40 text-slate-800 dark:text-slate-100'
                                          : 'bg-slate-100/70 dark:bg-slate-900 border-slate-200/70 text-slate-400 line-through'
                                      }`}
                                    >
                                      <div className="flex items-center gap-2 min-w-0">
                                        <input
                                          type="checkbox"
                                          checked={isChecked}
                                          disabled={isClosing}
                                          onChange={() => toggleSinglePharma(key)}
                                          className="w-3.5 h-3.5 rounded accent-blue-600 shrink-0 cursor-pointer"
                                        />
                                        <span className="font-bold truncate">{item.name}</span>
                                        {item.posologie && (
                                          <span className="text-[10px] text-slate-400 truncate hidden sm:inline">
                                            ({item.posologie})
                                          </span>
                                        )}
                                      </div>
                                      <span className="text-[10px] font-black text-slate-500 shrink-0">
                                        ×{item.quantity || 1}
                                      </span>
                                    </label>
                                  );
                                })}
                              </div>
                            )}
                          </div>

                          {/* Laboratoire Master + Per-Exam Checkboxes */}
                          <div className="bg-white dark:bg-slate-900 rounded-xl border border-purple-100 dark:border-slate-800 overflow-hidden">
                            <label className={`flex items-center justify-between gap-3 p-2.5 ${selectableLabs.length === 0 ? 'opacity-60' : 'cursor-pointer hover:bg-purple-50/40'}`}>
                              <div className="flex items-center gap-2.5">
                                <input
                                  type="checkbox"
                                  checked={dispatchToLab && selectedLabCount > 0}
                                  disabled={isClosing || selectableLabs.length === 0}
                                  onChange={(e) => {
                                    const checked = e.target.checked;
                                    setDispatchToLab(checked);
                                    setSelectedClosureLabKeys(checked ? selectableLabs.map((x) => x.key) : []);
                                  }}
                                  className="w-4 h-4 rounded accent-purple-600 cursor-pointer"
                                />
                                <span className="text-xs font-bold text-slate-800 dark:text-slate-200">
                                  🧪 Envoyer les examens sélectionnés au Laboratoire
                                </span>
                              </div>
                              <span className="text-[10px] font-black text-purple-700 dark:text-purple-300 bg-purple-50 dark:bg-purple-500/10 px-2 py-0.5 rounded-md">
                                {selectableLabs.length > 0
                                  ? `${selectedLabCount} / ${selectableLabs.length} sélectionné${selectedLabCount > 1 ? 's' : ''}`
                                  : 'Aucun / Déjà envoyé'}
                              </span>
                            </label>
                            {selectableLabs.length > 0 && (
                              <div className="px-3 pb-2.5 pt-1 border-t border-slate-100 dark:border-slate-800 space-y-1.5 bg-slate-50/60 dark:bg-slate-900/50">
                                {selectableLabs.map(({ item, key }) => {
                                  const isChecked = dispatchToLab && selectedClosureLabKeys.includes(key);
                                  return (
                                    <label
                                      key={key}
                                      className={`flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border text-xs cursor-pointer transition-colors ${
                                        isChecked
                                          ? 'bg-white dark:bg-slate-800 border-purple-200 dark:border-purple-500/40 text-slate-800 dark:text-slate-100'
                                          : 'bg-slate-100/70 dark:bg-slate-900 border-slate-200/70 text-slate-400 line-through'
                                      }`}
                                    >
                                      <div className="flex items-center gap-2 min-w-0">
                                        <input
                                          type="checkbox"
                                          checked={isChecked}
                                          disabled={isClosing}
                                          onChange={() => toggleSingleLab(key)}
                                          className="w-3.5 h-3.5 rounded accent-purple-600 shrink-0 cursor-pointer"
                                        />
                                        <span className="font-bold truncate">{item.name}</span>
                                        {item.urgent && (
                                          <span className="px-1.5 py-0.2 rounded bg-rose-100 text-rose-700 text-[9px] font-black uppercase">
                                            Urgent
                                          </span>
                                        )}
                                      </div>
                                      <span className="text-[10px] font-mono font-bold text-slate-500 shrink-0">
                                        {Number(item.price ?? item.unitPrice ?? 0).toLocaleString()} F
                                      </span>
                                    </label>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })()}
                  </>
                );
              })()}
            </div>

            {/* Single Master Action Footer */}
            <div className="px-6 py-4 border-t border-slate-200/80 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900 flex items-center gap-3 shrink-0">
              <button
                type="button"
                disabled={isClosing}
                onClick={() => setShowClosureDialog(false)}
                className="px-5 py-3 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 rounded-xl text-xs font-black uppercase tracking-wider hover:bg-slate-100 transition-colors cursor-pointer disabled:opacity-50"
              >
                Retour
              </button>
              <button
                type="submit"
                disabled={isClosing}
                className={`flex-1 py-3 text-white rounded-xl text-xs font-black uppercase tracking-wider transition-colors shadow-lg cursor-pointer flex items-center justify-center gap-2 ${
                  isClosing 
                    ? 'bg-slate-400 cursor-not-allowed shadow-none' 
                    : 'bg-emerald-600 hover:bg-emerald-700 shadow-emerald-600/20'
                }`}
              >
                {isClosing ? (
                  <>
                    <Loader2 className="animate-spin text-white shrink-0" size={16} />
                    Clôture en cours...
                  </>
                ) : (
                  <>
                    <Check size={16} />
                    Valider et Transmettre
                  </>
                )}
              </button>
            </div>
          </form>
        </div>
      )}
      {/* 4. DISCHARGE REORIENTATION DIALOG */}
      {showReorientModal && activePatient && (
        <div className="fixed inset-0 bg-slate-950/60 backdrop-blur-sm z-50 flex items-center justify-center p-4 animate-in fade-in duration-300">
          <div className="bg-white rounded-[40px] border border-slate-200 w-full max-w-md p-10 shadow-2xl relative max-h-[90vh] overflow-y-auto">
            <button 
              onClick={() => setShowReorientModal(false)} 
              className="absolute top-8 right-8 p-3 bg-slate-100 text-slate-500 rounded-2xl hover:bg-rose-50 hover:text-rose-600 transition-all"
            >
              <X size={18} />
            </button>

            <h3 className="text-2xl font-black text-slate-900 mb-1">Réorienter le Patient</h3>
            <p className="text-slate-500 text-sm mb-6 font-medium italic">
              Sélectionnez le service cible pour {activePatient.lastName} {activePatient.firstName}.
            </p>

            <div className="space-y-4 mb-8">
              {[
                { name: 'Maternité', desc: 'Consultation prénatale, accouchement, ou suivi postpartum', color: 'border-pink-200 bg-pink-50 text-pink-700' },
                { name: 'Urgences', desc: 'Soins intensifs immédiats, traumatologie ou décompensation', color: 'border-rose-200 bg-rose-50 text-rose-700' },
                { name: 'Laboratoire', desc: 'Prélèvements sanguins additionnels ou examens de pointe', color: 'border-amber-200 bg-amber-50 text-amber-700' },
                { name: 'Soins Infirmiers', desc: 'Injections, pansements, perfusions ou petite chirurgie', color: 'border-blue-200 bg-blue-50 text-blue-700' },
              ].map((srv) => (
                <button
                  key={srv.name}
                  type="button"
                  onClick={() => {
                    const pName = `${activePatient.lastName || ''} ${activePatient.firstName || ''}`.trim() || 'ce patient';
                    setShowReorientModal(false);
                    setPendingActionConfirm({
                      title: `Réorientation vers ${srv.name}`,
                      targetService: srv.name,
                      warningMessage: `⚠️ Attention : Vous êtes sur le point de transférer ce patient (${pName}) de la Consultation vers ${srv.name}. Cette action va mettre à jour sa position dans le circuit de l'hôpital et notifier le service destinataire.`,
                      consequences: [
                        `Ajout immédiat dans la file d’attente du service ${srv.name}`,
                        'Conservation du cycle de visite actif et de l’historique clinique',
                        `Notification en temps réel de l’équipe ${srv.name}`,
                      ],
                      confirmLabel: `Confirmer le transfert vers ${srv.name}`,
                      tone: srv.name === 'Urgences' ? 'rose' : 'blue',
                      onConfirm: () => handleReorientPatient(activePatient, srv.name),
                    });
                  }}
                  className={`w-full text-left p-5 border rounded-2xl hover:scale-[1.02] hover:shadow-lg transition-all flex flex-col justify-between cursor-pointer ${srv.color}`}
                >
                  <span className="text-sm font-black uppercase tracking-wide">{srv.name}</span>
                  <span className="text-xs mt-1 opacity-80">{srv.desc}</span>
                </button>
              ))}
            </div>

            <button
              onClick={() => setShowReorientModal(false)}
              className="w-full py-4 bg-slate-100 text-slate-600 rounded-2xl text-xs font-black uppercase tracking-widest hover:bg-slate-200 transition-colors cursor-pointer"
            >
              Fermer
            </button>
          </div>
        </div>
      )}

      {/* 5. CHOIX / MODIFICATION TYPE DE CONSULTATION MODAL */}
      {showConsultationTypeModal && (
        <div className="fixed inset-0 bg-slate-950/60 backdrop-blur-sm z-50 flex items-center justify-center p-4 animate-in fade-in duration-200">
          <div className="bg-white rounded-3xl border border-slate-200 w-full max-w-md p-6 shadow-2xl space-y-5">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-lg font-black text-slate-900">
                  {showConsultationTypeModal === 'EDIT' ? 'Modifier le type de consultation' : 'Choix de la consultation'}
                </h3>
                <p className="text-xs text-slate-500 font-medium">
                  {showConsultationTypeModal === 'EDIT'
                    ? 'Tout changement mettra à jour le dossier et synchronisera un éventuel ajustement Caisse.'
                    : 'Aucun acte spécifique n’était pré-sélectionné depuis l’Accueil. Veuillez choisir le type.'}
                </p>
              </div>
              <button
                onClick={() => {
                  setShowConsultationTypeModal(false);
                  setPendingConsultPatient(null);
                }}
                className="p-2 bg-slate-100 text-slate-500 rounded-xl hover:bg-rose-50 hover:text-rose-600 cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            <div>
              <label className="block text-[10px] font-black uppercase tracking-wider text-slate-500 mb-1.5">
                Acte / Type de Consultation
              </label>
              <select
                value={selectedConsultActId}
                onChange={(e) => setSelectedConsultActId(e.target.value)}
                className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-900 outline-none focus:border-blue-500"
              >
                {consultationActs.map((act: any) => (
                  <option key={act.id} value={act.id}>
                    {act.name} — {Number(act.price || 0).toLocaleString()} FCFA
                  </option>
                ))}
              </select>
            </div>

            <div className="flex gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => {
                  setShowConsultationTypeModal(false);
                  setPendingConsultPatient(null);
                }}
                className="flex-1 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-black uppercase tracking-wider cursor-pointer"
              >
                Annuler
              </button>
              <button
                type="button"
                disabled={!selectedConsultActId || isUpdatingConsultType}
                onClick={handleConfirmConsultationType}
                className="flex-1 py-2.5 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white rounded-xl text-xs font-black uppercase tracking-wider cursor-pointer flex items-center justify-center gap-1.5"
              >
                {isUpdatingConsultType ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />}
                <span>{showConsultationTypeModal === 'EDIT' ? 'Appliquer & Sync Caisse' : 'Démarrer'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 6. CONTEXT-AWARE ACTION CONFIRMATION & ROUTING MODAL (Modal de Confirmation d'Action) */}
      {pendingActionConfirm && activePatient && (
        <div className="fixed inset-0 bg-slate-950/65 backdrop-blur-sm z-[140] flex items-center justify-center p-4 animate-in fade-in duration-150">
          <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 w-full max-w-lg shadow-2xl overflow-hidden animate-in zoom-in-95 duration-150">
            {/* Header */}
            <div className={`px-6 py-4 border-b flex items-center justify-between gap-3 ${
              pendingActionConfirm.tone === 'rose'
                ? 'bg-rose-50/90 dark:bg-rose-500/10 border-rose-200/80 dark:border-rose-500/30'
                : pendingActionConfirm.tone === 'emerald'
                  ? 'bg-emerald-50/90 dark:bg-emerald-500/10 border-emerald-200/80 dark:border-emerald-500/30'
                  : pendingActionConfirm.tone === 'amber'
                    ? 'bg-amber-50/90 dark:bg-amber-500/10 border-amber-200/80 dark:border-amber-500/30'
                    : 'bg-blue-50/90 dark:bg-blue-500/10 border-blue-200/80 dark:border-blue-500/30'
            }`}>
              <div className="flex items-center gap-3 min-w-0">
                <div className={`w-10 h-10 rounded-2xl flex items-center justify-center shrink-0 text-white shadow-sm ${
                  pendingActionConfirm.tone === 'rose'
                    ? 'bg-rose-600'
                    : pendingActionConfirm.tone === 'emerald'
                      ? 'bg-emerald-600'
                      : pendingActionConfirm.tone === 'amber'
                        ? 'bg-amber-600'
                        : 'bg-blue-600'
                }`}>
                  <AlertTriangle size={20} />
                </div>
                <div className="min-w-0">
                  <h3 className="text-base font-black text-slate-900 dark:text-white truncate">
                    {pendingActionConfirm.title}
                  </h3>
                  <p className="text-[11px] font-bold text-slate-500 dark:text-slate-400 truncate">
                    Patient : {activePatient.lastName} {activePatient.firstName}
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={isExecutingConfirmedAction}
                onClick={() => setPendingActionConfirm(null)}
                className="p-2 rounded-xl hover:bg-white/70 dark:hover:bg-slate-800 text-slate-500 transition-colors cursor-pointer disabled:opacity-40"
              >
                <X size={18} />
              </button>
            </div>

            {/* Body */}
            <div className="p-6 space-y-4">
              {/* Current Circuit Position Reference Badge */}
              <div className="p-3.5 bg-slate-50 dark:bg-slate-800/70 rounded-2xl border border-slate-200/80 dark:border-slate-700 space-y-2">
                <div className="flex items-center justify-between gap-2 text-[10px] font-black uppercase tracking-wider text-slate-400">
                  <span>Position actuelle dans le circuit</span>
                  {(activePatient as any).visite_id && (
                    <span className="font-mono text-slate-500 dark:text-slate-400">
                      Cycle : {(activePatient as any).visite_id}
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-2 flex-wrap text-xs font-black">
                  <span className="px-2.5 py-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200">
                    📍 {getCurrentCircuitPosition(activePatient)}
                  </span>
                  <ChevronRight size={14} className="text-slate-400 shrink-0" />
                  <span className={`px-2.5 py-1 rounded-lg border ${
                    pendingActionConfirm.tone === 'rose'
                      ? 'bg-rose-50 text-rose-700 border-rose-200'
                      : pendingActionConfirm.tone === 'emerald'
                        ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                        : pendingActionConfirm.tone === 'amber'
                          ? 'bg-amber-50 text-amber-800 border-amber-200'
                          : 'bg-blue-50 text-blue-700 border-blue-200'
                  }`}>
                    {pendingActionConfirm.targetService}
                  </span>
                </div>
              </div>

              {/* Explicit Warning Box */}
              <div className="p-4 bg-amber-50/80 dark:bg-amber-500/10 border border-amber-200/90 dark:border-amber-500/30 rounded-2xl text-xs font-bold text-amber-950 dark:text-amber-200 leading-relaxed">
                {pendingActionConfirm.warningMessage}
              </div>

              {/* Operational Consequences Checklist */}
              {pendingActionConfirm.consequences.length > 0 && (
                <ul className="space-y-1.5 text-xs text-slate-600 dark:text-slate-300 font-medium pl-1">
                  {pendingActionConfirm.consequences.map((c, idx) => (
                    <li key={idx} className="flex items-start gap-2">
                      <Check size={14} className="text-emerald-600 shrink-0 mt-0.5" />
                      <span>{c}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {/* Footer with Anti-Double-Click Loading State */}
            <div className="px-6 py-4 border-t border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900 flex items-center gap-3">
              <button
                type="button"
                disabled={isExecutingConfirmedAction}
                onClick={() => setPendingActionConfirm(null)}
                className="px-5 py-3 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 rounded-xl text-xs font-black uppercase tracking-wider hover:bg-slate-100 transition-colors cursor-pointer disabled:opacity-50"
              >
                Annuler
              </button>
              <button
                type="button"
                disabled={isExecutingConfirmedAction}
                onClick={executeConfirmedAction}
                className={`flex-1 py-3 text-white rounded-xl text-xs font-black uppercase tracking-wider transition-colors shadow-lg flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed ${
                  pendingActionConfirm.tone === 'rose'
                    ? 'bg-rose-600 hover:bg-rose-700 shadow-rose-600/20'
                    : pendingActionConfirm.tone === 'emerald'
                      ? 'bg-emerald-600 hover:bg-emerald-700 shadow-emerald-600/20'
                      : pendingActionConfirm.tone === 'amber'
                        ? 'bg-amber-600 hover:bg-amber-700 shadow-amber-600/20'
                        : 'bg-blue-600 hover:bg-blue-700 shadow-blue-600/20'
                }`}
              >
                {isExecutingConfirmedAction ? (
                  <>
                    <Loader2 size={15} className="animate-spin" />
                    <span>Exécution en cours...</span>
                  </>
                ) : (
                  <>
                    <Check size={15} />
                    <span>{pendingActionConfirm.confirmLabel}</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
      <QuickClosureDiagnosticModal
        isOpen={Boolean(quickClosurePatient)}
        patient={quickClosurePatient}
        user={user!}
        establishment={establishment}
        initialDraft={quickClosureFromSimplified ? clinicalDraft : null}
        unroutedExams={quickClosureFromSimplified ? clinicalDraft.examensDemandes : []}
        unroutedMeds={quickClosureFromSimplified ? clinicalDraft.prescriptions : []}
        onClose={() => {
          setQuickClosurePatient(null);
          setQuickClosureFromSimplified(false);
        }}
        onClosed={({ patientId }) => {
          const closedPatient = quickClosurePatient;
          setQuickClosurePatient(null);
          setQuickClosureFromSimplified(false);
          if (setWaitingQueue) {
            setWaitingQueue((prev) =>
              prev.filter(
                (q) =>
                  q.id !== patientId &&
                  q.patientId !== patientId &&
                  q.queueDocId !== closedPatient?.queueDocId
              )
            );
          }
          if (activePatient && (activePatient.id === patientId || activePatient.patientId === patientId)) {
            setActivePatient(null);
            setActiveMenu('WAITING_ROOM');
          }
          window.dispatchEvent(
            new CustomEvent('app-notification', {
              detail: `✓ Consultation clôturée et archivée pour ${closedPatient?.lastName || ''} ${closedPatient?.firstName || ''}`,
            })
          );
        }}
      />
      <TransferConfirmationModal
        isOpen={Boolean(pendingReorientation)}
        patientName={
          pendingReorientation
            ? `${pendingReorientation.patient.lastName || ''} ${pendingReorientation.patient.firstName || ''}`.trim() ||
              pendingReorientation.patient.patientName ||
              'Patient'
            : ''
        }
        currentLocationLabel={pendingReorientation?.currentLabel || 'Consultation'}
        targetServiceLabel={pendingReorientation?.targetLabel || ''}
        isHospitalized={Boolean(pendingReorientation?.detected?.isHospitalized)}
        isConfirming={isExecutingReorientation}
        onCancel={() => {
          if (!isExecutingReorientation) setPendingReorientation(null);
        }}
        onConfirm={() => {
          if (pendingReorientation && !isExecutingReorientation) {
            executeConfirmedReorientation(
              pendingReorientation.patient,
              pendingReorientation.targetService,
              pendingReorientation.detected
            );
          }
        }}
      />
    </div>
  );
};

export default Consultation;
