import { useEffect, useState } from 'react';
import { collection, onSnapshot } from 'firebase/firestore';
import { db } from '../firebase';
import { belongsToTenant } from './tenant';
import { offlineDb } from '../offline/offlineDb';

export interface EpisodeLabResultParam {
  name: string;
  value: string;
  unit?: string;
  refRange?: string;
  flag?: string;
  isAbnormal?: boolean;
}

export interface EpisodeLabExam {
  id: string;
  requestId?: string;
  bulletinRef?: string;
  name: string;
  status: 'TERMINE' | 'EN_ATTENTE';
  statusLabel: string;
  results: EpisodeLabResultParam[];
  conclusion?: string;
  technicianName?: string;
  prescribedAt?: string;
  prescribedMs?: number;
  validatedAt?: string;
  validatedMs?: number;
  notes?: string;
}

export interface EpisodeMedication {
  id: string;
  name: string;
  posology?: string;
  duration?: string;
  quantity?: number | string;
  packagingLabel?: string;
  isExternal?: boolean;
  status: 'DELIVRE' | 'EN_ATTENTE' | 'EXTERNE';
  statusLabel: string;
}

export interface EpisodeNursingAct {
  id: string;
  name: string;
  status: 'FAIT' | 'EN_ATTENTE';
  statusLabel: string;
  progressLabel?: string;
  executedAt?: string;
  executedBy?: string;
  executionObservation?: string;
  instructions?: string;
}

export interface EpisodeHospitalisation {
  id: string;
  bedId?: string;
  roomId?: string;
  roomName: string;
  bedName: string;
  roomStandard?: string;
  admissionDateFormatted: string;
  dischargeDateFormatted?: string;
  isOngoing: boolean;
  durationDays: number;
  doctorName?: string;
  visiteId?: string;
}

export interface ConsultationEpisode {
  id: string;
  consultationId: string;
  visiteId?: string;
  patientId: string;
  canonicalPatientKey: string;
  dmeNumber: string;
  patientName: string;
  patientObj?: any;
  age?: number | string;
  gender?: string;
  timestamp: number;
  dateFormatted: string; // DD/MM/YYYY
  timeFormatted: string; // HH:mm
  statusLabel: 'Clôturée' | 'Archivée' | 'En cours';
  doctor: string;
  service: string;
  motif: string;
  diagnosis: string;
  diagnosticPrincipal?: string;
  diagnosticDifferentiel?: string;
  observation: string;
  vitals?: {
    temp?: string | number;
    bp?: string;
    pulse?: string | number;
    spo2?: string | number;
    weight?: string | number;
    imc?: string | number;
  };
  medications: EpisodeMedication[];
  labExams: EpisodeLabExam[];
  nursingActs: EpisodeNursingAct[];
  hospitalisation?: EpisodeHospitalisation;
  partnerName?: string;
  paymentStatus: 'PAYE' | 'EXONERE' | 'EN_ATTENTE';
  paymentStatusLabel: 'Payé' | 'Exonéré' | 'En attente Caisse';
  totalAmount: number;
  amountPaid: number;
  isOrphanEpisode?: boolean;
}

const isEmptyClinicalPlaceholder = (val?: any): boolean => {
  const s = String(val || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[.\-–—_\s]+/g, ' ')
    .trim();
  return (
    !s ||
    s === 'neant' ||
    s === 'aucun' ||
    s === 'aucune' ||
    s === 'ras' ||
    s === 'r a s' ||
    s === 'n/a' ||
    s === 'na' ||
    s === 'none' ||
    s === 'sans' ||
    s === 'null' ||
    s === 'undefined'
  );
};

const resolveEpisodeAge = (pt?: any, fallbackAge?: any): number | string | undefined => {
  const rawAge = pt?.age ?? fallbackAge;
  if (rawAge !== undefined && rawAge !== null && rawAge !== '' && Number(rawAge) > 0) {
    return rawAge;
  }
  const dobRaw = pt?.birthDate || pt?.dateOfBirth || pt?.dateNaissance;
  if (dobRaw) {
    const dob = new Date(dobRaw);
    if (!Number.isNaN(dob.getTime())) {
      const now = new Date();
      let years = now.getFullYear() - dob.getFullYear();
      const m = now.getMonth() - dob.getMonth();
      if (m < 0 || (m === 0 && now.getDate() < dob.getDate())) years--;
      if (years >= 1) return years;
      const months = Math.max(0, (now.getFullYear() - dob.getFullYear()) * 12 + (now.getMonth() - dob.getMonth()));
      return months > 0 ? `${months} mois` : 0;
    }
  }
  if (rawAge === 0) return 0;
  return undefined;
};

export function canonicalizePatientId(raw?: string | null): string {
  const s = String(raw || '').trim();
  if (!s) return '';
  return s.replace(/^(PAT|DME)-/i, 'CANON-').toUpperCase();
}

export function parseSafeTimestamp(rawDate?: any, rawTime?: any): {
  ms: number;
  dateFormatted: string;
  timeFormatted: string;
  dayKey: string;
} {
  let d: Date | null = null;

  if (rawDate && typeof rawDate === 'object' && typeof rawDate.toDate === 'function') {
    d = rawDate.toDate();
  } else if (typeof rawDate === 'number' && !isNaN(rawDate)) {
    d = new Date(rawDate);
  } else if (typeof rawDate === 'string' && rawDate.trim()) {
    const str = rawDate.trim();
    // Handle DD/MM/YYYY
    const dmy = str.match(/^(\d{2})\/(\d{2})\/(\d{4})/);
    if (dmy) {
      d = new Date(Number(dmy[3]), Number(dmy[2]) - 1, Number(dmy[1]));
    } else {
      const parsed = new Date(str);
      if (!isNaN(parsed.getTime())) d = parsed;
    }
  }

  if (!d || isNaN(d.getTime())) {
    return {
      ms: 0,
      dateFormatted: 'Date N/R',
      timeFormatted: typeof rawTime === 'string' && rawTime ? rawTime.slice(0, 5) : '',
      dayKey: 'unknown',
    };
  }

  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');

  const explicitTime =
    typeof rawTime === 'string' && /^\d{1,2}:\d{2}/.test(rawTime.trim())
      ? rawTime.trim().slice(0, 5)
      : '';
  const timeFormatted = explicitTime || (hh === '00' && min === '00' ? '' : `${hh}:${min}`);

  return {
    ms: d.getTime(),
    dateFormatted: `${dd}/${mm}/${yyyy}`,
    timeFormatted,
    dayKey: `${yyyy}-${mm}-${dd}`,
  };
}

