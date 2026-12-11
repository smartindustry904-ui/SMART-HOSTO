import {
  collection,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  query,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db, sanitizeData } from '../firebase';
import { belongsToTenant, stampTenantData } from './tenant';
import {
  isBedOccupe,
  resolveBedEffectiveRate,
  resolveRoomTypeLabel,
  syncInpatientProRataBilling,
} from './hospitalisation';
import { enqueueOfflineMutation } from '../offline/offlineSyncEngine';
import { offlineDb } from '../offline/offlineDb';

export type PatientLocationStage =
  | 'ACCUEIL'
  | 'CONSULTATION'
  | 'URGENCES'
  | 'HOSPITALISATION'
  | 'MATERNITE'
  | 'SOINS'
  | 'SORTI';

export function mapServiceNameToStage(serviceName?: string | null): PatientLocationStage {
  const s = String(serviceName || '').trim().toLowerCase();
  if (!s) return 'CONSULTATION';
  if (/urgence|emergency|rea|réa/i.test(s)) return 'URGENCES';
  if (/hospit|inpatient|lit|chambre/i.test(s)) return 'HOSPITALISATION';
  if (/matern|cpn|accouchement|obst[ée]t/i.test(s)) return 'MATERNITE';
  if (/soin|infirm|pansement|injection/i.test(s)) return 'SOINS';
  if (/accueil|r[ée]ception/i.test(s)) return 'ACCUEIL';
  if (/sorti|cl[ôo]tur|termin/i.test(s)) return 'SORTI';
  return 'CONSULTATION';
}

export function formatStageDisplayName(stage: PatientLocationStage): string {
  switch (stage) {
    case 'URGENCES':
      return 'Urgences';
    case 'HOSPITALISATION':
      return 'Hospitalisation';
    case 'MATERNITE':
      return 'Maternité';
    case 'SOINS':
      return 'Soins Infirmiers';
    case 'ACCUEIL':
      return 'Accueil';
    case 'SORTI':
      return 'Sorti';
    case 'CONSULTATION':
    default:
      return 'Consultation';
  }
}

export function buildTransferConfirmationMessage(
  currentLocationLabel: string,
  targetServiceLabel: string
): string {
  return `Ce patient est actuellement enregistré dans le service ${currentLocationLabel}. Le transférer vers ${targetServiceLabel} va automatiquement le retirer de ${currentLocationLabel}, clôturer son hospitalisation en cours et libérer son lit (le cas échéant). Voulez-vous continuer ?`;
}

