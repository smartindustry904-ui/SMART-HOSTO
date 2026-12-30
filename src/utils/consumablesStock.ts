import { db, sanitizeData } from '../firebase';
import { collection, doc, getDoc, getDocs, query, where, writeBatch } from 'firebase/firestore';
import { User, EstablishmentConfig } from '../../types';
import { getActiveTenantId, belongsToTenant, stampTenantData } from './tenant';

export interface DeductConsumablesParams {
  actId?: string;
  actName?: string;
  quantityMultiplier?: number;
  user?: User | null;
  establishment?: EstablishmentConfig | null;
  moduleSource?: string;
  sourceDocCollection?: 'nursing_acts' | 'lab_requests' | 'pending_prescriptions' | 'payment_requests';
  sourceDocId?: string;
  visiteId?: string;
  patientId?: string;
  patientName?: string;
}

/**
 * Automatically decrements configured consumables (hospital_consumables) and
 * attached pharmacy items (pharmacy_inventory) when a medical act, lab exam, or nursing care
 * is executed. Enforces idempotency (`stock_deduit = true`) and logs every deduction to `mouvements_stock`.
 */
export async function deductConsumablesForAct({
  actId,
  actName,
  quantityMultiplier = 1,
  user,
  establishment,
  moduleSource = 'Soins',
  sourceDocCollection,
  sourceDocId,
  visiteId = '',
  patientId = '',
  patientName = ''
}: DeductConsumablesParams): Promise<{ deductedCount: number; lowStockItems: string[] }> {
  const activeTenantId = getActiveTenantId(user, establishment);
  const mult = Math.max(1, Number(quantityMultiplier) || 1);
  let targetAct: any = null;

  try {
    // 0. Strict Idempotency Guard: never deduct stock twice for the same source document
    if (sourceDocCollection && sourceDocId) {
      const srcSnap = await getDoc(doc(db, sourceDocCollection, sourceDocId));
      if (srcSnap.exists() && (srcSnap.data() as any)?.stock_deduit === true) {
        return { deductedCount: 0, lowStockItems: [] };
      }
    }
    // 1. Find the parameterized MedicalAct
    if (actId) {
      const snap = await getDoc(doc(db, 'medical_acts', actId));
      if (snap.exists() && belongsToTenant(snap.data(), activeTenantId)) {
        targetAct = { id: snap.id, ...snap.data() };
      }
    }

    if (!targetAct && actName) {
      const cleanName = String(actName).trim().toLowerCase();
      const actsSnap = await getDocs(collection(db, 'medical_acts'));
      const matched = actsSnap.docs
        .map(d => ({ id: d.id, ...d.data() }))
        .filter(a => belongsToTenant(a, activeTenantId))
        .find((a: any) => {
          const n = String(a.name || a.nom || '').trim().toLowerCase();
          return n && (n === cleanName || cleanName.includes(n) || n.includes(cleanName));
        });
      if (matched) targetAct = matched;
    }

    if (!targetAct) {
      return { deductedCount: 0, lowStockItems: [] };
    }

    const attachedCons: any[] = Array.isArray(targetAct.attachedConsumables) ? targetAct.attachedConsumables : [];
    const attachedMeds: any[] = Array.isArray(targetAct.attachedMeds) ? targetAct.attachedMeds : [];
    const legacyConsNames: string[] = Array.isArray(targetAct.consommables) ? targetAct.consommables : [];

    if (attachedCons.length === 0 && attachedMeds.length === 0 && legacyConsNames.length === 0) {
      return { deductedCount: 0, lowStockItems: [] };
    }

    const batch = writeBatch(db);
    let deductedCount = 0;
    const lowStockItems: string[] = [];
    const nowIso = new Date().toISOString();

    const [consSnap, pharmSnap] = await Promise.all([
      getDocs(collection(db, 'hospital_consumables')),
      getDocs(collection(db, 'pharmacy_inventory'))
    ]);

    const consDocs = consSnap.docs
      .map(d => ({ id: d.id, ...d.data() }))
      .filter(d => belongsToTenant(d, activeTenantId));
    const pharmDocs = pharmSnap.docs
      .map(d => ({ id: d.id, ...d.data() }))
      .filter(d => belongsToTenant(d, activeTenantId));

    const applyDecrement = (
      colName: 'hospital_consumables' | 'pharmacy_inventory',
      stockDoc: any,
      qtyToDeduct: number
    ) => {
      const currentStock = Number(stockDoc.stock_actuel_base ?? stockDoc.stock ?? stockDoc.stockInitial ?? stockDoc.quantite ?? 0);
      const nextStock = Math.max(0, currentStock - qtyToDeduct);
      const threshold = Number(stockDoc.seuil_alerte_base ?? stockDoc.minStock ?? stockDoc.seuilAlerte ?? stockDoc.alertThreshold ?? 10);
      const itemName = stockDoc.nom || stockDoc.name || stockDoc.nomCommercial || stockDoc.id;
      const baseUnitLabel = stockDoc.unite_base_label || stockDoc.uniteGestion || stockDoc.unit || 'Unité';

      batch.update(doc(db, colName, stockDoc.id), sanitizeData({
        stock: nextStock,
        stock_actuel_base: nextStock,
        stockInitial: nextStock,
        quantite: nextStock,
        lastUpdated: nowIso
      }));

      // Immutable stock movement audit trail in `mouvements_stock`
      const mvtRef = doc(collection(db, 'mouvements_stock'));
      batch.set(mvtRef, sanitizeData(stampTenantData({
        id: mvtRef.id,
        type: 'SORTIE',
        stockCollection: colName,
        itemId: stockDoc.id,
        itemName,
        quantity: qtyToDeduct,
        selectedUnitLabel: baseUnitLabel,
        conversionFactor: 1,
        packagingSummary: `-${qtyToDeduct} ${baseUnitLabel}`,
        previousStock: currentStock,
        newStock: nextStock,
        visite_id: visiteId || '',
        acte_id: targetAct?.id || actId || '',
        acte_name: targetAct?.name || targetAct?.nom || actName || '',
        user_id: user?.id || '',
        user_name: user?.name || user?.username || moduleSource,
        patientId: patientId || '',
        patientName: patientName || '',
        moduleSource,
        sourceDocCollection: sourceDocCollection || '',
        sourceDocId: sourceDocId || '',
        createdAt: nowIso
      }, user, establishment)));

      deductedCount++;

      if (nextStock <= threshold) {
        lowStockItems.push(`${itemName} (${nextStock} restant${nextStock > 1 ? 's' : ''})`);
        const alertRef = doc(collection(db, 'system_alerts'));
        batch.set(alertRef, sanitizeData(stampTenantData({
          id: alertRef.id,
          type: nextStock === 0 ? 'STOCK_OUT' : 'LOW_STOCK',
          severity: nextStock === 0 ? 'CRITICAL' : 'WARNING',
          module: 'Pharmacie',
          sourceModule: moduleSource,
          itemId: stockDoc.id,
          itemName,
          currentStock: nextStock,
          threshold,
          message: `Alerte Stock (${moduleSource}) : ${itemName} — ${nextStock} restant(s) (seuil : ${threshold}).`,
          read: false,
          createdAt: nowIso
        }, user, establishment)));
      }
    };

    // 2. Deduct attachedConsumables from hospital_consumables (or fallback to pharmacy_inventory)
    for (const reqItem of attachedCons) {
      const qty = Math.max(1, Number(reqItem.quantity) || 1) * mult;
      const byId = consDocs.find((d: any) => d.id === reqItem.id);
      if (byId) {
        applyDecrement('hospital_consumables', byId, qty);
      } else if (reqItem.name) {
        const clean = String(reqItem.name).trim().toLowerCase();
        const byName = consDocs.find((d: any) => String(d.nom || d.name || '').toLowerCase().includes(clean));
        if (byName) {
          applyDecrement('hospital_consumables', byName, qty);
        } else {
          const pharmMatch = pharmDocs.find((d: any) => String(d.name || d.nomCommercial || d.nom || '').toLowerCase().includes(clean));
          if (pharmMatch) applyDecrement('pharmacy_inventory', pharmMatch, qty);
        }
      }
    }

    // 3. Deduct attachedMeds from pharmacy_inventory
    for (const reqMed of attachedMeds) {
      const qty = Math.max(1, Number(reqMed.quantity) || 1) * mult;
      const byId = pharmDocs.find((d: any) => d.id === reqMed.id);
      if (byId) {
        applyDecrement('pharmacy_inventory', byId, qty);
      } else if (reqMed.name) {
        const clean = String(reqMed.name).trim().toLowerCase();
        const byName = pharmDocs.find((d: any) => String(d.name || d.nomCommercial || d.nom || '').toLowerCase().includes(clean));
        if (byName) applyDecrement('pharmacy_inventory', byName, qty);
      }
    }

    // 4. Fallback for legacy string consommables array if no attachedConsumables
    if (attachedCons.length === 0 && legacyConsNames.length > 0) {
      for (const rawLabel of legacyConsNames) {
        const clean = String(rawLabel).replace(/\(x\d+.*?\)/i, '').trim().toLowerCase();
        if (!clean) continue;
        const cMatch = consDocs.find((d: any) => String(d.nom || d.name || '').toLowerCase().includes(clean));
        if (cMatch) {
          applyDecrement('hospital_consumables', cMatch, mult);
          continue;
        }
        const pMatch = pharmDocs.find((d: any) => String(d.name || d.nomCommercial || d.nom || '').toLowerCase().includes(clean));
        if (pMatch) {
          applyDecrement('pharmacy_inventory', pMatch, mult);
        }
      }
    }

    if (deductedCount > 0) {
      if (sourceDocCollection && sourceDocId) {
        batch.set(
          doc(db, sourceDocCollection, sourceDocId),
          sanitizeData({ stock_deduit: true, stock_deduit_at: nowIso }),
          { merge: true }
        );
      }
      await batch.commit();
      if (lowStockItems.length > 0 && typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('app-notification', {
          detail: {
            message: `⚠️ Alerte Stock Bas Pharmacie : ${lowStockItems.join(', ')}`,
            type: 'warning'
          }
        }));
      }
    }

    return { deductedCount, lowStockItems };
  } catch (err) {
    console.warn('deductConsumablesForAct failed:', err);
    return { deductedCount: 0, lowStockItems: [] };
  }
}

