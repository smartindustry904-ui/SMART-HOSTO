import { useEffect, useMemo, useState } from 'react';
import { collection, doc, onSnapshot, setDoc, updateDoc } from 'firebase/firestore';
import { db, sanitizeData } from '../firebase';
import { offlineDb } from '../offline/offlineDb';
import { enqueueOfflineMutation, refreshPendingOutboxCount } from '../offline/offlineSyncEngine';
import { belongsToTenant, stampTenantData } from './tenant';
import type { PrintableReceiptData } from '../../components/common/PrintReceiptModal';

export type TicketPharmacieStatutPaiement = 'PAYE_PHARMACIE' | 'EN_ATTENTE_CAISSE';
export type TicketPharmacieStatutImpression = 'A_IMPRIMER' | 'IMPRIME';
export type TicketPharmacieSourceType = 'VENTE_DIRECTE' | 'ORDONNANCE';

export interface TicketPharmacieItem {
  id: string;
  name: string;
  formattedLineLabel?: string;
  quantity: number;
  unitPrice: number;
  grossTotal: number;
  partnerRate?: number;
  partnerAdvantage?: number;
  netTotal: number;
  selectedUnitLabel?: string;
  quantiteUniteBase?: number;
  totalBaseUnits?: number;
  baseUnitLabel?: string;
}

export interface TicketPharmacie {
  id: string; // e.g. PH-123456
  hospital_id: string;
  paymentRequestId?: string;
  sourceType: TicketPharmacieSourceType;
  patientId?: string;
  patientName: string;
  patientPhone?: string;
  doctorName?: string;
  items: TicketPharmacieItem[];
  grossTotal: number;
  partnerName?: string;
  partnerMode?: string;
  partnerRate?: number;
  partnerAdvantage?: number;
  totalAmount: number;
  amountPaid: number;
  changeGiven?: number;
  paymentMethod?: string;
  statut_paiement: TicketPharmacieStatutPaiement;
  statut_impression: TicketPharmacieStatutImpression;
  print_count: number;
  printed_at?: string;
  printed_by_caisse_user_id?: string;
  printed_by_caisse_user_name?: string;
  pharmacist_id: string;
  pharmacist_name: string;
  createdAt: string;
  updatedAt: string;
}

export const PHARMACIE_TICKET_READY_EVENT = 'pharmacie:ticket_ready';
export const PHARMACIE_TICKET_UPDATED_EVENT = 'pharmacie:ticket_updated';

export function generatePharmacyTicketId(): string {
  const suffix = String(Date.now()).slice(-6);
  const rand = Math.floor(10 + Math.random() * 89);
  return `PH-${suffix}${rand}`;
}

export async function dispatchPharmacyTicket(
  ticketInput: Omit<TicketPharmacie, 'statut_impression' | 'print_count' | 'updatedAt'>,
  user: any,
  establishment: any
): Promise<TicketPharmacie> {
  const now = new Date().toISOString();
  const baseTicket: TicketPharmacie = {
    ...ticketInput,
    statut_impression: 'A_IMPRIMER',
    print_count: 0,
    updatedAt: now,
  };
  const stamped = sanitizeData(stampTenantData(baseTicket, user, establishment)) as TicketPharmacie;
  const tenantId = stamped.hospital_id;

  // 1. Immediate local IndexedDB persistence
  await offlineDb.tickets_pharmacie
    .put({
      pk: `${tenantId}::${stamped.id}`,
      id: stamped.id,
      hospital_id: tenantId,
      source_collection: 'tickets_pharmacie',
      updated_at: now,
      data: stamped,
    })
    .catch(() => {});

  // 2. Emit real-time event for Caisse listener in current window
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(PHARMACIE_TICKET_READY_EVENT, { detail: stamped }));
  }

  // 3. Background Firestore sync with offline_outbox fallback
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    await enqueueOfflineMutation({
      hospital_id: tenantId,
      user_id: user?.id || 'pharmacist',
      entity: 'tickets_pharmacie',
      collectionName: 'tickets_pharmacie',
      docId: stamped.id,
      action: 'SET',
      payload: stamped,
    }).catch(() => {});
    refreshPendingOutboxCount().catch(() => {});
  } else {
    setDoc(doc(db, 'tickets_pharmacie', stamped.id), stamped, { merge: true }).catch(async () => {
      await enqueueOfflineMutation({
        hospital_id: tenantId,
        user_id: user?.id || 'pharmacist',
        entity: 'tickets_pharmacie',
        collectionName: 'tickets_pharmacie',
        docId: stamped.id,
        action: 'SET',
        payload: stamped,
      }).catch(() => {});
      refreshPendingOutboxCount().catch(() => {});
    });
  }

  return stamped;
}

