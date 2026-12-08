import { collection, getDocs } from 'firebase/firestore';
import jsPDF from 'jspdf';
import { db } from '../firebase';
import { belongsToTenant } from './tenant';
import { getApiUrl } from './apiConfig';

export interface LiveHospitalBiSnapshot {
  generatedAt: string;
  hospitalName: string;
  tenantId: string;
  finance: {
    revenueToday: number;
    revenue7d: number;
    revenue30d: number;
    txCount30d: number;
    pendingCaisseAmount: number;
    pendingCaisseCount: number;
    totalDebts: number;
    expenses30d: number;
    payrollBase: number;
    netBalance30d: number;
    revenueByService30d: { service: string; amount: number }[];
    revenueByCashier30d: { agent: string; amount: number; count: number }[];
  };
  clinical: {
    activeVisitCycles: number;
    visitsToday: number;
    visits30d: number;
    consultations30d: number;
    emergencyActive: number;
    emergencyRedCount: number;
    bedsTotal: number;
    bedsOccupied: number;
    occupancyRatePct: number;
    activeInpatients: number;
    maternityActiveCPN: number;
    maternityDeliveries30d: number;
    nursingDone30d: number;
    nursingPending: number;
    nursingSlaPct: number;
  };
  diagnosticsAndStock: {
    labPending: number;
    labValidated30d: number;
    topLabExams: { name: string; count: number }[];
    rxPending: number;
    rxDelivered30d: number;
    inventoryCount: number;
    pharmacyCategories: { category: string; count: number }[];
    pharmacySampleItems: { name: string; category: string; stock: number; status: string }[];
    outOfStockItems: { name: string; stock: number; minStock: number }[];
    lowStockItems: { name: string; stock: number; minStock: number }[];
  };
  hr: {
    totalStaff: number;
    rolesBreakdown: { role: string; count: number }[];
  };
}

export interface BiChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: string;
  engine?: 'nemotron' | 'gemini' | 'local-bi';
  modelUsed?: string;
  reportTitle?: string;
}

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

export function fmtFCFA(amount: number): string {
  return `${Math.round(amount || 0).toLocaleString('fr-FR')} FCFA`;
}

async function fetchTenantCol(colName: string, tenantId: string): Promise<any[]> {
  try {
    const snap = await getDocs(collection(db, colName));
    return snap.docs
      .map((d) => ({ id: d.id, ...d.data() }))
      .filter((row) => belongsToTenant(row, tenantId));
  } catch {
    return [];
  }
}