export interface RestoreConsumablesParams {
  sourceDocCollection: 'nursing_acts' | 'lab_requests' | 'pending_prescriptions' | 'payment_requests';
  sourceDocId: string;
  user?: User | null;
  establishment?: EstablishmentConfig | null;
  moduleSource?: string;
  patientId?: string;
  patientName?: string;
  reason?: string;
  fallbackItems?: Array<{ id?: string; produit_id?: string; medicationId?: string; name?: string; quantity?: number; quantite_unite_base_totale?: number }>;
}

/**
 * Reverses previously deducted consumables (`hospital_consumables`) and medications (`pharmacy_inventory`)
 * when a prescribed soin, lab exam, or medication is cancelled/deleted.
 * Uses `mouvements_stock` (SORTIE -> ENTREE) with strict idempotency (`stock_restored = true`).
 */
export async function restoreConsumablesForAct({
  sourceDocCollection,
  sourceDocId,
  user,
  establishment,
  moduleSource = 'Hospitalisation',
  patientId = '',
  patientName = '',
  reason = 'Annulation / Suppression prescription',
  fallbackItems = [],
}: RestoreConsumablesParams): Promise<{ restoredCount: number }> {
  if (!sourceDocCollection || !sourceDocId) return { restoredCount: 0 };
  const activeTenantId = getActiveTenantId(user, establishment);

  try {
    const srcRef = doc(db, sourceDocCollection, sourceDocId);
    const srcSnap = await getDoc(srcRef);
    const srcData = srcSnap.exists() ? (srcSnap.data() as any) : null;
    if (srcData?.stock_restored === true) {
      return { restoredCount: 0 };
    }

    const mvtSnap = await getDocs(
      query(collection(db, 'mouvements_stock'), where('sourceDocId', '==', sourceDocId))
    );
    const allMvts = mvtSnap.docs
      .map(d => ({ id: d.id, ...d.data() } as any))
      .filter(m => belongsToTenant(m, activeTenantId));

    const alreadyReversed = allMvts.some(
      m => m.type === 'ENTREE' && m.subType === 'RETOUR_ANNULATION'
    );
    if (alreadyReversed) {
      return { restoredCount: 0 };
    }

    const sortieMvts = allMvts.filter(m => m.type === 'SORTIE' && m.itemId && m.stockCollection);
    const batch = writeBatch(db);
    const nowIso = new Date().toISOString();
    let restoredCount = 0;

    if (sortieMvts.length > 0) {
      for (const mvt of sortieMvts) {
        const colName = mvt.stockCollection as 'hospital_consumables' | 'pharmacy_inventory';
        const qty = Math.max(0, Number(mvt.quantity || 0));
        if (!colName || !mvt.itemId || qty <= 0) continue;

        const itemRef = doc(db, colName, String(mvt.itemId));
        const itemSnap = await getDoc(itemRef);
        if (!itemSnap.exists()) continue;

        const stockDoc = itemSnap.data() as any;
        const currentStock = Number(
          stockDoc.stock_actuel_base ?? stockDoc.stock ?? stockDoc.stockInitial ?? stockDoc.quantite ?? 0
        );
        const nextStock = currentStock + qty;

        batch.update(itemRef, sanitizeData({
          stock: nextStock,
          stock_actuel_base: nextStock,
          stockInitial: nextStock,
          quantite: nextStock,
          lastUpdated: nowIso,
        }));

        const revRef = doc(collection(db, 'mouvements_stock'));
        batch.set(revRef, sanitizeData(stampTenantData({
          id: revRef.id,
          type: 'ENTREE',
          subType: 'RETOUR_ANNULATION',
          stockCollection: colName,
          itemId: String(mvt.itemId),
          itemName: mvt.itemName || stockDoc.nom || stockDoc.name || stockDoc.nomCommercial || String(mvt.itemId),
          quantity: qty,
          selectedUnitLabel: mvt.selectedUnitLabel || stockDoc.unite_base_label || 'Unité',
          conversionFactor: 1,
          packagingSummary: `+${qty} ${mvt.selectedUnitLabel || stockDoc.unite_base_label || 'Unité'} (Retour annulation)`,
          previousStock: currentStock,
          newStock: nextStock,
          visite_id: mvt.visite_id || srcData?.visite_id || '',
          acte_id: mvt.acte_id || '',
          acte_name: mvt.acte_name || '',
          user_id: user?.id || '',
          user_name: user?.name || user?.username || moduleSource,
          patientId: patientId || mvt.patientId || srcData?.patientId || '',
          patientName: patientName || mvt.patientName || srcData?.patientName || '',
          moduleSource,
          sourceDocCollection,
          sourceDocId,
          reason,
          createdAt: nowIso,
        }, user, establishment)));

        restoredCount++;
      }
    } else if (
      sourceDocCollection === 'pending_prescriptions' &&
      (srcData?.stock_deduit === true || srcData?.isDelivered === true || ['DELIVERED', 'DISPENSED', 'DÉLIVRÉ', 'SERVI'].includes(String(srcData?.status || '').toUpperCase())) &&
      Array.isArray(fallbackItems) &&
      fallbackItems.length > 0
    ) {
      // Fallback for pharmacy prescriptions dispensed directly without a sourceDocId movement tag
      const pharmSnap = await getDocs(collection(db, 'pharmacy_inventory'));
      const pharmDocs = pharmSnap.docs
        .map(d => ({ id: d.id, ...d.data() }))
        .filter(d => belongsToTenant(d, activeTenantId));

      for (const it of fallbackItems) {
        const pid = String(it.produit_id || it.medicationId || it.id || '').trim();
        const qty = Math.max(0, Number(it.quantite_unite_base_totale ?? it.quantity ?? 1));
        if (qty <= 0) continue;
        const match: any =
          (pid ? pharmDocs.find((p: any) => p.id === pid) : null) ||
          (it.name
            ? pharmDocs.find((p: any) =>
                String(p.name || p.nomCommercial || p.nom || '')
                  .toLowerCase()
                  .includes(String(it.name).split('(')[0].trim().toLowerCase())
              )
            : null);
        if (!match) continue;

        const currentStock = Number(match.stock_actuel_base ?? match.stock ?? match.stockInitial ?? match.quantite ?? 0);
        const nextStock = currentStock + qty;
        batch.update(doc(db, 'pharmacy_inventory', match.id), sanitizeData({
          stock: nextStock,
          stock_actuel_base: nextStock,
          stockInitial: nextStock,
          quantite: nextStock,
          lastUpdated: nowIso,
        }));

        const revRef = doc(collection(db, 'mouvements_stock'));
        batch.set(revRef, sanitizeData(stampTenantData({
          id: revRef.id,
          type: 'ENTREE',
          subType: 'RETOUR_ANNULATION',
          stockCollection: 'pharmacy_inventory',
          itemId: match.id,
          itemName: match.name || match.nomCommercial || it.name || match.id,
          quantity: qty,
          selectedUnitLabel: match.unite_base_label || 'Unité',
          conversionFactor: 1,
          packagingSummary: `+${qty} ${match.unite_base_label || 'Unité'} (Retour annulation)`,
          previousStock: currentStock,
          newStock: nextStock,
          visite_id: srcData?.visite_id || '',
          user_id: user?.id || '',
          user_name: user?.name || user?.username || moduleSource,
          patientId: patientId || srcData?.patientId || '',
          patientName: patientName || srcData?.patientName || '',
          moduleSource,
          sourceDocCollection,
          sourceDocId,
          reason,
          createdAt: nowIso,
        }, user, establishment)));

        restoredCount++;
      }
    }

    if (srcSnap.exists()) {
      batch.update(srcRef, sanitizeData({
        stock_deduit: false,
        stock_restored: restoredCount > 0,
        stock_restored_at: nowIso,
      }));
    }

    if (restoredCount > 0 || srcSnap.exists()) {
      await batch.commit();
    }

    return { restoredCount };
  } catch (err) {
    console.warn('restoreConsumablesForAct failed:', err);
    return { restoredCount: 0 };
  }
}