function buildMedicationRows(rxDoc: any): EpisodeMedication[] {
  const items = Array.isArray(rxDoc.items) ? rxDoc.items : [];
  const isDelivered =
    Boolean(rxDoc.isDelivered) ||
    ['served', 'delivered', 'delivre', 'délivré', 'completed', 'dispensed'].includes(
      String(rxDoc.status || '').toLowerCase()
    );
  const status: 'DELIVRE' | 'EN_ATTENTE' = isDelivered ? 'DELIVRE' : 'EN_ATTENTE';
  const statusLabel = isDelivered ? 'Délivré' : 'En attente';

  if (items.length === 0) {
    const text = String(rxDoc.treatment || rxDoc.prescription || rxDoc.name || '').trim();
    if (isEmptyClinicalPlaceholder(text)) return [];
    return [
      {
        id: `${rxDoc.id}-0`,
        name: text,
        status,
        statusLabel,
      },
    ];
  }

  return items.map((it: any, idx: number) => {
    const isExt = Boolean(it.est_externe || it.isExternal || it.externe);
    return {
      id: `${rxDoc.id}-${idx}`,
      name: String(it.name || it.medicationName || it.productName || 'Médicament').trim(),
      posology: String(it.posology || it.dosageScheme || it.dosage || it.instructions || '').trim() || undefined,
      duration: String(it.duration || it.duree || '').trim() || undefined,
      quantity: it.quantity ?? it.qty ?? it.quantite ?? it.totalBoxes ?? undefined,
      packagingLabel:
        String(
          it.packagingLabel ||
            it.conditionnementLabel ||
            it.unitLabel ||
            it.unite_base_label ||
            it.unit ||
            ''
        ).trim() || undefined,
      isExternal: isExt,
      status: isExt ? 'EXTERNE' : status,
      statusLabel: isExt ? 'Hors pharmacie' : statusLabel,
    };
  });
}

export function detectAbnormalLabParam(value: string, refRange?: string, flag?: string): boolean {
  const f = String(flag || '').toUpperCase();
  if (/^(H|L|HIGH|LOW|ABNORMAL|ANORMAL|POSITIF|POSITIVE|ELEVE|BAS|CRITIQUE|\+|\+\+)$/.test(f)) {
    return true;
  }
  const numVal = parseFloat(String(value || '').replace(',', '.'));
  if (!isNaN(numVal) && refRange) {
    const rangeMatch = String(refRange).replace(',', '.').match(/(-?\d+(?:\.\d+)?)\s*[-–à]\s*(-?\d+(?:\.\d+)?)/);
    if (rangeMatch) {
      const min = parseFloat(rangeMatch[1]);
      const max = parseFloat(rangeMatch[2]);
      if (!isNaN(min) && !isNaN(max) && (numVal < min || numVal > max)) {
        return true;
      }
    }
  }
  return false;
}

function extractLabParamsFromDoc(source: any): EpisodeLabResultParam[] {
  if (!source) return [];

  const rawList =
    (Array.isArray(source?.results) && source.results) ||
    (Array.isArray(source?.parametres) && source.parametres) ||
    (Array.isArray(source?.parameters) && source.parameters) ||
    (Array.isArray(source?.valeurs) && source.valeurs) ||
    [];

  if (rawList.length > 0) {
    return rawList.map((r: any) => {
      const value = String(r.value ?? r.valeur ?? r.result ?? r.resultat ?? '-');
      const refRange =
        r.valeurReference ||
        r.reference ||
        r.refRange ||
        r.normalRange ||
        r.norme ||
        r.valeursNormales ||
        undefined;
      const flag = r.flag || r.interpretation || r.statut || undefined;
      return {
        name: String(r.parameter || r.parametre || r.name || r.nom || r.label || 'Paramètre'),
        value,
        unit: r.unit || r.unite ? String(r.unit || r.unite) : undefined,
        refRange: refRange ? String(refRange) : undefined,
        flag: flag ? String(flag) : undefined,
        isAbnormal:
          Boolean(r.isAbnormal || r.isAnormal || r.anormal) ||
          detectAbnormalLabParam(value, refRange, flag),
      };
    });
  }

  // Support ResultatLaboratoire.lignes[] (Lab.tsx / ResultatsTab.tsx schema)
  if (Array.isArray(source?.lignes) && source.lignes.length > 0) {
    const flattened: EpisodeLabResultParam[] = [];
    source.lignes.forEach((ligne: any) => {
      if (Array.isArray(ligne?.parametres) && ligne.parametres.length > 0) {
        flattened.push(...extractLabParamsFromDoc({ parametres: ligne.parametres }));
      }
    });
    if (flattened.length > 0) return flattened;
  }

  // Fallback for key-value result maps (e.g. { Hémoglobine: "12.4 g/dL" })
  if (source?.resultValues && typeof source.resultValues === 'object' && !Array.isArray(source.resultValues)) {
    return Object.entries(source.resultValues).map(([k, v]) => ({
      name: k,
      value: String(v ?? '-'),
      isAbnormal: false,
    }));
  }

  // Single scalar result field
  if (source?.valeur || source?.resultValue || source?.resultat) {
    const val = String(source.valeur ?? source.resultValue ?? source.resultat);
    const refRange = source.valeurReference || source.valeursNormales || source.reference || source.norme || undefined;
    return [
      {
        name: String(source.examenNom || source.examName || source.name || 'Résultat'),
        value: val,
        unit: source.unite || source.unit || undefined,
        refRange: refRange ? String(refRange) : undefined,
        isAbnormal:
          Boolean(source.isAnormal || source.anormal) ||
          detectAbnormalLabParam(val, refRange, source.interpretation),
      },
    ];
  }
  return [];
}

