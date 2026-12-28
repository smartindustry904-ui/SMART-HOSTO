import React, { useState, useEffect, useRef } from 'react';
import { 
  X, Save, FileText, Activity, Stethoscope, 
  ClipboardList, History, Beaker, Pill, CheckCircle2, AlertCircle,
  ChevronRight, ChevronLeft, Printer, Download, Mic, Trash2, Check,
  Heart, Thermometer, Calendar, MapPin, Scissors, Baby, Search, Hospital,
  Lock, Unlock, ShieldCheck, AlertTriangle, Plus, Clock, UserCheck, Sparkles, RefreshCw, Send, Syringe,
  Eye, Loader2, Zap, MessageSquare
} from 'lucide-react';
import { User, PaymentRequest, ConsultationAddendum } from '../../types';
import { db, sanitizeData } from '../../src/firebase';
import { offlineDb } from '../../src/offline/offlineDb';
import { getActiveTenantId, belongsToTenant, stampTenantData } from '../../src/utils/tenant';
import {
  computePosologySuggestedQty,
  getDispensationUnitOptions,
  getProductBaseStock,
  getProductBaseUnitLabel,
  getProductDetailPrice,
  isConsommableProduct,
} from '../../src/utils/pharmacyPackagingEngine';
import { PaymentStatusBadge } from '../../src/components/PaymentStatusBadge';
import { resolvePaymentBadgeStatus } from '../../src/utils/visitCycle';
import { collection, doc, setDoc, writeBatch, getDocs, query, where, updateDoc, addDoc, onSnapshot, orderBy } from 'firebase/firestore';
import VoiceDictationButton from '../../components/VoiceDictationButton';
import { SmartAutocompleteInput, SmartAutocompleteTextarea } from '../../components/common/SmartAutocompleteField';
import { PrintableHeader } from '../../components/common/PrintableHeader';
import { WhatsAppDocumentModal } from '../../components/common/WhatsAppDocumentModal';
import { buildConsultationReportPdfDoc } from '../../src/utils/consultationReportPdf';
import { useSettings } from '../../hooks/useSettings';
import { useHospitalBranding, getPrintFontCss } from '../../src/utils/hospitalBranding';
import { printElementDirectly } from '../../src/utils/print';
import { resolvePatientPartnerAndPricing } from '../../src/utils/partenairesEngine';
import {
  normalizeProtocolLookupText,
  segmentProtocolElements,
} from '../../src/utils/protocolSegmentation';
import { 
  symptom_catalog, 
  system_review_catalog, 
  cim11_catalog, 
  protocol_catalog_links, 
  diagnostic_exam_links, 
  diagnostic_drug_links, 
  clinical_scores 
} from '../../constants/referentials';

const PREDEFINED_SYMPTOMS = [
  'Fièvre',
  'Douleur abdominale',
  'Céphalée',
  'Toux',
  'Dyspnée',
  'Vomissements',
  'Diarrhée',
  'Métrorragies',
  'Douleurs pelviennes',
  'Traumatisme',
  'Fatigue'
];

const getCharacteristicsConfig = (name: string) => {
  const n = (name || '').toLowerCase();
  if (n.includes('fièvre')) {
    return [
      { key: 'température', label: 'Température (°C)', type: 'number' },
      { key: 'type', label: 'Type', type: 'select', options: ['Continue', 'Intermittente', 'En plateau'] }
    ];
  } else if (n.includes('céphalée') || n.includes('cephalée')) {
    return [
      { key: 'localisation', label: 'Localisation', type: 'select', options: ['En casque', 'Hémicrânienne', 'Frontale', 'Occipitale'] },
      { key: 'type', label: 'Type', type: 'select', options: ['Pulsatile', 'Constrictive', 'Pesanteur'] },
      { key: 'intensité', label: 'Intensité (1-10)', type: 'number', min: 1, max: 10 }
    ];
  } else if (n.includes('douleur') || n.includes('traumatisme')) {
    return [
      { key: 'siège', label: 'Siège exact', type: 'text' },
      { key: 'type', label: 'Type', type: 'select', options: ['Brûlure', 'Colique', 'Crampe', 'Pesanteur', 'Coup de poignard'] },
      { key: 'intensité', label: 'Intensité (1-10)', type: 'number', min: 1, max: 10 },
      { key: 'irradiation', label: 'Irradiation', type: 'text' }
    ];
  } else if (n.includes('toux')) {
    return [
      { key: 'type', label: 'Type', type: 'select', options: ['Sèche', 'Grasse', 'Aboyante', 'Quinteuse'] },
      { key: 'horaire', label: 'Horaire', type: 'select', options: ['Prédominance nocturne', 'Matinale', 'Permanente'] }
    ];
  } else if (n.includes('vomiss') || n.includes('diarrhée') || n.includes('sang') || n.includes('métrorragie')) {
      return [
        { key: 'aspect', label: 'Aspect', type: 'text' },
        { key: 'fréquence', label: 'Fréquence par jour', type: 'number' }
      ]
  }
  return [
    { key: 'description', label: 'Description', type: 'text' },
    { key: 'intensité', label: 'Intensité (1-10)', type: 'number', min: 1, max: 10 }
  ];
};

interface ConsultationActiveProps {
  patient: any;
  user: User;
  onClose: () => void;
  onSave: (observation: any) => void;
  isSaving?: boolean;
  onCloturer?: (observation: any) => void;
  onSendPrescription?: (observation: any) => void;
  onSendExams?: (observation: any) => void;
  onHospitalize?: (data?: any) => void;
  isCurrentlyHospitalized?: boolean;
  paymentRequests: PaymentRequest[];
  setPaymentRequests: React.Dispatch<React.SetStateAction<PaymentRequest[]>>;
  simplifiedMode?: boolean;
  onChangeSimplifiedMode?: (next: boolean) => void;
}

type ConsultationMode = 'pediatrie' | 'gynecologie' | 'obstetrique' | 'medecine_generale' | 'chirurgie' | 'traumatologie';
type TabId = 'motif' | 'histoire' | 'antecedents' | 'systemes' | 'examen' | 'raisonnement' | 'examens' | 'prise_en_charge' | 'soins' | 'observation' | 'addenda';

