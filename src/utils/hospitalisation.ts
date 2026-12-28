import { BedStatus, RoomType } from '../../types';
import { doc, getDoc, setDoc, writeBatch } from 'firebase/firestore';
import { db, sanitizeData } from '../firebase';
import { stampTenantData } from './tenant';

/**
 * Normalizes any bed status string to the strict binary states: 'LIBRE' | 'OCCUPÉ'.
 */
export function normalizeBedStatus(status?: string): 'LIBRE' | 'OCCUPÉ' {
  const s = String(status || '').trim().toUpperCase();
  if (s === 'OCCUPÉ' || s === 'OCCUPE' || s === 'OCCUPIED') return 'OCCUPÉ';
  return 'LIBRE';
}

export function isBedLibre(status?: BedStatus | string): boolean {
  return normalizeBedStatus(status) === 'LIBRE';
}

export function isBedOccupe(status?: BedStatus | string): boolean {
  return normalizeBedStatus(status) === 'OCCUPÉ';
}

export function isBedEnNettoyage(status?: BedStatus | string): boolean {
  const s = String(status || '').trim().toUpperCase();
  return s === 'EN_NETTOYAGE' || s === 'NETTOYAGE' || s === 'CLEANING' || s === 'EN NETTOYAGE';
}

export interface ActiveInpatientLocation {
  bedId: string;
  bedName: string;
  roomName: string;
  locationLabel: string;
  inpatientId?: string;
}

/**
 * Checks in-memory beds / rooms / inpatient_records to see if a patient is
 * currently occupying a bed (status === 'OCCUPÉ').
 */
export function findActiveInpatientLocationFromLists(params: {
  patientIds: string[];
  beds: any[];
  rooms?: any[];
  inpatientRecords?: any[];
}): ActiveInpatientLocation | null {
  const cleanIds = Array.from(new Set((params.patientIds || []).filter(Boolean)));
  if (cleanIds.length === 0) return null;

  const occupiedBed = (params.beds || []).find((b) => {
    if (!isBedOccupe(b.status)) return false;
    return (
      (b.patientId && cleanIds.includes(b.patientId)) ||
      (b.patientDme && cleanIds.includes(b.patientDme))
    );
  });

  if (occupiedBed) {
    const roomObj = (params.rooms || []).find((r) => r.id === occupiedBed.roomId);
    const roomName = occupiedBed.roomName || roomObj?.name || 'Chambre';
    const bedName = occupiedBed.name || occupiedBed.bedNumber || 'Lit';
    return {
      bedId: occupiedBed.id,
      bedName,
      roomName,
      locationLabel: `${roomName} - ${bedName}`,
      inpatientId: occupiedBed.currentInpatientId || occupiedBed.inpatientId,
    };
  }

  const activeInp = (params.inpatientRecords || []).find((r) => {
    if (r.status !== 'admitted') return false;
    return (
      (r.patientId && cleanIds.includes(r.patientId)) ||
      (r.patientDme && cleanIds.includes(r.patientDme))
    );
  });

  if (activeInp) {
    const roomName = activeInp.roomName || 'Chambre';
    const bedName = activeInp.bedName || activeInp.bedNumber || 'Lit';
    return {
      bedId: activeInp.bedId || '',
      bedName,
      roomName,
      locationLabel: `${roomName} - ${bedName}`,
      inpatientId: activeInp.id,
    };
  }

  return null;
}

export type CareFrequencyCode =
  | 'UNE_FOIS'
  | 'Q6H'
  | 'Q8H'
  | 'Q12H'
  | 'MATIN_MIDI_SOIR'
  | 'MATIN_SOIR'
  | 'QUOTIDIEN';

export interface CareFrequencyOption {
  code: CareFrequencyCode;
  label: string;
  times: string[]; // HH:MM slots per 24h cycle
  description: string;
}

