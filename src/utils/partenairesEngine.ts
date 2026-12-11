import { collection, addDoc, doc, getDoc, getDocs, query, updateDoc, where } from 'firebase/firestore';
import { db, sanitizeData } from '../firebase';
import { belongsToTenant } from './tenant';
import { offlineDb } from '../offline/offlineDb';
import {
  Partenaire,
  PartenaireAvantageRule,
  PartenaireCreanceRecord,
  PartenaireModuleCode,
  PartnerPricingBreakdown,
} from '../types/partenaires';

/**
 * Checks whether a partner is currently ACTIF and within its valid convention dates.
 */
export function isPartnerConventionValid(partner: Partenaire, refDate = new Date()): boolean {
  if (!partner || partner.statut !== 'ACTIF') return false;
  const todayIso = refDate.toISOString().split('T')[0];
  if (partner.date_debut_convention && todayIso < partner.date_debut_convention) return false;
  if (partner.date_fin_convention && todayIso > partner.date_fin_convention) return false;
  return true;
}

export function isPartnerExpired(partner: Partenaire, refDate = new Date()): boolean {
  if (!partner?.date_fin_convention) return false;
  const todayIso = refDate.toISOString().split('T')[0];
  return todayIso > partner.date_fin_convention;
}

/**
 * Maps any hospital service name, category, or source module string to a canonical PartenaireModuleCode.
 */
export function normalizeToPartnerModuleCode(raw?: string): PartenaireModuleCode {
  const s = String(raw || '')
    .toUpperCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  if (s.includes('PHARM') || s.includes('MEDICAMENT') || s.includes('VENTE_DIRECTE')) return 'PHARMACIE';
  if (s.includes('LAB') || s.includes('ANALYSE') || s.includes('BIOLOG') || s.includes('EXAM')) return 'LABORATOIRE';
  if (s.includes('SOIN') || s.includes('INFIRM') || s.includes('PANSEMENT') || s.includes('INJECTION')) return 'SOINS_INFIRMIERS';
  if (s.includes('HOSP') || s.includes('SEJOUR') || s.includes('CHAMBRE') || s.includes('LIT') || s.includes('INPATIENT')) return 'HOSPITALISATION';
  if (s.includes('MATERN') || s.includes('CPN') || s.includes('ACCOUCH')) return 'MATERNITE';
  if (s.includes('URGENC') || s.includes('TRIAGE') || s.includes('EMERGENCY')) return 'URGENCES';
  return 'CONSULTATION';
}

/**
 * Strict 4-tier hierarchical advantage resolution engine:
 *   1. Specific Act / Service / Product / Room Tier Rule (including explicit 0% exclusion)
 *   2. Module-level Rule (module_code)
 *   3. Partner Global Default (GLOBAL rule or partner.global_rate_pct)
 *   4. 0%
 */
