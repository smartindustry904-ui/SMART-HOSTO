import React, { useState, useEffect, useMemo } from 'react';
import { 
  Baby, 
  Activity, 
  Heart, 
  Clock, 
  BedDouble, 
  Plus, 
  Pill, 
  Users, 
  Search, 
  ChevronRight, 
  Beaker, 
  FileText, 
  Calendar, 
  Stethoscope, 
  History, 
  ArrowRight,
  ShieldCheck,
  AlertTriangle,
  X
} from 'lucide-react';
import { useSettings } from '../hooks/useSettings';
import { 
  User, 
  Tool, 
  Patient, 
  Medication, 
  PaymentRequest, 
  LabExamRequest, 
  MaternitySubMenu, 
  Bed, 
  Room,
  PregnancyDossier,
  CPNVisit,
  MaternityAdmission,
  MaternityDelivery
} from '../types';
import DigitalPrescription from './tools/DigitalPrescription';
import LabExamRequestForm from '../components/LabExamRequestForm';
import ModuleDashboard from '../components/ModuleDashboard';
import { MicroHeader } from '../components/common/MicroHeader';
import { DEFAULT_TOOLS } from './settings/ToolsManagement';
import { collection, doc, setDoc, query, onSnapshot, orderBy } from 'firebase/firestore';
import { db, sanitizeData } from '../src/firebase';

// Modular Sub-components
import { WaitingRoomTab } from './maternity/WaitingRoomTab';
import { CpnTab } from './maternity/CpnTab';
import { DeliveryRoomTab } from './maternity/DeliveryRoomTab';
import { ObstetricalHistoryTab } from './maternity/ObstetricalHistoryTab';
import { getActiveTenantId, belongsToTenant, stampTenantData } from '../src/utils/tenant';
import { LiveLabResultsPanel } from '../components/common/ClinicalFeedbackPanels';
import { isBedLibre, resolveBedEffectiveRate, syncInpatientProRataBilling } from '../src/utils/hospitalisation';
import { atomicSyncPatientTransferToHospitalisation } from '../src/utils/patientAtomicity';
import { TransferConfirmationModal } from '../components/common/TransferConfirmationModal';
import Appointments from './consultation/Appointments';

interface MaternityProps {
  user: User;
  activeTab: MaternitySubMenu | 'dashboard';
  setActiveTab: (tab: MaternitySubMenu | 'dashboard') => void;
  onBackToDashboard: () => void;
  paymentRequests?: PaymentRequest[];
  setPaymentRequests?: React.Dispatch<React.SetStateAction<PaymentRequest[]>>;
  waitingQueue?: any[];
  setWaitingQueue?: React.Dispatch<React.SetStateAction<any[]>>;
  theme?: 'light' | 'dark';
}

