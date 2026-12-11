import { offlineDb } from '../offline/offlineDb';

export type AutocompleteDomain =
  | 'motif'
  | 'systemes'
  | 'diagnostic'
  | 'observation'
  | 'labo'
  | 'urgences'
  | 'hospitalisation'
  | 'maternite'
  | 'general';

export interface AutocompleteSuggestion {
  /** Only the remaining ghost suffix to display after the typed text */
  suffix: string;
  /** The full phrase that matched the active trailing segment */
  matchedPhrase: string;
  /** Source indicator */
  source: 'learned' | 'referential' | 'dictionary';
}

interface CorpusEntry {
  text: string;
  norm: string;
  domain: AutocompleteDomain;
  weight: number;
  source: 'learned' | 'referential' | 'dictionary';
}

/**
 * Accent-insensitive lowercase normalizer preserving character length 1:1
 * for safe suffix slicing against user-typed text.
 */
export function normalizeForPrefix(raw: string): string {
  if (!raw) return '';
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

const MEDICAL_DICTIONARY: Record<AutocompleteDomain, string[]> = {
  motif: [
    'Fièvre persistante évoluant depuis 48 heures',
    'Fièvre aiguë associée à des frissons et céphalées',
    'Céphalées frontales intenses pulsatiles',
    'Douleur abdominale diffuse avec nausées',
    'Douleur épigastrique à type de brûlures',
    'Toux grasse productive évoluant depuis quelques jours',
    'Toux sèche nocturne persistante',
    'Dyspnée d’effort progressive',
    'Asthénie physique intense et courbatures',
    'Vertiges et sensations de malaise général',
    'Diarrhée liquide aiguë sans glaire ni sang',
    'Vomissements post-prandiaux répétés',
    'Brûlures mictionnelles avec pollakiurie',
    'Douleur thoracique rétrosternale non irradiante',
    'Douleur lombaire bilatérale mécanique',
    'Éruption cutanée prurigineuse généralisée',
    'Contrôle tensionnel et suivi thérapeutique',
    'Suivi prénatal systématique (CPN)',
    'Renouvellement d’ordonnance et contrôle clinique',
    'Plaie traumatique nécessitant pansement et évaluation',
  ],
  systemes: [
    'Fièvre vespérale avec frissons et sueurs nocturnes',
    'Asthénie physique marquée d’installation progressive',
    'Anorexie sélective sans amaigrissement notable',
    'Amaigrissement progressif non chiffré depuis plusieurs semaines',
    'Toux sèche sans hémoptysie ni douleur thoracique',
    'Toux productive ramenant des expectorations muqueuses',
    'Dyspnée d’effort stade II sans orthopnée ni cyanose',
    'Palpitations intermittentes sans syncope ni lipothymie',
    'Douleurs abdominales péri-ombilicales à type de crampes',
    'Nausées matinales sans vomissements',
    'Transit intestinal régulier sans diarrhée ni constipation',
    'Brûlures mictionnelles avec pollakiurie diurne et nocturne',
    'Urines claires, diurèse conservée, sans hématurie',
    'Céphalées fronto-temporales bilatérales sans photophobie',
    'Myalgies et arthralgies diffuses prédominant aux grosses articulations',
    'Absence de déficit sensitivo-moteur ni de trouble de la conscience',
    'Prurit cutané modéré sans lésion de grattage surinfectée',
    'Rhinorrhée claire avec obstruction nasale et odynophagie',
  ],
  diagnostic: [
    'Paludisme simple à Plasmodium falciparum',
    'Paludisme grave forme neurologique',
    'Infection urinaire basse (Cystite aiguë)',
    'Pyélonéphrite aiguë communautaire',
    'Gastro-entérite aiguë infectieuse',
    'Pneumopathie communautaire aiguë',
    'Bronchite aiguë virale',
    'Rhinopharyngite aiguë virale',
    'Angine aiguë érythémato-pultacée',
    'Hypertension artérielle essentielle non contrôlée',
    'Diabète sucré de type 2 déséquilibré',
    'Anémie ferriprive modérée',
    'Anémie sévère mal tolérée',
    'Fièvre typhoïde suspectée',
    'Gastrite aiguë / Syndrome ulcéreux gastro-duodénal',
    'Crise d’asthme aiguë modérée',
    'Dermatite allergique / Urticaire aiguë',
    'Lombalgie commune aiguë',
    'Grossesse monofœtale évolutive sans complication',
    'Menace d’accouchement prématuré',
    'Pré-éclampsie modérée',
    'Infection génitale basse',
  ],
  observation: [
    'État général conservé, conscience claire (Glasgow 15/15), muqueuses normocolorées.',
    'État général légèrement altéré par l’asthénie, patient orienté et coopérant.',
    'Examen cardio-pulmonaire normal : bruits du cœur réguliers sans souffle, murmure vésiculaire symétrique sans râles.',
    'Abdomen souple, dépressible, indolore à la palpation profonde, sans défense ni contracture.',
    'Abdomen sensible à l’épigastre sans défense péritonéale ni hépatosplénomégalie.',
    'Examen neurologique sans signe de focalisation ni raideur méningée.',
    'Patient orienté au laboratoire pour bilan biologique complémentaire avant ajustement thérapeutique.',
    'Traitement ambulatoire institué avec consignes de surveillance et contrôle clinique dans 72 heures.',
    'Hydratation orale abondante, repos relatif et observance stricte du traitement recommandés.',
    'Évolution clinique favorable sous traitement bien toléré.',
    'Signes d’alerte expliqués au patient avec consigne de consulter immédiatement en cas d’aggravation.',
  ],
  labo: [
    'Résultats dans les limites des valeurs de référence normales.',
    'Recherche de Plasmodium négative sur les champs examinés (GE négative).',
    'Présence de trophozoïtes de Plasmodium falciparum (densité parasitaire à corréler au tableau clinique).',
    'Hyperleucocytose à prédominance polynucléaires neutrophiles en faveur d’une infection bactérienne.',
    'Anémie normocytaire normochrome modérée à explorer.',
    'Anémie microcytaire hypochrome évocatrice d’une carence martiale.',
    'Thrombopénie modérée à contrôler sur un second prélèvement.',
    'Glycémie à jeun élevée à confirmer par un dosage de contrôle et HbA1c.',
    'Fonction rénale conservée (urée et créatinine sériques normales).',
    'Bilan hépatique sans cytolyse ni cholestase significative.',
    'Sérologie VIH négative (test de dépistage rapide non réactif).',
    'Sérologie VIH réactive — confirmation requise selon l’algorithme national.',
    'Bandelette urinaire : leucocyturie et nitrites positifs en faveur d’une infection urinaire.',
    'ECBU : culture stérile, absence de germe pathogène significatif.',
    'Protéinurie négative, glycosurie négative.',
    'Prélèvement conforme, analyse validée techniquement et biologiquement.',
  ],
  urgences: [
    'Patient admis aux urgences, constantes vitales prises et voie veineuse périphérique posée.',
    'Mise en observation en salle d’urgences avec surveillance rapprochée des constantes.',
    'Réhydratation intraveineuse par sérum salé isotonique 0,9% débutée.',
    'Traitement antalgique et antipyrétique administré par voie parentérale avec bonne tolérance.',
    'Oxygénothérapie aux lunettes nasales initiée avec amélioration de la SpO2.',
    'Stabilisation hémodynamique obtenue, patient conscient et calme.',
    'Évolution favorable autorisant la sortie à domicile avec ordonnance et signes d’alarme.',
    'Indication d’hospitalisation retenue pour poursuite du traitement parentéral et surveillance continue.',
  ],
  hospitalisation: [
    'Tour de salle : patient calme, apyrétique, hémodynamiquement stable, nuits calmes.',
    'Traitement intraveineux bien toléré, voie veineuse perméable sans signe inflammatoire.',
    'Diurèse conservée, transit repris, alimentation orale bien tolérée.',
    'Amélioration clinique et biologique progressive sous traitement actuel.',
    'Relais per os envisagé devant l’apyrexie durable depuis plus de 24 heures.',
    'Surveillance des constantes vitales toutes les 6 heures et bilan de contrôle prévu.',
    'Sortie médicale autorisée avec ordonnance de relais oral et rendez-vous de contrôle à J7.',
    'Admission en hospitalisation pour prise en charge parentérale et surveillance clinique rapprochée.',
  ],
  maternite: [
    'Grossesse monofœtale évolutive, hauteur utérine conforme à l’âge gestationnel, BDCF réguliers.',
    'Mouvements actifs fœtaux bien perçus, absence de métrorragies et de perte liquidienne.',
    'Supplémentation en fer + acide folique et traitement préventif intermittent (TPI) administrés.',
    'Conseils hygiéno-diététiques, signes de danger expliqués et prochain rendez-vous CPN planifié.',
    'Travail d’accouchement spontané évoluant normalement, dilatation régulière, partogramme à jour.',
    'Accouchement eutocique par voie basse, nouveau-né vigoureux (Apgar 9/10), délivrance dirigée complète.',
    'Suites de couches physiologiques : globe utérin de sécurité tonique, lochies normales, allaitement maternel exclusif instauré.',
    'Bilan prénatal prescrit (NFS, Groupe/Rhésus, Glycémie, VIH, Syphilis, Bandelette urinaire).',
    'Tension artérielle normale, protéinurie négative, absence d’œdèmes des membres inférieurs.',
  ],
  general: [
    'RAS (Rien à signaler).',
    'Évolution clinique favorable.',
    'Suivi régulier recommandé.',
    'Traitement bien toléré sans effet indésirable rapporté.',
  ],
};

// In-memory per-tenant corpus cache so inline suggestion matching takes < 1ms with zero network delay
const tenantCorpusCache = new Map<string, CorpusEntry[]>();
const hydratingTenants = new Set<string>();
const hydratedTenants = new Set<string>();

function buildStaticDictionaryEntries(): CorpusEntry[] {
  const entries: CorpusEntry[] = [];
  (Object.keys(MEDICAL_DICTIONARY) as AutocompleteDomain[]).forEach((domain) => {
    MEDICAL_DICTIONARY[domain].forEach((phrase) => {
      entries.push({
        text: phrase,
        norm: normalizeForPrefix(phrase),
        domain,
        weight: 10,
        source: 'dictionary',
      });
    });
  });
  return entries;
}

const STATIC_DICTIONARY_ENTRIES: CorpusEntry[] = buildStaticDictionaryEntries();

function getOrInitTenantEntries(hospitalId: string): CorpusEntry[] {
  const key = hospitalId || 'default_hospital';
  let list = tenantCorpusCache.get(key);
  if (!list) {
    list = [...STATIC_DICTIONARY_ENTRIES];
    tenantCorpusCache.set(key, list);
  }
  return list;
}

function upsertInMemoryEntry(
  hospitalId: string,
  text: string,
  domain: AutocompleteDomain,
  source: 'learned' | 'referential' | 'dictionary',
  weight: number
): void {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length < 4 || clean.length > 220) return;
  const norm = normalizeForPrefix(clean);
  const list = getOrInitTenantEntries(hospitalId);
  const existing = list.find((e) => e.norm === norm && e.domain === domain);
  if (existing) {
    existing.weight = Math.max(existing.weight, weight);
    if (source === 'learned') existing.source = 'learned';
  } else {
    list.push({ text: clean, norm, domain, weight, source });
  }
}

