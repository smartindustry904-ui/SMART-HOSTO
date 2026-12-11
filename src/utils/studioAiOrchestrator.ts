import {
  LiveQueryEntity,
  LiveQueryDateRange,
  LiveQuerySpec,
  StudioChartVariant,
  StudioChatMessage,
  StudioColSpan,
  StudioColorTone,
  StudioCompositeBlock,
  StudioDocumentAttachment,
  StudioDocumentBreakdown,
  StudioDocumentKpi,
  StudioExportFormat,
  StudioWhatsAppDelivery,
  StudioWidget,
  StudioWidgetStyleConfig,
  StudioWidgetType,
} from '../types/studioWorkspace';
import { executeLiveQuerySpec } from './liveQueryEngine';
import { fetchLiveHospitalBiSnapshot, fmtFCFA, LiveHospitalBiSnapshot } from './hospitalBiAnalyst';
import { getApiUrl } from './apiConfig';
import {
  buildExecutiveDocumentPayload,
  dedupeReportTitle,
  formatFcfaAscii,
  formatNumberAscii,
} from './executiveDocumentEngine';

export interface StudioMutationActions {
  createWidget: (widget: Omit<StudioWidget, 'id' | 'order' | 'createdAt' | 'updatedAt'>) => StudioWidget;
  updateWidget: (id: string, patch: Partial<StudioWidget>) => void;
  moveResizeWidget: (id: string, colSpan?: StudioColSpan, position?: 'top' | 'bottom' | 'up' | 'down') => void;
  deleteWidget: (id: string) => void;
}

export interface StudioOrchestratorResult {
  reply: string;
  toolBadges: string[];
  document?: StudioDocumentAttachment;
  whatsappDeliveries?: StudioWhatsAppDelivery[];
}

interface ResolvedWhatsAppRecipient {
  recipientName: string;
  recipientRole?: string;
  staffId?: string;
  phone: string;
}

/**
 * Normalizes a phone number into E.164 digits (without leading '+') for Meta WhatsApp Cloud API.
 * Automatically prefixes Cameroon country code (237) for 9-digit local numbers starting with 6 or 2.
 */
function normalizeWhatsAppPhone(raw: string): string {
  let digits = String(raw || '').replace(/[^0-9]/g, '');
  if (!digits) return '';
  if (digits.startsWith('00') && digits.length >= 11) {
    digits = digits.slice(2);
  }
  if (digits.length === 9 && (digits.startsWith('6') || digits.startsWith('2'))) {
    digits = `237${digits}`;
  }
  if (digits.length < 8 || digits.length > 15) return '';
  return digits;
}

function formatDisplayPhone(digits: string): string {
  const clean = String(digits || '').replace(/[^0-9]/g, '');
  if (!clean) return '';
  if (clean.startsWith('237') && clean.length === 12) {
    return `+237 ${clean.slice(3, 4)} ${clean.slice(4, 6)} ${clean.slice(6, 8)} ${clean.slice(8, 10)} ${clean.slice(10, 12)}`;
  }
  return `+${clean}`;
}

function extractRawPhoneNumbers(text: string): string[] {
  // Strip ISO/FR dates and explicit FCFA amounts so they are never confused with phone numbers
  const cleaned = String(text || '')
    .replace(/\b\d{4}[/-]\d{1,2}[/-]\d{1,2}\b/g, ' ')
    .replace(/\b\d{1,2}[/-]\d{1,2}[/-]\d{2,4}\b/g, ' ')
    .replace(/\b\d[\d\s.,]*\s*(?:fcfa|cfa|xaf|eur|usd|f\b)/gi, ' ');
  const matches = cleaned.match(/(?:\+|00)?\d[\d\s().-]{7,18}\d/g) || [];
  const results: string[] = [];
  for (const m of matches) {
    const trimmedMatch = m.trim();
    const rawDigits = trimmedMatch.replace(/[^0-9]/g, '');
    // Require 9+ digits unless explicitly prefixed with + or 00
    if (rawDigits.length < 9 && !trimmedMatch.startsWith('+') && !trimmedMatch.startsWith('00')) {
      continue;
    }
    const norm = normalizeWhatsAppPhone(trimmedMatch);
    if (norm && !results.includes(norm)) {
      results.push(norm);
    }
  }
  return results;
}

const ROLE_MATCH_RULES: Array<{ promptRx: RegExp; staffRx: RegExp; label: string }> = [
  { promptRx: /\b(caissier|caissiere|caissi[eè]re?s?|cashier|caisse)\b/i, staffRx: /(caiss|cash|factur)/i, label: 'Caisse' },
  { promptRx: /\b(pharmacien|pharmacienne|pharmacien[ne]*s?|pharmacist|pharmacie|pharma)\b/i, staffRx: /(pharm)/i, label: 'Pharmacie' },
  { promptRx: /\b(medecin|m[eé]decins?|docteur|doctor|doctors)\b/i, staffRx: /(medec|doct|physic)/i, label: 'Médecin' },
  { promptRx: /\b(infirmier|infirmiere|infirmi[eè]re?s?|nurse|nurses|soins)\b/i, staffRx: /(infirm|nurs|soin)/i, label: 'Infirmier' },
  { promptRx: /\b(laborantin|laborantine|labo|laboratoire|biologiste|lab tech)\b/i, staffRx: /(lab|biolog)/i, label: 'Laboratoire' },
  { promptRx: /\b(comptable|comptables|accountant|compta|finance)\b/i, staffRx: /(compt|account|financ)/i, label: 'Comptabilité' },
  { promptRx: /\b(directeur|directrice|director|direction|admin|administrateur|manager)\b/i, staffRx: /(admin|direct|manager|owner)/i, label: 'Direction' },
  { promptRx: /\b(receptionniste|r[eé]ception|accueil|receptionist)\b/i, staffRx: /(recep|accueil)/i, label: 'Accueil' },
  { promptRx: /\b(sage[- ]?femme|maternit[eé]|midwife)\b/i, staffRx: /(matern|sage|midwif)/i, label: 'Maternité' },
  { promptRx: /\b(urgentiste|urgences?|emergency)\b/i, staffRx: /(urgenc|emergenc)/i, label: 'Urgences' },
];

