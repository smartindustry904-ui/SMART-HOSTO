import { collection, doc, getDoc, getDocs, query, setDoc, updateDoc, where } from 'firebase/firestore';
import { db, sanitizeData } from '../firebase';
import { stampTenantData } from './tenant';
import { restoreConsumablesForAct } from './consumablesStock';
import { PaymentRequest, User } from '../../types';

export type PrescribedItemKind = 'SOIN' | 'PHARMA' | 'LABO';

export interface GuardrailEvaluation {
  editable: boolean;
  isPaid: boolean;
  isProgressed: boolean;
  isCancelled: boolean;
  canCancelForRefund: boolean;
  clinicalStatus: string;
  lockReason: string;
}

const LOCK_REASON_MSG =
  "Modification impossible : Cet élément a déjà été payé ou est en cours d'exécution.";

export function getCollectionForKind(
  kind: PrescribedItemKind
): 'nursing_acts' | 'pending_prescriptions' | 'lab_requests' {
  if (kind === 'SOIN') return 'nursing_acts';
  if (kind === 'PHARMA') return 'pending_prescriptions';
  return 'lab_requests';
}

export function evaluatePrescriptionGuardrails(
  item: any,
  kind: PrescribedItemKind,
  paymentRequests: PaymentRequest[] = []
): GuardrailEvaluation {
  if (!item) {
    return {
      editable: false,
      isPaid: false,
      isProgressed: true,
      isCancelled: false,
      canCancelForRefund: false,
      clinicalStatus: 'INCONNU',
      lockReason: LOCK_REASON_MSG,
    };
  }

  const paySt = String(item.paymentStatus || item.payment_status || '').toUpperCase().trim();
  const billingSt = String(item.billingStatus || '').toLowerCase().trim();
  const linkedPr = item.paymentRequestId
    ? paymentRequests.find((pr) => pr.id === item.paymentRequestId)
    : undefined;
  const linkedPrSt = String(linkedPr?.status || '').toUpperCase().trim();

  const isPaid =
    item.isPaid === true ||
    ['PAID', 'PAYE', 'PAYÉ', 'SOLDE', 'SOLDÉ'].includes(paySt) ||
    billingSt === 'paid' ||
    billingSt === 'payé' ||
    ['PAID', 'PAYE', 'PAYÉ', 'SOLDE', 'SOLDÉ'].includes(linkedPrSt);

  const rawStatus = String(item.status || '').toUpperCase().trim();
  const rawClinical = String(item.clinicalStatus || item.clinical_status || '').toUpperCase().trim();
  const combined = `${rawStatus} ${rawClinical}`;

  const isCancelled =
    item.isCancelled === true ||
    combined.includes('ANNUL') ||
    combined.includes('CANCEL');

  let isProgressed = false;
  if (kind === 'SOIN') {
    isProgressed =
      ['FAIT', 'REALISE', 'RÉALISÉ', 'EXECUTED', 'EXÉCUTÉ'].includes(rawStatus) ||
      ['FAIT', 'REALISE', 'RÉALISÉ'].includes(rawClinical);
  } else if (kind === 'PHARMA') {
    isProgressed =
      item.isDelivered === true ||
      item.isAdministered === true ||
      ['DELIVERED', 'DISPENSED', 'DÉLIVRÉ', 'DELIVRE', 'SERVI', 'ADMINISTERED', 'ADMINISTRÉ', 'ADMINISTRE'].includes(rawStatus) ||
      ['DÉLIVRÉ', 'DELIVRE', 'ADMINISTRÉ', 'ADMINISTRE'].includes(rawClinical);
  } else if (kind === 'LABO') {
    const stLower = combined.toLowerCase();
    isProgressed =
      stLower.includes('prélèvement') ||
      stLower.includes('prelevement') ||
      stLower.includes('cours') ||
      stLower.includes('analyse') ||
      stLower.includes('termin') ||
      stLower.includes('valid') ||
      (Array.isArray(item.results) && item.results.length > 0);
  }

  const editable = !isPaid && !isProgressed && !isCancelled;

  return {
    editable,
    isPaid,
    isProgressed,
    isCancelled,
    canCancelForRefund: !isCancelled && isPaid,
    clinicalStatus: rawClinical || rawStatus || 'PRESCRIT',
    lockReason: editable ? '' : LOCK_REASON_MSG,
  };
}