function buildLabExamRows(labDoc: any, matchedResults: any[] = []): EpisodeLabExam[] {
  const bestRes = matchedResults[0] || null;
  const rawStatus = String(bestRes?.statut || bestRes?.status || labDoc.statut || labDoc.status || '').toLowerCase();

  // Gather all LigneResultat entries across matched lab_results (Lab.tsx schema)
  const allLignes: any[] = [];
  matchedResults.forEach((r) => {
    if (Array.isArray(r?.lignes)) allLignes.push(...r.lignes);
  });
  if (Array.isArray(labDoc?.lignes)) {
    allLignes.push(...labDoc.lignes);
  }

  const combinedParams = [
    ...extractLabParamsFromDoc(bestRes),
    ...extractLabParamsFromDoc(labDoc),
  ];
  const uniqueParams = combinedParams.filter(
    (p, idx, arr) => arr.findIndex((x) => x.name.toLowerCase() === p.name.toLowerCase()) === idx
  );

  const isDone =
    ['completed', 'done', 'termine', 'terminé', 'validated', 'validé', 'ready', 'prêt', 'prêt pour validation'].includes(
      rawStatus
    ) ||
    Boolean(bestRes?.validatedAt || bestRes?.dateValidation || labDoc.validatedAt) ||
    uniqueParams.length > 0 ||
    allLignes.length > 0;

  const status: 'TERMINE' | 'EN_ATTENTE' = isDone ? 'TERMINE' : 'EN_ATTENTE';
  const statusLabel = isDone ? 'Terminé' : 'En attente';

  let examEntries: { name: string; examId?: string }[] = [];
  if (Array.isArray(labDoc.exams) && labDoc.exams.length > 0) {
    examEntries = labDoc.exams
      .map((e: any) =>
        typeof e === 'string'
          ? { name: e }
          : { name: String(e?.name || e?.examName || '').trim(), examId: e?.acte_id || e?.id || e?.examId }
      )
      .filter((e: any) => Boolean(e.name));
  } else if (allLignes.length > 0) {
    examEntries = allLignes.map((l: any) => ({
      name: String(l?.examName || 'Examen de Laboratoire').trim(),
      examId: l?.examId,
    }));
  } else {
    examEntries = [
      {
        name: String(labDoc.examName || labDoc.examenNom || labDoc.name || 'Examen de Laboratoire'),
      },
    ];
  }

  const prescParsed = parseSafeTimestamp(labDoc.createdAt || labDoc.date);
  const valRaw =
    bestRes?.dateValidation ||
    bestRes?.validatedAt ||
    bestRes?.dateSaisie ||
    bestRes?.dateResultat ||
    bestRes?.updatedAt ||
    labDoc.validatedAt ||
    labDoc.updatedAt;
  const validatedParsed = valRaw ? parseSafeTimestamp(valRaw) : null;
  const validatedAt =
    validatedParsed && validatedParsed.ms > 0
      ? `${validatedParsed.dateFormatted}${validatedParsed.timeFormatted ? ` à ${validatedParsed.timeFormatted}` : ''}`
      : undefined;

  const globalConclusion =
    String(
      bestRes?.conclusion ||
        bestRes?.commentaireGlobal ||
        bestRes?.remarquesValidation ||
        bestRes?.interpretation ||
        bestRes?.commentaire ||
        labDoc.conclusion ||
        labDoc.interpretation ||
        ''
    ).trim() || undefined;

  const technicianName =
    bestRes?.validePar ||
    bestRes?.validatedBy ||
    bestRes?.saisiPar ||
    bestRes?.technicianName ||
    bestRes?.biologistName ||
    bestRes?.laborantin ||
    labDoc.validePar ||
    labDoc.validatedBy ||
    labDoc.technicianName ||
    labDoc.biologistName ||
    undefined;

  return examEntries.map((entry, idx) => {
    const examName = entry.name;
    const normName = examName.toLowerCase();

    // 1. Try matching a specific LigneResultat inside lab_results.lignes[]
    const matchedLigne =
      allLignes.find(
        (l) =>
          (entry.examId && l.examId && String(l.examId) === String(entry.examId)) ||
          String(l.examName || '').toLowerCase() === normName ||
          String(l.examName || '').toLowerCase().includes(normName) ||
          normName.includes(String(l.examName || '').toLowerCase())
      ) || (allLignes.length === examEntries.length ? allLignes[idx] : undefined);

    // 2. Fallback to matching a flat lab_results doc by exam name
    const specificRes = matchedResults.find((r) =>
      String(r.examenNom || r.examName || r.name || '').toLowerCase().includes(normName)
    );

    const paramsForExam = matchedLigne
      ? extractLabParamsFromDoc({ parametres: matchedLigne.parametres })
      : specificRes
      ? extractLabParamsFromDoc(specificRes)
      : idx === 0
      ? uniqueParams
      : [];

    const ligneConclusion = String(matchedLigne?.conclusion || '').trim();
    const examConclusion =
      ligneConclusion ||
      String(specificRes?.conclusion || specificRes?.interpretation || '').trim() ||
      (idx === 0 ? globalConclusion : undefined) ||
      globalConclusion;

    const examDone = paramsForExam.length > 0 || Boolean(ligneConclusion) || status === 'TERMINE';

    return {
      id: `${labDoc.id}-${idx}`,
      requestId: labDoc.id,
      bulletinRef: labDoc.bulletinRef || labDoc.code || labDoc.id,
      name: examName,
      status: examDone ? 'TERMINE' : 'EN_ATTENTE',
      statusLabel: examDone ? 'Terminé' : 'En attente',
      results: paramsForExam,
      conclusion: examConclusion || undefined,
      technicianName: specificRes?.validePar || specificRes?.validatedBy || specificRes?.saisiPar || technicianName,
      prescribedAt:
        prescParsed.ms > 0
          ? `${prescParsed.dateFormatted}${prescParsed.timeFormatted ? ` à ${prescParsed.timeFormatted}` : ''}`
          : undefined,
      prescribedMs: prescParsed.ms,
      validatedAt,
      validatedMs: validatedParsed?.ms || 0,
      notes: labDoc.clinicalInfo || labDoc.notes || undefined,
    };
  });
}