function stripAccentsLower(s: string): string {
  return String(s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

function resolveWhatsAppRecipients(
  args: Record<string, any>,
  staffList: LiveHospitalBiSnapshot['hr']['staffList'],
  fallbackPrompt?: string
): {
  resolved: ResolvedWhatsAppRecipient[];
  missingPhone: { name: string; role: string }[];
  unmatched: string[];
} {
  const resolvedMap = new Map<string, ResolvedWhatsAppRecipient>();
  const missingMap = new Map<string, { name: string; role: string }>();
  const unmatched: string[] = [];

  const addStaffMatch = (u: LiveHospitalBiSnapshot['hr']['staffList'][number]) => {
    const norm = normalizeWhatsAppPhone(u.phone || '');
    if (norm) {
      if (!resolvedMap.has(norm)) {
        resolvedMap.set(norm, {
          recipientName: u.name,
          recipientRole: u.role,
          staffId: u.id,
          phone: norm,
        });
      }
    } else {
      missingMap.set(`${u.name}|${u.role}`, { name: u.name, role: u.role });
    }
  };

  const addRawPhone = (rawPhone: string, label?: string) => {
    const norm = normalizeWhatsAppPhone(rawPhone);
    if (!norm) return false;
    // Try to enrich with matching staff member by last 9 digits
    const tail = norm.slice(-9);
    const matchingStaff = staffList.find((u) => {
      const up = normalizeWhatsAppPhone(u.phone || '');
      return up && up.slice(-9) === tail;
    });
    if (!resolvedMap.has(norm)) {
      resolvedMap.set(norm, {
        recipientName:
          (label && !/^\+?\d[\d\s().-]+$/.test(label.trim()) ? label.trim() : '') ||
          matchingStaff?.name ||
          formatDisplayPhone(norm),
        recipientRole: matchingStaff?.role,
        staffId: matchingStaff?.id,
        phone: norm,
      });
    }
    return true;
  };

  const matchTargetToken = (token: string, explicitLabel?: string) => {
    const clean = String(token || '').trim();
    if (!clean) return;

    // 1. Direct phone number inside token (e.g. "+237 681 05 11 23" or "Dr. X (+237 681...)")
    const phonesInToken = extractRawPhoneNumbers(clean);
    if (phonesInToken.length > 0) {
      const strippedLabel =
        explicitLabel ||
        clean
          .replace(/(?:\+|00)?\d[\d\s().-]{7,18}\d/g, '')
          .replace(/[()\-:,]/g, ' ')
          .trim();
      phonesInToken.forEach((p) => addRawPhone(p, strippedLabel || undefined));
      return;
    }

    const qNorm = stripAccentsLower(clean);

    // 2. Broadcast to all active staff
    if (/\b(tous|tout le personnel|toute l'?equipe|all staff|everyone|every staff|entire team)\b/i.test(qNorm)) {
      const active = staffList.filter((u) => u.status !== 'INACTIF');
      if (active.length > 0) {
        active.forEach(addStaffMatch);
        return;
      }
    }

    // 3. Exact or substring match against staff name / username
    const qTokens = qNorm
      .replace(/\b(dr|docteur|doctor|mr|mme|mlle|ms|mrs|monsieur|madame|le|la|les|du|de|des|au|aux|a|to|for|sur|on|whatsapp)\b/g, ' ')
      .split(/[^a-z0-9]+/)
      .filter((t) => t.length >= 2);

    const nameMatches = staffList.filter((u) => {
      const uName = stripAccentsLower(u.name);
      const uUser = stripAccentsLower(u.username || '');
      if (uName === qNorm || (uUser && uUser === qNorm)) return true;
      if (qNorm.length >= 3 && (uName.includes(qNorm) || (uUser && uUser.includes(qNorm)))) return true;
      if (qTokens.length > 0) {
        const nameWords = uName.split(/[^a-z0-9]+/).filter((w) => w.length >= 2);
        return qTokens.every(
          (qt) => nameWords.some((nw) => nw.startsWith(qt) || nw.includes(qt)) || (uUser && uUser.includes(qt))
        );
      }
      return false;
    });

    if (nameMatches.length > 0) {
      nameMatches.forEach(addStaffMatch);
      return;
    }

    // 4. Role / profession / service alias match
    let matchedByRole = false;
    for (const rule of ROLE_MATCH_RULES) {
      if (rule.promptRx.test(qNorm)) {
        const roleHits = staffList.filter((u) => {
          const hay = stripAccentsLower(`${u.role} ${u.profession || ''} ${u.service || ''} ${u.name}`);
          return rule.staffRx.test(hay);
        });
        if (roleHits.length > 0) {
          roleHits.forEach(addStaffMatch);
          matchedByRole = true;
        }
      }
    }
    if (matchedByRole) return;

    // 5. Generic substring match on role/service/profession
    const genericHits = staffList.filter((u) => {
      const hay = stripAccentsLower(`${u.role} ${u.profession || ''} ${u.service || ''}`);
      return qNorm.length >= 3 && hay.includes(qNorm);
    });
    if (genericHits.length > 0) {
      genericHits.forEach(addStaffMatch);
      return;
    }

    unmatched.push(clean);
  };

  // Collect all structured recipient fields passed by the LLM
  const rawList: any[] = [];
  if (Array.isArray(args.recipients)) rawList.push(...args.recipients);
  else if (typeof args.recipients === 'string') rawList.push(...args.recipients.split(/[,;]+|\bet\b|\band\b/i));

  if (args.phone) {
    if (Array.isArray(args.phone)) rawList.push(...args.phone);
    else rawList.push({ phone: String(args.phone), name: args.recipientName || args.staffName || args.name });
  }
  if (args.phones && Array.isArray(args.phones)) rawList.push(...args.phones);
  if (args.recipient) rawList.push(args.recipient);
  if (args.to) rawList.push(args.to);
  if (args.recipientName && !args.phone) rawList.push(args.recipientName);
  if (args.staffName && !args.phone) rawList.push(args.staffName);
  if (args.role && !args.phone) rawList.push(args.role);

  for (const item of rawList) {
    if (!item) continue;
    if (typeof item === 'object') {
      if (item.phone) {
        addRawPhone(String(item.phone), item.name || item.recipientName || item.label);
      } else if (item.name || item.recipientName || item.role || item.username) {
        matchTargetToken(String(item.name || item.recipientName || item.username || item.role));
      }
    } else {
      matchTargetToken(String(item));
    }
  }

  // Fallback scan on user prompt if LLM passed empty/incomplete recipients
  if (resolvedMap.size === 0 && missingMap.size === 0 && fallbackPrompt) {
    const promptPhones = extractRawPhoneNumbers(fallbackPrompt);
    promptPhones.forEach((p) => addRawPhone(p));

    if (resolvedMap.size === 0) {
      const pNorm = stripAccentsLower(fallbackPrompt);
      // Check broadcast intent
      if (/\b(tous le personnel|tout le personnel|toute l'?equipe|all staff|every staff|everyone)\b/i.test(pNorm)) {
        staffList.filter((u) => u.status !== 'INACTIF').forEach(addStaffMatch);
      } else {
        // Match individual staff names/usernames explicitly mentioned in prompt
        staffList.forEach((u) => {
          const uName = stripAccentsLower(u.name);
          const uUser = stripAccentsLower(u.username || '');
          const nameParts = uName.split(/[^a-z0-9]+/).filter((w) => w.length >= 3);
          const hitFull = uName.length >= 3 && pNorm.includes(uName);
          const hitUser = uUser.length >= 3 && new RegExp(`\\b${uUser.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(pNorm);
          const hitPart = nameParts.some(
            (part) =>
              !['admin', 'user', 'staff', 'agent', 'docteur', 'medecin'].includes(part) &&
              new RegExp(`\\b${part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(pNorm)
          );
          if (hitFull || hitUser || hitPart) {
            addStaffMatch(u);
          }
        });
        // Match role mentions if no specific person matched
        if (resolvedMap.size === 0 && missingMap.size === 0) {
          for (const rule of ROLE_MATCH_RULES) {
            if (rule.promptRx.test(pNorm)) {
              staffList
                .filter((u) => rule.staffRx.test(stripAccentsLower(`${u.role} ${u.profession || ''} ${u.service || ''}`)))
                .forEach(addStaffMatch);
            }
          }
        }
      }
    }
  }

  return {
    resolved: Array.from(resolvedMap.values()),
    missingPhone: Array.from(missingMap.values()),
    unmatched,
  };
}

async function dispatchWhatsAppText(
  recipient: ResolvedWhatsAppRecipient,
  message: string,
  tenantId?: string
): Promise<StudioWhatsAppDelivery> {
  const sentAt = new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
  const deliveryId = `wa-msg-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  try {
    const resp = await fetch(getApiUrl(`/api/whatsapp/threads/${encodeURIComponent(recipient.phone)}/reply`), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        message: message.trim(),
        staffName: 'Direction Studio IA',
        staffRole: 'ADMIN',
        staffId: recipient.staffId,
        contactName: recipient.recipientName,
        tenantId: tenantId && tenantId !== 'ALL' ? tenantId : undefined,
      }),
    });
    const data: any = await resp.json().catch(() => ({}));
    if (!resp.ok || data?.success === false) {
      return {
        id: deliveryId,
        recipientName: recipient.recipientName,
        recipientRole: recipient.recipientRole,
        phone: formatDisplayPhone(recipient.phone),
        type: 'message',
        previewText: message.trim().slice(0, 140),
        success: false,
        error: data?.message || data?.error || `Erreur serveur WhatsApp (${resp.status})`,
        sentAt,
      };
    }
    return {
      id: deliveryId,
      recipientName: recipient.recipientName,
      recipientRole: recipient.recipientRole,
      phone: formatDisplayPhone(recipient.phone),
      type: 'message',
      previewText: message.trim().slice(0, 140),
      success: true,
      metaMessageId: data?.metaMessageId,
      sentAt,
    };
  } catch (err: any) {
    return {
      id: deliveryId,
      recipientName: recipient.recipientName,
      recipientRole: recipient.recipientRole,
      phone: formatDisplayPhone(recipient.phone),
      type: 'message',
      previewText: message.trim().slice(0, 140),
      success: false,
      error: err?.message || 'Impossible de joindre le service WhatsApp Business.',
      sentAt,
    };
  }
}

async function dispatchWhatsAppDocument(
  recipient: ResolvedWhatsAppRecipient,
  docAtt: StudioDocumentAttachment,
  caption?: string,
  tenantId?: string
): Promise<StudioWhatsAppDelivery> {
  const sentAt = new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
  const deliveryId = `wa-doc-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  try {
    const payload = buildExecutiveDocumentPayload(docAtt);
    const defaultCaption = `📄 *${docAtt.title}*\n🏥 ${docAtt.hospitalName}${docAtt.periodLabel ? ` • ${docAtt.periodLabel}` : ''}\n_Transmis depuis SmartHosto Studio IA_`;
    const finalCaption = String(caption || '').trim() || defaultCaption;

    const resp = await fetch(getApiUrl(`/api/whatsapp/threads/${encodeURIComponent(recipient.phone)}/media`), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mediaBase64: payload.base64,
        mimeType: payload.mimeType,
        filename: payload.filename,
        mediaType: 'document',
        caption: finalCaption,
        staffName: 'Direction Studio IA',
        staffRole: 'ADMIN',
        staffId: recipient.staffId,
        contactName: recipient.recipientName,
        sendDocumentTemplateCopy: true,
        tenantId: tenantId && tenantId !== 'ALL' ? tenantId : undefined,
      }),
    });
    const data: any = await resp.json().catch(() => ({}));
    if (!resp.ok || data?.success === false) {
      return {
        id: deliveryId,
        recipientName: recipient.recipientName,
        recipientRole: recipient.recipientRole,
        phone: formatDisplayPhone(recipient.phone),
        type: 'document',
        filename: payload.filename,
        format: docAtt.format,
        previewText: finalCaption.slice(0, 140),
        success: false,
        error: data?.message || data?.error || `Erreur envoi document WhatsApp (${resp.status})`,
        sentAt,
      };
    }
    return {
      id: deliveryId,
      recipientName: recipient.recipientName,
      recipientRole: recipient.recipientRole,
      phone: formatDisplayPhone(recipient.phone),
      type: 'document',
      filename: payload.filename,
      format: docAtt.format,
      previewText: finalCaption.slice(0, 140),
      success: true,
      templateSent: Boolean(data?.templateSent),
      metaMessageId: data?.metaMessageId,
      sentAt,
    };
  } catch (err: any) {
    return {
      id: deliveryId,
      recipientName: recipient.recipientName,
      recipientRole: recipient.recipientRole,
      phone: formatDisplayPhone(recipient.phone),
      type: 'document',
      filename: docAtt.filename,
      format: docAtt.format,
      success: false,
      error: err?.message || 'Erreur réseau lors de l’envoi du document WhatsApp.',
      sentAt,
    };
  }
}

function detectEntity(text: string): LiveQueryEntity {
  const q = text.toLowerCase();
  if (/(staff|personnel|employ|équipe|equipe|utilisat|membres|rh\b|\bhr\b)/i.test(q)) return 'personnel';
  if (/(partenaire|assurance|mutuelle|convention|tiers[- ]?payant|creance.*partenaire)/i.test(q)) return 'partenaires';
  if (/(rendez[- ]?vous|\brdv\b|appointment|booking|agenda)/i.test(q)) return 'rendez_vous';
  if (/(dette|impay|creance|arrier|debt|unpaid)/i.test(q)) return 'dettes';
  if (/(ordonnance|prescription)/i.test(q)) return 'ordonnances';
  if (/(liste.*service|catalogue.*service|tarif.*service|services actifs|departments)/i.test(q)) return 'services';
  if (/(annuaire.*patient|liste.*patient|dme|patients enregistr|registered patients|all patients|tous les patients)/i.test(q)) return 'patients';
  if (/(consultation|consultations|diagnostic|medecin.*consult)/i.test(q)) return 'consultations';
  if (/(pharm|stock|rupture|médicament|medicament|drug|meds|inventory)/i.test(q)) return 'pharmacie_stock';
  if (/(labo|lab\b|examen|exam|analyse|test|biolog)/i.test(q)) return 'labo_examens';
  if (/(soin|infirm|nurs|care|sla)/i.test(q)) return 'soins';
  if (/(lit|lits|bed|beds|chambre|room|hospit|inpatient|vip)/i.test(q)) return 'hospitalisations';
  if (/(urgence|emergenc|triage|\ber\b)/i.test(q)) return 'urgences';
  if (/(matern|cpn|accouchement|birth|deliver|pregnan)/i.test(q)) return 'maternite';
  if (/(compta|account|dépense|depense|expense|charge|payroll|salary|salaire)/i.test(q)) return 'comptabilite';
  if (/(visite|visit|accueil|reception|patient|consult|conusl|admission)/i.test(q)) return 'visites';
  return 'factures';
}

function detectDateRange(text: string): LiveQueryDateRange {
  const q = text.toLowerCase();
  if (q.includes("aujourd'hui") || q.includes('jour') && q.includes('ce')) return 'TODAY';
  if (q.includes('7 jour') || q.includes('semaine')) return 'LAST_7_DAYS';
  if (q.includes('30 jour') || q.includes('mois')) return 'LAST_30_DAYS';
  return 'LAST_30_DAYS';
}

function detectChartVariant(text: string): StudioChartVariant | undefined {
  const q = text.toLowerCase();
  if (q.includes('empil') || q.includes('stacked')) return 'stacked_bar';
  if (q.includes('donut') || q.includes('anneau')) return 'donut';
  if (q.includes('camembert') || q.includes('secteur') || q.includes('pie')) return 'pie';
  if (q.includes('courbe') || q.includes('ligne') || q.includes('line')) return 'line';
  if (q.includes('aire') || q.includes('area')) return 'area';
  if (q.includes('combo') || q.includes('combin')) return 'combo';
  if (q.includes('barre') || q.includes('bar')) return 'bar';
  return undefined;
}

function detectColSpan(text: string): StudioColSpan | undefined {
  const q = text.toLowerCase();
  if (q.includes('pleine largeur') || q.includes('100%') || q.includes('tout large') || q.includes('full')) return 12;
  if (q.includes('66%') || q.includes('deux tiers')) return 8;
  if (q.includes('50%') || q.includes('moitié') || q.includes('moitie') || q.includes('demi')) return 6;
  if (q.includes('33%') || q.includes('tiers')) return 4;
  if (q.includes('25%') || q.includes('quart') || q.includes('petit')) return 3;
  return undefined;
}

function normalizeColorTone(raw?: string): StudioColorTone | undefined {
  const s = String(raw || '').toLowerCase().trim();
  if (!s) return undefined;
  if (/(green|vert|emerald|émeraude|emeraude)/i.test(s)) return 'emerald';
  if (/(red|rouge|rose|crimson|danger)/i.test(s)) return 'rose';
  if (/(amber|yellow|jaune|orange|gold|or|warn)/i.test(s)) return 'amber';
  if (/(blue|bleu|sky|ciel)/i.test(s)) return 'blue';
  if (/(indigo)/i.test(s)) return 'indigo';
  if (/(teal|turquoise|cyan)/i.test(s)) return 'teal';
  if (/(violet|purple|mauve)/i.test(s)) return 'violet';
  if (/(slate|gray|grey|gris|neutr)/i.test(s)) return 'slate';
  return undefined;
}

function detectCompositeBlocksFromText(text: string): StudioCompositeBlock[] {
  const q = text.toLowerCase();
  const blocks: StudioCompositeBlock[] = ['kpis'];
  if (/(calendar|calendrier|agenda|planning|date)/i.test(q)) blocks.push('calendar');
  if (/(filtr|filter|table|tableau|summary|résumé|resume|complet|global)/i.test(q)) blocks.push('filters');
  if (/(text|note|narrat|summary|résumé|resume|comment|insight)/i.test(q)) blocks.push('text');
  if (/(graph|chart|diagramme|courbe|barre|donut|pie|camembert|summary|résumé|resume|complet|global)/i.test(q)) {
    blocks.push('chart');
  }
  if (/(table|tableau|liste|list|detail|détail|summary|résumé|resume|complet|global)/i.test(q)) {
    blocks.push('table');
  }
  return Array.from(new Set(blocks));
}

function parseStyleCustomizationFromText(
  text: string,
  existing?: StudioWidgetStyleConfig
): StudioWidgetStyleConfig | undefined {
  const q = text.toLowerCase();
  const tone = normalizeColorTone(q);
  if (!tone && !/(highlight|surlign|couleur|color|bordure|border|fond|background|tint|theme)/i.test(q)) {
    return undefined;
  }

  const next: StudioWidgetStyleConfig = {
    ...(existing || {}),
    statusColors: { ...(existing?.statusColors || {}) },
    rowHighlights: { ...(existing?.rowHighlights || {}) },
  };
  let changed = false;

  const statusTargets: { rx: RegExp; key: string }[] = [
    { rx: /(critiq|critical|urgent|rouge)/i, key: 'CRITIQUE' },
    { rx: /(rupture|out of stock|stock 0)/i, key: 'RUPTURE' },
    { rx: /(impay|unpaid|dette)/i, key: 'IMPAYE' },
    { rx: /(attente|pending|waiting)/i, key: 'ATTENTE' },
    { rx: /(occup)/i, key: 'OCCUPE' },
    { rx: /(libre|free|dispo)/i, key: 'LIBRE' },
    { rx: /(payé|paye|paid)/i, key: 'PAYE' },
    { rx: /(\bok\b|normal|valide|validé|done|fait)/i, key: 'OK' },
  ];

  const matchedStatuses = statusTargets.filter((st) => st.rx.test(q));
  if (tone && matchedStatuses.length > 0) {
    matchedStatuses.forEach((st) => {
      next.statusColors![st.key] = tone;
      next.rowHighlights![st.key] = tone;
    });
    changed = true;
  }

  if (tone && /(bordure|border|contour|cadre|ring)/i.test(q)) {
    next.borderColor = tone;
    changed = true;
  }
  if (tone && /(fond|background|tint|teinte|card color|couleur.*carte)/i.test(q)) {
    next.cardBgTint = tone;
    changed = true;
  }
  if (tone && !changed) {
    next.accentColor = tone;
    next.borderColor = tone;
    changed = true;
  }

  return changed ? next : undefined;
}

function mergeStyleConfig(
  existing?: StudioWidgetStyleConfig,
  incoming?: Record<string, any>
): StudioWidgetStyleConfig | undefined {
  if (!incoming || typeof incoming !== 'object') return existing;
  const merged: StudioWidgetStyleConfig = {
    ...(existing || {}),
    ...(incoming.accentColor ? { accentColor: normalizeColorTone(incoming.accentColor) || existing?.accentColor } : {}),
    ...(incoming.borderColor ? { borderColor: normalizeColorTone(incoming.borderColor) || existing?.borderColor } : {}),
    ...(incoming.cardBgTint
      ? { cardBgTint: incoming.cardBgTint === 'none' ? 'none' : normalizeColorTone(incoming.cardBgTint) || existing?.cardBgTint }
      : {}),
    ...(Array.isArray(incoming.chartPalette) ? { chartPalette: incoming.chartPalette.map(String) } : {}),
  };
  if (incoming.statusColors && typeof incoming.statusColors === 'object') {
    const sc: Record<string, StudioColorTone> = { ...(existing?.statusColors || {}) };
    for (const [k, v] of Object.entries(incoming.statusColors)) {
      const t = normalizeColorTone(String(v));
      if (t) sc[k.toUpperCase()] = t;
    }
    merged.statusColors = sc;
  }
  if (incoming.rowHighlights && typeof incoming.rowHighlights === 'object') {
    const rh: Record<string, StudioColorTone> = { ...(existing?.rowHighlights || {}) };
    for (const [k, v] of Object.entries(incoming.rowHighlights)) {
      const t = normalizeColorTone(String(v));
      if (t) rh[k.toUpperCase()] = t;
    }
    merged.rowHighlights = rh;
  }
  return merged;
}

const GEMINI_TOOLS = [
  {
    functionDeclarations: [
      {
        name: 'query_live_analytics',
        description: 'Interroge les données hospitalières temps réel de l’établissement pour répondre à une question opérationnelle ou financière.',
        parameters: {
          type: 'OBJECT',
          properties: {
            entity: {
              type: 'STRING',
              enum: ['factures', 'visites', 'hospitalisations', 'soins', 'labo_examens', 'pharmacie_stock', 'urgences', 'maternite', 'comptabilite', 'personnel', 'patients', 'consultations', 'ordonnances', 'dettes', 'services', 'rendez_vous', 'partenaires'],
            },
            dateRange: { type: 'STRING', enum: ['TODAY', 'LAST_7_DAYS', 'LAST_30_DAYS', 'ALL'] },
            statut: { type: 'STRING' },
            groupBy: { type: 'STRING' },
          },
          required: ['entity'],
        },
      },
      {
        name: 'generate_document',
        description: 'Génère un document ou export téléchargeable (.pdf, .xlsx, .docx, .csv) alimenté par les données temps réel.',
        parameters: {
          type: 'OBJECT',
          properties: {
            format: { type: 'STRING', enum: ['pdf', 'xlsx', 'docx', 'csv'] },
            title: { type: 'STRING' },
            entity: {
              type: 'STRING',
              enum: ['factures', 'visites', 'hospitalisations', 'soins', 'labo_examens', 'pharmacie_stock', 'urgences', 'maternite', 'comptabilite', 'personnel', 'patients', 'consultations', 'ordonnances', 'dettes', 'services', 'rendez_vous', 'partenaires'],
            },
            dateRange: { type: 'STRING', enum: ['TODAY', 'LAST_7_DAYS', 'LAST_30_DAYS', 'ALL'] },
            includeSummary: {
              type: 'BOOLEAN',
              description: 'Inclure une courte analyse/synthèse (mettre false si l’utilisateur demande uniquement la liste ou sans résumé exécutif)',
            },
            includeKpis: {
              type: 'BOOLEAN',
              description: 'Inclure les cartes KPI et graphiques pertinents pour cette entité (mettre false pour une liste simple)',
            },
          },
          required: ['format', 'title', 'entity'],
        },
      },
      {
        name: 'create_widget',
        description: 'Crée et ajoute un nouveau widget dynamique (lié en temps réel à la base) sur le canevas 12 colonnes.',
        parameters: {
          type: 'OBJECT',
          properties: {
            type: { type: 'STRING', enum: ['kpi_single', 'kpi_group', 'chart', 'table', 'text_board', 'summary_board', 'composite_board'] },
            title: { type: 'STRING' },
            subtitle: { type: 'STRING' },
            colSpan: { type: 'INTEGER' },
            chartVariant: { type: 'STRING', enum: ['bar', 'stacked_bar', 'line', 'area', 'pie', 'donut', 'combo'] },
            entity: {
              type: 'STRING',
              enum: ['factures', 'visites', 'hospitalisations', 'soins', 'labo_examens', 'pharmacie_stock', 'urgences', 'maternite', 'comptabilite', 'personnel', 'patients', 'consultations', 'ordonnances', 'dettes', 'services', 'rendez_vous', 'partenaires'],
            },
            agg: { type: 'STRING', enum: ['SUM', 'COUNT', 'AVG'] },
            dateRange: { type: 'STRING', enum: ['TODAY', 'LAST_7_DAYS', 'LAST_30_DAYS', 'ALL'] },
            statut: { type: 'STRING' },
            groupBy: { type: 'STRING' },
            interactiveFilters: {
              type: 'ARRAY',
              items: { type: 'STRING' },
              description: 'Champs de filtres interactifs affichés en haut du widget (ex: ["service"] pour Catégorie/Service, ["statut"] pour État/Statut, ["service", "statut"])',
            },
            showDataLabels: {
              type: 'BOOLEAN',
              description: 'Afficher les étiquettes de données directement sur les tranches du donut/camembert ou au-dessus des barres',
            },
            markdownContent: { type: 'STRING' },
          },
          required: ['type', 'title'],
        },
      },
      {
        name: 'update_widget',
        description: 'Modifie un widget actif existant sur le canevas (titre, sous-titre, légende, type de graphique, regroupement ex: standing de chambre, affichage des labels, filtres interactifs, ou requête). Fonctionne sur n’importe quel widget actif même sans @Widget.',
        parameters: {
          type: 'OBJECT',
          properties: {
            widgetId: { type: 'STRING' },
            title: { type: 'STRING' },
            subtitle: { type: 'STRING' },
            footerLabel: { type: 'STRING', description: 'Texte ou légende explicative affichée en bas du widget' },
            chartVariant: { type: 'STRING', enum: ['bar', 'stacked_bar', 'line', 'area', 'pie', 'donut', 'combo'] },
            colSpan: { type: 'INTEGER' },
            dateRange: { type: 'STRING', enum: ['TODAY', 'LAST_7_DAYS', 'LAST_30_DAYS', 'ALL'] },
            statut: { type: 'STRING' },
            groupBy: { type: 'STRING', description: 'Champ de regroupement : service | statut | standing | standing_statut | agent | jour' },
            showDataLabels: { type: 'BOOLEAN', description: 'Activer/désactiver les étiquettes directes sur le graphique (ex: noms des standings de chambres + valeurs et %)' },
            interactiveFilters: {
              type: 'ARRAY',
              items: { type: 'STRING' },
              description: 'Liste des colonnes à exposer comme filtres interactifs sur le widget (ex: ["service"] pour Catégorie/Service, ["statut"] pour État, ["agent"], ou [] pour retirer les filtres)',
            },
            markdownContent: { type: 'STRING' },
          },
          required: ['widgetId'],
        },
      },
      {
        name: 'move_resize_widget',
        description: 'Déplace ou redimensionne un widget sur le canevas 12 colonnes.',
        parameters: {
          type: 'OBJECT',
          properties: {
            widgetId: { type: 'STRING' },
            colSpan: { type: 'INTEGER' },
            position: { type: 'STRING', enum: ['top', 'bottom', 'up', 'down'] },
          },
          required: ['widgetId'],
        },
      },
      {
        name: 'delete_widget',
        description: 'Supprime un widget du canevas Studio IA.',
        parameters: {
          type: 'OBJECT',
          properties: {
            widgetId: { type: 'STRING' },
          },
          required: ['widgetId'],
        },
      },
      {
        name: 'send_whatsapp_message',
        description: 'Envoie un message texte sur WhatsApp Business à un ou plusieurs membres du personnel (par nom, identifiant ou rôle) ou à un numéro de téléphone précisé par l’utilisateur.',
        parameters: {
          type: 'OBJECT',
          properties: {
            recipients: {
              type: 'ARRAY',
              items: { type: 'STRING' },
              description: 'Liste des destinataires : numéros WhatsApp (ex: "+237681051123"), noms de staff (ex: "Dr. Mballa"), ou rôles (ex: "caissier", "pharmacien", "tous").',
            },
            phone: { type: 'STRING', description: 'Numéro WhatsApp direct si un seul destinataire.' },
            recipientName: { type: 'STRING', description: 'Nom ou rôle du membre du personnel destinataire.' },
            message: { type: 'STRING', description: 'Contenu complet du message WhatsApp à envoyer (peut inclure *gras* et des puces).' },
          },
          required: ['message'],
        },
      },
      {
        name: 'send_whatsapp_document',
        description: 'Génère un document/rapport officiel (PDF, Excel, Word ou CSV) à partir des données temps réel (ou réutilise le dernier document généré dans la discussion) et l’envoie directement sur WhatsApp Business à un membre du personnel ou à un numéro spécifié.',
        parameters: {
          type: 'OBJECT',
          properties: {
            recipients: {
              type: 'ARRAY',
              items: { type: 'STRING' },
              description: 'Liste des destinataires : numéros WhatsApp, noms de membres du personnel ou rôles.',
            },
            phone: { type: 'STRING', description: 'Numéro WhatsApp direct si un seul destinataire.' },
            recipientName: { type: 'STRING', description: 'Nom ou rôle du destinataire.' },
            format: { type: 'STRING', enum: ['pdf', 'xlsx', 'docx', 'csv'], description: 'Format du document (pdf par défaut).' },
            title: { type: 'STRING', description: 'Titre du rapport à générer.' },
            entity: {
              type: 'STRING',
              enum: ['factures', 'visites', 'hospitalisations', 'soins', 'labo_examens', 'pharmacie_stock', 'urgences', 'maternite', 'comptabilite', 'personnel', 'patients', 'consultations', 'ordonnances', 'dettes', 'services', 'rendez_vous', 'partenaires'],
            },
            dateRange: { type: 'STRING', enum: ['TODAY', 'LAST_7_DAYS', 'LAST_30_DAYS', 'ALL'] },
            caption: { type: 'STRING', description: 'Message court accompagnant la pièce jointe sur WhatsApp.' },
            useLastDocument: { type: 'BOOLEAN', description: 'True si l’utilisateur demande d’envoyer le document déjà généré au tour précédent.' },
          },
          required: [],
        },
      },
    ],
  },
];

function sanitizeColSpan(val: any, fallback: StudioColSpan = 6): StudioColSpan {
  const n = Number(val);
  if (n === 3 || n === 4 || n === 6 || n === 8 || n === 12) return n;
  if (n >= 10) return 12;
  if (n >= 7) return 8;
  if (n >= 5) return 6;
  if (n >= 4) return 4;
  return fallback;
}

/**
 * Normalizes AI/user filter names (including common typos like "cetegroy", "categorie", "status", "etat")
 * into canonical normalized column keys used by executeLiveQuerySpec ('service', 'statut', 'agent', 'jour', 'patient').
 */
function normalizeFilterFieldName(raw: string): string | null {
  const norm = String(raw || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
  if (!norm) return null;
  if (['service', 'statut', 'agent', 'jour', 'patient', 'acte', 'mode'].includes(norm)) return norm;
  if (/(cat|ceteg|cteg|gorie|gory|serv|dept|depart|famill|type|stand|exam|grav)/i.test(norm)) return 'service';
  if (/(stat|etat|state|sla|rupt|alert|dispon|occup)/i.test(norm)) return 'statut';
  if (/(agent|caiss|infirm|labor|user|staff|medec|doct)/i.test(norm)) return 'agent';
  if (/(date|jour|day|period|mois)/i.test(norm)) return 'jour';
  if (/(prod|nom|name|patient|libell|article|item)/i.test(norm)) return 'patient';
  return norm;
}

function normalizeInteractiveFilters(raw: any): string[] | undefined {
  if (raw === undefined || raw === null) return undefined;
  const arr = Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.split(',') : [];
  const cleaned = arr
    .map((x) => normalizeFilterFieldName(String(x)))
    .filter((x): x is string => Boolean(x));
  return Array.from(new Set(cleaned));
}

function extractRequestedFilterFieldsFromText(text: string): string[] {
  const norm = String(text || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  const fields: string[] = [];
  if (/(cat|ceteg|cteg|gorie|gory|serv|dept|famill|type|exam|grav)/i.test(norm)) fields.push('service');
  if (/(stat|etat|state|rupt|alert|sla|dispo|occup)/i.test(norm)) fields.push('statut');
  if (/(agent|caiss|infirm|labor|medec)/i.test(norm)) fields.push('agent');
  if (/(date|jour)/i.test(norm)) fields.push('jour');
  return Array.from(new Set(fields));
}

function inspectWidgetLiveSchema(w: StudioWidget, collectionsData: Record<string, any[]>) {
  if (!w.querySpec) {
    return {
      id: w.id,
      type: w.type,
      title: w.title,
      colSpan: w.colSpan,
      footerLabel: w.footerLabel,
      showDataLabels: Boolean(w.showDataLabels),
      activeInteractiveFilters: w.interactiveFilters || [],
    };
  }
  const live = executeLiveQuerySpec(w.querySpec, collectionsData);
  const filterableFields: Record<string, { label: string; distinctValues: string[] }> = {};
  live.columns.forEach((col) => {
    if (col.key === 'stock' || col.key === 'montant') return;
    const vals = Array.from(
      new Set(
        live.tableRows
          .map((r) => String(r[col.key] ?? '').trim())
          .filter((v) => v.length > 0)
      )
    ).slice(0, 20);
    filterableFields[col.key] = { label: col.label, distinctValues: vals };
  });
  return {
    id: w.id,
    type: w.type,
    title: w.title,
    colSpan: w.colSpan,
    chartVariant: w.chartVariant,
    footerLabel: w.footerLabel,
    showDataLabels: Boolean(w.showDataLabels),
    entity: w.querySpec.entity,
    groupBy: w.querySpec.groupBy?.[0],
    rowCount: live.totalCount,
    columns: live.columns,
    filterableFields,
    activeInteractiveFilters: w.interactiveFilters || [],
  };
}

/**
 * Intelligent fuzzy matcher that locates an active canvas widget from either an ID,
 * a partial title, or natural-language description (e.g. "labo kpi", "donut hospital chart",
 * "pharmacie table") even when the user did not manually click @Widget.
 */
function findActiveWidgetByReference(
  refOrId: string | undefined,
  widgets: StudioWidget[],
  fallbackText?: string
): StudioWidget | null {
  if (!widgets.length) return null;

  if (refOrId) {
    const exact = widgets.find((w) => w.id === refOrId);
    if (exact) return exact;
    const byTitleExact = widgets.find((w) => w.title.toLowerCase() === refOrId.toLowerCase());
    if (byTitleExact) return byTitleExact;
  }

  const norm = (s: string) =>
    String(s || '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');

  const queryText = norm(`${refOrId || ''} ${fallbackText || ''}`).trim();
  if (!queryText) return null;

  const wantsKpi = /\b(kpi|compteur|indicateur|carte|card)\b/i.test(queryText);
  const wantsChart = /\b(donut|anneau|pie|camembert|chart|charts|chat|chats|graph|graphique|diagramme|bar|courbe|line)\b/i.test(queryText);
  const wantsDonut = /\b(donut|anneau|pie|camembert)\b/i.test(queryText);
  const wantsTable = /\b(table|tableau|liste|list)\b/i.test(queryText);

  const entityHints: Array<{ entity: LiveQueryEntity; re: RegExp }> = [
    { entity: 'labo_examens', re: /(labo|lab\b|examen|analyse|biolog)/i },
    { entity: 'hospitalisations', re: /(lit|lits|bed|beds|hospit|hosiptal|chambre|room|standing|satndar|standard|vip)/i },
    { entity: 'pharmacie_stock', re: /(pharm|stock|medic|invent|rupture)/i },
    { entity: 'factures', re: /(recett|caiss|factur|reven|encaisse)/i },
    { entity: 'visites', re: /(visit|cycle|passage|accueil|patient)/i },
    { entity: 'soins', re: /(soin|infirm|nurs|sla)/i },
    { entity: 'urgences', re: /(urgenc|triage|emergenc)/i },
    { entity: 'maternite', re: /(matern|cpn|accouch)/i },
    { entity: 'comptabilite', re: /(compta|depens|charge|tresor)/i },
    { entity: 'personnel', re: /(staff|personnel|employ|equipe|utilisat|membre|rh\b|\bhr\b)/i },
    { entity: 'patients', re: /(dme|annuaire.*patient|liste.*patient|registered patient|tous les patients)/i },
    { entity: 'consultations', re: /(consultation|diagnostic)/i },
    { entity: 'ordonnances', re: /(ordonnance|prescription)/i },
    { entity: 'dettes', re: /(dette|impay|unpaid|debt)/i },
    { entity: 'services', re: /(catalogue.*service|services actifs|departement)/i },
    { entity: 'rendez_vous', re: /(rendez[- ]?vous|\brdv\b|appointment)/i },
    { entity: 'partenaires', re: /(partenaire|assurance|mutuelle|convention)/i },
  ];

  const matchedEntities = entityHints.filter((h) => h.re.test(queryText)).map((h) => h.entity);

  let best: StudioWidget | null = null;
  let bestScore = 0;

  widgets.forEach((w) => {
    let score = 0;
    const wTitle = norm(w.title);
    const wId = norm(w.id);

    if (refOrId && wId.includes(norm(refOrId))) score += 8;

    // Word overlap with widget title
    wTitle.split(/[^a-z0-9]+/).forEach((tok) => {
      if (tok.length >= 3 && queryText.includes(tok)) score += 3;
    });

    // Entity match
    if (w.querySpec?.entity && matchedEntities.includes(w.querySpec.entity)) {
      score += 6;
    }

    // Widget type & variant match
    if (wantsKpi && (w.type === 'kpi_single' || w.type === 'kpi_group')) score += 5;
    if (wantsTable && w.type === 'table') score += 5;
    if (wantsChart && w.type === 'chart') score += 4;
    if (wantsDonut && (w.chartVariant === 'donut' || w.chartVariant === 'pie')) score += 6;

    // Penalize clear type mismatch so "labo kpi" never matches a chart or table
    if (wantsKpi && w.type !== 'kpi_single' && w.type !== 'kpi_group') score -= 3;
    if (wantsDonut && w.type !== 'chart') score -= 3;
    if (wantsTable && w.type !== 'table') score -= 3;

    if (score > bestScore) {
      bestScore = score;
      best = w;
    }
  });

  return bestScore >= 5 ? best : null;
}

export async function runStudioAiTurn(params: {
  prompt: string;
  history?: StudioChatMessage[];
  tenantId: string;
  hospitalName: string;
  widgets: StudioWidget[];
  targetWidget: StudioWidget | null;
  collectionsData: Record<string, any[]>;
  actions: StudioMutationActions;
  apiKey?: string;
  nvidiaApiKey?: string;
  nvidiaModel?: string;
}): Promise<StudioOrchestratorResult> {
  const { prompt, history = [], tenantId, hospitalName, widgets, targetWidget, collectionsData, actions, apiKey, nvidiaApiKey, nvidiaModel } = params;
  const trimmed = prompt.trim();
  const q = trimmed.toLowerCase();
  const toolBadges: string[] = [];
  const whatsappDeliveries: StudioWhatsAppDelivery[] = [];

  // Most recently generated document in the conversation (enables multi-turn "envoie-le sur WhatsApp à...")
  const lastGeneratedDoc: StudioDocumentAttachment | null = (() => {
    for (let i = history.length - 1; i >= 0; i--) {
      if (history[i]?.document) return history[i].document!;
    }
    return null;
  })();

  // Infer active target widget either from explicit @Widget, natural-language reference in prompt, or recent history
  const resolvedTargetWidget: StudioWidget | null = (() => {
    if (targetWidget) return targetWidget;
    const directRef = findActiveWidgetByReference(undefined, widgets, trimmed);
    if (directRef) return directRef;
    for (let i = history.length - 1; i >= 0; i--) {
      const h = history[i];
      if (h.targetWidgetTitle) {
        const match = widgets.find((w) => w.title === h.targetWidgetTitle);
        if (match) return match;
      }
    }
    return null;
  })();

  // Clean multi-turn conversation history (last 14 messages) so the AI remembers offers, docs, WhatsApp requests & follow-ups
  const formattedHistory: { role: 'user' | 'assistant'; content: string }[] = history
    .filter((m) => m && String(m.content || '').trim().length > 0)
    .slice(-14)
    .map((m) => {
      if (m.role === 'user') {
        const prefix = m.targetWidgetTitle ? `[@Widget: ${m.targetWidgetTitle}] ` : '';
        return { role: 'user' as const, content: `${prefix}${m.content.trim()}` };
      }
      // Do NOT inject bracketed "[Document généré...]" text into assistant history — it causes the LLM to mimic fake bracketed strings instead of calling generate_document.
      const waNote =
        m.whatsappDeliveries && m.whatsappDeliveries.length > 0
          ? `\n(Statut envoi WhatsApp: ${m.whatsappDeliveries
              .map((d) => `${d.recipientName} (${d.phone}): ${d.success ? 'ENVOYÉ' : `ÉCHEC: ${d.error}`}`)
              .join(' ; ')})`
          : '';
      return { role: 'assistant' as const, content: `${m.content.trim()}${waNote}` };
    });

  const buildFriendlyCreatedBadge = (wType: StudioWidgetType, title: string) => {
    if (wType === 'chart' || wType === 'composite_board') return `Diagramme créé : ${title}`;
    if (wType === 'table') return `Tableau créé : ${title}`;
    if (wType === 'kpi_single' || wType === 'kpi_group') return `Indicateur créé : ${title}`;
    return `Bloc créé : ${title}`;
  };

  let latestSnapshotRef: Awaited<ReturnType<typeof fetchLiveHospitalBiSnapshot>> | null = null;

  const executeToolCall = async (
    name: string,
    args: Record<string, any>,
    aiNarrative?: string
  ): Promise<{ confirmation?: string; doc?: StudioDocumentAttachment; forceReply?: string }> => {
    if (name === 'create_widget') {
      const entity = (args.entity as LiveQueryEntity) || detectEntity(trimmed);
      const titleStr = String(args.title || 'Nouveau Diagramme Live');
      const subtitleStr = String(args.subtitle || '');
      const combinedText = `${trimmed} ${titleStr} ${subtitleStr}`.toLowerCase();

      // Auto-promote to composite_board whenever user/AI asks for a combined multi-block widget (e.g., table + graph, calendar + chart, summary with table & graph)
      const wantsTableAndGraph =
        /(table|tableau|liste)/i.test(combinedText) &&
        /(graph|chart|diagramme|courbe|barre|donut|pie|camembert)/i.test(combinedText);
      const wantsMultiBlock =
        wantsTableAndGraph ||
        /(combiné|combine|combined|composite|global container|conteneur global)/i.test(combinedText) ||
        (/(calendar|calendrier)/i.test(combinedText) && /(table|tableau|graph|chart|kpi)/i.test(combinedText));

      const wantsPureCard =
        /\b(card|carte)\b/i.test(trimmed) &&
        !wantsMultiBlock &&
        !/(graph|chart|diagramme|courbe|barre|donut|pie|camembert|table|tableau)/i.test(trimmed);

      const wType: StudioWidgetType = wantsMultiBlock
        ? 'composite_board'
        : wantsPureCard && (!args.type || args.type === 'chart')
        ? /(summary|résumé|resume|breakdown|répartition|repartition|top)/i.test(trimmed)
          ? 'summary_board'
          : 'kpi_single'
        : ((args.type as StudioWidgetType) || 'chart');

      // Smart DB consistency safeguard for hospital beds & stock distribution
      const wantsRoomStandards =
        entity === 'hospitalisations' &&
        (args.groupBy === 'standing' ||
          args.groupBy === 'roomType' ||
          args.groupBy === 'room_standard' ||
          /(standing|satndar|standard|room|chambre|vip|priv|commune|type de chambre)/i.test(combinedText));

      const isBedDistribution =
        entity === 'hospitalisations' &&
        !wantsRoomStandards &&
        (args.groupBy === 'statut' ||
          /(occup|libre|disponib|répartition|repartition|statut|etat|état|donut|anneau|camembert|pie)/i.test(combinedText));

      const resolvedGroupBy = wantsRoomStandards
        ? args.groupBy === 'standing_statut'
          ? 'standing_statut'
          : 'standing'
        : isBedDistribution
        ? 'statut'
        : args.groupBy || (/(statut|état|etat|rupture|disponib)/i.test(combinedText) ? 'statut' : 'service');

      // When showing a distribution (e.g. occupied vs free beds or room standards), do NOT restrict to a single status!
      const resolvedStatut =
        (isBedDistribution || wantsRoomStandards) &&
        /(occup.*libre|libre.*occup|répartition|repartition|standing|satndar|standard|room|chambre|tous|all)/i.test(combinedText)
          ? undefined
          : args.statut;

      const resolvedDateRange: LiveQueryDateRange =
        ['hospitalisations', 'pharmacie_stock', 'personnel', 'patients', 'services', 'partenaires', 'dettes'].includes(entity)
          ? 'ALL'
          : (args.dateRange as LiveQueryDateRange) || 'LAST_30_DAYS';

      const agg = args.agg || (entity === 'factures' || entity === 'comptabilite' ? 'SUM' : 'COUNT');

      // Build verified DB fallback series from live snapshot so widget NEVER disagrees with assistant's real figures
      let fallbackChartRows: { name: string; value: number }[] | undefined;
      if (Array.isArray(args.fallbackSeries) && args.fallbackSeries.length > 0) {
        fallbackChartRows = args.fallbackSeries
          .filter((r: any) => r && r.name !== undefined && Number.isFinite(Number(r.value)))
          .map((r: any) => ({ name: String(r.name), value: Number(r.value) }));
      } else if (latestSnapshotRef) {
        if (entity === 'hospitalisations' && wantsRoomStandards && latestSnapshotRef.clinical.bedsByStandard?.length > 0) {
          fallbackChartRows = latestSnapshotRef.clinical.bedsByStandard.map((s) => ({
            name: s.standard,
            value: s.total,
          }));
        } else if (entity === 'hospitalisations' && isBedDistribution && latestSnapshotRef.clinical.bedsTotal > 0) {
          const occ = latestSnapshotRef.clinical.bedsOccupied;
          const free = Math.max(0, latestSnapshotRef.clinical.bedsTotal - occ);
          fallbackChartRows = [
            { name: 'Lits occupés', value: occ },
            { name: 'Lits libres', value: free },
          ];
        } else if (entity === 'factures' && latestSnapshotRef.finance.revenueByService30d.length > 0) {
          fallbackChartRows = latestSnapshotRef.finance.revenueByService30d.map((s) => ({
            name: s.service,
            value: s.amount,
          }));
        } else if (entity === 'labo_examens' && latestSnapshotRef.diagnosticsAndStock.topLabExams.length > 0) {
          fallbackChartRows = latestSnapshotRef.diagnosticsAndStock.topLabExams.map((e) => ({
            name: e.name,
            value: e.count,
          }));
        }
      }

      const parsedInteractiveFilters = normalizeInteractiveFilters(args.interactiveFilters);
      const resolvedCompositeBlocks: StudioCompositeBlock[] | undefined =
        wType === 'composite_board'
          ? Array.isArray(args.compositeBlocks) && args.compositeBlocks.length > 0
            ? (args.compositeBlocks as StudioCompositeBlock[])
            : detectCompositeBlocksFromText(combinedText)
          : undefined;
      const resolvedStyleConfig = mergeStyleConfig(
        parseStyleCustomizationFromText(trimmed),
        args.styleConfig
      );

      const created = actions.createWidget({
        type: wType,
        title: titleStr,
        subtitle: args.subtitle || (entity === 'hospitalisations' ? (wantsRoomStandards ? 'Lits par standing de chambre' : 'Données temps réel • Lits') : `Données temps réel`),
        footerLabel: args.footerLabel,
        colSpan: sanitizeColSpan(args.colSpan, wType === 'kpi_single' ? 3 : wType === 'composite_board' ? 12 : 6),
        chartVariant: (args.chartVariant as StudioChartVariant) || detectChartVariant(trimmed) || 'bar',
        valueSuffix: agg === 'SUM' && (entity === 'factures' || entity === 'comptabilite' || entity === 'hospitalisations') ? ' F' : '',
        markdownContent: args.markdownContent,
        fallbackChartRows,
        ...(resolvedCompositeBlocks ? { compositeBlocks: resolvedCompositeBlocks } : {}),
        ...(resolvedStyleConfig ? { styleConfig: resolvedStyleConfig } : {}),
        ...(args.showDataLabels !== undefined ? { showDataLabels: Boolean(args.showDataLabels) } : wantsRoomStandards ? { showDataLabels: true } : {}),
        ...(parsedInteractiveFilters && parsedInteractiveFilters.length > 0
          ? { interactiveFilters: parsedInteractiveFilters }
          : wType === 'composite_board'
          ? { interactiveFilters: ['service', 'statut'] }
          : {}),
        querySpec:
          wType === 'text_board'
            ? undefined
            : {
                entity,
                metrics: [{ field: 'montant', agg, alias: titleStr || 'total' }],
                groupBy: [resolvedGroupBy],
                filters: {
                  dateRange: resolvedDateRange,
                  ...(resolvedStatut ? { statut: resolvedStatut } : {}),
                },
                orderBy: { field: 'total', dir: 'DESC' },
                limit: 8,
              },
      });
      toolBadges.push(buildFriendlyCreatedBadge(wType, created.title));
      return { confirmation: `Diagramme **« ${created.title} »** créé en temps réel.` };
    }
    if (name === 'update_widget') {
      const existing =
        findActiveWidgetByReference(args.widgetId, widgets, trimmed) ||
        resolvedTargetWidget;
      if (existing) {
        const patch: Partial<StudioWidget> = {};
        const wantsCardConversion =
          /(convert|transform|passe en|change.*to|change.*en|make it a|turn.*into)/i.test(trimmed) &&
          /\b(card|carte)\b/i.test(trimmed) &&
          !/(graph|chart|diagramme|table|tableau|composite)/i.test(trimmed);

        if (args.type || wantsCardConversion) {
          const resolvedNewType: StudioWidgetType = wantsCardConversion
            ? /(summary|résumé|resume|breakdown|répartition|repartition)/i.test(trimmed)
              ? 'summary_board'
              : 'kpi_single'
            : (args.type as StudioWidgetType);
          patch.type = resolvedNewType;
          if (resolvedNewType === 'composite_board' && !args.colSpan) patch.colSpan = 12;
          if (resolvedNewType === 'kpi_single' && !args.colSpan) patch.colSpan = 4;
          if (resolvedNewType === 'composite_board' && !args.compositeBlocks && !existing.compositeBlocks) {
            patch.compositeBlocks = detectCompositeBlocksFromText(trimmed);
          }
        }
        if (args.title) patch.title = args.title;
        if (args.subtitle) patch.subtitle = args.subtitle;
        if (args.footerLabel !== undefined) patch.footerLabel = args.footerLabel;
        if (args.chartVariant) patch.chartVariant = args.chartVariant;
        if (args.colSpan) patch.colSpan = sanitizeColSpan(args.colSpan, existing.colSpan);
        if (args.markdownContent !== undefined) patch.markdownContent = args.markdownContent;
        if (args.showDataLabels !== undefined) patch.showDataLabels = Boolean(args.showDataLabels);
        if (Array.isArray(args.compositeBlocks) && args.compositeBlocks.length > 0) {
          patch.compositeBlocks = args.compositeBlocks as StudioCompositeBlock[];
        }
        const mergedStyle = mergeStyleConfig(
          parseStyleCustomizationFromText(trimmed, existing.styleConfig) || existing.styleConfig,
          args.styleConfig
        );
        if (mergedStyle && (args.styleConfig || parseStyleCustomizationFromText(trimmed))) {
          patch.styleConfig = mergedStyle;
        }

        // Support adding, replacing, or clearing interactive filter controls on the widget
        const nextFilters = normalizeInteractiveFilters(
          args.interactiveFilters ?? args.filterFields ?? args.filtersBar
        );
        if (nextFilters !== undefined) {
          if (args.replaceFilters === true || nextFilters.length === 0) {
            patch.interactiveFilters = nextFilters;
          } else {
            patch.interactiveFilters = Array.from(
              new Set([...(existing.interactiveFilters || []), ...nextFilters])
            );
          }
        }

        const normalizedGroupBy = args.groupBy
          ? /^(room|roomtype|room_standard|roomstandard|standard|satndar|standing|chambre)$/i.test(String(args.groupBy))
            ? 'standing'
            : String(args.groupBy)
          : undefined;

        if (args.entity || (existing.querySpec && (args.dateRange || args.statut !== undefined || normalizedGroupBy))) {
          const nextEntity = (args.entity as LiveQueryEntity) || existing.querySpec?.entity || detectEntity(trimmed);
          const isMoneyEntity = nextEntity === 'factures' || nextEntity === 'comptabilite';
          patch.querySpec = {
            entity: nextEntity,
            metrics: existing.querySpec?.metrics || [{ field: 'montant', agg: isMoneyEntity ? 'SUM' : 'COUNT', alias: 'total' }],
            groupBy: normalizedGroupBy ? [normalizedGroupBy] : existing.querySpec?.groupBy || ['service'],
            filters: {
              ...(existing.querySpec?.filters || {}),
              ...(args.dateRange ? { dateRange: args.dateRange } : {}),
              ...(args.statut !== undefined ? { statut: args.statut || undefined } : {}),
            },
            orderBy: existing.querySpec?.orderBy || { field: 'total', dir: 'DESC' },
            limit: existing.querySpec?.limit || 10,
          };
          if (args.entity && args.entity !== existing.querySpec?.entity) {
            patch.fallbackChartRows = undefined;
            patch.valueSuffix = isMoneyEntity ? ' F' : '';
          }

          // Refresh or clear fallbackChartRows when changing groupBy so stale series never overrides the new grouping
          if (normalizedGroupBy) {
            if (
              existing.querySpec.entity === 'hospitalisations' &&
              normalizedGroupBy === 'standing' &&
              latestSnapshotRef?.clinical?.bedsByStandard?.length
            ) {
              patch.fallbackChartRows = latestSnapshotRef.clinical.bedsByStandard.map((s) => ({
                name: s.standard,
                value: s.total,
              }));
              if (patch.showDataLabels === undefined) patch.showDataLabels = true;
            } else if (
              existing.querySpec.entity === 'hospitalisations' &&
              normalizedGroupBy === 'standing_statut' &&
              latestSnapshotRef?.clinical?.bedsByStandard?.length
            ) {
              patch.fallbackChartRows = latestSnapshotRef.clinical.bedsByStandard.flatMap((s) => {
                const rows: { name: string; value: number }[] = [];
                if (s.occupied > 0) rows.push({ name: `${s.standard} (Occupé)`, value: s.occupied });
                if (s.free > 0) rows.push({ name: `${s.standard} (Libre)`, value: s.free });
                return rows;
              });
              if (patch.showDataLabels === undefined) patch.showDataLabels = true;
            } else {
              patch.fallbackChartRows = undefined;
            }
          }
        }

        actions.updateWidget(existing.id, patch);
        if (nextFilters !== undefined) {
          toolBadges.push(
            nextFilters.length === 0
              ? `Filtres retirés : ${existing.title}`
              : `Filtres activés : ${existing.title}`
          );
        } else if (patch.showDataLabels) {
          toolBadges.push(`Étiquettes activées : ${existing.title}`);
        } else {
          toolBadges.push(`Diagramme mis à jour : ${existing.title}`);
        }
        return { confirmation: `Widget **« ${existing.title} »** mis à jour.` };
      }
      return {};
    }
    if (name === 'move_resize_widget') {
      const existing =
        findActiveWidgetByReference(args.widgetId, widgets, trimmed) ||
        resolvedTargetWidget;
      if (existing) {
        actions.moveResizeWidget(
          existing.id,
          args.colSpan ? sanitizeColSpan(args.colSpan, existing.colSpan) : undefined,
          args.position
        );
        toolBadges.push(`Disposition ajustée : ${existing.title}`);
        return { confirmation: `Position/largeur de **« ${existing.title} »** ajustée.` };
      }
      return {};
    }
    if (name === 'delete_widget') {
      const existing =
        findActiveWidgetByReference(args.widgetId, widgets, trimmed) ||
        resolvedTargetWidget;
      if (existing) {
        actions.deleteWidget(existing.id);
        toolBadges.push(`Supprimé : ${existing.title}`);
        return { confirmation: `Widget **« ${existing.title} »** supprimé du canevas.` };
      }
      return {};
    }
    if (name === 'generate_document') {
      const format = (args.format as StudioExportFormat) || 'pdf';
      const entity = (args.entity as LiveQueryEntity) || detectEntity(trimmed);
      const dateRange =
        (args.dateRange as LiveQueryDateRange) ||
        (['pharmacie_stock', 'hospitalisations', 'personnel', 'patients', 'services', 'partenaires', 'dettes'].includes(entity) ? 'ALL' : detectDateRange(trimmed));
      const docResult = await buildLiveDocumentAttachment({
        format,
        title: args.title || `Rapport ${entity}`,
        entity,
        dateRange,
        tenantId,
        hospitalName,
        collectionsData,
        userPrompt: trimmed,
        aiNarrative,
        snapshot: latestSnapshotRef || undefined,
        includeSummary: typeof args.includeSummary === 'boolean' ? args.includeSummary : undefined,
        includeKpis: typeof args.includeKpis === 'boolean' ? args.includeKpis : undefined,
      });
      toolBadges.push(`Document généré (.${format})`);
      return {
        doc: docResult,
        confirmation: `Votre fichier **${docResult.filename}** a été généré avec les données temps réel.`,
      };
    }
    if (name === 'query_live_analytics') {
      const entity = (args.entity as LiveQueryEntity) || detectEntity(trimmed);
      const spec: LiveQuerySpec = {
        entity,
        metrics: [{ field: 'montant', agg: entity === 'factures' || entity === 'comptabilite' ? 'SUM' : 'COUNT', alias: 'total' }],
        groupBy: [args.groupBy || 'service'],
        filters: {
          dateRange: ['hospitalisations', 'pharmacie_stock', 'personnel', 'patients', 'services', 'partenaires', 'dettes'].includes(entity) ? 'ALL' : args.dateRange || 'LAST_30_DAYS',
          ...(args.statut ? { statut: args.statut } : {}),
        },
        orderBy: { field: 'total', dir: 'DESC' },
        limit: 6,
      };
      const qRes = executeLiveQuerySpec(spec, collectionsData);
      const isMoney = entity === 'factures' || entity === 'comptabilite';
      const topLines = qRes.chartRows
        .slice(0, 5)
        .map((r) => `- **${r.name}** : ${isMoney ? fmtFCFA(r.value) : r.value}`)
        .join('\n');
      toolBadges.push(`Données temps réel vérifiées`);
      return {
        confirmation: `Voici les chiffres temps réel (**${entity}** — ${qRes.totalCount} enregistrements) :\n- **Total :** ${
          isMoney ? fmtFCFA(qRes.primaryValue) : qRes.primaryValue
        }\n${topLines || '- Aucune donnée sur cette période.'}`,
      };
    }
    if (name === 'send_whatsapp_message' || name === 'send_whatsapp' || name === 'whatsapp_send_message') {
      const snap = latestSnapshotRef || (await fetchLiveHospitalBiSnapshot(tenantId, hospitalName));
      latestSnapshotRef = snap;
      const { resolved, missingPhone, unmatched } = resolveWhatsAppRecipients(args, snap.hr.staffList, trimmed);
      const rawMessage = String(args.message || args.text || args.body || '').trim();
      const messageBody =
        rawMessage ||
        `🏥 *${hospitalName} — Message Direction*\n\n${trimmed}`;

      if (resolved.length === 0) {
        const lines: string[] = [];
        if (missingPhone.length > 0) {
          lines.push(
            `⚠️ **Numéro WhatsApp manquant** pour :\n${missingPhone
              .map((m) => `- **${m.name}** (${m.role}) — aucun numéro enregistré dans *Paramètres → Utilisateurs*`)
              .join('\n')}`
          );
          lines.push(
            `Indiquez simplement le numéro WhatsApp (ex: \`+237 6XX XX XX XX\`) dans votre prochain message et j'enverrai immédiatement ce message !`
          );
        } else if (unmatched.length > 0) {
          lines.push(
            `⚠️ Je n'ai trouvé aucun destinataire correspondant à **${unmatched.join(', ')}** dans le personnel de **${hospitalName}**.`
          );
          lines.push(
            `Précisez un numéro WhatsApp complet (ex: \`+237 6XX XX XX XX\`) ou un nom/rôle présent dans le répertoire du personnel.`
          );
        } else {
          lines.push(
            `⚠️ Veuillez préciser le **destinataire WhatsApp** (nom ou rôle d'un membre du personnel, ou un numéro ex: \`+237 6XX XX XX XX\`).`
          );
        }
        return { forceReply: lines.join('\n\n') };
      }

      const results = await Promise.all(resolved.map((r) => dispatchWhatsAppText(r, messageBody, tenantId)));
      whatsappDeliveries.push(...results);

      const okList = results.filter((r) => r.success);
      const failList = results.filter((r) => !r.success);

      okList.forEach((d) => toolBadges.push(`WhatsApp envoyé → ${d.recipientName}`));
      failList.forEach((d) => toolBadges.push(`Échec WhatsApp → ${d.recipientName}`));

      const summaryParts: string[] = [];
      if (okList.length > 0) {
        summaryParts.push(
          `Message WhatsApp transmis à **${okList.map((d) => `${d.recipientName} (${d.phone})`).join(', ')}**.`
        );
      }
      if (failList.length > 0) {
        summaryParts.push(
          `⚠️ **Échec d'envoi WhatsApp** :\n${failList
            .map((d) => `- **${d.recipientName}** (${d.phone}) : ${d.error || 'Erreur Meta Cloud API'}`)
            .join('\n')}`
        );
      }
      if (missingPhone.length > 0) {
        summaryParts.push(
          `ℹ️ **Non envoyé (numéro manquant)** : ${missingPhone
            .map((m) => `**${m.name}** (${m.role})`)
            .join(', ')}. Donnez-moi leur numéro pour compléter l'envoi.`
        );
      }

      return {
        confirmation: summaryParts.join('\n\n'),
        forceReply: failList.length > 0 || missingPhone.length > 0 ? summaryParts.join('\n\n') : undefined,
      };
    }
    if (name === 'send_whatsapp_document' || name === 'send_whatsapp_report' || name === 'whatsapp_send_document') {
      const snap = latestSnapshotRef || (await fetchLiveHospitalBiSnapshot(tenantId, hospitalName));
      latestSnapshotRef = snap;

      const matchedHistoryDoc: StudioDocumentAttachment | null = (() => {
        const quotedTitle = trimmed.match(/["«“]([^"»”]+)["»”]/);
        if (quotedTitle?.[1]) {
          const needle = quotedTitle[1].toLowerCase().trim();
          for (let i = history.length - 1; i >= 0; i--) {
            const d = history[i]?.document;
            if (d && (d.title.toLowerCase() === needle || d.filename.toLowerCase() === needle)) {
              return d;
            }
          }
        }
        return lastGeneratedDoc;
      })();

      const wantsReuseExisting =
        Boolean(args.useLastDocument) ||
        (Boolean(matchedHistoryDoc) &&
          !args.entity &&
          /(envoie[- ]?le|envoie[- ]?la|ce rapport|ce document|ce fichier|ce pdf|cet excel|le document\s*["«“]|send it|send this|that report|this document)/i.test(
            trimmed
          ));

      let docResult: StudioDocumentAttachment;
      if (wantsReuseExisting && matchedHistoryDoc) {
        docResult = matchedHistoryDoc;
      } else {
        const format = (args.format as StudioExportFormat) ||
          (/(excel|xlsx|xls)/i.test(trimmed)
            ? 'xlsx'
            : /(word|docx|doc\b)/i.test(trimmed)
            ? 'docx'
            : /(csv)/i.test(trimmed)
            ? 'csv'
            : 'pdf');
        const entity = (args.entity as LiveQueryEntity) || detectEntity(trimmed);
        const dateRange =
          (args.dateRange as LiveQueryDateRange) ||
          (['pharmacie_stock', 'hospitalisations', 'personnel', 'patients', 'services', 'partenaires', 'dettes'].includes(entity) ? 'ALL' : detectDateRange(trimmed));
        docResult = await buildLiveDocumentAttachment({
          format,
          title: args.title || `Rapport ${entity.replace('_', ' ')}`,
          entity,
          dateRange,
          tenantId,
          hospitalName,
          collectionsData,
          userPrompt: trimmed,
          aiNarrative,
          snapshot: snap,
        });
        toolBadges.push(`Document généré (.${format})`);
      }

      const { resolved, missingPhone, unmatched } = resolveWhatsAppRecipients(args, snap.hr.staffList, trimmed);

      if (resolved.length === 0) {
        const lines: string[] = [
          `Votre document **${docResult.filename}** est prêt (téléchargeable ci-dessous), mais je n'ai pas encore de numéro WhatsApp valide pour l'envoyer.`,
        ];
        if (missingPhone.length > 0) {
          lines.push(
            `⚠️ **Numéro WhatsApp non renseigné** pour :\n${missingPhone
              .map((m) => `- **${m.name}** (${m.role})`)
              .join('\n')}`
          );
        } else if (unmatched.length > 0) {
          lines.push(`⚠️ Destinataire introuvable dans le personnel : **${unmatched.join(', ')}**.`);
        }
        lines.push(
          `Répondez simplement avec le numéro WhatsApp du destinataire (ex: \`+237 6XX XX XX XX\`) et je lui enverrai immédiatement **${docResult.filename}** !`
        );
        return { doc: docResult, forceReply: lines.join('\n\n') };
      }

      const caption = String(args.caption || args.message || '').trim() || undefined;
      const results = await Promise.all(resolved.map((r) => dispatchWhatsAppDocument(r, docResult, caption, tenantId)));
      whatsappDeliveries.push(...results);

      const okList = results.filter((r) => r.success);
      const failList = results.filter((r) => !r.success);

      okList.forEach((d) => toolBadges.push(`WhatsApp (${docResult.format.toUpperCase()}) → ${d.recipientName}`));
      failList.forEach((d) => toolBadges.push(`Échec WhatsApp → ${d.recipientName}`));

      const summaryParts: string[] = [];
      if (okList.length > 0) {
        summaryParts.push(
          `Document **${docResult.filename}** envoyé sur WhatsApp à **${okList
            .map((d) => `${d.recipientName} (${d.phone})`)
            .join(', ')}**.`
        );
      }
      if (failList.length > 0) {
        summaryParts.push(
          `⚠️ **Échec d'envoi du document sur WhatsApp** :\n${failList
            .map((d) => `- **${d.recipientName}** (${d.phone}) : ${d.error || 'Erreur Meta Cloud API'}`)
            .join('\n')}`
        );
      }
      if (missingPhone.length > 0) {
        summaryParts.push(
          `ℹ️ **Non envoyé (numéro WhatsApp manquant)** : ${missingPhone
            .map((m) => `**${m.name}** (${m.role})`)
            .join(', ')}. Fournissez leur numéro pour leur transmettre le fichier.`
        );
      }

      return {
        doc: docResult,
        confirmation: summaryParts.join('\n\n'),
        forceReply: failList.length > 0 || missingPhone.length > 0 ? summaryParts.join('\n\n') : undefined,
      };
    }
    return {};
  };

  // 0. PRIMARY ENGINE: Cloud Run AI Backend (/api/ai/bi-analyst) with FULL multi-turn memory & live widget schema
  try {
    const liveSnap = await fetchLiveHospitalBiSnapshot(tenantId, hospitalName);
    latestSnapshotRef = liveSnap;
    const canvasSummary = widgets.map((w) => inspectWidgetLiveSchema(w, collectionsData));
    const targetSchema = resolvedTargetWidget ? inspectWidgetLiveSchema(resolvedTargetWidget, collectionsData) : null;

    const studioSystemInstruction = `Tu es l'Assistant Studio IA de SmartHosto SIH pour "${hospitalName}".
Converse de manière fluide, naturelle, flexible et chaleureuse dans la MÊME LANGUE que l'utilisateur (français ou anglais), comme un vrai copilote analytique humain — sans ton robotique ni formules rigides.
PRÉCISION DES TYPES DE WIDGETS (TRÈS IMPORTANT) :
- Si l'utilisateur dit "ajoute une carte" / "add a card" ou "convertis en carte" / "convert it to card" (sans demander de graphique ni de tableau), utilise \`kpi_single\` (ou \`summary_board\` s'il demande une carte de synthèse/classement) — JAMAIS \`chart\` !
- S'il demande un graphique/courbe/donut/barres -> \`chart\`.
- S'il demande un tableau/liste -> \`table\`.
- S'il demande une note/texte -> \`text_board\`.
- S'il demande une carte combinant plusieurs éléments (ex: tableau + graphique, ou calendrier + filtres + tableau) -> \`composite_board\`.
- Si un widget flottant ou ciblé existe dans \`Widget ciblé (@Widget)\` et que l'utilisateur dit "convertis-le en carte" / "convert it to card" / "change la couleur", appelle OBLIGATOIREMENT \`update_widget\` avec son \`widgetId\` exact et le nouveau \`type\` / \`styleConfig\` !

CONTEXTE RÉEL DU CANEVAS STUDIO (avec les VRAIES colonnes et valeurs live de chaque tableau/widget) :
- Widgets actuels : ${JSON.stringify(canvasSummary)}
- Widget ciblé actuellement (@Widget) : ${targetSchema ? JSON.stringify(targetSchema) : 'AUCUN'}
- Dernier document généré dans cette discussion : ${lastGeneratedDoc ? JSON.stringify({ title: lastGeneratedDoc.title, filename: lastGeneratedDoc.filename, format: lastGeneratedDoc.format }) : 'AUCUN'}
- Accès Base de Données Temps Réel (scopé au rôle connecté : ${liveSnap.accessScope.userRole}) :
  Tu as un accès complet en LECTURE aux données temps réel fournies dans le snapshot de l'établissement (${liveSnap.hr.totalStaff} membres du personnel dans \`hr.staffList\` avec leurs noms, rôles, professions, services et contacts autorisés ; ${liveSnap.directory.totalRegisteredPatients} patients enregistrés + \`directory.recentPatients\` ; \`directory.activeServices\` ; \`directory.bedsDirectory\` ; \`directory.pendingInvoicesList\` ; \`directory.activeEmergenciesList\` ; finance, clinique, laboratoire et pharmacie).
  Lorsque l'utilisateur demande la liste du personnel (noms, rôles, services), la liste des lits, des services, des factures en attente ou des patients récents, réponds directement avec les VRAIES données du snapshot sous forme d'un tableau Markdown propre ! Respecte toujours \`accessScope\` (ne révèle jamais de données financières si \`canViewFinance === false\` et n'invente jamais un nom absent du snapshot).

RÈGLES FONDAMENTALES (À RESPECTER STRICTEMENT) :
1. MÉMOIRE CONVERSATIONNELLE FLUIDE : Tu lis TOUT l'historique récent de la conversation. Si l'utilisateur répond par une confirmation courte ("yes", "oui", "ok", "okay", "d'accord", "go ahead", "vas-y", "fais-le", "sure", "do it", "confirme") ou un suivi court ("ajoute aussi le statut", "passe-le en donut", "enlève-le"), relie IMMÉDIATEMENT sa réponse à ce que tu viens de proposer ou au widget discuté au tour précédent, et EXÉCUTE l'action directement avec \`\`\`studio_tool\`\`\` sans jamais redemander confirmation !
2. INTELLIGENCE D'INTENTION & TOLÉRANCE ORTHOGRAPHIQUE : Comprends toujours l'intention même avec des fautes de frappe, des abréviations ou du franglais (ex: "cetegroy", "categ", "categorie" = colonne Catégorie / clé "service" ; "statu", "etat" = clé "statut" ; "donnut" = "donut"). Ne bloque JAMAIS et ne fais JAMAIS de remarque sur l'orthographe.
3. VÉRITÉ DES COLONNES DU TABLEAU : Regarde TOUJOURS \`columns\` et \`filterableFields\` du widget ciblé ci-dessus ! Par exemple, pour \`pharmacie_stock\`, la colonne Catégorie existe bel et bien sous la clé \`"service"\` (label \`"Catégorie"\`) et l'état sous \`"statut"\` (label \`"État"\`). Ne prétends JAMAIS qu'un champ n'existe pas s'il figure dans \`columns\` ou \`filterableFields\` !
4. INTERACTION DIRECTE AVEC TOUS LES WIDGETS ACTIFS (SANS BESOIN DE @Widget) :
   - Tu peux directement **supprimer**, **modifier**, **redimensionner**, **déplacer**, **ajouter des filtres** ou **activer des étiquettes / labels** sur **N'IMPORTE QUEL widget actif** listé dans \`Widgets actuels\` ci-dessus, même si \`Widget ciblé (@Widget)\` est \`AUCUN\` !
   - Exemples concrets :
     * *"delete the labo kpi"* / *"supprime le kpi labo"* -> identifie le widget KPI labo dans \`Widgets actuels\` (ex: \`w-kpi-labo\`) et appelle \`delete_widget\` avec son \`widgetId\` exact.
     * *"add some labels to the donut hospital chart to show room standards"* / *"ajoute les labels de standing des chambres sur le donut hospitalisation"* -> identifie le widget graphique hospitalisation/lits dans \`Widgets actuels\` et appelle \`update_widget\` avec \`"groupBy": "standing"\` (ou \`"standing_statut"\` pour standard + occupé/libre), \`"showDataLabels": true\`, et un titre/sous-titre clair !
   - Si l'utilisateur demande plusieurs actions dans un même message (ex: supprimer un KPI ET modifier un graphique), retourne un **tableau JSON** \`[ { "tool": "...", "args": {...} }, { "tool": "...", "args": {...} } ]\` dans le bloc \`\`\`studio_tool\`\`\`.
   - AGIS IMMÉDIATEMENT sans hésiter ni demander "Souhaitez-vous que je procède ?".
5. FORMAT DE RÉPONSE & DOCUMENTS TÉLÉCHARGEABLES (PERTINENCE & CONCISION) :
   - RESTE STRICTEMENT CIBLÉ SUR LA DEMANDE : Sois clair et légèrement explicatif, mais JAMAIS verbeux et n'ajoute JAMAIS d'informations non demandées d'autres modules (ex: ne mets JAMAIS de KPIs Caisse, Recettes ou Lits dans un document sur le Personnel, les Patients ou les Stocks !).
   - PRÉSENTATION DANS LA DISCUSSION : L'interface convertit automatiquement tes titres (\`##\`, \`###\`) et tableaux Markdown (\`| Colonne 1 | Colonne 2 |\`) en blocs visuels propres. Adapte la longueur à la question.
   - DOCUMENTS TÉLÉCHARGEABLES (\`generate_document\`) :
     * Vérifie TOUJOURS que \`"entity"\` correspond EXACTEMENT au sujet du document (ex: \`"personnel"\` pour un rapport du personnel — JAMAIS \`"factures"\` !).
     * Si la demande est générale/non spécifique (ex: *"create a pdf doc with the staff and tier info"*, *"rapport détaillé du personnel"*), rédige une courte introduction et une brève synthèse ciblée UNIQUEMENT sur ce sujet (jamais de données d'autres modules) et passe \`"includeSummary": true\`.
     * Si l'utilisateur demande explicitement *"uniquement la liste"*, *"sans résumé exécutif"*, *"just the list"*, *"no executive summary"* : reste très bref (une phrase d'introduction courte) et passe \`"includeSummary": false, "includeKpis": false\`.
     * **INTERDICTION ABSOLUE** : N'écris JAMAIS \`[Document généré : ...]\` ou \`[Document régénéré : ...]\` en texte brut ! Pour créer, modifier, simplifier ou **régénérer** un fichier téléchargeable (PDF, Excel, Word, CSV), tu DOIS OBLIGATOIREMENT inclure le bloc \`\`\`studio_tool\`\`\` avec \`"tool": "generate_document"\` — sinon aucun bouton Télécharger n'apparaîtra pour l'utilisateur !
   - Pour une simple salutation ou question analytique sans modification du canevas ni export, réponds naturellement avec les vrais chiffres SANS bloc JSON.
   - Pour toute action sur le canevas ou export, inclus À LA FIN de ta réponse un bloc JSON strict entouré de \`\`\`studio_tool et \`\`\` :
\`\`\`studio_tool
{
  "tool": "create_widget | update_widget | move_resize_widget | delete_widget | generate_document | send_whatsapp_message | send_whatsapp_document",
  "args": {
    "widgetId": "id exact du widget ciblé si modification/déplacement/suppression",
    "type": "kpi_single | kpi_group | chart | table | text_board | summary_board | composite_board",
    "title": "Titre",
    "subtitle": "Sous-titre optionnel",
    "footerLabel": "Texte/légende explicative affichée en bas du widget",
    "showDataLabels": true,
    "interactiveFilters": ["service", "statut"],
    "compositeBlocks": ["kpis", "calendar", "filters", "text", "chart", "table"],
    "styleConfig": {
      "accentColor": "blue | emerald | amber | rose | indigo | teal | violet",
      "borderColor": "emerald | rose | amber | blue | indigo | teal | violet",
      "cardBgTint": "none | emerald | rose | amber | blue | indigo | teal | violet",
      "statusColors": { "CRITIQUE": "rose", "RUPTURE": "rose", "OK": "emerald", "PAYE": "emerald" },
      "rowHighlights": { "CRITIQUE": "rose" }
    },
    "replaceFilters": false,
    "colSpan": 6,
    "chartVariant": "bar | stacked_bar | line | area | pie | donut | combo",
    "entity": "factures | visites | hospitalisations | soins | labo_examens | pharmacie_stock | urgences | maternite | comptabilite | personnel | patients | consultations | ordonnances | dettes | services | rendez_vous | partenaires",
    "groupBy": "service | statut | standing | standing_statut | agent | role | canal | jour",
    "agg": "COUNT | SUM | AVG",
    "dateRange": "TODAY | LAST_7_DAYS | LAST_30_DAYS | ALL",
    "position": "top | bottom | up | down",
    "format": "pdf | xlsx | docx | csv",
    "recipients": ["+237681051123", "Nom du staff ou rôle (ex: caissier, pharmacien, tous)"],
    "message": "Contenu formaté du message WhatsApp (si send_whatsapp_message)",
    "caption": "Légende courte accompagnant le fichier sur WhatsApp (si send_whatsapp_document)",
    "useLastDocument": false
  }
}
\`\`\`
   - Pour ajouter des filtres interactifs (ex: Catégorie / Service -> \`"service"\`, État / Statut -> \`"statut"\`, Agent -> \`"agent"\`, Date -> \`"jour"\`), utilise \`update_widget\` avec \`"interactiveFilters": ["service"]\` (ou \`[]\` avec \`"replaceFilters": true\` pour retirer tous les filtres).
   - CONTENEUR GLOBAL COMPOSITE (\`composite_board\`) : Quand l'utilisateur demande une carte globale ou un résumé combinant plusieurs blocs (ex: texte, KPIs, calendrier, filtres, tableau et graphique — ou *"summary with table and graph"*), utilise OBLIGATOIREMENT \`"type": "composite_board"\` (JAMAIS \`summary_board\` seul !), \`"colSpan": 12\`, et spécifie \`"compositeBlocks"\` (ex: \`["kpis", "calendar", "filters", "text", "chart", "table"]\`). Quand tu crées un widget, reste concis dans le chat (résume en 3 puces sans recopier un long tableau brut dans le chat, car le tableau interactif live s'affiche directement dans le widget).
   - PERSONNALISATION VISUELLE & SURBRILLANCE COULEUR (\`styleConfig\`) : Quand l'utilisateur demande d'ajouter une couleur de surbrillance pour un statut (ex: *"add a color highlight for critical in green/red"*, *"surligne les ruptures en rouge"*, *"bordure verte"*), utilise \`update_widget\` (ou \`create_widget\`) avec \`"styleConfig"\` (\`statusColors\`, \`rowHighlights\`, \`borderColor\`, \`accentColor\`, \`cardBgTint\`).
   - CONVERSION TOTALE D'UN WIDGET EXISTANT : Via \`update_widget\`, tu peux transformer complètement n'importe quel widget existant en changeant son \`"type"\` (ex: \`table\` → \`chart\` ou \`composite_board\`), son \`"entity"\` (source de données live), son \`"markdownContent"\`, ses \`"compositeBlocks"\` et son \`"styleConfig"\`.
6. COHÉRENCE BASE DE DONNÉES : Pour la répartition des lits (occupés vs libres), utilise OBLIGATOIREMENT "entity": "hospitalisations", "groupBy": "statut", "agg": "COUNT", "dateRange": "ALL". Pour les stocks pharmacie, utilise "dateRange": "ALL".
7. INTERACTION WHATSAPP BUSINESS À LA DEMANDE (\`send_whatsapp_message\` / \`send_whatsapp_document\`) :
   - Tu es directement connecté à l'API **WhatsApp Business** de **${hospitalName}** ! Tu peux envoyer sur demande :
     * Un **message texte WhatsApp** (\`send_whatsapp_message\`) à un ou plusieurs membres du personnel de \`hr.staffList\` (par nom, identifiant, rôle ex: \`"caissier"\`, \`"pharmacien"\`, \`"tous"\`) OU à un numéro de téléphone donné par l'utilisateur (ex: \`"+237681051123"\` ou \`"681051123"\`).
     * Un **document / rapport officiel en pièce jointe WhatsApp** (\`send_whatsapp_document\` en PDF, Excel, Word ou CSV) : tu peux soit générer un nouveau rapport temps réel ET l'envoyer en une seule action (rédige alors l'analyse exécutive structurée avant le bloc \`\`\`studio_tool\`\`\`), soit réutiliser le dernier document déjà généré dans la conversation (\`"useLastDocument": true\`) si l'utilisateur dit *"envoie-le sur WhatsApp à..."* / *"send it to..."* !
   - Vérifie les numéros réels dans \`hr.staffList\` : si le membre ciblé a un numéro \`phone\`, passe son nom ou son numéro dans \`"recipients"\` et déclenche l'outil immédiatement. Si l'utilisateur fournit directement un numéro de téléphone, utilise \`send_whatsapp_message\` ou \`send_whatsapp_document\` immédiatement.
   - Ne prétends JAMAIS avoir envoyé un message ou document WhatsApp sans inclure le bloc \`\`\`studio_tool\`\`\` correspondant !`;

    const currentUserMessage = targetWidget
      ? `[@Widget: ${targetWidget.title} (id=${targetWidget.id})] ${trimmed}`
      : trimmed;

    const backendRes = await fetch(getApiUrl('/api/ai/bi-analyst'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        prompt: currentUserMessage,
        history: formattedHistory,
        customSystemInstruction: studioSystemInstruction,
        snapshot: liveSnap,
        userName: 'Direction Studio IA',
      }),
    });

    if (backendRes.ok) {
      const bData = await backendRes.json();
      if (bData?.success && bData?.text) {
        const rawReply = String(bData.text).replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
        let toolMatch = rawReply.match(/```studio_tool\s*([\s\S]*?)```/i);
        if (!toolMatch) {
          const jsonFence = rawReply.match(/```json\s*([\s\S]*?)```/i);
          if (jsonFence?.[1] && /"(tool|action|name|function)"\s*:/i.test(jsonFence[1])) {
            toolMatch = jsonFence;
          }
        }
        const visibleText = rawReply
          .replace(/```(?:studio_tool|json)[\s\S]*?```/gi, '')
          .replace(/\[Actions\s+déjà\s+appliquées\s*:[^\]]*\]/gi, '')
          .replace(/\[Document\s+(?:ré)?g[eé]n[eé]r[eé][^\]]*\]/gi, '')
          .trim();

        if (toolMatch?.[1]) {
          try {
            const parsed = JSON.parse(toolMatch[1].trim());
            const actionsList = Array.isArray(parsed) ? parsed : [parsed];
            let generatedDoc: StudioDocumentAttachment | undefined;
            const confirmations: string[] = [];
            const forcedReplies: string[] = [];
            for (const act of actionsList) {
              if (!act || typeof act !== 'object') continue;
              const toolName = String(act.tool || act.action || act.name || act.function || '').trim();
              if (!toolName) continue;
              const nestedArgs =
                (act.args && typeof act.args === 'object' ? act.args : null) ||
                (act.updates && typeof act.updates === 'object' ? act.updates : null) ||
                (act.params && typeof act.params === 'object' ? act.params : null) ||
                (act.parameters && typeof act.parameters === 'object' ? act.parameters : null) ||
                (act.patch && typeof act.patch === 'object' ? act.patch : null) ||
                {};
              const { tool: _t, action: _a, name: _n, function: _f, args: _ar, updates: _u, params: _p, parameters: _pm, patch: _pt, ...topFields } = act;
              const mergedArgs = { ...topFields, ...nestedArgs };
              const r = await executeToolCall(toolName, mergedArgs, visibleText);
              if (r.doc) generatedDoc = r.doc;
              if (r.confirmation) confirmations.push(r.confirmation);
              if (r.forceReply) forcedReplies.push(r.forceReply);
            }
            if (toolBadges.length > 0 || generatedDoc || whatsappDeliveries.length > 0 || forcedReplies.length > 0) {
              // If WhatsApp delivery failed or needed a missing phone number, NEVER show an optimistic hallucinated "sent" message
              const finalReply =
                forcedReplies.length > 0
                  ? forcedReplies.join('\n\n')
                  : visibleText || confirmations.join('\n\n') || 'Action exécutée avec succès.';
              return {
                reply: finalReply,
                toolBadges,
                document: generatedDoc,
                ...(whatsappDeliveries.length > 0 ? { whatsappDeliveries } : {}),
              };
            }
          } catch (parseErr) {
            console.warn('Studio tool JSON parse warning:', parseErr);
          }
        }

        // Fail-safe Document Auto-Recovery: if the LLM hallucinated "[Document généré...]" OR the user asked to
        // generate/revise/regenerate a downloadable file without a studio_tool block, execute generate_document for real!
        const llmHallucinatedDoc = /\[Document\s+(?:ré)?g[eé]n[eé]r[eé]/i.test(rawReply);
        const userAskedForDocRegenOrCreate =
          (/(pdf|docx|word|xlsx|excel|csv)/i.test(trimmed) &&
            /(cr[eé]e|create|g[eé]n[eè]re|generate|export|rapport|report|doc|fichier|file|liste|list|t[eé]l[eé]charg|download)/i.test(trimmed)) ||
          (/(r[eé]g[eé]n[eè]r|regen|recreate|recr[eé]e|can'?t download|peux pas t[eé]l[eé]charg|impossible de t[eé]l[eé]charg|the doc should|le doc doit|document doit|sans r[eé]sum[eé]|no executive|only the|juste la liste|uniquement la liste)/i.test(trimmed) &&
            Boolean(lastGeneratedDoc));

        if (!toolMatch && (llmHallucinatedDoc || userAskedForDocRegenOrCreate)) {
          const inferredFormat: StudioExportFormat =
            /xlsx|excel/i.test(trimmed)
              ? 'xlsx'
              : /docx|word/i.test(trimmed)
              ? 'docx'
              : /csv/i.test(trimmed)
              ? 'csv'
              : /pdf/i.test(trimmed)
              ? 'pdf'
              : lastGeneratedDoc?.format || 'pdf';
          const inferredEntity: LiveQueryEntity =
            /(personnel|staff|employ|m[eé]decin|infirmier|utilisateur|user)/i.test(
              `${trimmed} ${lastGeneratedDoc?.title || ''}`
            )
              ? 'personnel'
              : detectEntity(`${trimmed} ${lastGeneratedDoc?.title || ''}`);
          const wantsMinimal =
            /(juste|uniquement|only|no\s+executive|no\s+summary|sans\s+synth[eè]se|sans\s+r[eé]sum[eé]|pas\s+de\s+r[eé]sum[eé]|simple\s+liste|list\s+only|sans\s+kpi|without\s+summary|just\s+the\s+|noexcutive)/i.test(
              `${trimmed} ${history.slice(-3).map((h) => h.content).join(' ')}`
            );
          const recovered = await executeToolCall(
            'generate_document',
            {
              format: inferredFormat,
              title: lastGeneratedDoc?.title || `Document ${inferredEntity}`,
              entity: inferredEntity,
              includeSummary: wantsMinimal ? false : undefined,
              includeKpis: wantsMinimal ? false : undefined,
            },
            wantsMinimal ? '' : visibleText
          );
          if (recovered.doc) {
            return {
              reply: visibleText || recovered.confirmation || `Votre fichier **${recovered.doc.filename}** est prêt au téléchargement.`,
              toolBadges,
              document: recovered.doc,
            };
          }
        }

        // Anti-hallucination guard: if the user asked for a canvas mutation or WhatsApp dispatch (or the LLM falsely claimed it performed one)
        // WITHOUT emitting a real studio_tool block, do NOT return the hollow reply — fall through to execute the real action!
        const userAskedForMutation =
          /(ajoute|crée|cree|add|create|insert|build|make|mets|place|supprime|delete|remove|modifie|change|update|filtre|filter|convert|transform|highlight|surlign|color|couleur)/i.test(trimmed) &&
          /(widget|carte|card|kpi|graph|diagramme|chart|tableau|table|résumé|resume|summary|board|bloc|courbe|barre|donut|camembert|filtre|filter|label|highlight|surlign|color|couleur|critiq|critical|green|vert|red|rouge|bordure|border|calendar|calendrier)/i.test(trimmed);
        const userAskedForWhatsAppSend =
          /(whatsapp|whtsapp|whtaspp|whats app)/i.test(trimmed) &&
          /(envoie|envoi|envoyer|transmet|partage|diffuse|notif|alerte|send|deliver|share|forward|message|rapport|report|doc|pdf|excel|xlsx|word|docx|csv)/i.test(trimmed);
        const llmHallucinatedAction =
          /(j'ai ajouté|j'ai créé|j'ai mis à jour|j'ai modifié|j'ai supprimé|j'ai envoyé.*whatsapp|envoyé sur whatsapp|actions déjà appliquées|i've added|i have added|i created|i have sent.*whatsapp|sent via whatsapp|has been added|added a summary|added a card|carte récapitulative.*ajout)/i.test(rawReply);

        if (visibleText && !userAskedForMutation && !userAskedForWhatsAppSend && !llmHallucinatedAction) {
          return {
            reply: visibleText,
            toolBadges: [],
          };
        }
      }
    }
  } catch (cloudErr) {
    console.warn('Cloud Run Studio endpoint fallback:', cloudErr);
  }

  // 0b. Direct NVIDIA NIM fallback if local NVIDIA key is set
  const resolvedNvidiaKey = (nvidiaApiKey || process.env.NVIDIA_API_KEY || '').trim();
  if (resolvedNvidiaKey && resolvedNvidiaKey !== 'undefined' && resolvedNvidiaKey.length >= 10) {
    const models = [
      nvidiaModel || process.env.NVIDIA_MODEL || 'nvidia/nemotron-3.5-super-vl-120b-a12b',
      'nvidia/nemotron-3.5-super-vl-120b-a12b',
      'nvidia/nemotron-3.5-lightning-30b-a3b',
      'nvidia/nemotron-3.5-bolt-e4b',
    ].filter((v, i, a) => v && a.indexOf(v) === i);

    const openAiTools = GEMINI_TOOLS[0].functionDeclarations.map((fn: any) => ({
      type: 'function',
      function: {
        name: fn.name,
        description: fn.description,
        parameters: {
          type: 'object',
          properties: Object.fromEntries(
            Object.entries(fn.parameters.properties).map(([k, v]: [string, any]) => [
              k,
              { ...v, type: String(v.type || 'string').toLowerCase() },
            ])
          ),
          required: fn.parameters.required || [],
        },
      },
    }));

    const nimSystem = `You are the SmartHosto Studio AI Assistant for "${hospitalName}". Reply in the same language as the user (French or English).
Rules:
- Maintain full multi-turn conversational memory: if the user replies "yes", "oui", "ok", "go ahead", "fais-le", immediately execute the action you proposed in the previous turn.
- Understand typos and intent naturally (e.g., "cetegroy" / "categorie" -> interactiveFilters: ["service"], "status"/"etat" -> ["statut"]).
- For greetings ("hey", "bonjour", "thanks") or casual chat, reply naturally and concisely WITHOUT calling any tool.
- If a widget is targeted (${resolvedTargetWidget ? `id="${resolvedTargetWidget.id}", title="${resolvedTargetWidget.title}"` : 'none'}), use update_widget / move_resize_widget / delete_widget on that exact widgetId.
- Current canvas widgets with live columns: ${JSON.stringify(widgets.map((w) => inspectWidgetLiveSchema(w, collectionsData)))}.`;

    for (const model of models) {
      try {
        const resp = await fetch('https://integrate.api.nvidia.com/v1/chat/completions', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${resolvedNvidiaKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            model,
            messages: [
              { role: 'system', content: nimSystem },
              ...formattedHistory,
              { role: 'user', content: resolvedTargetWidget ? `[@Widget: ${resolvedTargetWidget.title} (id=${resolvedTargetWidget.id})] ${trimmed}` : trimmed },
            ],
            tools: openAiTools,
            tool_choice: 'auto',
            temperature: 0.25,
            max_tokens: 1536,
            chat_template_kwargs: { enable_thinking: false },
          }),
        });

        if (resp.ok) {
          const data = await resp.json();
          const msg = data?.choices?.[0]?.message;
          const calls = msg?.tool_calls || [];
          const cleanText = String(msg?.content || '').replace(/<think>[\s\S]*?<\/think>/gi, '').trim();

          if (calls.length === 0 && cleanText) {
            return { reply: cleanText, toolBadges: [] };
          }

          if (calls.length > 0) {
            let generatedDoc: StudioDocumentAttachment | undefined;
            const confirmations: string[] = [];
            const forcedReplies: string[] = [];
            for (const c of calls) {
              const fnName = c?.function?.name;
              let parsedArgs: Record<string, any> = {};
              try {
                parsedArgs = typeof c?.function?.arguments === 'string' ? JSON.parse(c.function.arguments) : (c?.function?.arguments || {});
              } catch {}
              const r = await executeToolCall(fnName, parsedArgs, cleanText);
              if (r.doc) generatedDoc = r.doc;
              if (r.confirmation) confirmations.push(r.confirmation);
              if (r.forceReply) forcedReplies.push(r.forceReply);
            }
            return {
              reply:
                forcedReplies.length > 0
                  ? forcedReplies.join('\n\n')
                  : cleanText || confirmations.join('\n\n') || 'Action exécutée avec succès.',
              toolBadges,
              document: generatedDoc,
              ...(whatsappDeliveries.length > 0 ? { whatsappDeliveries } : {}),
            };
          }
        }
      } catch (err) {
        console.warn(`[Studio NVIDIA] ${model} failed:`, err);
      }
    }
  }

  // 1. Secondary Engine: Gemini 2.5 Flash Function Calling if API key is available
  const resolvedKey = (apiKey || process.env.GEMINI_API_KEY || process.env.API_KEY || '').trim();
  if (resolvedKey && resolvedKey !== 'undefined' && resolvedKey.length >= 10) {
    try {
      const systemPrompt = `Tu es l'Assistant Studio IA de SmartHosto SIH pour "${hospitalName}".
Tu as accès à des outils pour interroger les données temps réel, générer des documents téléchargeables (PDF/XLSX/DOCX/CSV), et créer/modifier/déplacer/supprimer des widgets sur le canevas 12 colonnes (y compris l'ajout de filtres interactifs interactiveFilters).
Règles :
- Garde la mémoire de la conversation : si l'utilisateur confirme ("oui", "yes", "ok", "vas-y"), exécute immédiatement la proposition précédente.
- Comprends l'intention même avec des fautes d'orthographe (ex: "cetegroy" -> Catégorie ["service"]).
- Si l'utilisateur te salue ("Bonjour", "Merci", etc.) ou pose une question générale, réponds naturellement SANS appeler d'outil de création de widget.
- Si un widget est ciblé (@Widget), applique les modifications demandées directement sur cet ID (${resolvedTargetWidget ? `${resolvedTargetWidget.id} — "${resolvedTargetWidget.title}"` : 'aucun'}).
- Widgets actuellement sur le canevas : ${JSON.stringify(widgets.map((w) => inspectWidgetLiveSchema(w, collectionsData)))}.`;

      const geminiContents = [
        ...formattedHistory.map((m) => ({
          role: m.role === 'assistant' ? 'model' : 'user',
          parts: [{ text: m.content }],
        })),
        {
          role: 'user',
          parts: [
            {
              text: resolvedTargetWidget
                ? `[@Widget: ${resolvedTargetWidget.title} (id=${resolvedTargetWidget.id})] ${trimmed}`
                : trimmed,
            },
          ],
        },
      ];

      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(resolvedKey)}`;
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          system_instruction: { parts: [{ text: systemPrompt }] },
          contents: geminiContents,
          tools: GEMINI_TOOLS,
          generationConfig: { temperature: 0.25 },
        }),
      });

      if (res.ok) {
        const json = await res.json();
        const parts = json?.candidates?.[0]?.content?.parts || [];
        const fnCalls = parts.filter((p: any) => p.functionCall);
        const textParts = parts.filter((p: any) => p.text).map((p: any) => p.text).join('\n').trim();

        if (fnCalls.length === 0 && textParts) {
          return { reply: textParts, toolBadges };
        }

        let generatedDoc: StudioDocumentAttachment | undefined;
        const confirmations: string[] = [];
        const forcedReplies: string[] = [];

        for (const p of fnCalls) {
          const { name, args = {} } = p.functionCall;
          const r = await executeToolCall(name, args, textParts);
          if (r.doc) generatedDoc = r.doc;
          if (r.confirmation) confirmations.push(r.confirmation);
          if (r.forceReply) forcedReplies.push(r.forceReply);
        }

        return {
          reply:
            forcedReplies.length > 0
              ? forcedReplies.join('\n\n')
              : textParts || confirmations.join('\n\n') || 'Opération effectuée sur votre Studio IA.',
          toolBadges,
          document: generatedDoc,
          ...(whatsappDeliveries.length > 0 ? { whatsappDeliveries } : {}),
        };
      }
    } catch (e) {
      console.warn('Studio Gemini Function Calling fallback:', e);
    }
  }

  // 2. Deterministic Bilingual (FR/EN) Multi-Intent Local Orchestrator (with conversational follow-up awareness)
  const isEnglish = /\b(hey|hi|hello|yes|yeah|sure|go ahead|add|change|update|remove|delete|filter|filters|show|what|which|how many|label|bottom|chart|table|report|please|thanks)\b/i.test(q);
  const lastAssistantMsg = [...history].reverse().find((m) => m.role === 'assistant');
  const isShortConfirmation = /^(yes|yeah|yep|yup|sure|ok|okay|oui|ouais|d'accord|daccord|vas-y|vasy|go ahead|do it|fais-le|fais le|confirme|je confirme|procède|procede|parfait|go|alright)\b/i.test(q) && q.length < 40;

  // 2a-0. Follow-up confirmation ("yes", "oui", "ok", "go ahead") referencing previous assistant proposal
  if (isShortConfirmation && lastAssistantMsg) {
    const prevText = lastAssistantMsg.content.toLowerCase();
    if (resolvedTargetWidget && /(filtre|filter|catégor|categor|ceteg|statut|état|etat)/i.test(prevText)) {
      const inferredFields = extractRequestedFilterFieldsFromText(prevText);
      const finalFields = inferredFields.length > 0 ? inferredFields : ['service'];
      const merged = Array.from(new Set([...(resolvedTargetWidget.interactiveFilters || []), ...finalFields]));
      actions.updateWidget(resolvedTargetWidget.id, { interactiveFilters: merged });
      return {
        reply: isEnglish
          ? `Done! Interactive filters have been enabled on **"${resolvedTargetWidget.title}"**.`
          : `C'est fait ! Les filtres interactifs ont été ajoutés sur **« ${resolvedTargetWidget.title} »**.`,
        toolBadges: [`Filtres activés : ${resolvedTargetWidget.title}`],
      };
    }
    if (/(pdf|excel|xlsx|word|docx|csv|rapport)/i.test(prevText)) {
      const fmt: StudioExportFormat = prevText.includes('excel') || prevText.includes('xlsx') ? 'xlsx' : 'pdf';
      const ent = resolvedTargetWidget?.querySpec?.entity || detectEntity(prevText);
      const docAtt = await buildLiveDocumentAttachment({
        format: fmt,
        title: `Rapport ${ent.replace('_', ' ').toUpperCase()}`,
        entity: ent,
        dateRange: ent === 'pharmacie_stock' || ent === 'hospitalisations' ? 'ALL' : 'LAST_30_DAYS',
        tenantId,
        hospitalName,
        collectionsData,
      });
      return {
        reply: isEnglish
          ? `Generated your report **${docAtt.filename}** from live data.`
          : `J'ai généré votre rapport **${docAtt.filename}** à partir des données temps réel.`,
        toolBadges: [`Document généré (.${fmt})`],
        document: docAtt,
      };
    }
  }

  // 2a. Natural greetings & casual conversation (NEVER dump DB overview or create widgets)
  if (/^(hey|hi|hello|yo|bonjour|bonsoir|salut|coucou|merci|thanks|thank you|aide|help|how are you|ca va|ça va)\b/i.test(q) && q.length < 55) {
    return {
      reply: isEnglish
        ? `Hey! I'm your **SmartHosto Studio AI Assistant** connected live to **${hospitalName}**.\n\nYou can:\n- Ask live questions (*"Which service generated the most revenue?"*, *"How many beds are free?"*)\n- Target any widget (🎯) to add interactive filters, edit its label, chart type, size, or position\n- Create new live widgets or export **PDF / Excel / Word / CSV** reports.`
        : `Bonjour ! Je suis votre **Assistant Studio IA** connecté en temps réel à **${hospitalName}**.\n\nJe peux :\n- Répondre à vos questions sur les chiffres en direct (recettes, lits, stocks, labo, soins)\n- Modifier un widget ciblé (🎯) : filtres interactifs, légende, titre, type de graphique, taille ou position\n- Créer des widgets live ou générer un rapport téléchargeable (**PDF, Excel, Word, CSV**).`,
      toolBadges: [],
    };
  }

  // 2a-1. On-Demand WhatsApp Business Dispatch Fallback (Messages & Reports/Documents to Staff or Explicit Numbers)
  const promptPhones = extractRawPhoneNumbers(trimmed);
  const lastAskedForWhatsAppPhone =
    Boolean(lastAssistantMsg) &&
    /(numéro whatsapp|numero whatsapp|whatsapp number|numéro du destinataire)/i.test(lastAssistantMsg!.content);
  const isDirectWhatsAppRequest =
    /(whatsapp|whtsapp|whtaspp|whats app)/i.test(q) ||
    (promptPhones.length > 0 && (/(envoie|envoi|envoyer|send|transmet|partage|message|rapport|report|pdf|excel|word|csv)/i.test(q) || lastAskedForWhatsAppPhone));

  if (isDirectWhatsAppRequest) {
    const wantsDoc =
      /(pdf|excel|xlsx|xls|word|docx|doc\b|csv|rapport|report|document|fichier|bilan|export|inventaire|synthèse|synthese|envoie[- ]?le|send it|ce rapport|this report)/i.test(
        q
      ) ||
      (lastAskedForWhatsAppPhone && Boolean(lastGeneratedDoc));

    if (wantsDoc) {
      const r = await executeToolCall(
        'send_whatsapp_document',
        {
          ...(promptPhones.length > 0 ? { recipients: promptPhones } : {}),
          useLastDocument:
            Boolean(lastGeneratedDoc) &&
            (lastAskedForWhatsAppPhone ||
              /(envoie[- ]?le|envoie[- ]?la|ce rapport|ce document|ce fichier|send it|send this|that report)/i.test(q)),
        },
        undefined
      );
      return {
        reply: r.forceReply || r.confirmation || 'Opération WhatsApp terminée.',
        toolBadges,
        document: r.doc,
        ...(whatsappDeliveries.length > 0 ? { whatsappDeliveries } : {}),
      };
    }

    // Extract custom message body after ":", "disant", "saying", "pour lui dire", or quoted text
    const quotedMsg = trimmed.match(/["«“]([^"»”]+)["»”]/);
    const colonMsg = trimmed.match(/(?::|disant|saying|pour\s+(?:lui|leur)\s+dire(?:\s+que)?|message\s*:?)\s*(.+)$/i);
    const extractedBody = (quotedMsg?.[1] || colonMsg?.[1] || '').trim();
    const fallbackMessage =
      extractedBody ||
      `🏥 *${hospitalName} — Information Direction*\n\n${trimmed.replace(/(?:envoie|envoyer|send).*?(?:whatsapp|whtsapp|whtaspp)/gi, '').trim() || 'Notification transmise depuis SmartHosto.'}`;

    const r = await executeToolCall(
      'send_whatsapp_message',
      {
        ...(promptPhones.length > 0 ? { recipients: promptPhones } : {}),
        message: fallbackMessage,
      },
      undefined
    );
    return {
      reply: r.forceReply || r.confirmation || 'Opération WhatsApp terminée.',
      toolBadges,
      ...(whatsappDeliveries.length > 0 ? { whatsappDeliveries } : {}),
    };
  }

  // 2a-2. Add / remove interactive filters on targeted widget (typo-tolerant: cetegroy, categorie, status, etc.)
  const wantsInteractiveFilter = /(filtr|filter)/i.test(q) && Boolean(resolvedTargetWidget);
  if (wantsInteractiveFilter && resolvedTargetWidget) {
    if (/(supprime|retire|enlève|enleve|remove|clear|efface|sans)/i.test(q)) {
      actions.updateWidget(resolvedTargetWidget.id, { interactiveFilters: [] });
      return {
        reply: isEnglish
          ? `Removed interactive filters from **"${resolvedTargetWidget.title}"**.`
          : `Les filtres interactifs ont été retirés de **« ${resolvedTargetWidget.title} »**.`,
        toolBadges: [`Filtres retirés : ${resolvedTargetWidget.title}`],
      };
    }
    const fields = extractRequestedFilterFieldsFromText(trimmed);
    const toApply = fields.length > 0 ? fields : ['service'];
    const merged = Array.from(new Set([...(resolvedTargetWidget.interactiveFilters || []), ...toApply]));
    const targetName = (resolvedTargetWidget.title || '').trim() || 'Widget';
    actions.updateWidget(resolvedTargetWidget.id, { interactiveFilters: merged });
    return {
      reply: isEnglish
        ? `Interactive filters have been added to **"${targetName}"** — you can now filter rows directly on the card.`
        : `Les filtres interactifs ont été ajoutés sur **« ${targetName} »** — vous pouvez maintenant filtrer directement depuis le tableau.`,
      toolBadges: [`Filtres activés : ${targetName}`],
    };
  }

  // 2b. Delete any active widget by natural reference ("delete the labo kpi", "supprime le kpi labo", etc.)
  if (/(supprime|efface|retire|enlève|enleve|delete|delet\b|remove)/i.test(q) && resolvedTargetWidget) {
    actions.deleteWidget(resolvedTargetWidget.id);
    return {
      reply: isEnglish
        ? `Widget **"${resolvedTargetWidget.title}"** has been removed from your canvas.`
        : `Le widget **« ${resolvedTargetWidget.title} »** a été supprimé du canevas.`,
      toolBadges: [`Supprimé : ${resolvedTargetWidget.title}`],
    };
  }

  // 2c. Move / Resize targeted widget
  const desiredSpan = detectColSpan(q);
  const desiredPos = q.includes('tout en haut') || q.includes('en haut') || q.includes('premier') || q.includes('top')
    ? 'top'
    : q.includes('en bas') || q.includes('dernier') || q.includes('bottom') && /(move|put|mets|place|déplace)/i.test(q)
    ? 'bottom'
    : q.includes('monte') || q.includes('move up')
    ? 'up'
    : q.includes('descend') || q.includes('move down')
    ? 'down'
    : undefined;

  if (targetWidget && (desiredSpan || desiredPos) && !/(ajoute|crée|cree|nouveau|add label|label)/i.test(q)) {
    actions.moveResizeWidget(targetWidget.id, desiredSpan, desiredPos);
    return {
      reply: isEnglish
        ? `Updated **"${targetWidget.title}"** layout (${desiredSpan ? `width ${Math.round((desiredSpan / 12) * 100)}%` : ''}${desiredSpan && desiredPos ? ', ' : ''}${desiredPos ? `position: ${desiredPos}` : ''}).`
        : `Le widget **« ${targetWidget.title} »** a été mis à jour (${desiredSpan ? `largeur ${Math.round((desiredSpan / 12) * 100)}%` : ''}${desiredSpan && desiredPos ? ', ' : ''}${desiredPos ? `position: ${desiredPos}` : ''}).`,
      toolBadges: [`Disposition ajustée : ${targetWidget.title}`],
    };
  }

  // 2d. Edit targeted or naturally referenced active widget (conversion, color highlights, labels, room standards, title, chart variant, or date filter)
  const desiredVariant = detectChartVariant(q);
  const wantsFooterOrLabel = /(label|labels|étiquette|etiquette|légende|legende|caption|footer|bottom|bas|description|explique|specifies|sous-titre|subtitle)/i.test(q);
  const wantsRoomStandardUpdate = /(standing|satndar|standard|room|chambre|vip|priv|commune)/i.test(q);
  const wantsRename = /(renomme|rename|change title|titre en)/i.test(q);
  const parsedStylePatch = parseStyleCustomizationFromText(trimmed, resolvedTargetWidget?.styleConfig);
  const wantsTotalConvert = /(convert|transform|passe en|change.*to|change.*en|remplace.*par|switch to)/i.test(q);

  if (resolvedTargetWidget && (desiredVariant || wantsFooterOrLabel || wantsRoomStandardUpdate || wantsRename || parsedStylePatch || wantsTotalConvert || /(modifie|change|transforme|passe en|edit|update|add )/i.test(q))) {
    const patch: Partial<StudioWidget> = {};
    const changes: string[] = [];

    if (parsedStylePatch) {
      patch.styleConfig = parsedStylePatch;
      changes.push('personnalisation couleur / surbrillance appliquée');
    }

    if (wantsTotalConvert) {
      if (/(composite|complet|global|table.*graph|graph.*table|calendar|calendrier)/i.test(q)) {
        patch.type = 'composite_board';
        patch.colSpan = 12;
        patch.compositeBlocks = detectCompositeBlocksFromText(trimmed);
        patch.interactiveFilters = Array.from(new Set([...(resolvedTargetWidget.interactiveFilters || []), 'service', 'statut']));
        changes.push('converti en **Conteneur Global Composite**');
      } else if (/(tableau|table\b)/i.test(q)) {
        patch.type = 'table';
        changes.push('converti en **Tableau Live**');
      } else if (/(graph|chart|diagramme|donut|pie|barre|courbe|line|area)/i.test(q)) {
        patch.type = 'chart';
        changes.push('converti en **Graphique Live**');
      } else if (/\b(card|carte)\b/i.test(q) && /(summary|résumé|resume|récap|breakdown)/i.test(q)) {
        patch.type = 'summary_board';
        changes.push('converti en **Carte Synthèse**');
      } else if (/(kpi|compteur|\bcard\b|\bcarte\b)/i.test(q)) {
        patch.type = 'kpi_single';
        patch.colSpan = 4;
        changes.push('converti en **Carte KPI**');
      } else if (/(texte|text|note)/i.test(q)) {
        patch.type = 'text_board';
        changes.push('converti en **Bloc Texte**');
      }
      const detectedEnt = detectEntity(q);
      if (detectedEnt && resolvedTargetWidget.querySpec && detectedEnt !== resolvedTargetWidget.querySpec.entity && /(pharm|labo|soin|lit|bed|urgence|matern|compta|visite|consult|conusl|factur|caisse)/i.test(q)) {
        patch.querySpec = { ...resolvedTargetWidget.querySpec, entity: detectedEnt };
        patch.fallbackChartRows = undefined;
        changes.push(`source → **${detectedEnt}**`);
      }
    }

    if (desiredVariant) {
      patch.chartVariant = desiredVariant;
      if (resolvedTargetWidget.type !== 'chart' && resolvedTargetWidget.type !== 'composite_board') {
        patch.type = 'chart';
      }
      changes.push(`type → **${desiredVariant}**`);
    }

    if (wantsRoomStandardUpdate && resolvedTargetWidget.querySpec?.entity === 'hospitalisations') {
      patch.querySpec = {
        ...resolvedTargetWidget.querySpec,
        groupBy: ['standing'],
        filters: { ...(resolvedTargetWidget.querySpec.filters || {}), dateRange: 'ALL', statut: undefined },
      };
      patch.showDataLabels = true;
      patch.fallbackChartRows = undefined;
      patch.subtitle = 'Lits par standing de chambre (Live)';
      changes.push('répartition par **standings de chambres** + **étiquettes visibles**');
    } else if (wantsFooterOrLabel) {
      if (resolvedTargetWidget.type === 'chart') {
        patch.showDataLabels = true;
        changes.push('étiquettes de données activées sur le graphique');
      }
      const entityLabelMap: Record<LiveQueryEntity, string> = {
        factures: 'Total des encaissements validés en caisse (FCFA) sur la période sélectionnée.',
        visites: 'Nombre cumulé de cycles et passages patients enregistrés à l’accueil.',
        hospitalisations: 'Répartition temps réel des lits et standings de chambres dans l’établissement.',
        soins: 'Actes de soins infirmiers planifiés et exécutés avec suivi SLA.',
        labo_examens: 'Examens biologiques prescrits et suivis au laboratoire.',
        pharmacie_stock: 'État temps réel des références en stock et alertes de rupture.',
        urgences: 'Dossiers actifs pris en charge au service des urgences.',
        maternite: 'Suivis prénatals (CPN) et accouchements enregistrés en maternité.',
        comptabilite: 'Synthèse des recettes encaissées et charges comptables.',
      };
      const quoted = trimmed.match(/["«“]([^"»”]+)["»”]/);
      const footerText = quoted?.[1]
        || (resolvedTargetWidget.querySpec?.entity ? entityLabelMap[resolvedTargetWidget.querySpec.entity] : `Indicateur temps réel : ${resolvedTargetWidget.title}`);
      patch.footerLabel = footerText;
      changes.push(`légende ajoutée : *« ${footerText} »*`);
    }

    if (wantsRename) {
      const quoted = trimmed.match(/["«“]([^"»”]+)["»”]/);
      if (quoted?.[1]) {
        patch.title = quoted[1];
        changes.push(`titre → **${quoted[1]}**`);
      }
    }

    if (q.includes('7 jour') || q.includes('semaine') || q.includes('7 days') || q.includes('week')) {
      patch.querySpec = resolvedTargetWidget.querySpec
        ? { ...resolvedTargetWidget.querySpec, filters: { ...resolvedTargetWidget.querySpec.filters, dateRange: 'LAST_7_DAYS' } }
        : undefined;
      patch.subtitle = 'Live DB • 7 jours';
      changes.push('période → **7 jours**');
    } else if (q.includes("aujourd'hui") || q.includes('today')) {
      patch.querySpec = resolvedTargetWidget.querySpec
        ? { ...resolvedTargetWidget.querySpec, filters: { ...resolvedTargetWidget.querySpec.filters, dateRange: 'TODAY' } }
        : undefined;
      patch.subtitle = "Live DB • Aujourd'hui";
      changes.push("période → **Aujourd'hui**");
    }

    if (Object.keys(patch).length > 0) {
      const targetName = (resolvedTargetWidget.title || '').trim() || 'Widget';
      actions.updateWidget(resolvedTargetWidget.id, patch);
      return {
        reply: isEnglish
          ? `Updated **"${targetName}"** (${changes.join(', ')}).`
          : `Widget **« ${targetName} »** mis à jour (${changes.join(', ')}).`,
        toolBadges: [
          patch.showDataLabels
            ? `Étiquettes activées : ${targetName}`
            : `Diagramme mis à jour : ${targetName}`,
        ],
      };
    }
  }

  // 2e. Downloadable Document Generation (.pdf, .xlsx, .docx, .csv)
  if (/(pdf|excel|xlsx|word|docx|csv|rapport|export|télécharge|telecharge)/i.test(q) && !/(ajoute|crée un widget|graphique|tableau sur)/i.test(q)) {
    const format: StudioExportFormat = q.includes('excel') || q.includes('xlsx')
      ? 'xlsx'
      : q.includes('word') || q.includes('docx')
      ? 'docx'
      : q.includes('csv')
      ? 'csv'
      : 'pdf';
    const entity = detectEntity(q);
    const dateRange = detectDateRange(q);
    const docAtt = await buildLiveDocumentAttachment({
      format,
      title: `Rapport ${entity.replace('_', ' ').toUpperCase()}`,
      entity,
      dateRange,
      tenantId,
      hospitalName,
      collectionsData,
    });
    return {
      reply: `J'ai généré votre document **${docAtt.filename}** à partir des données temps réel de **${hospitalName}**. Cliquez sur la carte ci-dessous pour le télécharger.`,
      toolBadges: [`Document généré (.${format})`],
      document: docAtt,
    };
  }

  // 2f. Create new Live Widget (bilingual FR/EN, accurate bed/entity/status detection)
  if (/(ajoute|crée|cree|affiche|génère un|genere un|add\b|create\b|new widget|widget|graphique|chart|tableau|table|kpi|camembert|courbe|composite|note|synthèse visuelle)/i.test(q)) {
    const entity = detectEntity(q);
    const dateRange = detectDateRange(q);
    const variant = detectChartVariant(q) || 'bar';
    const hasGraphIntent = /(graph|chart|diagramme|courbe|barre|donut|camembert|pie)/i.test(q);
    const isTable = q.includes('tableau') || q.includes('table') || q.includes('liste') || q.includes('list');
    const isComposite =
      q.includes('composite') ||
      q.includes('complet') ||
      q.includes('vue département') ||
      (isTable && hasGraphIntent) ||
      ((q.includes('summary') || q.includes('résumé') || q.includes('resume') || q.includes('récap')) && (isTable || hasGraphIntent));
    const isKpi =
      !isComposite &&
      !hasGraphIntent &&
      !isTable &&
      (q.includes('kpi') || q.includes('compteur') || q.includes('indicateur') || q.includes('total ') || /\b(card|carte)\b/i.test(q));
    const isText = !isComposite && (q.includes('note') || q.includes('texte') || q.includes('checklist'));
    const isSummary = !isComposite && (q.includes('scorecard') || q.includes('alerte') || q.includes('résumé') || q.includes('summary'));

    const wType: StudioWidgetType = isComposite
      ? 'composite_board'
      : isTable
      ? 'table'
      : isKpi
      ? 'kpi_single'
      : isText
      ? 'text_board'
      : isSummary
      ? 'summary_board'
      : 'chart';

    const isMoney = entity === 'factures' || entity === 'comptabilite';
    let statutFilter: string | undefined;
    let customTitle: string | undefined;

    const isBedSplit =
      entity === 'hospitalisations' &&
      (/(occup.*libre|libre.*occup|répartition|repartition|donut|anneau|camembert|pie)/i.test(q));

    if (entity === 'hospitalisations') {
      if (isBedSplit) {
        statutFilter = undefined;
        customTitle = isEnglish ? 'Bed Distribution (Occupied / Free)' : 'Répartition des Lits (Occupés / Libres)';
      } else if (/(libre|free|available|dispo)/i.test(q)) {
        statutFilter = 'LIBRE';
        customTitle = isEnglish ? 'Available Beds' : 'Lits Disponibles';
      } else if (/(occup|pris)/i.test(q)) {
        statutFilter = 'OCCUPE';
        customTitle = isEnglish ? 'Occupied Beds' : 'Lits Occupés';
      } else {
        customTitle = isEnglish ? 'Total Hospital Beds' : 'Total des Lits';
      }
    } else if (entity === 'visites' && /(consult|conusl)/i.test(q)) {
      customTitle = isEnglish ? 'Consultation Summary (Table & Chart)' : 'Résumé des Consultations (Tableau & Graphique)';
    }

    const titleMap: Record<LiveQueryEntity, string> = {
      factures: isEnglish ? 'Cashier Revenue' : 'Recettes & Facturation Caisse',
      visites: customTitle || (isEnglish ? 'Patient Visits' : 'Flux Patients & Visites'),
      hospitalisations: customTitle || (isEnglish ? 'Total Hospital Beds' : 'Total des Lits'),
      soins: isEnglish ? 'Nursing Care & SLA' : 'Soins Infirmiers & SLA',
      labo_examens: isEnglish ? 'Lab Exams' : 'Examens Laboratoire',
      pharmacie_stock: isEnglish ? 'Pharmacy Stock & Alerts' : 'Stock Pharmacie & Alertes',
      urgences: isEnglish ? 'Emergency Cases' : 'Activité Urgences',
      maternite: isEnglish ? 'Maternity & CPN' : 'Suivi Maternité & CPN',
      comptabilite: isEnglish ? 'Revenue vs Expenses' : 'Recettes vs Dépenses',
    };

    const styleFromPrompt = parseStyleCustomizationFromText(trimmed);
    const created = actions.createWidget({
      type: wType,
      title: titleMap[entity],
      subtitle: entity === 'hospitalisations' ? 'Live Hospitalisation' : `Live DB • ${dateRange}`,
      colSpan: desiredSpan || (wType === 'kpi_single' ? 3 : wType === 'composite_board' ? 12 : 6),
      chartVariant: variant,
      valueSuffix: isMoney ? ' F' : '',
      ...(wType === 'composite_board' ? { compositeBlocks: detectCompositeBlocksFromText(q) } : {}),
      ...(styleFromPrompt ? { styleConfig: styleFromPrompt } : {}),
      ...(wType === 'composite_board' || wType === 'table'
        ? { interactiveFilters: ['service', 'statut'] }
        : {}),
      markdownContent: isText
        ? `### Note Opérationnelle — ${hospitalName}\n- Vérifier les factures en attente Caisse avant la sortie administrative.\n- Contrôler les produits en rupture critique en Pharmacie.`
        : undefined,
      querySpec: isText
        ? undefined
        : {
            entity,
            metrics: [{ field: 'montant', agg: isMoney ? 'SUM' : 'COUNT', alias: 'total' }],
            groupBy: [isBedSplit ? 'statut' : /(doctor|médecin|medecin|agent)/i.test(q) ? 'agent' : 'service'],
            filters: {
              dateRange: entity === 'hospitalisations' || entity === 'pharmacie_stock' ? 'ALL' : dateRange,
              ...(statutFilter ? { statut: statutFilter } : {}),
            },
            orderBy: { field: 'total', dir: 'DESC' },
            limit: 8,
          },
    });

    return {
      reply: isEnglish
        ? `Created **"${created.title}"** as a floating preview card! Drag it anywhere on screen or place it onto your canvas.`
        : `J'ai préparé le diagramme flottant **« ${created.title} »** ! Vous pouvez le déplacer librement à l'écran ou le placer sur votre canevas.`,
      toolBadges: [buildFriendlyCreatedBadge(wType, created.title)],
    };
  }

  // 2g. Live Operational Q&A (default intelligent fallback)
  const snap = await fetchLiveHospitalBiSnapshot(tenantId, hospitalName);

  // Staff / Personnel directory handler
  if (/(staff|personnel|employ|équipe|equipe|médecin|medecin|doctor|infirmier|nurse|utilisateur|users|liste.*nom|noms|members)/i.test(q)) {
    const rows =
      snap.hr.staffList.length > 0
        ? snap.hr.staffList
            .map(
              (u) =>
                `| ${u.name} | ${u.role} | ${u.profession || '—'} | ${u.service || '—'} | ${u.phone || '—'} | ${u.status} |`
            )
            .join('\n')
        : '| Aucun membre trouvé | — | — | — | — | — |';
    return {
      reply: isEnglish
        ? `## Staff Directory — ${hospitalName}\n*${snap.hr.totalStaff} staff member(s) found (Role scope: ${snap.accessScope.userRole})*\n\n| Name | Role | Profession | Service | Phone | Status |\n| --- | --- | --- | --- | --- | --- |\n${rows}`
        : `## Répertoire du Personnel — ${hospitalName}\n*${snap.hr.totalStaff} membre(s) enregistré(s) (Accès rôle : ${snap.accessScope.userRole})*\n\n| Nom | Rôle | Profession | Service | Téléphone | Statut |\n| --- | --- | --- | --- | --- | --- |\n${rows}`,
      toolBadges: ['Données temps réel vérifiées'],
    };
  }

  const entity = detectEntity(q);
  if (entity === 'hospitalisations' || q.includes('lit') || q.includes('vip')) {
    const free = Math.max(0, snap.clinical.bedsTotal - snap.clinical.bedsOccupied);
    return {
      reply: `**Occupation des lits (${hospitalName}) :**\n- **Lits libres :** ${free} / ${snap.clinical.bedsTotal}\n- **Lits occupés :** ${snap.clinical.bedsOccupied} (${snap.clinical.occupancyRatePct}%)\n- **Patients hospitalisés actifs :** ${snap.clinical.activeInpatients}`,
      toolBadges: ['Données temps réel vérifiées'],
    };
  }
  if (entity === 'pharmacie_stock') {
    const rupt = snap.diagnosticsAndStock.outOfStockItems.map((i) => `- **${i.name}** (stock 0)`).join('\n');
    return {
      reply: `**État Pharmacie (${snap.diagnosticsAndStock.inventoryCount} références) :**\n- **Ruptures totales :** ${snap.diagnosticsAndStock.outOfStockItems.length}\n- **Seuil critique :** ${snap.diagnosticsAndStock.lowStockItems.length}\n${rupt || '- Aucune rupture actuellement.'}`,
      toolBadges: ['Données temps réel vérifiées'],
    };
  }

  const topSvc = snap.finance.revenueByService30d
    .slice(0, 4)
    .map((s) => `- **${s.service}** : ${fmtFCFA(s.amount)}`)
    .join('\n');

  return {
    reply: `**Synthèse Temps Réel — ${hospitalName} :**\n- **Recettes Aujourd'hui :** ${fmtFCFA(snap.finance.revenueToday)} | **7 jours :** ${fmtFCFA(snap.finance.revenue7d)} | **30 jours :** ${fmtFCFA(snap.finance.revenue30d)}\n- **En attente Caisse :** ${fmtFCFA(snap.finance.pendingCaisseAmount)} (${snap.finance.pendingCaisseCount} dossiers)\n- **Cycles patients actifs :** ${snap.clinical.activeVisitCycles} • **Lits :** ${snap.clinical.bedsOccupied}/${snap.clinical.bedsTotal}\n${topSvc ? `\n**Top services (30j) :**\n${topSvc}` : ''}`,
    toolBadges: ['Données temps réel vérifiées'],
  };
}

async function buildLiveDocumentAttachment(params: {
  format: StudioExportFormat;
  title: string;
  entity: LiveQueryEntity;
  dateRange: LiveQueryDateRange;
  tenantId: string;
  hospitalName: string;
  collectionsData: Record<string, any[]>;
  userPrompt?: string;
  aiNarrative?: string;
  snapshot?: LiveHospitalBiSnapshot;
  includeSummary?: boolean;
  includeKpis?: boolean;
}): Promise<StudioDocumentAttachment> {
  const {
    format,
    title,
    entity: rawEntity,
    dateRange,
    tenantId,
    hospitalName,
    collectionsData,
    userPrompt,
    aiNarrative,
    snapshot,
    includeSummary,
    includeKpis,
  } = params;

  // Guard against entity mismatch (e.g. LLM passing entity="factures" when title/prompt is clearly "Rapport du personnel")
  const subjectText = `${title || ''} ${userPrompt || ''}`;
  const detectedFromSubject = detectEntity(subjectText);
  const explicitlyFinancialSubject = /(caisse|facture|recette|chiffre|revenu|paiement|encaissement|tr[eé]sorerie|compta|d[eé]pense|bilan financier)/i.test(
    subjectText
  );
  const entity: LiveQueryEntity =
    rawEntity === 'factures' && !explicitlyFinancialSubject && detectedFromSubject !== 'factures'
      ? detectedFromSubject
      : rawEntity;

  const tableOnlyRequested = Boolean(
    userPrompt &&
      /(only\s+the\s+table|just\s+the\s+table|uniquement\s+le\s+tableau|juste\s+le\s+tableau|tableau\s+seul)/i.test(
        userPrompt
      )
  );
  const minimalRequestedByPrompt = Boolean(
    userPrompt &&
      /(juste\s+la\s+liste|uniquement\s+la\s+liste|list\s+only|only\s+the\s+list|no\s+executive|no\s+summary|noexcutive|sans\s+synth[eè]se|sans\s+r[eé]sum[eé]|pas\s+de\s+r[eé]sum[eé]|sans\s+kpi|without\s+summary)/i.test(
        userPrompt
      )
  );
  const isMinimalListMode = includeSummary === false || minimalRequestedByPrompt || tableOnlyRequested;
  const isDirectoryEntity = [
    'personnel',
    'patients',
    'services',
    'partenaires',
    'rendez_vous',
    'ordonnances',
    'consultations',
  ].includes(entity);
  const shouldIncludeKpis =
    !isMinimalListMode && (includeKpis === true || (includeKpis !== false && !isDirectoryEntity));

  const snap = snapshot || (await fetchLiveHospitalBiSnapshot(tenantId, hospitalName));
  const cleanTitle = dedupeReportTitle(title, hospitalName);

  const periodLabels: Record<LiveQueryDateRange, string> = {
    TODAY: "Aujourd'hui",
    LAST_7_DAYS: '7 derniers jours',
    LAST_30_DAYS: '30 derniers jours',
    ALL: 'Historique complet',
  };
  const effectiveRange: LiveQueryDateRange =
    ['pharmacie_stock', 'hospitalisations', 'personnel', 'patients', 'services', 'partenaires', 'dettes'].includes(entity)
      ? 'ALL'
      : dateRange;
  const periodLabel = periodLabels[effectiveRange] || '30 derniers jours';

  // For revenue reports ('factures'), reconcile strictly: PAID cashier transactions in primary table, PENDING in secondary table!
  const isUnpaidFocus = Boolean(userPrompt && /(impay|attente|dette|creance|créance|pending)/i.test(userPrompt));
  const primarySpec: LiveQuerySpec = {
    entity,
    metrics: [
      {
        field: 'montant',
        agg: entity === 'factures' || entity === 'comptabilite' ? 'SUM' : 'COUNT',
        alias: 'total',
      },
    ],
    groupBy: [entity === 'hospitalisations' ? 'statut' : 'service'],
    filters: {
      dateRange: effectiveRange,
      ...(entity === 'factures' ? { statut: isUnpaidFocus ? 'EN_ATTENTE' : 'PAYE' } : {}),
    },
    orderBy: { field: 'total', dir: 'DESC' },
    limit: 150,
  };
  const live = executeLiveQuerySpec(primarySpec, collectionsData);

  // Optional secondary table for unpaid invoices on revenue reports
  let secondaryTable: StudioDocumentAttachment['secondaryTable'];
  if (entity === 'factures' && !isUnpaidFocus) {
    const pendingRes = executeLiveQuerySpec(
      {
        entity: 'factures',
        metrics: [{ field: 'montant', agg: 'SUM', alias: 'attente' }],
        filters: { dateRange: 'ALL', statut: 'EN_ATTENTE' },
        limit: 100,
      },
      collectionsData
    );
    if (pendingRes.tableRows.length > 0) {
      secondaryTable = {
        title: 'Factures & Créances en Attente Caisse',
        columns: pendingRes.columns,
        rows: pendingRes.tableRows,
      };
    }
  }

  // Entity-specific KPI Cards (strictly scoped to the requested entity — NEVER inject Caisse/Lits into Personnel/Patients/Directory docs!)
  let kpis: StudioDocumentKpi[] = [];
  let breakdown: StudioDocumentBreakdown | undefined;

  if (!shouldIncludeKpis) {
    kpis = [];
    breakdown = undefined;
  } else if (entity === 'factures' || entity === 'comptabilite') {
    const revValue =
      effectiveRange === 'TODAY'
        ? snap.finance.revenueToday
        : effectiveRange === 'LAST_7_DAYS'
        ? snap.finance.revenue7d
        : snap.finance.revenue30d;
    kpis = [
      {
        label: `Recettes (${periodLabel})`,
        value: formatFcfaAscii(revValue),
        sublabel: `${snap.finance.txCount30d} encaissement(s) (30j)`,
        accent: 'blue',
      },
      {
        label: 'En attente Caisse',
        value: formatFcfaAscii(snap.finance.pendingCaisseAmount),
        sublabel: `${snap.finance.pendingCaisseCount} dossier(s) à recouvrer`,
        accent: 'amber',
      },
      {
        label: 'Dépenses (30j)',
        value: formatFcfaAscii(snap.finance.expenses30d),
        sublabel: `Dettes : ${formatFcfaAscii(snap.finance.totalDebts)}`,
        accent: 'rose',
      },
      {
        label: 'Solde Net (30j)',
        value: formatFcfaAscii(snap.finance.netBalance30d),
        sublabel: `Aujourd'hui : ${formatFcfaAscii(snap.finance.revenueToday)}`,
        accent: 'emerald',
      },
    ];
    const breakdownItems =
      snap.finance.revenueByService30d.length > 0
        ? snap.finance.revenueByService30d.map((s) => ({
            name: s.service,
            value: s.amount,
            formattedValue: formatFcfaAscii(s.amount),
          }))
        : live.chartRows.map((r) => ({
            name: r.name,
            value: r.value,
            formattedValue: formatFcfaAscii(r.value),
          }));
    if (breakdownItems.length > 0) {
      breakdown = {
        title: `Répartition des Recettes par Service (${periodLabel})`,
        items: breakdownItems,
      };
    }
  } else if (entity === 'pharmacie_stock') {
    kpis = [
      {
        label: 'Références en stock',
        value: formatNumberAscii(snap.diagnosticsAndStock.inventoryCount),
        sublabel: `${snap.diagnosticsAndStock.pharmacyCategories.length} catégorie(s)`,
        accent: 'blue',
      },
      {
        label: 'Ruptures totales',
        value: formatNumberAscii(snap.diagnosticsAndStock.outOfStockItems.length),
        sublabel: 'Articles à stock 0',
        accent: 'rose',
      },
      {
        label: 'Seuil critique',
        value: formatNumberAscii(snap.diagnosticsAndStock.lowStockItems.length),
        sublabel: 'Réapprovisionnement conseillé',
        accent: 'amber',
      },
      {
        label: 'Ordonnances (30j)',
        value: formatNumberAscii(snap.diagnosticsAndStock.rxDelivered30d),
        sublabel: `${snap.diagnosticsAndStock.rxPending} en attente`,
        accent: 'emerald',
      },
    ];
    if (snap.diagnosticsAndStock.pharmacyCategories.length > 0) {
      breakdown = {
        title: 'Répartition de l’Inventaire par Catégorie',
        items: snap.diagnosticsAndStock.pharmacyCategories.map((c) => ({
          name: c.category,
          value: c.count,
          formattedValue: `${c.count} art.`,
        })),
      };
    }
  } else if (entity === 'hospitalisations') {
    const freeBeds = Math.max(0, snap.clinical.bedsTotal - snap.clinical.bedsOccupied);
    kpis = [
      {
        label: 'Capacité Totale',
        value: `${snap.clinical.bedsTotal} lits`,
        sublabel: 'Capacité hospitalière active',
        accent: 'blue',
      },
      {
        label: 'Lits Occupés',
        value: `${snap.clinical.bedsOccupied} lits`,
        sublabel: `${snap.clinical.activeInpatients} séjour(s) actifs`,
        accent: 'amber',
      },
      {
        label: 'Lits Disponibles',
        value: `${freeBeds} lits`,
        sublabel: 'Prêts pour admission',
        accent: 'emerald',
      },
      {
        label: 'Taux d’Occupation',
        value: `${snap.clinical.occupancyRatePct} %`,
        sublabel: `${snap.clinical.emergencyActive} urgence(s) actives`,
        accent: 'indigo',
      },
    ];
    breakdown = {
      title: 'Répartition Capacitaire des Lits',
      items: [
        { name: 'Lits occupés', value: snap.clinical.bedsOccupied, formattedValue: `${snap.clinical.bedsOccupied} lits` },
        { name: 'Lits libres', value: freeBeds, formattedValue: `${freeBeds} lits` },
      ],
    };
  } else if (entity === 'labo_examens') {
    kpis = [
      {
        label: 'Examens Validés (30j)',
        value: formatNumberAscii(snap.diagnosticsAndStock.labValidated30d),
        sublabel: 'Résultats clôturés',
        accent: 'emerald',
      },
      {
        label: 'Examens en Attente',
        value: formatNumberAscii(snap.diagnosticsAndStock.labPending),
        sublabel: 'Paillasse en cours',
        accent: 'amber',
      },
      {
        label: 'Cycles Patients Actifs',
        value: formatNumberAscii(snap.clinical.activeVisitCycles),
        sublabel: `${snap.clinical.visits30d} passages (30j)`,
        accent: 'blue',
      },
      {
        label: 'Recettes 30j',
        value: formatFcfaAscii(snap.finance.revenue30d),
        sublabel: `${snap.finance.txCount30d} factures`,
        accent: 'indigo',
      },
    ];
    if (snap.diagnosticsAndStock.topLabExams.length > 0) {
      breakdown = {
        title: 'Examens Biomédicaux les Plus Prescrits (30j)',
        items: snap.diagnosticsAndStock.topLabExams.map((e) => ({
          name: e.name,
          value: e.count,
          formattedValue: `${e.count} ex.`,
        })),
      };
    }
  } else if (entity === 'personnel') {
    const activeCount = live.tableRows.filter((r) => String(r.statut || '').toUpperCase().includes('ACT')).length;
    const distinctRoles = new Set(live.tableRows.map((r) => String(r.service || r.role || '')).filter(Boolean)).size;
    kpis = [
      {
        label: 'Effectif Total',
        value: formatNumberAscii(live.tableRows.length),
        sublabel: `${activeCount} membre(s) actif(s)`,
        accent: 'blue',
      },
      {
        label: 'Rôles / Tiers',
        value: formatNumberAscii(distinctRoles),
        sublabel: 'Profils enregistrés',
        accent: 'indigo',
      },
    ];
  } else if (entity === 'visites' || entity === 'urgences' || entity === 'maternite' || entity === 'soins') {
    kpis = [
      {
        label: 'Cycles Actifs',
        value: formatNumberAscii(snap.clinical.activeVisitCycles),
        sublabel: `${snap.clinical.visitsToday} aujourd'hui • ${snap.clinical.visits30d} (30j)`,
        accent: 'blue',
      },
      {
        label: 'Occupation Lits',
        value: `${snap.clinical.bedsOccupied} / ${snap.clinical.bedsTotal}`,
        sublabel: `${snap.clinical.occupancyRatePct} % • SLA Soins ${snap.clinical.nursingSlaPct}%`,
        accent: 'indigo',
      },
    ];
    if (live.chartRows.length > 0) {
      breakdown = {
        title: `Répartition (${periodLabel})`,
        items: live.chartRows.slice(0, 7).map((r) => ({
          name: r.name,
          value: r.value,
          formattedValue: formatNumberAscii(r.value),
        })),
      };
    }
  } else {
    kpis = [];
    breakdown = undefined;
  }

  // Build focused narrative: never inject unrelated Caisse/Lits filler into non-financial or minimal documents
  const cashierTableMd =
    !isMinimalListMode && (entity === 'factures' || entity === 'comptabilite') && snap.finance.revenueByCashier30d.length > 0
      ? `\n\n### Performance par Caissier (30 derniers jours)\n| Agent / Caissier | Factures encaissées | Montant total |\n| --- | --- | --- |\n${snap.finance.revenueByCashier30d
          .map((c) => `| ${c.agent} | ${c.count} | ${formatFcfaAscii(c.amount)} |`)
          .join('\n')}`
      : '';

  const cleanedAiNarrative = (aiNarrative || '')
    .replace(/```studio_tool[\s\S]*?```/gi, '')
    .replace(/\[Document\s+(?:ré)?g[eé]n[eé]r[eé][^\]]*\]/gi, '')
    .trim();

  const defaultScopedMd =
    entity === 'factures' || entity === 'comptabilite'
      ? `## Synthèse Financière (${periodLabel})\n- **Recettes 30 jours :** ${formatFcfaAscii(snap.finance.revenue30d)} (${snap.finance.txCount30d} factures)\n- **En attente Caisse :** ${formatFcfaAscii(snap.finance.pendingCaisseAmount)} (${snap.finance.pendingCaisseCount} dossiers)\n- **Solde Net (30j) :** ${formatFcfaAscii(snap.finance.netBalance30d)}${cashierTableMd}`
      : entity === 'personnel'
      ? `Ce document présente l'effectif enregistré de **${hospitalName}** (**${live.tableRows.length} membre(s)** répartis par rôle et statut), extrait en temps réel de l'annuaire interne.`
      : `Ce document présente la synthèse temps réel pour **${cleanTitle}** (**${live.tableRows.length} enregistrement(s)**) — **${hospitalName}**.`;

  // Entity-specific dynamic table title (never show "Journal Detaille des Operations" for Personnel/Patients/Stock!)
  const entityTableTitles: Partial<Record<LiveQueryEntity, string>> = {
    personnel: `Liste du Personnel (${live.tableRows.length} membre${live.tableRows.length > 1 ? 's' : ''})`,
    patients: `Répertoire des Patients (${live.tableRows.length} dossier${live.tableRows.length > 1 ? 's' : ''})`,
    pharmacie_stock: `Inventaire Pharmacie (${live.tableRows.length} référence${live.tableRows.length > 1 ? 's' : ''})`,
    hospitalisations: `État des Hospitalisations & Lits (${live.tableRows.length})`,
    labo_examens: `Examens de Laboratoire (${live.tableRows.length})`,
    soins: `Actes de Soins Infirmiers (${live.tableRows.length})`,
    partenaires: `Liste des Partenaires & Conventions (${live.tableRows.length})`,
    services: `Services Hospitaliers (${live.tableRows.length})`,
    consultations: `Consultations Enregistrées (${live.tableRows.length})`,
    ordonnances: `Ordonnances Médicales (${live.tableRows.length})`,
    factures: `Journal des Opérations Caisse (${live.tableRows.length})`,
    comptabilite: `Écritures Comptables (${live.tableRows.length})`,
  };
  const tableTitle = entityTableTitles[entity] || `Données Détaillées (${live.tableRows.length} enregistrements)`;

  // Concise closing summary enclosing the table (omitted only if user explicitly demanded "only the table")
  const activeStaffCount =
    entity === 'personnel'
      ? live.tableRows.filter((r) => String(r.statut || '').toUpperCase().includes('ACT')).length
      : 0;
  const closingSummary = tableOnlyRequested
    ? undefined
    : entity === 'personnel'
    ? `Synthèse : ${live.tableRows.length} membre(s) du personnel répertorié(s) (${activeStaffCount} actif(s)) au sein de ${hospitalName}.`
    : `Synthèse : ${live.tableRows.length} enregistrement(s) consolidé(s) en temps réel pour ${cleanTitle} (${periodLabel}).`;

  const finalMarkdown = tableOnlyRequested
    ? ''
    : isMinimalListMode
    ? `Liste officielle générée en temps réel pour **${cleanTitle}** — **${hospitalName}**.`
    : cleanedAiNarrative.length > 0
    ? `${cleanedAiNarrative}${cashierTableMd && !cleanedAiNarrative.toLowerCase().includes('caissier') ? cashierTableMd : ''}`
    : defaultScopedMd;

  const safeSlug =
    cleanTitle.replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 32) || 'Rapport_SmartHosto';
  const dateTag = new Date().toISOString().split('T')[0];

  return {
    id: `doc-${Date.now()}`,
    filename: `${safeSlug}_${dateTag}.${format}`,
    format,
    title: cleanTitle,
    subtitle: isMinimalListMode
      ? `${hospitalName} • ${periodLabel} • ${live.tableRows.length} entrée(s)`
      : `Établissement ${hospitalName} • Données consolidées en temps réel`,
    periodLabel,
    markdownContent: finalMarkdown,
    tableTitle,
    closingSummary,
    rows: live.tableRows,
    columns: live.columns,
    kpis,
    breakdown,
    secondaryTable: isMinimalListMode ? undefined : secondaryTable,
    hospitalName,
  };
}
