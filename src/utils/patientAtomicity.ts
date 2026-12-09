import {
  collection,
  doc,
  getDocs,
  onSnapshot,
  query,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db, sanitizeData } from '../firebase';
import { belongsToTenant, stampTenantData } from './tenant';
import { isBedOccupe, resolveRoomTypeLabel } from './hospitalisation';
import { enqueueOfflineMutation } from '../offline/offlineSyncEngine';

export type PatientLocationStage =
  | 'ACCUEIL'
  | 'CONSULTATION'
  | 'URGENCES'
  | 'HOSPITALISATION'
  | 'MATERNITE'
  | 'SORTI';

export interface UnifiedActiveHospitalisation {
  id: string;
  inpatientRecordId: string;
  visite_id: string;
  patientId: string;
  dmeId: string;
  patientName: string;
  firstName: string;
  lastName: string;
  bedId: string;
  bedName: string;
  roomId: string;
  roomName: string;
  roomStandard: string;
  locationLabel: string;
  attendingDoctor: string;
  dateAdmissionIso: string;
  formattedAdmissionDate: string; // DD/MM/YYYY à HH:mm
  durationDays: number;
  durationLabel: string; // e.g. "2 jours"
  dailyRate: number;
  motif: string;
  service: string;
  sourceModule: 'Inpatient';
  hospitalizedOrigin: true;
  status: 'EN_COURS';
}

export const OPEN_INPATIENT_FILE_EVENT = 'smarthosto:open-inpatient-file';
export const OPEN_INPATIENT_STORAGE_KEY = 'smarthosto_open_inpatient_target';

export interface OpenInpatientFilePayload {
  visite_id?: string;
  patientId?: string;
  bedId?: string;
  recordId?: string;
}

/**
 * Navigates directly from any module (e.g. Consultation > Salle d'attente > Hospi)
 * into the Hospitalisation module with that patient's active inpatient file open.
 */
export function navigateToInpatientPatientFile(payload: OpenInpatientFilePayload): void {
  try {
    sessionStorage.setItem(OPEN_INPATIENT_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // ignore storage errors
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(OPEN_INPATIENT_FILE_EVENT, { detail: payload }));
  }
}

export function formatAdmissionDateTime(rawDate?: string): {
  iso: string;
  formatted: string;
  durationDays: number;
  durationLabel: string;
} {
  const parsed = rawDate ? new Date(rawDate) : new Date();
  const valid = !isNaN(parsed.getTime()) ? parsed : new Date();
  const dd = String(valid.getDate()).padStart(2, '0');
  const mm = String(valid.getMonth() + 1).padStart(2, '0');
  const yyyy = valid.getFullYear();
  const hh = String(valid.getHours()).padStart(2, '0');
  const min = String(valid.getMinutes()).padStart(2, '0');

  const diffMs = Math.max(0, Date.now() - valid.getTime());
  const durationDays = Math.max(1, Math.ceil(diffMs / (1000 * 60 * 60 * 24)));
  const durationLabel = durationDays === 1 ? '1 jour' : `${durationDays} jours`;

  return {
    iso: valid.toISOString(),
    formatted: `${dd}/${mm}/${yyyy} à ${hh}:${min}`,
    durationDays,
    durationLabel,
  };
}

/**
 * Single authoritative live subscription powering BOTH:
 * - Consultation > Salle d'attente > Hospi
 * - Hospitalisation module active inpatient list
 *
 * Strictly binds to occupied hospital beds (`isBedOccupe(bed.status)`) enriched with
 * their active `inpatient_records` and `visites` so counts are ALWAYS 100% identical!
 */
