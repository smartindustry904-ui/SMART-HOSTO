import React, { useMemo, useState } from 'react';
import {
  X,
  AlertTriangle,
  Trash2,
  RotateCcw,
  PackageCheck,
  FlaskConical,
  Syringe,
  Receipt,
  Check,
  ShieldAlert,
  Loader2,
} from 'lucide-react';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  increment,
  query,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { db } from '../../src/firebase';
import { PaymentRequest, CashierTransaction, User } from '../../types';
import { belongsToTenant, stampTenantData } from '../../src/utils/tenant';

export interface AdminAdjustmentTarget {
  mode: 'payment_request' | 'transaction';
  paymentRequest?: PaymentRequest | any;
  transaction?: CashierTransaction | any;
}

interface AdminInvoiceAdjustmentModalProps {
  isOpen: boolean;
  target: AdminAdjustmentTarget | null;
  user: User;
  tenantId: string;
  currency: string;
  onClose: () => void;
  onSuccess: (summary: {
    action: 'full_cancel' | 'partial_remove';
    prId?: string;
    txId?: string;
    newTotal: number;
    refundedAmount: number;
    restoredMedCount: number;
    updatedLabCount: number;
    updatedNursingCount: number;
    remainingItems: any[];
  }) => void;
}

const normalizeText = (s: any): string =>
  String(s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();

const stripExamPrefix = (name: string): string =>
  String(name || '')
    .replace(/^examen\s*lab(?:o)?\s*[:\-–]\s*/i, '')
    .replace(/^analyse\s*[:\-–]\s*/i, '')
    .trim();

const getItemLinePrice = (item: any): number => {
  const explicit =
    Number(item?.netTotal ?? item?.totalPrice ?? item?.montantTotal ?? item?.total ?? item?.price ?? 0);
  if (Number.isFinite(explicit) && explicit > 0) return explicit;
  const qty = Number(item?.quantity ?? item?.quantite ?? 1);
  const unit = Number(item?.unitPrice ?? item?.prixUnitaire ?? 0);
  return Math.max(0, qty * unit);
};

const getItemLabel = (item: any): string =>
  String(item?.name || item?.designation || item?.libelle || item?.description || 'Prestation');

const isPharmacyLikeItem = (item: any, parentType: string): boolean => {
  const t = String(parentType || '').toUpperCase();
  const src = String(item?.source || item?.type || item?.category || '').toUpperCase();
  if (item?.productId || item?.medicationId || item?.medId || item?.conditionnementLabel || item?.baseUnitsDeducted) {
    return true;
  }
  return (
    t.includes('PHARMA') ||
    t.includes('VENTE') ||
    src.includes('PHARMA') ||
    src.includes('MEDIC') ||
    src.includes('VENTE')
  );
};

const isLabLikeItem = (item: any, parentType: string): boolean => {
  const id = String(item?.id || '');
  const label = getItemLabel(item).toLowerCase();
  const t = String(parentType || '').toUpperCase();
  return (
    id.includes('LAB-') ||
    id.startsWith('item-exam-') ||
    label.startsWith('examen lab') ||
    t.includes('LAB')
  );
};

const isNursingLikeItem = (item: any, parentType: string): boolean => {
  const id = String(item?.id || '');
  const t = String(parentType || '').toUpperCase();
  return (
    Boolean(item?.nursingActId) ||
    id.startsWith('item-soin-') ||
    id.startsWith('SOIN-') ||
    t.includes('SOIN') ||
    t.includes('INFIRM')
  );
};

const extractLabRequestId = (item: any, pr?: any, tx?: any): string | null => {
  if (item?.labRequestId) return String(item.labRequestId);
  const idStr = String(item?.id || '');
  const match = idStr.match(/(LAB-[A-Za-z0-9_-]+?)(?:-\d+)?$/);
  if (match && match[1]) return match[1];
  if (pr?.labRequestId) return String(pr.labRequestId);
  if (pr?.referenceId && String(pr.referenceId).startsWith('LAB-')) return String(pr.referenceId);
  if (tx?.labRequestId) return String(tx.labRequestId);
  return null;
};

export const AdminInvoiceAdjustmentModal: React.FC<AdminInvoiceAdjustmentModalProps> = ({
  isOpen,
  target,
  user,
  tenantId,
  currency,
  onClose,
  onSuccess,
}) => {
  const [actionMode, setActionMode] = useState<'partial' | 'full'>('partial');
  const [selectedIndexes, setSelectedIndexes] = useState<number[]>([]);
  const [reason, setReason] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const pr = target?.paymentRequest;
  const tx = target?.transaction;
  const isPaid =
    target?.mode === 'transaction' ||
    String(pr?.status || '').toUpperCase() === 'PAID' ||
    Number(pr?.amountPaid || 0) > 0;

  const rawItems: any[] = useMemo(() => {
    const srcItems =
      (Array.isArray(tx?.items) && tx.items.length > 0 && tx.items) ||
      (Array.isArray(pr?.items) && pr.items.length > 0 && pr.items) ||
      [];
    return srcItems;
  }, [pr, tx]);

  const parentType = String(
    pr?.type || pr?.sourceModule || tx?.department || (tx as any)?.service || ''
  );

  const originalTotal = useMemo(() => {
    const fromTx = Number(tx?.montantPaye ?? tx?.totalGeneral ?? tx?.totalDu ?? 0);
    const fromPr = Number(pr?.totalAmount ?? (pr as any)?.amount ?? 0);
    if (target?.mode === 'transaction' && fromTx > 0) return fromTx;
    if (fromPr > 0) return fromPr;
    if (fromTx > 0) return fromTx;
    return rawItems.reduce((sum, it) => sum + getItemLinePrice(it), 0);
  }, [pr, tx, rawItems, target?.mode]);

  const effectiveFullCancel =
    actionMode === 'full' ||
    rawItems.length <= 1 ||
    (rawItems.length > 0 && selectedIndexes.length >= rawItems.length);

  const removedItems = useMemo(() => {
    if (effectiveFullCancel) return rawItems;
    return rawItems.filter((_, idx) => selectedIndexes.includes(idx));
  }, [effectiveFullCancel, rawItems, selectedIndexes]);

  const remainingItems = useMemo(() => {
    if (effectiveFullCancel) return [];
    return rawItems.filter((_, idx) => !selectedIndexes.includes(idx));
  }, [effectiveFullCancel, rawItems, selectedIndexes]);

  const removedTotal = useMemo(() => {
    if (effectiveFullCancel) return originalTotal;
    return removedItems.reduce((sum, it) => sum + getItemLinePrice(it), 0);
  }, [effectiveFullCancel, originalTotal, removedItems]);

  const newNetTotal = Math.max(0, originalTotal - removedTotal);

  const patientName = String(
    tx?.patientName || pr?.patientName || 'Patient'
  );
  const patientId = String(tx?.patientId || pr?.patientId || '');
  const displayRef = String(tx?.id || pr?.id || '');

  if (!isOpen || !target) return null;

  const toggleIndex = (idx: number) => {
    setSelectedIndexes((prev) =>
      prev.includes(idx) ? prev.filter((i) => i !== idx) : [...prev, idx]
    );
  };

  const handleConfirm = async () => {
    setErrorMsg(null);
    const trimmedReason = reason.trim();
    if (trimmedReason.length < 3) {
      setErrorMsg("Veuillez saisir un motif d'annulation ou de modification (min. 3 caractères).");
      return;
    }
    if (!effectiveFullCancel && selectedIndexes.length === 0) {
      setErrorMsg('Veuillez sélectionner au moins un article à retirer, ou choisir "Annuler toute la facture".');
      return;
    }

    setIsSubmitting(true);
    const nowIso = new Date().toISOString();
    const adminName = user?.name || user?.username || 'Administrateur';
    const adminId = user?.id || 'admin';

    try {
      // 1. Resolve linked PaymentRequest & CashierTransaction IDs
      const prId: string | undefined =
        pr?.id || tx?.paymentRequestId || (tx as any)?.payment_request_id;
      let txId: string | undefined = tx?.id;

      // If started from a PAID PaymentRequest without tx object, locate its transaction
      if (!txId && prId && isPaid) {
        try {
          const txSnap = await getDocs(
            query(collection(db, 'cashier_transactions'), where('paymentRequestId', '==', prId))
          );
          const matchTx = txSnap.docs.find((d) => belongsToTenant(d.data(), tenantId));
          if (matchTx) txId = matchTx.id;
        } catch (err) {
          console.warn('Could not lookup linked transaction:', err);
        }
      }

      // 2. Downstream Cascade A: Restore Pharmacy Stock & update pending_prescriptions
      let restoredMedCount = 0;
      const pharmaItemsToRestore = removedItems.filter((it) => isPharmacyLikeItem(it, parentType));
      if (pharmaItemsToRestore.length > 0) {
        let inventoryCache: Array<{ id: string; data: any }> | null = null;
        const loadInventory = async () => {
          if (inventoryCache) return inventoryCache;
          const snap = await getDocs(collection(db, 'pharmacy_inventory'));
          inventoryCache = snap.docs
            .map((d) => ({ id: d.id, data: d.data() }))
            .filter((d) => belongsToTenant(d.data, tenantId));
          return inventoryCache;
        };

        for (const item of pharmaItemsToRestore) {
          const qty = Number(item?.quantity ?? item?.quantite ?? 1);
          const conv = Number(
            item?.conversionFactor ??
              item?.conversion_factor ??
              item?.facteur_conversion ??
              item?.unitsPerPack ??
              1
          );
          const baseUnits = Math.max(
            1,
            Number(
              item?.baseUnitsDeducted ??
                item?.base_units ??
                item?.quantite_base ??
                qty * (conv > 0 ? conv : 1)
            )
          );

          let medDocId: string | null =
            item?.productId || item?.medicationId || item?.medId || null;

          if (medDocId) {
            try {
              const checkSnap = await getDoc(doc(db, 'pharmacy_inventory', String(medDocId)));
              if (!checkSnap.exists()) medDocId = null;
            } catch {
              medDocId = null;
            }
          }

          if (!medDocId) {
            const inv = await loadInventory();
            const targetNorm = normalizeText(
              getItemLabel(item)
                .replace(/^m[eé]dicament\s*[:\-–]\s*/i, '')
                .replace(/\s*\(.*?\)\s*$/, '')
            );
            const found = inv.find((entry) => {
              const n1 = normalizeText(entry.data?.name);
              const n2 = normalizeText(entry.data?.nomCommercial);
              return (n1 && (n1 === targetNorm || targetNorm.includes(n1) || n1.includes(targetNorm))) ||
                     (n2 && (n2 === targetNorm || targetNorm.includes(n2)));
            });
            if (found) medDocId = found.id;
          }

          if (medDocId) {
            await updateDoc(doc(db, 'pharmacy_inventory', medDocId), {
              stock: increment(baseUnits),
              stock_actuel_base: increment(baseUnits),
              updatedAt: nowIso,
            });
            restoredMedCount++;

            // Log stock return movement for pharmacy traceability
            const movId = `MOV-RET-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
            await setDoc(
              doc(db, 'pharmacy_movements', movId),
              stampTenantData(
                {
                  id: movId,
                  productId: medDocId,
                  productName: getItemLabel(item),
                  type: 'RETOUR_ANNULATION',
                  quantity: baseUnits,
                  direction: 'IN',
                  reason: `Annulation/Modification facture ${displayRef} : ${trimmedReason}`,
                  patientId,
                  patientName,
                  performedBy: adminName,
                  performedById: adminId,
                  createdAt: nowIso,
                },
                tenantId
              )
            ).catch(() => {});
          }
        }

        // Update linked pending_prescriptions if any
        const prescId = pr?.prescriptionId || tx?.prescriptionId || pr?.referenceId;
        if (prescId && String(prescId).startsWith('PRESC')) {
          try {
            const pRef = doc(db, 'pending_prescriptions', String(prescId));
            const pSnap = await getDoc(pRef);
            if (pSnap.exists()) {
              if (effectiveFullCancel) {
                await updateDoc(pRef, {
                  status: 'CANCELLED',
                  cancelledAt: nowIso,
                  cancelledBy: adminName,
                  cancellationReason: trimmedReason,
                  updatedAt: nowIso,
                });
              } else {
                const pData = pSnap.data();
                const removedNames = new Set(
                  pharmaItemsToRestore.map((it) => normalizeText(getItemLabel(it)))
                );
                const oldMeds = Array.isArray(pData.medications) ? pData.medications : [];
                const keptMeds = oldMeds.filter(
                  (m: any) => !removedNames.has(normalizeText(m?.name || m?.nom))
                );
                await updateDoc(pRef, {
                  medications: keptMeds,
                  status: keptMeds.length === 0 ? 'CANCELLED' : pData.status,
                  updatedAt: nowIso,
                });
              }
            }
          } catch (err) {
            console.warn('Could not update pending_prescriptions:', err);
          }
        }
      }

      // 3. Downstream Cascade B: Update or Cancel linked lab_requests
      let updatedLabCount = 0;
      const labItemsToRemove = removedItems.filter((it) => isLabLikeItem(it, parentType));
      if (labItemsToRemove.length > 0) {
        const groupedByLabId = new Map<string, string[]>();
        for (const it of labItemsToRemove) {
          const lid = extractLabRequestId(it, pr, tx);
          if (lid) {
            const list = groupedByLabId.get(lid) || [];
            list.push(normalizeText(stripExamPrefix(getItemLabel(it))));
            groupedByLabId.set(lid, list);
          }
        }

        for (const [labId, examNamesNorm] of groupedByLabId.entries()) {
          try {
            const lRef = doc(db, 'lab_requests', labId);
            const lSnap = await getDoc(lRef);
            if (!lSnap.exists()) continue;
            const lData = lSnap.data();

            if (effectiveFullCancel) {
              await updateDoc(lRef, {
                status: 'annulé',
                paymentStatus: 'CANCELLED',
                cancelledAt: nowIso,
                cancelledBy: adminName,
                cancellationReason: trimmedReason,
                updatedAt: nowIso,
              });
              updatedLabCount++;
            } else {
              const oldExams = Array.isArray(lData.exams) ? lData.exams : [];
              const keptExams = oldExams.filter((ex: any) => {
                const exNorm = normalizeText(ex?.name || ex?.nom || ex);
                return !examNamesNorm.some(
                  (rm) => rm === exNorm || exNorm.includes(rm) || rm.includes(exNorm)
                );
              });
              await updateDoc(lRef, {
                exams: keptExams,
                status: keptExams.length === 0 ? 'annulé' : lData.status,
                ...(keptExams.length === 0
                  ? {
                      paymentStatus: 'CANCELLED',
                      cancelledAt: nowIso,
                      cancelledBy: adminName,
                      cancellationReason: trimmedReason,
                    }
                  : {}),
                updatedAt: nowIso,
              });
              updatedLabCount++;
            }
          } catch (err) {
            console.warn(`Could not cascade lab_requests/${labId}:`, err);
          }
        }
      }

      // 4. Downstream Cascade C: Cancel linked nursing_acts
      let updatedNursingCount = 0;
      const nursingItemsToRemove = removedItems.filter((it) => isNursingLikeItem(it, parentType));
      for (const it of nursingItemsToRemove) {
        const nId = it?.nursingActId || (String(it?.id || '').startsWith('SOIN-') ? it.id : null);
        if (nId) {
          try {
            await updateDoc(doc(db, 'nursing_acts', String(nId)), {
              status: 'ANNULE',
              cancelledAt: nowIso,
              cancelledBy: adminName,
              cancellationReason: trimmedReason,
              updatedAt: nowIso,
            });
            updatedNursingCount++;
          } catch (err) {
            console.warn(`Could not cascade nursing_acts/${nId}:`, err);
          }
        }
      }

      // 5. Update PaymentRequest in Firestore
      if (prId) {
        const prRef = doc(db, 'payment_requests', prId);
        if (effectiveFullCancel) {
          await updateDoc(prRef, {
            status: 'CANCELLED',
            amountPaid: 0,
            refundedAmount: isPaid ? originalTotal : 0,
            cancelledAt: nowIso,
            cancelledBy: adminName,
            cancelledById: adminId,
            cancellationReason: trimmedReason,
            updatedAt: nowIso,
          });
        } else {
          const prevPaid = Number(pr?.amountPaid ?? (isPaid ? originalTotal : 0));
          const updatedPaid = isPaid ? Math.min(prevPaid, newNetTotal) : prevPaid;
          await updateDoc(prRef, {
            items: remainingItems,
            totalAmount: newNetTotal,
            amountPaid: updatedPaid,
            status: updatedPaid >= newNetTotal && newNetTotal > 0 ? 'PAID' : pr?.status || 'PENDING',
            removedItems,
            refundedDelta: isPaid ? removedTotal : 0,
            modifiedAt: nowIso,
            modifiedBy: adminName,
            modifiedById: adminId,
            modificationReason: trimmedReason,
            updatedAt: nowIso,
          });
        }
      }

      // 6. Update CashierTransaction in Firestore (if paid)
      if (txId) {
        const txRef = doc(db, 'cashier_transactions', txId);
        if (effectiveFullCancel) {
          await updateDoc(txRef, {
            status: 'CANCELLED',
            refundedAmount: originalTotal,
            cancelledAt: nowIso,
            cancelledBy: adminName,
            cancelledById: adminId,
            cancellationReason: trimmedReason,
            updatedAt: nowIso,
          });
        } else {
          await updateDoc(txRef, {
            items: remainingItems,
            totalGeneral: newNetTotal,
            totalDu: newNetTotal,
            montantPaye: newNetTotal,
            reliquatDuAvant: newNetTotal,
            removedItems,
            refundedDelta: removedTotal,
            modifiedAt: nowIso,
            modifiedBy: adminName,
            modifiedById: adminId,
            modificationReason: trimmedReason,
            updatedAt: nowIso,
          });
        }
      }

      // 7. Adjust Cashier Session total if money was refunded
      const refundedMoney = isPaid ? removedTotal : 0;
      if (refundedMoney > 0 && tx?.sessionId) {
        try {
          const sessRef = doc(db, 'cashier_sessions', String(tx.sessionId));
          const method = String(tx?.paymentMethod || 'CASH').toUpperCase();
          const field =
            method === 'CARD'
              ? 'totalCard'
              : method === 'MOBILE_MONEY' || method === 'MOBILE'
              ? 'totalMobileMoney'
              : 'totalCash';
          await updateDoc(sessRef, {
            [field]: increment(-refundedMoney),
            updatedAt: nowIso,
          });
        } catch (err) {
          console.warn('Could not adjust cashier_sessions total:', err);
        }
      }

      // 8. Write Audit Trail record
      const auditId = `AUD-INV-${Date.now()}`;
      await setDoc(
        doc(db, 'audit_logs', auditId),
        stampTenantData(
          {
            id: auditId,
            action: effectiveFullCancel ? 'INVOICE_CANCELLED' : 'INVOICE_ITEMS_REMOVED',
            module: 'CAISSE',
            paymentRequestId: prId || null,
            transactionId: txId || null,
            patientId,
            patientName,
            originalTotal,
            newTotal: newNetTotal,
            refundedAmount: refundedMoney,
            removedItems: removedItems.map((it) => ({
              name: getItemLabel(it),
              amount: getItemLinePrice(it),
            })),
            restoredMedCount,
            updatedLabCount,
            updatedNursingCount,
            reason: trimmedReason,
            performedBy: adminName,
            performedById: adminId,
            createdAt: nowIso,
          },
          tenantId
        )
      ).catch(() => {});

      onSuccess({
        action: effectiveFullCancel ? 'full_cancel' : 'partial_remove',
        prId,
        txId,
        newTotal: newNetTotal,
        refundedAmount: refundedMoney,
        restoredMedCount,
        updatedLabCount,
        updatedNursingCount,
        remainingItems,
      });
      onClose();
    } catch (err: any) {
      console.error('Admin invoice adjustment failed:', err);
      setErrorMsg(err?.message || "Erreur lors de l'annulation/modification de la facture.");
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[120] bg-slate-950/70 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-200">
      <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-700 shadow-2xl w-full max-w-2xl overflow-hidden flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="px-6 py-5 bg-gradient-to-r from-rose-600 to-amber-600 text-white flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-2xl bg-white/15 backdrop-blur flex items-center justify-center">
              <ShieldAlert size={22} />
            </div>
            <div>
              <h3 className="text-base font-black tracking-tight">
                Administration — Annulation / Ajustement Facture
              </h3>
              <p className="text-xs text-white/85 font-medium">
                {displayRef} • {patientName} • {isPaid ? 'FACTURE PAYÉE' : 'EN ATTENTE DE PAIEMENT'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isSubmitting}
            className="w-9 h-9 rounded-xl bg-white/15 hover:bg-white/25 flex items-center justify-center transition-colors cursor-pointer"
          >
            <X size={18} />
          </button>
        </div>

        {/* Body */}
        <div className="p-6 overflow-y-auto space-y-5">
          {/* Mode Switcher */}
          {rawItems.length > 1 && (
            <div className="grid grid-cols-2 gap-2.5 p-1.5 bg-slate-100 dark:bg-slate-800 rounded-2xl">
              <button
                type="button"
                onClick={() => setActionMode('partial')}
                className={`py-2.5 px-3 rounded-xl text-xs font-black uppercase tracking-wider transition-all cursor-pointer flex items-center justify-center gap-2 ${
                  actionMode === 'partial'
                    ? 'bg-white dark:bg-slate-900 text-amber-700 dark:text-amber-400 shadow-sm'
                    : 'text-slate-500 hover:text-slate-700'
                }`}
              >
                <RotateCcw size={14} />
                Retirer des articles ({rawItems.length})
              </button>
              <button
                type="button"
                onClick={() => setActionMode('full')}
                className={`py-2.5 px-3 rounded-xl text-xs font-black uppercase tracking-wider transition-all cursor-pointer flex items-center justify-center gap-2 ${
                  actionMode === 'full'
                    ? 'bg-rose-600 text-white shadow-sm'
                    : 'text-slate-500 hover:text-slate-700'
                }`}
              >
                <Trash2 size={14} />
                Annuler toute la facture
              </button>
            </div>
          )}

          {/* Items Selection List */}
          {rawItems.length > 0 && (
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-black uppercase tracking-wider text-slate-500">
                  {effectiveFullCancel
                    ? 'Tous les articles suivants seront annulés :'
                    : 'Cochez les articles à retirer de la facture :'}
                </span>
                {!effectiveFullCancel && (
                  <span className="text-[11px] font-bold text-amber-600">
                    {selectedIndexes.length} sélectionné{selectedIndexes.length > 1 ? 's' : ''}
                  </span>
                )}
              </div>

              <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-700 rounded-2xl overflow-hidden">
                {rawItems.map((item, idx) => {
                  const isSelected = effectiveFullCancel || selectedIndexes.includes(idx);
                  const linePrice = getItemLinePrice(item);
                  const isPharma = isPharmacyLikeItem(item, parentType);
                  const isLab = isLabLikeItem(item, parentType);
                  const isNursing = isNursingLikeItem(item, parentType);
                  return (
                    <label
                      key={item?.id || idx}
                      className={`flex items-center justify-between gap-3 px-4 py-3 text-xs transition-colors ${
                        effectiveFullCancel ? 'bg-rose-50/70 dark:bg-rose-950/20' : isSelected ? 'bg-amber-50/80 dark:bg-amber-950/25' : 'bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                      } ${effectiveFullCancel ? 'cursor-default' : 'cursor-pointer'}`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <input
                          type="checkbox"
                          checked={isSelected}
                          disabled={effectiveFullCancel}
                          onChange={() => toggleIndex(idx)}
                          className="w-4 h-4 rounded border-slate-300 text-rose-600 focus:ring-rose-500"
                        />
                        <div className="min-w-0">
                          <p className={`font-bold truncate ${isSelected ? 'line-through text-rose-700 dark:text-rose-400' : 'text-slate-800 dark:text-slate-200'}`}>
                            {getItemLabel(item)}
                          </p>
                          <div className="flex flex-wrap items-center gap-1.5 mt-0.5">
                            <span className="text-[10px] font-semibold text-slate-500">
                              Qté : {item?.quantity ?? item?.quantite ?? 1}
                              {item?.conditionnementLabel ? ` (${item.conditionnementLabel})` : ''}
                            </span>
                            {isPharma && (
                              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[9.5px] font-black">
                                <PackageCheck size={10} /> Retour stock Pharmacie
                              </span>
                            )}
                            {isLab && (
                              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-blue-100 text-blue-800 text-[9.5px] font-black">
                                <FlaskConical size={10} /> Retiré du Labo
                              </span>
                            )}
                            {isNursing && (
                              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-purple-100 text-purple-800 text-[9.5px] font-black">
                                <Syringe size={10} /> Annulé en Soins
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                      <span className={`font-mono font-black shrink-0 ${isSelected ? 'text-rose-600' : 'text-slate-800 dark:text-slate-200'}`}>
                        {linePrice.toLocaleString()} {currency}
                      </span>
                    </label>
                  );
                })}
              </div>
            </div>
          )}

          {/* Financial Impact Summary */}
          <div className="grid grid-cols-3 gap-3 p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700">
            <div>
              <p className="text-[10px] font-bold uppercase text-slate-500">Montant Initial</p>
              <p className="text-base font-black text-slate-800 dark:text-white font-mono">
                {originalTotal.toLocaleString()} {currency}
              </p>
            </div>
            <div>
              <p className="text-[10px] font-bold uppercase text-rose-600">
                {isPaid ? 'À Rembourser / Déduire' : 'Montant Annulé'}
              </p>
              <p className="text-base font-black text-rose-600 font-mono">
                -{removedTotal.toLocaleString()} {currency}
              </p>
            </div>
            <div>
              <p className="text-[10px] font-bold uppercase text-emerald-600">Nouveau Net Facture</p>
              <p className="text-base font-black text-emerald-700 dark:text-emerald-400 font-mono">
                {newNetTotal.toLocaleString()} {currency}
              </p>
            </div>
          </div>

          {/* Cascade Notice */}
          <div className="flex items-start gap-3 p-3.5 rounded-2xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-xs text-amber-900 dark:text-amber-200">
            <AlertTriangle size={16} className="shrink-0 mt-0.5 text-amber-600" />
            <p>
              <strong>Synchronisation automatique :</strong> L&apos;opération met à jour la Caisse, ajuste le journal des recettes, remet automatiquement en stock les médicaments retournés en Pharmacie et retire/annule les examens ou soins associés.
            </p>
          </div>

          {/* Mandatory Audit Reason */}
          <div className="space-y-1.5">
            <label className="text-[11px] font-black uppercase tracking-wider text-slate-600 dark:text-slate-300">
              Motif de l&apos;annulation / modification *
            </label>
            <input
              type="text"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Ex: Patient non à jeun (Glycémie retirée), erreur de facturation, médicament retourné..."
              className="w-full px-4 py-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm font-medium focus:ring-2 focus:ring-rose-500 outline-none"
            />
          </div>

          {errorMsg && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-bold">
              {errorMsg}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-4 bg-slate-50 dark:bg-slate-800/80 border-t border-slate-200 dark:border-slate-700 flex items-center justify-end gap-3">
          <button
            type="button"
            onClick={onClose}
            disabled={isSubmitting}
            className="px-4 py-2.5 rounded-xl border border-slate-300 dark:border-slate-600 text-xs font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-100 cursor-pointer"
          >
            Fermer
          </button>
          <button
            type="button"
            onClick={handleConfirm}
            disabled={isSubmitting}
            className={`px-5 py-2.5 rounded-xl text-xs font-black uppercase tracking-wider text-white flex items-center gap-2 shadow-md transition-all cursor-pointer disabled:opacity-50 ${
              effectiveFullCancel
                ? 'bg-rose-600 hover:bg-rose-700'
                : 'bg-amber-600 hover:bg-amber-700'
            }`}
          >
            {isSubmitting ? (
              <>
                <Loader2 size={14} className="animate-spin" />
                Traitement en cours...
              </>
            ) : effectiveFullCancel ? (
              <>
                <Trash2 size={14} />
                Confirmer l&apos;annulation totale
              </>
            ) : (
              <>
                <Check size={14} />
                Appliquer l&apos;ajustement ({newNetTotal.toLocaleString()} {currency})
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
};

export default AdminInvoiceAdjustmentModal;
