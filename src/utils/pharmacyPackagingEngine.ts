import { collection, deleteDoc, doc, getDocs, onSnapshot, setDoc } from 'firebase/firestore';
import { db, sanitizeData } from '../firebase';
import { belongsToTenant, stampTenantData } from './tenant';
import {
  DispensationLineCalculation,
  DispensationUnitOption,
  FormeProduit,
  ProduitConditionnement,
  StockBreakdownDisplay,
  TypeConditionnement,
} from '../types/pharmacyPackaging';

export const DEFAULT_FORMES_PRODUITS: Omit<FormeProduit, 'hospital_id'>[] = [
  { id: 'forme_comprime', nom: 'Comprimé', unite_base_suggeree: 'Comprimé', isDefault: true },
  { id: 'forme_gelule', nom: 'Gélule', unite_base_suggeree: 'Gélule', isDefault: true },
  { id: 'forme_liquide_sirop', nom: 'Liquide / Sirop', unite_base_suggeree: 'Flacon', isDefault: true },
  { id: 'forme_ampoule', nom: 'Ampoule Injectable', unite_base_suggeree: 'Ampoule', isDefault: true },
  { id: 'forme_flacon', nom: 'Flacon', unite_base_suggeree: 'Flacon', isDefault: true },
  { id: 'forme_sachet', nom: 'Sachet', unite_base_suggeree: 'Sachet', isDefault: true },
  { id: 'forme_pommade', nom: 'Pommade / Tube', unite_base_suggeree: 'Tube', isDefault: true },
  { id: 'forme_consommable', nom: 'Consommable', unite_base_suggeree: 'Unité', isDefault: true },
];

export const DEFAULT_TYPES_CONDITIONNEMENT: Omit<TypeConditionnement, 'hospital_id'>[] = [
  { id: 'cond_unite_base', nom: 'Unité de base (Détail)', isBaseUnit: true, quantite_defaut: 1, isDefault: true },
  { id: 'cond_plaquette', nom: 'Plaquette', isBaseUnit: false, quantite_defaut: 10, isDefault: true },
  { id: 'cond_boite', nom: 'Boîte', isBaseUnit: false, quantite_defaut: 30, isDefault: true },
  { id: 'cond_flacon', nom: 'Flacon', isBaseUnit: false, quantite_defaut: 1, isDefault: true },
  { id: 'cond_dose', nom: 'Dose', isBaseUnit: false, quantite_defaut: 1, isDefault: true },
  { id: 'cond_paquet', nom: 'Paquet', isBaseUnit: false, quantite_defaut: 10, isDefault: true },
  { id: 'cond_carton', nom: 'Carton', isBaseUnit: false, quantite_defaut: 100, isDefault: true },
];

export function pluralizeUnitFr(label: string, count: number): string {
  const clean = String(label || 'Unité').trim();
  if (!clean) return count > 1 ? 'Unités' : 'Unité';
  if (Math.abs(count) <= 1) return clean;
  const lower = clean.toLowerCase();
  if (lower.endsWith('s') || lower.endsWith('x') || lower.endsWith('z') || lower === 'ml' || lower === 'mg' || lower === 'g') {
    return clean;
  }
  return `${clean}s`;
}

export function getProductBaseUnitLabel(product: any): string {
  if (!product) return 'Unité';
  return String(
    product.unite_base_label ||
      product.uniteGestion ||
      product.units ||
      product.unit ||
      product.forme_label ||
      product.formeGalenique ||
      'Unité'
  ).trim();
}

export function getProductDetailPrice(product: any): number {
  if (!product) return 0;
  const raw = product.prix_vente_detail ?? product.price ?? product.prixVente ?? product.unitPrice ?? 0;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : 0;
}

export function getProductBaseStock(product: any): number {
  if (!product) return 0;
  const raw = product.stock_actuel_base ?? product.stock ?? product.stockInitial ?? product.quantite ?? 0;
  const n = Number(raw);
  return Number.isFinite(n) ? Math.max(0, Math.floor(n)) : 0;
}

export function getProductAlertThreshold(product: any): number {
  if (!product) return 10;
  const raw = product.seuil_alerte_base ?? product.seuilAlerte ?? product.minStock ?? product.alertThreshold ?? 10;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : 10;
}

