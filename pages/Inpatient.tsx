import React, { useState, useEffect, useMemo } from 'react';
import { 
  BedDouble, Calendar, Activity, Clock, Bell, Plus, 
  ArrowLeft, Pill, Home, ClipboardList, UserPlus, 
  CheckCircle, X, Search, User, ShieldAlert, Sparkles 
} from 'lucide-react';
import { Bed, Room, User as UserType, InpatientSubMenu, PaymentRequest } from '../types';
import { db, sanitizeData } from '../src/firebase';
import { MicroHeader } from '../components/common/MicroHeader';
import { 
  collection, onSnapshot, query, where, doc, 
  getDocs, writeBatch 
} from 'firebase/firestore';

import { BedsOverviewTab } from './inpatient/BedsOverviewTab';
import { PatientBedWorkspace } from './inpatient/PatientBedWorkspace';
import { AdmissionRequestsTab } from './inpatient/AdmissionRequestsTab';
import { StayHistoryTab } from './inpatient/StayHistoryTab';
import { BedAdmissionModal } from './inpatient/BedAdmissionModal';
import { BedDischargeModal } from './inpatient/BedDischargeModal';
import { useSettings } from '../hooks/useSettings';
import {
  OPEN_INPATIENT_FILE_EVENT,
  OPEN_INPATIENT_STORAGE_KEY,
  reconcileHospitalisationSplitBrain,
} from '../src/utils/patientAtomicity';
import { getActiveTenantId, belongsToTenant, stampTenantData } from '../src/utils/tenant';
import { isBedLibre, isBedOccupe } from '../src/utils/hospitalisation';

interface InpatientProps {
  user?: UserType;
  paymentRequests?: PaymentRequest[];
  setPaymentRequests?: React.Dispatch<React.SetStateAction<PaymentRequest[]>>;
  activeTab?: InpatientSubMenu | 'dashboard';
  setActiveTab?: (tab: InpatientSubMenu | 'dashboard') => void;
  onBackToDashboard: () => void;
  theme?: 'light' | 'dark';
}