export async function saveEditedPrescribedItem(params: {
  kind: PrescribedItemKind;
  docId: string;
  updates: Record<string, any>;
  paymentRequests?: PaymentRequest[];
  user?: User;
  establishment?: any;
}): Promise<void> {
  const { kind, docId, updates, paymentRequests = [], user, establishment } = params;
  const colName = getCollectionForKind(kind);

  // 1. Fresh Firestore lock verification
  const docRef = doc(db, colName, docId);
  const snap = await getDoc(docRef);
  if (!snap.exists()) {
    throw new Error("Élément introuvable dans la base de données.");
  }
  const latestData = { id: snap.id, ...snap.data() };
  const check = evaluatePrescriptionGuardrails(latestData, kind, paymentRequests);
  if (!check.editable) {
    throw new Error("L'élément ne peut plus être modifié.");
  }

  // 2. Call backend API if available (403 strictly aborts)
  const endpoint =
    kind === 'PHARMA'
      ? `/api/prescriptions/${encodeURIComponent(docId)}`
      : kind === 'SOIN'
      ? `/api/soins/${encodeURIComponent(docId)}`
      : `/api/lab-requests/${encodeURIComponent(docId)}`;

  try {
    const resp = await fetch(endpoint, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(updates),
    });
    if (resp.status === 403) {
      const errJson = await resp.json().catch(() => ({}));
      throw new Error(errJson.error || "L'élément ne peut plus être modifié.");
    }
    if (resp.ok) {
      return;
    }
  } catch (err: any) {
    if (err?.message?.includes('ne peut plus être modifié')) {
      throw err;
    }
    // Static Firebase Hosting fallback: proceed with Firestore update after lock check
  }

  const { _paymentRequestPatch, ...cleanDocUpdates } = updates;
  const nowIso = new Date().toISOString();
  await updateDoc(
    docRef,
    sanitizeData({
      ...cleanDocUpdates,
      updatedAt: nowIso,
      updatedBy: user?.name || user?.email || 'Médecin',
    })
  );

  // Sync linked unpaid payment_requests if amount/label changed
  if (_paymentRequestPatch) {
    const prIds = new Set<string>();
    if ((latestData as any).paymentRequestId) prIds.add(String((latestData as any).paymentRequestId));
    if (prIds.size === 0) {
      try {
        if (kind === 'LABO') {
          const s = await getDocs(query(collection(db, 'payment_requests'), where('labRequestId', '==', docId)));
          s.docs.forEach(d => prIds.add(d.id));
        } else if (kind === 'PHARMA') {
          const s = await getDocs(query(collection(db, 'payment_requests'), where('prescriptionId', '==', docId)));
          s.docs.forEach(d => prIds.add(d.id));
        }
      } catch {}
    }

    for (const prId of prIds) {
      const prRef = doc(db, 'payment_requests', prId);
      const prSnap = await getDoc(prRef);
      if (prSnap.exists()) {
        const prData = prSnap.data() as any;
        const prSt = String(prData.status || '').toUpperCase();
        if (prSt === 'PENDING' && Number(prData.amountPaid || 0) <= 0) {
          await updateDoc(
            prRef,
            sanitizeData(
              stampTenantData(
                {
                  ..._paymentRequestPatch,
                  updatedAt: nowIso,
                },
                user,
                establishment
              )
            )
          );
        }
      }
    }
  }
}