/**
 * Checks whether setting `candidateParentId` as the parent of `tierId` would introduce a cycle.
 */
export function wouldCreateConditionnementCycle(
  tiers: ProduitConditionnement[],
  tierId: string,
  candidateParentId: string | null | undefined
): boolean {
  if (!candidateParentId) return false;
  if (candidateParentId === tierId) return true;
  const byId = new Map(tiers.map((t) => [t.id, t]));
  const visited = new Set<string>([tierId]);
  let cursor: string | null | undefined = candidateParentId;
  while (cursor) {
    if (visited.has(cursor)) return true;
    visited.add(cursor);
    cursor = byId.get(cursor)?.parent_conditionnement_id;
  }
  return false;
}

/**
 * Recursively recalculates `quantite_unite_base_totale` (and keeps `quantite_unite_base` synced)
 * across chained packaging tiers (e.g. Carton -> Boîte -> Plaquette -> Comprimé).
 */
export function recalculateConditionnementsHierarchy(
  tiers: ProduitConditionnement[],
  detailPrice: number,
  recomputePriceForIds?: Set<string>
): ProduitConditionnement[] {
  const safeDetail = Number.isFinite(detailPrice) && detailPrice >= 0 ? detailPrice : 0;
  const byId = new Map(tiers.map((t) => [t.id, t]));
  const memoBase = new Map<string, number>();

  const resolveTotalBase = (id: string, stack = new Set<string>()): number => {
    if (memoBase.has(id)) return memoBase.get(id)!;
    const tier = byId.get(id);
    if (!tier) return 1;
    const qParParent = Math.max(1, Math.floor(Number(tier.quantite_par_parent ?? tier.quantite_unite_base) || 1));
    const parentId = tier.parent_conditionnement_id || null;
    if (!parentId || !byId.has(parentId) || stack.has(parentId)) {
      memoBase.set(id, qParParent);
      return qParParent;
    }
    stack.add(id);
    const parentTotal = resolveTotalBase(parentId, stack);
    const total = qParParent * parentTotal;
    memoBase.set(id, total);
    return total;
  };

  // First pass: compute recursive base-unit totals
  const withTotals = tiers.map((t) => {
    const parentId = t.parent_conditionnement_id && byId.has(t.parent_conditionnement_id)
      ? t.parent_conditionnement_id
      : null;
    const qParParent = Math.max(1, Math.floor(Number(t.quantite_par_parent ?? t.quantite_unite_base) || 1));
    const totalBase = resolveTotalBase(t.id);
    return {
      ...t,
      parent_conditionnement_id: parentId,
      quantite_par_parent: qParParent,
      quantite_unite_base_totale: totalBase,
      quantite_unite_base: totalBase,
    };
  });

  if (!recomputePriceForIds || recomputePriceForIds.size === 0) {
    return withTotals;
  }

  // Second pass: recompute suggested pack price from parent price × quantite_par_parent when requested
  const updatedById = new Map(withTotals.map((t) => [t.id, t]));
  return withTotals.map((t) => {
    if (!recomputePriceForIds.has(t.id)) return t;
    const parentTier = t.parent_conditionnement_id ? updatedById.get(t.parent_conditionnement_id) : null;
    const parentUnitPrice = parentTier ? Number(parentTier.prix_vente_conditionnement) || 0 : safeDetail;
    const suggested = Math.round((t.quantite_par_parent || 1) * parentUnitPrice);
    return { ...t, prix_vente_conditionnement: suggested };
  });
}

