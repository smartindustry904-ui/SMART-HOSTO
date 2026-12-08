import { useState, useEffect, useMemo } from 'react';
import { collection, onSnapshot } from 'firebase/firestore';
import { db } from '../firebase';
import { belongsToTenant } from './tenant';
import { resolveRoomTypeLabel } from './hospitalisation';
import { formatHumanReadableStock, getProductDetailPrice } from './pharmacyPackagingEngine';
import {
  LiveQueryEntity,
  LiveQuerySpec,
  StudioDocumentAttachment,
} from '../types/studioWorkspace';
import {
  generateExecutiveCsv,
  generateExecutiveExcel,
  generateExecutivePdf,
  generateExecutiveWord,
} from './executiveDocumentEngine';

// Strict allowlist mapping declarative entities -> Firestore collections
export const ENTITY_COLLECTIONS: Record<LiveQueryEntity, string[]> = {
  factures: ['cashier_transactions', 'payment_requests'],
  visites: ['service_queues', 'visites'],
  hospitalisations: ['inpatient_records', 'beds', 'rooms'],
  soins: ['nursing_acts'],
  labo_examens: ['lab_requests'],
  pharmacie_stock: ['pharmacy_inventory'],
  urgences: ['emergency_patients'],
  maternite: ['pregnancy_dossiers', 'maternity_deliveries'],
  comptabilite: ['cashier_transactions', 'expenses'],
  personnel: ['hospital_users'],
  patients: ['patients'],
  consultations: ['consultations'],
  ordonnances: ['pending_prescriptions'],
  dettes: ['dettes_patient'],
  services: ['hospital_services'],
  rendez_vous: ['appointments'],
  partenaires: ['partenaires', 'partenaire_creances'],
};

function num(v: any): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

function parseDate(rec: any): Date | null {
  const vals = [
    rec?.createdAt,
    rec?.created_at,
    rec?.date,
    rec?.date_paiement,
    rec?.timestamp,
    rec?.validatedAt,
    rec?.admissionDate,
    rec?.updatedAt,
  ];
  for (const v of vals) {
    if (!v) continue;
    if (typeof v === 'object' && typeof v.toDate === 'function') {
      const d = v.toDate();
      if (!isNaN(d.getTime())) return d;
    }
    if (v instanceof Date && !isNaN(v.getTime())) return v;
    if (typeof v === 'string' || typeof v === 'number') {
      const d = new Date(v);
      if (!isNaN(d.getTime())) return d;
    }
  }
  return null;
}