export const CARE_FREQUENCY_OPTIONS: CareFrequencyOption[] = [
  { code: 'UNE_FOIS', label: 'Une fois (Immédiat)', times: [], description: 'Acte unique planifié immédiatement' },
  { code: 'Q6H', label: 'Toutes les 6 heures (4x/j)', times: ['08:00', '14:00', '20:00', '02:00'], description: '08:00, 14:00, 20:00, 02:00' },
  { code: 'Q8H', label: 'Toutes les 8 heures (3x/j)', times: ['08:00', '16:00', '00:00'], description: '08:00, 16:00, 00:00' },
  { code: 'Q12H', label: 'Toutes les 12 heures (2x/j)', times: ['08:00', '20:00'], description: '08:00, 20:00' },
  { code: 'MATIN_MIDI_SOIR', label: 'Matin / Midi / Soir (3x/j)', times: ['08:00', '13:00', '19:00'], description: '08:00, 13:00, 19:00' },
  { code: 'MATIN_SOIR', label: 'Matin & Soir (2x/j)', times: ['08:00', '20:00'], description: '08:00, 20:00' },
  { code: 'QUOTIDIEN', label: '1 fois / jour', times: ['08:00'], description: '08:00 chaque jour' }
];

export interface ScheduledCareSlot {
  scheduledDate: string; // YYYY-MM-DD
  scheduledTime: string; // HH:MM
  scheduledAt: string;   // ISO string for chronological sorting
  dayNumber: number;
  slotIndex: number;
}

/**
 * Generates chronological, time-stamped nursing task slots starting from NOW() (or a chosen future time).
 * Subsequent doses are strictly calculated as t0 + interval (never in the past).
 */
export function generateCareScheduleTasks(
  frequency: CareFrequencyCode,
  durationDays: number = 1,
  baseDate: Date = new Date()
): ScheduledCareSlot[] {
  const safeDays = Math.max(1, Math.min(30, Math.floor(Number(durationDays) || 1)));
  const slots: ScheduledCareSlot[] = [];

  // Base time t0 MUST never be in the past
  const nowMs = Date.now();
  const requestedMs = baseDate instanceof Date && !isNaN(baseDate.getTime()) ? baseDate.getTime() : nowMs;
  const t0Ms = Math.max(nowMs, requestedMs);

  const formatLocalSlot = (ms: number, dayNumber: number, slotIndex: number): ScheduledCareSlot => {
    const dt = new Date(ms);
    const y = dt.getFullYear();
    const m = String(dt.getMonth() + 1).padStart(2, '0');
    const d = String(dt.getDate()).padStart(2, '0');
    const hh = String(dt.getHours()).padStart(2, '0');
    const mm = String(dt.getMinutes()).padStart(2, '0');
    return {
      scheduledDate: `${y}-${m}-${d}`,
      scheduledTime: `${hh}:${mm}`,
      scheduledAt: dt.toISOString(),
      dayNumber,
      slotIndex,
    };
  };

  if (frequency === 'UNE_FOIS') {
    slots.push(formatLocalSlot(t0Ms, 1, 0));
    return slots;
  }

  const opt = CARE_FREQUENCY_OPTIONS.find(o => o.code === frequency) || CARE_FREQUENCY_OPTIONS[1];
  const dosesPerDay = Math.max(1, opt.times.length || 1);
  const intervalHours = 24 / dosesPerDay;
  const intervalMs = intervalHours * 60 * 60 * 1000;
  const totalSlots = dosesPerDay * safeDays;

  for (let i = 0; i < totalSlots; i++) {
    const slotMs = t0Ms + i * intervalMs;
    const dayNumber = Math.floor(i / dosesPerDay) + 1;
    slots.push(formatLocalSlot(slotMs, dayNumber, i));
  }

  return slots;
}

/**
 * Returns the prescribed interval in milliseconds for a multi-stage care frequency.
 * Returns 0 for one-off tasks ('UNE_FOIS').
 */
export function getFrequencyIntervalMs(frequency?: CareFrequencyCode | string): number {
  if (!frequency || frequency === 'UNE_FOIS') return 0;
  const opt = CARE_FREQUENCY_OPTIONS.find(o => o.code === frequency);
  const dosesPerDay = opt ? Math.max(1, opt.times.length || 1) : 0;
  if (dosesPerDay <= 0) return 0;
  return (24 / dosesPerDay) * 60 * 60 * 1000;
}