export function getProductConditionnements(product: any): ProduitConditionnement[] {
  if (!product) return [];
  const rawList = Array.isArray(product.conditionnements)
    ? product.conditionnements
    : Array.isArray(product.produit_conditionnements)
    ? product.produit_conditionnements
    : [];

  const detailPrice = getProductDetailPrice(product);
  const normalized: ProduitConditionnement[] = rawList
    .filter((c: any) => c && Number(c.quantite_unite_base_totale ?? c.quantite_unite_base ?? c.quantite_par_parent) > 0)
    .map((c: any, idx: number) => {
      const qParParent = Math.max(1, Math.floor(Number(c.quantite_par_parent ?? c.quantite_unite_base) || 1));
      const qtyBase = Math.max(1, Math.floor(Number(c.quantite_unite_base_totale ?? c.quantite_unite_base ?? qParParent) || 1));
      const packPrice =
        c.prix_vente_conditionnement !== undefined && c.prix_vente_conditionnement !== ''
          ? Math.max(0, Number(c.prix_vente_conditionnement) || 0)
          : qtyBase * detailPrice;
      return {
        id: String(c.id || `cond_${idx}_${c.type_conditionnement_id || 'pack'}`),
        produit_id: product.id,
        type_conditionnement_id: String(c.type_conditionnement_id || 'cond_boite'),
        type_conditionnement_label: String(c.type_conditionnement_label || 'Boîte').trim(),
        parent_conditionnement_id: c.parent_conditionnement_id || null,
        quantite_par_parent: qParParent,
        quantite_unite_base_totale: qtyBase,
        quantite_unite_base: qtyBase,
        prix_vente_conditionnement: packPrice,
      };
    });

  // Backward-compatibility bridge for legacy products that only had `quantityPerBox > 1`
  if (normalized.length === 0 && Number(product.quantityPerBox) > 1) {
    const q = Math.floor(Number(product.quantityPerBox));
    normalized.push({
      id: `legacy_box_${product.id || 'item'}`,
      produit_id: product.id,
      type_conditionnement_id: 'cond_boite',
      type_conditionnement_label: 'Boîte',
      parent_conditionnement_id: null,
      quantite_par_parent: q,
      quantite_unite_base_totale: q,
      quantite_unite_base: q,
      prix_vente_conditionnement: q * detailPrice,
    });
  }

  return recalculateConditionnementsHierarchy(normalized, detailPrice).sort(
    (a, b) => a.quantite_unite_base - b.quantite_unite_base
  );
}

export function getDispensationUnitOptions(product: any): DispensationUnitOption[] {
  const baseLabel = getProductBaseUnitLabel(product);
  const detailPrice = getProductDetailPrice(product);
  const options: DispensationUnitOption[] = [
    {
      key: 'BASE',
      isBase: true,
      typeConditionnementId: 'cond_unite_base',
      label: `Unité de base (${baseLabel})`,
      shortLabel: baseLabel,
      quantiteUniteBase: 1,
      prixUnitaire: detailPrice,
    },
  ];

  const packs = getProductConditionnements(product);
  const byId = new Map(packs.map((p) => [p.id, p]));
  packs.forEach((p) => {
    const parent = p.parent_conditionnement_id ? byId.get(p.parent_conditionnement_id) : null;
    const totalBase = p.quantite_unite_base_totale ?? p.quantite_unite_base;
    const chainHint =
      parent && p.quantite_par_parent
        ? `${p.quantite_par_parent} ${pluralizeUnitFr(parent.type_conditionnement_label, p.quantite_par_parent)} = ${totalBase} ${pluralizeUnitFr(baseLabel, totalBase)}`
        : `${totalBase} ${pluralizeUnitFr(baseLabel, totalBase)}`;

    options.push({
      key: p.id,
      isBase: false,
      typeConditionnementId: p.type_conditionnement_id,
      label: `${p.type_conditionnement_label} (${chainHint})`,
      shortLabel: p.type_conditionnement_label,
      quantiteUniteBase: totalBase,
      prixUnitaire: p.prix_vente_conditionnement,
    });
  });

  return options;
}

export function calculateDispensationLine(
  product: any,
  unitKey: string,
  qtySelectedRaw: number
): DispensationLineCalculation {
  const options = getDispensationUnitOptions(product);
  const unitOption = options.find((o) => o.key === unitKey) || options[0];
  const qtySelected = Math.max(1, Math.floor(Number(qtySelectedRaw) || 1));
  const totalBaseUnits = qtySelected * unitOption.quantiteUniteBase;
  const lineTotal = Math.round(qtySelected * unitOption.prixUnitaire);
  const availableBaseStock = getProductBaseStock(product);
  const baseUnitLabel = getProductBaseUnitLabel(product);
  const productName = String(product?.name || product?.nom || 'Produit').trim();

  const formattedLineLabel = unitOption.isBase
    ? `${productName} — ${qtySelected} ${pluralizeUnitFr(baseUnitLabel, qtySelected)}`
    : `${productName} — ${qtySelected} ${pluralizeUnitFr(unitOption.shortLabel, qtySelected)} (${totalBaseUnits} ${pluralizeUnitFr(baseUnitLabel, totalBaseUnits)})`;

  return {
    qtySelected,
    unitOption,
    totalBaseUnits,
    unitPrice: unitOption.prixUnitaire,
    lineTotal,
    availableBaseStock,
    isInsufficient: totalBaseUnits > availableBaseStock,
    formattedLineLabel,
  };
}