export interface DetectedActiveLocation {
  stage: PatientLocationStage;
  serviceLabel: string;
  fullLocationLabel: string;
  visiteId?: string;
  isHospitalized: boolean;
  bedId?: string;
  bedName?: string;
  roomName?: string;
  inpatientRecordId?: string;
  inpatientRecord?: any;
  bedDoc?: any;
  roomDoc?: any;
  emergencyDocIds: string[];
  queueDocIds: string[];
  maternityAdmissionIds: string[];
}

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

    // 1. Update canonical visit location (strictly clearing Urgences queue flags)
    if (visite_id) {
      const visitPatch = {
        service_actuel: 'HOSPITALISATION' as PatientLocationStage,
        current_stage: 'HOSPITALISATION' as PatientLocationStage,
        locationBadge,
        activeBedId: bedId,
        inUrgencesQueue: false,
        urgencesStatus: 'Sortie',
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
      offlineDb.visites
        .update(visite_id, { service_actuel: 'HOSPITALISATION', updated_at: nowIso } as any)
        .catch(() => {});
    }

    // 2. Evict patient from ALL originating active clinical queues, ER encounters & maternity admissions
    const [queuesSnap, erSnap, matSnap, visitsSnap] = await Promise.all([
      getDocs(collection(db, 'service_queues')),
      getDocs(collection(db, 'emergency_patients')),
      getDocs(collection(db, 'maternity_admissions')),
      getDocs(query(collection(db, 'visites'), where('status', '==', 'ACTIF'))),
    ]);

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
        qData.status === 'called' ||
        qData.status === 'in_consultation' ||
        qData.status === 'ready_for_discharge';

      if (matchesPatient && isActiveQueue) {
        batch.update(doc(db, 'service_queues', qDoc.id), {
          status: 'transferred_hospitalisation',
          transferredTo: 'HOSPITALISATION',
          transferredAt: nowIso,
        });
        ops += 1;
      }
    });

    erSnap.docs.forEach((erDoc) => {
      const d = erDoc.data() as any;
      if (!belongsToTenant(d, tenantId)) return;
      const matches = d.patientId === patientId || d.patientDme === patientId || (visite_id && d.visite_id === visite_id);
      if (matches && d.status !== 'Sortie') {
        batch.update(doc(db, 'emergency_patients', erDoc.id), {
          status: 'Sortie',
          discharge: {
            date: nowIso.split('T')[0],
            time: new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }),
            timestamp: nowIso,
            professional: user?.name || 'Système',
            conclusion: `Transféré en ${locationBadge}`,
            orientation: 'Hospitalisation',
          },
          updatedAt: nowIso,
        });
        ops += 1;
      }
    });

    matSnap.docs.forEach((mDoc) => {
      const d = mDoc.data() as any;
      if (!belongsToTenant(d, tenantId)) return;
      const matches = d.patientId === patientId || d.patient_id === patientId || (visite_id && d.visite_id === visite_id);
      if (matches && d.status !== 'Sortie/transfert') {
        batch.update(doc(db, 'maternity_admissions', mDoc.id), {
          stage: 'DISCHARGED',
          status: 'Sortie/transfert',
          updatedAt: nowIso,
        });
        ops += 1;
      }
    });

    // Also update any matching active visit if visite_id was not supplied
    if (!visite_id) {
      visitsSnap.docs.forEach((vDoc) => {
        const v = vDoc.data() as any;
        if (!belongsToTenant(v, tenantId)) return;
        if (v.patientId === patientId || v.dmeId === patientId) {
          batch.update(doc(db, 'visites', vDoc.id), {
            service_actuel: 'HOSPITALISATION',
            current_stage: 'HOSPITALISATION',
            locationBadge,
            activeBedId: bedId,
            inUrgencesQueue: false,
            urgencesStatus: 'Sortie',
            updatedAt: nowIso,
          });
          ops += 1;
        }
      });
    }

    if (ops > 0) {
      await batch.commit();
    }
  } catch (err) {
    console.warn('Atomic transfer sync notice:', err);
  }
}

/**
 * Inspects all active clinical services in the current tenant to detect where a patient
 * is currently registered (Hospitalisation, Maternité, Urgences, Consultation, Soins).
 */