function normalizeRecord(
  entity: LiveQueryEntity,
  raw: any,
  sourceCol: string,
  roomsById?: Map<string, any>
): Record<string, any> {
  const d = parseDate(raw);
  const jour = d ? d.toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit' }) : 'N/A';

  switch (entity) {
    case 'factures': {
      const isTx = sourceCol === 'cashier_transactions';
      const montant = num(raw.amountPaid ?? raw.totalAmount ?? raw.amount);
      const exoneration = num(raw.exemptionAmount ?? raw.exoneration ?? 0);
      return {
        id: raw.id,
        patient: raw.patientName || raw.patient || 'Patient',
        service: raw.service || raw.department || raw.category || 'Général',
        agent: raw.cashierName || raw.agentName || raw.createdByName || 'Caissier',
        mode: raw.paymentMethod || raw.modePaiement || 'Espèces',
        statut: isTx ? 'PAYE' : String(raw.status || raw.statut || 'EN_ATTENTE').toUpperCase(),
        montant,
        exoneration,
        jour,
        _date: d,
      };
    }
    case 'visites':
      return {
        id: raw.id,
        patient: raw.patientName || `${raw.lastName || ''} ${raw.firstName || ''}`.trim() || 'Patient',
        service: raw.service || raw.queueName || raw.destination || 'Consultation',
        statut: String(raw.statut || raw.status || 'ACTIF').toUpperCase(),
        montant: num(raw.fee ?? raw.totalAmount ?? 0),
        jour,
        _date: d,
      };
    case 'hospitalisations':
      if (sourceCol === 'beds') {
        const st = String(raw.status || raw.statut || '').toUpperCase().trim();
        const occ =
          st === 'OCCUPIED' ||
          st === 'OCCUPE' ||
          st === 'OCCUPÉ' ||
          raw.occupied === true ||
          raw.isOccupied === true;
        const linkedRoom = raw.roomId && roomsById ? roomsById.get(raw.roomId) : undefined;
        const standing = resolveRoomTypeLabel(
          raw.roomType || linkedRoom?.roomType,
          raw.roomTypeLabel || linkedRoom?.roomTypeLabel || raw.standing || raw.wardName || raw.ward || 'Standard'
        );
        return {
          id: raw.id,
          patient: raw.patientName || raw.name || (occ ? 'Lit occupé' : 'Disponible'),
          service: standing,
          standing,
          standing_statut: `${standing} (${occ ? 'Occupé' : 'Libre'})`,
          chambre: raw.roomName || linkedRoom?.name || 'Chambre',
          statut: occ ? 'OCCUPE' : 'LIBRE',
          statutLabel: occ ? 'Lits occupés' : 'Lits libres',
          montant: num(raw.dailyRate ?? raw.tarifJournalier ?? raw.tarif_journalier ?? linkedRoom?.dailyRate ?? 0),
          jour,
          _date: d,
          _source: 'beds',
        };
      }
      return {
        id: raw.id,
        patient: raw.patientName || 'Patient',
        service: resolveRoomTypeLabel(raw.roomType, raw.roomTypeLabel || raw.service || 'Hospitalisation'),
        standing: resolveRoomTypeLabel(raw.roomType, raw.roomTypeLabel || 'Standard'),
        statut: String(raw.status || raw.statut || 'ADMITTED').toUpperCase(),
        montant: num(raw.totalStayCost ?? raw.totalFees ?? raw.dailyRate ?? 0),
        jour,
        _date: d,
        _source: 'inpatient_records',
      };
    case 'soins': {
      const st = String(raw.statut || raw.status || 'EN_ATTENTE').toUpperCase();
      const isLate = Boolean(raw.isLate || raw.enRetard || raw.slaStatus === 'LATE');
      return {
        id: raw.id,
        patient: raw.patientName || 'Patient',
        service: raw.originService || raw.service || 'Hospitalisation',
        agent: raw.executedBy || raw.infirmier || raw.nurseName || 'Infirmier(ère)',
        acte: raw.actName || raw.label || raw.soin || 'Soin',
        statut: st === 'FAIT' || st === 'DONE' ? (isLate ? 'RETARD' : 'FAIT') : 'EN_ATTENTE',
        montant: num(raw.price ?? raw.montant ?? 0),
        jour,
        _date: d,
      };
    }
    case 'labo_examens':
      return {
        id: raw.id,
        patient: raw.patientName || 'Patient',
        service: raw.examName || raw.testName || raw.label || 'Examen Labo',
        agent: raw.validatedBy || raw.technicianName || 'Laborantin',
        statut: String(raw.status || raw.statut || 'EN_ATTENTE').toUpperCase(),
        montant: num(raw.price ?? raw.amount ?? 0),
        jour,
        _date: d,
      };
    case 'pharmacie_stock': {
      const breakdown = formatHumanReadableStock(raw);
      const stock = breakdown.baseCount;
      const min = breakdown.thresholdBase;
      return {
        id: raw.id,
        patient: raw.name || raw.nom || 'Produit',
        service: raw.family || raw.category || raw.categorie || raw.famille || raw.type || 'Médicament',
        stock,
        stockLabel: breakdown.fullText,
        seuil: min,
        statut: breakdown.isOutOfStock ? 'RUPTURE' : breakdown.isLowStock ? 'CRITIQUE' : 'OK',
        montant: getProductDetailPrice(raw) * stock,
        jour,
        _date: d,
      };
    }
    case 'urgences':
      return {
        id: raw.id,
        patient: raw.patientName || raw.name || 'Patient Urgence',
        service: String(raw.triageLevel || raw.gravite || 'Standard'),
        statut: String(raw.status || raw.statut || 'ACTIF').toUpperCase(),
        montant: 1,
        jour,
        _date: d,
      };
    case 'maternite':
      return {
        id: raw.id,
        patient: raw.patientName || raw.name || 'Patiente',
        service: sourceCol === 'maternity_deliveries' ? 'Accouchement' : 'Suivi CPN',
        statut: String(raw.status || raw.statut || 'ACTIF').toUpperCase(),
        montant: 1,
        jour,
        _date: d,
      };
    case 'comptabilite': {
      const isExp = sourceCol === 'expenses';
      const montant = num(raw.amountPaid ?? raw.totalAmount ?? raw.amount ?? raw.montant);
      return {
        id: raw.id,
        patient: isExp ? (raw.description || raw.label || 'Dépense') : (raw.patientName || 'Recette Caisse'),
        service: isExp ? (raw.category || 'Charges') : (raw.service || 'Recettes'),
        statut: isExp ? 'DEPENSE' : 'RECETTE',
        montant,
        jour,
        _date: d,
      };
    }
    case 'personnel': {
      const roleRaw = String(raw.role || (Array.isArray(raw.roles) ? raw.roles[0] : '') || 'STAFF').toUpperCase();
      const stRaw = String(raw.status || raw.statut || 'ACTIF').toUpperCase();
      const isInactive = stRaw === 'INACTIVE' || stRaw === 'INACTIF' || stRaw === 'DISABLED' || raw.active === false;
      const displayName = raw.name || raw.fullName || raw.username || 'Membre';
      return {
        id: raw.id,
        nom: displayName,
        patient: displayName,
        role: roleRaw,
        service: raw.department || raw.service || raw.profession || roleRaw,
        profession: raw.profession || raw.specialty || '—',
        telephone: raw.phone || raw.telephone || '—',
        statut: isInactive ? 'INACTIF' : 'ACTIF',
        montant: 1,
        jour,
        _date: d,
      };
    }
    case 'patients': {
      const fullName =
        raw.fullName ||
        raw.name ||
        `${raw.lastName || raw.nom || ''} ${raw.firstName || raw.prenom || ''}`.trim() ||
        'Patient';
      return {
        id: raw.id,
        nom: fullName,
        patient: fullName,
        dossier: raw.dmeId || raw.dossierNumber || raw.code || raw.id?.slice(0, 8) || '—',
        sexe: raw.gender || raw.sexe || '—',
        telephone: raw.phone || raw.telephone || '—',
        service: raw.partenaireNom || raw.insuranceName || 'Particulier',
        statut: String(raw.status || raw.statut || 'ACTIF').toUpperCase(),
        montant: 1,
        jour,
        _date: d,
      };
    }
    case 'consultations': {
      return {
        id: raw.id,
        patient: raw.patientName || `${raw.lastName || ''} ${raw.firstName || ''}`.trim() || 'Patient',
        agent: raw.doctorName || raw.medecin || raw.practitionerName || 'Médecin',
        service: raw.specialty || raw.service || 'Médecine Générale',
        motif: raw.diagnosis || raw.diagnostic || raw.reason || raw.motif || '—',
        statut: String(raw.status || raw.statut || 'TERMINE').toUpperCase(),
        montant: num(raw.fee ?? raw.price ?? raw.montant ?? 0),
        jour,
        _date: d,
      };
    }
    case 'ordonnances': {
      const itemsCount = Array.isArray(raw.items) ? raw.items.length : Array.isArray(raw.medications) ? raw.medications.length : 0;
      return {
        id: raw.id,
        patient: raw.patientName || 'Patient',
        agent: raw.doctorName || raw.prescribedBy || 'Médecin',
        service: itemsCount > 0 ? `${itemsCount} médicament(s)` : (raw.service || 'Pharmacie'),
        montant: num(raw.totalAmount ?? raw.amount ?? raw.montant ?? 0),
        statut: String(raw.status || raw.statut || 'EN_ATTENTE').toUpperCase(),
        jour,
        _date: d,
      };
    }
    case 'dettes': {
      const total = num(raw.totalAmount ?? raw.montantInitial ?? raw.amount ?? 0);
      const reste = num(raw.remainingAmount ?? raw.montantRestant ?? raw.balance ?? total);
      return {
        id: raw.id,
        patient: raw.patientName || 'Patient',
        service: raw.service || raw.reason || 'Facturation',
        montant: reste,
        total,
        statut: reste <= 0 ? 'SOLDE' : String(raw.status || raw.statut || 'IMPAYE').toUpperCase(),
        jour,
        _date: d,
      };
    }
    case 'services': {
      const isAct = raw.status !== 'inactive' && raw.is_active !== false;
      return {
        id: raw.id,
        nom: raw.name || raw.nom || raw.label || 'Service',
        patient: raw.name || raw.nom || raw.label || 'Service',
        service: raw.category || raw.categorie || raw.department || 'Clinique',
        montant: num(raw.price ?? raw.tarif ?? raw.consultationFee ?? 0),
        statut: isAct ? 'ACTIF' : 'INACTIF',
        jour,
        _date: d,
      };
    }
    case 'rendez_vous': {
      const canal = (raw.source === 'WHATSAPP_INTERACTIVE' || raw.source === 'WHATSAPP' || raw.channel === 'WHATSAPP')
        ? 'WhatsApp'
        : 'Accueil';
      return {
        id: raw.id,
        patient: raw.patientName || raw.name || 'Patient',
        service: raw.service || raw.specialty || raw.department || 'Consultation',
        agent: raw.doctorName || raw.medecin || '—',
        canal,
        dateRdv: [raw.date, raw.time].filter(Boolean).join(' ') || jour,
        statut: String(raw.status || raw.statut || 'PLANIFIE').toUpperCase(),
        montant: 1,
        jour,
        _date: d,
      };
    }
    case 'partenaires': {
      if (sourceCol === 'partenaire_creances') {
        return {
          id: raw.id,
          nom: raw.partenaireNom || raw.partnerName || 'Partenaire',
          patient: raw.patientName || raw.partenaireNom || 'Créance',
          service: raw.moduleCode || raw.service || 'Convention',
          montant: num(raw.montantPriseEnCharge ?? raw.amount ?? raw.montant ?? 0),
          statut: String(raw.statut || raw.status || 'EN_ATTENTE').toUpperCase(),
          jour,
          _date: d,
          _source: 'partenaire_creances',
        };
      }
      return {
        id: raw.id,
        nom: raw.nom || raw.name || 'Partenaire',
        patient: raw.nom || raw.name || 'Partenaire',
        service: raw.type_partenaire || raw.type || 'Assurance',
        mode: raw.mode_avantage === 'PRISE_EN_CHARGE' ? 'Prise en charge' : 'Remise directe',
        montant: num(raw.taux_global ?? raw.globalRate ?? 0),
        statut: String(raw.statut || raw.status || 'ACTIF').toUpperCase(),
        jour,
        _date: d,
        _source: 'partenaires',
      };
    }
  }
}