/**
 * Formats stock with smart cascade remainder breakdown (e.g. `1 Carton + 1 Boîte + 20 Comprimés`)
 * and a base-unit sub-label (`650 Comprimés`), honoring either a toolbar view switcher override
 * (`'BASE'`, `'DEFAULT'`, or a `type_conditionnement_id` / `conditionnement.id`) or the product's
 * configured `affichage_conditionnement_id`.
 */
export function formatHumanReadableStock(
  product: any,
  displayOverride: string = 'DEFAULT'
): StockBreakdownDisplay {
  const baseCount = getProductBaseStock(product);
  const baseUnitLabel = getProductBaseUnitLabel(product);
  const thresholdBase = getProductAlertThreshold(product);
  const isOutOfStock = baseCount <= 0;
  const isLowStock = baseCount <= thresholdBase;
  const baseText = `${baseCount} ${pluralizeUnitFr(baseUnitLabel, baseCount)}`;

  if (baseCount === 0 || displayOverride === 'BASE') {
    return {
      baseCount,
      baseUnitLabel,
      thresholdBase,
      isOutOfStock,
      isLowStock,
      primaryText: baseText,
      subLabelText: '',
      packBreakdownText: '',
      fullText: baseText,
    };
  }

  const allPacks = getProductConditionnements(product)
    .filter((p) => p.quantite_unite_base > 1)
    .sort((a, b) => b.quantite_unite_base - a.quantite_unite_base);

  if (allPacks.length === 0) {
    return {
      baseCount,
      baseUnitLabel,
      thresholdBase,
      isOutOfStock,
      isLowStock,
      primaryText: baseText,
      subLabelText: '',
      packBreakdownText: '',
      fullText: baseText,
    };
  }

  // Determine the top-level target packaging tier to start cascade breakdown from
  const requestedId =
    displayOverride !== 'DEFAULT'
      ? displayOverride
      : product?.affichage_conditionnement_id || null;

  if (requestedId === 'BASE') {
    return {
      baseCount,
      baseUnitLabel,
      thresholdBase,
      isOutOfStock,
      isLowStock,
      primaryText: baseText,
      subLabelText: '',
      packBreakdownText: '',
      fullText: baseText,
    };
  }

  let selectedTopTier: ProduitConditionnement | undefined;
  if (requestedId) {
    selectedTopTier = allPacks.find(
      (p) =>
        p.id === requestedId ||
        p.type_conditionnement_id === requestedId ||
        p.type_conditionnement_label.toLowerCase() === requestedId.toLowerCase()
    );
  }

  // Build cascade descending tiers starting at selectedTopTier (if chosen) or all tiers <= baseCount
  const cascadeTiers = selectedTopTier
    ? allPacks.filter((p) => p.quantite_unite_base <= selectedTopTier!.quantite_unite_base)
    : allPacks;

  let remaining = baseCount;
  const parts: string[] = [];

  for (const tier of cascadeTiers) {
    if (remaining >= tier.quantite_unite_base) {
      const count = Math.floor(remaining / tier.quantite_unite_base);
      remaining = remaining % tier.quantite_unite_base;
      parts.push(`${count} ${pluralizeUnitFr(tier.type_conditionnement_label, count)}`);
    }
  }

  if (parts.length === 0) {
    return {
      baseCount,
      baseUnitLabel,
      thresholdBase,
      isOutOfStock,
      isLowStock,
      primaryText: baseText,
      subLabelText: '',
      packBreakdownText: '',
      fullText: baseText,
    };
  }

  if (remaining > 0) {
    parts.push(`${remaining} ${pluralizeUnitFr(baseUnitLabel, remaining)}`);
  }

  const cascadeText = parts.join(' + ');

  return {
    baseCount,
    baseUnitLabel,
    thresholdBase,
    isOutOfStock,
    isLowStock,
    primaryText: cascadeText,
    subLabelText: baseText,
    packBreakdownText: cascadeText,
    fullText: `${cascadeText} (${baseText})`,
  };
}