export async function markPharmacyTicketPrinted(
  ticket: TicketPharmacie,
  caisseUser: any,
  tenantId: string
): Promise<TicketPharmacie> {
  const now = new Date().toISOString();
  const caisseUserId = String(caisseUser?.id || caisseUser?.username || 'caisse');
  const caisseUserName = String(caisseUser?.name || caisseUser?.username || 'Agent de Caisse');
  const patch = {
    statut_impression: 'IMPRIME' as const,
    print_count: Number(ticket.print_count || 0) + 1,
    printed_at: now,
    printed_by_caisse_user_id: caisseUserId,
    printed_by_caisse_user_name: caisseUserName,
    updatedAt: now,
  };
  const updated: TicketPharmacie = { ...ticket, ...patch };

  await offlineDb.tickets_pharmacie
    .put({
      pk: `${tenantId}::${ticket.id}`,
      id: ticket.id,
      hospital_id: tenantId,
      source_collection: 'tickets_pharmacie',
      updated_at: now,
      data: updated,
    })
    .catch(() => {});

  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(PHARMACIE_TICKET_UPDATED_EVENT, { detail: updated }));
  }

  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    await enqueueOfflineMutation({
      hospital_id: tenantId,
      user_id: caisseUserId,
      entity: 'tickets_pharmacie',
      collectionName: 'tickets_pharmacie',
      docId: ticket.id,
      action: 'UPDATE',
      payload: patch,
    }).catch(() => {});
    refreshPendingOutboxCount().catch(() => {});
  } else {
    updateDoc(doc(db, 'tickets_pharmacie', ticket.id), sanitizeData(patch)).catch(async () => {
      await enqueueOfflineMutation({
        hospital_id: tenantId,
        user_id: caisseUserId,
        entity: 'tickets_pharmacie',
        collectionName: 'tickets_pharmacie',
        docId: ticket.id,
        action: 'UPDATE',
        payload: patch,
      }).catch(() => {});
      refreshPendingOutboxCount().catch(() => {});
    });
  }

  return updated;
}

export async function resendPharmacyTicketToPrintQueue(
  ticket: TicketPharmacie,
  pharmacistUser: any,
  tenantId: string
): Promise<TicketPharmacie> {
  const now = new Date().toISOString();
  const patch = {
    statut_impression: 'A_IMPRIMER' as const,
    updatedAt: now,
  };
  const updated: TicketPharmacie = { ...ticket, ...patch };

  await offlineDb.tickets_pharmacie
    .put({
      pk: `${tenantId}::${ticket.id}`,
      id: ticket.id,
      hospital_id: tenantId,
      source_collection: 'tickets_pharmacie',
      updated_at: now,
      data: updated,
    })
    .catch(() => {});

  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(PHARMACIE_TICKET_READY_EVENT, { detail: updated }));
  }

  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    await enqueueOfflineMutation({
      hospital_id: tenantId,
      user_id: String(pharmacistUser?.id || 'pharmacist'),
      entity: 'tickets_pharmacie',
      collectionName: 'tickets_pharmacie',
      docId: ticket.id,
      action: 'UPDATE',
      payload: patch,
    }).catch(() => {});
    refreshPendingOutboxCount().catch(() => {});
  } else {
    updateDoc(doc(db, 'tickets_pharmacie', ticket.id), sanitizeData(patch)).catch(async () => {
      await enqueueOfflineMutation({
        hospital_id: tenantId,
        user_id: String(pharmacistUser?.id || 'pharmacist'),
        entity: 'tickets_pharmacie',
        collectionName: 'tickets_pharmacie',
        docId: ticket.id,
        action: 'UPDATE',
        payload: patch,
      }).catch(() => {});
      refreshPendingOutboxCount().catch(() => {});
    });
  }

  return updated;
}

