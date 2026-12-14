import React, { useEffect, useMemo, useState } from 'react';
import {
  Zap,
  Stethoscope,
  FileText,
  TestTube,
  Pill,
  CheckCircle2,
  Save,
  ArrowUpRight,
  Sparkles,
  Loader2,
  Search,
  Plus,
  Trash2,
  Send,
  Layers,
  ExternalLink,
  AlertCircle,
} from 'lucide-react';
import { collection, onSnapshot, query } from 'firebase/firestore';
import { db } from '../../src/firebase';
import { belongsToTenant, getActiveTenantId } from '../../src/utils/tenant';
import { segmentProtocolElements } from '../../src/utils/protocolSegmentation';
import { EstablishmentConfig, User } from '../../types';
import VoiceDictationButton from '../VoiceDictationButton';
import {
  SmartAutocompleteInput,
  SmartAutocompleteTextarea,
} from '../common/SmartAutocompleteField';

export interface ClinicalSharedDraft {
  motif: string;
  observation: string;
  diagnosticPrincipal: string;
  diagnosticDifferentiel: string;
  examensDemandes: any[];
  prescriptions: any[];
  soinsDemandes?: any[];
}

interface SimplifiedConsultationWorkspaceProps {
  patient: any;
  user: User;
  establishment?: EstablishmentConfig | null;
  draft: ClinicalSharedDraft;
  onChangeDraft: (updater: (prev: ClinicalSharedDraft) => ClinicalSharedDraft) => void;
  onSaveEnCours: () => Promise<void> | void;
  onOpenClosureModal: () => void;
  onSendExamsNow?: (exams: any[]) => Promise<void> | void;
  onSendPrescriptionsNow?: (meds: any[]) => Promise<void> | void;
  isSaving?: boolean;
  isClosing?: boolean;
}