/**
 * Real-time subscription to tenant-scoped `formes_produits` with built-in defaults fallback.
 */
export function subscribeFormesProduits(
  activeTenantId: string,
  callback: (formes: FormeProduit[]) => void
): () => void {
  return onSnapshot(
    collection(db, 'formes_produits'),
    (snap) => {
      const tenantDocs = snap.docs
        .map((d) => ({ id: d.id, ...(d.data() as any) } as FormeProduit))
        .filter((f) => belongsToTenant(f, activeTenantId));
      if (tenantDocs.length > 0) {
        callback(tenantDocs.sort((a, b) => a.nom.localeCompare(b.nom)));
      } else {
        callback(DEFAULT_FORMES_PRODUITS.map((d) => ({ ...d, hospital_id: activeTenantId })));
      }
    },
    () => {
      callback(DEFAULT_FORMES_PRODUITS.map((d) => ({ ...d, hospital_id: activeTenantId })));
    }
  );
}

/**
 * Real-time subscription to tenant-scoped `types_conditionnement` with built-in defaults fallback.
 */
export function subscribeTypesConditionnement(
  activeTenantId: string,
  callback: (types: TypeConditionnement[]) => void
): () => void {
  return onSnapshot(
    collection(db, 'types_conditionnement'),
    (snap) => {
      const tenantDocs = snap.docs
        .map((d) => ({ id: d.id, ...(d.data() as any) } as TypeConditionnement))
        .filter((t) => belongsToTenant(t, activeTenantId));
      if (tenantDocs.length > 0) {
        callback(
          tenantDocs.sort((a, b) => {
            if (a.isBaseUnit && !b.isBaseUnit) return -1;
            if (!a.isBaseUnit && b.isBaseUnit) return 1;
            return a.nom.localeCompare(b.nom);
          })
        );
      } else {
        callback(DEFAULT_TYPES_CONDITIONNEMENT.map((d) => ({ ...d, hospital_id: activeTenantId })));
      }
    },
    () => {
      callback(DEFAULT_TYPES_CONDITIONNEMENT.map((d) => ({ ...d, hospital_id: activeTenantId })));
    }
  );
}

export async function seedDefaultFormesAndConditionnements(
  activeTenantId: string,
  user: any,
  establishment: any
): Promise<void> {
  const now = new Date().toISOString();
  const [fSnap, cSnap] = await Promise.all([
    getDocs(collection(db, 'formes_produits')),
    getDocs(collection(db, 'types_conditionnement')),
  ]);
  const hasFormes = fSnap.docs.some((d) => belongsToTenant(d.data(), activeTenantId));
  const hasConds = cSnap.docs.some((d) => belongsToTenant(d.data(), activeTenantId));

  const tasks: Promise<any>[] = [];
  if (!hasFormes) {
    DEFAULT_FORMES_PRODUITS.forEach((f) => {
      const docId = `${activeTenantId}_${f.id}`;
      tasks.push(
        setDoc(
          doc(db, 'formes_produits', docId),
          sanitizeData(stampTenantData({ ...f, id: docId, createdAt: now }, user, establishment))
        )
      );
    });
  }
  if (!hasConds) {
    DEFAULT_TYPES_CONDITIONNEMENT.forEach((c) => {
      const docId = `${activeTenantId}_${c.id}`;
      tasks.push(
        setDoc(
          doc(db, 'types_conditionnement', docId),
          sanitizeData(stampTenantData({ ...c, id: docId, createdAt: now }, user, establishment))
        )
      );
    });
  }
  if (tasks.length > 0) {
    await Promise.all(tasks);
  }
}