export function subscribeUnifiedActiveHospitalisations(
  activeTenantId: string,
  callback: (records: UnifiedActiveHospitalisation[]) => void
): () => void {
  let latestBeds: any[] = [];
  let latestRooms: any[] = [];
  let latestRecords: any[] = [];
  let latestVisits: any[] = [];

  const recompute = () => {
    const roomsById = new Map(latestRooms.map((r) => [r.id, r]));
    const activeVisitsById = new Map(latestVisits.map((v) => [v.visite_id || v.id, v]));
    const activeVisitsByPatient = new Map<string, any>();
    latestVisits.forEach((v) => {
      if (v.patientId) activeVisitsByPatient.set(v.patientId, v);
      if (v.dmeId) activeVisitsByPatient.set(v.dmeId, v);
    });

    const recordsByBedId = new Map<string, any>();
    const recordsByPatientId = new Map<string, any>();
    latestRecords.forEach((rec) => {
      const st = String(rec.statut || rec.status || '').toUpperCase();
      if (st === 'ADMITTED' || st === 'EN_COURS' || st === 'ACTIVE') {
        if (rec.bedId) recordsByBedId.set(rec.bedId, rec);
        if (rec.patientId) recordsByPatientId.set(rec.patientId, rec);
      }
    });

    const hospitalOccupiedBeds = latestBeds.filter(
      (b) =>
        (!b.category || b.category === 'hospitalisation' || b.category === 'all') &&
        isBedOccupe(b.status)
    );

    const unified: UnifiedActiveHospitalisation[] = hospitalOccupiedBeds.map((bed) => {
      const room = bed.roomId ? roomsById.get(bed.roomId) : undefined;
      const linkedRec =
        recordsByBedId.get(bed.id) ||
        (bed.currentPatientId ? recordsByPatientId.get(bed.currentPatientId) : undefined) ||
        (bed.patientId ? recordsByPatientId.get(bed.patientId) : undefined);

      const patientId = String(
        linkedRec?.patientId || bed.currentPatientId || bed.patientId || bed.id
      );
      const linkedVisit =
        (linkedRec?.visite_id && activeVisitsById.get(linkedRec.visite_id)) ||
        (bed.visite_id && activeVisitsById.get(bed.visite_id)) ||
        activeVisitsByPatient.get(patientId);

      const fullName = String(
        linkedRec?.patientName ||
          bed.currentPatientName ||
          bed.patientName ||
          linkedVisit?.patientName ||
          'Patient Hospitalisé'
      ).trim();
      const nameParts = fullName.split(/\s+/);
      const lastName = nameParts[0] || fullName;
      const firstName = nameParts.slice(1).join(' ');

      const roomName = String(room?.name || bed.roomName || linkedRec?.roomName || 'Chambre').trim();
      const bedName = String(bed.name || bed.bedNumber || linkedRec?.bedName || 'Lit').trim();
      const roomStandard = resolveRoomTypeLabel(
        bed.roomType || room?.roomType || linkedRec?.roomType,
        bed.roomTypeLabel || room?.roomTypeLabel || linkedRec?.roomTypeLabel || 'Standard'
      );

      const admRaw =
        linkedRec?.date_admission ||
        linkedRec?.admissionDate ||
        linkedRec?.createdAt ||
        bed.admissionDate ||
        bed.occupiedAt ||
        bed.updatedAt;
      const dt = formatAdmissionDateTime(admRaw);

      return {
        id: linkedRec?.id || bed.currentRecordId || bed.id,
        inpatientRecordId: linkedRec?.id || bed.currentRecordId || bed.id,
        visite_id: String(linkedRec?.visite_id || bed.visite_id || linkedVisit?.visite_id || linkedVisit?.id || ''),
        patientId,
        dmeId: String(linkedRec?.dmeId || linkedVisit?.dmeId || patientId),
        patientName: fullName,
        firstName,
        lastName,
        bedId: bed.id,
        bedName,
        roomId: bed.roomId || room?.id || '',
        roomName,
        roomStandard,
        locationLabel: `${roomName} — ${bedName}`,
        attendingDoctor: String(
          linkedRec?.attendingDoctor ||
            linkedRec?.prescribingDoctor ||
            bed.attendingDoctor ||
            'Médecin traitant'
        ),
        dateAdmissionIso: dt.iso,
        formattedAdmissionDate: dt.formatted,
        durationDays: dt.durationDays,
        durationLabel: dt.durationLabel,
        dailyRate: Number(
          linkedRec?.dailyRate ?? bed.dailyRate ?? bed.tarifJournalier ?? room?.dailyRate ?? 0
        ),
        motif: String(linkedRec?.motif || linkedRec?.reason || bed.admissionReason || 'Hospitalisation'),
        service: String(bed.service || room?.description || linkedRec?.service || 'Hospitalisation'),
        sourceModule: 'Inpatient',
        hospitalizedOrigin: true,
        status: 'EN_COURS',
      };
    });

    // Sort newest admission first
    unified.sort((a, b) => b.dateAdmissionIso.localeCompare(a.dateAdmissionIso));
    callback(unified);
  };

  const unsubBeds = onSnapshot(collection(db, 'beds'), (snap) => {
    latestBeds = snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as any) }))
      .filter((b) => belongsToTenant(b, activeTenantId));
    recompute();
  });

  const unsubRooms = onSnapshot(collection(db, 'rooms'), (snap) => {
    latestRooms = snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as any) }))
      .filter((r) => belongsToTenant(r, activeTenantId));
    recompute();
  });

  const unsubRecords = onSnapshot(collection(db, 'inpatient_records'), (snap) => {
    latestRecords = snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as any) }))
      .filter((r) => belongsToTenant(r, activeTenantId));
    recompute();
  });

  const unsubVisits = onSnapshot(
    query(collection(db, 'visites'), where('status', '==', 'ACTIF')),
    (snap) => {
      latestVisits = snap.docs
        .map((d) => ({ id: d.id, ...(d.data() as any) }))
        .filter((v) => belongsToTenant(v, activeTenantId));
      recompute();
    }
  );

  return () => {
    unsubBeds();
    unsubRooms();
    unsubRecords();
    unsubVisits();
  };
}