const normalizeSearch = (s: string) =>
  String(s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();

/**
 * Consultation Simplifiée (Libre) — Same clean clinical presentation as Structured Consultation,
 * streamlined to 4 focused sections (without Constantes / Anamnèse / Enquête des systèmes / Examen physique):
 * 1. Motif de consultation
 * 2. Observations cliniques (typed or dictated)
 * 3. Examens de Laboratoire (Catalogue + Protocoles + Externe hors labo) & Prescriptions Médicaments (Pharmacie + Protocoles + Externe hors pharmacie)
 * 4. Diagnostic Différentiel & Diagnostic Principal
 *
 * Staged items follow the exact same procedure as Consultation Structurée:
 * the doctor can send immediately OR select which catalog items to route to Labo / Pharmacie at Clôture.
 * External items (est_externe = true) stay isolated (0 CFA, never sent to Labo / Pharmacie / Caisse).
 */
export const SimplifiedConsultationWorkspace: React.FC<SimplifiedConsultationWorkspaceProps> = ({
  patient,
  user,
  establishment,
  draft,
  onChangeDraft,
  onSaveEnCours,
  onOpenClosureModal,
  onSendExamsNow,
  onSendPrescriptionsNow,
  isSaving = false,
  isClosing = false,
}) => {
  const hospitalId = getActiveTenantId(user, establishment || patient);

  // Live tenant-scoped catalogs (same Firestore collections as ConsultationActive.tsx)
  const [dbMedications, setDbMedications] = useState<any[]>([]);
  const [dbExams, setDbExams] = useState<any[]>([]);
  const [hospitalProtocols, setHospitalProtocols] = useState<any[]>([]);

  // Lab search & custom/external input
  const [examSearch, setExamSearch] = useState('');
  const [showExamDropdown, setShowExamDropdown] = useState(false);
  const [externalExamName, setExternalExamName] = useState('');
  const [showExternalExamForm, setShowExternalExamForm] = useState(false);
  const [isSendingExams, setIsSendingExams] = useState(false);

  // Med search & custom/external input
  const [medSearch, setMedSearch] = useState('');
  const [showMedDropdown, setShowMedDropdown] = useState(false);
  const [externalMedName, setExternalMedName] = useState('');
  const [externalMedPosology, setExternalMedPosology] = useState('');
  const [externalMedQty, setExternalMedQty] = useState<number>(1);
  const [showExternalMedForm, setShowExternalMedForm] = useState(false);
  const [isSendingMeds, setIsSendingMeds] = useState(false);

  // Subscribe to pharmacy_inventory
  useEffect(() => {
    const unsub = onSnapshot(
      query(collection(db, 'pharmacy_inventory')),
      (snap) => {
        const list = snap.docs
          .filter((ds) => belongsToTenant(ds.data(), hospitalId))
          .map((ds) => {
            const d = ds.data() as any;
            return {
              id: ds.id,
              produit_id: ds.id,
              name: d.name || d.nomCommercial || d.nom || 'Médicament',
              dci: d.dci || d.molecule || '',
              price: Number(d.prix_vente_detail ?? d.price ?? d.prixVente ?? d.prixUnitaire ?? 0),
              defaultPosology:
                d.defaultPosology || d.frequenceStandard || d.posology || '1 cp x 2/j pendant 5 jours',
              family: d.family || d.classeTherapeutique || d.famille || 'Autre',
              stock: Number(d.stock_actuel_base ?? d.stock ?? d.quantite ?? 0),
            };
          });
        setDbMedications(list);
      },
      () => {}
    );
    return () => unsub();
  }, [hospitalId]);

  // Subscribe to medical_acts (Lab exams)
  useEffect(() => {
    const LAB_CATS = new Set([
      'laboratoire',
      'labo',
      'hématologie',
      'hematologie',
      'biochimie',
      'sérologie',
      'serologie',
      'parasitologie',
      'bactériologie',
      'bacteriologie',
      'immunologie',
      'urines',
      'imagerie',
    ]);
    const unsub = onSnapshot(
      collection(db, 'medical_acts'),
      (snap) => {
        const examsList: any[] = [];
        snap.docs.forEach((ds) => {
          const d = ds.data() as any;
          if (!belongsToTenant(d, hospitalId) || d.active === false) return;
          const t = String(d.type || '').toLowerCase();
          const sp = String(d.servicePrincipal || d.serviceId || '').toLowerCase();
          const cat = String(d.category || d.categorie || '').toLowerCase();
          const name = String(d.name || d.nom || '').trim();
          if (!name) return;
          const isLabExam =
            t === 'examen' ||
            sp === 'srv-labo' ||
            sp === 'laboratoire' ||
            LAB_CATS.has(cat) ||
            /labo|biolog|h[ée]mat|s[ée]rol|bact[ée]r|parasit|imager|[ée]cho|radio/i.test(cat);
          if (isLabExam) {
            examsList.push({
              id: ds.id,
              acte_id: ds.id,
              name,
              price: Number(d.price ?? d.prixBase ?? d.prixVente ?? d.tarif ?? 0) || 0,
              category: d.category || d.categorie || d.sousCategorie || 'Laboratoire',
            });
          }
        });
        setDbExams(examsList);
      },
      () => {}
    );
    return () => unsub();
  }, [hospitalId]);

  // Subscribe to hospital_protocols
  useEffect(() => {
    const unsub = onSnapshot(
      collection(db, 'hospital_protocols'),
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as any) }))
          .filter(
            (p) =>
              belongsToTenant(p, hospitalId) &&
              String(p.status || 'ACTIVE').toUpperCase() === 'ACTIVE'
          );
        setHospitalProtocols(list);
      },
      () => {}
    );
    return () => unsub();
  }, [hospitalId]);

  // Filtered search results
  const filteredExams = useMemo(() => {
    const q = normalizeSearch(examSearch);
    const list = q
      ? dbExams.filter(
          (e) => normalizeSearch(e.name).includes(q) || normalizeSearch(e.category).includes(q)
        )
      : dbExams;
    return list.slice(0, 12);
  }, [dbExams, examSearch]);

  const filteredMeds = useMemo(() => {
    const q = normalizeSearch(medSearch);
    const list = q
      ? dbMedications.filter(
          (m) =>
            normalizeSearch(m.name).includes(q) ||
            normalizeSearch(m.dci).includes(q) ||
            normalizeSearch(m.family).includes(q)
        )
      : dbMedications;
    return list.slice(0, 12);
  }, [dbMedications, medSearch]);

  const filteredProtocols = useMemo(() => {
    const q = normalizeSearch(examSearch || medSearch);
    if (!q) return hospitalProtocols.slice(0, 6);
    return hospitalProtocols
      .filter(
        (p) =>
          normalizeSearch(p.name || p.nom || '').includes(q) ||
          normalizeSearch(p.description || '').includes(q)
      )
      .slice(0, 6);
  }, [hospitalProtocols, examSearch, medSearch]);

  // Apply a Hospital Protocol with automatic category segmentation
  const handleApplyProtocol = (protocol: any) => {
    const segmented = segmentProtocolElements(protocol, {
      dbExams,
      dbMedications,
      dbSoinsActs: [],
    });
    onChangeDraft((prev) => {
      const existingExamNames = new Set(
        (prev.examensDemandes || []).map((e) => normalizeSearch(e.name))
      );
      const existingMedNames = new Set(
        (prev.prescriptions || []).map((m) => normalizeSearch(m.name))
      );
      const newExams = (segmented.exams || [])
        .filter((e: any) => !existingExamNames.has(normalizeSearch(e.name)))
        .map((e: any) => ({
          ...e,
          id: e.id || e.acte_id || `EXAM-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          isTransmitted: false,
          est_externe: false,
          isExternal: false,
        }));
      const newMeds = (segmented.medications || [])
        .filter((m: any) => !existingMedNames.has(normalizeSearch(m.name)))
        .map((m: any) => ({
          ...m,
          id: m.id || m.produit_id || `MED-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          posologie: m.posologie || m.posology || 'Selon prescription',
          quantity: Number(m.quantity) || 1,
          isTransmitted: false,
          est_externe: false,
          isExternal: false,
        }));
      return {
        ...prev,
        examensDemandes: [...(prev.examensDemandes || []), ...newExams],
        prescriptions: [...(prev.prescriptions || []), ...newMeds],
        soinsDemandes: [...(prev.soinsDemandes || []), ...(segmented.soins || [])],
      };
    });
    setExamSearch('');
    setMedSearch('');
    setShowExamDropdown(false);
    setShowMedDropdown(false);
  };

  // Add catalog lab exam
  const handleAddCatalogExam = (exam: any) => {
    onChangeDraft((prev) => {
      const exists = (prev.examensDemandes || []).some(
        (e) => normalizeSearch(e.name) === normalizeSearch(exam.name)
      );
      if (exists) return prev;
      return {
        ...prev,
        examensDemandes: [
          ...(prev.examensDemandes || []),
          {
            id: exam.id,
            acte_id: exam.acte_id || exam.id,
            actId: exam.id,
            name: exam.name,
            price: Number(exam.price) || 0,
            category: exam.category || 'Laboratoire',
            urgent: false,
            est_externe: false,
            isExternal: false,
            isTransmitted: false,
          },
        ],
      };
    });
    setExamSearch('');
    setShowExamDropdown(false);
  };

  // Add external (out-of-catalog) lab exam
  const handleAddExternalExam = (rawName?: string) => {
    const cleanName = (rawName ?? externalExamName).trim();
    if (!cleanName) return;
    onChangeDraft((prev) => ({
      ...prev,
      examensDemandes: [
        ...(prev.examensDemandes || []),
        {
          id: `EXT-EXAM-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          name: cleanName,
          price: 0,
          category: 'Externe / Hors laboratoire',
          urgent: false,
          est_externe: true,
          isExternal: true,
          isTransmitted: false,
        },
      ],
    }));
    setExternalExamName('');
    setExamSearch('');
    setShowExternalExamForm(false);
    setShowExamDropdown(false);
  };

  // Add catalog medication
  const handleAddCatalogMed = (med: any) => {
    onChangeDraft((prev) => {
      const exists = (prev.prescriptions || []).some(
        (m) => normalizeSearch(m.name) === normalizeSearch(med.name)
      );
      if (exists) return prev;
      return {
        ...prev,
        prescriptions: [
          ...(prev.prescriptions || []),
          {
            id: med.id,
            produit_id: med.produit_id || med.id,
            medicationId: med.id,
            name: med.name,
            posologie: med.defaultPosology || '1 cp x 2/j',
            posology: med.defaultPosology || '1 cp x 2/j',
            quantity: 1,
            price: Number(med.price) || 0,
            stock: med.stock,
            est_externe: false,
            isExternal: false,
            isTransmitted: false,
          },
        ],
      };
    });
    setMedSearch('');
    setShowMedDropdown(false);
  };

  // Add external (out-of-pharmacy) medication
  const handleAddExternalMed = (rawName?: string) => {
    const cleanName = (rawName ?? externalMedName).trim();
    if (!cleanName) return;
    onChangeDraft((prev) => ({
      ...prev,
      prescriptions: [
        ...(prev.prescriptions || []),
        {
          id: `EXT-MED-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          name: cleanName,
          posologie: externalMedPosology.trim() || 'Selon prescription',
          posology: externalMedPosology.trim() || 'Selon prescription',
          quantity: Math.max(1, Number(externalMedQty) || 1),
          price: 0,
          est_externe: true,
          isExternal: true,
          isTransmitted: false,
        },
      ],
    }));
    setExternalMedName('');
    setExternalMedPosology('');
    setExternalMedQty(1);
    setMedSearch('');
    setShowExternalMedForm(false);
    setShowMedDropdown(false);
  };

  const handlePromoteDifferential = () => {
    const diff = (draft.diagnosticDifferentiel || '').trim();
    if (!diff) return;
    onChangeDraft((prev) => ({
      ...prev,
      diagnosticPrincipal: diff,
    }));
  };

  const stagedExams = draft.examensDemandes || [];
  const stagedMeds = draft.prescriptions || [];
  const unroutedCatalogExams = stagedExams.filter(
    (e) => !e.isTransmitted && !e.est_externe && !e.isExternal
  );
  const unroutedCatalogMeds = stagedMeds.filter(
    (m) => !m.isTransmitted && !m.est_externe && !m.isExternal
  );

  const handleTriggerSendExamsNow = async () => {
    if (!onSendExamsNow || unroutedCatalogExams.length === 0 || isSendingExams) return;
    setIsSendingExams(true);
    try {
      await onSendExamsNow(unroutedCatalogExams);
      onChangeDraft((prev) => ({
        ...prev,
        examensDemandes: (prev.examensDemandes || []).map((e) =>
          !e.est_externe && !e.isExternal ? { ...e, isTransmitted: true } : e
        ),
      }));
    } finally {
      setIsSendingExams(false);
    }
  };

  const handleTriggerSendMedsNow = async () => {
    if (!onSendPrescriptionsNow || unroutedCatalogMeds.length === 0 || isSendingMeds) return;
    setIsSendingMeds(true);
    try {
      await onSendPrescriptionsNow(unroutedCatalogMeds);
      onChangeDraft((prev) => ({
        ...prev,
        prescriptions: (prev.prescriptions || []).map((m) =>
          !m.est_externe && !m.isExternal ? { ...m, isTransmitted: true } : m
        ),
      }));
    } finally {
      setIsSendingMeds(false);
    }
  };

  return (
    <div className="bg-white dark:bg-slate-900/90 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-xs p-4 sm:p-6 space-y-6 pb-24 animate-in fade-in duration-150">
      {/* Compact Mode Banner */}
      <div className="bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700/80 rounded-2xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs font-bold text-slate-700 dark:text-slate-200">
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-blue-600 text-white text-[10px] font-black uppercase tracking-wider">
            <Zap size={11} /> Consultation Simplifiée
          </span>
          <span>
            Même logique de prescription &amp; routage sélectif à la clôture, sans les étapes intermédiaires.
          </span>
        </div>
        {hospitalProtocols.length > 0 && (
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className="text-[10px] font-black uppercase text-slate-400 flex items-center gap-1">
              <Layers size={11} /> Protocoles :
            </span>
            {hospitalProtocols.slice(0, 4).map((proto) => (
              <button
                key={proto.id}
                type="button"
                onClick={() => handleApplyProtocol(proto)}
                className="px-2 py-0.5 rounded-lg bg-indigo-50 hover:bg-indigo-100 dark:bg-indigo-500/15 dark:hover:bg-indigo-500/25 text-indigo-700 dark:text-indigo-300 border border-indigo-200/80 dark:border-indigo-500/30 text-[10px] font-black cursor-pointer transition-colors"
                title="Appliquer ce protocole (segmentation auto Labo + Médicaments)"
              >
                + {proto.name || proto.nom}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* 1. MOTIF DE CONSULTATION */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label className="flex items-center gap-2 text-xs font-black uppercase tracking-wider text-slate-800 dark:text-slate-100">
            <Stethoscope size={15} className="text-blue-600" />
            Motif de consultation
          </label>
          <VoiceDictationButton
            currentValue={draft.motif}
            fieldLabel="Motif de consultation"
            onTranscript={(text) => onChangeDraft((prev) => ({ ...prev, motif: text }))}
          />
        </div>
        <SmartAutocompleteInput
          value={draft.motif}
          onValueChange={(val) => onChangeDraft((prev) => ({ ...prev, motif: val }))}
          domain="motif"
          hospitalId={hospitalId}
          placeholder="Ex: Fièvre persistante depuis 48h, céphalées, toux sèche..."
          className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-950/60 text-sm font-semibold text-slate-900 dark:text-white focus:bg-white dark:focus:bg-slate-950 focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500 outline-none transition-all"
        />
      </div>

      {/* 2. OBSERVATIONS CLINIQUES */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label className="flex items-center gap-2 text-xs font-black uppercase tracking-wider text-slate-800 dark:text-slate-100">
            <FileText size={15} className="text-indigo-600" />
            Observations cliniques
          </label>
          <VoiceDictationButton
            currentValue={draft.observation}
            fieldLabel="Observations cliniques"
            onTranscript={(text) => onChangeDraft((prev) => ({ ...prev, observation: text }))}
          />
        </div>
        <SmartAutocompleteTextarea
          value={draft.observation}
          onValueChange={(val) => onChangeDraft((prev) => ({ ...prev, observation: val }))}
          domain="observation"
          hospitalId={hospitalId}
          rows={5}
          placeholder="Saisissez ou dictez vos observations cliniques, l'examen physique et la conduite à tenir..."
          className="w-full px-3.5 py-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-950/60 text-sm font-medium text-slate-900 dark:text-white leading-relaxed focus:bg-white dark:focus:bg-slate-950 focus:ring-2 focus:ring-indigo-500/30 focus:border-indigo-500 outline-none transition-all resize-y min-h-[130px]"
        />
      </div>

      {/* 3. EXAMENS DE LABORATOIRE & PRESCRIPTIONS MÉDICAMENTS (Exact Structured Consultation presentation) */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
        {/* 3A. EXAMENS DE LABORATOIRE (Interne + Hors Labo / Externe) */}
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/40 p-4 space-y-3.5 flex flex-col">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-xs font-black uppercase tracking-wider text-purple-800 dark:text-purple-300 flex items-center gap-1.5">
              <TestTube size={15} className="text-purple-600" />
              Examens de Laboratoire ({stagedExams.length})
            </h3>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setShowExternalExamForm((v) => !v)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-50 hover:bg-amber-100 dark:bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-500/30 text-[10px] font-black uppercase cursor-pointer transition-colors"
              >
                <Plus size={11} /> Hors labo / Externe
              </button>
              {onSendExamsNow && unroutedCatalogExams.length > 0 && (
                <button
                  type="button"
                  disabled={isSendingExams}
                  onClick={handleTriggerSendExamsNow}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-purple-600 hover:bg-purple-700 text-white text-[10px] font-black uppercase cursor-pointer transition-colors disabled:opacity-60"
                  title="Transmettre les examens du catalogue au Laboratoire dès maintenant"
                >
                  {isSendingExams ? <Loader2 size={11} className="animate-spin" /> : <Send size={11} />}
                  Envoyer ({unroutedCatalogExams.length})
                </button>
              )}
            </div>
          </div>

          {/* Search Catalog Lab Exams */}
          <div className="relative">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={examSearch}
              onFocus={() => setShowExamDropdown(true)}
              onBlur={() => setTimeout(() => setShowExamDropdown(false), 180)}
              onChange={(e) => {
                setExamSearch(e.target.value);
                setShowExamDropdown(true);
              }}
              placeholder="Rechercher un examen du catalogue ou un protocole..."
              className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-900 dark:text-white focus:ring-2 focus:ring-purple-500/30 outline-none"
            />
            {showExamDropdown && (
              <div className="absolute left-0 right-0 top-full mt-1 bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-700 shadow-xl z-30 max-h-60 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
                {filteredExams.map((exam) => (
                  <button
                    key={exam.id}
                    type="button"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      handleAddCatalogExam(exam);
                    }}
                    className="w-full px-3 py-2 text-left hover:bg-purple-50 dark:hover:bg-purple-500/10 flex items-center justify-between gap-2 cursor-pointer"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-slate-800 dark:text-slate-100 truncate">
                        {exam.name}
                      </p>
                      <p className="text-[10px] text-slate-400 font-semibold">{exam.category}</p>
                    </div>
                    <span className="text-[11px] font-black text-purple-700 dark:text-purple-300 shrink-0">
                      {exam.price > 0 ? `${exam.price.toLocaleString('fr-FR')} F` : 'Gratuit'}
                    </span>
                  </button>
                ))}
                {examSearch.trim() && (
                  <button
                    type="button"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      handleAddExternalExam(examSearch.trim());
                    }}
                    className="w-full px-3 py-2.5 text-left bg-amber-50/80 hover:bg-amber-100 dark:bg-amber-500/10 text-amber-900 dark:text-amber-200 flex items-center justify-between gap-2 cursor-pointer"
                  >
                    <span className="text-xs font-black flex items-center gap-1.5">
                      <ExternalLink size={12} /> Ajouter &laquo; {examSearch.trim()} &raquo; en Externe (Hors labo)
                    </span>
                    <span className="text-[10px] font-black uppercase px-1.5 py-0.5 rounded bg-amber-200/80 dark:bg-amber-500/20">
                      Externe
                    </span>
                  </button>
                )}
                {filteredExams.length === 0 && !examSearch.trim() && (
                  <p className="p-3 text-xs text-slate-400 text-center">
                    Tapez pour rechercher ou ajouter un examen externe.
                  </p>
                )}
              </div>
            )}
          </div>

          {/* Inline External Lab Exam Form */}
          {showExternalExamForm && (
            <div className="p-3 rounded-xl bg-amber-50/80 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-500/30 space-y-2">
              <p className="text-[10px] font-black uppercase text-amber-800 dark:text-amber-300 flex items-center gap-1">
                <AlertCircle size={11} /> Examen hors catalogue laboratoire (non facturé, non envoyé au Labo)
              </p>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={externalExamName}
                  onChange={(e) => setExternalExamName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleAddExternalExam();
                    }
                  }}
                  placeholder="Ex: Scanner cérébral, IRM lombaire, Dosage spécifique..."
                  className="flex-1 px-3 py-1.5 rounded-lg border border-amber-300 dark:border-amber-500/40 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-900 dark:text-white outline-none"
                />
                <button
                  type="button"
                  onClick={() => handleAddExternalExam()}
                  className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-black cursor-pointer"
                >
                  Ajouter
                </button>
              </div>
            </div>
          )}

          {/* Staged Exams List */}
          <div className="space-y-2 flex-1">
            {stagedExams.length === 0 ? (
              <p className="text-xs text-slate-400 italic py-4 text-center border border-dashed border-slate-200 dark:border-slate-700 rounded-xl">
                Aucun examen sélectionné. Recherchez dans le catalogue ou ajoutez un examen externe.
              </p>
            ) : (
              stagedExams.map((exam, idx) => {
                const isExt = Boolean(exam.est_externe || exam.isExternal);
                return (
                  <div
                    key={`${exam.id || exam.name}-${idx}`}
                    className={`p-2.5 rounded-xl border flex items-center justify-between gap-2 ${
                      isExt
                        ? 'bg-amber-50/60 dark:bg-amber-950/15 border-amber-200 dark:border-amber-500/30'
                        : 'bg-white dark:bg-slate-900 border-slate-200/80 dark:border-slate-700'
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-xs font-bold text-slate-900 dark:text-white truncate">
                          {exam.name}
                        </span>
                        {isExt ? (
                          <span className="px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-500/20 text-amber-800 dark:text-amber-300 text-[9px] font-black uppercase">
                            Hors labo / Externe
                          </span>
                        ) : exam.isTransmitted ? (
                          <span className="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-700 text-[9px] font-black uppercase">
                            ✓ Envoyé Labo
                          </span>
                        ) : (
                          <span className="px-1.5 py-0.5 rounded bg-purple-100 text-purple-700 text-[9px] font-black uppercase">
                            À router
                          </span>
                        )}
                      </div>
                      {!isExt && (
                        <p className="text-[10px] text-slate-500 font-semibold mt-0.5">
                          {exam.category} • {Number(exam.price || 0).toLocaleString('fr-FR')} FCFA
                        </p>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={() =>
                        onChangeDraft((prev) => ({
                          ...prev,
                          examensDemandes: (prev.examensDemandes || []).filter((_, i) => i !== idx),
                        }))
                      }
                      className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-500/10 cursor-pointer transition-colors"
                      title="Retirer cet examen"
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* 3B. PRESCRIPTIONS MÉDICAMENTS (Catalogue Pharmacie + Hors Pharmacie / Externe) */}
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/40 p-4 space-y-3.5 flex flex-col">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-xs font-black uppercase tracking-wider text-emerald-800 dark:text-emerald-300 flex items-center gap-1.5">
              <Pill size={15} className="text-emerald-600" />
              Ordonnance &amp; Médicaments ({stagedMeds.length})
            </h3>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setShowExternalMedForm((v) => !v)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-50 hover:bg-amber-100 dark:bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-500/30 text-[10px] font-black uppercase cursor-pointer transition-colors"
              >
                <Plus size={11} /> Hors pharmacie / Externe
              </button>
              {onSendPrescriptionsNow && unroutedCatalogMeds.length > 0 && (
                <button
                  type="button"
                  disabled={isSendingMeds}
                  onClick={handleTriggerSendMedsNow}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[10px] font-black uppercase cursor-pointer transition-colors disabled:opacity-60"
                  title="Transmettre les médicaments du catalogue à la Pharmacie dès maintenant"
                >
                  {isSendingMeds ? <Loader2 size={11} className="animate-spin" /> : <Send size={11} />}
                  Envoyer ({unroutedCatalogMeds.length})
                </button>
              )}
            </div>
          </div>

          {/* Search Catalog Medications */}
          <div className="relative">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={medSearch}
              onFocus={() => setShowMedDropdown(true)}
              onBlur={() => setTimeout(() => setShowMedDropdown(false), 180)}
              onChange={(e) => {
                setMedSearch(e.target.value);
                setShowMedDropdown(true);
              }}
              placeholder="Rechercher un médicament (nom, DCI) ou ajouter un externe..."
              className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-900 dark:text-white focus:ring-2 focus:ring-emerald-500/30 outline-none"
            />
            {showMedDropdown && (
              <div className="absolute left-0 right-0 top-full mt-1 bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-700 shadow-xl z-30 max-h-60 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
                {filteredMeds.map((med) => (
                  <button
                    key={med.id}
                    type="button"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      handleAddCatalogMed(med);
                    }}
                    className="w-full px-3 py-2 text-left hover:bg-emerald-50 dark:hover:bg-emerald-500/10 flex items-center justify-between gap-2 cursor-pointer"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-slate-800 dark:text-slate-100 truncate">
                        {med.name}
                      </p>
                      <p className="text-[10px] text-slate-400 font-semibold truncate">
                        {med.dci ? `${med.dci} • ` : ''}
                        Stock :{' '}
                        <span className={med.stock <= 0 ? 'text-rose-500 font-bold' : 'text-emerald-600 font-bold'}>
                          {med.stock}
                        </span>
                      </p>
                    </div>
                    <span className="text-[11px] font-black text-emerald-700 dark:text-emerald-300 shrink-0">
                      {med.price > 0 ? `${med.price.toLocaleString('fr-FR')} F` : 'N/R'}
                    </span>
                  </button>
                ))}
                {medSearch.trim() && (
                  <button
                    type="button"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      handleAddExternalMed(medSearch.trim());
                    }}
                    className="w-full px-3 py-2.5 text-left bg-amber-50/80 hover:bg-amber-100 dark:bg-amber-500/10 text-amber-900 dark:text-amber-200 flex items-center justify-between gap-2 cursor-pointer"
                  >
                    <span className="text-xs font-black flex items-center gap-1.5">
                      <ExternalLink size={12} /> Ajouter &laquo; {medSearch.trim()} &raquo; en Externe (Hors pharmacie)
                    </span>
                    <span className="text-[10px] font-black uppercase px-1.5 py-0.5 rounded bg-amber-200/80 dark:bg-amber-500/20">
                      Externe
                    </span>
                  </button>
                )}
                {filteredMeds.length === 0 && !medSearch.trim() && (
                  <p className="p-3 text-xs text-slate-400 text-center">
                    Tapez pour rechercher ou ajouter un médicament hors pharmacie.
                  </p>
                )}
              </div>
            )}
          </div>

          {/* Inline External Medication Form */}
          {showExternalMedForm && (
            <div className="p-3 rounded-xl bg-amber-50/80 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-500/30 space-y-2">
              <p className="text-[10px] font-black uppercase text-amber-800 dark:text-amber-300 flex items-center gap-1">
                <AlertCircle size={11} /> Médicament hors pharmacie (non facturé, non envoyé en Pharmacie/Caisse)
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                <input
                  type="text"
                  value={externalMedName}
                  onChange={(e) => setExternalMedName(e.target.value)}
                  placeholder="Nom du médicament..."
                  className="sm:col-span-5 px-2.5 py-1.5 rounded-lg border border-amber-300 dark:border-amber-500/40 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-900 dark:text-white outline-none"
                />
                <input
                  type="text"
                  value={externalMedPosology}
                  onChange={(e) => setExternalMedPosology(e.target.value)}
                  placeholder="Posologie (ex: 1 cp x 2/j)"
                  className="sm:col-span-4 px-2.5 py-1.5 rounded-lg border border-amber-300 dark:border-amber-500/40 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-900 dark:text-white outline-none"
                />
                <input
                  type="number"
                  min={1}
                  value={externalMedQty}
                  onChange={(e) => setExternalMedQty(Math.max(1, Number(e.target.value) || 1))}
                  className="sm:col-span-1 px-2 py-1.5 rounded-lg border border-amber-300 dark:border-amber-500/40 bg-white dark:bg-slate-900 text-xs font-bold text-center text-slate-900 dark:text-white outline-none"
                  title="Quantité"
                />
                <button
                  type="button"
                  onClick={() => handleAddExternalMed()}
                  className="sm:col-span-2 px-2.5 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-black cursor-pointer"
                >
                  Ajouter
                </button>
              </div>
            </div>
          )}

          {/* Staged Medications List */}
          <div className="space-y-2 flex-1">
            {stagedMeds.length === 0 ? (
              <p className="text-xs text-slate-400 italic py-4 text-center border border-dashed border-slate-200 dark:border-slate-700 rounded-xl">
                Aucun médicament prescrit. Recherchez dans le stock pharmacie ou ajoutez un médicament externe.
              </p>
            ) : (
              stagedMeds.map((med, idx) => {
                const isExt = Boolean(med.est_externe || med.isExternal);
                return (
                  <div
                    key={`${med.id || med.name}-${idx}`}
                    className={`p-2.5 rounded-xl border space-y-2 ${
                      isExt
                        ? 'bg-amber-50/60 dark:bg-amber-950/15 border-amber-200 dark:border-amber-500/30'
                        : 'bg-white dark:bg-slate-900 border-slate-200/80 dark:border-slate-700'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 flex-wrap min-w-0">
                        <span className="text-xs font-bold text-slate-900 dark:text-white truncate">
                          {med.name}
                        </span>
                        {isExt ? (
                          <span className="px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-500/20 text-amber-800 dark:text-amber-300 text-[9px] font-black uppercase">
                            Hors pharmacie / Externe
                          </span>
                        ) : med.isTransmitted ? (
                          <span className="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-700 text-[9px] font-black uppercase">
                            ✓ Envoyé Pharmacie
                          </span>
                        ) : (
                          <span className="px-1.5 py-0.5 rounded bg-blue-100 text-blue-700 text-[9px] font-black uppercase">
                            À router
                          </span>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          onChangeDraft((prev) => ({
                            ...prev,
                            prescriptions: (prev.prescriptions || []).filter((_, i) => i !== idx),
                          }))
                        }
                        className="p-1 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-500/10 cursor-pointer"
                        title="Retirer ce médicament"
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        value={med.posologie ?? med.posology ?? ''}
                        onChange={(e) => {
                          const val = e.target.value;
                          onChangeDraft((prev) => ({
                            ...prev,
                            prescriptions: (prev.prescriptions || []).map((item, i) =>
                              i === idx ? { ...item, posologie: val, posology: val } : item
                            ),
                          }));
                        }}
                        placeholder="Posologie & durée..."
                        className="flex-1 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-950 text-[11px] font-medium text-slate-800 dark:text-slate-200 outline-none"
                      />
                      <div className="flex items-center gap-1 shrink-0">
                        <span className="text-[10px] font-bold text-slate-400">Qté</span>
                        <input
                          type="number"
                          min={1}
                          value={Number(med.quantity) || 1}
                          onChange={(e) => {
                            const qty = Math.max(1, Number(e.target.value) || 1);
                            onChangeDraft((prev) => ({
                              ...prev,
                              prescriptions: (prev.prescriptions || []).map((item, i) =>
                                i === idx ? { ...item, quantity: qty } : item
                              ),
                            }));
                          }}
                          className="w-14 px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-950 text-[11px] font-black text-center text-slate-900 dark:text-white outline-none"
                        />
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>

      {/* 4. DIAGNOSTIC DIFFÉRENTIEL & DIAGNOSTIC PRINCIPAL */}
      <div className="space-y-3 pt-1">
        <div className="flex items-center gap-2">
          <Sparkles size={15} className="text-amber-600" />
          <h3 className="text-xs font-black uppercase tracking-wider text-slate-800 dark:text-slate-100">
            Diagnostic Différentiel &amp; Diagnostic Principal
          </h3>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* Diagnostic Différentiel */}
          <div className="space-y-2 p-3.5 rounded-2xl bg-amber-50/50 dark:bg-amber-950/15 border border-amber-200/80 dark:border-amber-500/25">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="text-[11px] font-black uppercase tracking-wider text-amber-900 dark:text-amber-200">
                Diagnostic Différentiel (Hypothèses)
              </label>
              <div className="flex items-center gap-1.5">
                {draft.diagnosticDifferentiel.trim() && (
                  <button
                    type="button"
                    onClick={handlePromoteDifferential}
                    title="Promouvoir en Diagnostic Principal"
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-[10px] font-black uppercase tracking-wider transition-colors cursor-pointer"
                  >
                    <ArrowUpRight size={11} /> Retenir comme Principal
                  </button>
                )}
                <VoiceDictationButton
                  currentValue={draft.diagnosticDifferentiel}
                  fieldLabel="Diagnostic Différentiel"
                  onTranscript={(text) =>
                    onChangeDraft((prev) => ({ ...prev, diagnosticDifferentiel: text }))
                  }
                />
              </div>
            </div>
            <SmartAutocompleteTextarea
              value={draft.diagnosticDifferentiel}
              onValueChange={(val) =>
                onChangeDraft((prev) => ({ ...prev, diagnosticDifferentiel: val }))
              }
              domain="diagnosis"
              hospitalId={hospitalId}
              rows={3}
              placeholder="Ex: Paludisme simple, Fièvre typhoïde, Infection urinaire haute..."
              className="w-full px-3 py-2.5 rounded-xl border border-amber-200 dark:border-amber-500/30 bg-white dark:bg-slate-950 text-sm font-medium text-slate-900 dark:text-white focus:ring-2 focus:ring-amber-500/30 outline-none resize-y"
            />
          </div>

          {/* Diagnostic Principal */}
          <div className="space-y-2 p-3.5 rounded-2xl bg-emerald-50/50 dark:bg-emerald-950/15 border border-emerald-200/80 dark:border-emerald-500/25">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="text-[11px] font-black uppercase tracking-wider text-emerald-900 dark:text-emerald-200">
                Diagnostic Principal Retenu
              </label>
              <VoiceDictationButton
                currentValue={draft.diagnosticPrincipal}
                fieldLabel="Diagnostic Principal"
                onTranscript={(text) =>
                  onChangeDraft((prev) => ({ ...prev, diagnosticPrincipal: text }))
                }
              />
            </div>
            <SmartAutocompleteTextarea
              value={draft.diagnosticPrincipal}
              onValueChange={(val) =>
                onChangeDraft((prev) => ({ ...prev, diagnosticPrincipal: val }))
              }
              domain="diagnosis"
              hospitalId={hospitalId}
              rows={3}
              placeholder="Ex: Accès palustre simple à Plasmodium falciparum..."
              className="w-full px-3 py-2.5 rounded-xl border border-emerald-300 dark:border-emerald-500/35 bg-white dark:bg-slate-950 text-sm font-bold text-slate-900 dark:text-white focus:ring-2 focus:ring-emerald-500/30 outline-none resize-y"
            />
          </div>
        </div>
      </div>

      {/* STICKY BOTTOM ACTION BAR */}
      <div className="sticky bottom-3 z-20 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border border-slate-200 dark:border-slate-800 rounded-2xl px-4 py-3 shadow-xl flex flex-wrap items-center justify-between gap-3">
        <div className="text-xs text-slate-500 dark:text-slate-400 font-semibold hidden sm:flex items-center gap-2">
          <span>
            {unroutedCatalogExams.length > 0 || unroutedCatalogMeds.length > 0
              ? `À la clôture, vous pourrez choisir d'envoyer tout ou partie (${unroutedCatalogExams.length} labo, ${unroutedCatalogMeds.length} pharmacie).`
              : 'Enregistrez en cours ou clôturez directement.'}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 w-full sm:w-auto justify-end">
          <button
            type="button"
            disabled={isSaving || isClosing}
            onClick={onSaveEnCours}
            className="flex-1 sm:flex-none inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 dark:bg-slate-800 dark:hover:bg-slate-700 text-white text-xs font-black uppercase tracking-wider transition-all cursor-pointer disabled:opacity-60 shadow-sm"
          >
            {isSaving ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
            <span>{isSaving ? 'Enregistrement...' : 'Enregistrer / En cours'}</span>
          </button>

          <button
            type="button"
            disabled={isSaving || isClosing}
            onClick={onOpenClosureModal}
            className="flex-1 sm:flex-none inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black uppercase tracking-wider transition-all cursor-pointer disabled:opacity-60 shadow-md shadow-emerald-600/25"
          >
            {isClosing ? <Loader2 size={14} className="animate-spin" /> : <CheckCircle2 size={14} />}
            <span>Clôturer la consultation</span>
          </button>
        </div>
      </div>
    </div>
  );
};

export default SimplifiedConsultationWorkspace;