export async function saveFormeProduit(
  forme: Partial<FormeProduit>,
  activeTenantId: string,
  user: any,
  establishment: any
): Promise<void> {
  const now = new Date().toISOString();
  const id = forme.id || `${activeTenantId}_forme_${Date.now()}`;
  await setDoc(
    doc(db, 'formes_produits', id),
    sanitizeData(
      stampTenantData(
        {
          id,
          nom: String(forme.nom || '').trim(),
          unite_base_suggeree: String(forme.unite_base_suggeree || forme.nom || 'Unité').trim(),
          description: forme.description || '',
          createdAt: forme.createdAt || now,
          updatedAt: now,
        },
        user,
        establishment
      )
    ),
    { merge: true }
  );
}

export async function deleteFormeProduit(id: string): Promise<void> {
  await deleteDoc(doc(db, 'formes_produits', id));
}

export async function saveTypeConditionnement(
  condType: Partial<TypeConditionnement>,
  activeTenantId: string,
  user: any,
  establishment: any
): Promise<void> {
  const now = new Date().toISOString();
  const id = condType.id || `${activeTenantId}_cond_${Date.now()}`;
  await setDoc(
    doc(db, 'types_conditionnement', id),
    sanitizeData(
      stampTenantData(
        {
          id,
          nom: String(condType.nom || '').trim(),
          isBaseUnit: Boolean(condType.isBaseUnit),
          quantite_defaut: Math.max(1, Math.floor(Number(condType.quantite_defaut) || 1)),
          description: condType.description || '',
          createdAt: condType.createdAt || now,
          updatedAt: now,
        },
        user,
        establishment
      )
    ),
    { merge: true }
  );
}

export async function deleteTypeConditionnement(id: string): Promise<void> {
  await deleteDoc(doc(db, 'types_conditionnement', id));
}

export function isConsommableProduct(product: any): boolean {
  if (!product) return false;
  if (product.isConsommable === true) return true;
  const cat = String(product.categorie || product.category || product.type || '').trim().toLowerCase();
  const forme = String(product.forme_label || product.forme || product.formeGalenique || '').trim().toLowerCase();
  const fam = String(product.family || product.classeTherapeutique || product.famille || '').trim().toLowerCase();
  if (cat.includes('consommable') || forme.includes('consommable') || fam.includes('consommable')) {
    return true;
  }
  const name = String(product.name || product.nomCommercial || product.nom || '').trim().toLowerCase();
  return /^(seringue|compresse|gant|cath[ée]ter|perfuseur|transfuseur|bande|coton|sparadrap|aiguille|sonde|masque|epicr[âa]nienne|intranule|bistouri|abaisse)/i.test(
    name
  );
}

export function computePosologySuggestedQty(
  posologyText?: string,
  durationText?: string,
  baseUnitLabel = 'Unité'
): { qty: number; label: string } | null {
  const combined = `${posologyText || ''} ${durationText || ''}`.trim();
  if (!combined) return null;

  const doseMatch = combined.match(/(\d+(?:[.,]\d+)?)\s*(?:cp|comprim[ée]s?|g[ée]lules?|sachets?|ampoules?|cuill[èe]res?|gouttes?|unit[ée]s?|flacons?)?/i);
  const freqMatch = combined.match(/(\d+)\s*(?:fois\s*(?:par|\/)\s*j(?:our)?|x\s*\/?\s*j|\/\s*j)/i);
  const durMatch = combined.match(/(\d+)\s*(?:j(?:ours?)?|days?)/i);

  const dose = doseMatch ? parseFloat(doseMatch[1].replace(',', '.')) : 0;
  let freq = freqMatch ? parseInt(freqMatch[1], 10) : 0;
  if (!freq) {
    const hasMatin = /matin/i.test(combined);
    const hasMidi = /midi/i.test(combined);
    const hasSoir = /soir/i.test(combined);
    const parts = [hasMatin, hasMidi, hasSoir].filter(Boolean).length;
    if (parts > 0) freq = parts;
  }
  const days = durMatch ? parseInt(durMatch[1], 10) : 0;

  if (dose > 0 && freq > 0 && days > 0) {
    const qty = Math.max(1, Math.ceil(dose * freq * days));
    return { qty, label: `${qty} ${pluralizeUnitFr(baseUnitLabel, qty)}` };
  }
  return null;
}
