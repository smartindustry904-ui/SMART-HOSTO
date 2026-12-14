
import React, { useState, useEffect, useMemo } from 'react';
import { 
  Search, UserPlus, Heart, 
  Users, Stethoscope, Beaker, 
  Activity, AlertCircle, ChevronRight,
  CheckCircle2, CreditCard, ShieldAlert, Calendar,
  Clock, UserCheck, Printer, Filter, ArrowUpDown,
  LogOut, FileText, CheckCircle, X,
  User as UserIcon, ArrowRightLeft,
  Scale, Thermometer, Info, Award, Settings,
  TrendingUp, Home, Loader2, ArrowLeft, History,
  Bed, Syringe, Sparkles, Lock, Mail, Phone, Shield, ShieldCheck, Key, Edit3, MessageSquare, Bell, XCircle
} from 'lucide-react';
import { Patient, VisitMotif, Role, User as UserType, PatientStatus, LabExamRequest, PaymentRequest, Service, MedicalAct } from '../types';
import LabExamRequestForm from '../components/LabExamRequestForm';
import { useSettings, useHospitalServices, useMedicalActs, getDefaultServices, getDefaultMedicalActs } from '../hooks/useSettings';
import { useCustomRoles } from '../hooks/useCustomRoles';
import { getUserModulePermissions, isUserAuthorizedForModule } from '../src/config/modules';
import { Avatar } from '../components/common/Avatar';
import { PrintReceiptModal, PrintableReceiptData } from '../components/common/PrintReceiptModal';
import {
  OrientationSlipModal,
  OrientationSlipData,
  sendOrientationSlipAutoWhatsApp,
} from '../components/common/OrientationSlipModal';
import {
  openVisitCycle,
  appendDestinationToVisitCycle,
  closeVisitCycle,
  findActiveVisitForPatient,
  VisitCycle,
  VisitCycleConflictError,
} from '../src/utils/visitCycle';

import { 
  collection, 
  doc, 
  setDoc, 
  getDocs, 
  getDocsFromCache,
  query, 
  where,
  orderBy, 
  limit, 
  onSnapshot,
  deleteDoc,
  updateDoc
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType, auth, sanitizeData } from '../src/firebase';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import ReceptionDashboard from '../components/ReceptionDashboard';
import PatientDeduplicationModal from '../components/PatientDeduplicationModal';
import HistoriquePatient from './reception/HistoriquePatient';
import { PatientRegistryView } from '../components/reception/PatientRegistryView';
import { Breadcrumbs } from '../components/common/Breadcrumbs';
import { MedicalStatusBadge } from '../components/common/MedicalStatusBadge';
import { MicroHeader } from '../components/common/MicroHeader';
import { getActiveTenantId, belongsToTenant, stampTenantData } from '../src/utils/tenant';
import { evaluateActExemption } from '../src/utils/actExemptionEngine';
import { syncInpatientProRataBilling } from '../src/utils/hospitalisation';
import { getApiUrl } from '../src/utils/apiConfig';
import { Partenaire, PartenaireAvantageRule } from '../src/types/partenaires';
import {
  computePartnerPricing,
  fetchActivePartnersAndRules,
  isPartnerConventionValid,
  normalizeToPartnerModuleCode,
  propagatePatientPartnerToActiveCycle,
} from '../src/utils/partenairesEngine';
import {
  detectPatientActiveLocation,
  DetectedActiveLocation,
  executeAtomicPatientTransfer,
  mapServiceNameToStage,
} from '../src/utils/patientAtomicity';
import { TransferConfirmationModal } from '../components/common/TransferConfirmationModal';

interface ReceptionProps {
  user?: UserType;
  globalWaitingQueue?: any[];
  setGlobalWaitingQueue?: React.Dispatch<React.SetStateAction<any[]>>;
  paymentRequests?: PaymentRequest[];
  setPaymentRequests?: React.Dispatch<React.SetStateAction<PaymentRequest[]>>;
  activeTab: 'dashboard' | 'triage' | 'admissions' | 'registre' | 'historique' | 'sorties' | 'demandes' | 'profil';
  setActiveTab: (tab: 'dashboard' | 'triage' | 'admissions' | 'registre' | 'historique' | 'sorties' | 'demandes' | 'profil') => void;
  onBackToDashboard: () => void;
  theme?: 'light' | 'dark';
}

export interface MotifPriseEnCharge {
  id: string;
  label: string;
  category: 'CONSULTATIONS' | 'SOINS' | 'MATERNITE' | 'URGENCES' | 'HOSPITALISATION' | 'AUTRES';
  serviceId: string;       // SRV-CONSULTATION, SRV-MATERNITE, etc.
  queueName: string;       // File d'attente
  speciality: string;      // Spécialité médicale
  fee: number;             // Frais de consultation ou d'admission
  actId?: string;
  codeInterne?: string;
  description?: string;
  requiresPrescription?: boolean;
  validite_jours?: number;
}

export const buildMotifsFromMedicalActsAndServices = (
  medicalActs: MedicalAct[] = [],
  servicesList: Service[] = []
): MotifPriseEnCharge[] => {
  const actsToUse = Array.isArray(medicalActs) ? medicalActs : [];
  const servicesToUse = Array.isArray(servicesList) ? servicesList : [];

  // Index services by ID and by normalized name
  const serviceById = new Map<string, Service>();
  const serviceByName = new Map<string, Service>();

  for (const s of servicesToUse) {
    if (s.id) serviceById.set(s.id.toLowerCase(), s);
    if (s.name) serviceByName.set(s.name.toLowerCase().trim(), s);
  }

  // Helper to determine if a service is active
  const isServiceActive = (service?: Service): boolean => {
    if (!service) return true; // If not tracked in services, assume active unless found
    return service.status === 'active' || (service as any).is_active === true;
  };

  // Helper to resolve the hospital service from an act
  const resolveServiceForAct = (act: MedicalAct): Service | undefined => {
    const normalizeSvcAlias = (raw?: string): string => {
      const v = String(raw || '').toLowerCase().trim();
      if (!v) return '';
      if (v === 'consultation' || v === 'consultations') return 'srv-consultation';
      if (v === 'maternite' || v === 'maternité') return 'srv-maternite';
      if (v === 'soins_infirmiers' || v === 'soins' || v === 'soin' || v === 'infirmier') return 'srv-infirmier';
      if (v === 'urgences' || v === 'urgence') return 'srv-urgences';
      if (v === 'hospitalisation') return 'srv-hospitalisation';
      if (v === 'laboratoire' || v === 'labo') return 'srv-labo';
      if (v === 'pharmacie') return 'srv-pharmacie';
      return v;
    };

    // 1. Direct match by act's serviceId or servicePrincipal (including canonical aliases)
    const sId = normalizeSvcAlias(act.serviceId || act.servicePrincipal || '');
    if (sId && serviceById.has(sId)) {
      const directSvc = serviceById.get(sId);
      if (directSvc && isServiceActive(directSvc)) return directSvc;
    }

    // 2. Direct match by sousService or name ONLY if that standalone service is active
    const sousService = (act.sousService || '').toLowerCase().trim();
    if (sousService && serviceByName.has(sousService)) {
      const byNameSvc = serviceByName.get(sousService);
      if (byNameSvc && isServiceActive(byNameSvc)) return byNameSvc;
    }

    // 3. Match predefined service patterns
    const nameLower = (act.name || act.nom || '').toLowerCase();
    const catLower = (act.category || act.categorie || '').toLowerCase();
    const combined = `${nameLower} ${catLower} ${sId} ${sousService}`;

    // Priority 1: Gynecological & Specialized Consultations ALWAYS route to active Consultation if standalone specialty isn't active
    if (combined.includes('gynéco') || combined.includes('gyneco')) {
      return serviceById.get('srv-consultation') || serviceById.get('srv-gynecologie');
    }

    // Priority 2: ONLY CPN (prenatal/postnatal) and Delivery/Childbirth route to Maternité
    if (combined.includes('cpn') || combined.includes('prénatale') || combined.includes('prenatale') || combined.includes('accouchement') || combined.includes('travail') || combined.includes('césarienne') || combined.includes('cesar') || combined.includes('postnatale') || combined.includes('grossesse')) {
      return serviceById.get('srv-maternite');
    }
    if (combined.includes('matern') && !combined.includes('gyn')) {
      return serviceById.get('srv-maternite');
    }
    if (combined.includes('urgence') || combined.includes('trauma') || combined.includes('déchoquage')) {
      if (catLower === 'consultation' || sId === 'srv-consultation') {
        return serviceById.get('srv-consultation');
      }
      return serviceById.get('srv-urgences');
    }
    if (combined.includes('hospitalis')) {
      return serviceById.get('srv-hospitalisation');
    }
    if (combined.includes('labo') || combined.includes('biologie') || combined.includes('analyse')) {
      return serviceById.get('srv-labo');
    }
    if (combined.includes('infirmier') || combined.includes('soin') || combined.includes('pansement') || combined.includes('circoncision')) {
      return serviceById.get('srv-infirmier');
    }
    if (combined.includes('vaccin')) {
      return serviceById.get('srv-vaccination');
    }
    if (combined.includes('pharmacie') || combined.includes('dispensaire')) {
      return serviceById.get('srv-pharmacie');
    }
    if (combined.includes('imagerie') || combined.includes('radio') || combined.includes('écho')) {
      return serviceById.get('srv-imagerie');
    }
    if (combined.includes('kiné')) {
      return serviceById.get('srv-kine');
    }

    // Specialized consultation acts fall back to active Consultation when standalone specialty module is inactive
    const resolveSpecialtyOrConsultation = (specialtyId: string) => {
      const sp = serviceById.get(specialtyId);
      if (sp && isServiceActive(sp)) return sp;
      if (catLower === 'consultation' || sId === 'srv-consultation' || nameLower.includes('consultation')) {
        return serviceById.get('srv-consultation');
      }
      return sp;
    };
    if (combined.includes('cardio')) return resolveSpecialtyOrConsultation('srv-cardiologie');
    if (combined.includes('ophta')) return resolveSpecialtyOrConsultation('srv-ophtalmologie');
    if (combined.includes('dermato')) return resolveSpecialtyOrConsultation('srv-dermatologie');
    if (combined.includes('orl')) return resolveSpecialtyOrConsultation('srv-orl');
    if (combined.includes('psy')) return resolveSpecialtyOrConsultation('srv-psychiatrie');
    if (combined.includes('onco')) return resolveSpecialtyOrConsultation('srv-oncologie');
    if (combined.includes('dialyse')) return resolveSpecialtyOrConsultation('srv-dialyse');
    if (combined.includes('pédiatri') || combined.includes('pediatri')) return resolveSpecialtyOrConsultation('srv-pediatrie');
    if (combined.includes('bloc') || combined.includes('chirurg')) {
      return resolveSpecialtyOrConsultation('srv-bloc') || serviceById.get('srv-consultation');
    }

    // Default to general consultation service
    return serviceById.get('srv-consultation');
  };

  const motifs: MotifPriseEnCharge[] = [];
  const coveredServiceIds = new Set<string>();

  // Filter active acts
  const activeActs = actsToUse.filter(a => a.status !== 'inactive' && a.is_active !== false);

  for (const act of activeActs) {
    const matchedService = resolveServiceForAct(act);

    // If the service is tracked and DEACTIVATED, skip this act completely!
    if (matchedService && !isServiceActive(matchedService)) {
      continue;
    }

    // Check specificSettings activeSpecialties if configured
    if (matchedService?.specificSettings?.activeSpecialties && Array.isArray(matchedService.specificSettings.activeSpecialties)) {
      const allowedSpecialties: string[] = matchedService.specificSettings.activeSpecialties;
      const actSousService = (act.sousService || '').toLowerCase();
      const actId = (act.id || '').toLowerCase();
      const actName = (act.name || act.nom || '').toLowerCase();
      
      const isAllowed = allowedSpecialties.some(sp => {
        const spLower = sp.toLowerCase();
        return actSousService.includes(spLower) || 
               actId.includes(spLower) || 
               actName.includes(spLower) ||
               (spLower === 'cpn_consultation' && (actName.includes('cpn') || actName.includes('prénatale'))) ||
               (spLower === 'postnatale_consultation' && actName.includes('postnatale')) ||
               (spLower === 'cpn_maternite' && (actName.includes('cpn') || actName.includes('prénatale'))) ||
               (spLower === 'travail_accouchement' && actName.includes('accouchement')) ||
               (spLower === 'urgence_adulte' && actName.includes('adulte')) ||
               (spLower === 'urgence_pediatrique' && actName.includes('pédiatrique')) ||
               (spLower === 'urgence_obstetricale' && actName.includes('obstétricale')) ||
               (spLower === 'traumatisme' && (actName.includes('traumatisme') || actName.includes('déchoquage')));
      });

      if (!isAllowed) {
        continue;
      }
    }

    const serviceId = matchedService?.id || act.serviceId || act.servicePrincipal || 'SRV-CONSULTATION';
    const actName = act.name || act.nom || (matchedService ? matchedService.name : 'Acte médical');
    // Strict Module Separation: Pharmacie is NEVER routed by Accueil
    if (serviceId === 'SRV-PHARMACIE' || /pharmacie|dispensaire/i.test(`${serviceId} ${matchedService?.name || ''} ${actName}`)) {
      continue;
    }

    coveredServiceIds.add(serviceId.toLowerCase());

    const actPrice = Number(act.price ?? act.prixBase ?? (matchedService?.specificSettings?.consultationFee || matchedService?.specificSettings?.fee || 10000));

    // Determine category based on matched service and act
    let category: 'CONSULTATIONS' | 'SOINS' | 'MATERNITE' | 'URGENCES' | 'HOSPITALISATION' | 'AUTRES' = 'CONSULTATIONS';

    const isGynecoAct = /gynéco|gyneco/i.test(`${actName} ${act.sousService} ${act.category}`);
    const isCPNAct = /cpn|prénatale|prenatale|postnatale|grossesse/i.test(`${actName} ${act.sousService}`);
    const isAccouchementAct = /accouchement|travail|césarienne|cesar/i.test(`${actName} ${act.sousService}`);

    if (isGynecoAct) {
      // Consultation Gynécologique is always grouped under CONSULTATIONS
      category = 'CONSULTATIONS';
    } else if (isCPNAct || isAccouchementAct || serviceId === 'SRV-MATERNITE' || (matchedService?.type === 'clinique' && /matern/i.test(matchedService.name))) {
      // ONLY CPN and Accouchement are grouped under MATERNITE
      category = 'MATERNITE';
    } else if (serviceId === 'SRV-URGENCES' || /urgence/i.test(matchedService?.name || '')) {
      category = 'URGENCES';
    } else if (serviceId === 'SRV-HOSPITALISATION' || /hospitalis/i.test(matchedService?.name || '')) {
      category = 'HOSPITALISATION';
    } else if (
      serviceId === 'SRV-INFIRMIER' ||
      String(act.category || '').toLowerCase() === 'soin' ||
      /soin|infirmier|pansement|injection|perfusion|suture|ablation|n[eé]bulisation|lavage|sondage/i.test(actName + ' ' + (act.categorie || '') + ' ' + (matchedService?.name || ''))
    ) {
      category = 'SOINS';
    } else if (
      ['SRV-LABO', 'SRV-VACCINATION', 'SRV-IMAGERIE', 'SRV-KINE', 'SRV-NUTRITION'].includes(serviceId) ||
      matchedService?.type === 'technique' || 
      matchedService?.type === 'soutien'
    ) {
      category = 'AUTRES';
    } else {
      category = 'CONSULTATIONS';
    }

    const queueName = isGynecoAct ? 'Consultation Gynécologique' : (
      act.sousService || matchedService?.name || (
        category === 'MATERNITE' ? (isAccouchementAct ? 'Maternité (Salle de travail)' : 'Salle d\'attente CPN') :
        category === 'URGENCES' ? 'Urgences' :
        category === 'HOSPITALISATION' ? 'Hospitalisation' :
        'Consultation'
      )
    );

    const speciality = isGynecoAct ? 'Gynécologie' : (
      act.sousService || matchedService?.name || (
        category === 'MATERNITE' ? (isAccouchementAct ? 'Salle de travail / Accouchement' : 'Consultation Prénatale (CPN)') :
        'Médecine générale'
      )
    );

    motifs.push({
      id: act.id,
      label: actName,
      category,
      serviceId,
      queueName,
      speciality,
      fee: actPrice,
      actId: act.id,
      codeInterne: act.codeInterne || (act as any).code || '',
      description: act.description || matchedService?.description || '',
      requiresPrescription: Boolean(act.requiresPrescription || act.soumisOrdonnance),
      validite_jours: Math.max(0, Math.floor(Number(act.validite_jours ?? (act as any).validityDays ?? 0) || 0)),
      exemptionRules: Array.isArray((act as any).exemptionRules) ? (act as any).exemptionRules : []
    } as any);
  }

  // DYNAMIC INCLUSION: For every ACTIVE service in servicesToUse not yet covered by an act,
  // create an immediate, usable destination motif in Accueil!
  // Exclude purely administrative internal services AND Pharmacie (never routed from Accueil)
  const nonClinicalAdminServices = ['SRV-ACCUEIL', 'SRV-CAISSE', 'SRV-ADMIN', 'SRV-RH', 'SRV-ARCHIVES', 'SRV-PHARMACIE'];

  for (const s of servicesToUse) {
    if (!isServiceActive(s)) continue;
    if (nonClinicalAdminServices.includes(s.id)) continue;
    if (s.type === 'administratif' && !s.id.toLowerCase().includes('consult')) continue;

    // If no motif exists for this service, create a direct orientation motif
    if (!coveredServiceIds.has(s.id.toLowerCase())) {
      let category: 'CONSULTATIONS' | 'SOINS' | 'MATERNITE' | 'URGENCES' | 'HOSPITALISATION' | 'AUTRES' = 'CONSULTATIONS';
      if (s.id === 'SRV-MATERNITE' || /matern/i.test(s.name)) {
        category = 'MATERNITE';
      } else if (s.id === 'SRV-INFIRMIER' || /soin|infirmier/i.test(s.name)) {
        category = 'SOINS';
      } else if (s.id === 'SRV-URGENCES' || /urgence/i.test(s.name)) {
        category = 'URGENCES';
      } else if (s.id === 'SRV-HOSPITALISATION' || /hospitalis/i.test(s.name)) {
        category = 'HOSPITALISATION';
      } else if (s.type === 'technique' || s.type === 'soutien') {
        category = 'AUTRES';
      } else {
        category = 'CONSULTATIONS';
      }

      const fee = Number(s.specificSettings?.consultationFee || s.specificSettings?.fee || s.specificSettings?.admissionFee || 10000);
      const isConsultationLike = s.type === 'specialise' || s.type === 'clinique';
      const label = isConsultationLike && !s.name.toLowerCase().startsWith('consultation') 
        ? `Consultation ${s.name}` 
        : s.name;

      motifs.push({
        id: `MOTIF-${s.id}`,
        label,
        category,
        serviceId: s.id,
        queueName: s.name,
        speciality: s.name,
        fee,
        codeInterne: s.id,
        description: s.description || `Prise en charge et orientation vers le service ${s.name}`
      });

      coveredServiceIds.add(s.id.toLowerCase());
    }
  }

  // Sort motifs: order based on the service's order if available, then label
  return motifs.sort((a, b) => {
    const sA = serviceById.get(a.serviceId.toLowerCase());
    const sB = serviceById.get(b.serviceId.toLowerCase());
    const orderA = sA?.order ?? 999;
    const orderB = sB?.order ?? 999;
    if (orderA !== orderB) return orderA - orderB;
    return a.label.localeCompare(b.label);
  });
};

// Legacy fallback alias
export const buildMotifsFromServices = (servicesList: Service[]): MotifPriseEnCharge[] => {
  return buildMotifsFromMedicalActsAndServices(getDefaultMedicalActs(), servicesList);
};

export const ALL_MOTIFS: MotifPriseEnCharge[] = buildMotifsFromMedicalActsAndServices(getDefaultMedicalActs(), getDefaultServices());

export const assessPriority = (vitals: any): { priority: 'normal' | 'urgent' | 'critique'; alerts: string[] } => {
  const alerts: string[] = [];
  if (!vitals) return { priority: 'normal', alerts };

  const temp = parseFloat(vitals.temp);
  const sys = parseInt(vitals.bpSys);
  const dia = parseInt(vitals.bpDia);
  const spo2 = parseInt(vitals.spo2);
  const hr = parseInt(vitals.heartRate || vitals.pulse);

  // Severe criteria (Critique)
  if (spo2 > 0 && spo2 < 90) {
    alerts.push("Saturation basse (< 90%)");
  }
  if ((sys > 0 && sys > 180) || (dia > 0 && dia > 110)) {
    alerts.push("TA critique (Hypertension sévère)");
  }
  if (sys > 0 && sys < 85) {
    alerts.push("TA critique (Hypotension sévère)");
  }
  if (temp > 0 && (temp >= 39.5 || temp < 35)) {
    alerts.push("Température critique (< 35°C ou >= 39.5°C)");
  }
  if (hr > 0 && (hr >= 130 || hr < 45)) {
    alerts.push("Fréquence cardiaque critique");
  }

  if (alerts.length > 0) {
    return { priority: 'critique', alerts };
  }

  // Moderate criteria (Urgent)
  if (spo2 > 0 && spo2 >= 90 && spo2 < 94) {
    alerts.push("Saturation faible (90-93%)");
  }
  if ((sys > 0 && (sys > 140 && sys <= 180)) || (dia > 0 && (dia > 90 && dia <= 110))) {
    alerts.push("TA élevée");
  }
  if (temp > 0 && (temp >= 38.5 && temp < 39.5)) {
    alerts.push("Fièvre modérée");
  }
  if (hr > 0 && ((hr >= 100 && hr < 130) || (hr >= 45 && hr < 55))) {
    alerts.push("Fréquence cardiaque anormale");
  }

  if (alerts.length > 0) {
    return { priority: 'urgent', alerts };
  }

  return { priority: 'normal', alerts };
};

const getOrientationData = (motif: VisitMotif) => {
  switch(motif) {
    case 'CONSULTATION': return { dest: Role.DOCTOR, fee: 10000, label: 'Consultation Générale' };
    case 'URGENCE': return { dest: Role.DOCTOR, fee: 15000, label: 'Urgences Vitales' };
    case 'LABORATOIRE': return { dest: Role.LAB, fee: 0, label: 'Prélèvements' };
    case 'MATERNITE': return { dest: Role.MATERNITY, fee: 5000, label: 'Suivi de Grossesse' };
    case 'SOIN_INFIRMIER': return { dest: Role.NURSE, fee: 2500, label: 'Soins / Pansements' };
    default: return { dest: Role.DOCTOR, fee: 10000, label: 'Général' };
  }
};

const Reception: React.FC<ReceptionProps> = ({ 
  user, 
  globalWaitingQueue = [],
  setGlobalWaitingQueue, 
  paymentRequests = [], 
  setPaymentRequests,
  activeTab,
  setActiveTab,
  onBackToDashboard,
  theme = 'light'
}) => {
  const { establishment } = useSettings();
  const { services: hospitalServices } = useHospitalServices();
  const { acts: medicalActs } = useMedicalActs();
  const currency = establishment?.currency || 'CFA';
  const activeTenantId = useMemo(() => {
    const tid = getActiveTenantId(user, establishment);
    if (tid === 'ALL') {
      const estId = establishment?.tenantId || (establishment as any)?.hospital_id || (establishment as any)?.clinicId || (establishment as any)?.id;
      return (estId && estId !== 'ALL') ? String(estId).trim() : 'default_hospital';
    }
    return tid;
  }, [user, establishment]);
  const { roles: customRoles } = useCustomRoles(user);
  const permissions = useMemo(() => getUserModulePermissions(user, Role.RECEPTION, customRoles), [user, customRoles]);
  const [step, setStep] = useState<'search' | 'register' | 'triage' | 'payment' | 'summary'>('search');
  const [duplicateModalData, setDuplicateModalData] = useState<{ isDuplicate: boolean; matchedPatient: Patient | null; reason: string } | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [motifSearchQuery, setMotifSearchQuery] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [selectedHistoryDate, setSelectedHistoryDate] = useState(new Date().toISOString().split('T')[0]);

  const [patients, setPatients] = useState<Patient[]>([]);
  const [appointments, setAppointments] = useState<any[]>([]);
  const [interceptedAppointment, setInterceptedAppointment] = useState<{ patient: Patient; appointment: any } | null>(null);
  const [activeVisits, setActiveVisits] = useState<VisitCycle[]>([]);
  const [activeCycleLockModal, setActiveCycleLockModal] = useState<{ patient: Patient; visit: VisitCycle } | null>(null);
  const [rerouteVisitId, setRerouteVisitId] = useState<string | null>(null);
  const [rerouteTargetService, setRerouteTargetService] = useState<string>('');
  const [rerouteSubMotifsSelected, setRerouteSubMotifsSelected] = useState<MotifPriseEnCharge[]>([]);
  const [rerouteSubSearch, setRerouteSubSearch] = useState<string>('');
  const [reroutePrescriberName, setReroutePrescriberName] = useState<string>('');
  const [reroutePrescriberLicense, setReroutePrescriberLicense] = useState<string>('');
  const [isReroutingDirect, setIsReroutingDirect] = useState(false);

  // Active Structure Services Only (strictly driven by current hospital's activated services)
  const activeRerouteServices = useMemo(() => {
    const excludedIds = new Set(['SRV-ACCUEIL', 'SRV-CAISSE', 'SRV-ADMIN', 'SRV-RH', 'SRV-ARCHIVES', 'SRV-PHARMACIE']);
    return (hospitalServices || []).filter((s: any) => {
      const isAct = s.status === 'active' || s.isActive === true || s.active === true || (!s.status && s.isActive !== false);
      if (!isAct) return false;
      if (excludedIds.has(s.id)) return false;
      if (s.type === 'administratif' && !String(s.id || '').toLowerCase().includes('consult')) return false;
      return true;
    });
  }, [hospitalServices]);

  useEffect(() => {
    if (activeCycleLockModal) {
      const firstSrv = activeRerouteServices[0];
      setRerouteTargetService(firstSrv ? firstSrv.id : '');
      setRerouteSubMotifsSelected([]);
      setRerouteSubSearch('');
      setReroutePrescriberName('');
      setReroutePrescriberLicense('');
    }
  }, [activeCycleLockModal, activeRerouteServices]);
  const [patientsToDischarge, setPatientsToDischarge] = useState<any[]>([]);
  const [sortieLabRequests, setSortieLabRequests] = useState<any[]>([]);
  const [sortiePharmaOrders, setSortiePharmaOrders] = useState<any[]>([]);
  const [radarServiceQueues, setRadarServiceQueues] = useState<any[]>([]);
  const [radarBeds, setRadarBeds] = useState<any[]>([]);
  const [radarInpatients, setRadarInpatients] = useState<any[]>([]);
  const [dischargeError, setDischargeError] = useState<{ patientId: string; message: string } | null>(null);
  const [isProcessingDischarge, setIsProcessingDischarge] = useState<string | null>(null);
  const [selectedPatientForHistory, setSelectedPatientForHistory] = useState<Patient | null>(null);
  
  // Sorties Search & Filter States
  const [sortieSearchTerm, setSortieSearchTerm] = useState('');
  const [sortieStatusFilter, setSortieStatusFilter] = useState<'ALL' | 'READY' | 'PENDING_CAISSE' | 'PENDING_MEDICAL'>('ALL');
  const [sortieDepartmentFilter, setSortieDepartmentFilter] = useState<string>('ALL');
  const [sortieViewMode, setSortieViewMode] = useState<'cards' | 'list'>('cards');
  const [expandedSortieBreakdowns, setExpandedSortieBreakdowns] = useState<Record<string, boolean>>({});

  const getSortieTimestamp = (item: any): number => {
    if (item.createdAt) {
      const t = new Date(item.createdAt).getTime();
      if (!isNaN(t)) return t;
    }
    if (item.dischargeDate) {
      const t = new Date(item.dischargeDate).getTime();
      if (!isNaN(t)) return t;
    }
    if (item.dischargedAt) {
      const t = new Date(item.dischargedAt).getTime();
      if (!isNaN(t)) return t;
    }
    if (item.updatedAt) {
      const t = new Date(item.updatedAt).getTime();
      if (!isNaN(t)) return t;
    }
    if (item.admissionDate) {
      const t = new Date(item.admissionDate).getTime();
      if (!isNaN(t)) return t;
    }
    return 0;
  };

  const formatSortieTime = (item: any): string => {
    const rawDate = item.createdAt || item.dischargeDate || item.dischargedAt || item.admissionDate;
    if (!rawDate) return 'Aujourd\'hui';
    try {
      const d = new Date(rawDate);
      if (isNaN(d.getTime())) return String(rawDate);
      const now = new Date();
      const diffMs = now.getTime() - d.getTime();
      const diffMins = Math.floor(diffMs / 60000);
      if (diffMins >= 0 && diffMins < 1) return 'À l\'instant';
      if (diffMins >= 1 && diffMins < 60) return `Il y a ${diffMins} min`;
      const diffHours = Math.floor(diffMins / 60);
      if (diffHours >= 1 && diffHours < 24) return `Il y a ${diffHours} h`;
      return d.toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
    } catch {
      return String(rawDate);
    }
  };

  const availableSortieDepartments = useMemo(() => {
    const set = new Set<string>();
    patientsToDischarge.forEach(p => {
      const dep = p.department || p.service;
      if (dep && typeof dep === 'string') set.add(dep.trim());
    });
    return Array.from(set).sort();
  }, [patientsToDischarge]);

  const enrichedPatientsToDischarge = useMemo(() => {
    const aliasToCanonical = new Map<string, string>();
    const canonicalToAliases = new Map<string, Set<string>>();

    const registerAliases = (rawIds: string[], fallbackName?: string) => {
      const clean = rawIds.filter(Boolean).map(x => String(x).trim());
      if (clean.length === 0) return '';
      let canon = '';
      for (const id of clean) {
        const hit = aliasToCanonical.get(id);
        if (hit) { canon = hit; break; }
      }
      if (!canon) {
        const patOrDme = clean.find(id => /^(PAT|DME)-/i.test(id));
        canon = patOrDme ? patOrDme.replace(/^(PAT|DME)-/i, 'CANON-') : clean[0];
        if (!canon && fallbackName) canon = `NAME-${fallbackName.trim().toLowerCase()}`;
      }
      if (!canonicalToAliases.has(canon)) canonicalToAliases.set(canon, new Set());
      const aliasSet = canonicalToAliases.get(canon)!;
      clean.forEach(id => {
        aliasToCanonical.set(id, canon);
        aliasSet.add(id);
      });
      return canon;
    };

    patients.forEach((pt: any) => {
      registerAliases([pt.id, pt.patientId, pt.dmeId].filter(Boolean));
    });

    const resolveKey = (rawIds: string[], fallbackName?: string) => {
      const clean = rawIds.filter(Boolean).map(x => String(x).trim());
      for (const id of clean) {
        const hit = aliasToCanonical.get(id);
        if (hit) {
          clean.forEach(a => {
            aliasToCanonical.set(a, hit);
            canonicalToAliases.get(hit)?.add(a);
          });
          return hit;
        }
      }
      return registerAliases(clean, fallbackName);
    };

    const mergedMap = new Map<string, any>();

    // 1. Seed with discharges_waiting records (strictly 1 entry per canonical patient)
    patientsToDischarge.forEach(p => {
      const key = resolveKey([p.patientId, p.dmeId, p.id].filter(Boolean), p.name || p.patientName);
      if (!key) return;
      const docId = p.docId || p.id;
      if (!mergedMap.has(key)) {
        mergedMap.set(key, {
          ...p,
          fromDischargeQueue: true,
          mergedDischargeDocIds: docId ? [docId] : [],
        });
      } else {
        const existing = mergedMap.get(key);
        const docIds = Array.from(new Set([...(existing.mergedDischargeDocIds || []), ...(docId ? [docId] : [])]));
        mergedMap.set(key, {
          ...existing,
          medicalClearance: Boolean(existing.medicalClearance && p.medicalClearance),
          hospitalizationClosed: Boolean(existing.hospitalizationClosed && p.hospitalizationClosed),
          mergedDischargeDocIds: docIds,
        });
      }
    });

    // 2. Merge ALL active Visit Cycles (visites where status === 'ACTIF')
    activeVisits.forEach(v => {
      const key = resolveKey([v.patientId, v.dmeId, v.id].filter(Boolean), v.patientName);
      if (!key) return;
      if (!mergedMap.has(key)) {
        const lastDest = Array.isArray(v.destinations) && v.destinations.length > 0
          ? v.destinations[v.destinations.length - 1]
          : null;
        mergedMap.set(key, {
          id: v.patientId || v.dmeId || v.id,
          patientId: v.patientId || v.dmeId || v.id,
          dmeId: v.dmeId || v.patientId || v.id,
          visite_id: v.visite_id || v.id,
          name: v.patientName || 'Patient',
          patientName: v.patientName || 'Patient',
          department: lastDest?.service || 'Parcours Actif',
          service: lastDest?.service || 'Parcours Actif',
          admissionDate: v.openedAt ? String(v.openedAt).split('T')[0] : new Date().toISOString().split('T')[0],
          createdAt: v.openedAt || v.createdAt || new Date().toISOString(),
          medicalClearance: true,
          hospitalizationClosed: true,
          financialClearance: true,
          fromActiveVisit: true,
          mergedDischargeDocIds: [],
        });
      } else {
        const existing = mergedMap.get(key);
        if (!existing.visite_id && (v.visite_id || v.id)) {
          mergedMap.set(key, { ...existing, visite_id: v.visite_id || v.id });
        }
      }
    });

    return Array.from(mergedMap.entries()).map(([canonKey, patient]) => {
      const aliasSet = canonicalToAliases.get(canonKey) || new Set<string>();
      const pids = Array.from(new Set([patient.patientId, patient.id, patient.dmeId, ...Array.from(aliasSet)].filter(Boolean)));
      const unpaidReqs = paymentRequests.filter(pr => {
        const matchesPatient = pids.includes(pr.patientId) || pids.includes((pr as any).patientDme);
        if (!matchesPatient) return false;
        const st = String(pr.status || '').toUpperCase();
        if (['PAID', 'SOLDE', 'DELIVERED', 'CANCELLED', 'ANNULE'].includes(st)) return false;
        const rem = Number((pr as any).remainingAmount ?? ((pr.totalAmount || 0) - ((pr as any).amountPaid || 0)));
        return rem > 0;
      });

      const unpaidItems = unpaidReqs.map(pr => {
        const rem = Number((pr as any).remainingAmount ?? ((pr.totalAmount || 0) - ((pr as any).amountPaid || 0)));
        const firstItemName = pr.items && pr.items.length > 0
          ? pr.items.map(i => i.name).join(', ')
          : (pr.type || 'Facture en attente');
        const modLabel = pr.sourceModule || pr.requestingService || pr.type || 'Caisse';
        return {
          id: pr.id,
          label: firstItemName,
          module: modLabel,
          amount: rem
        };
      });

      const totalUnpaidAmount = unpaidItems.reduce((sum, item) => sum + item.amount, 0);
      const hasDebtLock = Boolean((patient as any).hasOutstandingEmergencyDebt || (patient as any).isLockedForDischarge);
      const effectiveFinancialClearance = Boolean(patient.financialClearance) && totalUnpaidAmount === 0 && !hasDebtLock;

      // Clearance Matrix: Labo & Pharmacie
      const pendingLabs = sortieLabRequests.filter(lr => {
        const matchesPt = pids.includes(lr.patientId) || pids.includes(lr.patientDme);
        if (!matchesPt) return false;
        const st = String(lr.status || '').toLowerCase();
        const cs = String(lr.clinicalStatus || '').toLowerCase();
        if (lr.isCancelled || st.includes('annul') || cs.includes('annul')) return false;
        const isPublished = st.includes('termin') || st.includes('valid') || cs.includes('termin') || (Array.isArray(lr.results) && lr.results.length > 0);
        return !isPublished;
      });

      const pendingPharmas = sortiePharmaOrders.filter(po => {
        const matchesPt = pids.includes(po.patientId) || pids.includes(po.patientDme);
        if (!matchesPt) return false;
        const st = String(po.status || '').toUpperCase();
        const cs = String(po.clinicalStatus || '').toLowerCase();
        if (po.isCancelled || st.includes('ANNUL') || cs.includes('annul')) return false;
        const isClear = po.isDelivered === true || po.isAdministered === true || ['DELIVERED', 'DISPENSED', 'DÉLIVRÉ', 'SERVI', 'ADMINISTERED'].includes(st);
        return !isClear;
      });

      return {
        ...patient,
        allPatientIds: pids,
        financialClearance: effectiveFinancialClearance,
        unpaidItems,
        totalUnpaidAmount,
        total_impaye: totalUnpaidAmount,
        pendingLabCount: pendingLabs.length,
        laboClear: pendingLabs.length === 0,
        pendingPharmaCount: pendingPharmas.length,
        pharmaClear: pendingPharmas.length === 0,
      };
    });
  }, [patients, patientsToDischarge, activeVisits, paymentRequests, sortieLabRequests, sortiePharmaOrders]);

  // Real-Time Radar computation for ALL patients with an ACTIF visit cycle
  const computeCycleRadarStatus = useMemo(() => {
    const PAID_OR_DONE_FIN = new Set([
      'PAID', 'SOLDE', 'SOLDÉ', 'PAYE', 'PAYÉ', 'EXONERE', 'EXONÉRÉ',
      'ASSURANCE', 'PEC', 'TIERS_PAYANT', 'GRATUIT', 'SUIVI',
      'DELIVERED', 'DISPENSED', 'CANCELLED', 'ANNULE', 'ANNULÉ'
    ]);

    return (pids: string[], visiteId?: string, visitObj?: any) => {
      const cleanIds = pids.filter(Boolean);

      // 1. Statut Caisse: Sum all unpaid items tied to active visite_id (or patient if visite_id absent)
      const unpaidReqs = paymentRequests.filter((pr: any) => {
        if (visiteId && pr.visite_id) {
          if (pr.visite_id !== visiteId) return false;
        } else {
          const matchesPt = cleanIds.includes(pr.patientId) || cleanIds.includes(pr.patientDme);
          if (!matchesPt) return false;
        }
        const st = String(pr.status || pr.payment_status || '').toUpperCase().trim();
        if (PAID_OR_DONE_FIN.has(st)) return false;
        const rem = Number(pr.remainingAmount ?? ((pr.totalAmount || 0) - (pr.amountPaid || 0)));
        return rem > 0;
      });
      const unpaidTotal = unpaidReqs.reduce(
        (sum: number, pr: any) => sum + Number(pr.remainingAmount ?? ((pr.totalAmount || 0) - (pr.amountPaid || 0))),
        0
      );

      // 2. Position actuelle (Cycle Status)
      let positionLabel = '📍 Attente : Consultation';
      let positionTone: 'amber' | 'blue' | 'indigo' | 'purple' | 'emerald' = 'amber';

      // 2-pre. Out of service and awaiting exit (discharges_waiting)?
      const awaitingExitDoc = patientsToDischarge.find((dw: any) => {
        if (visiteId && dw.visite_id && dw.visite_id === visiteId) return true;
        return cleanIds.includes(dw.patientId) || cleanIds.includes(dw.id) || (dw.dmeId && cleanIds.includes(dw.dmeId));
      });

      // 2a. Admitted to a bed?
      const occBed = radarBeds.find((b: any) => {
        const st = String(b.status || '').toUpperCase();
        const isOcc = st.includes('OCCUP');
        return isOcc && ((b.patientId && cleanIds.includes(b.patientId)) || (b.patientDme && cleanIds.includes(b.patientDme)));
      });
      const activeInp = radarInpatients.find(
        (r: any) => (r.patientId && cleanIds.includes(r.patientId)) || (r.patientDme && cleanIds.includes(r.patientDme))
      );

      if (awaitingExitDoc) {
        const oldService = awaitingExitDoc.department || awaitingExitDoc.service || '';
        positionLabel = oldService
          ? `🚪 Attente : Sortie (${oldService})`
          : '🚪 Attente : Sortie Admin';
        positionTone = 'emerald';
      } else if (occBed || activeInp) {
        const roomLabel = occBed?.roomName || activeInp?.roomName || 'Chambre';
        positionLabel = `🛏️ Hospitalisé (${roomLabel})`;
        positionTone = 'indigo';
      } else {
        // 2b. Labs prescribed and blood not drawn yet?
        const pendingLab = sortieLabRequests.find((lr: any) => {
          if (visiteId && lr.visite_id && lr.visite_id !== visiteId) return false;
          const matchesPt = cleanIds.includes(lr.patientId) || cleanIds.includes(lr.patientDme);
          if (!matchesPt) return false;
          if (lr.isCancelled) return false;
          const st = String(lr.status || '').toUpperCase().trim();
          const cs = String(lr.clinicalStatus || '').toUpperCase().trim();
          if (['PUBLISHED', 'COMPLETED', 'VALIDATED', 'TERMINE', 'TERMINÉ', 'PRELEVEMENT_FAIT', 'PRÉLÈVEMENT_FAIT', 'ANALYSED', 'ANNULE'].includes(st) ||
              ['PRELEVEMENT_FAIT', 'PRÉLÈVEMENT_FAIT', 'VALIDATED', 'PUBLISHED', 'TERMINE', 'TERMINÉ'].includes(cs)) {
            return false;
          }
          return true;
        });

        // 2c. Active service_queues entries (most recent unresolved)
        const allPtQueues = radarServiceQueues
          .filter((q: any) => {
            if (visiteId && q.visite_id && q.visite_id !== visiteId) return false;
            return cleanIds.includes(q.patientId) || cleanIds.includes(q.dmeId);
          })
          .sort((a: any, b: any) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));

        const matchingQueues = allPtQueues.filter((q: any) => {
          const st = String(q.status || '').toLowerCase();
          return !['completed', 'done', 'discharged', 'ready_for_discharge', 'reoriented', 'cancelled', 'cloture'].includes(st);
        });

        const completedQueue = allPtQueues.find((q: any) => {
          const st = String(q.status || '').toLowerCase();
          return ['completed', 'done', 'discharged', 'ready_for_discharge'].includes(st);
        });

        const latestQueue = matchingQueues[0];
        const latestStatus = String(latestQueue?.status || '').toLowerCase();
        const latestService = String(latestQueue?.service || latestQueue?.queueName || '').trim();
        const hasVitals = Boolean(latestQueue?.vitals && Object.keys(latestQueue.vitals).length > 0);

        if (
          ['in_progress', 'consulting', 'en_cours', 'prise_en_charge', 'in_consultation'].includes(latestStatus) ||
          (visitObj && visitObj.inUrgencesQueue && visitObj.urgencesStatus === 'Pris en charge')
        ) {
          positionLabel = visitObj?.inUrgencesQueue ? '🩺 En Consultation (Urgences)' : '🩺 En Consultation';
          positionTone = 'blue';
        } else if (pendingLab) {
          positionLabel = '🧪 Attente : Prélèvement Labo';
          positionTone = 'purple';
        } else if (
          latestStatus === 'waiting_triage' ||
          latestStatus === 'triage' ||
          latestService.toLowerCase().includes('soins') ||
          latestService.toLowerCase().includes('triage') ||
          (latestQueue && !hasVitals && latestService.toLowerCase().includes('infirm'))
        ) {
          positionLabel = '📍 Attente : Triage';
          positionTone = 'amber';
        } else if (latestQueue) {
          positionLabel = `📍 Attente : ${latestService || 'Consultation'}`;
          positionTone = 'amber';
        } else if (completedQueue) {
          const oldSrv = completedQueue.service || completedQueue.queueName || 'Consultation';
          positionLabel = `🚪 Attente : Sortie (${oldSrv})`;
          positionTone = 'emerald';
        } else if (visitObj?.inUrgencesQueue) {
          positionLabel = '📍 Attente : Urgences';
          positionTone = 'amber';
        } else if (Array.isArray(visitObj?.destinations) && visitObj.destinations.length > 0) {
          const lastDest = visitObj.destinations[visitObj.destinations.length - 1];
          positionLabel = `📍 Attente : ${lastDest.service || 'Consultation'}`;
          positionTone = 'amber';
        }
      }

      return {
        unpaidTotal,
        isCaissePending: unpaidTotal > 0,
        positionLabel,
        positionTone,
      };
    };
  }, [paymentRequests, radarBeds, radarInpatients, sortieLabRequests, radarServiceQueues, patientsToDischarge]);

  const activeCycleRadarRows = useMemo(() => {
    return (activeVisits || [])
      .map((v: any) => {
        const pids = [v.patientId, v.dmeId, v.id].filter(Boolean);
        const radar = computeCycleRadarStatus(pids, v.visite_id || v.id, v);
        const lastDest = Array.isArray(v.destinations) && v.destinations.length > 0
          ? v.destinations[v.destinations.length - 1]
          : null;
        return {
          visit: v,
          visiteId: v.visite_id || v.id,
          patientId: v.patientId || v.dmeId || v.id,
          patientName: v.patientName || 'Patient',
          service: v.currentService || lastDest?.service || 'Parcours Actif',
          openedTime: v.openedTime || '--:--',
          ...radar,
        };
      })
      .sort((a, b) => String(b.visit.openedAt || '').localeCompare(String(a.visit.openedAt || '')));
  }, [activeVisits, computeCycleRadarStatus]);

  const sortieStats = useMemo(() => {
    const total = enrichedPatientsToDischarge.length;
    const ready = enrichedPatientsToDischarge.filter(p => p.medicalClearance && p.hospitalizationClosed && p.financialClearance).length;
    const pendingCaisse = enrichedPatientsToDischarge.filter(p => !p.financialClearance).length;
    const pendingMedical = enrichedPatientsToDischarge.filter(p => !p.medicalClearance || !p.hospitalizationClosed).length;
    return { total, ready, pendingCaisse, pendingMedical };
  }, [enrichedPatientsToDischarge]);

  const filteredAndSortedPatientsToDischarge = useMemo(() => {
    return [...enrichedPatientsToDischarge]
      .sort((a, b) => getSortieTimestamp(b) - getSortieTimestamp(a))
      .filter(patient => {
        // 1. Search Query
        if (sortieSearchTerm.trim()) {
          const q = sortieSearchTerm.toLowerCase().trim();
          const pName = (patient.name || patient.patientName || '').toLowerCase();
          const pId = (patient.patientId || patient.id || '').toLowerCase();
          const pDme = (patient.dmeId || '').toLowerCase();
          const pDept = (patient.department || patient.service || '').toLowerCase();
          const pDoctor = (patient.doctorName || patient.dischargedBy || patient.user || '').toLowerCase();
          const match = pName.includes(q) || pId.includes(q) || pDme.includes(q) || pDept.includes(q) || pDoctor.includes(q);
          if (!match) return false;
        }

        // 2. Status Filter
        const isReady = Boolean(patient.medicalClearance && patient.hospitalizationClosed && patient.financialClearance);
        if (sortieStatusFilter === 'READY' && !isReady) return false;
        if (sortieStatusFilter === 'PENDING_CAISSE' && patient.financialClearance) return false;
        if (sortieStatusFilter === 'PENDING_MEDICAL' && (patient.medicalClearance && patient.hospitalizationClosed)) return false;

        // 3. Department Filter
        if (sortieDepartmentFilter !== 'ALL') {
          const dep = (patient.department || patient.service || '').trim().toLowerCase();
          if (dep !== sortieDepartmentFilter.toLowerCase()) return false;
        }

        return true;
      });
  }, [patientsToDischarge, sortieSearchTerm, sortieStatusFilter, sortieDepartmentFilter]);

  const [currentPatient, setCurrentPatient] = useState<Partial<Patient>>({
    gender: 'M',
    maritalStatus: 'CELIBATAIRE',
    vitals: {
      bpSys: 120, bpDia: 80, heartRate: 75, respRate: 18, pulse: 75, spo2: 98, temp: 37,
      height: 170, weight: 70, bmi: 24.2, waistCirc: 85
    }
  });

  // Active Partners & Advantage Rules for automatic Accueil assignment and downstream pricing
  const [activePartners, setActivePartners] = useState<Partenaire[]>([]);
  const [partnerRules, setPartnerRules] = useState<PartenaireAvantageRule[]>([]);

  useEffect(() => {
    const unsubP = onSnapshot(
      collection(db, 'partenaires'),
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as any) } as Partenaire))
          .filter((p) => belongsToTenant(p, activeTenantId) && isPartnerConventionValid(p))
          .sort((a, b) => a.nom.localeCompare(b.nom, 'fr'));
        setActivePartners(list);
      },
      () => {
        fetchActivePartnersAndRules(activeTenantId).then(({ partners }) => setActivePartners(partners));
      }
    );
    const unsubR = onSnapshot(
      collection(db, 'partenaire_avantages'),
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as any) } as PartenaireAvantageRule))
          .filter((r) => belongsToTenant(r, activeTenantId));
        setPartnerRules(list);
      },
      () => {}
    );
    return () => {
      unsubP();
      unsubR();
    };
  }, [activeTenantId]);

  // Helper to normalize phone numbers for deduplication
  const normalizePhone = (phone?: string) => {
    if (!phone) return '';
    return phone.replace(/[\s\-\(\)\+\.]/g, '').replace(/^221/, '');
  };

  // Strict Anti-Doublon deduplication check
  const checkDuplicatePatient = (candidate: Partial<Patient>): { isDuplicate: boolean; matchedPatient: Patient | null; reason: string } => {
    const candPhone = normalizePhone(candidate.phone);
    const candLast = (candidate.lastName || '').trim().toLowerCase();
    const candFirst = (candidate.firstName || '').trim().toLowerCase();
    const candDob = (candidate.birthDate || '').trim();

    for (const p of patients) {
      // Exclude self if already existing/editing
      if (candidate.id && p.id === candidate.id) continue;
      if ((candidate as any).patientId && (p as any).patientId === (candidate as any).patientId) continue;

      const pPhone = normalizePhone(p.phone || (p as any).telephone);
      const pLast = (p.lastName || (p as any).nom || '').trim().toLowerCase();
      const pFirst = (p.firstName || (p as any).prenom || '').trim().toLowerCase();
      const pDob = (p.birthDate || '').trim();
      const matchedId = p.id || (p as any).dmeId || (p as any).patientId || (p as any).docId || 'N/A';
      const matchedName =
        `${p.lastName || (p as any).nom || ''} ${p.firstName || (p as any).prenom || ''}`.trim() ||
        (p as any).fullName ||
        (p as any).patientName ||
        (p as any).name ||
        'Patient existant';

      // Rule 1: Phone number match (min 7 digits)
      if (candPhone.length >= 7 && pPhone.length >= 7 && (candPhone === pPhone || candPhone.endsWith(pPhone) || pPhone.endsWith(candPhone))) {
        return {
          isDuplicate: true,
          matchedPatient: p,
          reason: `Le numéro de téléphone (${candidate.phone}) est déjà associé au dossier existant #${matchedId} (${matchedName}).`
        };
      }

      // Rule 2: Exact (First Name + Last Name + Date of Birth)
      if (candLast && candFirst && candDob && pLast === candLast && pFirst === candFirst && pDob === candDob) {
        return {
          isDuplicate: true,
          matchedPatient: p,
          reason: `Les nom (${candidate.lastName}), prénom (${candidate.firstName}) et date de naissance (${candidate.birthDate}) correspondent exactement au dossier existant #${matchedId} (${matchedName}).`
        };
      }
    }

    return { isDuplicate: false, matchedPatient: null, reason: '' };
  };

  const liveDuplicate = useMemo(() => {
    if (step !== 'register') return { isDuplicate: false, matchedPatient: null, reason: '' };
    return checkDuplicatePatient(currentPatient);
  }, [currentPatient, patients, step]);
  
  const [visitMotif, setVisitMotif] = useState<VisitMotif | null>(null);
  const [selectedMotif, setSelectedMotif] = useState<MotifPriseEnCharge | null>(null);
  const [selectedSoinsMotifs, setSelectedSoinsMotifs] = useState<MotifPriseEnCharge[]>([]);
  const [currentMotifCategory, setCurrentMotifCategory] = useState<'CONSULTATIONS' | 'SOINS' | 'MATERNITE' | 'URGENCES' | 'HOSPITALISATION' | 'AUTRES'>('CONSULTATIONS');
  const [isEditingPatientProfile, setIsEditingPatientProfile] = useState(false);
  const [isSavingProfile, setIsSavingProfile] = useState(false);
  const [soinsPrescriberName, setSoinsPrescriberName] = useState('');
  const [soinsPrescriberLicense, setSoinsPrescriberLicense] = useState('');
  const [soinsSearchQuery, setSoinsSearchQuery] = useState('');
  const [showRdvQueue, setShowRdvQueue] = useState(false);
  const [rdvSearchQuery, setRdvSearchQuery] = useState('');
  const [rdvViewFilter, setRdvViewFilter] = useState<'TO_VALIDATE' | 'TODAY' | 'UPCOMING' | 'WHATSAPP' | 'ALL'>('UPCOMING');
  const [checkingInRdvId, setCheckingInRdvId] = useState<string | null>(null);
  const [notifyingRdvId, setNotifyingRdvId] = useState<string | null>(null);
  const [cancelRdvModalTarget, setCancelRdvModalTarget] = useState<any | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [validateRdvModalTarget, setValidateRdvModalTarget] = useState<any | null>(null);
  const [validateForm, setValidateForm] = useState({ date: '', time: '', doctor: '', note: '' });
  const [isValidatingRdv, setIsValidatingRdv] = useState(false);

  useEffect(() => {
    const handleOpenRdv = (e: any) => {
      if (e?.detail?.filter) {
        setRdvViewFilter(e.detail.filter);
      }
      setShowRdvQueue(true);
    };
    window.addEventListener('open-reception-rdv', handleOpenRdv);
    return () => window.removeEventListener('open-reception-rdv', handleOpenRdv);
  }, []);

  useEffect(() => {
    if ((activeTab as string) === 'rdv') {
      setShowRdvQueue(true);
    }
  }, [activeTab]);

  const renderStepper = (activeStep: 1 | 2 | 3) => {
    const steps = [
      { label: "1. Identification & DME", desc: "Recherche / Dossier" },
      { label: "2. Orientation & Acte", desc: "Motif & Prestation" },
      { label: "3. Validation", desc: "Pro-forma & Caisse" }
    ];
    return (
      <div className="mb-4 bg-slate-50 border border-slate-200/80 rounded-xl p-2.5 px-4">
        <div className="flex items-center justify-between gap-2">
          {steps.map((s, idx) => {
            const num = idx + 1;
            const isCompleted = num < activeStep;
            const isActive = num === activeStep;
            return (
              <React.Fragment key={num}>
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className={`w-6 h-6 rounded-lg flex items-center justify-center font-extrabold text-[11px] shrink-0 transition-all ${
                    isCompleted ? 'bg-emerald-600 text-white shadow-xs' :
                    isActive ? 'bg-blue-600 text-white shadow-xs ring-2 ring-blue-500/20' :
                    'bg-slate-200/80 text-slate-500'
                  }`}>
                    {isCompleted ? '✓' : num}
                  </div>
                  <div className="min-w-0">
                    <p className={`text-xs font-bold truncate leading-tight ${isActive ? 'text-slate-900' : isCompleted ? 'text-emerald-700' : 'text-slate-400'}`}>
                      {s.label}
                    </p>
                    <p className="text-[10px] text-slate-400 font-medium truncate hidden sm:block leading-tight">
                      {s.desc}
                    </p>
                  </div>
                </div>
                {idx < steps.length - 1 && (
                  <div className={`flex-1 h-px max-w-[60px] hidden sm:block ${isCompleted ? 'bg-emerald-500' : 'bg-slate-200'}`} />
                )}
              </React.Fragment>
            );
          })}
        </div>
      </div>
    );
  };
  const [notebookAdded, setNotebookAdded] = useState(false);
  const [showUpsell, setShowUpsell] = useState(false);
  const [amountReceived, setAmountReceived] = useState<string>('');
  const [showProforma, setShowProforma] = useState(false);
  const [birthDateError, setBirthDateError] = useState<string | null>(null);
  const [showOrientationSlip, setShowOrientationSlip] = useState(false);
  const [openOrientationWhatsApp, setOpenOrientationWhatsApp] = useState(false);
  const [orientationWaAutoSent, setOrientationWaAutoSent] = useState(false);
  const [orientationSlipData, setOrientationSlipData] = useState<OrientationSlipData | null>(null);
  const [autoPrintOrientation, setAutoPrintOrientation] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('smarthosto_auto_print_orientation');
      if (saved !== null) return saved === '1';
    } catch {}
    return Boolean(establishment.autoPrintOrientation);
  });
  const [selectedTxForProforma, setSelectedTxForProforma] = useState<any>(null);
  const [showLabExamForm, setShowLabExamForm] = useState(false);
  const [isLabExamEnabled, setIsLabExamEnabled] = useState(false);

  const activeMotifs = useMemo(() => {
    return buildMotifsFromMedicalActsAndServices(medicalActs, hospitalServices);
  }, [medicalActs, hospitalServices]);

  // Firestore Synchronizer Hooks
  useEffect(() => {
    let unsubs: (() => void)[] = [];

    const setupListeners = () => {
      // 1. Synchronize Patients with Firestore (Strict Multi-Tenant Isolation)
      const unsubPatients = onSnapshot(collection(db, 'patients'), (snapshot) => {
        if (!snapshot.empty) {
          const rawList = snapshot.docs.map((docSnap) => {
            const d = docSnap.data() as any;
            const rawFull = String(d.fullName || d.patientName || d.name || '').trim();
            const parts = rawFull ? rawFull.split(/\s+/) : [];
            const lastName = String(
              d.lastName || d.nom || (parts.length > 1 ? parts[parts.length - 1] : rawFull) || ''
            ).trim();
            const firstName = String(
              d.firstName || d.prenom || (parts.length > 1 ? parts.slice(0, -1).join(' ') : '') || ''
            ).trim();
            const resolvedId = d.id || d.dmeId || d.patientId || docSnap.id;
            return {
              ...d,
              id: resolvedId,
              patientId: d.patientId || d.dmeId || resolvedId,
              docId: docSnap.id,
              lastName,
              firstName,
              phone: d.phone || d.telephone || '',
            } as Patient;
          });
          const list = rawList.filter(p => belongsToTenant(p, activeTenantId));
          setPatients(list);
        } else {
          setPatients([]);
        }
      }, (error) => {
        if (auth.currentUser) {
          handleFirestoreError(error, OperationType.LIST, 'patients');
        }
      });

      // 2. Synchronize PatientsToDischarge list with Firestore (discharges_waiting)
      const unsubDischarges = onSnapshot(collection(db, 'discharges_waiting'), (snapshot) => {
        if (!snapshot.empty) {
          const rawList = snapshot.docs.map(doc => ({ ...doc.data(), id: doc.id, docId: doc.id }));
          const list = rawList.filter(d => belongsToTenant(d, activeTenantId));
          setPatientsToDischarge(list);
        } else {
          setPatientsToDischarge([]);
        }
      }, (error) => {
        if (auth.currentUser) {
          handleFirestoreError(error, OperationType.LIST, 'discharges_waiting');
        }
      });

      // 2b. Synchronize ALL active Visit Cycles (status/statut === 'ACTIF') + Lab/Pharma clearance for Sortie Admin
      const unsubSortieLabs = onSnapshot(collection(db, 'lab_requests'), (snap) => {
        setSortieLabRequests(
          snap.docs
            .map(d => ({ id: d.id, ...d.data() }))
            .filter(x => belongsToTenant(x, activeTenantId))
        );
      }, () => {});

      const unsubSortiePharma = onSnapshot(collection(db, 'pending_prescriptions'), (snap) => {
        setSortiePharmaOrders(
          snap.docs
            .map(d => ({ id: d.id, ...d.data() }))
            .filter(x => belongsToTenant(x, activeTenantId))
        );
      }, () => {});

      const unsubApps = onSnapshot(collection(db, 'appointments'), (snapshot) => {
        const rawList = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
        const list = rawList.filter(a => belongsToTenant(a, activeTenantId));
        setAppointments(list);
      });

      const unsubVisites = onSnapshot(
        collection(db, 'visites'),
        (snapshot) => {
          const rawList = snapshot.docs.map(doc => ({ ...(doc.data() as any), id: doc.id, visite_id: (doc.data() as any).visite_id || doc.id }));
          const list = rawList.filter(v =>
            (String(v.status || v.statut || '').toUpperCase() === 'ACTIF') &&
            belongsToTenant(v, activeTenantId)
          ) as VisitCycle[];
          setActiveVisits(list);
        },
        (err) => {
          console.warn('Error listening to active visites:', err);
        }
      );

      const unsubRadarQueues = onSnapshot(collection(db, 'service_queues'), (snap) => {
        setRadarServiceQueues(
          snap.docs
            .map(d => ({ id: d.id, ...d.data() }))
            .filter(q => belongsToTenant(q, activeTenantId))
        );
      }, () => {});

      const unsubRadarBeds = onSnapshot(collection(db, 'beds'), (snap) => {
        setRadarBeds(
          snap.docs
            .map(d => ({ id: d.id, ...d.data() }))
            .filter(b => belongsToTenant(b, activeTenantId))
        );
      }, () => {});

      const unsubRadarInpatients = onSnapshot(
        query(collection(db, 'inpatient_records'), where('status', '==', 'admitted')),
        (snap) => {
          setRadarInpatients(
            snap.docs
              .map(d => ({ id: d.id, ...d.data() }))
              .filter(r => belongsToTenant(r, activeTenantId))
          );
        },
        () => {}
      );

      unsubs = [unsubPatients, unsubDischarges, unsubSortieLabs, unsubSortiePharma, unsubApps, unsubVisites, unsubRadarQueues, unsubRadarBeds, unsubRadarInpatients];
    };

    const unsubscribeAuth = auth.onAuthStateChanged((firebaseUser) => {
      if (firebaseUser) {
        setupListeners();
      } else {
        unsubs.forEach(unsub => unsub());
        unsubs = [];
      }
    });

    return () => {
      unsubscribeAuth();
      unsubs.forEach(unsub => unsub());
    };
  }, [activeTenantId]);

  // Reusable Helper to Generate sequential serial Enterprise patient ID (0ms offline-first: memory + IndexedDB cache)
  const getNextSequentialIdsAndAssign = async () => {
    let maxNum = 2; // initial seeds have 1 and 2
    const checkId = (idStr?: string) => {
      if (!idStr) return;
      const parts = String(idStr).split('-');
      if (parts.length === 3) {
        const num = parseInt(parts[2], 10);
        if (!isNaN(num) && num > maxNum) {
          maxNum = num;
        }
      }
    };

    // 1. Instant scan of in-memory live patients state (0ms)
    (patients || []).forEach((p: any) => {
      checkId(p?.id);
      checkId(p?.patientId);
      checkId(p?.dmeId);
    });

    // 2. Also scan local Firestore IndexedDB cache (~5ms, never stalls on slow network)
    try {
      const cacheSnap = await getDocsFromCache(collection(db, 'patients'));
      cacheSnap.forEach((docSnap) => {
        const data = docSnap.data();
        checkId(data.id);
        checkId(data.patientId);
        checkId(docSnap.id);
      });
    } catch {
      if ((patients || []).length === 0) {
        try {
          const snap = await Promise.race([
            getDocs(collection(db, 'patients')),
            new Promise<null>((resolve) => setTimeout(() => resolve(null), 1500)),
          ]);
          snap?.forEach((docSnap) => {
            const data = docSnap.data();
            checkId(data.id);
            checkId(data.patientId);
          });
        } catch {}
      }
    }

    const nextNum = maxNum + 1;
    const padded = String(nextNum).padStart(6, '0');
    return {
      patientId: `PAT-2026-${padded}`,
      dmeId: `DME-2026-${padded}`
    };
  };

  // Reusable Audit Log Helper
  const logAudit = async (action: string, details?: any) => {
    try {
      const today = new Date();
      const logData = {
        user: user?.name || user?.email || 'Agent Accueil',
        role: user?.role || 'RECEPTION',
        date: today.toLocaleDateString('fr-FR'),
        time: today.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }),
        timestamp: today.toISOString(),
        action,
        details: details || {},
        module: 'Reception'
      };
      await setDoc(doc(collection(db, 'audit_logs')), sanitizeData(logData));
    } catch (err) {
      console.error('Audit trace failed:', err);
    }
  };

  const formatAdmissionTicket = (tx: any): PrintableReceiptData => {
    let txDate = tx.date || '';
    let txTime = tx.time || '';
    if (tx.createdAt) {
      try {
        const d = new Date(tx.createdAt);
        if (!isNaN(d.getTime())) {
          txDate = d.toLocaleDateString('fr-FR');
          txTime = d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
        }
      } catch (err) {}
    }
    if (!txDate) txDate = new Date().toLocaleDateString('fr-FR');
    if (!txTime) txTime = new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });

    const pName = tx.patient || tx.patientName || 'Patient Anonyme';
    const dme = tx.dme || tx.patientId || 'ACCUEIL';
    let motif = tx.motif || tx.requestingService || tx.type || 'Acte Médical / Orientation';
    if (motif === 'CONSULTATION') motif = 'Consultation Générale';

    const totalVal = tx.total !== undefined ? tx.total : (tx.totalAmount || 0);
    const paidVal = tx.paid !== undefined ? tx.paid : (tx.amountPaid || 0);

    const items = [
      {
        id: 'item-1',
        name: motif,
        quantity: 1,
        unitPrice: totalVal,
        totalPrice: totalVal,
        category: 'Orientation'
      }
    ];

    if (notebookAdded) {
      items.push({
        id: 'item-carnet',
        name: 'Carnet de Santé',
        quantity: 1,
        unitPrice: 1000,
        totalPrice: 1000,
        category: 'Fourniture'
      });
    }

    const calculatedTotal = notebookAdded ? totalVal + 1000 : totalVal;

    return {
      id: tx.id || `TKT-${Date.now()}`,
      date: txDate,
      time: txTime,
      type: 'TICKET_ADMISSION',
      title: 'TICKET D\'ADMISSION & FICHE D\'ORIENTATION',
      patientName: pName,
      patientId: dme,
      dmeId: dme,
      department: tx.service || tx.requestingService || 'Orientation',
      operatorName: agentProfile?.name || 'Accueil',
      operatorRole: 'Réceptionniste',
      paymentMethod: tx.paymentMethod || 'À régler en caisse',
      items,
      subtotal: calculatedTotal,
      totalAmount: calculatedTotal,
      amountPaid: paidVal,
      notes: 'Document d\'orientation valable pour consultation après règlement en caisse.',
      isPaid: paidVal >= calculatedTotal
    };
  };

  // Modern PDF Generator for Receipts, Proformas, Prescriptions and Discharges
  const handleGeneratePDF = (docType: string, data: any) => {
    let logoText = "SH";
    let nameEst = "SmartHosto SIH";
    let addressEst = "Dakar, Senegal";
    let phoneEst = "+221 77 000 00 00";
    let emailEst = "contact@smarthosto.com";
    let sloganEst = "Systeme d'Information Hospitalier Connecte";
    let taxIdEst = "";
    let websiteEst = "";
    let bankInfoEst = "";
    let invoiceFooterEst = "";

    if (establishment) {
      if (establishment.name) nameEst = establishment.name;
      if (establishment.address) addressEst = establishment.address;
      if (establishment.phone) phoneEst = establishment.phone;
      if (establishment.email) emailEst = establishment.email;
      if (establishment.slogan) sloganEst = establishment.slogan;
      if (establishment.taxId) taxIdEst = establishment.taxId;
      if (establishment.website) websiteEst = establishment.website;
      if (establishment.bankInfo) bankInfoEst = establishment.bankInfo;
      if (establishment.invoiceFooter) invoiceFooterEst = establishment.invoiceFooter;
      if (establishment.logo) logoText = establishment.logo;
    } else {
      const savedConfig = localStorage.getItem('hospital_config');
      if (savedConfig) {
        try {
          const config = JSON.parse(savedConfig);
          if (config.name) nameEst = config.name;
          if (config.phone) phoneEst = config.phone;
          
          const addressParts = [];
          if (config.address) addressParts.push(config.address);
          if (config.city) addressParts.push(config.city);
          if (config.country) addressParts.push(config.country);
          if (addressParts.length > 0) {
            addressEst = addressParts.join(', ');
          }
          
          if (config.logo) logoText = config.logo;
          if (config.email) emailEst = config.email;
          if (config.slogan) sloganEst = config.slogan;
          if (config.taxId) taxIdEst = config.taxId;
          if (config.website) websiteEst = config.website;
          if (config.bankInfo) bankInfoEst = config.bankInfo;
          if (config.invoiceFooter) invoiceFooterEst = config.invoiceFooter;
        } catch (e) {
          console.error("Failed to parse hospital_config", e);
        }
      }
    }

    const today = new Date();
    const dateStr = today.toLocaleDateString('fr-FR');
    const timeStr = today.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });

    if (docType === "autorisation_sortie") {
      const isArchivedCompleted = data && (data.status === 'completed' || data.validated === true);
      const isCleared = data && (data.medicalClearance === true && data.hospitalizationClosed === true && data.financialClearance === true);
      
      if (!isCleared && !isArchivedCompleted) {
        setDischargeError({
          patientId: data.id,
          message: "Impossible d'imprimer l'autorisation de sortie.\n\nLa sortie administrative n'a pas encore été validée.\n\nVeuillez vérifier :\n- Autorisation médicale\n- Clôture de l'hospitalisation\n- Validation financière"
        });
        setTimeout(() => {
          setDischargeError(null);
        }, 12000);
        return; // block PDF generation
      }

      // Trace logs inside audit_logs collection
      logAudit("Impression d'autorisation de sortie", {
        patient: data.patientName || data.name || 'Patient Inconnu',
        patientId: data.patientId || data.id || 'N/A',
        utilisateur: user?.name || 'Agent d\'accueil',
        date: dateStr,
        heure: timeStr,
        document_imprime: `autorisation_sortie_${data.id || today.getTime()}.pdf`
      });
    }

    const pdfDoc = new jsPDF() as any;

    // Header Design (Slate Dark Theme Banner — clean logo image + non-overlapping layout)
    pdfDoc.setFillColor(15, 23, 42);
    pdfDoc.roundedRect(10, 10, 190, 44, 3, 3, 'F');

    // Logo badge white card
    pdfDoc.setFillColor(255, 255, 255);
    pdfDoc.roundedRect(15, 16, 20, 20, 3, 3, 'F');

    const rawLogoCandidate = String(
      (establishment as any)?.logo_base64 ||
      (establishment as any)?.logo ||
      logoText ||
      ''
    ).trim();

    if (rawLogoCandidate.startsWith('data:image/')) {
      try {
        const formatMatch = rawLogoCandidate.match(/^data:image\/(png|jpe?g|webp)/i);
        const imgFmt = formatMatch && /jpe?g/i.test(formatMatch[1]) ? 'JPEG' : 'PNG';
        pdfDoc.addImage(rawLogoCandidate, imgFmt, 16.5, 17.5, 17, 17, undefined, 'FAST');
      } catch (logoErr) {
        console.warn('PDF logo image render fallback:', logoErr);
        const monogram = (nameEst || 'SH').split(/\s+/).filter(Boolean).slice(0, 2).map((w: string) => w[0]).join('').toUpperCase() || 'SH';
        pdfDoc.setTextColor(15, 23, 42);
        pdfDoc.setFont('helvetica', 'bold');
        pdfDoc.setFontSize(11);
        pdfDoc.text(monogram, 25, 28, { align: 'center' });
      }
    } else {
      const safeMonogram =
        rawLogoCandidate && rawLogoCandidate.length <= 5 && !rawLogoCandidate.startsWith('http')
          ? rawLogoCandidate.toUpperCase()
          : (nameEst || 'SH').split(/\s+/).filter(Boolean).slice(0, 2).map((w: string) => w[0]).join('').toUpperCase() || 'SH';
      pdfDoc.setTextColor(15, 23, 42);
      pdfDoc.setFont('helvetica', 'bold');
      pdfDoc.setFontSize(11);
      pdfDoc.text(safeMonogram, 25, 28, { align: 'center' });
    }

    // Hospital info (strictly constrained to x=39..136 so it never collides with the right column)
    pdfDoc.setTextColor(255, 255, 255);
    pdfDoc.setFont('helvetica', 'bold');
    pdfDoc.setFontSize(11.5);
    const wrappedName = pdfDoc.splitTextToSize(nameEst, 96);
    pdfDoc.text(wrappedName.slice(0, 2), 39, 21);

    const metaStartY = wrappedName.length > 1 ? 31.5 : 27;
    pdfDoc.setFont('helvetica', 'normal');
    pdfDoc.setTextColor(203, 213, 225);
    pdfDoc.setFontSize(7.2);
    const contactLine = [addressEst, phoneEst ? `Tél : ${phoneEst}` : ''].filter(Boolean).join('  •  ');
    const wrappedContact = pdfDoc.splitTextToSize(contactLine, 96);
    pdfDoc.text(wrappedContact.slice(0, 2), 39, metaStartY);

    let nextMetaY = metaStartY + (wrappedContact.length > 1 ? 7 : 4.2);
    const sloganEmailLine = [sloganEst, emailEst ? `Email : ${emailEst}` : ''].filter(Boolean).join('  •  ');
    if (sloganEmailLine && nextMetaY <= 49) {
      pdfDoc.text(pdfDoc.splitTextToSize(sloganEmailLine, 96)[0], 39, nextMetaY);
      nextMetaY += 4.2;
    }

    const isPlaceholderTax = /M0123456789J|RC\/YAO\/2024\/B\/123/i.test(taxIdEst || '');
    const isPlaceholderWeb = /www\.smarthosto\.com/i.test(websiteEst || '');
    const isPlaceholderBank = /10001 00001 12345678901 23/i.test(bankInfoEst || '');
    const legalParts = [
      !isPlaceholderTax && taxIdEst ? taxIdEst : '',
      !isPlaceholderWeb && websiteEst ? websiteEst : '',
      !isPlaceholderBank && bankInfoEst ? bankInfoEst : '',
    ].filter(Boolean);
    if (legalParts.length > 0 && nextMetaY <= 51) {
      pdfDoc.setFontSize(6.6);
      pdfDoc.text(pdfDoc.splitTextToSize(legalParts.join('  |  '), 96)[0], 39, nextMetaY);
    }

    // Subtle vertical divider between hospital identity and document metadata
    pdfDoc.setDrawColor(71, 85, 105);
    pdfDoc.setLineWidth(0.3);
    pdfDoc.line(138, 15, 138, 49);

    // Right header block (Document Type details — right-aligned inside x=141..195)
    let docTitle = "DOCUMENT GÉNÉRIQUE";
    if (docType === "ticket_accueil" || docType === "fiche_orientation") docTitle = "FICHE D'ORIENTATION";
    if (docType === "proforma") docTitle = "FACTURE PRO-FORMA";
    if (docType === "demande_paiement") docTitle = "DEMANDE DE PAIEMENT";
    if (docType === "bulletin_examens") docTitle = "BULLETIN D'EXAMENS";
    if (docType === "autorisation_sortie") docTitle = "AUTORISATION DE SORTIE";

    pdfDoc.setTextColor(96, 165, 250);
    pdfDoc.setFont("helvetica", "bold");
    pdfDoc.setFontSize(9.5);
    pdfDoc.text(docTitle, 195, 22, { align: 'right' });
    pdfDoc.setTextColor(241, 245, 249);
    pdfDoc.setFont("helvetica", "normal");
    pdfDoc.setFontSize(7.8);
    pdfDoc.text(`Réf : ${data.id || 'N/A'}`, 195, 29, { align: 'right' });
    pdfDoc.text(`Émis le : ${dateStr} à ${timeStr}`, 195, 34.5, { align: 'right' });
    if (docType === "proforma" || docType === "demande_paiement" || docType === "ticket_accueil" || docType === "fiche_orientation") {
      pdfDoc.setFontSize(7);
      pdfDoc.setTextColor(251, 191, 36);
      pdfDoc.text("VALIDITÉ : 48H", 195, 41, { align: 'right' });
    }

    // Patient Infobox Block
    pdfDoc.setFillColor(248, 250, 252);
    pdfDoc.rect(10, 58, 190, 28, 'F');
    pdfDoc.setDrawColor(226, 232, 240);
    pdfDoc.rect(10, 58, 190, 28, 'S');

    pdfDoc.setTextColor(30, 41, 59);
    pdfDoc.setFont("helvetica", "bold");
    pdfDoc.setFontSize(9);
    pdfDoc.text("IDENTIFICATION DU PATIENT", 15, 65);
    pdfDoc.setFont("helvetica", "normal");
    pdfDoc.text(`Nom: ${data.patientName || data.name || 'Patient Inconnu'}`, 15, 72);
    pdfDoc.text(`ID DME: ${data.patientId || data.id || 'N/A'}`, 15, 78);
    if (data.age) pdfDoc.text(`Âge: ${data.age} ans`, 110, 72);
    if (data.gender) pdfDoc.text(`Sexe: ${data.gender}`, 150, 72);
    if (data.phone) pdfDoc.text(`Tél: ${data.phone}`, 110, 78);

    // Label Section
    pdfDoc.setFont("helvetica", "bold");
    pdfDoc.setFontSize(10);
    pdfDoc.text("DÉTAILS DES PRESTATIONS & ORIENTATION", 10, 95);

    let finalY = 100;
    if (docType === "ticket_accueil" || docType === "fiche_orientation" || docType === "proforma" || docType === "demande_paiement") {
      const items = data.items || [
        { name: data.motif || data.type || 'Frais d\'Orientation / Dossier', quantity: 1, unitPrice: data.totalAmount || 10000, totalPrice: data.totalAmount || 10000 }
      ];

      const columns = ["Prestation", "Quantité", "Tarif Unitaire (CFA)", "Total (CFA)"];
      const rows = items.map((item: any) => [
        item.name || 'Acte Médical',
        item.quantity || 1,
        (item.unitPrice || 0).toLocaleString(),
        (item.totalPrice || 0).toLocaleString()
      ]);

      autoTable(pdfDoc, {
        head: [columns],
        body: rows,
        startY: 100,
        theme: 'striped',
        headStyles: { fillColor: [30, 41, 59], textColor: [255, 255, 255], fontStyle: 'bold' },
        styles: { fontSize: 8 },
        margin: { left: 10, right: 10 }
      });

      finalY = (pdfDoc as any).lastAutoTable.finalY + 15;

      // Draw total price box
      pdfDoc.setFillColor(30, 41, 59);
      pdfDoc.rect(115, finalY, 85, 26, 'F');
      pdfDoc.setTextColor(255, 255, 255);
      pdfDoc.setFontSize(9);
      pdfDoc.setFont("helvetica", "bold");
      const amountVal = data.totalAmount || items.reduce((sum: number, it: any) => sum + (it.totalPrice || 0), 0);
      pdfDoc.text(`MONTANT À PAYER (CAISSE):`, 120, finalY + 9);
      pdfDoc.setFontSize(12);
      pdfDoc.setTextColor(96, 165, 250); // Light blue accent
      pdfDoc.text(`${(amountVal || 0).toLocaleString()} CFA`, 120, finalY + 19);

      // Warning Box & Watermark Notice (Separation of Duties)
      const warningY = finalY + 34;
      pdfDoc.setFillColor(254, 242, 242); // Rose-50
      pdfDoc.rect(10, warningY, 190, 24, 'F');
      pdfDoc.setDrawColor(244, 63, 94); // Rose-500
      pdfDoc.rect(10, warningY, 190, 24, 'S');

      pdfDoc.setTextColor(190, 18, 60); // Rose-700
      pdfDoc.setFontSize(8);
      pdfDoc.setFont("helvetica", "bold");
      pdfDoc.text("⚠️ AVERTISSEMENT / SÉPARATION DES FONCTIONS :", 15, warningY + 8);
      pdfDoc.setFont("helvetica", "normal");
      pdfDoc.setFontSize(7.5);
      pdfDoc.setTextColor(159, 18, 57);
      pdfDoc.text("Ce document est une Fiche d'Orientation / Facture Pro-forma et ne constitue en aucun cas un reçu de paiement.", 15, warningY + 14);
      pdfDoc.setFont("helvetica", "bold");
      pdfDoc.text("Valable pour consultation uniquement après règlement effectif et validation à la Caisse centrale.", 15, warningY + 20);

      // Add Footer if present
      if (invoiceFooterEst) {
        pdfDoc.setFontSize(7);
        pdfDoc.setTextColor(100, 116, 139);
        const splitFooter = pdfDoc.splitTextToSize(invoiceFooterEst, 190);
        pdfDoc.text(splitFooter, 10, 280);
      }

    } else if (docType === "bulletin_examens") {
      const listExams = data.exams || [];
      const columns = ["Examens Demandes", "Categorie", "Indication Clinique"];
      const rows = listExams.map((e: any) => [
        e.name || e,
        e.category || 'Analyse Medicale',
        e.indication || 'N/A'
      ]);

      autoTable(pdfDoc, {
        head: [columns],
        body: rows,
        startY: 100,
        theme: 'striped',
        headStyles: { fillColor: [147, 51, 234], textColor: [255, 255, 255], fontStyle: 'bold' },
        styles: { fontSize: 8 },
        margin: { left: 10, right: 10 }
      });

      finalY = (pdfDoc as any).lastAutoTable.finalY + 15;

      pdfDoc.setTextColor(30, 41, 59);
      pdfDoc.setFontSize(9);
      pdfDoc.setFont("helvetica", "bold");
      pdfDoc.text(`Prescripteur: ${data.prescriberName || 'Agent Accueil'}`, 10, finalY);
      pdfDoc.text(`Service d'admission: ${data.requestingService || 'Accueil'}`, 10, finalY + 6);

    } else if (docType === "autorisation_sortie") {
      pdfDoc.setFillColor(240, 253, 250); // Teal-50
      pdfDoc.rect(10, 100, 190, 85, 'F');
      pdfDoc.setDrawColor(20, 184, 166); // Teal-500
      pdfDoc.rect(10, 100, 190, 85, 'S');

      pdfDoc.setTextColor(15, 118, 110);
      pdfDoc.setFontSize(14);
      pdfDoc.setFont("helvetica", "bold");
      pdfDoc.text("SORTIE ADMINISTRATIVE VALIDEE", 55, 112);
      
      pdfDoc.setDrawColor(204, 251, 241);
      pdfDoc.line(15, 118, 195, 118);

      pdfDoc.setTextColor(30, 41, 59);
      pdfDoc.setFontSize(9);
      pdfDoc.setFont("helvetica", "normal");
      pdfDoc.text(`Le patient ${data.patientName || data.name} est officiellement autorise a quitter`, 20, 126);
      pdfDoc.text(`l'enceinte de l'etablissement hospitalier en toute conformite.`, 20, 132);

      const userValidator = data.user || user?.name || 'Agent d\'accueil de garde';
      const dischargeDateStr = data.dischargeDate || dateStr;
      const dischargeTimeStr = data.dischargeTime || timeStr;

      pdfDoc.setFont("helvetica", "bold");
      pdfDoc.text("INFORMATIONS DE VALIDATION :", 20, 142);
      pdfDoc.setFont("helvetica", "normal");
      pdfDoc.text(`- Date de sortie : ${dischargeDateStr}`, 25, 148);
      pdfDoc.text(`- Heure de sortie : ${dischargeTimeStr}`, 25, 153);
      pdfDoc.text(`- Valide par : ${userValidator}`, 25, 158);

      pdfDoc.setFont("helvetica", "bold");
      pdfDoc.text("STATUT DES CRITERES OBLIGATOIRES :", 20, 166);
      pdfDoc.setTextColor(15, 118, 110);
      pdfDoc.text(`- Autorisation medicale : VALIDEE`, 25, 172);
      pdfDoc.text(`- Validation financiere : VALIDEE`, 25, 177);
      pdfDoc.text(`- Hospitalisation cloturee : VALIDEE`, 25, 182);

      finalY = 200;
    }

    // Signatures block
    pdfDoc.setFont("helvetica", "normal");
    pdfDoc.setFontSize(8);
    pdfDoc.setTextColor(100, 116, 139);
    pdfDoc.text(`Immatriculation: SH-${docType.toUpperCase()}-${data.id || today.getTime()}`, 10, 275);
    pdfDoc.text(`Etablissement de sante ${nameEst}. Document certifie conforme.`, 10, 280);

    pdfDoc.setTextColor(30, 41, 59);
    pdfDoc.setFont("helvetica", "bold");
    pdfDoc.text("Cachet et Signature de l'accueil", 130, 252);
    pdfDoc.line(130, 268, 190, 268);

    // Save PDF
    pdfDoc.save(`${docType}_${data.id || today.getTime()}.pdf`);
  };

  useEffect(() => {
    const savedTools = localStorage.getItem('hospital_tools');
    if (savedTools) {
      const parsedTools = JSON.parse(savedTools);
      const labTool = parsedTools.find((t: any) => t.code === 'BULLETIN_EXAMENS');
      if (labTool && labTool.status === 'ACTIVE' && user && labTool.authorizedRoles.includes(user.role)) {
        setIsLabExamEnabled(true);
      }
    }
  }, [user]);

  useEffect(() => {
    if (currentPatient.vitals?.height && currentPatient.vitals?.weight) {
      const hMeters = currentPatient.vitals.height / 100;
      const bmi = parseFloat((currentPatient.vitals.weight / (hMeters * hMeters)).toFixed(1));
      setCurrentPatient(prev => ({
        ...prev,
        vitals: { ...prev.vitals!, bmi }
      }));
    }
  }, [currentPatient.vitals?.height, currentPatient.vitals?.weight]);

  const computedBMI = useMemo(() => {
    const w = currentPatient.vitals?.weight;
    const h = currentPatient.vitals?.height;
    if (w && h) {
      const imc = (w / ((h / 100) * (h / 100))).toFixed(1);
      return parseFloat(imc);
    }
    return currentPatient.vitals?.bmi || 0;
  }, [currentPatient.vitals?.weight, currentPatient.vitals?.height, currentPatient.vitals?.bmi]);

  const computedPriorityAndAlerts = useMemo(() => {
    return assessPriority(currentPatient.vitals);
  }, [currentPatient.vitals]);

  const checkConsultationValidity = (
    patientObj: Partial<Patient> | null | undefined,
    motif: MotifPriseEnCharge | null | undefined
  ): { isFreeFollowUp: boolean; validiteJours: number; lastPaidDate?: Date; expiresAt?: Date; lastPaidInvoiceId?: string } => {
    if (!patientObj || !motif) return { isFreeFollowUp: false, validiteJours: 0 };
    const isConsultation = motif.category === 'CONSULTATIONS' || motif.serviceId === 'SRV-CONSULTATION';
    const validiteJours = Math.max(0, Math.floor(Number(motif.validite_jours) || 0));
    if (!isConsultation || validiteJours <= 0) return { isFreeFollowUp: false, validiteJours };

    const pids = [patientObj.id, patientObj.patientId].filter(Boolean);
    if (pids.length === 0) return { isFreeFollowUp: false, validiteJours };

    const motifLabelLower = (motif.label || '').trim().toLowerCase();
    const matchingPaid = (paymentRequests || [])
      .filter(pr => {
        const matchesPatient = pids.includes(pr.patientId) || pids.includes((pr as any).patientDme);
        if (!matchesPatient) return false;
        const st = String(pr.status || '').toUpperCase();
        if (!['PAID', 'SOLDE', 'DELIVERED'].includes(st)) return false;
        return (pr.items || []).some(item => {
          const itemActId = (item as any).actId;
          const itemNameLower = (item.name || '').trim().toLowerCase();
          return (motif.actId && itemActId && itemActId === motif.actId) || itemNameLower === motifLabelLower;
        });
      })
      .sort((a, b) => new Date((b as any).paidAt || b.createdAt || 0).getTime() - new Date((a as any).paidAt || a.createdAt || 0).getTime());

    if (matchingPaid.length === 0) return { isFreeFollowUp: false, validiteJours };

    const latest = matchingPaid[0];
    const paidDate = new Date((latest as any).paidAt || latest.createdAt);
    if (isNaN(paidDate.getTime())) return { isFreeFollowUp: false, validiteJours };

    const expiresAt = new Date(paidDate);
    expiresAt.setDate(expiresAt.getDate() + validiteJours);
    expiresAt.setHours(23, 59, 59, 999);

    const now = new Date();
    if (now <= expiresAt) {
      return { isFreeFollowUp: true, validiteJours, lastPaidDate: paidDate, expiresAt, lastPaidInvoiceId: latest.id };
    }
    return { isFreeFollowUp: false, validiteJours, lastPaidDate: paidDate, expiresAt };
  };

  const activeFollowUpCheck = useMemo(() => {
    return checkConsultationValidity(currentPatient, selectedMotif);
  }, [currentPatient, selectedMotif, paymentRequests]);

  const isRdvAwaitingValidation = (a: any) => a?.status === 'AWAITING_VALIDATION';
  const isRdvPending = (a: any) => a?.status === 'PENDING' || a?.status === 'SCHEDULED';
  const isWhatsAppRdv = (a: any) =>
    a?.source === 'WHATSAPP_INTERACTIVE' || a?.source === 'WHATSAPP' || a?.channel === 'WHATSAPP';

  const awaitingValidationAppointments = useMemo(() => {
    return (appointments || [])
      .filter(a => isRdvAwaitingValidation(a))
      .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
  }, [appointments]);

  const todaysAppointments = useMemo(() => {
    const todayStr = new Date().toISOString().split('T')[0];
    return (appointments || [])
      .filter(a => a.date === todayStr && a.status !== 'CANCELLED')
      .sort((a, b) => String(a.time || '').localeCompare(String(b.time || '')));
  }, [appointments]);

  const upcomingAppointments = useMemo(() => {
    const todayStr = new Date().toISOString().split('T')[0];
    return (appointments || [])
      .filter(a => a.status !== 'CANCELLED' && (!a.date || a.date >= todayStr || a.status === 'CHECKED_IN' || a.status === 'IN_PROGRESS' || a.status === 'AWAITING_VALIDATION'))
      .sort((a, b) => {
        if (isRdvAwaitingValidation(a) && !isRdvAwaitingValidation(b)) return -1;
        if (!isRdvAwaitingValidation(a) && isRdvAwaitingValidation(b)) return 1;
        const dc = String(a.date || '').localeCompare(String(b.date || ''));
        if (dc !== 0) return dc;
        return String(a.time || '').localeCompare(String(b.time || ''));
      });
  }, [appointments]);

  const whatsappAppointments = useMemo(() => {
    return (appointments || [])
      .filter(a => isWhatsAppRdv(a) && a.status !== 'CANCELLED')
      .sort((a, b) => {
        if (isRdvAwaitingValidation(a) && !isRdvAwaitingValidation(b)) return -1;
        if (!isRdvAwaitingValidation(a) && isRdvAwaitingValidation(b)) return 1;
        const dc = String(b.date || '').localeCompare(String(a.date || ''));
        if (dc !== 0) return dc;
        return String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
      });
  }, [appointments]);

  const displayedRdvList = useMemo(() => {
    if (rdvViewFilter === 'TO_VALIDATE') return awaitingValidationAppointments;
    if (rdvViewFilter === 'TODAY') return todaysAppointments;
    if (rdvViewFilter === 'UPCOMING') return upcomingAppointments;
    if (rdvViewFilter === 'WHATSAPP') return whatsappAppointments;
    return (appointments || [])
      .filter(a => a.status !== 'CANCELLED')
      .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
  }, [rdvViewFilter, awaitingValidationAppointments, todaysAppointments, upcomingAppointments, whatsappAppointments, appointments]);

  const openValidateRdvModal = (rdv: any) => {
    setValidateRdvModalTarget(rdv);
    setValidateForm({
      date: rdv.date || new Date().toISOString().split('T')[0],
      time: rdv.time || '09:00',
      doctor: rdv.doctor || rdv.doctorName || 'Médecin de garde',
      note: ''
    });
  };

  const handleConfirmValidateWhatsAppRdv = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!validateRdvModalTarget || !permissions.canWrite) return;
    const rdv = validateRdvModalTarget;
    setIsValidatingRdv(true);
    try {
      const nowIso = new Date().toISOString();
      const updatedDate = validateForm.date || rdv.date;
      const updatedTime = validateForm.time || rdv.time;
      const updatedDoctor = validateForm.doctor.trim() || rdv.doctor || 'Médecin de garde';

      // 1. Validate appointment in Firestore (transitions AWAITING_VALIDATION -> PENDING so it enters the hospital/doctor schedule)
      await setDoc(
        doc(db, 'appointments', rdv.id),
        sanitizeData(
          stampTenantData(
            {
              status: 'PENDING',
              date: updatedDate,
              time: updatedTime,
              doctor: updatedDoctor,
              doctorName: updatedDoctor,
              practitionerName: updatedDoctor,
              validatedByAccueil: true,
              validatedAt: nowIso,
              validatedBy: user?.name || user?.username || 'Agent Accueil',
              accueilNote: validateForm.note.trim() || ''
            },
            user,
            establishment
          )
        ),
        { merge: true }
      );

      // 2. Notify Doctors & Dashboard that this WhatsApp appointment is now validated in the system
      await setDoc(
        doc(collection(db, 'notifications')),
        sanitizeData(
          stampTenantData(
            {
              type: 'RDV_VALIDATED',
              category: 'APPOINTMENT',
              title: 'RDV WhatsApp validé par l’Accueil',
              message: `✅ RDV WhatsApp validé par l'Accueil : ${rdv.patient} — ${rdv.department || rdv.speciality || 'Consultation'} le ${updatedDate} à ${updatedTime} (${updatedDoctor}) • Réf: ${rdv.id}`,
              module: 'Reception',
              targetModules: ['Consultation', 'Doctor', 'Dashboard'],
              rdvId: rdv.id,
              patientId: rdv.patientId || '',
              patientName: rdv.patient || 'Patient',
              phone: rdv.phone || rdv.contact || '',
              department: rdv.department || rdv.speciality || 'Consultation',
              date: updatedDate,
              time: updatedTime,
              read: false,
              createdAt: nowIso
            },
            user,
            establishment
          )
        )
      ).catch(() => {});

      await logAudit('Validation RDV WhatsApp (Accueil)', {
        rdvId: rdv.id,
        patient: rdv.patient,
        date: updatedDate,
        time: updatedTime,
        doctor: updatedDoctor
      });

      // 3. Automatically confirm back to the patient on WhatsApp
      const targetPhone =
        rdv.phone || rdv.contact || patients.find(p => p.id === rdv.patientId || p.patientId === rdv.patientId)?.phone;
      let waSent = false;
      if (targetPhone) {
        const res = await fetch(getApiUrl('/api/whatsapp/notify-appointment-update'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            phone: targetPhone,
            patientName: rdv.patient || 'Patient',
            rdvId: rdv.id,
            eventType: 'CONFIRMED',
            date: updatedDate,
            time: updatedTime,
            department: rdv.department || rdv.speciality || 'Consultation',
            doctor: updatedDoctor,
            note: validateForm.note.trim() || undefined,
            tenantId: activeTenantId
          })
        }).catch(() => null);
        const resData = res ? await res.json().catch(() => ({})) : {};
        waSent = Boolean(res?.ok && resData?.success);
      }

      setValidateRdvModalTarget(null);
      window.dispatchEvent(
        new CustomEvent('app-notification', {
          detail: waSent
            ? `✓ RDV ${rdv.id} validé dans le système et confirmé au patient sur WhatsApp !`
            : `✓ RDV ${rdv.id} validé dans le système (visible par le médecin).`
        })
      );
    } catch (err) {
      console.error('Erreur validation RDV WhatsApp:', err);
      window.dispatchEvent(
        new CustomEvent('app-notification', {
          detail: { message: 'Erreur lors de la validation du rendez-vous.', type: 'error' }
        })
      );
    } finally {
      setIsValidatingRdv(false);
    }
  };

  const handleSendRdvWhatsAppReminder = async (rdv: any) => {
    const targetPhone = rdv.phone || rdv.contact || patients.find(p => p.id === rdv.patientId || p.patientId === rdv.patientId)?.phone;
    if (!targetPhone) {
      window.dispatchEvent(new CustomEvent('app-notification', {
        detail: { message: `Aucun numéro WhatsApp renseigné pour ${rdv.patient}.`, type: 'error' }
      }));
      return;
    }
    setNotifyingRdvId(rdv.id);
    try {
      const res = await fetch(getApiUrl('/api/whatsapp/notify-appointment-update'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          phone: targetPhone,
          patientName: rdv.patient || `${rdv.lastName || ''} ${rdv.firstName || ''}`.trim(),
          rdvId: rdv.id,
          eventType: 'REMINDER',
          date: rdv.date,
          time: rdv.time,
          department: rdv.department || rdv.speciality || rdv.service || 'Consultation',
          doctor: rdv.doctor,
          tenantId: activeTenantId
        })
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        window.dispatchEvent(new CustomEvent('app-notification', {
          detail: `✓ Rappel WhatsApp envoyé à ${rdv.patient} (${targetPhone}).`
        }));
      } else {
        window.dispatchEvent(new CustomEvent('app-notification', {
          detail: { message: data.message || "Échec d'envoi du rappel WhatsApp.", type: 'error' }
        }));
      }
    } catch {
      window.dispatchEvent(new CustomEvent('app-notification', {
        detail: { message: "Erreur réseau lors de l'envoi du rappel WhatsApp.", type: 'error' }
      }));
    } finally {
      setNotifyingRdvId(null);
    }
  };

  const handleCancelAppointmentFromReception = async (rdv: any) => {
    setCheckingInRdvId(rdv.id);
    try {
      const nowIso = new Date().toISOString();
      const wasUnvalidated = isRdvAwaitingValidation(rdv);
      await Promise.all([
        setDoc(doc(db, 'appointments', rdv.id), sanitizeData({
          status: 'CANCELLED',
          rejectedByAccueil: wasUnvalidated,
          rejectionReason: cancelReason.trim() || '',
          cancelledBy: user?.name || user?.username || 'Agent Accueil',
          cancelledAt: nowIso
        }), { merge: true }),
        setDoc(doc(collection(db, 'notifications')), sanitizeData(stampTenantData({
          type: 'RDV_CANCELLED',
          category: 'APPOINTMENT',
          message: `❌ ${wasUnvalidated ? 'Demande RDV WhatsApp refusée' : 'Rendez-vous annulé'} par l'Accueil : ${rdv.patient || 'Patient'} (${rdv.date} ${rdv.time || ''}) [${rdv.id}]`,
          module: 'Reception',
          targetModules: wasUnvalidated ? ['Reception'] : ['Consultation', 'Doctor', 'Dashboard'],
          rdvId: rdv.id,
          patientId: rdv.patientId || '',
          read: false,
          createdAt: nowIso
        }, user, establishment)))
      ]);

      const targetPhone = rdv.phone || rdv.contact || patients.find(p => p.id === rdv.patientId || p.patientId === rdv.patientId)?.phone;
      if (targetPhone) {
        fetch(getApiUrl('/api/whatsapp/notify-appointment-update'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            phone: targetPhone,
            patientName: rdv.patient,
            rdvId: rdv.id,
            eventType: 'CANCELLED',
            date: rdv.date,
            time: rdv.time,
            department: rdv.department || rdv.speciality || 'Consultation',
            note: cancelReason.trim() || undefined,
            tenantId: activeTenantId
          })
        }).catch(() => {});
      }

      setCancelRdvModalTarget(null);
      setCancelReason('');
      window.dispatchEvent(new CustomEvent('app-notification', {
        detail: `Rendez-vous ${rdv.id} annulé${targetPhone ? ' et patient notifié sur WhatsApp' : ''}.`
      }));
    } catch (err) {
      console.error('Erreur annulation RDV:', err);
    } finally {
      setCheckingInRdvId(null);
    }
  };

  const handleCheckInAppointment = async (rdv: any) => {
    if (!permissions.canWrite || checkingInRdvId) return;
    setCheckingInRdvId(rdv.id);
    try {
      const todayStr = new Date().toISOString().split('T')[0];
      const timeStr = new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
      const matchedPatient = patients.find(p => p.id === rdv.patientId || p.patientId === rdv.patientId) || {
        id: rdv.patientId || `PAT-${Date.now()}`,
        patientId: rdv.patientId || `PAT-${Date.now()}`,
        firstName: rdv.firstName || '',
        lastName: rdv.lastName || rdv.patient || 'Patient',
        gender: rdv.gender || 'M',
        birthDate: rdv.birthDate || '1990-01-01'
      } as Patient;

      const reasonStr = (rdv.reason || rdv.motif || rdv.service || 'Consultation').toLowerCase();
      const isMaternityRdv = reasonStr.includes('cpn') || reasonStr.includes('prénatale') || reasonStr.includes('maternit') || reasonStr.includes('accouchement');
      const matchedMotif = activeMotifs.find(m =>
        (isMaternityRdv ? (m.category === 'MATERNITE' || m.serviceId === 'SRV-MATERNITE') : (m.category === 'CONSULTATIONS' || m.serviceId === 'SRV-CONSULTATION')) &&
        ((m.label || '').toLowerCase() === reasonStr ||
         (m.speciality || '').toLowerCase().includes(reasonStr) ||
         reasonStr.includes((m.speciality || '').toLowerCase()))
      ) || activeMotifs.find(m => isMaternityRdv ? m.category === 'MATERNITE' : m.category === 'CONSULTATIONS') || null;

      const validity = checkConsultationValidity(matchedPatient, matchedMotif);
      const fee = validity.isFreeFollowUp ? 0 : (matchedMotif?.fee || 10000);
      const bypassCashier = validity.isFreeFollowUp || fee === 0;

      const pid = matchedPatient.id || matchedPatient.patientId;
      const fullName = `${matchedPatient.lastName || ''} ${matchedPatient.firstName || ''}`.trim() || rdv.patient || 'Patient';

      // Open or reuse active Visit Cycle (Parcours Patient)
      const queueDocRef = doc(collection(db, 'service_queues'));
      const destinationMeta = {
        service: isMaternityRdv ? 'Maternité' : 'Consultation',
        serviceId: matchedMotif?.serviceId || (isMaternityRdv ? 'SRV-MATERNITE' : 'SRV-CONSULTATION'),
        motif: 'CONSULTATION',
        motifLabel: matchedMotif?.label || rdv.reason || 'Consultation RDV',
        queueId: queueDocRef.id,
        routedAt: new Date().toISOString(),
        routedBy: user?.name || user?.username || 'Agent Accueil',
      };
      const existingActive = await findActiveVisitForPatient([pid, matchedPatient.patientId, matchedPatient.id].filter(Boolean) as string[], activeTenantId);
      let activeVisiteId = existingActive?.visite_id || existingActive?.id || '';
      if (activeVisiteId) {
        await appendDestinationToVisitCycle({ visiteId: activeVisiteId, destination: destinationMeta });
      } else {
        const opened = await openVisitCycle({
          patientId: pid,
          dmeId: pid,
          patientName: fullName,
          destination: destinationMeta,
          user,
          establishment,
        });
        activeVisiteId = opened.visite_id;
      }

      let createdReq: PaymentRequest | null = null;
      if (!bypassCashier) {
        createdReq = {
          id: `REQ-${Math.floor(Math.random() * 9000) + 1000}`,
          patientId: pid,
          patientName: fullName,
          visite_id: activeVisiteId,
          requestingService: 'Accueil',
          sourceModule: 'Reception',
          type: 'CONSULTATION',
          items: [{
            id: `ITEM-${Math.floor(Math.random() * 1000)}`,
            name: matchedMotif?.label || rdv.reason || 'Consultation',
            quantity: 1,
            unitPrice: fee,
            totalPrice: fee,
            actId: matchedMotif?.actId || matchedMotif?.id,
            codeInterne: matchedMotif?.codeInterne || '',
            practitionerId: user?.id || '',
            practitionerName: user?.name || user?.username || 'Agent Accueil',
            practitionerRole: user?.role || 'RECEPTIONIST'
          }],
          totalAmount: fee,
          amountPaid: 0,
          status: 'PENDING',
          createdAt: new Date().toISOString(),
          createdBy: user?.name || user?.username || 'Agent Accueil',
          createdById: user?.id || '',
          requestedBy: user?.name || user?.username || 'Agent Accueil',
          requestedById: user?.id || ''
        } as any;
        await setDoc(doc(db, 'payment_requests', createdReq!.id), sanitizeData(stampTenantData(createdReq, user, establishment)));
      }

      const queueEntry = stampTenantData({
        id: queueDocRef.id,
        visite_id: activeVisiteId,
        patientId: pid,
        dmeId: pid,
        firstName: matchedPatient.firstName || fullName,
        lastName: matchedPatient.lastName || '',
        age: calculateAge(matchedPatient.birthDate),
        gender: matchedPatient.gender || 'M',
        time: timeStr,
        date: todayStr,
        motif: 'CONSULTATION',
        motifId: matchedMotif?.id || '',
        motifLabel: matchedMotif?.label || rdv.reason || 'Consultation RDV',
        speciality: matchedMotif?.speciality || rdv.service || 'Médecine générale',
        queueName: matchedMotif?.queueName || 'Médecine Générale',
        service: isMaternityRdv ? 'Maternité' : 'Consultation',
        serviceId: matchedMotif?.serviceId || (isMaternityRdv ? 'SRV-MATERNITE' : 'SRV-CONSULTATION'),
        status: 'waiting_triage',
        paymentStatus: validity.isFreeFollowUp ? 'EXONERE' : bypassCashier ? 'EXONERE' : 'AWAITING_PAYMENT',
        statut_financier: validity.isFreeFollowUp ? 'EXONERE' : bypassCashier ? 'EXONERE' : 'EN_ATTENTE',
        paymentRequestId: createdReq?.id || '',
        attente_module: bypassCashier ? 'SOINS' : 'CAISSE',
        takenInCharge: false,
        isFreeFollowUp: validity.isFreeFollowUp,
        freeFollowUpRef: validity.lastPaidInvoiceId || '',
        isAppointment: true,
        appointmentId: rdv.id,
        appointmentReason: rdv.reason || rdv.motif || 'Rendez-vous',
        appointmentDoctor: rdv.doctor || '',
        appointmentNotes: rdv.notes || rdv.observation || rdv.reason || '',
        appointmentTime: rdv.time || '',
        appointmentDate: rdv.date || todayStr,
        priority: 'normal',
        admittedBy: user?.name || user?.username || 'Agent Accueil',
        admittedById: user?.id || '',
        createdAt: new Date().toISOString()
      }, user, establishment);

      await Promise.all([
        setDoc(queueDocRef, sanitizeData(queueEntry)),
        setDoc(doc(db, 'appointments', rdv.id), sanitizeData({
          status: 'CHECKED_IN',
          visite_id: activeVisiteId,
          queueDocId: queueDocRef.id,
          service: queueEntry.service,
          serviceId: queueEntry.serviceId,
          doctor: rdv.doctor || '',
          doctorId: rdv.doctorId || '',
          checkedInAt: new Date().toISOString(),
          checkedInBy: user?.name || user?.username || 'Agent Accueil',
          isFreeFollowUp: validity.isFreeFollowUp,
          paymentRequestId: createdReq?.id || ''
        }), { merge: true }),
        setDoc(doc(collection(db, 'notifications')), sanitizeData(stampTenantData({
          type: 'RDV_CHECKED_IN',
          category: 'APPOINTMENT',
          message: `✅ Patient RDV arrivé : ${fullName} (Check-in Accueil -> ${queueEntry.service})${isWhatsAppRdv(rdv) ? ' [WhatsApp]' : ''}`,
          module: 'Reception',
          targetModules: ['Consultation', 'Doctor', 'SoinsInfirmiers'],
          rdvId: rdv.id,
          visite_id: activeVisiteId,
          patientId: pid,
          read: false,
          createdAt: new Date().toISOString(),
        }, user, establishment))),
        logAudit('Check-in Rendez-vous (Accueil)', {
          rdvId: rdv.id,
          patientId: pid,
          visiteId: activeVisiteId,
          isFreeFollowUp: validity.isFreeFollowUp,
          bypassCashier
        })
      ]);

      // Automatically notify patient on WhatsApp that their arrival is registered
      const patientWaPhone = rdv.phone || rdv.contact || matchedPatient.phone;
      if (patientWaPhone) {
        fetch(getApiUrl('/api/whatsapp/notify-appointment-update'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            phone: patientWaPhone,
            patientName: fullName,
            rdvId: rdv.id,
            eventType: 'CHECKED_IN',
            date: rdv.date,
            time: rdv.time,
            department: rdv.department || rdv.speciality || queueEntry.service,
            doctor: rdv.doctor,
            note: bypassCashier
              ? 'Vous êtes orienté(e) directement vers le triage / consultation.'
              : `Merci de passer au guichet Caisse (${fee.toLocaleString()} FCFA) avant la consultation.`,
            tenantId: activeTenantId
          })
        }).catch(() => {});
      }

      window.dispatchEvent(new CustomEvent('app-notification', {
        detail: validity.isFreeFollowUp
          ? `✓ Arrivée enregistrée pour ${fullName} — Suivi / Contrôle Gratuit (orienté sans passage Caisse)`
          : `✓ Arrivée enregistrée pour ${fullName} — Facture ${fee.toLocaleString()} FCFA transmise à la Caisse`
      }));
    } catch (err) {
      console.error('Erreur check-in RDV:', err);
    } finally {
      setCheckingInRdvId(null);
    }
  };

  const totalToPay = useMemo(() => {
    const patCtx = {
      age: currentPatient?.age,
      birthDate: currentPatient?.birthDate,
      gender: currentPatient?.gender,
      isPregnant: Boolean((currentPatient as any)?.isPregnant || (currentPatient as any)?.enceinte),
      serviceName: selectedMotif?.queueName || currentMotifCategory,
      department: currentMotifCategory,
    };
    const effectiveFeeForMotif = (m: any) =>
      evaluateActExemption({ price: m?.fee || 0, exemptionRules: m?.exemptionRules }, patCtx).effectivePrice;

    if (selectedSoinsMotifs.length > 0 && currentMotifCategory === 'SOINS') {
      const soinsTotal = selectedSoinsMotifs.reduce((sum, m) => sum + effectiveFeeForMotif(m), 0);
      return (activeFollowUpCheck.isFreeFollowUp ? 0 : soinsTotal) + (notebookAdded ? 1000 : 0);
    }
    if (selectedMotif) {
      const baseFee = activeFollowUpCheck.isFreeFollowUp ? 0 : effectiveFeeForMotif(selectedMotif);
      return baseFee + (notebookAdded ? 1000 : 0);
    }
    if (!visitMotif) return 0;
    return getOrientationData(visitMotif).fee + (notebookAdded ? 1000 : 0);
  }, [selectedSoinsMotifs, currentMotifCategory, selectedMotif, visitMotif, notebookAdded, activeFollowUpCheck.isFreeFollowUp, currentPatient]);

  const paymentStats = useMemo(() => {
    const received = parseFloat(amountReceived) || 0;
    const diff = received - totalToPay;
    return { 
      received, 
      remaining: diff < 0 ? Math.abs(diff) : 0, 
      change: diff > 0 ? diff : 0 
    };
  }, [totalToPay, amountReceived]);

  const agentProfile = useMemo(() => {
    if (user) {
      return {
        ...user,
        name: user.name || 'Agent Hospitalier',
        profession: user.profession || "Personnel de Réception",
        role: user.role || Role.RECEPTION,
        schedule: user.schedule || "Lun-Ven (08h00 - 17h00)",
        salary: user.salary ? `${user.salary} ${currency}` : "Confidentiel",
        quotePartRate: user.quotePartRate || "Standard"
      };
    }
    return {
      name: "Moussa Diop", 
      profession: "Agent d'accueil Principal", 
      role: Role.RECEPTION,
      schedule: "Lun-Ven (08h00 - 17h00)", 
      salary: `250,000 ${currency}`, 
      quotePartRate: "1%"
    };
  }, [user, currency]);

  const userRoleLabels = useMemo(() => {
    if (!user) return ['Réceptionniste'];
    const labels: string[] = [];
    if (user.role) {
      labels.push(user.role);
    }
    if (Array.isArray(user.roles)) {
      user.roles.forEach(rid => {
        const found = customRoles.find(r => r.id === rid);
        if (found && !labels.includes(found.name)) {
          labels.push(found.name);
        }
      });
    }
    return labels.length > 0 ? labels : [user.role || 'Personnel'];
  }, [user, customRoles]);

  const userModulesList = useMemo(() => [
    {
      name: "Accueil & Admissions",
      role: Role.RECEPTION,
      enabled: isUserAuthorizedForModule(user, Role.RECEPTION, customRoles),
      detail: permissions.canWrite ? "Lecture & Écriture" : permissions.canRead ? "Lecture Seule" : "Non autorisé"
    },
    {
      name: "Caisse & Règlements",
      role: Role.CASHIER,
      enabled: isUserAuthorizedForModule(user, Role.CASHIER, customRoles),
      detail: isUserAuthorizedForModule(user, Role.CASHIER, customRoles) ? "Accès caisse actif" : "Désactivé"
    },
    {
      name: "Consultation & Dossier Médical",
      role: Role.DOCTOR,
      enabled: isUserAuthorizedForModule(user, Role.DOCTOR, customRoles),
      detail: isUserAuthorizedForModule(user, Role.DOCTOR, customRoles) ? "Accès médical actif" : "Désactivé"
    },
    {
      name: "Soins Infirmiers & Triage",
      role: Role.NURSE,
      enabled: isUserAuthorizedForModule(user, Role.NURSE, customRoles),
      detail: isUserAuthorizedForModule(user, Role.NURSE, customRoles) ? "Accès soins actif" : "Désactivé"
    },
    {
      name: "Laboratoire & Examens",
      role: Role.LAB,
      enabled: isUserAuthorizedForModule(user, Role.LAB, customRoles),
      detail: isUserAuthorizedForModule(user, Role.LAB, customRoles) ? "Accès analyses actif" : "Désactivé"
    },
    {
      name: "Pharmacie & Dispensation",
      role: Role.PHARMACY,
      enabled: isUserAuthorizedForModule(user, Role.PHARMACY, customRoles),
      detail: isUserAuthorizedForModule(user, Role.PHARMACY, customRoles) ? "Accès dispensation actif" : "Désactivé"
    },
    {
      name: "Hospitalisation & Lits",
      role: Role.INPATIENT,
      enabled: isUserAuthorizedForModule(user, Role.INPATIENT, customRoles),
      detail: isUserAuthorizedForModule(user, Role.INPATIENT, customRoles) ? "Accès séjours actif" : "Désactivé"
    },
    {
      name: "Comptabilité & Journaux",
      role: 'accounting',
      enabled: isUserAuthorizedForModule(user, 'accounting', customRoles),
      detail: isUserAuthorizedForModule(user, 'accounting', customRoles) ? "Accès finances actif" : "Désactivé"
    }
  ], [user, customRoles, permissions]);

  const filteredPatients = useMemo(() => {
    const q = (searchQuery || '').toLowerCase().trim();
    if (!q) return [];
    return patients.filter(p => 
      (p.lastName || '').toLowerCase().includes(q) ||
      (p.firstName || '').toLowerCase().includes(q) ||
      (p.id || '').toLowerCase().includes(q) ||
      (p.phone || '').includes(q)
    );
  }, [searchQuery, patients]);

  useEffect(() => {
    if (visitMotif === 'CONSULTATION' || visitMotif === 'SOIN_INFIRMIER') {
      setShowUpsell(true);
    } else {
      setShowUpsell(false);
    }
  }, [visitMotif]);

  const handleQuickLambdaAdmission = async () => {
    if (!permissions.canWrite) {
      alert("Action non autorisée : votre rôle dispose d'un accès en lecture seule.");
      return;
    }
    const ids = await getNextSequentialIdsAndAssign();
    const now = new Date();
    const timeCode = `${now.getHours().toString().padStart(2, '0')}${now.getMinutes().toString().padStart(2, '0')}`;
    
    const lambdaPatient: Patient = {
      id: ids.dmeId,
      patientId: ids.patientId,
      lastName: 'LAMBDA',
      firstName: `Patient Anonyme #${timeCode}`,
      gender: 'M',
      maritalStatus: 'CELIBATAIRE',
      birthDate: '1990-01-01',
      phone: '',
      residence: 'Ambulatoire / Soin Express',
      emergencyContact: '',
      emergencyPhone: '',
      isLambda: true,
      isAnonymous: true,
      admissionMode: 'PROMPT_SERVICE',
      vitals: {
        bpSys: 120,
        bpDia: 80,
        heartRate: 75,
        respRate: 18,
        pulse: 75,
        spo2: 98,
        temp: 37,
        height: 170,
        weight: 70,
        bmi: 24.2,
        waistCirc: 85
      }
    };
    setCurrentPatient(lambdaPatient);
    setVisitMotif('SOIN_INFIRMIER');
    setStep('triage');
    window.dispatchEvent(new CustomEvent('app-notification', {
      detail: `⚡ Admission Patient Lambda initialisée pour Soin Express / Soins Infirmiers.`
    }));
  };

  const handleSelectPatient = (p: Patient) => {
    setCurrentPatient(p);
    setRerouteVisitId(null);
    if (!permissions.canWrite) {
      setSelectedPatientForHistory(p);
      setActiveTab('historique');
    } else {
      // 1. Active Cycle Lock: Check if patient already has an ACTIF visit cycle
      const pids = [p.id, p.patientId, (p as any).dmeId].filter(Boolean) as string[];
      const existingActiveVisit = (activeVisits || []).find(
        v => v.status === 'ACTIF' && (pids.includes(v.patientId) || (v.dmeId && pids.includes(v.dmeId)))
      );
      if (existingActiveVisit) {
        setActiveCycleLockModal({ patient: p, visit: existingActiveVisit });
        setSearchQuery('');
        return;
      }

      // 2. Smart Rendez-vous Intercept: check if patient has a PENDING appointment scheduled today
      const todayStr = new Date().toISOString().split('T')[0];
      const fullNameNorm = `${p.lastName || ''} ${p.firstName || ''}`.trim().toLowerCase();
      const matchedRdv = (appointments || []).find((a: any) => {
        if (a.date !== todayStr || !isRdvPending(a)) return false;
        if (a.patientId && (a.patientId === p.id || a.patientId === p.patientId)) return true;
        const rdvName = String(a.patient || `${a.lastName || ''} ${a.firstName || ''}`).trim().toLowerCase();
        return fullNameNorm.length > 2 && rdvName === fullNameNorm;
      });
      if (matchedRdv) {
        setInterceptedAppointment({ patient: p, appointment: matchedRdv });
      } else {
        setStep('triage');
      }
    }
    setSearchQuery('');
  };

  const finalizeAdmission = async (sendToNurseTriage: boolean = false) => {
    if (!permissions.canWrite) {
      alert("Action non autorisée : votre rôle dispose d'un accès en lecture seule.");
      return;
    }
    const todayStr = new Date().toISOString().split('T')[0];
    const timeStr = new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
    
    // Generate sequential IDs if current patient has temporary ones
    let patientId = currentPatient.patientId || currentPatient.id || '';
    let dmeId = currentPatient.id || '';

    setIsSaving(true);
    try {
      if (!String(patientId || '').startsWith('PAT-2026') || !String(dmeId || '').startsWith('DME-2026')) {
        const seqIds = await getNextSequentialIdsAndAssign();
        patientId = seqIds.patientId;
        dmeId = seqIds.dmeId;
      }

      const finalVitals = currentPatient.vitals ? {
        ...currentPatient.vitals,
        bmi: computedBMI
      } : undefined;

      const finalPatient: Patient = {
        ...currentPatient,
        id: dmeId,
        patientId: patientId,
        status: PatientStatus.DISCHARGED,
        vitals: finalVitals,
        createdAt: currentPatient.createdAt || new Date().toISOString()
      } as Patient;

      // Create PaymentRequest
      const items = [];
      if (selectedSoinsMotifs.length > 0 && currentMotifCategory === 'SOINS') {
        selectedSoinsMotifs.forEach((sm, idx) => {
          items.push({
            id: `ITEM-SOIN-${idx}-${Math.floor(Math.random() * 1000)}`,
            name: sm.label,
            quantity: 1,
            unitPrice: sm.fee,
            totalPrice: sm.fee,
            actId: sm.actId || sm.id,
            codeInterne: sm.codeInterne || '',
            practitionerId: user?.id || '',
            practitionerName: user?.name || user?.username || 'Agent Accueil',
            practitionerRole: user?.role || 'RECEPTIONIST'
          });
        });
      } else if (selectedMotif) {
        items.push({
          id: `ITEM-${Math.floor(Math.random() * 1000)}`,
          name: selectedMotif.label,
          quantity: 1,
          unitPrice: selectedMotif.fee,
          totalPrice: selectedMotif.fee,
          actId: selectedMotif.actId || selectedMotif.id,
          codeInterne: selectedMotif.codeInterne || '',
          practitionerId: user?.id || '',
          practitionerName: user?.name || user?.username || 'Agent Accueil',
          practitionerRole: user?.role || 'RECEPTIONIST'
        });
      } else if (visitMotif) {
        items.push({
          id: `ITEM-${Math.floor(Math.random() * 1000)}`,
          name: getOrientationData(visitMotif).label,
          quantity: 1,
          unitPrice: getOrientationData(visitMotif).fee,
          totalPrice: getOrientationData(visitMotif).fee,
          practitionerId: user?.id || '',
          practitionerName: user?.name || user?.username || 'Agent Accueil',
          practitionerRole: user?.role || 'RECEPTIONIST'
        });
      }

      if (notebookAdded) {
        items.push({
          id: `ITEM-CARNET`,
          name: 'Carnet Médical',
          quantity: 1,
          unitPrice: 1000,
          totalPrice: 1000,
          practitionerId: user?.id || '',
          practitionerName: user?.name || user?.username || 'Agent Accueil',
          practitionerRole: user?.role || 'RECEPTIONIST'
        });
      }

      const reqType = selectedMotif?.category === 'CONSULTATIONS' ? 'CONSULTATION' :
                       selectedMotif?.category === 'MATERNITE' ? 'MATERNITE' :
                       selectedMotif?.category === 'URGENCES' ? 'HOSPITALISATION' : // compatible with original type limits
                       visitMotif === 'CONSULTATION' ? 'CONSULTATION' : 
                       visitMotif === 'LABORATOIRE' ? 'LABORATOIRE' : 
                       visitMotif === 'MATERNITE' ? 'MATERNITE' : 
                       visitMotif === 'HOSPITALISATION' ? 'HOSPITALISATION' : 'AUTRE';

      // Specialty-Specific Same-Day Redundancy Check
      const today = new Date().toISOString().split('T')[0];
      const targetSpecialityName = selectedMotif?.speciality || 'Médecine générale';
      const targetMotifLabel = selectedMotif?.label || getOrientationData(visitMotif || 'CONSULTATION').label;

      const existingSameSpecialtyTicket = paymentRequests.find(pr => 
        pr.patientId === patientId && 
        pr.createdAt?.startsWith(today) &&
        (pr.status === 'PENDING' || pr.status === 'PAID') &&
        pr.items?.some(item => 
          (item.name || '').toLowerCase().includes(targetMotifLabel.toLowerCase()) || 
          (item.name || '').toLowerCase().includes(targetSpecialityName.toLowerCase())
        )
      );

      if (existingSameSpecialtyTicket) {
        if (existingSameSpecialtyTicket.status === 'PENDING') {
          window.dispatchEvent(new CustomEvent('app-notification', { 
            detail: `ℹ️ Un ticket d'admission pour « ${targetMotifLabel} » est déjà en cours et en attente de paiement à la Caisse (Réf: ${existingSameSpecialtyTicket.id}).` 
          }));
          setSelectedTxForProforma(existingSameSpecialtyTicket);
          setSelectedHistoryDate(todayStr);
          setStep('summary');
          setIsSaving(false);
          return;
        }
      }

      const isFreeFollowUpVisit = Boolean(activeFollowUpCheck.isFreeFollowUp);
      const bypassCashier = isFreeFollowUpVisit && !notebookAdded;
      const effectiveItems = isFreeFollowUpVisit
        ? items.map(it => it.id === 'ITEM-CARNET' ? it : { ...it, unitPrice: 0, totalPrice: 0, name: `${it.name} (Suivi Gratuit)` })
        : items;

      // Visit Cycle (Parcours Patient): Open new ACTIF cycle or append destination to existing ACTIF cycle
      const visitDestMeta = {
        service: selectedMotif?.serviceId || visitMotif || 'Consultation',
        serviceId: selectedMotif?.serviceId || '',
        motif: visitMotif || '',
        motifLabel: selectedMotif?.label || visitMotif || '',
        routedAt: new Date().toISOString(),
        routedBy: user?.name || user?.username || 'Agent Accueil',
      };
      const existingActiveVisit = rerouteVisitId
        ? { visite_id: rerouteVisitId, id: rerouteVisitId }
        : await findActiveVisitForPatient([patientId, dmeId, finalPatient.id].filter(Boolean) as string[], activeTenantId);
      let activeVisiteId = existingActiveVisit?.visite_id || existingActiveVisit?.id || '';
      if (activeVisiteId) {
        await appendDestinationToVisitCycle({ visiteId: activeVisiteId, destination: visitDestMeta });
      } else {
        try {
          const openedVisit = await openVisitCycle({
            patientId,
            dmeId,
            patientName: `${finalPatient.lastName} ${finalPatient.firstName}`.trim(),
            destination: visitDestMeta,
            user,
            establishment,
          });
          activeVisiteId = openedVisit.visite_id;
        } catch (visitErr: any) {
          if (visitErr instanceof VisitCycleConflictError || visitErr?.status === 409) {
            const conflictVisit = visitErr.visit as VisitCycle;
            setActiveCycleLockModal({ patient: finalPatient, visit: conflictVisit });
            setIsSaving(false);
            return;
          }
          throw visitErr;
        }
      }

      // Snapshot active partner / convention onto the patient's active visite_id cycle
      const assignedPartnerId = String((finalPatient as any).partenaire_id || (currentPatient as any).partenaire_id || '').trim();
      const assignedPartnerObj = activePartners.find((p) => p.id === assignedPartnerId) || null;
      const assignedMatricule = String((finalPatient as any).partenaire_matricule || (currentPatient as any).partenaire_matricule || '').trim();
      if (activeVisiteId && assignedPartnerObj) {
        updateDoc(doc(db, 'visites', activeVisiteId), sanitizeData({
          partenaire_id: assignedPartnerObj.id,
          partenaire_nom: assignedPartnerObj.nom,
          partenaire_code: assignedPartnerObj.code_partenaire,
          partenaire_mode_avantage: assignedPartnerObj.mode_avantage,
          ...(assignedMatricule ? { partenaire_matricule: assignedMatricule } : {}),
        })).catch(() => {});
      }

      // Compute automatic partner advantage pricing breakdown if a valid active partner is attached
      const partnerModuleCode = normalizeToPartnerModuleCode(
        selectedMotif?.category || selectedMotif?.serviceId || selectedMotif?.label || reqType
      );
      const partnerPricing = computePartnerPricing({
        partner: assignedPartnerObj,
        rules: partnerRules,
        moduleCode: partnerModuleCode,
        prixInitial: totalToPay,
        acteId: selectedMotif?.actId || selectedMotif?.id,
        acteLabel: selectedMotif?.label || visitMotif || undefined,
      });

      const finalBillAmount = partnerPricing ? partnerPricing.net_a_payer_patient : totalToPay;

      let p5 = Promise.resolve();
      let reqIdForLog = '';
      let createdRequest: PaymentRequest | null = null;
      if (!bypassCashier) {
        createdRequest = {
          id: `REQ-${Math.floor(Math.random() * 9000) + 1000}`,
          patientId: patientId,
          patientName: `${finalPatient.lastName} ${finalPatient.firstName}`,
          visite_id: activeVisiteId,
          requestingService: 'Accueil',
          sourceModule: 'Reception',
          type: reqType,
          items: effectiveItems,
          totalAmount: finalBillAmount,
          amountPaid: 0,
          status: finalBillAmount <= 0 ? 'PAID' : 'PENDING',
          createdAt: new Date().toISOString(),
          createdBy: user?.name || user?.username || 'Système',
          createdById: user?.id || '',
          practitionerId: user?.id || '',
          practitionerName: user?.name || user?.username || 'Agent Accueil',
          practitionerRole: user?.role || 'RECEPTIONIST',
          requestedBy: user?.name || user?.username || 'Agent Accueil',
          requestedById: user?.id || '',
          prescriberName: soinsPrescriberName.trim() || undefined,
          prescriberLicense: soinsPrescriberLicense.trim() || undefined,
          requiresPrescription: Boolean(selectedMotif?.requiresPrescription),
          ...(partnerPricing
            ? {
                partenaire_id: partnerPricing.partenaire_id,
                partenaire_nom: partnerPricing.partenaire_nom,
                partenaire_code: partnerPricing.partenaire_code,
                partenaire_matricule: assignedMatricule || undefined,
                mode_avantage: partnerPricing.mode_avantage,
                partenaire_module_code: partnerPricing.module_code,
                prix_unitaire_initial: partnerPricing.prix_unitaire_initial,
                taux_avantage_applique: partnerPricing.taux_avantage_applique,
                montant_avantage: partnerPricing.montant_avantage,
                net_a_payer_patient: partnerPricing.net_a_payer_patient,
              }
            : {}),
        } as any;
        reqIdForLog = createdRequest.id;
        const tenantStampedRequest = stampTenantData(createdRequest, user, establishment);
        p5 = setDoc(doc(db, 'payment_requests', createdRequest.id), sanitizeData(tenantStampedRequest));
      }

      // Calculate Routing Destination Service Name and Queue
      let targetQueue = 'Médecine Générale';
      let targetSpeciality = 'Médecine générale';
      let targetService = 'Consultation';

      if (selectedMotif) {
        targetQueue = selectedMotif.queueName;
        targetSpeciality = selectedMotif.speciality;

        // Check hospital services configurations from live hook or fallback
        const matched = (hospitalServices || []).find((s: any) => 
          s.id.toLowerCase() === selectedMotif.serviceId.toLowerCase() ||
          s.name.toLowerCase() === selectedMotif.serviceId.toLowerCase()
        );
        if (matched) {
          targetService = matched.name;
        } else {
          // fallback standard mappings
          if (selectedMotif.serviceId === 'SRV-MATERNITE') targetService = 'Maternité';
          else if (selectedMotif.serviceId === 'SRV-URGENCES') targetService = 'Urgences';
          else if (selectedMotif.serviceId === 'SRV-HOSPITALISATION') targetService = 'Hospitalisation';
          else if (selectedMotif.serviceId === 'SRV-LABO') targetService = 'Laboratoire';
          else if (selectedMotif.serviceId === 'SRV-INFIRMIER') targetService = 'Soins infirmiers';
          else if (selectedMotif.serviceId === 'SRV-VACCINATION') targetService = 'Vaccination';
          else if (selectedMotif.serviceId === 'SRV-PHARMACIE') targetService = 'Pharmacie';
          else targetService = selectedMotif.queueName || 'Consultation';
        }
      } else {
        targetService = 
          visitMotif === 'CONSULTATION' ? 'Consultation' :
          visitMotif === 'URGENCE' ? 'Urgences' :
          visitMotif === 'LABORATOIRE' ? 'Laboratoire' :
          visitMotif === 'SOIN_INFIRMIER' ? 'Soins infirmiers' :
          visitMotif === 'MATERNITE' ? 'Maternité' : 'Consultation';

        targetQueue = 
          visitMotif === 'CONSULTATION' ? '' :
          visitMotif === 'URGENCE' ? 'Urgences' :
          visitMotif === 'LABORATOIRE' ? 'Laboratoire' :
          visitMotif === 'SOIN_INFIRMIER' ? 'Soins infirmiers' :
          visitMotif === 'MATERNITE' ? 'Maternité' : '';
          
        targetSpeciality = targetQueue;
      }

      // Explicit Gynecological Consultation check: ALWAYS routed to Consultation
      const isGynecoRecourse = 
        (selectedMotif?.label && /gynéco|gyneco/i.test(selectedMotif.label)) ||
        (selectedMotif?.speciality && /gynéco|gyneco/i.test(selectedMotif.speciality)) ||
        (selectedMotif?.queueName && /gynéco|gyneco/i.test(selectedMotif.queueName));

      // Direct Maternity Routing: ONLY CPN (prenatal/postnatal) and Accouchement (labor/delivery/cesarean)
      // Gynecological consultation ALWAYS routes to Consultation module
      const isMaternityService = !isGynecoRecourse && (
        selectedMotif?.category === 'MATERNITE' || 
        selectedMotif?.serviceId === 'SRV-MATERNITE' || 
        visitMotif === 'MATERNITE' ||
        (selectedMotif?.label && /cpn|accouchement|travail|césarienne|cesar|postnatale|grossesse/i.test(selectedMotif.label)) ||
        (targetService && /matern|cpn|accouchement|travail|césarienne/i.test(targetService)) ||
        (targetQueue && /matern|cpn|accouchement|travail|césarienne/i.test(targetQueue)) ||
        (targetSpeciality && /matern|cpn|accouchement|travail|césarienne/i.test(targetSpeciality))
      );

      if (isGynecoRecourse) {
        targetService = 'Consultation';
        targetQueue = 'Consultation Gynécologique';
        targetSpeciality = 'Gynécologie';
      }

      // Standard consultations MUST systematically pass through Nurse Triage (Soins Infirmiers)
      // so that vital signs (BP, Temp, Pulse, SpO2, Weight) are measured by the nurse before doctor consultation
      const isConsultationRecourse = 
        !isMaternityService && (
          selectedMotif?.category === 'CONSULTATIONS' ||
          visitMotif === 'CONSULTATION' ||
          targetService === 'Consultation' ||
          isGynecoRecourse
        );

      const effectiveSendToNurseTriage = isMaternityService ? false : (sendToNurseTriage || isConsultationRecourse);

      // Write database actions in parallel! (Stamped with active hospital structure)
      const tenantStampedPatient = stampTenantData(finalPatient, user, establishment);
      const p1 = setDoc(doc(db, 'patients', finalPatient.id), sanitizeData(tenantStampedPatient));

      const p2 = setDoc(doc(db, 'medical_records', dmeId), sanitizeData(stampTenantData({
        id: dmeId,
        patientId: patientId,
        createdAt: new Date().toISOString(),
        createdBy: user?.name || user?.username || 'Agent Accueil',
        createdById: user?.id || '',
        practitionerRole: user?.role || 'RECEPTIONIST',
        vitals: finalPatient.vitals || {},
        history: [
          {
            action: isMaternityService 
              ? `Patiente admise et orientée directement en Maternité (Triage sage-femme)`
              : isGynecoRecourse
              ? `Patiente admise en Consultation Gynécologique (Médecin / Spécialiste)`
              : `Patient enregistré - Motif de recours: ${selectedMotif?.label || visitMotif}`,
            user: user?.name || user?.username || 'Agent Accueil',
            userId: user?.id || '',
            date: todayStr,
            time: timeStr
          }
        ]
      }, user, establishment)));

      const visitDocRef = doc(collection(db, 'reception_visits'));
      const visitData = stampTenantData({
        id: visitDocRef.id,
        visite_id: activeVisiteId,
        patientId: patientId,
        patientName: `${finalPatient.lastName} ${finalPatient.firstName}`,
        date: todayStr,
        time: timeStr,
        motif: visitMotif,
        motifId: selectedMotif?.id || '',
        motifLabel: selectedMotif?.label || '',
        orientation: isMaternityService ? 'Maternité (Direct)' : isGynecoRecourse ? 'Consultation Gynécologique' : (selectedMotif?.label || getOrientationData(visitMotif || 'CONSULTATION').label),
        user: user?.name || user?.username || 'Agent Accueil',
        userId: user?.id || '',
        practitionerRole: user?.role || 'RECEPTIONIST',
        createdAt: new Date().toISOString()
      }, user, establishment);
      const p3 = setDoc(visitDocRef, sanitizeData(visitData));

      let p4 = Promise.resolve();
      if (!effectiveSendToNurseTriage && finalPatient.vitals) {
        const triageDocRef = doc(collection(db, 'triage_records'));
        const resolvedTriagePatientName =
          `${finalPatient.lastName || ''} ${finalPatient.firstName || ''}`.trim() ||
          (finalPatient as any).name ||
          'Patient';
        const resolvedRecorderName = user?.name || user?.username || 'Agent Accueil';
        const resolvedRecorderId = user?.id || '';
        p4 = setDoc(triageDocRef, sanitizeData(stampTenantData({
          id: triageDocRef.id,
          visite_id: activeVisiteId,
          patientId: patientId,
          patientName: resolvedTriagePatientName,
          visitId: visitDocRef.id,
          vitals: finalPatient.vitals,
          priority: computedPriorityAndAlerts.priority,
          priorityAlerts: computedPriorityAndAlerts.alerts,
          nurseName: resolvedRecorderName,
          nurseId: resolvedRecorderId,
          executedBy: resolvedRecorderName,
          executedById: resolvedRecorderId,
          executed_by_user_id: resolvedRecorderId,
          practitionerName: resolvedRecorderName,
          practitionerId: resolvedRecorderId,
          createdAt: new Date().toISOString(),
          createdBy: resolvedRecorderName,
          createdById: resolvedRecorderId,
          practitionerRole: user?.role || 'RECEPTIONIST'
        }, user, establishment)));
      }

      // Check for duplicate in queue locally (0ms delay) to prevent double clicks creating multiple records
      const initialStatus = effectiveSendToNurseTriage ? 'waiting_triage' : 'waiting';
      const targetSvcId = isGynecoRecourse ? 'SRV-CONSULTATION' : (isMaternityService ? 'SRV-MATERNITE' : (selectedMotif?.serviceId || ''));
      const alreadyInQueue = (globalWaitingQueue || []).some(
        q =>
          q.patientId === patientId &&
          (q.serviceId || '') === targetSvcId &&
          (q.status === 'waiting' || q.status === 'waiting_triage')
      );

      let p6 = Promise.resolve();
      let queueEntry: any = null;
      if (!alreadyInQueue) {
        const queueDocRef = doc(collection(db, 'service_queues'));
        queueEntry = stampTenantData({
          id: queueDocRef.id,
          visite_id: activeVisiteId,
          patientId: patientId,
          dmeId: dmeId,
          firstName: finalPatient.firstName,
          lastName: finalPatient.lastName,
          isLambda: finalPatient.isLambda || false,
          isAnonymous: finalPatient.isAnonymous || false,
          admissionMode: finalPatient.admissionMode || 'STANDARD',
          age: calculateAge(finalPatient.birthDate),
          gender: finalPatient.gender,
          time: timeStr,
          date: todayStr,
          motif: visitMotif,
          motifId: selectedMotif?.id || '',
          motifLabel: selectedMotif?.label || '',
          speciality: isGynecoRecourse 
            ? 'Gynécologie' 
            : isMaternityService 
            ? (/accouchement|travail|césarienne|cesar/i.test(selectedMotif?.label || '') ? 'Salle de travail / Accouchement' : 'Consultation Prénatale (CPN)') 
            : targetSpeciality,
          queueName: isGynecoRecourse 
            ? 'Consultation Gynécologique' 
            : isMaternityService 
            ? (targetQueue || 'Salle d\'attente CPN') 
            : targetQueue,
          service: isGynecoRecourse ? 'Consultation' : isMaternityService ? 'Maternité' : targetService,
          serviceId: targetSvcId,
          status: initialStatus,
          paymentStatus: isFreeFollowUpVisit ? 'EXONERE' : bypassCashier ? 'EXONERE' : 'AWAITING_PAYMENT',
          statut_financier: isFreeFollowUpVisit ? 'EXONERE' : bypassCashier ? 'EXONERE' : 'EN_ATTENTE',
          paymentRequestId: createdRequest?.id || '',
          attente_module: bypassCashier ? (effectiveSendToNurseTriage ? 'SOINS' : 'CONSULTATION') : 'CAISSE',
          takenInCharge: false,
          isFreeFollowUp: isFreeFollowUpVisit,
          freeFollowUpRef: activeFollowUpCheck.lastPaidInvoiceId || '',
          prescriberName: soinsPrescriberName.trim() || undefined,
          prescriberLicense: soinsPrescriberLicense.trim() || undefined,
          priority: effectiveSendToNurseTriage ? 'normal' : computedPriorityAndAlerts.priority,
          priorityAlerts: effectiveSendToNurseTriage ? [] : computedPriorityAndAlerts.alerts,
          admittedBy: user?.name || user?.username || 'Agent Accueil',
          admittedById: user?.id || '',
          practitionerId: user?.id || '',
          practitionerName: user?.name || user?.username || 'Agent Accueil',
          practitionerRole: user?.role || 'RECEPTIONIST',
          vitals: finalPatient.vitals ? {
            temp: finalPatient.vitals?.temp,
            bp: `${finalPatient.vitals?.bpSys}/${finalPatient.vitals?.bpDia}`,
            pulse: finalPatient.vitals?.pulse,
            spo2: finalPatient.vitals?.spo2,
            weight: finalPatient.vitals?.weight,
            height: finalPatient.vitals?.height,
            bmi: finalPatient.vitals?.bmi
          } : null,
          createdAt: new Date().toISOString()
        }, user, establishment);
        p6 = setDoc(queueDocRef, sanitizeData(queueEntry));
      }

      let p7 = Promise.resolve();
      if (selectedMotif?.category === 'HOSPITALISATION') {
        const hospDocRef = doc(collection(db, 'hospitalisation_requests'));
        p7 = setDoc(hospDocRef, sanitizeData(stampTenantData({
          id: hospDocRef.id,
          patientId: patientId,
          patientName: `${finalPatient.lastName} ${finalPatient.firstName}`,
          service: 'Admission Directe',
          motif: selectedMotif.label,
          priority: computedPriorityAndAlerts.priority === 'normal' ? 'Normal' : (computedPriorityAndAlerts.priority === 'urgent' ? 'Urgent' : 'Critique'),
          status: 'pending',
          createdAt: new Date().toISOString(),
          requestedBy: user?.name || 'Agent Accueil'
        }, user, establishment)));
      }

      let p8 = Promise.resolve();
      if (selectedMotif?.category === 'URGENCES' || visitMotif === 'URGENCE' || targetService === 'Urgences' || targetQueue === 'Urgences') {
        const erDocRef = doc(collection(db, 'emergency_patients'));
        p8 = setDoc(erDocRef, sanitizeData(stampTenantData({
          id: erDocRef.id,
          patientId: patientId,
          patientDme: dmeId,
          patientName: `${finalPatient.lastName} ${finalPatient.firstName}`,
          firstName: finalPatient.firstName,
          lastName: finalPatient.lastName,
          age: calculateAge(finalPatient.birthDate),
          gender: finalPatient.gender,
          arrivalDate: todayStr,
          arrivalTime: timeStr,
          arrivalTimestamp: new Date().toISOString(),
          arrivalMotif: selectedMotif?.label || 'Admission Urgences',
          orientationSource: 'Accueil',
          status: 'En attente',
          vitals: finalPatient.vitals ? [{
            id: `vit_${Date.now()}`,
            timestamp: new Date().toISOString(),
            date: todayStr,
            time: timeStr,
            bpSys: finalPatient.vitals.bpSys,
            bpDia: finalPatient.vitals.bpDia,
            heartRate: finalPatient.vitals.pulse,
            temp: finalPatient.vitals.temp,
            spo2: finalPatient.vitals.spo2,
            weight: finalPatient.vitals.weight,
            height: finalPatient.vitals.height,
            measuredBy: user?.name || 'Agent Accueil'
          }] : [],
          cares: [],
          followUps: [],
          voiceNotes: []
        }, user, establishment)));
      }

      let p9 = Promise.resolve();
      const isSoinRecourse = 
        visitMotif === 'SOIN_INFIRMIER' || 
        selectedMotif?.category === 'SOINS' || 
        selectedMotif?.serviceId === 'SRV-INFIRMIER' || 
        (targetService || '').toLowerCase().includes('soin');

      if (isSoinRecourse) {
        const soinsToCreate =
          selectedSoinsMotifs.length > 0 && currentMotifCategory === 'SOINS'
            ? selectedSoinsMotifs
            : [selectedMotif || { id: 'SOIN-DEFAULT', label: 'Soin Infirmier / Pansement Ambulatoire', fee: 2500, requiresPrescription: false }];

        p9 = Promise.all(
          soinsToCreate.map((soinMotif: any) => {
            const actDocRef = doc(collection(db, 'nursing_acts'));
            const actLabel = soinMotif?.label || 'Soin Infirmier / Pansement Ambulatoire';
            return setDoc(actDocRef, sanitizeData(stampTenantData({
              id: actDocRef.id,
              visite_id: activeVisiteId,
              patientId: patientId,
              patientDme: dmeId,
              patientName: `${finalPatient.lastName} ${finalPatient.firstName}`,
              careName: actLabel,
              actName: actLabel,
              name: actLabel,
              actType: actLabel,
              motif: actLabel,
              unitPrice: Number(soinMotif?.fee || 0),
              source: 'ACCUEIL',
              origin: 'ACCUEIL',
              status: 'EN ATTENTE',
              priority: computedPriorityAndAlerts.priority === 'normal' ? 'NORMAL' : (computedPriorityAndAlerts.priority === 'urgent' ? 'HIGH' : 'CRITICAL'),
              paymentStatus: 'AWAITING_PAYMENT',
              payment_status: 'EN_ATTENTE_CAISSE',
              paymentRequestId: createdRequest?.id || '',
              prescriberName: soinsPrescriberName.trim() || undefined,
              prescriberLicense: soinsPrescriberLicense.trim() || undefined,
              requiresPrescription: Boolean(soinMotif?.requiresPrescription),
              createdAt: new Date().toISOString(),
              requestedBy: user?.name || user?.username || 'Agent Accueil',
              requestedById: user?.id || '',
              admittedAt: todayStr
            }, user, establishment)));
          })
        ).then(() => {});
      }

      let p10 = Promise.resolve();
      const isLabRecourse = 
        visitMotif === 'LABORATOIRE' || 
        selectedMotif?.category === 'LABORATOIRE' || 
        selectedMotif?.serviceId === 'SRV-LABO' || 
        (targetService || '').toLowerCase().includes('labo');

      if (isLabRecourse) {
        const labDocRef = doc(collection(db, 'lab_requests'));
        const examLabel = selectedMotif?.label || 'Analyse de Laboratoire Demandée';
        p10 = setDoc(labDocRef, sanitizeData(stampTenantData({
          id: labDocRef.id,
          patientId: patientId,
          patientDme: dmeId,
          patientName: `${finalPatient.lastName} ${finalPatient.firstName}`,
          exams: [{
            actId: `ACT-LAB-${Date.now()}`,
            name: examLabel,
            price: totalToPay || 2500,
            category: 'Analyses Générales',
            sampleType: 'Tube standard'
          }],
          clinicalContext: {
            motif: examLabel,
            diagnostic: 'Bilan direct laboratoire',
            note: 'Admission directe accueil'
          },
          status: 'en attente',
          billingStatus: 'pending',
          paymentRequestId: createdRequest?.id || '',
          createdAt: new Date().toISOString(),
          requestedBy: user?.name || user?.username || 'Agent Accueil',
          doctor: user?.name || user?.username || 'Agent Accueil',
          priority: computedPriorityAndAlerts.priority === 'normal' ? 'Normal' : 'Urgent',
          origin: 'ACCUEIL'
        }, user, establishment)));
      }

      // Optimistically update local states immediately (0ms delay)
      setPatients(prev => [finalPatient, ...prev.filter(p => p.id !== finalPatient.id)]);
      if (createdRequest && setPaymentRequests) {
        setPaymentRequests(prev => [createdRequest!, ...prev.filter(r => r.id !== createdRequest!.id)]);
      }
      if (queueEntry && setGlobalWaitingQueue) {
        setGlobalWaitingQueue(prev => [queueEntry, ...prev.filter(q => q.id !== queueEntry.id)]);
      }

      // Set selectedTxForProforma & build distinct 80mm Bon d'Orientation (non-financial)
      const nowAdm = new Date();
      const dd = String(nowAdm.getDate()).padStart(2, '0');
      const mm = String(nowAdm.getMonth() + 1).padStart(2, '0');
      const yyyy = nowAdm.getFullYear();
      const hh = String(nowAdm.getHours()).padStart(2, '0');
      const min = String(nowAdm.getMinutes()).padStart(2, '0');
      const nextQueueNum = String((todaysRequests?.length || 0) + 1).padStart(2, '0');
      const resolvedDestLabel = isMaternityService
        ? 'MATERNITÉ'
        : isSoinRecourse
        ? 'SOINS INFIRMIERS'
        : isLabRecourse
        ? 'LABORATOIRE'
        : /urgence/i.test(String(targetService || ''))
        ? 'URGENCES'
        : String(targetService || 'CONSULTATION').toUpperCase();

      const partnerDisplayName =
        (finalPatient as any)?.partenaire_nom ||
        (createdRequest as any)?.partenaire_nom ||
        (createdRequest as any)?.insuranceName ||
        '';
      const partnerCard =
        (finalPatient as any)?.partenaire_matricule ||
        (createdRequest as any)?.partenaire_matricule ||
        '';
      const partnerCovered =
        Boolean(partnerDisplayName) &&
        ((createdRequest as any)?.mode_avantage === 'PRISE_EN_CHARGE' || Number(totalToPay) <= 0);

      const slipPayload: OrientationSlipData = {
        visiteId: visitDocRef.id,
        queueNumber: nextQueueNum,
        serviceDestinataire: resolvedDestLabel,
        patientName: `${finalPatient.lastName || ''} ${finalPatient.firstName || ''}`.trim() || 'Patient',
        patientId: finalPatient.id,
        patientPhone: finalPatient.phone || '',
        dmeNumber: finalPatient.dmeNumber || finalPatient.id,
        partnerName: partnerDisplayName || undefined,
        partnerCardNumber: partnerCard || undefined,
        admissionDateTime: `${dd}/${mm}/${yyyy} à ${hh}:${min}`,
        agentAccueil: user?.name || user?.username || 'Agent Accueil',
        billingStatusTag: partnerCovered
          ? 'COUVERT_PARTENAIRE'
          : Number(totalToPay) <= 0
          ? 'ACQUITTE_OU_GRATUIT'
          : 'A_REGLER_CAISSE',
        motifLabel: selectedMotif?.label || (typeof visitMotif === 'string' ? visitMotif : undefined),
      };

      setOrientationSlipData(slipPayload);
      setOrientationWaAutoSent(false);
      setOpenOrientationWhatsApp(false);
      setSelectedTxForProforma(createdRequest);
      setSelectedHistoryDate(todayStr);
      setStep('summary');
      setIsSaving(false);
      if (autoPrintOrientation) {
        setShowOrientationSlip(true);
      }
      if (establishment.whatsappOrientationMode === 'AUTO' && slipPayload.patientPhone) {
        sendOrientationSlipAutoWhatsApp(slipPayload, establishment).then((ok) => {
          if (ok) {
            setOrientationWaAutoSent(true);
            window.dispatchEvent(
              new CustomEvent('app-notification', {
                detail: `Bon d'Orientation envoyé automatiquement par WhatsApp à ${slipPayload.patientName}.`,
              })
            );
          }
        });
      }

      // Live trigger notifications toast immediately
      const toastMsg = isMaternityService
        ? `Admission enregistrée pour ${finalPatient.lastName} ${finalPatient.firstName} -> Transférée directement en Maternité (Triage sage-femme)`
        : isSoinRecourse
        ? `Admission enregistrée pour ${finalPatient.lastName} ${finalPatient.firstName} -> Transféré(e) en Soins Infirmiers (Ambulatoire)`
        : isLabRecourse
        ? `Admission enregistrée pour ${finalPatient.lastName} ${finalPatient.firstName} -> Orienté(e) vers le Laboratoire`
        : effectiveSendToNurseTriage
        ? `Admission enregistrée pour ${finalPatient.lastName} ${finalPatient.firstName} -> Transféré(e) en File de Triage Infirmier`
        : `Admission et orientation effectuées pour ${finalPatient.lastName} ${finalPatient.firstName}`;
      
      window.dispatchEvent(new CustomEvent('app-notification', { detail: toastMsg }));

      // Persist all writes and audit logs asynchronously via IndexedDB local cache + background sync
      Promise.all([p1, p2, p3, p4, p5, p6, p7, p8, p9, p10]).catch(err => {
        console.warn("Background admission sync warning:", err);
      });

      Promise.all([
        logAudit(`Création Dossier Patient & Admission`, { patientId, patientName: `${finalPatient.lastName} ${finalPatient.firstName}` }),
        logAudit(`Création Visite d'admission`, { visitId: visitDocRef.id, motif: selectedMotif?.label || visitMotif }),
        (!effectiveSendToNurseTriage && finalPatient.vitals) ? logAudit(`Triage avec calcul priorité effectué: ${computedPriorityAndAlerts.priority}`, { patientId }) : Promise.resolve(),
        logAudit(isMaternityService ? `Orientation directe en Maternité (Triage infirmier général contourné)` : (effectiveSendToNurseTriage ? `Orientation vers File de Triage Infirmier` : `Orientation Patient vers ${targetService} (${targetQueue})`), { patientId }),
        reqIdForLog ? logAudit(`Création de la demande de paiement d'admission`, { reqId: reqIdForLog, amount: totalToPay }) : Promise.resolve()
      ]).catch(() => {});

    } catch (err: any) {
      console.error("Firestore persistence failed matching requirements:", err);
      alert(`Erreur d'enregistrement: ${err.message}`);
    } finally {
      setIsSaving(false);
      setRerouteVisitId(null);
      setSelectedSoinsMotifs([]);
    }
  };

  const handleSavePatientProfile = async (continueToTriage = false) => {
    if (!permissions.canWrite || !currentPatient.lastName?.trim() || !currentPatient.firstName?.trim()) return;
    setIsSavingProfile(true);
    try {
      const targetId = currentPatient.id || currentPatient.patientId || `PAT-${Date.now()}`;
      const updatedPatient = stampTenantData({
        ...currentPatient,
        id: targetId,
        patientId: currentPatient.patientId || targetId,
        updatedAt: new Date().toISOString(),
        updatedBy: user?.name || user?.username || 'Agent Accueil'
      }, user, establishment);

      const assignedPartnerObj = (updatedPatient as any)?.partenaire_id
        ? activePartners.find((p) => p.id === (updatedPatient as any).partenaire_id) || null
        : null;
      const assignedMatricule = assignedPartnerObj ? String((updatedPatient as any)?.partenaire_matricule || '').trim() : '';

      await Promise.all([
        setDoc(doc(db, 'patients', targetId), sanitizeData({
          ...updatedPatient,
          partenaire_id: assignedPartnerObj ? assignedPartnerObj.id : '',
          partenaire_nom: assignedPartnerObj ? assignedPartnerObj.nom : '',
          partenaire_matricule: assignedMatricule,
        }), { merge: true }),
        setDoc(doc(db, 'patient_records', targetId), sanitizeData({
          id: targetId,
          patientId: targetId,
          lastName: updatedPatient.lastName,
          firstName: updatedPatient.firstName,
          phone: updatedPatient.phone || '',
          birthDate: updatedPatient.birthDate || '',
          gender: updatedPatient.gender || 'M',
          address: updatedPatient.address || '',
          cni: updatedPatient.cni || '',
          partenaire_id: assignedPartnerObj ? assignedPartnerObj.id : '',
          partenaire_nom: assignedPartnerObj ? assignedPartnerObj.nom : '',
          partenaire_matricule: assignedMatricule,
          updatedAt: new Date().toISOString()
        }), { merge: true }),
        propagatePatientPartnerToActiveCycle({
          tenantId: activeTenantId,
          patientId: targetId,
          partner: assignedPartnerObj,
          matricule: assignedMatricule,
          rules: partnerRules,
        }),
        logAudit('Modification profil patient (Accueil)', { patientId: targetId, patientName: `${updatedPatient.lastName} ${updatedPatient.firstName}` })
      ]);

      setCurrentPatient(updatedPatient);
      setIsEditingPatientProfile(false);
      window.dispatchEvent(new CustomEvent('app-notification', {
        detail: `Profil patient mis à jour : ${updatedPatient.lastName} ${updatedPatient.firstName}`
      }));

      if (continueToTriage) {
        setStep('triage');
      } else {
        setStep('search');
      }
    } catch (err) {
      console.error('Erreur mise à jour profil patient:', err);
    } finally {
      setIsSavingProfile(false);
    }
  };

  const waitingCount = useMemo(() => {
    return (globalWaitingQueue || []).filter(q => {
      const isCleared = Boolean(q.takenInCharge) || q.attente_module === 'EN_COURS' ||
        ['in_consultation', 'IN_PROGRESS', 'COMPLETED', 'discharged'].includes(q.status);
      return !isCleared && (q.status === 'waiting' || q.status === 'waiting_triage');
    }).length;
  }, [globalWaitingQueue]);

  const activeWaitingList = useMemo(() => {
    // Return all patients in the queue for today that are strictly waiting and not yet taken in charge
    return (globalWaitingQueue || []).filter(q => {
      const isCleared = Boolean(q.takenInCharge) || q.attente_module === 'EN_COURS' ||
        ['in_consultation', 'IN_PROGRESS', 'COMPLETED', 'discharged'].includes(q.status);
      return !isCleared && (q.status === 'waiting' || q.status === 'waiting_triage');
    });
  }, [globalWaitingQueue]);

  const todaysRequests = useMemo(() => {
    const todayStr = new Date().toISOString().split('T')[0];
    return paymentRequests.filter(pr => (pr.sourceModule === 'Reception' || pr.sourceModule === 'RECEPTION') && pr.createdAt && pr.createdAt.startsWith(todayStr));
  }, [paymentRequests]);

  const calculateAge = (dateString?: string) => {
    if (!dateString) return 0;
    const today = new Date();
    const birthDate = new Date(dateString);
    if (isNaN(birthDate.getTime())) return 0;
    let age = today.getFullYear() - birthDate.getFullYear();
    const m = today.getMonth() - birthDate.getMonth();
    if (m < 0 || (m === 0 && today.getDate() < birthDate.getDate())) age--;
    return age;
  };

  const handleDischarge = async (id: string) => {
    if (isProcessingDischarge) return;
    if (!permissions.canWrite) {
      setDischargeError({ patientId: id, message: "Action non autorisée : votre rôle dispose d'un accès en lecture seule." });
      return;
    }
    const patient = enrichedPatientsToDischarge.find(p => p.id === id);
    if (!patient) return;

    // Strict criteria safety checks
    const unmet: string[] = [];
    if (patient.medicalClearance !== true) unmet.push("Autorisation médicale obligatoire manquante");
    if (patient.hospitalizationClosed !== true) unmet.push("Dossier d'hospitalisation non clos");
    if ((patient as any).hasOutstandingEmergencyDebt === true || (patient as any).isLockedForDischarge === true) {
      unmet.push("🔒 BLOQUÉ : Dette d'urgence non réglée");
    }

    // Global DB Check across ALL hospital modules (Consultations, Hospitalisation, Labo, Pharmacie, Soins, Dettes)
    const targetPatientIds = Array.from(new Set([patient.patientId, patient.id, patient.dmeId].filter(Boolean)));
    const dbUnpaidDetails: string[] = [];
    let dbUnpaidSum = 0;
    const activeInpatientDocsToClose: Array<{ id: string; lockedDays: number }> = [];

    try {
      // 0. Lock final inpatient stay day count & reconcile exact hospitalization fee in Caisse BEFORE clearance check
      for (const pid of targetPatientIds) {
        const inpSnap = await getDocs(
          query(collection(db, 'inpatient_records'), where('patientId', '==', pid), where('status', '==', 'admitted'))
        );
        for (const inpDoc of inpSnap.docs) {
          const rec = { id: inpDoc.id, ...inpDoc.data() } as any;
          if (!belongsToTenant(rec, activeTenantId)) continue;
          const synced = await syncInpatientProRataBilling({
            record: rec,
            user,
            establishment,
            endDate: new Date(),
            isFinalLock: true,
          });
          if (synced) {
            activeInpatientDocsToClose.push({ id: rec.id, lockedDays: synced.days });
            await updateDoc(doc(db, 'inpatient_records', rec.id), {
              finalDaysLocked: true,
              lockedDays: synced.days,
              totalHospitalizationFee: synced.totalAmount,
              lastUpdated: new Date().toISOString(),
            }).catch(() => {});
          }
        }
      }

      for (const pid of targetPatientIds) {
        const [prSnap, debtSnap, rxSnap, labSnap] = await Promise.all([
          getDocs(query(collection(db, 'payment_requests'), where('patientId', '==', pid))),
          getDocs(query(collection(db, 'dettes_patient'), where('patientId', '==', pid), where('status', '==', 'PENDING'))),
          getDocs(query(collection(db, 'pending_prescriptions'), where('patientId', '==', pid))),
          getDocs(query(collection(db, 'lab_requests'), where('patientId', '==', pid)))
        ]);

        prSnap.docs.forEach(d => {
          const data = d.data();
          if (!belongsToTenant(data, activeTenantId)) return;
          const st = String(data.status || '').toUpperCase();
          if (['PAID', 'SOLDE', 'DELIVERED', 'CANCELLED', 'ANNULE'].includes(st)) return;
          const rem = Number(data.remainingAmount ?? ((data.totalAmount || 0) - (data.amountPaid || 0)));
          if (rem > 0) {
            dbUnpaidSum += rem;
            const itemLbl = data.items?.[0]?.name || data.type || 'Facture Caisse';
            dbUnpaidDetails.push(`${itemLbl} (${rem.toLocaleString()} FCFA)`);
          }
        });

        debtSnap.docs.forEach(d => {
          const data = d.data();
          if (!belongsToTenant(data, activeTenantId)) return;
          const amt = Number(data.amount || data.remainingAmount || 0);
          if (amt > 0) {
            dbUnpaidSum += amt;
            dbUnpaidDetails.push(`Dette ${data.origin || 'Patient'} (${amt.toLocaleString()} FCFA)`);
          }
        });

        rxSnap.docs.forEach(d => {
          const data = d.data();
          if (!belongsToTenant(data, activeTenantId)) return;
          const st = String(data.status || '').toUpperCase();
          const pSt = String(data.paymentStatus || '').toUpperCase();
          if (!['PAID', 'DELIVERED', 'DISPENSED', 'CANCELLED'].includes(st) && !['PAID', 'SOLDE'].includes(pSt)) {
            const amt = Number(data.totalAmount || 0);
            if (amt > 0) {
              dbUnpaidSum += amt;
              dbUnpaidDetails.push(`Ordonnance Pharmacie (${amt.toLocaleString()} FCFA)`);
            }
          }
        });

        labSnap.docs.forEach(d => {
          const data = d.data();
          if (!belongsToTenant(data, activeTenantId)) return;
          const pSt = String(data.paymentStatus || '').toUpperCase();
          if (!['PAID', 'SOLDE'].includes(pSt) && String(data.status || '').toUpperCase() !== 'CANCELLED') {
            const amt = Number(data.totalCost || data.totalAmount || data.price || 0);
            if (amt > 0) {
              dbUnpaidSum += amt;
              dbUnpaidDetails.push(`Examen Labo ${data.examName || ''} (${amt.toLocaleString()} FCFA)`);
            }
          }
        });
      }
    } catch (e) {
      console.error("Erreur vérification globale des impayés:", e);
    }

    if (dbUnpaidSum > 0 || patient.financialClearance !== true) {
      const uniqueDetails = Array.from(new Set(dbUnpaidDetails));
      const detailText = uniqueDetails.length > 0
        ? `Impayés détectés (${dbUnpaidSum.toLocaleString()} FCFA) : ${uniqueDetails.join(', ')}`
        : "Solde ou régularisation de facturation de caisse non accomplie";
      unmet.push(detailText);
    }

    if (unmet.length > 0) {
      setDischargeError({
        patientId: id,
        message: `${unmet.join('. ')}.`
      });
      // Clear message after 10 seconds
      setTimeout(() => {
        setDischargeError(null);
      }, 10000);
      return;
    }

    try {
      setIsProcessingDischarge(id);
      setDischargeError(null);

      // 1. Create entrance inside 'discharges' collection
      const dischargeDocRef = doc(collection(db, 'discharges'));
      const dischargeData = stampTenantData({
        id: dischargeDocRef.id,
        visite_id: (patient as any).visite_id || '',
        patientId: patient.id,
        patientName: patient.name,
        department: patient.department || 'Général',
        admissionDate: patient.admissionDate,
        dischargeDate: new Date().toLocaleDateString('fr-FR'),
        dischargeTime: new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }),
        user: user?.name || 'Agent d\'accueil',
        status: 'completed',
        createdAt: new Date().toISOString()
      }, user, establishment);

      const notifDocRef = doc(collection(db, 'notifications'));

      // Save database actions in parallel + strictly close Visit Cycle (ACTIF -> CLOTURE)
      const p1 = setDoc(dischargeDocRef, sanitizeData(dischargeData));
      const docIdsToDelete: string[] = Array.from(
        new Set([...((patient as any).mergedDischargeDocIds || []), patient.docId || patient.id].filter(Boolean))
      );
      const p2 = Promise.all(
        docIdsToDelete.map(did => deleteDoc(doc(db, 'discharges_waiting', did)).catch(() => {}))
      );
      const p3 = setDoc(notifDocRef, sanitizeData(stampTenantData({
        id: notifDocRef.id,
        message: `Sortie administrative validée pour ${patient.name} (${patient.id})`,
        module: 'Reception',
        targetModules: ['Cashier', 'Dashboard', 'Doctor'],
        createdAt: new Date().toISOString()
      }, user, establishment)));
      const p4 = logAudit(`Sortie administrative validée`, { patientId: patient.id, patientName: patient.name, visiteId: (patient as any).visite_id || '' });
      const p5 = closeVisitCycle({
        visiteId: (patient as any).visite_id || undefined,
        patientIds: targetPatientIds,
        dischargeId: dischargeDocRef.id,
        closedBy: user?.name || user?.username || 'Sortie Admin',
        tenantId: activeTenantId,
      });

      // Immediately revert any occupied bed for this patient back to LIBRE (strict binary bed state)
      const bedsToFree = (radarBeds || []).filter(
        (b: any) =>
          String(b.status || '').toUpperCase().includes('OCCUP') &&
          ((b.patientId && targetPatientIds.includes(b.patientId)) ||
            (b.patientDme && targetPatientIds.includes(b.patientDme)))
      );
      const p6 = Promise.all([
        ...bedsToFree.map((b: any) =>
          updateDoc(doc(db, 'beds', b.id), {
            status: 'LIBRE',
            patientId: null,
            patientName: null,
            patientDossier: null,
            currentInpatientId: null,
            lastUpdated: new Date().toISOString(),
          }).catch(() => {})
        ),
        ...activeInpatientDocsToClose.map((inp) =>
          updateDoc(doc(db, 'inpatient_records', inp.id), {
            status: 'discharged',
            finalDaysLocked: true,
            lockedDays: inp.lockedDays,
            dischargeDate: new Date().toISOString(),
            dischargedAt: new Date().toISOString(),
            lastUpdated: new Date().toISOString(),
          }).catch(() => {})
        ),
      ]);

      await Promise.all([p1, p2, p3, p4, p5]);

      // Local state sync
      setPatientsToDischarge(prev => prev.filter(p => p.id !== id));

      // System notification toast
      window.dispatchEvent(new CustomEvent('app-notification', { 
        detail: `Sortie administrative validee pour ${patient.name}` 
      }));

      // 5. Generate and download official discharge PDF
      handleGeneratePDF('autorisation_sortie', patient);

    } catch (err: any) {
      console.error("Discharge validation failure:", err);
      alert(`Erreur lors du traitement de la sortie: ${err.message}`);
    } finally {
      setIsProcessingDischarge(null);
    }
  };

  const [dashboardFilter, setDashboardFilter] = useState<string | null>(null);

  const handleDashboardFilterClick = (filterType: string) => {
    if (filterType === 'waiting') {
      setActiveTab('triage');
    } else if (filterType === 'sorties' || filterType === 'discharges') {
      setActiveTab('sorties');
    } else if (filterType === 'emergencies') {
      setActiveTab('triage');
    } else if (filterType === 'admissions') {
      setDashboardFilter(prev => prev === 'admissions' ? null : 'admissions');
    }
  };

  const displayedTodaysRequests = useMemo(() => {
    if (dashboardFilter === 'admissions') {
      return todaysRequests;
    }
    return todaysRequests;
  }, [todaysRequests, dashboardFilter]);

  return (
    <div className={`h-screen md:h-[calc(100vh-8px)] flex flex-col overflow-hidden p-3 sm:p-5 font-sans ${theme === 'dark' ? 'bg-transparent text-zinc-100' : 'bg-transparent text-slate-900'}`}>
      {/* MODAL BON D'ORIENTATION THERMIQUE 80mm (Distinct des Reçus de Caisse, avec WhatsApp intégré) */}
      {showOrientationSlip && orientationSlipData && (
        <OrientationSlipModal
          data={orientationSlipData}
          establishment={establishment}
          autoPrint={autoPrintOrientation && !openOrientationWhatsApp}
          initialOpenWhatsApp={openOrientationWhatsApp}
          whatsappAutoSent={orientationWaAutoSent}
          onClose={() => {
            setShowOrientationSlip(false);
            setOpenOrientationWhatsApp(false);
          }}
        />
      )}

      {/* MODAL PRO-FORMA / TICKET D'ADMISSION IMPRIMABLE (Dual format: Supermarché 80mm & A4 Standard) */}
      {showProforma && selectedTxForProforma && (
        <PrintReceiptModal
          receipt={formatAdmissionTicket(selectedTxForProforma)}
          establishment={establishment}
          initialFormat={establishment.ticketFormat || establishment.receiptFormat}
          onClose={() => setShowProforma(false)}
        />
      )}

      <MicroHeader
        icon={Users}
        breadcrumbs={[
          { label: 'Accueil', onClick: () => setActiveTab('dashboard') },
          { 
            label: activeTab === 'dashboard' ? 'Tableau de Bord' :
                   activeTab === 'triage' || activeTab === 'admissions' ? 'Admissions & Triage' : 
                   activeTab === 'registre' ? 'Registre des Patients' :
                   activeTab === 'sorties' ? 'Sorties' : 
                   activeTab === 'historique' || activeTab === 'demandes' ? 'Historique' : 'Profil',
            active: true
          }
        ]}
        onHomeClick={onBackToDashboard}
        onBackClick={activeTab !== 'dashboard' ? () => setActiveTab('dashboard') : undefined}
        user={user || agentProfile}
        theme={theme}
        actions={
          <div className="flex items-center gap-1.5 overflow-x-auto">
            {[
              { id: 'dashboard', label: 'Dashboard', guideTitle: 'Onglet Dashboard Accueil', guideDesc: 'Vue temps réel des flux d’accueil, du radar des patients actifs et des orientations du jour.' },
              { id: 'triage', label: `Admissions (${globalWaitingQueue.filter(q => q.status === 'waiting' || q.status === 'waiting_triage').length})`, guideTitle: 'Onglet Admissions & Triage', guideDesc: 'Enregistrement des patients (DME ou Lambda), triage initial et orientation vers les services.' },
              { id: 'registre', label: `Registre Patients (${patients.length})`, guideTitle: 'Onglet Registre des Patients', guideDesc: 'Annuaire complet de tous les patients enregistrés avec recherche, modification de fiche et attribution de Partenaire / Convention.' },
              { id: 'rdv', label: `Rendez-vous (${upcomingAppointments.filter(a => isRdvPending(a) || isRdvAwaitingValidation(a)).length})`, guideTitle: 'Onglet Rendez-vous & WhatsApp', guideDesc: 'Gestion des rendez-vous planifiés, validation des réservations WhatsApp et check-in d’arrivée.' },
              { id: 'sorties', label: `Sorties (${patientsToDischarge.length})`, guideTitle: 'Onglet Sorties Administratives', guideDesc: 'Contrôle triple validation (médical, séjour, caisse) et délivrance des quittances de sortie.' },
              { id: 'historique', label: 'Archives & Historique', guideTitle: 'Onglet Archives & Historique', guideDesc: 'Recherche globale dans les dossiers patients et consultation de l’historique complet des visites.' }
            ].map(tab => {
              const isTabActive = tab.id === 'rdv' ? showRdvQueue : (!showRdvQueue && activeTab === tab.id);
              return (
              <button
                key={tab.id}
                onClick={() => {
                  if (tab.id === 'rdv') {
                    setShowRdvQueue(true);
                    return;
                  }
                  setShowRdvQueue(false);
                  if (tab.id === 'historique') setSelectedPatientForHistory(null);
                  setActiveTab(tab.id as any);
                }}
                data-guide-title={tab.guideTitle}
                data-guide-desc={tab.guideDesc}
                className={`px-3 py-1.5 rounded-xl font-semibold text-xs transition-all cursor-pointer whitespace-nowrap ${
                  isTabActive
                    ? 'bg-blue-600 text-white shadow-xs'
                    : theme === 'dark'
                    ? 'bg-slate-800/80 border border-slate-700/80 text-slate-300 hover:bg-slate-800'
                    : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
                }`}
              >
                {tab.label}
              </button>
              );
            })}
          </div>
        }
      />

      <div className="flex-1 min-h-0 overflow-y-auto custom-scrollbar">
        {permissions.isReadOnly && (
          <div className="mx-4 sm:mx-6 mt-4 p-3 bg-amber-500/10 border border-amber-500/30 rounded-xl flex items-center justify-between gap-3 text-amber-700 dark:text-amber-400 text-xs font-semibold animate-in fade-in">
            <div className="flex items-center gap-2">
              <Lock size={16} className="text-amber-600 dark:text-amber-400 shrink-0" />
              <span>
                <strong>Mode Lecture Seule :</strong> Vous disposez d'un accès en consultation uniquement pour le module Accueil. La création de dossiers, l'orientation et la validation de sorties sont verrouillées.
              </span>
            </div>
          </div>
        )}
      {showRdvQueue && (
        <div className="p-4 sm:p-6 space-y-4 animate-in fade-in">
          <div className={`p-5 sm:p-6 rounded-2xl border shadow-xs ${
            theme === 'dark' ? 'bg-[#111827] border-slate-800' : 'bg-white border-slate-200'
          }`}>
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-4 border-b border-slate-100 dark:border-slate-800">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 bg-blue-600 text-white rounded-xl flex items-center justify-center shrink-0">
                  <Calendar size={20} />
                </div>
                <div>
                  <h2 className="text-lg font-black tracking-tight flex items-center gap-2 flex-wrap">
                    <span>Rendez-vous & Demandes WhatsApp — Validation & Check-in Accueil</span>
                    {awaitingValidationAppointments.length > 0 && (
                      <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase bg-amber-100 text-amber-800 border border-amber-300 inline-flex items-center gap-1 animate-pulse">
                        <MessageSquare size={11} /> {awaitingValidationAppointments.length} à valider & confirmer
                      </span>
                    )}
                  </h2>
                  <p className="text-xs text-slate-500 font-medium">
                    Validez et confirmez sur WhatsApp les demandes patients avant leur entrée dans l'agenda médical, puis enregistrez leur arrivée le jour J.
                  </p>
                </div>
              </div>
              <div className="relative w-full lg:w-72">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={15} />
                <input
                  type="text"
                  value={rdvSearchQuery}
                  onChange={(e) => setRdvSearchQuery(e.target.value)}
                  data-guide-title="Recherche Rendez-vous"
                  data-guide-desc="Filtre instantanément la liste par nom de patient, téléphone, référence RDV, motif ou service."
                  placeholder="Rechercher patient, réf, service..."
                  className="w-full pl-9 pr-3 py-2 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl text-xs font-semibold text-slate-800 dark:text-slate-100 outline-none focus:border-blue-500"
                />
              </div>
            </div>

            {/* Filter Pills */}
            <div
              data-guide-title="Filtres Rapides Rendez-vous"
              data-guide-desc="Isolez en 1 clic les demandes WhatsApp à valider, les rendez-vous d'aujourd'hui, à venir ou l'ensemble des réservations."
              className="flex flex-wrap items-center gap-2 pt-3 pb-1"
            >
              {[
                { id: 'TO_VALIDATE', label: `À valider WhatsApp (${awaitingValidationAppointments.length})` },
                { id: 'UPCOMING', label: `À venir (${upcomingAppointments.length})` },
                { id: 'TODAY', label: `Aujourd'hui (${todaysAppointments.length})` },
                { id: 'WHATSAPP', label: `Tous WhatsApp (${whatsappAppointments.length})` },
                { id: 'ALL', label: `Tous (${appointments.filter(a => a.status !== 'CANCELLED').length})` }
              ].map(tab => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setRdvViewFilter(tab.id as any)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-black transition-all cursor-pointer ${
                    rdvViewFilter === tab.id
                      ? tab.id === 'TO_VALIDATE'
                        ? 'bg-amber-500 text-white shadow-xs'
                        : tab.id === 'WHATSAPP'
                        ? 'bg-emerald-600 text-white shadow-xs'
                        : 'bg-blue-600 text-white shadow-xs'
                      : tab.id === 'TO_VALIDATE' && awaitingValidationAppointments.length > 0
                      ? 'bg-amber-50 text-amber-800 border border-amber-300 hover:bg-amber-100'
                      : theme === 'dark'
                      ? 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div
              data-guide-title="Liste des Rendez-vous & Validité Suivi"
              data-guide-desc="Affiche l'horaire, le canal WhatsApp, le service/médecin et détecte automatiquement si le patient bénéficie d'un Suivi Gratuit ou d'une facturation."
              className="mt-3 divide-y divide-slate-100 dark:divide-slate-800"
            >
              {displayedRdvList
                .filter(rdv => {
                  if (!rdvSearchQuery.trim()) return true;
                  const q = rdvSearchQuery.toLowerCase().trim();
                  const pName = `${rdv.lastName || ''} ${rdv.firstName || ''} ${rdv.patient || ''}`.toLowerCase();
                  return (
                    pName.includes(q) ||
                    (rdv.reason || rdv.motif || '').toLowerCase().includes(q) ||
                    (rdv.department || rdv.speciality || '').toLowerCase().includes(q) ||
                    (rdv.id || '').toLowerCase().includes(q) ||
                    (rdv.patientId || '').toLowerCase().includes(q) ||
                    (rdv.phone || '').includes(q)
                  );
                })
                .map((rdv, idx) => {
                  const matchedPatient = patients.find(p => p.id === rdv.patientId || p.patientId === rdv.patientId) || {
                    id: rdv.patientId,
                    patientId: rdv.patientId
                  } as Patient;
                  const reasonStr = (rdv.reason || rdv.motif || rdv.department || rdv.service || 'Consultation').toLowerCase();
                  const matchedMotif = activeMotifs.find(m =>
                    (m.category === 'CONSULTATIONS' || m.serviceId === 'SRV-CONSULTATION') &&
                    ((m.label || '').toLowerCase() === reasonStr ||
                     (m.speciality || '').toLowerCase().includes(reasonStr) ||
                     reasonStr.includes((m.speciality || '').toLowerCase()))
                  ) || activeMotifs.find(m => m.category === 'CONSULTATIONS') || null;
                  const validity = checkConsultationValidity(matchedPatient, matchedMotif);
                  const isCheckedIn = rdv.status === 'CHECKED_IN' || rdv.status === 'IN_PROGRESS' || rdv.status === 'COMPLETED';
                  const needsValidation = isRdvAwaitingValidation(rdv);
                  const isProcessingRdv = checkingInRdvId === rdv.id;
                  const fromWhatsApp = isWhatsAppRdv(rdv);
                  const rdvPhone = rdv.phone || rdv.contact || (matchedPatient as any)?.phone || '';

                  return (
                    <div
                      key={rdv.id || idx}
                      className={`py-3.5 px-2 -mx-2 rounded-xl flex flex-col lg:flex-row lg:items-center justify-between gap-3 ${
                        needsValidation
                          ? theme === 'dark'
                            ? 'bg-amber-950/20 border border-amber-500/30 my-1.5 px-3'
                            : 'bg-amber-50/70 border border-amber-200/80 my-1.5 px-3'
                          : ''
                      }`}
                    >
                      <div className="flex items-start gap-3 min-w-0">
                        <div className={`px-2.5 py-1.5 rounded-xl text-center shrink-0 border ${
                          needsValidation
                            ? 'bg-amber-100 border-amber-300 text-amber-900 dark:bg-amber-900/50 dark:border-amber-700 dark:text-amber-200'
                            : fromWhatsApp
                            ? 'bg-emerald-50 border-emerald-200 text-emerald-800 dark:bg-emerald-950/40 dark:border-emerald-800 dark:text-emerald-300'
                            : 'bg-slate-100 border-slate-200 text-slate-700 dark:bg-slate-800 dark:border-slate-700 dark:text-slate-200'
                        }`}>
                          <div className="text-xs font-black font-mono">{rdv.time || '--:--'}</div>
                          <div className="text-[9px] font-mono opacity-80">{rdv.date || ''}</div>
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <p className="font-extrabold text-sm text-slate-900 dark:text-white truncate">
                              {rdv.patient || `${rdv.lastName || ''} ${rdv.firstName || ''}`.trim() || 'Patient'}
                            </p>
                            {fromWhatsApp && (
                              <span className="text-[10px] font-black uppercase bg-emerald-600 text-white px-2 py-0.5 rounded-full inline-flex items-center gap-1">
                                <MessageSquare size={10} /> WhatsApp
                              </span>
                            )}
                            {needsValidation && (
                              <span className="text-[10px] font-black uppercase bg-amber-500 text-white px-2 py-0.5 rounded-full">
                                À valider avant système
                              </span>
                            )}
                            <span className="text-[10px] font-mono text-slate-500 bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 rounded">
                              {rdv.id}
                            </span>
                            {!needsValidation && (validity.isFreeFollowUp ? (
                              <span className="text-[10px] font-black uppercase bg-emerald-100 text-emerald-700 border border-emerald-200 px-2 py-0.5 rounded-full">
                                ✓ Suivi Gratuit ({validity.validiteJours}j)
                              </span>
                            ) : (
                              <span className="text-[10px] font-bold bg-amber-50 text-amber-700 border border-amber-200 px-2 py-0.5 rounded-full">
                                Facturation : {(matchedMotif?.fee || 0).toLocaleString()} FCFA
                              </span>
                            ))}
                          </div>
                          <p className="text-xs text-slate-500 mt-0.5 flex flex-wrap items-center gap-x-2">
                            <span>
                              Service / Motif : <strong className="text-slate-700 dark:text-slate-300">{rdv.department || rdv.speciality || rdv.reason || rdv.motif || 'Consultation'}</strong>
                            </span>
                            {rdv.timeSlot && <span>• Créneau : <strong>{rdv.timeSlot}</strong></span>}
                            {(rdv.doctorName || rdv.doctor) && <span>• Médecin : <strong className="text-slate-700 dark:text-slate-300">{rdv.doctorName || rdv.doctor}</strong></span>}
                            {rdvPhone && <span className="font-mono text-emerald-600">• 📱 {rdvPhone}</span>}
                          </p>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        {needsValidation ? (
                          <>
                            <button
                              type="button"
                              disabled={!permissions.canWrite || isProcessingRdv}
                              onClick={() => openValidateRdvModal(rdv)}
                              data-guide-title={idx === 0 ? "Valider & Confirmer WhatsApp" : undefined}
                              data-guide-desc={idx === 0 ? "Confirme le créneau dans l'agenda médical et envoie immédiatement la confirmation officielle sur WhatsApp au patient." : undefined}
                              className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white rounded-xl text-xs font-black flex items-center gap-1.5 shadow-sm transition-all cursor-pointer"
                            >
                              <CheckCircle2 size={14} />
                              <span>Valider & Confirmer WhatsApp</span>
                            </button>
                            {permissions.canWrite && (
                              <button
                                type="button"
                                disabled={isProcessingRdv}
                                onClick={() => {
                                  setCancelReason('');
                                  setCancelRdvModalTarget(rdv);
                                }}
                                className="px-3 py-2 bg-rose-50 hover:bg-rose-100 text-rose-600 border border-rose-200 rounded-xl text-xs font-bold flex items-center gap-1 cursor-pointer"
                              >
                                <XCircle size={14} />
                                <span>Refuser</span>
                              </button>
                            )}
                          </>
                        ) : (
                          <>
                            {rdvPhone && !isCheckedIn && (
                              <button
                                type="button"
                                disabled={notifyingRdvId === rdv.id}
                                onClick={() => handleSendRdvWhatsAppReminder(rdv)}
                                data-guide-title={idx === 0 ? "Envoyer un Rappel WhatsApp" : undefined}
                                data-guide-desc={idx === 0 ? "Envoie en 1 clic un message WhatsApp de rappel de rendez-vous directement sur le téléphone du patient." : undefined}
                                className="px-3 py-2 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 rounded-xl text-xs font-black flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                                title="Envoyer un rappel WhatsApp au patient"
                              >
                                {notifyingRdvId === rdv.id ? <Loader2 size={13} className="animate-spin" /> : <Bell size={13} />}
                                <span>Rappel WA</span>
                              </button>
                            )}
                            {isCheckedIn ? (
                              <span className="px-3.5 py-2 bg-emerald-50 text-emerald-700 border border-emerald-200 rounded-xl text-xs font-black flex items-center gap-1.5">
                                <CheckCircle2 size={14} />
                                {rdv.status === 'IN_PROGRESS' ? 'En consultation' : rdv.status === 'COMPLETED' ? 'Terminé' : 'Arrivée Enregistrée'}
                              </span>
                            ) : (
                              <>
                                <button
                                  type="button"
                                  disabled={!permissions.canWrite || isProcessingRdv}
                                  onClick={() => handleCheckInAppointment(rdv)}
                                  data-guide-title={idx === 0 ? "Enregistrer l'Arrivée (Check-in)" : undefined}
                                  data-guide-desc={idx === 0 ? "Confirme l'arrivée physique du patient le jour J, ouvre son cycle de visite et lance son orientation vers la Caisse / Consultation." : undefined}
                                  className="px-4 py-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white rounded-xl text-xs font-black uppercase tracking-wider flex items-center gap-1.5 shadow-sm transition-all cursor-pointer"
                                >
                                  {isProcessingRdv ? <Loader2 size={14} className="animate-spin" /> : <UserCheck size={14} />}
                                  <span>Enregistrer l'arrivée</span>
                                </button>
                                {permissions.canWrite && (
                                  <button
                                    type="button"
                                    disabled={isProcessingRdv}
                                    onClick={() => {
                                      setCancelReason('');
                                      setCancelRdvModalTarget(rdv);
                                    }}
                                    data-guide-title={idx === 0 ? "Annuler le Rendez-vous" : undefined}
                                    data-guide-desc={idx === 0 ? "Ouvre la boîte de confirmation pour annuler ce rendez-vous avec enregistrement du motif." : undefined}
                                    className="p-2 bg-rose-50 hover:bg-rose-100 text-rose-600 border border-rose-200 rounded-xl transition-all cursor-pointer"
                                    title="Annuler ce rendez-vous"
                                  >
                                    <XCircle size={15} />
                                  </button>
                                )}
                              </>
                            )}
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}
              {displayedRdvList.length === 0 && (
                <div className="py-12 text-center text-slate-400 text-xs font-semibold">
                  Aucun rendez-vous trouvé pour ce filtre.
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Soft Validation Modal: Accueil validates WhatsApp RDV & confirms to patient */}
      {validateRdvModalTarget && (
        <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-xs z-50 flex items-center justify-center p-4">
          <div className={`rounded-3xl border shadow-2xl w-full max-w-md overflow-hidden ${theme === 'dark' ? 'bg-slate-900 border-slate-700 text-white' : 'bg-white border-slate-200 text-slate-900'}`}>
            <div className={`px-6 py-4 border-b flex items-center justify-between ${theme === 'dark' ? 'border-slate-800 bg-emerald-950/30' : 'border-emerald-100 bg-emerald-50/70'}`}>
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-2xl bg-emerald-600 text-white flex items-center justify-center">
                  <CheckCircle2 size={18} />
                </div>
                <div>
                  <h3 className="text-sm font-black">Valider & Confirmer sur WhatsApp</h3>
                  <p className="text-[11px] text-slate-500">
                    {validateRdvModalTarget.patient} • {validateRdvModalTarget.department || validateRdvModalTarget.speciality}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setValidateRdvModalTarget(null)}
                className="p-1.5 rounded-full hover:bg-black/5 cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>
            <form onSubmit={handleConfirmValidateWhatsAppRdv} className="p-6 space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-[10px] font-black uppercase text-slate-400 block mb-1">Date retenue</label>
                  <input
                    type="date"
                    required
                    value={validateForm.date}
                    onChange={e => setValidateForm({ ...validateForm, date: e.target.value })}
                    className={`w-full px-3 py-2 rounded-xl border text-xs font-bold ${theme === 'dark' ? 'bg-slate-950 border-slate-700' : 'bg-slate-50 border-slate-200'}`}
                  />
                </div>
                <div>
                  <label className="text-[10px] font-black uppercase text-slate-400 block mb-1">Heure retenue</label>
                  <input
                    type="time"
                    required
                    value={validateForm.time}
                    onChange={e => setValidateForm({ ...validateForm, time: e.target.value })}
                    className={`w-full px-3 py-2 rounded-xl border text-xs font-bold ${theme === 'dark' ? 'bg-slate-950 border-slate-700' : 'bg-slate-50 border-slate-200'}`}
                  />
                </div>
              </div>
              <div>
                <label className="text-[10px] font-black uppercase text-slate-400 block mb-1">Médecin / Service affecté</label>
                <input
                  type="text"
                  value={validateForm.doctor}
                  onChange={e => setValidateForm({ ...validateForm, doctor: e.target.value })}
                  placeholder="Médecin de garde ou nom du praticien"
                  className={`w-full px-3.5 py-2 rounded-xl border text-xs font-semibold ${theme === 'dark' ? 'bg-slate-950 border-slate-700' : 'bg-slate-50 border-slate-200'}`}
                />
              </div>
              <div>
                <label className="text-[10px] font-black uppercase text-slate-400 block mb-1">Consigne au patient (optionnel)</label>
                <textarea
                  rows={2}
                  value={validateForm.note}
                  onChange={e => setValidateForm({ ...validateForm, note: e.target.value })}
                  placeholder="Ex: Merci d'apporter votre carnet de santé / anciens examens..."
                  className={`w-full px-3.5 py-2 rounded-xl border text-xs ${theme === 'dark' ? 'bg-slate-950 border-slate-700' : 'bg-slate-50 border-slate-200'}`}
                />
              </div>
              <p className="text-[11px] text-slate-500 leading-relaxed">
                En validant, le rendez-vous est enregistré dans l'agenda du médecin et le patient reçoit immédiatement sa confirmation officielle sur WhatsApp ({validateRdvModalTarget.phone || validateRdvModalTarget.contact || 'numéro enregistré'}).
              </p>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setValidateRdvModalTarget(null)}
                  className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold cursor-pointer"
                >
                  Annuler
                </button>
                <button
                  type="submit"
                  disabled={isValidatingRdv}
                  className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  {isValidatingRdv ? <Loader2 size={14} className="animate-spin" /> : <CheckCircle2 size={14} />}
                  <span>Confirmer & Envoyer WhatsApp</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Custom Confirmation Modal: Cancel / Refuse Appointment from Reception */}
      {cancelRdvModalTarget && (
        <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className={`rounded-3xl border shadow-2xl w-full max-w-md p-6 space-y-4 ${theme === 'dark' ? 'bg-slate-900 border-slate-700 text-white' : 'bg-white border-slate-200 text-slate-900'}`}>
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-2xl bg-rose-100 text-rose-600 flex items-center justify-center shrink-0">
                <XCircle size={20} />
              </div>
              <div>
                <h3 className="text-base font-black">
                  {isRdvAwaitingValidation(cancelRdvModalTarget) ? 'Refuser cette demande WhatsApp ?' : 'Annuler ce rendez-vous ?'}
                </h3>
                <p className="text-xs text-slate-500">
                  {cancelRdvModalTarget.patient} • {cancelRdvModalTarget.date} à {cancelRdvModalTarget.time} ({cancelRdvModalTarget.id})
                </p>
              </div>
            </div>
            <div>
              <label className="text-[10px] font-black uppercase text-slate-400 block mb-1">
                Motif transmis au patient sur WhatsApp (optionnel)
              </label>
              <textarea
                rows={2}
                value={cancelReason}
                onChange={e => setCancelReason(e.target.value)}
                placeholder="Ex: Créneau complet ce matin, merci de choisir un créneau l'après-midi..."
                className={`w-full px-3.5 py-2 rounded-xl border text-xs ${theme === 'dark' ? 'bg-slate-950 border-slate-700' : 'bg-slate-50 border-slate-200'}`}
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setCancelRdvModalTarget(null)}
                className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold cursor-pointer"
              >
                Conserver
              </button>
              <button
                type="button"
                disabled={checkingInRdvId === cancelRdvModalTarget.id}
                onClick={() => handleCancelAppointmentFromReception(cancelRdvModalTarget)}
                className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-black cursor-pointer disabled:opacity-50"
              >
                {isRdvAwaitingValidation(cancelRdvModalTarget) ? 'Refuser & Notifier WhatsApp' : "Confirmer l'annulation"}
              </button>
            </div>
          </div>
        </div>
      )}

      {!showRdvQueue && activeTab === 'dashboard' && (
        <ReceptionDashboard 
          theme={theme}
          patients={patients}
          globalWaitingQueue={globalWaitingQueue}
          patientsToDischarge={patientsToDischarge}
          paymentRequests={paymentRequests}
          appointments={appointments}
          onOpenRdv={(filter) => {
            if (filter) setRdvViewFilter(filter);
            setShowRdvQueue(true);
          }}
          onFilterClick={handleDashboardFilterClick}
          activeFilter={dashboardFilter || undefined}
        >
          {/* Real-Time Radar: Active Visit Cycles (Position & Statut Caisse) */}
          <div
            data-guide-title="Radar Patients Actifs — Temps Réel"
            data-guide-desc="Suivi en direct de chaque cycle patient ouvert dans l'hôpital : service d'entrée, position clinique actuelle et statut Caisse (À jour ou En attente de règlement)."
            className={`rounded-2xl border shadow-xs overflow-hidden mt-6 ${
            theme === 'dark' ? 'bg-[#111827] border-slate-800' : 'bg-white border-slate-200'
          }`}>
            <div className={`px-6 py-4 border-b flex justify-between items-center ${
              theme === 'dark' ? 'border-slate-800 bg-slate-900/50' : 'border-slate-200 bg-slate-50/70'
            }`}>
              <h3 className={`font-bold text-xs uppercase tracking-wider flex items-center gap-2 ${
                theme === 'dark' ? 'text-slate-200' : 'text-slate-800'
              }`}>
                <Activity size={16} className="text-emerald-500 animate-pulse" /> Radar Patients Actifs — Temps Réel ({activeCycleRadarRows.length})
              </h3>
              <span className="text-[11px] font-semibold text-slate-400">
                Synchronisation Firebase instantanée
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left table-medical">
                <thead>
                  <tr>
                    <th className="px-6 py-3">Patient</th>
                    <th className="px-6 py-3">Service / Entrée</th>
                    <th className="px-6 py-3">Position actuelle</th>
                    <th className="px-6 py-3">Statut Caisse</th>
                  </tr>
                </thead>
                <tbody className={`divide-y ${theme === 'dark' ? 'divide-slate-800/80' : 'divide-slate-100'}`}>
                  {activeCycleRadarRows.length > 0 ? activeCycleRadarRows.map((row, idx) => {
                    const posClass =
                      row.positionTone === 'emerald'
                        ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800'
                        : row.positionTone === 'indigo'
                        ? 'bg-indigo-50 text-indigo-700 border-indigo-200 dark:bg-indigo-950/60 dark:text-indigo-300 dark:border-indigo-800'
                        : row.positionTone === 'blue'
                        ? 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/60 dark:text-blue-300 dark:border-blue-800'
                        : row.positionTone === 'purple'
                        ? 'bg-purple-50 text-purple-700 border-purple-200 dark:bg-purple-950/60 dark:text-purple-300 dark:border-purple-800'
                        : 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800';
                    return (
                      <tr key={row.visiteId || idx} className="transition-colors hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                        <td className="px-6 py-3">
                          <p className={`font-bold text-sm ${theme === 'dark' ? 'text-slate-100' : 'text-slate-900'}`}>
                            {row.patientName}
                          </p>
                          <p className="text-xs text-slate-400 font-mono uppercase">{row.patientId}</p>
                        </td>
                        <td className="px-6 py-3">
                          <span className="text-xs font-bold text-blue-600 dark:text-blue-400">{row.service}</span>
                          <span className="block text-[10px] text-slate-400 font-medium">Ouvert à {row.openedTime}</span>
                        </td>
                        <td className="px-6 py-3">
                          <span className={`inline-flex items-center px-2.5 py-1 rounded-full text-[11px] font-black border ${posClass}`}>
                            {row.positionLabel}
                          </span>
                        </td>
                        <td className="px-6 py-3">
                          {row.isCaissePending ? (
                            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-black bg-rose-100 text-rose-800 border border-rose-200 dark:bg-rose-950/70 dark:text-rose-300 dark:border-rose-800">
                              🔴 En attente Caisse ({row.unpaidTotal.toLocaleString()} F)
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-black bg-emerald-100 text-emerald-800 border border-emerald-200 dark:bg-emerald-950/70 dark:text-emerald-300 dark:border-emerald-800">
                              🟢 À jour
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  }) : (
                    <tr>
                      <td colSpan={4} className="px-6 py-8 text-center text-slate-400 text-xs font-semibold">
                        Aucun cycle patient ACTIF en cours dans l&apos;hôpital
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Table section for Dashboard */}
          <div
            data-guide-title="Admissions & Orientations Récentes"
            data-guide-desc="Liste temps réel des 15 dernières orientations et facturations du jour. Cliquez sur une ligne pour ouvrir la proforma ou le reçu."
            className={`rounded-2xl border shadow-xs overflow-hidden mt-6 ${
            theme === 'dark' ? 'bg-[#111827] border-slate-800' : 'bg-white border-slate-200'
          }`}>
            <div className={`px-6 py-4 border-b flex justify-between items-center ${
              theme === 'dark' ? 'border-slate-800 bg-slate-900/50' : 'border-slate-200 bg-slate-50/70'
            }`}>
              <h3 className={`font-bold text-xs uppercase tracking-wider flex items-center gap-2 ${
                theme === 'dark' ? 'text-slate-200' : 'text-slate-800'
              }`}>
                <Users size={16} className="text-blue-500" /> Admissions & Orientations Récentes (Temps Réel)
              </h3>
              <button
                onClick={() => { setSelectedPatientForHistory(null); setActiveTab('historique'); }}
                data-guide-title="Consulter Tout l'Historique"
                data-guide-desc="Ouvre les archives complètes de tous les patients enregistrés et l'historique chronologique de leurs visites."
                className="text-xs font-semibold text-blue-500 hover:underline flex items-center gap-1 cursor-pointer"
              >
                Consulter Tout l'Historique →
              </button>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left table-medical">
                <thead>
                  <tr>
                    <th className="px-6 py-3.5">Patient</th>
                    <th className="px-6 py-3.5">Type / Motif</th>
                    <th className="px-6 py-3.5">Montant</th>
                    <th className="px-6 py-3.5">Statut</th>
                    <th className="px-6 py-3.5">Heure</th>
                    <th className="px-6 py-3.5">Action</th>
                  </tr>
                </thead>
                <tbody className={`divide-y ${theme === 'dark' ? 'divide-slate-800/80' : 'divide-slate-100'}`}>
                  {displayedTodaysRequests.length > 0 ? displayedTodaysRequests.slice(0, 15).map((p, i) => (
                    <tr 
                      key={p.id || `req-${p.patientId || 'patient'}-${p.createdAt || ''}-${i}`} 
                      onClick={() => { setSelectedTxForProforma(p); setShowProforma(true); }}
                      className="transition-colors group cursor-pointer"
                    >
                      <td className="px-6 py-3.5">
                        <p className={`font-bold text-sm group-hover:text-blue-500 transition-colors ${theme === 'dark' ? 'text-slate-100' : 'text-slate-900'}`}>{p.patientName}</p>
                        <p className="text-xs text-slate-400 font-mono font-medium uppercase">{p.patientId}</p>
                      </td>
                      <td className="px-6 py-3.5">
                        <span className={`text-xs font-semibold uppercase ${theme === 'dark' ? 'text-slate-300' : 'text-slate-700'}`}>{p.type}</span>
                      </td>
                      <td className={`px-6 py-3.5 font-bold text-sm tabular-nums ${theme === 'dark' ? 'text-slate-200' : 'text-slate-800'}`}>
                        {((p.totalAmount || 0) || (p.total || 0)).toLocaleString()} <span className="text-xs opacity-60">CFA</span>
                      </td>
                      <td className="px-6 py-3.5">
                        <span className={`text-[11px] font-bold px-2.5 py-1 rounded-lg border ${
                          p.status === 'PENDING'
                            ? 'bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/20'
                            : p.status === 'PAID'
                            ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20'
                            : 'bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-500/20'
                        }`}>
                          {p.status === 'PENDING' ? 'EN ATTENTE' : p.status === 'PAID' ? 'PAYÉ' : 'ANNULÉ'}
                        </span>
                      </td>
                      <td className="px-6 py-3.5 text-xs text-slate-400 font-medium tabular-nums">
                        {p.createdAt ? new Date(p.createdAt).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }) : '--:--'}
                      </td>
                      <td className="px-6 py-3.5">
                        <button 
                          onClick={(e) => { e.stopPropagation(); setSelectedTxForProforma(p); setShowProforma(true); }}
                          className="p-2 text-slate-400 hover:text-blue-500 hover:bg-blue-500/10 rounded-xl transition-all cursor-pointer"
                          title="Voir le Ticket"
                        >
                          <Printer size={16} />
                        </button>
                      </td>
                    </tr>
                  )) : (
                    <tr>
                      <td colSpan={6} className="px-6 py-12 text-center text-slate-400 text-xs font-semibold">
                        Aucune admission enregistrée aujourd'hui
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </ReceptionDashboard>
      )}

      {!showRdvQueue && activeTab === 'triage' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            <div className="lg:col-span-8 space-y-4">
            {step === 'search' && (
              <div className="space-y-4 animate-in fade-in duration-300">
                <div className="bg-white p-5 sm:p-6 rounded-2xl shadow-xs border border-slate-200">
                  {renderStepper(1)}
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
                    <div>
                      <h2 className="text-base sm:text-lg font-extrabold flex items-center gap-2 tracking-tight text-slate-900">
                        <Search size={18} className="text-blue-600" /> Identifier ou Créer un Dossier Patient
                      </h2>
                      <p className="text-xs text-slate-500 font-medium mt-0.5">
                        Recherchez un patient existant par nom, prénom, téléphone ou N° DME
                      </p>
                    </div>
                    {!permissions.canWrite ? (
                      <div className="px-3.5 py-2 bg-slate-100 dark:bg-slate-800 text-slate-500 rounded-xl font-bold text-xs flex items-center gap-1.5 border border-slate-200 dark:border-slate-700 shrink-0">
                        <Lock size={14} className="text-slate-400" />
                        <span>Lecture Seule</span>
                      </div>
                    ) : (
                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <button 
                          type="button"
                          onClick={handleQuickLambdaAdmission}
                          data-guide-title="Admission Patient Lambda"
                          data-guide-desc="Admission rapide sans création de dossier DME complet, idéale pour des soins infirmiers ponctuels ou une urgence immédiate."
                          className="px-3.5 py-2.5 bg-amber-500 hover:bg-amber-600 text-white rounded-xl font-black text-xs flex items-center gap-1.5 shadow-xs transition-all cursor-pointer"
                          title="Admission directe d'un patient anonyme / lambda pour soins infirmiers ou urgences promptes"
                        >
                          <Sparkles size={15} />
                          <span>Patient Lambda (Anonyme)</span>
                        </button>
                        <button 
                          onClick={async () => { 
                            const ids = await getNextSequentialIdsAndAssign(); 
                            setCurrentPatient({ id: ids.dmeId, patientId: ids.patientId, gender: 'M', maritalStatus: 'CELIBATAIRE', vitals: { bpSys: 120, bpDia: 80, heartRate: 75, respRate: 18, pulse: 75, spo2: 98, temp: 37, height: 170, weight: 70, bmi: 24.2, waistCirc: 85 } }); 
                            setIsEditingPatientProfile(false);
                            setStep('register'); 
                          }} 
                          data-guide-title="Nouveau Dossier DME"
                          data-guide-desc="Crée un dossier médical électronique permanent (N° DME séquentiel) pour un nouveau patient de l'établissement."
                          className="px-4 py-2.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl font-bold text-xs flex items-center gap-2 shadow-sm transition-all cursor-pointer"
                        >
                          <UserPlus size={15} />
                          <span>Nouveau Dossier DME</span>
                        </button>
                      </div>
                    )}
                  </div>

                  <div className="relative mb-4">
                    <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" size={16} />
                    <input 
                      type="text" 
                      value={searchQuery} 
                      onChange={(e) => setSearchQuery(e.target.value)} 
                      data-guide-title="Recherche Patient (DME)"
                      data-guide-desc="Identifie un patient existant par nom, prénom, téléphone ou N° DME afin d'ouvrir un nouveau cycle de visite sans doublon."
                      placeholder="Rechercher par Nom, Prénom, Téléphone ou N° DME..." 
                      className="w-full pl-10 pr-4 py-3 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-blue-500 focus:bg-white transition-all text-sm font-semibold" 
                    />
                  </div>

                  {searchQuery.length > 0 ? (
                    <div
                      data-guide-title="Résultats de Recherche Patient"
                      data-guide-desc="Cliquez sur un patient pour démarrer une visite, ou utilisez les boutons Historique et Éditer pour consulter ou mettre à jour sa fiche DME."
                      className="overflow-hidden rounded-xl border border-slate-200 bg-slate-50 divide-y divide-slate-200/70 max-h-[380px] overflow-y-auto custom-scrollbar"
                    >
                      {filteredPatients.length > 0 ? filteredPatients.map((p, idx) => {
                        const today = new Date().toISOString().split('T')[0];
                        const patientAppointment = appointments.find(a => 
                          (a.patientId === p.id || a.patientId === p.patientId) && 
                          a.date === today && 
                          (a.status === 'PENDING' || a.status === 'SCHEDULED' || a.status === 'IN_PROGRESS')
                        );

                        return (
                          <div key={`${p.id || idx}-${idx}`} className="w-full px-4 py-3 flex items-center justify-between hover:bg-blue-50/60 transition-colors group">
                            <button onClick={() => handleSelectPatient(p)} className="flex items-center gap-3 text-left flex-1 min-w-0 cursor-pointer">
                              <div className="w-9 h-9 rounded-xl bg-white border border-slate-200 flex items-center justify-center text-slate-500 group-hover:text-blue-600 shadow-2xs relative shrink-0">
                                <UserIcon size={16} />
                                {patientAppointment && (
                                  <div className="absolute -top-1 -right-1 w-3 h-3 bg-emerald-500 rounded-full border-2 border-white animate-pulse" title="Rendez-vous aujourd'hui"></div>
                                )}
                              </div>
                              <div className="min-w-0">
                                <div className="flex items-center gap-2">
                                  <p className="font-bold text-sm text-slate-900 truncate">{p.lastName} {p.firstName}</p>
                                  {patientAppointment && (
                                    <span className="bg-emerald-50 text-emerald-700 text-[10px] font-bold px-2 py-0.5 rounded-md border border-emerald-200">RDV Confirmé</span>
                                  )}
                                </div>
                                <p className="text-xs text-slate-500 font-medium font-mono truncate">{p.id} • {calculateAge(p.birthDate)} ans {p.phone ? `• ${p.phone}` : ''}</p>
                              </div>
                            </button>
                            <div className="flex items-center gap-2 shrink-0">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setSelectedPatientForHistory(p);
                                  setActiveTab('historique');
                                }}
                                className="px-2.5 py-1.5 bg-white hover:bg-blue-50 border border-slate-200 text-slate-700 hover:text-blue-600 rounded-lg text-xs font-semibold transition-all flex items-center gap-1.5 cursor-pointer"
                                title="Consulter l'historique complet de ce patient"
                              >
                                <History size={13} />
                                <span className="hidden sm:inline">Historique</span>
                              </button>
                              {permissions.canWrite && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setCurrentPatient({
                                      ...p,
                                      vitals: p.vitals || { bpSys: 120, bpDia: 80, heartRate: 75, respRate: 18, pulse: 75, spo2: 98, temp: 37, height: 170, weight: 70, bmi: 24.2, waistCirc: 85 }
                                    });
                                    setIsEditingPatientProfile(true);
                                    setStep('register');
                                  }}
                                  className="px-2.5 py-1.5 bg-white hover:bg-amber-50 border border-slate-200 text-slate-700 hover:text-amber-700 hover:border-amber-300 rounded-lg text-xs font-semibold transition-all flex items-center gap-1 cursor-pointer"
                                  title="Modifier le profil complet du patient"
                                >
                                  <Edit3 size={13} />
                                  <span className="hidden sm:inline">Éditer</span>
                                </button>
                              )}
                              {!permissions.canWrite ? (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setSelectedPatientForHistory(p);
                                    setActiveTab('historique');
                                  }}
                                  className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg text-xs font-bold transition-all flex items-center gap-1 cursor-pointer"
                                  title="Consulter le dossier de ce patient"
                                >
                                  <span>Consulter</span>
                                  <ChevronRight size={14} />
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => handleSelectPatient(p)}
                                  className="px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-xs font-bold transition-all flex items-center gap-1 cursor-pointer"
                                  title="Orienter ce patient"
                                >
                                  <span>Orienter</span>
                                  <ChevronRight size={14} />
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      }) : (
                        <div className="p-6 text-center">
                          <p className="text-slate-400 font-semibold text-xs">Aucun dossier trouvé pour « {searchQuery} »</p>
                        </div>
                      )}
                    </div>
                  ) : !permissions.canWrite ? (
                    <div className="w-full py-4 px-4 border border-dashed border-slate-200 bg-slate-50/50 rounded-xl flex items-center justify-center gap-2 text-slate-400 text-xs font-medium">
                      <Lock size={15} />
                      <span>Mode Consultation : Création de nouveau dossier réservée au personnel d'accueil avec droits d'écriture.</span>
                    </div>
                  ) : (
                    <button 
                      onClick={async () => { 
                        const ids = await getNextSequentialIdsAndAssign(); 
                        setCurrentPatient({ id: ids.dmeId, patientId: ids.patientId, gender: 'M', maritalStatus: 'CELIBATAIRE', vitals: { bpSys: 120, bpDia: 80, heartRate: 75, respRate: 18, pulse: 75, spo2: 98, temp: 37, height: 170, weight: 70, bmi: 24.2, waistCirc: 85 } }); 
                        setIsEditingPatientProfile(false);
                        setStep('register'); 
                      }} 
                      data-guide-title="Créer un Nouveau Dossier DME"
                      data-guide-desc="Si le patient n'existe pas encore dans l'établissement, cliquez ici pour enregistrer son état-civil et générer son N° DME unique."
                      className="w-full py-5 px-4 border border-dashed border-slate-300 rounded-xl hover:border-blue-500 hover:bg-blue-50/30 transition-all flex items-center justify-center gap-3 text-slate-600 hover:text-blue-600 group cursor-pointer"
                    >
                      <UserPlus size={20} className="text-slate-400 group-hover:text-blue-500" />
                      <span className="text-xs sm:text-sm font-bold">Patient non répertorié ? Cliquez ici pour créer un nouveau Dossier DME</span>
                    </button>
                  )}
                </div>
              </div>
            )}

            {step === 'register' && (
              <div
                data-guide-title="Formulaire Dossier Patient (DME)"
                data-guide-desc="Renseignez l'état-civil, les coordonnées, le contact d'urgence et l'assurance/mutuelle du patient avec détection automatique des doublons."
                className="bg-white p-5 sm:p-6 rounded-2xl shadow-xs border border-slate-200 animate-in slide-in-from-right-4"
              >
                {renderStepper(1)}
                
                <div className="flex justify-between items-center mb-4 pb-3 border-b border-slate-100">
                  <div>
                    <h2 className="text-base sm:text-lg font-extrabold text-slate-900 tracking-tight">
                      {isEditingPatientProfile ? `Modifier Profil Patient (${currentPatient.id})` : 'Nouveau Dossier DME'}
                    </h2>
                    <p className="text-xs text-slate-500 font-medium mt-0.5">
                      {isEditingPatientProfile
                        ? 'Mise à jour complète des informations administratives et médicales du patient'
                        : 'Étape 1 : Saisie des informations d\'état-civil du patient'}
                    </p>
                  </div>
                  <button 
                    onClick={() => { setIsEditingPatientProfile(false); setStep('search'); }} 
                    className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200/70 rounded-lg font-bold text-xs transition-all cursor-pointer"
                  >
                    ← Retour
                  </button>
                </div>

                {/* Quick Lambda Shortcut Banner */}
                <div className="mb-4 p-3 bg-amber-50/90 border border-amber-300 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-2xs">
                  <div className="flex items-center gap-2 text-amber-950 text-xs font-bold">
                    <Sparkles size={16} className="text-amber-600 shrink-0" />
                    <span>Patient sans identité complète ou soin infirmier express ?</span>
                  </div>
                  <button 
                    type="button" 
                    onClick={handleQuickLambdaAdmission}
                    className="px-3 py-1.5 bg-amber-600 hover:bg-amber-700 text-white rounded-lg text-xs font-black uppercase tracking-wider transition-all cursor-pointer shrink-0"
                  >
                    ⚡ Basculer en Patient Lambda (Anonyme)
                  </button>
                </div>

                {!permissions.canWrite && (
                  <div className="mb-4 p-3 bg-amber-500/10 border border-amber-500/30 rounded-xl flex items-center gap-2 text-amber-700 text-xs font-bold">
                    <Lock size={16} className="text-amber-600 shrink-0" />
                    <span>Création de dossier verrouillée : votre rôle dispose d'un accès en lecture seule pour l'accueil.</span>
                  </div>
                )}

                {/* Live Anti-Doublon Banner */}
                {liveDuplicate.isDuplicate && liveDuplicate.matchedPatient && (
                  <div className="mb-4 p-3.5 bg-amber-50 border border-amber-400 rounded-xl flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 animate-in fade-in">
                    <div className="flex items-start gap-2.5">
                      <div className="p-2 bg-amber-500 text-white rounded-lg shrink-0 mt-0.5">
                        <ShieldAlert size={16} />
                      </div>
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="text-[10px] font-extrabold uppercase tracking-wider text-amber-800 bg-amber-200/70 px-2 py-0.5 rounded-md">
                            Anti-Doublon Détecté
                          </span>
                          <span className="text-xs font-bold text-amber-700 font-mono">
                            DME #{liveDuplicate.matchedPatient.id || (liveDuplicate.matchedPatient as any).dmeId || liveDuplicate.matchedPatient.patientId || (liveDuplicate.matchedPatient as any).docId}
                          </span>
                        </div>
                        <p className="text-xs font-semibold text-amber-950 mt-0.5">
                          {liveDuplicate.reason}
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleSelectPatient(liveDuplicate.matchedPatient!)}
                      className="w-full sm:w-auto px-3.5 py-2 bg-amber-600 hover:bg-amber-700 text-white rounded-xl font-bold text-xs transition-all shrink-0 shadow-xs flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <UserCheck size={14} />
                      Utiliser ce Profil
                    </button>
                  </div>
                )}
                
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-5">
                  {/* Left Column */}
                  <div className="space-y-3.5">
                    <div>
                      <label className="block text-xs font-bold text-slate-600 mb-1">Nom de Famille *</label>
                      <input 
                        type="text" 
                        required
                        className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-blue-500 focus:bg-white transition-all text-sm font-semibold" 
                        placeholder="Ex: DIOP" 
                        value={currentPatient.lastName || ''} 
                        onChange={e => setCurrentPatient({...currentPatient, lastName: e.target.value})} 
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-bold text-slate-600 mb-1">Prénom(s) *</label>
                      <input 
                        type="text" 
                        required
                        className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-blue-500 focus:bg-white transition-all text-sm font-semibold" 
                        placeholder="Ex: Amadou" 
                        value={currentPatient.firstName || ''} 
                        onChange={e => setCurrentPatient({...currentPatient, firstName: e.target.value})} 
                      />
                    </div>

                    <div className="flex gap-3">
                       <div className="flex-1">
                          <div className="flex items-center justify-between mb-1">
                            <label className="text-xs font-bold text-slate-600 block">
                              Date ou Année de Naissance *
                            </label>
                            {currentPatient.birthDate && (
                              <span className="text-[10.5px] font-black text-blue-700 bg-blue-50 border border-blue-200 px-1.5 py-0.5 rounded-md">
                                {calculateAge(currentPatient.birthDate)} ans
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-1.5">
                            <input
                              type="text"
                              placeholder="JJ/MM/AAAA ou Année (ex: 1995)"
                              className={`flex-1 min-w-0 px-3 py-2.5 bg-slate-50 border rounded-xl outline-none focus:bg-white transition-all text-sm font-semibold ${
                                birthDateError
                                  ? 'border-rose-400 focus:border-rose-500 bg-rose-50/40'
                                  : 'border-slate-200 focus:border-blue-500'
                              }`}
                              defaultValue={
                                currentPatient.birthDate && /^\d{4}-\d{2}-\d{2}$/.test(currentPatient.birthDate)
                                  ? `${currentPatient.birthDate.slice(8, 10)}/${currentPatient.birthDate.slice(5, 7)}/${currentPatient.birthDate.slice(0, 4)}`
                                  : currentPatient.birthDate || ''
                              }
                              key={`dob-text-${currentPatient.id || 'new'}`}
                              onChange={(e) => {
                                const raw = e.target.value.trim();
                                const currentYear = new Date().getFullYear();

                                if (!raw) {
                                  setBirthDateError(null);
                                  setCurrentPatient({ ...currentPatient, birthDate: '' });
                                  return;
                                }

                                // Reject non-date characters immediately
                                if (/[^0-9\/\-]/.test(raw)) {
                                  setBirthDateError('Caractères invalides : utilisez uniquement des chiffres et « / » (ex: 15/08/1995 ou 1995).');
                                  setCurrentPatient({ ...currentPatient, birthDate: '' });
                                  return;
                                }

                                // 1. 4-digit year only (e.g. 1995)
                                if (/^\d{4}$/.test(raw)) {
                                  const yr = Number(raw);
                                  if (yr < 1900 || yr > currentYear) {
                                    setBirthDateError(`Année invalide : doit être comprise entre 1900 et ${currentYear}.`);
                                    setCurrentPatient({ ...currentPatient, birthDate: '' });
                                  } else {
                                    setBirthDateError(null);
                                    setCurrentPatient({ ...currentPatient, birthDate: `${raw}-01-01` });
                                  }
                                  return;
                                }

                                // 2. DD/MM/YYYY or DD-MM-YYYY
                                const dmy = raw.match(/^(\d{2})[\/\-](\d{2})[\/\-](\d{4})$/);
                                if (dmy) {
                                  const dd = Number(dmy[1]);
                                  const mm = Number(dmy[2]);
                                  const yyyy = Number(dmy[3]);
                                  const checkDate = new Date(yyyy, mm - 1, dd);
                                  const isRealDate =
                                    yyyy >= 1900 &&
                                    yyyy <= currentYear &&
                                    checkDate.getFullYear() === yyyy &&
                                    checkDate.getMonth() === mm - 1 &&
                                    checkDate.getDate() === dd &&
                                    checkDate.getTime() <= Date.now();
                                  if (!isRealDate) {
                                    setBirthDateError('Date invalide ou future : vérifiez le jour, le mois et l\'année (ex: 15/08/1995).');
                                    setCurrentPatient({ ...currentPatient, birthDate: '' });
                                  } else {
                                    setBirthDateError(null);
                                    setCurrentPatient({ ...currentPatient, birthDate: `${dmy[3]}-${dmy[2]}-${dmy[1]}` });
                                  }
                                  return;
                                }

                                // 3. YYYY-MM-DD
                                const ymd = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
                                if (ymd) {
                                  const yyyy = Number(ymd[1]);
                                  const mm = Number(ymd[2]);
                                  const dd = Number(ymd[3]);
                                  const checkDate = new Date(yyyy, mm - 1, dd);
                                  const isRealDate =
                                    yyyy >= 1900 &&
                                    yyyy <= currentYear &&
                                    checkDate.getFullYear() === yyyy &&
                                    checkDate.getMonth() === mm - 1 &&
                                    checkDate.getDate() === dd &&
                                    checkDate.getTime() <= Date.now();
                                  if (!isRealDate) {
                                    setBirthDateError('Date invalide ou future.');
                                    setCurrentPatient({ ...currentPatient, birthDate: '' });
                                  } else {
                                    setBirthDateError(null);
                                    setCurrentPatient({ ...currentPatient, birthDate: raw });
                                  }
                                  return;
                                }

                                // Still typing partial input -> show gentle format guidance if > 4 chars or invalid length
                                setCurrentPatient({ ...currentPatient, birthDate: '' });
                                if (raw.length >= 5) {
                                  setBirthDateError('Format attendu : JJ/MM/AAAA (ex: 15/08/1995) ou Année sur 4 chiffres (ex: 1995).');
                                } else {
                                  setBirthDateError(null);
                                }
                              }}
                              onBlur={(e) => {
                                const raw = e.target.value.trim();
                                if (raw && !currentPatient.birthDate && !birthDateError) {
                                  setBirthDateError('Format invalide : saisissez JJ/MM/AAAA (ex: 15/08/1995) ou une année à 4 chiffres (ex: 1995).');
                                }
                              }}
                            />
                            <input
                              type="date"
                              max={new Date().toISOString().split('T')[0]}
                              title="Choisir dans le calendrier"
                              className="w-11 px-2 py-2.5 bg-slate-100 hover:bg-slate-200 border border-slate-200 rounded-xl outline-none focus:border-blue-500 transition-all text-sm font-semibold cursor-pointer shrink-0"
                              value={currentPatient.birthDate || ''}
                              onChange={e => {
                                const val = e.target.value;
                                setBirthDateError(null);
                                setCurrentPatient({ ...currentPatient, birthDate: val });
                                const sibling = e.target.previousElementSibling as HTMLInputElement | null;
                                if (sibling && /^\d{4}-\d{2}-\d{2}$/.test(val)) {
                                  sibling.value = `${val.slice(8, 10)}/${val.slice(5, 7)}/${val.slice(0, 4)}`;
                                }
                              }}
                            />
                          </div>
                          {birthDateError && (
                            <p className="mt-1 text-[11px] font-bold text-rose-600 flex items-center gap-1">
                              <AlertCircle size={12} className="shrink-0" />
                              <span>{birthDateError}</span>
                            </p>
                          )}
                       </div>
                       <div className="w-32">
                          <label className="text-xs font-bold text-slate-600 mb-1 block">Sexe</label>
                          <select 
                            className="w-full px-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-blue-500 focus:bg-white transition-all text-sm font-semibold" 
                            value={currentPatient.gender} 
                            onChange={e => setCurrentPatient({...currentPatient, gender: e.target.value as 'M'|'F'})}
                          >
                             <option value="M">Masculin</option>
                             <option value="F">Féminin</option>
                          </select>
                       </div>
                    </div>
                  </div>

                  {/* Right Column */}
                  <div className="space-y-3.5">
                    <div>
                      <label className="block text-xs font-bold text-slate-600 mb-1">Téléphone de contact</label>
                      <input 
                        type="tel" 
                        className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-blue-500 focus:bg-white transition-all text-sm font-semibold" 
                        placeholder="Ex: +221 77 123 45 67" 
                        value={currentPatient.phone || ''} 
                        onChange={e => setCurrentPatient({...currentPatient, phone: e.target.value})} 
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-bold text-slate-600 mb-1">Adresse de Résidence</label>
                      <input 
                        type="text" 
                        className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-blue-500 focus:bg-white transition-all text-sm font-semibold" 
                        placeholder="Ex: Dakar Plateau" 
                        value={currentPatient.residence || ''} 
                        onChange={e => setCurrentPatient({...currentPatient, residence: e.target.value})} 
                      />
                    </div>

                    <div className="px-3.5 py-2.5 bg-blue-50/80 border border-blue-200/80 rounded-xl flex items-center justify-between">
                       <div className="flex items-center gap-2">
                         <Info size={15} className="text-blue-600 shrink-0" />
                         <span className="text-xs font-bold text-blue-800">Âge calculé : {calculateAge(currentPatient.birthDate)} ans</span>
                       </div>
                       <span className="text-xs font-mono font-bold text-blue-600">{currentPatient.id}</span>
                    </div>

                    {/* Optional Partner / Convention Assignment on Patient Profile */}
                    {activePartners.length > 0 && (
                      <div className="p-3 bg-indigo-50/70 border border-indigo-200/80 rounded-xl space-y-2">
                        <label className="block text-[11px] font-black uppercase tracking-wider text-indigo-700">
                          Partenaire / Convention (Optionnel)
                        </label>
                        <select
                          value={(currentPatient as any).partenaire_id || ''}
                          onChange={(e) => {
                            const chosen = activePartners.find((p) => p.id === e.target.value);
                            setCurrentPatient({
                              ...currentPatient,
                              ...(chosen
                                ? { partenaire_id: chosen.id, partenaire_nom: chosen.nom }
                                : { partenaire_id: '', partenaire_nom: '' }),
                            } as any);
                          }}
                          className="w-full px-3 py-2 bg-white border border-indigo-200 rounded-lg text-xs font-bold text-slate-800 outline-none focus:border-indigo-500"
                        >
                          <option value="">Aucun partenaire (Tarif standard)</option>
                          {activePartners.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.nom} ({p.type_partenaire} • {p.global_rate_pct}%{p.use_granular_rules ? '+' : ''})
                            </option>
                          ))}
                        </select>
                        {Boolean((currentPatient as any).partenaire_id) && (
                          <input
                            type="text"
                            value={(currentPatient as any).partenaire_matricule || ''}
                            onChange={(e) =>
                              setCurrentPatient({ ...currentPatient, partenaire_matricule: e.target.value } as any)
                            }
                            placeholder="N° Matricule / Carte Membre (optionnel)"
                            className="w-full px-3 py-1.5 bg-white border border-indigo-200 rounded-lg text-xs font-semibold text-slate-800 outline-none focus:border-indigo-500"
                          />
                        )}
                      </div>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap justify-end gap-2.5">
                  {isEditingPatientProfile ? (
                    <>
                      <button
                        type="button"
                        disabled={!permissions.canWrite || isSavingProfile || !currentPatient.lastName?.trim() || !currentPatient.firstName?.trim()}
                        onClick={() => handleSavePatientProfile(false)}
                        className="w-full sm:w-auto px-5 py-3 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white rounded-xl font-bold text-xs sm:text-sm shadow-md transition-all flex items-center justify-center gap-2 cursor-pointer"
                      >
                        {isSavingProfile ? <Loader2 size={15} className="animate-spin" /> : <CheckCircle2 size={16} />}
                        <span>Enregistrer les Modifications</span>
                      </button>
                      <button
                        type="button"
                        disabled={!permissions.canWrite || isSavingProfile || !currentPatient.lastName?.trim() || !currentPatient.firstName?.trim()}
                        onClick={() => handleSavePatientProfile(true)}
                        data-guide-title="Enregistrer & Orienter"
                        data-guide-desc="Sauvegarde les modifications du profil patient et passe directement à l'étape d'orientation vers un service."
                        className="w-full sm:w-auto px-5 py-3 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white rounded-xl font-bold text-xs sm:text-sm shadow-md transition-all flex items-center justify-center gap-2 cursor-pointer"
                      >
                        <span>Enregistrer & Orienter</span>
                        <ChevronRight size={16} />
                      </button>
                    </>
                  ) : (
                    <button 
                      disabled={!permissions.canWrite || !currentPatient.lastName?.trim() || !currentPatient.firstName?.trim() || !currentPatient.birthDate}
                      onClick={() => {
                        if (!permissions.canWrite) return;
                        const dupCheck = checkDuplicatePatient(currentPatient);
                        if (dupCheck.isDuplicate && dupCheck.matchedPatient) {
                          setDuplicateModalData(dupCheck);
                          return;
                        }
                        setStep('triage');
                      }} 
                      data-guide-title="Continuer vers l'Orientation"
                      data-guide-desc="Valide l'identité du patient (avec contrôle anti-doublon) et ouvre le choix du service et des actes médicaux."
                      className="w-full sm:w-auto px-6 py-3 bg-blue-600 disabled:opacity-50 disabled:cursor-not-allowed text-white rounded-xl font-bold text-xs sm:text-sm shadow-md hover:bg-blue-700 transition-all flex items-center justify-center gap-2 cursor-pointer"
                    >
                      <span>Continuer vers l'Orientation</span>
                      <ChevronRight size={16} />
                    </button>
                  )}
                </div>
              </div>
            )}

            {step === 'triage' && (
              <div className="space-y-4 animate-in slide-in-from-right-4 duration-300">
                <div className="bg-white p-5 sm:p-6 rounded-2xl shadow-xs border border-slate-200">
                  {renderStepper(2)}
                  
                  {/* Compact Patient & Step Header */}
                  <div className="flex flex-wrap items-center justify-between gap-3 mb-4 pb-3 border-b border-slate-100">
                    <div className="flex items-center gap-2.5">
                      <button 
                        onClick={() => setStep('register')} 
                        className="px-2.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg font-bold text-xs flex items-center gap-1 transition-all cursor-pointer"
                      >
                        ← Dossier
                      </button>
                      <div>
                        <h2 className="text-base sm:text-lg font-extrabold text-slate-900 flex items-center gap-2">
                          <span>Orientation & Actes Médicaux</span>
                        </h2>
                        <p className="text-xs text-slate-500 font-medium">Sélectionnez le service ou l'acte médical pour orienter le patient</p>
                      </div>
                    </div>

                    <div className="flex items-center gap-3 bg-slate-50 border border-slate-200/80 px-3.5 py-2 rounded-xl">
                      <div>
                        <p className="font-extrabold text-slate-900 text-xs sm:text-sm leading-tight">{currentPatient.lastName} {currentPatient.firstName}</p>
                        <p className="text-[11px] text-slate-500 font-medium">{calculateAge(currentPatient.birthDate)} ans • {currentPatient.gender === 'F' ? 'Féminin' : 'Masculin'} • <span className="font-mono">{currentPatient.id}</span></p>
                      </div>
                      {permissions.canWrite && (
                        <button
                          type="button"
                          onClick={() => {
                            setIsEditingPatientProfile(true);
                            setStep('register');
                          }}
                          className="p-1.5 bg-white hover:bg-amber-50 border border-slate-200 text-slate-500 hover:text-amber-700 rounded-lg transition-all cursor-pointer"
                          title="Modifier le profil du patient"
                        >
                          <Edit3 size={14} />
                        </button>
                      )}
                      <button 
                        onClick={() => {
                          if (confirm("Êtes-vous sûr de vouloir annuler l'admission en cours ?")) {
                            setStep('search');
                          }
                        }} 
                        className="px-2.5 py-1 bg-rose-50 hover:bg-rose-100 text-rose-600 border border-rose-200/60 rounded-lg font-bold text-xs transition-all cursor-pointer"
                      >
                        Annuler
                      </button>
                    </div>
                  </div>

                  {/* Unified General Search Bar across ALL Services, Modules & Actes */}
                  <div className="flex flex-col sm:flex-row gap-3 mb-4">
                    <div className="relative flex-1">
                      <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 text-blue-500" size={15} />
                      <input
                        type="text"
                        value={motifSearchQuery}
                        onChange={(e) => setMotifSearchQuery(e.target.value)}
                        data-guide-title="Recherche Générale (Tous Services & Actes)"
                        data-guide-desc="Recherche globale sur tous les services, modules, spécialités, examens et soins sans avoir à changer d'onglet."
                        placeholder="Recherche générale : service, consultation, spécialité, examen labo, soin, accouchement, circoncision..."
                        className="w-full pl-9 pr-8 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold focus:ring-2 focus:ring-blue-500 focus:bg-white transition-all text-slate-800 placeholder:text-slate-400"
                      />
                      {motifSearchQuery && (
                        <button
                          onClick={() => setMotifSearchQuery('')}
                          className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 p-0.5 cursor-pointer"
                        >
                          <X size={13} />
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Compact Category Pills */}
                  <div
                    data-guide-title="Catégories de Services"
                    data-guide-desc="Filtre les actes disponibles par département : Consultations, Soins Infirmiers, Maternité, Urgences, Hospitalisation ou Laboratoire."
                    className="flex flex-wrap gap-1.5 mb-4"
                  >
                    {(['CONSULTATIONS', 'SOINS', 'MATERNITE', 'URGENCES', 'HOSPITALISATION', 'AUTRES'] as const).map((catName) => {
                      const isActive = currentMotifCategory === catName;
                      const catAttrs = {
                        CONSULTATIONS: { label: 'Consultations', icon: Stethoscope },
                        SOINS: { label: 'Soins Infirmiers', icon: Syringe },
                        MATERNITE: { label: 'Maternité', icon: Award },
                        URGENCES: { label: 'Urgences', icon: ShieldAlert },
                        HOSPITALISATION: { label: 'Hospitalisation', icon: Bed },
                        AUTRES: { label: 'Labo & Autres', icon: Activity }
                      }[catName];

                      const CatIcon = catAttrs.icon;
                      const countInCat = activeMotifs.filter(m => m.category === catName).length;
                      
                      return (
                        <button
                          key={catName}
                          onClick={() => {
                            setCurrentMotifCategory(catName);
                            setSelectedMotif(null);
                            setVisitMotif(null);
                            setSoinsPrescriberName('');
                            setSoinsPrescriberLicense('');
                          }}
                          className={`flex items-center gap-1.5 px-3 py-2 rounded-xl border font-bold text-xs transition-all cursor-pointer ${
                            isActive 
                              ? 'bg-blue-600 text-white border-blue-500 shadow-xs' 
                              : 'bg-slate-50 text-slate-600 border-slate-200/80 hover:bg-slate-100'
                          }`}
                        >
                          <CatIcon size={14} className={isActive ? 'text-white' : 'text-slate-400'} />
                          <span>{catAttrs.label}</span>
                          <span className={`text-[10px] font-extrabold px-1.5 py-0.2 rounded-md ${isActive ? 'bg-white/20 text-white' : 'bg-slate-200/80 text-slate-600'}`}>
                            {countInCat}
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  {/* List Motifs for Active Category */}
                  <div>
                    {currentMotifCategory === 'SOINS' && !motifSearchQuery.trim() ? (
                      <div className="space-y-3">
                        {/* Selected Soins Multi-Select Summary Chips + Live Total */}
                        {selectedSoinsMotifs.length > 0 && (
                          <div className="p-3 rounded-xl bg-indigo-50/70 border border-indigo-200 space-y-2">
                            <div className="flex items-center justify-between text-[11px] font-black uppercase tracking-wider text-indigo-800">
                              <span>Soins sélectionnés ({selectedSoinsMotifs.length})</span>
                              <span className="font-mono text-indigo-900">
                                Total : {selectedSoinsMotifs.reduce((s, m) => s + (m.fee || 0), 0).toLocaleString()} FCFA
                              </span>
                            </div>
                            <div className="flex flex-wrap gap-1.5">
                              {selectedSoinsMotifs.map((sm) => (
                                <span
                                  key={sm.id}
                                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white border border-indigo-200 text-[11px] font-bold text-slate-800 shadow-2xs"
                                >
                                  <span>{sm.label}</span>
                                  <span className="font-mono text-indigo-700">{(sm.fee || 0).toLocaleString()} F</span>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      const next = selectedSoinsMotifs.filter(x => x.id !== sm.id);
                                      setSelectedSoinsMotifs(next);
                                      setSelectedMotif(next[0] || null);
                                      setVisitMotif(next.length > 0 ? 'SOIN_INFIRMIER' : null);
                                    }}
                                    className="text-slate-400 hover:text-rose-600 cursor-pointer ml-0.5"
                                    title="Retirer ce soin"
                                  >
                                    <X size={12} />
                                  </button>
                                </span>
                              ))}
                            </div>
                          </div>
                        )}

                        <div className="rounded-xl border border-slate-200 bg-white divide-y divide-slate-100 max-h-[280px] overflow-y-auto custom-scrollbar shadow-2xs">
                          {activeMotifs
                            .filter(m => m.category === 'SOINS')
                            .filter(m => {
                              if (!soinsSearchQuery.trim()) return true;
                              const q = soinsSearchQuery.toLowerCase().trim();
                              return (
                                (m.label || '').toLowerCase().includes(q) ||
                                (m.codeInterne || '').toLowerCase().includes(q) ||
                                (m.speciality || '').toLowerCase().includes(q)
                              );
                            })
                            .map((motif) => {
                              const isSelected = selectedSoinsMotifs.some(x => x.id === motif.id);
                              return (
                                <button
                                  key={motif.id}
                                  type="button"
                                  onClick={() => {
                                    const exists = selectedSoinsMotifs.some(x => x.id === motif.id);
                                    const next = exists
                                      ? selectedSoinsMotifs.filter(x => x.id !== motif.id)
                                      : [...selectedSoinsMotifs, motif];
                                    setSelectedSoinsMotifs(next);
                                    setSelectedMotif(next[0] || null);
                                    setVisitMotif(next.length > 0 ? 'SOIN_INFIRMIER' : null);
                                  }}
                                  className={`w-full px-4 py-3 flex items-center justify-between gap-3 text-left transition-all cursor-pointer ${
                                    isSelected ? 'bg-indigo-50/90 border-l-4 border-l-indigo-600' : 'hover:bg-slate-50'
                                  }`}
                                >
                                  <div className="flex items-center gap-3 min-w-0 flex-1">
                                    <input
                                      type="checkbox"
                                      readOnly
                                      checked={isSelected}
                                      className="w-4 h-4 rounded border-slate-300 text-indigo-600 pointer-events-none shrink-0"
                                    />
                                    <div className="min-w-0 flex-1">
                                      <div className="flex items-center gap-2 flex-wrap">
                                        <span className="font-bold text-xs sm:text-sm text-slate-900">{motif.label}</span>
                                        {motif.codeInterne && (
                                          <span className="text-[10px] font-mono text-slate-400">{motif.codeInterne}</span>
                                        )}
                                        {motif.requiresPrescription && (
                                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-rose-50 text-rose-700 border border-rose-200 text-[10px] font-black uppercase">
                                            <Lock size={10} /> Soumis à ordonnance
                                          </span>
                                        )}
                                      </div>
                                      <p className="text-[11px] text-slate-500 mt-0.5">{motif.queueName}</p>
                                    </div>
                                  </div>
                                  <span className="font-black text-xs text-indigo-700 bg-indigo-50 px-2.5 py-1 rounded-lg border border-indigo-200/80 shrink-0 tabular-nums">
                                    {(motif.fee || 0).toLocaleString()} FCFA
                                  </span>
                                </button>
                              );
                            })}
                          {activeMotifs.filter(m => m.category === 'SOINS' && (!soinsSearchQuery.trim() || (m.label || '').toLowerCase().includes(soinsSearchQuery.toLowerCase().trim()))).length === 0 && (
                            <div className="p-6 text-center text-xs font-semibold text-slate-400">
                              Aucun soin infirmier trouvé pour « {soinsSearchQuery} ».
                            </div>
                          )}
                        </div>
                      </div>
                    ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 max-h-[340px] overflow-y-auto pr-1 custom-scrollbar">
                      {(() => {
                        const normText = (s?: string) =>
                          String(s || '')
                            .toLowerCase()
                            .normalize('NFD')
                            .replace(/[\u0300-\u036f]/g, '')
                            .trim();
                        const qNorm = normText(motifSearchQuery);
                        const catNames: Record<string, string> = {
                          CONSULTATIONS: 'Consultations',
                          SOINS: 'Soins Infirmiers',
                          MATERNITE: 'Maternité',
                          URGENCES: 'Urgences',
                          HOSPITALISATION: 'Hospitalisation',
                          AUTRES: 'Laboratoire & Autres',
                        };
                        const filteredMotifs = activeMotifs.filter((m) => {
                          if (qNorm) {
                            const hay = normText(
                              `${m.label || ''} ${m.codeInterne || ''} ${m.speciality || ''} ${m.queueName || ''} ${catNames[m.category] || m.category || ''} ${m.description || ''}`
                            );
                            return hay.includes(qNorm);
                          }
                          return m.category === currentMotifCategory;
                        });

                        if (filteredMotifs.length === 0) {
                          return (
                            <div className="col-span-full py-8 text-center bg-slate-50 rounded-xl border border-dashed border-slate-200">
                              <p className="text-slate-600 text-xs font-bold">
                                {qNorm
                                  ? `Aucun service ou acte trouvé pour « ${motifSearchQuery} »`
                                  : 'Aucun service ou prestation disponible'}
                              </p>
                            </div>
                          );
                        }

                        return filteredMotifs.map((motif) => {
                          const isSelected = selectedMotif?.id === motif.id;

                          return (
                            <button
                              key={motif.id}
                              onClick={() => {
                                setSelectedMotif(motif);
                                if (motif.category === 'SOINS') {
                                  setSelectedSoinsMotifs((prev) =>
                                    prev.some((x) => x.id === motif.id) ? prev : [...prev, motif]
                                  );
                                }
                                let legacyVal: VisitMotif = 'CONSULTATION';
                                if (motif.category === 'CONSULTATIONS') legacyVal = 'CONSULTATION';
                                else if (motif.category === 'MATERNITE') legacyVal = 'MATERNITE';
                                else if (motif.category === 'URGENCES') legacyVal = 'URGENCE';
                                else if (motif.category === 'HOSPITALISATION' || motif.serviceId === 'SRV-HOSPITALISATION') legacyVal = 'HOSPITALISATION';
                                else {
                                  if (motif.serviceId === 'SRV-LABO') legacyVal = 'LABORATOIRE';
                                  else if (motif.serviceId === 'SRV-INFIRMIER') legacyVal = 'SOIN_INFIRMIER';
                                  else if (motif.serviceId === 'SRV-VACCINATION') legacyVal = 'SOIN_INFIRMIER';
                                  else if (motif.serviceId === 'SRV-PHARMACIE') legacyVal = 'PHARMACIE';
                                  else legacyVal = 'AUTRE';
                                }
                                setVisitMotif(legacyVal);
                              }}
                              className={`p-3.5 rounded-xl border text-left transition-all relative flex flex-col justify-between group cursor-pointer ${
                                isSelected 
                                  ? 'border-blue-600 bg-blue-50/60 ring-2 ring-blue-500/20 shadow-sm' 
                                  : 'border-slate-200/80 bg-slate-50/70 hover:border-blue-300 hover:bg-white'
                              }`}
                            >
                              <div>
                                <div className="flex items-center justify-between gap-1.5 mb-1.5">
                                  <span className={`text-[10px] font-bold px-2 py-0.5 rounded-md bg-white border truncate ${
                                    isSelected ? 'border-blue-300 text-blue-700' : 'border-slate-200 text-slate-500'
                                  }`}>
                                    {qNorm ? `${catNames[motif.category] || motif.category} • ${motif.speciality}` : motif.speciality}
                                  </span>
                                  {motif.codeInterne && (
                                    <span className="text-[10px] font-mono font-bold text-slate-400 shrink-0">
                                      {motif.codeInterne}
                                    </span>
                                  )}
                                </div>
                                <h4 className="font-bold text-slate-900 text-xs sm:text-sm leading-snug line-clamp-2">{motif.label}</h4>
                              </div>

                              <div className="mt-3 border-t border-slate-200/70 pt-2 flex items-center justify-between gap-2">
                                <span className="font-medium text-slate-500 text-[11px] truncate">{motif.queueName}</span>
                                <span className="font-extrabold text-xs sm:text-sm text-blue-600 shrink-0 tabular-nums">{(motif.fee || 0).toLocaleString()} F</span>
                              </div>
                            </button>
                          );
                        });
                      })()}
                    </div>
                    )}
                  </div>

                  {/* Sticky Action Bar inside card when motif is selected */}
                  {selectedMotif && (() => {
                    const isMultiSoins = currentMotifCategory === 'SOINS' && selectedSoinsMotifs.length > 0;
                    const displayLabel = isMultiSoins
                      ? selectedSoinsMotifs.map(s => s.label).join(' + ')
                      : selectedMotif.label;
                    const displayFee = isMultiSoins
                      ? selectedSoinsMotifs.reduce((sum, s) => sum + (s.fee || 0), 0)
                      : (selectedMotif.fee || 0);
                    const requiresRx = isMultiSoins
                      ? selectedSoinsMotifs.some(s => Boolean(s.requiresPrescription))
                      : Boolean(selectedMotif.requiresPrescription);
                    const hasValidPrescriber = !requiresRx || soinsPrescriberName.trim().length > 0 || soinsPrescriberLicense.trim().length > 0;
                    const activeCyclePartner = activePartners.find((p) => p.id === (currentPatient as any).partenaire_id) || null;
                    const previewPartnerPricing = computePartnerPricing({
                      partner: activeCyclePartner,
                      rules: partnerRules,
                      moduleCode: normalizeToPartnerModuleCode(selectedMotif.category || selectedMotif.serviceId || selectedMotif.label),
                      prixInitial: displayFee,
                      acteId: selectedMotif.actId || selectedMotif.id,
                      acteLabel: displayLabel,
                    });
                    return (
                    <div className="mt-4 pt-4 border-t border-slate-200 space-y-3 bg-blue-50/50 p-3.5 rounded-xl border border-blue-200/80 animate-in fade-in">
                      {/* Optional Partner / Convention Selector on Active Cycle Routing */}
                      {activePartners.length > 0 && (
                        <div className="p-2.5 bg-white/90 border border-indigo-200/80 rounded-xl flex flex-wrap items-center gap-2">
                          <span className="text-[10.5px] font-black uppercase tracking-wider text-indigo-700 shrink-0">
                            Partenaire / Convention :
                          </span>
                          <select
                            value={(currentPatient as any).partenaire_id || ''}
                            onChange={(e) => {
                              const chosen = activePartners.find((p) => p.id === e.target.value);
                              setCurrentPatient((prev) => ({
                                ...prev,
                                ...(chosen
                                  ? { partenaire_id: chosen.id, partenaire_nom: chosen.nom }
                                  : { partenaire_id: '', partenaire_nom: '' }),
                              } as any));
                            }}
                            className="flex-1 min-w-[180px] px-2.5 py-1.5 bg-indigo-50/60 border border-indigo-200 rounded-lg text-xs font-bold text-slate-800 outline-none"
                          >
                            <option value="">Aucun (Tarif standard)</option>
                            {activePartners.map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.nom} ({p.type_partenaire})
                              </option>
                            ))}
                          </select>
                          {activeCyclePartner && (
                            <input
                              type="text"
                              value={(currentPatient as any).partenaire_matricule || ''}
                              onChange={(e) =>
                                setCurrentPatient((prev) => ({ ...prev, partenaire_matricule: e.target.value } as any))
                              }
                              placeholder="N° Carte / Matricule"
                              className="w-40 px-2.5 py-1.5 bg-white border border-indigo-200 rounded-lg text-xs font-semibold text-slate-800 outline-none"
                            />
                          )}
                          {previewPartnerPricing && (
                            <div className="w-full flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-indigo-100 text-[11px]">
                              <span className="font-bold text-slate-600">
                                Brut : <strong>{previewPartnerPricing.prix_unitaire_initial.toLocaleString()} F</strong>
                              </span>
                              <span className="font-black text-indigo-700">
                                Avantage {previewPartnerPricing.partenaire_nom} (-{previewPartnerPricing.taux_avantage_applique}%) : -{previewPartnerPricing.montant_avantage.toLocaleString()} F
                              </span>
                              <span className="px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-800 font-black">
                                Net Patient : {previewPartnerPricing.net_a_payer_patient.toLocaleString()} F
                              </span>
                            </div>
                          )}
                        </div>
                      )}
                      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="w-9 h-9 bg-blue-600 text-white rounded-xl flex items-center justify-center shrink-0">
                            <Activity size={18} />
                          </div>
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <h4 className="font-extrabold text-sm text-slate-900 truncate">{displayLabel}</h4>
                              {activeFollowUpCheck.isFreeFollowUp ? (
                                <>
                                  <span className="text-xs font-bold text-slate-400 line-through tabular-nums">
                                    {displayFee.toLocaleString()} FCFA
                                  </span>
                                  <span className="text-xs font-black text-emerald-700 bg-emerald-100 px-2.5 py-0.5 rounded-md border border-emerald-300 flex items-center gap-1">
                                    <CheckCircle2 size={12} /> Suivi / Contrôle Gratuit (0 FCFA)
                                  </span>
                                </>
                              ) : (
                                <span className="text-xs font-black text-blue-600 bg-white px-2 py-0.5 rounded-md border border-blue-200 tabular-nums">
                                  {displayFee.toLocaleString()} FCFA
                                </span>
                              )}
                              {requiresRx && (
                                <span className="text-[10px] font-black text-rose-700 bg-rose-50 px-2 py-0.5 rounded-md border border-rose-200 flex items-center gap-1">
                                  <Lock size={10} /> Soumis à ordonnance
                                </span>
                              )}
                            </div>
                            <p className="text-xs text-slate-500 font-medium truncate">
                              File : <strong className="text-slate-700">{selectedMotif.queueName}</strong> • Spécialité : <strong className="text-slate-700">{selectedMotif.speciality}</strong>
                              {activeFollowUpCheck.isFreeFollowUp && activeFollowUpCheck.expiresAt && (
                                <span className="text-emerald-700 font-bold"> • Gratuité valide jusqu'au {activeFollowUpCheck.expiresAt.toLocaleDateString('fr-FR')}</span>
                              )}
                            </p>
                          </div>
                        </div>

                        {!permissions.canWrite ? (
                          <div className="w-full sm:w-auto bg-slate-100 text-slate-500 border border-slate-200 px-4 py-2.5 rounded-xl font-bold text-xs sm:text-sm flex items-center justify-center gap-2 shrink-0">
                            <Lock size={15} />
                            <span>Lecture Seule (Validation Désactivée)</span>
                          </div>
                        ) : (
                          <button 
                            disabled={isSaving || !hasValidPrescriber}
                            onClick={() => {
                              finalizeAdmission(false);
                            }}
                            data-guide-title="Valider Admission & Pro-forma"
                            data-guide-desc="Ouvre le cycle de visite, émet la facture pro-forma vers la Caisse centrale et envoie le patient dans la file du service sélectionné."
                            className="w-full sm:w-auto bg-blue-600 hover:bg-blue-700 text-white px-5 py-2.5 rounded-xl font-bold text-xs sm:text-sm transition-all flex items-center justify-center gap-2 shadow-md disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer shrink-0"
                          >
                            {isSaving ? (
                              <>
                                <Loader2 size={15} className="animate-spin" />
                                <span>Validation...</span>
                              </>
                            ) : (
                              <>
                                <CheckCircle2 size={16} /> 
                                <span>
                                  {!hasValidPrescriber
                                    ? 'Prescripteur Requis'
                                    : activeFollowUpCheck.isFreeFollowUp && !notebookAdded
                                    ? 'Valider Suivi Gratuit (Sans Caisse)'
                                    : 'Valider Admission & Pro-forma'}
                                </span>
                              </>
                            )}
                          </button>
                        )}
                      </div>

                      {requiresRx && (
                        <div className="p-3 bg-rose-50/90 border border-rose-200 rounded-xl space-y-2">
                          <p className="text-[11px] font-black text-rose-800 uppercase tracking-wider flex items-center gap-1.5">
                            <ShieldAlert size={13} className="text-rose-600" />
                            Acte soumis à ordonnance médicale — Identification du prescripteur externe obligatoire
                          </p>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                            <input
                              type="text"
                              value={soinsPrescriberName}
                              onChange={(e) => setSoinsPrescriberName(e.target.value)}
                              placeholder="Nom du Prescripteur (ex: Dr. Mbarga) *"
                              className="w-full px-3 py-2 bg-white border border-rose-200 rounded-lg text-xs font-bold text-slate-800 outline-none focus:border-rose-500"
                            />
                            <input
                              type="text"
                              value={soinsPrescriberLicense}
                              onChange={(e) => setSoinsPrescriberLicense(e.target.value)}
                              placeholder="OU Numéro d'Ordre (ex: ONMC-4521) *"
                              className="w-full px-3 py-2 bg-white border border-rose-200 rounded-lg text-xs font-bold text-slate-800 outline-none focus:border-rose-500"
                            />
                          </div>
                        </div>
                      )}
                    </div>
                    );
                  })()}
                </div>
              </div>
            )}

            {step === 'summary' && (
              <div className="bg-white p-6 sm:p-8 rounded-2xl border border-slate-200 text-center animate-in zoom-in-95 duration-300 shadow-sm">
                {renderStepper(3)}
                <div className="w-14 h-14 bg-emerald-50 text-emerald-600 rounded-2xl flex items-center justify-center mx-auto mb-4 border border-emerald-200 shadow-xs">
                  <CheckCircle2 size={28} />
                </div>
                <h2 className="text-lg sm:text-xl font-extrabold mb-1.5 tracking-tight text-slate-900">Bon d&apos;Orientation Émis</h2>
                <p className="text-slate-500 text-xs sm:text-sm font-medium mb-6 max-w-md mx-auto">
                  Le Bon d&apos;Orientation (80mm) est prêt. Remettez-le au patient pour son passage à la <strong>Caisse</strong> ou directement vers son <strong>Service Destinataire</strong>.
                </p>
                {orientationWaAutoSent && (
                  <div className="mb-4 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-700 text-xs font-bold">
                    <CheckCircle2 size={14} />
                    <span>Bon d&apos;Orientation envoyé automatiquement sur WhatsApp</span>
                  </div>
                )}
                <div className="flex flex-col sm:flex-row gap-3 justify-center max-w-xl mx-auto">
                   <button
                     type="button"
                     onClick={() => {
                       setOpenOrientationWhatsApp(false);
                       setShowOrientationSlip(true);
                     }}
                     data-guide-title="Imprimer le Bon d'Orientation (80mm)"
                     data-guide-desc="Imprime le Bon d'Orientation thermique 80mm (sans montants financiers) à remettre au patient."
                     className="flex-1 bg-slate-900 text-white py-3 px-4 rounded-xl font-black text-xs sm:text-sm flex items-center justify-center gap-2 shadow-sm hover:bg-slate-800 transition-all cursor-pointer"
                   >
                     <Printer size={16} /> Imprimer le Bon (80mm)
                   </button>
                   <button
                     type="button"
                     onClick={() => {
                       setOpenOrientationWhatsApp(true);
                       setShowOrientationSlip(true);
                     }}
                     className="bg-emerald-600 text-white py-3 px-4 rounded-xl font-bold text-xs sm:text-sm flex items-center justify-center gap-2 hover:bg-emerald-700 shadow-sm transition-all cursor-pointer"
                   >
                     <MessageSquare size={15} /> WhatsApp
                   </button>
                   <button
                     type="button"
                     onClick={() => { setStep('search'); setAmountReceived(''); setNotebookAdded(false); setVisitMotif(null); }}
                     data-guide-title="Admettre un Nouveau Patient"
                     data-guide-desc="Réinitialise le parcours d'admission pour enregistrer et orienter le patient suivant."
                     className="flex-1 bg-blue-600 text-white py-3 px-4 rounded-xl font-bold text-xs sm:text-sm hover:bg-blue-700 shadow-sm transition-all cursor-pointer"
                   >
                     Nouveau Patient
                   </button>
                </div>
                <div className="mt-4 flex justify-center">
                  <label className="inline-flex items-center gap-2 text-xs font-bold text-slate-600 cursor-pointer select-none px-3 py-1.5 rounded-xl bg-slate-50 border border-slate-200">
                    <input
                      type="checkbox"
                      checked={autoPrintOrientation}
                      onChange={(e) => {
                        const checked = e.target.checked;
                        setAutoPrintOrientation(checked);
                        try {
                          localStorage.setItem('smarthosto_auto_print_orientation', checked ? '1' : '0');
                        } catch {}
                      }}
                      className="w-3.5 h-3.5 rounded accent-slate-900"
                    />
                    <span>Impression automatique du Bon (80mm) après chaque admission</span>
                  </label>
                </div>
              </div>
            )}
          </div>
          
          {/* Compact Right Column: Salle d'Attente */}
          <div className="lg:col-span-4">
            <div
              data-guide-title="File d'Attente & Radar Circuit"
              data-guide-desc="Suit en temps réel la position de chaque patient admis dans l'hôpital et son statut financier Caisse (À jour / En attente)."
              className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden text-slate-900"
            >
              <div className="px-4 py-3 border-b border-slate-100 bg-slate-50/70 flex justify-between items-center">
                <h3 className="font-extrabold text-xs uppercase tracking-wider flex items-center gap-2 text-slate-800">
                  <Activity size={15} className="text-blue-600" /> Salle d'Attente
                </h3>
                <span className="bg-blue-100 text-blue-700 px-2.5 py-0.5 rounded-full text-xs font-extrabold">{waitingCount}</span>
              </div>
              <div className="divide-y divide-slate-100 max-h-[540px] overflow-y-auto custom-scrollbar">
                {activeWaitingList.length === 0 ? (
                  <div className="p-8 text-center">
                    <Users size={28} className="mx-auto text-slate-300 mb-2" />
                    <p className="text-slate-400 text-xs font-semibold">Aucun patient en attente</p>
                  </div>
                ) : (
                  activeWaitingList.map((p, i) => {
                    const pids = [p.patientId, p.dmeId, p.id].filter(Boolean) as string[];
                    const matchingVisit = activeVisits.find(
                      v => (p.visite_id && v.visite_id === p.visite_id) || pids.includes(v.patientId) || (v.dmeId && pids.includes(v.dmeId))
                    );
                    const radar = computeCycleRadarStatus(pids, p.visite_id || matchingVisit?.visite_id, matchingVisit);
                    const hasUnpaidBill = radar.isCaissePending;
                    const posBadgeClass =
                      radar.positionTone === 'emerald'
                        ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                        : radar.positionTone === 'indigo'
                        ? 'bg-indigo-50 text-indigo-700 border-indigo-200'
                        : radar.positionTone === 'blue'
                        ? 'bg-blue-50 text-blue-700 border-blue-200'
                        : radar.positionTone === 'purple'
                        ? 'bg-purple-50 text-purple-700 border-purple-200'
                        : 'bg-amber-50 text-amber-800 border-amber-200';

                    return (
                      <div key={p.id || `wait-${p.patientId || 'pt'}-${i}`} className="p-3.5 hover:bg-slate-50 transition-all relative overflow-hidden">
                        {(p.status === 'waiting' || p.status === 'waiting_triage') && (
                          <div className={`absolute top-0 left-0 w-1 h-full ${!hasUnpaidBill ? 'bg-emerald-500' : 'bg-rose-500'}`} />
                        )}
                        <div className="flex justify-between items-start gap-2 mb-1.5 pl-1.5">
                           <div className="min-w-0">
                             <p className="font-bold text-xs sm:text-sm text-slate-900 truncate">{p.lastName} {p.firstName}</p>
                             <p className="text-[11px] text-slate-500 font-medium font-mono truncate">{p.patientId} • {p.queueName || p.service}</p>
                           </div>
                           <div className="flex items-center gap-1.5 shrink-0">
                             {p.priority === 'critique' && <span className="bg-rose-100 text-rose-600 px-1.5 py-0.5 rounded text-[10px] font-bold uppercase">Critique</span>}
                             <span className="text-[11px] text-slate-400 font-semibold tabular-nums">{p.time}</span>
                           </div>
                        </div>
                        <div className="flex flex-wrap items-center justify-between gap-1.5 pl-1.5 mt-2">
                           <span className={`text-[10px] font-black px-2 py-0.5 rounded-full border ${posBadgeClass}`}>
                             {radar.positionLabel}
                           </span>
                           {hasUnpaidBill ? (
                             <span className="text-[10px] font-black px-2 py-0.5 rounded-full border bg-rose-100 text-rose-800 border-rose-200">
                               🔴 En attente Caisse
                             </span>
                           ) : (
                             <span className="text-[10px] font-black px-2 py-0.5 rounded-full border bg-emerald-100 text-emerald-800 border-emerald-200">
                               🟢 À jour
                             </span>
                           )}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    )}

      {!showRdvQueue && activeTab === 'sorties' && (
        <div className="animate-in fade-in duration-300 space-y-4">
          <div className={`p-5 sm:p-6 rounded-3xl shadow-sm border transition-all ${
            theme === 'dark' ? 'bg-[#111827] border-slate-800' : 'bg-white border-slate-200'
          }`}>
            {/* 1. Header Banner */}
            <div className="flex flex-wrap items-center justify-between gap-4 pb-5 border-b border-slate-100 dark:border-slate-800/80">
              <div className="flex items-center gap-3.5">
                <div className="w-11 h-11 bg-gradient-to-tr from-emerald-600 to-teal-500 text-white rounded-2xl shadow-sm shadow-emerald-500/20 flex items-center justify-center shrink-0">
                  <LogOut size={20} />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h2 className={`text-lg sm:text-xl font-black tracking-tight ${theme === 'dark' ? 'text-white' : 'text-slate-900'}`}>
                      Sorties Administratives & Quittances
                    </h2>
                    <span className="hidden sm:inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-emerald-50 text-emerald-700 border border-emerald-200/80 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800">
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse"></span>
                      Temps Réel
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 font-medium mt-0.5">
                    Contrôle triple validation : Autorisation médicale, Clôture séjour/hospitalisation et Solde de caisse.
                  </p>
                </div>
              </div>

              {/* Counter Badges Strip */}
              <div
                data-guide-title="Compteurs Triple Validation"
                data-guide-desc="Synthèse en temps réel du total de sorties en cours, des dossiers prêts à libérer et des dossiers en attente de règlement à la Caisse."
                className="flex items-center gap-2 flex-wrap"
              >
                <div className={`px-3 py-1.5 rounded-xl text-xs font-black flex items-center gap-2 border ${
                  theme === 'dark' ? 'bg-slate-800/80 border-slate-700 text-slate-200' : 'bg-slate-50 border-slate-200 text-slate-700'
                }`}>
                  <span className="text-[10px] uppercase tracking-wider text-slate-400">Total</span>
                  <span className="font-mono text-xs">{sortieStats.total}</span>
                </div>

                <div className="px-3 py-1.5 rounded-xl text-xs font-black flex items-center gap-2 bg-emerald-50 border border-emerald-200 text-emerald-800 dark:bg-emerald-950/40 dark:border-emerald-800/60 dark:text-emerald-300">
                  <CheckCircle2 size={13} className="text-emerald-600 dark:text-emerald-400" />
                  <span className="text-[10px] uppercase tracking-wider">Prêts</span>
                  <span className="font-mono">{sortieStats.ready}</span>
                </div>

                {sortieStats.pendingCaisse > 0 && (
                  <div className="px-3 py-1.5 rounded-xl text-xs font-black flex items-center gap-2 bg-rose-50 border border-rose-200 text-rose-800 dark:bg-rose-950/40 dark:border-rose-800/60 dark:text-rose-300">
                    <CreditCard size={13} className="text-rose-600 dark:text-rose-400" />
                    <span className="text-[10px] uppercase tracking-wider">Attente Caisse</span>
                    <span className="font-mono">{sortieStats.pendingCaisse}</span>
                  </div>
                )}

                {/* View Mode Toggle: [ ⊞ Cartes | ☰ Liste ] */}
                <div
                  data-guide-title="Sélecteur de Vue (Cartes / Liste)"
                  data-guide-desc="Bascule l'affichage des dossiers de sortie entre cartes détaillées et tableau compact."
                  className={`inline-flex items-center p-1 rounded-xl border ${
                  theme === 'dark' ? 'bg-slate-800 border-slate-700' : 'bg-slate-100 border-slate-200'
                }`}>
                  <button
                    type="button"
                    onClick={() => setSortieViewMode('cards')}
                    className={`px-3 py-1.5 rounded-lg text-[11px] font-black uppercase tracking-wider transition-all cursor-pointer ${
                      sortieViewMode === 'cards'
                        ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-white'
                        : 'text-slate-500 hover:text-slate-800 dark:text-slate-400'
                    }`}
                  >
                    ⊞ Cartes
                  </button>
                  <button
                    type="button"
                    onClick={() => setSortieViewMode('list')}
                    className={`px-3 py-1.5 rounded-lg text-[11px] font-black uppercase tracking-wider transition-all cursor-pointer ${
                      sortieViewMode === 'list'
                        ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-white'
                        : 'text-slate-500 hover:text-slate-800 dark:text-slate-400'
                    }`}
                  >
                    ☰ Liste
                  </button>
                </div>
              </div>
            </div>

            {/* 2. Search, Status Filters & Department Filter Bar */}
            <div className="pt-4 pb-2 space-y-3">
              <div className="flex flex-col md:flex-row gap-2.5 items-stretch md:items-center justify-between">
                {/* Search Bar */}
                <div className="relative flex-1">
                  <Search size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
                  <input
                    type="text"
                    value={sortieSearchTerm}
                    onChange={(e) => setSortieSearchTerm(e.target.value)}
                    data-guide-title="Recherche Sorties Admin"
                    data-guide-desc="Filtre les dossiers prêts à la sortie par nom, identifiant DME, service d'origine ou médecin."
                    placeholder="Rechercher par nom de patient, identifiant (PAT/DME), service, médecin..."
                    className={`w-full pl-10 pr-9 py-2.5 text-xs font-medium rounded-xl border outline-none transition-all ${
                      theme === 'dark'
                        ? 'bg-slate-800/80 border-slate-700 text-slate-100 placeholder:text-slate-500 focus:border-blue-500 focus:bg-slate-800'
                        : 'bg-slate-50 border-slate-200 text-slate-800 placeholder:text-slate-400 focus:border-blue-500 focus:bg-white'
                    }`}
                  />
                  {sortieSearchTerm && (
                    <button
                      onClick={() => setSortieSearchTerm('')}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 p-0.5 rounded-md cursor-pointer"
                      title="Effacer la recherche"
                    >
                      <X size={14} />
                    </button>
                  )}
                </div>

                {/* Department Filter & Sorting Tag */}
                <div className="flex items-center gap-2">
                  <div className="relative">
                    <select
                      value={sortieDepartmentFilter}
                      onChange={(e) => setSortieDepartmentFilter(e.target.value)}
                      data-guide-title="Filtre par Service"
                      data-guide-desc="Restreint la liste des sorties administratives à un service précis (Consultation, Urgences, Hospitalisation, Maternité...)."
                      className={`text-xs font-bold py-2.5 pl-8 pr-7 rounded-xl border outline-none transition-all appearance-none cursor-pointer ${
                        theme === 'dark'
                          ? 'bg-slate-800 border-slate-700 text-slate-200 focus:border-blue-500'
                          : 'bg-white border-slate-200 text-slate-700 focus:border-blue-500 shadow-2xs'
                      }`}
                    >
                      <option value="ALL">Tous les services ({availableSortieDepartments.length})</option>
                      {availableSortieDepartments.map(dep => (
                        <option key={dep} value={dep}>{dep}</option>
                      ))}
                    </select>
                    <Filter size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
                    <ChevronRight size={13} className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 rotate-90 pointer-events-none" />
                  </div>

                  <div className={`hidden sm:flex items-center gap-1.5 px-3 py-2 rounded-xl text-[11px] font-bold border ${
                    theme === 'dark' ? 'bg-slate-800/50 border-slate-700/60 text-slate-400' : 'bg-slate-50 border-slate-200/80 text-slate-500'
                  }`}>
                    <ArrowUpDown size={12} className="text-blue-500" />
                    <span>Récents d'abord</span>
                  </div>
                </div>
              </div>

              {/* Status Quick Filter Chips */}
              <div
                data-guide-title="Filtres Rapides par Statut de Sortie"
                data-guide-desc="Isolez en 1 clic les dossiers Prêts pour Sortie, bloqués en Attente Caisse ou en Attente Médicale."
                className="flex flex-wrap items-center gap-1.5 pt-1"
              >
                {[
                  { id: 'ALL', label: `Tous (${sortieStats.total})` },
                  { id: 'READY', label: `✓ Prêts pour Sortie (${sortieStats.ready})`, color: 'emerald' },
                  { id: 'PENDING_CAISSE', label: `💳 Attente Caisse (${sortieStats.pendingCaisse})`, color: 'rose' },
                  { id: 'PENDING_MEDICAL', label: `🩺 Attente Médicale (${sortieStats.pendingMedical})`, color: 'amber' }
                ].map(chip => {
                  const isActive = sortieStatusFilter === chip.id;
                  return (
                    <button
                      key={chip.id}
                      onClick={() => setSortieStatusFilter(chip.id as any)}
                      className={`px-3 py-1.5 rounded-xl text-xs font-black transition-all cursor-pointer border ${
                        isActive
                          ? chip.color === 'emerald'
                            ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
                            : chip.color === 'rose'
                            ? 'bg-rose-600 text-white border-rose-600 shadow-xs'
                            : chip.color === 'amber'
                            ? 'bg-amber-600 text-white border-amber-600 shadow-xs'
                            : 'bg-slate-900 text-white border-slate-900 dark:bg-white dark:text-slate-900 dark:border-white shadow-xs'
                          : theme === 'dark'
                          ? 'bg-slate-800/80 border-slate-700/80 text-slate-300 hover:bg-slate-800'
                          : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      {chip.label}
                    </button>
                  );
                })}

                {(sortieSearchTerm || sortieStatusFilter !== 'ALL' || sortieDepartmentFilter !== 'ALL') && (
                  <button
                    onClick={() => {
                      setSortieSearchTerm('');
                      setSortieStatusFilter('ALL');
                      setSortieDepartmentFilter('ALL');
                    }}
                    className="ml-auto text-xs font-bold text-blue-600 hover:text-blue-700 hover:underline flex items-center gap-1 cursor-pointer py-1"
                  >
                    <X size={12} />
                    <span>Réinitialiser les filtres</span>
                  </button>
                )}
              </div>
            </div>

            {/* 3. List View: Global Active Cycles Clearance Matrix Table */}
            {sortieViewMode === 'list' && filteredAndSortedPatientsToDischarge.length > 0 && (
              <div className={`rounded-2xl border overflow-hidden shadow-xs mt-3 ${
                theme === 'dark' ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-200'
              }`}>
                <div className={`px-4 py-3 border-b flex items-center justify-between ${
                  theme === 'dark' ? 'bg-slate-800/60 border-slate-800' : 'bg-slate-50 border-slate-200'
                }`}>
                  <div className="flex items-center gap-2">
                    <ShieldCheck size={16} className="text-blue-600" />
                    <h3 className={`text-xs font-black uppercase tracking-wider ${
                      theme === 'dark' ? 'text-slate-100' : 'text-slate-800'
                    }`}>
                      Matrice Globale des Cycles Actifs (statut === 'ACTIF')
                    </h3>
                  </div>
                  <span className="text-[11px] font-bold text-slate-500">
                    {filteredAndSortedPatientsToDischarge.length} patient(s) à l'intérieur de l'hôpital
                  </span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className={`text-[10px] font-black uppercase tracking-wider border-b ${
                        theme === 'dark'
                          ? 'bg-slate-900/80 border-slate-800 text-slate-400'
                          : 'bg-slate-50/70 border-slate-200 text-slate-500'
                      }`}>
                        <th className="py-2.5 px-4">Patient / DME</th>
                        <th className="py-2.5 px-3">Service</th>
                        <th className="py-2.5 px-3">Caisse / Finances</th>
                        <th className="py-2.5 px-3">Labo</th>
                        <th className="py-2.5 px-3">Pharmacie</th>
                        <th className="py-2.5 px-4 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className={`divide-y text-xs ${
                      theme === 'dark' ? 'divide-slate-800' : 'divide-slate-100'
                    }`}>
                      {filteredAndSortedPatientsToDischarge.map((patient, idx) => {
                        const ptName = patient.name || patient.patientName || 'Patient';
                        const ptId = patient.patientId || patient.id;
                        const unpaidTotal = Number(patient.totalUnpaidAmount || 0);
                        const caisseGreen = Boolean(patient.financialClearance) && unpaidTotal === 0;
                        const laboGreen = patient.laboClear !== false;
                        const pharmaGreen = patient.pharmaClear !== false;
                        const isProc = isProcessingDischarge === patient.id;

                        return (
                          <tr
                            key={`matrix-${patient.id || idx}`}
                            className={`transition-colors ${
                              theme === 'dark' ? 'hover:bg-slate-800/40' : 'hover:bg-slate-50/80'
                            }`}
                          >
                            <td className="py-2.5 px-4">
                              <div className={`font-extrabold ${theme === 'dark' ? 'text-white' : 'text-slate-900'}`}>
                                {ptName}
                              </div>
                              <div className="text-[10px] font-mono text-slate-500">{ptId}</div>
                            </td>
                            <td className="py-2.5 px-3">
                              <span className="text-[11px] font-bold text-blue-600 dark:text-blue-400">
                                {patient.department || patient.service || 'Parcours Actif'}
                              </span>
                            </td>
                            <td className="py-2.5 px-3">
                              {caisseGreen ? (
                                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-black bg-emerald-100 text-emerald-800 border border-emerald-200 dark:bg-emerald-950/70 dark:text-emerald-300 dark:border-emerald-800">
                                  <CheckCircle2 size={11} /> 0 FCFA (Soldé)
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-black bg-rose-100 text-rose-800 border border-rose-200 dark:bg-rose-950/70 dark:text-rose-300 dark:border-rose-800">
                                  <AlertCircle size={11} /> {unpaidTotal > 0 ? `${unpaidTotal.toLocaleString()} FCFA dû` : 'Impayé'}
                                </span>
                              )}
                            </td>
                            <td className="py-2.5 px-3">
                              {laboGreen ? (
                                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-black bg-emerald-100 text-emerald-800 border border-emerald-200 dark:bg-emerald-950/70 dark:text-emerald-300 dark:border-emerald-800">
                                  <CheckCircle2 size={11} /> Publié / Ras
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-black bg-rose-100 text-rose-800 border border-rose-200 dark:bg-rose-950/70 dark:text-rose-300 dark:border-rose-800">
                                  <Clock size={11} /> {patient.pendingLabCount || 1} en attente
                                </span>
                              )}
                            </td>
                            <td className="py-2.5 px-3">
                              {pharmaGreen ? (
                                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-black bg-emerald-100 text-emerald-800 border border-emerald-200 dark:bg-emerald-950/70 dark:text-emerald-300 dark:border-emerald-800">
                                  <CheckCircle2 size={11} /> Délivré / Ras
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-black bg-rose-100 text-rose-800 border border-rose-200 dark:bg-rose-950/70 dark:text-rose-300 dark:border-rose-800">
                                  <Clock size={11} /> {patient.pendingPharmaCount || 1} non retiré(s)
                                </span>
                              )}
                            </td>
                            <td className="py-2.5 px-4 text-right">
                              <button
                                onClick={() => handleDischarge(patient.id)}
                                disabled={!caisseGreen || isProc || !permissions.canWrite}
                                title={!caisseGreen ? 'Sortie bloquée : solde Caisse non nul' : !permissions.canWrite ? 'Action verrouillée en lecture seule' : undefined}
                                className={`px-3 py-1.5 rounded-xl text-[11px] font-black uppercase tracking-wider transition-all inline-flex items-center gap-1.5 ${
                                  caisseGreen && permissions.canWrite
                                    ? 'bg-emerald-600 hover:bg-emerald-500 text-white cursor-pointer shadow-xs'
                                    : 'bg-slate-200 text-slate-400 dark:bg-slate-800 dark:text-slate-500 cursor-not-allowed'
                                } disabled:opacity-50 disabled:cursor-not-allowed`}
                              >
                                {isProc ? <Loader2 size={12} className="animate-spin" /> : !caisseGreen ? <Lock size={12} /> : <CheckCircle size={12} />}
                                Valider la Sortie
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* 4. Cards View: Patients to Discharge Cards Grid */}
            {sortieViewMode === 'cards' && (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4 pt-3">
              {filteredAndSortedPatientsToDischarge.map((patient, pIdx) => {
                const isReady = Boolean(patient.medicalClearance && patient.hospitalizationClosed && patient.financialClearance);
                const isProcessing = isProcessingDischarge === patient.id;
                const patientName = patient.name || patient.patientName || 'Patient';
                const patientInitial = (patientName.trim()[0] || 'P').toUpperCase();
                const displayId = patient.patientId || patient.id;
                const timeStr = formatSortieTime(patient);
                const department = patient.department || patient.service || 'Consultation';
                const doctorName = patient.doctorName || patient.dischargedBy || patient.user || '';

                return (
                  <div 
                    key={patient.id || `disch-${pIdx}`} 
                    className={`rounded-2xl border p-4 sm:p-5 transition-all flex flex-col justify-between relative group hover:shadow-md ${
                      isReady 
                        ? theme === 'dark'
                          ? 'bg-slate-900/90 border-emerald-800/80 hover:border-emerald-500'
                          : 'bg-gradient-to-b from-emerald-50/50 via-white to-white border-emerald-200 hover:border-emerald-300 shadow-2xs'
                        : !patient.financialClearance
                        ? theme === 'dark'
                          ? 'bg-slate-900/90 border-slate-800 hover:border-rose-700/80'
                          : 'bg-white border-slate-200 hover:border-rose-300 shadow-2xs'
                        : theme === 'dark'
                        ? 'bg-slate-900/90 border-slate-800 hover:border-slate-700'
                        : 'bg-white border-slate-200 hover:border-slate-300 shadow-2xs'
                    }`}
                  >
                    <div>
                      {/* Top Row: Avatar + Name + Status Badge */}
                      <div className="flex items-start justify-between gap-2.5 mb-3">
                        <div className="flex items-center gap-3 min-w-0">
                          <div className={`w-10 h-10 rounded-xl flex items-center justify-center font-black text-sm shrink-0 border ${
                            isReady
                              ? 'bg-emerald-100 text-emerald-800 border-emerald-300 dark:bg-emerald-950/80 dark:text-emerald-300 dark:border-emerald-800'
                              : !patient.financialClearance
                              ? 'bg-rose-100 text-rose-800 border-rose-300 dark:bg-rose-950/80 dark:text-rose-300 dark:border-rose-800'
                              : 'bg-blue-100 text-blue-800 border-blue-300 dark:bg-blue-950/80 dark:text-blue-300 dark:border-blue-800'
                          }`}>
                            {patientInitial}
                          </div>
                          <div className="min-w-0">
                            <h3 className={`text-sm sm:text-base font-black truncate leading-tight ${
                              theme === 'dark' ? 'text-white' : 'text-slate-900'
                            }`} title={patientName}>
                              {patientName}
                            </h3>
                            <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-500 mt-0.5">
                              <span className="font-mono text-slate-700 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 rounded border border-slate-200 dark:border-slate-700">
                                {displayId}
                              </span>
                              <span>•</span>
                              <span className="text-blue-600 dark:text-blue-400 font-bold truncate">{department}</span>
                            </div>
                          </div>
                        </div>

                        {/* Status Badge */}
                        {isReady ? (
                          <span className="bg-emerald-100 text-emerald-800 dark:bg-emerald-950/80 dark:text-emerald-300 border border-emerald-300/80 px-2.5 py-1 rounded-xl text-[10px] font-black uppercase tracking-wider flex items-center gap-1.5 shrink-0 shadow-2xs">
                            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse"></span>
                            Prêt
                          </span>
                        ) : !patient.financialClearance ? (
                          <span className="bg-rose-100 text-rose-800 dark:bg-rose-950/80 dark:text-rose-300 border border-rose-300/80 px-2.5 py-1 rounded-xl text-[10px] font-black uppercase tracking-wider flex items-center gap-1 shrink-0">
                            <CreditCard size={11} className="text-rose-600" /> Caisse
                          </span>
                        ) : (
                          <span className="bg-amber-100 text-amber-800 dark:bg-amber-950/80 dark:text-amber-300 border border-amber-300/80 px-2.5 py-1 rounded-xl text-[10px] font-black uppercase tracking-wider flex items-center gap-1 shrink-0">
                            <Clock size={11} className="text-amber-600" /> Incomplet
                          </span>
                        )}
                      </div>

                      {/* Doctor & Date Row */}
                      <div className="flex flex-wrap items-center justify-between gap-1 text-[11px] text-slate-500 dark:text-slate-400 pb-2.5 mb-2.5 border-b border-slate-100 dark:border-slate-800">
                        <div className="flex items-center gap-1">
                          <Clock size={12} className="text-slate-400 shrink-0" />
                          <span className="font-medium">{timeStr}</span>
                        </div>
                        {doctorName && (
                          <div className="flex items-center gap-1 font-semibold text-slate-600 dark:text-slate-300 truncate max-w-[180px]">
                            <Stethoscope size={12} className="text-blue-500 shrink-0" />
                            <span className="truncate">{doctorName}</span>
                          </div>
                        )}
                      </div>

                      {/* 4-Column Clearance Strip */}
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mb-3">
                        {/* Caisse / Finance */}
                        <div className={`p-2 rounded-xl border text-center transition-all ${
                          patient.financialClearance 
                            ? 'bg-emerald-50/80 border-emerald-200 text-emerald-800 dark:bg-emerald-950/40 dark:border-emerald-800/60 dark:text-emerald-300' 
                            : 'bg-rose-50/80 border-rose-200 text-rose-800 dark:bg-rose-950/40 dark:border-rose-800/60 dark:text-rose-300'
                        }`}>
                          <div className="flex items-center justify-center gap-1 mb-0.5">
                            {patient.financialClearance ? <CheckCircle2 size={12} /> : <CreditCard size={12} />}
                            <span className="text-[9.5px] font-black uppercase tracking-wider">Caisse</span>
                          </div>
                          <p className="text-[10.5px] font-extrabold truncate">
                            {patient.financialClearance ? "0 F (Soldé)" : `${(patient.totalUnpaidAmount || 0).toLocaleString()} F`}
                          </p>
                        </div>

                        {/* Labo */}
                        <div className={`p-2 rounded-xl border text-center transition-all ${
                          patient.laboClear !== false
                            ? 'bg-emerald-50/80 border-emerald-200 text-emerald-800 dark:bg-emerald-950/40 dark:border-emerald-800/60 dark:text-emerald-300' 
                            : 'bg-rose-50/80 border-rose-200 text-rose-800 dark:bg-rose-950/40 dark:border-rose-800/60 dark:text-rose-300'
                        }`}>
                          <div className="flex items-center justify-center gap-1 mb-0.5">
                            {patient.laboClear !== false ? <CheckCircle2 size={12} /> : <Clock size={12} />}
                            <span className="text-[9.5px] font-black uppercase tracking-wider">Labo</span>
                          </div>
                          <p className="text-[10.5px] font-extrabold truncate">
                            {patient.laboClear !== false ? "Publié" : `${patient.pendingLabCount || 1} attente`}
                          </p>
                        </div>

                        {/* Pharmacie */}
                        <div className={`p-2 rounded-xl border text-center transition-all ${
                          patient.pharmaClear !== false
                            ? 'bg-emerald-50/80 border-emerald-200 text-emerald-800 dark:bg-emerald-950/40 dark:border-emerald-800/60 dark:text-emerald-300' 
                            : 'bg-rose-50/80 border-rose-200 text-rose-800 dark:bg-rose-950/40 dark:border-rose-800/60 dark:text-rose-300'
                        }`}>
                          <div className="flex items-center justify-center gap-1 mb-0.5">
                            {patient.pharmaClear !== false ? <CheckCircle2 size={12} /> : <Clock size={12} />}
                            <span className="text-[9.5px] font-black uppercase tracking-wider">Pharmacie</span>
                          </div>
                          <p className="text-[10.5px] font-extrabold truncate">
                            {patient.pharmaClear !== false ? "Délivré" : `${patient.pendingPharmaCount || 1} non retiré`}
                          </p>
                        </div>

                        {/* Médical */}
                        <div className={`p-2 rounded-xl border text-center transition-all ${
                          patient.medicalClearance 
                            ? 'bg-emerald-50/80 border-emerald-200 text-emerald-800 dark:bg-emerald-950/40 dark:border-emerald-800/60 dark:text-emerald-300' 
                            : 'bg-amber-50/70 border-amber-200 text-amber-800 dark:bg-amber-950/40 dark:border-amber-800/60 dark:text-amber-300'
                        }`}>
                          <div className="flex items-center justify-center gap-1 mb-0.5">
                            {patient.medicalClearance ? <CheckCircle2 size={12} /> : <Clock size={12} />}
                            <span className="text-[9.5px] font-black uppercase tracking-wider">Avis Méd.</span>
                          </div>
                          <p className="text-[10.5px] font-extrabold truncate">
                            {patient.medicalClearance ? "Accordé" : "En attente"}
                          </p>
                        </div>
                      </div>

                      {/* Financial Caution Notice if Unpaid */}
                      {!patient.financialClearance && (
                        <div className="mb-3 p-2.5 bg-rose-50/80 border border-rose-200/90 dark:bg-rose-950/30 dark:border-rose-900 rounded-xl space-y-1.5 text-rose-700 dark:text-rose-300 text-[10.5px] leading-tight">
                          <div className="flex items-center justify-between gap-1.5 font-black">
                            <span className="flex items-center gap-1.5">
                              <AlertCircle size={13} className="text-rose-500 shrink-0" />
                              <span>BLOQUÉ : Impayés Caisse</span>
                            </span>
                            {(patient.totalUnpaidAmount || 0) > 0 && (
                              <span className="font-mono text-rose-800 dark:text-rose-200">
                                {(patient.totalUnpaidAmount || 0).toLocaleString()} FCFA
                              </span>
                            )}
                          </div>
                          {patient.unpaidItems && patient.unpaidItems.length > 0 ? (
                            <div className="space-y-1">
                              <button
                                type="button"
                                onClick={() =>
                                  setExpandedSortieBreakdowns(prev => ({
                                    ...prev,
                                    [patient.id]: !prev[patient.id],
                                  }))
                                }
                                className="text-[10px] font-black text-rose-800 dark:text-rose-200 underline cursor-pointer"
                              >
                                {expandedSortieBreakdowns[patient.id]
                                  ? `Masquer le détail (${patient.unpaidItems.length} lignes)`
                                  : `Voir le détail (${patient.unpaidItems.length} ligne${patient.unpaidItems.length > 1 ? 's' : ''})`}
                              </button>
                              {expandedSortieBreakdowns[patient.id] && (
                                <ul className="space-y-0.5 pl-4 list-disc text-[10px] font-semibold">
                                  {patient.unpaidItems.map((item: any, idx: number) => (
                                    <li key={item.id || idx} className="flex justify-between gap-2">
                                      <span className="truncate">{item.module} : {item.label}</span>
                                      <span className="font-mono shrink-0">{(item.amount || 0).toLocaleString()} F</span>
                                    </li>
                                  ))}
                                </ul>
                              )}
                            </div>
                          ) : (
                            <p className="font-medium">Paiement en attente à la Caisse avant autorisation finale.</p>
                          )}
                        </div>
                      )}

                      {/* Error notice if validation failed */}
                      {dischargeError && dischargeError.patientId === patient.id && (
                        <div className="mb-3 p-2.5 bg-rose-50 border border-rose-200 rounded-xl flex items-start gap-2 animate-in fade-in">
                          <ShieldAlert className="text-rose-600 shrink-0 mt-0.5" size={14} />
                          <p className="text-[11px] font-semibold text-rose-700 leading-snug">{dischargeError.message}</p>
                        </div>
                      )}
                    </div>
                    
                    {/* Bottom Action Strip */}
                    <div className="pt-3 border-t border-slate-100 dark:border-slate-800/80 flex items-center gap-2">
                      <button 
                        onClick={() => handleDischarge(patient.id)}
                        disabled={!patient.financialClearance || isProcessing || !permissions.canWrite}
                        data-guide-title={pIdx === 0 ? "Valider la Sortie Administrative" : undefined}
                        data-guide-desc={pIdx === 0 ? "Clôture officiellement le cycle de visite du patient. Déverrouillé uniquement lorsque le solde Caisse est à jour." : undefined}
                        title={!patient.financialClearance ? "Sortie bloquée : solde Caisse non nul" : !permissions.canWrite ? "Action verrouillée en lecture seule" : undefined}
                        className={`flex-1 py-2.5 px-3 rounded-xl font-black text-xs uppercase tracking-wider transition-all flex items-center justify-center gap-1.5 cursor-pointer shadow-xs ${
                          isReady && permissions.canWrite
                            ? 'bg-emerald-600 hover:bg-emerald-500 text-white shadow-emerald-600/20 active:scale-[0.98]'
                            : 'bg-slate-900 hover:bg-slate-800 text-white dark:bg-slate-800 dark:hover:bg-slate-700'
                        } disabled:opacity-50 disabled:cursor-not-allowed`}
                      >
                        {isProcessing ? (
                          <><Loader2 size={14} className="animate-spin" /> Traitement...</>
                        ) : !permissions.canWrite ? (
                          <><Lock size={14} /> Lecture Seule</>
                        ) : (
                          <><CheckCircle size={14} /> Valider Sortie</>
                        )}
                      </button>

                      <button 
                        disabled={!isReady || isProcessing}
                        onClick={() => handleGeneratePDF('autorisation_sortie', patient)}
                        data-guide-title={pIdx === 0 ? "Imprimer Autorisation de Sortie (PDF)" : undefined}
                        data-guide-desc={pIdx === 0 ? "Génère le bon officiel d'autorisation de sortie / quittance administrative à remettre au patient." : undefined}
                        className={`w-10 h-10 rounded-xl flex items-center justify-center transition-all shrink-0 ${
                          isReady && !isProcessing
                            ? "bg-white border border-slate-200 text-slate-700 hover:text-blue-600 hover:border-blue-300 dark:bg-slate-800 dark:border-slate-700 dark:text-slate-200 dark:hover:text-blue-400 cursor-pointer shadow-2xs"
                            : "bg-slate-100 border border-slate-200 text-slate-300 dark:bg-slate-800/40 dark:border-slate-800 dark:text-slate-600 cursor-not-allowed"
                        }`}
                        title="Imprimer le Bon d'Autorisation de Sortie"
                      >
                        <Printer size={16} />
                      </button>

                      <button
                        onClick={() => {
                          const matchedPatient = patients.find(p => p.id === patient.patientId || p.id === patient.id) || {
                            id: patient.patientId || patient.id,
                            lastName: patient.name || patient.patientName || 'Patient',
                            firstName: ''
                          } as Patient;
                          setSelectedPatientForHistory(matchedPatient);
                          setActiveTab('historique');
                        }}
                        data-guide-title={pIdx === 0 ? "Consulter l'Historique Patient" : undefined}
                        data-guide-desc={pIdx === 0 ? "Ouvre directement la chronologie complète des visites, actes et factures de ce patient dans les Archives." : undefined}
                        className={`w-10 h-10 rounded-xl flex items-center justify-center transition-all shrink-0 border cursor-pointer ${
                          theme === 'dark'
                            ? 'bg-slate-800 border-slate-700 text-slate-400 hover:text-blue-400 hover:border-slate-600'
                            : 'bg-white border-slate-200 text-slate-500 hover:text-blue-600 hover:border-blue-300 shadow-2xs'
                        }`}
                        title="Consulter l'historique complet de ce patient"
                      >
                        <History size={15} />
                      </button>
                    </div>
                  </div>
                );
              })}

              {/* Empty state: No patients at all */}
              {patientsToDischarge.length === 0 && (
                <div className="col-span-full py-16 text-center bg-slate-50/50 dark:bg-slate-900/40 rounded-3xl border border-dashed border-slate-200 dark:border-slate-800 flex flex-col items-center justify-center">
                  <div className="w-14 h-14 bg-white dark:bg-slate-800 rounded-2xl flex items-center justify-center mb-3 shadow-xs border border-slate-100 dark:border-slate-700">
                    <LogOut size={24} className="text-slate-400 dark:text-slate-500" />
                  </div>
                  <h3 className={`text-base font-black mb-1 ${theme === 'dark' ? 'text-white' : 'text-slate-900'}`}>
                    Aucun patient en attente de sortie
                  </h3>
                  <p className="text-xs text-slate-500 font-medium max-w-sm">
                    Les patients libérés par les médecins ou sortis d'hospitalisation apparaîtront automatiquement ici pour validation administrative.
                  </p>
                </div>
              )}

              {/* Empty state: Filters returned 0 results */}
              {patientsToDischarge.length > 0 && filteredAndSortedPatientsToDischarge.length === 0 && (
                <div className="col-span-full py-14 text-center bg-slate-50/50 dark:bg-slate-900/40 rounded-3xl border border-dashed border-slate-200 dark:border-slate-800 flex flex-col items-center justify-center">
                  <div className="w-12 h-12 bg-white dark:bg-slate-800 rounded-2xl flex items-center justify-center mb-2 shadow-xs border border-slate-100 dark:border-slate-700">
                    <Search size={20} className="text-slate-400" />
                  </div>
                  <h3 className={`text-sm font-black mb-1 ${theme === 'dark' ? 'text-white' : 'text-slate-900'}`}>
                    Aucun patient ne correspond aux filtres
                  </h3>
                  <p className="text-xs text-slate-500 font-medium mb-3">
                    Modifiez vos critères de recherche ou réinitialisez les filtres.
                  </p>
                  <button
                    onClick={() => {
                      setSortieSearchTerm('');
                      setSortieStatusFilter('ALL');
                      setSortieDepartmentFilter('ALL');
                    }}
                    className="px-4 py-2 bg-blue-600 hover:bg-blue-500 text-white rounded-xl text-xs font-black transition-all cursor-pointer shadow-xs"
                  >
                    Réinitialiser les filtres
                  </button>
                </div>
              )}
            </div>
            )}
          </div>
        </div>
      )}

      {!showRdvQueue && activeTab === 'registre' && (
        <PatientRegistryView
          patients={patients}
          activePartners={activePartners}
          partnerRules={partnerRules}
          activeTenantId={activeTenantId}
          user={user}
          establishment={establishment}
          canWrite={permissions.canWrite}
          theme={theme}
          onStartAdmissionForPatient={permissions.canWrite ? (p) => {
            handleSelectPatient(p);
            setActiveTab('triage');
          } : undefined}
          onPatientUpdated={(updated) => {
            setPatients((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
          }}
        />
      )}

      {!showRdvQueue && (activeTab === 'historique' || activeTab === 'demandes') && (
        <HistoriquePatient 
          user={user}
          establishment={establishment}
          selectedPatient={selectedPatientForHistory}
          onSelectPatientForAdmission={permissions.canWrite ? (p) => {
            handleSelectPatient(p);
            setActiveTab('triage');
          } : undefined}
          theme={theme}
        />
      )}

      {activeTab === 'profil' && (
        <div className="animate-in fade-in slide-in-from-bottom-4 duration-500 max-w-6xl mx-auto p-2 sm:p-4">
           <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
             {/* Left Column: User Card & Digital Badge */}
             <div className="lg:col-span-5 space-y-6">
                <div
                  data-guide-title="Fiche Agent d'Accueil"
                  data-guide-desc="Affiche votre identité, vos rôles actifs, le nombre d'actes enregistrés aujourd'hui et l'état de votre session."
                  className={`p-6 sm:p-8 rounded-3xl border shadow-xs text-center relative overflow-hidden group ${
                  theme === 'dark' ? 'bg-[#111827] border-slate-800' : 'bg-white border-slate-200'
                }`}>
                   <div className="absolute top-0 left-0 w-full h-20 bg-gradient-to-r from-blue-600 via-indigo-600 to-blue-700"></div>
                   <div className="relative z-10 mt-3">
                      <div className="mx-auto mb-4 flex justify-center">
                        <Avatar 
                          user={user || agentProfile} 
                          size={104} 
                          className="border-4 border-white bg-slate-100 shadow-xl" 
                          alt={user?.name || agentProfile.name}
                        />
                      </div>
                      <h2 className={`text-xl sm:text-2xl font-black tracking-tight ${theme === 'dark' ? 'text-white' : 'text-slate-900'}`}>
                        {user?.name || agentProfile.name}
                      </h2>
                      
                      {/* Real User Roles Badges */}
                      <div className="flex flex-wrap items-center justify-center gap-1.5 mt-2.5">
                        {userRoleLabels.map((rl, idx) => (
                          <span key={idx} className="text-[11px] font-black uppercase px-2.5 py-0.5 rounded-lg bg-blue-500/10 text-blue-600 dark:text-blue-400 border border-blue-500/20">
                            {rl}
                          </span>
                        ))}
                      </div>

                      <p className="text-xs font-semibold text-slate-500 dark:text-slate-400 mt-2">
                        {establishment?.name || 'Établissement Hospitalier'}
                      </p>
                      
                      <div className="mt-6 grid grid-cols-2 gap-3">
                         <div className={`p-3 rounded-2xl border ${theme === 'dark' ? 'bg-slate-900/60 border-slate-800' : 'bg-slate-50 border-slate-100'}`}>
                            <p className="text-[10px] font-bold text-slate-400 uppercase">Actes du jour</p>
                            <p className={`text-lg font-black mt-0.5 ${theme === 'dark' ? 'text-white' : 'text-slate-900'}`}>{todaysRequests.length}</p>
                         </div>
                         <div className={`p-3 rounded-2xl border ${theme === 'dark' ? 'bg-emerald-950/20 border-emerald-800/40' : 'bg-emerald-50 border-emerald-100'}`}>
                            <p className="text-[10px] font-bold text-emerald-600 dark:text-emerald-400 uppercase">Statut Session</p>
                            <div className="flex items-center justify-center gap-1.5 mt-1">
                              <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse"></span>
                              <span className="text-xs font-black text-emerald-600 dark:text-emerald-400">En Ligne</span>
                            </div>
                         </div>
                      </div>

                      <button 
                        type="button"
                        onClick={() => window.dispatchEvent(new CustomEvent('open-user-profile'))}
                        data-guide-title="Modifier Mon Profil & Sécurité"
                        data-guide-desc="Ouvre les paramètres personnels pour mettre à jour votre photo, vos coordonnées ou votre mot de passe."
                        className="mt-6 w-full py-3 bg-blue-600 hover:bg-blue-700 text-white rounded-2xl font-bold text-xs flex items-center justify-center gap-2 shadow-sm transition-all cursor-pointer"
                      >
                        <Edit3 size={15} />
                        <span>Modifier Mon Profil & Sécurité</span>
                      </button>
                   </div>
                </div>

                {/* Digital Badge Card */}
                <div
                  data-guide-title="Badge Numérique Professionnel"
                  data-guide-desc="Votre identifiant, matricule hospitalier #SH, profession et coordonnées vérifiées."
                  className="bg-slate-900 p-6 sm:p-7 rounded-3xl text-white shadow-xl border border-slate-800"
                >
                   <div className="flex items-center justify-between mb-5">
                     <h3 className="text-base font-black flex items-center gap-2 text-white">
                       <Award className="text-blue-400" size={18} /> Mon Badge Numérique
                     </h3>
                     <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-blue-500/20 text-blue-300 border border-blue-400/30">
                       Vérifié
                     </span>
                   </div>
                   
                   <div className="space-y-3.5 text-xs divide-y divide-slate-800">
                      <div className="flex justify-between items-center pt-2">
                         <span className="text-slate-400 font-medium">Identifiant</span>
                         <span className="font-bold font-mono text-white">{user?.username || user?.id?.slice(0, 8) || 'N/A'}</span>
                      </div>
                      <div className="flex justify-between items-center pt-2">
                         <span className="text-slate-400 font-medium">Matricule ID</span>
                         <span className="font-black font-mono text-blue-400 tracking-wider">
                           #SH-{user?.id ? user.id.slice(-6).toUpperCase() : (user?.username || 'AGENT').toUpperCase()}
                         </span>
                      </div>
                      <div className="flex justify-between items-center pt-2">
                         <span className="text-slate-400 font-medium">Profession</span>
                         <span className="font-bold text-slate-200">{user?.profession || agentProfile.profession}</span>
                      </div>
                      <div className="flex justify-between items-center pt-2">
                         <span className="text-slate-400 font-medium">Email</span>
                         <span className="font-semibold text-slate-300 truncate max-w-[180px]">{user?.email || 'Non renseigné'}</span>
                      </div>
                      <div className="flex justify-between items-center pt-2">
                         <span className="text-slate-400 font-medium">Téléphone</span>
                         <span className="font-semibold text-slate-300">{user?.phone || 'Non renseigné'}</span>
                      </div>
                   </div>

                   <button 
                     type="button"
                     onClick={() => window.dispatchEvent(new CustomEvent('open-user-profile'))}
                     className="w-full mt-6 py-2.5 bg-white/10 hover:bg-white/20 rounded-xl font-bold text-xs uppercase tracking-wider transition-all flex items-center justify-center gap-2 cursor-pointer"
                   >
                     <Key size={14} />
                     <span>Changer Mot de passe</span>
                   </button>
                </div>
             </div>

             {/* Right Column: Planning, Activity & Live RBAC Modules */}
             <div className="lg:col-span-7 space-y-6">
                <div
                  data-guide-title="Planning & Activité du Poste"
                  data-guide-desc="Horaire de garde prévu et compteur en direct des patients accueillis sur votre poste aujourd'hui."
                  className={`p-6 sm:p-8 rounded-3xl border shadow-xs ${
                  theme === 'dark' ? 'bg-[#111827] border-slate-800' : 'bg-white border-slate-200'
                }`}>
                   <div className="flex items-center justify-between mb-6 pb-4 border-b border-slate-100 dark:border-slate-800">
                      <div>
                        <h3 className={`text-lg font-black flex items-center gap-2 ${theme === 'dark' ? 'text-white' : 'text-slate-900'}`}>
                          <Clock size={20} className="text-blue-600" /> Planning & Activité du Poste
                        </h3>
                        <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">Informations de poste synchronisées en temps réel</p>
                      </div>
                      <span className="text-xs font-mono font-bold text-blue-600 bg-blue-50 dark:bg-blue-900/30 px-2.5 py-1 rounded-lg">
                        {new Date().toLocaleDateString('fr-FR', { weekday: 'short', day: '2-digit', month: 'short' })}
                      </span>
                   </div>
                   
                   <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mb-6">
                      <div className="p-4 bg-blue-50 dark:bg-blue-950/30 rounded-2xl border border-blue-100 dark:border-blue-900/40 relative overflow-hidden">
                        <p className="text-[10px] font-black text-blue-600 dark:text-blue-400 uppercase tracking-wider mb-1">Horaire Prévu</p>
                        <h4 className="text-base font-black text-blue-950 dark:text-blue-100">{agentProfile.schedule}</h4>
                        <div className="text-xs text-blue-600 dark:text-blue-400 mt-2 font-semibold flex items-center gap-1.5">
                          <CheckCircle size={13} /> Session hospitalière active
                        </div>
                      </div>
                      <div className={`p-4 rounded-2xl border ${theme === 'dark' ? 'bg-slate-900 border-slate-800' : 'bg-slate-50 border-slate-200/70'}`}>
                        <p className="text-[10px] font-black text-slate-400 uppercase tracking-wider mb-1">Activité Récente</p>
                        <p className={`text-base font-black ${theme === 'dark' ? 'text-white' : 'text-slate-900'}`}>{todaysRequests.length} patient(s) accueilli(s)</p>
                        <p className="text-xs text-slate-500 mt-1">Dernière mise à jour automatique en continu</p>
                      </div>
                   </div>

                   {/* Live RBAC Authorized Modules */}
                   <div
                     data-guide-title="Habilitations & Modules Autorisés (RBAC)"
                     data-guide-desc="Liste des modules hospitaliers auxquels votre rôle donne accès (point vert = accès actif)."
                     className="pt-2"
                   >
                      <div className="flex items-center justify-between mb-4">
                        <h4 className={`text-xs font-black uppercase tracking-wider flex items-center gap-2 ${theme === 'dark' ? 'text-slate-300' : 'text-slate-700'}`}>
                          <Shield size={15} className="text-blue-600" /> Habilitations & Modules Disponibles
                        </h4>
                        <span className="text-[11px] text-slate-400">Rôle : {user?.role || agentProfile.role}</span>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                         {userModulesList.map((mod, i) => (
                           <div 
                             key={mod.name || i} 
                             className={`flex items-center justify-between p-3.5 rounded-2xl border transition-all ${
                               mod.enabled
                                 ? theme === 'dark'
                                   ? 'bg-slate-900/60 border-slate-800 text-slate-200'
                                   : 'bg-slate-50 border-slate-200/70 text-slate-800'
                                 : theme === 'dark'
                                 ? 'bg-slate-900/20 border-slate-800/50 text-slate-500 opacity-60'
                                 : 'bg-slate-50/50 border-slate-200/50 text-slate-400 opacity-60'
                             }`}
                           >
                             <div className="min-w-0 pr-2">
                               <p className="text-xs font-bold truncate">{mod.name}</p>
                               <p className="text-[10px] font-medium opacity-75 truncate">{mod.detail}</p>
                             </div>
                             <div className="shrink-0 flex items-center gap-1.5">
                               <span className={`w-2 h-2 rounded-full ${
                                 mod.enabled 
                                   ? 'bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.5)]' 
                                   : 'bg-slate-300 dark:bg-slate-700'
                               }`} />
                               <span className={`text-[10px] font-extrabold uppercase ${
                                 mod.enabled ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-400'
                               }`}>
                                 {mod.enabled ? 'Actif' : 'Inactif'}
                               </span>
                             </div>
                           </div>
                         ))}
                      </div>
                   </div>

                   {/* Quick Link Notice */}
                   <div className="mt-6 p-4 rounded-2xl bg-blue-50/60 dark:bg-blue-950/20 border border-blue-200/60 dark:border-blue-900/40 flex items-center justify-between gap-3 text-xs">
                     <div className="flex items-center gap-2 text-blue-800 dark:text-blue-300">
                       <Info size={16} className="shrink-0 text-blue-600" />
                       <span>Toutes les modifications de profil sont synchronisées en continu avec l'en-tête et votre session active.</span>
                     </div>
                     <button
                       type="button"
                       onClick={() => window.dispatchEvent(new CustomEvent('open-user-profile'))}
                       className="text-xs font-bold text-blue-600 dark:text-blue-400 hover:underline shrink-0 cursor-pointer"
                     >
                       Gérer →
                     </button>
                   </div>
                </div>
             </div>
           </div>
        </div>
      )}

      {showLabExamForm && currentPatient && (
        <LabExamRequestForm
          patientId={currentPatient.id || 'unknown'}
          patientName={`${currentPatient.lastName} ${currentPatient.firstName}`}
          patientAge={calculateAge(currentPatient.birthDate || '')}
          patientBirthDate={currentPatient.birthDate || ''}
          patientSex={currentPatient.gender || 'M'}
          patientDossier={currentPatient.id || 'unknown'}
          isPregnant={Boolean((currentPatient as any).isPregnant || (currentPatient as any).enceinte)}
          prescriberId={user?.id || 'unknown'}
          prescriberName={user?.name || 'Réceptionniste'}
          requestingService="Accueil"
          onClose={() => setShowLabExamForm(false)}
          onSave={async (request) => {
            if (!permissions.canWrite) {
              alert("Action non autorisée en mode lecture seule.");
              return;
            }
            const isAllExempt = (request.exams || []).length > 0 && Number(request.totalAmount || 0) === 0;
            const newRequest: LabExamRequest = {
              ...request,
              id: `REQ-${Date.now()}`,
              date: new Date().toISOString(),
              status: 'en attente',
              billingStatus: isAllExempt ? 'exonéré' : 'pending',
              isExonerated: isAllExempt,
            };
            
            // Save to localStorage
            const savedRequests = localStorage.getItem('hospital_lab_requests');
            const parsedRequests = savedRequests ? JSON.parse(savedRequests) : [];
            localStorage.setItem('hospital_lab_requests', JSON.stringify([...parsedRequests, newRequest]));
            
            // 1. Save to Firebase Firestore custom collection `laboratory_requests` and standard `lab_requests`
            try {
              const notifDocRef = doc(collection(db, 'notifications'));
              const stampedReq = sanitizeData(stampTenantData(newRequest, user, establishment));

              const p1 = setDoc(doc(db, 'laboratory_requests', newRequest.id), sanitizeData(stampTenantData({
                ...newRequest,
                user: user?.name || 'Agent Accueil',
                createdAt: new Date().toISOString()
              }, user, establishment)));
              const p2 = setDoc(doc(db, 'lab_requests', newRequest.id), stampedReq);
              const p3 = setDoc(notifDocRef, sanitizeData(stampTenantData({
                id: notifDocRef.id,
                message: isAllExempt
                  ? `Examens labo EXONÉRÉS (0 FCFA) pour ${newRequest.patientName} — Prêt pour prélèvement`
                  : `Prescription d'analyses de laboratoire pour ${newRequest.patientName}`,
                module: 'Reception',
                targetModules: ['Lab'],
                createdAt: new Date().toISOString()
              }, user, establishment)));
              const p4 = logAudit(`Création bulletin d'examens`, { reqId: newRequest.id, exams: newRequest.exams, isExonerated: isAllExempt });

              await Promise.all([p1, p2, p3, p4]);

              // 3. Dispatch local notification as toast
              window.dispatchEvent(new CustomEvent('app-notification', { 
                detail: isAllExempt
                  ? `✓ Examens exonérés (0 FCFA) transmis directement au Laboratoire pour ${newRequest.patientName}`
                  : `Nouvelle prescription d'examens labo pour ${newRequest.patientName}` 
              }));

            } catch (error) {
              console.error('Error saving laboratory requirements to Firestore:', error);
            }
            
            // Generate PDF on save too so the user gets a physical bulletin!
            handleGeneratePDF('bulletin_examens', newRequest);

            setShowLabExamForm(false);
            if (!isAllExempt) {
              setStep('payment'); // Move to payment only if a payable balance remains
            }
          }}
        />
      )}

      </div>

      {/* Strict Anti-Doublon Resolution Modal */}
      {duplicateModalData?.matchedPatient && (
        <PatientDeduplicationModal
          isOpen={duplicateModalData.isDuplicate}
          candidatePatient={currentPatient}
          matchedPatient={duplicateModalData.matchedPatient}
          reason={duplicateModalData.reason}
          onClose={() => setDuplicateModalData(null)}
          onSelectExisting={(matched) => {
            handleSelectPatient(matched);
            setDuplicateModalData(null);
          }}
          theme={theme}
        />
      )}

      {/* Active Cycle Lock / Réorienter Modal (Synchronized with Tenant Services & Registered Sub-Services) */}
      {activeCycleLockModal && (() => {
        const selectedSrv = activeRerouteServices.find((s: any) => s.id === rerouteTargetService) || activeRerouteServices[0];
        const isSoinsTarget = Boolean(
          selectedSrv && (selectedSrv.id === 'SRV-INFIRMIER' || /soin|infirmier/i.test(selectedSrv.name || ''))
        );
        const matchingSubMotifs = activeMotifs.filter((m) => {
          if (!selectedSrv) return false;
          const srvNameLow = String(selectedSrv.name || '').toLowerCase();
          if (m.serviceId && m.serviceId === selectedSrv.id) return true;
          if (isSoinsTarget && m.category === 'SOINS') return true;
          if (/matern/i.test(srvNameLow) && m.category === 'MATERNITE') return true;
          if (/urgence/i.test(srvNameLow) && m.category === 'URGENCES') return true;
          if (/hospitalis/i.test(srvNameLow) && m.category === 'HOSPITALISATION') return true;
          if (/consult/i.test(srvNameLow) && m.category === 'CONSULTATIONS') return true;
          if (m.queueName && m.queueName.toLowerCase() === srvNameLow) return true;
          return false;
        });
        const filteredSubMotifs = rerouteSubSearch.trim()
          ? activeMotifs.filter((m) => {
              const q = rerouteSubSearch.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
              const hay = `${m.label || ''} ${m.codeInterne || ''} ${m.speciality || ''} ${m.queueName || ''} ${m.category || ''}`
                .toLowerCase()
                .normalize('NFD')
                .replace(/[\u0300-\u036f]/g, '');
              return hay.includes(q);
            })
          : matchingSubMotifs;
        const rerouteTotalFee = rerouteSubMotifsSelected.reduce((sum, m) => sum + (m.fee || 0), 0);
        const requiresRx = rerouteSubMotifsSelected.some((m) => Boolean(m.requiresPrescription));
        const hasValidPrescriber = !requiresRx || reroutePrescriberName.trim().length > 0 || reroutePrescriberLicense.trim().length > 0;
        const canSubmitReroute = Boolean(selectedSrv) && (matchingSubMotifs.length === 0 || rerouteSubMotifsSelected.length > 0) && hasValidPrescriber;

        return (
        <div className="fixed inset-0 z-[88] flex items-center justify-center p-4 bg-slate-900/65 backdrop-blur-sm animate-in fade-in duration-200">
          <div className="bg-white w-full max-w-lg rounded-3xl shadow-2xl border border-slate-200 overflow-hidden animate-in zoom-in-95 duration-200 max-h-[92vh] flex flex-col">
            <div className="p-5 bg-gradient-to-r from-amber-600 to-orange-600 text-white flex items-center gap-3 shrink-0">
              <div className="w-10 h-10 rounded-2xl bg-white/20 flex items-center justify-center shrink-0">
                <Lock size={20} />
              </div>
              <div className="min-w-0">
                <h3 className="text-base font-black tracking-tight">Réorienter — Cycle Patient Actif</h3>
                <p className="text-[11px] font-bold text-amber-100 truncate">
                  {activeCycleLockModal.patient.lastName} {activeCycleLockModal.patient.firstName} — Visite #{activeCycleLockModal.visit.visite_id.slice(-6).toUpperCase()}
                </p>
              </div>
            </div>
            <div className="p-5 space-y-4 overflow-y-auto custom-scrollbar flex-1">
              <p className="text-xs font-bold text-slate-700 leading-relaxed">
                ⚠️ Ce patient est déjà actif dans l&apos;hôpital. Sélectionnez un service actif et ses actes enregistrés pour le rediriger sur le même cycle :
              </p>

              {/* Existing destinations */}
              <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200 flex flex-wrap items-center gap-1.5 text-[10px]">
                <span className="font-black uppercase text-amber-700">Cycle ({activeCycleLockModal.visit.openedDate} {activeCycleLockModal.visit.openedTime}) :</span>
                {(activeCycleLockModal.visit.destinations || []).map((dest, idx) => (
                  <span key={idx} className="px-2 py-0.5 rounded-md bg-white border border-amber-200 font-bold text-amber-800">
                    {dest.motifLabel || dest.service}
                  </span>
                ))}
              </div>

              {/* Active Structure Services Dropdown (Zero hardcoded inactive services) */}
              <div>
                <label className="block text-[10px] font-black uppercase tracking-wider text-slate-500 mb-1.5">
                  Service actif de la structure ({activeRerouteServices.length})
                </label>
                <select
                  value={selectedSrv?.id || ''}
                  onChange={(e) => {
                    setRerouteTargetService(e.target.value);
                    setRerouteSubMotifsSelected([]);
                    setRerouteSubSearch('');
                    setReroutePrescriberName('');
                    setReroutePrescriberLicense('');
                  }}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 bg-slate-50 text-xs font-bold text-slate-800 outline-none focus:border-amber-500"
                >
                  {activeRerouteServices.map((srv: any) => (
                    <option key={srv.id} value={srv.id}>{srv.name}</option>
                  ))}
                </select>
              </div>

              {/* Registered Sub-Services / Acts Picker (Mirrors Admission, Multi-Select for Soins) */}
              {matchingSubMotifs.length > 0 && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <label className="text-[10px] font-black uppercase tracking-wider text-slate-500">
                      {isSoinsTarget ? 'Soins Infirmiers enregistrés (Multi-sélection)' : 'Actes / Sous-services enregistrés'}
                    </label>
                    {rerouteSubMotifsSelected.length > 0 && (
                      <span className="text-[11px] font-black font-mono text-indigo-700">
                        Total : {rerouteTotalFee.toLocaleString()} FCFA
                      </span>
                    )}
                  </div>

                  {rerouteSubMotifsSelected.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 p-2 rounded-xl bg-indigo-50/70 border border-indigo-200">
                      {rerouteSubMotifsSelected.map((sm) => (
                        <span key={sm.id} className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white border border-indigo-200 text-[10px] font-bold text-slate-800">
                          {sm.label} ({(sm.fee || 0).toLocaleString()} F)
                          <button
                            type="button"
                            onClick={() => setRerouteSubMotifsSelected(prev => prev.filter(x => x.id !== sm.id))}
                            className="text-slate-400 hover:text-rose-600 cursor-pointer"
                          >
                            <X size={11} />
                          </button>
                        </span>
                      ))}
                    </div>
                  )}

                  <div className="relative">
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={14} />
                    <input
                      type="text"
                      value={rerouteSubSearch}
                      onChange={(e) => setRerouteSubSearch(e.target.value)}
                      placeholder="Recherche générale (tous services & actes)..."
                      className="w-full pl-9 pr-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold outline-none focus:border-amber-500 focus:bg-white"
                    />
                  </div>

                  <div className="rounded-xl border border-slate-200 divide-y divide-slate-100 max-h-44 overflow-y-auto custom-scrollbar">
                    {filteredSubMotifs.map((m) => {
                      const isChecked = rerouteSubMotifsSelected.some(x => x.id === m.id);
                      return (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => {
                            if (m.serviceId && selectedSrv && m.serviceId !== selectedSrv.id) {
                              const matchingSrv = activeRerouteServices.find((s: any) => s.id === m.serviceId);
                              if (matchingSrv) {
                                setRerouteTargetService(matchingSrv.id);
                              }
                            }
                            if (isSoinsTarget || m.category === 'SOINS') {
                              setRerouteSubMotifsSelected(prev =>
                                isChecked ? prev.filter(x => x.id !== m.id) : [...prev, m]
                              );
                            } else {
                              setRerouteSubMotifsSelected(isChecked ? [] : [m]);
                            }
                          }}
                          className={`w-full px-3 py-2 flex items-center justify-between gap-2 text-left text-xs transition-colors cursor-pointer ${
                            isChecked ? 'bg-amber-50 font-black text-slate-900' : 'hover:bg-slate-50 font-semibold text-slate-700'
                          }`}
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <input
                              type={isSoinsTarget ? 'checkbox' : 'radio'}
                              readOnly
                              checked={isChecked}
                              className="w-3.5 h-3.5 text-amber-600 pointer-events-none shrink-0"
                            />
                            <span className="truncate">{m.label}</span>
                            {m.requiresPrescription && (
                              <span className="px-1.5 py-0.5 rounded bg-rose-50 text-rose-700 border border-rose-200 text-[9px] font-black uppercase shrink-0">
                                Ordonnance
                              </span>
                            )}
                          </div>
                          <span className="font-mono text-[11px] font-black text-slate-700 shrink-0">
                            {(m.fee || 0).toLocaleString()} F
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Soumis à ordonnance Guard */}
              {requiresRx && (
                <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl space-y-2">
                  <p className="text-[10px] font-black text-rose-800 uppercase tracking-wider flex items-center gap-1.5">
                    <ShieldAlert size={13} className="text-rose-600" />
                    Soumis à ordonnance — Prescripteur requis
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <input
                      type="text"
                      value={reroutePrescriberName}
                      onChange={(e) => setReroutePrescriberName(e.target.value)}
                      placeholder="Nom du Prescripteur *"
                      className="w-full px-3 py-2 bg-white border border-rose-200 rounded-lg text-xs font-bold outline-none focus:border-rose-500"
                    />
                    <input
                      type="text"
                      value={reroutePrescriberLicense}
                      onChange={(e) => setReroutePrescriberLicense(e.target.value)}
                      placeholder="OU Numéro d'Ordre *"
                      className="w-full px-3 py-2 bg-white border border-rose-200 rounded-lg text-xs font-bold outline-none focus:border-rose-500"
                    />
                  </div>
                </div>
              )}

              <div className="flex flex-col sm:flex-row gap-2 pt-2">
                <button
                  disabled={isReroutingDirect || !canSubmitReroute}
                  onClick={async () => {
                    if (!activeCycleLockModal || !selectedSrv) return;
                    const targetVisit = activeCycleLockModal.visit;
                    const pt = activeCycleLockModal.patient;
                    const targetStage = mapServiceNameToStage(selectedSrv.name);

                    // Check if patient is currently registered in another active clinical service
                    if (!(activeCycleLockModal as any).transferConfirmed) {
                      setIsReroutingDirect(true);
                      const detected = await detectPatientActiveLocation({
                        tenantId: activeTenantId,
                        patientIds: [pt.id, pt.patientId, (pt as any).dmeId],
                        visiteId: targetVisit.visite_id,
                      });
                      setIsReroutingDirect(false);
                      if (detected && detected.stage !== 'ACCUEIL' && detected.stage !== 'SORTI') {
                        setActiveCycleLockModal({
                          ...activeCycleLockModal,
                          pendingTransferDetected: detected,
                          pendingTransferTargetLabel: selectedSrv.name,
                        } as any);
                        return;
                      }
                    }

                    setIsReroutingDirect(true);
                    try {
                      // Evict previous active location / close hospitalisation & lock stay fees if applicable
                      const pendingDetected = (activeCycleLockModal as any).pendingTransferDetected as DetectedActiveLocation | undefined;
                      await executeAtomicPatientTransfer({
                        tenantId: activeTenantId,
                        patientId: pt.patientId || pt.id,
                        patientIds: [pt.id, pt.patientId, (pt as any).dmeId],
                        patientName: `${pt.lastName || ''} ${pt.firstName || ''}`.trim() || 'Patient',
                        firstName: pt.firstName || '',
                        lastName: pt.lastName || '',
                        age: pt.age,
                        gender: pt.gender,
                        dmeId: (pt as any).dmeId || pt.id,
                        visiteId: targetVisit.visite_id,
                        targetStage,
                        targetServiceLabel: selectedSrv.name,
                        sourceModule: 'Accueil',
                        detectedLocation: pendingDetected,
                        user,
                        establishment,
                        createDestinationEntry: targetStage === 'URGENCES',
                      });

                      const now = new Date();
                      const nowIso = now.toISOString();
                      const chosenList = rerouteSubMotifsSelected.length > 0
                        ? rerouteSubMotifsSelected
                        : [{ id: selectedSrv.id, label: selectedSrv.name, fee: 0, serviceId: selectedSrv.id, queueName: selectedSrv.name, speciality: selectedSrv.name } as any];
                      const combinedLabel = chosenList.map((m: any) => m.label).join(' + ');
                      const queueDocRef = doc(collection(db, 'service_queues'));
                      const destMeta = {
                        service: selectedSrv.name,
                        serviceId: selectedSrv.id,
                        motif: 'REDIRECTION_ACCUEIL',
                        motifLabel: combinedLabel,
                        queueId: queueDocRef.id,
                        routedAt: nowIso,
                        routedBy: user?.name || user?.username || 'Agent Accueil',
                        isReroute: true,
                      };
                      await appendDestinationToVisitCycle({
                        visiteId: targetVisit.visite_id,
                        destination: destMeta,
                      });
                      if (targetStage !== 'URGENCES') {
                        await setDoc(queueDocRef, sanitizeData(stampTenantData({
                          id: queueDocRef.id,
                          patientId: pt.patientId || pt.id,
                          dmeId: (pt as any).dmeId || pt.id,
                          firstName: pt.firstName || '',
                          lastName: pt.lastName || '',
                          age: pt.age || 0,
                          gender: pt.gender || 'M',
                          visite_id: targetVisit.visite_id,
                          service: selectedSrv.name,
                          speciality: chosenList[0]?.speciality || selectedSrv.name,
                          queueName: chosenList[0]?.queueName || selectedSrv.name,
                          motif: combinedLabel,
                          motifLabel: combinedLabel,
                          acte_id: chosenList[0]?.actId || chosenList[0]?.id || '',
                          status: 'waiting',
                          time: now.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }),
                          date: now.toLocaleDateString('fr-FR'),
                          createdAt: nowIso,
                        }, user, establishment)));
                      }

                      // Generate Caisse payment_requests for paid sub-services under the existing visite_id
                      const paidItems = chosenList.filter((m: any) => Number(m.fee || 0) > 0);
                      let createdPrId = '';
                      if (paidItems.length > 0) {
                        const prRef = doc(collection(db, 'payment_requests'));
                        createdPrId = prRef.id;
                        const totalFee = paidItems.reduce((s: number, m: any) => s + Number(m.fee || 0), 0);
                        await setDoc(prRef, sanitizeData(stampTenantData({
                          id: prRef.id,
                          patientId: pt.patientId || pt.id,
                          patientDme: (pt as any).dmeId || pt.id,
                          patientName: `${pt.lastName || ''} ${pt.firstName || ''}`.trim(),
                          visite_id: targetVisit.visite_id,
                          requestingService: 'Accueil',
                          sourceModule: 'Reception',
                          type: isSoinsTarget ? 'SOIN' : /lab/i.test(selectedSrv.name) ? 'LABORATOIRE' : 'CONSULTATION',
                          items: paidItems.map((m: any, i: number) => ({
                            id: `REROUTE-${i}-${m.id}`,
                            name: m.label,
                            quantity: 1,
                            unitPrice: Number(m.fee || 0),
                            totalPrice: Number(m.fee || 0),
                            actId: m.actId || m.id,
                          })),
                          totalAmount: totalFee,
                          amountPaid: 0,
                          remainingAmount: totalFee,
                          status: 'PENDING',
                          createdAt: nowIso,
                        }, user, establishment)));
                      }

                      // If Soins Infirmiers, push each selected soin to nursing_acts tied to active visite_id
                      if (isSoinsTarget) {
                        await Promise.all(
                          chosenList.map((sm: any) => {
                            const actRef = doc(collection(db, 'nursing_acts'));
                            return setDoc(actRef, sanitizeData(stampTenantData({
                              id: actRef.id,
                              visite_id: targetVisit.visite_id,
                              patientId: pt.patientId || pt.id,
                              patientDme: (pt as any).dmeId || pt.id,
                              patientName: `${pt.lastName || ''} ${pt.firstName || ''}`.trim(),
                              careName: sm.label,
                              actName: sm.label,
                              name: sm.label,
                              actType: sm.label,
                              unitPrice: Number(sm.fee || 0),
                              source: 'ACCUEIL',
                              status: 'EN ATTENTE',
                              paymentStatus: paidItems.length > 0 ? 'AWAITING_PAYMENT' : 'EXONERE',
                              payment_status: paidItems.length > 0 ? 'EN_ATTENTE_CAISSE' : 'EXONERE',
                              paymentRequestId: createdPrId,
                              prescriberName: reroutePrescriberName.trim() || undefined,
                              prescriberLicense: reroutePrescriberLicense.trim() || undefined,
                              requiresPrescription: Boolean(sm.requiresPrescription),
                              createdAt: nowIso,
                            }, user, establishment)));
                          })
                        );
                      }

                      fetch(`/api/visites/${encodeURIComponent(targetVisit.visite_id)}`, {
                        method: 'PATCH',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ destination: destMeta }),
                      }).catch(() => {});
                      window.dispatchEvent(new CustomEvent('app-notification', {
                        detail: `✅ ${pt.lastName} ${pt.firstName} redirigé vers ${selectedSrv.name} (${combinedLabel}) sur le cycle actif.`
                      }));
                      setActiveCycleLockModal(null);
                      setRerouteVisitId(null);
                      setStep('search');
                    } catch (err) {
                      console.error('Direct reroute failed:', err);
                    } finally {
                      setIsReroutingDirect(false);
                    }
                  }}
                  className="flex-1 py-3 px-3 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-black text-xs uppercase tracking-wider shadow-lg shadow-amber-200 transition-all cursor-pointer flex items-center justify-center gap-1.5 disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {isReroutingDirect ? <Loader2 size={14} className="animate-spin" /> : <CheckCircle2 size={14} />}
                  <span>{!hasValidPrescriber ? 'Prescripteur Requis' : isReroutingDirect ? 'Envoi en cours...' : 'OK (Rediriger)'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setActiveCycleLockModal(null);
                    setRerouteVisitId(null);
                    setStep('search');
                  }}
                  className="py-3 px-4 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-black text-xs uppercase tracking-wider transition-all cursor-pointer"
                >
                  Annuler
                </button>
              </div>
            </div>
          </div>
        </div>
        );
      })()}

      {/* Smart Rendez-vous Intercept Modal */}
      {interceptedAppointment && (
        <div className="fixed inset-0 z-[85] flex items-center justify-center p-4 bg-slate-900/65 backdrop-blur-sm animate-in fade-in duration-200">
          <div className="bg-white w-full max-w-md rounded-3xl shadow-2xl border border-slate-200 overflow-hidden animate-in zoom-in-95 duration-200">
            <div className="p-6 bg-gradient-to-r from-indigo-600 to-blue-600 text-white flex items-center gap-3">
              <div className="w-11 h-11 rounded-2xl bg-white/20 flex items-center justify-center shrink-0">
                <Calendar size={22} />
              </div>
              <div>
                <h3 className="text-base font-black tracking-tight">Rendez-vous Détecté Aujourd'hui</h3>
                <p className="text-[11px] font-bold text-blue-100">
                  {interceptedAppointment.patient.lastName} {interceptedAppointment.patient.firstName}
                </p>
              </div>
            </div>
            <div className="p-6 space-y-4">
              <p className="text-sm font-bold text-slate-800 leading-relaxed">
                Ce patient a un rendez-vous prévu aujourd'hui pour{' '}
                <span className="text-indigo-700 font-black">
                  {interceptedAppointment.appointment.reason || interceptedAppointment.appointment.motif || 'Consultation'}
                </span>{' '}
                avec{' '}
                <span className="text-indigo-700 font-black">
                  {interceptedAppointment.appointment.doctor || 'le médecin référent'}
                </span>
                {interceptedAppointment.appointment.time ? ` à ${interceptedAppointment.appointment.time}` : ''}.
              </p>
              <div className="flex flex-col sm:flex-row gap-2.5 pt-2">
                <button
                  type="button"
                  disabled={checkingInRdvId === interceptedAppointment.appointment.id}
                  onClick={async () => {
                    const rdv = interceptedAppointment.appointment;
                    setInterceptedAppointment(null);
                    await handleCheckInAppointment(rdv);
                  }}
                  className="flex-1 py-3 px-4 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white rounded-2xl font-black text-xs uppercase tracking-wider shadow-md flex items-center justify-center gap-2 cursor-pointer"
                >
                  <CheckCircle2 size={16} />
                  <span>Confirmer le Rendez-vous</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setInterceptedAppointment(null);
                    setStep('triage');
                  }}
                  className="py-3 px-4 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-2xl font-black text-xs uppercase tracking-wider cursor-pointer"
                >
                  Autre Motif
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
      <TransferConfirmationModal
        isOpen={Boolean((activeCycleLockModal as any)?.pendingTransferDetected && !(activeCycleLockModal as any)?.transferConfirmed)}
        patientName={
          activeCycleLockModal
            ? `${activeCycleLockModal.patient.lastName || ''} ${activeCycleLockModal.patient.firstName || ''}`.trim()
            : 'Patient'
        }
        currentLocationLabel={(activeCycleLockModal as any)?.pendingTransferDetected?.fullLocationLabel || 'Service actuel'}
        targetServiceLabel={(activeCycleLockModal as any)?.pendingTransferTargetLabel || 'Nouveau service'}
        isHospitalized={Boolean((activeCycleLockModal as any)?.pendingTransferDetected?.isHospitalized)}
        isConfirming={isReroutingDirect}
        onCancel={() => {
          if (activeCycleLockModal && !isReroutingDirect) {
            setActiveCycleLockModal({
              ...activeCycleLockModal,
              pendingTransferDetected: undefined,
              pendingTransferTargetLabel: undefined,
            } as any);
          }
        }}
        onConfirm={() => {
          if (activeCycleLockModal) {
            setActiveCycleLockModal({
              ...activeCycleLockModal,
              transferConfirmed: true,
            } as any);
          }
        }}
      />
    </div>
  );
};

export default Reception;