function buildNursingActRow(actDoc: any): EpisodeNursingAct {
  const rawStatus = String(actDoc.status || '').toUpperCase();
  const isDone = rawStatus === 'FAIT' || rawStatus === 'DONE' || rawStatus === 'COMPLETED' || rawStatus === 'TERMINÉ';
  const stages = Array.isArray(actDoc.stages) ? actDoc.stages : Array.isArray(actDoc.etapes) ? actDoc.etapes : [];
  let progressLabel: string | undefined;
  if (stages.length > 0) {
    const doneCount = stages.filter((s: any) =>
      ['FAIT', 'DONE', 'COMPLETED', 'EXECUTED'].includes(String(s?.status || '').toUpperCase()) ||
      Boolean(s?.done || s?.completed)
    ).length;
    progressLabel = `${doneCount}/${stages.length} étapes`;
  } else if (actDoc.totalSessions && Number(actDoc.totalSessions) > 1) {
    progressLabel = `${Number(actDoc.completedSessions || (isDone ? actDoc.totalSessions : 0))}/${actDoc.totalSessions} séances`;
  }

  const execTime = actDoc.heure_execution || actDoc.executedAt || actDoc.completedAt || actDoc.updatedAt;
  const parsedExec = execTime ? parseSafeTimestamp(execTime) : null;
  const executedAt =
    parsedExec && parsedExec.ms > 0
      ? `${parsedExec.dateFormatted}${parsedExec.timeFormatted ? ` à ${parsedExec.timeFormatted}` : ''}`
      : undefined;

  const executionObservation = String(
    actDoc.observation_infirmier ||
      actDoc.executionNotes ||
      actDoc.nurseNotes ||
      actDoc.notesInfirmier ||
      actDoc.observation ||
      ''
  ).trim() || undefined;

  return {
    id: actDoc.id,
    name: String(actDoc.actName || actDoc.actType || actDoc.name || 'Soin Infirmier'),
    status: isDone ? 'FAIT' : 'EN_ATTENTE',
    statusLabel: isDone ? 'Fait' : 'En attente',
    progressLabel,
    executedAt,
    executedBy: actDoc.executedBy || actDoc.nurseName || actDoc.infirmierNom || undefined,
    executionObservation,
    instructions: actDoc.instructions || actDoc.notes || undefined,
  };
}

function buildHospitalisationSummary(inpDoc: any, roomsMap: Map<string, any>): EpisodeHospitalisation {
  const adm = parseSafeTimestamp(
    inpDoc.admittedAt || inpDoc.date_admission || inpDoc.admissionDate || inpDoc.createdAt,
    inpDoc.admissionTime
  );
  const rawDisch = inpDoc.dischargedAt || inpDoc.date_sortie || inpDoc.dischargeDate;
  const disch = rawDisch ? parseSafeTimestamp(rawDisch) : null;
  const st = String(inpDoc.statut || inpDoc.status || '').toUpperCase();
  const isOngoing =
    !disch?.ms &&
    !['DISCHARGED', 'TERMINE', 'TERMINÉ', 'SORTI', 'CLOSED', 'ARCHIVE'].includes(st);

  const endMs = disch?.ms || Date.now();
  const durationDays = adm.ms > 0 ? Math.max(1, Math.ceil((endMs - adm.ms) / 86400000)) : 1;
  const roomObj = inpDoc.roomId ? roomsMap.get(String(inpDoc.roomId)) : null;

  return {
    id: inpDoc.id,
    bedId: inpDoc.bedId || inpDoc.lit_id,
    roomId: inpDoc.roomId || inpDoc.chambre_id,
    roomName: String(inpDoc.roomName || roomObj?.name || 'Chambre'),
    bedName: String(inpDoc.bedName || inpDoc.litName || 'Lit'),
    roomStandard: String(inpDoc.roomTypeLabel || inpDoc.roomType || roomObj?.type || 'Standard'),
    admissionDateFormatted: `${adm.dateFormatted}${adm.timeFormatted ? ` à ${adm.timeFormatted}` : ''}`,
    dischargeDateFormatted:
      disch && disch.ms > 0
        ? `${disch.dateFormatted}${disch.timeFormatted ? ` à ${disch.timeFormatted}` : ''}`
        : undefined,
    isOngoing,
    durationDays,
    doctorName: inpDoc.doctorName || inpDoc.admissionDoctor || undefined,
    visiteId: inpDoc.visite_id || inpDoc.visitId || undefined,
  };
}

export interface RawHistoryCollections {
  consultations: any[];
  prescriptions: any[];
  labRequests: any[];
  labResults?: any[];
  nursingActs: any[];
  inpatientRecords: any[];
  rooms: any[];
  paymentRequests: any[];
  patients: any[];
}

/**
 * Pure aggregation engine: groups all prescriptions, lab exams, nursing acts,
 * inpatient stays, and billing status under their parent Consultation / Episode.
 */