/**
 * Hydrates the tenant's offline-first local autocomplete corpus from IndexedDB:
 *  - previously saved clinical phrases (`clinical_phrases`)
 *  - hospital Référentiels (`referentiels`: medical acts & lab exams)
 *  - hospital Pharmacy catalog (`produits_pharmacie`)
 */
export async function hydrateClinicalAutocompleteCorpus(hospitalId: string): Promise<void> {
  const tenant = hospitalId || 'default_hospital';
  if (hydratedTenants.has(tenant) || hydratingTenants.has(tenant)) return;
  hydratingTenants.add(tenant);

  try {
    const [learnedRows, refRows, pharmRows] = await Promise.all([
      offlineDb.clinical_phrases.where('hospital_id').equals(tenant).toArray().catch(() => []),
      offlineDb.referentiels.where('hospital_id').equals(tenant).toArray().catch(() => []),
      offlineDb.produits_pharmacie.where('hospital_id').equals(tenant).toArray().catch(() => []),
    ]);

    learnedRows.forEach((row) => {
      if (row?.text) {
        upsertInMemoryEntry(
          tenant,
          row.text,
          (row.domain as AutocompleteDomain) || 'general',
          'learned',
          100 + Math.min(200, Number(row.usageCount || 1) * 10)
        );
      }
    });

    refRows.forEach((row) => {
      const name = String(row?.data?.name || row?.data?.nom || '').trim();
      if (name.length >= 4) {
        const isLab =
          row?.data?.type === 'examen' ||
          String(row?.data?.servicePrincipal || '').toLowerCase().includes('lab');
        upsertInMemoryEntry(tenant, name, isLab ? 'labo' : 'general', 'referential', 45);
      }
    });

    pharmRows.forEach((row) => {
      const name = String(row?.data?.name || row?.data?.nom || '').trim();
      if (name.length >= 4) {
        upsertInMemoryEntry(tenant, name, 'observation', 'referential', 35);
      }
    });

    hydratedTenants.add(tenant);
  } catch (err) {
    console.warn('hydrateClinicalAutocompleteCorpus warning:', err);
  } finally {
    hydratingTenants.delete(tenant);
  }
}