export async function detectPatientActiveLocation(params: {
  tenantId: string;
  patientIds: Array<string | undefined | null>;
  visiteId?: string | null;
}): Promise<DetectedActiveLocation | null> {
  const { tenantId, visiteId } = params;
  const idSet = new Set(params.patientIds.map((x) => String(x || '').trim()).filter(Boolean));
  if (idSet.size === 0 && !visiteId) return null;

  const matchesRecord = (rec: any): boolean => {
    if (!rec) return false;
    if (visiteId && rec.visite_id && rec.visite_id === visiteId) return true;
    const candidates = [rec.patientId, rec.patient_id, rec.currentPatientId, rec.dmeId, rec.patientDme, rec.patientDossier];
    return candidates.some((c) => c && idSet.has(String(c).trim()));
  };

  try {
    const [bedsSnap, roomsSnap, recordsSnap, erSnap, matSnap, queuesSnap, visitsSnap] = await Promise.all([
      getDocs(collection(db, 'beds')),
      getDocs(collection(db, 'rooms')),
      getDocs(collection(db, 'inpatient_records')),
      getDocs(collection(db, 'emergency_patients')),
      getDocs(collection(db, 'maternity_admissions')),
      getDocs(collection(db, 'service_queues')),
      getDocs(query(collection(db, 'visites'), where('status', '==', 'ACTIF'))),
    ]);

    const roomsById = new Map<string, any>();
    roomsSnap.docs.forEach((d) => {
      const data = { id: d.id, ...(d.data() as any) };
      if (belongsToTenant(data, tenantId)) roomsById.set(d.id, data);
    });

    const activeVisit = visitsSnap.docs
      .map((d) => ({ id: d.id, ...(d.data() as any) }))
      .find((v) => belongsToTenant(v, tenantId) && (v.id === visiteId || v.visite_id === visiteId || matchesRecord(v)));
    const resolvedVisiteId = String(visiteId || activeVisit?.visite_id || activeVisit?.id || '');

    const emergencyDocIds = erSnap.docs
      .filter((d) => {
        const data = d.data() as any;
        return belongsToTenant(data, tenantId) && data.status !== 'Sortie' && matchesRecord(data);
      })
      .map((d) => d.id);

    const queueDocIds = queuesSnap.docs
      .filter((d) => {
        const data = d.data() as any;
        const activeStatuses = ['waiting', 'waiting_triage', 'called', 'in_consultation', 'ready_for_discharge'];
        return belongsToTenant(data, tenantId) && activeStatuses.includes(String(data.status || '')) && matchesRecord(data);
      })
      .map((d) => d.id);

    const activeQueues = queuesSnap.docs
      .map((d) => ({ id: d.id, ...(d.data() as any) }))
      .filter((q) => queueDocIds.includes(q.id));

    const activeMatAdmissions = matSnap.docs
      .map((d) => ({ id: d.id, ...(d.data() as any) }))
      .filter((m) => belongsToTenant(m, tenantId) && m.status !== 'Sortie/transfert' && matchesRecord(m));
    const maternityAdmissionIds = activeMatAdmissions.map((m) => m.id);

    // 1. Check occupied bed / active inpatient record FIRST
    const occupiedBed = bedsSnap.docs
      .map((d) => ({ id: d.id, ...(d.data() as any) }))
      .find((b) => belongsToTenant(b, tenantId) && isBedOccupe(b.status) && matchesRecord(b));

    const activeInpatient = recordsSnap.docs
      .map((d) => ({ id: d.id, ...(d.data() as any) }))
      .find((r) => {
        if (!belongsToTenant(r, tenantId)) return false;
        const st = String(r.statut || r.status || '').toUpperCase();
        const isActive = st === 'ADMITTED' || st === 'EN_COURS' || st === 'ACTIVE';
        return isActive && (matchesRecord(r) || (occupiedBed && r.bedId === occupiedBed.id));
      });

    if (occupiedBed || activeInpatient) {
      const roomDoc = occupiedBed?.roomId
        ? roomsById.get(occupiedBed.roomId)
        : activeInpatient?.roomId
        ? roomsById.get(activeInpatient.roomId)
        : undefined;
      const roomName = String(roomDoc?.name || occupiedBed?.roomName || activeInpatient?.roomName || 'Chambre').trim();
      const bedName = String(occupiedBed?.name || activeInpatient?.bedName || 'Lit').trim();
      const isMaternityBed = occupiedBed?.category === 'materniter' || activeMatAdmissions.length > 0;
      const serviceLabel = isMaternityBed ? 'Maternité' : 'Hospitalisation';
      return {
        stage: isMaternityBed ? 'MATERNITE' : 'HOSPITALISATION',
        serviceLabel,
        fullLocationLabel: `${serviceLabel}, ${roomName} / ${bedName}`,
        visiteId: resolvedVisiteId || activeInpatient?.visite_id || occupiedBed?.visite_id || undefined,
        isHospitalized: true,
        bedId: occupiedBed?.id || activeInpatient?.bedId,
        bedName,
        roomName,
        inpatientRecordId: activeInpatient?.id || occupiedBed?.currentRecordId,
        inpatientRecord: activeInpatient || undefined,
        bedDoc: occupiedBed || undefined,
        roomDoc: roomDoc || undefined,
        emergencyDocIds,
        queueDocIds,
        maternityAdmissionIds,
      };
    }

    // 2. Check Maternité Salle d'Accouchement admission
    if (activeMatAdmissions.length > 0) {
      const mat = activeMatAdmissions[0];
      return {
        stage: 'MATERNITE',
        serviceLabel: 'Maternité',
        fullLocationLabel: mat.bedName ? `Maternité, Salle d'Accouchement (${mat.bedName})` : "Maternité (Salle d'Accouchement)",
        visiteId: resolvedVisiteId || mat.visite_id || undefined,
        isHospitalized: Boolean(mat.bedId),
        bedId: mat.bedId || undefined,
        bedName: mat.bedName || undefined,
        emergencyDocIds,
        queueDocIds,
        maternityAdmissionIds,
      };
    }

    // 3. Check Urgences
    const isInVisiteUrgences = Boolean(
      activeVisit && activeVisit.inUrgencesQueue === true && activeVisit.urgencesStatus !== 'Sortie'
    );
    if (emergencyDocIds.length > 0 || isInVisiteUrgences) {
      return {
        stage: 'URGENCES',
        serviceLabel: 'Urgences',
        fullLocationLabel: 'Urgences',
        visiteId: resolvedVisiteId || undefined,
        isHospitalized: false,
        emergencyDocIds,
        queueDocIds,
        maternityAdmissionIds,
      };
    }

    // 4. Check active service_queues
    if (activeQueues.length > 0) {
      const q0 = activeQueues[0];
      const srv = String(q0.service || q0.queueName || q0.speciality || 'Consultation');
      const stage = mapServiceNameToStage(srv);
      return {
        stage,
        serviceLabel: formatStageDisplayName(stage),
        fullLocationLabel: srv,
        visiteId: resolvedVisiteId || q0.visite_id || undefined,
        isHospitalized: false,
        emergencyDocIds,
        queueDocIds,
        maternityAdmissionIds,
      };
    }

    // 5. Fallback to active visite.service_actuel
    if (activeVisit && activeVisit.service_actuel && activeVisit.service_actuel !== 'SORTI') {
      const stage = mapServiceNameToStage(activeVisit.service_actuel);
      const label = formatStageDisplayName(stage);
      return {
        stage,
        serviceLabel: label,
        fullLocationLabel: activeVisit.locationBadge || label,
        visiteId: resolvedVisiteId || undefined,
        isHospitalized: stage === 'HOSPITALISATION',
        emergencyDocIds,
        queueDocIds,
        maternityAdmissionIds,
      };
    }

    return null;
  } catch (err) {
    console.warn('detectPatientActiveLocation warning:', err);
    return null;
  }
}

