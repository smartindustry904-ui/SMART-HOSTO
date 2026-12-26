import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  X,
  CheckCircle2,
  TestTube,
  Pill,
  AlertTriangle,
  ArrowUpRight,
  Loader2,
  Clock,
  Sparkles,
  FileCheck2,
} from 'lucide-react';
import {
  collection,
  doc,
  getDocs,
  query,
  where,
  writeBatch,
  updateDoc,
} from 'firebase/firestore';
import { db, sanitizeData, commitFirestoreFast } from '../../src/firebase';
import { belongsToTenant, getActiveTenantId, stampTenantData } from '../../src/utils/tenant';
import { offlineDb } from '../../src/offline/offlineDb';
import { resolvePatientPartnerAndPricing } from '../../src/utils/partenairesEngine';
import { EstablishmentConfig, User } from '../../types';
import VoiceDictationButton from '../VoiceDictationButton';
import { SmartAutocompleteTextarea } from '../common/SmartAutocompleteField';
import { ClinicalSharedDraft } from './SimplifiedConsultationWorkspace';

interface LabResultSummaryItem {
  requestId: string;
  examName: string;
  status: 'VALIDATED' | 'PENDING';
  conclusion?: string;
  technicianName?: string;
  validatedAt?: string;
  params: Array<{
    name: string;
    value: string;
    unit?: string;
    refRange?: string;
    isAbnormal?: boolean;
  }>;
}

interface QuickClosureDiagnosticModalProps {
  isOpen: boolean;
  patient: any;
  user: User;
  establishment?: EstablishmentConfig | null;
  /** Optional live draft when opened directly from Consultation Simplifiée */
  initialDraft?: ClinicalSharedDraft | null;
  /** Optional unrouted exams/meds if available in parent state */
  unroutedExams?: any[];
  unroutedMeds?: any[];
  onClose: () => void;
  onClosed: (info: {
    consultationId: string;
    patientId: string;
    diagnosticPrincipal: string;
    diagnosticDifferentiel: string;
  }) => void;
}

/**
 * Confirmation du Diagnostic & Clôture modal:
 * - Triggered directly from any `Patients en cours` card (`Clôturer`) OR from `Consultation Simplifiée`.
 * - Shows compact read-only validated Lab results (or non-blocking amber badge if pending).
 * - Pre-fills `Diagnostic Principal` and `Diagnostic Différentiel`, with 1-click promote button (`↗ Retenir comme Diagnostic Principal`).
 * - Shows checkboxes for any unrouted Lab exams / catalog Medications.
 * - Commits closure fast (~100ms optimistic offline-first) and archives the consultation.
 */
