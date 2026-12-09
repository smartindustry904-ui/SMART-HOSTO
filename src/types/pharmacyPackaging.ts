export interface FormeProduit {
  id: string;
  hospital_id?: string;
  nom: string;
  unite_base_suggeree: string;
  description?: string;
  isDefault?: boolean;
  createdAt?: string;
}

export interface TypeConditionnement {
  id: string;
  hospital_id?: string;
  nom: string;
  isBaseUnit?: boolean;
  quantite_defaut?: number;
  description?: string;
  isDefault?: boolean;
  createdAt?: string;
}

export interface ProduitConditionnement {
  id: string;
  produit_id?: string;
  type_conditionnement_id: string;
  type_conditionnement_label: string;
  /** null/undefined = based directly on unite_base; otherwise ID of another ProduitConditionnement of the same product */
  parent_conditionnement_id?: string | null;
  /** Quantity of parent units in 1 of this packaging (e.g. 20 if 1 Carton = 20 Boîtes) */
  quantite_par_parent?: number;
  /** Computed recursive total in base units (e.g. 600 Comprimés) — kept in sync with quantite_unite_base */
  quantite_unite_base_totale?: number;
  quantite_unite_base: number;
  prix_vente_conditionnement: number;
}

export interface DispensationUnitOption {
  key: string; // 'BASE' or conditionnement.id
  isBase: boolean;
  typeConditionnementId: string;
  label: string; // e.g., "Carton (20 Boîtes = 600 Comprimés)"
  shortLabel: string; // e.g., "Carton" or "Comprimé"
  quantiteUniteBase: number;
  prixUnitaire: number; // Price per selected unit/pack in CFA
}

export interface DispensationLineCalculation {
  qtySelected: number;
  unitOption: DispensationUnitOption;
  totalBaseUnits: number;
  unitPrice: number;
  lineTotal: number;
  availableBaseStock: number;
  isInsufficient: boolean;
  formattedLineLabel: string;
}

export interface StockBreakdownDisplay {
  baseCount: number;
  baseUnitLabel: string;
  thresholdBase: number;
  isOutOfStock: boolean;
  isLowStock: boolean;
  primaryText: string; // e.g., "1 Carton + 1 Boîte + 20 Comprimés" or "650 Comprimés"
  subLabelText: string; // e.g., "650 Comprimés" (subtle base-unit sub-label when viewed in packs)
  packBreakdownText: string; // e.g., "1 Carton + 1 Boîte + 20 Comprimés"
  fullText: string; // e.g., "1 Carton + 1 Boîte + 20 Comprimés (650 Comprimés)"
}