export async function cancelPrescribedItemWithRefund(params: {
  kind: PrescribedItemKind;
  docId: string;
  item: any;
  reason?: string;
  paymentRequests?: PaymentRequest[];
  user?: User;
  establishment?: any;
}): Promise<{ restoredCount: number; cancelledPrCount: number; refundNotified: boolean }> {
  const { kind, docId, item, reason, paymentRequests = [], user, establishment } = params;
  const colName = getCollectionForKind(kind);
  const nowIso = new Date().toISOString();
  const actorName = user?.name || user?.email || 'Médecin';
  const cancelReason = (reason || '').trim() || 'Erreur de prescription — Annulation / Suppression';

  const guard = evaluatePrescriptionGuardrails(item, kind, paymentRequests);

  // 1. Reverse any connected consumables or pharmacy stock back to inventory
  const { restoredCount } = await restoreConsumablesForAct({
    sourceDocCollection: colName,
    sourceDocId: docId,
    user,
    establishment,
    moduleSource: 'Hospitalisation',
    patientId: item?.patientId || '',
    patientName: item?.patientName || 'Patient',
    reason: cancelReason,
    fallbackItems: Array.isArray(item?.items) ? item.items : Array.isArray(item?.medications) ? item.medications : [],
  });

  // 2. Cancel the prescribed document itself (Pharmacy, Labo, or Soins Infirmiers)
  await updateDoc(
    doc(db, colName, docId),
    sanitizeData({
      status: 'ANNULÉ',
      ...(kind === 'PHARMA' ? { statut: 'ANNULE' } : {}),
      ...(kind === 'LABO' ? { billingStatus: 'annulé' } : {}),
      clinicalStatus: 'Annulé',
      paymentStatus: 'CANCELLED',
      payment_status: 'ANNULE',
      isCancelled: true,
      cancelledAt: nowIso,
      cancelledBy: actorName,
      cancelReason,
      updatedAt: nowIso,
    })
  );

  // 3. Reconcile Caisse (payment_requests): cancel/reduce unpaid invoices, or emit Avoir alert if already paid
  const prIds = new Set<string>();
  if (item?.paymentRequestId) prIds.add(String(item.paymentRequestId));

  try {
    if (kind === 'LABO') {
      const prLabSnap = await getDocs(query(collection(db, 'payment_requests'), where('labRequestId', '==', docId)));
      prLabSnap.docs.forEach(d => prIds.add(d.id));
    } else if (kind === 'PHARMA') {
      const prRxSnap = await getDocs(query(collection(db, 'payment_requests'), where('prescriptionId', '==', docId)));
      prRxSnap.docs.forEach(d => prIds.add(d.id));
    }
  } catch {
    // ignore secondary lookup errors
  }

  let cancelledPrCount = 0;
  let refundNotified = false;
  const actUnitCost = Math.max(0, Number(item?.unitPrice ?? item?.price ?? 0));

  for (const prId of prIds) {
    try {
      const prRef = doc(db, 'payment_requests', prId);
      const prSnap = await getDoc(prRef);
      if (!prSnap.exists()) continue;
      const prData = prSnap.data() as any;
      const prSt = String(prData.status || '').toUpperCase().trim();
      const amountPaid = Math.max(0, Number(prData.amountPaid || 0));

      if (prSt === 'CANCELLED') continue;

      if (!guard.isPaid && amountPaid <= 0 && (prSt === 'PENDING' || prSt === '')) {
        const prItems = Array.isArray(prData.items) ? [...prData.items] : [];
        // For grouped SOIN invoices (multiple slots of the same act), decrement quantity by 1 instead of wiping other slots
        if (kind === 'SOIN' && prItems.length > 0) {
          const actLabel = String(item?.actName || item?.actType || item?.careName || '').trim().toLowerCase();
          const targetIdx = prItems.findIndex((it: any) => {
            const itId = String(it?.id || '');
            const itName = String(it?.name || '').toLowerCase();
            return (
              itId === String(item?.actId || '') ||
              itId === docId ||
              (actLabel && itName.includes(actLabel.split('—')[0].trim()))
            );
          });

          if (targetIdx >= 0 && Number(prItems[targetIdx]?.quantity || 1) > 1) {
            const targetItem = { ...prItems[targetIdx] };
            const newQty = Number(targetItem.quantity) - 1;
            const uPrice = Number(targetItem.unitPrice ?? actUnitCost);
            targetItem.quantity = newQty;
            targetItem.totalPrice = Math.max(0, newQty * uPrice);
            targetItem.name = String(targetItem.name || '').replace(/\(\d+x\)/i, `(${newQty}x)`);
            prItems[targetIdx] = targetItem;

            const newTotal = prItems.reduce((s, it) => s + Number(it?.totalPrice || 0), 0);
            await updateDoc(prRef, sanitizeData({
              items: prItems,
              totalAmount: newTotal,
              remainingAmount: newTotal,
              status: newTotal <= 0 ? 'CANCELLED' : 'PENDING',
              updatedAt: nowIso,
            }));
            cancelledPrCount++;
            continue;
          } else if (targetIdx >= 0 && prItems.length > 1) {
            prItems.splice(targetIdx, 1);
            const newTotal = prItems.reduce((s, it) => s + Number(it?.totalPrice || 0), 0);
            await updateDoc(prRef, sanitizeData({
              items: prItems,
              totalAmount: newTotal,
              remainingAmount: newTotal,
              status: newTotal <= 0 ? 'CANCELLED' : 'PENDING',
              updatedAt: nowIso,
            }));
            cancelledPrCount++;
            continue;
          }
        }

        await updateDoc(prRef, sanitizeData({
          status: 'CANCELLED',
          totalAmount: 0,
          remainingAmount: 0,
          cancelledAt: nowIso,
          cancelledBy: actorName,
          cancelReason,
          updatedAt: nowIso,
        }));
        cancelledPrCount++;
      } else {
        // Paid / partial invoice -> flag for Caisse Avoir / Refund
        await updateDoc(prRef, sanitizeData({
          refundRequested: true,
          refundStatus: 'A_VERIFIER_CAISSE',
          refundReason: cancelReason,
          refundRequestedAt: nowIso,
          refundRequestedBy: actorName,
          updatedAt: nowIso,
        }));
      }
    } catch {
      // ignore per-doc PR failure
    }
  }

  // 4. Decrement careCharges on inpatient_records when a Hospitalisation SOIN is cancelled
  if (kind === 'SOIN' && item?.hospitalisation_id && actUnitCost > 0) {
    try {
      const inpRef = doc(db, 'inpatient_records', String(item.hospitalisation_id));
      const inpSnap = await getDoc(inpRef);
      if (inpSnap.exists()) {
        const currentCharges = Number((inpSnap.data() as any)?.careCharges || 0);
        if (currentCharges > 0) {
          await updateDoc(inpRef, sanitizeData({
            careCharges: Math.max(0, currentCharges - actUnitCost),
            lastUpdated: nowIso,
          }));
        }
      }
    } catch {
      // non-blocking
    }
  }

  // 5. Notify Caisse for potential refund / Avoir if item was paid
  if (guard.isPaid) {
    const notifRef = doc(collection(db, 'caisse_avoir_notifications'));
    await setDoc(
      notifRef,
      sanitizeData(
        stampTenantData(
          {
            id: notifRef.id,
            type: 'AVOIR_REMBOURSEMENT',
            kind,
            sourceCollection: colName,
            sourceDocId: docId,
            paymentRequestId: item?.paymentRequestId || '',
            patientId: item?.patientId || '',
            patientName: item?.patientName || 'Patient',
            itemLabel:
              item?.actName ||
              item?.actType ||
              item?.examName ||
              (item?.items?.[0]?.name) ||
              'Prescription',
            amount: Number(item?.totalAmount ?? item?.totalCost ?? item?.price ?? item?.unitPrice ?? 0),
            reason: cancelReason,
            status: 'A_VERIFIER_CAISSE',
            createdAt: nowIso,
            createdBy: actorName,
          },
          user,
          establishment
        )
      )
    );
    refundNotified = true;
  }

  return { restoredCount, cancelledPrCount, refundNotified };
}