export function aggregateConsultationEpisodes(
  raw: RawHistoryCollections,
  filterPatientId?: string
): ConsultationEpisode[] {
  const ptLookup = new Map<string, any>();
  raw.patients.forEach((p) => {
    if (p.id) ptLookup.set(String(p.id), p);
    if (p.patientId) ptLookup.set(String(p.patientId), p);
    if (p.dmeId) ptLookup.set(String(p.dmeId), p);
    const ck = canonicalizePatientId(p.patientId || p.dmeId || p.id);
    if (ck) ptLookup.set(ck, p);
  });

  const roomsMap = new Map<string, any>();
  raw.rooms.forEach((r) => {
    if (r.id) roomsMap.set(String(r.id), r);
  });

  const targetCanon = filterPatientId ? canonicalizePatientId(filterPatientId) : '';
  const matchesPatientFilter = (pid?: string, dme?: string) => {
    if (!targetCanon) return true;
    const c1 = canonicalizePatientId(pid);
    const c2 = canonicalizePatientId(dme);
    return (
      c1 === targetCanon ||
      c2 === targetCanon ||
      String(pid || '') === String(filterPatientId)
    );
  };

  // 1. Seed primary episodes from `consultations`
  const episodes: ConsultationEpisode[] = [];
  const episodeById = new Map<string, ConsultationEpisode>();
  const episodeByVisiteId = new Map<string, ConsultationEpisode>();
  const episodesByPatientDay = new Map<string, ConsultationEpisode[]>();

  raw.consultations.forEach((c) => {
    const pid = String(c.patientId || c.patientIdRaw || c.dmeId || '');
    const pt = ptLookup.get(pid) || ptLookup.get(canonicalizePatientId(pid)) || null;
    const canonKey = canonicalizePatientId(pt?.patientId || pt?.id || pid || c.patientName || c.patient);
    if (!matchesPatientFilter(pid, pt?.dmeId || pt?.id)) return;

    const parsed = parseSafeTimestamp(c.createdAt || c.date, c.time);
    const resolvedName = pt
      ? `${pt.lastName || ''} ${pt.firstName || ''}`.trim() || c.patient || c.patientName || 'Patient'
      : String(c.patient || c.patientName || 'Patient Inconnu');

    const rawStatus = String(c.status || '').toLowerCase();
    const statusLabel: ConsultationEpisode['statusLabel'] =
      rawStatus === 'en_cours' || rawStatus === 'in_progress' || rawStatus === 'draft' || rawStatus === 'brouillon'
        ? 'En cours'
        : rawStatus === 'archived' || rawStatus === 'archivée'
        ? 'Archivée'
        : 'Clôturée';

    const serviceLabel =
      c.service ||
      (c.type === 'CPN / Maternité' || /matern/i.test(String(c.type || ''))
        ? 'Maternité'
        : /urgence/i.test(String(c.type || ''))
        ? 'Urgences'
        : 'Consultation');

    const ep: ConsultationEpisode = {
      id: c.id,
      consultationId: c.id,
      visiteId: c.visite_id || c.visitId || undefined,
      patientId: pt?.patientId || pt?.id || pid || canonKey,
      canonicalPatientKey: canonKey,
      dmeNumber: pt?.dmeNumber || pt?.dmeId || pt?.id || pid || 'N/R',
      patientName: resolvedName,
      patientObj: pt || {
        id: pid || c.id,
        patientId: pid || c.id,
        lastName: resolvedName.split(' ')[0] || resolvedName,
        firstName: resolvedName.split(' ').slice(1).join(' '),
        age: c.age || 30,
        gender: c.gender || 'M',
      },
      age: resolveEpisodeAge(pt, c.age),
      gender: pt?.gender ?? c.gender,
      timestamp: parsed.ms,
      dateFormatted: parsed.dateFormatted,
      timeFormatted: parsed.timeFormatted,
      statusLabel,
      doctor: String(c.doctor || c.doctorName || 'Dr. Référent'),
      service: String(serviceLabel),
      motif: String(c.motif || c.reason || c.type || 'Consultation médicale').trim(),
      diagnosis: String(c.diagnostic_principal || c.diagnosis || c.diagnostic || '').trim(),
      diagnosticPrincipal: String(c.diagnostic_principal || c.diagnosis || c.diagnostic || '').trim() || undefined,
      diagnosticDifferentiel: String(c.diagnostic_differentiel || '').trim() || undefined,
      observation: String(c.observation || c.notes || c.clinicalNotes || '').trim(),
      vitals: c.vitals
        ? {
            temp: c.vitals.temp ?? c.vitals.temperature,
            bp:
              c.vitals.bp ||
              (c.vitals.bpSys ? `${c.vitals.bpSys}/${c.vitals.bpDia || 80}` : undefined),
            pulse: c.vitals.pulse ?? c.vitals.heartRate,
            spo2: c.vitals.spo2,
            weight: c.vitals.weight ?? c.vitals.poids,
            imc: c.vitals.imc ?? c.vitals.bmi,
          }
        : undefined,
      medications: [],
      labExams: [],
      nursingActs: [],
      partnerName: c.partenaire_nom || pt?.partenaire_nom || undefined,
      paymentStatus: 'EN_ATTENTE',
      paymentStatusLabel: 'En attente Caisse',
      totalAmount: 0,
      amountPaid: 0,
    };

    // If the consultation itself carried inline treatment/exams strings without child docs, keep them ready as fallback
    // Exclude placeholder values like "Néant", "Aucun", "RAS", "-"
    if (c.treatment && typeof c.treatment === 'string' && !isEmptyClinicalPlaceholder(c.treatment)) {
      ep.medications.push({
        id: `${c.id}-inline-rx`,
        name: c.treatment.trim(),
        status: 'EN_ATTENTE',
        statusLabel: 'Prescrit',
      });
    }

    episodes.push(ep);
    episodeById.set(c.id, ep);
    if (ep.visiteId) episodeByVisiteId.set(ep.visiteId, ep);
    const pdKey = `${canonKey}::${parsed.dayKey}`;
    const bucket = episodesByPatientDay.get(pdKey) || [];
    bucket.push(ep);
    episodesByPatientDay.set(pdKey, bucket);
  });

  // Helper to resolve or create a cohesive episode for child events
  const findOrCreateEpisodeForChild = (child: any, fallbackService: string): ConsultationEpisode | null => {
    const pid = String(child.patientId || child.dmeId || '');
    const pt = ptLookup.get(pid) || ptLookup.get(canonicalizePatientId(pid)) || null;
    const canonKey = canonicalizePatientId(pt?.patientId || pt?.id || pid || child.patientName);
    if (!canonKey || !matchesPatientFilter(pid, pt?.dmeId || pt?.id)) return null;

    // 1. Exact consultation_id match
    const cid = child.consultation_id || child.consultationId;
    if (cid && episodeById.has(String(cid))) {
      return episodeById.get(String(cid))!;
    }

    // 2. Exact visite_id match
    const vid = child.visite_id || child.visitId;
    if (vid && episodeByVisiteId.has(String(vid))) {
      return episodeByVisiteId.get(String(vid))!;
    }

    // 3. Same patient + same day (or closest consultation within 18 hours)
    const parsed = parseSafeTimestamp(
      child.createdAt || child.date || child.admittedAt || child.admissionDate,
      child.time
    );
    const pdKey = `${canonKey}::${parsed.dayKey}`;
    const sameDayList = episodesByPatientDay.get(pdKey);
    if (sameDayList && sameDayList.length > 0) {
      return sameDayList[0];
    }

    if (parsed.ms > 0) {
      let closest: ConsultationEpisode | null = null;
      let minDiff = 18 * 3600 * 1000;
      for (const ep of episodes) {
        if (ep.canonicalPatientKey !== canonKey || !ep.timestamp) continue;
        const diff = Math.abs(ep.timestamp - parsed.ms);
        if (diff < minDiff) {
          minDiff = diff;
          closest = ep;
        }
      }
      if (closest) return closest;
    }

    // 4. Create one grouped episode per (patient + visite_id or day) so orphan acts never scatter
    const orphanId = vid ? `EP-${vid}` : `EP-${canonKey}-${parsed.dayKey}`;
    if (episodeById.has(orphanId)) {
      return episodeById.get(orphanId)!;
    }

    const resolvedName = pt
      ? `${pt.lastName || ''} ${pt.firstName || ''}`.trim() || child.patientName || 'Patient'
      : String(child.patientName || child.patient || 'Patient Inconnu');

    const ep: ConsultationEpisode = {
      id: orphanId,
      consultationId: orphanId,
      visiteId: vid || undefined,
      patientId: pt?.patientId || pt?.id || pid || canonKey,
      canonicalPatientKey: canonKey,
      dmeNumber: pt?.dmeNumber || pt?.dmeId || pt?.id || pid || 'N/R',
      patientName: resolvedName,
      patientObj: pt || {
        id: pid || orphanId,
        patientId: pid || orphanId,
        lastName: resolvedName.split(' ')[0] || resolvedName,
        firstName: resolvedName.split(' ').slice(1).join(' '),
        age: child.patientAge || 30,
        gender: child.patientGender || 'M',
      },
      age: resolveEpisodeAge(pt, child.patientAge),
      gender: pt?.gender ?? child.patientGender,
      timestamp: parsed.ms,
      dateFormatted: parsed.dateFormatted,
      timeFormatted: parsed.timeFormatted,
      statusLabel: 'Archivée',
      doctor: String(child.doctorName || child.doctor || child.prescribedBy || child.prescriberName || 'Praticien'),
      service: fallbackService,
      motif: `Épisode ${fallbackService}`,
      diagnosis: '',
      observation: String(child.clinicalInfo || child.notes || '').trim(),
      medications: [],
      labExams: [],
      nursingActs: [],
      partnerName: pt?.partenaire_nom || undefined,
      paymentStatus: 'EN_ATTENTE',
      paymentStatusLabel: 'En attente Caisse',
      totalAmount: 0,
      amountPaid: 0,
      isOrphanEpisode: true,
    };

    episodes.push(ep);
    episodeById.set(orphanId, ep);
    if (vid) episodeByVisiteId.set(String(vid), ep);
    const bucket = episodesByPatientDay.get(pdKey) || [];
    bucket.push(ep);
    episodesByPatientDay.set(pdKey, bucket);
    return ep;
  };

  // 2. Attach Prescriptions (Médicaments)
  raw.prescriptions.forEach((rx) => {
    const ep = findOrCreateEpisodeForChild(rx, 'Pharmacie');
    if (!ep) return;
    const rows = buildMedicationRows(rx);
    if (rows.length > 0) {
      // Replace generic inline fallback if structured prescription exists
      ep.medications = ep.medications.filter((m) => !m.id.endsWith('-inline-rx'));
      ep.medications.push(...rows);
    }
  });

  // 3. Attach Lab Exams (Examens de Laboratoire) joined with `lab_results`
  const labResultsList = Array.isArray(raw.labResults) ? raw.labResults : [];
  const usedLabResultIds = new Set<string>();
  raw.labRequests.forEach((lab) => {
    const ep = findOrCreateEpisodeForChild(lab, 'Laboratoire');
    if (!ep) return;
    const matchedRes = labResultsList.filter((r) => {
      if (r.requestId === lab.id || r.labRequestId === lab.id || r.demandeId === lab.id) {
        usedLabResultIds.add(r.id);
        return true;
      }
      return false;
    });
    ep.labExams.push(...buildLabExamRows(lab, matchedRes));
  });

  // Also attach any standalone lab_results whose requestId wasn't in lab_requests
  labResultsList.forEach((res) => {
    if (usedLabResultIds.has(res.id)) return;
    const ep = findOrCreateEpisodeForChild(res, 'Laboratoire');
    if (!ep) return;
    ep.labExams.push(...buildLabExamRows(res, [res]));
  });

  // 4. Attach Nursing Acts (Soins Infirmiers)
  raw.nursingActs.forEach((act) => {
    const ep = findOrCreateEpisodeForChild(act, 'Soins Infirmiers');
    if (!ep) return;
    ep.nursingActs.push(buildNursingActRow(act));
  });

  // 5. Attach Inpatient Admissions (Hospitalisations Associées)
  raw.inpatientRecords.forEach((inp) => {
    const ep = findOrCreateEpisodeForChild(inp, 'Hospitalisation');
    if (!ep) return;
    ep.hospitalisation = buildHospitalisationSummary(inp, roomsMap);
  });

  // 6. Attach Financial & Partner Status from payment_requests
  raw.paymentRequests.forEach((pr) => {
    const pid = String(pr.patientId || pr.patientDme || '');
    const canonKey = canonicalizePatientId(pid);
    if (!canonKey || !matchesPatientFilter(pid, pr.patientDme)) return;

    let targetEp: ConsultationEpisode | undefined;
    if (pr.consultation_id && episodeById.has(String(pr.consultation_id))) {
      targetEp = episodeById.get(String(pr.consultation_id));
    } else if (pr.visite_id && episodeByVisiteId.has(String(pr.visite_id))) {
      targetEp = episodeByVisiteId.get(String(pr.visite_id));
    } else {
      const parsed = parseSafeTimestamp(pr.createdAt || pr.date);
      const list = episodesByPatientDay.get(`${canonKey}::${parsed.dayKey}`);
      if (list && list.length > 0) targetEp = list[0];
    }

    if (!targetEp) return;
    const total = Number(pr.totalAmount ?? pr.amount ?? 0);
    const paid = Number(pr.amountPaid ?? 0);
    targetEp.totalAmount += total;
    targetEp.amountPaid += paid;
    if (!targetEp.partnerName && (pr.partenaire_nom || pr.insuranceName)) {
      targetEp.partnerName = String(pr.partenaire_nom || pr.insuranceName);
    }
    const st = String(pr.status || '').toUpperCase();
    if (st === 'EXONERE' || st === 'FREE' || st === 'GRATUIT') {
      targetEp.paymentStatus = 'EXONERE';
      targetEp.paymentStatusLabel = 'Exonéré';
    } else if (st === 'PAID' || st === 'SOLDE' || st === 'SOLDÉ' || (total > 0 && paid >= total)) {
      targetEp.paymentStatus = 'PAYE';
      targetEp.paymentStatusLabel = 'Payé';
    }
  });

  // Final cleanup: deduplicate duplicate lab requests for the same exam within an episode,
  // and mark Payé cleanly if fully settled
  episodes.forEach((ep) => {
    if (ep.labExams.length > 1) {
      const dedupedLabs = new Map<string, EpisodeLabExam>();
      ep.labExams.forEach((ex) => {
        const key = `${(ex.name || '').trim().toLowerCase()}::${ex.status}`;
        const existing = dedupedLabs.get(key);
        if (!existing) {
          dedupedLabs.set(key, ex);
          return;
        }
        const existingRichness =
          (existing.results?.length || 0) * 100 + (existing.conclusion ? 10 : 0);
        const currentRichness =
          (ex.results?.length || 0) * 100 + (ex.conclusion ? 10 : 0);
        const existingTs = existing.validatedMs || existing.prescribedMs || 0;
        const currentTs = ex.validatedMs || ex.prescribedMs || 0;
        if (
          currentRichness > existingRichness ||
          (currentRichness === existingRichness && currentTs > existingTs)
        ) {
          dedupedLabs.set(key, ex);
        }
      });
      ep.labExams = Array.from(dedupedLabs.values());
    }
    if (ep.totalAmount > 0 && ep.amountPaid >= ep.totalAmount) {
      ep.paymentStatus = 'PAYE';
      ep.paymentStatusLabel = 'Payé';
    }
  });

  return episodes.sort((a, b) => b.timestamp - a.timestamp);
}