export const QuickClosureDiagnosticModal: React.FC<QuickClosureDiagnosticModalProps> = ({
  isOpen,
  patient,
  user,
  establishment,
  initialDraft,
  unroutedExams = [],
  unroutedMeds = [],
  onClose,
  onClosed,
}) => {
  const tenantId = getActiveTenantId();
  const [loadingContext, setLoadingContext] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const [consultationId, setConsultationId] = useState<string>('');
  const [motif, setMotif] = useState<string>('');
  const [observation, setObservation] = useState<string>('');
  const [diagnosticPrincipal, setDiagnosticPrincipal] = useState<string>('');
  const [diagnosticDifferentiel, setDiagnosticDifferentiel] = useState<string>('');

  const [labSummaries, setLabSummaries] = useState<LabResultSummaryItem[]>([]);
  const [pendingLabItems, setPendingLabItems] = useState<any[]>([]);
  const [pendingMedItems, setPendingMedItems] = useState<any[]>([]);
  const [selectedLabKeys, setSelectedLabKeys] = useState<string[]>([]);
  const [selectedMedKeys, setSelectedMedKeys] = useState<string[]>([]);
  const [errorMsg, setErrorMsg] = useState<string>('');

  const patientIdVariants = useMemo(() => {
    if (!patient) return [] as string[];
    return Array.from(
      new Set(
        [patient.patientId, patient.id, patient.dmeId, patient.docId]
          .filter(Boolean)
          .map((v) => String(v))
      )
    );
  }, [patient]);

  useEffect(() => {
    if (!isOpen || !patient) return;
    let cancelled = false;

    const loadContext = async () => {
      setLoadingContext(true);
      setErrorMsg('');

      // 1. Seed immediately from initialDraft & patient object
      const seedConsId = patient.consultationId || '';
      setConsultationId(seedConsId);
      setMotif(initialDraft?.motif || patient.motifLabel || patient.motif || '');
      setObservation(initialDraft?.observation || patient.observation || '');
      setDiagnosticPrincipal(
        initialDraft?.diagnosticPrincipal ||
          patient.diagnostic_principal ||
          patient.diagnosis ||
          ''
      );
      setDiagnosticDifferentiel(
        initialDraft?.diagnosticDifferentiel || patient.diagnostic_differentiel || ''
      );

      // 2. Seed unrouted catalog lists if passed (strictly excluding external/hors-système items from routing)
      const initialUnroutedLabs = (unroutedExams || []).filter(
        (e) => e && !e.isTransmitted && !e.est_externe && !e.isExternal
      );
      const initialUnroutedMeds = (unroutedMeds || []).filter(
        (m) => m && !m.isTransmitted && !m.est_externe && !m.isExternal
      );
      setPendingLabItems(initialUnroutedLabs);
      setPendingMedItems(initialUnroutedMeds);
      setSelectedLabKeys(initialUnroutedLabs.map((e, i) => String(e.id || e.name || i)));
      setSelectedMedKeys(initialUnroutedMeds.map((m, i) => String(m.id || m.name || i)));

      try {
        const primaryPid = patient.patientId || patient.id;
        // 3. Load latest consultation doc for this patient (to pre-fill saved diagnostics if opened from WaitingRoom)
        if (primaryPid) {
          const consSnap = await getDocs(
            query(collection(db, 'consultations'), where('patientId', '==', primaryPid))
          );
          const matchingCons = consSnap.docs
            .map((d) => ({ ...(d.data() as any), _docId: d.id }))
            .filter((d) => belongsToTenant(d, tenantId))
            .sort((a, b) =>
              String(b.updatedAt || b.createdAt || '').localeCompare(
                String(a.updatedAt || a.createdAt || '')
              )
            );

          const targetCons =
            (seedConsId && matchingCons.find((c) => c.id === seedConsId || c._docId === seedConsId)) ||
            matchingCons.find((c) => c.status === 'draft' || c.statut === 'EN_COURS' || !c.isClotured) ||
            matchingCons[0];

          if (!cancelled && targetCons) {
            setConsultationId(targetCons.id || targetCons._docId || seedConsId);
            if (!initialDraft?.motif && targetCons.motif) setMotif(targetCons.motif);
            if (!initialDraft?.observation && targetCons.observation) {
              setObservation(targetCons.observation);
            }
            if (!initialDraft?.diagnosticPrincipal) {
              const savedPrincipal =
                targetCons.diagnostic_principal ||
                (targetCons.diagnosis &&
                targetCons.diagnosis !== 'Diagnostic non précisé' &&
                targetCons.diagnosis !== 'Consultation Clinique'
                  ? targetCons.diagnosis
                  : '');
              if (savedPrincipal) setDiagnosticPrincipal(savedPrincipal);
            }
            if (!initialDraft?.diagnosticDifferentiel && targetCons.diagnostic_differentiel) {
              setDiagnosticDifferentiel(targetCons.diagnostic_differentiel);
            }
            if (initialUnroutedLabs.length === 0 && Array.isArray(targetCons.examensDemandes)) {
              const savedUnroutedLabs = targetCons.examensDemandes.filter(
                (e: any) => e && !e.isTransmitted && !e.est_externe && !e.isExternal
              );
              if (savedUnroutedLabs.length > 0) {
                setPendingLabItems(savedUnroutedLabs);
                setSelectedLabKeys(savedUnroutedLabs.map((e: any, i: number) => String(e.id || e.name || i)));
              }
            }
            if (initialUnroutedMeds.length === 0 && Array.isArray(targetCons.prescriptions)) {
              const savedUnroutedMeds = targetCons.prescriptions.filter(
                (m: any) => m && !m.isTransmitted && !m.est_externe && !m.isExternal
              );
              if (savedUnroutedMeds.length > 0) {
                setPendingMedItems(savedUnroutedMeds);
                setSelectedMedKeys(savedUnroutedMeds.map((m: any, i: number) => String(m.id || m.name || i)));
              }
            }
          }
        }

        // 4. Load lab_requests & lab_results for this patient (tenant-scoped)
        const [reqSnap, resSnap] = await Promise.all([
          getDocs(
            query(
              collection(db, 'lab_requests'),
              where('patientId', '==', primaryPid || '')
            )
          ).catch(() => null),
          getDocs(
            query(
              collection(db, 'lab_results'),
              where('patientId', '==', primaryPid || '')
            )
          ).catch(() => null),
        ]);

        const requests = (reqSnap?.docs || [])
          .map((d) => ({ ...(d.data() as any), _docId: d.id }))
          .filter((r) => belongsToTenant(r, tenantId))
          // Prefer requests from current consultation or recent (last 7 days)
          .filter((r) => {
            if (seedConsId && r.consultationId && r.consultationId === seedConsId) return true;
            const created = new Date(r.createdAt || r.date || 0).getTime();
            return !created || Date.now() - created <= 14 * 24 * 60 * 60 * 1000;
          });

        const results = (resSnap?.docs || [])
          .map((d) => ({ ...(d.data() as any), _docId: d.id }))
          .filter((r) => belongsToTenant(r, tenantId));

        const items: LabResultSummaryItem[] = [];
        const seenKeys = new Set<string>();

        requests.forEach((req) => {
          const reqId = req.id || req._docId;
          const matchingRes = results.find(
            (res) =>
              res.requestId === reqId ||
              res.labRequestId === reqId ||
              (req.consultationId && res.consultationId === req.consultationId)
          );
          const reqStatus = String(req.status || '').toLowerCase();
          const isValidated =
            Boolean(matchingRes) ||
            ['validé', 'valide', 'terminé', 'termine', 'completed', 'validated', 'published'].includes(
              reqStatus
            );

          const rawParams = Array.isArray(matchingRes?.parameters)
            ? matchingRes.parameters
            : Array.isArray(matchingRes?.results)
            ? matchingRes.results
            : Array.isArray(req.results)
            ? req.results
            : [];

          const parsedParams = rawParams
            .filter((p: any) => p && (p.name || p.parameter || p.label))
            .map((p: any) => ({
              name: p.name || p.parameter || p.label,
              value: String(p.value ?? p.result ?? p.valeur ?? ''),
              unit: p.unit || p.unite || '',
              refRange: p.refRange || p.referenceRange || p.norme || '',
              isAbnormal: Boolean(
                p.isAbnormal ||
                  p.abnormal ||
                  (p.flag && !['N', 'NORMAL', ''].includes(String(p.flag).toUpperCase()))
              ),
            }));

          const examNames: string[] = Array.isArray(req.exams)
            ? req.exams.map((e: any) => (typeof e === 'string' ? e : e.name)).filter(Boolean)
            : req.examName
            ? [req.examName]
            : ['Bilan biologique'];

          const summaryKey = `${reqId}`;
          if (!seenKeys.has(summaryKey)) {
            seenKeys.add(summaryKey);
            items.push({
              requestId: reqId,
              examName: examNames.join(', '),
              status: isValidated ? 'VALIDATED' : 'PENDING',
              conclusion: matchingRes?.conclusion || req.conclusion || matchingRes?.interpretation || '',
              technicianName: matchingRes?.technicianName || matchingRes?.validatedBy || req.technicianName || '',
              validatedAt: matchingRes?.validatedAt || matchingRes?.createdAt || req.validatedAt || '',
              params: parsedParams,
            });
          }
        });

        if (!cancelled) {
          setLabSummaries(items);
          // Exclude any exam already transmitted in lab_requests for this consultation / last 24h
          const recentTransmittedNames = new Set<string>();
          requests.forEach((req) => {
            const sameCons = seedConsId && req.consultationId && req.consultationId === seedConsId;
            const createdMs = new Date(req.createdAt || req.date || 0).getTime();
            const isRecent = createdMs > 0 && Date.now() - createdMs <= 24 * 60 * 60 * 1000;
            if (!sameCons && !isRecent) return;
            const reqExamList: any[] = Array.isArray(req.exams) ? req.exams : req.examName ? [req.examName] : [];
            reqExamList.forEach((ex: any) => {
              const nm = String(typeof ex === 'string' ? ex : ex?.name || '').trim().toLowerCase();
              if (nm) recentTransmittedNames.add(nm);
            });
          });
          if (recentTransmittedNames.size > 0) {
            setPendingLabItems((prev) => {
              const filtered = prev.filter(
                (e) => !recentTransmittedNames.has(String(e?.name || '').trim().toLowerCase())
              );
              setSelectedLabKeys(filtered.map((e, i) => String(e.id || e.name || i)));
              return filtered;
            });
          }
        }
      } catch (err) {
        console.warn('[QuickClosureDiagnosticModal] Context load warning:', err);
      } finally {
        if (!cancelled) setLoadingContext(false);
      }
    };

    loadContext();
    return () => {
      cancelled = true;
    };
  }, [isOpen, patient, tenantId, initialDraft, unroutedExams, unroutedMeds]);

  if (!isOpen || !patient) return null;

  const validatedLabs = labSummaries.filter((l) => l.status === 'VALIDATED');
  const pendingLabs = labSummaries.filter((l) => l.status === 'PENDING');

  const handlePromoteDifferential = () => {
    const diff = diagnosticDifferentiel.trim();
    if (!diff) return;
    setDiagnosticPrincipal(diff);
  };

  const handleConfirm = async () => {
    if (isSubmitting) return;
    setIsSubmitting(true);
    setErrorMsg('');

    const now = new Date();
    const nowIso = now.toISOString();
    const dateStr = now.toLocaleDateString('fr-FR');
    const timeStr = now.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });

    const finalConsId = consultationId || `CONS-${Math.floor(Math.random() * 1000000)}`;
    const targetPid = patient.patientId || patient.id;
    const targetDmeId = patient.dmeId || targetPid;
    const patientFullName =
      `${patient.lastName || ''} ${patient.firstName || ''}`.trim() ||
      patient.patientName ||
      patient.name ||
      'Patient';
    const practitionerName = user?.name || user?.username || 'Médecin';
    const practitionerId = user?.id || '';

    const finalPrincipal =
      diagnosticPrincipal.trim() ||
      motif.trim() ||
      patient.motifLabel ||
      patient.motif ||
      'Consultation Clinique';
    const finalDifferentiel = diagnosticDifferentiel.trim();
    const finalObservation =
      observation.trim() ||
      `Consultation clôturée par ${practitionerName}. Motif : ${motif || patient.motifLabel || patient.motif || 'Non précisé'}.`;

    try {
      const batch = writeBatch(db);

      // 1. Commit final consultation document (preserving all exams & meds including External)
      const allExamsForArchive = initialDraft?.examensDemandes || unroutedExams || [];
      const allMedsForArchive = initialDraft?.prescriptions || unroutedMeds || [];
      const consPayload = sanitizeData(
        stampTenantData(
          {
            id: finalConsId,
            visite_id: patient.visite_id || '',
            patientId: targetPid,
            patientIdRaw: targetPid,
            dmeId: targetDmeId,
            patient: patientFullName,
            patientName: patientFullName,
            age: patient.age,
            gender: patient.gender,
            date: dateStr,
            time: timeStr,
            doctor: practitionerName,
            doctorName: practitionerName,
            doctorId: practitionerId,
            practitionerId,
            practitionerName,
            practitionerRole: user?.role || 'MEDECIN',
            doctorEmail: user?.email || '',
            motif: motif.trim() || patient.motifLabel || patient.motif || '',
            diagnosis: finalPrincipal,
            diagnostic_principal: finalPrincipal,
            diagnostic_differentiel: finalDifferentiel,
            observation: finalObservation,
            ...(allMedsForArchive.length > 0
              ? {
                  treatment: allMedsForArchive
                    .map((m: any) =>
                      m.est_externe || m.isExternal ? `${m.name} (Externe)` : m.name
                    )
                    .join(', '),
                  prescriptions: allMedsForArchive,
                }
              : {}),
            ...(allExamsForArchive.length > 0
              ? {
                  exams: allExamsForArchive
                    .map((e: any) =>
                      e.est_externe || e.isExternal ? `${e.name} (Externe)` : e.name
                    )
                    .join(', '),
                  examensDemandes: allExamsForArchive,
                }
              : {}),
            type: patient.type || 'Consultation Générale',
            status: 'cloture',
            statut: 'CLOTUREE',
            isClotured: true,
            date_cloture: nowIso,
            cloturedAt: nowIso,
            cloturedBy: practitionerName,
            cloturedById: practitionerId,
            updatedAt: nowIso,
            createdAt: patient.createdAt || nowIso,
          },
          user,
          establishment || undefined
        )
      );

      batch.set(doc(db, 'consultations', finalConsId), consPayload, { merge: true });

      // 2. Commit patient_history mirror
      const historyId = `HIST-${targetPid}-${finalConsId}`;
      const historyPayload = sanitizeData(
        stampTenantData(
          {
            id: historyId,
            visite_id: patient.visite_id || '',
            patientId: targetPid,
            consultationId: finalConsId,
            dmeId: targetDmeId,
            date: dateStr,
            time: timeStr,
            doctor: practitionerName,
            doctorName: practitionerName,
            doctorId: practitionerId,
            practitionerId,
            practitionerName,
            motif: motif.trim() || patient.motifLabel || patient.motif || '',
            diagnosis: finalPrincipal,
            diagnostic_principal: finalPrincipal,
            diagnostic_differentiel: finalDifferentiel,
            ...(allMedsForArchive.length > 0 ? { treatment: allMedsForArchive } : {}),
            ...(allExamsForArchive.length > 0 ? { exams: allExamsForArchive } : {}),
            observation: finalObservation,
            status: 'cloture',
            statut: 'CLOTUREE',
            isClotured: true,
            date_cloture: nowIso,
            cloturedAt: nowIso,
            updatedAt: nowIso,
          },
          user,
          establishment || undefined
        )
      );
      batch.set(doc(db, 'patient_history', historyId), historyPayload, { merge: true });

      // 3. Route ONLY selectively checked catalog Lab Exams (never external) + create Caisse payment request
      const chosenLabs = pendingLabItems.filter(
        (e, i) =>
          !e.est_externe &&
          !e.isExternal &&
          selectedLabKeys.includes(String(e.id || e.name || i))
      );
      if (chosenLabs.length > 0) {
        const labId = `LAB-${targetPid}-${finalConsId}`;
        const labTotal = chosenLabs.reduce(
          (sum, e) => sum + (Number(e.price ?? e.unitPrice ?? 0) || 0),
          0
        );
        const labPayload = sanitizeData(
          stampTenantData(
            {
              id: labId,
              visite_id: patient.visite_id || '',
              consultationId: finalConsId,
              patientId: targetPid,
              dmeId: targetDmeId,
              patientName: patientFullName,
              requestingService: 'Consultation',
              department: 'Consultation',
              date: nowIso,
              time: timeStr,
              doctor: practitionerName,
              doctorName: practitionerName,
              doctorId: practitionerId,
              practitionerId,
              practitionerName,
              status: 'en attente',
              billingStatus: labTotal === 0 ? 'exonéré' : 'pending',
              totalAmount: labTotal,
              exams: chosenLabs.map((e) => ({
                actId: e.acte_id || e.actId || e.id || '',
                acte_id: e.acte_id || e.actId || e.id || null,
                name: e.name,
                price: Number(e.price ?? e.unitPrice ?? 0) || 0,
                category: e.category || 'Laboratoire',
                urgent: Boolean(e.urgent),
              })),
              createdAt: nowIso,
            },
            user,
            establishment || undefined
          )
        );
        batch.set(doc(db, 'lab_requests', labId), labPayload, { merge: true });

        if (labTotal > 0) {
          const labPartnerEval = await resolvePatientPartnerAndPricing({
            tenantId,
            patientId: targetPid,
            visiteId: patient.visite_id || '',
            patientRecord: patient,
            moduleCode: 'LABORATOIRE',
            prixInitial: labTotal,
          }).catch(() => ({ pricing: null, matricule: '' }));
          const labPricing = (labPartnerEval as any)?.pricing;
          const netLabTotal = labPricing ? labPricing.net_a_payer_patient : labTotal;
          const invoiceId = `PR-${Math.floor(Math.random() * 1000000)}`;
          batch.set(
            doc(db, 'payment_requests', invoiceId),
            sanitizeData(
              stampTenantData(
                {
                  id: invoiceId,
                  visite_id: patient.visite_id || '',
                  patientId: targetPid,
                  patientName: patientFullName,
                  requestingService: 'Consultation',
                  sourceModule: 'Consultation',
                  type: 'LABORATOIRE',
                  items: chosenLabs.map((e, idx) => ({
                    id: `item-lab-${invoiceId}-${idx}`,
                    acte_id: e.acte_id || e.actId || e.id || null,
                    name: e.name,
                    quantity: 1,
                    unitPrice: Number(e.price ?? e.unitPrice ?? 0) || 0,
                    totalPrice: Number(e.price ?? e.unitPrice ?? 0) || 0,
                    practitionerId,
                    practitionerName,
                  })),
                  totalAmount: netLabTotal,
                  amountPaid: 0,
                  status: netLabTotal <= 0 ? 'PAID' : 'PENDING',
                  ...(labPricing
                    ? {
                        partenaire_id: labPricing.partenaire_id,
                        partenaire_nom: labPricing.partenaire_nom,
                        partenaire_code: labPricing.partenaire_code,
                        partenaire_matricule: (labPartnerEval as any)?.matricule || '',
                        mode_avantage: labPricing.mode_avantage,
                        partenaire_module_code: 'LABORATOIRE',
                        prix_unitaire_initial: labPricing.prix_unitaire_initial,
                        taux_avantage_applique: labPricing.taux_avantage_applique,
                        montant_avantage: labPricing.montant_avantage,
                        net_a_payer_patient: labPricing.net_a_payer_patient,
                      }
                    : {}),
                  createdAt: nowIso,
                  createdBy: practitionerName,
                  practitionerId,
                  practitionerName,
                  isClotured: true,
                  cloturedAt: nowIso,
                },
                user,
                establishment || undefined
              )
            )
          );
        }
      }

      // 4. Route any checked unrouted catalog Medications (Consultation -> Pharmacie -> Caisse)
      const chosenMeds = pendingMedItems.filter(
        (m, i) =>
          !m.est_externe &&
          !m.isExternal &&
          selectedMedKeys.includes(String(m.id || m.name || i))
      );
      if (chosenMeds.length > 0) {
        const prescId = `ORD-${targetPid}-${finalConsId}`;
        const prescPayload = sanitizeData(
          stampTenantData(
            {
              id: prescId,
              visite_id: patient.visite_id || '',
              consultationId: finalConsId,
              patientId: targetPid,
              dmeId: targetDmeId,
              patient: patientFullName,
              patientName: patientFullName,
              doctor: practitionerName,
              doctorName: practitionerName,
              doctorId: practitionerId,
              practitionerId,
              practitionerName,
              date: dateStr,
              items: chosenMeds.map((m) => ({
                id: m.id || m.produit_id || m.medicationId || '',
                produit_id: m.produit_id || m.medicationId || m.id || '',
                medicationId: m.medicationId || m.produit_id || m.id || '',
                name: m.name,
                posology: m.posologie || m.posology || '',
                quantity: Number(m.quantity) || 1,
                price: Number(m.price ?? m.unitPrice ?? 0) || 0,
              })),
              createdAt: nowIso,
              status: 'pending',
              statut: 'EN_ATTENTE_PHARMACIE',
            },
            user,
            establishment || undefined
          )
        );
        batch.set(doc(db, 'pending_prescriptions', prescId), prescPayload, { merge: true });
      }

      // 5. Mark queue record completed (if queueDocId present)
      const queueDocId = patient.queueDocId || patient.docId;
      if (queueDocId && String(queueDocId) !== String(targetPid)) {
        batch.set(
          doc(db, 'service_queues', String(queueDocId)),
          sanitizeData({
            status: 'completed',
            statut: 'CLOTUREE',
            isClotured: true,
            consultationId: finalConsId,
            diagnostic_principal: finalPrincipal,
            diagnostic_differentiel: finalDifferentiel,
            cloturedAt: nowIso,
            date_cloture: nowIso,
            cloturedBy: practitionerName,
            updatedAt: nowIso,
          }),
          { merge: true }
        );
      }

      // 6. Update active visite cycle if visite_id present
      if (patient.visite_id) {
        batch.set(
          doc(db, 'visites', String(patient.visite_id)),
          sanitizeData({
            statut: 'CLOTUREE',
            status: 'CLOTUREE',
            date_cloture: nowIso,
            consultationId: finalConsId,
            diagnostic_principal: finalPrincipal,
            diagnostic_differentiel: finalDifferentiel,
            updatedAt: nowIso,
          }),
          { merge: true }
        );
      }

      // 7. Audit trail
      batch.set(
        doc(collection(db, 'audit_logs')),
        sanitizeData(
          stampTenantData(
            {
              user: practitionerName,
              role: user?.role || 'MEDECIN',
              date: dateStr,
              time: timeStr,
              timestamp: nowIso,
              action: `Clôture de consultation (Confirmation Diagnostic) - ${patientFullName}`,
              details: {
                consultationId: finalConsId,
                diagnostic_principal: finalPrincipal,
                diagnostic_differentiel: finalDifferentiel,
              },
              module: 'Consultation',
            },
            user,
            establishment || undefined
          )
        )
      );

      // 8. Mirror immediately to local IndexedDB + offline_outbox for ~100ms offline-first parity
      await Promise.allSettled([
        patient.visite_id
          ? offlineDb.visites.put({
              pk: `${tenantId}::${patient.visite_id}`,
              id: String(patient.visite_id),
              hospital_id: tenantId,
              source_collection: 'visites',
              updated_at: nowIso,
              data: {
                id: String(patient.visite_id),
                patientId: targetPid,
                consultationId: finalConsId,
                statut: 'CLOTUREE',
                status: 'CLOTUREE',
                diagnostic_principal: finalPrincipal,
                diagnostic_differentiel: finalDifferentiel,
                date_cloture: nowIso,
              },
            })
          : Promise.resolve(),
        typeof navigator !== 'undefined' && !navigator.onLine
          ? offlineDb.offline_outbox.add({
              mutation_id: `cons-close-${finalConsId}-${Date.now()}`,
              hospital_id: tenantId,
              user_id: practitionerId || 'system',
              entity: 'consultations',
              collectionName: 'consultations',
              docId: finalConsId,
              action: 'SET',
              payload: consPayload as any,
              status: 'PENDING',
              retries: 0,
              created_at: nowIso,
            })
          : Promise.resolve(),
      ]);

      // 9. Fast optimistic Firestore commit (~350ms max UI wait)
      await commitFirestoreFast(batch.commit(), 350);

      // 10. Background sweep: also complete any duplicate active service_queues entries for this patient in Consultation
      if (patientIdVariants.length > 0) {
        getDocs(
          query(collection(db, 'service_queues'), where('patientId', '==', targetPid))
        )
          .then((snap) => {
            snap.docs.forEach((d) => {
              const qData = d.data() as any;
              if (!belongsToTenant(qData, tenantId)) return;
              const st = String(qData.status || '').toLowerCase();
              if (['in_progress', 'en_cours', 'waiting', 'ready_for_discharge'].includes(st)) {
                updateDoc(
                  doc(db, 'service_queues', d.id),
                  sanitizeData({
                    status: 'completed',
                    statut: 'CLOTUREE',
                    isClotured: true,
                    cloturedAt: nowIso,
                    date_cloture: nowIso,
                  })
                ).catch(() => {});
              }
            });
          })
          .catch(() => {});
      }

      onClosed({
        consultationId: finalConsId,
        patientId: targetPid,
        diagnosticPrincipal: finalPrincipal,
        diagnosticDifferentiel: finalDifferentiel,
      });
    } catch (err: any) {
      console.error('[QuickClosureDiagnosticModal] Closure failed:', err);
      setErrorMsg(err?.message || 'Erreur lors de la clôture de la consultation.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return createPortal(
    <div className="fixed inset-0 z-[140] bg-slate-950/65 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 animate-in fade-in duration-150">
      <div className="bg-white dark:bg-slate-900 w-full max-w-2xl max-h-[92vh] rounded-3xl shadow-2xl border border-slate-200 dark:border-slate-800 flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 bg-slate-900 text-white flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-2xl bg-emerald-500/20 border border-emerald-400/30 text-emerald-300 flex items-center justify-center shrink-0">
              <FileCheck2 size={20} />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-black tracking-tight truncate">
                Confirmation du Diagnostic &amp; Clôture
              </h2>
              <p className="text-[11px] text-slate-300 font-semibold truncate">
                {patient.lastName} {patient.firstName}{' '}
                <span className="font-mono text-slate-400">#{patient.dmeId || patient.id}</span>
                {patient.age !== undefined ? ` • ${patient.age} ans` : ''}
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={isSubmitting}
            onClick={onClose}
            className="p-2 rounded-xl bg-white/10 hover:bg-white/20 text-white transition-colors cursor-pointer shrink-0"
          >
            <X size={16} />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {errorMsg && (
            <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 text-rose-700 dark:text-rose-300 text-xs font-bold flex items-center gap-2">
              <AlertTriangle size={15} className="shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* 1. Contexte & Résultats Labo Récapitulatifs */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-[11px] font-black uppercase tracking-wider text-slate-600 dark:text-slate-300 flex items-center gap-1.5">
                <TestTube size={13} className="text-purple-600" />
                Contexte &amp; Résultats de Laboratoire
              </h3>
              {loadingContext && (
                <span className="inline-flex items-center gap-1 text-[10px] font-bold text-slate-400">
                  <Loader2 size={11} className="animate-spin" /> Chargement...
                </span>
              )}
            </div>

            {!loadingContext && labSummaries.length === 0 && (
              <div className="px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700 text-xs text-slate-500 dark:text-slate-400 font-medium">
                Aucun examen de laboratoire prescrit pour cet épisode.
              </div>
            )}

            {pendingLabs.length > 0 && (
              <div className="px-3.5 py-2.5 rounded-xl bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 text-amber-800 dark:text-amber-200 text-xs font-semibold flex items-start gap-2">
                <Clock size={14} className="shrink-0 mt-0.5 text-amber-600" />
                <div>
                  <p className="font-black text-[11px] uppercase tracking-wider">
                    {pendingLabs.length} examen(s) encore en attente au Laboratoire (non bloquant)
                  </p>
                  <p className="text-[11px] opacity-90 mt-0.5">
                    {pendingLabs.map((l) => l.examName).join(' • ')}
                  </p>
                </div>
              </div>
            )}

            {validatedLabs.length > 0 && (
              <div className="space-y-2">
                {validatedLabs.map((lab) => (
                  <div
                    key={lab.requestId}
                    className="rounded-xl border border-emerald-200 dark:border-emerald-500/30 bg-emerald-50/40 dark:bg-emerald-950/15 p-3 space-y-2"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-black text-emerald-900 dark:text-emerald-200">
                        {lab.examName}
                      </span>
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-600 text-white text-[9px] font-black uppercase">
                        <CheckCircle2 size={10} /> Résultat validé
                      </span>
                    </div>

                    {lab.params.length > 0 && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                        {lab.params.slice(0, 8).map((p, idx) => (
                          <div
                            key={`${lab.requestId}-p-${idx}`}
                            className={`px-2.5 py-1.5 rounded-lg text-[11px] flex items-center justify-between gap-2 border ${
                              p.isAbnormal
                                ? 'bg-rose-50 dark:bg-rose-500/10 border-rose-200 dark:border-rose-500/30 text-rose-800 dark:text-rose-200 font-bold'
                                : 'bg-white dark:bg-slate-900 border-slate-200/80 dark:border-slate-700 text-slate-700 dark:text-slate-200'
                            }`}
                          >
                            <span className="truncate">{p.name}</span>
                            <span className="font-mono font-black shrink-0">
                              {p.value} {p.unit}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}

                    {lab.conclusion && (
                      <p className="text-[11px] text-slate-700 dark:text-slate-300 bg-white/80 dark:bg-slate-900/70 px-2.5 py-1.5 rounded-lg border border-emerald-100 dark:border-slate-800">
                        <span className="font-black text-slate-500 uppercase text-[10px] mr-1">
                          Conclusion :
                        </span>
                        {lab.conclusion}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* 2. Confirmation ou Modification des Diagnostics */}
          <div className="space-y-3.5">
            <h3 className="text-[11px] font-black uppercase tracking-wider text-slate-600 dark:text-slate-300 flex items-center gap-1.5">
              <Sparkles size={13} className="text-blue-600" />
              Confirmation ou Modification des Diagnostics
            </h3>

            {/* Diagnostic Différentiel with quick 1-click promote */}
            <div className="p-3.5 rounded-2xl bg-amber-50/60 dark:bg-amber-950/15 border border-amber-200/80 dark:border-amber-500/25 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="text-[11px] font-black uppercase tracking-wider text-amber-900 dark:text-amber-200">
                  Diagnostic Différentiel
                </label>
                <div className="flex items-center gap-1.5">
                  {diagnosticDifferentiel.trim() && (
                    <button
                      type="button"
                      onClick={handlePromoteDifferential}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-[10px] font-black uppercase tracking-wider transition-colors cursor-pointer shadow-xs"
                    >
                      <ArrowUpRight size={12} /> Retenir comme Diagnostic Principal
                    </button>
                  )}
                  <VoiceDictationButton
                    currentValue={diagnosticDifferentiel}
                    fieldLabel="Diagnostic Différentiel"
                    onTranscript={setDiagnosticDifferentiel}
                  />
                </div>
              </div>
              <SmartAutocompleteTextarea
                value={diagnosticDifferentiel}
                onValueChange={setDiagnosticDifferentiel}
                domain="diagnosis"
                hospitalId={tenantId}
                rows={2}
                placeholder="Hypothèses diagnostiques différentielles..."
                className="w-full px-3 py-2 rounded-xl border border-amber-200 dark:border-amber-500/30 bg-white dark:bg-slate-950 text-sm font-medium text-slate-900 dark:text-white focus:ring-2 focus:ring-amber-500/30 outline-none"
              />
            </div>

            {/* Diagnostic Principal */}
            <div className="p-3.5 rounded-2xl bg-emerald-50/60 dark:bg-emerald-950/15 border border-emerald-200/90 dark:border-emerald-500/30 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="text-[11px] font-black uppercase tracking-wider text-emerald-900 dark:text-emerald-200">
                  Diagnostic Principal Final <span className="text-rose-500">*</span>
                </label>
                <VoiceDictationButton
                  currentValue={diagnosticPrincipal}
                  fieldLabel="Diagnostic Principal"
                  onTranscript={setDiagnosticPrincipal}
                />
              </div>
              <SmartAutocompleteTextarea
                value={diagnosticPrincipal}
                onValueChange={setDiagnosticPrincipal}
                domain="diagnosis"
                hospitalId={tenantId}
                rows={2}
                placeholder="Confirmez ou saisissez le diagnostic principal retenu..."
                className="w-full px-3 py-2 rounded-xl border border-emerald-300 dark:border-emerald-500/35 bg-white dark:bg-slate-950 text-sm font-bold text-slate-900 dark:text-white focus:ring-2 focus:ring-emerald-500/30 outline-none"
              />
            </div>
          </div>

          {/* 3. Prescriptions & Routage Restant (Sélectif comme en Mode Structuré) */}
          {(pendingLabItems.length > 0 || pendingMedItems.length > 0) && (
            <div className="space-y-3 p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700">
              <h3 className="text-[11px] font-black uppercase tracking-wider text-slate-700 dark:text-slate-200">
                Routage sélectif vers Laboratoire &amp; Pharmacie
              </h3>

              {pendingLabItems.length > 0 && (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-[10px] font-black uppercase text-purple-600 flex items-center gap-1">
                      <TestTube size={11} /> Examens à envoyer au Laboratoire ({selectedLabKeys.length}/{pendingLabItems.length})
                    </p>
                    <button
                      type="button"
                      onClick={() =>
                        setSelectedLabKeys((prev) =>
                          prev.length === pendingLabItems.length
                            ? []
                            : pendingLabItems.map((e, i) => String(e.id || e.name || i))
                        )
                      }
                      className="text-[10px] font-black text-purple-700 hover:underline cursor-pointer"
                    >
                      {selectedLabKeys.length === pendingLabItems.length ? 'Tout décocher' : 'Tout cocher'}
                    </button>
                  </div>
                  {pendingLabItems.map((exam, i) => {
                    const key = String(exam.id || exam.name || i);
                    const checked = selectedLabKeys.includes(key);
                    return (
                      <label
                        key={key}
                        className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200/70 dark:border-slate-700 text-xs font-semibold text-slate-800 dark:text-slate-200 cursor-pointer"
                      >
                        <span className="flex items-center gap-2 min-w-0">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() =>
                              setSelectedLabKeys((prev) =>
                                prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]
                              )
                            }
                            className="rounded border-slate-300 text-purple-600 focus:ring-purple-500"
                          />
                          <span className="truncate">{exam.name}</span>
                        </span>
                        <span className="text-[11px] font-black text-purple-700 dark:text-purple-300 shrink-0">
                          {Number(exam.price || 0) > 0 ? `${Number(exam.price).toLocaleString('fr-FR')} F` : 'Gratuit'}
                        </span>
                      </label>
                    );
                  })}
                </div>
              )}

              {pendingMedItems.length > 0 && (
                <div className="space-y-1.5 pt-1">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-[10px] font-black uppercase text-emerald-600 flex items-center gap-1">
                      <Pill size={11} /> Médicaments à envoyer à la Pharmacie ({selectedMedKeys.length}/{pendingMedItems.length})
                    </p>
                    <button
                      type="button"
                      onClick={() =>
                        setSelectedMedKeys((prev) =>
                          prev.length === pendingMedItems.length
                            ? []
                            : pendingMedItems.map((m, i) => String(m.id || m.name || i))
                        )
                      }
                      className="text-[10px] font-black text-emerald-700 hover:underline cursor-pointer"
                    >
                      {selectedMedKeys.length === pendingMedItems.length ? 'Tout décocher' : 'Tout cocher'}
                    </button>
                  </div>
                  {pendingMedItems.map((med, i) => {
                    const key = String(med.id || med.name || i);
                    const checked = selectedMedKeys.includes(key);
                    return (
                      <label
                        key={key}
                        className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200/70 dark:border-slate-700 text-xs font-semibold text-slate-800 dark:text-slate-200 cursor-pointer"
                      >
                        <span className="flex items-center gap-2 min-w-0">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() =>
                              setSelectedMedKeys((prev) =>
                                prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]
                              )
                            }
                            className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                          />
                          <span className="truncate">{med.name}</span>
                        </span>
                        <span className="text-[11px] font-bold text-slate-500 shrink-0">
                          Qté {Number(med.quantity) || 1}
                        </span>
                      </label>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 bg-slate-50 dark:bg-slate-900/90 border-t border-slate-200 dark:border-slate-800 flex items-center justify-end gap-2.5 shrink-0">
          <button
            type="button"
            disabled={isSubmitting}
            onClick={onClose}
            className="px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-black uppercase tracking-wider transition-colors cursor-pointer"
          >
            Annuler
          </button>
          <button
            type="button"
            disabled={isSubmitting}
            onClick={handleConfirm}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black uppercase tracking-wider shadow-md shadow-emerald-600/25 transition-all cursor-pointer disabled:opacity-60"
          >
            {isSubmitting ? (
              <>
                <Loader2 size={14} className="animate-spin" />
                <span>Clôture en cours...</span>
              </>
            ) : (
              <>
                <CheckCircle2 size={14} />
                <span>Confirmer la Clôture</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
};

export default QuickClosureDiagnosticModal;