export function resolvePartnerAdvantageRate(params: {
  partner: Partenaire | null | undefined;
  rules: PartenaireAvantageRule[];
  moduleCode: PartenaireModuleCode;
  acteId?: string;
  acteLabel?: string;
}): { ratePct: number; source: 'ACTE' | 'MODULE' | 'GLOBAL' | 'NONE' } {
  const { partner, rules, moduleCode, acteId, acteLabel } = params;
  if (!partner || !isPartnerConventionValid(partner)) {
    return { ratePct: 0, source: 'NONE' };
  }

  const partnerRules = (rules || []).filter((r) => r.partenaire_id === partner.id);
  const clamp = (v: number) => Math.max(0, Math.min(100, Number.isFinite(v) ? v : 0));

  // If partner uses a single global percentage across the entire hospital
  if (!partner.use_granular_rules) {
    const globalRule = partnerRules.find((r) => r.niveau === 'GLOBAL');
    const rate = clamp(globalRule ? globalRule.pourcentage_avantage : partner.global_rate_pct ?? 0);
    return { ratePct: rate, source: rate > 0 ? 'GLOBAL' : 'NONE' };
  }

  // 1. Specific Act / Service / Product / Room Tier Rule (strict highest precedence, allows 0% exclusion)
  if (acteId || acteLabel) {
    const normId = String(acteId || '').trim().toLowerCase();
    const normLabel = String(acteLabel || '').trim().toLowerCase();
    const actRule = partnerRules.find(
      (r) =>
        r.niveau === 'ACTE' &&
        (!r.module_code || r.module_code === moduleCode) &&
        ((normId && String(r.acte_id || '').trim().toLowerCase() === normId) ||
          (normLabel && String(r.acte_label || '').trim().toLowerCase() === normLabel))
    );
    if (actRule) {
      return { ratePct: clamp(actRule.pourcentage_avantage), source: 'ACTE' };
    }
  }

  // 2. Module-level Rule
  const modRule = partnerRules.find((r) => r.niveau === 'MODULE' && r.module_code === moduleCode);
  if (modRule) {
    return { ratePct: clamp(modRule.pourcentage_avantage), source: 'MODULE' };
  }

  // 3. Partner Global Default
  const globalRule = partnerRules.find((r) => r.niveau === 'GLOBAL');
  const fallbackGlobal = clamp(globalRule ? globalRule.pourcentage_avantage : partner.global_rate_pct ?? 0);
  if (fallbackGlobal > 0) {
    return { ratePct: fallbackGlobal, source: 'GLOBAL' };
  }

  // 4. 0%
  return { ratePct: 0, source: 'NONE' };
}

/**
 * Computes the complete partner pricing breakdown for any billable item or visit orientation.
 */
export function computePartnerPricing(params: {
  partner: Partenaire | null | undefined;
  rules: PartenaireAvantageRule[];
  moduleCode: PartenaireModuleCode;
  prixInitial: number;
  acteId?: string;
  acteLabel?: string;
}): PartnerPricingBreakdown | null {
  const { partner, rules, moduleCode, prixInitial, acteId, acteLabel } = params;
  if (!partner || !isPartnerConventionValid(partner)) return null;

  const gross = Math.max(0, Math.round(Number(prixInitial) || 0));
  const { ratePct, source } = resolvePartnerAdvantageRate({
    partner,
    rules,
    moduleCode,
    acteId,
    acteLabel,
  });

  const montantAvantage = Math.round((gross * ratePct) / 100);
  const netPatient = Math.max(0, gross - montantAvantage);

  return {
    partenaire_id: partner.id,
    partenaire_nom: partner.nom,
    partenaire_code: partner.code_partenaire,
    mode_avantage: partner.mode_avantage,
    module_code: moduleCode,
    acte_id: acteId,
    prix_unitaire_initial: gross,
    taux_avantage_applique: ratePct,
    montant_avantage: montantAvantage,
    net_a_payer_patient: netPatient,
    rule_source: source,
  };
}

/**
 * Fetches active partners and their advantage rules for a given hospital tenant.
 */
export async function fetchActivePartnersAndRules(tenantId: string): Promise<{
  partners: Partenaire[];
  rules: PartenaireAvantageRule[];
}> {
  try {
    const [pSnap, rSnap] = await Promise.all([
      getDocs(collection(db, 'partenaires')),
      getDocs(collection(db, 'partenaire_avantages')),
    ]);
    const partners = pSnap.docs
      .map((d) => ({ id: d.id, ...(d.data() as any) } as Partenaire))
      .filter((p) => belongsToTenant(p, tenantId) && isPartnerConventionValid(p))
      .sort((a, b) => a.nom.localeCompare(b.nom, 'fr'));
    const rules = rSnap.docs
      .map((d) => ({ id: d.id, ...(d.data() as any) } as PartenaireAvantageRule))
      .filter((r) => belongsToTenant(r, tenantId));
    return { partners, rules };
  } catch (err) {
    console.warn('fetchActivePartnersAndRules error:', err);
    return { partners: [], rules: [] };
  }
}

