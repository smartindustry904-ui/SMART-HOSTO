import { useState, useEffect, useMemo } from 'react';
import { collection, onSnapshot } from 'firebase/firestore';
import { db } from '../src/firebase';
import { belongsToTenant } from '../src/utils/tenant';

export type AdminModuleKey =
  | 'overview'
  | 'accueil'
  | 'consultation'
  | 'urgences'
  | 'hospitalisation'
  | 'maternite'
  | 'soins_infirmiers'
  | 'laboratoire'
  | 'pharmacie'
  | 'caisse'
  | 'comptabilite';

export type DashboardPeriod = 'today' | '7d' | '30d' | 'custom';

export interface DashboardKpi {
  label: string;
  value: string;
  sublabel: string;
  accent: 'blue' | 'emerald' | 'amber' | 'rose' | 'indigo' | 'teal' | 'violet';
  badge?: string;
}

export interface DashboardChartItem {
  name: string;
  value: number;
  secondary?: number;
  color?: string;
}

export interface DashboardTableColumn {
  key: string;
  label: string;
  align?: 'left' | 'right' | 'center';
}

export interface DashboardTableRow {
  id: string;
  cells: Record<string, string | number>;
  badge?: { text: string; tone: 'emerald' | 'amber' | 'rose' | 'blue' | 'slate' };
}

export interface DashboardViewModel {
  kpis: [DashboardKpi, DashboardKpi, DashboardKpi, DashboardKpi];
  chartTitle: string;
  chartSubtitle: string;
  chartValueSuffix?: string;
  chartData: DashboardChartItem[];
  tableTitle: string;
  tableSubtitle: string;
  columns: DashboardTableColumn[];
  rows: DashboardTableRow[];
  emptyMessage: string;
}

// Helper: safely parse any Firestore Timestamp / ISO string / YYYY-MM-DD date
function parseRecordDate(rec: any): Date | null {
  const candidates = [
    rec?.createdAt,
    rec?.created_at,
    rec?.date,
    rec?.date_paiement,
    rec?.timestamp,
    rec?.validatedAt,
    rec?.heure_execution,
    rec?.heure_prevue,
    rec?.admissionDate,
    rec?.date_admission,
    rec?.dischargeDate,
    rec?.updatedAt,
  ];
  for (const val of candidates) {
    if (!val) continue;
    if (typeof val === 'object' && typeof val.toDate === 'function') {
      const d = val.toDate();
      if (!isNaN(d.getTime())) return d;
    }
    if (val instanceof Date && !isNaN(val.getTime())) return val;
    if (typeof val === 'string' || typeof val === 'number') {
      const d = new Date(val);
      if (!isNaN(d.getTime())) return d;
    }
  }
  return null;
}

function fmtCFA(n: number): string {
  return `${Math.round(n || 0).toLocaleString('fr-FR')} F`;
}

function fmtTime(d: Date | null): string {
  if (!d) return '—';
  return d.toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
}

function num(v: any): number {
  const parsed = Number(v);
  return Number.isFinite(parsed) ? parsed : 0;
}

