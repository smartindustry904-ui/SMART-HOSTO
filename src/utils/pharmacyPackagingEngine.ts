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

export function getProductConditionnements(product: any): ProduitConditionnement[] {
  if (!product) return [];
  const rawList = Array.isArray(product.conditionnements)
    ? product.conditionnements
    : Array.isArray(product.produit_conditionnements)
    ? product.produit_conditionnements
    : [];

  const normalized: ProduitConditionnement[] = rawList
    .filter((c: any) => c && Number(c.quantite_unite_base) > 0)
    .map((c: any, idx: number) => {
      const qty = Math.max(1, Math.floor(Number(c.quantite_unite_base) || 1));
      const detailPrice = getProductDetailPrice(product);
      const packPrice =
        c.prix_vente_conditionnement !== undefined && c.prix_vente_conditionnement !== ''
          ? Math.max(0, Number(c.prix_vente_conditionnement) || 0)
          : qty * detailPrice;
      return {
        id: String(c.id || `cond_${idx}_${c.type_conditionnement_id || 'pack'}`),
        produit_id: product.id,
        type_conditionnement_id: String(c.type_conditionnement_id || 'cond_boite'),
        type_conditionnement_label: String(c.type_conditionnement_label || 'Boîte').trim(),
        quantite_unite_base: qty,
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
      quantite_unite_base: q,
      prix_vente_conditionnement: q * getProductDetailPrice(product),
    });
  }

  return normalized.sort((a, b) => a.quantite_unite_base - b.quantite_unite_base);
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
  packs.forEach((p) => {
    options.push({
      key: p.id,
      isBase: false,
      typeConditionnementId: p.type_conditionnement_id,
      label: `${p.type_conditionnement_label} (${p.quantite_unite_base} ${pluralizeUnitFr(baseLabel, p.quantite_unite_base)})`,
      shortLabel: p.type_conditionnement_label,
      quantiteUniteBase: p.quantite_unite_base,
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

export function formatHumanReadableStock(product: any): StockBreakdownDisplay {
  const baseCount = getProductBaseStock(product);
  const baseUnitLabel = getProductBaseUnitLabel(product);
  const thresholdBase = getProductAlertThreshold(product);
  const isOutOfStock = baseCount <= 0;
  const isLowStock = baseCount <= thresholdBase;
  const primaryText = `${baseCount} ${pluralizeUnitFr(baseUnitLabel, baseCount)}`;

  const packs = getProductConditionnements(product)
    .filter((p) => p.quantite_unite_base > 1)
    .sort((a, b) => b.quantite_unite_base - a.quantite_unite_base);

  if (packs.length === 0 || baseCount === 0) {
    return {
      baseCount,
      baseUnitLabel,
      thresholdBase,
      isOutOfStock,
      isLowStock,
      primaryText,
      packBreakdownText: '',
      fullText: primaryText,
    };
  }

  // Pick largest pack tier that divides into baseCount (or largest tier if >= 1 pack)
  const primaryPack = packs.find((p) => baseCount >= p.quantite_unite_base) || packs[packs.length - 1];
  const fullPacks = Math.floor(baseCount / primaryPack.quantite_unite_base);
  const remainder = baseCount % primaryPack.quantite_unite_base;

  if (fullPacks <= 0) {
    return {
      baseCount,
      baseUnitLabel,
      thresholdBase,
      isOutOfStock,
      isLowStock,
      primaryText,
      packBreakdownText: '',
      fullText: primaryText,
    };
  }

  const packPart = `${fullPacks} ${pluralizeUnitFr(primaryPack.type_conditionnement_label, fullPacks)}`;
  const remPart = remainder > 0 ? ` + ${remainder} ${pluralizeUnitFr(baseUnitLabel, remainder)}` : '';
  const packBreakdownText = `${packPart}${remPart}`;

  return {
    baseCount,
    baseUnitLabel,
    thresholdBase,
    isOutOfStock,
    isLowStock,
    primaryText,
    packBreakdownText,
    fullText: `${primaryText} (${packBreakdownText})`,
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