/**
 * Logs a third-party partner receivable entry (Créances Partenaires) when mode_avantage === 'PRISE_EN_CHARGE'.
 */
export async function logPartnerReceivableIfApplicable(params: {
  tenantId: string;
  partenaireId?: string;
  partenaireNom?: string;
  modeAvantage?: string;
  patientId: string;
  patientName: string;
  partenaireMatricule?: string;
  visiteId?: string;
  paymentRequestId?: string;
  transactionId?: string;
  moduleCode?: string;
  serviceLabel?: string;
  montantBrut: number;
  tauxAvantage: number;
  montantPartenaire: number;
  netPatient: number;
}): Promise<void> {
  if (
    !params.partenaireId ||
    params.modeAvantage !== 'PRISE_EN_CHARGE' ||
    !(params.montantPartenaire > 0)
  ) {
    return;
  }

  try {
    // Avoid duplicate receivable entries for the same payment_request_id
    if (params.paymentRequestId) {
      const existing = await getDocs(
        query(
          collection(db, 'partenaire_creances'),
          where('payment_request_id', '==', params.paymentRequestId)
        )
      );
      if (!existing.empty) return;
    }

    const record: Omit<PartenaireCreanceRecord, 'id'> = {
      hospital_id: params.tenantId,
      partenaire_id: params.partenaireId,
      partenaire_nom: params.partenaireNom || 'Partenaire',
      patient_id: params.patientId,
      patient_name: params.patientName,
      ...(params.partenaireMatricule ? { partenaire_matricule: params.partenaireMatricule } : {}),
      ...(params.visiteId ? { visite_id: params.visiteId } : {}),
      ...(params.paymentRequestId ? { payment_request_id: params.paymentRequestId } : {}),
      ...(params.transactionId ? { transaction_id: params.transactionId } : {}),
      module_code: normalizeToPartnerModuleCode(params.moduleCode || params.serviceLabel),
      service_label: params.serviceLabel || 'Prestation Hospitalière',
      montant_brut: Math.round(params.montantBrut),
      taux_avantage: params.tauxAvantage,
      montant_partenaire: Math.round(params.montantPartenaire),
      net_patient: Math.round(params.netPatient),
      statut: 'A_FACTURER',
      createdAt: new Date().toISOString(),
    };

    await addDoc(collection(db, 'partenaire_creances'), sanitizeData({ ...record, clinicId: params.tenantId }));
  } catch (err) {
    console.warn('logPartnerReceivableIfApplicable warning:', err);
  }
}

/**
 * Propagates a newly assigned, changed, or cleared Partenaire on a Patient profile
 * to any active `visites` cycle (status === 'ACTIF'), active `service_queues` entries,
 * and recalculates any `PENDING` `payment_requests` attached to that active visit.
 */