/**
 * Cascading Late-Execution Schedule Recalculation:
 * When a nurse executes a stage of a multi-stage Soin AFTER its scheduled time (heure_execution > heure_prevue),
 * recalculates `heure_prevue` (`scheduledDate`, `scheduledTime`, `scheduledAt`) for all remaining pending sibling stages
 * of that same prescription anchored from `actualExecutionDate`:
 *   next_heure_prevue = heure_execution_reelle + (k * intervalle_prescrit)
 * Flags each recalculated task with `horaire_recalcule = true` and preserves `originalScheduledTime`.
 */
export async function recalculateLateCareSchedule(params: {
  executedAct: any;
  allActs: any[];
  actualExecutionDate?: Date;
}): Promise<number> {
  const { executedAct, allActs, actualExecutionDate = new Date() } = params;
  const groupId = executedAct?.prescriptionGroupId;
  if (!groupId) return 0;

  const intervalMs = getFrequencyIntervalMs(executedAct?.frequency);
  if (intervalMs <= 0) return 0;

  // Determine originally scheduled timestamp for the executed act
  let scheduledMs: number | null = null;
  if (executedAct.scheduledAt) {
    const parsed = new Date(executedAct.scheduledAt).getTime();
    if (!isNaN(parsed)) scheduledMs = parsed;
  } else if (executedAct.scheduledDate && executedAct.scheduledTime) {
    const parsed = new Date(`${executedAct.scheduledDate}T${executedAct.scheduledTime}:00`).getTime();
    if (!isNaN(parsed)) scheduledMs = parsed;
  }
  if (scheduledMs === null) return 0;

  const actualMs = actualExecutionDate.getTime();
  // Trigger recalculation only when execution is genuinely late (> 1 minute past scheduled time)
  if (actualMs <= scheduledMs + 60_000) return 0;

  const pendingSiblings = (allActs || [])
    .filter((a: any) => {
      if (!a || a.id === executedAct.id) return false;
      if (a.prescriptionGroupId !== groupId) return false;
      const st = String(a.status || '').toUpperCase();
      return st !== 'FAIT' && st !== 'REALISE' && st !== 'RÉALISÉ' && st !== 'ANNULE' && st !== 'CANCELLED';
    })
    .sort((a: any, b: any) => {
      const aMs = a.scheduledAt ? new Date(a.scheduledAt).getTime() : 0;
      const bMs = b.scheduledAt ? new Date(b.scheduledAt).getTime() : 0;
      return aMs - bMs;
    });

  if (pendingSiblings.length === 0) return 0;

  const batch = writeBatch(db);
  const nowIso = new Date().toISOString();

  pendingSiblings.forEach((sib: any, idx: number) => {
    const nextMs = actualMs + (idx + 1) * intervalMs;
    const dt = new Date(nextMs);
    const y = dt.getFullYear();
    const m = String(dt.getMonth() + 1).padStart(2, '0');
    const d = String(dt.getDate()).padStart(2, '0');
    const hh = String(dt.getHours()).padStart(2, '0');
    const mm = String(dt.getMinutes()).padStart(2, '0');

    const prevTime = sib.originalScheduledTime || sib.scheduledTime || '';
    const prevAt = sib.originalScheduledAt || sib.scheduledAt || '';

    batch.set(
      doc(db, 'nursing_acts', sib.id),
      sanitizeData({
        scheduledDate: `${y}-${m}-${d}`,
        scheduledTime: `${hh}:${mm}`,
        scheduledAt: dt.toISOString(),
        horaire_recalcule: true,
        originalScheduledTime: prevTime,
        originalScheduledAt: prevAt,
        recalculatedAt: nowIso,
        recalculatedReason: 'retard précédent',
        updatedAt: nowIso,
      }),
      { merge: true }
    );
  });

  await batch.commit();
  return pendingSiblings.length;
}

// ============================================================================
// ROOM STANDARDS, PRICING TIERS & AUTOMATED PRO-RATA DAILY INPATIENT BILLING
// ============================================================================

export interface RoomTypeOption {
  code: RoomType;
  label: string;
  shortLabel: string;
  defaultCapacity: number;
  suggestedDailyRate: number;
}

