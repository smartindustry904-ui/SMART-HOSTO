import { collection, getDocs } from 'firebase/firestore';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { db } from '../firebase';
import { belongsToTenant } from './tenant';

export type MinsanteColKey =
  | 's_0_14_m'
  | 's_0_14_f'
  | 's_15_24_m'
  | 's_15_24_f'
  | 's_25_64_m'
  | 's_25_64_f'
  | 's_64p_m'
  | 's_64p_f'
  | 'd_0_14_m'
  | 'd_0_14_f'
  | 'd_15_24_m'
  | 'd_15_24_f'
  | 'd_25_64_m'
  | 'd_25_64_f'
  | 'd_65p_m'
  | 'd_65p_f'
  | 'samplesCollected'
  | 'confirmedCases';

export const MINSANTE_COL_KEYS: MinsanteColKey[] = [
  's_0_14_m',
  's_0_14_f',
  's_15_24_m',
  's_15_24_f',
  's_25_64_m',
  's_25_64_f',
  's_64p_m',
  's_64p_f',
  'd_0_14_m',
  'd_0_14_f',
  'd_15_24_m',
  'd_15_24_f',
  'd_25_64_m',
  'd_25_64_f',
  'd_65p_m',
  'd_65p_f',
  'samplesCollected',
  'confirmedCases',
];

export type MinsanteRowValues = Record<MinsanteColKey, number>;

export interface MinsanteRowDef {
  num: number;
  code: string;
  labelFr: string;
  labelEn: string;
  immediateNotifiable?: boolean;
  keywords: string[];
  shadedCols: MinsanteColKey[];
}

export interface MinsanteFacilityMeta {
  region: string;
  districtSante: string;
  aireSante: string;
  formationSanitaire: string;
}

export interface MinsanteWeeklyReport {
  id: string;
  hospital_id: string;
  year: number;
  week: number;
  startDate: string; // YYYY-MM-DD (Monday)
  endDate: string;   // YYYY-MM-DD (Sunday)
  meta: MinsanteFacilityMeta;
  rows: Record<number, MinsanteRowValues>;
  otherEventNote?: string;
  status: 'BROUILLON' | 'VALIDE';
  validatedBy?: string;
  validatedAt?: string;
  updatedAt: string;
}

const ALL_SUSPECT_COLS: MinsanteColKey[] = [
  's_0_14_m',
  's_0_14_f',
  's_15_24_m',
  's_15_24_f',
  's_25_64_m',
  's_25_64_f',
  's_64p_m',
  's_64p_f',
];

const ALL_DEATH_COLS: MinsanteColKey[] = [
  'd_0_14_m',
  'd_0_14_f',
  'd_15_24_m',
  'd_15_24_f',
  'd_25_64_m',
  'd_25_64_f',
  'd_65p_m',
  'd_65p_f',
];

const LAB_COLS: MinsanteColKey[] = ['samplesCollected', 'confirmedCases'];