export async function propagatePatientPartnerToActiveCycle(params: {
  tenantId: string;
  patientId: string;
  partner: Partenaire | null;
  matricule?: string;
  rules: PartenaireAvantageRule[];
}): Promise<{ updatedVisits: number; updatedQueues: number; updatedPayments: number }> {
  const { tenantId, patientId, partner, matricule = '', rules } = params;
  if (!tenantId || !patientId) {
    return { updatedVisits: 0, updatedQueues: 0, updatedPayments: 0 };
  }

  const validPartner = partner && isPartnerConventionValid(partner) ? partner : null;
  const cleanMatricule = validPartner ? matricule.trim() : '';

  const partnerFields = validPartner
    ? {
        partenaire_id: validPartner.id,
        partenaire_nom: validPartner.nom,
        partenaire_code: validPartner.code_partenaire || '',
        partenaire_mode_avantage: validPartner.mode_avantage,
        partenaire_matricule: cleanMatricule,
      }
    : {
        partenaire_id: '',
        partenaire_nom: '',
        partenaire_code: '',
        partenaire_mode_avantage: '',
        partenaire_matricule: '',
      };

  let updatedVisits = 0;
  let updatedQueues = 0;
  let updatedPayments = 0;
  const activeVisiteIds = new Set<string>();

  try {
    // 1. Propagate to active `visites` cycle(s)
    const vSnap = await getDocs(query(collection(db, 'visites'), where('patientId', '==', patientId)));
    for (const d of vSnap.docs) {
      const data = d.data() as any;
      if (!belongsToTenant(data, tenantId)) continue;
      if (String(data.status || '').toUpperCase() !== 'ACTIF') continue;
      activeVisiteIds.add(data.visite_id || d.id);
      await updateDoc(doc(db, 'visites', d.id), sanitizeData({
        ...partnerFields,
        updatedAt: new Date().toISOString(),
      })).catch(() => {});
      updatedVisits += 1;
    }

    // 2. Propagate to active `service_queues` entries
    const qSnap = await getDocs(query(collection(db, 'service_queues'), where('patientId', '==', patientId)));
    for (const d of qSnap.docs) {
      const data = d.data() as any;
      if (!belongsToTenant(data, tenantId)) continue;
      const st = String(data.status || '').toLowerCase();
      if (['completed', 'cancelled', 'discharged'].includes(st)) continue;
      await updateDoc(doc(db, 'service_queues', d.id), sanitizeData({
        partenaire_id: partnerFields.partenaire_id,
        partenaire_nom: partnerFields.partenaire_nom,
        partenaire_matricule: partnerFields.partenaire_matricule,
      })).catch(() => {});
      updatedQueues += 1;
    }

    // 3. Recalculate any PENDING `payment_requests` belonging to this patient's active visit(s)
    const pSnap = await getDocs(query(collection(db, 'payment_requests'), where('patientId', '==', patientId)));
    const todayPrefix = new Date().toISOString().slice(0, 10);
    for (const d of pSnap.docs) {
      const data = d.data() as any;
      if (!belongsToTenant(data, tenantId)) continue;
      const st = String(data.status || '').toUpperCase();
      if (st !== 'PENDING' && st !== 'EN_ATTENTE') continue;
      const reqVisiteId = data.visite_id || data.visitId || '';
      const isActiveVisitMatch =
        (reqVisiteId && activeVisiteIds.has(reqVisiteId)) ||
        (activeVisiteIds.size === 0 && String(data.createdAt || '').startsWith(todayPrefix));
      if (!isActiveVisitMatch) continue;

      const gross = Math.max(
        0,
        Math.round(Number(data.prix_unitaire_initial ?? data.originalAmount ?? data.totalAmount ?? data.amount ?? 0) || 0)
      );
      if (gross <= 0) continue;

      const modCode = normalizeToPartnerModuleCode(
        data.partenaire_module_code || data.type || data.department || data.service
      );
      const firstItem = Array.isArray(data.items) && data.items.length === 1 ? data.items[0] : null;
      const pricing = validPartner
        ? computePartnerPricing({
            partner: validPartner,
            rules,
            moduleCode: modCode,
            prixInitial: gross,
            acteId: firstItem?.actId || firstItem?.acteId || firstItem?.id,
            acteLabel: firstItem?.name || data.motif || data.description,
          })
        : null;

      const nextTotal = pricing ? pricing.net_a_payer_patient : gross;
      await updateDoc(doc(db, 'payment_requests', d.id), sanitizeData({
        partenaire_id: pricing ? pricing.partenaire_id : '',
        partenaire_nom: pricing ? pricing.partenaire_nom : '',
        partenaire_code: pricing ? pricing.partenaire_code : '',
        partenaire_matricule: cleanMatricule,
        mode_avantage: pricing ? pricing.mode_avantage : '',
        partenaire_module_code: modCode,
        prix_unitaire_initial: gross,
        taux_avantage_applique: pricing ? pricing.taux_avantage_applique : 0,
        montant_avantage: pricing ? pricing.montant_avantage : 0,
        net_a_payer_patient: nextTotal,
        totalAmount: nextTotal,
        amount: nextTotal,
        updatedAt: new Date().toISOString(),
      })).catch(() => {});
      updatedPayments += 1;
    }
  } catch (err) {
    console.warn('propagatePatientPartnerToActiveCycle warning:', err);
  }

  return { updatedVisits, updatedQueues, updatedPayments };
}