export async function fetchLiveHospitalBiSnapshot(
  tenantId: string,
  hospitalName: string
): Promise<LiveHospitalBiSnapshot> {
  const [
    transactions,
    paymentRequests,
    dettes,
    expenses,
    visites,
    queues,
    consultations,
    emergencies,
    beds,
    inpatients,
    labRequests,
    prescriptions,
    inventory,
    nursingActs,
    pregnancyDossiers,
    deliveries,
    staff,
  ] = await Promise.all([
    fetchTenantCol('cashier_transactions', tenantId),
    fetchTenantCol('payment_requests', tenantId),
    fetchTenantCol('dettes_patient', tenantId),
    fetchTenantCol('expenses', tenantId),
    fetchTenantCol('visites', tenantId),
    fetchTenantCol('service_queues', tenantId),
    fetchTenantCol('consultations', tenantId),
    fetchTenantCol('emergency_patients', tenantId),
    fetchTenantCol('beds', tenantId),
    fetchTenantCol('inpatient_records', tenantId),
    fetchTenantCol('lab_requests', tenantId),
    fetchTenantCol('pending_prescriptions', tenantId),
    fetchTenantCol('pharmacy_inventory', tenantId),
    fetchTenantCol('nursing_acts', tenantId),
    fetchTenantCol('pregnancy_dossiers', tenantId),
    fetchTenantCol('maternity_deliveries', tenantId),
    fetchTenantCol('hospital_users', tenantId),
  ]);

  const now = new Date();
  const startToday = new Date(now);
  startToday.setHours(0, 0, 0, 0);
  const start7d = new Date(startToday);
  start7d.setDate(start7d.getDate() - 6);
  const start30d = new Date(startToday);
  start30d.setDate(start30d.getDate() - 29);

  const isSince = (rec: any, since: Date) => {
    const d = parseDate(rec);
    return d ? d >= since : false;
  };

  // Finance
  const txToday = transactions.filter((t) => isSince(t, startToday));
  const tx7d = transactions.filter((t) => isSince(t, start7d));
  const tx30d = transactions.filter((t) => isSince(t, start30d));
  const txAmt = (t: any) => num(t.amountPaid ?? t.totalAmount ?? t.amount);

  const revenueToday = txToday.reduce((s, t) => s + txAmt(t), 0);
  const revenue7d = tx7d.reduce((s, t) => s + txAmt(t), 0);
  const revenue30d = tx30d.reduce((s, t) => s + txAmt(t), 0);

  const pendingReqs = paymentRequests.filter((p) =>
    ['EN_ATTENTE', 'PENDING', 'PARTIEL'].includes(String(p.status || p.statut || '').toUpperCase())
  );
  const pendingCaisseAmount = pendingReqs.reduce(
    (s, p) => s + num(p.remainingAmount ?? p.totalAmount ?? p.amount),
    0
  );
  const totalDebts = dettes.reduce((s, d) => s + num(d.montantRestant ?? d.amount ?? d.solde), 0);
  const expenses30d = expenses
    .filter((e) => isSince(e, start30d))
    .reduce((s, e) => s + num(e.amount ?? e.montant), 0);
  const payrollBase = staff.reduce((s, u) => s + num(u.baseSalary ?? u.salaireBase ?? u.salary), 0);

  const svcMap: Record<string, number> = {};
  const cashierMap: Record<string, { amount: number; count: number }> = {};
  tx30d.forEach((t) => {
    const svc = t.service || t.department || t.category || 'Général';
    svcMap[svc] = (svcMap[svc] || 0) + txAmt(t);
    const ag = t.cashierName || t.agentName || t.createdByName || 'Caissier(ère)';
    if (!cashierMap[ag]) cashierMap[ag] = { amount: 0, count: 0 };
    cashierMap[ag].amount += txAmt(t);
    cashierMap[ag].count += 1;
  });

  const revenueByService30d = Object.entries(svcMap)
    .map(([service, amount]) => ({ service, amount: Math.round(amount) }))
    .sort((a, b) => b.amount - a.amount)
    .slice(0, 8);

  const revenueByCashier30d = Object.entries(cashierMap)
    .map(([agent, v]) => ({ agent, amount: Math.round(v.amount), count: v.count }))
    .sort((a, b) => b.amount - a.amount)
    .slice(0, 8);

  // Clinical
  const activeVisitCycles =
    visites.filter(
      (v) =>
        !['CLOTURE', 'CLOTUREE', 'SORTI', 'CLOSED', 'TERMINE'].includes(
          String(v.statut || v.status || '').toUpperCase()
        )
    ).length ||
    queues.filter(
      (q) => !['done', 'completed', 'discharged', 'CLOTURE'].includes(String(q.status || '').toLowerCase())
    ).length;

  const visitsToday = queues.filter((q) => isSince(q, startToday)).length;
  const visits30d = queues.filter((q) => isSince(q, start30d)).length;
  const consultations30d = consultations.filter((c) => isSince(c, start30d)).length;

  const emergencyActiveList = emergencies.filter(
    (e) => !['SORTI', 'DISCHARGED', 'CLOTURE'].includes(String(e.status || e.statut || '').toUpperCase())
  );
  const emergencyRedCount = emergencyActiveList.filter((e) => {
    const lvl = String(e.triageLevel || e.gravite || e.priority || '').toUpperCase();
    return lvl.includes('ROUGE') || lvl.includes('CRITIQUE') || lvl === 'P1';
  }).length;

  const bedsOccupied = beds.filter((b) => {
    const st = String(b.status || b.statut || '').toUpperCase().trim();
    return st === 'OCCUPIED' || st === 'OCCUPE' || st === 'OCCUPÉ' || b.occupied === true || b.isOccupied === true;
  }).length;
  const occupancyRatePct = beds.length > 0 ? Math.round((bedsOccupied / beds.length) * 100) : 0;
  const activeInpatients = inpatients.filter((r) =>
    ['admitted', 'ADMITTED', 'EN_COURS', 'HOSPITALISE'].includes(String(r.status || r.statut || ''))
  ).length;

  const maternityActiveCPN = pregnancyDossiers.filter(
    (p) => !['CLOTURE', 'TERMINE', 'CLOSED'].includes(String(p.status || p.statut || '').toUpperCase())
  ).length;
  const maternityDeliveries30d = deliveries.filter((d) => isSince(d, start30d)).length;

  const nursing30d = nursingActs.filter((a) => isSince(a, start30d));
  const nursingDone = nursing30d.filter((a) =>
    ['FAIT', 'DONE', 'COMPLETED', 'EXECUTE'].includes(String(a.statut || a.status || '').toUpperCase())
  );
  const nursingPending = nursingActs.filter(
    (a) =>
      !['FAIT', 'DONE', 'COMPLETED', 'EXECUTE', 'ANNULE'].includes(
        String(a.statut || a.status || '').toUpperCase()
      )
  ).length;
  const onTimeNursing = nursingDone.filter((a) => !a.isLate && !a.enRetard && a.slaStatus !== 'LATE').length;
  const nursingSlaPct = nursingDone.length > 0 ? Math.round((onTimeNursing / nursingDone.length) * 100) : 100;

  // Diagnostics & Stock
  const labPending = labRequests.filter(
    (l) =>
      !['TERMINE', 'VALIDE', 'VALIDATED', 'COMPLETED', 'ANNULE'].includes(
        String(l.status || l.statut || '').toUpperCase()
      )
  ).length;
  const labValidated30d = labRequests.filter(
    (l) =>
      isSince(l, start30d) &&
      ['TERMINE', 'VALIDE', 'VALIDATED', 'COMPLETED'].includes(String(l.status || l.statut || '').toUpperCase())
  ).length;

  const examCounts: Record<string, number> = {};
  labRequests
    .filter((l) => isSince(l, start30d))
    .forEach((l) => {
      const name = l.examName || l.testName || l.label || 'Analyse';
      examCounts[name] = (examCounts[name] || 0) + 1;
    });
  const topLabExams = Object.entries(examCounts)
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 6);

  const rxPending = prescriptions.filter(
    (p) =>
      !['DELIVRE', 'DISPENSED', 'COMPLETED', 'ANNULE'].includes(
        String(p.status || p.statut || '').toUpperCase()
      )
  ).length;
  const rxDelivered30d = prescriptions.filter(
    (p) =>
      isSince(p, start30d) &&
      ['DELIVRE', 'DISPENSED', 'COMPLETED', 'SERVI'].includes(String(p.status || p.statut || '').toUpperCase())
  ).length;

  const catCounts: Record<string, number> = {};
  const pharmacySampleItems = inventory.slice(0, 25).map((m) => {
    const stock = num(m.stock ?? m.quantity);
    const min = num(m.minStock ?? m.seuilAlerte ?? 10);
    const category = String(m.category || m.categorie || m.famille || m.type || 'Médicament').trim() || 'Médicament';
    return {
      name: m.name || m.nom || 'Article',
      category,
      stock,
      status: stock <= 0 ? 'RUPTURE' : stock <= min ? 'CRITIQUE' : 'OK',
    };
  });
  inventory.forEach((m) => {
    const cat = String(m.category || m.categorie || m.famille || m.type || 'Médicament').trim() || 'Médicament';
    catCounts[cat] = (catCounts[cat] || 0) + 1;
  });
  const pharmacyCategories = Object.entries(catCounts)
    .map(([category, count]) => ({ category, count }))
    .sort((a, b) => b.count - a.count);

  const outOfStockItems = inventory
    .filter((m) => num(m.stock ?? m.quantity) <= 0)
    .map((m) => ({
      name: m.name || m.nom || 'Article',
      stock: num(m.stock ?? m.quantity),
      minStock: num(m.minStock ?? m.seuilAlerte ?? 10),
    }))
    .slice(0, 15);

  const lowStockItems = inventory
    .filter((m) => {
      const q = num(m.stock ?? m.quantity);
      return q > 0 && q <= num(m.minStock ?? m.seuilAlerte ?? 10);
    })
    .map((m) => ({
      name: m.name || m.nom || 'Article',
      stock: num(m.stock ?? m.quantity),
      minStock: num(m.minStock ?? m.seuilAlerte ?? 10),
    }))
    .slice(0, 15);

  // HR
  const roleMap: Record<string, number> = {};
  staff.forEach((u) => {
    const r = String(u.role || 'STAFF');
    roleMap[r] = (roleMap[r] || 0) + 1;
  });
  const rolesBreakdown = Object.entries(roleMap)
    .map(([role, count]) => ({ role, count }))
    .sort((a, b) => b.count - a.count);

  return {
    generatedAt: now.toISOString(),
    hospitalName: hospitalName || 'Établissement Hospitalier',
    tenantId,
    finance: {
      revenueToday,
      revenue7d,
      revenue30d,
      txCount30d: tx30d.length,
      pendingCaisseAmount,
      pendingCaisseCount: pendingReqs.length,
      totalDebts,
      expenses30d,
      payrollBase,
      netBalance30d: revenue30d - expenses30d,
      revenueByService30d,
      revenueByCashier30d,
    },
    clinical: {
      activeVisitCycles,
      visitsToday,
      visits30d,
      consultations30d,
      emergencyActive: emergencyActiveList.length,
      emergencyRedCount,
      bedsTotal: beds.length,
      bedsOccupied,
      occupancyRatePct,
      activeInpatients,
      maternityActiveCPN,
      maternityDeliveries30d,
      nursingDone30d: nursingDone.length,
      nursingPending,
      nursingSlaPct,
    },
    diagnosticsAndStock: {
      labPending,
      labValidated30d,
      topLabExams,
      rxPending,
      rxDelivered30d,
      inventoryCount: inventory.length,
      pharmacyCategories,
      pharmacySampleItems,
      outOfStockItems,
      lowStockItems,
    },
    hr: {
      totalStaff: staff.length,
      rolesBreakdown,
    },
  };
}

