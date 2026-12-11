export interface CatalogExamRef {
  id: string;
  name: string;
  price?: number;
  category?: string;
}

export interface CatalogMedicationRef {
  id: string;
  produit_id?: string;
  name: string;
  dosage?: string;
  price?: number;
  defaultPosology?: string;
  stock?: number;
  family?: string;
}

export interface CatalogSoinRef {
  id: string;
  name: string;
  price?: number;
  category?: string;
}

export interface SegmentedProtocolExam {
  id: string;
  acte_id: string | null;
  name: string;
  category: string;
  price: number;
  urgent: boolean;
  status: 'demandé';
  fromProtocol: string;
}

export interface SegmentedProtocolMedication {
  id: string;
  produit_id: string | null;
  name: string;
  posologie: string;
  quantity: number;
  conditionnement?: string;
  price: number;
  est_externe: boolean;
  isExternal: boolean;
  fromProtocol: string;
}

export interface SegmentedProtocolSoin {
  id: string;
  acte_id: string | null;
  name: string;
  instructions: string;
  quantity: number;
  price: number;
  fromProtocol: string;
}

export interface ProtocolSegmentationResult {
  protocolId: string;
  protocolName: string;
  exams: SegmentedProtocolExam[];
  medications: SegmentedProtocolMedication[];
  soins: SegmentedProtocolSoin[];
}