const Maternity: React.FC<MaternityProps> = ({ 
  user, 
  activeTab, 
  setActiveTab, 
  onBackToDashboard,
  paymentRequests = [], 
  setPaymentRequests,
  waitingQueue = [],
  setWaitingQueue,
  theme = 'light'
}) => {
  const { establishment } = useSettings();
  const activeTenantId = useMemo(() => getActiveTenantId(user, establishment), [user, establishment]);

  // Selected patient passed between tabs (e.g. from waiting room to CPN or Delivery)
  const [selectedPatient, setSelectedPatient] = useState<any | null>(null);

  // Firestore real collections for dashboard & coordination
  const [admissions, setAdmissions] = useState<MaternityAdmission[]>([]);
  const [deliveries, setDeliveries] = useState<MaternityDelivery[]>([]);
  const [pregnancies, setPregnancies] = useState<PregnancyDossier[]>([]);
  const [cpnVisits, setCpnVisits] = useState<CPNVisit[]>([]);
  const [beds, setBeds] = useState<Bed[]>([]);
  const [showMaternityHospModal, setShowMaternityHospModal] = useState(false);
  const [maternityHospBedId, setMaternityHospBedId] = useState('');
  const [maternityHospReason, setMaternityHospReason] = useState('Surveillance post-partum / Hospitalisation Maternité');
  const [isMaternityHospitalizing, setIsMaternityHospitalizing] = useState(false);
  const [rooms, setRooms] = useState<Room[]>([]);
  const [medications, setMedications] = useState<Medication[]>([]);

  // Prescriptions & Exams Modals
  const [showDigitalPrescription, setShowDigitalPrescription] = useState(false);
  const [showLabExamForm, setShowLabExamForm] = useState(false);
  const [showLabResultsModal, setShowLabResultsModal] = useState(false);

  // Map legacy sub-menus ('labor', 'delivery', 'postpartum') to 'delivery_room'
  const normalizedActiveTab: MaternitySubMenu | 'dashboard' = useMemo(() => {
    if (activeTab === 'labor' || activeTab === 'delivery' || activeTab === 'postpartum') {
      return 'delivery_room';
    }
    return activeTab;
  }, [activeTab]);

  // Subscribe to Admissions
  useEffect(() => {
    const q = query(collection(db, 'maternity_admissions'), orderBy('createdAt', 'desc'));
    const unsub = onSnapshot(q, (snapshot) => {
      const allAdmissions = snapshot.docs.map(d => ({ id: d.id, ...d.data() } as MaternityAdmission));
      setAdmissions(allAdmissions.filter(d => belongsToTenant(d, activeTenantId)));
    });
    return () => unsub();
  }, [activeTenantId]);

  // Subscribe to Deliveries
  useEffect(() => {
    const q = query(collection(db, 'maternity_deliveries'), orderBy('createdAt', 'desc'));
    const unsub = onSnapshot(q, (snapshot) => {
      const allDeliveries = snapshot.docs.map(d => ({ id: d.id, ...d.data() } as MaternityDelivery));
      setDeliveries(allDeliveries.filter(d => belongsToTenant(d, activeTenantId)));
    });
    return () => unsub();
  }, [activeTenantId]);

  // Subscribe to Pregnancies
  useEffect(() => {
    const q = query(collection(db, 'pregnancy_dossiers'), orderBy('createdAt', 'desc'));
    const unsub = onSnapshot(q, (snapshot) => {
      const allPregnancies = snapshot.docs.map(d => ({ id: d.id, ...d.data() } as PregnancyDossier));
      setPregnancies(allPregnancies.filter(d => belongsToTenant(d, activeTenantId)));
    });
    return () => unsub();
  }, [activeTenantId]);

  // Subscribe to CPN Visits for Dashboard Metrics
  useEffect(() => {
    const q = query(collection(db, 'cpn_visits'), orderBy('date', 'desc'));
    const unsub = onSnapshot(q, (snapshot) => {
      const allVisits = snapshot.docs.map(d => ({ id: d.id, ...d.data() } as CPNVisit));
      setCpnVisits(allVisits.filter(d => belongsToTenant(d, activeTenantId)));
    }, (err) => {
      console.warn('Error loading CPN visits in Maternity dashboard:', err);
    });
    return () => unsub();
  }, [activeTenantId]);

  // Subscribe to Beds & Rooms
  useEffect(() => {
    const unsubBeds = onSnapshot(collection(db, 'beds'), (snapshot) => {
      const allBeds = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as Bed));
      setBeds(allBeds.filter(b => belongsToTenant(b, activeTenantId)));
    });
    const unsubRooms = onSnapshot(collection(db, 'rooms'), (snapshot) => {
      const allRooms = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as Room));
      setRooms(allRooms.filter(r => belongsToTenant(r, activeTenantId)));
    });
    return () => {
      unsubBeds();
      unsubRooms();
    };
  }, [activeTenantId]);

  // Filter beds for Maternity
  const maternityBeds = useMemo(() => {
    return (beds || []).filter(b => b.category === 'materniter' || b.category === 'all');
  }, [beds]);

  // Filter waiting queue for maternity patients: STRICTLY current tenant + CPN & Accouchement (Gynecology is routed to Consultation)
  const maternityQueue = useMemo(() => {
    return (waitingQueue || []).filter(p => {
      if (!belongsToTenant(p, activeTenantId)) return false;
      const motifLbl = (p.motifLabel || '').toLowerCase();
      const spec = (p.speciality || '').toLowerCase();
      const svc = (p.service || '').toLowerCase();
      const qName = (p.queueName || '').toLowerCase();

      // Exclude gynecological consultations from maternity queue (handled in Consultation module)
      if (motifLbl.includes('gynéco') || spec.includes('gynéco') || qName.includes('gynéco')) {
        return false;
      }

      const isMaternity = 
        p.serviceId === 'SRV-MATERNITE' || 
        svc === 'maternité' || 
        p.motif === 'MATERNITE' ||
        spec.includes('matern') ||
        spec.includes('obstétri') ||
        spec.includes('cpn') ||
        qName.includes('matern') ||
        motifLbl.includes('accouchement') ||
        motifLbl.includes('matern') ||
        motifLbl.includes('cpn') ||
        motifLbl.includes('travail') ||
        motifLbl.includes('césarienne');

      if (p.isAppointment || p.appointmentId) {
        const pSt = String(p.paymentStatus || '').toUpperCase();
        const caisseCleared = Boolean(p.isFreeFollowUp) || ['PAID', 'SOLDE', 'PAYE', 'PAYÉ', 'VALIDE', 'EXONERE', 'ASSURANCE', 'PEC', 'TIERS_PAYANT'].includes(pSt);
        return isMaternity && p.status === 'waiting' && caisseCleared;
      }

      return isMaternity && p.status !== 'in_consultation';
    });
  }, [waitingQueue, activeTenantId]);

  // Distinct Harmonized Dashboard Metrics (Consolidated Non-Redundant KPIs)
  const activePregnanciesCount = useMemo(() => {
    return (pregnancies || []).filter(p => p.status !== 'TERMINEE').length;
  }, [pregnancies]);

  const todayCpnCount = useMemo(() => {
    const todayStr = new Date().toISOString().slice(0, 10);
    return (cpnVisits || []).filter(v => (v.date || '').startsWith(todayStr)).length;
  }, [cpnVisits]);

  const monthlyDeliveriesCount = useMemo(() => {
    const currentMonthStr = new Date().toISOString().slice(0, 7);
    return (deliveries || []).filter(d => (d.deliveryDate || d.createdAt || '').slice(0, 7) === currentMonthStr).length;
  }, [deliveries]);

  const maternityEmergenciesCount = useMemo(() => {
    const queueEmergencies = (maternityQueue || []).filter(p => 
      p.priority === 'URGENT' || 
      p.priority === 'EMERGENCY' || 
      p.isEmergency || 
      (p.motifLabel || p.motif || '').toLowerCase().includes('urgence') ||
      (p.motifLabel || p.motif || '').toLowerCase().includes('saignement') ||
      (p.motifLabel || p.motif || '').toLowerCase().includes('hémorragie')
    ).length;

    const admissionEmergencies = (admissions || []).filter(a => 
      a.isEmergency || 
      a.priority === 'URGENT' || 
      a.priority === 'EMERGENCY' ||
      (a.motif || '').toLowerCase().includes('urgence') ||
      (a.status === 'En travail' && (a.dilation || 0) >= 8)
    ).length;

    return queueEmergencies + admissionEmergencies;
  }, [maternityQueue, admissions]);

  // Load pharmacy inventory for prescription tool - strict tenant isolation, ZERO dummy data
  useEffect(() => {
    const unsubMeds = onSnapshot(collection(db, 'pharmacy_inventory'), (snap) => {
      const list = snap.docs
        .map(doc => {
          const d = doc.data();
          return {
            id: doc.id,
            ...d,
            name: d.name || d.nomCommercial || d.nom,
            dosage: d.dosage || (d.dosageValeur ? `${d.dosageValeur} ${d.dosageUnite || ''}`.trim() : ''),
            price: parseFloat(d.price) || parseFloat(d.prixVente) || 0,
            stock: parseInt(d.stock) || parseInt(d.quantite) || parseInt(d.unitesParConditionnement) || 0,
            quantityPerBox: parseInt(d.unitesParConditionnement) || 1,
            forms: d.forms || (d.formeGalenique ? [d.formeGalenique] : ['Comprimé'])
          } as Medication;
        })
        .filter(med => belongsToTenant(med, activeTenantId));
      setMedications(list);
    });
    return () => unsubMeds();
  }, [activeTenantId]);

  // Handlers from WaitingRoomTab
  const handleSelectPatientForCpn = (patient: any) => {
    setSelectedPatient(patient);
    setActiveTab('cpn');
  };

  const handleSelectPatientForDelivery = (patient: any) => {
    setSelectedPatient(patient);
    setActiveTab('delivery_room');
  };

  // Convert selectedPatient to standard Patient format for digital prescription
  const prescriptionPatient: Patient | null = useMemo(() => {
    if (!selectedPatient) return null;
    return {
      id: selectedPatient.patientId || selectedPatient.id,
      firstName: selectedPatient.firstName || selectedPatient.patientName?.split(' ').slice(1).join(' ') || '',
      lastName: selectedPatient.lastName || selectedPatient.patientName?.split(' ')[0] || 'Patiente',
      birthDate: '1995-01-01',
      gender: 'F',
      phone: selectedPatient.phone || '',
      residence: selectedPatient.residence || '',
      emergencyContact: '',
      emergencyPhone: '',
      maritalStatus: 'MARIE'
    };
  }, [selectedPatient]);

  return (
    <div className={`h-screen md:h-[calc(100vh-8px)] flex flex-col overflow-hidden p-3 sm:p-5 font-sans ${theme === 'dark' ? 'bg-transparent text-zinc-100' : 'bg-transparent text-slate-900'}`}>
      {/* Universal MicroHeader with 5 tabs conforming to Section 1 & Section 17 */}
      <MicroHeader
        icon={Baby}
        breadcrumbs={[
          { label: 'Maternité', onClick: () => setActiveTab('dashboard') },
          { 
            label: normalizedActiveTab === 'dashboard' ? 'Tableau de Bord' :
                   normalizedActiveTab === 'waiting_room' ? 'Salle d\'Attente' :
                   normalizedActiveTab === 'cpn' ? 'Espace CPN' :
                   normalizedActiveTab === 'delivery_room' ? 'Salle d\'Accouchement' : 'Historique Obstétrical',
            active: true
          }
        ]}
        onHomeClick={onBackToDashboard}
        onBackClick={normalizedActiveTab !== 'dashboard' ? () => setActiveTab('dashboard') : undefined}
        user={{ name: user?.name || 'Maternité' }}
        theme={theme}
        actions={
          <div className="flex items-center gap-1.5 overflow-x-auto">
            <button
              onClick={() => setActiveTab('dashboard')}
              data-guide-title="Tableau de Bord Maternité"
              data-guide-desc="Vue synthétique des grossesses suivies, consultations prénatales (CPN) du jour et accouchements du mois."
              className={`px-3 py-1.5 rounded-xl font-semibold text-xs transition-colors cursor-pointer flex items-center gap-1.5 ${
                normalizedActiveTab === 'dashboard' 
                  ? 'bg-pink-600 text-white shadow-xs' 
                  : theme === 'dark'
                  ? 'bg-slate-800/80 border border-slate-700/80 text-slate-300 hover:bg-slate-800'
                  : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
              }`}
            >
              Dashboard
            </button>

            <button
              onClick={() => setActiveTab('waiting_room')}
              data-guide-title="Salle d'Attente Maternité"
              data-guide-desc="File des patientes orientées vers la maternité pour consultation prénatale, suivi ou admission."
              className={`px-3 py-1.5 rounded-xl font-semibold text-xs transition-colors cursor-pointer flex items-center gap-1.5 ${
                normalizedActiveTab === 'waiting_room' 
                  ? 'bg-pink-600 text-white shadow-xs' 
                  : theme === 'dark'
                  ? 'bg-slate-800/80 border border-slate-700/80 text-slate-300 hover:bg-slate-800'
                  : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
              }`}
            >
              <Users size={13} />
              Salle d'Attente
              {maternityQueue.length > 0 && (
                <span className="px-1.5 py-0.2 bg-pink-500/20 text-pink-500 rounded-full text-[11px] font-bold">
                  {maternityQueue.length}
                </span>
              )}
            </button>

            <button
              onClick={() => setActiveTab('cpn')}
              data-guide-title="Espace CPN (Suivi Prénatal)"
              data-guide-desc="Gestion des carnets de grossesse, visites CPN1 à CPN4+, échographies, bilans et risques obstétricaux."
              className={`px-3 py-1.5 rounded-xl font-semibold text-xs transition-colors cursor-pointer flex items-center gap-1.5 ${
                normalizedActiveTab === 'cpn' 
                  ? 'bg-pink-600 text-white shadow-xs' 
                  : theme === 'dark'
                  ? 'bg-slate-800/80 border border-slate-700/80 text-slate-300 hover:bg-slate-800'
                  : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
              }`}
            >
              <Stethoscope size={13} />
              Espace CPN
            </button>

            <button
              onClick={() => setActiveTab('delivery_room')}
              data-guide-title="Salle d'Accouchement & Partogramme"
              data-guide-desc="Suivi du travail obstétrical, partogramme, enregistrement de l'accouchement et des constantes du nouveau-né (APGAR)."
              className={`px-3 py-1.5 rounded-xl font-semibold text-xs transition-colors cursor-pointer flex items-center gap-1.5 ${
                normalizedActiveTab === 'delivery_room' 
                  ? 'bg-pink-600 text-white shadow-xs' 
                  : theme === 'dark'
                  ? 'bg-slate-800/80 border border-slate-700/80 text-slate-300 hover:bg-slate-800'
                  : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
              }`}
            >
              <Baby size={13} />
              Salle d'Accouchement
              {(admissions || []).filter(a => a.status === 'En travail').length > 0 && (
                <span className="px-1.5 py-0.2 bg-pink-500/20 text-pink-500 rounded-full text-[11px] font-bold">
                  {(admissions || []).filter(a => a.status === 'En travail').length}
                </span>
              )}
            </button>

            <button
              onClick={() => setActiveTab('appointments' as any)}
              data-guide-title="Rendez-vous Maternité"
              data-guide-desc="Calendrier des prochains rendez-vous CPN et suivis post-partum avec rappels WhatsApp."
              className={`px-3 py-1.5 rounded-xl font-semibold text-xs transition-colors cursor-pointer flex items-center gap-1.5 ${
                (normalizedActiveTab as string) === 'appointments' 
                  ? 'bg-pink-600 text-white shadow-xs' 
                  : theme === 'dark'
                  ? 'bg-slate-800/80 border border-slate-700/80 text-slate-300 hover:bg-slate-800'
                  : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
              }`}
            >
              <Calendar size={13} />
              Rendez-vous
            </button>

            <button
              onClick={() => setActiveTab('history')}
              data-guide-title="Historique Obstétrical"
              data-guide-desc="Archives des grossesses clôturées et registres d'accouchements de la maternité."
              className={`px-3 py-1.5 rounded-xl font-semibold text-xs transition-colors cursor-pointer flex items-center gap-1.5 ${
                normalizedActiveTab === 'history' 
                  ? 'bg-pink-600 text-white shadow-xs' 
                  : theme === 'dark'
                  ? 'bg-slate-800/80 border border-slate-700/80 text-slate-300 hover:bg-slate-800'
                  : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
              }`}
            >
              <History size={13} />
              Historique
            </button>

            {/* Quick prescriptions buttons when patient is active */}
            {selectedPatient && (
              <div className="flex items-center gap-1 pl-2 border-l border-slate-200">
                <button 
                  onClick={() => setShowLabExamForm(true)}
                  data-guide-title="Prescrire un Bilan Labo"
                  data-guide-desc="Envoie directement une demande d'examens biologiques au Laboratoire pour la patiente sélectionnée."
                  className="p-1.5 bg-blue-50 text-blue-600 rounded-xl hover:bg-blue-100 transition-all cursor-pointer"
                  title="Prescrire un bilan ou examen labo"
                >
                  <Beaker size={14} />
                </button>
                <button
                  onClick={() => setShowLabResultsModal(true)}
                  data-guide-title="Résultats de Laboratoire"
                  data-guide-desc="Affiche les bulletins d'examens biologiques publiés pour la patiente sélectionnée."
                  className="px-2.5 py-1 bg-purple-50 text-purple-700 border border-purple-200 rounded-xl hover:bg-purple-100 transition-all cursor-pointer flex items-center gap-1 text-[11px] font-black"
                  title="Consulter les résultats d'examens de laboratoire"
                >
                  <Beaker size={13} />
                  <span>Résultats Labo</span>
                </button>
                <button 
                  onClick={() => setShowDigitalPrescription(true)}
                  data-guide-title="Ordonnance Numérique"
                  data-guide-desc="Rédige une ordonnance médicamenteuse transmise instantanément à la Pharmacie."
                  className="p-1.5 bg-indigo-50 text-indigo-700 rounded-xl hover:bg-indigo-100 transition-all cursor-pointer"
                  title="Prescrire une ordonnance"
                >
                  <Pill size={14} />
                </button>
                <button
                  onClick={() => {
                    const pids = [selectedPatient.id, selectedPatient.patientId, (selectedPatient as any).dmeId].filter(Boolean) as string[];
                    const occupiedBed = beds.find(
                      b => !isBedLibre(b.status) && ((b.patientId && pids.includes(b.patientId)) || ((b as any).patientDme && pids.includes((b as any).patientDme)))
                    );
                    if (occupiedBed && String(occupiedBed.status || '').toUpperCase().includes('OCCUP')) {
                      const rName = occupiedBed.roomName || rooms.find(r => r.id === occupiedBed.roomId)?.name || 'Chambre';
                      alert(`❌ Ce patient est déjà hospitalisé (${rName} - ${occupiedBed.name}).`);
                      return;
                    }
                    setMaternityHospBedId('');
                    setShowMaternityHospModal(true);
                  }}
                  data-guide-title="Hospitaliser la Patiente"
                  data-guide-desc="Assigne directement un lit libre en maternité ou hospitalisation à la patiente active."
                  className="px-2.5 py-1 bg-indigo-50 text-indigo-700 border border-indigo-200 rounded-xl hover:bg-indigo-100 transition-all cursor-pointer flex items-center gap-1 text-[11px] font-black"
                  title="Hospitaliser la patiente sur un lit libre"
                >
                  <BedDouble size={13} />
                  <span>Hospitaliser</span>
                </button>
              </div>
            )}
          </div>
        }
      />

      <main className="flex-1 min-h-0 overflow-y-auto custom-scrollbar mt-3">
        {/* VIEW 1: DASHBOARD MATERNITÉ V1 */}
        {normalizedActiveTab === 'dashboard' && (
          <div className="space-y-6">
            <ModuleDashboard 
              theme={theme}
              moduleName="Maternité"
              moduleIcon={Baby}
              accentColor="text-pink-600"
              stats={[
                {
                  title: "Grossesses en cours",
                  value: activePregnanciesCount.toString().padStart(2, '0'),
                  icon: Calendar,
                  color: "bg-pink-600",
                  subtext: "Dossiers obstétricaux actifs",
                  onClick: () => setActiveTab('cpn')
                },
                {
                  title: "CPN du jour",
                  value: todayCpnCount.toString().padStart(2, '0'),
                  icon: Stethoscope,
                  color: "bg-purple-600",
                  subtext: "Consultations ce jour",
                  onClick: () => setActiveTab('cpn')
                },
                {
                  title: "Accouchements du mois",
                  value: monthlyDeliveriesCount.toString().padStart(2, '0'),
                  icon: Baby,
                  color: "bg-emerald-600",
                  subtext: new Date().toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' }),
                  onClick: () => setActiveTab('delivery_room')
                },
                {
                  title: "Urgences Maternité",
                  value: maternityEmergenciesCount.toString().padStart(2, '0'),
                  icon: AlertTriangle,
                  color: "bg-rose-600",
                  subtext: "Prise en charge prioritaire",
                  onClick: () => setActiveTab('waiting_room')
                }
              ]}
            >
              {/* Real Active Admissions Table */}
              <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden">
                <div className="px-4 py-3 border-b border-slate-100 bg-slate-50/50 flex justify-between items-center">
                  <h3 className="font-bold text-slate-900 text-sm flex items-center gap-2">
                    <Activity size={16} className="text-pink-600" />
                    Parturientes Actives en Maternité
                  </h3>
                  <button 
                    onClick={() => setActiveTab('delivery_room')} 
                    className="text-xs font-bold text-pink-600 hover:underline"
                  >
                    Voir Salle d'Accouchement
                  </button>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left">
                    <thead className="bg-slate-50 border-b border-slate-100">
                      <tr>
                        <th className="px-6 py-3.5 text-[10px] font-black text-slate-400 uppercase tracking-widest">Parturiente</th>
                        <th className="px-6 py-3.5 text-[10px] font-black text-slate-400 uppercase tracking-widest">Terme</th>
                        <th className="px-6 py-3.5 text-[10px] font-black text-slate-400 uppercase tracking-widest">Lit / Salle</th>
                        <th className="px-6 py-3.5 text-[10px] font-black text-slate-400 uppercase tracking-widest">Dilatation / BCF</th>
                        <th className="px-6 py-3.5 text-[10px] font-black text-slate-400 uppercase tracking-widest">Statut</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-xs">
                      {admissions.slice(0, 6).map((adm) => (
                        <tr 
                          key={adm.id} 
                          onClick={() => setActiveTab('delivery_room')}
                          className="hover:bg-slate-50 transition-colors cursor-pointer"
                        >
                          <td className="px-6 py-4">
                            <p className="font-bold text-slate-900">{adm.patientName}</p>
                            <p className="text-[10px] text-slate-400 font-mono">Dossier N° {adm.patientDossierNum || adm.patientId}</p>
                          </td>
                          <td className="px-6 py-4 font-semibold text-slate-700">
                            {adm.gestationalAge || 'À terme'}
                          </td>
                          <td className="px-6 py-4">
                            <span className="font-bold text-purple-700 bg-purple-50 px-2 py-0.5 rounded-md">
                              {adm.bedId || 'Non assigné'}
                            </span>
                          </td>
                          <td className="px-6 py-4">
                            <span className="font-bold text-pink-600">{adm.dilation ? `${adm.dilation} cm` : '-'}</span>
                            <span className="text-slate-400 mx-1">•</span>
                            <span className="font-bold text-emerald-600">{adm.bcf ? `${adm.bcf} bpm` : '-'}</span>
                          </td>
                          <td className="px-6 py-4">
                            <span className={`px-2.5 py-1 rounded-full text-[10px] font-black uppercase ${
                              adm.status === 'En travail' ? 'bg-pink-100 text-pink-700' :
                              adm.status === 'Accouchement réalisé' ? 'bg-emerald-100 text-emerald-700' :
                              'bg-purple-100 text-purple-700'
                            }`}>
                              {adm.status}
                            </span>
                          </td>
                        </tr>
                      ))}
                      {admissions.length === 0 && (
                        <tr>
                          <td colSpan={5} className="px-6 py-12 text-center text-slate-400 italic">
                            Aucune patiente en cours d'admission ou de travail.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </ModuleDashboard>
          </div>
        )}

        {/* VIEW 2: SALLE D'ATTENTE */}
        {normalizedActiveTab === 'waiting_room' && (
          <WaitingRoomTab
            user={user}
            queue={maternityQueue}
            waitingQueue={maternityQueue}
            onStartCpn={handleSelectPatientForCpn}
            onStartAdmission={handleSelectPatientForDelivery}
            onSelectPatientForCpn={handleSelectPatientForCpn}
            onSelectPatientForDelivery={handleSelectPatientForDelivery}
            onOpenDossier={handleSelectPatientForCpn}
            theme={theme}
          />
        )}

        {/* VIEW 2B: RENDEZ-VOUS MATERNITÉ */}
        {(normalizedActiveTab as string) === 'appointments' && (
          <Appointments
            user={user}
            establishment={establishment}
            moduleFilter="MATERNITE"
            onStartConsultation={(rdv) => {
              handleSelectPatientForCpn({
                id: rdv.patientId || rdv.id,
                patientId: rdv.patientId || rdv.id,
                firstName: rdv.firstName || '',
                lastName: rdv.lastName || rdv.patient || 'Patiente',
                age: rdv.age || 28,
                gender: 'F',
                motif: rdv.reason || 'CPN'
              });
            }}
          />
        )}

        {/* VIEW 3: ESPACE CPN */}
        {normalizedActiveTab === 'cpn' && (
          <CpnTab
            user={user}
            initialPatient={selectedPatient}
            onClearInitialPatient={() => setSelectedPatient(null)}
            onAdmitForDelivery={(patient) => {
              setSelectedPatient(patient);
              setActiveTab('delivery_room');
            }}
            theme={theme}
          />
        )}

        {/* VIEW 4: SALLE D'ACCOUCHEMENT */}
        {normalizedActiveTab === 'delivery_room' && (
          <DeliveryRoomTab
            user={user}
            maternityBeds={maternityBeds}
            rooms={rooms}
            initialPatient={selectedPatient}
            onClearInitialPatient={() => setSelectedPatient(null)}
            theme={theme}
          />
        )}

        {/* VIEW 5: HISTORIQUE OBSTÉTRICAL */}
        {normalizedActiveTab === 'history' && (
          <ObstetricalHistoryTab
            user={user}
            theme={theme}
          />
        )}
      </main>

      {/* Global Digital Prescription Modal */}
      {showDigitalPrescription && prescriptionPatient && (
        <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl w-full max-w-6xl h-[90vh] flex flex-col overflow-hidden shadow-2xl">
            <DigitalPrescription 
              onCancel={() => setShowDigitalPrescription(false)}
              onValidate={async (ordonnance) => {
                try {
                  const ordId = `ORD-${Date.now()}`;
                  await setDoc(doc(db, 'prescriptions', ordId), sanitizeData({
                    ...ordonnance,
                    id: ordId,
                    patientId: prescriptionPatient.id,
                    sourceService: 'MATERNITE'
                  }));
                  setShowDigitalPrescription(false);
                } catch (error) {
                  console.error("Erreur enregistrement ordonnance:", error);
                }
              }}
              patient={prescriptionPatient}
              prescripteur={user}
              medications={medications}
            />
          </div>
        </div>
      )}

      {/* Global Lab Exam Request Modal */}
      {showLabExamForm && prescriptionPatient && (
        <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden shadow-2xl">
            <LabExamRequestForm
              patientId={prescriptionPatient.id}
              patientName={`${prescriptionPatient.lastName} ${prescriptionPatient.firstName}`}
              patientAge={prescriptionPatient.age ? `${prescriptionPatient.age} ans` : '28 ans'}
              patientBirthDate={prescriptionPatient.birthDate}
              patientSex="F"
              patientDossier={prescriptionPatient.id}
              isPregnant={true}
              prescriberId={user?.id || 'maternity_doc'}
              prescriberName={user?.name || 'Sage-femme / Obstétricien'}
              requestingService="Maternité"
              onClose={() => setShowLabExamForm(false)}
              onSave={async (request) => {
                const reqId = `REQ-${Date.now()}`;
                const isAllExempt = (request.exams || []).length > 0 && Number(request.totalAmount || 0) === 0;
                const newRequest: LabExamRequest = {
                  ...request,
                  id: reqId,
                  date: new Date().toISOString(),
                  status: 'en attente',
                  billingStatus: isAllExempt ? 'exonéré' : 'pending',
                  isExonerated: isAllExempt,
                };
                await setDoc(doc(db, 'lab_requests', reqId), sanitizeData(stampTenantData(newRequest, user, establishment)));
                setShowLabExamForm(false);
              }}
            />
          </div>
        </div>
      )}
      {/* Maternity Hospitalisation Modal (Lits Libres) */}
      {showMaternityHospModal && selectedPatient && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl w-full max-w-lg p-6 shadow-2xl border border-slate-200 space-y-5">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-lg font-black text-slate-900">Hospitaliser — {selectedPatient.lastName} {selectedPatient.firstName}</h3>
                <p className="text-xs text-slate-500 font-medium">Sélectionnez un lit libre pour assigner la patiente</p>
              </div>
              <button onClick={() => setShowMaternityHospModal(false)} className="p-2 text-slate-400 hover:text-slate-600 rounded-xl cursor-pointer">✕</button>
            </div>
            <div className="space-y-3">
              <div>
                <label className="block text-[10px] font-black text-slate-500 uppercase tracking-wider mb-1">Lits Libres Disponibles *</label>
                <select
                  value={maternityHospBedId}
                  onChange={(e) => setMaternityHospBedId(e.target.value)}
                  className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-900 outline-none focus:border-indigo-500"
                >
                  <option value="">-- Choisir un lit libre --</option>
                  {beds.filter(b => isBedLibre(b.status)).map(b => {
                    const rName = b.roomName || rooms.find(r => r.id === b.roomId)?.name || 'Chambre';
                    const rate = Number(b.dailyRate ?? b.tarifJournalier ?? 0);
                    return (
                      <option key={b.id} value={b.id}>
                        {b.wardName ? `${b.wardName} • ` : ''}{rName} — {b.name}{rate > 0 ? ` (${rate.toLocaleString()} FCFA/jour)` : ''}
                      </option>
                    );
                  })}
                </select>
              </div>
              <div>
                <label className="block text-[10px] font-black text-slate-500 uppercase tracking-wider mb-1">Motif d'hospitalisation</label>
                <input
                  type="text"
                  value={maternityHospReason}
                  onChange={(e) => setMaternityHospReason(e.target.value)}
                  className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-900 outline-none focus:border-indigo-500"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowMaternityHospModal(false)}
                className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold cursor-pointer"
              >
                Annuler
              </button>
              <button
                type="button"
                disabled={!maternityHospBedId || isMaternityHospitalizing}
                onClick={async () => {
                  if (!maternityHospBedId || !selectedPatient) return;
                  if (!(selectedPatient as any).__hospTransferConfirmed) {
                    setSelectedPatient({ ...selectedPatient, __pendingHospConfirm: true } as any);
                    return;
                  }
                  setIsMaternityHospitalizing(true);
                  try {
                    const chosenBed = beds.find(b => b.id === maternityHospBedId);
                    const chosenRoom = rooms.find(r => r.id === chosenBed?.roomId);
                    const dailyRate = resolveBedEffectiveRate(chosenBed as any, chosenRoom);
                    const nowIso = new Date().toISOString();
                    const fullName = `${selectedPatient.lastName || ''} ${selectedPatient.firstName || ''}`.trim();
                    const resolvedVisiteId = (selectedPatient as any).visite_id || '';
                    const inpId = `INP-${Date.now()}`;
                    const inpatientPayload = {
                      id: inpId,
                      visite_id: resolvedVisiteId,
                      patientId: selectedPatient.id,
                      patientName: fullName,
                      bedId: maternityHospBedId,
                      bedName: chosenBed?.name || '',
                      roomId: chosenBed?.roomId || '',
                      roomName: chosenRoom?.name || chosenBed?.roomName || '',
                      dailyRate,
                      tarifJournalier: dailyRate,
                      admissionDate: nowIso.split('T')[0],
                      admittedAt: nowIso,
                      status: 'admitted',
                      statut: 'EN_COURS',
                      doctorName: user?.name || 'Maternité',
                      doctorId: user?.id || '',
                      reason: maternityHospReason,
                      service: 'Maternité'
                    };
                    await Promise.all([
                      setDoc(doc(db, 'beds', maternityHospBedId), sanitizeData({
                        status: 'OCCUPÉ',
                        admittedAt: nowIso,
                        patientId: selectedPatient.id,
                        currentPatientId: selectedPatient.id,
                        patientName: fullName,
                        currentPatientName: fullName,
                        currentRecordId: inpId,
                        visite_id: resolvedVisiteId,
                        dailyRate,
                        tarifJournalier: dailyRate,
                        admissionDate: nowIso.split('T')[0],
                        admissionTime: new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }),
                        admissionDoctor: user?.name || 'Maternité',
                        admissionReason: maternityHospReason,
                        lastUpdated: nowIso
                      }), { merge: true }),
                      setDoc(doc(db, 'inpatient_records', inpId), sanitizeData(stampTenantData(inpatientPayload, user, establishment)))
                    ]);
                    await atomicSyncPatientTransferToHospitalisation({
                      tenantId: activeTenantId,
                      visite_id: resolvedVisiteId || undefined,
                      patientId: selectedPatient.id,
                      patientName: fullName,
                      bedId: maternityHospBedId,
                      roomName: chosenRoom?.name || chosenBed?.roomName || 'Chambre',
                      bedName: chosenBed?.name || 'Lit',
                      user,
                      establishment,
                    });
                    syncInpatientProRataBilling({
                      record: inpatientPayload,
                      user,
                      establishment,
                    }).catch(() => {});
                    setShowMaternityHospModal(false);
                    window.dispatchEvent(new CustomEvent('app-notification', {
                      detail: `Patiente ${fullName} hospitalisée sur ${chosenBed?.name || 'le lit sélectionné'}.`
                    }));
                  } catch (err) {
                    console.error('Erreur hospitalisation Maternité:', err);
                  } finally {
                    setIsMaternityHospitalizing(false);
                  }
                }}
                className="px-5 py-2 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white rounded-xl text-xs font-black uppercase tracking-wider cursor-pointer"
              >
                {isMaternityHospitalizing ? 'Affectation...' : 'Confirmer Hospitalisation'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Consultation Détaillée des Résultats Labo Maternité */}
      {showLabResultsModal && selectedPatient && (
        <div className="fixed inset-0 z-[120] bg-slate-950/60 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-150">
          <div className="bg-white rounded-3xl border border-slate-200 w-full max-w-3xl max-h-[88vh] shadow-2xl flex flex-col overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-100 bg-slate-50 flex items-center justify-between">
              <div>
                <h3 className="text-base font-black text-slate-900">Examens Laboratoire — Maternité</h3>
                <p className="text-xs font-bold text-slate-500">
                  Patiente : {selectedPatient.lastName} {selectedPatient.firstName}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowLabResultsModal(false)}
                className="p-2 rounded-xl bg-white border border-slate-200 text-slate-500 hover:text-rose-600 cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>
            <div className="p-5 overflow-y-auto custom-scrollbar">
              <LiveLabResultsPanel
                patientIds={[selectedPatient.id, selectedPatient.patientId, (selectedPatient as any).dmeId].filter(Boolean) as string[]}
                visiteId={(selectedPatient as any).visite_id}
                user={user}
                compact
              />
            </div>
          </div>
        </div>
      )}
      <TransferConfirmationModal
        isOpen={Boolean(showMaternityHospModal && selectedPatient && (selectedPatient as any).__pendingHospConfirm)}
        patientName={selectedPatient ? `${selectedPatient.lastName || ''} ${selectedPatient.firstName || ''}`.trim() : 'Patiente'}
        currentLocationLabel="Maternité"
        targetServiceLabel={`Hospitalisation${maternityHospBedId ? ` (${beds.find((b) => b.id === maternityHospBedId)?.name || 'Lit'})` : ''}`}
        isConfirming={isMaternityHospitalizing}
        onCancel={() => {
          if (selectedPatient && !isMaternityHospitalizing) {
            setSelectedPatient({ ...selectedPatient, __pendingHospConfirm: false } as any);
          }
        }}
        onConfirm={async () => {
          if (!maternityHospBedId || !selectedPatient || isMaternityHospitalizing) return;
          setIsMaternityHospitalizing(true);
          try {
            const chosenBed = beds.find(b => b.id === maternityHospBedId);
            const chosenRoom = rooms.find(r => r.id === chosenBed?.roomId);
            const dailyRate = resolveBedEffectiveRate(chosenBed as any, chosenRoom);
            const nowIso = new Date().toISOString();
            const fullName = `${selectedPatient.lastName || ''} ${selectedPatient.firstName || ''}`.trim();
            const resolvedVisiteId = (selectedPatient as any).visite_id || '';
            const inpId = `INP-${Date.now()}`;
            const inpatientPayload = {
              id: inpId,
              visite_id: resolvedVisiteId,
              patientId: selectedPatient.id,
              patientName: fullName,
              bedId: maternityHospBedId,
              bedName: chosenBed?.name || '',
              roomId: chosenBed?.roomId || '',
              roomName: chosenRoom?.name || chosenBed?.roomName || '',
              dailyRate,
              tarifJournalier: dailyRate,
              admissionDate: nowIso.split('T')[0],
              admittedAt: nowIso,
              status: 'admitted',
              statut: 'EN_COURS',
              doctorName: user?.name || 'Maternité',
              doctorId: user?.id || '',
              reason: maternityHospReason,
              service: 'Maternité'
            };
            await Promise.all([
              setDoc(doc(db, 'beds', maternityHospBedId), sanitizeData({
                status: 'OCCUPÉ',
                admittedAt: nowIso,
                patientId: selectedPatient.id,
                currentPatientId: selectedPatient.id,
                patientName: fullName,
                currentPatientName: fullName,
                currentRecordId: inpId,
                visite_id: resolvedVisiteId,
                dailyRate,
                tarifJournalier: dailyRate,
                admissionDate: nowIso.split('T')[0],
                admissionTime: new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }),
                admissionDoctor: user?.name || 'Maternité',
                admissionReason: maternityHospReason,
                lastUpdated: nowIso
              }), { merge: true }),
              setDoc(doc(db, 'inpatient_records', inpId), sanitizeData(stampTenantData(inpatientPayload, user, establishment)))
            ]);
            await atomicSyncPatientTransferToHospitalisation({
              tenantId: activeTenantId,
              visite_id: resolvedVisiteId || undefined,
              patientId: selectedPatient.id,
              patientName: fullName,
              bedId: maternityHospBedId,
              roomName: chosenRoom?.name || chosenBed?.roomName || 'Chambre',
              bedName: chosenBed?.name || 'Lit',
              user,
              establishment,
            });
            syncInpatientProRataBilling({
              record: inpatientPayload,
              user,
              establishment,
            }).catch(() => {});
            setSelectedPatient({ ...selectedPatient, __pendingHospConfirm: false, __hospTransferConfirmed: true } as any);
            setShowMaternityHospModal(false);
            window.dispatchEvent(new CustomEvent('app-notification', {
              detail: `Patiente ${fullName} hospitalisée sur ${chosenBed?.name || 'le lit sélectionné'}.`
            }));
          } catch (err) {
            console.error('Erreur hospitalisation Maternité:', err);
          } finally {
            setIsMaternityHospitalizing(false);
          }
        }}
      />
    </div>
  );
};

export default Maternity;