export function useTicketsPharmacie(tenantId: string) {
  const [tickets, setTickets] = useState<TicketPharmacie[]>([]);

  useEffect(() => {
    if (!tenantId) return;
    let cancelled = false;

    // 1. Hydrate immediately from local IndexedDB
    offlineDb.tickets_pharmacie
      .where('hospital_id')
      .equals(tenantId)
      .toArray()
      .then((rows) => {
        if (cancelled || !rows.length) return;
        const parsed = rows.map((r) => r.data as TicketPharmacie);
        parsed.sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());
        setTickets(parsed);
      })
      .catch(() => {});

    // 2. Real-time Firestore listener
    const unsub = onSnapshot(
      collection(db, 'tickets_pharmacie'),
      (snap) => {
        const remote = snap.docs
          .map((d) => ({ ...(d.data() as TicketPharmacie), id: (d.data() as any).id || d.id }))
          .filter((t) => belongsToTenant(t, tenantId));

        remote.sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());
        setTickets(remote);

        // Mirror into IndexedDB
        const now = new Date().toISOString();
        offlineDb.tickets_pharmacie
          .bulkPut(
            remote.map((t) => ({
              pk: `${tenantId}::${t.id}`,
              id: t.id,
              hospital_id: tenantId,
              source_collection: 'tickets_pharmacie',
              updated_at: t.updatedAt || now,
              data: t,
            }))
          )
          .catch(() => {});
      },
      () => {}
    );

    // 3. Instant local event bus updates
    const handleLocalUpsert = (e: Event) => {
      const detail = (e as CustomEvent<TicketPharmacie>).detail;
      if (!detail || !belongsToTenant(detail, tenantId)) return;
      setTickets((prev) => {
        const idx = prev.findIndex((t) => t.id === detail.id);
        const next = idx >= 0 ? prev.map((t, i) => (i === idx ? detail : t)) : [detail, ...prev];
        return [...next].sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());
      });
    };

    window.addEventListener(PHARMACIE_TICKET_READY_EVENT, handleLocalUpsert);
    window.addEventListener(PHARMACIE_TICKET_UPDATED_EVENT, handleLocalUpsert);

    return () => {
      cancelled = true;
      unsub();
      window.removeEventListener(PHARMACIE_TICKET_READY_EVENT, handleLocalUpsert);
      window.removeEventListener(PHARMACIE_TICKET_UPDATED_EVENT, handleLocalUpsert);
    };
  }, [tenantId]);

  const unprintedCount = useMemo(
    () => tickets.filter((t) => t.statut_impression === 'A_IMPRIMER').length,
    [tickets]
  );

  return { tickets, unprintedCount };
}