export function normalizeProtocolLookupText(input?: string | null): string {
  return String(input || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function buildProtocolMedicationPosology(
  el: any,
  matchedMed?: CatalogMedicationRef | null
): string {
  if (el?.posology && String(el.posology).trim()) return String(el.posology).trim();
  if (el?.posologie && String(el.posologie).trim()) return String(el.posologie).trim();

  const parts: string[] = [];
  if (el?.dosage && String(el.dosage).trim()) parts.push(String(el.dosage).trim());
  if (el?.frequency && String(el.frequency).trim()) parts.push(String(el.frequency).trim());
  if (el?.duration && String(el.duration).trim()) {
    const dur = String(el.duration).trim();
    parts.push(/^pendant/i.test(dur) ? dur : `pendant ${dur}`);
  }
  if (el?.instructions && String(el.instructions).trim()) {
    parts.push(String(el.instructions).trim());
  }

  if (parts.length > 0) return parts.join(', ');
  return matchedMed?.defaultPosology || 'Selon protocole médical';
}

function findMatchingExam(el: any, dbExams: CatalogExamRef[]): CatalogExamRef | null {
  const refId = String(el?.id || el?.referenceId || el?.acte_id || '').trim();
  if (refId) {
    const byId = dbExams.find((ex) => String(ex.id) === refId);
    if (byId) return byId;
  }
  const elNorm = normalizeProtocolLookupText(el?.name || el?.label);
  if (!elNorm) return null;

  return (
    dbExams.find((ex) => normalizeProtocolLookupText(ex.name) === elNorm) ||
    dbExams.find((ex) => {
      const n = normalizeProtocolLookupText(ex.name);
      return n.length >= 3 && (elNorm.startsWith(n) || n.startsWith(elNorm));
    }) ||
    null
  );
}

function findMatchingMedication(
  el: any,
  dbMedications: CatalogMedicationRef[]
): CatalogMedicationRef | null {
  const refId = String(el?.id || el?.referenceId || el?.produit_id || '').trim();
  if (refId) {
    const byId = dbMedications.find(
      (m) => String(m.id) === refId || (m.produit_id && String(m.produit_id) === refId)
    );
    if (byId) return byId;
  }

  const elNorm = normalizeProtocolLookupText(el?.name || el?.label);
  if (!elNorm) return null;

  return (
    dbMedications.find((m) => normalizeProtocolLookupText(m.name) === elNorm) ||
    dbMedications.find((m) => {
      const fullNorm = normalizeProtocolLookupText(`${m.name} ${m.dosage || ''}`);
      return fullNorm === elNorm;
    }) ||
    dbMedications.find((m) => {
      const n = normalizeProtocolLookupText(m.name);
      return n.length >= 3 && (elNorm.startsWith(n) || n.startsWith(elNorm));
    }) ||
    null
  );
}

function findMatchingSoin(el: any, dbSoinsActs: CatalogSoinRef[]): CatalogSoinRef | null {
  const refId = String(el?.id || el?.referenceId || el?.acte_id || '').trim();
  if (refId) {
    const byId = dbSoinsActs.find((s) => String(s.id) === refId);
    if (byId) return byId;
  }

  const elNorm = normalizeProtocolLookupText(el?.name || el?.label);
  if (!elNorm) return null;

  return (
    dbSoinsActs.find((s) => normalizeProtocolLookupText(s.name) === elNorm) ||
    dbSoinsActs.find((s) => {
      const n = normalizeProtocolLookupText(s.name);
      return n.length >= 3 && (elNorm.startsWith(n) || n.startsWith(elNorm));
    }) ||
    null
  );
}

/**
 * Automatically segments a hospital Protocol (`hospital_protocols`) into its constituent
 * clinical categories:
 * - Lab Exams (`EXAM`) -> Examens Labo list
 * - Medications (`MEDICATION`) -> Médicaments (Ordonnance) list (preserving quantity & packaging)
 * - Nursing Acts (`ACT`) -> Soins Infirmiers list
 */
export function segmentProtocolElements(
  protocol: any,
  catalogs: {
    dbExams: CatalogExamRef[];
    dbMedications: CatalogMedicationRef[];
    dbSoinsActs: CatalogSoinRef[];
  }
): ProtocolSegmentationResult {
  const protocolName = String(protocol?.name || 'Protocole').trim();
  const elements: any[] = Array.isArray(protocol?.elements) ? protocol.elements : [];

  const exams: SegmentedProtocolExam[] = [];
  const medications: SegmentedProtocolMedication[] = [];
  const soins: SegmentedProtocolSoin[] = [];

  elements.forEach((el, idx) => {
    if (!el) return;
    const rawType = String(el.type || el.category || '').trim().toUpperCase();
    const rawName = String(el.name || el.label || '').trim();
    if (!rawName && !el.id) return;

    const qty = Math.max(1, Number(el.quantity ?? el.quantite ?? 1) || 1);

    if (
      rawType === 'EXAM' ||
      rawType === 'LAB' ||
      rawType === 'LABO' ||
      rawType === 'LABORATOIRE' ||
      rawType === 'EXAMEN'
    ) {
      const matched = findMatchingExam(el, catalogs.dbExams);
      const name = matched?.name || rawName;
      if (!name) return;
      if (exams.some((x) => normalizeProtocolLookupText(x.name) === normalizeProtocolLookupText(name))) {
        return;
      }
      exams.push({
        id: matched?.id || String(el.id || `proto-exam-${idx}`),
        acte_id: matched?.id || null,
        name,
        category: matched?.category || el.subCategory || 'Laboratoire',
        price: Number(matched?.price ?? el.price ?? 0) || 0,
        urgent: Boolean(el.urgent || el.priority === 'URGENT'),
        status: 'demandé',
        fromProtocol: protocolName,
      });
      return;
    }

    if (
      rawType === 'MEDICATION' ||
      rawType === 'DRUG' ||
      rawType === 'PHARMACIE' ||
      rawType === 'MEDICAMENT' ||
      rawType === 'MÉDICAMENT'
    ) {
      const matched = findMatchingMedication(el, catalogs.dbMedications);
      const name = matched?.name || rawName;
      if (!name) return;
      const isExternal = !matched;
      const existingIdx = medications.findIndex(
        (m) => normalizeProtocolLookupText(m.name) === normalizeProtocolLookupText(name)
      );
      const item: SegmentedProtocolMedication = {
        id: matched?.id || String(el.id || `proto-med-${idx}`),
        produit_id: matched ? matched.produit_id || matched.id : null,
        name,
        posologie: buildProtocolMedicationPosology(el, matched),
        quantity: qty,
        conditionnement: el.conditionnement || el.packaging || el.unit || undefined,
        price: isExternal ? 0 : Number(matched?.price ?? el.price ?? 0) || 0,
        est_externe: isExternal,
        isExternal,
        fromProtocol: protocolName,
      };
      if (existingIdx >= 0) {
        medications[existingIdx] = item;
      } else {
        medications.push(item);
      }
      return;
    }

    if (
      rawType === 'ACT' ||
      rawType === 'ACTE' ||
      rawType === 'SOIN' ||
      rawType === 'SOINS' ||
      rawType === 'CARE' ||
      rawType === 'NURSING'
    ) {
      const matched = findMatchingSoin(el, catalogs.dbSoinsActs);
      const name = matched?.name || rawName;
      if (!name) return;
      if (soins.some((s) => normalizeProtocolLookupText(s.name) === normalizeProtocolLookupText(name))) {
        return;
      }
      const instructions = [el.frequency, el.duration, el.instructions, el.posology]
        .map((v) => String(v || '').trim())
        .filter(Boolean)
        .join(' • ');
      soins.push({
        id: matched?.id || String(el.id || `proto-soin-${idx}`),
        acte_id: matched?.id || null,
        name,
        instructions: instructions || `Protocole : ${protocolName}`,
        quantity: qty,
        price: Number(matched?.price ?? el.price ?? 0) || 0,
        fromProtocol: protocolName,
      });
    }
  });

  return {
    protocolId: String(protocol?.id || ''),
    protocolName,
    exams,
    medications,
    soins,
  };
}
