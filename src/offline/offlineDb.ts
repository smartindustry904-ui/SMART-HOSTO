import Dexie, { Table } from 'dexie';

export interface OfflineEntityRow {
  pk: string; // `${hospital_id}::${id}` for strict multi-tenant partitioning
  id: string;
  hospital_id: string;
  source_collection: string;
  updated_at: string;
  data: Record<string, any>;
}

export type OfflineOutboxAction = 'SET' | 'UPDATE' | 'DELETE';

export interface OfflineOutboxRecord {
  seq?: number; // Auto-increment FIFO ordering
  mutation_id: string; // UUID idempotency key
  hospital_id: string;
  user_id: string;
  entity: string;
  collectionName: string;
  docId: string;
  action: OfflineOutboxAction;
  payload?: Record<string, any>;
  status: 'PENDING' | 'SYNCING' | 'FAILED';
  retries: number;
  lastError?: string;
  created_at: string;
}

export interface OfflineSyncMeta {
  key: string;
  value: string;
  updated_at: string;
}

export interface OfflineHospitalBrandingRow {
  hospital_id: string;
  name: string;
  slogan?: string;
  address?: string;
  phone?: string;
  email?: string;
  taxId?: string;
  city?: string;
  country?: string;
  website?: string;
  bankInfo?: string;
  invoiceFooter?: string;
  logo_url?: string;
  logo_base64?: string;
  thermalLogoMonochrome?: boolean;
  autoPrintOrientation?: boolean;
  whatsappOrientationMode?: 'MANUAL' | 'AUTO';
  whatsappReceiptMode?: 'MANUAL' | 'AUTO';
  printAccentColor?: string;
  printFontFamily?: 'MONO' | 'SANS' | 'SERIF' | 'MODERN';
  updated_at: string;
}

export interface OfflineClinicalPhraseRow {
  id: string; // `${hospital_id}::${domain}::${normalizedKey}`
  hospital_id: string;
  domain: string;
  text: string;
  lowerText: string;
  usageCount: number;
  updated_at: string;
}

export class SmartHostoOfflineDB extends Dexie {
  patients!: Table<OfflineEntityRow, string>;
  visites!: Table<OfflineEntityRow, string>;
  referentiels!: Table<OfflineEntityRow, string>;
  produits_pharmacie!: Table<OfflineEntityRow, string>;
  produit_conditionnements!: Table<OfflineEntityRow, string>;
  chambres_lits!: Table<OfflineEntityRow, string>;
  partenaires!: Table<OfflineEntityRow, string>;
  partenaire_avantages!: Table<OfflineEntityRow, string>;
  factures!: Table<OfflineEntityRow, string>;
  lignes_facture!: Table<OfflineEntityRow, string>;
  soins_planning!: Table<OfflineEntityRow, string>;
  labo_demandes!: Table<OfflineEntityRow, string>;
  user_permissions!: Table<OfflineEntityRow, string>;
  hospital_branding!: Table<OfflineHospitalBrandingRow, string>;
  clinical_phrases!: Table<OfflineClinicalPhraseRow, string>;
  tickets_pharmacie!: Table<OfflineEntityRow, string>;
  offline_outbox!: Table<OfflineOutboxRecord, number>;
  sync_meta!: Table<OfflineSyncMeta, string>;

  constructor() {
    super('SmartHostoOfflineDB');
    this.version(1).stores({
      patients: '&pk, id, hospital_id, source_collection, updated_at',
      visites: '&pk, id, hospital_id, source_collection, updated_at',
      referentiels: '&pk, id, hospital_id, source_collection, updated_at',
      produits_pharmacie: '&pk, id, hospital_id, source_collection, updated_at',
      produit_conditionnements: '&pk, id, hospital_id, source_collection, updated_at',
      chambres_lits: '&pk, id, hospital_id, source_collection, updated_at',
      partenaires: '&pk, id, hospital_id, source_collection, updated_at',
      partenaire_avantages: '&pk, id, hospital_id, source_collection, updated_at',
      factures: '&pk, id, hospital_id, source_collection, updated_at',
      lignes_facture: '&pk, id, hospital_id, source_collection, updated_at',
      soins_planning: '&pk, id, hospital_id, source_collection, updated_at',
      labo_demandes: '&pk, id, hospital_id, source_collection, updated_at',
      user_permissions: '&pk, id, hospital_id, source_collection, updated_at',
      offline_outbox: '++seq, &mutation_id, hospital_id, status, created_at',
      sync_meta: '&key, updated_at',
    });
    this.version(2).stores({
      hospital_branding: '&hospital_id, updated_at',
    });
    this.version(3).stores({
      clinical_phrases: '&id, hospital_id, domain, lowerText, usageCount, updated_at',
    });
    this.version(4).stores({
      tickets_pharmacie: '&pk, id, hospital_id, source_collection, updated_at',
    });
  }
}

export const offlineDb = new SmartHostoOfflineDB();

export type OfflineTableName =
  | 'patients'
  | 'visites'
  | 'referentiels'
  | 'produits_pharmacie'
  | 'produit_conditionnements'
  | 'chambres_lits'
  | 'partenaires'
  | 'partenaire_avantages'
  | 'factures'
  | 'lignes_facture'
  | 'soins_planning'
  | 'labo_demandes'
  | 'user_permissions'
  | 'tickets_pharmacie';

export const COLLECTION_TO_OFFLINE_TABLE: Record<string, OfflineTableName> = {
  patients: 'patients',
  visites: 'visites',
  service_queues: 'visites',
  medical_acts: 'referentiels',
  hospital_services: 'referentiels',
  formes_produits: 'referentiels',
  types_conditionnement: 'referentiels',
  hospital_consumables: 'referentiels',
  pharmacy_inventory: 'produits_pharmacie',
  produit_conditionnements: 'produit_conditionnements',
  rooms: 'chambres_lits',
  beds: 'chambres_lits',
  inpatient_records: 'chambres_lits',
  partenaires: 'partenaires',
  partenaire_avantages: 'partenaire_avantages',
  payment_requests: 'factures',
  cashier_transactions: 'factures',
  nursing_acts: 'soins_planning',
  lab_requests: 'labo_demandes',
  hospital_users: 'user_permissions',
  custom_roles: 'user_permissions',
  tickets_pharmacie: 'tickets_pharmacie',
};
