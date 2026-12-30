import React, { useState, useEffect } from 'react';
import { 
  ArrowLeft, ArrowRightLeft, BedDouble, Activity, Heart, Thermometer, 
  Stethoscope, Plus, CheckCircle2, Clock, Calendar, 
  User, AlertCircle, FileText, Check, Mic, Volume2, 
  Printer, LogOut, ShieldAlert, Sparkles, Droplet, Eye, Beaker, Pill, Search, X, Loader2, Edit3, Trash2, Ban
} from 'lucide-react';
import { db, sanitizeData } from '../../src/firebase';
import { 
  doc, onSnapshot, updateDoc, setDoc, getDoc,
  collection, query, where, getDocs, writeBatch 
} from 'firebase/firestore';
import { getActiveTenantId, belongsToTenant, stampTenantData } from '../../src/utils/tenant';
import { CARE_FREQUENCY_OPTIONS, CareFrequencyCode, generateCareScheduleTasks } from '../../src/utils/hospitalisation';
import { offlineDb } from '../../src/offline/offlineDb';
import { enqueueOfflineMutation } from '../../src/offline/offlineSyncEngine';
import { computePartnerPricing, fetchActivePartnersAndRules } from '../../src/utils/partenairesEngine';
import { SmartAutocompleteTextarea } from '../../components/common/SmartAutocompleteField';
import { 
  Bed, Room, InpatientRecord, InpatientVitalSign, 
  InpatientCare, InpatientObservation, User as UserType 
} from '../../types';
import { VoiceNoteRecorder } from '../emergency/VoiceNoteRecorder';
import { LiveLabResultsPanel, ExecutedSoinsSummaryPanel } from '../../components/common/ClinicalFeedbackPanels';
import { InpatientTrackingDashboard } from '../../components/inpatient/InpatientTrackingDashboard';
import { VoiceDictationButton } from '../../components/VoiceDictationButton';
import { printElementDirectly } from '../../src/utils/print';
import { TransferConfirmationModal } from '../../components/common/TransferConfirmationModal';
import {
  executeAtomicPatientTransfer,
  PatientLocationStage,
} from '../../src/utils/patientAtomicity';
import {
  cancelPrescribedItemWithRefund,
  evaluatePrescriptionGuardrails,
} from '../../src/utils/prescriptionGuardrails';
import { EditPrescribedItemModal } from '../../components/common/EditPrescribedItemModal';

interface PatientBedWorkspaceProps {
  bed: Bed;
  room?: Room | null;
  currentUser?: UserType;
  onBackToBeds: () => void;
  onOpenDischargeModal: () => void;
  theme?: 'light' | 'dark';
}

