import React, { useState, useEffect } from 'react';
import { 
  ArrowLeft, BedDouble, Activity, Heart, Thermometer, 
  Stethoscope, Plus, CheckCircle2, Clock, Calendar, 
  User, AlertCircle, FileText, Check, Mic, Volume2, 
  Printer, LogOut, ShieldAlert, Sparkles, Droplet, Eye, Beaker, Pill
} from 'lucide-react';
import { db, sanitizeData } from '../../src/firebase';
import { 
  doc, onSnapshot, updateDoc, setDoc, 
  collection, query, where, getDocs, writeBatch 
} from 'firebase/firestore';
import { getActiveTenantId, belongsToTenant, stampTenantData } from '../../src/utils/tenant';
import { CARE_FREQUENCY_OPTIONS, CareFrequencyCode, generateCareScheduleTasks } from '../../src/utils/hospitalisation';
import { 
  Bed, Room, InpatientRecord, InpatientVitalSign, 
  InpatientCare, InpatientObservation, User as UserType 
} from '../../types';
import { VoiceNoteRecorder } from '../emergency/VoiceNoteRecorder';
import { LiveLabResultsPanel, ExecutedSoinsSummaryPanel } from '../../components/common/ClinicalFeedbackPanels';
import { InpatientTrackingDashboard } from '../../components/inpatient/InpatientTrackingDashboard';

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

  useEffect(() => {
    const unsubActs = onSnapshot(collection(db, 'medical_acts'), (snap) => {
      const allActs = snap.docs.map(d => ({ id: d.id, ...d.data() }))
        .filter((a: any) => belongsToTenant(a, activeTenantId));
      setLabActsList(allActs.filter((a: any) => a.type === 'examen' || a.servicePrincipal === 'laboratoire' || /labo|analyse/i.test(a.category || a.categorie || '')));
      setCareActsList(allActs.filter((a: any) => a.category === 'soin' || a.category === 'soins' || a.servicePrincipal === 'soins_infirmiers' || /soin|pansement|injection|perfusion/i.test(a.category || a.categorie || a.type || a.name || '')));
    });
    const unsubMeds = onSnapshot(collection(db, 'pharmacy_inventory'), (snap) => {
      const list = snap.docs.map(d => ({ id: d.id, ...d.data() }))
        .filter((m: any) => belongsToTenant(m, activeTenantId));
      setPharmaMedsList(list);
    });
    return () => { unsubActs(); unsubMeds(); };
  }, [activeTenantId]);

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

  // Handler: Add Chronological Care Schedule
  const handleSaveCare = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inpatientRecord) return;
    const selectedAct = careActsList.find(a => a.id === careForm.actId);
    const actName = selectedAct ? (selectedAct.name || selectedAct.nom) : careForm.type;
    const descText = careForm.description.trim() || actName;
    if (!descText) return;

    const { date: startDate, error: startErr } = resolveCareStartDate(careForm.startMode, careForm.customStartDateTime);
    if (startErr || !startDate) {
      setCareStartError(startErr || 'Date de début invalide.');
      return;
    }
    setCareStartError(null);

    setIsSavingCare(true);
    try {
      const now = new Date();
      const unitPrice = Number(selectedAct?.price ?? selectedAct?.prixBase ?? 0);
      const slots = generateCareScheduleTasks(careForm.frequency, careForm.durationDays, startDate);
      const totalCareCost = unitPrice * slots.length;
      const freqMeta = CARE_FREQUENCY_OPTIONS.find(f => f.code === careForm.frequency);

      const batch = writeBatch(db);
      const prRef = totalCareCost > 0 ? doc(collection(db, 'payment_requests')) : null;
      const prescriptionGroupId = prRef ? prRef.id : `grp_${Date.now()}`;

      // 1. Generate individual time-stamped nursing_acts tasks
      slots.forEach((slot) => {
        const nursingActRef = doc(collection(db, 'nursing_acts'));
        batch.set(nursingActRef, sanitizeData(stampTenantData({
          id: nursingActRef.id,
          patientId: bed.patientId || inpatientRecord.patientId,
          patientDme: bed.patientDossier || bed.patientId || '',
          patientName: bed.patientName || inpatientRecord.patientName || 'Patient Hospitalisé',
          actId: selectedAct?.id || '',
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
          paymentStatus: unitPrice > 0 ? 'PENDING' : 'PAID',
          isPaid: unitPrice <= 0,
          paymentRequestId: prRef ? prRef.id : '',
          prescriptionGroupId,
          billedAtPrescription: Boolean(prRef),
          prescribedBy: currentUser?.name || 'Médecin Hospitalisation',
          prescribedById: currentUser?.id || '',
          createdAt: now.toISOString()
        }, currentUser)));
      });

      if (prRef && totalCareCost > 0) {
        batch.set(prRef, sanitizeData(stampTenantData({
          id: prRef.id,
          patientId: bed.patientId || inpatientRecord.patientId,
          patientDme: bed.patientDossier || bed.patientId || '',
          patientName: bed.patientName || inpatientRecord.patientName || 'Patient Hospitalisé',
          requestingService: 'Hospitalisation',
          sourceModule: 'Inpatient',
          type: 'SOIN',
          visite_id: (inpatientRecord as any).visite_id || (bed as any).visite_id || '',
          hospitalisation_id: inpatientRecord.id,
          items: [{
            id: selectedAct?.id || prRef.id,
            name: `${actName} (${slots.length}x)`,
            quantity: slots.length,
            unitPrice,
            totalPrice: totalCareCost
          }],
          totalAmount: totalCareCost,
          amountPaid: 0,
          status: 'PENDING',
          createdAt: now.toISOString(),
          createdBy: currentUser?.name || 'Hospitalisation',
          createdById: currentUser?.id || ''
        }, currentUser)));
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

      await batch.commit();

      setCareForm({
        actId: '',
        type: 'Injection',
        description: '',
        frequency: 'Q6H',
        durationDays: 1,
        observation: '',
        status: 'Prévu'
      });
      setShowCareForm(false);

      window.dispatchEvent(new CustomEvent('app-notification', {
        detail: {
          message: `${slots.length} tâche(s) de soin planifiée(s) chronologiquement et envoyée(s) aux Soins Infirmiers.`,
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

  // Print stay report
  const handlePrintStayReport = () => {
    window.print();
  };

  return (
    <div className="space-y-6 animate-in fade-in slide-in-from-bottom-3 duration-300">
      
      {/* Top Header Card */}
      <div className="bg-white rounded-3xl border border-slate-200 shadow-sm p-6 sm:p-8">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6 pb-6 border-b border-slate-100">
          
          {/* Patient permanent identity */}
          <div className="flex items-start sm:items-center gap-4">
            <button
              onClick={onBackToBeds}
              className="p-3 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-2xl transition-colors cursor-pointer shrink-0"
              title="Retour aux lits"
            >
              <ArrowLeft size={20} />
            </button>
            <div className="w-14 h-14 bg-gradient-to-br from-blue-600 to-indigo-700 text-white rounded-2xl flex items-center justify-center font-black text-xl shadow-lg shadow-blue-500/20 shrink-0">
              {bed.patientName?.charAt(0) || 'P'}
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2.5">
                <h1 className="text-2xl font-black text-slate-900 tracking-tight">
                  {bed.patientName || 'Patient Hospitalisé'}
                </h1>
                <span className="px-3 py-1 bg-blue-100 text-blue-800 rounded-xl text-xs font-black uppercase tracking-wider">
                  Lit Occupé
                </span>
                {bed.priority && (
                  <span className={`px-2.5 py-0.5 rounded-lg text-[10px] font-black uppercase tracking-wider ${
                    bed.priority === 'Critique' ? 'bg-rose-100 text-rose-700' :
                    bed.priority === 'Urgent' ? 'bg-amber-100 text-amber-700' :
                    'bg-slate-100 text-slate-700'
                  }`}>
                    {bed.priority}
                  </span>
                )}
              </div>
              <p className="text-xs font-bold text-slate-500 font-mono mt-1 flex flex-wrap items-center gap-3">
                <span>Dossier: <strong className="text-slate-800">{bed.patientDossier || bed.patientId}</strong></span>
                <span>•</span>
                <span>Âge: <strong className="text-slate-800">{bed.patientAge ? `${bed.patientAge} ans` : 'N/A'}</strong></span>
                <span>•</span>
                <span>Sexe: <strong className="text-slate-800">{bed.patientGender || 'M'}</strong></span>
              </p>
            </div>
          </div>

          {/* Action buttons */}
          <div className="flex items-center gap-3 self-end lg:self-auto">
            <button
              onClick={handlePrintStayReport}
              className="flex items-center gap-2 px-4 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-2xl font-bold text-xs uppercase tracking-wider transition-colors cursor-pointer"
            >
              <Printer size={15} />
              <span>Imprimer Séjour</span>
            </button>
            <button
              onClick={onOpenDischargeModal}
              className="flex items-center gap-2 px-5 py-2.5 bg-rose-50 hover:bg-rose-100 text-rose-600 rounded-2xl font-black text-xs uppercase tracking-wider transition-all border border-rose-200 cursor-pointer shadow-xs"
            >
              <LogOut size={15} />
              <span>Libérer le Lit</span>
            </button>
          </div>
        </div>

        {/* Admission Info Bar */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pt-6 text-xs">
          <div>
            <span className="text-[10px] font-black text-slate-400 uppercase tracking-widest block">Lit & Chambre</span>
            <span className="font-extrabold text-blue-700 text-sm flex items-center gap-1.5 mt-0.5">
              <BedDouble size={14} />
              {bed.name} • {room?.name || 'Chambre'}
            </span>
          </div>

          <div>
            <span className="text-[10px] font-black text-slate-400 uppercase tracking-widest block">Date d'admission</span>
            <span className="font-bold text-slate-800 flex items-center gap-1.5 mt-0.5">
              <Calendar size={13} className="text-slate-400" />
              {bed.admissionDate || 'N/A'} {bed.admissionTime ? `à ${bed.admissionTime}` : ''}
            </span>
          </div>

          <div>
            <span className="text-[10px] font-black text-slate-400 uppercase tracking-widest block">Service / Origine</span>
            <span className="font-bold text-slate-800 mt-0.5 block truncate">
              {bed.service || 'Médecine Générale'} ({bed.admissionOrigin || 'Consultation'})
            </span>
          </div>

          <div>
            <span className="text-[10px] font-black text-slate-400 uppercase tracking-widest block">Médecin Référent</span>
            <span className="font-bold text-slate-800 flex items-center gap-1.5 mt-0.5">
              <Stethoscope size={13} className="text-slate-400" />
              {bed.admissionDoctor || 'Non renseigné'}
            </span>
          </div>
        </div>

        {bed.admissionReason && (
          <div className="mt-4 p-3 bg-slate-50 border border-slate-100 rounded-2xl text-xs text-slate-700 flex items-start gap-2">
            <span className="font-black uppercase tracking-wider text-[10px] text-slate-400 shrink-0 mt-0.5">Diagnostic / Motif :</span>
            <span className="font-medium italic">{bed.admissionReason}</span>
          </div>
        )}
      </div>

      {/* Navigation Sub-Tabs */}
      <div className="flex items-center gap-2 border-b border-slate-200 pb-2 overflow-x-auto no-scrollbar">
        <button
          onClick={() => setActiveSection('suivi')}
          className={`flex items-center gap-2 px-5 py-2.5 rounded-2xl font-black text-xs uppercase tracking-wider transition-all cursor-pointer ${
            activeSection === 'suivi'
              ? 'bg-slate-900 text-white shadow-md shadow-slate-900/20'
              : 'bg-white text-slate-700 hover:bg-slate-100 border border-slate-200'
          }`}
        >
          <Clock size={16} />
          <span>Fiche de Suivi (Timeline)</span>
        </button>

        <button
          onClick={() => setActiveSection('vitals')}
          className={`flex items-center gap-2 px-5 py-2.5 rounded-2xl font-black text-xs uppercase tracking-wider transition-all cursor-pointer ${
            activeSection === 'vitals'
              ? 'bg-blue-600 text-white shadow-md shadow-blue-500/20'
              : 'bg-white text-slate-600 hover:bg-slate-100 border border-slate-200'
          }`}
        >
          <Activity size={16} />
          <span>Paramètres ({inpatientRecord?.vitals?.length || 0})</span>
        </button>

        <button
          onClick={() => setActiveSection('cares')}
          className={`flex items-center gap-2 px-5 py-2.5 rounded-2xl font-black text-xs uppercase tracking-wider transition-all cursor-pointer ${
            activeSection === 'cares'
              ? 'bg-blue-600 text-white shadow-md shadow-blue-500/20'
              : 'bg-white text-slate-600 hover:bg-slate-100 border border-slate-200'
          }`}
        >
          <Heart size={16} />
          <span>Soins ({inpatientRecord?.cares?.length || 0})</span>
        </button>

        <button
          onClick={() => setActiveSection('observations')}
          className={`flex items-center gap-2 px-5 py-2.5 rounded-2xl font-black text-xs uppercase tracking-wider transition-all cursor-pointer ${
            activeSection === 'observations'
              ? 'bg-blue-600 text-white shadow-md shadow-blue-500/20'
              : 'bg-white text-slate-600 hover:bg-slate-100 border border-slate-200'
          }`}
        >
          <FileText size={16} />
          <span>Visites & Observations ({inpatientRecord?.observations?.length || 0})</span>
        </button>

        <button
          onClick={() => setActiveSection('prescribe')}
          className={`flex items-center gap-2 px-5 py-2.5 rounded-2xl font-black text-xs uppercase tracking-wider transition-all cursor-pointer ${
            activeSection === 'prescribe'
              ? 'bg-indigo-600 text-white shadow-md shadow-indigo-500/20'
              : 'bg-white text-indigo-700 hover:bg-indigo-50 border border-indigo-200'
          }`}
        >
          <Stethoscope size={16} />
          <span>Prescrire (Labo / Pharma)</span>
        </button>

        <button
          onClick={() => setActiveSection('lab_results')}
          className={`flex items-center gap-2 px-5 py-2.5 rounded-2xl font-black text-xs uppercase tracking-wider transition-all cursor-pointer ${
            activeSection === 'lab_results'
              ? 'bg-purple-600 text-white shadow-md shadow-purple-500/20'
              : 'bg-white text-purple-700 hover:bg-purple-50 border border-purple-200'
          }`}
        >
          <Beaker size={16} />
          <span>Résultats Labo & Soins</span>
        </button>

        <button
          onClick={() => setActiveSection('history')}
          className={`flex items-center gap-2 px-5 py-2.5 rounded-2xl font-black text-xs uppercase tracking-wider transition-all cursor-pointer ${
            activeSection === 'history'
              ? 'bg-blue-600 text-white shadow-md shadow-blue-500/20'
              : 'bg-white text-slate-600 hover:bg-slate-100 border border-slate-200'
          }`}
        >
          <Clock size={16} />
          <span>Historique Global du Séjour</span>
        </button>
      </div>

      {/* SECTION 0: FICHE DE SUIVI UNIFIÉE (TIMELINE CROSS-MODULE) */}
      {activeSection === 'suivi' && (
        <div className="space-y-5">
          <InpatientTrackingDashboard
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
            <form onSubmit={handleSaveCare} className="bg-slate-50 border border-slate-200 rounded-3xl p-6 sm:p-8 space-y-5 animate-in slide-in-from-top-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="text-sm font-black text-slate-900 uppercase tracking-wider">
                  Prescription Chronologique de Soins Infirmiers
                </h4>
                <span className="px-3 py-1 bg-indigo-100 text-indigo-800 rounded-xl text-[11px] font-black">
                  {generateCareScheduleTasks(careForm.frequency, careForm.durationDays).length} tâche(s) générée(s)
                  {(() => {
                    const act = careActsList.find(a => a.id === careForm.actId);
                    const p = Number(act?.price ?? act?.prixBase ?? 0);
                    const count = generateCareScheduleTasks(careForm.frequency, careForm.durationDays).length;
                    return p > 0 ? ` • Total : ${(p * count).toLocaleString()} FCFA` : '';
                  })()}
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="text-[10px] font-black text-slate-500 uppercase tracking-widest block mb-1">
                    Type de Soin (Paramètres)
                  </label>
                  <select
                    value={careForm.actId}
                    onChange={(e) => {
                      const act = careActsList.find(a => a.id === e.target.value);
                      setCareForm({
                        ...careForm,
                        actId: e.target.value,
                        type: act ? (act.name || act.nom) : 'Injection'
                      });
                    }}
                    className="w-full px-4 py-2.5 bg-white border border-slate-200 rounded-xl font-bold text-slate-900 text-sm"
                  >
                    <option value="">-- Acte libre / Personnalisé --</option>
                    {careActsList.map(act => {
                      const price = Number(act.price ?? act.prixBase ?? 0);
                      return (
                        <option key={act.id} value={act.id}>
                          {act.name || act.nom}{price > 0 ? ` (${price.toLocaleString()} FCFA)` : ''}
                        </option>
                      );
                    })}
                  </select>
                </div>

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
                    className="w-full px-4 py-2.5 bg-white border border-slate-200 rounded-xl font-bold text-slate-900 text-sm"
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
                    className="w-full px-4 py-2.5 bg-white border border-slate-200 rounded-xl font-bold text-slate-900 text-sm disabled:opacity-50"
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
                  disabled={isSavingCare || Boolean(careStartError)}
                  className="px-6 py-2.5 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white rounded-xl font-black text-xs uppercase tracking-wider flex items-center gap-2 cursor-pointer shadow-xs"
                >
                  {isSavingCare ? "Enregistrement..." : "Enregistrer le soin"}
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
                  return (
                    <div key={task.id} className="px-6 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div className="flex items-center gap-3">
                        <span className={`px-2.5 py-1 rounded-lg text-xs font-black font-mono ${
                          isDone ? 'bg-emerald-100 text-emerald-800' : 'bg-indigo-600 text-white'
                        }`}>
                          [{task.scheduledTime || '--:--'}]
                        </span>
                        <div>
                          <p className="text-xs font-black text-slate-900">{task.actName || task.actType}</p>
                          <p className="text-[10px] text-slate-500 font-bold">
                            {task.scheduledDate || ''} {task.unitPrice > 0 ? `• ${Number(task.unitPrice).toLocaleString()} FCFA` : ''}
                          </p>
                        </div>
                      </div>
                      <div className="text-right">
                        {isDone ? (
                          <span className="inline-flex items-center gap-1 px-3 py-1 bg-emerald-100 text-emerald-800 rounded-xl text-[10px] font-black">
                            <CheckCircle2 size={12} />
                            Fait à {task.executionTime || '--:--'} • {task.executedBy || task.practitionerName || 'Infirmier'}
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-3 py-1 bg-amber-50 text-amber-700 border border-amber-200 rounded-xl text-[10px] font-black">
                            <Clock size={12} /> En attente (Soins Infirmiers)
                          </span>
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
                <div className="flex items-center justify-between mb-1">
                  <label className="text-[10px] font-black text-slate-500 uppercase tracking-widest">
                    Contenu de l'observation médicale
                  </label>
                  <button
                    type="button"
                    onClick={() => setShowVoiceRecorder(!showVoiceRecorder)}
                    className="text-xs font-bold text-indigo-600 hover:text-indigo-800 flex items-center gap-1.5 cursor-pointer"
                  >
                    <Mic size={14} />
                    <span>{showVoiceRecorder ? 'Masquer dictée vocale' : 'Ajouter une note vocale'}</span>
                  </button>
                </div>
                <textarea
                  rows={4}
                  value={obsForm.content}
                  onChange={(e) => setObsForm({ ...obsForm, content: e.target.value })}
                  placeholder="État général, examen clinique du jour, auscultation, bilan biologique en cours, adaptation thérapeutique..."
                  className="w-full p-4 bg-white border border-slate-200 rounded-2xl outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 font-bold text-slate-900 text-sm resize-none"
                />
              </div>

              {/* Voice Recorder Integration */}
              {showVoiceRecorder && (
                <div className="p-5 bg-white border border-indigo-200 rounded-2xl shadow-xs space-y-3">
                  <h5 className="text-xs font-black text-indigo-900 uppercase tracking-wider flex items-center gap-2">
                    <Mic size={15} className="text-indigo-600" />
                    Enregistrement de la Note Vocale
                  </h5>
                  <VoiceNoteRecorder
                    onSaveVoiceNote={(audioUrl, durationSec, transcript) => {
                      setRecordedVoiceNote({ audioUrl, durationSec, transcript });
                      if (transcript && !obsForm.content) {
                        setObsForm(prev => ({ ...prev, content: transcript }));
                      }
                    }}
                    onCancel={() => {
                      setRecordedVoiceNote(null);
                      setShowVoiceRecorder(false);
                    }}
                  />
                  {recordedVoiceNote && (
                    <div className="p-3 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-xl flex items-center gap-2 text-xs font-bold">
                      <CheckCircle2 size={16} className="text-emerald-600" />
                      <span>Note vocale attachée ({recordedVoiceNote.durationSec}s).</span>
                    </div>
                  )}
                </div>
              )}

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

                  {/* Audio player if voice note exists */}
                  {obs.voiceNoteAudioUrl && (
                    <div className="pt-2">
                      <div className="flex items-center gap-3 p-3 bg-slate-50 border border-slate-200 rounded-2xl w-full sm:w-auto inline-flex">
                        <Volume2 size={16} className="text-indigo-600 shrink-0" />
                        <audio controls src={obs.voiceNoteAudioUrl} className="h-8 max-w-xs" />
                        {obs.voiceNoteDurationSec && (
                          <span className="text-xs font-mono font-bold text-slate-400">
                            {obs.voiceNoteDurationSec}s
                          </span>
                        )}
                      </div>
                    </div>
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
                  <span className="text-xs font-mono font-bold text-slate-400">
                    {bed.admissionDate} à {bed.admissionTime || '00:00'}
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

    </div>
  );
};