export interface LiveQueryResult {
  primaryValue: number;
  primaryLabel: string;
  secondaryValue?: number;
  totalCount: number;
  chartRows: { name: string; value: number; secondary?: number }[];
  tableRows: Record<string, any>[];
  columns: { key: string; label: string }[];
}

export function executeLiveQuerySpec(
  spec: LiveQuerySpec,
  collectionsData: Record<string, any[]>
): LiveQueryResult {
  const cols = ENTITY_COLLECTIONS[spec.entity] || [];
  let records: Record<string, any>[] = [];

  const roomsById = new Map<string, any>();
  if (spec.entity === 'hospitalisations') {
    (collectionsData['rooms'] || []).forEach((rm) => {
      if (rm?.id) roomsById.set(rm.id, rm);
    });
  }

  cols.forEach((colName) => {
    if (colName === 'rooms') return; // Used strictly as lookup metadata to enrich beds with room standards
    const docs = collectionsData[colName] || [];
    docs.forEach((raw) => {
      records.push(normalizeRecord(spec.entity, raw, colName, roomsById));
    });
  });

  // For hospitalisations, if filtering LIBRE/OCCUPE, grouping by statut/standing/roomType, or counting beds, use live beds inventory
  let isBedsInventoryQuery = false;
  if (spec.entity === 'hospitalisations') {
    const stFilter = String(spec.filters?.statut || '').toUpperCase();
    const grp = String(spec.groupBy?.[0] || '').toLowerCase();
    const hasBeds = records.some((r) => r._source === 'beds');
    if (
      stFilter === 'LIBRE' ||
      stFilter === 'OCCUPE' ||
      grp === 'statut' ||
      grp === 'standing' ||
      grp === 'standing_statut' ||
      grp === 'roomtype' ||
      grp === 'room_standard' ||
      grp === 'service'
    ) {
      if (hasBeds) {
        records = records.filter((r) => r._source === 'beds');
        isBedsInventoryQuery = true;
      }
    } else if (hasBeds && (!spec.metrics?.[0] || spec.metrics[0].agg === 'COUNT')) {
      records = records.filter((r) => r._source === 'beds');
      isBedsInventoryQuery = true;
    }
  }

  // For partenaires, show partner directory by default unless explicitly summing receivables
  if (spec.entity === 'partenaires') {
    const isCreanceQuery = spec.metrics?.[0]?.agg === 'SUM' && records.some((r) => r._source === 'partenaire_creances');
    if (isCreanceQuery) {
      records = records.filter((r) => r._source === 'partenaire_creances');
    } else if (records.some((r) => r._source === 'partenaires')) {
      records = records.filter((r) => r._source === 'partenaires');
    }
  }

  // Date range filter (NEVER filter live current-state directories/inventories by creation date!)
  const dr = spec.filters?.dateRange;
  const isDirectoryOrInventory =
    spec.entity === 'pharmacie_stock' ||
    spec.entity === 'personnel' ||
    spec.entity === 'patients' ||
    spec.entity === 'services' ||
    spec.entity === 'partenaires' ||
    spec.entity === 'dettes' ||
    isBedsInventoryQuery;
  if (dr && dr !== 'ALL' && !isDirectoryOrInventory) {
    const now = new Date();
    const start = new Date(now);
    start.setHours(0, 0, 0, 0);
    if (dr === 'LAST_7_DAYS') start.setDate(start.getDate() - 6);
    else if (dr === 'LAST_30_DAYS') start.setDate(start.getDate() - 29);

    const datedRecords = records.filter((r) => {
      if (!r._date) return dr === 'LAST_30_DAYS';
      return r._date >= start;
    });
    // Keep filtered result; if LAST_30_DAYS matched 0 but historical records exist on an overview chart, keep accurate count
    records = datedRecords;
  }

  // Status filter
  if (spec.filters?.statut) {
    const target = spec.filters.statut.toUpperCase();
    records = records.filter((r) => String(r.statut || '').toUpperCase().includes(target));
  }

  // Service filter
  if (spec.filters?.service) {
    const target = spec.filters.service.toLowerCase();
    records = records.filter((r) => String(r.service || '').toLowerCase().includes(target));
  }

  const metric = spec.metrics?.[0] || { field: 'montant', agg: 'COUNT', alias: 'total' };
  const metric2 = spec.metrics?.[1];

  const computeAgg = (list: Record<string, any>[], field: string, agg: string): number => {
    if (list.length === 0) return 0;
    if (agg === 'COUNT') return list.length;
    const vals = list.map((r) => num(r[field]));
    if (agg === 'SUM') return Math.round(vals.reduce((a, b) => a + b, 0));
    if (agg === 'AVG') return Math.round(vals.reduce((a, b) => a + b, 0) / vals.length);
    if (agg === 'MIN') return Math.min(...vals);
    if (agg === 'MAX') return Math.max(...vals);
    return vals.reduce((a, b) => a + b, 0);
  };

  const primaryValue = computeAgg(records, metric.field, metric.agg);
  const secondaryValue = metric2 ? computeAgg(records, metric2.field, metric2.agg) : undefined;

  // GroupBy for charts & summary boards
  const rawGroupField = spec.groupBy?.[0] || 'service';
  const groupField =
    rawGroupField === 'roomType' || rawGroupField === 'room_standard' || rawGroupField === 'roomStandard'
      ? 'standing'
      : rawGroupField;
  let chartRows: { name: string; value: number; secondary?: number }[] = [];

  if (isBedsInventoryQuery && groupField === 'statut' && records.length > 0) {
    // Always show explicit Lits occupés & Lits libres breakdown matching the DB snapshot 1:1
    const occCount = records.filter((r) => r.statut === 'OCCUPE').length;
    const freeCount = records.filter((r) => r.statut !== 'OCCUPE').length;
    chartRows = [
      { name: 'Lits occupés', value: occCount },
      { name: 'Lits libres', value: freeCount },
    ];
  } else {
    const grouped = new Map<string, Record<string, any>[]>();
    records.forEach((r) => {
      const rawKey = groupField === 'statut' && r.statutLabel ? r.statutLabel : r[groupField];
      const key = String(rawKey || 'Autre').slice(0, 22);
      if (!grouped.has(key)) grouped.set(key, []);
      grouped.get(key)!.push(r);
    });

    chartRows = Array.from(grouped.entries()).map(([name, list]) => ({
      name,
      value: computeAgg(list, metric.field, metric.agg),
      secondary: metric2 ? computeAgg(list, metric2.field, metric2.agg) : undefined,
    }));

    const dir = spec.orderBy?.dir === 'ASC' ? 1 : -1;
    chartRows.sort((a, b) => (a.value - b.value) * dir);
    const lim = spec.limit && spec.limit > 0 ? spec.limit : 8;
    chartRows = chartRows.slice(0, lim);
  }

  const lim = spec.limit && spec.limit > 0 ? spec.limit : 8;

  // Keep enough rows so interactive widget filters (Catégorie, État, Service, Agent...) operate across the full live dataset
  const tableRows = records.slice(0, Math.max(lim, 150)).map((r) => {
    const { _date, _source, ...clean } = r;
    return clean;
  });

  const columnsByEntity: Record<LiveQueryEntity, { key: string; label: string }[]> = {
    factures: [
      { key: 'patient', label: 'Patient' },
      { key: 'service', label: 'Service' },
      { key: 'agent', label: 'Agent' },
      { key: 'montant', label: 'Montant (F)' },
      { key: 'statut', label: 'Statut' },
    ],
    visites: [
      { key: 'patient', label: 'Patient' },
      { key: 'service', label: 'Service' },
      { key: 'jour', label: 'Date' },
      { key: 'statut', label: 'Statut' },
    ],
    hospitalisations: [
      { key: 'patient', label: 'Patient / Lit' },
      { key: 'service', label: 'Standing / Service' },
      { key: 'montant', label: 'Tarif / Frais (F)' },
      { key: 'statut', label: 'Statut' },
    ],
    soins: [
      { key: 'patient', label: 'Patient' },
      { key: 'acte', label: 'Soin' },
      { key: 'agent', label: 'Infirmier(ère)' },
      { key: 'statut', label: 'SLA' },
    ],
    labo_examens: [
      { key: 'patient', label: 'Patient' },
      { key: 'service', label: 'Examen' },
      { key: 'agent', label: 'Laborantin' },
      { key: 'statut', label: 'Statut' },
    ],
    pharmacie_stock: [
      { key: 'patient', label: 'Produit' },
      { key: 'service', label: 'Catégorie' },
      { key: 'stockLabel', label: 'Stock (Base & Packs)' },
      { key: 'statut', label: 'État' },
    ],
    urgences: [
      { key: 'patient', label: 'Patient' },
      { key: 'service', label: 'Gravité' },
      { key: 'jour', label: 'Date' },
      { key: 'statut', label: 'Statut' },
    ],
    maternite: [
      { key: 'patient', label: 'Patiente' },
      { key: 'service', label: 'Type' },
      { key: 'jour', label: 'Date' },
      { key: 'statut', label: 'Statut' },
    ],
    comptabilite: [
      { key: 'patient', label: 'Libellé' },
      { key: 'service', label: 'Catégorie' },
      { key: 'montant', label: 'Montant (F)' },
      { key: 'statut', label: 'Type' },
    ],
    personnel: [
      { key: 'nom', label: 'Nom' },
      { key: 'role', label: 'Rôle' },
      { key: 'profession', label: 'Profession' },
      { key: 'telephone', label: 'Téléphone' },
      { key: 'statut', label: 'Statut' },
    ],
    patients: [
      { key: 'nom', label: 'Patient' },
      { key: 'dossier', label: 'Dossier DME' },
      { key: 'sexe', label: 'Sexe' },
      { key: 'telephone', label: 'Téléphone' },
      { key: 'service', label: 'Couverture' },
    ],
    consultations: [
      { key: 'patient', label: 'Patient' },
      { key: 'agent', label: 'Médecin' },
      { key: 'service', label: 'Spécialité' },
      { key: 'motif', label: 'Diagnostic / Motif' },
      { key: 'jour', label: 'Date' },
    ],
    ordonnances: [
      { key: 'patient', label: 'Patient' },
      { key: 'agent', label: 'Prescripteur' },
      { key: 'service', label: 'Contenu' },
      { key: 'montant', label: 'Montant (F)' },
      { key: 'statut', label: 'Statut' },
    ],
    dettes: [
      { key: 'patient', label: 'Patient' },
      { key: 'service', label: 'Service' },
      { key: 'montant', label: 'Reste Dû (F)' },
      { key: 'statut', label: 'Statut' },
    ],
    services: [
      { key: 'nom', label: 'Service' },
      { key: 'service', label: 'Catégorie' },
      { key: 'montant', label: 'Tarif (F)' },
      { key: 'statut', label: 'Statut' },
    ],
    rendez_vous: [
      { key: 'patient', label: 'Patient' },
      { key: 'service', label: 'Service' },
      { key: 'dateRdv', label: 'Date / Heure' },
      { key: 'canal', label: 'Canal' },
      { key: 'statut', label: 'Statut' },
    ],
    partenaires: [
      { key: 'nom', label: 'Partenaire' },
      { key: 'service', label: 'Type' },
      { key: 'mode', label: 'Mode' },
      { key: 'statut', label: 'Statut' },
    ],
  };

  return {
    primaryValue,
    primaryLabel: metric.alias || 'Total',
    secondaryValue,
    totalCount: records.length,
    chartRows,
    tableRows,
    columns: columnsByEntity[spec.entity] || [
      { key: 'patient', label: 'Élément' },
      { key: 'service', label: 'Service' },
      { key: 'montant', label: 'Valeur' },
      { key: 'statut', label: 'Statut' },
    ],
  };
}