export function buildPrintableReceiptFromPharmacyTicket(
  ticket: TicketPharmacie,
  caisseOperatorName: string
): PrintableReceiptData {
  const created = ticket.createdAt ? new Date(ticket.createdAt) : new Date();
  const validCreated = isNaN(created.getTime()) ? new Date() : created;
  const printNow = new Date();
  const printedAtStr = `${printNow.toLocaleDateString('fr-FR')} à ${printNow.toLocaleTimeString('fr-FR', {
    hour: '2-digit',
    minute: '2-digit',
  })}`;

  const discountLabel =
    (ticket.partnerAdvantage || 0) > 0
      ? `${ticket.partnerMode === 'PRISE_EN_CHARGE' ? 'Prise en charge' : 'Avantage Partenaire'} ${
          ticket.partnerName || ''
        }${ticket.partnerRate ? ` (-${ticket.partnerRate}%)` : ''}`.trim()
      : undefined;

  return {
    id: ticket.id,
    date: validCreated.toLocaleDateString('fr-FR'),
    time: validCreated.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }),
    type: 'TICKET_PHARMACIE_CAISSE',
    title: 'TICKET PHARMACIE — DÉLIVRANCE',
    pharmacySourceTag:
      ticket.sourceType === 'VENTE_DIRECTE' ? 'PHARMACIE — VENTE DIRECTE' : 'PHARMACIE — ORDONNANCE',
    pharmacyPaymentStatusText:
      ticket.statut_paiement === 'PAYE_PHARMACIE'
        ? 'STATUT : RÉGLÉ À LA PHARMACIE'
        : 'STATUT : ENCAISSÉ À LA CAISSE',
    pharmacistName: ticket.pharmacist_name || 'Pharmacien(ne)',
    printedByCaisseName: caisseOperatorName || ticket.printed_by_caisse_user_name || 'Agent de Caisse',
    printedAtText: printedAtStr,
    patientName: ticket.patientName || 'Client Comptant (Pharmacie)',
    patientId: ticket.patientId && ticket.patientId !== 'PATIENT-COMPTANT' ? ticket.patientId : undefined,
    dmeId: ticket.patientId && ticket.patientId !== 'PATIENT-COMPTANT' ? ticket.patientId : undefined,
    patientPhone: ticket.patientPhone,
    operatorName: ticket.pharmacist_name || 'Pharmacien(ne)',
    operatorRole: 'Pharmacien(e)',
    staffRoleLabel: 'Préparé / Délivré par (Pharmacie)',
    department: 'Pharmacie / Officine',
    doctorName: ticket.doctorName,
    paymentMethod: ticket.paymentMethod || 'Espèces',
    items: (ticket.items || []).map((it, idx) => {
      const unitLbl = it.selectedUnitLabel || '';
      const baseUnits = Number(it.totalBaseUnits || 0);
      const baseLbl = it.baseUnitLabel || 'unité';
      const qty = Math.max(1, Number(it.quantity || 1));
      const subParts: string[] = [];
      if (unitLbl) subParts.push(`${qty} ${unitLbl}`);
      if (baseUnits > 0) subParts.push(`${baseUnits} ${baseLbl}${baseUnits > 1 && !baseLbl.endsWith('s') ? 's' : ''}`);
      return {
        id: it.id || `ph-item-${idx}`,
        name: it.formattedLineLabel || it.name,
        subLabel: subParts.length > 0 ? subParts.join(' • ') : undefined,
        quantity: qty,
        unitPrice: Number(it.unitPrice || 0),
        grossTotal: Number(it.grossTotal || 0),
        partnerRate: it.partnerRate,
        partnerAdvantage: it.partnerAdvantage,
        netTotal: Number(it.netTotal || 0),
        totalPrice: Number(it.netTotal || 0),
      };
    }),
    subtotal: Number(ticket.grossTotal || ticket.totalAmount || 0),
    insuranceCoverage: Number(ticket.partnerAdvantage || 0) > 0 ? Number(ticket.partnerAdvantage) : undefined,
    insuranceName: ticket.partnerName,
    discountLabel,
    totalAmount: Number(ticket.totalAmount || 0),
    amountPaid: Number(ticket.amountPaid ?? ticket.totalAmount ?? 0),
    changeGiven: Number(ticket.changeGiven || 0) > 0 ? Number(ticket.changeGiven) : undefined,
    isPaid: ticket.statut_paiement === 'PAYE_PHARMACIE' || true,
  };
}