/**
 * Resolves a patient's active Partenaire (checking active visite first, then Patient profile,
 * with IndexedDB offline fallback) and calculates the PartnerPricingBreakdown for any module/act.
 */
export async function resolvePatientPartnerAndPricing(params: {
  tenantId: string;
  patientId?: string;
  visiteId?: string;
  patientRecord?: any;
  moduleCode: PartenaireModuleCode;
  prixInitial: number;
  acteId?: string;
  acteLabel?: string;
  partners?: Partenaire[];
  rules?: PartenaireAvantageRule[];
}): Promise<{
  partner: Partenaire | null;
  matricule: string;
  pricing: PartnerPricingBreakdown | null;
}> {
  const { tenantId, patientId, visiteId, patientRecord, moduleCode, prixInitial, acteId, acteLabel } = params;
  if (!tenantId) return { partner: null, matricule: '', pricing: null };

  let partnerId = String(patientRecord?.partenaire_id || '').trim();
  let matricule = String(patientRecord?.partenaire_matricule || '').trim();

  // 1. Prefer active visite's partenaire_id if visiteId is provided
  if (!partnerId && visiteId) {
    try {
      const vSnap = await getDoc(doc(db, 'visites', visiteId));
      if (vSnap.exists()) {
        const vd = vSnap.data() as any;
        if (vd?.partenaire_id) {
          partnerId = String(vd.partenaire_id).trim();
          matricule = String(vd.partenaire_matricule || matricule || '').trim();
        }
      }
    } catch {}
  }

  // 2. Fallback to live Patient profile in Firestore -> then IndexedDB offline cache
  if (!partnerId && patientId) {
    try {
      const pSnap = await getDoc(doc(db, 'patients', patientId));
      if (pSnap.exists()) {
        const pd = pSnap.data() as any;
        if (pd?.partenaire_id) {
          partnerId = String(pd.partenaire_id).trim();
          matricule = String(pd.partenaire_matricule || matricule || '').trim();
        }
      }
    } catch {}

    if (!partnerId) {
      try {
        const cachedPat = await offlineDb.patients.get(`${tenantId}::${patientId}`);
        if (cachedPat?.data?.partenaire_id) {
          partnerId = String(cachedPat.data.partenaire_id).trim();
          matricule = String(cachedPat.data.partenaire_matricule || matricule || '').trim();
        }
      } catch {}
    }
  }

  if (!partnerId) return { partner: null, matricule: '', pricing: null };

  let partners = params.partners;
  let rules = params.rules;
  if (!partners || !rules) {
    const loaded = await fetchActivePartnersAndRules(tenantId);
    partners = loaded.partners;
    rules = loaded.rules;
    // Offline fallback from IndexedDB if network fetch returned empty
    if (partners.length === 0) {
      try {
        const [pRows, rRows] = await Promise.all([
          offlineDb.partenaires.where('hospital_id').equals(tenantId).toArray(),
          offlineDb.partenaire_avantages.where('hospital_id').equals(tenantId).toArray(),
        ]);
        partners = pRows
          .map((r) => ({ id: r.id, ...r.data } as Partenaire))
          .filter((p) => isPartnerConventionValid(p));
        rules = rRows.map((r) => ({ id: r.id, ...r.data } as PartenaireAvantageRule));
      } catch {}
    }
  }

  const partner = partners.find((p) => p.id === partnerId) || null;
  if (!partner || !isPartnerConventionValid(partner)) {
    return { partner: null, matricule: '', pricing: null };
  }

  const pricing = computePartnerPricing({
    partner,
    rules: rules || [],
    moduleCode,
    prixInitial,
    acteId,
    acteLabel,
  });

  return { partner, matricule, pricing };
}