/**
 * Real-time tenant-scoped Firestore store feeding all Studio IA widgets simultaneously.
 */
export function useStudioLiveCollections(activeTenantId: string | null | undefined, entities: LiveQueryEntity[]) {
  const [collectionsData, setCollectionsData] = useState<Record<string, any[]>>({});
  const [lastUpdated, setLastUpdated] = useState<Date>(new Date());

  const neededCols = useMemo(() => {
    const set = new Set<string>();
    entities.forEach((e) => {
      (ENTITY_COLLECTIONS[e] || []).forEach((c) => set.add(c));
    });
    return Array.from(set).sort();
  }, [entities.join('|')]);

  useEffect(() => {
    if (!activeTenantId || neededCols.length === 0) return;
    const unsubs: (() => void)[] = [];

    neededCols.forEach((colName) => {
      try {
        const unsub = onSnapshot(
          collection(db, colName),
          (snap) => {
            const docs = snap.docs
              .map((d) => {
                const raw = { id: d.id, ...(d.data() as Record<string, any>) };
                if (colName === 'hospital_users') {
                  delete raw.password;
                  delete raw.passwordHash;
                }
                return raw;
              })
              .filter((row) => belongsToTenant(row, activeTenantId));
            setCollectionsData((prev) => ({ ...prev, [colName]: docs }));
            setLastUpdated(new Date());
          },
          () => {}
        );
        unsubs.push(unsub);
      } catch {}
    });

    return () => {
      unsubs.forEach((u) => {
        try { u(); } catch {}
      });
    };
  }, [activeTenantId, neededCols.join('|')]);

  return { collectionsData, lastUpdated };
}

/**
 * Real downloadable executive document generator (.pdf, .xlsx, .docx, .csv)
 */
export function downloadStudioDocument(docAtt: StudioDocumentAttachment): void {
  if (docAtt.format === 'pdf') {
    generateExecutivePdf(docAtt);
    return;
  }
  if (docAtt.format === 'csv') {
    generateExecutiveCsv(docAtt);
    return;
  }
  if (docAtt.format === 'xlsx') {
    generateExecutiveExcel(docAtt);
    return;
  }
  generateExecutiveWord(docAtt);
}