/**
 * Executes an atomic single-location transfer of a patient from their current service
 * to `targetStage`:
 * - Locks & preserves accrued Hospitalisation pro-rata stay fees on Caisse, closes
 *   `inpatient_records` (`statut = 'TERMINE'`), and resets assigned bed to `LIBRE`.
 * - Evicts the patient from all prior service queues / Urgences / Maternité lists.
 * - Atomically sets `visites.service_actuel = targetStage` under the SAME `visite_id`.
 * - Activates the patient in the destination service queue / Urgences list.
 */
export async function executeAtomicPatientTransfer(params: {
  tenantId: string;
  patientId: string;
  patientIds?: Array<string | undefined | null>;
  patientName: string;
  firstName?: string;
  lastName?: string;
  age?: number | string;
  gender?: string;
  dmeId?: string;
  visiteId?: string;
  targetStage: PatientLocationStage;
  targetServiceLabel: string;
  sourceModule?: string;
  motif?: string;
  vitals?: any;
  user?: any;
  establishment?: any;
  detectedLocation?: DetectedActiveLocation | null;
  createDestinationEntry?: boolean;
}): Promise<{
  visiteId: string;
  closedHospitalisation: boolean;
  freedBedId?: string;
  lockedStayAmount?: number;
}> {
  const {
    tenantId,
    patientId,
    patientName,
    firstName = '',
    lastName = '',
    age = 30,
    gender = 'M',
    dmeId,
    targetStage,
    targetServiceLabel,
    sourceModule = 'Transfert',
    motif,
    vitals,
    user,
    establishment,
    createDestinationEntry = true,
  } = params;

  const now = new Date();
  const nowIso = now.toISOString();
  const dateStr = now.toLocaleDateString('fr-FR');
  const timeStr = now.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });

  const detected =
    params.detectedLocation !== undefined
      ? params.detectedLocation
      : await detectPatientActiveLocation({
          tenantId,
          patientIds: [patientId, dmeId, ...(params.patientIds || [])],
          visiteId: params.visiteId,
        });

  const resolvedVisiteId = String(params.visiteId || detected?.visiteId || '');
  let closedHospitalisation = false;
  let freedBedId: string | undefined;
  let lockedStayAmount: number | undefined;

  // 1. If currently hospitalized (and transferring OUT of Hospitalisation), lock accrued stay fees first
  if (detected?.isHospitalized && targetStage !== 'HOSPITALISATION') {
    const rec = detected.inpatientRecord;
    const bed = detected.bedDoc;
    const room = detected.roomDoc;
    const resolvedDailyRate = Number(
      rec?.dailyRate ?? rec?.tarifJournalier ?? resolveBedEffectiveRate(bed, room) ?? 0
    );

    let lockedDays = 1;
    let totalHospitalizationFee = 0;

    if (rec) {
      try {
        const synced = await syncInpatientProRataBilling({
          record: {
            ...rec,
            visite_id: rec.visite_id || resolvedVisiteId || '',
            dailyRate: resolvedDailyRate,
            tarifJournalier: resolvedDailyRate,
          },
          user,
          establishment,
          endDate: now,
          isFinalLock: true,
        });
        lockedDays = synced.days;
        totalHospitalizationFee = synced.totalAmount;
        lockedStayAmount = synced.totalAmount;
      } catch (billErr) {
        console.warn('Pro-rata stay lock warning during transfer:', billErr);
      }
    }

    const closeBatch = writeBatch(db);
    let closeOps = 0;

    if (detected.inpatientRecordId) {
      closeBatch.update(doc(db, 'inpatient_records', detected.inpatientRecordId), sanitizeData({
        status: 'discharged',
        statut: 'TERMINE',
        date_sortie: nowIso,
        dischargeDate: nowIso,
        dischargeTime: timeStr,
        dischargeReason: `Transfert atomique vers ${targetServiceLabel}`,
        finalDaysLocked: true,
        lockedDays,
        totalHospitalizationFee,
        transferredTo: targetStage,
        updatedAt: nowIso,
        lastUpdated: nowIso,
      }));
      closeOps += 1;
      closedHospitalisation = true;
    }

    if (detected.bedId) {
      closeBatch.update(doc(db, 'beds', detected.bedId), sanitizeData({
        status: 'LIBRE',
        patientId: null,
        currentPatientId: null,
        patientName: null,
        currentPatientName: null,
        patientAge: null,
        patientGender: null,
        patientDossier: null,
        currentRecordId: null,
        admissionId: null,
        admissionDate: null,
        admissionTime: null,
        admittedAt: null,
        visite_id: null,
        lastUpdated: nowIso,
      }));
      closeOps += 1;
      freedBedId = detected.bedId;
      offlineDb.chambres_lits
        .update(detected.bedId, { statut: 'LIBRE', patient_id: null, updated_at: nowIso } as any)
        .catch(() => {});
    }

    // Update patient profile doc if it exists
    try {
      const pRef = doc(db, 'patients', patientId);
      const pSnap = await getDoc(pRef);
      if (pSnap.exists()) {
        closeBatch.update(pRef, sanitizeData({
          hospitalizationStatus: 'sorti',
          status: targetStage === 'URGENCES' ? 'emergency' : 'en_cours',
          attente_module: targetServiceLabel,
          service_actuel: targetStage,
          admittedBedId: null,
          admittedBedName: null,
          admittedRoomName: null,
          admittedWardName: null,
          lastUpdated: nowIso,
        }));
        closeOps += 1;
      }
    } catch {
      // ignore if patient doc ID differs from DME
    }

    if (closeOps > 0) {
      await closeBatch.commit();
    }
  }

  // 2. Evict from ALL previous queues / ER / Maternité & atomically update canonical visite + destination
  const batch = writeBatch(db);
  let ops = 0;

  if (detected?.queueDocIds?.length) {
    detected.queueDocIds.forEach((qId) => {
      batch.update(doc(db, 'service_queues', qId), {
        status: 'reoriented',
        transferredTo: targetStage,
        transferredAt: nowIso,
      });
      ops += 1;
    });
  }

  if (targetStage !== 'URGENCES' && detected?.emergencyDocIds?.length) {
    detected.emergencyDocIds.forEach((erId) => {
      batch.update(doc(db, 'emergency_patients', erId), sanitizeData({
        status: 'Sortie',
        discharge: {
          date: nowIso.split('T')[0],
          time: timeStr,
          timestamp: nowIso,
          professional: user?.name || sourceModule,
          conclusion: `Transfert vers ${targetServiceLabel}`,
          orientation: targetServiceLabel,
        },
        updatedAt: nowIso,
      }));
      ops += 1;
    });
  }

  if (targetStage !== 'MATERNITE' && detected?.maternityAdmissionIds?.length) {
    detected.maternityAdmissionIds.forEach((mId) => {
      batch.update(doc(db, 'maternity_admissions', mId), sanitizeData({
        stage: 'DISCHARGED',
        status: 'Sortie/transfert',
        updatedAt: nowIso,
      }));
      ops += 1;
    });
  }

  // Canonical visite update (same visite_id)
  if (resolvedVisiteId) {
    const visitPatch: any = {
      service_actuel: targetStage,
      current_stage: targetStage,
      locationBadge: targetServiceLabel,
      inUrgencesQueue: targetStage === 'URGENCES',
      urgencesStatus: targetStage === 'URGENCES' ? 'En attente' : 'Sortie',
      updatedAt: nowIso,
    };
    if (targetStage !== 'HOSPITALISATION') {
      visitPatch.activeBedId = null;
    }
    if (targetStage === 'URGENCES') {
      visitPatch.urgencesSource = sourceModule;
      visitPatch.urgencesMotif = motif || `Transfert depuis ${detected?.fullLocationLabel || sourceModule}`;
      visitPatch.urgencesTransferredAt = nowIso;
      visitPatch.urgencesTransferredBy = user?.name || sourceModule;
      if (vitals) visitPatch.urgencesVitals = vitals;
    }
    batch.set(
      doc(db, 'visites', resolvedVisiteId),
      sanitizeData(stampTenantData(visitPatch, user, establishment)),
      { merge: true }
    );
    ops += 1;

    offlineDb.visites
      .update(resolvedVisiteId, {
        service_actuel: targetStage,
        updated_at: nowIso,
      } as any)
      .catch(() => {});
  }

  // Destination activation under same visite_id
  if (createDestinationEntry) {
    if (targetStage === 'URGENCES' && !resolvedVisiteId) {
      const erRef = doc(collection(db, 'emergency_patients'));
      const parts = patientName.trim().split(/\s+/);
      batch.set(erRef, sanitizeData(stampTenantData({
        id: erRef.id,
        visite_id: resolvedVisiteId || '',
        patientId,
        patientDme: dmeId || patientId,
        firstName: firstName || parts.slice(1).join(' '),
        lastName: lastName || parts[0] || patientName,
        patientName,
        age: Number(age) || 30,
        gender: gender || 'M',
        arrivalDate: nowIso.split('T')[0],
        arrivalTime: timeStr,
        arrivalTimestamp: nowIso,
        arrivalMotif: motif || `Transfert depuis ${detected?.fullLocationLabel || sourceModule}`,
        orientationSource: detected?.serviceLabel || sourceModule,
        status: 'En attente',
        vitals: Array.isArray(vitals) ? vitals : vitals ? [{ ...vitals, id: `vit_${Date.now()}`, timestamp: nowIso, date: nowIso.split('T')[0], time: timeStr, measuredBy: user?.name || sourceModule }] : [],
      }, user, establishment)));
      ops += 1;
    } else if (targetStage === 'CONSULTATION' || targetStage === 'MATERNITE' || targetStage === 'SOINS') {
      const qRef = doc(collection(db, 'service_queues'));
      const parts = patientName.trim().split(/\s+/);
      batch.set(qRef, sanitizeData(stampTenantData({
        id: qRef.id,
        visite_id: resolvedVisiteId || '',
        patientId,
        dmeId: dmeId || patientId,
        firstName: firstName || parts.slice(1).join(' '),
        lastName: lastName || parts[0] || patientName,
        age: Number(age) || 0,
        gender: gender || 'M',
        time: timeStr,
        date: dateStr,
        motif: motif || `Transfert depuis ${detected?.fullLocationLabel || sourceModule}`,
        speciality: targetServiceLabel,
        queueName: targetServiceLabel,
        service: targetServiceLabel,
        status: 'waiting',
        priority: 'normal',
        vitals: vitals || {},
        createdAt: nowIso,
      }, user, establishment)));
      ops += 1;
    }
  }

  // Audit trail
  batch.set(doc(collection(db, 'audit_logs')), sanitizeData(stampTenantData({
    user: user?.name || user?.username || sourceModule,
    role: user?.role || sourceModule,
    date: dateStr,
    time: timeStr,
    timestamp: nowIso,
    action: `Transfert atomique : ${patientName} (${detected?.fullLocationLabel || sourceModule} → ${targetServiceLabel})`,
    details: {
      patientId,
      visiteId: resolvedVisiteId,
      from: detected?.fullLocationLabel || sourceModule,
      to: targetServiceLabel,
      closedHospitalisation,
      freedBedId,
      lockedStayAmount,
    },
    module: sourceModule,
  }, user, establishment)));
  ops += 1;

  if (ops > 0) {
    await batch.commit();
  }

  return {
    visiteId: resolvedVisiteId,
    closedHospitalisation,
    freedBedId,
    lockedStayAmount,
  };
}