export const ROOM_TYPE_OPTIONS: RoomTypeOption[] = [
  {
    code: 'INDIVIDUELLE_VIP',
    label: 'Individuelle / VIP (1 personne)',
    shortLabel: 'Individuelle / VIP',
    defaultCapacity: 1,
    suggestedDailyRate: 25000,
  },
  {
    code: 'SEMI_PRIVEE',
    label: 'Semi-Privée (2 personnes)',
    shortLabel: 'Semi-Privée',
    defaultCapacity: 2,
    suggestedDailyRate: 15000,
  },
  {
    code: 'SALLE_COMMUNE',
    label: 'Salle Commune (Multi-lits)',
    shortLabel: 'Salle Commune',
    defaultCapacity: 4,
    suggestedDailyRate: 8000,
  },
];

export const ROOM_EQUIPMENT_OPTIONS: string[] = [
  'Climatisation',
  'Salle de bain privée',
  'Oxygène mural',
  'Télévision',
  'Wi-Fi',
  'Lit médicalisé électrique',
  'Réfrigérateur',
];

export function resolveRoomTypeLabel(roomType?: RoomType | string, fallback?: string): string {
  const found = ROOM_TYPE_OPTIONS.find(o => o.code === roomType);
  if (found) return found.shortLabel;
  return fallback || 'Standard';
}

export function resolveBedEffectiveRate(bed: any, room?: any): number {
  const candidates = [
    bed?.dailyRate,
    bed?.tarifJournalier,
    room?.dailyRate,
    room?.tarifJournalier,
  ];
  for (const c of candidates) {
    const num = Number(c);
    if (!isNaN(num) && num > 0) return num;
  }
  return 15000;
}

export function formatBedPricingOptionLabel(bed: any, room?: any, ward?: any): string {
  const rName = room?.name || bed?.roomName || 'Chambre';
  const wPrefix = (ward?.name || bed?.wardName) ? `${ward?.name || bed?.wardName} • ` : '';
  const typeLabel = resolveRoomTypeLabel(room?.roomType || bed?.roomType, room?.roomTypeLabel || bed?.roomTypeLabel);
  const equips: string[] = Array.isArray(room?.equipements) && room.equipements.length > 0
    ? room.equipements
    : (Array.isArray(bed?.equipements) ? bed.equipements : []);
  const equipStr = equips.length > 0 ? ` (${equips.slice(0, 3).join(', ')})` : '';
  const rate = resolveBedEffectiveRate(bed, room);
  return `${wPrefix}${rName} - ${bed?.name || 'Lit'} | ${typeLabel}${equipStr} | Tarif : ${rate.toLocaleString('fr-FR')} CFA / jour`;
}

/**
 * Computes billable hospitalization days:
 * Nombre de jours = max(1, Date de sortie (ou Date du jour) - Date d'admission)
 * Uses calendar-day difference (at least 1 billable day upon admission).
 */
export function calculateInpatientStayDays(
  admissionDate?: string | Date,
  endDate: string | Date = new Date()
): number {
  if (!admissionDate) return 1;
  const adm = admissionDate instanceof Date ? admissionDate : new Date(admissionDate);
  const end = endDate instanceof Date ? endDate : new Date(endDate);
  if (isNaN(adm.getTime()) || isNaN(end.getTime())) return 1;

  // Normalize to local midnight so each calendar day elapsed increments cleanly
  const admMid = new Date(adm.getFullYear(), adm.getMonth(), adm.getDate()).getTime();
  const endMid = new Date(end.getFullYear(), end.getMonth(), end.getDate()).getTime();
  const diffDays = Math.floor((endMid - admMid) / (24 * 60 * 60 * 1000));
  // Day of admission counts as Day 1; each subsequent calendar day adds +1
  return Math.max(1, diffDays + 1);
}

export interface ProRataSyncResult {
  invoiceId: string;
  days: number;
  dailyRate: number;
  totalAmount: number;
  amountPaid: number;
  remainingAmount: number;
  updated: boolean;
}

/**
 * Deterministic Pro-Rata Daily Inpatient Billing Sync:
 * Creates or updates a single canonical invoice (`HOSP-STAY-${record.id}`) in `payment_requests`
 * with line item: `Frais d'hospitalisation (X jours x [Tarif Journalier])`.
 * Safe to call repeatedly — only writes to Firestore when day count, total, or lock state changes.
 */