export const PatientBedWorkspace: React.FC<PatientBedWorkspaceProps> = ({
  bed,
  room,
  currentUser,
  onBackToBeds,
  onOpenDischargeModal,
  theme = 'light'
}) => {
  const [activeSection, setActiveSection] = useState<'suivi' | 'vitals' | 'cares' | 'observations' | 'prescribe' | 'lab_results' | 'history'>('suivi');
  const [inpatientRecord, setInpatientRecord] = useState<InpatientRecord | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  const activeTenantId = React.useMemo(() => getActiveTenantId(currentUser), [currentUser]);
  const locationBadge = `HOSPITALISATION : ${room?.name || (bed as any).roomName || 'Chambre'} - ${bed.name}`;

  const [labActsList, setLabActsList] = useState<any[]>([]);
  const [careActsList, setCareActsList] = useState<any[]>([]);
  const [careSearchQuery, setCareSearchQuery] = useState('');
  const [activePartnerContext, setActivePartnerContext] = useState<{
    partner: any;
    rules: any[];
  } | null>(null);
  const [patientNursingTasks, setPatientNursingTasks] = useState<any[]>([]);
  const [pharmaMedsList, setPharmaMedsList] = useState<any[]>([]);
  const [selectedLabActId, setSelectedLabActId] = useState('');
  const [customLabName, setCustomLabName] = useState('');
  const [labPriority, setLabPriority] = useState<'normal' | 'urgent'>('normal');
  const [isSendingLab, setIsSendingLab] = useState(false);

  const [selectedMedId, setSelectedMedId] = useState('');
  const [customMedName, setCustomMedName] = useState('');
  const [medDosage, setMedDosage] = useState('1 cp matin et soir');
  const [medQty, setMedQty] = useState('1');
  const [isSendingMed, setIsSendingMed] = useState(false);
  const [editingNursingTask, setEditingNursingTask] = useState<any | null>(null);
  const [cancellingNursingTaskId, setCancellingNursingTaskId] = useState<string | null>(null);

  // Inter-service atomic transfer menu & confirmation modal
  const [showTransferMenu, setShowTransferMenu] = useState(false);
  const [pendingTransferTarget, setPendingTransferTarget] = useState<{
    stage: PatientLocationStage;
    label: string;
  } | null>(null);
  const [isExecutingTransfer, setIsExecutingTransfer] = useState(false);

  const isStrictlyNursingCareAct = React.useCallback((a: any): boolean => {
    const cat = String(a.category || a.categorie || '').toLowerCase();
    const type = String(a.type || '').toLowerCase();
    const srv = String(a.servicePrincipal || a.serviceId || '').toLowerCase();
    const name = String(a.name || a.nom || '').toLowerCase();
    // Explicitly exclude all pharmacy medications & consumables
    if (
      /medicament|médicament|pharmacie|comprim[eé]|g[eé]lule|sirop|bo[iî]te|plaquette|ampoule|pommade|flacon/.test(
        `${cat} ${type} ${srv}`
      ) ||
      a.isMedication === true ||
      cat === 'medicament' ||
      cat === 'médicament' ||
      cat === 'pharmacie'
    ) {
      return false;
    }
    return (
      cat === 'soin' ||
      cat === 'soins' ||
      srv === 'soins_infirmiers' ||
      srv === 'srv-infirmier' ||
      /soin|pansement|injection|perfusion|suture|sondage|n[eé]bulisation|lavage|ablation/.test(
        `${cat} ${type} ${name}`
      )
    );
  }, []);

  useEffect(() => {
    // 1. Offline-first hydration from Dexie IndexedDB so searchable catalog works offline
    offlineDb.referentiels
      .where('hospital_id')
      .equals(activeTenantId)
      .toArray()
      .then((rows) => {
        const acts = rows
          .filter((r) => r.source_collection === 'medical_acts')
          .map((r) => ({ id: r.id, ...r.data }));
        if (acts.length > 0) {
          setCareActsList((prev) => (prev.length > 0 ? prev : acts.filter(isStrictlyNursingCareAct)));
          setLabActsList((prev) =>
            prev.length > 0
              ? prev
              : acts.filter(
                  (a: any) =>
                    a.type === 'examen' ||
                    a.servicePrincipal === 'laboratoire' ||
                    /labo|analyse/i.test(a.category || a.categorie || '')
                )
          );
        }
      })
      .catch(() => {});

    const unsubActs = onSnapshot(collection(db, 'medical_acts'), (snap) => {
      const allActs = snap.docs
        .map((d) => ({ id: d.id, ...d.data() }))
        .filter((a: any) => belongsToTenant(a, activeTenantId));
      setLabActsList(
        allActs.filter(
          (a: any) =>
            a.type === 'examen' ||
            a.servicePrincipal === 'laboratoire' ||
            /labo|analyse/i.test(a.category || a.categorie || '')
        )
      );
      setCareActsList(allActs.filter(isStrictlyNursingCareAct));
    });
    const unsubMeds = onSnapshot(collection(db, 'pharmacy_inventory'), (snap) => {
      const list = snap.docs
        .map((d) => ({ id: d.id, ...d.data() }))
        .filter((m: any) => belongsToTenant(m, activeTenantId));
      setPharmaMedsList(list);
    });
    return () => {
      unsubActs();
      unsubMeds();
    };
  }, [activeTenantId, isStrictlyNursingCareAct]);

  // Resolve active Partenaire convention for this hospitalized patient / visite_id
  useEffect(() => {
    let active = true;
    const pid = bed.patientId || inpatientRecord?.patientId;
    const vid = (inpatientRecord as any)?.visite_id || (bed as any)?.visite_id;
    if (!pid && !vid) return;

    (async () => {
      try {
        let partnerId = '';
        if (vid) {
          const vSnap = await getDoc(doc(db, 'visites', vid)).catch(() => null);
          if (vSnap?.exists()) {
            partnerId = String((vSnap.data() as any)?.partenaire_id || '');
          }
        }
        if (!partnerId && pid) {
          const pSnap = await getDoc(doc(db, 'patients', pid)).catch(() => null);
          if (pSnap?.exists()) {
            partnerId = String((pSnap.data() as any)?.partenaire_id || '');
          }
        }
        if (!partnerId) {
          if (active) setActivePartnerContext(null);
          return;
        }
        const { partners, rules } = await fetchActivePartnersAndRules(activeTenantId);
        const found = partners.find((p) => p.id === partnerId);
        if (active && found) {
          setActivePartnerContext({ partner: found, rules });
        }
      } catch {
        // Offline or no partner
      }
    })();
    return () => {
      active = false;
    };
  }, [activeTenantId, bed.patientId, (bed as any)?.visite_id, inpatientRecord?.patientId, (inpatientRecord as any)?.visite_id]);

  const filteredCareActs = React.useMemo(() => {
    const q = careSearchQuery.trim().toLowerCase();
    if (!q) return careActsList;
    return careActsList.filter((act) => {
      const name = String(act.name || act.nom || '').toLowerCase();
      const code = String(act.codeInterne || act.code || act.id || '').toLowerCase();
      return name.includes(q) || code.includes(q);
    });
  }, [careActsList, careSearchQuery]);

  // Real-time chronological nursing tasks for this patient
  useEffect(() => {
    if (!bed.patientId) {
      setPatientNursingTasks([]);
      return;
    }
    const q = query(collection(db, 'nursing_acts'), where('patientId', '==', bed.patientId));
    const unsub = onSnapshot(q, (snap) => {
      const tasks = snap.docs
        .map(d => ({ id: d.id, ...d.data() }))
        .filter((t: any) => belongsToTenant(t, activeTenantId))
        .sort((a: any, b: any) => {
          const tA = String(a.scheduledAt || `${a.scheduledDate || '9999-99-99'}T${a.scheduledTime || '23:59'}` || a.createdAt || '');
          const tB = String(b.scheduledAt || `${b.scheduledDate || '9999-99-99'}T${b.scheduledTime || '23:59'}` || b.createdAt || '');
          return tA.localeCompare(tB);
        });
      setPatientNursingTasks(tasks);
    });
    return () => unsub();
  }, [bed.patientId, activeTenantId]);

  // Forms state
  const [showVitalForm, setShowVitalForm] = useState(false);
  const [vitalForm, setVitalForm] = useState({
    bpSys: 120,
    bpDia: 80,
    pulse: 75,
    temp: 37.0,
    respRate: 18,
    spo2: 98,
    glycemia: 1.0,
    weight: 70,
    notes: ''
  });
  const [isSavingVital, setIsSavingVital] = useState(false);

  const [showCareForm, setShowCareForm] = useState(false);
  const [careForm, setCareForm] = useState({
    actId: '',
    type: 'Injection',
    description: '',
    frequency: 'Q6H' as CareFrequencyCode,
    durationDays: 1,
    startMode: 'NOW' as 'NOW' | 'PLUS_1H' | 'PLUS_24H' | 'CUSTOM',
    customStartDateTime: '',
    observation: '',
    status: 'Prévu' as 'Réalisé' | 'Prévu'
  });
  const [careStartError, setCareStartError] = useState<string | null>(null);
  const [isSavingCare, setIsSavingCare] = useState(false);

  const toLocalDateTimeInputValue = (d: Date) => {
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  };

  const resolveCareStartDate = (
    mode: 'NOW' | 'PLUS_1H' | 'PLUS_24H' | 'CUSTOM',
    customValue: string
  ): { date: Date | null; error: string | null } => {
    const nowMs = Date.now();
    if (mode === 'NOW') return { date: new Date(nowMs), error: null };
    if (mode === 'PLUS_1H') return { date: new Date(nowMs + 60 * 60 * 1000), error: null };
    if (mode === 'PLUS_24H') return { date: new Date(nowMs + 24 * 60 * 60 * 1000), error: null };
    if (!customValue) {
      return { date: null, error: 'Veuillez choisir une date et une heure de début.' };
    }
    const parsed = new Date(customValue);
    if (isNaN(parsed.getTime())) {
      return { date: null, error: 'Date/heure personnalisée invalide.' };
    }
    if (parsed.getTime() < nowMs - 30_000) {
      return { date: null, error: 'Impossible de programmer un début dans le passé. Choisissez une date/heure future.' };
    }
    return { date: parsed, error: null };
  };

  const [showObservationForm, setShowObservationForm] = useState(false);
  const [obsForm, setObsForm] = useState({
    title: 'Visite quotidienne',
    content: ''
  });
  const [showVoiceRecorder, setShowVoiceRecorder] = useState(false);
  const [recordedVoiceNote, setRecordedVoiceNote] = useState<{
    audioUrl: string;
    durationSec: number;
    transcript: string;
  } | null>(null);
  const [isSavingObs, setIsSavingObs] = useState(false);

  // Full formatted admission date & time (DD/MM/YYYY à HH:mm) resolved from bed or inpatient record
  const resolvedAdmissionDisplay = React.useMemo(() => {
    const rawIso =
      (bed as any)?.admittedAt ||
      (inpatientRecord as any)?.admittedAt ||
      (inpatientRecord as any)?.date_admission ||
      (inpatientRecord as any)?.createdAt ||
      (bed as any)?.lastUpdated ||
      '';
    const rawDate = String(bed.admissionDate || inpatientRecord?.admissionDate || '').trim();
    const rawTime = String(bed.admissionTime || inpatientRecord?.admissionTime || '').trim();

    const formatFull = (d: Date) => {
      const dd = String(d.getDate()).padStart(2, '0');
      const mm = String(d.getMonth() + 1).padStart(2, '0');
      const yyyy = d.getFullYear();
      const hh = String(d.getHours()).padStart(2, '0');
      const min = String(d.getMinutes()).padStart(2, '0');
      return `${dd}/${mm}/${yyyy} à ${hh}:${min}`;
    };

    // 1. Prefer full ISO / Firestore Timestamp if valid
    if (rawIso) {
      const parsed =
        typeof rawIso === 'object' && typeof rawIso?.toDate === 'function'
          ? rawIso.toDate()
          : new Date(rawIso);
      if (!isNaN(parsed.getTime())) {
        return formatFull(parsed);
      }
    }

    // 2. Parse explicit admissionDate (+ optional admissionTime)
    if (rawDate) {
      if (/^\d{4}-\d{2}-\d{2}/.test(rawDate)) {
        const [y, m, d] = rawDate.slice(0, 10).split('-');
        const datePart = `${d}/${m}/${y}`;
        return rawTime ? `${datePart} à ${rawTime}` : datePart;
      }
      return rawTime ? `${rawDate} à ${rawTime}` : rawDate;
    }

    return 'Date non renseignée';
  }, [bed, inpatientRecord]);

  // Listen to the active inpatient record for this patient & bed
  useEffect(() => {
    if (!bed.patientId) {
      setIsLoading(false);
      return;
    }

    setIsLoading(true);
    const q = query(
      collection(db, 'inpatient_records'),
      where('patientId', '==', bed.patientId),
      where('status', '==', 'admitted')
    );

    const unsubscribe = onSnapshot(q, (snapshot) => {
      if (!snapshot.empty) {
        const docSnap = snapshot.docs[0];
        setInpatientRecord({ id: docSnap.id, ...docSnap.data() } as InpatientRecord);
      } else {
        // Fallback: create mock or empty record structure from bed info
        setInpatientRecord({
          id: `inp_${bed.id}`,
          patientId: bed.patientId!,
          patientName: bed.patientName || 'Patient',
          patientAge: bed.patientAge,
          patientGender: bed.patientGender,
          patientDossier: bed.patientDossier,
          bedId: bed.id,
          bedName: bed.name,
          roomId: bed.roomId,
          roomName: room?.name,
          service: bed.service,
          admissionDate: bed.admissionDate || new Date().toISOString().split('T')[0],
          admissionTime: bed.admissionTime || '12:00',
          doctorName: bed.admissionDoctor || 'Médecin Référent',
          reason: bed.admissionReason || 'Hospitalisation',
          origin: bed.admissionOrigin,
          priority: bed.priority || 'Normal',
          status: 'admitted',
          vitals: [],
          cares: [],
          observations: []
        });
      }
      setIsLoading(false);
    }, (err) => {
      console.error("Error loading inpatient record:", err);
      setIsLoading(false);
    });

    return () => unsubscribe();
  }, [bed.patientId, bed.id]);

  // Handler: Add Vital Sign
  const handleSaveVital = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inpatientRecord) return;
    setIsSavingVital(true);

    try {
      const now = new Date();
      const newVital: InpatientVitalSign = {
        id: `vit_${Date.now()}`,
        timestamp: now.toISOString(),
        date: now.toISOString().split('T')[0],
        time: now.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }),
        bpSys: Number(vitalForm.bpSys) || undefined,
        bpDia: Number(vitalForm.bpDia) || undefined,
        heartRate: Number(vitalForm.pulse) || undefined,
        pulse: Number(vitalForm.pulse) || undefined,
        temp: Number(vitalForm.temp) || undefined,
        respRate: Number(vitalForm.respRate) || undefined,
        spo2: Number(vitalForm.spo2) || undefined,
        glycemia: Number(vitalForm.glycemia) || undefined,
        weight: Number(vitalForm.weight) || undefined,
        measuredBy: currentUser?.name || 'Personnel Soignant',
        measuredById: currentUser?.id || '',
        notes: vitalForm.notes.trim() || undefined
      };

      const updatedVitals = [newVital, ...(inpatientRecord.vitals || [])];
      const recRef = doc(db, 'inpatient_records', inpatientRecord.id);
      await updateDoc(recRef, sanitizeData({ vitals: updatedVitals }));

      setShowVitalForm(false);
      window.dispatchEvent(new CustomEvent('app-notification', {
        detail: { message: "Constantes enregistrées avec succès.", type: 'success' }
      }));
    } catch (e: any) {
      console.error("Error saving vitals:", e);
      alert("Erreur lors de l'enregistrement des constantes.");
    } finally {
      setIsSavingVital(false);
    }
  };

  // Handler: Add Chronological Care Schedule (Catalog-only Soins, no custom free-text)
  const handleSaveCare = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inpatientRecord || isSavingCare) return;
    const selectedAct = careActsList.find(a => a.id === careForm.actId);
    if (!selectedAct) {
      setCareStartError('Veuillez sélectionner un soin du référentiel hospitalier dans la liste.');
      return;
    }
    const actName = String(selectedAct.name || selectedAct.nom || 'Soin Infirmier');
    const descText = careForm.description.trim() || actName;

    const { date: startDate, error: startErr } = resolveCareStartDate(careForm.startMode, careForm.customStartDateTime);
    if (startErr || !startDate) {
      setCareStartError(startErr || 'Date de début invalide.');
      return;
    }
    setCareStartError(null);

    setIsSavingCare(true);
    try {
      const now = new Date();
      const unitPrice = Number(selectedAct.price ?? selectedAct.prixBase ?? 0);
      const slots = generateCareScheduleTasks(careForm.frequency, careForm.durationDays, startDate);
      const grossCareCost = unitPrice * slots.length;
      const partnerPricing = activePartnerContext
        ? computePartnerPricing({
            prixInitial: grossCareCost,
            partner: activePartnerContext.partner,
            rules: activePartnerContext.rules,
            moduleCode: 'SOINS_INFIRMIERS',
            acteId: selectedAct.id,
            acteLabel: selectedAct.name || selectedAct.nom,
          })
        : null;
      const netCareCost = partnerPricing ? partnerPricing.net_a_payer_patient : grossCareCost;
      const totalCareCost = netCareCost;
      const freqMeta = CARE_FREQUENCY_OPTIONS.find(f => f.code === careForm.frequency);

      const batch = writeBatch(db);
      const prRef = totalCareCost > 0 ? doc(collection(db, 'payment_requests')) : null;
      const prescriptionGroupId = prRef ? prRef.id : `grp_${Date.now()}`;
      const createdNursingPayloads: Array<{ id: string; data: any }> = [];

      // 1. Generate individual time-stamped nursing_acts tasks
      slots.forEach((slot) => {
        const nursingActRef = doc(collection(db, 'nursing_acts'));
        const nursingData = sanitizeData(stampTenantData({
          id: nursingActRef.id,
          patientId: bed.patientId || inpatientRecord.patientId,
          patientDme: bed.patientDossier || bed.patientId || '',
          patientName: bed.patientName || inpatientRecord.patientName || 'Patient Hospitalisé',
          actId: selectedAct.id,
          actCode: selectedAct.codeInterne || selectedAct.code || '',
          actName: `${actName}${careForm.description.trim() ? ` — ${careForm.description.trim()}` : ''}`,
          actType: `${actName}${careForm.description.trim() ? ` : ${careForm.description.trim()}` : ''}`,
          careName: descText,
          instructions: careForm.observation.trim() || `Administrer en ${locationBadge} (${freqMeta?.label || careForm.frequency})`,
          frequency: careForm.frequency,
          frequencyLabel: freqMeta?.label || careForm.frequency,
          durationDays: careForm.durationDays,
          scheduledDate: slot.scheduledDate,
          scheduledTime: slot.scheduledTime,
          scheduledAt: slot.scheduledAt,
          unitPrice,
          price: unitPrice,
          linkedConsumables: selectedAct.linkedConsumables || selectedAct.consommables || [],
          source: 'HOSPITALISATION',
          origin: 'HOSPITALISATION',
          hospitalisation_id: inpatientRecord.id,
          visite_id: (inpatientRecord as any).visite_id || (bed as any).visite_id || '',
          inpatientRecordId: inpatientRecord.id,
          locationBadge,
          roomName: room?.name || (bed as any).roomName || '',
          bedName: bed.name,
          bedId: bed.id,
          status: 'EN ATTENTE',
          priority: bed.priority === 'Critique' ? 'CRITICAL' : bed.priority === 'Urgent' ? 'HIGH' : 'NORMAL',
          paymentStatus: totalCareCost > 0 ? 'PENDING' : 'PAID',
          isPaid: totalCareCost <= 0,
          paymentRequestId: prRef ? prRef.id : '',
          prescriptionGroupId,
          billedAtPrescription: Boolean(prRef),
          prescribedBy: currentUser?.name || 'Médecin Hospitalisation',
          prescribedById: currentUser?.id || '',
          createdAt: now.toISOString()
        }, currentUser));
        createdNursingPayloads.push({ id: nursingActRef.id, data: nursingData });
        batch.set(nursingActRef, nursingData);
      });

      const prData = prRef && totalCareCost > 0
        ? sanitizeData(stampTenantData({
            id: prRef.id,
            patientId: bed.patientId || inpatientRecord.patientId,
            patientDme: bed.patientDossier || bed.patientId || '',
            patientName: bed.patientName || inpatientRecord.patientName || 'Patient Hospitalisé',
            requestingService: `Hospitalisation — ${room?.name || (bed as any).roomName || 'Chambre'} / ${bed.name}`,
            sourceModule: 'Inpatient',
            type: 'SOIN',
            visite_id: (inpatientRecord as any).visite_id || (bed as any).visite_id || '',
            hospitalisation_id: inpatientRecord.id,
            roomName: room?.name || (bed as any).roomName || '',
            bedName: bed.name,
            locationBadge,
            items: [{
              id: selectedAct.id,
              name: `${actName} (${slots.length}x)`,
              quantity: slots.length,
              unitPrice,
              totalPrice: totalCareCost,
              prix_unitaire_initial: unitPrice,
              taux_avantage_applique: partnerPricing?.taux_avantage_applique || 0,
              montant_avantage: partnerPricing?.montant_avantage || 0,
              net_a_payer_patient: totalCareCost,
            }],
            subtotal: grossCareCost,
            partenaire_id: activePartnerContext?.partner?.id || '',
            partenaire_nom: activePartnerContext?.partner?.nom || '',
            taux_avantage_applique: partnerPricing?.taux_avantage_applique || 0,
            montant_avantage: partnerPricing?.montant_avantage || 0,
            totalAmount: totalCareCost,
            amountPaid: 0,
            status: 'PENDING',
            createdAt: now.toISOString(),
            createdBy: currentUser?.name || 'Hospitalisation',
            createdById: currentUser?.id || ''
          }, currentUser))
        : null;

      if (prRef && prData) {
        batch.set(prRef, prData);
      }

      // 2. Append summary + careCharges to inpatient_records
      const newCare: InpatientCare = {
        id: `care_${Date.now()}`,
        type: actName,
        description: `${descText} (${freqMeta?.label || careForm.frequency} • ${slots.length} tâche(s) sur ${careForm.durationDays}j)`,
        timestamp: now.toISOString(),
        date: now.toISOString().split('T')[0],
        time: now.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }),
        professional: currentUser?.name || 'Médecin Hospitalisation',
        professionalId: currentUser?.id || '',
        status: 'Prévu',
        observation: careForm.observation.trim() || undefined
      };
      const updatedCares = [newCare, ...(inpatientRecord.cares || [])];
      const recRef = doc(db, 'inpatient_records', inpatientRecord.id);
      batch.update(recRef, sanitizeData({
        cares: updatedCares,
        careCharges: Number((inpatientRecord as any).careCharges || 0) + totalCareCost,
        lastUpdated: now.toISOString()
      }));

      try {
        await batch.commit();
      } catch (commitErr) {
        // Offline-First Fallback: queue all mutations in Dexie offline_outbox
        for (const n of createdNursingPayloads) {
          await enqueueOfflineMutation({
            hospital_id: activeTenantId,
            user_id: currentUser?.id || 'system',
            entity: 'soins_planning',
            collectionName: 'nursing_acts',
            docId: n.id,
            action: 'SET',
            payload: n.data,
          });
        }
        if (prRef && prData) {
          await enqueueOfflineMutation({
            hospital_id: activeTenantId,
            user_id: currentUser?.id || 'system',
            entity: 'factures',
            collectionName: 'payment_requests',
            docId: prRef.id,
            action: 'SET',
            payload: prData,
          });
        }
        console.warn('Queued inpatient care prescription to offline outbox:', commitErr);
      }

      setCareForm({
        actId: '',
        type: '',
        description: '',
        frequency: 'Q6H',
        durationDays: 1,
        startMode: 'NOW',
        customStartDateTime: '',
        observation: '',
        status: 'Prévu'
      });
      setCareSearchQuery('');
      setShowCareForm(false);

      window.dispatchEvent(new CustomEvent('app-notification', {
        detail: {
          message: `${slots.length} tâche(s) de soin planifiée(s) et ajoutée(s) à la Facture Générale d'Hospitalisation en Caisse.`,
          type: 'success'
        }
      }));
    } catch (e) {
      console.error("Error saving care:", e);
      alert("Erreur lors de la planification chronologique du soin.");
    } finally {
      setIsSavingCare(false);
    }
  };

  // Handler: Toggle Care Status
  const handleToggleCareStatus = async (careId: string, currentStatus: 'Réalisé' | 'Prévu' | 'Annulé') => {
    if (!inpatientRecord) return;
    const nextStatus = currentStatus === 'Prévu' ? 'Réalisé' : 'Prévu';
    const updatedCares = (inpatientRecord.cares || []).map(c => 
      c.id === careId ? { ...c, status: nextStatus } : c
    );

    try {
      const recRef = doc(db, 'inpatient_records', inpatientRecord.id);
      await updateDoc(recRef, sanitizeData({ cares: updatedCares }));
    } catch (e) {
      console.error("Error updating care status:", e);
    }
  };

  // Handler: Add Observation (Daily Note)
  const handleSaveObservation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inpatientRecord) return;
    if (!obsForm.content.trim() && !recordedVoiceNote) {
      alert("Veuillez saisir une note clinique ou enregistrer un message vocal.");
      return;
    }

    setIsSavingObs(true);
    try {
      const now = new Date();
      const newObs: InpatientObservation = {
        id: `obs_${Date.now()}`,
        timestamp: now.toISOString(),
        date: now.toISOString().split('T')[0],
        time: now.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }),
        author: currentUser?.name || 'Praticien Hospitalisation',
        authorId: currentUser?.id || '',
        authorRole: currentUser?.role || 'MEDECIN',
        title: obsForm.title.trim() || 'Observation du jour',
        content: obsForm.content.trim(),
        voiceNoteAudioUrl: recordedVoiceNote?.audioUrl,
        voiceNoteTranscript: recordedVoiceNote?.transcript,
        voiceNoteDurationSec: recordedVoiceNote?.durationSec
      };

      const updatedObs = [newObs, ...(inpatientRecord.observations || [])];
      const recRef = doc(db, 'inpatient_records', inpatientRecord.id);
      await updateDoc(recRef, sanitizeData({ observations: updatedObs }));

      setObsForm({ title: 'Visite quotidienne', content: '' });
      setRecordedVoiceNote(null);
      setShowVoiceRecorder(false);
      setShowObservationForm(false);

      window.dispatchEvent(new CustomEvent('app-notification', {
        detail: { message: "Observation clinique enregistrée.", type: 'success' }
      }));
    } catch (e) {
      console.error("Error saving observation:", e);
      alert("Erreur lors de l'enregistrement de l'observation.");
    } finally {
      setIsSavingObs(false);
    }
  };

  // Latest vitals for banner
  const latestVital = inpatientRecord?.vitals && inpatientRecord.vitals.length > 0
    ? inpatientRecord.vitals[0]
    : null;

  // Print stay report (isolated A4 print — zero sidebar bleed)
  const handlePrintStayReport = () => {
    printElementDirectly('inpatient-stay-print-area', {
      format: 'A4',
      title: `Sejour_Hospitalisation_${(bed.patientName || 'Patient').replace(/\s+/g, '_')}`,
    });
  };

  return (
    <div id="inpatient-stay-print-area" className="space-y-3 animate-in fade-in slide-in-from-bottom-2 duration-200">
      
      {/* Compact Single-Strip Patient Header */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-2xs px-3.5 py-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          {/* Patient identity + inline stay metadata */}
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              onClick={onBackToBeds}
              className="p-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl transition-colors cursor-pointer shrink-0"
              title="Retour aux lits"
            >
              <ArrowLeft size={16} />
            </button>
            <div className="w-9 h-9 bg-gradient-to-br from-blue-600 to-indigo-700 text-white rounded-xl flex items-center justify-center font-black text-sm shrink-0">
              {bed.patientName?.charAt(0) || 'P'}
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <h1 className="text-base sm:text-lg font-black text-slate-900 tracking-tight truncate">
                  {bed.patientName || 'Patient Hospitalisé'}
                </h1>
                <span className="px-2 py-0.5 bg-blue-100 text-blue-800 rounded-md text-[10px] font-black uppercase tracking-wider shrink-0">
                  Lit Occupé
                </span>
                {bed.priority && (
                  <span className={`px-2 py-0.5 rounded-md text-[10px] font-black uppercase tracking-wider shrink-0 ${
                    bed.priority === 'Critique' ? 'bg-rose-100 text-rose-700' :
                    bed.priority === 'Urgent' ? 'bg-amber-100 text-amber-700' :
                    'bg-slate-100 text-slate-700'
                  }`}>
                    {bed.priority}
                  </span>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] font-semibold text-slate-500 mt-0.5">
                <span className="font-mono text-slate-700 font-bold">#{bed.patientDossier || bed.patientId}</span>
                <span>{bed.patientAge ? `${bed.patientAge} ans` : 'Âge N/A'} • {bed.patientGender || 'M'}</span>
                <span className="text-blue-700 font-extrabold inline-flex items-center gap-1">
                  <BedDouble size={12} /> {bed.name} ({room?.name || 'Chambre'})
                </span>
                <span className="inline-flex items-center gap-1 text-slate-700">
                  <Calendar size={11} className="text-slate-400" /> {resolvedAdmissionDisplay}
                </span>
                <span className="inline-flex items-center gap-1 text-slate-600">
                  <Stethoscope size={11} className="text-slate-400" /> {bed.service || 'Médecine Générale'} ({bed.admissionDoctor || 'Dr Référent'})
                </span>
                {bed.admissionReason && (
                  <span className="italic text-slate-500 truncate max-w-[220px]" title={bed.admissionReason}>
                    Motif : {bed.admissionReason}
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* Compact Action Buttons */}
          <div className="flex items-center gap-2 shrink-0 ml-auto relative">
            <button
              onClick={handlePrintStayReport}
              className="flex items-center gap-1.5 px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl font-bold text-[11px] uppercase tracking-wider transition-colors cursor-pointer"
            >
              <Printer size={13} />
              <span>Imprimer</span>
            </button>

            <div className="relative">
              <button
                type="button"
                onClick={() => setShowTransferMenu((v) => !v)}
                className="flex items-center gap-1.5 px-3 py-1.5 bg-amber-50 hover:bg-amber-100 text-amber-700 rounded-xl font-black text-[11px] uppercase tracking-wider transition-all border border-amber-200 cursor-pointer"
                title="Réorienter / Transférer vers un autre service"
              >
                <ArrowRightLeft size={13} />
                <span>Transférer</span>
              </button>
              {showTransferMenu && (
                <div className="absolute right-0 mt-1.5 w-52 bg-white rounded-2xl border border-slate-200 shadow-xl py-1.5 z-40">
                  <p className="px-3 py-1 text-[10px] font-black uppercase tracking-wider text-slate-400">
                    Réorienter vers
                  </p>
                  {[
                    { stage: 'URGENCES' as PatientLocationStage, label: 'Urgences' },
                    { stage: 'MATERNITE' as PatientLocationStage, label: 'Maternité' },
                    { stage: 'CONSULTATION' as PatientLocationStage, label: 'Consultation' },
                    { stage: 'SOINS' as PatientLocationStage, label: 'Soins Infirmiers' },
                  ].map((dest) => (
                    <button
                      key={dest.stage}
                      type="button"
                      onClick={() => {
                        setShowTransferMenu(false);
                        setPendingTransferTarget(dest);
                      }}
                      className="w-full text-left px-3 py-2 text-xs font-bold text-slate-700 hover:bg-amber-50 hover:text-amber-800 transition-colors cursor-pointer flex items-center justify-between"
                    >
                      <span>{dest.label}</span>
                      <ArrowRightLeft size={12} className="text-slate-400" />
                    </button>
                  ))}
                </div>
              )}
            </div>

            <button
              onClick={onOpenDischargeModal}
              className="flex items-center gap-1.5 px-3 py-1.5 bg-rose-50 hover:bg-rose-100 text-rose-600 rounded-xl font-black text-[11px] uppercase tracking-wider transition-all border border-rose-200 cursor-pointer"
            >
              <LogOut size={13} />
              <span>Libérer le Lit</span>
            </button>
          </div>
        </div>

        {/* Parent Navigation Tabs (Sleek Attached Underline Style — Distinct from Child Toolbars) */}
        <div className="flex items-center gap-1 border-t border-slate-100 mt-2.5 pt-1 -mb-2.5 overflow-x-auto no-scrollbar">
          {[
            { id: 'suivi' as const, label: 'Suivi (Timeline)', icon: Clock, activeCls: 'border-blue-600 text-blue-700 bg-blue-50/50' },
            { id: 'vitals' as const, label: `Paramètres (${inpatientRecord?.vitals?.length || 0})`, icon: Activity, activeCls: 'border-blue-600 text-blue-700 bg-blue-50/50' },
            { id: 'cares' as const, label: `Soins (${inpatientRecord?.cares?.length || 0})`, icon: Heart, activeCls: 'border-rose-600 text-rose-700 bg-rose-50/50' },
            { id: 'observations' as const, label: `Observations (${inpatientRecord?.observations?.length || 0})`, icon: FileText, activeCls: 'border-blue-600 text-blue-700 bg-blue-50/50' },
            { id: 'prescribe' as const, label: 'Prescrire', icon: Stethoscope, activeCls: 'border-indigo-600 text-indigo-700 bg-indigo-50/50' },
            { id: 'lab_results' as const, label: 'Résultats Labo & Soins', icon: Beaker, activeCls: 'border-purple-600 text-purple-700 bg-purple-50/50' },
            { id: 'history' as const, label: 'Historique', icon: Clock, activeCls: 'border-slate-700 text-slate-900 bg-slate-100/70' },
          ].map((tab) => {
            const Icon = tab.icon;
            const isActive = activeSection === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveSection(tab.id)}
                className={`flex items-center gap-1.5 px-3 py-2 text-[11px] font-black uppercase tracking-wider border-b-2 rounded-t-lg transition-all cursor-pointer shrink-0 ${
                  isActive
                    ? tab.activeCls
                    : 'border-transparent text-slate-500 hover:text-slate-800 hover:bg-slate-50'
                }`}
              >
                <Icon size={13} />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* SECTION 0: FICHE DE SUIVI UNIFIÉE (TIMELINE CROSS-MODULE) */}
      {activeSection === 'suivi' && (
        <div className="space-y-3">
          <InpatientTrackingDashboard
            hidePatientHeader
            stay={{
              id: inpatientRecord?.id || bed.admissionId || bed.id,
              hospitalisation_id: inpatientRecord?.id || bed.admissionId || '',
              visite_id: (inpatientRecord as any)?.visite_id || (bed as any).visite_id || '',
              patientId: bed.patientId || inpatientRecord?.patientId || '',
              patientName: bed.patientName || inpatientRecord?.patientName || 'Patient Hospitalisé',
              roomName: room?.name || (bed as any).roomName || 'Chambre',
              bedName: bed.name,
              admissionDate: inpatientRecord?.admissionDate || bed.admissionDate,
              doctorName: inpatientRecord?.doctorName || (bed as any).doctorName || 'Médecin traitant',
              reason: inpatientRecord?.admissionReason || (bed as any).reason || '',
              status: inpatientRecord?.status || 'ADMITTED',
              vitals: inpatientRecord?.vitals || [],
              cares: inpatientRecord?.cares || [],
              observations: inpatientRecord?.observations || [],
            }}
            currentUser={currentUser}
            onAddVitalClick={() => { setActiveSection('vitals'); setShowVitalForm(true); }}
            onAddCareClick={() => { setActiveSection('cares'); setShowCareForm(true); }}
            onAddNoteClick={() => setActiveSection('observations')}
            onPrescribeLabClick={() => setActiveSection('prescribe')}
            onPrescribeMedClick={() => setActiveSection('prescribe')}
          />
          <ExecutedSoinsSummaryPanel
            patientIds={[bed.patientId, bed.patientDossier, inpatientRecord?.patientId].filter(Boolean) as string[]}
            visiteId={(inpatientRecord as any)?.visite_id || (bed as any).visite_id}
            user={currentUser}
          />
        </div>
      )}

      {/* LIVE LAB RESULTS & EXECUTED SOINS FEEDBACK SECTION */}
      {activeSection === 'lab_results' && (
        <div className="space-y-5 animate-in fade-in duration-200">
          <LiveLabResultsPanel
            patientIds={[bed.patientId, bed.patientDossier, inpatientRecord?.patientId].filter(Boolean) as string[]}
            visiteId={(inpatientRecord as any)?.visite_id || (bed as any).visite_id}
            user={currentUser}
          />
          <ExecutedSoinsSummaryPanel
            patientIds={[bed.patientId, bed.patientDossier, inpatientRecord?.patientId].filter(Boolean) as string[]}
            visiteId={(inpatientRecord as any)?.visite_id || (bed as any).visite_id}
            user={currentUser}
          />
        </div>
      )}

      {/* SECTION 1: PARAMÈTRES / CONSTANTES */}
      {activeSection === 'vitals' && (
        <div className="space-y-6">
          
          {/* Quick Vital Status Cards (Latest values) */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
            <div className="p-4 bg-white rounded-2xl border border-slate-200 shadow-xs">
              <span className="text-[10px] font-black uppercase tracking-widest text-slate-400 block mb-1">Tension</span>
              <p className="text-xl font-black text-slate-900">
                {latestVital?.bpSys ? `${latestVital.bpSys}/${latestVital.bpDia || 80}` : '--/--'}
                <span className="text-[10px] text-slate-400 font-normal ml-1">mmHg</span>
              </p>
            </div>

            <div className="p-4 bg-white rounded-2xl border border-slate-200 shadow-xs">
              <span className="text-[10px] font-black uppercase tracking-widest text-slate-400 block mb-1">Pouls</span>
              <p className="text-xl font-black text-slate-900">
                {latestVital?.pulse || latestVital?.heartRate || '--'}
                <span className="text-[10px] text-slate-400 font-normal ml-1">bpm</span>
              </p>
            </div>

            <div className="p-4 bg-white rounded-2xl border border-slate-200 shadow-xs">
              <span className="text-[10px] font-black uppercase tracking-widest text-slate-400 block mb-1">Température</span>
              <p className="text-xl font-black text-slate-900">
                {latestVital?.temp ? `${latestVital.temp}°` : '--°'}
                <span className="text-[10px] text-slate-400 font-normal ml-1">C</span>
              </p>
            </div>

            <div className="p-4 bg-white rounded-2xl border border-slate-200 shadow-xs">
              <span className="text-[10px] font-black uppercase tracking-widest text-slate-400 block mb-1">SpO2</span>
              <p className="text-xl font-black text-slate-900">
                {latestVital?.spo2 ? `${latestVital.spo2}%` : '--%'}
              </p>
            </div>

            <div className="p-4 bg-white rounded-2xl border border-slate-200 shadow-xs">
              <span className="text-[10px] font-black uppercase tracking-widest text-slate-400 block mb-1">Fréq. Resp.</span>
              <p className="text-xl font-black text-slate-900">
                {latestVital?.respRate || '--'}
                <span className="text-[10px] text-slate-400 font-normal ml-1">cpm</span>
              </p>
            </div>

            <div className="p-4 bg-white rounded-2xl border border-slate-200 shadow-xs">
              <span className="text-[10px] font-black uppercase tracking-widest text-slate-400 block mb-1">Glycémie</span>
              <p className="text-xl font-black text-slate-900">
                {latestVital?.glycemia ? `${latestVital.glycemia}` : '--'}
                <span className="text-[10px] text-slate-400 font-normal ml-1">g/L</span>
              </p>
            </div>
          </div>

          {/* Action Header */}
          <div className="flex items-center justify-between">
            <h3 className="text-base font-black text-slate-900 tracking-tight flex items-center gap-2">
              <Activity size={18} className="text-blue-600" />
              Historique des Constantes & Paramètres
            </h3>
            <button
              onClick={() => setShowVitalForm(!showVitalForm)}
              className="flex items-center gap-2 px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs uppercase tracking-wider rounded-xl transition-all shadow-xs cursor-pointer"
            >
              <Plus size={16} />
              <span>{showVitalForm ? 'Fermer le formulaire' : 'Enregistrer Constantes'}</span>
            </button>
          </div>

          {/* Vital Form Modal / Drawer */}
          {showVitalForm && (
            <form onSubmit={handleSaveVital} className="bg-blue-50/50 border border-blue-200 rounded-3xl p-6 sm:p-8 space-y-6 animate-in slide-in-from-top-2">
              <h4 className="text-sm font-black text-slate-900 uppercase tracking-wider">
                Nouvelle Prise de Constantes
              </h4>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                <div>
                  <label className="text-[10px] font-black text-slate-500 uppercase tracking-widest block mb-1">
                    Tension Systolique (mmHg)
                  </label>
                  <input
                    type="number"
                    value={vitalForm.bpSys}
                    onChange={(e) => setVitalForm({ ...vitalForm, bpSys: Number(e.target.value) })}
                    className="w-full px-4 py-2.5 bg-white border border-slate-200 rounded-xl font-bold text-slate-900"
                    placeholder="120"
                  />
                </div>

                <div>
                  <label className="text-[10px] font-black text-slate-500 uppercase tracking-widest block mb-1">
                    Tension Diastolique (mmHg)
                  </label>
                  <input
                    type="number"
                    value={vitalForm.bpDia}
                    onChange={(e) => setVitalForm({ ...vitalForm, bpDia: Number(e.target.value) })}
                    className="w-full px-4 py-2.5 bg-white border border-slate-200 rounded-xl font-bold text-slate-900"
                    placeholder="80"
                  />
                </div>

                <div>
                  <label className="text-[10px] font-black text-slate-500 uppercase tracking-widest block mb-1">
                    Pouls (bpm)
                  </label>
                  <input
                    type="number"
                    value={vitalForm.pulse}
                    onChange={(e) => setVitalForm({ ...vitalForm, pulse: Number(e.target.value) })}
                    className="w-full px-4 py-2.5 bg-white border border-slate-200 rounded-xl font-bold text-slate-900"
                    placeholder="75"
                  />
                </div>

                <div>
                  <label className="text-[10px] font-black text-slate-500 uppercase tracking-widest block mb-1">
                    Température (°C)
                  </label>
                  <input
                    type="number"
                    step="0.1"
                    value={vitalForm.temp}
                    onChange={(e) => setVitalForm({ ...vitalForm, temp: Number(e.target.value) })}
                    className="w-full px-4 py-2.5 bg-white border border-slate-200 rounded-xl font-bold text-slate-900"
                    placeholder="37.0"
                  />
                </div>

                <div>
                  <label className="text-[10px] font-black text-slate-500 uppercase tracking-widest block mb-1">
                    Saturation SpO2 (%)
                  </label>
                  <input
                    type="number"
                    value={vitalForm.spo2}
                    onChange={(e) => setVitalForm({ ...vitalForm, spo2: Number(e.target.value) })}
                    className="w-full px-4 py-2.5 bg-white border border-slate-200 rounded-xl font-bold text-slate-900"
                    placeholder="98"
                  />
                </div>

                <div>
                  <label className="text-[10px] font-black text-slate-500 uppercase tracking-widest block mb-1">
                    Fréquence Respiratoire (cpm)
                  </label>
                  <input
                    type="number"
                    value={vitalForm.respRate}
                    onChange={(e) => setVitalForm({ ...vitalForm, respRate: Number(e.target.value) })}
                    className="w-full px-4 py-2.5 bg-white border border-slate-200 rounded-xl font-bold text-slate-900"
                    placeholder="18"
                  />
                </div>

                <div>
                  <label className="text-[10px] font-black text-slate-500 uppercase tracking-widest block mb-1">
                    Glycémie (g/L)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    value={vitalForm.glycemia}
                    onChange={(e) => setVitalForm({ ...vitalForm, glycemia: Number(e.target.value) })}
                    className="w-full px-4 py-2.5 bg-white border border-slate-200 rounded-xl font-bold text-slate-900"
                    placeholder="1.0"
                  />
                </div>

                <div>
                  <label className="text-[10px] font-black text-slate-500 uppercase tracking-widest block mb-1">
                    Poids (kg)
                  </label>
                  <input
                    type="number"
                    step="0.5"
                    value={vitalForm.weight}
                    onChange={(e) => setVitalForm({ ...vitalForm, weight: Number(e.target.value) })}
                    className="w-full px-4 py-2.5 bg-white border border-slate-200 rounded-xl font-bold text-slate-900"
                    placeholder="70"
                  />
                </div>
              </div>

              <div>
                <label className="text-[10px] font-black text-slate-500 uppercase tracking-widest block mb-1">
                  Notes / Observations cliniques
                </label>
                <input
                  type="text"
                  value={vitalForm.notes}
                  onChange={(e) => setVitalForm({ ...vitalForm, notes: e.target.value })}
                  placeholder="Patient calme, apyrétique, tolère bien la perfusion..."
                  className="w-full px-4 py-2.5 bg-white border border-slate-200 rounded-xl font-bold text-slate-900 text-sm"
                />
              </div>

              <div className="flex items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setShowVitalForm(false)}
                  className="px-5 py-2.5 border border-slate-200 text-slate-600 rounded-xl font-bold text-xs cursor-pointer"
                >
                  Annuler
                </button>
                <button
                  type="submit"
                  disabled={isSavingVital}
                  className="px-6 py-2.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl font-black text-xs uppercase tracking-wider flex items-center gap-2 cursor-pointer shadow-xs"
                >
                  {isSavingVital ? "Enregistrement..." : "Enregistrer les paramètres"}
                </button>
              </div>
            </form>
          )}

          {/* Vitals History Table */}
          <div className="bg-white rounded-3xl border border-slate-200 shadow-sm overflow-hidden">
            {(!inpatientRecord?.vitals || inpatientRecord.vitals.length === 0) ? (
              <div className="py-16 text-center text-slate-400">
                <Activity size={40} className="mx-auto text-slate-300 mb-3" />
                <p className="font-bold text-slate-600">Aucune constante enregistrée pour ce séjour</p>
                <p className="text-xs text-slate-400 mt-1">Utilisez le bouton ci-dessus pour ajouter une prise de paramètres.</p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50/70 border-b border-slate-100 text-[10px] font-black text-slate-400 uppercase tracking-widest">
                    <tr>
                      <th className="py-4 px-6">Date & Heure</th>
                      <th className="py-4 px-6">Tension (TA)</th>
                      <th className="py-4 px-6">Pouls</th>
                      <th className="py-4 px-6">Température</th>
                      <th className="py-4 px-6">SpO2</th>
                      <th className="py-4 px-6">Fréq. Resp.</th>
                      <th className="py-4 px-6">Glycémie</th>
                      <th className="py-4 px-6">Pris par</th>
                      <th className="py-4 px-6">Notes</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 font-bold">
                    {inpatientRecord.vitals.map(v => (
                      <tr key={v.id} className="hover:bg-slate-50/60 transition-colors">
                        <td className="py-4 px-6 font-mono text-slate-700">
                          {v.date} <span className="text-slate-400">{v.time}</span>
                        </td>
                        <td className="py-4 px-6 text-slate-900 font-black">
                          {v.bpSys ? `${v.bpSys}/${v.bpDia || 80}` : '--'}
                        </td>
                        <td className="py-4 px-6 text-slate-800">{v.pulse || v.heartRate || '--'} bpm</td>
                        <td className="py-4 px-6 text-slate-800">{v.temp ? `${v.temp} °C` : '--'}</td>
                        <td className="py-4 px-6">
                          <span className={`px-2 py-0.5 rounded-lg text-[10px] font-black ${
                            (v.spo2 || 100) < 95 ? 'bg-amber-100 text-amber-700' : 'bg-emerald-100 text-emerald-700'
                          }`}>
                            {v.spo2 ? `${v.spo2}%` : '--'}
                          </span>
                        </td>
                        <td className="py-4 px-6 text-slate-800">{v.respRate ? `${v.respRate}/min` : '--'}</td>
                        <td className="py-4 px-6 text-slate-800">{v.glycemia ? `${v.glycemia} g/L` : '--'}</td>
                        <td className="py-4 px-6 text-slate-600">{v.measuredBy}</td>
                        <td className="py-4 px-6 text-slate-500 italic max-w-xs truncate">{v.notes || '-'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* SECTION 2: SOINS */}
      {activeSection === 'cares' && (
        <div className="space-y-6">
          <div className="flex items-center justify-between">
            <h3 className="text-base font-black text-slate-900 tracking-tight flex items-center gap-2">
              <Heart size={18} className="text-rose-600" />
              Soins & Actes Administrés
            </h3>
            <button
              onClick={() => setShowCareForm(!showCareForm)}
              className="flex items-center gap-2 px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs uppercase tracking-wider rounded-xl transition-all shadow-xs cursor-pointer"
            >
              <Plus size={16} />
              <span>{showCareForm ? 'Fermer le formulaire' : 'Ajouter un Soin'}</span>
            </button>
          </div>

          {/* New Chronological Care Form */}
          {showCareForm && (
            <form onSubmit={handleSaveCare} className="bg-slate-50 border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-4 animate-in slide-in-from-top-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h4 className="text-sm font-black text-slate-900 uppercase tracking-wider">
                    Prescrire un Soin Infirmier (Référentiel Officiel)
                  </h4>
                  <p className="text-[11px] text-slate-500 font-medium">
                    Sélectionnez un soin infirmier du catalogue (les médicaments se prescrivent dans l&apos;onglet Prescrire).
                  </p>
                </div>
                {(() => {
                  const act = careActsList.find(a => a.id === careForm.actId);
                  const p = Number(act?.price ?? act?.prixBase ?? 0);
                  const count = generateCareScheduleTasks(careForm.frequency, careForm.durationDays).length;
                  const gross = p * count;
                  const partnerPricing =
                    act && activePartnerContext
                      ? computePartnerPricing({
                          prixInitial: gross,
                          partner: activePartnerContext.partner,
                          rules: activePartnerContext.rules,
                          moduleCode: 'SOINS_INFIRMIERS',
                          acteId: act.id,
                          acteLabel: act.name || act.nom,
                        })
                      : null;
                  const net = partnerPricing ? partnerPricing.net_a_payer_patient : gross;
                  return (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="px-2.5 py-1 bg-indigo-100 text-indigo-800 rounded-xl text-[11px] font-black">
                        {count} étape{count > 1 ? 's' : ''}
                        {gross > 0 ? ` • ${net.toLocaleString('fr-FR')} FCFA` : ''}
                      </span>
                      {partnerPricing && partnerPricing.taux_avantage_applique > 0 && (
                        <span className="px-2 py-1 bg-emerald-100 text-emerald-800 rounded-xl text-[10.5px] font-black">
                          {activePartnerContext?.partner?.nom} (-{partnerPricing.taux_avantage_applique}%)
                        </span>
                      )}
                    </div>
                  );
                })()}
              </div>

              {/* Real-Time Searchable Catalog-Only Soins Picker */}
              <div className="bg-white rounded-2xl border border-slate-200 p-3 space-y-2.5">
                <div className="relative">
                  <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    value={careSearchQuery}
                    onChange={(e) => setCareSearchQuery(e.target.value)}
                    placeholder="Rechercher un soin infirmier par nom ou code (ex: Injection, Pansement, Perfusion)..."
                    className="w-full pl-9 pr-8 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-900 outline-none focus:border-indigo-500 focus:bg-white"
                  />
                  {careSearchQuery && (
                    <button
                      type="button"
                      onClick={() => setCareSearchQuery('')}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                    >
                      <X size={13} />
                    </button>
                  )}
                </div>

                <div className="max-h-44 overflow-y-auto divide-y divide-slate-100 border border-slate-100 rounded-xl">
                  {filteredCareActs.length === 0 ? (
                    <div className="p-4 text-center text-xs font-bold text-slate-400">
                      Aucun soin infirmier correspondant dans le référentiel.
                    </div>
                  ) : (
                    filteredCareActs.map((act) => {
                      const price = Number(act.price ?? act.prixBase ?? 0);
                      const isSelected = careForm.actId === act.id;
                      return (
                        <button
                          key={act.id}
                          type="button"
                          onClick={() => {
                            setCareStartError(null);
                            setCareForm({
                              ...careForm,
                              actId: act.id,
                              type: act.name || act.nom || 'Soin',
                            });
                          }}
                          className={`w-full px-3 py-2 flex items-center justify-between gap-2 text-left transition-colors cursor-pointer ${
                            isSelected
                              ? 'bg-indigo-50 text-indigo-950'
                              : 'bg-white hover:bg-slate-50 text-slate-800'
                          }`}
                        >
                          <div className="min-w-0">
                            <span className="text-xs font-extrabold block truncate">
                              {act.name || act.nom}
                            </span>
                            {(act.codeInterne || act.code) && (
                              <span className="text-[10px] font-mono text-slate-400">
                                Code : {act.codeInterne || act.code}
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <span className="text-xs font-mono font-black text-indigo-700">
                              {price.toLocaleString('fr-FR')} FCFA
                            </span>
                            {isSelected && <CheckCircle2 size={14} className="text-indigo-600" />}
                          </div>
                        </button>
                      );
                    })
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-[10px] font-black text-slate-500 uppercase tracking-widest block mb-1">
                    Fréquence
                  </label>
                  <select
                    value={careForm.frequency}
                    onChange={(e) => {
                      const freq = e.target.value as CareFrequencyCode;
                      setCareForm({
                        ...careForm,
                        frequency: freq,
                        durationDays: freq === 'UNE_FOIS' ? 1 : careForm.durationDays
                      });
                    }}
                    className="w-full px-3.5 py-2 bg-white border border-slate-200 rounded-xl font-bold text-slate-900 text-xs"
                  >
                    {CARE_FREQUENCY_OPTIONS.map(opt => (
                      <option key={opt.code} value={opt.code}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="text-[10px] font-black text-slate-500 uppercase tracking-widest block mb-1">
                    Durée (jours)
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={30}
                    disabled={careForm.frequency === 'UNE_FOIS'}
                    value={careForm.frequency === 'UNE_FOIS' ? 1 : careForm.durationDays}
                    onChange={(e) => setCareForm({ ...careForm, durationDays: Math.max(1, Number(e.target.value) || 1) })}
                    className="w-full px-3.5 py-2 bg-white border border-slate-200 rounded-xl font-bold text-slate-900 text-xs disabled:opacity-50"
                  />
                </div>
              </div>

              {/* Début du soin (Prescriber Start-Time Selector) */}
              <div className="p-4 bg-white rounded-2xl border border-slate-200/90 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="text-[10px] font-black text-slate-600 uppercase tracking-widest flex items-center gap-1.5">
                    <Clock size={13} className="text-indigo-600" />
                    Début du soin (t0)
                  </label>
                  {(() => {
                    const resolved = resolveCareStartDate(careForm.startMode, careForm.customStartDateTime);
                    if (!resolved.date) return null;
                    const firstLabel = resolved.date.toLocaleString('fr-FR', {
                      day: '2-digit',
                      month: '2-digit',
                      hour: '2-digit',
                      minute: '2-digit',
                    });
                    return (
                      <span className="text-[10px] font-black text-indigo-700 bg-indigo-50 border border-indigo-200 px-2.5 py-0.5 rounded-lg">
                        1ère étape : {firstLabel}
                      </span>
                    );
                  })()}
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {[
                    { id: 'NOW' as const, label: 'Immédiat', sub: 'Maintenant' },
                    { id: 'PLUS_1H' as const, label: 'Dans 1 heure', sub: 'NOW() + 1h' },
                    { id: 'PLUS_24H' as const, label: 'Demain', sub: 'NOW() + 24h' },
                    { id: 'CUSTOM' as const, label: 'Personnalisé', sub: 'Date & Heure' },
                  ].map((opt) => {
                    const active = careForm.startMode === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => {
                          setCareStartError(null);
                          setCareForm(prev => ({
                            ...prev,
                            startMode: opt.id,
                            customStartDateTime:
                              opt.id === 'CUSTOM' && !prev.customStartDateTime
                                ? toLocalDateTimeInputValue(new Date(Date.now() + 30 * 60 * 1000))
                                : prev.customStartDateTime,
                          }));
                        }}
                        className={`px-3 py-2 rounded-xl border text-left transition-all cursor-pointer ${
                          active
                            ? 'bg-indigo-600 text-white border-indigo-600 shadow-xs'
                            : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                        }`}
                      >
                        <span className="block text-xs font-black leading-tight">{opt.label}</span>
                        <span className={`block text-[10px] font-semibold mt-0.5 ${active ? 'text-indigo-100' : 'text-slate-400'}`}>
                          {opt.sub}
                        </span>
                      </button>
                    );
                  })}
                </div>

                {careForm.startMode === 'CUSTOM' && (
                  <div className="pt-1">
                    <input
                      type="datetime-local"
                      min={toLocalDateTimeInputValue(new Date())}
                      value={careForm.customStartDateTime}
                      onChange={(e) => {
                        const val = e.target.value;
                        setCareForm(prev => ({ ...prev, customStartDateTime: val }));
                        const check = resolveCareStartDate('CUSTOM', val);
                        setCareStartError(check.error);
                      }}
                      className="w-full sm:w-72 px-3.5 py-2 bg-slate-50 border border-indigo-200 rounded-xl text-xs font-black text-slate-900 outline-none focus:ring-2 focus:ring-indigo-500"
                      required
                    />
                  </div>
                )}

                {careStartError && (
                  <p className="text-[11px] font-black text-rose-600 flex items-center gap-1.5">
                    <AlertCircle size={13} /> {careStartError}
                  </p>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="text-[10px] font-black text-slate-500 uppercase tracking-widest block mb-1">
                    Précision / Posologie {!careForm.actId && <span className="text-rose-500">*</span>}
                  </label>
                  <input
                    type="text"
                    required={!careForm.actId}
                    value={careForm.description}
                    onChange={(e) => setCareForm({ ...careForm, description: e.target.value })}
                    placeholder="Ex: Ceftriaxone 1g IVL, Pansement stérile..."
                    className="w-full px-4 py-2.5 bg-white border border-slate-200 rounded-xl font-bold text-slate-900 text-sm"
                  />
                </div>

                <div>
                  <label className="text-[10px] font-black text-slate-500 uppercase tracking-widest block mb-1">
                    Observation éventuelle
                  </label>
                  <input
                    type="text"
                    value={careForm.observation}
                    onChange={(e) => setCareForm({ ...careForm, observation: e.target.value })}
                    placeholder="Ex: Surveiller voie veineuse, débit 30 gttes/min..."
                    className="w-full px-4 py-2.5 bg-white border border-slate-200 rounded-xl font-bold text-slate-900 text-sm"
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setShowCareForm(false)}
                  className="px-5 py-2.5 border border-slate-200 text-slate-600 rounded-xl font-bold text-xs cursor-pointer"
                >
                  Annuler
                </button>
                <button
                  type="submit"
                  disabled={isSavingCare || !careForm.actId || Boolean(careStartError)}
                  className="px-6 py-2.5 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed text-white rounded-xl font-black text-xs uppercase tracking-wider flex items-center gap-2 cursor-pointer shadow-xs"
                >
                  {isSavingCare ? (
                    <>
                      <Loader2 size={14} className="animate-spin" />
                      <span>Planification...</span>
                    </>
                  ) : (
                    <span>Prescrire le soin</span>
                  )}
                </button>
              </div>
            </form>
          )}

          {/* Cares List */}
          <div className="bg-white rounded-3xl border border-slate-200 shadow-sm overflow-hidden">
            {(!inpatientRecord?.cares || inpatientRecord.cares.length === 0) ? (
              <div className="py-16 text-center text-slate-400">
                <Heart size={40} className="mx-auto text-slate-300 mb-3" />
                <p className="font-bold text-slate-600">Aucun soin administré enregistré</p>
                <p className="text-xs text-slate-400 mt-1">Cliquez sur « Ajouter un Soin » pour consigner une administration.</p>
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {inpatientRecord.cares.map(care => (
                  <div key={care.id} className="p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4 hover:bg-slate-50/60 transition-colors">
                    <div className="flex items-start gap-4">
                      <div className={`w-10 h-10 rounded-2xl flex items-center justify-center shrink-0 ${
                        care.status === 'Réalisé' 
                          ? 'bg-emerald-100 text-emerald-700' 
                          : 'bg-blue-100 text-blue-700'
                      }`}>
                        {care.status === 'Réalisé' ? <CheckCircle2 size={20} /> : <Clock size={20} />}
                      </div>
                      <div>
                        <div className="flex items-center gap-2.5 flex-wrap">
                          <span className="px-2 py-0.5 bg-slate-100 text-slate-700 text-[10px] font-black uppercase rounded-lg">
                            {care.type}
                          </span>
                          <h4 className="font-black text-slate-900 text-sm">{care.description}</h4>
                        </div>
                        {care.observation && (
                          <p className="text-xs text-slate-500 italic mt-1">{care.observation}</p>
                        )}
                        <p className="text-[11px] text-slate-400 font-bold mt-1 flex items-center gap-2">
                          <span>{care.date} à {care.time}</span>
                          <span>•</span>
                          <span>Par: {care.professional}</span>
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-3 self-end sm:self-center">
                      <button
                        onClick={() => handleToggleCareStatus(care.id, care.status)}
                        className={`px-3.5 py-1.5 rounded-xl text-xs font-black uppercase tracking-wider transition-all cursor-pointer ${
                          care.status === 'Réalisé'
                            ? 'bg-emerald-100 text-emerald-800 hover:bg-emerald-200'
                            : 'bg-blue-100 text-blue-800 hover:bg-blue-200'
                        }`}
                      >
                        {care.status}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Live Synchronized Chronological Nursing Tasks */}
          {patientNursingTasks.length > 0 && (
            <div className="bg-white rounded-3xl border border-indigo-200 overflow-hidden shadow-xs">
              <div className="px-6 py-4 bg-indigo-50/70 border-b border-indigo-100 flex items-center justify-between">
                <h4 className="text-xs font-black text-indigo-900 uppercase tracking-wider flex items-center gap-2">
                  <Clock size={15} className="text-indigo-600" />
                  <span>Planning Chronologique Infirmier ({patientNursingTasks.length})</span>
                </h4>
                <span className="text-[11px] font-bold text-indigo-600">
                  {patientNursingTasks.filter(t => t.status === 'FAIT' || t.status === 'REALISE').length} / {patientNursingTasks.length} exécuté(s)
                </span>
              </div>
              <div className="divide-y divide-slate-100">
                {patientNursingTasks.map((task: any) => {
                  const isDone = task.status === 'FAIT' || task.status === 'REALISE';
                  const isCancelled = task.isCancelled === true || String(task.status || '').toUpperCase().includes('ANNUL');
                  const guard = evaluatePrescriptionGuardrails(task, 'SOIN');
                  return (
                    <div key={task.id} className="px-6 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div className="flex items-center gap-3">
                        <span className={`px-2.5 py-1 rounded-lg text-xs font-black font-mono ${
                          isCancelled ? 'bg-rose-100 text-rose-800' : isDone ? 'bg-emerald-100 text-emerald-800' : 'bg-indigo-600 text-white'
                        }`}>
                          [{task.scheduledTime || '--:--'}]
                        </span>
                        <div>
                          <p className={`text-xs font-black ${isCancelled ? 'text-slate-400 line-through' : 'text-slate-900'}`}>{task.actName || task.actType}</p>
                          <p className="text-[10px] text-slate-500 font-bold">
                            {task.scheduledDate || ''} {task.unitPrice > 0 ? `• ${Number(task.unitPrice).toLocaleString()} FCFA` : ''}
                          </p>
                        </div>
                      </div>
                      <div className="flex items-center gap-2 flex-wrap justify-end">
                        {isCancelled ? (
                          <span className="inline-flex items-center gap-1 px-3 py-1 bg-rose-100 text-rose-700 rounded-xl text-[10px] font-black">
                            Annulé
                          </span>
                        ) : isDone ? (
                          <span className="inline-flex items-center gap-1 px-3 py-1 bg-emerald-100 text-emerald-800 rounded-xl text-[10px] font-black">
                            <CheckCircle2 size={12} />
                            Fait à {task.executionTime || '--:--'} • {task.executedBy || task.practitionerName || 'Infirmier'}
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-3 py-1 bg-amber-50 text-amber-700 border border-amber-200 rounded-xl text-[10px] font-black">
                            <Clock size={12} /> En attente (Soins Infirmiers)
                          </span>
                        )}
                        {!isCancelled && (
                          <>
                            <button
                              type="button"
                              disabled={!guard.editable}
                              title={guard.editable ? 'Modifier ce soin' : guard.lockReason}
                              onClick={() => guard.editable && setEditingNursingTask(task)}
                              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-xl text-[10px] font-black border transition-colors ${
                                guard.editable
                                  ? 'bg-blue-50 hover:bg-blue-100 text-blue-700 border-blue-200 cursor-pointer'
                                  : 'bg-slate-100 text-slate-400 border-slate-200 cursor-not-allowed opacity-70'
                              }`}
                            >
                              <Edit3 size={11} />
                              <span>Modifier</span>
                            </button>
                            <button
                              type="button"
                              disabled={cancellingNursingTaskId === task.id}
                              onClick={async () => {
                                const isPaid = guard.isPaid;
                                if (!isPaid) {
                                  if (!window.confirm(`Supprimer le soin « ${task.actName || task.actType} » ? Les consommables liés seront retournés en stock et la facturation Caisse mise à jour.`)) return;
                                }
                                const reason = isPaid
                                  ? window.prompt("Motif d'annulation (alerte Avoir Caisse + retour stock) :", 'Erreur de prescription')
                                  : 'Suppression en Hospitalisation';
                                if (reason === null) return;
                                setCancellingNursingTaskId(task.id);
                                try {
                                  const res = await cancelPrescribedItemWithRefund({
                                    kind: 'SOIN',
                                    docId: task.id,
                                    item: task,
                                    reason,
                                    user: currentUser,
                                  });
                                  window.dispatchEvent(new CustomEvent('app-notification', {
                                    detail: {
                                      message: `✓ Soin ${isPaid ? 'annulé (Avoir Caisse)' : 'supprimé'}${res.restoredCount > 0 ? ` • ${res.restoredCount} article(s) retourné(s) en stock` : ''}.`,
                                      type: 'success',
                                    },
                                  }));
                                } finally {
                                  setCancellingNursingTaskId(null);
                                }
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-[10px] font-black transition-colors cursor-pointer disabled:opacity-50"
                            >
                              {guard.isPaid ? <Ban size={11} /> : <Trash2 size={11} />}
                              <span>{cancellingNursingTaskId === task.id ? '...' : guard.isPaid ? 'Annuler (Avoir)' : 'Supprimer'}</span>
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {/* SECTION 3: OBSERVATIONS DU JOUR */}
      {activeSection === 'observations' && (
        <div className="space-y-6">
          <div className="flex items-center justify-between">
            <h3 className="text-base font-black text-slate-900 tracking-tight flex items-center gap-2">
              <FileText size={18} className="text-indigo-600" />
              Observations Quotidiennes & Évolution Médicale
            </h3>
            <button
              onClick={() => setShowObservationForm(!showObservationForm)}
              className="flex items-center gap-2 px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs uppercase tracking-wider rounded-xl transition-all shadow-xs cursor-pointer"
            >
              <Plus size={16} />
              <span>{showObservationForm ? 'Fermer le formulaire' : 'Rédiger une Observation'}</span>
            </button>
          </div>

          {/* Observation Form with Voice Note Support */}
          {showObservationForm && (
            <form onSubmit={handleSaveObservation} className="bg-indigo-50/40 border border-indigo-200 rounded-3xl p-6 sm:p-8 space-y-5 animate-in slide-in-from-top-2">
              <h4 className="text-sm font-black text-slate-900 uppercase tracking-wider">
                Nouvelle Note d'Évolution Clinique
              </h4>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="text-[10px] font-black text-slate-500 uppercase tracking-widest block mb-1">
                    Titre / Contexte de l'observation
                  </label>
                  <select
                    value={obsForm.title}
                    onChange={(e) => setObsForm({ ...obsForm, title: e.target.value })}
                    className="w-full px-4 py-2.5 bg-white border border-slate-200 rounded-xl font-bold text-slate-900 text-sm"
                  >
                    <option value="Visite quotidienne">Visite quotidienne du matin</option>
                    <option value="Visite du soir">Visite du soir / Contre-visite</option>
                    <option value="Transmission soignante">Transmission soignante / Garde</option>
                    <option value="Évolution favorable">Évolution clinique favorable</option>
                    <option value="Incident / Dégradation">Incident / Dégradation de l'état</option>
                    <option value="Avis spécialisé">Avis médical spécialisé</option>
                  </select>
                </div>

                <div>
                  <label className="text-[10px] font-black text-slate-500 uppercase tracking-widest block mb-1">
                    Auteur / Praticien
                  </label>
                  <div className="px-4 py-2.5 bg-slate-100 border border-slate-200 rounded-xl font-bold text-slate-700 text-sm">
                    {currentUser?.name || 'Praticien'} ({currentUser?.role || 'Médecin'})
                  </div>
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <label className="text-[10px] font-black text-slate-500 uppercase tracking-widest">
                    Contenu de l'observation médicale
                  </label>
                  <VoiceDictationButton
                    currentValue={obsForm.content}
                    onTranscript={(txt) => setObsForm(prev => ({ ...prev, content: txt }))}
                    fieldLabel="Observation médicale"
                  />
                </div>
                <SmartAutocompleteTextarea
                  domain="hospitalisation"
                  rows={4}
                  value={obsForm.content}
                  onValueChange={(val) => setObsForm({ ...obsForm, content: val })}
                  placeholder="État général, examen clinique du jour, auscultation, bilan biologique en cours, adaptation thérapeutique..."
                  className="w-full p-4 bg-white border border-slate-200 rounded-2xl outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 font-bold text-slate-900 text-sm resize-none"
                />
              </div>

              <div className="flex items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setShowObservationForm(false)}
                  className="px-5 py-2.5 border border-slate-200 text-slate-600 rounded-xl font-bold text-xs cursor-pointer"
                >
                  Annuler
                </button>
                <button
                  type="submit"
                  disabled={isSavingObs}
                  className="px-6 py-2.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl font-black text-xs uppercase tracking-wider flex items-center gap-2 cursor-pointer shadow-xs"
                >
                  {isSavingObs ? "Enregistrement..." : "Enregistrer l'observation"}
                </button>
              </div>
            </form>
          )}

          {/* Observations List */}
          <div className="space-y-4">
            {(!inpatientRecord?.observations || inpatientRecord.observations.length === 0) ? (
              <div className="bg-white rounded-3xl border border-slate-200 shadow-sm py-16 text-center text-slate-400">
                <FileText size={40} className="mx-auto text-slate-300 mb-3" />
                <p className="font-bold text-slate-600">Aucune observation enregistrée</p>
                <p className="text-xs text-slate-400 mt-1">Rédigez la première observation quotidienne de suivi du patient.</p>
              </div>
            ) : (
              inpatientRecord.observations.map(obs => (
                <div key={obs.id} className="bg-white rounded-3xl border border-slate-200 shadow-xs p-6 space-y-3 hover:border-indigo-200 transition-colors">
                  <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                    <div className="flex items-center gap-2.5">
                      <span className="px-2.5 py-1 bg-indigo-100 text-indigo-800 text-[10px] font-black uppercase rounded-lg">
                        {obs.title || 'Observation'}
                      </span>
                      <h4 className="font-black text-slate-900 text-sm">{obs.author}</h4>
                    </div>
                    <span className="text-xs font-mono font-bold text-slate-400">
                      {obs.date} à {obs.time}
                    </span>
                  </div>

                  <p className="text-sm font-medium text-slate-800 whitespace-pre-line leading-relaxed">
                    {obs.content}
                  </p>

                  {/* Text-only transcript display (no raw audio player) */}
                  {obs.voiceNoteTranscript && obs.voiceNoteTranscript !== obs.content && (
                    <p className="text-xs text-slate-600 italic bg-slate-50 p-2.5 rounded-xl border border-slate-200 mt-1">
                      Note dictée : « {obs.voiceNoteTranscript} »
                    </p>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* SECTION 4: HISTORIQUE GLOBAL DU SÉJOUR */}
      {activeSection === 'history' && (
        <div className="space-y-6">
          <div className="flex items-center justify-between">
            <h3 className="text-base font-black text-slate-900 tracking-tight flex items-center gap-2">
              <Clock size={18} className="text-blue-600" />
              Chronologie Globale du Séjour
            </h3>
            <button
              onClick={handlePrintStayReport}
              className="flex items-center gap-1.5 px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl font-bold text-xs uppercase tracking-wider cursor-pointer"
            >
              <Printer size={15} />
              <span>Exporter / Imprimer</span>
            </button>
          </div>

          <div className="bg-white rounded-3xl border border-slate-200 shadow-sm p-6 sm:p-8 space-y-6">
            
            {/* Timeline event 1: Admission */}
            <div className="flex items-start gap-4 relative">
              <div className="w-10 h-10 rounded-2xl bg-blue-600 text-white flex items-center justify-center shrink-0 shadow-md shadow-blue-500/20">
                <BedDouble size={20} />
              </div>
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <span className="px-2 py-0.5 bg-blue-100 text-blue-800 text-[10px] font-black uppercase rounded-lg">
                    Admission
                  </span>
                  <span className="text-xs font-mono font-bold text-slate-500">
                    {resolvedAdmissionDisplay}
                  </span>
                </div>
                <h4 className="font-black text-slate-900 text-sm">
                  Admission au lit {bed.name} ({room?.name || 'Chambre'})
                </h4>
                <p className="text-xs text-slate-600">
                  Service : <strong>{bed.service || 'Médecine Générale'}</strong> • Origine : <strong>{bed.admissionOrigin || 'Consultation'}</strong>
                </p>
                {bed.admissionReason && (
                  <p className="text-xs text-slate-500 italic mt-0.5">Motif : {bed.admissionReason}</p>
                )}
              </div>
            </div>

            {/* Combined Timeline of Vitals, Cares, Observations */}
            {(() => {
              const allEvents: any[] = [];
              (inpatientRecord?.vitals || []).forEach(v => allEvents.push({
                type: 'vital',
                timestamp: v.timestamp,
                date: v.date,
                time: v.time,
                title: `Prise de constantes (TA: ${v.bpSys}/${v.bpDia || 80}, Pouls: ${v.pulse || v.heartRate || '-'} bpm, T°: ${v.temp || '-'}°C)`,
                author: v.measuredBy,
                notes: v.notes
              }));
              (inpatientRecord?.cares || []).forEach(c => allEvents.push({
                type: 'care',
                timestamp: c.timestamp,
                date: c.date,
                time: c.time,
                title: `Soin : ${c.type} - ${c.description} [${c.status}]`,
                author: c.professional,
                notes: c.observation
              }));
              (inpatientRecord?.observations || []).forEach(o => allEvents.push({
                type: 'observation',
                timestamp: o.timestamp,
                date: o.date,
                time: o.time,
                title: `Observation : ${o.title}`,
                author: o.author,
                notes: o.content
              }));

              allEvents.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());

              if (allEvents.length === 0) {
                return (
                  <p className="text-xs text-slate-400 font-bold italic py-4">
                    Aucun acte supplémentaire consigné pour le moment.
                  </p>
                );
              }

              return allEvents.map((evt, idx) => (
                <div key={idx} className="flex items-start gap-4 pt-4 border-t border-slate-100">
                  <div className={`w-10 h-10 rounded-2xl flex items-center justify-center shrink-0 ${
                    evt.type === 'vital' ? 'bg-emerald-100 text-emerald-700' :
                    evt.type === 'care' ? 'bg-rose-100 text-rose-700' :
                    'bg-indigo-100 text-indigo-700'
                  }`}>
                    {evt.type === 'vital' ? <Activity size={18} /> :
                     evt.type === 'care' ? <Heart size={18} /> :
                     <FileText size={18} />}
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <span className={`px-2 py-0.5 text-[9px] font-black uppercase rounded-lg ${
                        evt.type === 'vital' ? 'bg-emerald-50 text-emerald-800' :
                        evt.type === 'care' ? 'bg-rose-50 text-rose-800' :
                        'bg-indigo-50 text-indigo-800'
                      }`}>
                        {evt.type === 'vital' ? 'Paramètres' : evt.type === 'care' ? 'Soin' : 'Observation'}
                      </span>
                      <span className="text-xs font-mono font-bold text-slate-400">
                        {evt.date} à {evt.time}
                      </span>
                    </div>
                    <h5 className="font-black text-slate-900 text-sm mt-0.5">{evt.title}</h5>
                    {evt.notes && <p className="text-xs text-slate-600 italic mt-0.5">{evt.notes}</p>}
                    <p className="text-[10px] text-slate-400 font-bold mt-1">Par: {evt.author}</p>
                  </div>
                </div>
              ));
            })()}

          </div>
        </div>
      )}

      {/* SECTION 4: PRESCRIRE LABO & PHARMACIE (VISITE MÉDICALE) */}
      {activeSection === 'prescribe' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 animate-in fade-in">
          {/* Labo */}
          <div className="bg-white rounded-3xl border border-slate-200 p-6 shadow-xs space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 bg-blue-50 text-blue-600 rounded-xl flex items-center justify-center">
                  <Beaker size={18} />
                </div>
                <div>
                  <h4 className="font-black text-sm text-slate-900">Prescrire un Examen de Laboratoire</h4>
                  <p className="text-[11px] text-indigo-600 font-bold">🛏️ {locationBadge}</p>
                </div>
              </div>
            </div>
            <div className="space-y-3">
              <select
                value={selectedLabActId}
                onChange={(e) => setSelectedLabActId(e.target.value)}
                className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-900 outline-none focus:border-blue-500"
              >
                <option value="">-- Choisir un examen du référentiel --</option>
                {labActsList.map(a => (
                  <option key={a.id} value={a.id}>{a.name || a.nom} ({Number(a.price || a.prixBase || 0).toLocaleString()} FCFA)</option>
                ))}
              </select>
              <input
                type="text"
                value={customLabName}
                onChange={(e) => setCustomLabName(e.target.value)}
                placeholder="Ou saisir un examen libre (ex: NFS + CRP)"
                className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold outline-none focus:border-blue-500"
              />
              <div className="flex items-center gap-2">
                {(['normal', 'urgent'] as const).map(pr => (
                  <button
                    key={pr}
                    type="button"
                    onClick={() => setLabPriority(pr)}
                    className={`flex-1 py-2 rounded-xl text-xs font-black uppercase border cursor-pointer ${
                      labPriority === pr ? (pr === 'urgent' ? 'bg-rose-600 text-white border-rose-600' : 'bg-blue-600 text-white border-blue-600') : 'bg-slate-50 text-slate-500 border-slate-200'
                    }`}
                  >
                    {pr}
                  </button>
                ))}
              </div>
              <button
                type="button"
                disabled={isSendingLab || (!selectedLabActId && !customLabName.trim())}
                onClick={async () => {
                  setIsSendingLab(true);
                  try {
                    const act = labActsList.find(a => a.id === selectedLabActId);
                    const examName = act ? (act.name || act.nom) : customLabName.trim();
                    const price = act ? Number(act.price || act.prixBase || 0) : 5000;
                    const reqRef = doc(collection(db, 'lab_requests'));
                    await setDoc(reqRef, sanitizeData(stampTenantData({
                      id: reqRef.id,
                      hospitalisation_id: inpatientRecord?.id || bed.admissionId || '',
                      visite_id: (inpatientRecord as any)?.visite_id || (bed as any).visite_id || '',
                      patientId: bed.patientId || inpatientRecord?.patientId || '',
                      patientName: bed.patientName || inpatientRecord?.patientName || 'Patient Hospitalisé',
                      exams: [{ id: act?.id || reqRef.id, name: examName, price }],
                      examName,
                      totalCost: price,
                      priority: labPriority,
                      status: 'en attente',
                      paymentStatus: 'PENDING',
                      source: 'HOSPITALISATION',
                      requestingService: 'Hospitalisation',
                      locationBadge,
                      roomName: room?.name || (bed as any).roomName || '',
                      bedName: bed.name,
                      bedId: bed.id,
                      prescriberName: currentUser?.name || 'Médecin Hospitalisation',
                      createdAt: new Date().toISOString(),
                      date: new Date().toISOString()
                    }, currentUser)));
                    setSelectedLabActId('');
                    setCustomLabName('');
                    window.dispatchEvent(new CustomEvent('app-notification', {
                      detail: { message: `Examen "${examName}" transmis au Laboratoire (${locationBadge}).`, type: 'success' }
                    }));
                  } finally {
                    setIsSendingLab(false);
                  }
                }}
                className="w-full py-2.5 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white rounded-xl text-xs font-black uppercase tracking-wider cursor-pointer"
              >
                {isSendingLab ? 'Transmission...' : 'Transmettre au Laboratoire'}
              </button>
            </div>
          </div>

          {/* Pharmacie */}
          <div className="bg-white rounded-3xl border border-slate-200 p-6 shadow-xs space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 bg-emerald-50 text-emerald-600 rounded-xl flex items-center justify-center">
                  <Pill size={18} />
                </div>
                <div>
                  <h4 className="font-black text-sm text-slate-900">Prescrire un Médicament (Pharmacie)</h4>
                  <p className="text-[11px] text-indigo-600 font-bold">🛏️ {locationBadge}</p>
                </div>
              </div>
            </div>
            <div className="space-y-3">
              <select
                value={selectedMedId}
                onChange={(e) => setSelectedMedId(e.target.value)}
                className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-900 outline-none focus:border-emerald-500"
              >
                <option value="">-- Choisir un médicament en stock --</option>
                {pharmaMedsList.map(m => (
                  <option key={m.id} value={m.id}>{m.name} ({Number(m.price || m.prixVente || 0).toLocaleString()} FCFA)</option>
                ))}
              </select>
              <input
                type="text"
                value={customMedName}
                onChange={(e) => setCustomMedName(e.target.value)}
                placeholder="Ou saisir un médicament libre"
                className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold outline-none focus:border-emerald-500"
              />
              <div className="grid grid-cols-3 gap-2">
                <input
                  type="text"
                  value={medDosage}
                  onChange={(e) => setMedDosage(e.target.value)}
                  placeholder="Posologie"
                  className="col-span-2 px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold outline-none"
                />
                <input
                  type="number"
                  min={1}
                  value={medQty}
                  onChange={(e) => setMedQty(e.target.value)}
                  placeholder="Qté"
                  className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-center outline-none"
                />
              </div>
              <button
                type="button"
                disabled={isSendingMed || (!selectedMedId && !customMedName.trim())}
                onClick={async () => {
                  setIsSendingMed(true);
                  try {
                    const med = pharmaMedsList.find(m => m.id === selectedMedId);
                    const medName = med ? med.name : customMedName.trim();
                    const qty = Math.max(1, Number(medQty) || 1);
                    const unitPrice = med ? Number(med.price || med.prixVente || 0) : 1500;
                    const totalAmount = qty * unitPrice;
                    const rxRef = doc(collection(db, 'pending_prescriptions'));
                    await setDoc(rxRef, sanitizeData(stampTenantData({
                      id: rxRef.id,
                      hospitalisation_id: inpatientRecord?.id || bed.admissionId || '',
                      visite_id: (inpatientRecord as any)?.visite_id || (bed as any).visite_id || '',
                      patientId: bed.patientId || inpatientRecord?.patientId || '',
                      patient: bed.patientName || inpatientRecord?.patientName || 'Patient Hospitalisé',
                      patientName: bed.patientName || inpatientRecord?.patientName || 'Patient Hospitalisé',
                      doctor: currentUser?.name || 'Médecin Hospitalisation',
                      doctorName: currentUser?.name || 'Médecin Hospitalisation',
                      date: new Date().toLocaleDateString('fr-FR'),
                      items: [{ id: med?.id || rxRef.id, name: `${medName} (${medDosage})`, quantity: qty, unitPrice, price: totalAmount }],
                      totalAmount,
                      status: 'PENDING',
                      paymentStatus: 'PENDING',
                      source: 'HOSPITALISATION',
                      locationBadge,
                      roomName: room?.name || (bed as any).roomName || '',
                      bedName: bed.name,
                      bedId: bed.id,
                      createdAt: new Date().toISOString()
                    }, currentUser)));
                    setSelectedMedId('');
                    setCustomMedName('');
                    window.dispatchEvent(new CustomEvent('app-notification', {
                      detail: { message: `Ordonnance "${medName}" transmise à la Pharmacie (${locationBadge}).`, type: 'success' }
                    }));
                  } finally {
                    setIsSendingMed(false);
                  }
                }}
                className="w-full py-2.5 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white rounded-xl text-xs font-black uppercase tracking-wider cursor-pointer"
              >
                {isSendingMed ? 'Transmission...' : 'Transmettre à la Pharmacie'}
              </button>
            </div>
          </div>
        </div>
      )}

      <EditPrescribedItemModal
        target={editingNursingTask ? { kind: 'SOIN', rawDoc: editingNursingTask } : null}
        onClose={() => setEditingNursingTask(null)}
        user={currentUser}
      />

      <TransferConfirmationModal
        isOpen={Boolean(pendingTransferTarget)}
        patientName={bed.patientName || inpatientRecord?.patientName || 'Patient Hospitalisé'}
        currentLocationLabel={`Hospitalisation, ${room?.name || (bed as any).roomName || 'Chambre'} / ${bed.name}`}
        targetServiceLabel={pendingTransferTarget?.label || ''}
        isHospitalized
        isConfirming={isExecutingTransfer}
        onCancel={() => {
          if (!isExecutingTransfer) setPendingTransferTarget(null);
        }}
        onConfirm={async () => {
          if (!pendingTransferTarget || isExecutingTransfer) return;
          setIsExecutingTransfer(true);
          try {
            const patientId = String(bed.patientId || inpatientRecord?.patientId || '');
            const patientName = String(bed.patientName || inpatientRecord?.patientName || 'Patient Hospitalisé');
            const visiteId = String((inpatientRecord as any)?.visite_id || (bed as any).visite_id || '');
            const res = await executeAtomicPatientTransfer({
              tenantId: activeTenantId,
              patientId,
              patientIds: [patientId, bed.patientDossier, (inpatientRecord as any)?.patientDossier],
              patientName,
              age: bed.patientAge || inpatientRecord?.patientAge,
              gender: bed.patientGender || inpatientRecord?.patientGender,
              dmeId: bed.patientDossier || patientId,
              visiteId: visiteId || undefined,
              targetStage: pendingTransferTarget.stage,
              targetServiceLabel: pendingTransferTarget.label,
              sourceModule: 'Hospitalisation',
              motif: `Transfert depuis Hospitalisation (${room?.name || (bed as any).roomName || 'Chambre'} / ${bed.name}) vers ${pendingTransferTarget.label}`,
              vitals: latestVital || undefined,
              user: currentUser,
            });
            window.dispatchEvent(new CustomEvent('app-notification', {
              detail: {
                message: `${patientName} transféré(e) vers ${pendingTransferTarget.label}. Lit ${bed.name} libéré${res.lockedStayAmount ? ` et frais de séjour (${res.lockedStayAmount.toLocaleString('fr-FR')} FCFA) conservés à la Caisse` : ''}.`,
                type: 'success',
              },
            }));
            setPendingTransferTarget(null);
            onBackToBeds();
          } catch (err) {
            console.error('Erreur transfert atomique hospitalisation:', err);
            alert('Erreur lors du transfert du patient.');
          } finally {
            setIsExecutingTransfer(false);
          }
        }}
      />

    </div>
  );
};