export const MINSANTE_ROWS: MinsanteRowDef[] = [
  {
    num: 1,
    code: 'CHIKUNGUNYA',
    labelFr: 'Chikungunya*',
    labelEn: 'Chikungunya*',
    immediateNotifiable: true,
    keywords: ['chikungunya'],
    shadedCols: [],
  },
  {
    num: 2,
    code: 'CHOLERA',
    labelFr: 'Choléra*',
    labelEn: 'Cholera*',
    immediateNotifiable: true,
    keywords: ['cholera', 'choléra', 'vibrio'],
    shadedCols: [],
  },
  {
    num: 3,
    code: 'DENGUE',
    labelFr: 'Dengue*',
    labelEn: 'Dengue Fever*',
    immediateNotifiable: true,
    keywords: ['dengue'],
    shadedCols: [],
  },
  {
    num: 4,
    code: 'DIARRHEE_DESHYDRATATION_LT5',
    labelFr: 'Diarrhée avec déshydratation chez les enfants de moins de cinq ans',
    labelEn: 'Diarrhea with dehydration in children under five years of age',
    keywords: ['diarrhée avec déshydratation', 'diarrhee avec deshydratation', 'deshydratation', 'déshydratation', 'gastro-enterite deshydratation'],
    shadedCols: [],
  },
  {
    num: 5,
    code: 'DIARRHEE_SANGLANTE',
    labelFr: 'Diarrhée sanglante (shigellose)',
    labelEn: 'Bloody diarrhea (shigellosis)',
    keywords: ['diarrhée sanglante', 'diarrhee sanglante', 'shigellose', 'dysenterie', 'shigella'],
    shadedCols: [],
  },
  {
    num: 6,
    code: 'DRACUNCULOSE',
    labelFr: 'Dracunculose* (Ver de Guinée)',
    labelEn: 'Dracunculiasis* (Guinea worm)',
    immediateNotifiable: true,
    keywords: ['dracunculose', 'ver de guinee', 'ver de guinée', 'dracunculus'],
    shadedCols: [],
  },
  {
    num: 7,
    code: 'DIPHTERIE',
    labelFr: 'Diphtérie*',
    labelEn: 'Diphtheria*',
    immediateNotifiable: true,
    keywords: ['diphtérie', 'diphterie', 'diphtheria'],
    shadedCols: [],
  },
  {
    num: 8,
    code: 'ANTHRAX',
    labelFr: 'Fièvre Charbonneuse* (Anthrax)',
    labelEn: 'Anthrax*',
    immediateNotifiable: true,
    keywords: ['charbonneuse', 'anthrax', 'charbon'],
    shadedCols: [],
  },
  {
    num: 9,
    code: 'FHV',
    labelFr: 'Fièvre hémorragique virale* (Ebola, Marburg, Vallée du Rift, Lassa, Crimée-Congo)',
    labelEn: 'Viral hemorrhagic fever* (Ebola, Marburg, Rift Valley, Lassa, Crimean-Congo)',
    immediateNotifiable: true,
    keywords: ['hémorragique', 'hemorragique', 'ebola', 'marburg', 'lassa', 'rift', 'crimee-congo'],
    shadedCols: [],
  },
  {
    num: 10,
    code: 'FIEVRE_JAUNE',
    labelFr: 'Fièvre Jaune*',
    labelEn: 'Yellow Fever*',
    immediateNotifiable: true,
    keywords: ['fièvre jaune', 'fievre jaune', 'yellow fever', 'amaril'],
    shadedCols: [],
  },
  {
    num: 11,
    code: 'FIEVRE_TYPHOIDE',
    labelFr: 'Fièvre Typhoïde',
    labelEn: 'Typhoid Fever',
    keywords: ['typhoïde', 'typhoide', 'salmonella', 'widal', 'typhoid'],
    shadedCols: [],
  },
  {
    num: 12,
    code: 'MENINGITE',
    labelFr: 'Méningite',
    labelEn: 'Meningitis',
    keywords: ['méningite', 'meningite', 'meningitis', 'meningocoque'],
    shadedCols: [],
  },
  {
    num: 13,
    code: 'MORSURE_CHIEN',
    labelFr: 'Morsure de chien',
    labelEn: 'Dog bite',
    keywords: ['morsure de chien', 'morsure chien', 'dog bite'],
    shadedCols: [],
  },
  {
    num: 14,
    code: 'RAGE',
    labelFr: 'Rage*',
    labelEn: 'Rabies*',
    immediateNotifiable: true,
    keywords: ['rage', 'rabies'],
    shadedCols: [],
  },
  {
    num: 15,
    code: 'MORSURE_SERPENT',
    labelFr: 'Morsure de serpent',
    labelEn: 'Snake bite',
    keywords: ['morsure de serpent', 'morsure serpent', 'serpent', 'snake bite'],
    shadedCols: [],
  },
  {
    num: 16,
    code: 'ENVENIMATION',
    labelFr: 'Envenimation',
    labelEn: 'Envenimation',
    keywords: ['envenimation', 'venin', 'piqûre scorpion', 'piqure scorpion'],
    shadedCols: [],
  },
  {
    num: 17,
    code: 'PALUDISME',
    labelFr: 'Paludisme',
    labelEn: 'Malaria',
    keywords: ['paludisme', 'palu', 'malaria', 'plasmodium', 'accès palustre', 'acces palustre', 'tdr palu', 'goutte épaisse', 'goutte epaisse'],
    shadedCols: [],
  },
  {
    num: 18,
    code: 'PFA',
    labelFr: 'Paralysie Flasque Aiguë* (PFA)',
    labelEn: 'Acute Flaccid Paralysis*',
    immediateNotifiable: true,
    keywords: ['paralysie flasque', 'pfa', 'polio', 'poliomyélite', 'poliomyelite'],
    shadedCols: [],
  },
  {
    num: 19,
    code: 'PESTE',
    labelFr: 'Peste*',
    labelEn: 'Plague*',
    immediateNotifiable: true,
    keywords: ['peste', 'plague', 'yersinia pestis'],
    shadedCols: [],
  },
  {
    num: 20,
    code: 'ROUGEOLE',
    labelFr: 'Rougeole*',
    labelEn: 'Measles*',
    immediateNotifiable: true,
    keywords: ['rougeole', 'measles', 'morbille'],
    shadedCols: [],
  },
  {
    num: 21,
    code: 'SRAS_IRAS',
    labelFr: 'SRAS/IRAS* (Autre que COVID-19)',
    labelEn: 'SARS / SARI* (Other than COVID-19)',
    immediateNotifiable: true,
    keywords: ['sras', 'iras', 'sars', 'sari', 'détresse respiratoire aiguë sévère'],
    shadedCols: [],
  },
  {
    num: 22,
    code: 'COVID19',
    labelFr: 'COVID-19* (Cas confirmé)',
    labelEn: 'COVID-19* (Confirmed case)',
    immediateNotifiable: true,
    keywords: ['covid', 'sars-cov-2', 'coronavirus'],
    shadedCols: [],
  },
  {
    num: 23,
    code: 'SYNDROME_GRIPPAL_IRA',
    labelFr: 'Syndrome grippal / IRA (Infection Respiratoire Aiguë)',
    labelEn: 'Flu-like syndrome/ARI (Acute Respiratory Infection)',
    keywords: ['syndrome grippal', 'grippe', 'ira', 'infection respiratoire', 'rhinopharyngite', 'bronchite aiguë', 'pneumopathie'],
    shadedCols: [],
  },
  {
    num: 24,
    code: 'TETANOS_NEONATAL',
    labelFr: 'Tétanos Néonatal* (TNN)',
    labelEn: 'Neonatal Tetanus* (NNT)',
    immediateNotifiable: true,
    keywords: ['tétanos néonatal', 'tetanos neonatal', 'tnn', 'nnt'],
    shadedCols: [],
  },
  {
    num: 25,
    code: 'MPOX',
    labelFr: 'Variole du Singe* / Mpox*',
    labelEn: 'Monkey Pox*',
    immediateNotifiable: true,
    keywords: ['variole du singe', 'mpox', 'monkeypox', 'monkey pox'],
    shadedCols: [],
  },
  {
    num: 26,
    code: 'VARIOLE',
    labelFr: 'Variole*',
    labelEn: 'Smallpox*',
    immediateNotifiable: true,
    keywords: ['variole', 'smallpox'],
    shadedCols: [],
  },
  {
    num: 27,
    code: 'ACCOUCHEMENT_ASSISTE',
    labelFr: 'Accouchement assisté',
    labelEn: 'Assisted delivery',
    keywords: ['accouchement assisté', 'accouchement assiste', 'accouchement', 'delivrance', 'délivrance', 'césarienne', 'cesarienne'],
    shadedCols: [...ALL_DEATH_COLS, ...LAB_COLS],
  },
  {
    num: 28,
    code: 'NAISSANCE_VIVANTE',
    labelFr: 'Naissance vivante',
    labelEn: 'Live Birth',
    keywords: ['naissance vivante', 'nouveau-né vivant', 'live birth'],
    shadedCols: [
      's_15_24_m',
      's_15_24_f',
      's_25_64_m',
      's_25_64_f',
      's_64p_m',
      's_64p_f',
      ...ALL_DEATH_COLS,
      ...LAB_COLS,
    ],
  },
  {
    num: 29,
    code: 'DECES_MATERNEL',
    labelFr: 'Décès maternel',
    labelEn: 'Maternal death',
    keywords: ['décès maternel', 'deces maternel', 'maternal death'],
    shadedCols: [...ALL_SUSPECT_COLS, 'd_0_14_m', 'd_15_24_m', 'd_25_64_m', 'd_65p_m', ...LAB_COLS],
  },
  {
    num: 30,
    code: 'MORTINAISSANCE',
    labelFr: 'Mortinaissance',
    labelEn: 'Stillbirth',
    keywords: ['mortinaissance', 'mort-né', 'mort ne', 'stillbirth'],
    shadedCols: [
      ...ALL_SUSPECT_COLS,
      'd_15_24_m',
      'd_15_24_f',
      'd_25_64_m',
      'd_25_64_f',
      'd_65p_m',
      'd_65p_f',
      ...LAB_COLS,
    ],
  },
  {
    num: 31,
    code: 'DECES_NEONATAL_PRECOCE',
    labelFr: 'Décès Néonatal précoce',
    labelEn: 'Early neonatal death',
    keywords: ['décès néonatal précoce', 'deces neonatal precoce', 'early neonatal death'],
    shadedCols: [
      ...ALL_SUSPECT_COLS,
      'd_15_24_m',
      'd_15_24_f',
      'd_25_64_m',
      'd_25_64_f',
      'd_65p_m',
      'd_65p_f',
      ...LAB_COLS,
    ],
  },
  {
    num: 32,
    code: 'DECES_NEONATAL_TARDIF',
    labelFr: 'Décès Néonatal tardif',
    labelEn: 'Late neonatal death',
    keywords: ['décès néonatal tardif', 'deces neonatal tardif', 'late neonatal death'],
    shadedCols: [
      ...ALL_SUSPECT_COLS,
      'd_15_24_m',
      'd_15_24_f',
      'd_25_64_m',
      'd_25_64_f',
      'd_65p_m',
      'd_65p_f',
      ...LAB_COLS,
    ],
  },
  {
    num: 33,
    code: 'AUTRES_EVENEMENTS',
    labelFr: 'Autres événements (spécifier)',
    labelEn: 'Other events (specify)',
    keywords: [],
    shadedCols: [...ALL_SUSPECT_COLS, 'd_0_14_m', 'd_0_14_f', 'd_15_24_m', 'd_15_24_f', 'd_25_64_m', 'd_25_64_f', 'd_65p_m', 'd_65p_f', 'samplesCollected'],
  },
];

