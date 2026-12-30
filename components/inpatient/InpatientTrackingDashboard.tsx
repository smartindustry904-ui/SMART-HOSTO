import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Ban,
  BedDouble,
  Beaker,
  Calendar,
  CheckCircle2,
  Clock,
  Edit3,
  FileText,
  HeartPulse,
  Layers,
  Lock,
  Microscope,
  Pill,
  Plus,
  Stethoscope,
  Syringe,
  Trash2,
  User,
  X,
} from 'lucide-react';
import { db } from '../../src/firebase';
import { collection, doc, onSnapshot, query, updateDoc, where } from 'firebase/firestore';
import { belongsToTenant, getActiveTenantId } from '../../src/utils/tenant';
import { resolvePaymentBadgeStatus, ResolvedPaymentBadge } from '../../src/utils/visitCycle';
import {
  cancelPrescribedItemWithRefund,
  evaluatePrescriptionGuardrails,
  PrescribedItemKind,
} from '../../src/utils/prescriptionGuardrails';
import { EditPrescribedItemModal } from '../common/EditPrescribedItemModal';
import { User as UserType } from '../../types';

export interface InpatientStaySummary {
  id: string;
  hospitalisation_id?: string;
  visite_id?: string;
  patientId: string;
  patientName: string;
  roomName?: string;
  bedName?: string;
  wardName?: string;
  admissionDate?: string;
  admissionTime?: string;
  dischargeDate?: string;
  doctorName?: string;
  reason?: string;
  status?: string;
  vitals?: any[];
  cares?: any[];
  observations?: any[];
}

interface TimelineFeedItem {
  id: string;
  category: 'SOINS' | 'LABO' | 'PHARMA' | 'VISITE';
  title: string;
  subtitle?: string;
  body?: string;
  actor: string;
  timestampMs: number;
  dateStr: string;
  timeStr: string;
  clinicalBadge?: { label: string; tone: 'emerald' | 'amber' | 'blue' | 'rose' | 'slate' };
  financialBadge?: ResolvedPaymentBadge;
  rawDocId?: string;
  rawCollection?: 'pending_prescriptions' | 'nursing_acts' | 'lab_requests';
  rawKind?: PrescribedItemKind;
  rawDoc?: any;
  canMarkAdministered?: boolean;
  metaChips?: string[];
  resultsList?: Array<{ name: string; value: string; unit?: string; ref?: string }>;
}

interface InpatientTrackingDashboardProps {
  stay: InpatientStaySummary;
  readOnly?: boolean;
  hidePatientHeader?: boolean;
  currentUser?: UserType;
  onClose?: () => void;
  onAddVitalClick?: () => void;
  onAddCareClick?: () => void;
  onAddNoteClick?: () => void;
  onPrescribeLabClick?: () => void;
  onPrescribeMedClick?: () => void;
}

const toMs = (val: any): number => {
  if (!val) return 0;
  if (typeof val === 'number') return val;
  if (val?.toDate) return val.toDate().getTime();
  const parsed = new Date(val).getTime();
  return isNaN(parsed) ? 0 : parsed;
};

const formatDateTimeParts = (ms: number, fallbackDate?: string, fallbackTime?: string) => {
  if (!ms) {
    return { dateStr: fallbackDate || '-', timeStr: fallbackTime || '' };
  }
  const d = new Date(ms);
  return {
    dateStr: d.toLocaleDateString('fr-FR'),
    timeStr: d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }),
  };
};

