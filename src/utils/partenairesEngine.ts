import { collection, addDoc, getDocs, query, where } from 'firebase/firestore';
import { db, sanitizeData } from '../firebase';
import { belongsToTenant } from './tenant';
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
