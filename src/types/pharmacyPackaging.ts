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
  quantite_unite_base: number;
  prix_vente_conditionnement: number;
}

export interface DispensationUnitOption {
  key: string; // 'BASE' or conditionnement.id
  isBase: boolean;
  typeConditionnementId: string;
  label: string; // e.g., "Boîte (30 Comprimés)"
  shortLabel: string; // e.g., "Boîte" or "Comprimé"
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
  primaryText: string; // e.g., "155 Comprimés"
  packBreakdownText: string; // e.g., "5 Boîtes + 5 Comprimés" or ""
  fullText: string; // e.g., "155 Comprimés (5 Boîtes + 5 Comprimés)"
}