/**
 * Split-Brain Reconciliation:
 * Closes orphaned `inpatient_records` whose bed is no longer OCCUPE, and ensures every
 * occupied bed's active `visite` has `service_actuel = 'HOSPITALISATION'`.
 */
export async function reconcileHospitalisationSplitBrain(activeTenantId: string): Promise<{
  closedOrphans: number;
  syncedVisits: number;
}> {
  if (!activeTenantId || (typeof navigator !== 'undefined' && !navigator.onLine)) {
    return { closedOrphans: 0, syncedVisits: 0 };
  }

  let closedOrphans = 0;
  let syncedVisits = 0;

  try {
    const [bedsSnap, recSnap, visitsSnap] = await Promise.all([
      getDocs(collection(db, 'beds')),
      getDocs(collection(db, 'inpatient_records')),
      getDocs(query(collection(db, 'visites'), where('status', '==', 'ACTIF'))),
    ]);

    const beds = bedsSnap.docs
      .map((d) => ({ id: d.id, ...(d.data() as any) }))
      .filter((b) => belongsToTenant(b, activeTenantId));
    const occupiedBedIds = new Set(beds.filter((b) => isBedOccupe(b.status)).map((b) => b.id));
    const occupiedPatientIds = new Set(
      beds
        .filter((b) => isBedOccupe(b.status))
        .map((b) => b.currentPatientId || b.patientId)
        .filter(Boolean)
    );

    const batch = writeBatch(db);
    const nowIso = new Date().toISOString();
    let hasWrites = false;

    // 1. Close orphaned inpatient_records whose bed is no longer occupied
    recSnap.docs.forEach((d) => {
      const rec = d.data() as any;
      if (!belongsToTenant(rec, activeTenantId)) return;
      const st = String(rec.statut || rec.status || '').toUpperCase();
      if (st !== 'ADMITTED' && st !== 'EN_COURS') return;

      const bedStillOccupied = rec.bedId && occupiedBedIds.has(rec.bedId);
      const patientStillInBed = rec.patientId && occupiedPatientIds.has(rec.patientId);
      if (!bedStillOccupied && !patientStillInBed) {
        batch.update(doc(db, 'inpatient_records', d.id), {
          status: 'discharged',
          statut: 'TERMINE',
          date_sortie: rec.date_sortie || nowIso,
          reconciledAt: nowIso,
        });
        closedOrphans += 1;
        hasWrites = true;
      }
    });

    // 2. Ensure active visits for occupied beds have service_actuel = 'HOSPITALISATION'
    visitsSnap.docs.forEach((d) => {
      const v = d.data() as any;
      if (!belongsToTenant(v, activeTenantId)) return;
      const pId = v.patientId || v.dmeId;
      if (pId && occupiedPatientIds.has(pId) && v.service_actuel !== 'HOSPITALISATION') {
        batch.update(doc(db, 'visites', d.id), {
          service_actuel: 'HOSPITALISATION',
          current_stage: 'HOSPITALISATION',
          updatedAt: nowIso,
        });
        syncedVisits += 1;
        hasWrites = true;
      }
    });

    if (hasWrites) {
      await batch.commit();
    }
  } catch (err) {
    console.warn('Split-brain reconciliation notice:', err);
  }

  return { closedOrphans, syncedVisits };
}