// Deterministic fallback BI Analyst when Gemini API key is absent/offline
function buildLocalBiResponse(prompt: string, snap: LiveHospitalBiSnapshot): string {
  const q = prompt.toLowerCase();
  const dateStr = new Date(snap.generatedAt).toLocaleString('fr-FR');

  if (q.includes('stock') || q.includes('pharm') || q.includes('rupture') || q.includes('labo')) {
    const ruptures =
      snap.diagnosticsAndStock.outOfStockItems.length > 0
        ? snap.diagnosticsAndStock.outOfStockItems.map((i) => `- **${i.name}** : Stock \`0\` (seuil ${i.minStock})`).join('\n')
        : '- Aucune rupture totale détectée actuellement.';
    const bas =
      snap.diagnosticsAndStock.lowStockItems.length > 0
        ? snap.diagnosticsAndStock.lowStockItems.map((i) => `- **${i.name}** : Stock \`${i.stock}\` (seuil ${i.minStock})`).join('\n')
        : '- Aucun article en seuil bas.';
    const exams =
      snap.diagnosticsAndStock.topLabExams.length > 0
        ? snap.diagnosticsAndStock.topLabExams.map((e) => `- **${e.name}** : ${e.count} demande(s)`).join('\n')
        : '- Aucun examen comptabilisé sur les 30 derniers jours.';

    return `## Audit Plateau Technique (Laboratoire & Pharmacie) — ${snap.hospitalName}
*Données temps réel au ${dateStr}*

### 1. Laboratoire
- **Examens en attente de validation :** ${snap.diagnosticsAndStock.labPending}
- **Résultats validés (30 jours) :** ${snap.diagnosticsAndStock.labValidated30d}
- **Top examens demandés :**
${exams}

### 2. Pharmacie & Ruptures de Stock
- **Ordonnances en attente :** ${snap.diagnosticsAndStock.rxPending} | **Délivrées (30j) :** ${snap.diagnosticsAndStock.rxDelivered30d}
- **Références suivies :** ${snap.diagnosticsAndStock.inventoryCount}
- **Produits en rupture (Stock = 0) :**
${ruptures}
- **Produits en seuil critique :**
${bas}

### 3. Recommandations Prioritaires
1. Lancer un bon de commande d'urgence pour les **${snap.diagnosticsAndStock.outOfStockItems.length} référence(s) en rupture**.
2. Prioriser la validation des **${snap.diagnosticsAndStock.labPending} examen(s) laboratoire** en attente pour accélérer les clôtures de consultation.`;
  }

  if (q.includes('financ') || q.includes('caisse') || q.includes('recette') || q.includes('impay') || q.includes('compta')) {
    const bySvc =
      snap.finance.revenueByService30d.length > 0
        ? snap.finance.revenueByService30d.map((s) => `- **${s.service}** : ${fmtFCFA(s.amount)}`).join('\n')
        : '- Aucune recette ventilée sur les 30 derniers jours.';
    const byCashier =
      snap.finance.revenueByCashier30d.length > 0
        ? snap.finance.revenueByCashier30d.map((c) => `- **${c.agent}** : ${fmtFCFA(c.amount)} (${c.count} factures)`).join('\n')
        : '- Aucun encaissement agent enregistré sur la période.';

    return `## Analyse Financière & Caisse — ${snap.hospitalName}
*Données temps réel au ${dateStr}*

### 1. Indicateurs Financiers Clés
- **Recettes Aujourd'hui :** ${fmtFCFA(snap.finance.revenueToday)}
- **Recettes 7 jours :** ${fmtFCFA(snap.finance.revenue7d)}
- **Recettes 30 jours :** ${fmtFCFA(snap.finance.revenue30d)} (${snap.finance.txCount30d} encaissements)
- **Factures en attente Caisse :** ${fmtFCFA(snap.finance.pendingCaisseAmount)} (${snap.finance.pendingCaisseCount} dossiers)
- **Dettes patients cumulées :** ${fmtFCFA(snap.finance.totalDebts)}
- **Dépenses enregistrées (30j) :** ${fmtFCFA(snap.finance.expenses30d)} | **Solde Net (30j) :** ${fmtFCFA(snap.finance.netBalance30d)}

### 2. Recettes par Service (30j)
${bySvc}

### 3. Performance par Caissier(ère) (30j)
${byCashier}

### 4. Actions Recommandées
1. Relancer le recouvrement des **${snap.finance.pendingCaisseCount} facture(s) en attente (${fmtFCFA(snap.finance.pendingCaisseAmount)})**.
2. Vérifier quotidiennement les sorties administratives avec solde impayé avant clôture.`;
  }

  // Executive Summary / Full Official Report
  return `## Rapport de Synthèse Direction — ${snap.hospitalName}
*Généré en temps réel le ${dateStr}*

### 1. Performance Financière
- **Recettes Aujourd'hui :** ${fmtFCFA(snap.finance.revenueToday)} | **7 jours :** ${fmtFCFA(snap.finance.revenue7d)} | **30 jours :** ${fmtFCFA(snap.finance.revenue30d)}
- **En attente Caisse :** ${fmtFCFA(snap.finance.pendingCaisseAmount)} (${snap.finance.pendingCaisseCount} factures)
- **Dépenses (30j) :** ${fmtFCFA(snap.finance.expenses30d)} • **Solde Net (30j) :** ${fmtFCFA(snap.finance.netBalance30d)}
- **Masse salariale base :** ${fmtFCFA(snap.finance.payrollBase)} (${snap.hr.totalStaff} personnels)

### 2. Activité Clinique & Hospitalisation
- **Cycles patients actifs :** ${snap.clinical.activeVisitCycles} (${snap.clinical.visitsToday} passages aujourd'hui • ${snap.clinical.visits30d} sur 30j)
- **Consultations (30j) :** ${snap.clinical.consultations30d}
- **Urgences actives :** ${snap.clinical.emergencyActive} (dont **${snap.clinical.emergencyRedCount}** Tri Rouge)
- **Occupation des lits :** ${snap.clinical.bedsOccupied} / ${snap.clinical.bedsTotal} (**${snap.clinical.occupancyRatePct}%**) • **${snap.clinical.activeInpatients}** patient(s) hospitalisé(s)
- **Maternité :** ${snap.clinical.maternityActiveCPN} grossesses CPN actives • ${snap.clinical.maternityDeliveries30d} accouchement(s) (30j)
- **Soins Infirmiers :** ${snap.clinical.nursingDone30d} actes exécutés (30j) • ${snap.clinical.nursingPending} en attente • **SLA : ${snap.clinical.nursingSlaPct}%**

### 3. Plateau Technique & Risques Opérationnels
- **Laboratoire :** ${snap.diagnosticsAndStock.labPending} examen(s) en attente • ${snap.diagnosticsAndStock.labValidated30d} validés (30j)
- **Pharmacie :** ${snap.diagnosticsAndStock.rxPending} ordonnance(s) en attente • **${snap.diagnosticsAndStock.outOfStockItems.length}** rupture(s) de stock • **${snap.diagnosticsAndStock.lowStockItems.length}** seuil(s) bas

### 4. Plan d'Action Prioritaire
1. **Trésorerie :** Sécuriser l'encaissement des **${fmtFCFA(snap.finance.pendingCaisseAmount)}** en attente Caisse.
2. **Continuité des soins :** Réapprovisionner immédiatement les **${snap.diagnosticsAndStock.outOfStockItems.length} produit(s) en rupture** en pharmacie.
3. **Fluidité clinique :** Traiter les **${snap.diagnosticsAndStock.labPending} examens labo** et **${snap.clinical.nursingPending} soins infirmiers** en attente.`;
}