export async function syncInpatientProRataBilling(params: {
  record: any;
  user?: any;
  establishment?: any;
  endDate?: Date | string;
  isFinalLock?: boolean;
  existingPaymentRequest?: any;
}): Promise<ProRataSyncResult | null> {
  const { record, user, establishment, endDate = new Date(), isFinalLock = false, existingPaymentRequest } = params;
  if (!record?.id || !record?.patientId) return null;

  const dailyRate = Math.max(0, Number(record.dailyRate ?? record.tarifJournalier ?? 0));
  if (dailyRate <= 0) return null;

  const invoiceId = `HOSP-STAY-${record.id}`;
  const prRef = doc(db, 'payment_requests', invoiceId);

  let currentDoc = existingPaymentRequest;
  if (!currentDoc) {
    try {
      const snap = await getDoc(prRef);
      if (snap.exists()) {
        currentDoc = { id: snap.id, ...snap.data() };
      }
    } catch {
      // ignore read failure and proceed
    }
  }

  // Never overwrite a stay that was explicitly billed/locked as Observation
  if (record.stayBillingType === 'OBSERVATION' || currentDoc?.stayBillingType === 'OBSERVATION') {
    const obsTotal = Math.max(0, Number(currentDoc?.totalAmount ?? 0));
    const obsPaid = Math.max(0, Number(currentDoc?.amountPaid || 0));
    return {
      invoiceId,
      days: Number(currentDoc?.stayDays || 1),
      dailyRate,
      totalAmount: obsTotal,
      amountPaid: obsPaid,
      remainingAmount: Math.max(0, obsTotal - obsPaid),
      updated: false,
    };
  }

  const admRef = record.admittedAt || record.admissionDate || record.createdAt;
  const days = record.finalDaysLocked && record.lockedDays
    ? Math.max(1, Number(record.lockedDays))
    : calculateInpatientStayDays(admRef, endDate);

  const totalAmount = days * dailyRate;

  const amountPaid = Math.max(0, Number(currentDoc?.amountPaid || 0));
  const remainingAmount = Math.max(0, totalAmount - amountPaid);
  const nextStatus = remainingAmount <= 0 ? 'PAID' : amountPaid > 0 ? 'PARTIAL' : 'PENDING';
  const roomMeta = [record.roomName, record.bedName].filter(Boolean).join(' - ');
  const lineLabel = `Frais d'hospitalisation (${days} jour${days > 1 ? 's' : ''} x ${dailyRate.toLocaleString('fr-FR')} CFA)${roomMeta ? ` — ${roomMeta}` : ''}`;

  const needsWrite =
    !currentDoc ||
    Number(currentDoc.totalAmount || 0) !== totalAmount ||
    Number(currentDoc.stayDays || 0) !== days ||
    (isFinalLock && !currentDoc.finalDaysLocked);

  if (needsWrite) {
    const nowIso = new Date().toISOString();
    const payload = stampTenantData({
      id: invoiceId,
      inpatientRecordId: record.id,
      visite_id: record.visite_id || currentDoc?.visite_id || '',
      patientId: record.patientId,
      patientName: record.patientName || currentDoc?.patientName || 'Patient Hospitalisé',
      requestingService: 'Hospitalisation',
      sourceModule: 'Hospitalisation',
      type: 'HOSPITALISATION',
      items: [
        {
          id: `hosp-stay-line-${record.id}`,
          name: lineLabel,
          quantity: days,
          unitPrice: dailyRate,
          totalPrice: totalAmount,
          status: remainingAmount <= 0 ? 'PAID' : 'PENDING',
        },
      ],
      stayDays: days,
      dailyRate,
      tarifJournalier: dailyRate,
      totalAmount,
      amountPaid,
      remainingAmount,
      status: nextStatus,
      finalDaysLocked: isFinalLock || Boolean(currentDoc?.finalDaysLocked),
      lockedDays: isFinalLock ? days : (currentDoc?.lockedDays || undefined),
      createdAt: currentDoc?.createdAt || record.admittedAt || nowIso,
      createdBy: currentDoc?.createdBy || record.doctorName || user?.name || 'Système Hospitalisation',
      updatedAt: nowIso,
    }, user, establishment);

    await setDoc(prRef, sanitizeData(payload), { merge: true });
  }

  return {
    invoiceId,
    days,
    dailyRate,
    totalAmount,
    amountPaid,
    remainingAmount,
    updated: needsWrite,
  };
}