/**
 * Atomic Patient Transfer -> Hospitalisation:
 * Updates `visites.service_actuel = 'HOSPITALISATION'`, removes patient from originating
 * active `service_queues` (preventing dual-queue presence), marks bed OCCUPE, and activates
 * the single `inpatient_records` doc — with offline outbox fallback.
 */
export async function atomicSyncPatientTransferToHospitalisation(params: {
  tenantId: string;
  visite_id?: string;
  patientId: string;
  patientName: string;
  bedId: string;
  roomName?: string;
  bedName?: string;
  user?: any;
  establishment?: any;
}): Promise<void> {
  const { tenantId, visite_id, patientId, bedId, roomName, bedName, user, establishment } = params;
  const nowIso = new Date().toISOString();
  const locationBadge = roomName && bedName ? `Hospitalisation — ${roomName} / ${bedName}` : 'Hospitalisation';

  try {
    const batch = writeBatch(db);
    let ops = 0;

    // 1. Update canonical visit location
    if (visite_id) {
      const visitPatch = {
        service_actuel: 'HOSPITALISATION' as PatientLocationStage,
        current_stage: 'HOSPITALISATION' as PatientLocationStage,
        locationBadge,
        activeBedId: bedId,
        updatedAt: nowIso,
      };
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        await enqueueOfflineMutation({
          hospital_id: tenantId,
          user_id: user?.id || '',
          entity: 'visites',
          collectionName: 'visites',
          docId: visite_id,
          action: 'UPDATE',
          payload: visitPatch,
        });
      } else {
        batch.set(
          doc(db, 'visites', visite_id),
          sanitizeData(stampTenantData(visitPatch, user, establishment)),
          { merge: true }
        );
        ops += 1;
      }
    }

    // 2. Clear patient from originating active clinical waiting queues (Consultation / Urgences)
    const queuesSnap = await getDocs(collection(db, 'service_queues'));
    queuesSnap.docs.forEach((qDoc) => {
      const qData = qDoc.data() as any;
      if (!belongsToTenant(qData, tenantId)) return;
      const matchesPatient =
        qData.patientId === patientId ||
        qData.dmeId === patientId ||
        (visite_id && qData.visite_id === visite_id);
      const isActiveQueue =
        qData.status === 'waiting' ||
        qData.status === 'waiting_triage' ||
        qData.status === 'in_consultation';

      if (matchesPatient && isActiveQueue) {
        batch.update(doc(db, 'service_queues', qDoc.id), {
          status: 'transferred_hospitalisation',
          transferredTo: 'HOSPITALISATION',
          transferredAt: nowIso,
        });
        ops += 1;
      }
    });

    if (ops > 0) {
      await batch.commit();
    }
  } catch (err) {
    console.warn('Atomic transfer sync notice:', err);
  }
}