export function createEmptyMinsanteRow(): MinsanteRowValues {
  return {
    s_0_14_m: 0,
    s_0_14_f: 0,
    s_15_24_m: 0,
    s_15_24_f: 0,
    s_25_64_m: 0,
    s_25_64_f: 0,
    s_64p_m: 0,
    s_64p_f: 0,
    d_0_14_m: 0,
    d_0_14_f: 0,
    d_15_24_m: 0,
    d_15_24_f: 0,
    d_25_64_m: 0,
    d_25_64_f: 0,
    d_65p_m: 0,
    d_65p_f: 0,
    samplesCollected: 0,
    confirmedCases: 0,
  };
}

export function createEmptyMinsanteGrid(): Record<number, MinsanteRowValues> {
  const grid: Record<number, MinsanteRowValues> = {};
  for (const row of MINSANTE_ROWS) {
    grid[row.num] = createEmptyMinsanteRow();
  }
  return grid;
}

/** ISO 8601 epidemiological week (Monday–Sunday) helpers */
export function getIsoWeekNumber(date: Date): { year: number; week: number } {
  const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((d.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return { year: d.getUTCFullYear(), week };
}

export function getEpiWeekBounds(year: number, week: number): { startDate: string; endDate: string } {
  const jan4 = new Date(Date.UTC(year, 0, 4));
  const jan4Day = jan4.getUTCDay() || 7;
  const mondayWeek1 = new Date(jan4.getTime() - (jan4Day - 1) * 86400000);
  const start = new Date(mondayWeek1.getTime() + (week - 1) * 7 * 86400000);
  const end = new Date(start.getTime() + 6 * 86400000);
  return {
    startDate: start.toISOString().slice(0, 10),
    endDate: end.toISOString().slice(0, 10),
  };
}

export function formatFrDate(isoDate: string): string {
  if (!isoDate || isoDate.length < 10) return isoDate || '';
  const [y, m, d] = isoDate.slice(0, 10).split('-');
  return `${d}/${m}/${y}`;
}

function normalizeText(str: any): string {
  return String(str || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

function extractDateIso(record: any): string {
  const candidates = [
    record?.date_consultation,
    record?.date_admission,
    record?.deliveryDate,
    record?.date_accouchement,
    record?.arrivalTimestamp,
    record?.dateValidation,
    record?.dateSaisie,
    record?.dateDemande,
    record?.datePrelevement,
    record?.sampleTime,
    record?.validatedAt,
    record?.requestedAt,
    record?.date,
    record?.createdAt,
    record?.created_at,
    record?.timestamp,
  ];
  for (const raw of candidates) {
    if (!raw) continue;
    if (typeof raw === 'number' && raw > 1e10) {
      return new Date(raw).toISOString().slice(0, 10);
    }
    if (typeof raw === 'string') {
      const s = raw.trim();
      if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
      const fr = s.match(/^(\d{2})\/(\d{2})\/(\d{4})/);
      if (fr) return `${fr[3]}-${fr[2]}-${fr[1]}`;
    }
    if (typeof raw?.toDate === 'function') {
      return raw.toDate().toISOString().slice(0, 10);
    }
    const sec = raw?.seconds ?? raw?._seconds;
    if (typeof sec === 'number') {
      return new Date(sec * 1000).toISOString().slice(0, 10);
    }
    if (raw instanceof Date && !isNaN(raw.getTime())) {
      return raw.toISOString().slice(0, 10);
    }
  }
  return '';
}

function computePatientAge(patient: any, fallbackRecord?: any): number | null {
  const dob =
    patient?.date_naissance ||
    patient?.dateNaissance ||
    patient?.birthDate ||
    fallbackRecord?.patient_dob ||
    '';
  if (dob && typeof dob === 'string' && dob.length >= 4) {
    const birthYear = parseInt(dob.slice(0, 4), 10);
    if (!isNaN(birthYear) && birthYear > 1900 && birthYear <= new Date().getFullYear()) {
      const parsed = new Date(dob);
      if (!isNaN(parsed.getTime())) {
        const now = new Date();
        let age = now.getFullYear() - parsed.getFullYear();
        const m = now.getMonth() - parsed.getMonth();
        if (m < 0 || (m === 0 && now.getDate() < parsed.getDate())) age--;
        return Math.max(0, age);
      }
      return Math.max(0, new Date().getFullYear() - birthYear);
    }
  }
  const rawAge = patient?.age ?? fallbackRecord?.age ?? fallbackRecord?.patient_age;
  if (rawAge !== undefined && rawAge !== null && rawAge !== '') {
    const n = parseFloat(String(rawAge));
    if (!isNaN(n)) return Math.max(0, n);
  }
  return null;
}

function resolveSex(patient: any, fallbackRecord?: any): 'm' | 'f' {
  const s = normalizeText(patient?.sexe || patient?.sex || patient?.gender || fallbackRecord?.sexe || fallbackRecord?.gender);
  if (s.startsWith('f') || s.includes('fem') || s.includes('wom')) return 'f';
  return 'm';
}

function resolveSuspectCol(age: number | null, sex: 'm' | 'f'): MinsanteColKey {
  if (age === null || age <= 14) return sex === 'f' ? 's_0_14_f' : 's_0_14_m';
  if (age <= 24) return sex === 'f' ? 's_15_24_f' : 's_15_24_m';
  if (age <= 63) return sex === 'f' ? 's_25_64_f' : 's_25_64_m';
  return sex === 'f' ? 's_64p_f' : 's_64p_m';
}

function resolveDeathCol(age: number | null, sex: 'm' | 'f'): MinsanteColKey {
  if (age === null || age <= 14) return sex === 'f' ? 'd_0_14_f' : 'd_0_14_m';
  if (age <= 24) return sex === 'f' ? 'd_15_24_f' : 'd_15_24_m';
  if (age <= 64) return sex === 'f' ? 'd_25_64_f' : 'd_25_64_m';
  return sex === 'f' ? 'd_65p_f' : 'd_65p_m';
}

function matchDiseaseRows(text: string, age: number | null): number[] {
  const norm = normalizeText(text);
  if (!norm) return [];
  const matched: number[] = [];

  for (const row of MINSANTE_ROWS) {
    if (row.num >= 27) continue; // maternal/birth events handled separately
    if (row.num === 4) {
      // Diarrhea with dehydration < 5 years
      if (
        (norm.includes('diarrh') && norm.includes('deshydrat')) &&
        (age === null || age < 5)
      ) {
        matched.push(4);
      }
      continue;
    }
    if (row.num === 26 && norm.includes('variole du singe')) continue; // don't match smallpox on mpox
    if (row.num === 10 && norm.includes('fievre typhoide')) continue;
    for (const kw of row.keywords) {
      if (norm.includes(normalizeText(kw))) {
        matched.push(row.num);
        break;
      }
    }
  }
  return matched;
}

export async function computeMinsanteWeeklyData(
  tenantId: string,
  startDate: string,
  endDate: string
): Promise<{ rows: Record<number, MinsanteRowValues>; matchedCount: number }> {
  const grid = createEmptyMinsanteGrid();
  let matchedCount = 0;

  const [
    patientsSnap,
    consultSnap,
    emergPatientsSnap,
    inpatientSnap,
    maternityDeliveriesSnap,
    maternityAdmissionsSnap,
    labReqSnap,
    labResSnap,
  ] = await Promise.all([
    getDocs(collection(db, 'patients')),
    getDocs(collection(db, 'consultations')),
    getDocs(collection(db, 'emergency_patients')),
    getDocs(collection(db, 'inpatient_records')),
    getDocs(collection(db, 'maternity_deliveries')),
    getDocs(collection(db, 'maternity_admissions')),
    getDocs(collection(db, 'lab_requests')),
    getDocs(collection(db, 'lab_results')),
  ]);

  const patientMap = new Map<string, any>();
  patientsSnap.docs.forEach((d) => {
    const data = d.data();
    if (belongsToTenant(data, tenantId)) {
      patientMap.set(d.id, { id: d.id, ...data });
      if (data.patient_id) patientMap.set(String(data.patient_id), { id: d.id, ...data });
      if (data.numero_dme) patientMap.set(String(data.numero_dme), { id: d.id, ...data });
    }
  });

  const inWeek = (rec: any): boolean => {
    const dt = extractDateIso(rec);
    return Boolean(dt && dt >= startDate && dt <= endDate);
  };

  const seenSuspectKeys = new Set<string>();

  const processClinicalRecord = (rec: any, sourceId: string, isDeathHint = false) => {
    if (!belongsToTenant(rec, tenantId) || !inWeek(rec)) return;
    const p = patientMap.get(String(rec.patient_id || rec.patientId || rec.patientIdRaw || '')) || {};
    const age = computePatientAge(p, rec);
    const sex = resolveSex(p, rec);
    const text = [
      rec.diagnostic,
      rec.diagnostic_principal,
      rec.diagnosis,
      rec.hypotheses?.principal,
      rec.conclusion,
      rec.motif,
      rec.observation,
      rec.observations,
      rec.notes,
      rec.triageNote,
      rec.issue,
      rec.statut_sortie,
    ]
      .filter(Boolean)
      .join(' ');

    const isDeath =
      isDeathHint ||
      normalizeText(rec.issue || rec.statut_sortie || rec.sortie || rec.outcome).includes('deces') ||
      normalizeText(rec.issue || rec.statut_sortie || rec.sortie || rec.outcome).includes('decede');

    const rowNums = matchDiseaseRows(text, age);
    for (const rNum of rowNums) {
      const dedupKey = `${rNum}_${rec.visite_id || rec.patient_id || sourceId}_${isDeath ? 'D' : 'S'}`;
      if (seenSuspectKeys.has(dedupKey)) continue;
      seenSuspectKeys.add(dedupKey);

      const rowDef = MINSANTE_ROWS.find((r) => r.num === rNum);
      if (!rowDef) continue;

      if (isDeath) {
        const dCol = resolveDeathCol(age, sex);
        if (!rowDef.shadedCols.includes(dCol)) {
          grid[rNum][dCol] += 1;
          matchedCount += 1;
        }
      } else {
        const sCol = resolveSuspectCol(age, sex);
        if (!rowDef.shadedCols.includes(sCol)) {
          grid[rNum][sCol] += 1;
          matchedCount += 1;
        }
      }
    }
  };

  consultSnap.docs.forEach((d) => processClinicalRecord(d.data(), d.id));
  emergPatientsSnap.docs.forEach((d) => processClinicalRecord(d.data(), d.id));
  inpatientSnap.docs.forEach((d) => processClinicalRecord(d.data(), d.id));
  maternityAdmissionsSnap.docs.forEach((d) => processClinicalRecord(d.data(), d.id));

  // Maternity deliveries & births & maternal/neonatal deaths
  maternityDeliveriesSnap.docs.forEach((d) => {
    const rec = d.data();
    if (!belongsToTenant(rec, tenantId) || !inWeek(rec)) return;
    const p = patientMap.get(String(rec.patient_id || rec.patientId || '')) || {};
    const age = computePatientAge(p, rec);
    const txt = normalizeText(
      [
        rec.type_accouchement,
        rec.mode_accouchement,
        rec.deliveryMode,
        rec.issue_mere,
        rec.maternalOutcome,
        rec.issue_bebe,
        rec.babyOutcome,
        rec.statut,
        rec.status,
        rec.diagnostic,
        rec.notes,
      ]
        .filter(Boolean)
        .join(' ')
    );

    // Row 27: Assisted delivery
    if (
      txt.includes('accouchement') ||
      txt.includes('cesarienne') ||
      txt.includes('eutocique') ||
      txt.includes('dystocique') ||
      txt.includes('voie basse') ||
      rec.accouchement_assiste === true ||
      Boolean(rec.deliveryMode)
    ) {
      const sCol = resolveSuspectCol(age, 'f');
      if (!MINSANTE_ROWS[26].shadedCols.includes(sCol)) {
        grid[27][sCol] += 1;
        matchedCount += 1;
      }
    }

    // Row 28: Live birth
    if (
      txt.includes('naissance vivante') ||
      txt.includes('vivant') ||
      txt.includes('live') ||
      rec.naissance_vivante === true
    ) {
      const babySex = normalizeText(rec.sexe_bebe || rec.baby_sex || rec.babyGender).startsWith('f')
        ? 's_0_14_f'
        : 's_0_14_m';
      grid[28][babySex] += 1;
      matchedCount += 1;
    }

    // Row 29: Maternal death
    if (txt.includes('deces maternel') || (txt.includes('decede') && txt.includes('mere'))) {
      const dCol = resolveDeathCol(age ?? 25, 'f');
      if (!MINSANTE_ROWS[28].shadedCols.includes(dCol)) {
        grid[29][dCol] += 1;
        matchedCount += 1;
      }
    }

    // Row 30: Stillbirth
    if (txt.includes('mort-ne') || txt.includes('mort ne') || txt.includes('mortinaissance')) {
      const babySex = normalizeText(rec.sexe_bebe || rec.baby_sex).startsWith('f') ? 'd_0_14_f' : 'd_0_14_m';
      grid[30][babySex] += 1;
      matchedCount += 1;
    }

    // Row 31/32: Neonatal deaths
    if (txt.includes('neonatal precoce')) {
      const babySex = normalizeText(rec.sexe_bebe || rec.baby_sex).startsWith('f') ? 'd_0_14_f' : 'd_0_14_m';
      grid[31][babySex] += 1;
      matchedCount += 1;
    } else if (txt.includes('neonatal tardif')) {
      const babySex = normalizeText(rec.sexe_bebe || rec.baby_sex).startsWith('f') ? 'd_0_14_f' : 'd_0_14_m';
      grid[32][babySex] += 1;
      matchedCount += 1;
    }
  });

  // Lab requests (samplesCollected) & lab_results (confirmedCases)
  const labReqMap = new Map<string, any>();
  labReqSnap.docs.forEach((d) => {
    const rec = d.data();
    labReqMap.set(d.id, rec);
    if (rec.id) labReqMap.set(String(rec.id), rec);
    if (!belongsToTenant(rec, tenantId) || !inWeek(rec)) return;
    const status = normalizeText(rec.statut || rec.status);
    if (status === 'annule') return;
    const examName = [
      rec.examen_nom,
      rec.examName,
      rec.nom,
      rec.test_name,
      rec.testName,
      rec.designation,
      ...(Array.isArray(rec.examens) ? rec.examens.map((e: any) => e.nom || e.name || e.examName || e) : []),
      ...(Array.isArray(rec.exams) ? rec.exams.map((e: any) => e.nom || e.name || e.examName || e) : []),
      ...(Array.isArray(rec.tests) ? rec.tests.map((e: any) => e.nom || e.name || e.examName || e) : []),
    ]
      .filter(Boolean)
      .join(' ');
    const matched = matchDiseaseRows(examName, null);
    for (const rNum of matched) {
      const rowDef = MINSANTE_ROWS.find((r) => r.num === rNum);
      if (rowDef && !rowDef.shadedCols.includes('samplesCollected')) {
        grid[rNum].samplesCollected += 1;
        matchedCount += 1;
      }
    }
  });

  const isPositiveResult = (rawStr: string, hasAnormal = false): boolean => {
    const s = normalizeText(rawStr);
    if (
      s.includes('positif') ||
      s.includes('positive') ||
      s.includes('confirme') ||
      s.includes('detecte') ||
      s.includes('reactif') ||
      s.includes('reactive') ||
      s.includes('present') ||
      s.includes('trouve') ||
      /(^|\s)\+{1,4}(\s|$)/.test(s)
    ) {
      return true;
    }
    return hasAnormal;
  };

  labResSnap.docs.forEach((d) => {
    const rec = d.data();
    if (!belongsToTenant(rec, tenantId) || !inWeek(rec)) return;
    if (normalizeText(rec.statut || rec.status) === 'rejete') return;

    const linkedReq = labReqMap.get(String(rec.demandeId || '')) || {};
    const linkedExamNames = [
      linkedReq.examen_nom,
      linkedReq.examName,
      ...(Array.isArray(linkedReq.examens) ? linkedReq.examens.map((e: any) => e.nom || e.name || e.examName || e) : []),
      ...(Array.isArray(linkedReq.exams) ? linkedReq.exams.map((e: any) => e.nom || e.name || e.examName || e) : []),
    ]
      .filter(Boolean)
      .join(' ');

    if (Array.isArray(rec.lignes) && rec.lignes.length > 0) {
      for (const ligne of rec.lignes) {
        const paramVals = Array.isArray(ligne?.parametres)
          ? ligne.parametres.map((p: any) => `${p.nom || ''} ${p.valeur || ''}`).join(' ')
          : '';
        const hasAnormal = Array.isArray(ligne?.parametres)
          ? ligne.parametres.some((p: any) => p.isAnormal === true)
          : false;
        const resultStr = [ligne?.conclusion, paramVals, rec.commentaireGlobal].filter(Boolean).join(' ');
        if (!isPositiveResult(resultStr, hasAnormal)) continue;

        const examName = [ligne?.examName, ligne?.conclusion, paramVals, linkedExamNames]
          .filter(Boolean)
          .join(' ');
        const matched = matchDiseaseRows(examName, null);
        for (const rNum of matched) {
          const rowDef = MINSANTE_ROWS.find((r) => r.num === rNum);
          if (rowDef && !rowDef.shadedCols.includes('confirmedCases')) {
            grid[rNum].confirmedCases += 1;
            matchedCount += 1;
          }
        }
      }
    } else {
      const resultStr = [
        rec.conclusion,
        rec.resultat,
        rec.interpretation,
        rec.commentaireGlobal,
        JSON.stringify(rec.parametres || rec.results || ''),
      ]
        .filter(Boolean)
        .join(' ');
      if (!isPositiveResult(resultStr)) return;

      const examName = [rec.examen_nom, rec.examName, rec.nom, rec.test_name, rec.testName, rec.conclusion, linkedExamNames]
        .filter(Boolean)
        .join(' ');
      const matched = matchDiseaseRows(examName, null);
      for (const rNum of matched) {
        const rowDef = MINSANTE_ROWS.find((r) => r.num === rNum);
        if (rowDef && !rowDef.shadedCols.includes('confirmedCases')) {
          grid[rNum].confirmedCases += 1;
          matchedCount += 1;
        }
      }
    }
  });

  return { rows: grid, matchedCount };
}

export function exportMinsantePdf(report: MinsanteWeeklyReport) {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const pageW = doc.internal.pageSize.getWidth(); // 297mm
  const marginX = 14;
  const contentW = pageW - marginX * 2; // 269mm

  // Official Republic of Cameroon Header (centered blocks on left and right)
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.2);
  doc.text('REPUBLIQUE DU CAMEROUN', marginX + 30, 7, { align: 'center' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.4);
  doc.text('MINISTERE DE LA SANTE PUBLIQUE', marginX + 30, 10.2, { align: 'center' });

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.2);
  doc.text('REPUBLIC OF CAMEROON', pageW - marginX - 30, 7, { align: 'center' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.4);
  doc.text('MINISTRY OF PUBLIC HEALTH', pageW - marginX - 30, 10.2, { align: 'center' });

  // Title Banner (matching official grey banner with 3 lines inside)
  doc.setFillColor(228, 232, 238);
  doc.rect(marginX, 11.8, contentW, 10.4, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.1);
  doc.text(
    'FICHE DE NOTIFICATION HEBDOMADAIRE DES MALADIES A POTENTIEL EPIDEMIQUE, AFFECTIONS PRIORITAIRES ET AUTRES EVENEMENTS DE SANTE PUBLIQUE',
    pageW / 2,
    15.1,
    { align: 'center' }
  );
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.2);
  doc.text(
    'FORM FOR WEEKLY NOTIFICATION OF SURVEILLANCE OF EPIDEMIC PRONE DISEASES, PRIORITY CONDITIONS AND OTHER PUBLIC HEALTH EVENTS',
    pageW / 2,
    18.1,
    { align: 'center' }
  );
  doc.setFont('helvetica', 'italic');
  doc.setFontSize(5.9);
  doc.text("(Fiche niveau de la Formation Sanitaire / Health Unit's Form)", pageW / 2, 21.0, { align: 'center' });

  // Facility Metadata: label ON TOP of each compact box + blue ballpoint pen ink for filled values
  const PEN_BLUE: [number, number, number] = [16, 62, 168];
  const FORM_INK: [number, number, number] = [20, 20, 20];

  doc.setDrawColor(90, 90, 90);
  doc.setLineWidth(0.15);

  const drawHeaderField = (
    label: string,
    value: string,
    x: number,
    labelY: number,
    boxW: number,
    alignValue: 'left' | 'center' = 'left'
  ) => {
    const boxY = labelY + 0.8;
    const boxH = 3.4;
    // Printed label on top of the box (black form ink)
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(5.5);
    doc.setTextColor(...FORM_INK);
    doc.text(label, x, labelY);

    // Compact bordered box sized to expected text
    doc.rect(x, boxY, boxW, boxH);

    // Filled value in blue ballpoint pen ink
    if (value) {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(6.2);
      doc.setTextColor(...PEN_BLUE);
      const maxTextW = boxW - 2.4;
      let displayVal = value;
      while (displayVal.length > 1 && doc.getTextWidth(displayVal) > maxTextW) {
        displayVal = displayVal.slice(0, -1);
      }
      if (alignValue === 'center') {
        doc.text(displayVal, x + boxW / 2, boxY + 2.45, { align: 'center' });
      } else {
        doc.text(displayVal, x + 1.2, boxY + 2.45);
      }
    }
    doc.setTextColor(...FORM_INK);
  };

  // Row 1: Région | District Santé | Aire de Santé
  drawHeaderField('Région / Region', report.meta.region || '', marginX, 24.3, 40);
  drawHeaderField('District Santé / Health District', report.meta.districtSante || '', marginX + 52, 24.3, 48);
  drawHeaderField('Aire de Santé / Health Area', report.meta.aireSante || '', marginX + 112, 24.3, 48);

  // Row 2: Nom de la Formation Sanitaire | Année | Semaine Épidémiologique | De | Au
  drawHeaderField(
    'Nom de la Formation Sanitaire / Name of the Health Unit',
    report.meta.formationSanitaire || '',
    marginX,
    30.5,
    78
  );
  drawHeaderField('Année / Year', String(report.year), marginX + 86, 30.5, 16, 'center');
  drawHeaderField(
    'Semaine Épidémiologique / Epi Week',
    `S${String(report.week).padStart(2, '0')}`,
    marginX + 110,
    30.5,
    16,
    'center'
  );
  drawHeaderField('De / From', formatFrDate(report.startDate), marginX + 154, 30.5, 22, 'center');
  drawHeaderField('Au / To', formatFrDate(report.endDate), marginX + 184, 30.5, 22, 'center');

  const head = [
    [
      { content: 'N°', rowSpan: 3, styles: { halign: 'center', valign: 'middle' } },
      { content: 'MALADIES / EVENEMENTS', rowSpan: 3, styles: { halign: 'left', valign: 'middle' } },
      { content: 'CAS SUSPECTS / SUSPECT CASES', colSpan: 8, styles: { halign: 'center' } },
      { content: 'DECES / DEATHS', colSpan: 8, styles: { halign: 'center' } },
      { content: "NOMBRE D'ECHANTILLONS PRELEVES /\nNUMBER OF SAMPLES COLLECTED", rowSpan: 3, styles: { halign: 'center', valign: 'middle' } },
      { content: 'CAS CONFIRMES /\nCONFIRMED CASES', rowSpan: 3, styles: { halign: 'center', valign: 'middle' } },
    ],
    [
      { content: '0-14ans', colSpan: 2, styles: { halign: 'center' } },
      { content: '15-24ans', colSpan: 2, styles: { halign: 'center' } },
      { content: '25-64ans', colSpan: 2, styles: { halign: 'center' } },
      { content: '64 et plus', colSpan: 2, styles: { halign: 'center' } },
      { content: '0-14ans', colSpan: 2, styles: { halign: 'center' } },
      { content: '15-24ans', colSpan: 2, styles: { halign: 'center' } },
      { content: '25-64ans', colSpan: 2, styles: { halign: 'center' } },
      { content: '65 et plus', colSpan: 2, styles: { halign: 'center' } },
    ],
    ['M', 'F', 'M', 'F', 'M', 'F', 'M', 'F', 'M', 'F', 'M', 'F', 'M', 'F', 'M', 'F'].map((l) => ({
      content: l,
      styles: { halign: 'center' as const },
    })),
  ];

  const body = MINSANTE_ROWS.map((rowDef) => {
    const vals = report.rows[rowDef.num] || createEmptyMinsanteRow();
    const label =
      rowDef.num === 33 && report.otherEventNote
        ? `${rowDef.labelFr} (${report.otherEventNote})`
        : `${rowDef.labelFr} / ${rowDef.labelEn}`;
    return [
      String(rowDef.num),
      label,
      ...MINSANTE_COL_KEYS.map((colKey) => {
        if (rowDef.shadedCols.includes(colKey)) return '';
        return String(vals[colKey] ?? 0);
      }),
    ];
  });

  const numColStyle = { cellWidth: 9.0, halign: 'center' as const };

  autoTable(doc, {
    startY: 36,
    head: head as any,
    body,
    theme: 'grid',
    margin: { left: marginX, right: marginX, bottom: 16 },
    rowPageBreak: 'avoid',
    styles: {
      fontSize: 4.5,
      cellPadding: { top: 0.25, right: 0.35, bottom: 0.25, left: 0.35 },
      minCellHeight: 3.12,
      lineColor: [90, 90, 90],
      lineWidth: 0.14,
      textColor: [20, 20, 20],
      halign: 'center',
      valign: 'middle',
      overflow: 'linebreak',
    },
    headStyles: {
      fillColor: [226, 232, 240],
      textColor: [15, 23, 42],
      fontStyle: 'bold',
      fontSize: 4.55,
      cellPadding: { top: 0.3, right: 0.3, bottom: 0.3, left: 0.3 },
      minCellHeight: 3.1,
    },
    columnStyles: {
      0: { cellWidth: 6, halign: 'center' },
      1: { cellWidth: 78, halign: 'left', fontSize: 4.4 },
      2: numColStyle,
      3: numColStyle,
      4: numColStyle,
      5: numColStyle,
      6: numColStyle,
      7: numColStyle,
      8: numColStyle,
      9: numColStyle,
      10: numColStyle,
      11: numColStyle,
      12: numColStyle,
      13: numColStyle,
      14: numColStyle,
      15: numColStyle,
      16: numColStyle,
      17: numColStyle,
      18: { cellWidth: 21 },
      19: { cellWidth: 20 },
    },
    didParseCell: (data) => {
      if (data.section === 'body' && data.column.index >= 2) {
        const rowDef = MINSANTE_ROWS[data.row.index];
        const colKey = MINSANTE_COL_KEYS[data.column.index - 2];
        if (rowDef && colKey && rowDef.shadedCols.includes(colKey)) {
          data.cell.styles.fillColor = [28, 32, 38];
          data.cell.styles.textColor = [28, 32, 38];
        } else {
          data.cell.styles.textColor = PEN_BLUE;
        }
      }
    },
  });

  const finalY = (doc as any).lastAutoTable?.finalY || 186;
  const fy = Math.min(finalY + 3, 189);
  doc.setTextColor(...FORM_INK);

  doc.setFontSize(5.7);
  doc.setFont('helvetica', 'bolditalic');
  doc.text('* Maladie à notification immédiate / Immediate notifiable diseases', marginX, fy);

  // Vertically stacked left block: Dates
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(5.7);
  doc.text(
    "Date d'envoi à l'Aire de Santé / Date of Submission to the Health Area : ___________________",
    marginX,
    fy + 4.5
  );
  doc.text(
    'Date de Réception / Date of Reception : ___________________',
    marginX,
    fy + 9.5
  );

  // Vertically stacked 3-row legend (matching original form)
  const legX = marginX + 125;
  const legY = fy + 2.5;
  doc.setDrawColor(60, 60, 60);
  doc.setLineWidth(0.15);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(5.5);

  doc.setFillColor(200, 205, 212);
  doc.rect(legX, legY, 7, 2.7, 'FD');
  doc.text('Zone réservée au DS', legX + 9, legY + 2.1);

  doc.setFillColor(255, 255, 255);
  doc.rect(legX, legY + 3.4, 7, 2.7, 'FD');
  doc.text('Zone réservée à la FOSA', legX + 9, legY + 5.5);

  doc.setFillColor(28, 32, 38);
  doc.rect(legX, legY + 6.8, 7, 2.7, 'FD');
  doc.text('Aucun remplissage', legX + 9, legY + 8.9);

  // Far-right signature & stamp block
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(5.8);
  doc.text('Nom, Signature et Cachet /', pageW - marginX, fy + 4.5, { align: 'right' });
  doc.text('Name, Signature and Stamp', pageW - marginX, fy + 7.8, { align: 'right' });

  const fileName = `MINSANTE_Semaine_${String(report.week).padStart(2, '0')}_${report.year}.pdf`;
  doc.save(fileName);
}

export function exportMinsanteCsv(report: MinsanteWeeklyReport) {
  const headers = ['N°', 'Maladie / Événement', ...MINSANTE_COL_KEYS];
  const lines = [headers.join(';')];

  for (const rowDef of MINSANTE_ROWS) {
    const vals = report.rows[rowDef.num] || createEmptyMinsanteRow();
    const cells = MINSANTE_COL_KEYS.map((colKey) =>
      rowDef.shadedCols.includes(colKey) ? 'N/A' : String(vals[colKey] ?? 0)
    );
    lines.push([rowDef.num, `"${rowDef.labelFr.replace(/"/g, '""')}"`, ...cells].join(';'));
  }

  const blob = new Blob(['\uFEFF' + lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `MINSANTE_Semaine_${String(report.week).padStart(2, '0')}_${report.year}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}