export default function ConsultationActive({
  patient,
  user,
  onClose,
  onSave,
  isSaving,
  onCloturer,
  onSendPrescription,
  onSendExams,
  onHospitalize,
  isCurrentlyHospitalized,
  paymentRequests,
  setPaymentRequests,
  simplifiedMode = false,
  onChangeSimplifiedMode,
}: ConsultationActiveProps) {
  const { establishment } = useSettings();
  const activeTenantId = getActiveTenantId(user, establishment);
  const hospitalBranding = useHospitalBranding(establishment, activeTenantId);
  const [showReportPrintModal, setShowReportPrintModal] = useState(false);
  const [showReportWhatsAppModal, setShowReportWhatsAppModal] = useState(false);
  const [reportPrintFormat, setReportPrintFormat] = useState<'A4' | 'BOOKLET_A5'>('A4');

  const [mode, setMode] = useState<ConsultationMode | null>(() => {
    if (!patient) return null;

    // Inspect all fields Accueil / Visite / Queue can pass so a consultation already
    // configured in Accueil automatically bypasses the Configuration card.
    const mId = String(patient.motifId || patient.acte_id || patient.actId || '').toLowerCase();
    const combinedText = [
      patient.motif,
      patient.motifLabel,
      patient.motif_consultation,
      patient.speciality,
      patient.specialty,
      patient.consultationType,
      patient.queueName,
      patient.service,
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();

    // Exact slug mapping
    if (['medecine_generale', 'medecine_interne'].includes(mId)) return 'medecine_generale';
    if (['pediatrie', 'urgence_pediatrique'].includes(mId)) return 'pediatrie';
    if (['gynecologie', 'consultation_gynecologique'].includes(mId)) return 'gynecologie';
    if (['obstetrique', 'cpn_consultation', 'postnatale_consultation', 'travail_accouchement', 'consultation_obstetricale', 'cpn_maternite', 'postnatale_maternite', 'urgence_obstetricale'].includes(mId)) return 'obstetrique';
    if (mId === 'chirurgie') return 'chirurgie';
    if (['traumatologie', 'traumatisme'].includes(mId)) return 'traumatologie';

    // Text-based specialty matching across motifLabel, motif_consultation, speciality, queueName, service
    if (/p[ée]diatr|enfant|nourrisson/i.test(combinedText)) return 'pediatrie';
    if (/gyn[ée]co/i.test(combinedText)) return 'gynecologie';
    if (/obst[ée]tr|maternit|cpn|pr[ée]natal|grossesse|accouchement/i.test(combinedText)) return 'obstetrique';
    if (/chirurg/i.test(combinedText)) return 'chirurgie';
    if (/traumato|traumatisme|orthop/i.test(combinedText)) return 'traumatologie';
    if (/g[ée]n[ée]rale|interne|adulte|suivi/i.test(combinedText)) return 'medecine_generale';

    // If routed from Accueil (active visite_id, queueDocId, motifId, motifLabel, motif_consultation, acte_id, or service set),
    // skip the Configuration de la consultation card and open directly into Médecine Générale.
    const isRoutedFromAccueil = Boolean(
      patient.visite_id ||
      patient.queueDocId ||
      patient.motifId ||
      patient.motifLabel ||
      patient.motif_consultation ||
      patient.acte_id ||
      patient.actId ||
      patient.speciality ||
      patient.specialty ||
      patient.consultationType ||
      patient.service ||
      (patient.motif && String(patient.motif).trim().length > 0)
    );
    if (isRoutedFromAccueil) {
      return 'medecine_generale';
    }

    return null;
  });
  const [activeTab, setActiveTab] = useState<TabId>('motif');

  // Data states
  const [motif, setMotif] = useState(patient?.motif || '');
  const [motifSymptoms, setMotifSymptoms] = useState<string[]>([]);
  const [motifDuree, setMotifDuree] = useState<string>('');
  const [motifUnite, setMotifUnite] = useState<string>('jours');
  const [symptomSearch, setSymptomSearch] = useState('');
  const [customSymptoms, setCustomSymptoms] = useState<string[]>([]);
  const [showChroniqueAlert, setShowChroniqueAlert] = useState(false);
  const [symptomSystemFilter, setSymptomSystemFilter] = useState('Tous');
  const [symptomFavorites, setSymptomFavorites] = useState<string[]>(() => {
    const saved = localStorage.getItem('symptom_favs');
    return saved ? JSON.parse(saved) : ['Fièvre', 'Céphalée', 'Toux', 'Dyspnée'];
  });
  const [symptomRecents, setSymptomRecents] = useState<string[]>(() => {
    const saved = localStorage.getItem('symptom_recs');
    return saved ? JSON.parse(saved) : ['Douleur abdominale', 'Vomissements', 'Fatigue'];
  });

  const [symptoms, setSymptoms] = useState<{
    name: string, 
    characteristics: Record<string, string>,
    installation?: string,
    conduiteType?: string,
    conduiteDetails?: any,
    evolution?: string,
    delaiApparition?: string
  }[]>([]);
  const [hmaText, setHmaText] = useState('');
  
  const [antecedents, setAntecedents] = useState({
    personnels: {
      medicaux: '',
      chirurgicaux: '',
      immunoAllergiques: '',
      toxicologiques: '',
      environnementaux: '',
      obstetricaux: ''
    },
    familiaux: ''
  });
  const [systemes, setSystemes] = useState<Record<string, boolean>>({});
  const [systemDetails, setSystemDetails] = useState<Record<string, string>>({});
  const [symptomesGeneraux, setSymptomesGeneraux] = useState<Record<string, boolean>>({
    fièvre: false,
    asthénie: false,
    anorexie: false,
    amaigrissement: false
  });
  const [constantes, setConstantes] = useState({
    ta: patient?.vitals?.bp || (patient?.vitals?.bpSys ? `${patient.vitals.bpSys}/${patient.vitals.bpDia}` : ''),
    fc: patient?.vitals?.pulse?.toString() || patient?.vitals?.heartRate?.toString() || '',
    fr: patient?.vitals?.respRate?.toString() || '',
    temp: patient?.vitals?.temp?.toString() || '',
    sat: patient?.vitals?.spo2?.toString() || ''
  });

  // Sync vitals dynamically from patient record
  useEffect(() => {
    if (patient?.vitals) {
      setConstantes(prev => ({
        ta: patient.vitals.bp || (patient.vitals.bpSys ? `${patient.vitals.bpSys}/${patient.vitals.bpDia}` : prev.ta),
        fc: patient.vitals.pulse?.toString() || patient.vitals.heartRate?.toString() || prev.fc,
        fr: patient.vitals.respRate?.toString() || prev.fr,
        temp: patient.vitals.temp?.toString() || prev.temp,
        sat: patient.vitals.spo2?.toString() || prev.sat
      }));
    }
  }, [patient?.vitals]);

  // Sync motif dynamically from patient record
  useEffect(() => {
    if (patient?.motif && !motif) {
      setMotif(patient.motif);
    }
  }, [patient?.motif]);

  // Sync antecedents and allergies dynamically from patient record
  useEffect(() => {
    if (patient) {
      if (patient.antecedents) {
        if (typeof patient.antecedents === 'object') {
          setAntecedents(prev => ({
            ...prev,
            ...patient.antecedents,
            personnels: {
              ...prev.personnels,
              ...(patient.antecedents.personnels || {}),
              immunoAllergiques: patient.antecedents.personnels?.immunoAllergiques || (Array.isArray(patient.allergies) ? patient.allergies.join(', ') : prev.personnels.immunoAllergiques)
            }
          }));
        }
      } else if (Array.isArray(patient.allergies) && patient.allergies.length > 0) {
        setAntecedents(prev => ({
          ...prev,
          personnels: {
            ...prev.personnels,
            immunoAllergiques: prev.personnels.immunoAllergiques || patient.allergies.join(', ')
          }
        }));
      }
    }
  }, [patient?.id, patient?.antecedents, patient?.allergies]);
  const [etatGeneral, setEtatGeneral] = useState('');
  const [examenAppareils, setExamenAppareils] = useState<Record<string, string>>({});
  
  const [hypotheses, setHypotheses] = useState<{principal: string, differentiels: string[]}>({
    principal: '', differentiels: []
  });

  const [examensDemandes, setExamensDemandes] = useState<{id?: string, acte_id?: string | null, est_externe?: boolean, isExternal?: boolean, name: string, urgent: boolean, price?: number, status?: 'demandé' | 'payé' | 'prélevé' | 'validé', isTransmitted?: boolean, fromProtocol?: string}[]>([]);
  const [prescriptions, setPrescriptions] = useState<{id?: string, produit_id?: string | null, est_externe?: boolean, isExternal?: boolean, isConsommable?: boolean, categorie?: string, unite_base_label?: string, conditionnement_id?: string | null, selectedUnitKey?: string, quantite_unite_base_totale?: number, noteUsage?: string, name: string, posologie: string, price?: number, quantity?: number, quantite?: number, conditionnement?: string, isTransmitted?: boolean, fromProtocol?: string}[]>([]);
  const [selectedDrugUnitKey, setSelectedDrugUnitKey] = useState<string>('BASE');
  const [selectedDrugQty, setSelectedDrugQty] = useState<number>(1);
  const [consommableUsageNote, setConsommableUsageNote] = useState<string>('');
  const [soinsDemandes, setSoinsDemandes] = useState<{id: string, acte_id?: string | null, name: string, instructions?: string, quantity: number, price: number, scheduledTime?: string, isTransmitted?: boolean, fromProtocol?: string}[]>([]);
  const [soinsSearchQuery, setSoinsSearchQuery] = useState('');
  const [dbSoinsActs, setDbSoinsActs] = useState<any[]>([]);
  const [isSoinsTransmitted, setIsSoinsTransmitted] = useState(false);
  const [isTransmittingSoins, setIsTransmittingSoins] = useState(false);
  const isTransmittingSoinsRef = useRef(false);
  const [lastAppliedProtocolSummary, setLastAppliedProtocolSummary] = useState<string | null>(null);
  const [orientation, setOrientation] = useState('');
  
  const [observation, setObservation] = useState('');

  // CIM-10 and prescription-related top-level states to avoid Hook order rules violation
  const [searchCim, setSearchCim] = useState('');
  const [favorites, setFavorites] = useState<string[]>(() => {
    const favs = localStorage.getItem('cim10_favs');
    return favs ? JSON.parse(favs) : ['B54.9', 'I10', 'N39.0'];
  });
  const [recents, setRecents] = useState<string[]>(() => {
    const recs = localStorage.getItem('cim10_recs');
    return recs ? JSON.parse(recs) : ['B54.9', 'A09.9'];
  });

  const [selectedDrugIndex, setSelectedDrugIndex] = useState<number | null>(null);
  const [customDrugName, setCustomDrugName] = useState('');
  const [customDrugPrice, setCustomDrugPrice] = useState(1550);
  const [customPosology, setCustomPosology] = useState('');
  const [selectedSpecialty, setSelectedSpecialty] = useState('Tous');

  // Dynamic catalogs from Firestore
  const [dbMedications, setDbMedications] = useState<any[]>([]);
  const [dbExams, setDbExams] = useState<any[]>([]);
  const [examSearchQuery, setExamSearchQuery] = useState('');
  const [selectedExamCategory, setSelectedExamCategory] = useState('Tous');
  const [customExamName, setCustomExamName] = useState('');
  const [customExamPrice, setCustomExamPrice] = useState<number>(2500);
  const [isPrescriptionTransmitted, setIsPrescriptionTransmitted] = useState(false);
  const [isExamsTransmitted, setIsExamsTransmitted] = useState(false);

  // Debounce / Transaction lock refs to prevent duplicate trigger clicks
  const isSubmittingPrescrRef = useRef(false);
  const isSubmittingExamsRef = useRef(false);
  const isSubmittingClotureRef = useRef(false);

  // Medico-Legal Immutability: Determine if this record is finalized & locked
  const isReadOnly = Boolean(
    patient?.status === 'ready_for_discharge' || 
    patient?.status === 'consulted' || 
    patient?.status === 'cloture' || 
    patient?.isClotured || 
    patient?.consultationStatus === 'cloture'
  );

  // Addendum Management State
  const [addenda, setAddenda] = useState<ConsultationAddendum[]>([]);
  const [showAddendumModal, setShowAddendumModal] = useState(false);
  const [addendumReason, setAddendumReason] = useState<'Précision diagnostique' | 'Ajustement posologique' | 'Observation complémentaire' | 'Évolution clinique' | 'Correction médico-légale'>('Précision diagnostique');
  const [addendumContent, setAddendumContent] = useState('');
  const [isSavingAddendum, setIsSavingAddendum] = useState(false);

  // Auto-Save / Draft State
  const [lastAutoSavedAt, setLastAutoSavedAt] = useState<string | null>(null);
  const [isAutoSaving, setIsAutoSaving] = useState(false);
  const [draftToastVisible, setDraftToastVisible] = useState(false);

  // Zero-Stock Warning State
  const [showZeroStockModal, setShowZeroStockModal] = useState(false);
  const [zeroStockDrug, setZeroStockDrug] = useState<any | null>(null);
  const [zeroStockAlternatives, setZeroStockAlternatives] = useState<any[]>([]);

  // Caisse Confirmation Modal State
  const [caisseNotice, setCaisseNotice] = useState<{ title: string; message: string; ticketId?: string; totalAmount?: number } | null>(null);

  // Unsent Orders Guardrail Warning State
  const [showUnsentWarningModal, setShowUnsentWarningModal] = useState(false);
  const [unsentPendingAction, setUnsentPendingAction] = useState<'EXIT' | 'CLOTURER' | null>(null);

  // Real-time listener for payment requests for this patient/visit
  const [livePaymentRequests, setLivePaymentRequests] = useState<PaymentRequest[]>([]);

  useEffect(() => {
    const pids = Array.from(new Set([patient?.patientId, patient?.dmeId, patient?.id].filter(Boolean).map(String)));
    if (pids.length === 0) return;
    try {
      const tenantId = getActiveTenantId();
      const unsub = onSnapshot(collection(db, 'payment_requests'), (snap) => {
        const list = snap.docs
          .map(d => ({ ...(d.data() as any), id: d.id }) as PaymentRequest)
          .filter(pr => {
            if (tenantId && !belongsToTenant(pr, tenantId)) return false;
            if (patient?.visite_id && pr.visite_id) return pr.visite_id === patient.visite_id;
            return pids.includes(String(pr.patientId)) || pids.includes(String((pr as any).patientDme || ''));
          });
        setLivePaymentRequests(list);
      });
      return () => unsub();
    } catch (e) {
      console.warn('Error setting up payment_requests listener:', e);
    }
  }, [patient?.id, patient?.patientId, patient?.dmeId, patient?.visite_id]);

  // Real-time listener for nursing care acts prescribed for this patient
  const [liveNursingActs, setLiveNursingActs] = useState<any[]>([]);

  useEffect(() => {
    if (!patient?.id) return;
    const patientId = String(patient.id);
    try {
      const q = query(
        collection(db, 'nursing_acts'),
        orderBy('createdAt', 'desc')
      );
      const unsubscribe = onSnapshot(q, (snapshot) => {
        const list = snapshot.docs
          .map(docSnap => ({ id: docSnap.id, ...docSnap.data() }))
          .filter((a: any) => a.patientId === patientId || String(a.patientId) === patientId);
        setLiveNursingActs(list);
      }, (err) => {
        console.warn("Error listening to patient nursing_acts in ConsultationActive:", err);
      });
      return () => unsubscribe();
    } catch (e) {
      console.error("Error setting up nursing_acts listener in ConsultationActive:", e);
    }
  }, [patient?.id]);

  // Fetch medication catalog from central pharmacy_inventory (Strict Tenant Isolation, Offline Parity)
  useEffect(() => {
    try {
      const activeTenantId = getActiveTenantId(user, patient);
      const mapPharmacyProduct = (id: string, d: any) => {
        const isCons = isConsommableProduct(d);
        return {
          id,
          produit_id: id,
          name: d.name || d.nomCommercial || d.nom || 'Produit',
          categorie: isCons ? 'Consommable' : d.categorie || d.category || 'Médicament',
          isConsommable: isCons,
          forme: d.forme_label || d.forme || d.formeGalenique || (Array.isArray(d.forms) && d.forms[0]) || (isCons ? 'Consommable' : 'Comprimé'),
          unite_base_label: getProductBaseUnitLabel(d),
          conditionnements: Array.isArray(d.conditionnements) ? d.conditionnements : [],
          price: getProductDetailPrice(d),
          defaultPosology: isCons ? '' : (d.defaultPosology || d.frequenceStandard || d.posology || 'Selon prescription'),
          family: d.family || d.classeTherapeutique || d.famille || (isCons ? 'Consommables' : 'Autre'),
          stock: getProductBaseStock(d),
          forms: d.forms || (d.formeGalenique ? [d.formeGalenique] : ['Comprimé']),
        };
      };

      offlineDb.produits_pharmacie
        .where('hospital_id')
        .equals(activeTenantId)
        .toArray()
        .then((rows) => {
          if (rows.length > 0) {
            setDbMedications(rows.map((r) => mapPharmacyProduct(r.id, r.data)));
          }
        })
        .catch(() => {});

      const q = query(collection(db, 'pharmacy_inventory'));
      const unsubscribe = onSnapshot(q, (snapshot) => {
        const tenantDocs = snapshot.docs.filter(ds => belongsToTenant(ds.data(), activeTenantId));

        if (tenantDocs.length === 0) {
          setDbMedications([]);
        } else {
          const list = tenantDocs.map(ds => mapPharmacyProduct(ds.id, ds.data()));
          setDbMedications(list);
        }
      });
      return () => unsubscribe();
    } catch (e) {
      console.warn("Error subscribing to pharmacy_inventory:", e);
    }
  }, [user, patient]);

  // Live synced ACTIVE Hospital Protocols from Paramètres > Catalogue Protocoles (Strictly tenant-scoped)
  const [hospitalProtocols, setHospitalProtocols] = useState<any[]>([]);
  useEffect(() => {
    try {
      const tenantId = getActiveTenantId(user, establishment);
      const unsub = onSnapshot(collection(db, 'hospital_protocols'), (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...d.data() }))
          .filter(
            (p: any) =>
              belongsToTenant(p, tenantId) &&
              String(p.status || 'ACTIVE').toUpperCase() === 'ACTIVE'
          );
        setHospitalProtocols(list);
      });
      return () => unsub();
    } catch {
      return undefined;
    }
  }, [user, establishment]);

  // Fetch exam & nursing-care catalogs from central medical_acts (Strict Tenant Isolation)
  useEffect(() => {
    try {
      const tenantId = getActiveTenantId(user, establishment);
      const LAB_ONLY_CATS = new Set([
        'laboratoire', 'labo', 'hématologie', 'hematologie', 'biochimie',
        'sérologie', 'serologie', 'parasitologie', 'bactériologie', 'bacteriologie',
        'immunologie', 'urines', 'imagerie'
      ]);
      const unsubscribe = onSnapshot(collection(db, 'medical_acts'), (snapshot) => {
        const tenantDocs = snapshot.docs.filter((ds) => belongsToTenant(ds.data(), tenantId));

        const examsList: any[] = [];
        const soinsList: any[] = [];

        tenantDocs.forEach((ds) => {
          const d = ds.data();
          if (d.active === false) return;
          const t = String(d.type || '').toLowerCase();
          const sp = String(d.servicePrincipal || d.serviceId || '').toLowerCase();
          const cat = String(d.category || d.categorie || '').toLowerCase();
          const name = String(d.name || d.nom || '').trim();
          if (!name) return;
          const price = Number(d.price ?? d.prixBase ?? d.prixVente ?? d.tarif ?? 0) || 0;

          const isLabExam =
            t === 'examen' ||
            sp === 'srv-labo' ||
            sp === 'laboratoire' ||
            LAB_ONLY_CATS.has(cat) ||
            /labo|biolog|h[ée]mat|s[ée]rol|bact[ée]r|parasit|imager|[ée]cho|radio/i.test(cat);

          const isSoinAct =
            !isLabExam &&
            (t === 'soin' ||
              cat === 'soin' ||
              cat === 'soins' ||
              sp === 'soins_infirmiers' ||
              sp === 'srv-infirmier' ||
              /soin|pansement|injection|perfusion|suture|sondage|n[eé]bulisation|lavage|ablation/i.test(
                `${cat} ${t} ${name}`
              ));

          if (isLabExam) {
            examsList.push({
              id: ds.id,
              name,
              price,
              category: d.category || d.categorie || d.sousCategorie || 'Laboratoire',
            });
          } else if (isSoinAct) {
            soinsList.push({
              id: ds.id,
              name,
              price,
              category: d.category || d.categorie || 'Soins Infirmiers',
            });
          }
        });

        setDbExams(examsList);
        setDbSoinsActs(soinsList);
      });
      return () => unsubscribe();
    } catch (e) {
      console.warn("Error subscribing to medical_acts:", e);
    }
  }, [user, establishment]);

  // Unified Protocol Selector & Auto-Segmentation Engine (Examens Labo + Médicaments + Soins Infirmiers)
  const applyHospitalProtocol = (protoId: string) => {
    const proto = hospitalProtocols.find((p) => p.id === protoId);
    if (!proto) return;

    const segmented = segmentProtocolElements(proto, {
      dbExams,
      dbMedications,
      dbSoinsActs,
    });

    if (segmented.exams.length > 0) {
      setExamensDemandes((prev) => {
        const next = [...prev];
        segmented.exams.forEach((ex) => {
          const exists = next.some(
            (item) => normalizeProtocolLookupText(item.name) === normalizeProtocolLookupText(ex.name)
          );
          if (!exists) {
            next.push({
              id: ex.id,
              acte_id: ex.acte_id,
              name: ex.name,
              urgent: ex.urgent,
              price: ex.price,
              status: 'demandé',
              isTransmitted: false,
              fromProtocol: proto.name,
            });
          }
        });
        return next;
      });
      setIsExamsTransmitted(false);
    }

    if (segmented.medications.length > 0) {
      setPrescriptions((prev) => {
        const next = [...prev];
        segmented.medications.forEach((med) => {
          const existingIdx = next.findIndex(
            (p) => normalizeProtocolLookupText(p.name) === normalizeProtocolLookupText(med.name)
          );
          const line = {
            id: med.id || `med-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
            produit_id: med.produit_id,
            est_externe: med.est_externe,
            isExternal: med.isExternal,
            name: med.name,
            posologie: med.posologie,
            quantity: med.quantity,
            conditionnement: med.conditionnement,
            price: med.price,
            isTransmitted: false,
            fromProtocol: proto.name,
          };
          if (existingIdx >= 0) {
            next[existingIdx] = { ...next[existingIdx], ...line };
          } else {
            next.push(line);
          }
        });
        return next;
      });
      setIsPrescriptionTransmitted(false);
    }

    if (segmented.soins.length > 0) {
      setSoinsDemandes((prev) => {
        const next = [...prev];
        segmented.soins.forEach((soin) => {
          const exists = next.some(
            (s) => normalizeProtocolLookupText(s.name) === normalizeProtocolLookupText(soin.name)
          );
          if (!exists) {
            next.push({
              id: soin.id || `soin-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
              acte_id: soin.acte_id,
              name: soin.name,
              instructions: soin.instructions,
              quantity: soin.quantity,
              price: soin.price,
              isTransmitted: false,
              fromProtocol: proto.name,
            });
          }
        });
        return next;
      });
      setIsSoinsTransmitted(false);
    }

    // Async protocol usage metric update
    updateDoc(doc(db, 'hospital_protocols', proto.id), {
      useCount: Number(proto.useCount || 0) + 1,
      lastUsedAt: new Date().toISOString(),
    }).catch(() => {});

    const summary = `Protocole « ${proto.name} » ventilé : +${segmented.exams.length} examen(s) Labo, +${segmented.medications.length} médicament(s) Pharmacie, +${segmented.soins.length} soin(s) infirmier(s).`;
    setLastAppliedProtocolSummary(summary);
    window.dispatchEvent(new CustomEvent('app-notification', { detail: `✓ ${summary}` }));
  };

  // Transmit pending Soins Infirmiers to nursing_acts + Caisse payment_requests (with Partenaire pricing)
  const handleTransmitPendingSoins = async () => {
    if (isTransmittingSoinsRef.current) return;
    const unsent = soinsDemandes.filter((s) => !s.isTransmitted);
    if (unsent.length === 0) return;

    isTransmittingSoinsRef.current = true;
    setIsTransmittingSoins(true);
    try {
      const now = new Date();
      const nowIso = now.toISOString();
      const patientFullName = `${patient?.lastName || ''} ${patient?.firstName || ''}`.trim() || patient?.nom || 'Patient';
      const practitionerName = user?.name || user?.username || 'Médecin';
      const practitionerId = user?.id || '';
      const grossTotal = unsent.reduce((sum, s) => sum + Number(s.price || 0) * Math.max(1, Number(s.quantity || 1)), 0);

      let prId = '';
      if (grossTotal > 0) {
        prId = `PR-SOIN-${Date.now()}`;
        const partnerEval = await resolvePatientPartnerAndPricing({
          tenantId: activeTenantId,
          patientId: patient?.patientId || patient?.id || '',
          visiteId: patient?.visite_id || '',
          patientRecord: patient,
          moduleCode: 'SOINS_INFIRMIERS',
          prixInitial: grossTotal,
        });
        const prPricing = partnerEval.pricing;
        const netTotal = prPricing ? prPricing.net_a_payer_patient : grossTotal;

        await setDoc(
          doc(db, 'payment_requests', prId),
          sanitizeData(
            stampTenantData(
              {
                id: prId,
                visite_id: patient?.visite_id || '',
                patientId: patient?.patientId || patient?.id || 'unknown',
                patientName: patientFullName,
                requestingService: 'Consultation',
                sourceModule: 'Consultation',
                type: 'SOIN',
                items: unsent.map((s, idx) => ({
                  id: `item-soin-${prId}-${idx}`,
                  acte_id: s.acte_id || s.id || null,
                  name: `Soin Infirmier : ${s.name}`,
                  quantity: Math.max(1, Number(s.quantity || 1)),
                  unitPrice: Number(s.price || 0),
                  totalPrice: Number(s.price || 0) * Math.max(1, Number(s.quantity || 1)),
                  practitionerId,
                  practitionerName,
                  practitionerRole: user?.role || 'MEDECIN',
                })),
                totalAmount: netTotal,
                amountPaid: 0,
                remainingAmount: netTotal,
                status: netTotal <= 0 ? 'PAID' : 'PENDING',
                ...(prPricing
                  ? {
                      partenaire_id: prPricing.partenaire_id,
                      partenaire_nom: prPricing.partenaire_nom,
                      partenaire_code: prPricing.partenaire_code,
                      partenaire_matricule: partnerEval.matricule || '',
                      mode_avantage: prPricing.mode_avantage,
                      partenaire_module_code: 'SOINS',
                      prix_unitaire_initial: prPricing.prix_unitaire_initial,
                      taux_avantage_applique: prPricing.taux_avantage_applique,
                      montant_avantage: prPricing.montant_avantage,
                      net_a_payer_patient: prPricing.net_a_payer_patient,
                    }
                  : {}),
                createdAt: nowIso,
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

      await Promise.all(
        unsent.map((s) => {
          const actRef = doc(collection(db, 'nursing_acts'));
          const lineGross = Number(s.price || 0) * Math.max(1, Number(s.quantity || 1));
          const cleanSchedTime = String(s.scheduledTime || '').trim();
          const hasValidSched = /^\d{1,2}:\d{2}$/.test(cleanSchedTime);
          const todayIsoDate = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
          return setDoc(
            actRef,
            sanitizeData(
              stampTenantData(
                {
                  id: actRef.id,
                  visite_id: patient?.visite_id || '',
                  patientId: patient?.patientId || patient?.id || 'unknown',
                  patientDme: patient?.dmeId || patient?.id || '',
                  patientName: patientFullName,
                  acte_id: s.acte_id || null,
                  careName: s.name,
                  actName: s.name,
                  name: s.name,
                  actType: s.name,
                  quantity: Math.max(1, Number(s.quantity || 1)),
                  unitPrice: Number(s.price || 0),
                  instructions: s.instructions || '',
                  ...(hasValidSched
                    ? {
                        scheduledTime: cleanSchedTime,
                        scheduledDate: todayIsoDate,
                        timing: `Prévu à ${cleanSchedTime}`,
                      }
                    : {}),
                  source: 'CONSULTATION',
                  status: 'EN ATTENTE',
                  paymentStatus: lineGross > 0 ? 'AWAITING_PAYMENT' : 'EXONERE',
                  payment_status: lineGross > 0 ? 'EN_ATTENTE_CAISSE' : 'EXONERE',
                  paymentRequestId: prId,
                  prescriberId: practitionerId,
                  prescriberName: practitionerName,
                  createdAt: nowIso,
                },
                user,
                establishment
              )
            )
          );
        })
      );

      setSoinsDemandes((prev) => prev.map((s) => ({ ...s, isTransmitted: true })));
      setIsSoinsTransmitted(true);
      window.dispatchEvent(
        new CustomEvent('app-notification', {
          detail: `✓ ${unsent.length} soin(s) infirmier(s) transmis à Soins Infirmiers et à la Caisse.`,
        })
      );
    } catch (err) {
      console.error('Erreur transmission soins consultation:', err);
      alert('Erreur lors de la transmission des soins infirmiers.');
    } finally {
      isTransmittingSoinsRef.current = false;
      setIsTransmittingSoins(false);
    }
  };

  // Chronological prescription states
  const [posologyDose, setPosologyDose] = useState('1 comprimé');
  const [posologyFreq, setPosologyFreq] = useState('3 fois par jour');
  const [posologyDuration, setPosologyDuration] = useState('5 jours');
  const [posologyTiming, setPosologyTiming] = useState('après les repas');
  const [prescriptionStep, setPrescriptionStep] = useState(1); // 1: Selection, 2: Posology, 3: Review
  const [medSearchQuery, setMedSearchQuery] = useState('');
  const [selectedMedFamily, setSelectedMedFamily] = useState('Tous');
  const [posologyMode, setPosologyMode] = useState<'calculator' | 'manual'>('calculator');

  // Auto-update customPosology based on chronological inputs in step 2 (only in calculator mode)
  useEffect(() => {
    if (posologyMode === 'calculator') {
      setCustomPosology(`${posologyDose}, ${posologyFreq} pendant ${posologyDuration} (${posologyTiming})`);
    }
  }, [posologyDose, posologyFreq, posologyDuration, posologyTiming, posologyMode]);

  // Reset/sync state when active patient changes to prevent data leakage and load correct values
  useEffect(() => {
    if (patient) {
      setMotif(patient.motif || '');
      setMotifSymptoms([]);
      setMotifDuree('');
      setMotifUnite('jours');
      setSymptoms([]);
      setHmaText('');
      setSystemes({});
      setSystemDetails({});
      setSymptomesGeneraux({
        fièvre: false,
        asthénie: false,
        anorexie: false,
        amaigrissement: false
      });
      setConstantes({
        ta: patient.vitals?.bp || '',
        fc: patient.vitals?.pulse?.toString() || '',
        fr: patient.vitals?.respRate?.toString() || '',
        temp: patient.vitals?.temp?.toString() || '',
        sat: patient.vitals?.spo2?.toString() || ''
      });
      setEtatGeneral('');
      setExamenAppareils({});
      setHypotheses({ principal: '', differentiels: [] });
      setExamensDemandes([]);
      setPrescriptions([]);
      setSoinsDemandes([]);
      setLastAppliedProtocolSummary(null);
      setOrientation('');
      setObservation('');
      setAntecedents({
        personnels: {
          medicaux: patient.antecedents?.personnels?.medicaux || '',
          chirurgicaux: patient.antecedents?.personnels?.chirurgicaux || '',
          immunoAllergiques: (patient.allergies || []).join(', ') || patient.antecedents?.personnels?.immunoAllergiques || '',
          toxicologiques: patient.antecedents?.personnels?.toxicologiques || '',
          environnementaux: patient.antecedents?.personnels?.environnementaux || '',
          obstetricaux: patient.antecedents?.personnels?.obstetricaux || ''
        },
        familiaux: patient.antecedents?.familiaux || ''
      });
    }
  }, [patient?.id]);

  // Listen to Addenda in real-time
  useEffect(() => {
    if (!patient?.id) return;
    try {
      const qAdd = query(
        collection(db, 'consultation_addenda'),
        where('patientId', '==', patient.id)
      );
      const unsub = onSnapshot(qAdd, (snap) => {
        const list: ConsultationAddendum[] = [];
        snap.docs.forEach(d => {
          const data = d.data() as any;
          list.push({
            id: d.id,
            consultationId: data.consultationId || '',
            patientId: data.patientId,
            date: data.date || '',
            time: data.time || '',
            timestamp: data.timestamp || '',
            authorId: data.authorId || '',
            authorName: data.authorName || 'Dr. Sarr',
            authorRole: data.authorRole || 'Médecin Référent',
            reason: data.reason || 'Observation complémentaire',
            content: data.content || ''
          });
        });
        list.sort((a, b) => new Date(a.timestamp || 0).getTime() - new Date(b.timestamp || 0).getTime());
        setAddenda(list);
      });
      return () => unsub();
    } catch (e) {
      console.warn("Could not listen to addenda:", e);
    }
  }, [patient?.id]);



  // Restore Auto-Save Draft on Mount (if not closed)
  useEffect(() => {
    if (!patient?.id || isReadOnly) return;
    const draftKey = `consultation_draft_${patient.id}`;
    try {
      const saved = localStorage.getItem(draftKey);
      if (saved) {
        const d = JSON.parse(saved);
        if (d.mode) setMode(d.mode);
        if (d.motif) setMotif(d.motif);
        if (d.motifSymptoms && d.motifSymptoms.length > 0) setMotifSymptoms(d.motifSymptoms);
        if (d.motifDuree) setMotifDuree(d.motifDuree);
        if (d.motifUnite) setMotifUnite(d.motifUnite);
        if (d.symptoms && d.symptoms.length > 0) setSymptoms(d.symptoms);
        if (d.hmaText) setHmaText(d.hmaText);
        if (d.antecedents) setAntecedents(d.antecedents);
        if (d.systemes) setSystemes(d.systemes);
        if (d.systemDetails) setSystemDetails(d.systemDetails);
        if (d.symptomesGeneraux) setSymptomesGeneraux(d.symptomesGeneraux);
        if (d.constantes) setConstantes(d.constantes);
        if (d.etatGeneral) setEtatGeneral(d.etatGeneral);
        if (d.examenAppareils) setExamenAppareils(d.examenAppareils);
        if (d.hypotheses) setHypotheses(d.hypotheses);
        if (d.examensDemandes && d.examensDemandes.length > 0) {
          const map = new Map<string, any>();
          d.examensDemandes.forEach((e: any) => {
            const key = (e.name || '').toLowerCase().trim();
            if (key && !map.has(key)) {
              map.set(key, { ...e, id: e.id || `exam-${Date.now()}-${Math.floor(Math.random() * 1000)}` });
            }
          });
          setExamensDemandes(Array.from(map.values()));
        }
        if (d.prescriptions && d.prescriptions.length > 0) {
          const map = new Map<string, any>();
          d.prescriptions.forEach((p: any) => {
            const key = (p.name || '').toLowerCase().trim();
            if (key && !map.has(key)) {
              map.set(key, { ...p, id: p.id || `med-${Date.now()}-${Math.floor(Math.random() * 1000)}` });
            }
          });
          setPrescriptions(Array.from(map.values()));
        }
        if (d.orientation) setOrientation(d.orientation);
        if (d.observation) setObservation(d.observation);
        if (d.savedTimeStr) setLastAutoSavedAt(d.savedTimeStr);
        setDraftToastVisible(true);
        setTimeout(() => setDraftToastVisible(false), 4500);
      }
    } catch (e) {
      console.warn("Could not parse draft:", e);
    }
  }, [patient?.id, isReadOnly]);

  // Debounced Auto-Save to localStorage
  useEffect(() => {
    if (isReadOnly || !patient?.id) return;
    setIsAutoSaving(true);
    const draftKey = `consultation_draft_${patient.id}`;
    const timer = setTimeout(() => {
      const now = new Date();
      const timeStr = now.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
      const draftData = {
        mode,
        motif,
        motifSymptoms,
        motifDuree,
        motifUnite,
        symptoms,
        hmaText,
        antecedents,
        systemes,
        systemDetails,
        symptomesGeneraux,
        constantes,
        etatGeneral,
        examenAppareils,
        hypotheses,
        examensDemandes,
        prescriptions,
        orientation,
        observation,
        savedAt: now.toISOString(),
        savedTimeStr: timeStr
      };
      try {
        localStorage.setItem(draftKey, JSON.stringify(draftData));
        setLastAutoSavedAt(timeStr);
      } catch (err) {
        console.warn("Auto-save storage warning:", err);
      } finally {
        setIsAutoSaving(false);
      }
    }, 1200);

    return () => clearTimeout(timer);
  }, [
    patient?.id, isReadOnly, mode, motif, motifSymptoms, motifDuree, motifUnite,
    symptoms, hmaText, antecedents, systemes, systemDetails, symptomesGeneraux,
    constantes, etatGeneral, examenAppareils, hypotheses, examensDemandes,
    prescriptions, orientation, observation
  ]);

  // Save Addendum Handler
  const handleSaveAddendum = async () => {
    if (!addendumContent.trim() || !patient?.id) {
      alert("Veuillez rédiger le texte de votre addendum médico-légal.");
      return;
    }
    setIsSavingAddendum(true);
    const now = new Date();
    const dateStr = now.toLocaleDateString('fr-FR');
    const timeStr = now.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
    const addendumId = `ADD-${Math.floor(Math.random() * 1000000)}`;
    const consultationId = patient.consultationId || `CONS-${patient.id}`;

    const newAdd: ConsultationAddendum = {
      id: addendumId,
      consultationId: consultationId,
      patientId: patient.id,
      date: dateStr,
      time: timeStr,
      timestamp: now.toISOString(),
      authorId: user?.id || user?.email || 'doc-1',
      authorName: user?.name || 'Dr. Sarr',
      authorRole: user?.profession || user?.role || 'Médecin',
      reason: addendumReason,
      content: addendumContent.trim()
    };

    try {
      await setDoc(doc(db, 'consultation_addenda', addendumId), sanitizeData(newAdd));

      await addDoc(collection(db, 'audit_logs'), sanitizeData({
        user: user?.name || 'Docteur',
        role: user?.role || 'DOCTOR',
        date: dateStr,
        time: timeStr,
        timestamp: now.toISOString(),
        action: `Ajout Addendum Médico-Légal (${addendumReason}) - Patient: ${patient.lastName || ''} ${patient.firstName || ''}`,
        details: { addendumId, consultationId, reason: addendumReason },
        module: 'Consultation'
      }));

      setAddenda(prev => [...prev, newAdd]);
      setAddendumContent('');
      setShowAddendumModal(false);
      window.dispatchEvent(new CustomEvent('app-notification', { 
        detail: { message: `✓ Addendum médico-légal validé, signé et archivé avec succès.`, type: 'success' }
      }));
    } catch (err) {
      console.error("Error saving addendum:", err);
      alert("Erreur lors de l'enregistrement de l'addendum.");
    } finally {
      setIsSavingAddendum(false);
    }
  };

  // Synchronise le motif avec les variables structurées
  useEffect(() => {
    if (motifSymptoms.length === 0 && !motifDuree) {
      // If there are no structured symptoms or duration, keep the prepopulated motif.
      return;
    }
    
    let sympText = '';
    if (motifSymptoms.length === 1) {
      sympText = (motifSymptoms[0] || '').toLowerCase();
    } else if (motifSymptoms.length === 2) {
      sympText = `${(motifSymptoms[0] || '').toLowerCase()} et ${(motifSymptoms[1] || '').toLowerCase()}`;
    } else if (motifSymptoms.length === 3) {
      sympText = `${(motifSymptoms[0] || '').toLowerCase()}, ${(motifSymptoms[1] || '').toLowerCase()} et ${(motifSymptoms[2] || '').toLowerCase()}`;
    }

    if (sympText && motifDuree) {
      setMotif(`Motif de consultation : ${sympText} évoluant depuis ${motifDuree} ${motifUnite}`);
    } else if (sympText) {
      setMotif(`Motif de consultation : ${sympText}`);
    } else {
      setMotif('');
    }

    if (motifUnite === 'jours' && parseInt(motifDuree) >= 30) {
      setShowChroniqueAlert(true);
    } else {
      setShowChroniqueAlert(false);
    }
  }, [motifSymptoms, motifDuree, motifUnite]);

  // Synchronise History when Motif symptoms change
  useEffect(() => {
    // Basic sync: if a symptom is added in motif, add it conceptually to history if not there
    const updatedHistory = [...symptoms];
    let changed = false;
    motifSymptoms.forEach(s => {
      if (!s) return;
      if (!updatedHistory.find(h => (h?.name || '').toLowerCase() === (s || '').toLowerCase())) {
        updatedHistory.push({ 
          name: s, 
          characteristics: {},
          installation: '',
          conduiteType: '',
          conduiteDetails: {},
          evolution: '',
          delaiApparition: ''
        });
        changed = true;
      }
    });
    if (changed) {
      setSymptoms(updatedHistory);
    }
  }, [motifSymptoms]);

  // Generate HMA text dynamically
  useEffect(() => {
    if (symptoms.length === 0) {
      setHmaText('');
      return;
    }
    
    let txt = `Le début des symptômes remonterait à environ ${motifDuree || '[durée]'} ${motifUnite || 'jours'}`;
    
    symptoms.forEach((s, idx) => {
      if (!s) return;
      if (idx === 0) {
        txt += `, marqué par l'installation ${s.installation ? String(s.installation).toLowerCase() : '...'} d'`;
      } else {
        txt += `\npuis ${s.delaiApparition ? String(s.delaiApparition).toLowerCase() + ' plus tard' : 'secondairement'}, par l'apparition d'`;
      }
      
      let prefix = 'une ';
      const nameLower = (s.name || '').toLowerCase();
      if (['vomissements', 'vertiges', 'traumatismes'].some(x => nameLower.includes(x))) prefix = 'épisodes de ';
      else if (['toux', 'fatigue', 'dyspnée', 'diarrhée', 'fièvre'].some(x => nameLower.includes(x))) prefix = 'une ';
      else if (nameLower.match(/^[aeiouy]/)) prefix = 'une ';
      
      txt += `${prefix && prefix !== 'une ' ? prefix : (nameLower.match(/^[aeiouy]/) ? "une " : "une ")}${nameLower}`;
      
      let chars = [];
      const characteristics = s.characteristics || {};
      if (nameLower.includes('fièvre') && characteristics['température']) {
        chars.push(`chiffrée à ${characteristics['température']}°C`);
      }
      if (characteristics['localisation'] || characteristics['siège']) {
        chars.push(`localisée à ${characteristics['localisation'] || characteristics['siège']}`);
      }
      if (characteristics['type']) {
        const typeStr = String(characteristics['type'] || '');
        if (nameLower.includes('céphalée')) {
             chars.push(`en ${typeStr.toLowerCase()}`);
        } else {
             chars.push(`de type ${typeStr.toLowerCase()}`);
        }
      }
      if (characteristics['intensité']) {
        chars.push(`d'intensité ${characteristics['intensité']}/10`);
      }
      if (characteristics['irradiation']) {
        chars.push(`irradiant vers ${String(characteristics['irradiation'] || '').toLowerCase()}`);
      }
      if (characteristics['horaire']) {
        chars.push(`à prédominance ${String(characteristics['horaire'] || '').toLowerCase()}`);
      }
      if (characteristics['fréquence']) {
         chars.push(`à une fréquence de ${characteristics['fréquence']} fois/jour`);
      }
      if (characteristics['aspect']) {
         chars.push(`d'aspect ${String(characteristics['aspect'] || '').toLowerCase()}`);
      }
      // Any other custom characteristics added
      Object.keys(characteristics).forEach(k => {
         const knownKeys = ['température', 'localisation', 'siège', 'type', 'intensité', 'irradiation', 'horaire', 'fréquence', 'aspect'];
         if (!knownKeys.includes(k) && characteristics[k]) {
             chars.push(`${String(k).toLowerCase()} ${String(characteristics[k] || '').toLowerCase()}`);
         }
      });
      
      if (chars.length > 0) {
        txt += ` ${chars.join(', ')}`;
      }
      
      if (s.conduiteType) {
        if (s.conduiteType === 'automédication') {
           txt += `, motivant une automédication faite de ${s.conduiteDetails?.medicament || '[médicament]'} ${s.conduiteDetails?.dose ? `(${s.conduiteDetails.dose})` : ''} ${s.conduiteDetails?.frequence || ''} ${s.conduiteDetails?.duree ? `pendant ${s.conduiteDetails.duree}` : ''}`.replace(/\s+/g, ' ');
        } else if (s.conduiteType === 'consultation' || s.conduiteType === 'hospitalisation') {
           txt += `, motivant une ${s.conduiteType} dans une structure de type ${s.conduiteDetails?.structure || '[non précisée]'}, avec administration de ${s.conduiteDetails?.traitementRecu || '[aucun traitement]'} et réalisation de ${s.conduiteDetails?.actesRealises || '[aucun acte]'}`;
        } else if (s.conduiteType === 'abstention') {
           txt += `, motivant une abstention thérapeutique`;
        }
      }
      
      if (s.evolution) {
        txt += `. L'évolution sera marquée par une ${String(s.evolution).toLowerCase()}`;
      } else {
        txt += '.';
      }
    });
    
    setHmaText(txt.trim());
  }, [symptoms, motifDuree, motifUnite]);

  // Synchronise Systemes when Motif symptoms change
  useEffect(() => {
    const sysMap: Record<string, string[]> = {
      'Respiratoire': ['toux', 'dyspnée', 'douleur thoracique', 'hémoptysie'],
      'Digestif': ['abdominale', 'vomissements', 'diarrhée', 'méléna', 'hématémèse', 'nausée'],
      'Neuro': ['céphalée', 'vertige', 'convulsion', 'paralysie', 'coma'], // Neurologique
      'Gynéco': ['métrorragies', 'douleurs pelviennes', 'leucorrhée'], // Urogénital
      'Général': ['fièvre', 'fatigue', 'asthénie', 'anorexie']
    };
    
    setSystemes(prev => {
      const newSys = { ...prev };
      motifSymptoms.forEach(s => {
        if (!s) return;
        const lowerS = (s || '').toLowerCase();
        if (sysMap['Respiratoire'].some(x => lowerS.includes(x))) newSys['Respiratoire'] = true;
        if (sysMap['Digestif'].some(x => lowerS.includes(x))) newSys['Digestif'] = true;
        if (sysMap['Neuro'].some(x => lowerS.includes(x))) newSys['Neurologique'] = true;
        if (sysMap['Gynéco'].some(x => lowerS.includes(x))) newSys['Urogénital'] = true;
      });
      return newSys;
    });

    setSymptomesGeneraux(prev => {
      const newGen = { ...prev };
      motifSymptoms.forEach(s => {
        if (!s) return;
        const lowerS = (s || '').toLowerCase();
        if (lowerS.includes('fièvre')) newGen['fièvre'] = true;
        if (lowerS.includes('asthénie') || lowerS.includes('fatigue')) newGen['asthénie'] = true;
        if (lowerS.includes('anorexie') || lowerS.includes('appétit')) newGen['anorexie'] = true;
        if (lowerS.includes('amaigrissement') || lowerS.includes('poids')) newGen['amaigrissement'] = true;
      });
      return newGen;
    });
  }, [motifSymptoms]);

  const toggleSymptom = (s: string) => {
    setMotifSymptoms(prev => {
      if (prev.includes(s)) {
        return prev.filter(x => x !== s);
      } else {
        if (prev.length >= 3) return prev; // limit to 3
        
        // Add to recents
        setSymptomRecents(recs => {
          const filtered = recs.filter(r => r !== s);
          const updated = [s, ...filtered].slice(0, 5);
          localStorage.setItem('symptom_recs', JSON.stringify(updated));
          return updated;
        });

        return [...prev, s];
      }
    });
  };

  const allTabs: {id: TabId, label: string, icon: any}[] = [
    { id: 'motif', label: simplifiedMode ? 'Motif & Observations' : 'Motif', icon: ClipboardList },
    { id: 'histoire', label: 'Histoire', icon: History },
    { id: 'antecedents', label: 'Antécédents', icon: FileText },
    { id: 'systemes', label: 'Systèmes', icon: Activity },
    { id: 'examen', label: 'Examen', icon: Stethoscope },
    { id: 'raisonnement', label: simplifiedMode ? 'Diagnostic' : 'Raisonnement', icon: ClipboardList },
    { id: 'examens', label: simplifiedMode ? 'Examens Labo' : 'Examens', icon: Beaker },
    { id: 'prise_en_charge', label: simplifiedMode ? 'Ordonnance' : 'Prise en charge', icon: Pill },
    { id: 'soins', label: 'Soins Infirmiers', icon: Syringe },
    { id: 'observation', label: 'Observation', icon: FileText },
    { id: 'addenda', label: `Addenda (${addenda.length})`, icon: ShieldCheck }
  ];

  const tabs: {id: TabId, label: string, icon: any}[] = simplifiedMode
    ? allTabs.filter((t) =>
        ['motif', 'raisonnement', 'examens', 'prise_en_charge', 'soins'].includes(t.id) ||
        (t.id === 'addenda' && (isReadOnly || addenda.length > 0))
      )
    : allTabs;

  // Step & scroll traversal guard for Clôturer la consultation
  const [completedSteps, setCompletedSteps] = useState<Set<TabId>>(() => new Set());
  const workspaceScrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setCompletedSteps(new Set());
  }, [patient?.id, patient?.visite_id]);

  const checkCurrentTabScrollCompletion = () => {
    const el = workspaceScrollRef.current;
    if (!el) return;
    if (el.scrollHeight <= el.clientHeight + 24 || el.scrollTop + el.clientHeight >= el.scrollHeight - 24) {
      setCompletedSteps((prev) => {
        if (prev.has(activeTab)) return prev;
        const next = new Set(prev);
        next.add(activeTab);
        return next;
      });
    }
  };

  useEffect(() => {
    const raf = requestAnimationFrame(() => checkCurrentTabScrollCompletion());
    const timer = setTimeout(() => checkCurrentTabScrollCompletion(), 220);
    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(timer);
    };
  }, [activeTab, simplifiedMode, patient?.id]);

  const requiredClosureTabs = tabs.filter((t) => t.id !== 'addenda');
  const completedRequiredCount = requiredClosureTabs.filter((t) => completedSteps.has(t.id)).length;
  const allStepsVisited = isReadOnly || requiredClosureTabs.every((t) => completedSteps.has(t.id));

  useEffect(() => {
    if (simplifiedMode && !tabs.some((t) => t.id === activeTab)) {
      setActiveTab('motif');
    }
  }, [simplifiedMode, activeTab]);

  const generateObservation = () => {
    const obs = `
OBSERVATION MÉDICALE
-------------------
Patient: ${patient?.lastName} ${patient?.firstName} (${patient?.age} ans, ${patient?.gender})
Mode de consultation: ${mode}

MOTIF DE CONSULTATION:
${motif}

HISTOIRE DE LA MALADIE:
${hmaText || symptoms.map(s => `- ${s.name}: ${Object.entries(s.characteristics || {}).map(([k, v]) => `${k}=${v}`).join(', ')}`).join('\n')}

SYMPTÔMES GÉNÉRAUX:
${Object.entries(symptomesGeneraux).filter(([_, v]) => v).map(([k]) => `${k}${systemDetails[k] ? `: ${systemDetails[k]}` : ''}`).join(', ') || 'Néant'}

ENQUÊTE DES SYSTÈMES:
${Object.entries(systemes).filter(([_, v]) => v).map(([k]) => `${k}${systemDetails[k] ? `: ${systemDetails[k]}` : ''}`).join(', ') || 'Rien à signaler'}

ANTÉCÉDENTS PERSONNELS:
- Médicaux: ${antecedents.personnels.medicaux}
- Chirurgicaux: ${antecedents.personnels.chirurgicaux}
- Immuno-allergiques: ${antecedents.personnels.immunoAllergiques}
- Toxicologiques: ${antecedents.personnels.toxicologiques}
- Environnementaux: ${antecedents.personnels.environnementaux}
${mode === 'gynecologie' || mode === 'obstetrique' ? `- Obstétricaux: ${antecedents.personnels.obstetricaux}` : ''}

ANTÉCÉDENTS FAMILIAUX:
${antecedents.familiaux}

EXAMEN PHYSIQUE:
Constantes: TA: ${constantes.ta}, FC: ${constantes.fc}, FR: ${constantes.fr}, T°: ${constantes.temp}, Sat: ${constantes.sat}
État général: ${etatGeneral}
Examen par appareil:
${Object.entries(examenAppareils).map(([k, v]) => `- ${k}: ${v}`).join('\n')}

HYPOTHÈSES DIAGNOSTIQUES:
Principal: ${hypotheses.principal}
Différentiels: ${hypotheses.differentiels.join(', ')}

EXAMENS DEMANDÉS:
${examensDemandes.map(e => `- ${e.name} ${e.urgent ? '(URGENT)' : ''}`).join('\n')}

CONDUITE À TENIR:
Prescriptions:
${prescriptions.map(p => `- ${p.name}: ${p.posologie}`).join('\n')}
Orientation: ${orientation}
    `.trim();
    setObservation(obs);
  };

  const handleSave = () => {
    if (!motif) {
      alert("Le motif de consultation est obligatoire.");
      return;
    }
    onSave({
      mode,
      motif,
      symptoms,
      antecedents,
      constantes,
      etatGeneral,
      examenAppareils,
      hypotheses,
      examensDemandes,
      prescriptions,
      soinsDemandes,
      orientation,
      observation
    });
  };

  const handleTriggerHospitalize = () => {
    if (onHospitalize) {
      onHospitalize({
        motif: motif,
        observation: observation,
        diagnosis: hypotheses.principal
      });
    }
  };

  const executeCloturer = () => {
    setShowUnsentWarningModal(false);
    setUnsentPendingAction(null);

    if (isSubmittingClotureRef.current) return;
    isSubmittingClotureRef.current = true;
    setTimeout(() => { isSubmittingClotureRef.current = false; }, 2000);

    const finalMotif = motif || "Consultation";
    if (patient?.id) {
      try {
        localStorage.removeItem(`consultation_draft_${patient.id}`);
      } catch (e) {
        console.warn("Draft cleanup error:", e);
      }
    }
    if (onCloturer) {
      onCloturer({
        mode,
        motif: finalMotif,
        symptoms,
        antecedents,
        constantes,
        etatGeneral,
        examenAppareils,
        hypotheses,
        examensDemandes,
        prescriptions,
        soinsDemandes,
        orientation,
        observation
      });
    }
  };

  const executeClose = () => {
    setShowUnsentWarningModal(false);
    setUnsentPendingAction(null);
    onClose();
  };

  const handleTransmitSinglePrescription = async (p: any, idx: number) => {
    try {
      const today = new Date();
      const dateStr = today.toLocaleDateString('fr-FR');
      const timeStr = today.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
      const prescriptionId = `ORD-${Math.floor(Math.random() * 1000000)}`;
      const practitionerName = user?.name || user?.username || 'Dr. Sarr';
      const practitionerId = user?.id || '';

      // 1. Save to pending_prescriptions with tenant stamping
      await setDoc(doc(db, 'pending_prescriptions', prescriptionId), sanitizeData(stampTenantData({
        id: prescriptionId,
        patientId: patient?.id || 'unknown',
        patient: `${patient?.lastName || ''} ${patient?.firstName || ''}`.trim() || patient?.nom || 'Patient',
        doctor: practitionerName,
        doctorName: practitionerName,
        doctorId: practitionerId,
        prescriberId: practitionerId,
        prescriberName: practitionerName,
        practitionerId: practitionerId,
        practitionerName: practitionerName,
        practitionerRole: user?.role || 'MEDECIN',
        date: dateStr,
        items: [{
          name: p.name,
          produit_id: p.produit_id || p.medicationId || p.id || null,
          medicationId: p.produit_id || p.medicationId || p.id || null,
          quantity: Math.max(1, Number(p.quantity ?? p.quantite) || 1),
          quantite: Math.max(1, Number(p.quantity ?? p.quantite) || 1),
          conditionnement_id: p.conditionnement_id ?? null,
          conditionnement: p.conditionnement || p.unite_base_label || 'Unité',
          quantite_unite_base_totale: Number(p.quantite_unite_base_totale || p.quantity || p.quantite || 1),
          isConsommable: Boolean(p.isConsommable),
          posology: p.isConsommable ? (p.noteUsage || 'Consommable') : (p.posologie || 'Selon prescription'),
          price: Number(p.price ?? 0),
          practitionerId: practitionerId,
          practitionerName: practitionerName
        }],
        createdAt: today.toISOString(),
        status: 'pending',
        statut: 'EN_ATTENTE_PHARMACIE'
      }, user)));

      // Update local item status (Medications go ONLY to Pharmacie first; Caisse billing happens on Pharmacie validation)
      setPrescriptions(prev => {
        const next = prev.map((it, i) => i === idx ? { ...it, isTransmitted: true } : it);
        if (next.every(it => it.isTransmitted || it.est_externe || it.isExternal)) {
          setIsPrescriptionTransmitted(true);
        }
        return next;
      });

      window.dispatchEvent(new CustomEvent('app-notification', { 
        detail: `✓ Médicament "${p.name}" transmis à la Pharmacie (en attente de validation).` 
      }));
    } catch (err) {
      console.error("Single prescription transmit error:", err);
      alert("Erreur lors de la transmission du médicament");
    }
  };

  const handleTransmitSingleExam = async (e: any, idx: number) => {
    try {
      const today = new Date();
      const dateStr = today.toLocaleDateString('fr-FR');
      const timeStr = today.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
      const labRequestId = `LAB-${Math.floor(Math.random() * 1000000)}`;
      const practitionerName = user?.name || user?.username || 'Dr. Sarr';
      const practitionerId = user?.id || '';
      const itemPrice = Number(e.price ?? 2500);
      const invoiceId = `PR-${Math.floor(Math.random() * 1000000)}`;

      // Atomic batch: lab_requests + payment_requests always commit together
      const batch = writeBatch(db);
      batch.set(doc(db, 'lab_requests', labRequestId), sanitizeData(stampTenantData({
        id: labRequestId,
        visite_id: patient?.visite_id || '',
        patientId: patient?.id || 'unknown',
        patientName: `${patient?.lastName || ''} ${patient?.firstName || ''}`.trim() || patient?.nom || 'Patient',
        consultationId: patient?.consultationId || `CONS-${Math.floor(Math.random() * 1000000)}`,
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
        billingStatus: itemPrice <= 0 ? 'exonéré' : 'pending',
        totalAmount: itemPrice,
        paymentRequestId: invoiceId,
        exams: [{
          name: e.name,
          urgent: e.urgent || false,
          category: e.category || 'Analyse',
          price: itemPrice,
          practitionerId: practitionerId,
          practitionerName: practitionerName
        }],
        createdAt: today.toISOString()
      }, user)));

      batch.set(doc(db, 'payment_requests', invoiceId), sanitizeData(stampTenantData({
        id: invoiceId,
        visite_id: patient?.visite_id || '',
        labRequestId,
        patientId: patient?.id || 'unknown',
        patientName: `${patient?.lastName || ''} ${patient?.firstName || ''}`.trim() || patient?.nom || 'Patient',
        requestingService: 'Consultation',
        sourceModule: 'Consultation',
        type: 'LABORATOIRE',
        items: [{
          id: `item-exam-${labRequestId}-0`,
          name: `Examen Lab : ${e.name}`,
          quantity: 1,
          unitPrice: itemPrice,
          totalPrice: itemPrice,
          practitionerId: practitionerId,
          practitionerName: practitionerName,
          practitionerRole: user?.role || 'MEDECIN'
        }],
        totalAmount: itemPrice,
        amountPaid: 0,
        status: itemPrice <= 0 ? 'PAID' : 'PENDING',
        createdAt: today.toISOString(),
        createdBy: practitionerName,
        createdById: practitionerId,
        practitionerId: practitionerId,
        practitionerName: practitionerName,
        practitionerRole: user?.role || 'MEDECIN',
        requestedBy: practitionerName,
        requestedById: practitionerId
      }, user)));
      await batch.commit();

      // Update local item status
      setExamensDemandes(prev => {
        const next = prev.map((it, i) => i === idx ? { ...it, isTransmitted: true, status: 'payé' as const } : it);
        if (next.every(it => it.isTransmitted)) {
          setIsExamsTransmitted(true);
        }
        return next;
      });

      window.dispatchEvent(new CustomEvent('app-notification', { 
        detail: `✓ Examen "${e.name}" transmis au Laboratoire et à la Caisse.` 
      }));
    } catch (err) {
      console.error("Single exam transmit error:", err);
      alert("Erreur lors de la transmission de l'examen");
    }
  };

  const handleTransmitAllPendingOrders = async () => {
    let transmittedCount = 0;
    const today = new Date();
    const dateStr = today.toLocaleDateString('fr-FR');
    const timeStr = today.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
    const practitionerName = user?.name || user?.username || 'Dr. Sarr';
    const practitionerId = user?.id || '';

    // 1. Transmit Prescriptions if not sent
    const unsentPrescriptions = prescriptions.filter(p => !p.isTransmitted);
    if (unsentPrescriptions.length > 0) {
      try {
        const uniquePrescriptions = Array.from(
          unsentPrescriptions.reduce((map, p: any) => {
            const key = (p.name || '').trim().toLowerCase();
            if (key && !map.has(key)) map.set(key, p);
            return map;
          }, new Map<string, any>()).values()
        );

        const prescriptionId = `ORD-${Math.floor(Math.random() * 1000000)}`;
        await setDoc(doc(db, 'pending_prescriptions', prescriptionId), sanitizeData(stampTenantData({
          id: prescriptionId,
          patientId: patient?.id || 'unknown',
          patient: `${patient?.lastName || ''} ${patient?.firstName || ''}`.trim() || patient?.nom || 'Patient',
          doctor: practitionerName,
          doctorName: practitionerName,
          doctorId: practitionerId,
          prescriberId: practitionerId,
          prescriberName: practitionerName,
          practitionerId: practitionerId,
          practitionerName: practitionerName,
          practitionerRole: user?.role || 'MEDECIN',
          date: dateStr,
          items: uniquePrescriptions
            .filter((p: any) => !p.est_externe && !p.isExternal)
            .map((p: any) => ({
              produit_id: p.produit_id || p.medicationId || p.id || null,
              medicationId: p.produit_id || p.medicationId || p.id || null,
              name: p.name,
              quantity: Math.max(1, Number(p.quantity) || 1),
              posology: p.posologie || 'Selon prescription',
              price: Number(p.price ?? 0),
              practitionerId: practitionerId,
              practitionerName: practitionerName
            })),
          createdAt: today.toISOString(),
          status: 'pending',
          statut: 'EN_ATTENTE_PHARMACIE'
        }, user)));

        // Medications route ONLY to Pharmacie first; Caisse lines are created upon Pharmacie validation
        setIsPrescriptionTransmitted(true);
        setPrescriptions(prev => prev.map(p => (p.est_externe || p.isExternal ? p : { ...p, isTransmitted: true })));
        transmittedCount++;
      } catch (err) {
        console.error("Auto prescription transmit error:", err);
      }
    }

    // 2. Transmit Lab Exams if not sent (strictly excluding external/hors-labo exams)
    const unsentExams = examensDemandes.filter(e => !e.isTransmitted && !e.est_externe && !e.isExternal);
    if (unsentExams.length > 0) {
      try {
        let uniqueExams = Array.from(
          unsentExams.reduce((map, e: any) => {
            const key = (e.name || '').trim().toLowerCase();
            if (key && !map.has(key)) map.set(key, e);
            return map;
          }, new Map<string, any>()).values()
        );

        // Deduplicate against already-transmitted lab_requests for this patient & visit
        if (patient?.id && patient?.visite_id) {
          try {
            const existingLabSnap = await getDocs(
              query(
                collection(db, 'lab_requests'),
                where('patientId', '==', patient.id),
                where('visite_id', '==', patient.visite_id)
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
            uniqueExams = uniqueExams.filter(
              (e: any) => !alreadySentExamNames.has(String(e.name || '').trim().toLowerCase())
            );
          } catch (dedupErr) {
            console.warn('Lab deduplication check failed, proceeding:', dedupErr);
          }
        }

        if (uniqueExams.length > 0) {
        const labRequestId = `LAB-${Math.floor(Math.random() * 1000000)}`;
        const invoiceItems = uniqueExams.map((e: any, idx: number) => {
          const itemPrice = Number(e.price ?? 2500);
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

        // Atomic batch: lab_requests + payment_requests always commit together
        const batch = writeBatch(db);
        batch.set(doc(db, 'lab_requests', labRequestId), sanitizeData(stampTenantData({
          id: labRequestId,
          visite_id: patient?.visite_id || '',
          patientId: patient?.id || 'unknown',
          patientName: `${patient?.lastName || ''} ${patient?.firstName || ''}`.trim() || patient?.nom || 'Patient',
          consultationId: patient?.consultationId || `CONS-${Math.floor(Math.random() * 1000000)}`,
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
          billingStatus: totalAmount <= 0 ? 'exonéré' : 'pending',
          totalAmount,
          paymentRequestId: invoiceId,
          exams: uniqueExams.map((e: any) => ({
            name: e.name,
            urgent: e.urgent || false,
            category: e.category || 'Analyse',
            price: Number(e.price ?? 2500),
            practitionerId: practitionerId,
            practitionerName: practitionerName
          })),
          createdAt: today.toISOString()
        }, user)));

        batch.set(doc(db, 'payment_requests', invoiceId), sanitizeData(stampTenantData({
          id: invoiceId,
          visite_id: patient?.visite_id || '',
          labRequestId,
          patientId: patient?.id || 'unknown',
          patientName: `${patient?.lastName || ''} ${patient?.firstName || ''}`.trim() || patient?.nom || 'Patient',
          requestingService: 'Consultation',
          sourceModule: 'Consultation',
          type: 'LABORATOIRE',
          items: invoiceItems,
          totalAmount: totalAmount,
          amountPaid: 0,
          status: totalAmount <= 0 ? 'PAID' : 'PENDING',
          createdAt: today.toISOString(),
          createdBy: practitionerName,
          createdById: practitionerId,
          practitionerId: practitionerId,
          practitionerName: practitionerName,
          practitionerRole: user?.role || 'MEDECIN',
          requestedBy: practitionerName,
          requestedById: practitionerId
        }, user)));
        await batch.commit();

        setIsExamsTransmitted(true);
        setExamensDemandes(prev => prev.map(e => ({ ...e, isTransmitted: true, status: 'payé' as const })));
        transmittedCount++;
        } else {
          setIsExamsTransmitted(true);
          setExamensDemandes(prev => prev.map(e => ({ ...e, isTransmitted: true })));
        }
      } catch (err) {
        console.error("Auto exams transmit error:", err);
      }
    }

    if (transmittedCount > 0) {
      window.dispatchEvent(new CustomEvent('app-notification', { 
        detail: `✓ Examens et Ordonnances transmis automatiquement à la Pharmacie, au Laboratoire et à la Caisse.` 
      }));
    }
  };

  const handleTransmitAndProceed = async () => {
    await handleTransmitAllPendingOrders();
    if (unsentPendingAction === 'CLOTURER') {
      executeCloturer();
    } else {
      executeClose();
    }
  };

  const handleForceProceedWithoutSending = () => {
    if (unsentPendingAction === 'CLOTURER') {
      executeCloturer();
    } else {
      executeClose();
    }
  };

  const handleTriggerCloturer = () => {
    // Open the Single Unified Closing Modal directly (no sequential pre-send warning modal)
    // All clinical notes, prescriptions, lab orders, and billing folios are reviewed & dispatched atomically in one step.
    executeCloturer();
  };

  const handleTriggerSendPrescription = () => {
    if (isSubmittingPrescrRef.current || isPrescriptionTransmitted) return;
    isSubmittingPrescrRef.current = true;
    setTimeout(() => { isSubmittingPrescrRef.current = false; }, 2000);

    if (onSendPrescription) {
      onSendPrescription({
        mode,
        motif,
        symptoms,
        antecedents,
        constantes,
        etatGeneral,
        examenAppareils,
        hypotheses,
        examensDemandes,
        prescriptions,
        orientation,
        observation
      });
      setIsPrescriptionTransmitted(true);
    }
  };

  const handleTriggerSendExams = () => {
    if (isSubmittingExamsRef.current || isExamsTransmitted) return;
    isSubmittingExamsRef.current = true;
    setTimeout(() => { isSubmittingExamsRef.current = false; }, 2000);

    if (onSendExams) {
      onSendExams({
        mode,
        motif,
        symptoms,
        antecedents,
        constantes,
        etatGeneral,
        examenAppareils,
        hypotheses,
        examensDemandes,
        prescriptions,
        orientation,
        observation
      });
      setIsExamsTransmitted(true);
    }
  };

  useEffect(() => {
    const handleSaveDraftEv = () => {
      handleSave();
    };
    const handleCloturerEv = () => {
      handleTriggerCloturer();
    };
    const handleSendPrescriptionEv = () => {
      handleTriggerSendPrescription();
    };
    const handleSendExamsEv = () => {
      handleTriggerSendExams();
    };

    window.addEventListener('trigger-consultation-save-draft', handleSaveDraftEv);
    window.addEventListener('trigger-consultation-cloturer', handleCloturerEv);
    window.addEventListener('trigger-consultation-send-prescription', handleSendPrescriptionEv);
    window.addEventListener('trigger-consultation-send-exams', handleSendExamsEv);

    return () => {
      window.removeEventListener('trigger-consultation-save-draft', handleSaveDraftEv);
      window.removeEventListener('trigger-consultation-cloturer', handleCloturerEv);
      window.removeEventListener('trigger-consultation-send-prescription', handleSendPrescriptionEv);
      window.removeEventListener('trigger-consultation-send-exams', handleSendExamsEv);
    };
  }, [mode, motif, symptoms, antecedents, constantes, etatGeneral, examenAppareils, hypotheses, examensDemandes, prescriptions, orientation, observation, onSave, onCloturer, onSendPrescription, onSendExams, isPrescriptionTransmitted, isExamsTransmitted]);

  const handleClose = () => {
    // Unsent orders guardrail check on exit
    const hasUnsentPrescr = prescriptions.length > 0 && !isPrescriptionTransmitted;
    const hasUnsentEx = examensDemandes.length > 0 && !isExamsTransmitted;

    if (hasUnsentPrescr || hasUnsentEx) {
      setUnsentPendingAction('EXIT');
      setShowUnsentWarningModal(true);
      return;
    }

    executeClose();
  };






  if (!mode) {
    const specialtiesList = [
      {
        id: 'medecine_generale',
        label: 'Médecine Générale',
        desc: 'Suivi de l\'adulte, pathologies générales, aiguës et chroniques.',
        icon: Stethoscope,
        color: 'text-indigo-600 border-indigo-100',
        bg: 'bg-indigo-50/60',
        border: 'hover:border-indigo-500 hover:bg-indigo-50/10 hover:shadow-indigo-500/5',
        badge: 'Médecine Interne'
      },
      {
        id: 'pediatrie',
        label: 'Pédiatrie',
        desc: 'Développement de l\'enfant, croissance et pathologies pédiatriques.',
        icon: Baby,
        color: 'text-purple-600 border-purple-100',
        bg: 'bg-purple-50/60',
        border: 'hover:border-purple-500 hover:bg-purple-50/10 hover:shadow-purple-500/5',
        badge: 'Moins de 15 ans'
      },
      {
        id: 'gynecologie',
        label: 'Gynécologie',
        desc: 'Santé de la femme, dépistages gynécologiques et contraception.',
        icon: Heart,
        color: 'text-rose-600 border-rose-100',
        bg: 'bg-rose-50/60',
        border: 'hover:border-rose-500 hover:bg-rose-50/10 hover:shadow-rose-500/5',
        badge: 'Gynécologie Médicale'
      },
      {
        id: 'obstetrique',
        label: 'Obstétrique',
        desc: 'Suivi de grossesse, consultations prénatales (CPN) et maternité.',
        icon: Activity,
        color: 'text-pink-600 border-pink-100',
        bg: 'bg-pink-50/60',
        border: 'hover:border-pink-500 hover:bg-pink-50/10 hover:shadow-pink-500/5',
        badge: 'Grossesse & CPN'
      },
      {
        id: 'chirurgie',
        label: 'Chirurgie',
        desc: 'Évaluation pré/post-opératoire et actes de petite chirurgie.',
        icon: Scissors,
        color: 'text-teal-600 border-teal-100',
        bg: 'bg-teal-50/60',
        border: 'hover:border-teal-500 hover:bg-teal-50/10 hover:shadow-teal-500/5',
        badge: 'Consultation Chirurgicale'
      },
      {
        id: 'traumatologie',
        label: 'Traumatologie',
        desc: 'Pathologies osseuses, musculaires et traumatologie aiguë.',
        icon: Activity,
        color: 'text-amber-600 border-amber-100',
        bg: 'bg-amber-50/60',
        border: 'hover:border-amber-500 hover:bg-amber-50/10 hover:shadow-amber-500/5',
        badge: 'Appareil Locomoteur'
      }
    ];

    return (
      <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-md z-50 flex items-center justify-center p-4">
        <div className="bg-white rounded-[32px] shadow-2xl w-full max-w-4xl max-h-[90vh] flex flex-col p-8 border border-slate-150 overflow-hidden animate-in zoom-in-95 duration-300">
          
          {/* Header */}
          <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 mb-6 pb-6 border-b border-slate-100 shrink-0">
            <div>
              <span className="inline-flex items-center gap-1.5 bg-blue-50 text-blue-700 border border-blue-100 px-3 py-1 rounded-full text-[10px] font-black uppercase tracking-wider mb-2">
                <Activity size={12} /> Espace Clinique
              </span>
              <h2 className="text-2xl font-black text-slate-900 tracking-tight">Configuration de la consultation</h2>
              <p className="text-xs text-slate-500 font-semibold italic mt-0.5">Veuillez sélectionner le type de consultation adapté pour ce patient.</p>
            </div>
          </div>

          {/* Grid of Specialties - Scrollable Area */}
          <div className="flex-1 overflow-y-auto pr-2 min-h-0 py-2 custom-scrollbar">
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
              {specialtiesList.map(m => {
                const IconComponent = m.icon;
                return (
                  <button
                    key={m.id}
                    onClick={() => setMode(m.id as ConsultationMode)}
                    className={`group relative p-6 rounded-2xl border border-slate-200/80 bg-white transition-all duration-300 flex flex-col items-start text-left cursor-pointer ${m.border}`}
                  >
                    {/* Badge top right */}
                    <span className="absolute top-4 right-4 bg-slate-100 group-hover:bg-white text-slate-500 text-[8px] font-black uppercase tracking-wider px-2 py-0.5 rounded-md transition-colors">
                      {m.badge}
                    </span>

                    {/* Icon wrapper */}
                    <div className={`w-12 h-12 rounded-xl flex items-center justify-center mb-4 border transition-all ${m.bg} ${m.color} group-hover:scale-110`}>
                      <IconComponent size={24} />
                    </div>

                    {/* Text details */}
                    <h3 className="font-extrabold text-slate-900 group-hover:text-blue-600 transition-colors text-base mb-1.5">{m.label}</h3>
                    <p className="text-xs text-slate-500 font-semibold leading-relaxed mb-2">{m.desc}</p>
                    
                    {/* Dynamic action link indicator */}
                    <div className="flex items-center gap-1 text-[10px] font-black uppercase tracking-wider text-blue-600 opacity-0 group-hover:opacity-100 transition-all duration-300 mt-auto pt-1">
                      Sélectionner <ChevronRight size={12} className="translate-x-0 group-hover:translate-x-1 transition-transform" />
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Footer Actions */}
          <div className="mt-6 pt-6 border-t border-slate-100 flex justify-between items-center shrink-0">
            <p className="text-[10px] text-slate-400 font-extrabold uppercase tracking-widest">SIH Hospitalier v3.5</p>
            <button 
              onClick={handleClose} 
              className="px-6 py-2.5 bg-slate-50 hover:bg-slate-100 text-slate-600 border border-slate-200/60 rounded-xl font-bold text-xs uppercase tracking-wider transition-all"
            >
              Annuler & Fermer
            </button>
          </div>

        </div>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 bg-slate-950/65 backdrop-blur-sm z-50 flex items-center justify-center p-2 sm:p-3 overflow-hidden animate-in fade-in duration-150">
      <div className="bg-white rounded-2xl shadow-2xl w-[98vw] h-[96vh] max-w-[1600px] flex flex-col overflow-hidden border border-slate-200/90">
        {/* Compact Single-Row Header */}
        <div className="px-4 py-2.5 border-b border-slate-200/80 flex justify-between items-center bg-slate-50/80 shrink-0 gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2.5 flex-wrap">
              <h2 className="text-base sm:text-lg font-black text-slate-900 flex items-center gap-2">
                <Activity size={18} className="text-blue-600" /> Consultation Médicale
              </h2>
              {onChangeSimplifiedMode && (
                <div className="inline-flex items-center p-0.5 rounded-xl bg-slate-200/80 border border-slate-300/70">
                  <button
                    type="button"
                    onClick={() => onChangeSimplifiedMode(true)}
                    className={`flex items-center gap-1 px-2.5 py-1 rounded-lg text-[10px] font-black uppercase tracking-wider transition-all cursor-pointer ${
                      simplifiedMode
                        ? 'bg-blue-600 text-white shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <Zap size={11} /> Simplifiée
                  </button>
                  <button
                    type="button"
                    onClick={() => onChangeSimplifiedMode(false)}
                    className={`flex items-center gap-1 px-2.5 py-1 rounded-lg text-[10px] font-black uppercase tracking-wider transition-all cursor-pointer ${
                      !simplifiedMode
                        ? 'bg-slate-900 text-white shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <ClipboardList size={11} /> Structurée
                  </button>
                </div>
              )}
              {isReadOnly ? (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-amber-100/80 text-amber-900 text-[10px] font-black uppercase tracking-wider rounded-md border border-amber-300">
                  <Lock size={11} className="text-amber-700" /> Dossier Clôturé & Scellé
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 px-2 py-0.5 bg-emerald-50 text-emerald-700 text-[10px] font-black uppercase tracking-wider rounded-md border border-emerald-200">
                  <span className={`w-1.5 h-1.5 rounded-full ${isAutoSaving ? 'bg-amber-500 animate-pulse' : 'bg-emerald-500'}`}></span>
                  {isAutoSaving ? 'Sauvegarde...' : lastAutoSavedAt ? `Auto-sauvegardé (${lastAutoSavedAt})` : 'Brouillon actif'}
                </span>
              )}
              <PaymentStatusBadge
                size="sm"
                status={resolvePaymentBadgeStatus({
                  item: patient,
                  paymentRequests: livePaymentRequests,
                  patientIds: [patient?.patientId, patient?.dmeId, patient?.id].filter(Boolean).map(String),
                  visiteId: patient?.visite_id,
                })}
              />
            </div>
            <p className="text-xs text-slate-500 font-medium mt-0.5 truncate">
              Patient: <span className="font-bold text-slate-800">{patient?.lastName} {patient?.firstName}</span> ({patient?.age || 35} ans) • Mode: <span className="uppercase text-blue-600 font-bold">{mode.replace('_', ' ')}</span>
            </p>
          </div>
          <button onClick={handleClose} className="p-2 hover:bg-slate-200/80 rounded-xl transition-colors text-slate-500 cursor-pointer shrink-0" title="Fermer la consultation">
            <X size={18} />
          </button>
        </div>

        {/* Slim Medico-Legal Lock Notice (Read-Only) */}
        {isReadOnly && (
          <div className="bg-amber-50/90 border-b border-amber-200/80 px-4 py-1.5 flex items-center gap-2 text-[11px] text-amber-900 font-medium shrink-0">
            <Lock size={13} className="text-amber-700 shrink-0" />
            <span className="truncate">
              <strong className="font-black uppercase tracking-wide text-amber-950 mr-1.5">Lecture seule :</strong>
              Observations, diagnostics et ordonnances scellés. Utilisez « Ajouter un Addendum » en bas pour consigner un fait nouveau.
            </span>
          </div>
        )}

        {/* Main Content — Stepper (~18%) + Primary Clinical Workspace (~82%) */}
        <div className="flex flex-1 overflow-hidden min-h-0">
          {/* Slim Sidebar Stepper */}
          <div className="w-44 md:w-52 bg-slate-50/80 border-r border-slate-200/80 p-2.5 shrink-0 flex flex-col justify-between overflow-y-auto custom-scrollbar select-none">
            <div>
              <div className="px-2 py-1.5 mb-2.5 border-b border-slate-200/60 flex items-center justify-between">
                <div className="flex items-center gap-1.5 text-[10px] font-black uppercase tracking-wider text-slate-600">
                  {simplifiedMode ? (
                    <>
                      <Zap size={12} className="text-blue-600" />
                      <span>Mode Simplifié</span>
                    </>
                  ) : (
                    <>
                      <Lock size={12} className="text-blue-600" />
                      <span>Parcours Séquentiel</span>
                    </>
                  )}
                </div>
                <span className="text-[10px] font-black text-blue-600 bg-blue-50 border border-blue-100 px-1.5 py-0.5 rounded-md">
                  {tabs.findIndex(t => t.id === activeTab) + 1}/{tabs.length}
                </span>
              </div>

              <div className="space-y-1.5">
                {tabs.map((tab, idx) => {
                  const currentIdx = tabs.findIndex(t => t.id === activeTab);
                  const isCurrent = activeTab === tab.id;
                  const isPast = idx < currentIdx;

                  return (
                    <div
                      key={tab.id}
                      onClick={() => {
                        if (simplifiedMode) setActiveTab(tab.id);
                      }}
                      className={`w-full flex items-center justify-between px-3 py-2.5 rounded-xl text-xs font-bold transition-all select-none ${
                        simplifiedMode
                          ? 'cursor-pointer hover:bg-blue-50/80'
                          : 'pointer-events-none cursor-default'
                      } ${
                        isCurrent
                          ? 'bg-blue-600 text-white shadow-md shadow-blue-600/20 ring-2 ring-blue-400/40'
                          : isPast
                          ? 'bg-emerald-50/90 text-emerald-900 border border-emerald-200/70'
                          : simplifiedMode
                          ? 'text-slate-700 bg-white border border-slate-200/80'
                          : 'text-slate-400 bg-white/70 border border-slate-150/70 opacity-60'
                      }`}
                      title={`Étape ${idx + 1}: ${tab.label}`}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <div className={`w-5 h-5 rounded-lg flex items-center justify-center text-[10px] font-black shrink-0 ${
                          isCurrent 
                            ? 'bg-white/20 text-white' 
                            : isPast 
                            ? 'bg-emerald-600 text-white' 
                            : 'bg-slate-200 text-slate-500'
                        }`}>
                          {isPast ? '✓' : idx + 1}
                        </div>
                        <span className="truncate">{tab.label}</span>
                      </div>

                      {isPast ? (
                        <Check size={13} className="text-emerald-600 shrink-0 stroke-[3]" />
                      ) : isCurrent ? (
                        <ChevronRight size={13} className="text-white shrink-0 animate-pulse" />
                      ) : simplifiedMode ? (
                        <ChevronRight size={12} className="text-slate-400 shrink-0" />
                      ) : (
                        <Lock size={11} className="text-slate-300 shrink-0" />
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="p-2.5 bg-blue-50/70 border border-blue-100 rounded-xl mt-3">
              <p className="text-[10px] font-black uppercase tracking-wider text-blue-900 flex items-center gap-1">
                {simplifiedMode ? <Zap size={12} className="text-blue-600" /> : <ShieldCheck size={12} className="text-blue-600" />}
                {simplifiedMode ? 'Navigation Libre' : 'Flux Séquentiel'}
              </p>
              <p className="text-[10px] text-blue-800/80 font-medium mt-0.5 leading-snug">
                {simplifiedMode
                  ? 'Accès direct aux 4 étapes essentielles (Motif & Observations, Diagnostic, Examens, Ordonnance).'
                  : 'Progressez étape par étape avec les boutons « Précédent » et « Suivant » ci-dessous.'}
              </p>
            </div>
          </div>

          {/* Tab Content */}
          <div
            ref={workspaceScrollRef}
            onScroll={checkCurrentTabScrollCompletion}
            className="flex-1 overflow-y-auto p-8 bg-white"
          >
            {activeTab === 'motif' && simplifiedMode && (
              <div className="space-y-6 animate-in fade-in">
                <div className="space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-2">
                    <h3 className="text-lg font-black text-slate-800">1. Motif de consultation</h3>
                    <VoiceDictationButton
                      currentValue={motif}
                      fieldLabel="Motif de consultation"
                      onTranscript={(text) => setMotif(text)}
                    />
                  </div>
                  <SmartAutocompleteInput
                    domain="motif"
                    hospitalId={activeTenantId}
                    value={motif}
                    onValueChange={(val) => setMotif(val)}
                    placeholder="Saisissez ou dictez le motif de consultation (Tab pour autocompléter)..."
                    className="w-full p-3.5 border border-slate-200 rounded-xl outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 transition-all font-semibold bg-white text-sm"
                  />
                </div>

                <div className="space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-2">
                    <h3 className="text-lg font-black text-slate-800">2. Observations cliniques</h3>
                    <VoiceDictationButton
                      currentValue={observation}
                      fieldLabel="Observations cliniques"
                      onTranscript={(text) => setObservation(text)}
                    />
                  </div>
                  <SmartAutocompleteTextarea
                    domain="observation"
                    hospitalId={activeTenantId}
                    value={observation}
                    onValueChange={(val) => setObservation(val)}
                    rows={8}
                    placeholder="Saisissez ou dictez librement l'anamnèse, l'examen clinique et vos observations..."
                    className="w-full p-3.5 border border-slate-200 rounded-xl outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 transition-all font-medium bg-white text-sm leading-relaxed resize-y min-h-[180px]"
                  />
                </div>

                <div className="pt-2 flex justify-end">
                  <button
                    type="button"
                    onClick={() => setActiveTab('raisonnement')}
                    className="px-6 py-3 bg-blue-600 text-white hover:bg-blue-700 rounded-xl font-bold flex items-center gap-2 shadow-lg hover:shadow-blue-500/25 transition-all cursor-pointer"
                  >
                    Continuer vers Diagnostic <ChevronRight size={18} />
                  </button>
                </div>
              </div>
            )}

            {activeTab === 'motif' && !simplifiedMode && (
              <div className="space-y-8 animate-in fade-in">
                <div>
                  <h3 className="text-lg font-black text-slate-800 border-b pb-2 mb-4">A. Sélection de symptômes</h3>
                  
                  <div className="space-y-6">
                    {/* Search & Custom Add */}
                    <div className="flex items-center gap-2">
                       <SmartAutocompleteInput
                         domain="motif"
                         hospitalId={activeTenantId}
                         value={symptomSearch}
                         onValueChange={(val) => setSymptomSearch(val)}
                         placeholder="Rechercher un symptôme ou saisir un motif (Tab pour compléter)..."
                         className="w-full p-3 border border-slate-200 rounded-xl outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500 transition-all font-semibold bg-white"
                         wrapperClassName="flex-1"
                       />
                       {symptomSearch && !symptom_catalog.some(s => (s?.label || '').toLowerCase() === symptomSearch.toLowerCase()) && ![...customSymptoms].some(s => (s || '').toLowerCase() === symptomSearch.toLowerCase()) && (
                         <button 
                           onClick={() => {
                             if (!customSymptoms.includes(symptomSearch)) {
                               setCustomSymptoms([...customSymptoms, symptomSearch]);
                             }
                             toggleSymptom(symptomSearch);
                             setSymptomSearch('');
                           }}
                           className="px-4 py-3 bg-blue-50 text-blue-700 font-bold rounded-xl whitespace-nowrap hover:bg-blue-100"
                         >
                           + Ajouter personnalisé
                         </button>
                       )}
                    </div>

                    {/* Limits Alert */}
                    {motifSymptoms.length >= 3 && (
                      <p className="text-sm font-bold text-amber-600 flex items-center gap-2 bg-amber-50 p-3 rounded-xl border border-amber-100">
                        <AlertCircle size={16} /> Maximum 3 symptômes autorisés pour structurer le motif principal
                      </p>
                    )}

                    {/* Quick Access Layers: Favorites and Recents */}
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      {/* Favorites */}
                      <div className="p-4 bg-amber-50/40 rounded-2xl border border-amber-100/50">
                        <p className="text-[10px] font-black uppercase tracking-widest text-amber-600 mb-2">Symptômes Favoris ★</p>
                        <div className="flex flex-wrap gap-2">
                          {symptomFavorites.map(fav => {
                            const isSelected = motifSymptoms.includes(fav);
                            return (
                              <div key={fav} className="flex gap-1">
                                <button
                                  type="button"
                                  onClick={() => toggleSymptom(fav)}
                                  className={`px-3 py-1.5 text-xs font-bold rounded-lg border transition-all ${
                                    isSelected 
                                      ? 'bg-amber-500 text-white border-amber-500 shadow-sm'
                                      : 'bg-white text-slate-600 border-slate-200 hover:bg-amber-50'
                                  }`}
                                  disabled={!isSelected && motifSymptoms.length >= 3}
                                >
                                  {fav}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setSymptomFavorites(prev => {
                                      const updated = prev.filter(f => f !== fav);
                                      localStorage.setItem('symptom_favs', JSON.stringify(updated));
                                      return updated;
                                    });
                                  }}
                                  className="text-slate-300 hover:text-rose-500 text-xs px-1"
                                >
                                  ×
                                </button>
                              </div>
                            );
                          })}
                          {symptomFavorites.length === 0 && <p className="text-[11px] text-slate-400 italic">Aucun symptôme favori.</p>}
                        </div>
                      </div>

                      {/* Recents */}
                      <div className="p-4 bg-slate-50 rounded-2xl border border-slate-100">
                        <p className="text-[10px] font-black uppercase tracking-widest text-slate-500 mb-2">Sélections Récentes ↻</p>
                        <div className="flex flex-wrap gap-2">
                          {symptomRecents.map(rec => {
                            const isSelected = motifSymptoms.includes(rec);
                            return (
                              <button
                                key={rec}
                                type="button"
                                onClick={() => toggleSymptom(rec)}
                                className={`px-2.5 py-1.5 text-xs font-bold rounded-lg border transition-all ${
                                  isSelected 
                                    ? 'bg-blue-600 text-white border-blue-600 shadow-sm'
                                    : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
                                }`}
                                disabled={!isSelected && motifSymptoms.length >= 3}
                              >
                                {rec}
                              </button>
                            );
                          })}
                          {symptomRecents.length === 0 && <p className="text-[11px] text-slate-400 italic">Aucune sélection récente.</p>}
                        </div>
                      </div>
                    </div>

                    {/* System tabs selector */}
                    <div>
                      <p className="text-[10px] font-black uppercase tracking-widest text-slate-400 mb-2">Trier par système anatomique</p>
                      <div className="flex flex-wrap gap-1.5 border-b pb-3 mb-3">
                        {['Tous', 'Général', 'Respiratoire', 'Digestif', 'Neurologique', 'Gynécologique', 'Cardio-vasculaire', 'Uro-néphrologique', 'Autre'].map(sys => (
                          <button
                            key={sys}
                            type="button"
                            onClick={() => setSymptomSystemFilter(sys)}
                            className={`px-3 py-1 text-xs font-black rounded-lg transition-all ${
                              symptomSystemFilter === sys 
                                ? 'bg-slate-900 text-white' 
                                : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                            }`}
                          >
                            {sys}
                          </button>
                        ))}
                      </div>

                      {/* Symptom list from catalog */}
                      <div className="flex flex-wrap gap-2 max-h-[160px] overflow-y-auto p-2 border border-slate-100 rounded-2xl bg-slate-50/50">
                        {symptom_catalog
                          .filter(sc => {
                            // System filter
                            if (symptomSystemFilter !== 'Tous' && sc.category !== symptomSystemFilter) return false;
                            // Search query filter
                            if (symptomSearch && !(sc.label || '').toLowerCase().includes(symptomSearch.toLowerCase())) return false;
                            return true;
                          })
                          .map(sc => {
                            const isSelected = motifSymptoms.includes(sc.label);
                            const isFav = symptomFavorites.includes(sc.label);
                            return (
                              <div key={sc.label} className="flex bg-white rounded-xl border border-slate-200/60 shadow-xs hover:border-blue-200 transition-all">
                                <button 
                                  type="button" 
                                  onClick={() => toggleSymptom(sc.label)}
                                  className={`pl-3 pr-2 py-1.5 text-xs font-bold rounded-l-xl transition-all ${
                                    isSelected 
                                      ? 'bg-blue-600 text-white'
                                      : 'text-slate-600 hover:bg-slate-50'
                                  }`}
                                  disabled={!isSelected && motifSymptoms.length >= 3}
                                >
                                  {sc.label}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setSymptomFavorites(prev => {
                                      const updated = prev.includes(sc.label)
                                        ? prev.filter(f => f !== sc.label)
                                        : [...prev, sc.label];
                                      localStorage.setItem('symptom_favs', JSON.stringify(updated));
                                      return updated;
                                    });
                                  }}
                                  className="px-2 border-l border-slate-100 hover:bg-amber-50 hover:text-amber-500 rounded-r-xl transition-all text-xs font-bold"
                                >
                                  {isFav ? '★' : '☆'}
                                </button>
                              </div>
                            )
                          })}
                      </div>
                    </div>
                  </div>
                </div>

                <div>
                  <h3 className="text-lg font-black text-slate-800 border-b pb-2 mb-4">B. Durée globale d'évolution</h3>
                  <div className="flex gap-4 items-center">
                    <input 
                      type="number"
                      min="1"
                      value={motifDuree}
                      onChange={e => setMotifDuree(e.target.value)}
                      placeholder="Ex: 3"
                      className="w-32 p-3 border border-slate-200 rounded-xl outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500 transition-all font-bold text-center"
                    />
                    <select 
                      value={motifUnite}
                      onChange={e => setMotifUnite(e.target.value)}
                      className="p-3 border border-slate-200 rounded-xl outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500 transition-all bg-white font-bold text-slate-700"
                    >
                      <option value="jours">Jours</option>
                      <option value="semaines">Semaines</option>
                    </select>
                  </div>
                  {showChroniqueAlert && (
                     <p className="text-sm font-bold text-amber-600 flex items-center gap-2 mt-3 p-3 bg-amber-50 rounded-xl border border-amber-100">
                        <AlertCircle size={16} /> Le motif de consultation correspond à une évolution chronique, vérifier la saisie.
                     </p>
                  )}
                </div>

                {motif && (
                  <div className="p-4 bg-slate-50 border border-slate-100 rounded-xl">
                    <p className="text-sm font-bold text-slate-700">Texte généré :</p>
                    <p className="text-slate-600 italic mt-1">{motif}</p>
                  </div>
                )}
                
                <div className="pt-4 flex justify-end">
                  <button 
                    onClick={() => setActiveTab('histoire')}
                    disabled={motifSymptoms.length === 0 || !motifDuree}
                    className={`px-6 py-3 rounded-xl font-bold flex items-center gap-2 ${
                      motifSymptoms.length > 0 && motifDuree
                        ? 'bg-blue-600 text-white hover:bg-blue-700 shadow-lg hover:shadow-blue-500/25'
                        : 'bg-slate-100 text-slate-400 cursor-not-allowed'
                    } transition-all`}
                  >
                    Continuer <ChevronRight size={20} />
                  </button>
                </div>
              </div>
            )}

            {activeTab === 'histoire' && (
              <div className="space-y-6 animate-in fade-in">
                <h3 className="text-lg font-black text-slate-800 border-b pb-2">Histoire de la maladie</h3>
                <div className="flex gap-2 mb-4">
                  <input 
                    type="text" 
                    placeholder="Ajouter un symptôme supplémentaire..." 
                    className="flex-1 p-3 border border-slate-200 rounded-xl outline-none"
                    onKeyDown={e => {
                      if (e.key === 'Enter' && e.currentTarget.value) {
                        setSymptoms([...symptoms, { name: e.currentTarget.value, characteristics: {} }]);
                        e.currentTarget.value = '';
                      }
                    }}
                  />
                </div>
                <div className="space-y-6">
                  {symptoms.map((s, i) => {
                    const charConfig = getCharacteristicsConfig(s.name);
                    return (
                      <div key={i} className="p-6 border border-slate-200 rounded-[24px] bg-white shadow-sm space-y-6 relative overflow-hidden">
                        <div className="absolute top-0 left-0 w-1 h-full bg-blue-500"></div>
                        <div className="flex justify-between items-center border-b border-slate-100 pb-3">
                          <h4 className="font-black text-slate-800 text-lg uppercase tracking-tight">
                            Symptôme {i + 1} : <span className="text-blue-600">{s.name}</span>
                          </h4>
                          <button onClick={() => setSymptoms(symptoms.filter((_, idx) => idx !== i))} className="text-rose-500 hover:bg-rose-50 p-2 rounded-xl transition-colors">
                            <X size={18} />
                          </button>
                        </div>

                        {/* Chronologie et Installation */}
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 bg-slate-50 p-4 rounded-2xl">
                          {i > 0 && (
                            <div>
                              <label className="text-[10px] font-bold text-slate-500 uppercase">Délai d'apparition</label>
                              <input 
                                type="text"
                                placeholder="ex: 2 jours plus tard"
                                value={s.delaiApparition || ''}
                                onChange={e => {
                                  const newSymp = [...symptoms];
                                  newSymp[i].delaiApparition = e.target.value;
                                  setSymptoms(newSymp);
                                }}
                                className="w-full p-3 text-sm border border-slate-200 rounded-xl outline-none focus:border-blue-500 font-medium"
                              />
                            </div>
                          )}
                          <div>
                            <label className="text-[10px] font-bold text-slate-500 uppercase block mb-1">Mode d'installation</label>
                            <div className="flex gap-2">
                              {['brutale', 'progressive'].map(mode => (
                                <button
                                  key={mode}
                                  onClick={() => {
                                    const newSymp = [...symptoms];
                                    newSymp[i].installation = mode;
                                    setSymptoms(newSymp);
                                  }}
                                  className={`flex-1 py-2 px-3 rounded-xl border text-sm font-bold capitalize transition-all ${
                                    s.installation === mode ? 'bg-blue-600 text-white border-blue-600 shadow-md' : 'bg-white text-slate-600 border-slate-200 hover:border-blue-300'
                                  }`}
                                >
                                  {mode}
                                </button>
                              ))}
                            </div>
                          </div>
                        </div>

                        {/* Caractéristiques cliniques */}
                        <div>
                          <h5 className="text-xs font-black text-slate-800 uppercase tracking-widest mb-3">Caractéristiques de {s.name}</h5>
                          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                            {charConfig.map(char => (
                              <div key={char.key}>
                                <label className="text-[10px] font-bold text-slate-500 uppercase">{char.label}</label>
                                {char.type === 'select' ? (
                                  <select
                                    value={s.characteristics[char.key] || ''}
                                    onChange={e => {
                                      const newSymp = [...symptoms];
                                      newSymp[i].characteristics[char.key] = e.target.value;
                                      setSymptoms(newSymp);
                                    }}
                                    className="w-full p-2.5 text-sm font-medium border border-slate-200 rounded-xl outline-none focus:border-blue-500 bg-white"
                                  >
                                    <option value="">Sélectionner</option>
                                    {(char.options || []).map(opt => <option key={opt} value={opt}>{opt}</option>)}
                                  </select>
                                ) : (
                                  <input 
                                    type={char.type}
                                    min={char.min}
                                    max={char.max}
                                    value={s.characteristics[char.key] || ''}
                                    onChange={e => {
                                      const newSymp = [...symptoms];
                                      newSymp[i].characteristics[char.key] = e.target.value;
                                      setSymptoms(newSymp);
                                    }}
                                    placeholder={`Saisir ${(char.label || '').toLowerCase()}`}
                                    className="w-full p-2.5 text-sm font-medium border border-slate-200 rounded-xl outline-none focus:border-blue-500"
                                  />
                                )}
                              </div>
                            ))}
                          </div>
                        </div>

                        {/* Conduite du patient */}
                        <div className="bg-slate-50 p-4 rounded-2xl border border-slate-100">
                          <h5 className="text-xs font-black text-slate-800 uppercase tracking-widest mb-3">Conduite du patient</h5>
                          <div className="flex flex-wrap gap-2 mb-4">
                            {['automédication', 'consultation', 'hospitalisation', 'abstention'].map(type => (
                              <button
                                key={type}
                                onClick={() => {
                                  const newSymp = [...symptoms];
                                  newSymp[i].conduiteType = type;
                                  if (!newSymp[i].conduiteDetails) newSymp[i].conduiteDetails = {};
                                  setSymptoms(newSymp);
                                }}
                                className={`px-4 py-2 rounded-xl border text-sm font-bold capitalize transition-all ${
                                  s.conduiteType === type ? 'bg-indigo-600 text-white border-indigo-600 shadow-md' : 'bg-white text-slate-600 border-slate-200 hover:border-indigo-300'
                                }`}
                              >
                                {type}
                              </button>
                            ))}
                          </div>

                          {s.conduiteType === 'automédication' && (
                            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                              {[
                                {k: 'medicament', l: 'Médicament'},
                                {k: 'dose', l: 'Dose (ex: 1g)'},
                                {k: 'frequence', l: 'Fréquence (ex: 3x/j)'},
                                {k: 'duree', l: 'Durée (ex: 2j)'}
                              ].map(f => (
                                <div key={f.k}>
                                  <label className="text-[10px] font-bold text-slate-500 uppercase">{f.l}</label>
                                  <input 
                                    type="text"
                                    value={s.conduiteDetails?.[f.k] || ''}
                                    onChange={e => {
                                      const newSymp = [...symptoms];
                                      newSymp[i].conduiteDetails[f.k] = e.target.value;
                                      setSymptoms(newSymp);
                                    }}
                                    className="w-full p-2 text-sm border border-slate-200 rounded-lg outline-none focus:border-indigo-500"
                                  />
                                </div>
                              ))}
                            </div>
                          )}

                          {(s.conduiteType === 'consultation' || s.conduiteType === 'hospitalisation') && (
                            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                              {[
                                {k: 'structure', l: 'Structure / Clinique'},
                                {k: 'traitementRecu', l: 'Traitement Reçu'},
                                {k: 'actesRealises', l: 'Actes Réalisés'}
                              ].map(f => (
                                <div key={f.k}>
                                  <label className="text-[10px] font-bold text-slate-500 uppercase">{f.l}</label>
                                  <input 
                                    type="text"
                                    value={s.conduiteDetails?.[f.k] || ''}
                                    onChange={e => {
                                      const newSymp = [...symptoms];
                                      newSymp[i].conduiteDetails[f.k] = e.target.value;
                                      setSymptoms(newSymp);
                                    }}
                                    className="w-full p-2 text-sm border border-slate-200 rounded-lg outline-none focus:border-indigo-500"
                                  />
                                </div>
                              ))}
                            </div>
                          )}
                        </div>

                        {/* Évolution */}
                        <div>
                          <label className="text-[10px] font-bold text-slate-500 uppercase block mb-2">Évolution du symptôme</label>
                          <div className="flex gap-2">
                            {['amélioration', 'persistance', 'aggravation'].map(evo => (
                              <button
                                key={evo}
                                onClick={() => {
                                  const newSymp = [...symptoms];
                                  newSymp[i].evolution = evo;
                                  setSymptoms(newSymp);
                                }}
                                className={`flex-1 py-2 px-3 rounded-xl border text-sm font-bold capitalize transition-all ${
                                  s.evolution === evo ? 'bg-amber-500 text-white border-amber-500 shadow-md' : 'bg-white text-slate-600 border-slate-200 hover:border-amber-300'
                                }`}
                              >
                                {evo}
                              </button>
                            ))}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                  
                  {symptoms.length > 0 && hmaText && (
                    <div className="mt-8 p-6 bg-blue-50 border border-blue-100 rounded-[24px]">
                       <h4 className="font-black text-blue-900 text-sm uppercase tracking-widest mb-2 flex items-center gap-2">
                         <FileText size={16} /> Texte généré de l'HMA
                       </h4>
                       <p className="text-blue-800 leading-relaxed bg-white/50 p-4 rounded-xl border border-blue-100/50">{hmaText}</p>
                    </div>
                  )}

                  <div className="pt-4 flex justify-end">
                    <button 
                      onClick={() => setActiveTab('antecedents')}
                      disabled={symptoms.some(s => !s.evolution || !s.installation)}
                      className={`px-6 py-3 rounded-xl font-bold flex items-center gap-2 ${
                        symptoms.every(s => s.evolution && s.installation)
                          ? 'bg-blue-600 text-white hover:bg-blue-700 shadow-lg hover:shadow-blue-500/25'
                          : 'bg-slate-100 text-slate-400 cursor-not-allowed'
                      } transition-all`}
                    >
                      Continuer <ChevronRight size={20} />
                    </button>
                  </div>

                </div>
              </div>
            )}

            {activeTab === 'antecedents' && (
              <div className="space-y-10 animate-in fade-in pb-10">
                <div className="border-b border-slate-100 pb-4">
                  <h3 className="text-2xl font-black text-slate-800 flex items-center gap-2">
                    <FileText className="text-blue-600" size={24} /> Antécédents
                  </h3>
                  <p className="text-sm text-slate-500 font-medium mt-1">Renseignez l'historique médical personnel et familial du patient.</p>
                </div>

                {/* Section Personnels */}
                <div className="space-y-6">
                  <div className="flex items-center gap-3">
                    <div className="h-8 w-1 bg-blue-600 rounded-full"></div>
                    <h4 className="text-lg font-black text-slate-800 uppercase tracking-tight">I. Antécédents Personnels</h4>
                  </div>
                  
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
                    {/* Médicaux */}
                    <div className="bg-slate-50 p-6 rounded-[24px] border border-slate-100 space-y-4 hover:shadow-md transition-all">
                      <div className="flex justify-between items-center">
                        <label className="text-xs font-black text-slate-500 uppercase tracking-widest">A. Médicaux</label>
                        <VoiceDictationButton
                          currentValue={antecedents.personnels.medicaux}
                          onTranscript={text => setAntecedents({...antecedents, personnels: {...antecedents.personnels, medicaux: text}})}
                          fieldLabel="Antécédents Médicaux"
                        />
                      </div>
                      <textarea
                        value={antecedents.personnels.medicaux}
                        onChange={e => setAntecedents({...antecedents, personnels: {...antecedents.personnels, medicaux: e.target.value}})}
                        className="w-full p-4 border-2 border-slate-200 rounded-xl outline-none focus:border-blue-500 bg-white min-h-[100px] text-sm font-medium transition-all"
                        placeholder="Pathologies chroniques, hospitalisations antérieures..."
                      />
                    </div>

                    {/* Chirurgicaux */}
                    <div className="bg-slate-50 p-6 rounded-[24px] border border-slate-100 space-y-4 hover:shadow-md transition-all">
                      <div className="flex justify-between items-center">
                        <label className="text-xs font-black text-slate-500 uppercase tracking-widest">B. Chirurgicaux</label>
                        <VoiceDictationButton
                          currentValue={antecedents.personnels.chirurgicaux}
                          onTranscript={text => setAntecedents({...antecedents, personnels: {...antecedents.personnels, chirurgicaux: text}})}
                          fieldLabel="Antécédents Chirurgicaux"
                        />
                      </div>
                      <textarea
                        value={antecedents.personnels.chirurgicaux}
                        onChange={e => setAntecedents({...antecedents, personnels: {...antecedents.personnels, chirurgicaux: e.target.value}})}
                        className="w-full p-4 border-2 border-slate-200 rounded-xl outline-none focus:border-blue-500 bg-white min-h-[100px] text-sm font-medium transition-all"
                        placeholder="Interventions, dates, complications..."
                      />
                    </div>

                    {/* Immuno-allergiques */}
                    <div className="bg-slate-50 p-6 rounded-[24px] border border-slate-100 space-y-4 hover:shadow-md transition-all">
                      <div className="flex justify-between items-center">
                        <label className="text-xs font-black text-slate-500 uppercase tracking-widest">C. Immuno-allergiques</label>
                        <VoiceDictationButton
                          currentValue={antecedents.personnels.immunoAllergiques}
                          onTranscript={text => setAntecedents({...antecedents, personnels: {...antecedents.personnels, immunoAllergiques: text}})}
                          fieldLabel="Antécédents Allergiques"
                        />
                      </div>
                      <textarea
                        value={antecedents.personnels.immunoAllergiques}
                        onChange={e => setAntecedents({...antecedents, personnels: {...antecedents.personnels, immunoAllergiques: e.target.value}})}
                        className="w-full p-4 border-2 border-rose-100 rounded-xl outline-none focus:border-rose-500 bg-white min-h-[100px] text-sm font-medium transition-all"
                        placeholder="Allergies alimentaires, médicamenteuses, atopie..."
                      />
                    </div>

                    {/* Toxicologiques */}
                    <div className="bg-slate-50 p-6 rounded-[24px] border border-slate-100 space-y-4 hover:shadow-md transition-all">
                      <div className="flex justify-between items-center">
                        <label className="text-xs font-black text-slate-500 uppercase tracking-widest">D. Toxicologiques</label>
                        <VoiceDictationButton
                          currentValue={antecedents.personnels.toxicologiques}
                          onTranscript={text => setAntecedents({...antecedents, personnels: {...antecedents.personnels, toxicologiques: text}})}
                          fieldLabel="Antécédents Toxicologiques"
                        />
                      </div>
                      <textarea
                        value={antecedents.personnels.toxicologiques}
                        onChange={e => setAntecedents({...antecedents, personnels: {...antecedents.personnels, toxicologiques: e.target.value}})}
                        className="w-full p-4 border-2 border-slate-200 rounded-xl outline-none focus:border-blue-500 bg-white min-h-[100px] text-sm font-medium transition-all"
                        placeholder="Tabac, Alcool, autres substances..."
                      />
                    </div>

                    {/* Environnementaux */}
                    <div className="bg-slate-50 p-6 rounded-[24px] border border-slate-100 space-y-4 hover:shadow-md transition-all">
                      <div className="flex justify-between items-center">
                        <label className="text-xs font-black text-slate-500 uppercase tracking-widest">E. Environnementaux</label>
                        <VoiceDictationButton
                          currentValue={antecedents.personnels.environnementaux}
                          onTranscript={text => setAntecedents({...antecedents, personnels: {...antecedents.personnels, environnementaux: text}})}
                          fieldLabel="Antécédents Environnementaux"
                        />
                      </div>
                      <textarea
                        value={antecedents.personnels.environnementaux}
                        onChange={e => setAntecedents({...antecedents, personnels: {...antecedents.personnels, environnementaux: e.target.value}})}
                        className="w-full p-4 border-2 border-slate-200 rounded-xl outline-none focus:border-blue-500 bg-white min-h-[100px] text-sm font-medium transition-all"
                        placeholder="Conditions de vie, profession, exposition..."
                      />
                    </div>

                    {/* Obstétricaux (si applicable) */}
                    {(mode === 'gynecologie' || mode === 'obstetrique') && (
                      <div className="bg-slate-50 p-6 rounded-[24px] border border-slate-100 space-y-4 hover:shadow-md transition-all">
                        <div className="flex justify-between items-center">
                          <label className="text-xs font-black text-slate-500 uppercase tracking-widest">F. Obstétricaux</label>
                          <VoiceDictationButton
                            currentValue={antecedents.personnels.obstetricaux}
                            onTranscript={text => setAntecedents({...antecedents, personnels: {...antecedents.personnels, obstetricaux: text}})}
                            fieldLabel="Antécédents Obstétricaux"
                          />
                        </div>
                        <textarea
                          value={antecedents.personnels.obstetricaux}
                          onChange={e => setAntecedents({...antecedents, personnels: {...antecedents.personnels, obstetricaux: e.target.value}})}
                          className="w-full p-4 border-2 border-slate-200 rounded-xl outline-none focus:border-blue-500 bg-white min-h-[100px] text-sm font-medium transition-all"
                          placeholder="Gestité, Parité, cycles..."
                        />
                      </div>
                    )}
                  </div>
                </div>

                {/* Section Familiaux */}
                <div className="space-y-6">
                   <div className="flex items-center gap-3">
                    <div className="h-8 w-1 bg-emerald-500 rounded-full"></div>
                    <h4 className="text-lg font-black text-slate-800 uppercase tracking-tight">II. Antécédents Familiaux</h4>
                  </div>
                  
                  <div className="bg-emerald-50/50 p-6 rounded-[24px] border border-emerald-100 space-y-4 hover:shadow-md transition-all">
                    <div className="flex justify-between items-center">
                      <label className="text-xs font-black text-emerald-700 uppercase tracking-widest">Antécédents du premier degré</label>
                      <VoiceDictationButton
                        currentValue={antecedents.familiaux}
                        onTranscript={text => setAntecedents({...antecedents, familiaux: text})}
                        fieldLabel="Antécédents Familiaux"
                      />
                    </div>
                    <textarea
                      value={antecedents.familiaux}
                      onChange={e => setAntecedents({...antecedents, familiaux: e.target.value})}
                      className="w-full p-4 border-2 border-emerald-100 rounded-xl outline-none focus:border-emerald-500 bg-white min-h-[120px] text-sm font-medium transition-all"
                      placeholder="Hypertension, Diabète, Cancer, Tuberculose familiale..."
                    />
                  </div>
                </div>

                <div className="pt-4 flex justify-end">
                   <button 
                    onClick={() => setActiveTab('systemes')}
                    className="px-8 py-4 bg-blue-600 text-white rounded-[20px] font-black uppercase tracking-widest text-xs flex items-center gap-2 hover:bg-blue-700 shadow-xl shadow-blue-500/20 transition-all active:scale-95"
                  >
                    Phase Suivante : Systèmes <ChevronRight size={18} />
                  </button>
                </div>
              </div>
            )}

            {activeTab === 'systemes' && (
              <div className="space-y-8 animate-in fade-in">
                <div className="border-b border-slate-100 pb-4">
                  <h3 className="text-xl font-black text-slate-800">Enquête des systèmes</h3>
                  <p className="text-sm text-slate-500">Sélectionnez les systèmes présentant des anomalies.</p>
                </div>

                <div className="bg-slate-50 p-6 rounded-[24px] border border-slate-100">
                  <h4 className="text-xs font-black text-slate-500 uppercase tracking-widest mb-4">I. Symptômes Généraux</h4>
                  <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                    {Object.keys(symptomesGeneraux).map(symp => (
                      <div key={symp} className="space-y-2">
                        <button
                          onClick={() => setSymptomesGeneraux({...symptomesGeneraux, [symp]: !symptomesGeneraux[symp]})}
                          className={`w-full p-4 rounded-xl border-2 text-left transition-all ${
                            symptomesGeneraux[symp] ? 'border-orange-500 bg-orange-50 shadow-sm' : 'border-white bg-white hover:border-orange-200 shadow-sm'
                          }`}
                        >
                          <div className="flex justify-between items-center">
                            <span className="font-bold text-sm text-slate-700 capitalize">{symp}</span>
                            {symptomesGeneraux[symp] && <CheckCircle2 size={16} className="text-orange-600" />}
                          </div>
                        </button>
                        
                        {symptomesGeneraux[symp] && (
                          <div className="animate-in slide-in-from-top-2 duration-200">
                             <div className="p-3 bg-white border border-orange-100 rounded-xl shadow-sm space-y-2">
                               <div className="flex justify-between items-center gap-2">
                                 <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Précisions ({symp})</label>
                                 {!isReadOnly && (
                                   <VoiceDictationButton
                                     currentValue={systemDetails[symp] || ''}
                                     onTranscript={(txt) => setSystemDetails(prev => ({ ...prev, [symp]: txt }))}
                                     fieldLabel={`Précisions ${symp}`}
                                   />
                                 )}
                               </div>
                               <SmartAutocompleteTextarea
                                 domain="systemes"
                                 hospitalId={activeTenantId}
                                 value={systemDetails[symp] || ''}
                                 readOnly={isReadOnly}
                                 onValueChange={(val) => setSystemDetails(prev => ({ ...prev, [symp]: val }))}
                                 placeholder="Détails cliniques (dictée vocale ou Tab pour compléter)..."
                                 className="w-full p-2 text-xs border border-slate-100 rounded-lg outline-none focus:border-orange-300 min-h-[56px] resize-none bg-white"
                               />
                             </div>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>

                <div className="space-y-4">
                  <h4 className="text-xs font-black text-slate-500 uppercase tracking-widest ml-2">II. Revue par Système</h4>
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                    {system_review_catalog.map(item => {
                      const sys = item.system;
                      return (
                        <div key={sys} className="space-y-2">
                          <button
                            onClick={() => setSystemes({...systemes, [sys]: !systemes[sys]})}
                            className={`w-full p-4 rounded-xl border-2 text-left transition-all ${
                              systemes[sys] ? 'border-blue-500 bg-blue-50 shadow-sm' : 'border-slate-100 bg-white hover:border-blue-200 shadow-sm'
                            }`}
                          >
                            <div className="flex justify-between items-center">
                              <span className="font-bold text-sm text-slate-705">{sys}</span>
                              {systemes[sys] && <CheckCircle2 size={16} className="text-blue-600" />}
                            </div>
                          </button>
                          
                          {systemes[sys] && (
                            <div className="animate-in slide-in-from-top-2 duration-200">
                               <div className="p-3 bg-white border border-blue-100 rounded-xl shadow-sm space-y-3">
                                 {/* Symptom chips for quick generation */}
                                 <div className="flex flex-wrap gap-1 border-b border-dashed border-slate-100 pb-2.5">
                                   <p className="text-[8px] font-black uppercase text-slate-400 w-full mb-1">Cliquer pour insérer :</p>
                                   {item.symptoms.map(s => {
                                     const currentVal = systemDetails[sys] || '';
                                     const hasSymptom = currentVal.includes(s);
                                     return (
                                       <button
                                         key={s}
                                         type="button"
                                         onClick={() => {
                                           let newVal = currentVal;
                                           if (hasSymptom) {
                                             newVal = currentVal.replace(new RegExp(`\\b${s}\\b,?\\s*|\\s*,?\\s*\\b${s}\\b`), '').trim();
                                             if (newVal.endsWith(',')) newVal = newVal.slice(0, -1);
                                           } else {
                                             newVal = currentVal ? `${currentVal}, ${s}` : s;
                                           }
                                           setSystemDetails({
                                             ...systemDetails,
                                             [sys]: newVal
                                           });
                                         }}
                                         className={`px-2 py-1 text-[10px] font-bold rounded ${
                                           hasSymptom 
                                             ? 'bg-blue-100 text-blue-700' 
                                             : 'bg-slate-50 text-slate-500 hover:bg-slate-100'
                                         }`}
                                       >
                                         {s}
                                       </button>
                                     );
                                   })}
                                 </div>

                                 <div className="flex justify-between items-center gap-2">
                                   <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Symptômes observés ({sys})</label>
                                   {!isReadOnly && (
                                     <VoiceDictationButton
                                       currentValue={systemDetails[sys] || ''}
                                       onTranscript={(txt) => setSystemDetails(prev => ({ ...prev, [sys]: txt }))}
                                       fieldLabel={`Enquête ${sys}`}
                                     />
                                   )}
                                 </div>
                                 <SmartAutocompleteTextarea
                                   domain="systemes"
                                   hospitalId={activeTenantId}
                                   value={systemDetails[sys] || ''}
                                   readOnly={isReadOnly}
                                   onValueChange={(val) => setSystemDetails(prev => ({ ...prev, [sys]: val }))}
                                   placeholder="Précisez les symptômes (dictée vocale ou Tab pour compléter)..."
                                   className="w-full p-2 text-xs border border-slate-100 rounded-lg outline-none focus:border-blue-300 min-h-[64px] resize-none font-medium bg-white"
                                 />
                               </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>

                <div className="pt-6 flex justify-end">
                   <button 
                    onClick={() => setActiveTab('examen')}
                    className="px-8 py-4 bg-blue-600 text-white rounded-[20px] font-black uppercase tracking-widest text-xs flex items-center gap-2 hover:bg-blue-700 shadow-xl shadow-blue-500/20 transition-all active:scale-95"
                  >
                    Phase Suivante : Examen <ChevronRight size={18} />
                  </button>
                </div>
              </div>
            )}

            {activeTab === 'examen' && (
              <div className="space-y-6 animate-in fade-in">
                <h3 className="text-lg font-black text-slate-800 border-b pb-2">Examen Physique</h3>
                
                <div className="bg-slate-50 p-4 rounded-2xl border border-slate-200">
                  <h4 className="font-bold text-slate-700 mb-3 text-sm uppercase">Constantes</h4>
                  <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
                    {Object.keys(constantes).map(c => (
                      <div key={c}>
                        <label className="text-[10px] font-bold text-slate-500 uppercase">{c}</label>
                        <input
                          type="text"
                          value={(constantes as any)[c]}
                          onChange={e => setConstantes({...constantes, [c]: e.target.value})}
                          className="w-full p-2 border border-slate-200 rounded-lg text-sm"
                        />
                      </div>
                    ))}
                  </div>
                </div>

                <div>
                  <div className="flex justify-between items-center mb-2">
                    <label className="font-bold text-slate-700 text-sm uppercase">État Général</label>
                    <VoiceDictationButton
                      currentValue={etatGeneral}
                      onTranscript={setEtatGeneral}
                      fieldLabel="État Général"
                    />
                  </div>
                  <SmartAutocompleteTextarea
                    domain="observation"
                    hospitalId={activeTenantId}
                    value={etatGeneral}
                    onValueChange={(val) => setEtatGeneral(val)}
                    className="w-full p-3 border border-slate-200 rounded-xl outline-none focus:border-blue-500 bg-white"
                    rows={2}
                    placeholder="Bon état général / altéré, faciès, coloration des téguments..."
                  />
                </div>

                <div>
                  <label className="font-bold text-slate-700 mb-2 block text-sm uppercase">Examen par appareil</label>
                  <div className="space-y-3">
                    {['Cardio-vasculaire', 'Pleuro-pulmonaire', 'Abdominal', 'Neurologique', 'ORL & Stomatologie', 'Locomoteur & Cutané'].map(app => (
                      <div key={app} className="flex flex-col sm:flex-row gap-2 sm:gap-3 items-start bg-slate-50/70 p-3 rounded-xl border border-slate-150">
                        <div className="sm:w-1/3 flex items-center justify-between w-full pt-1">
                          <span className="text-xs font-bold text-slate-700">{app}</span>
                          <VoiceDictationButton
                            currentValue={examenAppareils[app] || ''}
                            onTranscript={text => setExamenAppareils(prev => ({ ...prev, [app]: text }))}
                            fieldLabel={app}
                          />
                        </div>
                        <SmartAutocompleteTextarea
                          domain="observation"
                          hospitalId={activeTenantId}
                          value={examenAppareils[app] || ''}
                          onValueChange={val => setExamenAppareils(prev => ({ ...prev, [app]: val }))}
                          placeholder={`Constatations pour ${(app || '').toLowerCase()}...`}
                          className="w-full p-2.5 border border-slate-200 rounded-lg text-xs outline-none focus:border-blue-500 bg-white"
                          wrapperClassName="flex-1"
                          rows={2}
                        />
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {activeTab === 'raisonnement' && (() => {
              // State variables searchCim, favorites, recents, and selectedSpecialty are now declared at the top level of the component

              const toggleFavorite = (code: string) => {
                const newFavs = favorites.includes(code)
                  ? favorites.filter(c => c !== code)
                  : [...favorites, code];
                setFavorites(newFavs);
                localStorage.setItem('cim10_favs', JSON.stringify(newFavs));
              };

              const addRecent = (code: string) => {
                const newRecs = recents.includes(code)
                  ? [code, ...recents.filter(c => c !== code)].slice(0, 5)
                  : [code, ...recents].slice(0, 5);
                setRecents(newRecs);
                localStorage.setItem('cim10_recs', JSON.stringify(newRecs));
              };

              const filteredCim = (cim11_catalog || []).filter(c => {
                if (!c) return false;
                const searchLower = (searchCim || '').toLowerCase();
                const queryMatch = (c.code || '').toLowerCase().includes(searchLower) ||
                  (c.label || '').toLowerCase().includes(searchLower) ||
                  (c.chapter || '').toLowerCase().includes(searchLower) ||
                  (c.category || '').toLowerCase().includes(searchLower);
                
                const specMatch = selectedSpecialty === 'Tous' || c.specialty === selectedSpecialty;
                return queryMatch && specMatch;
              });

              const handleSelectDiagnosis = (c: any, forceDiff = false) => {
                addRecent(c.code);
                
                const diagText = `[${c.code}] ${c.label}`;
                if (forceDiff) {
                  if (!hypotheses.differentiels.includes(diagText)) {
                    setHypotheses({ ...hypotheses, differentiels: [...hypotheses.differentiels, diagText] });
                  }
                } else {
                  setHypotheses({ ...hypotheses, principal: diagText });
                }

                // Strict Referential Rule: Never auto-inject hardcoded dummy packs/drugs/exams.
                // Clinicians use Paramètres > Catalogue Protocoles or Référentiels directly.
              };

              return (
                <div className="space-y-6 animate-in fade-in">
                  <div className="flex justify-between items-center border-b pb-2">
                    <h3 className="text-lg font-black text-slate-800">Moteur Clinique CIM-11</h3>
                    <span className="text-[10px] font-black uppercase text-blue-600 bg-blue-50 px-2.5 py-1 rounded-lg border border-blue-100">CIM-11 (OMS) Standard</span>
                  </div>
                  
                  <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
                    {/* Diagnostic Selections (Left 2 cols) */}
                    <div className="lg:col-span-2 space-y-6">
                      <div>
                        <label className="text-[10px] font-black uppercase tracking-widest text-slate-400 mb-2 block">Diagnostic Principal (Requis pour clôturer la consultation)</label>
                        <div className="flex gap-3">
                          <SmartAutocompleteInput
                            domain="diagnostic"
                            hospitalId={activeTenantId}
                            value={hypotheses.principal}
                            onValueChange={val => setHypotheses({ ...hypotheses, principal: val })}
                            className="w-full p-4 border-2 border-blue-100 bg-blue-50/50 rounded-2xl outline-none focus:border-blue-500 font-bold text-blue-900 text-sm shadow-inner"
                            wrapperClassName="flex-1"
                            placeholder="Sélectionnez dans le catalogue CIM-11 ou saisissez (Tab pour compléter)..."
                          />
                          {hypotheses.principal && (
                            <button 
                              type="button"
                              onClick={() => setHypotheses({...hypotheses, principal: ''})}
                              className="px-4 bg-slate-100 text-slate-500 rounded-2xl hover:bg-rose-50 hover:text-rose-600 transition-colors cursor-pointer text-xs font-bold"
                            >
                              Effacer
                            </button>
                          )}
                        </div>
                      </div>

                      <div>
                        <label className="text-[10px] font-black uppercase tracking-widest text-slate-400 mb-2 block">Diagnostics Différentiels</label>
                        <div className="flex gap-2 mb-3">
                          <input
                            type="text"
                            id="custom-diff-input"
                            placeholder="Saisir et ajouter un diagnostic alternatif..."
                            className="flex-1 p-3 border border-slate-200 rounded-2xl outline-none text-xs font-semibold"
                            onKeyDown={e => {
                              if (e.key === 'Enter' && e.currentTarget.value) {
                                const val = e.currentTarget.value;
                                if (!hypotheses.differentiels.includes(val)) {
                                  setHypotheses({
                                    ...hypotheses, 
                                    differentiels: [...hypotheses.differentiels, val]
                                  });
                                }
                                e.currentTarget.value = '';
                              }
                            }}
                          />
                          <button
                            type="button"
                            onClick={() => {
                              const input = document.getElementById('custom-diff-input') as HTMLInputElement;
                              if (input && input.value) {
                                if (!hypotheses.differentiels.includes(input.value)) {
                                  setHypotheses({
                                    ...hypotheses,
                                    differentiels: [...hypotheses.differentiels, input.value]
                                  });
                                }
                                input.value = '';
                              }
                            }}
                            className="bg-slate-900 hover:bg-blue-600 text-white rounded-2xl px-5 text-xs font-bold transition-all cursor-pointer"
                          >
                            Ajouter
                          </button>
                        </div>
                        
                        <div className="flex flex-wrap gap-2">
                          {hypotheses.differentiels.map((d, i) => (
                            <span key={i} className="px-3.5 py-1.5 bg-slate-50 border border-slate-200 text-slate-700 rounded-xl text-xs font-bold flex items-center gap-2">
                              {d}
                              <button 
                                type="button"
                                onClick={() => setHypotheses({...hypotheses, differentiels: hypotheses.differentiels.filter((_, idx) => idx !== i)})} 
                                className="text-rose-500 hover:bg-rose-100 p-0.5 rounded cursor-pointer"
                              >
                                <X size={12} />
                              </button>
                            </span>
                          ))}
                          {hypotheses.differentiels.length === 0 && (
                            <p className="text-xs text-slate-400 italic">Aucun diagnostic différentiel défini.</p>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* CIM11 Interactive Catalogue Selector (Right 1 col) */}
                    <div className="lg:col-span-1 bg-slate-50 p-6 rounded-3xl border border-slate-200/60 max-h-[460px] overflow-y-auto custom-scrollbar flex flex-col gap-4">
                      <div>
                        <p className="text-[9px] font-black text-slate-400 uppercase tracking-widest mb-1.5">Recherche CIM-11 OMS</p>
                        <div className="relative">
                          <input 
                            type="text" 
                            placeholder="Code CIM-11, libellé, chapitre..."
                            value={searchCim}
                            onChange={e => setSearchCim(e.target.value)}
                            className="w-full pl-3 pr-8 py-2.5 bg-white border border-slate-200 rounded-xl text-xs font-semibold focus:outline-none focus:border-blue-500 shadow-xs"
                          />
                          {searchCim && (
                            <button onClick={() => setSearchCim('')} className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600">
                              <X size={14} />
                            </button>
                          )}
                        </div>
                      </div>

                      {/* Filter by Specialty */}
                      <div>
                        <p className="text-[8px] font-black text-slate-400 uppercase tracking-widest mb-1">Filtrer par Spécialité</p>
                        <div className="flex flex-wrap gap-1">
                          {['Tous', 'Médecine Générale', 'Urgences', 'Maternité', 'Pédiatrie', 'Chirurgie', 'Traumatologie'].map(spec => (
                            <button
                              key={spec}
                              type="button"
                              onClick={() => setSelectedSpecialty(spec)}
                              className={`px-2 py-0.5 rounded text-[9px] font-bold transition-all ${
                                selectedSpecialty === spec 
                                  ? 'bg-blue-600 text-white' 
                                  : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-100'
                              }`}
                            >
                              {spec}
                            </button>
                          ))}
                        </div>
                      </div>

                      {/* Favorites list */}
                      {!searchCim && favorites.length > 0 && (
                        <div>
                          <p className="text-[8px] font-black text-amber-500 uppercase tracking-widest mb-1.5">Favoris Cliniques ★</p>
                          <div className="space-y-1.5">
                            {cim11_catalog.filter(c => favorites.includes(c.code)).map(c => (
                              <div key={c.code} className="flex items-center justify-between p-2 bg-white rounded-lg border border-slate-100 text-[11px] font-semibold gap-2 hover:border-blue-300">
                                <button 
                                  onClick={() => handleSelectDiagnosis(c, false)}
                                  className="flex-1 text-left truncate hover:text-blue-600 cursor-pointer text-xs font-bold"
                                  type="button"
                                >
                                  <span className="font-mono text-[9px] bg-slate-100 px-1 py-0.5 rounded text-slate-500 mr-1.5 font-bold">{c.code}</span>
                                  {c.label}
                                </button>
                                <button type="button" onClick={() => toggleFavorite(c.code)} className="text-amber-500 hover:text-slate-300 cursor-pointer">
                                  ★
                                </button>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {/* Catalog view */}
                      <div>
                        <p className="text-[8px] font-black text-slate-400 uppercase tracking-widest mb-1.5">
                          {searchCim ? 'Résultats de recherche' : 'Codes CIM-11 Référencés'}
                        </p>
                        <div className="space-y-1.5">
                          {filteredCim.map(c => (
                            <div key={c.code} className="flex flex-col p-2 bg-white rounded-xl border border-slate-100 text-[11px] font-semibold gap-1 hover:border-blue-300 transition-all">
                              <div className="flex items-center justify-between gap-1.5">
                                <button 
                                  type="button"
                                  onClick={() => {
                                    const setDiff = window.confirm(`Voulez-vous ajouter "${c.label}" comme diagnostic DIFFERENTIEL ?\n(Annuler l'ajoutera comme DIAGNOSTIC PRINCIPAL)`);
                                    handleSelectDiagnosis(c, setDiff);
                                  }}
                                  className="flex-1 text-left truncate hover:text-blue-600 cursor-pointer text-xs font-black text-slate-800"
                                >
                                  <span className="font-mono text-[9px] bg-slate-100 px-1 py-0.5 rounded text-slate-600 mr-1.5 font-bold">{c.code}</span>
                                  {c.label}
                                </button>
                                <button 
                                  type="button"
                                  onClick={() => toggleFavorite(c.code)} 
                                  className={favorites.includes(c.code) ? 'text-amber-500 cursor-pointer' : 'text-slate-300 hover:text-amber-500 cursor-pointer'}
                                >
                                  {favorites.includes(c.code) ? '★' : '☆'}
                                </button>
                              </div>
                              <div className="flex justify-between items-center text-[8px] text-slate-400 font-bold border-t border-slate-50 pt-1">
                                <span className="truncate max-w-[120px]">{c.chapter}</span>
                                <span className="bg-slate-100 px-1 rounded text-slate-500 uppercase">{c.specialty}</span>
                              </div>
                            </div>
                          ))}
                          {filteredCim.length === 0 && (
                            <p className="text-[10px] text-slate-400 italic">Aucun diagnostic correspondant.</p>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })()}

            {activeTab === 'examens' && (() => {
              // Catalog of exams (Strictly from real database referential)
              const EXAMS_CATALOG = dbExams;

              const handleAddCustomExam = (forceExternal = false) => {
                if (!customExamName.trim()) return;
                const clean = customExamName.trim();
                if (examensDemandes.some(e => e.name.trim().toLowerCase() === clean.toLowerCase())) {
                  window.dispatchEvent(new CustomEvent('app-notification', { detail: `⚠️ L'examen « ${clean} » est déjà présent dans le bulletin (doublon refusé).` }));
                  return;
                }
                const foundInDb = EXAMS_CATALOG.find(e => e.name.trim().toLowerCase() === clean.toLowerCase());
                const isExternal = forceExternal || !foundInDb;
                const finalPrice = isExternal ? 0 : (customExamPrice || foundInDb?.price || 0);
                setExamensDemandes(prev => [
                  ...prev,
                  {
                    id: isExternal
                      ? `ext-exam-${Date.now()}-${Math.floor(Math.random() * 1000)}`
                      : (foundInDb?.id || `exam-${Date.now()}-${Math.floor(Math.random() * 1000)}`),
                    acte_id: isExternal ? null : (foundInDb?.id || null),
                    est_externe: isExternal,
                    isExternal,
                    name: clean,
                    urgent: false,
                    price: finalPrice,
                    status: 'demandé'
                  }
                ]);
                window.dispatchEvent(new CustomEvent('app-notification', {
                  detail: isExternal
                    ? `✓ « ${clean} » ajouté en Examen Externe (hors laboratoire, non facturé).`
                    : `✓ Examen « ${clean} » ajouté au bulletin.`
                }));
                setCustomExamName('');
                setCustomExamPrice(0);
              };

              return (
                <div className="space-y-5 animate-in fade-in">
                  <div className="flex flex-wrap justify-between items-center gap-2 border-b pb-2">
                    <h3 className="text-lg font-black text-slate-800">Bulletin d'Examens Connecté</h3>
                    <div className="flex flex-wrap items-center gap-2">
                      {hospitalProtocols.length > 0 && (
                        <select
                          defaultValue=""
                          onChange={(e) => {
                            const protoId = e.target.value;
                            e.target.value = '';
                            if (protoId) applyHospitalProtocol(protoId);
                          }}
                          className="px-3 py-1.5 rounded-xl bg-indigo-50 border border-indigo-200 text-indigo-800 text-[11px] font-black cursor-pointer outline-none"
                        >
                          <option value="">📋 Protocoles / Packs ({hospitalProtocols.length})</option>
                          {hospitalProtocols.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.name} ({Array.isArray(p.elements) ? p.elements.length : 0} élém.)
                            </option>
                          ))}
                        </select>
                      )}
                      <span className="text-[10px] font-black uppercase text-purple-600 bg-purple-50 px-2.5 py-1 rounded-lg border border-purple-100">Facturation &amp; Labo Liés</span>
                    </div>
                  </div>

                  {lastAppliedProtocolSummary && (
                    <div className="p-3 bg-indigo-50/80 border border-indigo-200 rounded-2xl flex items-center justify-between gap-2 text-xs font-bold text-indigo-900">
                      <span>📋 {lastAppliedProtocolSummary}</span>
                      <button
                        type="button"
                        onClick={() => setLastAppliedProtocolSummary(null)}
                        className="text-indigo-500 hover:text-indigo-800 cursor-pointer"
                      >
                        <X size={14} />
                      </button>
                    </div>
                  )}

                  {/* STICKY / IMMEDIATE QUICK-ADD TOOLBAR - VISIBLE DIRECTLY WITHOUT SCROLLING */}
                  <div className="bg-purple-50/80 p-3.5 border border-purple-200 rounded-2xl flex flex-col sm:flex-row gap-2.5 items-center justify-between shadow-xs">
                    <div className="flex-1 w-full flex items-center gap-2">
                      <div className="relative flex-1">
                        <Beaker className="absolute left-3 top-1/2 -translate-y-1/2 text-purple-600" size={15} />
                        <input 
                          type="text"
                          value={customExamName}
                          onChange={(e) => setCustomExamName(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              handleAddCustomExam();
                            }
                          }}
                          placeholder="Prescrire un examen (ex: NFS, Glycémie, Échographie...)..."
                          className="w-full pl-9 pr-3 py-2 bg-white border border-slate-200 rounded-xl text-xs font-bold text-slate-800 focus:outline-none focus:border-purple-600 shadow-xs"
                        />
                      </div>
                      <div className="relative w-28 shrink-0">
                        <input 
                          type="number"
                          value={customExamPrice || ''}
                          onChange={(e) => setCustomExamPrice(Number(e.target.value) || 0)}
                          placeholder="Tarif FCFA"
                          className="w-full px-2 py-2 bg-white border border-slate-200 rounded-xl text-xs font-black text-center text-slate-800 focus:outline-none focus:border-purple-600 shadow-xs"
                        />
                      </div>
                    </div>
                    <div className="flex items-center gap-2 w-full sm:w-auto shrink-0">
                      <button
                        type="button"
                        onClick={() => handleAddCustomExam(false)}
                        disabled={!customExamName.trim()}
                        className="flex-1 sm:flex-none px-4 py-2.5 bg-purple-600 hover:bg-purple-700 disabled:opacity-50 text-white rounded-xl text-xs font-black uppercase tracking-wider transition-all shadow-md shadow-purple-600/20 flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <Plus size={15} /> Ajouter
                      </button>
                      <button
                        type="button"
                        onClick={() => handleAddCustomExam(true)}
                        disabled={!customExamName.trim()}
                        title="Ajouter un examen non disponible au laboratoire de l'hôpital (Externe, non facturé)"
                        className="flex-1 sm:flex-none px-3.5 py-2.5 bg-amber-500 hover:bg-amber-600 disabled:opacity-50 text-white rounded-xl text-xs font-black uppercase tracking-wider transition-all shadow-sm flex items-center justify-center gap-1 cursor-pointer"
                      >
                        <Plus size={14} /> Hors labo
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start border-t pt-4">
                    {/* Add individual exam */}
                    <div className="lg:col-span-2 min-w-0 relative z-10 space-y-4">
                      {(() => {
                        const categories = ['Tous', ...Array.from(new Set(EXAMS_CATALOG.map(e => e.category || 'Laboratoire')))];
                        const normText = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
                        const qNorm = normText(examSearchQuery || '').trim();
                        const filteredExams = EXAMS_CATALOG.filter(ex => {
                          const nameNorm = normText(ex.name || '');
                          const catNorm = normText(ex.category || '');
                          const isPaluAlias = qNorm.startsWith('pal') && (nameNorm.includes('goutte epaisse') || nameNorm.includes('palud'));
                          const matchesSearch = !qNorm || nameNorm.includes(qNorm) || catNorm.includes(qNorm) || isPaluAlias;
                          const matchesCategory = qNorm ? true : (selectedExamCategory === 'Tous' || (ex.category || 'Laboratoire') === selectedExamCategory);
                          return matchesSearch && matchesCategory;
                        });

                        return (
                          <div className="p-4 sm:p-5 bg-slate-50 border border-slate-200/80 rounded-3xl space-y-3.5 overflow-hidden">
                            {/* Dedicated Lab Exam Search Bar (Full width, never squished or overlapped) */}
                            <div className="relative w-full">
                              <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 text-purple-500" size={16} />
                              <input 
                                type="text"
                                value={examSearchQuery}
                                onChange={(e) => setExamSearchQuery(e.target.value)}
                                placeholder="Rechercher un examen labo... (ex: PAL, NFS, Glycémie, ECBU)"
                                className="w-full pl-10 pr-9 py-2.5 bg-white border border-slate-200 rounded-xl text-xs font-semibold text-slate-800 focus:outline-none focus:border-purple-500 shadow-2xs"
                              />
                              {examSearchQuery && (
                                <button type="button" onClick={() => setExamSearchQuery('')} className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer">
                                  <X size={14} />
                                </button>
                              )}
                            </div>

                            {/* Grouped Matching Protocols inside Exam Search Results */}
                            {qNorm.length >= 2 && (() => {
                              const matchingProtocols = hospitalProtocols.filter((p) => {
                                const pNorm = normText(`${p.name || ''} ${p.code || ''} ${p.category || ''}`);
                                return pNorm.includes(qNorm);
                              });
                              if (matchingProtocols.length === 0) return null;
                              return (
                                <div className="p-3 bg-indigo-50/70 border border-indigo-200 rounded-2xl space-y-2">
                                  <span className="text-[10px] font-black uppercase tracking-wider text-indigo-700 block">
                                    📋 Protocoles / Packs correspondants ({matchingProtocols.length})
                                  </span>
                                  <div className="flex flex-wrap gap-2">
                                    {matchingProtocols.map((p) => (
                                      <button
                                        key={p.id}
                                        type="button"
                                        onClick={() => {
                                          applyHospitalProtocol(p.id);
                                          setExamSearchQuery('');
                                        }}
                                        className="px-3 py-1.5 rounded-xl bg-white hover:bg-indigo-600 hover:text-white text-indigo-900 border border-indigo-300 text-xs font-black transition-colors cursor-pointer shadow-2xs"
                                      >
                                        📋 {p.name} ({Array.isArray(p.elements) ? p.elements.length : 0} élém.)
                                      </button>
                                    ))}
                                  </div>
                                </div>
                              );
                            })()}

                            {/* Category pills on their own clean wrapped row */}
                            <div className="flex items-center gap-1.5 flex-wrap">
                              {categories.map(cat => (
                                <button
                                  key={cat}
                                  type="button"
                                  onClick={() => setSelectedExamCategory(cat)}
                                  className={`px-3 py-1.5 rounded-xl text-[10px] font-black uppercase tracking-wider transition-all cursor-pointer ${
                                    selectedExamCategory === cat 
                                      ? 'bg-purple-600 text-white shadow-xs' 
                                      : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-100'
                                  }`}
                                >
                                  {cat}
                                </button>
                              ))}
                            </div>

                            {/* Filtered Exams List */}
                            {filteredExams.length > 0 ? (
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 max-h-[260px] overflow-y-auto pr-1 custom-scrollbar">
                                {filteredExams.map((ex) => {
                                  const cleanExamName = ex.name.trim();
                                  const isAdded = examensDemandes.some(item => item.name.trim().toLowerCase() === cleanExamName.toLowerCase());
                                  return (
                                    <button
                                      key={ex.id || cleanExamName}
                                      type="button"
                                      onClick={() => {
                                        setExamensDemandes(prev => {
                                          if (isAdded) {
                                            return prev.filter(item => item.name.trim().toLowerCase() !== cleanExamName.toLowerCase());
                                          } else {
                                            return [...prev, { id: ex.id || `exam-${Date.now()}-${Math.floor(Math.random() * 1000)}`, name: cleanExamName, urgent: false, price: ex.price || 0 }];
                                          }
                                        });
                                      }}
                                      className={`p-3 rounded-2xl border text-left flex items-center justify-between transition-all group cursor-pointer ${
                                        isAdded 
                                          ? 'bg-purple-50 border-purple-300 shadow-sm' 
                                          : 'bg-white border-slate-200 hover:border-purple-300 hover:bg-purple-50/20'
                                      }`}
                                    >
                                      <div>
                                        <span className="font-extrabold text-xs text-slate-800 block group-hover:text-purple-700 transition-colors">{ex.name}</span>
                                        <span className="text-[10px] font-black text-slate-400 uppercase tracking-widest">{ex.category || 'Général'}</span>
                                      </div>
                                      <div className="text-right flex flex-col items-end gap-1 shrink-0">
                                        <span className="text-[10px] font-black text-purple-600 font-mono">{ex.price ? `${ex.price.toLocaleString()} FCFA` : 'Non tarifé'}</span>
                                        {isAdded ? (
                                          <span className="inline-flex items-center gap-1 bg-purple-100 text-purple-700 text-[8px] font-black uppercase tracking-wider px-1.5 py-0.5 rounded-md">
                                            Ajouté ✓
                                          </span>
                                        ) : (
                                          <span className="text-[9px] font-bold text-slate-400 group-hover:text-purple-600 transition-colors">
                                            + Ajouter
                                          </span>
                                        )}
                                      </div>
                                    </button>
                                  );
                                })}
                              </div>
                            ) : (
                              <div className="p-4 bg-white border border-dashed border-slate-200 rounded-2xl text-center text-slate-400 text-xs">
                                <p className="font-semibold text-slate-600">Aucun examen paramétré dans le catalogue de cet établissement</p>
                                <p className="text-[10px] text-slate-400 mt-0.5">Saisissez l'examen dans la barre d'ajout rapide ci-dessus pour le prescrire directement.</p>
                              </div>
                            )}
                          </div>
                        );
                      })()}

                      {/* Selected exams list */}
                      <div className="space-y-2">
                        <label className="text-[10px] font-black uppercase tracking-widest text-slate-400 font-bold block mb-1">Examens prescrits dans le bulletin</label>
                        {examensDemandes.map((e, i) => {
                          const status = e.status || 'demandé';
                          const examKey = (e as any).id || `${e.name}-${i}`;
                          return (
                            <div key={examKey} className="flex justify-between items-center p-4 bg-slate-50 border border-slate-200 rounded-2xl">
                              <div>
                                <div className="flex items-center gap-2 mb-1 flex-wrap">
                                  <span className="font-bold text-slate-800 text-sm block">{e.name}</span>
                                  {(e.est_externe || e.isExternal) ? (
                                    <span className="bg-amber-100 text-amber-800 border border-amber-300 text-[9px] font-black uppercase px-2 py-0.5 rounded-md">
                                      Hors labo / Externe • Non facturé
                                    </span>
                                  ) : (() => {
                                    const matchedPr = livePaymentRequests.find(pr =>
                                      (e as any).paymentRequestId ? pr.id === (e as any).paymentRequestId :
                                      (pr.type === 'LABORATOIRE' && (pr.items || []).some(it => (it.name || '').toLowerCase().includes((e.name || '').toLowerCase())))
                                    );
                                    const examBadge = resolvePaymentBadgeStatus({
                                      item: {
                                        ...e,
                                        paymentStatus: e.status === 'payé' || e.status === 'validé' || e.status === 'prélevé' ? 'PAID' : (e as any).paymentStatus,
                                        paymentRequestId: (e as any).paymentRequestId || matchedPr?.id,
                                      },
                                      paymentRequests: livePaymentRequests,
                                      patientIds: [patient?.patientId, patient?.dmeId, patient?.id].filter(Boolean).map(String),
                                      visiteId: patient?.visite_id,
                                    });
                                    return <PaymentStatusBadge status={examBadge} />;
                                  })()}
                                  {e.urgent && <span className="bg-rose-100 text-rose-700 text-[8px] font-black uppercase px-1.5 py-0.5 rounded-md">Urgent</span>}
                                </div>
                                <div className="flex items-center gap-3">
                                  <span className="text-[10px] font-black text-slate-400 uppercase">
                                    {(e.est_externe || e.isExternal) ? 'Tarif : Externe (0 FCFA)' : `Tarif : ${e.price || 2500} FCFA`}
                                  </span>
                                  
                                  {/* Status badge and manual selector */}
                                  <div className="flex items-center gap-1">
                                    <span className="text-[9px] text-slate-450 font-semibold">Statut :</span>
                                    <select
                                      value={status}
                                      onChange={(evt) => {
                                        const newEx = [...examensDemandes];
                                        newEx[i].status = evt.target.value as any;
                                        setExamensDemandes(newEx);
                                      }}
                                      className={`text-[9px] font-bold px-1.5 py-0.5 rounded border ${
                                        status === 'demandé' ? 'bg-amber-50 text-amber-700 border-amber-200' :
                                        status === 'payé' ? 'bg-indigo-50 text-indigo-700 border-indigo-200' :
                                        status === 'prélevé' ? 'bg-blue-50 text-blue-700 border-blue-200' :
                                        'bg-emerald-50 text-emerald-700 border-emerald-200'
                                      }`}
                                    >
                                      <option value="demandé">🕒 Demandé</option>
                                      <option value="payé">💳 Payé</option>
                                      <option value="prélevé">🔬 Prélevé</option>
                                      <option value="validé">✅ Validé</option>
                                    </select>
                                  </div>
                                </div>
                              </div>
                              <div className="flex items-center gap-4">
                                <label className="flex items-center gap-1.5 text-xs font-black text-rose-500 cursor-pointer select-none font-bold">
                                  <input 
                                    type="checkbox" 
                                    checked={e.urgent}
                                    onChange={() => {
                                      const newEx = [...examensDemandes];
                                      newEx[i].urgent = !newEx[i].urgent;
                                      setExamensDemandes(newEx);
                                    }}
                                    className="accent-rose-500 scale-110"
                                  /> Urgent
                                </label>
                                <button 
                                  type="button"
                                  onClick={() => setExamensDemandes(examensDemandes.filter((_, idx) => idx !== i))} 
                                  className="p-1 text-slate-450 hover:text-rose-600 cursor-pointer"
                                >
                                  <X size={15} />
                                </button>
                              </div>
                            </div>
                          );
                        })}
                        {examensDemandes.length === 0 && (
                          <p className="p-4 bg-slate-50 text-slate-400 text-xs italic rounded-2xl text-center border-2 border-dashed border-slate-200">
                            Aucun examen programmé sur ce bulletin.
                          </p>
                        )}
                      </div>
                    </div>

                    {/* Laboratory Pre-estimation breakdown (Right 1 col - isolated stacking context) */}
                    <div className="lg:col-span-1 relative z-0 lg:sticky lg:top-4 self-start bg-slate-950 text-white p-6 rounded-3xl flex flex-col justify-between gap-4">
                      <div className="space-y-4">
                        <div>
                          <p className="text-[9px] font-black text-slate-400 uppercase tracking-widest mb-1">Estimation Laboratoire</p>
                          <h4 className="text-sm font-semibold">Valorisation des examens</h4>
                        </div>
                        
                        <div className="divide-y divide-slate-850 text-xs font-semibold space-y-2.5">
                          {examensDemandes.map((ex, idx) => (
                            <div key={idx} className="flex justify-between pt-2">
                              <span className="text-slate-450 truncate max-w-[150px]">{ex.name}</span>
                              <span className={(ex.est_externe || ex.isExternal) ? 'text-amber-400' : 'text-slate-350'}>
                                {(ex.est_externe || ex.isExternal) ? 'Externe' : `${ex.price || 2500} FCFA`}
                              </span>
                            </div>
                          ))}
                          {examensDemandes.length === 0 && (
                            <p className="text-[11px] text-slate-600 italic pt-4">Aucun frais estimé.</p>
                          )}
                          <div className="flex justify-between pt-3 font-black text-blue-400 text-sm border-t border-slate-800">
                            <span>Total Estimations</span>
                            <span>
                              {examensDemandes
                                .filter((e) => !e.est_externe && !e.isExternal)
                                .reduce((sum, e) => sum + (e.price || 2500), 0)} FCFA
                            </span>
                          </div>
                        </div>
                      </div>

                      {examensDemandes.some((e) => !e.est_externe && !e.isExternal) && (
                        <button
                          type="button"
                          disabled={isExamsTransmitted}
                          onClick={() => {
                            if (isExamsTransmitted) return;
                            const uncommitted = examensDemandes.some(e => (e.status || 'demandé') === 'demandé');
                            if (!uncommitted) {
                              alert("Tous les examens de ce bulletin sont déjà en cours/payés !");
                              return;
                            }
                            
                            // Log transmission in audit log
                            addDoc(collection(db, 'audit_logs'), {
                              action: 'EXAM_BULLETIN_TRANSMISSION',
                              patientId: patient?.id || 'unknown',
                              patientName: patient?.nom || 'Inconnu',
                              userId: user?.id || 'unknown',
                              userName: user?.name || 'Medecin',
                              timestamp: new Date().toISOString(),
                              details: {
                                examCount: examensDemandes.length,
                                totalCost: examensDemandes.reduce((sum, e) => sum + (e.price || 2500), 0),
                                exams: examensDemandes.map(e => ({ name: e.name, price: e.price || 2500, status: 'demandé' }))
                              }
                            }).catch(err => console.error("Could not write audit log :", err));

                            handleTriggerSendExams();
                            // Turn todos into status paye or transmitted
                            setExamensDemandes(prev => prev.map(e => ({ ...e, status: e.status === 'demandé' ? 'payé' : e.status })));
                            setIsExamsTransmitted(true);
                            alert(`📡 TRANSMISSION AUTOMATIQUE RÉUSSIE !\n\nLes examens ont été transmis aux modules Laboratoire (pour bons de prélèvement) et Facturation (pour encaissement des frais).`);
                          }}
                          className="w-full py-3 bg-purple-600 font-extrabold text-[10px] uppercase tracking-widest text-white rounded-xl hover:bg-purple-700 transition-colors shadow-sm cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                        >
                          {isExamsTransmitted ? '✓ Examens Transmis au Labo & Caisse' : '⚡ Transmettre au Labo & Caisse'}
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })()}

            {activeTab === 'prise_en_charge' && (() => {
              // Drug catalog with details & pricing (Strictly from real database referential)
              const MEDICINE_CATALOG = dbMedications;

              const rawFamilies = Array.from(new Set(MEDICINE_CATALOG.map((d: any) => d.family).filter((f: any) => f && f !== 'Autre' && f !== 'Consommables')));
              const families = ['Tous', 'Médicaments', 'Consommables', ...rawFamilies];

              const filteredCatalog = MEDICINE_CATALOG.filter((drug: any) => {
                const qMed = (medSearchQuery || '').toLowerCase();
                const isCons = Boolean(drug.isConsommable || isConsommableProduct(drug));
                const matchesSearch = (drug.name || '').toLowerCase().includes(qMed) || 
                                      (drug.family || '').toLowerCase().includes(qMed) ||
                                      (drug.forme || '').toLowerCase().includes(qMed);
                const matchesFamily =
                  selectedMedFamily === 'Tous' ||
                  (selectedMedFamily === 'Médicaments' && !isCons) ||
                  (selectedMedFamily === 'Consommables' && isCons) ||
                  drug.family === selectedMedFamily;
                return matchesSearch && matchesFamily;
              });

              const handleAddPrescription = (
                name: string,
                posology: string,
                price: number,
                opts?: {
                  est_externe?: boolean;
                  produit_id?: string | null;
                  quantity?: number;
                  conditionnement?: string;
                  conditionnement_id?: string | null;
                  selectedUnitKey?: string;
                  quantite_unite_base_totale?: number;
                  isConsommable?: boolean;
                  noteUsage?: string;
                }
              ) => {
                if (!name.trim()) return;
                const cleanName = name.trim();
                const isExternal = Boolean(opts?.est_externe);
                const catalogMatch: any = !isExternal
                  ? MEDICINE_CATALOG.find((d: any) =>
                      opts?.produit_id ? d.id === opts.produit_id : (d.name || '').trim().toLowerCase() === cleanName.toLowerCase()
                    )
                  : null;
                const resolvedProduitId = isExternal ? null : opts?.produit_id || catalogMatch?.id || null;
                const isCons = Boolean(opts?.isConsommable ?? (catalogMatch ? isConsommableProduct(catalogMatch) : false));
                const resolvedQty = Math.max(1, Number(opts?.quantity ?? selectedDrugQty) || 1);
                const unitOpts = catalogMatch ? getDispensationUnitOptions(catalogMatch) : [];
                const activeOpt =
                  unitOpts.find((o) => o.key === (opts?.selectedUnitKey || selectedDrugUnitKey)) || unitOpts[0];
                const resolvedCondId = isExternal ? null : (opts?.conditionnement_id !== undefined ? opts.conditionnement_id : activeOpt?.conditionnementId ?? null);
                const resolvedCondLabel = opts?.conditionnement || activeOpt?.label || catalogMatch?.unite_base_label || 'Unité';
                const resolvedBaseTotal =
                  opts?.quantite_unite_base_totale ??
                  resolvedQty * Number(activeOpt?.quantiteUniteBase || 1);
                const resolvedPrice = isExternal ? 0 : Number(activeOpt?.unitPrice ?? price ?? 0);
                const resolvedPosology = isCons ? (opts?.noteUsage ?? consommableUsageNote ?? '').trim() : posology;
                const isExisting = prescriptions.some(p => p.name.trim().toLowerCase() === cleanName.toLowerCase());

                setPrescriptions(prev => {
                  const existingIdx = prev.findIndex(p => p.name.trim().toLowerCase() === cleanName.toLowerCase());
                  if (existingIdx >= 0) {
                    const updated = [...prev];
                    updated[existingIdx] = {
                      ...updated[existingIdx],
                      produit_id: resolvedProduitId,
                      est_externe: isExternal,
                      isExternal: isExternal,
                      isConsommable: isCons,
                      categorie: isCons ? 'Consommable' : 'Médicament',
                      unite_base_label: catalogMatch?.unite_base_label || updated[existingIdx].unite_base_label || 'Unité',
                      posologie: resolvedPosology || (isCons ? '' : 'Selon prescription'),
                      noteUsage: isCons ? resolvedPosology : undefined,
                      quantity: resolvedQty,
                      quantite: resolvedQty,
                      conditionnement_id: resolvedCondId,
                      conditionnement: resolvedCondLabel,
                      selectedUnitKey: opts?.selectedUnitKey || selectedDrugUnitKey || 'BASE',
                      quantite_unite_base_totale: resolvedBaseTotal,
                      price: resolvedPrice
                    };
                    return updated;
                  }
                  return [
                    ...prev,
                    {
                      id: `med-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
                      produit_id: resolvedProduitId,
                      est_externe: isExternal,
                      isExternal: isExternal,
                      isConsommable: isCons,
                      categorie: isCons ? 'Consommable' : 'Médicament',
                      unite_base_label: catalogMatch?.unite_base_label || 'Unité',
                      posologie: resolvedPosology,
                      noteUsage: isCons ? resolvedPosology : undefined,
                      quantity: resolvedQty,
                      quantite: resolvedQty,
                      conditionnement_id: resolvedCondId,
                      conditionnement: resolvedCondLabel,
                      selectedUnitKey: opts?.selectedUnitKey || selectedDrugUnitKey || 'BASE',
                      quantite_unite_base_totale: resolvedBaseTotal,
                      price: resolvedPrice
                    }
                  ];
                });

                if (isExisting) {
                  window.dispatchEvent(new CustomEvent('app-notification', { 
                    detail: `ℹ️ Ligne mise à jour pour « ${cleanName} » (évite les doublons dans l'ordonnance).` 
                  }));
                } else {
                  window.dispatchEvent(new CustomEvent('app-notification', { 
                    detail: isExternal
                      ? `✓ « ${cleanName} » ajouté en Ordonnance Externe (hors pharmacie, non facturé).`
                      : `✓ « ${cleanName} » ajouté à l'ordonnance (sera validé en Pharmacie).`
                  }));
                }

                setSelectedDrugIndex(null);
                setCustomDrugName('');
                setCustomPosology('');
                setSelectedDrugQty(1);
                setSelectedDrugUnitKey('BASE');
                setConsommableUsageNote('');
                // Reset step controls
                setPosologyDose('1 comprimé');
                setPosologyFreq('3 fois par jour');
                setPosologyDuration('5 jours');
                setPosologyTiming('après les repas');
              };

              return (
                <div className="space-y-6">
                  <div className="flex flex-wrap justify-between items-center gap-2 border-b pb-2">
                    <h3 className="text-lg font-black text-slate-800">Ordonnance Clinique &amp; Pharmacie</h3>
                    <div className="flex flex-wrap items-center gap-2">
                      {hospitalProtocols.length > 0 && (
                        <select
                          defaultValue=""
                          onChange={(e) => {
                            const protoId = e.target.value;
                            e.target.value = '';
                            if (protoId) applyHospitalProtocol(protoId);
                          }}
                          className="px-3 py-1.5 rounded-xl bg-indigo-50 border border-indigo-200 text-indigo-800 text-[11px] font-black cursor-pointer outline-none"
                        >
                          <option value="">📋 Protocoles / Packs ({hospitalProtocols.length})</option>
                          {hospitalProtocols.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.name} ({Array.isArray(p.elements) ? p.elements.length : 0} élém.)
                            </option>
                          ))}
                        </select>
                      )}
                      <span className="text-[10px] font-black uppercase text-emerald-600 bg-emerald-50 px-2.5 py-1 rounded-lg border border-emerald-100 font-mono font-bold">
                        Routage Pharmacie → Caisse
                      </span>
                    </div>
                  </div>

                  {lastAppliedProtocolSummary && (
                    <div className="p-3 bg-indigo-50/80 border border-indigo-200 rounded-2xl flex items-center justify-between gap-2 text-xs font-bold text-indigo-900">
                      <span>📋 {lastAppliedProtocolSummary}</span>
                      <button
                        type="button"
                        onClick={() => setLastAppliedProtocolSummary(null)}
                        className="text-indigo-500 hover:text-indigo-800 cursor-pointer"
                      >
                        <X size={14} />
                      </button>
                    </div>
                  )}

                  <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
                    {/* COL 1: Spacious Catalog & Category Browser (Matching Examens Labo — lg:col-span-5) */}
                    <div className="lg:col-span-5 bg-white border border-slate-200 rounded-[32px] p-6 shadow-sm space-y-4">
                      <div>
                        <h4 className="text-xs font-black text-slate-800 uppercase tracking-wider mb-1">1. Catalogue Pharmacie &amp; Consommables</h4>
                        <p className="text-[11px] text-slate-500 font-medium">Filtrez par catégorie, recherchez et sélectionnez un produit.</p>
                      </div>

                      {/* Search & Category Dropdown */}
                      <div className="space-y-2.5">
                        <div className="flex flex-col sm:flex-row gap-2">
                          <input 
                            type="text"
                            placeholder="🔍 Rechercher médicament, consommable ou protocole..."
                            value={medSearchQuery}
                            onChange={e => setMedSearchQuery(e.target.value)}
                            className="flex-1 p-3 border border-slate-200 rounded-xl text-xs font-bold outline-none focus:border-blue-600 bg-slate-50/50"
                          />
                          {families.length > 1 && (
                            <select
                              value={selectedMedFamily}
                              onChange={e => setSelectedMedFamily(e.target.value)}
                              aria-label="Filtrer par catégorie"
                              className="sm:w-48 shrink-0 px-3 py-2.5 border border-slate-200 rounded-xl text-xs font-bold text-slate-700 outline-none focus:border-blue-600 bg-slate-50/50 cursor-pointer"
                            >
                              {families.map(fam => (
                                <option key={fam} value={fam}>
                                  {fam === 'Tous' ? 'Toutes catégories' : fam}
                                </option>
                              ))}
                            </select>
                          )}
                        </div>

                        {/* Grouped Protocol matches inside Medication Search */}
                        {medSearchQuery.trim().length >= 2 && (() => {
                          const qProto = normalizeProtocolLookupText(medSearchQuery);
                          const matchingProtos = hospitalProtocols.filter((p) =>
                            normalizeProtocolLookupText(`${p.name || ''} ${p.code || ''} ${p.category || ''}`).includes(qProto)
                          );
                          if (matchingProtos.length === 0) return null;
                          return (
                            <div className="p-2.5 bg-indigo-50/80 border border-indigo-200 rounded-2xl space-y-1.5">
                              <span className="text-[9px] font-black uppercase tracking-wider text-indigo-700 block">
                                📋 Protocoles correspondants ({matchingProtos.length})
                              </span>
                              <div className="flex flex-wrap gap-1.5">
                                {matchingProtos.map((p) => (
                                  <button
                                    key={p.id}
                                    type="button"
                                    onClick={() => {
                                      applyHospitalProtocol(p.id);
                                      setMedSearchQuery('');
                                    }}
                                    className="px-2.5 py-1 rounded-lg bg-white hover:bg-indigo-600 hover:text-white text-indigo-900 border border-indigo-300 text-[10px] font-black transition-colors cursor-pointer"
                                  >
                                    📋 {p.name}
                                  </button>
                                ))}
                              </div>
                            </div>
                          );
                        })()}
                      </div>

                      {/* Roomy 2-Column Product Grid (Matching Examens Labo) */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 max-h-[340px] overflow-y-auto pr-1 custom-scrollbar">
                        {filteredCatalog.map((drug: any, cIdx) => {
                          const realIdx = MEDICINE_CATALOG.findIndex(d => d.name === drug.name);
                          const isSelected = selectedDrugIndex === realIdx;
                          const currentStock = drug.stock !== undefined ? drug.stock : 0;
                          const isOutOfStock = currentStock <= 0;
                          const isCons = Boolean(drug.isConsommable || isConsommableProduct(drug));
                          const existingPrescr = prescriptions.find(p => p.name.trim().toLowerCase() === drug.name.trim().toLowerCase());
                          const isPrescribed = Boolean(existingPrescr);
                          const unitLabel = drug.unite_base_label || 'Unité';
                          const condText = drug.conditionnements?.length > 0 ? `${drug.conditionnements.length} cond.` : unitLabel;

                          return (
                            <button
                              key={drug.id || cIdx}
                              type="button"
                              onClick={() => {
                                if (isOutOfStock) {
                                  const alts = MEDICINE_CATALOG.filter(d => 
                                    d.family === drug.family && 
                                    (d.stock !== undefined ? d.stock > 0 : true) && 
                                    d.name !== drug.name
                                  );
                                  setZeroStockDrug(drug);
                                  setZeroStockAlternatives(alts);
                                  setShowZeroStockModal(true);
                                  return;
                                }

                                setSelectedDrugIndex(realIdx);
                                setCustomDrugName(drug.name);
                                setCustomDrugPrice(drug.price || 0);
                                setSelectedDrugUnitKey(existingPrescr?.selectedUnitKey || 'BASE');
                                setSelectedDrugQty(Math.max(1, Number(existingPrescr?.quantity ?? existingPrescr?.quantite) || 1));
                                setConsommableUsageNote(existingPrescr?.noteUsage || '');

                                if (isCons) {
                                  setCustomPosology('');
                                  return;
                                }

                                if (isPrescribed && existingPrescr) {
                                  setCustomPosology(existingPrescr.posologie);
                                } else if (posologyMode === 'manual') {
                                  setCustomPosology(drug.defaultPosology);
                                } else {
                                  if (drug.name.toLowerCase().includes('paracétamol')) {
                                    setPosologyDose('1 comprimé');
                                    setPosologyFreq('toutes les 8 heures (3 fois/jour)');
                                    setPosologyDuration('5 jours');
                                    setPosologyTiming('après les repas');
                                  } else if (drug.name.toLowerCase().includes('amoxicilline')) {
                                    setPosologyDose('1 comprimé');
                                    setPosologyFreq('matin et soir (2 fois/jour)');
                                    setPosologyDuration('7 jours');
                                    setPosologyTiming('pendant les repas');
                                  } else {
                                    setPosologyDose('1 comprimé');
                                    setPosologyFreq('3 fois par jour');
                                    setPosologyDuration('5 jours');
                                    setPosologyTiming('après les repas');
                                  }
                                }
                              }}
                              className={`p-3 text-left transition-all rounded-2xl border flex flex-col justify-between gap-1.5 cursor-pointer ${
                                isOutOfStock
                                  ? 'bg-rose-50/60 border-rose-200 hover:border-rose-400'
                                  : isSelected 
                                    ? 'bg-blue-50 border-blue-500 ring-2 ring-blue-100 shadow-sm' 
                                    : isPrescribed
                                      ? 'bg-emerald-50/50 border-emerald-300 hover:border-emerald-400'
                                      : 'bg-slate-50/70 border-slate-200 hover:border-emerald-300 hover:bg-white'
                              }`}
                            >
                              <div className="flex justify-between items-center gap-1 w-full">
                                <span
                                  className={`text-[8.5px] font-black uppercase tracking-wider px-1.5 py-0.5 rounded ${
                                    isCons
                                      ? 'bg-teal-100 text-teal-800'
                                      : 'bg-blue-100/80 text-blue-800'
                                  }`}
                                >
                                  {isCons ? 'Consommable' : drug.forme || 'Médicament'}
                                </span>
                                <span className={`text-[10px] font-black font-mono px-1.5 py-0.5 rounded ${
                                  isSelected ? 'bg-blue-100 text-blue-800' : 'bg-white text-slate-700 border border-slate-200'
                                }`}>{drug.price || 0} F</span>
                              </div>
                              <h5 className={`font-extrabold text-xs leading-snug ${isOutOfStock ? 'text-rose-900' : 'text-slate-900'}`}>{drug.name}</h5>
                              <div className="flex items-center justify-between gap-1 text-[9.5px] font-bold text-slate-500">
                                <span className="truncate">{unitLabel} ({condText})</span>
                                {isOutOfStock ? (
                                  <span className="text-rose-600 font-black shrink-0">0 stock</span>
                                ) : (
                                  <span className="text-emerald-700 font-black shrink-0">Stock: {currentStock}</span>
                                )}
                              </div>
                            </button>
                          );
                        })}
                        {filteredCatalog.length === 0 && (
                          <div className="sm:col-span-2 p-6 bg-slate-50 border border-dashed border-slate-200 rounded-2xl text-center text-slate-400 text-xs">
                            <p className="font-semibold text-slate-600">Aucun produit trouvé dans cette catégorie</p>
                            <p className="text-[10px] text-slate-400 mt-0.5">Utilisez le formulaire externe ci-dessous si besoin.</p>
                          </div>
                        )}
                      </div>

                      {/* External / Out-of-Stock Medication cleanly separated BELOW the catalog list */}
                      <div className="bg-amber-50/70 p-3.5 border border-amber-200/80 rounded-2xl space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[9.5px] font-black uppercase tracking-widest text-amber-900 block">
                            + Ajouter un produit hors pharmacie (Externe)
                          </span>
                          <span className="text-[8.5px] font-bold px-1.5 py-0.5 rounded bg-amber-100 text-amber-800">
                            Sans prix • Non facturé
                          </span>
                        </div>
                        <div className="flex flex-wrap gap-2">
                          <input
                            type="text"
                            placeholder="Nom du médicament hors stock..."
                            value={selectedDrugIndex === null ? customDrugName : ''}
                            onChange={e => {
                              setSelectedDrugIndex(null);
                              setCustomDrugName(e.target.value);
                              setCustomDrugPrice(0);
                              setSelectedDrugQty(1);
                              setSelectedDrugUnitKey('BASE');
                              if (posologyMode === 'manual') {
                                setCustomPosology('');
                              }
                            }}
                            className="flex-1 min-w-[160px] p-2 bg-white border border-slate-200 rounded-xl text-xs font-bold outline-none focus:border-amber-600"
                          />
                          <button
                            type="button"
                            disabled={!customDrugName.trim() || selectedDrugIndex !== null}
                            onClick={() =>
                              handleAddPrescription(
                                customDrugName,
                                customPosology || 'Selon prescription médicale',
                                0,
                                { est_externe: true, produit_id: null, quantity: selectedDrugQty, conditionnement: 'Unité' }
                              )
                            }
                            className="px-3.5 py-2 bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white rounded-xl text-[10px] font-black uppercase tracking-wider flex items-center justify-center gap-1 transition-all shadow-xs cursor-pointer"
                          >
                            <Plus size={13} /> Ajouter Externe
                          </button>
                        </div>
                      </div>
                    </div>

                    {/* COL 2: Product Quantity, Packaging & Dosage Configurator (lg:col-span-4) */}
                    <div className="lg:col-span-4 bg-white border border-slate-200 rounded-[32px] p-6 shadow-sm flex flex-col min-h-[480px]">
                      {(() => {
                        const selectedCatalogDrug: any =
                          selectedDrugIndex !== null ? MEDICINE_CATALOG[selectedDrugIndex] : null;
                        const isSelectedCons = Boolean(
                          selectedCatalogDrug && (selectedCatalogDrug.isConsommable || isConsommableProduct(selectedCatalogDrug))
                        );
                        const unitOptions = selectedCatalogDrug
                          ? getDispensationUnitOptions(selectedCatalogDrug)
                          : [
                              {
                                key: 'BASE',
                                label: 'Unité',
                                conditionnementId: null,
                                quantiteUniteBase: 1,
                                unitPrice: customDrugPrice || 0,
                              },
                            ];
                        const activeOpt = unitOptions.find((o) => o.key === selectedDrugUnitKey) || unitOptions[0];
                        const posologyHint =
                          !isSelectedCons && customDrugName
                            ? computePosologySuggestedQty(
                                posologyMode === 'calculator' ? `${posologyDose} ${posologyFreq}` : customPosology,
                                posologyMode === 'calculator' ? posologyDuration : '',
                                selectedCatalogDrug?.unite_base_label || 'Unité'
                              )
                            : null;

                        if (!customDrugName) {
                          return (
                            <div className="flex-1 flex flex-col items-center justify-center text-center p-8 text-slate-400">
                              <div className="w-14 h-14 rounded-full bg-slate-50 flex items-center justify-center mb-3">
                                <Pill size={24} className="text-slate-300" />
                              </div>
                              <h5 className="text-xs font-black uppercase tracking-wider text-slate-700">Aucun produit sélectionné</h5>
                              <p className="text-xs text-slate-400 mt-1 max-w-[220px]">Sélectionnez un médicament ou consommable à gauche pour définir la quantité et l&apos;unité.</p>
                            </div>
                          );
                        }

                        return (
                          <div className="flex-1 flex flex-col justify-between space-y-4 animate-in fade-in duration-300">
                            {/* Selected Product Header */}
                            <div className="bg-slate-50 border border-slate-150 p-4 rounded-2xl flex flex-wrap justify-between items-center gap-2 shadow-xs">
                              <div>
                                <div className="flex items-center gap-1.5">
                                  <span className="text-[8px] font-black uppercase tracking-widest text-slate-400">
                                    {isSelectedCons ? 'CONSOMMABLE SÉLECTIONNÉ' : 'MÉDICAMENT SÉLECTIONNÉ'}
                                  </span>
                                  {isSelectedCons && (
                                    <span className="px-1.5 py-0.5 rounded bg-teal-100 text-teal-800 text-[8px] font-black uppercase">
                                      Sans posologie
                                    </span>
                                  )}
                                </div>
                                <h5 className="text-sm font-black text-slate-900 mt-0.5 truncate max-w-[220px]">{customDrugName}</h5>
                                <span className="text-xs font-black text-emerald-700 font-mono">
                                  {Number(activeOpt?.unitPrice ?? customDrugPrice ?? 0).toLocaleString('fr-FR')} FCFA / {activeOpt?.label || 'Unité'}
                                </span>
                              </div>
                              <button
                                type="button"
                                onClick={() =>
                                  handleAddPrescription(customDrugName, customPosology, Number(activeOpt?.unitPrice ?? customDrugPrice ?? 0), {
                                    produit_id: selectedCatalogDrug?.id || null,
                                    est_externe: !selectedCatalogDrug,
                                    isConsommable: isSelectedCons,
                                    noteUsage: consommableUsageNote,
                                    quantity: selectedDrugQty,
                                    conditionnement_id: activeOpt?.conditionnementId ?? null,
                                    conditionnement: activeOpt?.label || 'Unité',
                                    selectedUnitKey: activeOpt?.key || 'BASE',
                                    quantite_unite_base_totale: selectedDrugQty * Number(activeOpt?.quantiteUniteBase || 1),
                                  })
                                }
                                className="px-4 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white font-black text-xs uppercase tracking-wider rounded-xl transition-all shadow-md shadow-emerald-600/20 flex items-center gap-1.5 cursor-pointer shrink-0"
                              >
                                <CheckCircle2 size={16} /> Ajouter
                              </button>
                            </div>

                            {/* Explicit Quantité & Conditionnement Controls (Always visible for both Médicaments & Consommables) */}
                            <div className="p-3.5 rounded-2xl bg-slate-50/80 border border-slate-200 space-y-2.5">
                              <div className="grid grid-cols-2 gap-3">
                                <div>
                                  <label className="text-[9px] font-black uppercase tracking-widest text-slate-500 block mb-1">
                                    Quantité prescrite
                                  </label>
                                  <div className="inline-flex items-center rounded-xl border border-slate-200 bg-white overflow-hidden w-full">
                                    <button
                                      type="button"
                                      onClick={() => setSelectedDrugQty((q) => Math.max(1, q - 1))}
                                      className="px-3 py-2 text-xs font-black text-slate-700 hover:bg-slate-100 cursor-pointer"
                                    >
                                      -
                                    </button>
                                    <input
                                      type="number"
                                      min={1}
                                      value={selectedDrugQty}
                                      onChange={(e) => setSelectedDrugQty(Math.max(1, parseInt(e.target.value, 10) || 1))}
                                      className="w-full py-2 text-center text-xs font-black text-slate-900 outline-none"
                                    />
                                    <button
                                      type="button"
                                      onClick={() => setSelectedDrugQty((q) => q + 1)}
                                      className="px-3 py-2 text-xs font-black text-slate-700 hover:bg-slate-100 cursor-pointer"
                                    >
                                      +
                                    </button>
                                  </div>
                                </div>
                                <div>
                                  <label className="text-[9px] font-black uppercase tracking-widest text-slate-500 block mb-1">
                                    Unité / Conditionnement
                                  </label>
                                  <select
                                    value={selectedDrugUnitKey}
                                    onChange={(e) => setSelectedDrugUnitKey(e.target.value)}
                                    className="w-full p-2 rounded-xl border border-slate-200 bg-white text-xs font-bold text-slate-800 outline-none"
                                  >
                                    {unitOptions.map((opt) => (
                                      <option key={opt.key} value={opt.key}>
                                        {opt.label}
                                      </option>
                                    ))}
                                  </select>
                                </div>
                              </div>
                              {posologyHint && (
                                <p className="text-[10px] font-bold text-blue-600">
                                  Suggestion posologie : {posologyHint.label} (quantité modifiable librement)
                                </p>
                              )}
                            </div>

                            {isSelectedCons ? (
                              /* Dedicated Simplified Consommable Panel (No Posology!) */
                              <div className="flex-1 space-y-3 p-4 rounded-2xl bg-teal-50/50 border border-teal-200/80">
                                <div className="flex items-center justify-between">
                                  <span className="text-[10px] font-black uppercase tracking-wider text-teal-900">
                                    Consommable Médical — Posologie non requise
                                  </span>
                                </div>
                                <div>
                                  <label className="text-[9px] font-black uppercase tracking-widest text-slate-500 block mb-1">
                                    Note / Indication d&apos;usage (optionnel)
                                  </label>
                                  <input
                                    type="text"
                                    value={consommableUsageNote}
                                    onChange={(e) => setConsommableUsageNote(e.target.value)}
                                    placeholder="Ex: Pour injection IM, pansement stérile..."
                                    className="w-full p-2.5 rounded-xl border border-teal-200 bg-white text-xs font-semibold text-slate-800 outline-none focus:border-teal-600"
                                  />
                                </div>
                              </div>
                            ) : (
                              <>
                                {/* Toggle Mode: Calculator vs Manual */}
                                <div className="grid grid-cols-2 p-1 bg-slate-100 rounded-xl border border-slate-200">
                                  <button
                                    type="button"
                                    onClick={() => setPosologyMode('calculator')}
                                    className={`py-2 text-[10px] font-black uppercase tracking-wider rounded-lg transition-all cursor-pointer ${
                                      posologyMode === 'calculator' 
                                        ? 'bg-white text-blue-600 shadow-sm font-bold' 
                                        : 'text-slate-500 hover:text-slate-800'
                                    }`}
                                  >
                                    📟 Calculateur de Dose
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setPosologyMode('manual');
                                      if (!customPosology) {
                                        const catalogDrug = MEDICINE_CATALOG.find(d => d.name === customDrugName);
                                        setCustomPosology(catalogDrug?.defaultPosology || `${posologyDose}, ${posologyFreq} pendant ${posologyDuration} (${posologyTiming})`);
                                      }
                                    }}
                                    className={`py-2 text-[10px] font-black uppercase tracking-wider rounded-lg transition-all cursor-pointer ${
                                      posologyMode === 'manual' 
                                        ? 'bg-white text-blue-600 shadow-sm font-bold' 
                                        : 'text-slate-500 hover:text-slate-800'
                                    }`}
                                  >
                                    ✍️ Posologie Libre / Perso
                                  </button>
                                </div>

                          {/* Mode-Specific Content Container */}
                          <div className="flex-1 space-y-4">
                            {posologyMode === 'calculator' ? (
                              <div className="space-y-3.5 max-h-[320px] overflow-y-auto pr-1 custom-scrollbar">
                                
                                {/* 1. Dose */}
                                <div>
                                  <label className="text-[8px] font-black uppercase tracking-widest text-slate-500 mb-1 block">1. Dose par prise</label>
                                  <div className="flex flex-wrap gap-1">
                                    {['1 comprimé', '2 comprimés', '0.5 comprimé', '1 sachet', '1 gélule', '1 cuillère à café', '1 cuillère à soupe', '1 ampoule'].map(d => (
                                      <button
                                        key={d}
                                        type="button"
                                        onClick={() => setPosologyDose(d)}
                                        className={`px-2 py-1 rounded-lg text-[10px] font-bold transition-all border cursor-pointer ${
                                          posologyDose === d 
                                            ? 'bg-blue-50 text-blue-700 border-blue-400 font-bold' 
                                            : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                                        }`}
                                      >
                                        {d}
                                      </button>
                                    ))}
                                  </div>
                                  <input 
                                    type="text"
                                    placeholder="Saisir autre dose..."
                                    value={posologyDose}
                                    onChange={e => setPosologyDose(e.target.value)}
                                    className="w-full mt-1.5 p-2 text-xs font-bold border border-slate-200 rounded-lg outline-none focus:border-blue-500 bg-white"
                                  />
                                </div>

                                {/* 2. Freq */}
                                <div>
                                  <label className="text-[8px] font-black uppercase tracking-widest text-slate-500 mb-1 block">2. Fréquence quotidienne</label>
                                  <div className="flex flex-wrap gap-1">
                                    {[
                                      { label: '1 fois/j', val: '1 fois par jour' },
                                      { label: '2 fois/j', val: 'matin et soir (2 fois/jour)' },
                                      { label: '3 fois/j', val: 'matin, midi et soir (3 fois/jour)' },
                                      { label: '4 fois/j', val: '4 fois par jour' },
                                      { label: 'Toutes les 8h', val: 'toutes les 8 heures (3 fois/jour)' },
                                      { label: 'Si besoin', val: 'uniquement en cas de crise (douleur/fièvre)' }
                                    ].map(f => (
                                      <button
                                        key={f.label}
                                        type="button"
                                        onClick={() => setPosologyFreq(f.val)}
                                        className={`px-2 py-1 rounded-lg text-[10px] font-bold transition-all border cursor-pointer ${
                                          posologyFreq === f.val 
                                            ? 'bg-blue-50 text-blue-700 border-blue-400 font-bold' 
                                            : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                                        }`}
                                      >
                                        {f.label}
                                      </button>
                                    ))}
                                  </div>
                                  <input 
                                    type="text"
                                    placeholder="Saisir autre fréquence..."
                                    value={posologyFreq}
                                    onChange={e => setPosologyFreq(e.target.value)}
                                    className="w-full mt-1.5 p-2 text-xs font-bold border border-slate-200 rounded-lg outline-none focus:border-blue-500 bg-white"
                                  />
                                </div>

                                {/* 3. Duree */}
                                <div>
                                  <label className="text-[8px] font-black uppercase tracking-widest text-slate-500 mb-1 block">3. Durée</label>
                                  <div className="flex flex-wrap gap-1">
                                    {['3 jours', '5 jours', '7 jours', '10 jours', '14 jours', '30 jours', 'Dose unique'].map(dur => (
                                      <button
                                        key={dur}
                                        type="button"
                                        onClick={() => setPosologyDuration(dur)}
                                        className={`px-2 py-1 rounded-lg text-[10px] font-bold transition-all border cursor-pointer ${
                                          posologyDuration === dur 
                                            ? 'bg-blue-50 text-blue-700 border-blue-400 font-bold' 
                                            : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                                        }`}
                                      >
                                        {dur}
                                      </button>
                                    ))}
                                  </div>
                                  <input 
                                    type="text"
                                    placeholder="Saisir autre durée..."
                                    value={posologyDuration}
                                    onChange={e => setPosologyDuration(e.target.value)}
                                    className="w-full mt-1.5 p-2 text-xs font-bold border border-slate-200 rounded-lg outline-none focus:border-blue-500 bg-white"
                                  />
                                </div>

                                {/* 4. Moment */}
                                <div>
                                  <label className="text-[8px] font-black uppercase tracking-widest text-slate-500 mb-1 block">4. Moment de prise</label>
                                  <div className="flex flex-wrap gap-1">
                                    {['après les repas', 'pendant les repas', 'à jeun', 'au coucher', 'indifférent'].map(t => (
                                      <button
                                        key={t}
                                        type="button"
                                        onClick={() => setPosologyTiming(t)}
                                        className={`px-2 py-1 rounded-lg text-[10px] font-bold transition-all border cursor-pointer ${
                                          posologyTiming === t 
                                            ? 'bg-blue-50 text-blue-700 border-blue-400 font-bold' 
                                            : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                                        }`}
                                      >
                                        {t}
                                      </button>
                                    ))}
                                  </div>
                                </div>

                              </div>
                            ) : (
                              <div className="space-y-2 animate-in fade-in duration-300">
                                <label className="text-[9px] font-black uppercase tracking-widest text-slate-400 mb-1 block">Rédiger votre posologie personnalisée</label>
                                <textarea
                                  value={customPosology}
                                  onChange={e => setCustomPosology(e.target.value)}
                                  className="w-full p-4 border border-slate-200 bg-white rounded-xl text-xs font-bold text-slate-800 h-44 focus:outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500"
                                  placeholder="Saisissez la posologie libre... ex: 2 comprimés le soir en cas d'épisode douloureux intense, max 3 jours."
                                />
                                <p className="text-[10px] text-slate-400 italic">Vous pouvez rédiger librement ou copier-coller des instructions spécifiques.</p>
                              </div>
                            )}

                            {/* Generated Posology Display (Interactive) */}
                            {posologyMode === 'calculator' && (
                              <div className="bg-blue-50/60 border border-blue-150 rounded-2xl p-3.5 shadow-inner">
                                <span className="text-[8px] font-black text-blue-500 uppercase tracking-widest block mb-0.5">Aperçu de la posologie générée</span>
                                <p className="text-xs font-black text-slate-800 italic">
                                  "{customPosology}"
                                </p>
                              </div>
                            )}
                          </div>
                          </>
                        )}

                          {/* Save to prescription button */}
                          <div className="pt-2">
                            <button
                              type="button"
                              onClick={() =>
                                handleAddPrescription(customDrugName, customPosology, Number(activeOpt?.unitPrice ?? customDrugPrice ?? 0), {
                                  produit_id: selectedCatalogDrug?.id || null,
                                  est_externe: !selectedCatalogDrug,
                                  isConsommable: isSelectedCons,
                                  noteUsage: consommableUsageNote,
                                  quantity: selectedDrugQty,
                                  conditionnement_id: activeOpt?.conditionnementId ?? null,
                                  conditionnement: activeOpt?.label || 'Unité',
                                  selectedUnitKey: activeOpt?.key || 'BASE',
                                  quantite_unite_base_totale: selectedDrugQty * Number(activeOpt?.quantiteUniteBase || 1),
                                })
                              }
                              className="w-full py-3.5 bg-emerald-600 hover:bg-emerald-700 text-white font-black text-[10px] uppercase tracking-widest rounded-xl transition-all shadow-lg shadow-emerald-600/15 flex items-center justify-center gap-1.5 cursor-pointer"
                            >
                              <CheckCircle2 size={16} /> Ajouter à l'Ordonnance
                            </button>
                          </div>
                        </div>
                        );
                        })()}
                    </div>

                    {/* COL 3: Current Prescriptions & Billing (lg:col-span-3) */}
                    <div className="lg:col-span-3 space-y-4">
                      {/* Prescriptions Box */}
                      <div className="bg-white border border-slate-200 rounded-[32px] p-5 shadow-sm space-y-4">
                        <div>
                          <h4 className="text-xs font-black text-slate-800 uppercase tracking-wider">Lignes prescrites ({prescriptions.length})</h4>
                          <p className="text-[10px] text-slate-400 font-medium">Contenu actuel de l'ordonnance.</p>
                        </div>

                        <div className="space-y-2 max-h-[220px] overflow-y-auto pr-1 custom-scrollbar">
                          {prescriptions.map((p, idx) => {
                            const prescrKey = (p as any).id || `${p.name}-${idx}`;
                            return (
                            <div key={prescrKey} className="p-3 bg-slate-50 border border-slate-150 rounded-xl flex justify-between items-start gap-2 relative group hover:bg-white transition-colors">
                              <div className="flex-1 min-w-0">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <h6 className="font-extrabold text-slate-900 text-xs truncate">{p.name}</h6>
                                  {(p.isConsommable || isConsommableProduct(p)) && (
                                    <span className="px-1.5 py-0.5 rounded bg-teal-100 text-teal-800 text-[8.5px] font-black uppercase">
                                      Consommable
                                    </span>
                                  )}
                                  <div className="inline-flex items-center rounded border border-slate-200 bg-white overflow-hidden">
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setPrescriptions((prev) =>
                                          prev.map((item, i) => {
                                            if (i !== idx) return item;
                                            const nextQ = Math.max(1, Number(item.quantity || item.quantite || 1) - 1);
                                            const ratio = Number(item.quantite_unite_base_totale || item.quantity || 1) / Math.max(1, Number(item.quantity || item.quantite || 1));
                                            return { ...item, quantity: nextQ, quantite: nextQ, quantite_unite_base_totale: Math.max(1, Math.round(nextQ * ratio)) };
                                          })
                                        )
                                      }
                                      className="px-1.5 py-0.5 text-[10px] font-black text-slate-600 hover:bg-slate-100 cursor-pointer"
                                    >
                                      -
                                    </button>
                                    <span className="px-1.5 text-[10px] font-black text-indigo-800">
                                      {Number(p.quantity || p.quantite || 1)}
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setPrescriptions((prev) =>
                                          prev.map((item, i) => {
                                            if (i !== idx) return item;
                                            const nextQ = Math.max(1, Number(item.quantity || item.quantite || 1) + 1);
                                            const ratio = Number(item.quantite_unite_base_totale || item.quantity || 1) / Math.max(1, Number(item.quantity || item.quantite || 1));
                                            return { ...item, quantity: nextQ, quantite: nextQ, quantite_unite_base_totale: Math.max(1, Math.round(nextQ * ratio)) };
                                          })
                                        )
                                      }
                                      className="px-1.5 py-0.5 text-[10px] font-black text-slate-600 hover:bg-slate-100 cursor-pointer"
                                    >
                                      +
                                    </button>
                                  </div>
                                  {p.conditionnement && (
                                    <span className="px-1.5 py-0.5 rounded bg-slate-200 text-slate-700 text-[8.5px] font-bold">
                                      {p.conditionnement}
                                    </span>
                                  )}
                                </div>
                                <p className="text-[9px] text-slate-500 font-semibold italic line-clamp-2 mt-0.5">{p.posologie}</p>
                                {p.est_externe || p.isExternal ? (
                                  <span className="inline-block mt-1 px-1.5 py-0.5 rounded bg-slate-200 text-slate-700 text-[8.5px] font-black uppercase">
                                    Hors pharmacie / Externe
                                  </span>
                                ) : (
                                  <span className="text-[9px] font-black text-emerald-600 font-mono mt-1 block font-bold">
                                    {(Number(p.price || 0) * Math.max(1, Number(p.quantity || 1))).toLocaleString('fr-FR')} F (Catalogue Pharmacie)
                                  </span>
                                )}
                              </div>
                              <button
                                type="button"
                                onClick={() => setPrescriptions(prev => prev.filter((_, i) => i !== idx))}
                                className="text-slate-400 hover:text-rose-600 p-1 rounded-lg hover:bg-rose-50 transition-colors cursor-pointer"
                                title="Supprimer de l'ordonnance"
                              >
                                <Trash2 size={13} />
                              </button>
                            </div>
                          );
                          })}

                          {prescriptions.length === 0 && (
                            <p className="text-center text-xs text-slate-400 italic py-6">Aucune ligne pour l'instant.</p>
                          )}
                        </div>

                        {/* Invoice & pricing summary (Catalog Pharmacie only — excludes External meds) */}
                        <div className="bg-gradient-to-br from-slate-900 to-slate-950 text-white rounded-2xl p-4 space-y-2 shadow-lg">
                          <span className="text-[8px] font-black text-slate-400 uppercase tracking-widest block">ESTIMATION PHARMACIE (VALIDÉE AU COMPTOIR)</span>
                          <div className="flex justify-between items-center py-1">
                            <span className="text-[11px] font-bold text-slate-300">Catalogue / Externe</span>
                            <span className="text-xs font-black">
                              {prescriptions.filter(p => !p.est_externe && !p.isExternal).length} / {prescriptions.filter(p => p.est_externe || p.isExternal).length}
                            </span>
                          </div>
                          <div className="flex justify-between items-center border-t border-slate-800 pt-2 font-black text-sm">
                            <span>Estimé Pharmacie</span>
                            <span className="text-emerald-400 font-mono font-bold">
                              {prescriptions
                                .filter(p => !p.est_externe && !p.isExternal)
                                .reduce((sum, p) => sum + Number(p.price || 0) * Math.max(1, Number(p.quantity || 1)), 0)
                                .toLocaleString('fr-FR')}{' '}
                              F
                            </span>
                          </div>
                        </div>
                      </div>

                      {/* Transmit button */}
                      {prescriptions.length > 0 && (
                        <button
                          type="button"
                          disabled={isPrescriptionTransmitted}
                          onClick={() => {
                            if (isPrescriptionTransmitted) return;
                            handleTriggerSendPrescription();
                          }}
                          className="w-full py-3.5 bg-blue-600 hover:bg-blue-700 text-white font-black text-[10px] uppercase tracking-widest rounded-2xl transition-all shadow-xl shadow-blue-600/20 flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                        >
                          {isPrescriptionTransmitted ? '✓ Ordonnance Transmise à la Pharmacie & Caisse' : '⚡ Transmettre à la Pharmacie & Caisse'}
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Soins Infirmiers sélectionnés (Protocole ou Prescription directe — Individuellement modifiables/supprimables) */}
                  {(soinsDemandes.length > 0 || dbSoinsActs.length > 0) && (
                    <div className="bg-white border border-teal-200/90 rounded-[32px] p-5 space-y-3 shadow-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-teal-100 pb-3">
                        <div className="flex items-center gap-2.5">
                          <div className="w-8 h-8 rounded-xl bg-teal-600 text-white flex items-center justify-center font-bold">
                            <Syringe size={15} />
                          </div>
                          <div>
                            <h4 className="text-xs font-black text-slate-900 uppercase tracking-wider">
                              Soins Infirmiers à Prescrire ({soinsDemandes.length})
                            </h4>
                            <p className="text-[10px] text-slate-500 font-medium">
                              Routage automatique → Soins Infirmiers &amp; Caisse (avec règles Partenaire et déduction consommables à l'exécution)
                            </p>
                          </div>
                        </div>
                        <div className="flex items-center gap-2 flex-wrap">
                          {dbSoinsActs.length > 0 && (
                            <select
                              defaultValue=""
                              onChange={(e) => {
                                const actId = e.target.value;
                                e.target.value = '';
                                const found = dbSoinsActs.find((a) => a.id === actId);
                                if (!found) return;
                                setSoinsDemandes((prev) => {
                                  if (prev.some((s) => normalizeProtocolLookupText(s.name) === normalizeProtocolLookupText(found.name))) {
                                    return prev;
                                  }
                                  return [
                                    ...prev,
                                    {
                                      id: found.id,
                                      acte_id: found.id,
                                      name: found.name,
                                      instructions: 'À réaliser par l’équipe infirmière',
                                      quantity: 1,
                                      price: Number(found.price || 0),
                                      isTransmitted: false,
                                    },
                                  ];
                                });
                                setIsSoinsTransmitted(false);
                              }}
                              className="px-3 py-1.5 rounded-xl bg-teal-50 border border-teal-200 text-teal-900 text-[11px] font-black cursor-pointer outline-none"
                            >
                              <option value="">+ Ajouter un Soin Infirmier ({dbSoinsActs.length})</option>
                              {dbSoinsActs.map((s) => (
                                <option key={s.id} value={s.id}>
                                  {s.name} ({Number(s.price || 0).toLocaleString('fr-FR')} FCFA)
                                </option>
                              ))}
                            </select>
                          )}
                          {soinsDemandes.some((s) => !s.isTransmitted) && (
                            <button
                              type="button"
                              disabled={isTransmittingSoins}
                              onClick={handleTransmitPendingSoins}
                              className="px-4 py-2 bg-teal-600 hover:bg-teal-700 disabled:bg-slate-300 disabled:cursor-not-allowed text-white rounded-xl text-[10px] font-black uppercase tracking-wider shadow-sm cursor-pointer inline-flex items-center gap-1.5"
                            >
                              {isTransmittingSoins ? (
                                <>
                                  <Loader2 size={12} className="animate-spin" />
                                  <span>Transmission...</span>
                                </>
                              ) : (
                                <span>⚡ Transmettre aux Soins &amp; Caisse</span>
                              )}
                            </button>
                          )}
                        </div>
                      </div>

                      {soinsDemandes.length === 0 ? (
                        <p className="text-xs text-slate-400 italic py-2">
                          Aucun soin infirmier en attente de transmission. Sélectionnez un soin ci-dessus ou appliquez un Protocole contenant des actes infirmiers.
                        </p>
                      ) : (
                        <div className="space-y-2">
                          {soinsDemandes.map((soin, sIdx) => (
                            <div
                              key={`${soin.id}-${sIdx}`}
                              className="flex items-center justify-between gap-3 p-3 rounded-2xl bg-teal-50/50 border border-teal-200/70 text-xs"
                            >
                              <div className="min-w-0">
                                <div className="flex items-center gap-2 flex-wrap">
                                  <span className="font-black text-slate-900">{soin.name}</span>
                                  {soin.quantity > 1 && (
                                    <span className="px-1.5 py-0.5 rounded bg-teal-100 text-teal-800 text-[10px] font-black">
                                      ×{soin.quantity}
                                    </span>
                                  )}
                                  {soin.fromProtocol && (
                                    <span className="px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-800 text-[9px] font-bold">
                                      📋 {soin.fromProtocol}
                                    </span>
                                  )}
                                  {soin.isTransmitted && (
                                    <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[9px] font-black">
                                      ✓ Transmis
                                    </span>
                                  )}
                                </div>
                                {soin.instructions && (
                                  <p className="text-[11px] text-slate-600 mt-0.5">{soin.instructions}</p>
                                )}
                              </div>
                              <div className="flex items-center gap-2.5 shrink-0">
                                <span className="font-black text-teal-800 font-mono">
                                  {(Number(soin.price || 0) * Math.max(1, Number(soin.quantity || 1))).toLocaleString('fr-FR')} FCFA
                                </span>
                                {!soin.isTransmitted && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setSoinsDemandes((prev) => prev.filter((_, idx) => idx !== sIdx))
                                    }
                                    className="p-1 text-slate-400 hover:text-rose-600 rounded-lg hover:bg-rose-50 cursor-pointer"
                                    title="Retirer ce soin"
                                  >
                                    <X size={14} />
                                  </button>
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Suivi des Soins Infirmiers Prescrits en temps réel */}
                  <div className="bg-slate-50 border border-slate-200/90 rounded-[32px] p-5 space-y-3">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-200/60 pb-3">
                      <div className="flex items-center gap-2.5">
                        <div className="w-8 h-8 rounded-xl bg-teal-100 text-teal-700 flex items-center justify-center font-bold">
                          <Syringe size={16} />
                        </div>
                        <div>
                          <h4 className="text-xs font-black text-slate-900 uppercase tracking-wider flex items-center gap-2">
                            Soins Infirmiers Prescrits ({liveNursingActs.length})
                            <span className="text-[9px] font-bold text-teal-700 bg-teal-50 border border-teal-200 px-2 py-0.5 rounded-full lowercase">
                              synchro temps réel
                            </span>
                          </h4>
                          <p className="text-[10px] text-slate-500 font-medium">
                            Statut de réalisation par l'équipe infirmière
                          </p>
                        </div>
                      </div>
                      <span className="text-[10px] font-mono text-slate-400 font-bold self-start sm:self-auto">
                        Table: nursing_acts
                      </span>
                    </div>

                    {liveNursingActs.length === 0 ? (
                      <div className="py-5 text-center bg-white rounded-2xl border border-dashed border-slate-200">
                        <p className="text-xs font-bold text-slate-400">Aucun soin infirmier prescrit pour cette consultation</p>
                        <p className="text-[10px] text-slate-400 mt-0.5">Les actes prescrits apparaîtront ici avec leur statut d'exécution en direct.</p>
                      </div>
                    ) : (
                      <div className="space-y-2.5">
                        {liveNursingActs.map((act) => {
                          const isDone = act.status === 'FAIT';
                          return (
                            <div
                              key={act.id}
                              className={`p-3.5 rounded-2xl border transition-all ${
                                isDone 
                                  ? 'bg-emerald-50/60 border-emerald-200/80 shadow-xs' 
                                  : 'bg-amber-50/50 border-amber-200/80'
                              }`}
                            >
                              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                                <div className="flex items-center gap-2">
                                  {act.priority && (
                                    <span className={`px-2 py-0.5 rounded-md text-[9px] font-black uppercase tracking-wider ${
                                      act.priority === 'CRITIQUE' ? 'bg-rose-100 text-rose-700 border border-rose-200' :
                                      act.priority === 'URGENT' ? 'bg-amber-100 text-amber-700 border border-amber-200' :
                                      'bg-slate-100 text-slate-600 border border-slate-200'
                                    }`}>
                                      {act.priority}
                                    </span>
                                  )}
                                  <span className="text-xs font-black text-slate-900">{act.actType}</span>
                                  {act.timing && <span className="text-[11px] text-slate-400 font-medium">• {act.timing}</span>}
                                </div>

                                <div className="flex items-center gap-2">
                                  <span className={`px-2.5 py-1 rounded-full text-[10px] font-black uppercase tracking-wider flex items-center gap-1.5 ${
                                    isDone
                                      ? 'bg-emerald-100 text-emerald-800 border border-emerald-300'
                                      : 'bg-amber-100 text-amber-800 border border-amber-300'
                                  }`}>
                                    {isDone ? (
                                      <>
                                        <CheckCircle2 size={13} className="text-emerald-600" />
                                        <span>Exécuté / Fait</span>
                                      </>
                                    ) : (
                                      <>
                                        <span className="w-2 h-2 rounded-full bg-amber-500 animate-pulse" />
                                        <span>En attente</span>
                                      </>
                                    )}
                                  </span>
                                </div>
                              </div>

                              {act.instructions && (
                                <p className="text-[11px] text-slate-700 mt-1.5 bg-white/70 p-2 rounded-xl border border-slate-200/40">
                                  <span className="font-bold text-slate-900">Consigne médecin : </span>{act.instructions}
                                </p>
                              )}

                              {isDone && (
                                <div 
                                  title={`Exécuté par ${act.executedBy || 'Infirmier(ère)'} à ${act.executionTime || act.time}`}
                                  className="mt-2 text-xs bg-emerald-100/70 text-emerald-950 p-2.5 rounded-xl border border-emerald-200 flex flex-col sm:flex-row sm:items-center justify-between gap-1.5"
                                >
                                  <div>
                                    <span className="font-black">✓ Exécuté par : </span>
                                    <span className="underline decoration-emerald-400 font-bold">{act.executedBy || 'Infirmier(ère)'}</span>
                                    {act.executionNotes && (
                                      <p className="mt-0.5 text-[11px] italic text-emerald-900 font-medium">« {act.executionNotes} »</p>
                                    )}
                                  </div>
                                  <span className="text-[10px] font-mono text-emerald-800 font-bold shrink-0">
                                    {act.executionDate || act.date} à {act.executionTime || act.time}
                                  </span>
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {/* Notes / Orientation */}
                  <div className="mt-4">
                    <div className="flex justify-between items-center mb-2">
                      <label className="text-[10px] font-black uppercase tracking-widest text-slate-500 font-bold">Orientation / Indications d'hospitalisation</label>
                      <VoiceDictationButton
                        currentValue={orientation}
                        onTranscript={setOrientation}
                        fieldLabel="Orientation & Conduite"
                      />
                    </div>
                    <SmartAutocompleteTextarea
                      domain="observation"
                      hospitalId={activeTenantId}
                      value={orientation}
                      onValueChange={val => setOrientation(val)}
                      className="w-full p-4 border border-slate-200 rounded-2xl outline-none text-xs font-semibold focus:border-blue-500 bg-white"
                      placeholder="Ex: Patient orienté de toute urgence pour surveillance continue clinique..."
                      rows={3}
                    />
                  </div>
                </div>
              );
            })()}

            {activeTab === 'soins' && (() => {
              const qSoins = normalizeProtocolLookupText(soinsSearchQuery);
              const filteredSoinsCatalog = dbSoinsActs.filter((s) =>
                !qSoins || normalizeProtocolLookupText(`${s.name || ''} ${s.category || ''}`).includes(qSoins)
              );
              const hasUnsentSoins = soinsDemandes.some((s) => !s.isTransmitted);

              return (
                <div className="space-y-6 animate-in fade-in">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b pb-3">
                    <div>
                      <h3 className="text-lg font-black text-slate-900 flex items-center gap-2">
                        <Syringe size={18} className="text-teal-600" />
                        <span>Prescription &amp; Suivi des Soins Infirmiers</span>
                      </h3>
                      <p className="text-xs text-slate-500 font-medium">
                        Sélectionnez des actes depuis le référentiel des soins, précisez les consignes et transmettez à la salle de soins &amp; Caisse.
                      </p>
                    </div>
                    {hasUnsentSoins && (
                      <button
                        type="button"
                        disabled={isTransmittingSoins}
                        onClick={handleTransmitPendingSoins}
                        className="px-4 py-2.5 bg-teal-600 hover:bg-teal-700 disabled:bg-slate-300 disabled:cursor-not-allowed text-white rounded-xl text-xs font-black uppercase tracking-wider shadow-sm cursor-pointer shrink-0 flex items-center gap-1.5"
                      >
                        {isTransmittingSoins ? (
                          <>
                            <Loader2 size={13} className="animate-spin" />
                            <span>Transmission...</span>
                          </>
                        ) : (
                          <>
                            <Send size={13} />
                            <span>Transmettre ({soinsDemandes.filter((s) => !s.isTransmitted).length})</span>
                          </>
                        )}
                      </button>
                    )}
                  </div>

                  <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
                    {/* Col 1: Searchable Soins Referential */}
                    <div className="lg:col-span-5 bg-white border border-slate-200 rounded-[28px] p-5 shadow-xs space-y-3">
                      <h4 className="text-xs font-black text-slate-800 uppercase tracking-wider">
                        1. Référentiel des Soins Infirmiers ({dbSoinsActs.length})
                      </h4>
                      <input
                        type="text"
                        placeholder="🔍 Rechercher un soin (injection, pansement, perfusion...)"
                        value={soinsSearchQuery}
                        onChange={(e) => setSoinsSearchQuery(e.target.value)}
                        className="w-full p-2.5 border border-slate-200 rounded-xl text-xs font-bold outline-none focus:border-teal-600 bg-slate-50/50"
                      />
                      <div className="max-h-[320px] overflow-y-auto divide-y divide-slate-100 rounded-xl border border-slate-200 custom-scrollbar">
                        {filteredSoinsCatalog.length === 0 ? (
                          <p className="p-4 text-xs text-slate-400 italic text-center">
                            Aucun soin infirmier configuré dans Référentiels (catégorie SOINS).
                          </p>
                        ) : (
                          filteredSoinsCatalog.map((act) => {
                            const isAdded = soinsDemandes.some(
                              (s) => normalizeProtocolLookupText(s.name) === normalizeProtocolLookupText(act.name)
                            );
                            return (
                              <button
                                key={act.id}
                                type="button"
                                onClick={() => {
                                  setSoinsDemandes((prev) => {
                                    if (prev.some((s) => normalizeProtocolLookupText(s.name) === normalizeProtocolLookupText(act.name))) {
                                      return prev;
                                    }
                                    return [
                                      ...prev,
                                      {
                                        id: act.id,
                                        acte_id: act.id,
                                        name: act.name,
                                        instructions: '',
                                        quantity: 1,
                                        price: Number(act.price || 0),
                                        scheduledTime: '',
                                        isTransmitted: false,
                                      },
                                    ];
                                  });
                                  setIsSoinsTransmitted(false);
                                }}
                                className={`w-full px-3.5 py-2.5 text-left flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                                  isAdded ? 'bg-teal-50/80' : 'hover:bg-slate-50'
                                }`}
                              >
                                <div className="min-w-0">
                                  <p className="text-xs font-extrabold text-slate-900 truncate">{act.name}</p>
                                  <p className="text-[10px] font-bold text-slate-400">{act.category || 'Soins Infirmiers'}</p>
                                </div>
                                <span className="text-xs font-black font-mono text-teal-700 shrink-0">
                                  {Number(act.price || 0).toLocaleString('fr-FR')} F
                                </span>
                              </button>
                            );
                          })
                        )}
                      </div>
                    </div>

                    {/* Col 2: Selected Soins to Prescribe */}
                    <div className="lg:col-span-7 space-y-4">
                      <div className="bg-white border border-teal-200 rounded-[28px] p-5 shadow-xs space-y-3">
                        <h4 className="text-xs font-black text-slate-900 uppercase tracking-wider">
                          2. Soins Sélectionnés ({soinsDemandes.length})
                        </h4>
                        {soinsDemandes.length === 0 ? (
                          <p className="text-xs text-slate-400 italic py-4 text-center border border-dashed border-slate-200 rounded-xl">
                            Cliquez sur un acte à gauche (ou appliquez un protocole) pour prescrire un soin infirmier.
                          </p>
                        ) : (
                          <div className="space-y-2.5">
                            {soinsDemandes.map((soin, sIdx) => (
                              <div
                                key={`${soin.id}-${sIdx}`}
                                className="p-3.5 rounded-2xl bg-teal-50/50 border border-teal-200/80 space-y-2"
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <div className="flex items-center gap-2 flex-wrap min-w-0">
                                    <span className="text-xs font-black text-slate-900">{soin.name}</span>
                                    {soin.fromProtocol && (
                                      <span className="px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-800 text-[9px] font-bold">
                                        📋 {soin.fromProtocol}
                                      </span>
                                    )}
                                    {soin.isTransmitted && (
                                      <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[9px] font-black">
                                        ✓ Transmis
                                      </span>
                                    )}
                                  </div>
                                  <div className="flex items-center gap-2 shrink-0">
                                    <span className="text-xs font-black font-mono text-teal-800">
                                      {(Number(soin.price || 0) * Math.max(1, Number(soin.quantity || 1))).toLocaleString('fr-FR')} FCFA
                                    </span>
                                    {!soin.isTransmitted && (
                                      <button
                                        type="button"
                                        onClick={() => setSoinsDemandes((prev) => prev.filter((_, idx) => idx !== sIdx))}
                                        className="p-1 text-slate-400 hover:text-rose-600 rounded-lg hover:bg-rose-50 cursor-pointer"
                                        title="Retirer ce soin"
                                      >
                                        <X size={14} />
                                      </button>
                                    )}
                                  </div>
                                </div>

                                {!soin.isTransmitted && (
                                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                                    <div className="sm:col-span-2">
                                      <label className="text-[9px] font-black uppercase text-slate-500 block mb-0.5">Qté</label>
                                      <input
                                        type="number"
                                        min={1}
                                        value={soin.quantity || 1}
                                        onChange={(e) => {
                                          const q = Math.max(1, parseInt(e.target.value, 10) || 1);
                                          setSoinsDemandes((prev) =>
                                            prev.map((item, idx) => (idx === sIdx ? { ...item, quantity: q } : item))
                                          );
                                        }}
                                        className="w-full px-2.5 py-1.5 rounded-xl border border-teal-200 bg-white text-xs font-black text-center outline-none focus:border-teal-600"
                                      />
                                    </div>
                                    <div className="sm:col-span-3">
                                      <label className="text-[9px] font-black uppercase text-slate-500 block mb-0.5">Heure prévue (opt.)</label>
                                      <input
                                        type="time"
                                        value={soin.scheduledTime || ''}
                                        onChange={(e) => {
                                          const val = e.target.value;
                                          setSoinsDemandes((prev) =>
                                            prev.map((item, idx) => (idx === sIdx ? { ...item, scheduledTime: val } : item))
                                          );
                                        }}
                                        className="w-full px-2.5 py-1.5 rounded-xl border border-teal-200 bg-white text-xs font-bold outline-none focus:border-teal-600"
                                      />
                                    </div>
                                    <div className="sm:col-span-7">
                                      <label className="text-[9px] font-black uppercase text-slate-500 block mb-0.5">Consignes / Instructions</label>
                                      <input
                                        type="text"
                                        placeholder="Ex: Voie IM, surveillance 15 min..."
                                        value={soin.instructions || ''}
                                        onChange={(e) => {
                                          const val = e.target.value;
                                          setSoinsDemandes((prev) =>
                                            prev.map((item, idx) => (idx === sIdx ? { ...item, instructions: val } : item))
                                          );
                                        }}
                                        className="w-full px-2.5 py-1.5 rounded-xl border border-teal-200 bg-white text-xs font-semibold outline-none focus:border-teal-600"
                                      />
                                    </div>
                                  </div>
                                )}
                              </div>
                            ))}
                          </div>
                        )}
                      </div>

                      {/* Live Execution Tracking in Soins Infirmiers */}
                      <div className="bg-slate-50 border border-slate-200/90 rounded-[28px] p-5 space-y-3">
                        <h4 className="text-xs font-black text-slate-800 uppercase tracking-wider">
                          3. Suivi en temps réel — Salle de Soins ({liveNursingActs.length})
                        </h4>
                        {liveNursingActs.length === 0 ? (
                          <p className="text-xs text-slate-400 italic">Aucun soin transmis pour ce patient pour le moment.</p>
                        ) : (
                          <div className="space-y-2">
                            {liveNursingActs.map((act) => {
                              const isDone = String(act.status || '').toUpperCase() === 'FAIT';
                              return (
                                <div
                                  key={act.id}
                                  className={`p-3 rounded-2xl border text-xs ${
                                    isDone ? 'bg-emerald-50/70 border-emerald-200' : 'bg-white border-slate-200'
                                  }`}
                                >
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="font-black text-slate-900">{act.actName || act.actType}</span>
                                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-black uppercase ${
                                      isDone ? 'bg-emerald-100 text-emerald-700' : 'bg-teal-100 text-teal-800'
                                    }`}>
                                      {isDone ? '✓ Fait' : 'À exécuter'}
                                    </span>
                                  </div>
                                  {act.instructions && <p className="text-[11px] text-slate-600 mt-1">{act.instructions}</p>}
                                  {isDone && act.executedBy && (
                                    <p className="text-[11px] font-bold text-emerald-800 mt-1">
                                      Exécuté par {act.executedBy} {act.executionTime ? `à ${act.executionTime}` : ''}
                                    </p>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              );
            })()}

            {activeTab === 'observation' && (
              <div className="space-y-6 animate-in fade-in h-full flex flex-col">
                <div className="flex justify-between items-center border-b pb-2">
                  <h3 className="text-lg font-black text-slate-800">Observation Médicale Générée</h3>
                  <div className="flex items-center gap-2">
                    {!isReadOnly && (
                      <VoiceDictationButton
                        currentValue={observation}
                        onTranscript={setObservation}
                        fieldLabel="Observation Médicale"
                      />
                    )}
                    <button onClick={generateObservation} className="px-3 py-1.5 bg-slate-100 text-slate-700 rounded-lg text-xs font-bold hover:bg-slate-200">
                      Régénérer
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowReportPrintModal(true)}
                      className="px-3 py-1.5 bg-blue-600 text-white rounded-lg text-xs font-bold hover:bg-blue-700 inline-flex items-center gap-1.5"
                    >
                      <Printer size={13} /> Imprimer Rapport (A4 / Carnet)
                    </button>
                  </div>
                </div>
                <SmartAutocompleteTextarea
                  domain="observation"
                  hospitalId={activeTenantId}
                  value={observation}
                  readOnly={isReadOnly}
                  disableAutocomplete={isReadOnly}
                  onValueChange={val => setObservation(val)}
                  wrapperClassName="flex-1 flex flex-col"
                  className={`flex-1 w-full p-6 border rounded-2xl outline-none font-mono text-sm min-h-[260px] ${
                    isReadOnly 
                      ? 'bg-slate-50 text-slate-700 border-slate-200 cursor-not-allowed select-text' 
                      : 'bg-slate-50 focus:bg-white focus:ring-2 focus:ring-blue-500 border-slate-200'
                  }`}
                />
              </div>
            )}

            {activeTab === 'addenda' && (
              <div className="space-y-6 animate-in fade-in h-full flex flex-col">
                <div className="flex justify-between items-center border-b pb-3">
                  <div>
                    <h3 className="text-lg font-black text-slate-900 flex items-center gap-2">
                      <ShieldCheck className="text-amber-600" /> Addenda & Notes Médico-Légales
                    </h3>
                    <p className="text-xs text-slate-500 font-medium mt-0.5">
                      Compléments, rectifications et résultats parvenus après clôture de la consultation.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowAddendumModal(true)}
                    className="px-4 py-2 bg-amber-600 hover:bg-amber-700 text-white rounded-xl text-xs font-black uppercase tracking-wider shadow-sm flex items-center gap-1.5 transition-all cursor-pointer"
                  >
                    <Plus size={14} /> + Nouvel Addendum
                  </button>
                </div>

                <div className="flex-1 overflow-y-auto space-y-4 pr-1 custom-scrollbar">
                  {addenda.length > 0 ? (
                    addenda.map((add, idx) => (
                      <div 
                        key={add.id || idx} 
                        className="bg-white border-2 border-amber-200/80 rounded-2xl p-5 shadow-xs space-y-3 relative overflow-hidden"
                      >
                        <div className="absolute top-0 right-0 w-24 h-24 bg-amber-500/5 rounded-full -translate-y-8 translate-x-8 pointer-events-none"></div>
                        
                        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-100 pb-2">
                          <div className="flex items-center gap-2">
                            <span className="px-2.5 py-1 rounded-lg bg-amber-100 text-amber-900 text-[10px] font-black uppercase tracking-wider">
                              {add.reason || 'Note complémentaire'}
                            </span>
                            <span className="inline-flex items-center gap-1 text-[10px] font-black text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-md">
                              <Lock size={10} /> Scellé & Invariable
                            </span>
                          </div>
                          <div className="flex items-center gap-2 text-slate-500 text-xs font-medium">
                            <Clock size={13} className="text-slate-400" />
                            <span>{add.date} à {add.time}</span>
                          </div>
                        </div>

                        <div className="text-xs font-semibold text-slate-800 leading-relaxed whitespace-pre-wrap bg-slate-50/70 p-3.5 rounded-xl border border-slate-150">
                          {add.content}
                        </div>

                        <div className="flex items-center justify-between pt-1 text-[11px] text-slate-500">
                          <div className="flex items-center gap-1.5">
                            <UserCheck size={14} className="text-blue-600" />
                            <span>Rédigé par : <strong className="text-slate-800">{add.authorName}</strong> ({add.authorRole})</span>
                          </div>
                          <span className="font-mono text-[9px] text-slate-400 font-bold">RÉF: {add.id}</span>
                        </div>
                      </div>
                    ))
                  ) : (
                    <div className="h-64 flex flex-col items-center justify-center p-8 bg-slate-50 border-2 border-dashed border-slate-200 rounded-3xl text-center">
                      <div className="w-12 h-12 rounded-2xl bg-amber-100/60 text-amber-700 flex items-center justify-center mb-3">
                        <ShieldCheck size={24} />
                      </div>
                      <h4 className="text-sm font-black text-slate-800">Aucun addendum enregistré</h4>
                      <p className="text-xs text-slate-500 max-w-md mt-1 mb-4">
                        Si de nouveaux résultats biologiques ou une réévaluation surviennent, utilisez le bouton ci-dessous pour consigner un addendum médico-légal horodaté.
                      </p>
                      <button
                        type="button"
                        onClick={() => setShowAddendumModal(true)}
                        className="px-4 py-2 bg-amber-600 text-white rounded-xl text-xs font-black uppercase tracking-wider hover:bg-amber-700 shadow-sm flex items-center gap-1.5"
                      >
                        <Plus size={14} /> Rédiger le Premier Addendum
                      </button>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="p-4 border-t border-slate-100 bg-slate-50 flex justify-between items-center">
          <div className="flex gap-2">
            <button 
              onClick={() => {
                const currentIndex = tabs.findIndex(t => t.id === activeTab);
                if (currentIndex > 0) setActiveTab(tabs[currentIndex - 1].id);
              }}
              disabled={activeTab === tabs[0].id}
              className="px-4 py-2 bg-white border border-slate-200 rounded-xl text-sm font-bold text-slate-600 disabled:opacity-50 flex items-center gap-1"
            >
              <ChevronLeft size={16} /> Précédent
            </button>
            <button 
              onClick={() => {
                const currentIndex = tabs.findIndex(t => t.id === activeTab);
                if (currentIndex < tabs.length - 1) {
                  const nextTab = tabs[currentIndex + 1].id;
                  if (nextTab === 'observation') generateObservation();
                  setActiveTab(nextTab);
                }
              }}
              disabled={activeTab === tabs[tabs.length - 1].id}
              className="px-4 py-2 bg-white border border-slate-200 rounded-xl text-sm font-bold text-slate-600 disabled:opacity-50 flex items-center gap-1"
            >
              Suivant <ChevronRight size={16} />
            </button>
          </div>
          <div className="flex gap-2">
            {isReadOnly ? (
              <>
                <button
                  type="button"
                  onClick={() => setShowAddendumModal(true)}
                  className="px-5 py-2 bg-amber-600 hover:bg-amber-700 text-white rounded-xl text-sm font-black flex items-center gap-2 shadow-md shadow-amber-600/20"
                >
                  <Plus size={16} /> Ajouter un Addendum
                </button>
                <button
                  type="button"
                  onClick={() => setShowReportPrintModal(true)}
                  className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-sm font-black flex items-center gap-2 border border-slate-200"
                >
                  <Printer size={15} /> Imprimer Rapport
                </button>
                <button 
                  type="button"
                  onClick={handleClose}
                  className="px-5 py-2 bg-slate-800 hover:bg-slate-900 text-white rounded-xl text-sm font-black flex items-center gap-2 shadow-sm"
                >
                  Fermer la vue
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => setShowReportPrintModal(true)}
                  className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-sm font-black flex items-center gap-2 border border-slate-200 cursor-pointer"
                  title="Imprimer le rapport de consultation (Format A4 ou Petit Carnet A5)"
                >
                  <Printer size={15} /> Imprimer
                </button>
                {(isCurrentlyHospitalized || patient?.hospitalizationStatus === 'en_cours' || patient?.status === 'hospitalise') ? (
                  <button 
                    disabled
                    className="px-5 py-2 bg-slate-100 border border-slate-200 text-slate-400 rounded-xl text-sm font-black flex items-center gap-2 cursor-not-allowed opacity-80"
                    title="Ce patient est déjà admis en hospitalisation"
                    type="button"
                  >
                    <Hospital size={16} /> Patient Déjà Hospitalisé
                  </button>
                ) : (
                  onHospitalize && (
                    <button 
                      onClick={handleTriggerHospitalize}
                      className="px-5 py-2 bg-amber-50 border border-amber-200 text-amber-700 rounded-xl text-sm font-black flex items-center gap-2 hover:bg-amber-100"
                      type="button"
                    >
                      <Hospital size={16} /> Hospitaliser
                    </button>
                  )
                )}
                <button 
                  onClick={handleSave}
                  disabled={Boolean(isSaving)}
                  className="px-5 py-2 bg-white border border-slate-300 text-slate-700 rounded-xl text-sm font-black flex items-center gap-2 hover:bg-slate-50 shadow-sm disabled:opacity-60 disabled:cursor-not-allowed cursor-pointer"
                  type="button"
                >
                  {isSaving ? (
                    <><Loader2 size={16} className="animate-spin text-blue-600" /> Sauvegarde...</>
                  ) : (
                    <><Save size={16} className="text-slate-500" /> Enregistrer Brouillon</>
                  )}
                </button>
                {!allStepsVisited && (
                  <span
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-800 text-[11px] font-bold"
                    title="Faites défiler toutes les étapes de la consultation pour débloquer la clôture"
                  >
                    <Lock size={13} /> Faites défiler toutes les étapes pour clôturer ({completedRequiredCount}/{requiredClosureTabs.length} étapes parcourues)
                  </span>
                )}
                <button 
                  onClick={handleTriggerCloturer}
                  disabled={!allStepsVisited}
                  title={!allStepsVisited ? `Faites défiler toutes les étapes pour clôturer (${completedRequiredCount}/${requiredClosureTabs.length})` : 'Clôturer la Consultation'}
                  className="px-5 py-2 bg-emerald-600 text-white rounded-xl text-sm font-black flex items-center gap-2 hover:bg-emerald-700 shadow-lg shadow-emerald-600/20 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                  type="button"
                >
                  <Check size={16} /> Clôturer la Consultation
                </button>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Dual-Format Printable Consultation Report Modal (Format A4 vs Petit Carnet A5) */}
      {showReportPrintModal && (
        <div className="fixed inset-0 bg-slate-950/65 backdrop-blur-xs z-[130] flex items-center justify-center p-3 sm:p-5 animate-in fade-in duration-150">
          <div className="bg-white rounded-3xl shadow-2xl w-full max-w-4xl max-h-[92vh] flex flex-col overflow-hidden border border-slate-200">
            <div className="no-print px-5 py-3.5 bg-slate-900 text-white flex flex-wrap items-center justify-between gap-3 shrink-0">
              <div className="flex items-center gap-2.5">
                <Printer size={18} className="text-emerald-400" />
                <div>
                  <h3 className="text-sm font-black">Impression — Rapport de Consultation</h3>
                  <p className="text-[11px] text-slate-300">
                    Choisissez le format adapté au dossier patient ou au carnet de santé
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="inline-flex items-center p-0.5 rounded-xl bg-white/10 border border-white/15 text-[11px] font-bold">
                  <button
                    type="button"
                    onClick={() => setReportPrintFormat('A4')}
                    className={`px-3 py-1.5 rounded-lg transition-colors cursor-pointer ${
                      reportPrintFormat === 'A4'
                        ? 'bg-white text-slate-900 font-black shadow-xs'
                        : 'text-slate-200 hover:text-white'
                    }`}
                  >
                    Format A4 (Dossier Patient)
                  </button>
                  <button
                    type="button"
                    onClick={() => setReportPrintFormat('BOOKLET_A5')}
                    className={`px-3 py-1.5 rounded-lg transition-colors cursor-pointer ${
                      reportPrintFormat === 'BOOKLET_A5'
                        ? 'bg-white text-slate-900 font-black shadow-xs'
                        : 'text-slate-200 hover:text-white'
                    }`}
                  >
                    Petit Carnet / Livret (A5)
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => setShowReportWhatsAppModal(true)}
                  className="px-4 py-1.5 bg-teal-600 hover:bg-teal-700 text-white rounded-xl text-xs font-black flex items-center gap-1.5 cursor-pointer"
                  title="Envoyer le rapport de consultation par WhatsApp au patient"
                >
                  <MessageSquare size={14} />
                  Envoyer WhatsApp
                </button>
                <button
                  type="button"
                  onClick={() => {
                    printElementDirectly('active-consultation-report-print-area', {
                      format: reportPrintFormat,
                      title: `Rapport Consultation (${reportPrintFormat === 'BOOKLET_A5' ? 'Carnet A5' : 'A4'}) - ${patient?.lastName || ''} ${patient?.firstName || ''}`,
                    });
                  }}
                  className="px-4 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-black flex items-center gap-1.5 cursor-pointer"
                >
                  <Printer size={14} />
                  Imprimer ({reportPrintFormat === 'BOOKLET_A5' ? 'A5 Carnet' : 'A4'})
                </button>
                <button
                  type="button"
                  onClick={() => setShowReportPrintModal(false)}
                  className="p-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-white cursor-pointer"
                >
                  <X size={16} />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-4 sm:p-6 bg-slate-100/80">
              <div
                id="active-consultation-report-print-area"
                className={`bg-white border border-slate-200 rounded-2xl mx-auto text-slate-900 transition-all ${
                  reportPrintFormat === 'BOOKLET_A5'
                    ? 'booklet-print-root max-w-[148mm] p-4 space-y-3 text-xs'
                    : 'a4-print-root max-w-[210mm] p-6 space-y-5 text-sm'
                }`}
                style={{ fontFamily: getPrintFontCss(hospitalBranding.printFontFamily) }}
              >
                <PrintableHeader
                  branding={hospitalBranding}
                  variant="A4"
                  compact
                  documentBadge={reportPrintFormat === 'BOOKLET_A5' ? 'CARNET DE SANTÉ (A5)' : 'DOSSIER PATIENT (A4)'}
                  documentTitle="RAPPORT DE CONSULTATION MÉDICALE"
                  documentRef={patient?.visite_id || patient?.dmeId || patient?.id || ''}
                  documentDate={new Date().toLocaleDateString('fr-FR')}
                />

                {/* Patient & Vitals */}
                <section className="grid grid-cols-2 gap-3 p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs">
                  <div>
                    <p className="text-[10px] font-black uppercase text-slate-400">Patient</p>
                    <p className="font-black text-slate-900">{patient?.lastName} {patient?.firstName}</p>
                    <p className="text-[11px] text-slate-600">
                      DME : {patient?.dmeId || patient?.id || '—'} • {patient?.age ? `${patient.age} ans` : '—'} • {patient?.gender || '—'}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="text-[10px] font-black uppercase text-slate-400">Médecin / Service</p>
                    <p className="font-bold text-slate-900">{user?.name || user?.username || 'Médecin'}</p>
                    <p className="text-[11px] text-slate-600 capitalize">{(mode || 'medecine_generale').replace('_', ' ')}</p>
                  </div>
                  {(constantes?.taSys || constantes?.temp || constantes?.poids || constantes?.pouls) && (
                    <div className="col-span-2 pt-2 border-t border-slate-200 flex flex-wrap gap-3 text-[11px] font-bold text-slate-700">
                      {constantes?.taSys && <span>TA: {constantes.taSys}/{constantes.taDia || '--'} mmHg</span>}
                      {constantes?.pouls && <span>FC: {constantes.pouls} bpm</span>}
                      {constantes?.temp && <span>T°: {constantes.temp} °C</span>}
                      {constantes?.spo2 && <span>SpO2: {constantes.spo2}%</span>}
                      {constantes?.poids && <span>Poids: {constantes.poids} kg</span>}
                    </div>
                  )}
                </section>

                {/* Motif & Diagnostic */}
                <section className="space-y-2">
                  <h4 className="text-xs font-black uppercase tracking-wider text-blue-900 border-b border-slate-200 pb-1">
                    1. Motif &amp; Diagnostic Clinique
                  </h4>
                  <p className="text-xs"><strong>Motif :</strong> {motif || motifSymptoms.join(', ') || patient?.motifLabel || patient?.motif || 'Non précisé'}</p>
                  <p className="text-xs"><strong>Diagnostic Principal :</strong> {hypotheses.principal || 'En cours d’évaluation'}</p>
                  {hypotheses.differentiels.length > 0 && (
                    <p className="text-xs"><strong>Diagnostics Différentiels :</strong> {hypotheses.differentiels.join(', ')}</p>
                  )}
                </section>

                {/* Enquête des systèmes & Examen Physique */}
                {(Object.values(systemDetails).some((v) => String(v || '').trim()) || etatGeneral || Object.values(examenAppareils).some((v) => String(v || '').trim())) && (
                  <section className="space-y-1.5">
                    <h4 className="text-xs font-black uppercase tracking-wider text-blue-900 border-b border-slate-200 pb-1">
                      2. Enquête des Systèmes &amp; Examen Physique
                    </h4>
                    {Object.entries(systemDetails)
                      .filter(([, val]) => String(val || '').trim())
                      .map(([k, val]) => (
                        <p key={k} className="text-xs">
                          <strong className="capitalize">{k} :</strong> {val}
                        </p>
                      ))}
                    {etatGeneral && <p className="text-xs"><strong>État général :</strong> {etatGeneral}</p>}
                    {Object.entries(examenAppareils)
                      .filter(([, val]) => String(val || '').trim())
                      .map(([app, val]) => (
                        <p key={app} className="text-xs">
                          <strong>{app} :</strong> {val}
                        </p>
                      ))}
                  </section>
                )}

                {/* Examens & Ordonnance */}
                {examensDemandes.length > 0 && (
                  <section className="space-y-1">
                    <h4 className="text-xs font-black uppercase tracking-wider text-blue-900 border-b border-slate-200 pb-1">
                      3. Examens Complémentaires Demandés
                    </h4>
                    <ul className="list-disc pl-4 space-y-0.5 text-xs">
                      {examensDemandes.map((ex: any, i: number) => (
                        <li key={i}>{ex.name}{ex.urgent ? ' (URGENT)' : ''}</li>
                      ))}
                    </ul>
                  </section>
                )}

                {prescriptions.length > 0 && (
                  <section className="space-y-1">
                    <h4 className="text-xs font-black uppercase tracking-wider text-blue-900 border-b border-slate-200 pb-1">
                      4. Traitement Prescrit (Ordonnance)
                    </h4>
                    <ul className="list-disc pl-4 space-y-0.5 text-xs">
                      {prescriptions.map((rx: any, i: number) => (
                        <li key={i}>
                          <strong>{rx.name}</strong> {rx.quantity ? `(Qté: ${rx.quantity})` : ''} {rx.posologie ? `— ${rx.posologie}` : ''}
                        </li>
                      ))}
                    </ul>
                  </section>
                )}

                {/* Observations & Orientation */}
                {(observation || orientation) && (
                  <section className="space-y-1">
                    <h4 className="text-xs font-black uppercase tracking-wider text-blue-900 border-b border-slate-200 pb-1">
                      5. Synthèse, Observations &amp; Conduite à Tenir
                    </h4>
                    {observation && <p className="text-xs whitespace-pre-wrap">{observation}</p>}
                    {orientation && <p className="text-xs"><strong>Orientation / Consignes :</strong> {orientation}</p>}
                  </section>
                )}

                {/* Footer signature */}
                <section className="pt-4 mt-4 border-t border-slate-200 flex items-end justify-between text-[11px] text-slate-600">
                  <div>
                    <p>Imprimé le {new Date().toLocaleDateString('fr-FR')} à {new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}</p>
                    <p className="font-semibold">{hospitalBranding.name}</p>
                  </div>
                  <div className="text-right">
                    <p className="font-bold text-slate-900">Signature &amp; Cachet du Médecin</p>
                    <p className="mt-4 font-semibold">{user?.name || user?.username || 'Médecin Traitant'}</p>
                  </div>
                </section>
              </div>
            </div>
          </div>
        </div>
      )}

      <WhatsAppDocumentModal
        isOpen={showReportWhatsAppModal}
        onClose={() => setShowReportWhatsAppModal(false)}
        patientName={`${patient?.lastName || ''} ${patient?.firstName || ''}`.trim() || patient?.nom || 'Patient'}
        patientId={patient?.dmeId || patient?.id}
        initialPhone={patient?.phone || ''}
        documentType="CONSULTATION_REPORT"
        documentTitle={`Rapport de Consultation — ${`${patient?.lastName || ''} ${patient?.firstName || ''}`.trim() || 'Patient'}`}
        summaryLines={[
          `Date : ${new Date().toLocaleDateString('fr-FR')}`,
          `Médecin : ${user?.name || 'Médecin'}`,
          ...(hypotheses?.principal ? [`Diagnostic : ${hypotheses.principal}`] : []),
        ]}
        getPdfBase64={() =>
          buildConsultationReportPdfDoc({
            establishment,
            referenceId: patient?.consultationId || patient?.visite_id || patient?.id,
            dateStr: new Date().toLocaleDateString('fr-FR'),
            timeStr: new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }),
            patientName: `${patient?.lastName || ''} ${patient?.firstName || ''}`.trim() || patient?.nom || 'Patient',
            patientId: patient?.dmeId || patient?.id,
            age: patient?.age,
            gender: patient?.gender === 'F' ? 'Féminin' : 'Masculin',
            doctorName: user?.name || 'Médecin',
            serviceName: 'Consultation',
            motif,
            observation,
            diagnosticPrincipal: hypotheses?.principal,
            diagnosticDifferentiels: hypotheses?.differentiels,
            vitals: constantes,
            examens: examensDemandes,
            prescriptions,
            soins: soinsDemandes,
          }).output('datauristring')
        }
        pdfFilename={`Rapport_Consultation_${patient?.dmeId || patient?.id || Date.now()}.pdf`}
        staffName={user?.name || 'Médecin'}
        staffRole={user?.role || 'MEDECIN'}
      />

      {/* Addendum Modal */}
      {showAddendumModal && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-[100] flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl shadow-2xl w-full max-w-2xl p-6 border border-slate-200 animate-in zoom-in-95">
            <div className="flex justify-between items-start mb-4 pb-4 border-b border-slate-150">
              <div>
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-black uppercase tracking-wider bg-amber-50 text-amber-800 border border-amber-200 mb-1.5">
                  <ShieldCheck size={12} /> Protection Médico-Légale
                </span>
                <h3 className="text-lg font-black text-slate-900">Rédiger un Addendum Horodaté</h3>
                <p className="text-xs text-slate-500 font-medium">Les observations d'un dossier clôturé ne peuvent être modifiées silencieusement. Cet addendum sera annexé au dossier avec horodatage et signature électronique.</p>
              </div>
              <button 
                onClick={() => setShowAddendumModal(false)}
                className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-400 hover:text-slate-700"
              >
                <X size={18} />
              </button>
            </div>

            <div className="space-y-4">
              <div>
                <label className="text-xs font-black text-slate-700 uppercase tracking-wider block mb-1.5">Motif / Nature de l'Addendum</label>
                <select 
                  value={addendumReason}
                  onChange={(e) => setAddendumReason(e.target.value)}
                  className="w-full p-3 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 bg-slate-50 focus:bg-white focus:border-amber-500 outline-none"
                >
                  <option value="Résultat d'examen complémentaire">🔬 Réception de résultats d'examens (Laboratoire / Imagerie)</option>
                  <option value="Précision diagnostique">📋 Précision / Ajustement diagnostique</option>
                  <option value="Réévaluation clinique">🩺 Réévaluation clinique suite à l'évolution</option>
                  <option value="Modification thérapeutique">💊 Modification de posologie ou thérapeutique</option>
                  <option value="Autre précision médico-légale">📝 Autre note médico-légale</option>
                </select>
              </div>

              <div>
                <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                  <label className="text-xs font-black text-slate-700 uppercase tracking-wider block">Observations / Complément Médical</label>
                  <VoiceDictationButton
                    currentValue={addendumContent}
                    onTranscript={(txt) => setAddendumContent(txt)}
                    fieldLabel="Addendum médical"
                  />
                </div>
                <textarea
                  rows={5}
                  value={addendumContent}
                  onChange={(e) => setAddendumContent(e.target.value)}
                  placeholder="Ex: Réception ce jour des résultats d'hémoculture confirmant la présence de Salmonella sp. Adaptation de l'antibiothérapie par Ciprofloxacine 500mg 2x/j..."
                  className="w-full p-4 border border-slate-200 rounded-xl text-xs font-semibold text-slate-800 bg-white focus:border-amber-500 outline-none"
                />
              </div>

              <div className="bg-amber-50/70 border border-amber-200 rounded-xl p-3 flex items-center justify-between text-[11px] text-amber-800 font-medium">
                <div className="flex items-center gap-2">
                  <Lock size={14} className="text-amber-700 shrink-0" />
                  <span>Signé par : <strong>{user?.name || 'Docteur'}</strong> ({user?.profession || user?.role || 'Praticien'})</span>
                </div>
                <span className="font-mono text-[10px] font-bold text-amber-900">{new Date().toLocaleDateString('fr-FR')} {new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}</span>
              </div>
            </div>

            <div className="mt-6 pt-4 border-t border-slate-150 flex justify-end gap-3">
              <button
                type="button"
                onClick={() => setShowAddendumModal(false)}
                className="px-4 py-2.5 rounded-xl border border-slate-200 text-xs font-bold text-slate-600 hover:bg-slate-50"
              >
                Annuler
              </button>
              <button
                type="button"
                disabled={isSavingAddendum || !addendumContent.trim()}
                onClick={handleSaveAddendum}
                className="px-5 py-2.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-black uppercase tracking-wider shadow-md flex items-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {isSavingAddendum ? <RefreshCw size={14} className="animate-spin" /> : <ShieldCheck size={14} />}
                {isSavingAddendum ? 'Scellement...' : 'Sceller l\'Addendum'}
              </button>
            </div>
          </div>
        </div>
      )}

      <WhatsAppDocumentModal
        isOpen={showReportWhatsAppModal}
        onClose={() => setShowReportWhatsAppModal(false)}
        patientName={`${patient?.lastName || ''} ${patient?.firstName || ''}`.trim() || patient?.nom || 'Patient'}
        patientId={patient?.dmeId || patient?.id}
        initialPhone={patient?.phone || ''}
        documentType="CONSULTATION_REPORT"
        documentTitle={`Rapport de Consultation — ${`${patient?.lastName || ''} ${patient?.firstName || ''}`.trim() || 'Patient'}`}
        summaryLines={[
          `Date : ${new Date().toLocaleDateString('fr-FR')}`,
          `Médecin : ${user?.name || 'Médecin'}`,
          ...(hypotheses?.principal ? [`Diagnostic : ${hypotheses.principal}`] : []),
        ]}
        getPdfBase64={() =>
          buildConsultationReportPdfDoc({
            establishment,
            referenceId: patient?.consultationId || patient?.visite_id || patient?.id,
            dateStr: new Date().toLocaleDateString('fr-FR'),
            timeStr: new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }),
            patientName: `${patient?.lastName || ''} ${patient?.firstName || ''}`.trim() || patient?.nom || 'Patient',
            patientId: patient?.dmeId || patient?.id,
            age: patient?.age,
            gender: patient?.gender === 'F' ? 'Féminin' : 'Masculin',
            doctorName: user?.name || 'Médecin',
            serviceName: 'Consultation',
            motif,
            observation,
            diagnosticPrincipal: hypotheses?.principal,
            diagnosticDifferentiels: hypotheses?.differentiels,
            vitals: constantes,
            examens: examensDemandes,
            prescriptions,
            soins: soinsDemandes,
          }).output('datauristring')
        }
        pdfFilename={`Rapport_Consultation_${patient?.dmeId || patient?.id || Date.now()}.pdf`}
        staffName={user?.name || 'Médecin'}
        staffRole={user?.role || 'MEDECIN'}
      />

      {/* Zero-Stock Warning Modal */}
      {showZeroStockModal && zeroStockDrug && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-[100] flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl shadow-2xl w-full max-w-xl p-6 border border-slate-200 animate-in zoom-in-95">
            <div className="flex items-start gap-4 mb-4 pb-4 border-b border-slate-150">
              <div className="w-12 h-12 rounded-2xl bg-rose-100 flex items-center justify-center text-rose-600 shrink-0">
                <AlertTriangle size={24} />
              </div>
              <div className="flex-1 min-w-0">
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[9px] font-black uppercase tracking-wider bg-rose-100 text-rose-800 mb-1">
                  Rupture Pharmacie Centrale
                </span>
                <h3 className="text-base font-black text-slate-900">{zeroStockDrug.name}</h3>
                <p className="text-xs text-slate-500 font-semibold mt-0.5">
                  Ce produit a un stock disponible de <strong className="text-rose-600">0 unité</strong> à la pharmacie interne.
                </p>
              </div>
              <button 
                onClick={() => {
                  setShowZeroStockModal(false);
                  setZeroStockDrug(null);
                }}
                className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-400 hover:text-slate-700"
              >
                <X size={18} />
              </button>
            </div>

            <div className="space-y-4">
              <div>
                <h4 className="text-xs font-black text-slate-700 uppercase tracking-wider mb-2">
                  Alternatives disponibles en stock ({zeroStockAlternatives.length})
                </h4>
                {zeroStockAlternatives.length > 0 ? (
                  <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
                    {zeroStockAlternatives.map((alt, idx) => (
                      <div key={idx} className="p-3 bg-emerald-50/50 border border-emerald-200 rounded-xl flex items-center justify-between">
                        <div>
                          <h5 className="text-xs font-black text-slate-900">{alt.name}</h5>
                          <p className="text-[10px] text-slate-500 font-medium">{alt.family} • Stock: <strong>{alt.stock || 50}</strong> • {alt.price} FCFA</p>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setCustomDrugName(alt.name);
                            setCustomDrugPrice(alt.price);
                            setCustomPosology(alt.defaultPosology || '1 comprimé 3 fois par jour');
                            setShowZeroStockModal(false);
                            setZeroStockDrug(null);
                          }}
                          className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-[10px] font-black uppercase tracking-wider"
                        >
                          Choisir cette alternative
                        </button>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl text-center">
                    <p className="text-xs text-slate-500 italic">Aucun équivalent direct en stock dans la même famille thérapeutique ({zeroStockDrug.family}).</p>
                  </div>
                )}
              </div>
            </div>

            <div className="mt-6 pt-4 border-t border-slate-150 flex justify-between items-center gap-3">
              <button
                type="button"
                onClick={() => {
                  setCustomDrugName(`${zeroStockDrug.name} (Prescription Externe / Rupture Int.)`);
                  setCustomDrugPrice(zeroStockDrug.price);
                  setCustomPosology(zeroStockDrug.defaultPosology || '1 comprimé 3 fois par jour');
                  setShowZeroStockModal(false);
                  setZeroStockDrug(null);
                }}
                className="text-[10px] font-black uppercase tracking-wider text-rose-600 hover:text-rose-800 underline cursor-pointer"
              >
                Prescrire en externe malgré la rupture
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowZeroStockModal(false);
                  setZeroStockDrug(null);
                }}
                className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold"
              >
                Fermer
              </button>
            </div>
          </div>
        </div>
      )}

      <WhatsAppDocumentModal
        isOpen={showReportWhatsAppModal}
        onClose={() => setShowReportWhatsAppModal(false)}
        patientName={`${patient?.lastName || ''} ${patient?.firstName || ''}`.trim() || patient?.nom || 'Patient'}
        patientId={patient?.dmeId || patient?.id}
        initialPhone={patient?.phone || ''}
        documentType="CONSULTATION_REPORT"
        documentTitle={`Rapport de Consultation — ${`${patient?.lastName || ''} ${patient?.firstName || ''}`.trim() || 'Patient'}`}
        summaryLines={[
          `Date : ${new Date().toLocaleDateString('fr-FR')}`,
          `Médecin : ${user?.name || 'Médecin'}`,
          ...(hypotheses?.principal ? [`Diagnostic : ${hypotheses.principal}`] : []),
        ]}
        getPdfBase64={() =>
          buildConsultationReportPdfDoc({
            establishment,
            referenceId: patient?.consultationId || patient?.visite_id || patient?.id,
            dateStr: new Date().toLocaleDateString('fr-FR'),
            timeStr: new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }),
            patientName: `${patient?.lastName || ''} ${patient?.firstName || ''}`.trim() || patient?.nom || 'Patient',
            patientId: patient?.dmeId || patient?.id,
            age: patient?.age,
            gender: patient?.gender === 'F' ? 'Féminin' : 'Masculin',
            doctorName: user?.name || 'Médecin',
            serviceName: 'Consultation',
            motif,
            observation,
            diagnosticPrincipal: hypotheses?.principal,
            diagnosticDifferentiels: hypotheses?.differentiels,
            vitals: constantes,
            examens: examensDemandes,
            prescriptions,
            soins: soinsDemandes,
          }).output('datauristring')
        }
        pdfFilename={`Rapport_Consultation_${patient?.dmeId || patient?.id || Date.now()}.pdf`}
        staffName={user?.name || 'Médecin'}
        staffRole={user?.role || 'MEDECIN'}
      />

      {/* Unsent Orders Guardrail Warning Modal */}
      {showUnsentWarningModal && (
        <div className="fixed inset-0 bg-slate-950/70 backdrop-blur-md z-[120] flex items-center justify-center p-4 animate-in fade-in duration-200">
          <div className="bg-white rounded-3xl shadow-2xl w-full max-w-xl p-6 border-2 border-amber-300 animate-in zoom-in-95 duration-200">
            {/* Header */}
            <div className="flex items-start gap-4 mb-4 pb-4 border-b border-amber-100">
              <div className="w-12 h-12 rounded-2xl bg-amber-100 text-amber-700 flex items-center justify-center shrink-0 border border-amber-300">
                <AlertTriangle size={26} className="animate-bounce" />
              </div>
              <div className="flex-1">
                <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-amber-100 text-amber-900 border border-amber-300 mb-1">
                  <ShieldCheck size={12} /> Sécurité des Prescriptions
                </span>
                <h3 className="text-lg font-black text-slate-900 leading-tight">
                  Attention : Prescriptions non transmises
                </h3>
              </div>
              <button
                type="button"
                onClick={() => {
                  setShowUnsentWarningModal(false);
                  setUnsentPendingAction(null);
                }}
                className="p-1.5 rounded-xl hover:bg-slate-100 text-slate-400 hover:text-slate-700 transition-colors"
              >
                <X size={18} />
              </button>
            </div>

            {/* Core Warning Text */}
            <div className="p-4 bg-amber-50/80 border border-amber-200/80 rounded-2xl mb-4">
              <p className="text-sm font-bold text-amber-950 leading-relaxed">
                Attention: Vous avez sélectionné des examens ou médicaments sans les envoyer. Voulez-vous vraiment quitter ?
              </p>
              <p className="text-xs text-amber-800/90 font-medium mt-1">
                Si vous quittez sans envoyer, ces éléments ne parviendront pas à la Caisse, à la Pharmacie ou au Laboratoire pour exécution.
              </p>
            </div>

            {/* Unsent Items Breakdown with Individual Transmit Buttons */}
            <div className="space-y-4 max-h-72 overflow-y-auto pr-1 custom-scrollbar mb-5">
              {prescriptions.length > 0 && (
                <div className="p-4 bg-blue-50/70 border border-blue-200 rounded-2xl space-y-2.5">
                  <div className="flex items-center justify-between text-xs font-black uppercase text-blue-900">
                    <span className="flex items-center gap-1.5"><Pill size={14} className="text-blue-600" /> Médicaments Prescrits ({prescriptions.length})</span>
                    <span className="text-[10px] bg-blue-200/70 text-blue-900 px-2 py-0.5 rounded-md font-bold">
                      {prescriptions.filter(p => !p.isTransmitted).length} non transmis
                    </span>
                  </div>
                  <ul className="space-y-2 pt-1">
                    {prescriptions.map((p, idx) => {
                      const transmitted = p.isTransmitted || isPrescriptionTransmitted;
                      return (
                        <li key={idx} className="text-xs bg-white p-3 rounded-xl border border-blue-150 flex flex-col sm:flex-row sm:items-center justify-between gap-2 shadow-xs">
                          <div className="min-w-0 flex-1">
                            <span className="font-extrabold text-slate-900 block truncate">{p.name}</span>
                            <span className="text-[11px] text-slate-500 font-medium italic block mt-0.5">{p.posologie || 'Posologie standard'}</span>
                          </div>
                          <div className="shrink-0 flex items-center justify-end gap-2">
                            {transmitted ? (
                              <span className="inline-flex items-center gap-1 text-[11px] font-extrabold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2.5 py-1 rounded-lg">
                                <Check size={12} /> Envoyé
                              </span>
                            ) : (
                              <button
                                type="button"
                                onClick={() => handleTransmitSinglePrescription(p, idx)}
                                className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-black bg-blue-600 hover:bg-blue-700 text-white rounded-xl shadow-xs transition-all cursor-pointer"
                                title="Transmettre ce médicament à la Pharmacie et à la Caisse"
                              >
                                <Send size={11} /> Envoyer à la Pharmacie
                              </button>
                            )}
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}

              {examensDemandes.length > 0 && (
                <div className="p-4 bg-purple-50/70 border border-purple-200 rounded-2xl space-y-2.5">
                  <div className="flex items-center justify-between text-xs font-black uppercase text-purple-900">
                    <span className="flex items-center gap-1.5"><Beaker size={14} className="text-purple-600" /> Examens Biologiques/Imagerie ({examensDemandes.length})</span>
                    <span className="text-[10px] bg-purple-200/70 text-purple-900 px-2 py-0.5 rounded-md font-bold">
                      {examensDemandes.filter(e => !e.isTransmitted).length} non transmis
                    </span>
                  </div>
                  <ul className="space-y-2 pt-1">
                    {examensDemandes.map((e, idx) => {
                      const transmitted = e.isTransmitted || isExamsTransmitted;
                      return (
                        <li key={idx} className="text-xs bg-white p-3 rounded-xl border border-purple-150 flex flex-col sm:flex-row sm:items-center justify-between gap-2 shadow-xs">
                          <div className="min-w-0 flex-1 flex items-center gap-2">
                            <span className="font-extrabold text-slate-900 truncate">{e.name}</span>
                            {e.urgent && (
                              <span className="text-[9px] font-black uppercase bg-rose-100 text-rose-700 px-2 py-0.5 rounded">Urgent</span>
                            )}
                          </div>
                          <div className="shrink-0 flex items-center justify-end gap-2">
                            {transmitted ? (
                              <span className="inline-flex items-center gap-1 text-[11px] font-extrabold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2.5 py-1 rounded-lg">
                                <Check size={12} /> Envoyé
                              </span>
                            ) : (
                              <button
                                type="button"
                                onClick={() => handleTransmitSingleExam(e, idx)}
                                className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-black bg-purple-600 hover:bg-purple-700 text-white rounded-xl shadow-xs transition-all cursor-pointer"
                                title="Transmettre cet examen au Laboratoire et à la Caisse"
                              >
                                <Send size={11} /> Envoyer au Laboratoire
                              </button>
                            )}
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}
            </div>

            {/* Actions Buttons */}
            <div className="flex flex-col sm:flex-row items-center justify-between gap-2.5 pt-3 border-t border-slate-100">
              <button
                type="button"
                onClick={() => {
                  setShowUnsentWarningModal(false);
                  setUnsentPendingAction(null);
                }}
                className="w-full sm:w-auto px-4 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold transition-all text-center cursor-pointer"
              >
                Rester sur la consultation
              </button>

              <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto justify-end">
                <button
                  type="button"
                  onClick={handleForceProceedWithoutSending}
                  className="px-3.5 py-2 text-rose-600 hover:bg-rose-50 border border-rose-200 rounded-xl text-xs font-bold transition-all text-center cursor-pointer"
                >
                  Quitter sans envoyer
                </button>

                {(() => {
                  const anyUnsent = prescriptions.some(p => !p.isTransmitted) || examensDemandes.some(e => !e.isTransmitted);
                  if (anyUnsent) {
                    return (
                      <>
                        <button
                          type="button"
                          onClick={handleTransmitAllPendingOrders}
                          className="px-3.5 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-black uppercase tracking-wider shadow-md shadow-blue-600/20 flex items-center gap-1.5 transition-all text-center cursor-pointer"
                        >
                          <Send size={13} /> Tout envoyer
                        </button>
                        <button
                          type="button"
                          onClick={handleTransmitAndProceed}
                          className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-black uppercase tracking-wider shadow-lg shadow-emerald-600/25 flex items-center gap-1.5 transition-all text-center cursor-pointer"
                        >
                          <Check size={14} /> Tout envoyer & {unsentPendingAction === 'CLOTURER' ? 'Clôturer' : 'Quitter'}
                        </button>
                      </>
                    );
                  } else {
                    return (
                      <button
                        type="button"
                        onClick={unsentPendingAction === 'CLOTURER' ? executeCloturer : executeClose}
                        className="px-5 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-black uppercase tracking-wider shadow-lg shadow-emerald-600/25 flex items-center gap-1.5 transition-all text-center cursor-pointer"
                      >
                        <Check size={14} /> ✓ Tout est transmis — {unsentPendingAction === 'CLOTURER' ? 'Clôturer la consultation' : 'Quitter'}
                      </button>
                    );
                  }
                })()}
              </div>
            </div>
          </div>
        </div>
      )}

      <WhatsAppDocumentModal
        isOpen={showReportWhatsAppModal}
        onClose={() => setShowReportWhatsAppModal(false)}
        patientName={`${patient?.lastName || ''} ${patient?.firstName || ''}`.trim() || patient?.nom || 'Patient'}
        patientId={patient?.dmeId || patient?.id}
        initialPhone={patient?.phone || ''}
        documentType="CONSULTATION_REPORT"
        documentTitle={`Rapport de Consultation — ${`${patient?.lastName || ''} ${patient?.firstName || ''}`.trim() || 'Patient'}`}
        summaryLines={[
          `Date : ${new Date().toLocaleDateString('fr-FR')}`,
          `Médecin : ${user?.name || 'Médecin'}`,
          ...(hypotheses?.principal ? [`Diagnostic : ${hypotheses.principal}`] : []),
        ]}
        getPdfBase64={() =>
          buildConsultationReportPdfDoc({
            establishment,
            referenceId: patient?.consultationId || patient?.visite_id || patient?.id,
            dateStr: new Date().toLocaleDateString('fr-FR'),
            timeStr: new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }),
            patientName: `${patient?.lastName || ''} ${patient?.firstName || ''}`.trim() || patient?.nom || 'Patient',
            patientId: patient?.dmeId || patient?.id,
            age: patient?.age,
            gender: patient?.gender === 'F' ? 'Féminin' : 'Masculin',
            doctorName: user?.name || 'Médecin',
            serviceName: 'Consultation',
            motif,
            observation,
            diagnosticPrincipal: hypotheses?.principal,
            diagnosticDifferentiels: hypotheses?.differentiels,
            vitals: constantes,
            examens: examensDemandes,
            prescriptions,
            soins: soinsDemandes,
          }).output('datauristring')
        }
        pdfFilename={`Rapport_Consultation_${patient?.dmeId || patient?.id || Date.now()}.pdf`}
        staffName={user?.name || 'Médecin'}
        staffRole={user?.role || 'MEDECIN'}
      />
    </div>
  );
}
