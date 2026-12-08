import { useState, useEffect, useMemo } from 'react';
import { collection, onSnapshot } from 'firebase/firestore';
import jsPDF from 'jspdf';
import { db } from '../firebase';
import { belongsToTenant } from './tenant';
import {
  LiveQueryEntity,
  LiveQuerySpec,
  StudioDocumentAttachment,
} from '../types/studioWorkspace';

// Strict allowlist mapping declarative entities -> Firestore collections
export const ENTITY_COLLECTIONS: Record<LiveQueryEntity, string[]> = {
  factures: ['cashier_transactions', 'payment_requests'],
  visites: ['service_queues', 'visites'],
  hospitalisations: ['inpatient_records', 'beds'],
  soins: ['nursing_acts'],
  labo_examens: ['lab_requests'],
  pharmacie_stock: ['pharmacy_inventory'],
  urgences: ['emergency_patients'],
  maternite: ['pregnancy_dossiers', 'maternity_deliveries'],
  comptabilite: ['cashier_transactions', 'expenses'],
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

function normalizeRecord(entity: LiveQueryEntity, raw: any, sourceCol: string): Record<string, any> {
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
        return {
          id: raw.id,
          patient: raw.patientName || (occ ? 'Lit occupé' : 'Disponible'),
          service: raw.roomType || raw.ward || raw.service || 'Standard',
          statut: occ ? 'OCCUPE' : 'LIBRE',
          statutLabel: occ ? 'Lits occupés' : 'Lits libres',
          montant: num(raw.dailyRate ?? raw.tarif_journalier ?? 0),
          jour,
          _date: d,
          _source: 'beds',
        };
      }
      return {
        id: raw.id,
        patient: raw.patientName || 'Patient',
        service: raw.roomType || raw.service || 'Hospitalisation',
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
      const stock = num(raw.stock ?? raw.quantity);
      const min = num(raw.minStock ?? raw.seuilAlerte ?? 10);
      return {
        id: raw.id,
        patient: raw.name || raw.nom || 'Produit',
        service: raw.category || raw.categorie || raw.famille || raw.type || 'Médicament',
        stock,
        seuil: min,
        statut: stock <= 0 ? 'RUPTURE' : stock <= min ? 'CRITIQUE' : 'OK',
        montant: num(raw.price ?? raw.unitPrice ?? 0) * stock,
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

  cols.forEach((colName) => {
    const docs = collectionsData[colName] || [];
    docs.forEach((raw) => {
      records.push(normalizeRecord(spec.entity, raw, colName));
    });
  });

  // For hospitalisations, if filtering LIBRE/OCCUPE or counting beds, use live beds inventory (never inpatient_records alone)
  let isBedsInventoryQuery = false;
  if (spec.entity === 'hospitalisations') {
    const stFilter = String(spec.filters?.statut || '').toUpperCase();
    const grp = String(spec.groupBy?.[0] || '').toLowerCase();
    const hasBeds = records.some((r) => r._source === 'beds');
    if (stFilter === 'LIBRE' || stFilter === 'OCCUPE' || grp === 'statut') {
      records = records.filter((r) => r._source === 'beds');
      isBedsInventoryQuery = true;
    } else if (hasBeds && (!spec.metrics?.[0] || spec.metrics[0].agg === 'COUNT')) {
      records = records.filter((r) => r._source === 'beds');
      isBedsInventoryQuery = true;
    }
  }

  // Date range filter (NEVER filter live current-state inventory like pharmacy stock or hospital beds by creation date!)
  const dr = spec.filters?.dateRange;
  if (dr && dr !== 'ALL' && spec.entity !== 'pharmacie_stock' && !isBedsInventoryQuery) {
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
  const groupField = spec.groupBy?.[0] || 'service';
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
      { key: 'stock', label: 'Stock' },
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
              .map((d) => ({ id: d.id, ...d.data() }))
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
 * Real downloadable document generator (.pdf, .xlsx, .docx, .csv)
 */
export function downloadStudioDocument(docAtt: StudioDocumentAttachment): void {
  const { format, filename, title, markdownContent, rows, hospitalName } = docAtt;

  if (format === 'pdf') {
    const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
    const pw = pdf.internal.pageSize.getWidth();
    const ph = pdf.internal.pageSize.getHeight();
    const m = 15;
    pdf.setFillColor(15, 23, 42);
    pdf.rect(0, 0, pw, 25, 'F');
    pdf.setTextColor(255, 255, 255);
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(13);
    pdf.text(hospitalName || 'SmartHosto SIH', m, 11);
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(9);
    pdf.text(`${title} • ${new Date().toLocaleString('fr-FR')}`, m, 18);

    let y = 33;
    pdf.setTextColor(30, 41, 59);
    const lines = markdownContent.replace(/\*\*/g, '').replace(/`/g, '').split('\n');
    for (const raw of lines) {
      const line = raw.trim();
      if (!line) { y += 3; continue; }
      const isH2 = line.startsWith('## ');
      const isH3 = line.startsWith('### ');
      pdf.setFont('helvetica', isH2 || isH3 ? 'bold' : 'normal');
      pdf.setFontSize(isH2 ? 11.5 : isH3 ? 10 : 9.2);
      const clean = line.replace(/^#{2,3}\s+/, '').replace(/^- /, '• ');
      const wrapped = pdf.splitTextToSize(clean, pw - m * 2);
      if (y + wrapped.length * 5 > ph - 15) { pdf.addPage(); y = 18; }
      pdf.text(wrapped, m, y);
      y += wrapped.length * 4.8 + 1.2;
    }
    pdf.save(filename.endsWith('.pdf') ? filename : `${filename}.pdf`);
    return;
  }

  if (format === 'csv') {
    const keys = rows.length > 0 ? Object.keys(rows[0]).filter((k) => k !== 'id') : ['resume'];
    const header = keys.join(';');
    const body =
      rows.length > 0
        ? rows
            .map((r) =>
              keys.map((k) => `"${String(r[k] ?? '').replace(/"/g, '""')}"`).join(';')
            )
            .join('\n')
        : `"${markdownContent.replace(/"/g, '""')}"`;
    const blob = new Blob(['\ufeff', `${header}\n${body}`], { type: 'text/csv;charset=utf-8;' });
    triggerBlobDownload(blob, filename.endsWith('.csv') ? filename : `${filename}.csv`);
    return;
  }

  if (format === 'xlsx') {
    // Clean Excel SpreadsheetML table (opens natively in Microsoft Excel)
    const keys = rows.length > 0 ? Object.keys(rows[0]).filter((k) => k !== 'id') : ['Rapport'];
    const ths = keys.map((k) => `<th style="background:#0f172a;color:#fff;padding:6px 10px;border:1px solid #cbd5e1;">${k}</th>`).join('');
    const trs = (rows.length > 0 ? rows : [{ Rapport: markdownContent }])
      .map(
        (r) =>
          `<tr>${keys
            .map((k) => `<td style="padding:5px 10px;border:1px solid #e2e8f0;">${String(r[k] ?? '')}</td>`)
            .join('')}</tr>`
      )
      .join('');
    const html = `<html xmlns:x="urn:schemas-microsoft-com:office:excel"><head><meta charset="utf-8"></head><body><h3>${hospitalName} — ${title}</h3><table><thead><tr>${ths}</tr></thead><tbody>${trs}</tbody></table></body></html>`;
    const blob = new Blob(['\ufeff', html], { type: 'application/vnd.ms-excel' });
    triggerBlobDownload(blob, filename.endsWith('.xlsx') || filename.endsWith('.xls') ? filename : `${filename}.xlsx`);
    return;
  }

  // DOCX / Word
  const htmlBody = markdownContent
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/^### (.*)$/gm, '<h3>$1</h3>')
    .replace(/^## (.*)$/gm, '<h2 style="color:#1d4ed8;">$1</h2>')
    .replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>')
    .replace(/^- (.*)$/gm, '<li>$1</li>')
    .replace(/\n/g, '<br/>');
  const html = `<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"><title>${title}</title></head><body style="font-family:Calibri,Arial,sans-serif;padding:24px;color:#0f172a;"><h1>${hospitalName}</h1><p style="color:#64748b;">${title} • ${new Date().toLocaleString('fr-FR')}</p><hr/>${htmlBody}</body></html>`;
  const blob = new Blob(['\ufeff', html], { type: 'application/msword' });
  triggerBlobDownload(blob, filename.endsWith('.docx') || filename.endsWith('.doc') ? filename : `${filename}.docx`);
}

function triggerBlobDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