export async function askHospitalBiAnalyst(
  prompt: string,
  history: BiChatMessage[],
  snapshot: LiveHospitalBiSnapshot,
  userName?: string,
  overrideApiKey?: string
): Promise<{ text: string; engine: 'nemotron' | 'gemini' | 'local-bi'; modelUsed?: string }> {
  // 1. Primary Engine: NVIDIA Nemotron 3.5 via SmartHosto Google Cloud Run Backend
  try {
    // Strip trailing duplicate user prompt if caller included current message in history
    const cleanHistory = history
      .filter((m, idx) => !(idx === history.length - 1 && m.role === 'user' && m.content.trim() === prompt.trim()))
      .slice(-14)
      .map((m) => ({ role: m.role, content: m.content }));

    const backendRes = await fetch(getApiUrl('/api/ai/bi-analyst'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        prompt,
        history: cleanHistory,
        snapshot,
        userName,
      }),
    });
    if (backendRes.ok) {
      const data = await backendRes.json();
      if (data?.success && data?.text) {
        return {
          text: String(data.text).trim(),
          engine: 'nemotron',
          modelUsed: data.modelUsed || 'nvidia/nemotron-3.5-super-vl-120b-a12b',
        };
      }
    }
  } catch (nemErr) {
    console.warn('Cloud Run NVIDIA Nemotron BI endpoint unavailable, checking fallback:', nemErr);
  }

  // 2. Secondary Fallback: Gemini direct if key supplied
  const apiKey = (overrideApiKey || process.env.GEMINI_API_KEY || process.env.API_KEY || '').trim();

  if (!apiKey || apiKey === 'undefined' || apiKey.length < 10) {
    return { text: buildLocalBiResponse(prompt, snapshot), engine: 'local-bi' };
  }

  try {
    const recentHistory = history
      .slice(-6)
      .map((m) => `${m.role === 'user' ? 'Utilisateur' : 'Analyste BI'}: ${m.content}`)
      .join('\n\n');

    const systemInstruction = `Tu es l'Analyste BI & Conseiller Direction IA officiel de SmartHosto SIH pour l'établissement "${snapshot.hospitalName}".
Règles strictes :
1. Appuie-toi EXCLUSIVEMENT sur les données JSON temps réel fournies ci-dessous. N'invente JAMAIS un chiffre ou un nom de patient/produit absent du JSON.
2. Réponds dans la langue de l'utilisateur (français par défaut), avec un ton professionnel, structuré et orienté décision (titres ##, sous-titres ###, listes à puces, montants en FCFA).
3. Quand l'utilisateur demande un rapport, un document ou une note de service, produis un document complet prêt à être exporté en PDF/Word avec : En-tête, Synthèse Exécutive, Chiffres Clés, Analyse par Service, Points de Vigilance et Recommandations Concrètes.
4. Utilisateur actuel : ${userName || 'Direction / Administrateur'}.`;

    const fullPrompt = `DONNÉES TEMPS RÉEL DE L'ÉTABLISSEMENT (JSON) :
${JSON.stringify(snapshot, null, 2)}

${recentHistory ? `HISTORIQUE DE LA CONVERSATION :\n${recentHistory}\n\n` : ''}DEMANDE DE L'UTILISATEUR :
${prompt}`;

    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(apiKey)}`;
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        system_instruction: { parts: [{ text: systemInstruction }] },
        contents: [{ role: 'user', parts: [{ text: fullPrompt }] }],
        generationConfig: { temperature: 0.3 },
      }),
    });

    if (res.ok) {
      const json = await res.json();
      const text = (json?.candidates?.[0]?.content?.parts?.[0]?.text || '').trim();
      if (text) {
        return { text, engine: 'gemini' };
      }
    }
    return { text: buildLocalBiResponse(prompt, snapshot), engine: 'local-bi' };
  } catch (err) {
    console.warn('Gemini BI Analyst fallback to local engine:', err);
    return { text: buildLocalBiResponse(prompt, snapshot), engine: 'local-bi' };
  }
}

export function exportBiReportToPdf(
  title: string,
  markdownText: string,
  hospitalName: string
): void {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 16;
  const maxWidth = pageWidth - margin * 2;

  // Institutional header bar
  doc.setFillColor(15, 23, 42);
  doc.rect(0, 0, pageWidth, 26, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.text(hospitalName || 'SmartHosto SIH', margin, 11);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.text(`Rapport Analytique BI IA • Généré le ${new Date().toLocaleString('fr-FR')}`, margin, 18);

  let y = 34;
  doc.setTextColor(15, 23, 42);

  const lines = markdownText.replace(/\*\*/g, '').replace(/`/g, '').split('\n');
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      y += 3;
      continue;
    }

    if (line.startsWith('## ')) {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(12);
      doc.setTextColor(30, 64, 175);
      const wrapped = doc.splitTextToSize(line.replace(/^##\s+/, ''), maxWidth);
      if (y + wrapped.length * 6 > pageHeight - 16) { doc.addPage(); y = 20; }
      doc.text(wrapped, margin, y);
      y += wrapped.length * 6 + 2;
    } else if (line.startsWith('### ')) {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(10.5);
      doc.setTextColor(15, 23, 42);
      const wrapped = doc.splitTextToSize(line.replace(/^###\s+/, ''), maxWidth);
      if (y + wrapped.length * 5.5 > pageHeight - 16) { doc.addPage(); y = 20; }
      doc.text(wrapped, margin, y);
      y += wrapped.length * 5.5 + 1.5;
    } else {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9.5);
      doc.setTextColor(51, 65, 85);
      const clean = line.startsWith('- ') ? `• ${line.slice(2)}` : line;
      const wrapped = doc.splitTextToSize(clean, maxWidth);
      if (y + wrapped.length * 4.8 > pageHeight - 16) { doc.addPage(); y = 20; }
      doc.text(wrapped, margin, y);
      y += wrapped.length * 4.8 + 1;
    }
  }

  const safeFile = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40) || 'rapport-bi';
  doc.save(`SmartHosto-${safeFile}-${new Date().toISOString().split('T')[0]}.pdf`);
}