/**
 * Shared React hook powering BOTH Historique Patient and Consultation > Archives
 * with identical online Firestore + offline Dexie IndexedDB parity.
 */
export function useConsultationEpisodes(
  activeTenantId: string,
  filterPatientId?: string
): {
  episodes: ConsultationEpisode[];
  loading: boolean;
} {
  const [raw, setRaw] = useState<RawHistoryCollections>({
    consultations: [],
    prescriptions: [],
    labRequests: [],
    labResults: [],
    nursingActs: [],
    inpatientRecords: [],
    rooms: [],
    paymentRequests: [],
    patients: [],
  });
  const [loading, setLoading] = useState(true);

  // 1. Hydrate immediately from IndexedDB so offline mode works instantaneously
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const [pts, labs, soins, chLits, factures] = await Promise.all([
          offlineDb.patients.where('hospital_id').equals(activeTenantId).toArray(),
          offlineDb.labo_demandes.where('hospital_id').equals(activeTenantId).toArray(),
          offlineDb.soins_planning.where('hospital_id').equals(activeTenantId).toArray(),
          offlineDb.chambres_lits.where('hospital_id').equals(activeTenantId).toArray(),
          offlineDb.factures.where('hospital_id').equals(activeTenantId).toArray(),
        ]);
        if (!active) return;
        setRaw((prev) => ({
          ...prev,
          patients: prev.patients.length > 0 ? prev.patients : pts.map((r) => ({ id: r.id, ...r.data })),
          labRequests: prev.labRequests.length > 0 ? prev.labRequests : labs.map((r) => ({ id: r.id, ...r.data })),
          nursingActs: prev.nursingActs.length > 0 ? prev.nursingActs : soins.map((r) => ({ id: r.id, ...r.data })),
          inpatientRecords:
            prev.inpatientRecords.length > 0
              ? prev.inpatientRecords
              : chLits.filter((r) => r.source_collection === 'inpatient_records').map((r) => ({ id: r.id, ...r.data })),
          rooms:
            prev.rooms.length > 0
              ? prev.rooms
              : chLits.filter((r) => r.source_collection === 'rooms').map((r) => ({ id: r.id, ...r.data })),
          paymentRequests:
            prev.paymentRequests.length > 0
              ? prev.paymentRequests
              : factures.filter((r) => r.source_collection === 'payment_requests').map((r) => ({ id: r.id, ...r.data })),
        }));
      } catch {
        // IndexedDB hydration optional
      }
    })();
    return () => {
      active = false;
    };
  }, [activeTenantId]);

  // 2. Live Firestore subscriptions (strictly scoped by activeTenantId)
  useEffect(() => {
    const subs = [
      onSnapshot(
        collection(db, 'consultations'),
        (snap) => {
          const docs = snap.docs
            .map((d) => ({ id: d.id, ...d.data() }))
            .filter((d) => belongsToTenant(d, activeTenantId));
          setRaw((prev) => ({ ...prev, consultations: docs }));
          setLoading(false);
        },
        () => setLoading(false)
      ),
      onSnapshot(
        collection(db, 'pending_prescriptions'),
        (snap) => {
          const pendingDocs = snap.docs
            .map((d) => ({ id: d.id, ...d.data(), _source: 'pending' }))
            .filter((d) => belongsToTenant(d, activeTenantId));
          setRaw((prev) => {
            const permanent = prev.prescriptions.filter((p: any) => p._source === 'permanent');
            const byId = new Map<string, any>();
            pendingDocs.forEach((p: any) => byId.set(String(p.id), p));
            permanent.forEach((perm: any) => {
              const existing = byId.get(String(perm.id));
              byId.set(String(perm.id), {
                ...perm,
                status: existing?.status || perm.status,
                isDelivered: existing?.isDelivered ?? perm.isDelivered,
              });
            });
            return { ...prev, prescriptions: Array.from(byId.values()) };
          });
        },
        () => {}
      ),
      onSnapshot(
        collection(db, 'prescriptions'),
        (snap) => {
          const permDocs = snap.docs
            .map((d) => ({ id: d.id, ...d.data(), _source: 'permanent' }))
            .filter((d) => belongsToTenant(d, activeTenantId));
          setRaw((prev) => {
            const pending = prev.prescriptions.filter((p: any) => p._source === 'pending');
            const byId = new Map<string, any>();
            pending.forEach((p: any) => byId.set(String(p.id), p));
            permDocs.forEach((perm: any) => {
              const existing = byId.get(String(perm.id));
              byId.set(String(perm.id), {
                ...perm,
                status: existing?.status || perm.status,
                isDelivered: existing?.isDelivered ?? perm.isDelivered,
              });
            });
            return { ...prev, prescriptions: Array.from(byId.values()) };
          });
        },
        () => {}
      ),
      onSnapshot(
        collection(db, 'lab_requests'),
        (snap) => {
          const docs = snap.docs
            .map((d) => ({ id: d.id, ...d.data() }))
            .filter((d) => belongsToTenant(d, activeTenantId));
          setRaw((prev) => ({ ...prev, labRequests: docs }));
        },
        () => {}
      ),
      onSnapshot(
        collection(db, 'lab_results'),
        (snap) => {
          const docs = snap.docs
            .map((d) => ({ id: d.id, ...d.data() }))
            .filter((d) => belongsToTenant(d, activeTenantId));
          setRaw((prev) => ({ ...prev, labResults: docs }));
        },
        () => {}
      ),
      onSnapshot(
        collection(db, 'nursing_acts'),
        (snap) => {
          const docs = snap.docs
            .map((d) => ({ id: d.id, ...d.data() }))
            .filter((d) => belongsToTenant(d, activeTenantId));
          setRaw((prev) => ({ ...prev, nursingActs: docs }));
        },
        () => {}
      ),
      onSnapshot(
        collection(db, 'inpatient_records'),
        (snap) => {
          const docs = snap.docs
            .map((d) => ({ id: d.id, ...d.data() }))
            .filter((d) => belongsToTenant(d, activeTenantId));
          setRaw((prev) => ({ ...prev, inpatientRecords: docs }));
        },
        () => {}
      ),
      onSnapshot(
        collection(db, 'rooms'),
        (snap) => {
          const docs = snap.docs
            .map((d) => ({ id: d.id, ...d.data() }))
            .filter((d) => belongsToTenant(d, activeTenantId));
          setRaw((prev) => ({ ...prev, rooms: docs }));
        },
        () => {}
      ),
      onSnapshot(
        collection(db, 'payment_requests'),
        (snap) => {
          const docs = snap.docs
            .map((d) => ({ id: d.id, ...d.data() }))
            .filter((d) => belongsToTenant(d, activeTenantId));
          setRaw((prev) => ({ ...prev, paymentRequests: docs }));
        },
        () => {}
      ),
      onSnapshot(
        collection(db, 'patients'),
        (snap) => {
          const docs = snap.docs
            .map((d) => ({ id: d.id, ...d.data() }))
            .filter((d) => belongsToTenant(d, activeTenantId));
          setRaw((prev) => ({ ...prev, patients: docs }));
        },
        () => {}
      ),
    ];

    return () => {
      subs.forEach((u) => {
        try {
          u();
        } catch {}
      });
    };
  }, [activeTenantId]);

  const episodes = aggregateConsultationEpisodes(raw, filterPatientId);
  return { episodes, loading };
}