export function useAdminDashboardData(
  activeTenantId: string | null | undefined,
  activeModule: AdminModuleKey,
  period: DashboardPeriod,
  customStart: string,
  customEnd: string
) {
  const [dataMap, setDataMap] = useState<Record<string, any[]>>({});
  const [loadedCollections, setLoadedCollections] = useState<Record<string, boolean>>({});

  // Determine required collections for the active module
  const requiredCollections = useMemo(() => {
    const core = [
      'visites',
      'service_queues',
      'cashier_transactions',
      'payment_requests',
      'beds',
      'lab_requests',
      'pending_prescriptions',
      'emergency_patients',
      'pharmacy_inventory',
    ];
    const extras: Record<AdminModuleKey, string[]> = {
      overview: ['inpatient_records'],
      accueil: ['reception_visits', 'discharges', 'discharges_waiting', 'dettes_patient'],
      consultation: ['consultations', 'appointments'],
      urgences: ['hospitalisation_requests', 'triage_records'],
      hospitalisation: ['rooms', 'inpatient_records'],
      maternite: ['pregnancy_dossiers', 'cpn_visits', 'maternity_deliveries', 'maternity_admissions', 'lab_results'],
      soins_infirmiers: ['nursing_acts'],
      laboratoire: ['lab_results'],
      pharmacie: ['mouvements_stock'],
      caisse: [],
      comptabilite: ['expenses', 'hospital_users', 'supplier_payments'],
    };
    return Array.from(new Set([...core, ...(extras[activeModule] || [])]));
  }, [activeModule]);

  useEffect(() => {
    if (!activeTenantId) return;
    const unsubs: (() => void)[] = [];

    requiredCollections.forEach((colName) => {
      try {
        const unsub = onSnapshot(
          collection(db, colName),
          (snap) => {
            const docs = snap.docs
              .map((d) => ({ id: d.id, ...d.data() }))
              .filter((row) => belongsToTenant(row, activeTenantId));
            setDataMap((prev) => ({ ...prev, [colName]: docs }));
            setLoadedCollections((prev) => (prev[colName] ? prev : { ...prev, [colName]: true }));
          },
          () => {
            setDataMap((prev) => ({ ...prev, [colName]: prev[colName] || [] }));
            setLoadedCollections((prev) => (prev[colName] ? prev : { ...prev, [colName]: true }));
          }
        );
        unsubs.push(unsub);
      } catch {
        setLoadedCollections((prev) => ({ ...prev, [colName]: true }));
      }
    });

    return () => {
      unsubs.forEach((u) => {
        try { u(); } catch {}
      });
    };
  }, [activeTenantId, requiredCollections.join('|')]);

  const isLoading = useMemo(() => {
    if (!activeTenantId) return false;
    return requiredCollections.some((c) => !loadedCollections[c]);
  }, [activeTenantId, requiredCollections, loadedCollections]);

  // Date range bounds
  const { rangeStart, rangeEnd } = useMemo(() => {
    const now = new Date();
    const end = new Date(now);
    end.setHours(23, 59, 59, 999);
    const start = new Date(now);
    start.setHours(0, 0, 0, 0);

    if (period === '7d') {
      start.setDate(start.getDate() - 6);
    } else if (period === '30d') {
      start.setDate(start.getDate() - 29);
    } else if (period === 'custom') {
      if (customStart) {
        const cs = new Date(customStart);
        if (!isNaN(cs.getTime())) {
          cs.setHours(0, 0, 0, 0);
          start.setTime(cs.getTime());
        }
      }
      if (customEnd) {
        const ce = new Date(customEnd);
        if (!isNaN(ce.getTime())) {
          ce.setHours(23, 59, 59, 999);
          end.setTime(ce.getTime());
        }
      }
    }
    return { rangeStart: start, rangeEnd: end };
  }, [period, customStart, customEnd]);

  const inRange = (rec: any): boolean => {
    const d = parseRecordDate(rec);
    if (!d) return period === '30d';
    return d >= rangeStart && d <= rangeEnd;
  };

  // Build specialized ViewModel for the active module
  const viewModel: DashboardViewModel = useMemo(() => {
    const visites = dataMap.visites || [];
    const queues = dataMap.service_queues || [];
    const transactions = dataMap.cashier_transactions || [];
    const paymentRequests = dataMap.payment_requests || [];
    const beds = dataMap.beds || [];
    const rooms = dataMap.rooms || [];
    const labRequests = dataMap.lab_requests || [];
    const labResults = dataMap.lab_results || [];
    const prescriptions = dataMap.pending_prescriptions || [];
    const emergencyPatients = dataMap.emergency_patients || [];
    const inventory = dataMap.pharmacy_inventory || [];
    const inpatientRecords = dataMap.inpatient_records || [];
    const receptionVisits = dataMap.reception_visits || [];
    const discharges = dataMap.discharges || [];
    const dischargesWaiting = dataMap.discharges_waiting || [];
    const dettes = dataMap.dettes_patient || [];
    const consultations = dataMap.consultations || [];
    const appointments = dataMap.appointments || [];
    const hospRequests = dataMap.hospitalisation_requests || [];
    const pregnancyDossiers = dataMap.pregnancy_dossiers || [];
    const cpnVisits = dataMap.cpn_visits || [];
    const deliveries = dataMap.maternity_deliveries || [];
    const maternityAdmissions = dataMap.maternity_admissions || [];
    const nursingActs = dataMap.nursing_acts || [];
    const stockMoves = dataMap.mouvements_stock || [];
    const expenses = dataMap.expenses || [];
    const staff = dataMap.hospital_users || [];

    const periodTx = transactions.filter(inRange);
    const periodQueues = queues.filter(inRange);
    const periodLabs = labRequests.filter(inRange);
    const periodRx = prescriptions.filter(inRange);

    const occupiedBeds = beds.filter((b) => String(b.status || '').toUpperCase() === 'OCCUPIED' || b.occupied === true);
    const occPct = beds.length > 0 ? Math.round((occupiedBeds.length / beds.length) * 100) : 0;

    // ------------------------------------------------------------------
    // 1. VUE GÉNÉRALE
    // ------------------------------------------------------------------
    if (activeModule === 'overview') {
      const activeCycles = visites.filter((v) => !['CLOTURE', 'CLOTUREE', 'SORTI', 'CLOSED', 'TERMINE'].includes(String(v.statut || v.status || '').toUpperCase())).length
        || queues.filter((q) => !['done', 'completed', 'discharged', 'CLOTURE'].includes(String(q.status || '').toLowerCase())).length;

      const revenue = periodTx.reduce((s, t) => s + num(t.amountPaid ?? t.totalAmount ?? t.amount), 0);
      const pendingLabCount = labRequests.filter((l) => !['TERMINE', 'VALIDE', 'VALIDATED', 'COMPLETED'].includes(String(l.status || l.statut || '').toUpperCase())).length;
      const pendingRxCount = prescriptions.filter((p) => !['DELIVRE', 'DISPENSED', 'COMPLETED', 'ANNULE'].includes(String(p.status || p.statut || '').toUpperCase())).length;

      // Revenue by service / category
      const revByService: Record<string, number> = {};
      periodTx.forEach((t) => {
        const svc = t.service || t.department || t.category || 'Général';
        revByService[svc] = (revByService[svc] || 0) + num(t.amountPaid ?? t.totalAmount ?? t.amount);
      });
      const chartData: DashboardChartItem[] = Object.entries(revByService)
        .map(([name, value]) => ({ name: name.slice(0, 14), value: Math.round(value) }))
        .sort((a, b) => b.value - a.value)
        .slice(0, 6);

      // Critical live activities
      const criticalRows: DashboardTableRow[] = [];
      emergencyPatients
        .filter((e) => !['SORTI', 'DISCHARGED', 'CLOTURE'].includes(String(e.status || e.statut || '').toUpperCase()))
        .slice(0, 4)
        .forEach((e) => {
          criticalRows.push({
            id: `urg-${e.id}`,
            cells: {
              service: 'Urgences',
              detail: e.patientName || e.name || 'Patient Urgence',
              info: e.motif || e.triageLevel || 'Prise en charge active',
              date: fmtTime(parseRecordDate(e)),
            },
            badge: { text: String(e.triageLevel || 'ACTIF').toUpperCase(), tone: 'rose' },
          });
        });

      paymentRequests
        .filter((p) => ['EN_ATTENTE', 'PENDING', 'PARTIEL'].includes(String(p.status || p.statut || '').toUpperCase()))
        .slice(0, 4)
        .forEach((p) => {
          criticalRows.push({
            id: `pay-${p.id}`,
            cells: {
              service: 'Caisse',
              detail: p.patientName || 'Facture en attente',
              info: fmtCFA(num(p.remainingAmount ?? p.totalAmount ?? p.amount)),
              date: fmtTime(parseRecordDate(p)),
            },
            badge: { text: 'IMPAYÉ', tone: 'amber' },
          });
        });

      inventory
        .filter((m) => num(m.stock ?? m.quantity) <= num(m.minStock ?? m.seuilAlerte ?? 10))
        .slice(0, 4)
        .forEach((m) => {
          criticalRows.push({
            id: `stk-${m.id}`,
            cells: {
              service: 'Pharmacie',
              detail: m.name || m.nom || 'Article',
              info: `Stock: ${num(m.stock ?? m.quantity)}`,
              date: 'Seuil critique',
            },
            badge: { text: num(m.stock ?? m.quantity) === 0 ? 'RUPTURE' : 'STOCK BAS', tone: 'rose' },
          });
        });

      return {
        kpis: [
          { label: 'Cycles Patients Actifs', value: String(activeCycles), sublabel: `${periodQueues.length} passages sur la période`, accent: 'blue' },
          { label: 'Recettes Encaissées', value: fmtCFA(revenue), sublabel: `${periodTx.length} encaissements validés`, accent: 'emerald' },
          { label: 'Occupation des Lits', value: `${occupiedBeds.length} / ${beds.length}`, sublabel: `${occPct}% taux d'occupation global`, accent: 'indigo', badge: `${occPct}%` },
          { label: 'Actes & Examens en Attente', value: String(pendingLabCount + pendingRxCount), sublabel: `${pendingLabCount} Labo • ${pendingRxCount} Pharma`, accent: 'amber' },
        ],
        chartTitle: 'Répartition des Recettes par Service',
        chartSubtitle: 'Montants encaissés (CFA) sur la période',
        chartValueSuffix: ' F',
        chartData,
        tableTitle: 'Activités Critiques en Temps Réel',
        tableSubtitle: 'Urgences actives, impayés caisse & alertes stock',
        columns: [
          { key: 'service', label: 'Service' },
          { key: 'detail', label: 'Patient / Article' },
          { key: 'info', label: 'Détail' },
          { key: 'date', label: 'Horodatage', align: 'right' },
        ],
        rows: criticalRows.slice(0, 10),
        emptyMessage: 'Aucune activité critique en attente pour cet établissement.',
      };
    }

    // ------------------------------------------------------------------
    // 2. ACCUEIL
    // ------------------------------------------------------------------
    if (activeModule === 'accueil') {
      const admissions = receptionVisits.filter(inRange).length || periodQueues.length;
      const activeCycles = visites.filter((v) => !['CLOTURE', 'SORTI', 'CLOSED'].includes(String(v.statut || v.status || '').toUpperCase())).length
        || queues.filter((q) => !['done', 'discharged', 'completed'].includes(String(q.status || '').toLowerCase())).length;
      const validatedDischarges = discharges.filter(inRange).length;
      const unpaidExit = dettes.reduce((s, d) => s + num(d.montantRestant ?? d.amount ?? d.solde), 0);

      const orientMap: Record<string, number> = {};
      periodQueues.forEach((q) => {
        const svc = q.service || q.queueName || q.destination || 'Consultation';
        orientMap[svc] = (orientMap[svc] || 0) + 1;
      });
      const chartData = Object.entries(orientMap)
        .map(([name, value]) => ({ name: name.slice(0, 14), value }))
        .sort((a, b) => b.value - a.value)
        .slice(0, 6);

      const rows: DashboardTableRow[] = dischargesWaiting.slice(0, 10).map((dw) => ({
        id: dw.id,
        cells: {
          patient: dw.patientName || dw.name || 'Patient',
          service: dw.service || dw.originService || 'Hospitalisation',
          solde: fmtCFA(num(dw.unpaidAmount ?? dw.remainingAmount ?? 0)),
          date: fmtTime(parseRecordDate(dw)),
        },
        badge: {
          text: num(dw.unpaidAmount ?? dw.remainingAmount ?? 0) > 0 ? 'SOLDE DÛ' : 'PRÊT SORTIE',
          tone: num(dw.unpaidAmount ?? dw.remainingAmount ?? 0) > 0 ? 'amber' : 'emerald',
        },
      }));

      return {
        kpis: [
          { label: 'Admissions (Période)', value: String(admissions), sublabel: 'Enregistrements à l’accueil', accent: 'blue' },
          { label: 'Cycles Actifs en Cours', value: String(activeCycles), sublabel: 'Patients actuellement dans le circuit', accent: 'indigo' },
          { label: 'Sorties Admin Validées', value: String(validatedDischarges), sublabel: `${dischargesWaiting.length} en attente de sortie`, accent: 'emerald' },
          { label: 'Impayés en Sortie', value: fmtCFA(unpaidExit), sublabel: `${dettes.length} dossier(s) avec solde`, accent: 'rose' },
        ],
        chartTitle: 'Distribution des Orientations',
        chartSubtitle: 'Volume de patients orientés par service',
        chartData,
        tableTitle: 'Patients en Attente de Validation de Sortie',
        tableSubtitle: 'Contrôle administratif et financier avant sortie',
        columns: [
          { key: 'patient', label: 'Patient' },
          { key: 'service', label: 'Service d’origine' },
          { key: 'solde', label: 'Solde restant', align: 'right' },
          { key: 'date', label: 'Demande', align: 'right' },
        ],
        rows,
        emptyMessage: 'Aucun patient en attente de validation de sortie.',
      };
    }

    // ------------------------------------------------------------------
    // 3. CONSULTATION
    // ------------------------------------------------------------------
    if (activeModule === 'consultation') {
      const periodCons = consultations.filter(inRange);
      const closedCons = periodCons.filter((c) => ['TERMINE', 'CLOTURE', 'CLOTUREE', 'COMPLETED', 'CLOSED'].includes(String(c.status || c.statut || '').toUpperCase()));
      const waitingCons = queues.filter((q) => ['waiting', 'EN_ATTENTE', 'waiting_consultation'].includes(String(q.status || '')) && !String(q.service || '').toLowerCase().includes('urgence'));
      const periodAppts = appointments.filter(inRange);
      const honoredAppts = periodAppts.filter((a) => ['HONORE', 'COMPLETED', 'TERMINE', 'PRESENT'].includes(String(a.status || a.statut || '').toUpperCase()));
      const rdvPct = periodAppts.length > 0 ? Math.round((honoredAppts.length / periodAppts.length) * 100) : 0;
      const prescribedTotal = periodRx.length + periodLabs.length;

      const byDoctor: Record<string, number> = {};
      periodCons.forEach((c) => {
        const docName = c.doctorName || c.medecin || c.practitionerName || 'Praticien';
        byDoctor[docName] = (byDoctor[docName] || 0) + 1;
      });
      const chartData = Object.entries(byDoctor)
        .map(([name, value]) => ({ name: name.slice(0, 14), value }))
        .sort((a, b) => b.value - a.value)
        .slice(0, 6);

      const rows: DashboardTableRow[] = periodCons.slice(0, 10).map((c) => ({
        id: c.id,
        cells: {
          patient: c.patientName || 'Patient',
          medecin: c.doctorName || c.medecin || '—',
          motif: c.diagnostic || c.motif || 'Consultation clinique',
          date: fmtTime(parseRecordDate(c)),
        },
        badge: {
          text: String(c.status || c.statut || 'EN COURS').toUpperCase(),
          tone: ['TERMINE', 'CLOTURE', 'COMPLETED'].includes(String(c.status || c.statut || '').toUpperCase()) ? 'emerald' : 'blue',
        },
      }));

      return {
        kpis: [
          { label: 'Consultations Clôturées', value: String(closedCons.length), sublabel: `${periodCons.length} consultations totales`, accent: 'emerald' },
          { label: 'Patients en Salle d’Attente', value: String(waitingCons.length), sublabel: 'File active consultation', accent: 'amber' },
          { label: 'Rendez-vous Honorés', value: `${rdvPct}%`, sublabel: `${honoredAppts.length} / ${periodAppts.length} RDV`, accent: 'indigo' },
          { label: 'Ordonnances & Labos Prescrits', value: String(prescribedTotal), sublabel: `${periodRx.length} Ordo • ${periodLabs.length} Labo`, accent: 'blue' },
        ],
        chartTitle: 'Activité par Médecin',
        chartSubtitle: 'Nombre de consultations sur la période',
        chartData,
        tableTitle: 'Consultations Récentes',
        tableSubtitle: 'Suivi clinique et statut de clôture',
        columns: [
          { key: 'patient', label: 'Patient' },
          { key: 'medecin', label: 'Médecin' },
          { key: 'motif', label: 'Diagnostic / Motif' },
          { key: 'date', label: 'Date', align: 'right' },
        ],
        rows,
        emptyMessage: 'Aucune consultation enregistrée sur cette période.',
      };
    }

    // ------------------------------------------------------------------
    // 4. URGENCES
    // ------------------------------------------------------------------
    if (activeModule === 'urgences') {
      const periodUrg = emergencyPatients.filter(inRange);
      const redCases = periodUrg.filter((e) => {
        const lvl = String(e.triageLevel || e.gravite || e.priority || '').toUpperCase();
        return lvl.includes('ROUGE') || lvl.includes('CRITIQUE') || lvl.includes('RED') || lvl === '1' || lvl === 'P1';
      });
      const transfersHosp = hospRequests.filter((h) => inRange(h) && String(h.originService || h.source || '').toLowerCase().includes('urgence')).length
        || periodUrg.filter((e) => String(e.orientation || e.status || '').toLowerCase().includes('hosp')).length;

      // Average handling time in minutes if timestamps available
      const durations = periodUrg
        .map((e) => {
          const t1 = parseRecordDate({ createdAt: e.createdAt || e.admissionTime });
          const t2 = parseRecordDate({ createdAt: e.takenAt || e.firstCareAt || e.updatedAt });
          if (t1 && t2 && t2 > t1) return Math.round((t2.getTime() - t1.getTime()) / 60000);
          return null;
        })
        .filter((x): x is number => x !== null && x < 720);
      const avgDelay = durations.length > 0 ? `${Math.round(durations.reduce((a, b) => a + b, 0) / durations.length)} min` : '—';

      const triageCounts: Record<string, number> = { 'Tri Rouge': 0, 'Tri Orange': 0, 'Tri Jaune': 0, 'Tri Vert': 0 };
      periodUrg.forEach((e) => {
        const lvl = String(e.triageLevel || e.gravite || e.priority || '').toUpperCase();
        if (lvl.includes('ROUGE') || lvl.includes('CRITIQUE') || lvl === 'P1') triageCounts['Tri Rouge']++;
        else if (lvl.includes('ORANGE') || lvl.includes('URGENT') || lvl === 'P2') triageCounts['Tri Orange']++;
        else if (lvl.includes('JAUNE') || lvl === 'P3') triageCounts['Tri Jaune']++;
        else triageCounts['Tri Vert']++;
      });
      const chartData: DashboardChartItem[] = [
        { name: 'Tri Rouge', value: triageCounts['Tri Rouge'], color: '#ef4444' },
        { name: 'Tri Orange', value: triageCounts['Tri Orange'], color: '#f97316' },
        { name: 'Tri Jaune', value: triageCounts['Tri Jaune'], color: '#eab308' },
        { name: 'Tri Vert', value: triageCounts['Tri Vert'], color: '#10b981' },
      ];

      const activeUrg = emergencyPatients.filter((e) => !['SORTI', 'DISCHARGED', 'CLOTURE'].includes(String(e.status || e.statut || '').toUpperCase()));
      const rows: DashboardTableRow[] = activeUrg.slice(0, 10).map((e) => ({
        id: e.id,
        cells: {
          patient: e.patientName || e.name || 'Patient',
          gravite: String(e.triageLevel || e.gravite || 'Standard'),
          motif: e.motif || e.reason || 'Urgence médicale',
          date: fmtTime(parseRecordDate(e)),
        },
        badge: {
          text: String(e.status || e.statut || 'EN COURS').toUpperCase(),
          tone: String(e.triageLevel || '').toUpperCase().includes('ROUGE') ? 'rose' : 'amber',
        },
      }));

      return {
        kpis: [
          { label: 'Patients Admis aux Urgences', value: String(periodUrg.length), sublabel: `${activeUrg.length} dossier(s) actifs`, accent: 'rose' },
          { label: 'Cas Critiques / Tri Rouge', value: String(redCases.length), sublabel: 'Priorité vitale immédiate', accent: 'rose' },
          { label: 'Transferts Hospitalisation', value: String(transfersHosp), sublabel: 'Orientations vers séjour', accent: 'indigo' },
          { label: 'Délai Moyen Prise en Charge', value: avgDelay, sublabel: 'Temps d’attente initial moyen', accent: 'amber' },
        ],
        chartTitle: 'Répartition par Niveau de Gravité',
        chartSubtitle: 'Distribution du triage aux urgences',
        chartData,
        tableTitle: 'Dossiers Urgences Actifs',
        tableSubtitle: 'Patients actuellement en box ou surveillance',
        columns: [
          { key: 'patient', label: 'Patient' },
          { key: 'gravite', label: 'Triage' },
          { key: 'motif', label: 'Motif' },
          { key: 'date', label: 'Arrivée', align: 'right' },
        ],
        rows,
        emptyMessage: 'Aucun dossier actif aux urgences actuellement.',
      };
    }

    // ------------------------------------------------------------------
    // 5. HOSPITALISATION
    // ------------------------------------------------------------------
    if (activeModule === 'hospitalisation') {
      const availBeds = beds.length - occupiedBeds.length;
      const activeInpatients = inpatientRecords.filter((r) => ['admitted', 'ADMITTED', 'EN_COURS', 'HOSPITALISE'].includes(String(r.status || r.statut || '')));
      const stayDays = activeInpatients.map((r) => {
        const adm = parseRecordDate({ createdAt: r.admissionDate || r.date_admission || r.createdAt });
        if (!adm) return 1;
        return Math.max(1, Math.ceil((Date.now() - adm.getTime()) / 86400000));
      });
      const avgStay = stayDays.length > 0 ? `${(stayDays.reduce((a, b) => a + b, 0) / stayDays.length).toFixed(1)} j` : '0 j';
      const generatedFees = activeInpatients.reduce((s, r) => s + num(r.totalStayCost ?? r.totalFees ?? (num(r.dailyRate || r.tarif_journalier) * Math.max(1, num(r.daysStayed || 1)))), 0);

      const roomTierMap: Record<string, { occ: number; total: number }> = {};
      beds.forEach((b) => {
        const room = rooms.find((rm) => rm.id === b.roomId || rm.name === b.roomName);
        const tier = b.roomType || room?.type || room?.standing || 'Standard';
        if (!roomTierMap[tier]) roomTierMap[tier] = { occ: 0, total: 0 };
        roomTierMap[tier].total++;
        if (String(b.status || '').toUpperCase() === 'OCCUPIED' || b.occupied === true) roomTierMap[tier].occ++;
      });
      const chartData: DashboardChartItem[] = Object.entries(roomTierMap).map(([name, st]) => ({
        name: name.slice(0, 14),
        value: st.total > 0 ? Math.round((st.occ / st.total) * 100) : 0,
      }));

      const rows: DashboardTableRow[] = activeInpatients.slice(0, 10).map((r) => {
        const adm = parseRecordDate({ createdAt: r.admissionDate || r.date_admission || r.createdAt });
        const days = adm ? Math.max(1, Math.ceil((Date.now() - adm.getTime()) / 86400000)) : 1;
        const rate = num(r.dailyRate ?? r.tarif_journalier ?? 0);
        const total = num(r.totalStayCost ?? r.totalFees ?? rate * days);
        return {
          id: r.id,
          cells: {
            patient: r.patientName || 'Patient',
            lit: `${r.roomName || r.chambre || 'Chambre'} • ${r.bedName || r.lit || 'Lit'}`,
            jours: `${days} j`,
            frais: fmtCFA(total),
          },
          badge: { text: r.roomType || 'HOSPITALISÉ', tone: 'indigo' },
        };
      });

      return {
        kpis: [
          { label: 'Lits Occupés / Disponibles', value: `${occupiedBeds.length} / ${availBeds}`, sublabel: `${beds.length} lits configurés (${occPct}%)`, accent: 'indigo' },
          { label: 'Patients Hospitalisés', value: String(activeInpatients.length), sublabel: 'Séjours en cours', accent: 'blue' },
          { label: 'Durée Moyenne de Séjour', value: avgStay, sublabel: 'Séjours actifs', accent: 'teal' },
          { label: 'Frais Hospitalisation Générés', value: fmtCFA(generatedFees), sublabel: 'Cumul pro-rata séjours actifs', accent: 'emerald' },
        ],
        chartTitle: 'Occupation par Standing de Chambre',
        chartSubtitle: 'Taux d’occupation (%) par catégorie',
        chartValueSuffix: '%',
        chartData,
        tableTitle: 'Patients Hospitalisés & Frais Cumulés',
        tableSubtitle: 'Suivi des lits occupés et facturation séjour',
        columns: [
          { key: 'patient', label: 'Patient' },
          { key: 'lit', label: 'Chambre / Lit' },
          { key: 'jours', label: 'Séjour', align: 'center' },
          { key: 'frais', label: 'Frais Cumulés', align: 'right' },
        ],
        rows,
        emptyMessage: 'Aucun patient actuellement hospitalisé.',
      };
    }

    // ------------------------------------------------------------------
    // 6. MATERNITÉ
    // ------------------------------------------------------------------
    if (activeModule === 'maternite') {
      const activeCPN = pregnancyDossiers.filter((p) => !['CLOTURE', 'TERMINE', 'CLOSED'].includes(String(p.status || p.statut || '').toUpperCase()));
      const periodDeliveries = deliveries.filter(inRange);
      const matBeds = beds.filter((b) => String(b.service || b.department || b.ward || '').toLowerCase().includes('mat'));
      const matBedsOcc = matBeds.filter((b) => String(b.status || '').toUpperCase() === 'OCCUPIED' || b.occupied === true);
      const prenatalLabs = labResults.filter((lr) => inRange(lr) && (String(lr.originService || lr.service || '').toLowerCase().includes('mat') || String(lr.examName || '').toLowerCase().includes('prénat')));

      const cpnCount = cpnVisits.filter(inRange).length || activeCPN.length;
      const suitesCount = maternityAdmissions.filter((m) => String(m.phase || m.status || '').toLowerCase().includes('suite') || String(m.phase || '').toLowerCase().includes('post')).length;
      const chartData: DashboardChartItem[] = [
        { name: 'Suivi CPN', value: cpnCount, color: '#ec4899' },
        { name: 'Accouchements', value: periodDeliveries.length, color: '#8b5cf6' },
        { name: 'Suites couches', value: suitesCount, color: '#14b8a6' },
      ];

      const rows: DashboardTableRow[] = activeCPN.slice(0, 10).map((p) => ({
        id: p.id,
        cells: {
          patiente: p.patientName || p.name || 'Patiente',
          terme: p.gestationalAge || p.sa ? `${p.gestationalAge || p.sa} SA` : '—',
          suivi: p.riskLevel || p.risque || 'Suivi standard',
          date: fmtTime(parseRecordDate(p)),
        },
        badge: {
          text: String(p.status || p.phase || 'CPN ACTIVE').toUpperCase(),
          tone: String(p.riskLevel || '').toLowerCase().includes('haut') ? 'rose' : 'emerald',
        },
      }));

      return {
        kpis: [
          { label: 'Grossesses Suivies (CPN)', value: String(activeCPN.length), sublabel: `${cpnVisits.filter(inRange).length} visites CPN sur période`, accent: 'violet' },
          { label: 'Accouchements (Période)', value: String(periodDeliveries.length), sublabel: 'Salle d’accouchement', accent: 'emerald' },
          { label: 'Lits Maternité Occupés', value: `${matBedsOcc.length} / ${matBeds.length}`, sublabel: 'Hospitalisation obstétricale', accent: 'blue' },
          { label: 'Bilans Prénatals Validés', value: String(prenatalLabs.length), sublabel: 'Résultats labo maternité', accent: 'teal' },
        ],
        chartTitle: 'Répartition Activité Maternité',
        chartSubtitle: 'CPN vs Accouchements vs Suites de couches',
        chartData,
        tableTitle: 'Suivis Actifs en Maternité',
        tableSubtitle: 'Patientes suivies en CPN et obstétrique',
        columns: [
          { key: 'patiente', label: 'Patiente' },
          { key: 'terme', label: 'Terme (SA)', align: 'center' },
          { key: 'suivi', label: 'Niveau de risque' },
          { key: 'date', label: 'Dernière MAJ', align: 'right' },
        ],
        rows,
        emptyMessage: 'Aucun suivi actif en maternité pour cet établissement.',
      };
    }

    // ------------------------------------------------------------------
    // 7. SOINS INFIRMIERS
    // ------------------------------------------------------------------
    if (activeModule === 'soins_infirmiers') {
      const periodActs = nursingActs.filter(inRange);
      const doneActs = periodActs.filter((a) => ['FAIT', 'DONE', 'COMPLETED', 'EXECUTE'].includes(String(a.statut || a.status || '').toUpperCase()));
      const pendingOrLate = periodActs.filter((a) => !['FAIT', 'DONE', 'COMPLETED', 'EXECUTE', 'ANNULE'].includes(String(a.statut || a.status || '').toUpperCase()));
      const onTimeCount = doneActs.filter((a) => !a.isLate && !a.enRetard && a.slaStatus !== 'LATE').length;
      const slaPct = doneActs.length > 0 ? Math.round((onTimeCount / doneActs.length) * 100) : 100;
      const recalculated = periodActs.filter((a) => Boolean(a.recalculatedFromLate || a.planningRecalcule)).length;

      const byNurse: Record<string, number> = {};
      doneActs.forEach((a) => {
        const nurse = a.executedBy || a.infirmier || a.nurseName || 'Infirmier(ère)';
        byNurse[nurse] = (byNurse[nurse] || 0) + 1;
      });
      const chartData = Object.entries(byNurse)
        .map(([name, value]) => ({ name: name.slice(0, 14), value }))
        .sort((a, b) => b.value - a.value)
        .slice(0, 6);

      const rows: DashboardTableRow[] = periodActs.slice(0, 10).map((a) => {
        const isDone = ['FAIT', 'DONE', 'COMPLETED', 'EXECUTE'].includes(String(a.statut || a.status || '').toUpperCase());
        const isLate = Boolean(a.isLate || a.enRetard || a.slaStatus === 'LATE');
        return {
          id: a.id,
          cells: {
            patient: a.patientName || 'Patient',
            soin: a.actName || a.label || a.soin || 'Soin infirmier',
            agent: a.executedBy || a.infirmier || '—',
            heure: fmtTime(parseRecordDate(a)),
          },
          badge: {
            text: isDone ? (isLate ? 'FAIT (RETARD)' : 'FAIT • SLA OK') : 'EN ATTENTE',
            tone: isDone ? (isLate ? 'amber' : 'emerald') : 'blue',
          },
        };
      });

      return {
        kpis: [
          { label: 'Soins Exécutés (FAIT)', value: String(doneActs.length), sublabel: `${periodActs.length} actes planifiés`, accent: 'emerald' },
          { label: 'Soins en Attente / Retard', value: String(pendingOrLate.length), sublabel: 'Tâches infirmières ouvertes', accent: 'amber' },
          { label: 'Taux de Ponctualité SLA', value: `${slaPct}%`, sublabel: `${onTimeCount} / ${doneActs.length} dans les délais`, accent: 'teal' },
          { label: 'Plannings Recalculés', value: String(recalculated), sublabel: 'Recalcul cascade après retard', accent: 'indigo' },
        ],
        chartTitle: 'Actes Exécutés par Infirmier(ère)',
        chartSubtitle: 'Volume de soins validés sur la période',
        chartData,
        tableTitle: 'Soins Infirmiers Récents & SLA',
        tableSubtitle: 'Traçabilité d’exécution et ponctualité',
        columns: [
          { key: 'patient', label: 'Patient' },
          { key: 'soin', label: 'Acte de soin' },
          { key: 'agent', label: 'Exécuté par' },
          { key: 'heure', label: 'Horodatage', align: 'right' },
        ],
        rows,
        emptyMessage: 'Aucun soin infirmier enregistré sur cette période.',
      };
    }

    // ------------------------------------------------------------------
    // 8. LABORATOIRE
    // ------------------------------------------------------------------
    if (activeModule === 'laboratoire') {
      const validated = periodLabs.filter((l) => ['TERMINE', 'VALIDE', 'VALIDATED', 'COMPLETED'].includes(String(l.status || l.statut || '').toUpperCase()));
      const pending = periodLabs.filter((l) => !['TERMINE', 'VALIDE', 'VALIDATED', 'COMPLETED', 'ANNULE'].includes(String(l.status || l.statut || '').toUpperCase()));

      const valDurations = validated
        .map((l) => {
          const t1 = parseRecordDate({ createdAt: l.createdAt || l.prescribedAt });
          const t2 = parseRecordDate({ createdAt: l.validatedAt || l.completedAt || l.updatedAt });
          if (t1 && t2 && t2 > t1) return Math.round((t2.getTime() - t1.getTime()) / 60000);
          return null;
        })
        .filter((x): x is number => x !== null && x < 2880);
      const avgVal = valDurations.length > 0 ? `${Math.round(valDurations.reduce((a, b) => a + b, 0) / valDurations.length)} min` : '—';

      const topExams: Record<string, number> = {};
      periodLabs.forEach((l) => {
        const name = l.examName || l.testName || l.label || 'Analyse';
        topExams[name] = (topExams[name] || 0) + 1;
      });
      const chartData = Object.entries(topExams)
        .map(([name, value]) => ({ name: name.slice(0, 14), value }))
        .sort((a, b) => b.value - a.value)
        .slice(0, 6);

      const rows: DashboardTableRow[] = periodLabs.slice(0, 10).map((l) => {
        const isDone = ['TERMINE', 'VALIDE', 'VALIDATED', 'COMPLETED'].includes(String(l.status || l.statut || '').toUpperCase());
        return {
          id: l.id,
          cells: {
            patient: l.patientName || 'Patient',
            examen: l.examName || l.testName || 'Examen Labo',
            laborantin: l.validatedBy || l.technicianName || l.laborantin || '—',
            date: fmtTime(parseRecordDate(l)),
          },
          badge: { text: isDone ? 'TERMINÉ' : 'EN ATTENTE', tone: isDone ? 'emerald' : 'amber' },
        };
      });

      return {
        kpis: [
          { label: 'Examens Prescrits', value: String(periodLabs.length), sublabel: 'Demandes sur la période', accent: 'blue' },
          { label: 'Résultats Validés (TERMINÉ)', value: String(validated.length), sublabel: 'Disponibles dans le DME', accent: 'emerald' },
          { label: 'Examens en Attente', value: String(pending.length), sublabel: 'Prélèvement / analyse en cours', accent: 'amber' },
          { label: 'Délai Moyen Validation', value: avgVal, sublabel: 'Prescription → Validation', accent: 'indigo' },
        ],
        chartTitle: 'Top Examens Demandés',
        chartSubtitle: 'Analyses les plus prescrites sur la période',
        chartData,
        tableTitle: 'Suivi des Validations par Laborantin',
        tableSubtitle: 'Traçabilité des examens biologiques',
        columns: [
          { key: 'patient', label: 'Patient' },
          { key: 'examen', label: 'Examen' },
          { key: 'laborantin', label: 'Laborantin' },
          { key: 'date', label: 'Horodatage', align: 'right' },
        ],
        rows,
        emptyMessage: 'Aucune demande d’examen laboratoire sur cette période.',
      };
    }

    // ------------------------------------------------------------------
    // 9. PHARMACIE
    // ------------------------------------------------------------------
    if (activeModule === 'pharmacie') {
      const delivered = periodRx.filter((p) => ['DELIVRE', 'DISPENSED', 'COMPLETED', 'SERVI'].includes(String(p.status || p.statut || '').toUpperCase()));
      const dispValue = delivered.reduce((s, p) => s + num(p.totalAmount ?? p.amount ?? 0), 0)
        || periodTx.filter((t) => String(t.service || t.category || '').toLowerCase().includes('pharm')).reduce((s, t) => s + num(t.amountPaid ?? t.totalAmount ?? t.amount), 0);
      const lowStock = inventory.filter((m) => num(m.stock ?? m.quantity) <= num(m.minStock ?? m.seuilAlerte ?? 10));
      const periodMoves = stockMoves.filter(inRange);
      const consumablesDeducted = periodMoves.filter((mv) => String(mv.type || '').toUpperCase().includes('SORTIE') || num(mv.quantite ?? mv.quantity) < 0)
        .reduce((s, mv) => s + Math.abs(num(mv.quantite ?? mv.quantity ?? 1)), 0);

      const consumedMap: Record<string, number> = {};
      periodMoves.forEach((mv) => {
        const label = mv.productName || mv.itemName || mv.nom || 'Article';
        consumedMap[label] = (consumedMap[label] || 0) + Math.abs(num(mv.quantite ?? mv.quantity ?? 1));
      });
      const chartData = Object.entries(consumedMap)
        .map(([name, value]) => ({ name: name.slice(0, 14), value }))
        .sort((a, b) => b.value - a.value)
        .slice(0, 6);

      const rows: DashboardTableRow[] = lowStock.slice(0, 10).map((m) => {
        const qty = num(m.stock ?? m.quantity);
        const min = num(m.minStock ?? m.seuilAlerte ?? 10);
        return {
          id: m.id,
          cells: {
            produit: m.name || m.nom || 'Produit',
            categorie: m.category || m.categorie || 'Médicament',
            stock: `${qty} / seuil ${min}`,
            prix: fmtCFA(num(m.price ?? m.unitPrice ?? 0)),
          },
          badge: { text: qty === 0 ? 'RUPTURE' : 'SEUIL BAS', tone: qty === 0 ? 'rose' : 'amber' },
        };
      });

      return {
        kpis: [
          { label: 'Ordonnances Délivrées', value: String(delivered.length), sublabel: `${periodRx.length} ordonnances reçues`, accent: 'teal' },
          { label: 'Valeur Dispensation', value: fmtCFA(dispValue), sublabel: 'Médicaments & produits servis', accent: 'emerald' },
          { label: 'Produits en Stock Critique', value: String(lowStock.length), sublabel: `${inventory.length} références suivies`, accent: 'rose' },
          { label: 'Consommables Déduits', value: String(consumablesDeducted), sublabel: 'Sorties automatiques & stock', accent: 'blue' },
        ],
        chartTitle: 'Top Médicaments & Consommables',
        chartSubtitle: 'Unités consommées / sorties de stock',
        chartData,
        tableTitle: 'Alertes de Rupture & Seuil Bas',
        tableSubtitle: 'Articles nécessitant un réapprovisionnement',
        columns: [
          { key: 'produit', label: 'Produit' },
          { key: 'categorie', label: 'Catégorie' },
          { key: 'stock', label: 'Stock actuel', align: 'center' },
          { key: 'prix', label: 'Prix unit.', align: 'right' },
        ],
        rows,
        emptyMessage: 'Aucune alerte de rupture ou de seuil critique en pharmacie.',
      };
    }

    // ------------------------------------------------------------------
    // 10. CAISSE
    // ------------------------------------------------------------------
    if (activeModule === 'caisse') {
      const totalCollected = periodTx.reduce((s, t) => s + num(t.amountPaid ?? t.totalAmount ?? t.amount), 0);
      const pendingReqs = paymentRequests.filter((p) => ['EN_ATTENTE', 'PENDING', 'PARTIEL'].includes(String(p.status || p.statut || '').toUpperCase()));
      const pendingAmount = pendingReqs.reduce((s, p) => s + num(p.remainingAmount ?? p.totalAmount ?? p.amount), 0);
      const exonereTotal = periodTx.reduce((s, t) => s + num(t.exemptionAmount ?? t.exoneration ?? (t.isExempt ? num(t.totalAmount) : 0)), 0);

      const byCashier: Record<string, number> = {};
      periodTx.forEach((t) => {
        const agent = t.cashierName || t.agentName || t.createdByName || t.encaissePar || 'Caissier(ère)';
        byCashier[agent] = (byCashier[agent] || 0) + num(t.amountPaid ?? t.totalAmount ?? t.amount);
      });
      const chartData = Object.entries(byCashier)
        .map(([name, value]) => ({ name: name.slice(0, 14), value: Math.round(value) }))
        .sort((a, b) => b.value - a.value)
        .slice(0, 6);

      const rows: DashboardTableRow[] = periodTx.slice(0, 10).map((t) => ({
        id: t.id,
        cells: {
          patient: t.patientName || 'Patient',
          agent: t.cashierName || t.agentName || t.createdByName || '—',
          mode: t.paymentMethod || t.modePaiement || 'Espèces',
          montant: fmtCFA(num(t.amountPaid ?? t.totalAmount ?? t.amount)),
        },
        badge: { text: 'RÉGLÉE', tone: 'emerald' },
      }));

      return {
        kpis: [
          { label: 'Total Encaissé', value: fmtCFA(totalCollected), sublabel: `${periodTx.length} transactions encaissées`, accent: 'emerald' },
          { label: 'En Attente Caisse', value: fmtCFA(pendingAmount), sublabel: `${pendingReqs.length} facture(s) ouverte(s)`, accent: 'amber' },
          { label: 'Total Exonéré', value: fmtCFA(exonereTotal), sublabel: 'Remises & prises en charge', accent: 'violet' },
          { label: 'Factures Réglées', value: String(periodTx.length), sublabel: 'Traçabilité agent active', accent: 'blue' },
        ],
        chartTitle: 'Encaissements par Caissier(ère)',
        chartSubtitle: 'Montants encaissés (CFA) par agent',
        chartValueSuffix: ' F',
        chartData,
        tableTitle: 'Dernières Factures Encaissées',
        tableSubtitle: 'Traçabilité complète patient, mode & agent',
        columns: [
          { key: 'patient', label: 'Patient' },
          { key: 'agent', label: 'Caissier(ère)' },
          { key: 'mode', label: 'Mode' },
          { key: 'montant', label: 'Montant', align: 'right' },
        ],
        rows,
        emptyMessage: 'Aucun encaissement enregistré sur cette période.',
      };
    }

    // ------------------------------------------------------------------
    // 11. COMPTABILITÉ
    // ------------------------------------------------------------------
    const globalRevenue = periodTx.reduce((s, t) => s + num(t.amountPaid ?? t.totalAmount ?? t.amount), 0);
    const periodExpenses = expenses.filter(inRange);
    const totalExpenses = periodExpenses.reduce((s, e) => s + num(e.amount ?? e.montant), 0);
    const payrollBase = staff.reduce((s, u) => s + num(u.baseSalary ?? u.salaireBase ?? u.salary ?? 0), 0);
    const netBalance = globalRevenue - totalExpenses;

    const chartData: DashboardChartItem[] = [
      { name: 'Recettes', value: Math.round(globalRevenue), color: '#10b981' },
      { name: 'Dépenses', value: Math.round(totalExpenses), color: '#f43f5e' },
      { name: 'Masse Sal.', value: Math.round(payrollBase), color: '#6366f1' },
      { name: 'Solde Net', value: Math.round(Math.max(0, netBalance)), color: '#0ea5e9' },
    ];

    const rows: DashboardTableRow[] = [
      ...periodExpenses.slice(0, 6).map((e) => ({
        id: `exp-${e.id}`,
        cells: {
          libelle: e.description || e.label || e.category || 'Dépense',
          type: e.category || 'Charge',
          date: fmtTime(parseRecordDate(e)),
          montant: `- ${fmtCFA(num(e.amount ?? e.montant))}`,
        },
        badge: { text: 'DÉPENSE', tone: 'rose' as const },
      })),
      ...periodTx.slice(0, 4).map((t) => ({
        id: `rev-${t.id}`,
        cells: {
          libelle: t.patientName ? `Recette • ${t.patientName}` : 'Encaissement caisse',
          type: t.service || 'Recette',
          date: fmtTime(parseRecordDate(t)),
          montant: `+ ${fmtCFA(num(t.amountPaid ?? t.totalAmount ?? t.amount))}`,
        },
        badge: { text: 'RECETTE', tone: 'emerald' as const },
      })),
    ];

    return {
      kpis: [
        { label: 'Recettes Globales', value: fmtCFA(globalRevenue), sublabel: `${periodTx.length} encaissements`, accent: 'emerald' },
        { label: 'Dépenses & Charges', value: fmtCFA(totalExpenses), sublabel: `${periodExpenses.length} écritures de charge`, accent: 'rose' },
        { label: 'Masse Salariale Base', value: fmtCFA(payrollBase), sublabel: `${staff.length} personnel(s) actif(s)`, accent: 'indigo' },
        { label: 'Solde Net Période', value: fmtCFA(netBalance), sublabel: netBalance >= 0 ? 'Excédent opérationnel' : 'Déficit période', accent: netBalance >= 0 ? 'blue' : 'rose' },
      ],
      chartTitle: 'Comparatif Recettes vs Dépenses',
      chartSubtitle: 'Synthèse financière globale (CFA)',
      chartValueSuffix: ' F',
      chartData,
      tableTitle: 'Écritures Comptables & Charges',
      tableSubtitle: 'Dernières recettes encaissées et dépenses enregistrées',
      columns: [
        { key: 'libelle', label: 'Libellé' },
        { key: 'type', label: 'Catégorie' },
        { key: 'date', label: 'Date', align: 'right' },
        { key: 'montant', label: 'Montant', align: 'right' },
      ],
      rows,
      emptyMessage: 'Aucune écriture comptable enregistrée sur cette période.',
    };
  }, [dataMap, activeModule, rangeStart, rangeEnd, period]);

  return { viewModel, isLoading };
}
