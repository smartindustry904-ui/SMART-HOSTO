export type PartenaireType = 'Assurance' | 'Entreprise' | 'ONG' | 'Mutuelle' | 'Autre';

export type PartenaireStatut = 'ACTIF' | 'INACTIF';

export type PartenaireModeAvantage = 'REMISE_DIRECTE' | 'PRISE_EN_CHARGE';

export type PartenaireModuleCode =
  | 'CONSULTATION'
  | 'SOINS_INFIRMIERS'
  | 'LABORATOIRE'
  | 'PHARMACIE'
  | 'HOSPITALISATION'
  | 'MATERNITE'
  | 'URGENCES';

export const PARTENAIRE_MODULES: { code: PartenaireModuleCode; label: string; shortLabel: string }[] = [
  { code: 'CONSULTATION', label: 'Consultation', shortLabel: 'Consult.' },
  { code: 'SOINS_INFIRMIERS', label: 'Soins Infirmiers', shortLabel: 'Soins' },
  { code: 'LABORATOIRE', label: 'Laboratoire', shortLabel: 'Labo' },
  { code: 'PHARMACIE', label: 'Pharmacie', shortLabel: 'Pharmacie' },
  { code: 'HOSPITALISATION', label: 'Hospitalisation', shortLabel: 'Hospi.' },
  { code: 'MATERNITE', label: 'Maternité', shortLabel: 'Maternité' },
  { code: 'URGENCES', label: 'Urgences', shortLabel: 'Urgences' },
];

export type AvantageNiveau = 'GLOBAL' | 'MODULE' | 'ACTE';

export interface Partenaire {
  id: string;
  hospital_id: string;
  nom: string;
  code_partenaire: string;
  type_partenaire: PartenaireType;
  contact_nom?: string;
  telephone?: string;
  email?: string;
  date_debut_convention: string; // YYYY-MM-DD
  date_fin_convention: string; // YYYY-MM-DD
  statut: PartenaireStatut;
  mode_avantage: PartenaireModeAvantage;
  /** Default global percentage (0-100) */
  global_rate_pct: number;
  /** True if admin enabled per-module / per-act overrides */
  use_granular_rules: boolean;
  notes?: string;
  createdAt: string;
  updatedAt: string;
}

export interface PartenaireAvantageRule {
  id: string;
  hospital_id: string;
  partenaire_id: string;
  niveau: AvantageNiveau;
  module_code?: PartenaireModuleCode;
  acte_id?: string;
  acte_label?: string;
  /** 0 to 100 (0 explicitly excludes an act from an otherwise covered module) */
  pourcentage_avantage: number;
  createdAt?: string;
  updatedAt?: string;
}

export interface PartnerPricingBreakdown {
  partenaire_id: string;
  partenaire_nom: string;
  partenaire_code?: string;
  mode_avantage: PartenaireModeAvantage;
  module_code: PartenaireModuleCode;
  acte_id?: string;
  prix_unitaire_initial: number;
  taux_avantage_applique: number; // 0..100
  montant_avantage: number;
  net_a_payer_patient: number;
  rule_source: 'ACTE' | 'MODULE' | 'GLOBAL' | 'NONE';
}

export interface PartenaireCreanceRecord {
  id: string;
  hospital_id: string;
  partenaire_id: string;
  partenaire_nom: string;
  patient_id: string;
  patient_name: string;
  partenaire_matricule?: string;
  visite_id?: string;
  payment_request_id?: string;
  transaction_id?: string;
  module_code: PartenaireModuleCode;
  service_label: string;
  montant_brut: number;
  taux_avantage: number;
  montant_partenaire: number;
  net_patient: number;
  statut: 'A_FACTURER' | 'FACTURE' | 'REGLE';
  createdAt: string;
  updatedAt?: string;
}