const Inpatient: React.FC<InpatientProps> = ({
  user,
  paymentRequests = [],
  setPaymentRequests,
  activeTab: externalActiveTab,
  setActiveTab: externalSetActiveTab,
  onBackToDashboard,
  theme = 'light'
}) => {
  // Internal tab state with external synchronization
  const [currentTab, setCurrentTab] = useState<InpatientSubMenu>(() => {
    if (externalActiveTab && externalActiveTab !== 'dashboard') {
      return externalActiveTab as InpatientSubMenu;
    }
    return 'beds';
  });

  useEffect(() => {
    if (externalActiveTab && externalActiveTab !== 'dashboard') {
      setCurrentTab(externalActiveTab as InpatientSubMenu);
    }
  }, [externalActiveTab]);

  const handleTabChange = (tab: InpatientSubMenu) => {
    setCurrentTab(tab);
    if (externalSetActiveTab) {
      externalSetActiveTab(tab);
    }
  };

  const { establishment } = useSettings();
  const activeTenantId = useMemo(() => getActiveTenantId(user, establishment), [user, establishment]);

  // Firestore Collections
  const [beds, setBeds] = useState<Bed[]>([]);
  const [rooms, setRooms] = useState<Room[]>([]);
  const [doctors, setDoctors] = useState<UserType[]>([]);
  const [hospRequestsCount, setHospRequestsCount] = useState(0);

  // Selected Bed for "Lit de Patient" clinical tool
  const [activeBedForWorkspace, setActiveBedForWorkspace] = useState<Bed | null>(null);

  // Modals state
  const [isAdmissionModalOpen, setIsAdmissionModalOpen] = useState(false);
  const [preselectedBedId, setPreselectedBedId] = useState<string | null>(null);
  const [preselectedPatient, setPreselectedPatient] = useState<any | null>(null);

  const [isDischargeModalOpen, setIsDischargeModalOpen] = useState(false);
  const [bedForDischarge, setBedForDischarge] = useState<Bed | null>(null);

  // Reconcile any split-brain inpatient records on mount so counts match Consultation 1:1
  useEffect(() => {
    if (activeTenantId) {
      reconcileHospitalisationSplitBrain(activeTenantId).catch(() => {});
    }
  }, [activeTenantId]);

  // Direct Deep-Link Handler: open specific patient's active bed workspace when routed from Consultation > Hospi
  useEffect(() => {
    const tryOpenPendingTarget = () => {
      try {
        const raw = sessionStorage.getItem(OPEN_INPATIENT_STORAGE_KEY);
        if (!raw || beds.length === 0) return;
        const target = JSON.parse(raw) as {
          visite_id?: string;
          patientId?: string;
          bedId?: string;
          recordId?: string;
        };
        const matchedBed = beds.find(
          (b) =>
            isBedOccupe(b.status) &&
            ((target.bedId && b.id === target.bedId) ||
              (target.visite_id && (b as any).visite_id === target.visite_id) ||
              (target.patientId && (b.currentPatientId === target.patientId || (b as any).patientId === target.patientId)))
        );
        if (matchedBed) {
          sessionStorage.removeItem(OPEN_INPATIENT_STORAGE_KEY);
          setActiveBedForWorkspace(matchedBed);
          handleTabChange('patient_bed');
        }
      } catch {
        // ignore storage parse error
      }
    };

    tryOpenPendingTarget();
    window.addEventListener(OPEN_INPATIENT_FILE_EVENT, tryOpenPendingTarget);
    return () => window.removeEventListener(OPEN_INPATIENT_FILE_EVENT, tryOpenPendingTarget);
  }, [beds]);

  // Listen to Beds
  useEffect(() => {
    const unsubBeds = onSnapshot(collection(db, 'beds'), (snap) => {
      const allBeds = snap.docs.map(d => ({ id: d.id, ...d.data() } as Bed));
      const list = allBeds.filter(b => belongsToTenant(b, activeTenantId));
      setBeds(list);

      // Keep active workspace bed in sync
      if (activeBedForWorkspace) {
        const updated = list.find(b => b.id === activeBedForWorkspace.id);
        if (updated && isBedOccupe(updated.status)) {
          setActiveBedForWorkspace(updated);
        } else if (updated && !isBedOccupe(updated.status)) {
          // If the bed was liberated or moved to cleaning elsewhere, switch back to beds list
          setActiveBedForWorkspace(null);
          handleTabChange('beds');
        }
      }
    });

    return () => unsubBeds();
  }, [activeBedForWorkspace?.id, activeTenantId]);

  // Listen to Rooms
  useEffect(() => {
    const unsubRooms = onSnapshot(collection(db, 'rooms'), (snap) => {
      const allRooms = snap.docs.map(d => ({ id: d.id, ...d.data() } as Room));
      setRooms(allRooms.filter(r => belongsToTenant(r, activeTenantId)));
    });
    return () => unsubRooms();
  }, [activeTenantId]);

  // Listen to Doctors / Staff
  useEffect(() => {
    const q = query(collection(db, 'hospital_users'));
    const unsubDocs = onSnapshot(q, (snap) => {
      const allDocs = snap.docs.map(d => ({ id: d.id, ...d.data() } as UserType));
      setDoctors(allDocs.filter(d => belongsToTenant(d, activeTenantId)));
    });
    return () => unsubDocs();
  }, [activeTenantId]);

  // Listen to pending requests count
  useEffect(() => {
    const q = query(
      collection(db, 'hospitalisation_requests'), 
      where('status', '==', 'pending')
    );
    const unsubReqs = onSnapshot(q, (snap) => {
      const filtered = snap.docs.filter(d => belongsToTenant(d.data(), activeTenantId));
      setHospRequestsCount(filtered.length);
    });
    return () => unsubReqs();
  }, [activeTenantId]);

  // Hospital Beds (excluding maternity delivery beds if categorized)
  const hospitalBeds = useMemo(() => {
    return beds.filter(b => !b.category || b.category === 'hospitalisation' || b.category === 'all');
  }, [beds]);

  const availableBeds = useMemo(() => {
    return hospitalBeds.filter(b => isBedLibre(b.status));
  }, [hospitalBeds]);

  const occupiedBeds = useMemo(() => {
    return hospitalBeds.filter(b => isBedOccupe(b.status));
  }, [hospitalBeds]);

  // Seed standard default rooms & beds if collection is empty
  const handleSeedDefaultBeds = async () => {
    try {
      const batch = writeBatch(db);

      const r1 = stampTenantData({ id: `${activeTenantId}_room_101`, name: 'Chambre 101', description: 'Médecine Générale', capacity: 2 }, user, establishment);
      const r2 = stampTenantData({ id: `${activeTenantId}_room_102`, name: 'Chambre 102', description: 'Chirurgie & Surveillance', capacity: 2 }, user, establishment);
      const r3 = stampTenantData({ id: `${activeTenantId}_room_103`, name: 'Chambre 103', description: 'Soins Intensifs (USI)', capacity: 2 }, user, establishment);

      batch.set(doc(db, 'rooms', r1.id), r1);
      batch.set(doc(db, 'rooms', r2.id), r2);
      batch.set(doc(db, 'rooms', r3.id), r3);

      const defaultBeds = [
        { id: `${activeTenantId}_lit_a01`, name: 'Lit A01', roomId: r1.id, status: 'LIBRE', dailyRate: 15000, tarifJournalier: 15000, category: 'hospitalisation', service: 'Médecine Générale' },
        { id: `${activeTenantId}_lit_a02`, name: 'Lit A02', roomId: r1.id, status: 'LIBRE', dailyRate: 15000, tarifJournalier: 15000, category: 'hospitalisation', service: 'Médecine Générale' },
        { id: `${activeTenantId}_lit_b01`, name: 'Lit B01', roomId: r2.id, status: 'LIBRE', dailyRate: 20000, tarifJournalier: 20000, category: 'hospitalisation', service: 'Chirurgie' },
        { id: `${activeTenantId}_lit_b02`, name: 'Lit B02', roomId: r2.id, status: 'LIBRE', dailyRate: 20000, tarifJournalier: 20000, category: 'hospitalisation', service: 'Chirurgie' },
        { id: `${activeTenantId}_lit_c01`, name: 'Lit C01', roomId: r3.id, status: 'LIBRE', dailyRate: 35000, tarifJournalier: 35000, category: 'hospitalisation', service: 'Soins Intensifs' },
        { id: `${activeTenantId}_lit_c02`, name: 'Lit C02', roomId: r3.id, status: 'LIBRE', dailyRate: 35000, tarifJournalier: 35000, category: 'hospitalisation', service: 'Soins Intensifs' },
      ];

      defaultBeds.forEach(b => {
        batch.set(doc(db, 'beds', b.id), sanitizeData(stampTenantData({ ...b, lastUpdated: new Date().toISOString() }, user, establishment)));
      });

      await batch.commit();

      window.dispatchEvent(new CustomEvent('app-notification', {
        detail: { message: "6 lits d'hospitalisation initialisés avec succès.", type: 'success' }
      }));
    } catch (e: any) {
      console.error("Error seeding default beds:", e);
      alert("Erreur lors de l'initialisation des lits.");
    }
  };

  // Open "Occuper un lit" modal
  const handleOpenAdmissionModal = (targetBedId?: string) => {
    setPreselectedBedId(targetBedId || null);
    setPreselectedPatient(null);
    setIsAdmissionModalOpen(true);
  };

  // Auto-Redirect Guard: never land on patient_bed without an active selected bed
  useEffect(() => {
    if (currentTab === 'patient_bed' && !activeBedForWorkspace) {
      handleTabChange('beds');
    }
  }, [currentTab, activeBedForWorkspace]);

  // Open "Lit de Patient" clinical tool
  const handleOpenPatientBed = (bed: Bed) => {
    setActiveBedForWorkspace(bed);
    handleTabChange('patient_bed');
  };

  // Open "Libérer le lit" modal
  const handleOpenDischargeModal = (bed: Bed) => {
    setBedForDischarge(bed);
    setIsDischargeModalOpen(true);
  };

  // Assign bed from pending request
  const handleAssignBedFromRequest = (req: any) => {
    setPreselectedBedId(null);
    setPreselectedPatient({
      id: req.patientId,
      name: req.patientName,
      dossier: req.patientId,
      reason: req.motif || req.reason,
      service: req.service,
      priority: req.priority,
      origin: req.sourceService || 'Consultation',
      requestId: req.id
    });
    setIsAdmissionModalOpen(true);
  };

  return (
    <div className={`h-screen md:h-[calc(100vh-8px)] flex flex-col overflow-hidden p-3 sm:p-5 font-sans ${theme === 'dark' ? 'bg-transparent text-zinc-100' : 'bg-transparent text-slate-900'}`}>
      
      {/* MicroHeader Navigation */}
      <MicroHeader
        icon={BedDouble}
        breadcrumbs={[
          { label: 'Hospitalisation', onClick: () => handleTabChange('beds') },
          { 
            label: currentTab === 'beds' ? 'Gestion des Lits' :
                   currentTab === 'patient_bed' ? `Lit Patient (${activeBedForWorkspace?.name || 'Sélection'})` :
                   currentTab === 'requests' ? `Demandes (${hospRequestsCount})` :
                   currentTab === 'history' ? 'Historique des Séjours' : 'Gestion des Lits',
            active: true
          }
        ]}
        onHomeClick={onBackToDashboard}
        onBackClick={currentTab !== 'beds' ? () => handleTabChange('beds') : undefined}
        user={{ name: user?.name || 'Personnel Hospitalisation' }}
        theme={theme}
        actions={
          <div className="flex items-center gap-1.5 overflow-x-auto">
            
            {/* 1. Lits d'hospitalisation */}
            <button
              onClick={() => handleTabChange('beds')}
              data-guide-title="Plan des Lits & Chambres"
              data-guide-desc="Vue globale de tous les lits par chambre et standing (VIP, Privé, Commune) avec statut libre/occupé en temps réel."
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl font-semibold text-xs transition-all cursor-pointer ${
                currentTab === 'beds'
                  ? 'bg-blue-600 text-white shadow-xs'
                  : theme === 'dark'
                  ? 'bg-slate-800/80 border border-slate-700/80 text-slate-300 hover:bg-slate-800'
                  : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-100'
              }`}
            >
              <BedDouble size={14} />
              <span>Lits</span>
            </button>

            {/* 2. Contextual Lit de Patient tab (strictly visible only when a bed/patient is selected) */}
            {activeBedForWorkspace && (
              <button
                onClick={() => handleTabChange('patient_bed')}
                data-guide-title="Dossier Lit de Patient"
                data-guide-desc="Suivi complet du séjour hospitalier : pancarte infirmière, constantes, prescriptions, examens labo et facturation séjour."
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl font-semibold text-xs transition-all cursor-pointer ${
                  currentTab === 'patient_bed'
                    ? 'bg-blue-600 text-white shadow-xs'
                    : theme === 'dark'
                    ? 'bg-slate-800/80 border border-slate-700/80 text-slate-300 hover:bg-slate-800'
                    : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-100'
                }`}
              >
                <Activity size={14} />
                <span>Lit de Patient ({activeBedForWorkspace.name})</span>
              </button>
            )}

            {/* 3. Demandes d'admission */}
            <button
              onClick={() => handleTabChange('requests')}
              data-guide-title="Demandes d'Admission"
              data-guide-desc="Patients orientés depuis les Consultations, Urgences ou Maternité en attente d'affectation d'un lit."
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl font-semibold text-xs transition-all relative cursor-pointer ${
                currentTab === 'requests'
                  ? 'bg-amber-500 text-white shadow-xs'
                  : theme === 'dark'
                  ? 'bg-slate-800/80 border border-slate-700/80 text-slate-300 hover:bg-slate-800'
                  : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-100'
              }`}
            >
              <Bell size={14} className={hospRequestsCount > 0 ? (currentTab === 'requests' ? 'text-white' : 'text-amber-500') : 'text-slate-400'} />
              <span>Demandes ({hospRequestsCount})</span>
            </button>

            {/* 4. Historique des séjours */}
            <button
              onClick={() => handleTabChange('history')}
              data-guide-title="Historique des Séjours"
              data-guide-desc="Archives complètes des patients sortis d'hospitalisation avec durée de séjour, médecin référent et compte-rendu."
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl font-semibold text-xs transition-all cursor-pointer ${
                currentTab === 'history'
                  ? 'bg-blue-600 text-white shadow-xs'
                  : theme === 'dark'
                  ? 'bg-slate-800/80 border border-slate-700/80 text-slate-300 hover:bg-slate-800'
                  : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-100'
              }`}
            >
              <ClipboardList size={14} />
              <span>Historique</span>
            </button>

            {/* Primary Action Button: Occuper un lit */}
            <button
              onClick={() => handleOpenAdmissionModal()}
              disabled={availableBeds.length === 0}
              data-guide-title="Nouvelle Admission / Occuper un Lit"
              data-guide-desc="Ouvre le formulaire d'admission pour installer un patient dans un lit libre et déclencher le suivi hospitalier."
              className="flex items-center gap-1.5 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed text-white px-3.5 py-1.5 rounded-xl font-semibold text-xs shadow-xs transition-all cursor-pointer ml-1"
            >
              <Plus size={14} />
              <span>Occuper un Lit</span>
            </button>
          </div>
        }
      />

      {/* Main Content Area */}
      <main
        data-guide-title="Espace Hospitalisation"
        data-guide-desc="Zone interactive d'occupation des lits, gestion des admissions et suivi clinique quotidien des patients hospitalisés."
        className="flex-1 min-h-0 overflow-y-auto custom-scrollbar pt-2"
      >
        
        {/* VIEW 1: BEDS OVERVIEW (Lits disponibles & Lits occupés) */}
        {currentTab === 'beds' && (
          <BedsOverviewTab
            beds={hospitalBeds}
            rooms={rooms}
            onOpenAdmissionModal={handleOpenAdmissionModal}
            onOpenPatientBed={handleOpenPatientBed}
            onOpenDischargeModal={handleOpenDischargeModal}
            onSeedDefaultBeds={hospitalBeds.length === 0 ? handleSeedDefaultBeds : undefined}
            theme={theme}
          />
        )}

        {/* VIEW 2: OUTIL CLINIQUE « LITS DE PATIENT » (Contextual — auto-redirects if unselected) */}
        {currentTab === 'patient_bed' && activeBedForWorkspace && (
          <PatientBedWorkspace
            bed={activeBedForWorkspace}
            room={rooms.find(r => r.id === activeBedForWorkspace.roomId)}
            currentUser={user}
            onBackToBeds={() => handleTabChange('beds')}
            onOpenDischargeModal={() => handleOpenDischargeModal(activeBedForWorkspace)}
            theme={theme}
          />
        )}

        {/* VIEW 3: DEMANDES D'ADMISSION EN ATTENTE */}
        {currentTab === 'requests' && (
          <AdmissionRequestsTab
            onAssignBed={handleAssignBedFromRequest}
            availableBedsCount={availableBeds.length}
            user={user}
            establishment={establishment}
          />
        )}

        {/* VIEW 4: HISTORIQUE DES SÉJOURS */}
        {currentTab === 'history' && (
          <StayHistoryTab 
            user={user}
            establishment={establishment}
          />
        )}

      </main>

      {/* MODAL 1: OCCUPER UN LIT / ADMISSION */}
      <BedAdmissionModal
        isOpen={isAdmissionModalOpen}
        onClose={() => {
          setIsAdmissionModalOpen(false);
          setPreselectedBedId(null);
          setPreselectedPatient(null);
        }}
        availableBeds={availableBeds}
        rooms={rooms}
        doctors={doctors}
        preselectedBedId={preselectedBedId}
        preselectedPatient={preselectedPatient}
        currentUser={user}
        onSuccess={() => {
          handleTabChange('beds');
        }}
      />

      {/* MODAL 2: LIBÉRER LE LIT / SORTIE */}
      <BedDischargeModal
        isOpen={isDischargeModalOpen}
        onClose={() => {
          setIsDischargeModalOpen(false);
          setBedForDischarge(null);
        }}
        bed={bedForDischarge}
        room={rooms.find(r => r.id === bedForDischarge?.roomId)}
        currentUser={user}
        onSuccess={() => {
          if (activeBedForWorkspace?.id === bedForDischarge?.id) {
            setActiveBedForWorkspace(null);
            handleTabChange('beds');
          }
        }}
      />

    </div>
  );
};

export default Inpatient;