export function exportBiReportToWord(
  title: string,
  markdownText: string,
  hospitalName: string
): void {
  const htmlBody = markdownText
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/^### (.*)$/gm, '<h3 style="color:#0f172a;margin-top:14px;">$1</h3>')
    .replace(/^## (.*)$/gm, '<h2 style="color:#1d4ed8;border-bottom:1px solid #cbd5e1;padding-bottom:4px;">$1</h2>')
    .replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>')
    .replace(/^- (.*)$/gm, '<li>$1</li>')
    .replace(/\n/g, '<br/>');

  const html = `<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"><title>${title}</title></head><body style="font-family:Calibri,Arial,sans-serif;color:#1e293b;line-height:1.5;padding:24px;">
    <div style="border-bottom:2px solid #1d4ed8;padding-bottom:10px;margin-bottom:18px;">
      <h1 style="margin:0;color:#0f172a;font-size:20px;">${hospitalName || 'SmartHosto SIH'}</h1>
      <p style="margin:4px 0 0;color:#64748b;font-size:12px;">Rapport Analytique BI IA • Généré le ${new Date().toLocaleString('fr-FR')}</p>
    </div>
    <div>${htmlBody}</div>
  </body></html>`;

  const blob = new Blob(['\ufeff', html], { type: 'application/msword' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  const safeFile = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40) || 'rapport-bi';
  a.download = `SmartHosto-${safeFile}-${new Date().toISOString().split('T')[0]}.doc`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