/**
 * Persists clinically meaningful saved text segments into IndexedDB (`clinical_phrases`)
 * strictly isolated per `hospital_id` so the hospital's own clinical phrasing becomes
 * instantaneously available offline.
 */
export async function recordClinicalPhrase(
  hospitalId: string,
  domain: AutocompleteDomain,
  rawText: string
): Promise<void> {
  const tenant = hospitalId || 'default_hospital';
  const trimmed = String(rawText || '').trim();
  if (trimmed.length < 8) return;

  // Split into meaningful clauses/sentences so long paragraphs feed reusable phrases
  const rawSegments = trimmed
    .split(/[\n]+|(?<=[.!?;])\s+/)
    .map((s) => s.replace(/\s+/g, ' ').trim())
    .filter((s) => s.length >= 8 && s.length <= 200);

  const uniqueSegments = Array.from(new Set(rawSegments)).slice(0, 6);
  if (uniqueSegments.length === 0) return;

  const nowIso = new Date().toISOString();
  for (const seg of uniqueSegments) {
    const norm = normalizeForPrefix(seg);
    const id = `${tenant}::${domain}::${norm.slice(0, 90)}`;
    upsertInMemoryEntry(tenant, seg, domain, 'learned', 120);

    try {
      const existing = await offlineDb.clinical_phrases.get(id);
      const nextCount = (existing?.usageCount || 0) + 1;
      await offlineDb.clinical_phrases.put({
        id,
        hospital_id: tenant,
        domain,
        text: seg,
        lowerText: norm,
        usageCount: nextCount,
        updated_at: nowIso,
      });
      upsertInMemoryEntry(tenant, seg, domain, 'learned', 100 + Math.min(200, nextCount * 10));
    } catch {
      // Ignore IndexedDB quota/availability errors gracefully
    }
  }
}

