import { ActExemptionRule, MedicalAct } from '../../types';

export interface PatientExemptionContext {
  age?: number | string | null;
  birthDate?: string | null;
  gender?: string | null;
  isPregnant?: boolean | null;
  serviceName?: string | null;
  department?: string | null;
}

export interface ActExemptionEvaluation {
  originalPrice: number;
  effectivePrice: number;
  exemptedAmount: number;
  isExempt: boolean;
  isFullFree: boolean;
  discountPercent: number;
  reason: string | null;
  matchedRule: ActExemptionRule | null;
}

export function isFemaleGender(gender?: string | null): boolean {
  const g = String(gender || '').trim().toLowerCase();
  if (!g) return false;
  return (
    g === 'f' ||
    g === 'femme' ||
    g === 'féminin' ||
    g === 'feminin' ||
    g === 'female' ||
    g.startsWith('fém') ||
    g.startsWith('fem')
  );
}

/**
 * Resolves exact patient age in fractional years from birthDate or age string/number.
 * Supports: number (3), "3 ans", "18 mois" (1.5), "2 semaines" (~0.04), ISO birthDate.
 */
export function parsePatientAgeYears(ctx: {
  age?: number | string | null;
  birthDate?: string | null;
}): number | null {
  if (ctx.birthDate) {
    const bd = new Date(ctx.birthDate);
    if (!isNaN(bd.getTime())) {
      const now = new Date();
      let years = now.getFullYear() - bd.getFullYear();
      const monthDiff = now.getMonth() - bd.getMonth();
      const dayDiff = now.getDate() - bd.getDate();
      if (monthDiff < 0 || (monthDiff === 0 && dayDiff < 0)) {
        years -= 1;
      }
      if (years >= 0 && years < 140) {
        return years;
      }
    }
  }

  if (ctx.age !== undefined && ctx.age !== null && ctx.age !== '') {
    if (typeof ctx.age === 'number' && Number.isFinite(ctx.age) && ctx.age >= 0) {
      return ctx.age;
    }
    const raw = String(ctx.age).trim().toLowerCase();
    const numMatch = raw.match(/(\d+(?:[.,]\d+)?)/);
    if (numMatch) {
      const val = parseFloat(numMatch[1].replace(',', '.'));
      if (Number.isFinite(val) && val >= 0) {
        if (/mois|month/i.test(raw)) return val / 12;
        if (/semaine|week/i.test(raw)) return val / 52;
        if (/jour|day/i.test(raw)) return val / 365;
        return val;
      }
    }
  }

  return null;
}

export function isMaternityOrCpnContext(serviceOrDept?: string | null): boolean {
  const s = String(serviceOrDept || '').trim().toLowerCase();
  if (!s) return false;
  return /matern|cpn|pr[ée]natal|grossesse|obst[ée]tr/i.test(s);
}

export function formatExemptionRuleBadge(rule: ActExemptionRule): string {
  if (rule.label && rule.label.trim()) return rule.label.trim();
  const pct = rule.discountPercent === undefined ? 100 : Math.max(0, Math.min(100, Number(rule.discountPercent) || 0));
  const prefix = pct >= 100 ? 'Gratuit' : `-${pct}%`;

  if (rule.type === 'AGE_UNDER') {
    return `${prefix} < ${Number(rule.ageYears) || 5} ans`;
  }
  if (rule.type === 'AGE_OVER') {
    return `${prefix} ≥ ${Number(rule.ageYears) || 65} ans`;
  }
  if (rule.type === 'PREGNANT_WOMAN') {
    return `${prefix} Femmes enceintes`;
  }
  return prefix;
}

export function getActExemptionBadges(act: Partial<MedicalAct> | any): string[] {
  const rules: ActExemptionRule[] = Array.isArray(act?.exemptionRules) ? act.exemptionRules : [];
  return rules
    .filter((r) => r && r.active !== false)
    .map(formatExemptionRuleBadge);
}

/**
 * Evaluates all active conditional exemption rules on a MedicalAct for a given patient context.
 * Returns the highest-discount matching rule (100% = free / 0 FCFA).
 */
export function evaluateActExemption(
  act: Partial<MedicalAct> | any,
  context: PatientExemptionContext
): ActExemptionEvaluation {
  const originalPrice = Math.max(0, Number(act?.price ?? act?.prixBase ?? act?.fee ?? 0) || 0);
  const rules: ActExemptionRule[] = Array.isArray(act?.exemptionRules) ? act.exemptionRules : [];

  if (rules.length === 0 || originalPrice <= 0) {
    return {
      originalPrice,
      effectivePrice: originalPrice,
      exemptedAmount: 0,
      isExempt: false,
      isFullFree: originalPrice === 0,
      discountPercent: 0,
      reason: null,
      matchedRule: null,
    };
  }

  const ageYears = parsePatientAgeYears({ age: context.age, birthDate: context.birthDate });
  const genderStr = String(context.gender || '').trim();
  const isFemale = !genderStr || isFemaleGender(genderStr);

  // Explicit false overrides service-based auto-detection; explicit true or maternity/CPN triggers pregnant state
  const isPregnantDetected =
    context.isPregnant === true ||
    (context.isPregnant !== false &&
      isFemale &&
      (isMaternityOrCpnContext(context.serviceName) || isMaternityOrCpnContext(context.department)));

  let bestRule: ActExemptionRule | null = null;
  let bestPct = 0;

  for (const rule of rules) {
    if (!rule || rule.active === false) continue;
    const pct =
      rule.discountPercent === undefined
        ? 100
        : Math.max(0, Math.min(100, Number(rule.discountPercent) || 0));
    if (pct <= 0) continue;

    let matches = false;
    if (rule.type === 'AGE_UNDER') {
      const limit = Number(rule.ageYears);
      if (Number.isFinite(limit) && limit > 0 && ageYears !== null && ageYears < limit) {
        matches = true;
      }
    } else if (rule.type === 'AGE_OVER') {
      const limit = Number(rule.ageYears);
      if (Number.isFinite(limit) && limit > 0 && ageYears !== null && ageYears >= limit) {
        matches = true;
      }
    } else if (rule.type === 'PREGNANT_WOMAN') {
      if (isPregnantDetected && isFemale) {
        matches = true;
      }
    }

    if (matches && pct > bestPct) {
      bestPct = pct;
      bestRule = rule;
    }
  }

  if (!bestRule || bestPct <= 0) {
    return {
      originalPrice,
      effectivePrice: originalPrice,
      exemptedAmount: 0,
      isExempt: false,
      isFullFree: false,
      discountPercent: 0,
      reason: null,
      matchedRule: null,
    };
  }

  const effectivePrice =
    bestPct >= 100 ? 0 : Math.max(0, Math.round(originalPrice * (1 - bestPct / 100)));
  const exemptedAmount = Math.max(0, originalPrice - effectivePrice);

  return {
    originalPrice,
    effectivePrice,
    exemptedAmount,
    isExempt: exemptedAmount > 0,
    isFullFree: effectivePrice === 0,
    discountPercent: bestPct,
    reason: formatExemptionRuleBadge(bestRule),
    matchedRule: bestRule,
  };
}