export const InpatientTrackingDashboard: React.FC<InpatientTrackingDashboardProps> = ({
  stay,
  readOnly = false,
  hidePatientHeader = false,
  currentUser,
  onClose,
  onAddVitalClick,
  onAddCareClick,
  onAddNoteClick,
  onPrescribeLabClick,
  onPrescribeMedClick,
}) => {
  const [viewMode, setViewMode] = useState<'chronologique' | 'categorie'>('chronologique');
  const [activeCategoryTab, setActiveCategoryTab] = useState<'SOINS' | 'LABO' | 'PHARMA' | 'VISITE'>('SOINS');

  const [liveRecord, setLiveRecord] = useState<any>(null);
  const [nursingActs, setNursingActs] = useState<any[]>([]);
  const [labRequests, setLabRequests] = useState<any[]>([]);
  const [pharmacyOrders, setPharmacyOrders] = useState<any[]>([]);
  const [pharmacySales, setPharmacySales] = useState<any[]>([]);
  const [paymentRequests, setPaymentRequests] = useState<any[]>([]);
  const [triageRecords, setTriageRecords] = useState<any[]>([]);
  const [markingId, setMarkingId] = useState<string | null>(null);
  const [editingTarget, setEditingTarget] = useState<{ kind: PrescribedItemKind; rawDoc: any } | null>(null);
  const [cancellingId, setCancellingId] = useState<string | null>(null);

  const activeTenantId = useMemo(() => getActiveTenantId(currentUser), [currentUser]);
  const stayId = stay.hospitalisation_id || stay.id;

  // 1. Live inpatient_records listener
  useEffect(() => {
    if (!stayId) return;
    const unsub = onSnapshot(doc(db, 'inpatient_records', stayId), (snap) => {
      if (snap.exists()) {
        setLiveRecord({ id: snap.id, ...snap.data() });
      }
    });
    return () => unsub();
  }, [stayId]);

  // 2. Cross-module listeners scoped by patientId
  useEffect(() => {
    if (!stay.patientId) return;
    const pid = stay.patientId;

    const unsubNursing = onSnapshot(
      query(collection(db, 'nursing_acts'), where('patientId', '==', pid)),
      (snap) => {
        setNursingActs(
          snap.docs
            .map((d) => ({ id: d.id, ...d.data() }))
            .filter((x) => belongsToTenant(x, activeTenantId))
        );
      }
    );

    const unsubLab = onSnapshot(
      query(collection(db, 'lab_requests'), where('patientId', '==', pid)),
      (snap) => {
        setLabRequests(
          snap.docs
            .map((d) => ({ id: d.id, ...d.data() }))
            .filter((x) => belongsToTenant(x, activeTenantId))
        );
      }
    );

    const unsubPharma = onSnapshot(
      query(collection(db, 'pending_prescriptions'), where('patientId', '==', pid)),
      (snap) => {
        setPharmacyOrders(
          snap.docs
            .map((d) => ({ id: d.id, ...d.data() }))
            .filter((x) => belongsToTenant(x, activeTenantId))
        );
      }
    );

    const unsubPharmaSales = onSnapshot(
      query(collection(db, 'pharmacy_sales'), where('patientId', '==', pid)),
      (snap) => {
        setPharmacySales(
          snap.docs
            .map((d) => ({ id: d.id, ...d.data() }))
            .filter((x) => belongsToTenant(x, activeTenantId))
        );
      }
    );

    const unsubPayments = onSnapshot(
      query(collection(db, 'payment_requests'), where('patientId', '==', pid)),
      (snap) => {
        setPaymentRequests(
          snap.docs
            .map((d) => ({ id: d.id, ...d.data() }))
            .filter((x) => belongsToTenant(x, activeTenantId))
        );
      }
    );

    const unsubTriage = onSnapshot(
      query(collection(db, 'triage_records'), where('patientId', '==', pid)),
      (snap) => {
        setTriageRecords(
          snap.docs
            .map((d) => ({ id: d.id, ...d.data() }))
            .filter((x) => belongsToTenant(x, activeTenantId))
        );
      }
    );

    return () => {
      unsubNursing();
      unsubLab();
      unsubPharma();
      unsubPharmaSales();
      unsubPayments();
      unsubTriage();
    };
  }, [stay.patientId, activeTenantId]);

  // Strict Cycle Isolation: only items belonging to THIS hospitalisation_id / visite_id (or exact stay window for legacy records)
  const stayStartMs = useMemo(() => {
    const raw = liveRecord?.admissionDate || stay.admissionDate;
    const ms = toMs(raw);
    return ms > 0 ? ms - 3600 * 1000 : 0;
  }, [liveRecord?.admissionDate, stay.admissionDate]);

  const stayEndMs = useMemo(() => {
    const raw = liveRecord?.dischargeDate || stay.dischargeDate;
    const ms = toMs(raw);
    return ms > 0 ? ms + 3600 * 1000 : Number.MAX_SAFE_INTEGER;
  }, [liveRecord?.dischargeDate, stay.dischargeDate]);

  const belongsToCurrentStay = (item: any): boolean => {
    if (item.hospitalisation_id) {
      return item.hospitalisation_id === stayId;
    }
    if (item.admissionId) {
      return item.admissionId === stayId;
    }
    if (stay.visite_id && item.visite_id) {
      return item.visite_id === stay.visite_id;
    }
    const itemMs = toMs(item.createdAt || item.date || item.timestamp || item.scheduledAt);
    if (!itemMs || !stayStartMs) return false;
    return itemMs >= stayStartMs && itemMs <= stayEndMs;
  };

  const mergedStay = {
    ...stay,
    ...(liveRecord || {}),
  };

  // Build unified chronological feed (DESC)
  const timelineItems: TimelineFeedItem[] = useMemo(() => {
    const items: TimelineFeedItem[] = [];

    const getFinBadge = (rawItem: any): ResolvedPaymentBadge =>
      resolvePaymentBadgeStatus({
        item: rawItem,
        paymentRequests,
        patientIds: [stay.patientId],
        visiteId: stay.visite_id,
      });

    // Strict "Carried Out Only" Rule:
    // Exclude implied/routine vitals & triage records; only show explicitly prescribed & executed Soins (FAIT + heure_execution != null).
    (mergedStay.cares || []).forEach((c: any, idx: number) => {
      if (c.isAutoGenerated || c.isSystemTask || c.isImpliedRoutine) return;
      const isCareDone = c.status === 'Fait' || c.status === 'FAIT' || c.clinicalStatus === 'Fait' || c.statut === 'FAIT';
      const hasExecTime = Boolean(c.heure_execution || c.executionTime || c.completedAt || c.executedAt);
      if (!isCareDone || !hasExecTime) return;
      const ms = toMs(c.completedAt || c.executedAt || c.timestamp || c.createdAt || `${c.date || ''}T${c.time || '00:00'}`);
      const { dateStr, timeStr } = formatDateTimeParts(ms, c.date, c.time);
      items.push({
        id: `care-${c.id || idx}`,
        category: 'SOINS',
        title: `FAIT : ${c.title || c.type || 'Soin infirmier'} (Administré par ${c.performedBy || c.nurseName || 'Infirmier(ère)'})`,
        body: c.notes || c.observations || '',
        actor: c.performedBy || c.nurseName || 'Infirmier(ère)',
        timestampMs: ms,
        dateStr,
        timeStr: c.heure_execution || timeStr,
        clinicalBadge: {
          label: 'Statut : Fait',
          tone: 'emerald',
        },
        financialBadge:
          c.paymentStatus || c.billingStatus || c.paymentRequestId
            ? getFinBadge(c)
            : { code: 'EXONERE', label: 'EXONÉRÉ / SUIVI' },
      });
    });

    nursingActs.filter(belongsToCurrentStay).forEach((na: any) => {
      if (na.isAutoGenerated || na.isSystemTask || na.source === 'SYSTEM' || na.isImpliedRoutine) return;
      const isCancelled = na.isCancelled === true || String(na.status || '').toUpperCase().includes('ANNUL');
      const isDone = !isCancelled && (na.status === 'FAIT' || na.status === 'Fait' || na.clinicalStatus === 'Fait' || na.statut === 'FAIT');
      const hasExecTime = Boolean(na.heure_execution || na.executionTime || na.completedAt || na.executedAt);
      // Strict "Carried Out Only" Timeline: statut === 'FAIT' AND heure_execution IS NOT NULL
      if (!isDone || !hasExecTime) return;
      const isPrescribed = false;
      // Timestamp Priority: anchor executed acts strictly to Execution Time (heure_execution / completedAt / executedAt / date_validation)
      const ms = isDone
        ? toMs(na.completedAt || na.executedAt || na.date_validation || na.updatedAt || na.scheduledAt || na.createdAt)
        : toMs(na.scheduledAt || na.createdAt);
      const { dateStr, timeStr } = formatDateTimeParts(ms, na.scheduledDate, na.scheduledTime);
      const schedTime = na.scheduledTime || na.scheduledTimeSnapshot || '';
      const execTime = na.heure_execution || na.executionTime || timeStr;
      const earlyMotif = na.earlyExecutionReason || na.motifAnticipation || '';
      const actLabel = na.actName || na.actType || na.title || 'Soin prescrit';
      const nurseName = na.executedBy || na.completedBy || 'Infirmier(ère)';

      let subtitleText: string | undefined = na.timing || (schedTime ? `📅 Prévu pour : ${schedTime}` : undefined);
      if (isDone) {
        if (earlyMotif) {
          subtitleText = `Fait à ${execTime}${schedTime ? ` (Prévu à ${schedTime})` : ''} - Motif: ${earlyMotif}`;
        } else if (schedTime) {
          subtitleText = `Fait à ${execTime} (Prévu à ${schedTime})`;
        } else {
          subtitleText = `Fait à ${execTime}`;
        }
      }

      const bodyText = isDone
        ? (na.executionNotes && na.instructions && na.executionNotes !== na.instructions
            ? `Observation : ${na.executionNotes}\nConsigne : ${na.instructions}`
            : na.executionNotes || na.notes || na.instructions || '')
        : (na.instructions || na.notes || '');

      items.push({
        id: `na-${na.id}`,
        category: 'SOINS',
        title: isDone
          ? `FAIT : ${actLabel} (Administré par ${nurseName})`
          : isCancelled
          ? `Annulé : ${actLabel}`
          : `Prescrit : ${actLabel} (En attente d'exécution)`,
        subtitle: subtitleText,
        body: bodyText,
        actor: isDone
          ? nurseName
          : `Prescrit par ${na.prescribedBy || 'Médecin'}`,
        timestampMs: ms,
        dateStr,
        timeStr: isDone ? execTime : timeStr,
        clinicalBadge: {
          label: isCancelled ? 'Statut : Annulé' : isDone ? 'Statut : Fait' : isPrescribed ? 'Statut : Prescrit' : 'Statut : En attente de soin',
          tone: isCancelled ? 'rose' : isDone ? 'emerald' : isPrescribed ? 'slate' : 'amber',
        },
        financialBadge: getFinBadge(na),
        rawDocId: na.id,
        rawCollection: 'nursing_acts',
        rawKind: 'SOIN',
        rawDoc: na,
      });
    });

    // B. Laboratoire
    labRequests.filter(belongsToCurrentStay).forEach((lr: any) => {
      const ms = toMs(lr.date_validation || lr.validatedAt || lr.publishedAt || lr.updatedAt || lr.createdAt);
      const { dateStr, timeStr } = formatDateTimeParts(ms, lr.date);
      const examNames = (lr.exams || [])
        .map((e: any) => (typeof e === 'string' ? e : e.name))
        .filter(Boolean);
      const rawResults = lr.results || lr.validatedResults || lr.examResults || [];
      const resultsList: Array<{ name: string; value: string; unit?: string; ref?: string }> = [];
      if (Array.isArray(rawResults)) {
        rawResults.forEach((r: any) => {
          resultsList.push({
            name: r.parameter || r.name || r.examName || 'Paramètre',
            value: String(r.value ?? r.result ?? '-'),
            unit: r.unit || '',
            ref: r.reference || r.normalRange || '',
          });
        });
      } else if (rawResults && typeof rawResults === 'object') {
        Object.entries(rawResults).forEach(([k, v]: [string, any]) => {
          resultsList.push({
            name: k,
            value: typeof v === 'object' ? String(v?.value ?? v?.result ?? JSON.stringify(v)) : String(v),
            unit: typeof v === 'object' ? v?.unit || '' : '',
          });
        });
      }

      const st = String(lr.status || '').toLowerCase();
      const cs = String(lr.clinicalStatus || '').toLowerCase();
      const isCancelled = lr.isCancelled === true || st.includes('annul') || cs.includes('annul');
      const isDone = !isCancelled && (st.includes('termin') || st.includes('valid') || st.includes('publish') || cs.includes('termin') || cs.includes('publish') || resultsList.length > 0);
      const isInProgress = !isCancelled && !isDone && (st.includes('cours') || st.includes('prélèv') || st.includes('prelev') || cs.includes('cours'));

      items.push({
        id: `lab-${lr.id}`,
        category: 'LABO',
        title: `Laboratoire : ${examNames.join(', ') || 'Analyses biologiques'}`,
        actor: isDone
          ? lr.validatedBy || 'Laborantin'
          : `Demandé par ${lr.prescriberName || 'Médecin'}`,
        timestampMs: ms,
        dateStr,
        timeStr,
        clinicalBadge: {
          label: isCancelled
            ? 'Statut : Annulé'
            : isDone
            ? 'Statut : Terminé / Résultat Publié'
            : isInProgress
            ? "Statut : En cours d'analyse"
            : 'Statut : Prescrit',
          tone: isCancelled ? 'rose' : isDone ? 'emerald' : isInProgress ? 'blue' : 'slate',
        },
        financialBadge: getFinBadge(lr),
        rawDocId: lr.id,
        rawCollection: 'lab_requests',
        rawKind: 'LABO',
        rawDoc: lr,
        resultsList: resultsList.length > 0 ? resultsList : undefined,
      });
    });

    // C. Pharmacie (pending_prescriptions + deduplicated pharmacy_sales)
    const matchedOrderIds = new Set<string>();
    pharmacyOrders.filter(belongsToCurrentStay).forEach((po: any) => {
      matchedOrderIds.add(po.id);
      const ms = toMs(po.date_execution || po.administeredAt || po.date_validation || po.dispensedAt || po.updatedAt || po.createdAt);
      const { dateStr, timeStr } = formatDateTimeParts(ms);
      const meds = (po.items || po.medications || [])
        .map((m: any) => `${m.name || m.nom} (x${m.quantity || m.qty || 1}${m.dosage ? ` • ${m.dosage}` : ''})`)
        .filter(Boolean);
      const st = String(po.status || '').toUpperCase();
      const cs = String(po.clinicalStatus || '').toLowerCase();
      const isCancelled = po.isCancelled === true || st.includes('ANNUL') || cs.includes('annul');
      const isAdministered =
        !isCancelled &&
        (po.isAdministered === true || cs.includes('administr') || st === 'ADMINISTERED' || st === 'ADMINISTRÉ');
      const isDispensed =
        !isCancelled &&
        !isAdministered &&
        (po.isDelivered === true ||
          ['DISPENSED', 'DELIVERED', 'DÉLIVRÉ', 'SERVI'].includes(st) ||
          cs.includes('délivr') ||
          cs.includes('dispens'));
      const isAwaitingDisp = !isCancelled && !isAdministered && !isDispensed;

      const clinicalLabel = isCancelled
        ? 'Statut : Annulé'
        : isAdministered
        ? 'Statut : Administré'
        : isDispensed
        ? 'Statut : Délivré'
        : isAwaitingDisp
        ? 'Statut : En attente de délivrance'
        : 'Statut : Prescrit';
      const clinicalTone = isCancelled
        ? 'rose'
        : isAdministered
        ? 'emerald'
        : isDispensed
        ? 'blue'
        : isAwaitingDisp
        ? 'amber'
        : 'slate';

      items.push({
        id: `pharma-${po.id}`,
        category: 'PHARMA',
        title: `Pharmacie : ${meds.join(', ') || 'Ordonnance de service'}`,
        actor: isAdministered
          ? `Administré par ${po.administeredBy || 'Infirmier(ère)'}`
          : isDispensed
          ? `Délivré par ${po.dispensedBy || 'Pharmacien'}`
          : `Prescrit par ${po.prescriberName || po.doctorName || 'Médecin'}`,
        timestampMs: ms,
        dateStr,
        timeStr,
        clinicalBadge: { label: clinicalLabel, tone: clinicalTone },
        financialBadge: getFinBadge(po),
        rawDocId: po.id,
        rawCollection: 'pending_prescriptions',
        rawKind: 'PHARMA',
        rawDoc: po,
        canMarkAdministered: !readOnly && isDispensed && !isAdministered && !isCancelled,
      });
    });

    pharmacySales
      .filter(belongsToCurrentStay)
      .filter((ps: any) => !ps.prescriptionId || !matchedOrderIds.has(ps.prescriptionId))
      .forEach((ps: any) => {
        const ms = toMs(ps.administeredAt || ps.createdAt || ps.date);
        const { dateStr, timeStr } = formatDateTimeParts(ms);
        const meds = (ps.items || [])
          .map((m: any) => `${m.name || m.nom} (x${m.quantity || m.qty || 1})`)
          .filter(Boolean);
        const isAdministered =
          ps.isAdministered === true || String(ps.clinicalStatus || '').toLowerCase().includes('administr');
        items.push({
          id: `pharma-sale-${ps.id}`,
          category: 'PHARMA',
          title: `Pharmacie : ${meds.join(', ') || 'Délivrance pharmacie'}`,
          actor: isAdministered
            ? `Administré par ${ps.administeredBy || 'Infirmier(ère)'}`
            : `Délivré par ${ps.cashierName || ps.dispensedBy || 'Pharmacien'}`,
          timestampMs: ms,
          dateStr,
          timeStr,
          clinicalBadge: {
            label: isAdministered ? 'Statut : Administré' : 'Statut : Délivré',
            tone: isAdministered ? 'emerald' : 'blue',
          },
          financialBadge: getFinBadge({
            ...ps,
            paymentStatus: ps.paymentStatus || 'PAID',
            isPaid: ps.isPaid ?? true,
          }),
        });
      });

    // D. Visites Médicales / Doctor Notes (ONLY explicitly saved doctor notes)
    (mergedStay.observations || []).forEach((obs: any, idx: number) => {
      if (obs.isAutoGenerated || obs.isSystemTask) return;
      const noteText = String(obs.note || obs.content || obs.observation || '').trim();
      if (!noteText) return;
      const ms = toMs(obs.timestamp || obs.createdAt || `${obs.date || ''}T${obs.time || '00:00'}`);
      const { dateStr, timeStr } = formatDateTimeParts(ms, obs.date, obs.time);
      items.push({
        id: `obs-${obs.id || idx}`,
        category: 'VISITE',
        title: obs.title || 'Visite médicale & Observation',
        body: obs.note || obs.content || obs.observation || '',
        actor: obs.doctorName || obs.createdBy || mergedStay.doctorName || 'Médecin Traitant',
        timestampMs: ms,
        dateStr,
        timeStr,
        clinicalBadge: { label: 'Statut : Fait', tone: 'emerald' },
        financialBadge: { code: 'EXONERE', label: 'EXONÉRÉ / SUIVI' },
      });
    });

    return items.sort((a, b) => b.timestampMs - a.timestampMs);
  }, [mergedStay, nursingActs, labRequests, pharmacyOrders, pharmacySales, paymentRequests, triageRecords, stay.patientId, stay.visite_id, readOnly]);

  const counts = useMemo(
    () => ({
      SOINS: timelineItems.filter((i) => i.category === 'SOINS').length,
      LABO: timelineItems.filter((i) => i.category === 'LABO').length,
      PHARMA: timelineItems.filter((i) => i.category === 'PHARMA').length,
      VISITE: timelineItems.filter((i) => i.category === 'VISITE').length,
    }),
    [timelineItems]
  );

  const handleMarkAdministered = async (item: TimelineFeedItem) => {
    if (readOnly || !item.rawDocId || item.rawCollection !== 'pending_prescriptions') return;
    setMarkingId(item.id);
    try {
      await updateDoc(doc(db, 'pending_prescriptions', item.rawDocId), {
        clinicalStatus: 'Administré',
        isAdministered: true,
        administeredAt: new Date().toISOString(),
        administeredBy: currentUser?.name || 'Infirmier(ère)',
      });
    } catch (err) {
      console.error('Error marking medication as administered:', err);
    } finally {
      setMarkingId(null);
    }
  };

  const badgeColors: Record<string, string> = {
    emerald: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    amber: 'bg-amber-50 text-amber-700 border-amber-200',
    blue: 'bg-blue-50 text-blue-700 border-blue-200',
    rose: 'bg-rose-50 text-rose-700 border-rose-200',
    slate: 'bg-slate-100 text-slate-700 border-slate-300',
  };

  const renderFinancialBadge = (badge?: ResolvedPaymentBadge) => {
    if (!badge) return null;
    if (badge.code === 'EXONERE') {
      return (
        <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider border bg-blue-50 text-blue-700 border-blue-200">
          💰 Exonéré / Suivi
        </span>
      );
    } else if (badge.code === 'PAID') {
      return (
        <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider border bg-emerald-50 text-emerald-700 border-emerald-200">
          💰 Payé
        </span>
      );
    } else {
      return (
        <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider border bg-rose-50 text-rose-700 border-rose-200">
          💰 En attente Caisse
        </span>
      );
    }
  };

  const categoryIcon = (cat: TimelineFeedItem['category']) => {
    switch (cat) {
      case 'SOINS':
        return { Icon: Syringe, bg: 'bg-rose-100 text-rose-600 border-rose-200' };
      case 'LABO':
        return { Icon: Microscope, bg: 'bg-blue-100 text-blue-600 border-blue-200' };
      case 'PHARMA':
        return { Icon: Pill, bg: 'bg-emerald-100 text-emerald-600 border-emerald-200' };
      case 'VISITE':
        return { Icon: Stethoscope, bg: 'bg-purple-100 text-purple-600 border-purple-200' };
    }
  };

  const renderFeedList = (items: TimelineFeedItem[]) => {
    if (items.length === 0) {
      return (
        <div className="bg-white rounded-3xl border border-slate-200 p-12 text-center space-y-2">
          <Clock size={32} className="mx-auto text-slate-300" />
          <p className="font-black text-slate-700 text-sm">Aucun événement enregistré pour ce séjour</p>
          <p className="text-xs text-slate-400">
            Les constantes, soins infirmiers, résultats de laboratoire, dispensations pharmacie et visites médicales apparaissent ici en temps réel.
          </p>
        </div>
      );
    }

    return (
      <div className="space-y-3">
        {items.map((item) => {
          const { Icon, bg } = categoryIcon(item.category);
          return (
            <div
              key={item.id}
              className="bg-white rounded-2xl border border-slate-200/90 p-4 sm:p-5 shadow-2xs hover:shadow-md transition-all flex items-start gap-4"
            >
              <div className={`w-11 h-11 rounded-2xl border flex items-center justify-center shrink-0 ${bg}`}>
                <Icon size={20} />
              </div>

              <div className="flex-1 min-w-0 space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h4 className="font-black text-slate-900 text-sm">{item.title}</h4>
                    {item.clinicalBadge && (
                      <span
                        className={`px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider border ${
                          badgeColors[item.clinicalBadge.tone]
                        }`}
                      >
                        {item.clinicalBadge.label}
                      </span>
                    )}
                    {renderFinancialBadge(item.financialBadge)}
                  </div>
                  <span className="text-[11px] font-bold text-slate-400 flex items-center gap-1 shrink-0">
                    <Clock size={12} />
                    {item.dateStr} {item.timeStr ? `à ${item.timeStr}` : ''}
                  </span>
                </div>

                {item.subtitle && (
                  <p className="text-xs font-bold text-indigo-600">{item.subtitle}</p>
                )}

                {item.body && (
                  <p className="text-xs text-slate-700 leading-relaxed whitespace-pre-line bg-slate-50 p-3 rounded-xl border border-slate-100">
                    {item.body}
                  </p>
                )}

                {item.metaChips && item.metaChips.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {item.metaChips.map((chip, idx) => (
                      <span
                        key={idx}
                        className="px-2.5 py-1 rounded-lg bg-slate-100 text-slate-800 text-[11px] font-black"
                      >
                        {chip}
                      </span>
                    ))}
                  </div>
                )}

                {item.resultsList && item.resultsList.length > 0 && (
                  <div className="mt-2 p-3 rounded-xl bg-blue-50/60 border border-blue-200/70 space-y-1.5">
                    <span className="text-[10px] font-black uppercase tracking-wider text-blue-700 block">
                      Résultats publiés
                    </span>
                    <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2">
                      {item.resultsList.map((r, rIdx) => (
                        <div key={rIdx} className="bg-white px-3 py-2 rounded-lg border border-blue-100 text-xs">
                          <span className="text-slate-500 font-bold block text-[10px]">{r.name}</span>
                          <span className="font-black text-slate-900">
                            {r.value} {r.unit}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <div className="pt-1 flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-500">
                    <User size={12} />
                    <span>{item.actor}</span>
                  </div>
                  <div className="flex items-center gap-2 flex-wrap">
                    {!readOnly && item.rawDoc && item.rawKind && (() => {
                      const guard = evaluatePrescriptionGuardrails(item.rawDoc, item.rawKind, paymentRequests);
                      return (
                        <>
                          <button
                            type="button"
                            disabled={!guard.editable}
                            title={guard.editable ? 'Modifier la prescription' : guard.lockReason}
                            onClick={() => {
                              if (guard.editable && item.rawKind && item.rawDoc) {
                                setEditingTarget({ kind: item.rawKind, rawDoc: item.rawDoc });
                              }
                            }}
                            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-xl text-[11px] font-black border transition-colors ${
                              guard.editable
                                ? 'bg-blue-50 hover:bg-blue-100 text-blue-700 border-blue-200 cursor-pointer'
                                : 'bg-slate-100 text-slate-400 border-slate-200 cursor-not-allowed opacity-70'
                            }`}
                          >
                            <Edit3 size={11} />
                            <span>Modifier</span>
                          </button>
                          {!guard.isCancelled && !guard.isPaid && (
                            <button
                              type="button"
                              disabled={cancellingId === item.id}
                              onClick={async () => {
                                if (!window.confirm(`Supprimer « ${item.title} » ? Les consommables/médicaments liés seront retournés en stock et la facturation Pharmacie/Caisse sera annulée.`)) {
                                  return;
                                }
                                setCancellingId(item.id);
                                try {
                                  const res = await cancelPrescribedItemWithRefund({
                                    kind: item.rawKind!,
                                    docId: item.rawDoc.id,
                                    item: item.rawDoc,
                                    reason: 'Suppression en Hospitalisation',
                                    paymentRequests,
                                    user: currentUser,
                                  });
                                  window.dispatchEvent(
                                    new CustomEvent('app-notification', {
                                      detail: {
                                        message: `✓ Élément supprimé${res.restoredCount > 0 ? ` • ${res.restoredCount} article(s) retourné(s) en stock` : ''}${res.cancelledPrCount > 0 ? ' • Facture Caisse mise à jour' : ''}.`,
                                        type: 'success',
                                      },
                                    })
                                  );
                                } finally {
                                  setCancellingId(null);
                                }
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-[11px] font-black transition-colors cursor-pointer disabled:opacity-50"
                            >
                              <Trash2 size={11} />
                              <span>{cancellingId === item.id ? 'Suppression...' : 'Supprimer'}</span>
                            </button>
                          )}
                          {guard.canCancelForRefund && (
                            <button
                              type="button"
                              disabled={cancellingId === item.id}
                              onClick={async () => {
                                const reason = window.prompt(
                                  "Motif d'annulation (une alerte d'Avoir/Remboursement sera transmise à la Caisse et le stock lié sera retourné) :",
                                  'Erreur de prescription'
                                );
                                if (reason === null) return;
                                setCancellingId(item.id);
                                try {
                                  const res = await cancelPrescribedItemWithRefund({
                                    kind: item.rawKind!,
                                    docId: item.rawDoc.id,
                                    item: item.rawDoc,
                                    reason,
                                    paymentRequests,
                                    user: currentUser,
                                  });
                                  window.dispatchEvent(
                                    new CustomEvent('app-notification', {
                                      detail: {
                                        message: `Élément annulé et notification Avoir transmise à la Caisse${res.restoredCount > 0 ? ` (${res.restoredCount} article(s) retourné(s) en stock)` : ''}.`,
                                        type: 'info',
                                      },
                                    })
                                  );
                                } finally {
                                  setCancellingId(null);
                                }
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-[11px] font-black transition-colors cursor-pointer disabled:opacity-50"
                            >
                              <Ban size={11} />
                              <span>{cancellingId === item.id ? 'Annulation...' : 'Annuler (Avoir)'}</span>
                            </button>
                          )}
                        </>
                      );
                    })()}
                    {item.canMarkAdministered && !readOnly && (
                      <button
                        type="button"
                        disabled={markingId === item.id}
                        onClick={() => handleMarkAdministered(item)}
                        className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-black transition-colors disabled:opacity-50 cursor-pointer"
                      >
                        <CheckCircle2 size={12} />
                        {markingId === item.id ? 'Enregistrement...' : 'Marquer Administré'}
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    );
  };

  return (
    <div className="w-full space-y-3">
      {/* Compact Standalone Header (ONLY rendered when NOT embedded inside PatientBedWorkspace) */}
      {!hidePatientHeader && (
        <div className="bg-slate-900 text-white rounded-2xl px-4 py-2.5 shadow-sm border border-slate-700/60">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 min-w-0">
              <span className="px-2 py-0.5 rounded-md bg-blue-500/20 border border-blue-400/30 text-blue-200 text-[10px] font-black uppercase tracking-wider">
                Fiche de Suivi
              </span>
              {readOnly && (
                <span className="px-2 py-0.5 rounded-md bg-amber-500/20 border border-amber-400/40 text-amber-200 text-[10px] font-black uppercase tracking-wider flex items-center gap-1">
                  <Lock size={10} /> Archive
                </span>
              )}
              <span className="text-sm sm:text-base font-black tracking-tight">
                {mergedStay.patientName}
              </span>
              <span className="text-[11px] font-mono text-slate-400 font-bold">
                #{mergedStay.patientId}
              </span>
              <span className="text-[11px] text-slate-300 font-semibold flex items-center gap-1">
                <BedDouble size={12} className="text-blue-400" />
                {mergedStay.roomName || 'Chambre'} — {mergedStay.bedName || 'Lit'}
              </span>
              <span className="text-[11px] text-slate-300 font-semibold flex items-center gap-1">
                <Calendar size={12} className="text-emerald-400" />
                {mergedStay.admissionDate ? new Date(mergedStay.admissionDate).toLocaleDateString('fr-FR') : '-'}
                {mergedStay.dischargeDate && (
                  <> → {new Date(mergedStay.dischargeDate).toLocaleDateString('fr-FR')}</>
                )}
              </span>
              <span className="text-[11px] text-slate-300 font-semibold flex items-center gap-1">
                <Stethoscope size={12} className="text-purple-400" />
                {mergedStay.doctorName || 'Médecin traitant'}
              </span>
            </div>
            {onClose && (
              <button
                onClick={onClose}
                className="p-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-white cursor-pointer shrink-0"
                title="Fermer"
              >
                <X size={16} />
              </button>
            )}
          </div>
        </div>
      )}

      {/* Subordinate Child Toolbar (Light Segmented Control + Quick Actions — Distinct from Parent Underline Tabs) */}
      <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-50/90 px-3 py-1.5 rounded-xl border border-slate-200/80">
        <div className="flex items-center gap-0.5 bg-slate-200/70 p-0.5 rounded-lg w-fit">
          <button
            type="button"
            onClick={() => setViewMode('chronologique')}
            className={`px-2.5 py-1 rounded-md text-[10.5px] font-bold flex items-center gap-1.5 transition-all cursor-pointer ${
              viewMode === 'chronologique'
                ? 'bg-white text-slate-900 shadow-2xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Clock size={11} />
            Chronologique ({timelineItems.length})
          </button>
          <button
            type="button"
            onClick={() => setViewMode('categorie')}
            className={`px-2.5 py-1 rounded-md text-[10.5px] font-bold flex items-center gap-1.5 transition-all cursor-pointer ${
              viewMode === 'categorie'
                ? 'bg-white text-slate-900 shadow-2xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Layers size={11} />
            Par Catégorie
          </button>
        </div>

        {/* Inline Quick Clinical Actions (Compact Tinted Pills) */}
        {!readOnly && (
          <div className="flex flex-wrap items-center gap-1.5">
            {onAddVitalClick && (
              <button
                type="button"
                onClick={onAddVitalClick}
                className="px-2.5 py-1 rounded-lg bg-white hover:bg-slate-100 text-slate-700 border border-slate-200 text-[10.5px] font-bold flex items-center gap-1 cursor-pointer transition-all"
              >
                <HeartPulse size={11} /> + Constantes
              </button>
            )}
            {onAddCareClick && (
              <button
                type="button"
                onClick={onAddCareClick}
                className="px-2.5 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-[10.5px] font-bold flex items-center gap-1 cursor-pointer transition-all"
              >
                <Syringe size={11} /> + Soin
              </button>
            )}
            {onAddNoteClick && (
              <button
                type="button"
                onClick={onAddNoteClick}
                className="px-2.5 py-1 rounded-lg bg-purple-50 hover:bg-purple-100 text-purple-700 border border-purple-200 text-[10.5px] font-bold flex items-center gap-1 cursor-pointer transition-all"
              >
                <Plus size={11} /> + Note
              </button>
            )}
            {onPrescribeLabClick && (
              <button
                type="button"
                onClick={onPrescribeLabClick}
                className="px-2.5 py-1 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 text-[10.5px] font-bold flex items-center gap-1 cursor-pointer transition-all"
              >
                <Beaker size={11} /> + Labo
              </button>
            )}
            {onPrescribeMedClick && (
              <button
                type="button"
                onClick={onPrescribeMedClick}
                className="px-2.5 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 text-[10.5px] font-bold flex items-center gap-1 cursor-pointer transition-all"
              >
                <Pill size={11} /> + Pharmacie
              </button>
            )}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-1.5 text-[10.5px] font-bold">
          <span className="px-2 py-0.5 rounded-md bg-rose-50 text-rose-700 border border-rose-200">
            Soins ({counts.SOINS})
          </span>
          <span className="px-2 py-0.5 rounded-md bg-blue-50 text-blue-700 border border-blue-200">
            Labo ({counts.LABO})
          </span>
          <span className="px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-700 border border-emerald-200">
            Pharma ({counts.PHARMA})
          </span>
          <span className="px-2 py-0.5 rounded-md bg-purple-50 text-purple-700 border border-purple-200">
            Visites ({counts.VISITE})
          </span>
        </div>
      </div>

      {/* Main Workspace */}
      {viewMode === 'chronologique' ? (
        renderFeedList(timelineItems)
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap gap-2">
            {(
              [
                { id: 'SOINS', label: `Soins Infirmiers (${counts.SOINS})`, Icon: Syringe },
                { id: 'LABO', label: `Laboratoire (${counts.LABO})`, Icon: Microscope },
                { id: 'PHARMA', label: `Pharmacie (${counts.PHARMA})`, Icon: Pill },
                { id: 'VISITE', label: `Visites Médicales (${counts.VISITE})`, Icon: Stethoscope },
              ] as const
            ).map(({ id, label, Icon }) => (
              <button
                key={id}
                type="button"
                onClick={() => setActiveCategoryTab(id)}
                className={`px-4 py-2.5 rounded-xl text-xs font-black uppercase tracking-wider flex items-center gap-2 border transition-all cursor-pointer ${
                  activeCategoryTab === id
                    ? 'bg-blue-600 text-white border-blue-600 shadow-sm'
                    : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                }`}
              >
                <Icon size={14} />
                {label}
              </button>
            ))}
          </div>

          {renderFeedList(timelineItems.filter((i) => i.category === activeCategoryTab))}
        </div>
      )}

      <EditPrescribedItemModal
        target={editingTarget}
        onClose={() => setEditingTarget(null)}
        paymentRequests={paymentRequests}
        user={currentUser}
      />
    </div>
  );
};