/**
 * Extracts the active trailing clause the clinician is currently typing
 * (after the last newline or sentence/clause separator).
 */
function extractActiveTrailingClause(value: string): string {
  if (!value) return '';
  // Split after last newline, or after `. `, `; `, `: `, or `, `
  const match = value.match(/(?:^|[\n]|[.!?;:,]\s+)([^\n.!?;:,]*)$/);
  return match ? match[1] : value;
}

/**
 * Instant synchronous prefix match (<1ms) returning only the ghost suffix to render
 * immediately after the user's cursor.
 */
export function findInlineSuggestion(
  value: string,
  domain: AutocompleteDomain,
  hospitalId: string
): AutocompleteSuggestion | null {
  if (!value) return null;

  // Trigger async one-time IndexedDB hydration in background if not yet warm
  const tenant = hospitalId || 'default_hospital';
  if (!hydratedTenants.has(tenant) && !hydratingTenants.has(tenant)) {
    hydrateClinicalAutocompleteCorpus(tenant).catch(() => {});
  }

  const clause = extractActiveTrailingClause(value);
  const trimmedLeading = clause.replace(/^\s+/, '');
  // Require at least 2 meaningful characters to avoid noisy 1-letter flicker
  if (trimmedLeading.length < 2) return null;

  const normQuery = normalizeForPrefix(trimmedLeading);
  if (!normQuery || normQuery.length < 2) return null;

  const entries = getOrInitTenantEntries(tenant);

  let best: CorpusEntry | null = null;
  let bestScore = -1;

  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    if (entry.norm.length <= normQuery.length) continue;
    if (!entry.norm.startsWith(normQuery)) continue;

    // Score: strongly prefer exact domain match + learned frequency
    const domainBonus =
      entry.domain === domain ? 500 : entry.domain === 'general' ? 120 : 40;
    const score = domainBonus + entry.weight - Math.min(30, entry.text.length / 10);

    if (score > bestScore) {
      bestScore = score;
      best = entry;
    }
  }

  if (!best) return null;

  const suffix = best.text.slice(trimmedLeading.length);
  if (!suffix) return null;

  return {
    suffix,
    matchedPhrase: best.text,
    source: best.source,
  };
}
