import React, { useState, useEffect, useMemo } from 'react';
import { 
  Heart, Activity, Thermometer, Scale, Stethoscope, 
  AlertCircle, CheckCircle, Clock, Search, ArrowRight, 
  User, CheckCircle2, AlertTriangle, ChevronRight, Zap, RefreshCw, X,
  LayoutDashboard, ShieldAlert, FileText, Check, BedDouble, Syringe, Plus, Droplets, Filter, History, Loader2
} from 'lucide-react';
import { db, sanitizeData } from '../src/firebase';
import { collection, doc, setDoc, updateDoc, getDoc, getDocs, query, where, onSnapshot, orderBy, limit } from 'firebase/firestore';
import { Patient, User as UserType, NurseSubMenu, PaymentRequest } from '../types';
import Inpatient from './Inpatient';
import { MicroHeader } from '../components/common/MicroHeader';
import { useSettings } from '../hooks/useSettings';
import { getActiveTenantId, belongsToTenant, stampTenantData } from '../src/utils/tenant';
import { UniversalHospitalisationModal } from '../components/common/UniversalHospitalisationModal';
import { VoiceDictationButton } from '../components/VoiceDictationButton';
import { deductConsumablesForAct } from '../src/utils/consumablesStock';
import { PaymentStatusBadge } from '../src/components/PaymentStatusBadge';
import { resolvePaymentBadgeStatus } from '../src/utils/visitCycle';
import { isBedOccupe, recalculateLateCareSchedule } from '../src/utils/hospitalisation';
import { offlineDb } from '../src/offline/offlineDb';

interface SoinsInfirmiersProps {
  user?: UserType;
  globalWaitingQueue?: any[];
  setGlobalWaitingQueue?: React.Dispatch<React.SetStateAction<any[]>>;
  paymentRequests?: PaymentRequest[];
  setPaymentRequests?: React.Dispatch<React.SetStateAction<PaymentRequest[]>>;
  activeTab: NurseSubMenu;
  setActiveTab: (tab: NurseSubMenu) => void;
  onBackToDashboard: () => void;
  theme?: 'light' | 'dark';
}

export const SoinsInfirmiers: React.FC<SoinsInfirmiersProps> = ({
  user,
  globalWaitingQueue = [],
  setGlobalWaitingQueue,
  paymentRequests = [],
  setPaymentRequests,
  activeTab = 'dashboard',
  setActiveTab,
  onBackToDashboard,
  theme = 'light'
}) => {
  const { establishment } = useSettings();
  const activeTenantId = useMemo(() => getActiveTenantId(user, establishment), [user, establishment]);

  const [searchFilter, setSearchFilter] = useState('');
  const [activePatient, setActivePatient] = useState<any | null>(null);
  const [showHospitalisationModal, setShowHospitalisationModal] = useState(false);
  const [earlyExecModalAct, setEarlyExecModalAct] = useState<any | null>(null);
  const [earlyExecReason, setEarlyExecReason] = useState('');
  const [validationModalAct, setValidationModalAct] = useState<any | null>(null);
  const [validationExecTime, setValidationExecTime] = useState('');
  const [validationNotes, setValidationNotes] = useState('');
  const [validationEarlyReason, setValidationEarlyReason] = useState('');
  const [occupiedBeds, setOccupiedBeds] = useState<any[]>([]);
  const [collapsedBedGroups, setCollapsedBedGroups] = useState<Record<string, boolean>>({});
  const [hospSearchQuery, setHospSearchQuery] = useState('');
  const [unifiedOriginFilter, setUnifiedOriginFilter] = useState<'ALL' | 'HOSPITALISATION' | 'URGENCES' | 'CONSULTATION_ACCUEIL'>('ALL');
  const [hospSlaFilter, setHospSlaFilter] = useState<'ALL' | 'OVERDUE' | 'IMMINENT' | 'UPCOMING' | 'DONE'>('ALL');
  const [hospTimeFilter, setHospTimeFilter] = useState('');
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [triageHistory, setTriageHistory] = useState<any[]>([]);
  const [historySearch, setHistorySearch] = useState('');
  const [selectedDate, setSelectedDate] = useState('');

  // Vitals form state for active patient
  const [vitals, setVitals] = useState({
    bpSys: 120,
    bpDia: 80,
    heartRate: 75,
    pulse: 75,
    respRate: 18,
    spo2: 98,
    temp: 37.0,
    height: 170,
    weight: 70,
    waistCirc: 85,
    bloodGlucose: 1.0,
    painScore: 0,
    glasgowScore: 15,
    clinicalNotes: ''
  });

  // Nursing care queue (Receive-Only Execution Queue) state
  const [nursingActs, setNursingActs] = useState<any[]>([]);
  const [selectedActForExecution, setSelectedActForExecution] = useState<any | null>(null);
  const [selectedActDetail, setSelectedActDetail] = useState<{ act: any; group: any } | null>(null);
  const [executionNotes, setExecutionNotes] = useState('');
  const [isExecutingAct, setIsExecutingAct] = useState(false);
  const [soinSearchQuery, setSoinSearchQuery] = useState('');
  const [soinStatusFilter, setSoinStatusFilter] = useState<'ALL' | 'PENDING' | 'DONE'>('PENDING');
  const [soinOriginFilter, setSoinOriginFilter] = useState<'ALL' | 'URGENCES' | 'CONSULTATION' | 'ACCUEIL'>('ALL');
  const [hospitalStaffMap, setHospitalStaffMap] = useState<Record<string, string>>({});
  const [hospitalPatientsMap, setHospitalPatientsMap] = useState<Record<string, string>>({});
  const [historySubView, setHistorySubView] = useState<'soins' | 'triages'>('soins');
  const [historyNurseFilter, setHistoryNurseFilter] = useState<string>('ALL');

  // Hydrate & subscribe to complete hospital staff directory (online + IndexedDB offline cache)
  // so Historique resolves EVERY executing nurse (Infirmier 1, 2, 3, etc.) accurately.
  useEffect(() => {
    let cancelled = false;

    const indexStaffList = (list: any[]) => {
      const next: Record<string, string> = {};
      list.forEach((u: any) => {
        if (!u) return;
        const displayName = String(u.name || u.fullName || u.username || u.email || '').trim();
        if (!displayName) return;
        if (u.id) next[String(u.id)] = displayName;
        if (u.uid) next[String(u.uid)] = displayName;
        if (u.username) next[String(u.username).toLowerCase()] = displayName;
        if (u.email) next[String(u.email).toLowerCase()] = displayName;
      });
      if (user?.id) {
        const selfName = String(user.name || user.username || user.email || '').trim();
        if (selfName) {
          next[String(user.id)] = selfName;
          if (user.username) next[String(user.username).toLowerCase()] = selfName;
        }
      }
      return next;
    };

    // 1. Immediate offline IndexedDB hydration
    offlineDb.user_permissions
      .where('hospital_id')
      .equals(activeTenantId)
      .toArray()
      .then((rows) => {
        if (cancelled) return;
        const usersFromCache = rows
          .filter((r) => r.source_collection === 'hospital_users' || r.data?.username || r.data?.role)
          .map((r) => ({ id: r.id, ...r.data }));
        if (usersFromCache.length > 0) {
          setHospitalStaffMap((prev) => ({ ...prev, ...indexStaffList(usersFromCache) }));
        }
      })
      .catch(() => {});

    // 2. Live Firestore staff directory for active hospital_id
    const unsubUsers = onSnapshot(
      collection(db, 'hospital_users'),
      (snap) => {
        if (cancelled) return;
        const tenantUsers = snap.docs
          .map((d) => ({ id: d.id, ...d.data() }))
          .filter((u: any) => belongsToTenant(u, activeTenantId));
        setHospitalStaffMap((prev) => ({ ...prev, ...indexStaffList(tenantUsers) }));
        // Refresh IndexedDB offline cache for offline parity
        if (tenantUsers.length > 0) {
          const nowIso = new Date().toISOString();
          offlineDb.user_permissions
            .bulkPut(
              tenantUsers.map((u: any) => ({
                pk: `${activeTenantId}::${u.id}`,
                id: String(u.id),
                hospital_id: activeTenantId,
                source_collection: 'hospital_users',
                updated_at: nowIso,
                data: u,
              }))
            )
            .catch(() => {});
        }
      },
      (err) => console.warn('Error listening to hospital_users in SoinsInfirmiers:', err)
    );

    return () => {
      cancelled = true;
      unsubUsers();
    };
  }, [activeTenantId, user?.id, user?.name]);

  // Hydrate & subscribe to hospital patients map so older triage/care records without inline patientName resolve cleanly
  useEffect(() => {
    let cancelled = false;

    const indexPatients = (list: any[]) => {
      const next: Record<string, string> = {};
      list.forEach((p: any) => {
        if (!p) return;
        const fullName = `${p.lastName || ''} ${p.firstName || ''}`.trim() || String(p.name || p.patientName || '').trim();
        if (!fullName || fullName.toLowerCase() === 'undefined undefined') return;
        if (p.id) next[String(p.id)] = fullName;
        if (p.dmeId) next[String(p.dmeId)] = fullName;
      });
      return next;
    };

    offlineDb.patients
      .where('hospital_id')
      .equals(activeTenantId)
      .toArray()
      .then((rows) => {
        if (cancelled) return;
        if (rows.length > 0) {
          setHospitalPatientsMap((prev) => ({ ...prev, ...indexPatients(rows.map((r) => ({ id: r.id, ...r.data }))) }));
        }
      })
      .catch(() => {});

    const unsubPatients = onSnapshot(
      collection(db, 'patients'),
      (snap) => {
        if (cancelled) return;
        const tenantPatients = snap.docs
          .map((d) => ({ id: d.id, ...d.data() }))
          .filter((p: any) => belongsToTenant(p, activeTenantId));
        setHospitalPatientsMap((prev) => ({ ...prev, ...indexPatients(tenantPatients) }));
      },
      (err) => console.warn('Error listening to patients in SoinsInfirmiers:', err)
    );

    return () => {
      cancelled = true;
      unsubPatients();
    };
  }, [activeTenantId]);

  const resolveHistoryPatientName = (rec: any): string => {
    const rawName = String(rec?.patientName || '').trim();
    if (rawName && !rawName.toLowerCase().includes('undefined')) return rawName;
    const lookupIds = [rec?.patientId, rec?.patientDme, rec?.dmeId].filter(Boolean).map(String);
    for (const id of lookupIds) {
      if (hospitalPatientsMap[id]) return hospitalPatientsMap[id];
    }
    const queueMatch = (globalWaitingQueue || []).find(
      (q: any) => lookupIds.includes(String(q.id || '')) || lookupIds.includes(String(q.patientId || ''))
    );
    if (queueMatch) {
      const qName = `${queueMatch.lastName || ''} ${queueMatch.firstName || ''}`.trim();
      if (qName) return qName;
    }
    return lookupIds[0] ? `Patient (${lookupIds[0].slice(-6)})` : 'Patient';
  };

  const resolveHistoryNurseName = (rec: any): string => {
    const idCandidates = [
      rec?.executed_by_user_id,
      rec?.executedById,
      rec?.nurseId,
      rec?.practitionerId,
      rec?.cloturedById,
      rec?.triagedById,
      rec?.createdById,
    ]
      .filter(Boolean)
      .map(String);

    for (const staffId of idCandidates) {
      if (hospitalStaffMap[staffId]) return hospitalStaffMap[staffId];
      if (hospitalStaffMap[staffId.toLowerCase()]) return hospitalStaffMap[staffId.toLowerCase()];
    }

    const nameCandidates = [
      rec?.executedBy,
      rec?.nurseName,
      rec?.practitionerName,
      rec?.completedBy,
      rec?.cloturedBy,
      rec?.triagedBy,
      rec?.createdBy,
    ];
    for (const candidate of nameCandidates) {
      const clean = String(candidate || '').trim();
      if (clean && clean !== '--' && !clean.toLowerCase().includes('undefined')) {
        // Also upgrade username/email into full staff name if present in hospitalStaffMap
        return hospitalStaffMap[clean.toLowerCase()] || clean;
      }
    }
    return '--';
  };

  // Listen to ALL triage history records for this hospital_id (no cross-tenant limit truncation)
  useEffect(() => {
    try {
      const q = query(collection(db, 'triage_records'), orderBy('createdAt', 'desc'));
      const unsubscribe = onSnapshot(q, (snapshot) => {
        const records = snapshot.docs
          .map(doc => ({ id: doc.id, ...doc.data() }))
          .filter(r => belongsToTenant(r, activeTenantId));
        setTriageHistory(records);
      }, (err) => {
        console.warn("Error listening to triage_records:", err);
      });
      return () => unsubscribe();
    } catch (e) {
      console.error("Error setting up triage_records listener:", e);
    }
  }, [activeTenantId]);

  // Listen to ALL nursing care acts for this hospital_id (not filtered by logged-in nurse & no cross-tenant limit truncation)
  useEffect(() => {
    try {
      const q = query(collection(db, 'nursing_acts'), orderBy('createdAt', 'desc'));
      const unsubscribe = onSnapshot(q, (snapshot) => {
        const acts = snapshot.docs
          .map(doc => ({ id: doc.id, ...doc.data() }))
          .filter(a => belongsToTenant(a, activeTenantId));
        setNursingActs(acts);
      }, (err) => {
        console.warn("Error listening to nursing_acts:", err);
      });
      return () => unsubscribe();
    } catch (e) {
      console.error("Error setting up nursing_acts listener:", e);
    }
  }, [activeTenantId]);

  // Listen to occupied beds so Soins Hospitalisation is strictly isolated to patients currently in an OCCUPÉ bed
  useEffect(() => {
    const unsubscribe = onSnapshot(collection(db, 'beds'), (snapshot) => {
      const list = snapshot.docs
        .map(d => ({ id: d.id, ...d.data() }))
        .filter((b: any) => belongsToTenant(b, activeTenantId) && isBedOccupe(b.status));
      setOccupiedBeds(list);
    }, (err) => {
      console.warn("Error listening to occupied beds:", err);
    });
    return () => unsubscribe();
  }, [activeTenantId]);

  // Refresh current time every 30s for live SLA color-coding
  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 30000);
    return () => clearInterval(timer);
  }, []);

  // Filter patients waiting for triage or direct nursing care
  const waitingTriageList = useMemo(() => {
    return (globalWaitingQueue || []).filter(q => {
      if (q.status === 'waiting_triage') return true;
      const s = (q.service || '').toLowerCase();
      const m = (q.motif || '').toLowerCase();
      const ml = (q.motifLabel || '').toLowerCase();
      const sid = (q.serviceId || '');
      const isSoin = s.includes('soin') || s.includes('infirm') || m.includes('soin') || ml.includes('soin') || ml.includes('pansement') || ml.includes('injection') || sid.includes('INFIRMIER');
      return isSoin && (q.status === 'waiting' || q.status === 'waiting_triage');
    });
  }, [globalWaitingQueue]);

  // Patients triaged today
  const triagedTodayList = useMemo(() => {
    const today = new Date().toISOString().split('T')[0];
    return triageHistory.filter(t => t.createdAt?.startsWith(today));
  }, [triageHistory]);

  // Critical alerts count today
  const criticalCount = useMemo(() => {
    return triagedTodayList.filter(t => t.priority === 'critique').length;
  }, [triagedTodayList]);

  const urgentCount = useMemo(() => {
    return triagedTodayList.filter(t => t.priority === 'urgent').length;
  }, [triagedTodayList]);

  const isNursingActPaid = (act: any): boolean => {
    if (!act) return false;
    const pSt = String(act.paymentStatus || act.payment_status || '').toUpperCase();
    if (act.isPaid === true || ['PAID', 'PAYE', 'PAYÉ', 'SOLDE', 'SOLDÉ'].includes(pSt)) {
      return true;
    }
    if (!Array.isArray(paymentRequests) || paymentRequests.length === 0) return false;
    const paidStatuses = new Set(['PAID', 'PAYE', 'PAYÉ', 'SOLDE', 'SOLDÉ', 'DELIVERED']);
    if (act.paymentRequestId) {
      const matchedPr = paymentRequests.find((p: any) => p.id === act.paymentRequestId);
      if (matchedPr && paidStatuses.has(String(matchedPr.status || '').toUpperCase())) {
        return true;
      }
    }
    const actPid = String(act.patientId || '').trim();
    const actDme = String(act.patientDme || '').trim();
    const actLabel = String(act.actName || act.careName || act.actType || act.name || '').trim().toLowerCase();
    return paymentRequests.some((p: any) => {
      if (!paidStatuses.has(String(p.status || '').toUpperCase())) return false;
      const pidMatch =
        (actPid && p.patientId === actPid) ||
        (actDme && p.patientId === actDme);
      if (!pidMatch) return false;
      if (act.visite_id && p.visite_id && act.visite_id === p.visite_id) {
        const pType = String(p.type || '').toUpperCase();
        if (pType.includes('SOIN') || pType.includes('INFIRM') || pType === 'HOSPITALISATION') return true;
      }
      if (!actLabel) return false;
      return Array.isArray(p.items) && p.items.some((it: any) => {
        const itName = String(it?.name || it?.libelle || '').toLowerCase();
        return itName.includes(actLabel) || actLabel.includes(itName.replace(/^soin\s*infirmier\s*:\s*/i, '').trim());
      });
    });
  };

  const hasExplicitSchedule = (act: any): boolean => {
    if (act?.scheduledAt && !isNaN(new Date(act.scheduledAt).getTime())) return true;
    const rawTime = String(act?.scheduledTime || '').trim();
    return /(\d{1,2})[:hH](\d{2})/.test(rawTime);
  };

  const getActScheduledMs = (act: any): number => {
    if (act?.scheduledAt) {
      const parsed = new Date(act.scheduledAt).getTime();
      if (!isNaN(parsed)) return parsed;
    }
    const rawTime = String(act?.scheduledTime || '').trim();
    const timeMatch = rawTime.match(/(\d{1,2})[:hH](\d{2})/);
    if (timeMatch) {
      const hh = Number(timeMatch[1]);
      const mm = Number(timeMatch[2]);
      const rawDate = String(act?.scheduledDate || act?.date || '').trim();
      let year: number, month: number, day: number;
      if (/^\d{4}-\d{2}-\d{2}$/.test(rawDate)) {
        const [y, m, d] = rawDate.split('-').map(Number);
        year = y; month = m - 1; day = d;
      } else if (/^\d{2}\/\d{2}\/\d{4}$/.test(rawDate)) {
        const [d, m, y] = rawDate.split('/').map(Number);
        year = y; month = m - 1; day = d;
      } else {
        const now = new Date();
        year = now.getFullYear(); month = now.getMonth(); day = now.getDate();
      }
      return new Date(year, month, day, hh, mm, 0, 0).getTime();
    }
    if (act?.createdAt) {
      const createdMs = new Date(act.createdAt).getTime();
      if (!isNaN(createdMs)) return createdMs;
    }
    return Number.MAX_SAFE_INTEGER;
  };

  // Nursing care acts counters (strictly isolated to active hospitalisation_id / OCCUPÉ beds, zero walk-in/triage leakage)
  const hospitalisationActs = useMemo(() => {
    const occupiedBedIds = new Set(occupiedBeds.map((b: any) => b.id).filter(Boolean));
    const occupiedPatientIds = new Set(occupiedBeds.map((b: any) => b.patientId).filter(Boolean));
    const occupiedHospIds = new Set(
      occupiedBeds.map((b: any) => b.hospitalisation_id || b.inpatientRecordId).filter(Boolean)
    );
    const blockedSources = new Set(['URGENCES', 'ACCUEIL', 'CONSULTATION', 'MATERNITE']);

    return nursingActs
      .filter(a => {
        const src = String(a.source || '').toUpperCase().trim();
        const org = String(a.origin || '').toUpperCase().trim();
        if (blockedSources.has(src) || blockedSources.has(org)) return false;

        const isInpatientOrigin =
          src === 'HOSPITALISATION' ||
          org === 'HOSPITALISATION' ||
          Boolean(a.hospitalisation_id) ||
          Boolean(a.inpatientRecordId);
        if (!isInpatientOrigin) return false;

        const hospId = a.hospitalisation_id || a.inpatientRecordId;
        return (
          (a.bedId && occupiedBedIds.has(a.bedId)) ||
          (a.patientId && occupiedPatientIds.has(a.patientId)) ||
          (hospId && occupiedHospIds.has(hospId))
        );
      })
      .sort((a, b) => getActScheduledMs(a) - getActScheduledMs(b));
  }, [nursingActs, occupiedBeds]);

  // Unified Patient-Grouped Care Aggregator across ALL Modules (Hospitalisation, Urgences, Consultation, Accueil)
  const resolveActOrigin = (act: any, matchedBed: any): {
    code: 'HOSPITALISATION' | 'URGENCES' | 'CONSULTATION' | 'ACCUEIL';
    badge: string;
    shortTag: string;
    badgeStyle: string;
  } => {
    const src = String(act.source || act.origin || act.sourceModule || '').toUpperCase();
    if (matchedBed || src.includes('HOSP') || act.hospitalisation_id || act.inpatientRecordId || act.bedId) {
      const roomLabel = matchedBed?.roomName || act.roomName || 'Chambre';
      const bedLabel = matchedBed?.name || act.bedName || 'Lit';
      return {
        code: 'HOSPITALISATION',
        badge: `🛏️ Hospitalisation — ${roomLabel} / ${bedLabel}`,
        shortTag: '🛏️ Hosp',
        badgeStyle: 'bg-purple-100 text-purple-800 border-purple-200',
      };
    }
    if (src.includes('URG')) {
      return {
        code: 'URGENCES',
        badge: '🚨 Urgences',
        shortTag: '🚨 Urg',
        badgeStyle: 'bg-rose-100 text-rose-800 border-rose-200',
      };
    }
    if (src.includes('ACCUEIL') || src.includes('RECEPT')) {
      return {
        code: 'ACCUEIL',
        badge: '🏥 Accueil',
        shortTag: '🏥 Accueil',
        badgeStyle: 'bg-teal-100 text-teal-800 border-teal-200',
      };
    }
    return {
      code: 'CONSULTATION',
      badge: '🩺 Consultation',
      shortTag: '🩺 Consult',
      badgeStyle: 'bg-blue-100 text-blue-800 border-blue-200',
    };
  };

  const groupedHospitalisationPatients = useMemo(() => {
    const groups = new Map<
      string,
      {
        groupKey: string;
        locationLabel: string;
        originBadgeStyle: string;
        origins: Set<'HOSPITALISATION' | 'URGENCES' | 'CONSULTATION' | 'ACCUEIL'>;
        patientName: string;
        patientId: string;
        patientDme: string;
        pendingTasks: any[];
        completedTodayTasks: any[];
        overdueCount: number;
        imminentCount: number;
        upcomingCount: number;
      }
    >();

    const todayStr = new Date().toISOString().split('T')[0];

    nursingActs.forEach((act) => {
      const matchedBed = occupiedBeds.find(
        (b: any) =>
          (act.bedId && b.id === act.bedId) ||
          (act.patientId && b.patientId === act.patientId)
      );
      const originInfo = resolveActOrigin(act, matchedBed);
      const patientName = matchedBed?.patientName || act.patientName || 'Patient';
      const patientDme = matchedBed?.patientDossier || act.patientDme || act.dmeId || act.patientId || '';
      const rawPid = String(matchedBed?.patientId || act.patientId || act.patientDme || act.visite_id || act.patientName || act.id);
      const groupKey = rawPid.replace(/^(PAT|DME)-/i, 'CANON-');

      if (!groups.has(groupKey)) {
        groups.set(groupKey, {
          groupKey,
          locationLabel: originInfo.badge,
          originBadgeStyle: originInfo.badgeStyle,
          origins: new Set([originInfo.code]),
          patientName,
          patientId: matchedBed?.patientId || act.patientId || '',
          patientDme,
          pendingTasks: [],
          completedTodayTasks: [],
          overdueCount: 0,
          imminentCount: 0,
          upcomingCount: 0,
        });
      }

      const grp = groups.get(groupKey)!;
      grp.origins.add(originInfo.code);
      if (originInfo.code === 'HOSPITALISATION') {
        grp.locationLabel = originInfo.badge;
        grp.originBadgeStyle = originInfo.badgeStyle;
      }

      const enrichedAct = { ...act, _originInfo: originInfo };
      const st = String(act.status || '').toUpperCase();
      const isDone = st === 'FAIT' || st === 'REALISE' || st === 'RÉALISÉ';
      if (isDone) {
        const execDay = String(act.completedAt || act.executedAt || act.updatedAt || '').split('T')[0];
        if (!execDay || execDay === todayStr) {
          grp.completedTodayTasks.push(enrichedAct);
        }
      } else if (st !== 'ANNULE' && st !== 'CANCELLED') {
        grp.pendingTasks.push(enrichedAct);
        if (hasExplicitSchedule(act)) {
          const schedMs = getActScheduledMs(act);
          const diffMin = schedMs !== Number.MAX_SAFE_INTEGER ? (schedMs - nowMs) / 60000 : 999;
          if (diffMin <= 0) grp.overdueCount += 1;
          else if (diffMin <= 30) grp.imminentCount += 1;
          else grp.upcomingCount += 1;
        } else {
          grp.upcomingCount += 1;
        }
      }
    });

    return Array.from(groups.values())
      .filter((g) => g.pendingTasks.length > 0)
      .sort((a, b) => {
        if (b.overdueCount !== a.overdueCount) return b.overdueCount - a.overdueCount;
        if (b.imminentCount !== a.imminentCount) return b.imminentCount - a.imminentCount;
        if (b.pendingTasks.length !== a.pendingTasks.length) return b.pendingTasks.length - a.pendingTasks.length;
        const aNext = a.pendingTasks[0] ? getActScheduledMs(a.pendingTasks[0]) : Number.MAX_SAFE_INTEGER;
        const bNext = b.pendingTasks[0] ? getActScheduledMs(b.pendingTasks[0]) : Number.MAX_SAFE_INTEGER;
        return aNext - bNext;
      });
  }, [nursingActs, occupiedBeds, nowMs]);

  const filteredHospitalisationPatients = useMemo(() => {
    const term = hospSearchQuery.trim().toLowerCase();
    const timeFilter = hospTimeFilter.trim();
    return groupedHospitalisationPatients.filter((g) => {
      if (term) {
        const matchesTerm =
          g.patientName.toLowerCase().includes(term) ||
          g.patientDme.toLowerCase().includes(term) ||
          g.patientId.toLowerCase().includes(term) ||
          g.locationLabel.toLowerCase().includes(term);
        if (!matchesTerm) return false;
      }
      if (unifiedOriginFilter === 'HOSPITALISATION' && !g.origins.has('HOSPITALISATION')) return false;
      if (unifiedOriginFilter === 'URGENCES' && !g.origins.has('URGENCES')) return false;
      if (unifiedOriginFilter === 'CONSULTATION_ACCUEIL' && !g.origins.has('CONSULTATION') && !g.origins.has('ACCUEIL')) return false;

      if (hospSlaFilter === 'OVERDUE' && g.overdueCount === 0) return false;
      if (hospSlaFilter === 'IMMINENT' && g.imminentCount === 0) return false;
      if (hospSlaFilter === 'UPCOMING' && g.upcomingCount === 0) return false;
      if (hospSlaFilter === 'DONE' && g.completedTodayTasks.length === 0) return false;

      if (timeFilter) {
        const hasMatchingTime = g.pendingTasks.some((act) => {
          const st = String(act.scheduledTime || '').trim();
          return st === timeFilter || st.startsWith(timeFilter.slice(0, 2) + ':');
        });
        if (!hasMatchingTime) return false;
      }
      return true;
    });
  }, [groupedHospitalisationPatients, hospSearchQuery, unifiedOriginFilter, hospSlaFilter, hospTimeFilter]);

  const pendingHospActsCount = useMemo(() => {
    return hospitalisationActs.filter(a => a.status !== 'FAIT' && a.status !== 'REALISE').length;
  }, [hospitalisationActs]);

  const pendingActsCount = useMemo(() => {
    return nursingActs.filter(a => a.status === 'EN ATTENTE' || !a.status).length;
  }, [nursingActs]);

  const urgPendingCount = useMemo(() => {
    return nursingActs.filter(a => (a.source === 'URGENCES' || a.priority === 'HIGH') && a.status !== 'FAIT').length;
  }, [nursingActs]);

  const accueilPendingCount = useMemo(() => {
    return nursingActs.filter(a => (a.source === 'ACCUEIL' || a.origin === 'ACCUEIL') && a.status !== 'FAIT').length;
  }, [nursingActs]);

  const consultPendingCount = useMemo(() => {
    return nursingActs.filter(a => a.source !== 'URGENCES' && a.source !== 'ACCUEIL' && a.origin !== 'ACCUEIL' && a.priority !== 'HIGH' && a.status !== 'FAIT').length;
  }, [nursingActs]);

  const doneActsCount = useMemo(() => {
    return nursingActs.filter(a => a.status === 'FAIT').length;
  }, [nursingActs]);

  const filteredQueue = useMemo(() => {
    if (!searchFilter.trim()) return waitingTriageList;
    const term = searchFilter.toLowerCase();
    return waitingTriageList.filter(p => 
      (p.lastName && p.lastName.toLowerCase().includes(term)) ||
      (p.firstName && p.firstName.toLowerCase().includes(term)) ||
      (p.patientId && p.patientId.toLowerCase().includes(term)) ||
      (p.dmeId && p.dmeId.toLowerCase().includes(term)) ||
      (p.motifLabel && p.motifLabel.toLowerCase().includes(term)) ||
      (p.speciality && p.speciality.toLowerCase().includes(term))
    );
  }, [waitingTriageList, searchFilter]);

  // Dynamic calculated BMI
  const computedBMI = useMemo(() => {
    if (vitals.height > 0 && vitals.weight > 0) {
      const hM = vitals.height / 100;
      return parseFloat((vitals.weight / (hM * hM)).toFixed(1));
    }
    return 0;
  }, [vitals.height, vitals.weight]);

  const getBmiCategory = (bmi: number) => {
    if (bmi === 0) return { label: 'Non calculé', color: 'text-slate-400' };
    if (bmi < 18.5) return { label: 'Insuffisance pondérale', color: 'text-amber-500' };
    if (bmi < 25) return { label: 'Poids normal', color: 'text-emerald-500' };
    if (bmi < 30) return { label: 'Surpoids', color: 'text-amber-600' };
    return { label: 'Obésité', color: 'text-rose-600' };
  };

  // Algorithmic Triage Engine
  const assessPriority = useMemo(() => {
    const alerts: string[] = [];
    let priority: 'normal' | 'urgent' | 'critique' = 'normal';

    // 1. Critical Red Flags (Priority: CRITIQUE - Rouge)
    if (vitals.spo2 && vitals.spo2 < 90) {
      priority = 'critique';
      alerts.push('SpO2 critique (< 90%)');
    }
    if (vitals.bpSys && vitals.bpSys < 85) {
      priority = 'critique';
      alerts.push('Hypotension sévère (PAS < 85 mmHg)');
    }
    if (vitals.bpSys && vitals.bpSys >= 200) {
      priority = 'critique';
      alerts.push('Crise hypertensive sévère (PAS >= 200 mmHg)');
    }
    if (vitals.heartRate && (vitals.heartRate < 40 || vitals.heartRate > 140)) {
      priority = 'critique';
      alerts.push('Trouble du rythme critique (FC < 40 ou > 140 bpm)');
    }
    if (vitals.respRate && (vitals.respRate < 8 || vitals.respRate > 32)) {
      priority = 'critique';
      alerts.push('Détresse respiratoire (FR < 8 ou > 32/min)');
    }
    if (vitals.temp && (vitals.temp > 40.0 || vitals.temp < 35.0)) {
      priority = 'critique';
      alerts.push('Température extrême (< 35°C ou > 40°C)');
    }
    if (vitals.glasgowScore && vitals.glasgowScore < 12) {
      priority = 'critique';
      alerts.push('Trouble sévère de la conscience (Glasgow < 12)');
    }

    // 2. Urgent Yellow Flags (Priority: URGENT - Orange if not already critique)
    if (priority !== 'critique') {
      if (vitals.spo2 && vitals.spo2 >= 90 && vitals.spo2 <= 94) {
        priority = 'urgent';
        alerts.push('Hypoxie modérée (SpO2 90-94%)');
      }
      if (vitals.bpSys && ((vitals.bpSys >= 160 && vitals.bpSys < 200) || (vitals.bpSys >= 85 && vitals.bpSys < 95))) {
        priority = 'urgent';
        alerts.push('Tension instable (PAS 160-199 ou 85-94)');
      }
      if (vitals.heartRate && ((vitals.heartRate >= 110 && vitals.heartRate <= 140) || (vitals.heartRate >= 45 && vitals.heartRate < 55))) {
        priority = 'urgent';
        alerts.push('Tachycardie / Bradycardie (FC 110-140 ou 45-54 bpm)');
      }
      if (vitals.temp && (vitals.temp >= 38.8 && vitals.temp <= 40.0)) {
        priority = 'urgent';
        alerts.push('Hyperthermie marquée (38.8°C - 40°C)');
      }
      if (vitals.painScore && vitals.painScore >= 7) {
        priority = 'urgent';
        alerts.push(`Douleur intense (EVA: ${vitals.painScore}/10)`);
      }
    }

    return { priority, alerts };
  }, [vitals]);

  const handleSelectPatientForTriage = (patient: any) => {
    setActivePatient(patient);
    // Auto-clear from Accueil waiting room immediately on "Prendre en charge"
    (async () => {
      try {
        const pids = [patient.patientId, patient.id, patient.dmeId].filter(Boolean);
        for (const pid of pids) {
          const snap = await getDocs(query(collection(db, 'service_queues'), where('patientId', '==', pid)));
          snap.docs.forEach(d => {
            updateDoc(doc(db, 'service_queues', d.id), {
              takenInCharge: true,
              attente_module: 'EN_COURS',
              calledAt: new Date().toISOString()
            }).catch(() => {});
          });
        }
      } catch {}
    })();
    if (patient.vitals) {
      setVitals(prev => ({
        ...prev,
        ...patient.vitals,
        bpSys: patient.vitals.bpSys || (patient.vitals.bp ? parseInt(patient.vitals.bp.split('/')[0]) : 120),
        bpDia: patient.vitals.bpDia || (patient.vitals.bp ? parseInt(patient.vitals.bp.split('/')[1]) : 80),
        temp: patient.vitals.temp || 37.0,
        height: patient.vitals.height || 170,
        weight: patient.vitals.weight || 70,
        spo2: patient.vitals.spo2 || 98,
        pulse: patient.vitals.pulse || 75,
        heartRate: patient.vitals.heartRate || patient.vitals.pulse || 75
      }));
    } else {
      setVitals({
        bpSys: 120,
        bpDia: 80,
        heartRate: 75,
        pulse: 75,
        respRate: 18,
        spo2: 98,
        temp: 37.0,
        height: 170,
        weight: 70,
        waistCirc: 85,
        bloodGlucose: 1.0,
        painScore: 0,
        glasgowScore: 15,
        clinicalNotes: ''
      });
    }
  };

  // The core transfer action: moves patient from waiting_triage to waiting in doctor's queue
  const handleTransferToDoctor = async () => {
    if (!activePatient) return;
    setIsSubmitting(true);
    try {
      const today = new Date();
      const nurseName = user?.name || user?.email || 'Infirmier(ère) de Triage';

      const finalVitalsData = {
        bpSys: vitals.bpSys,
        bpDia: vitals.bpDia,
        bp: `${vitals.bpSys}/${vitals.bpDia}`,
        heartRate: vitals.heartRate,
        pulse: vitals.pulse,
        respRate: vitals.respRate,
        spo2: vitals.spo2,
        temp: vitals.temp,
        height: vitals.height,
        weight: vitals.weight,
        waistCirc: vitals.waistCirc,
        bmi: computedBMI,
        bloodGlucose: vitals.bloodGlucose,
        painScore: vitals.painScore,
        glasgowScore: vitals.glasgowScore,
        clinicalNotes: vitals.clinicalNotes
      };

      // 1. Update queue entry in service_queues: change status to 'waiting' for doctor
      const directQueueDocId = activePatient.queueDocId || activePatient.docId;
      let targetDocId = directQueueDocId;
      const queuePayload = {
        status: 'waiting',
        priority: assessPriority.priority,
        priorityAlerts: assessPriority.alerts,
        vitals: finalVitalsData,
        triagedAt: today.toISOString(),
        triagedBy: nurseName,
        triagedById: user?.id || ''
      };

      const pId = activePatient.patientId || activePatient.dmeId || activePatient.id;
      const fallbackDocId = targetDocId || (activePatient.id ? activePatient.id : doc(collection(db, 'service_queues')).id);

      // 1. Optimistic Offline-First UI Update (0ms delay)
      setGlobalWaitingQueue((prev: any[]) => prev.map(p =>
        (p.id === pId || p.patientId === pId || p.queueDocId === directQueueDocId)
          ? { ...p, ...queuePayload }
          : p
      ));
      setActivePatient(null);
      setIsSubmitting(false);

      window.dispatchEvent(new CustomEvent('app-notification', {
        detail: `🩺 Triage validé pour ${activePatient.lastName} ${activePatient.firstName} [Priorité: ${assessPriority.priority.toUpperCase()}] -> Transféré en file de consultation médecin.`
      }));

      // 2. Background Firestore persistence via local IndexedDB cache
      if (directQueueDocId) {
        setDoc(doc(db, 'service_queues', directQueueDocId), sanitizeData(stampTenantData(queuePayload, user, establishment)), { merge: true }).catch(() => {});
      } else {
        setDoc(doc(db, 'service_queues', fallbackDocId), sanitizeData(stampTenantData({
          ...activePatient,
          patientId: pId,
          dmeId: activePatient.dmeId || pId,
          firstName: activePatient.firstName || '',
          lastName: activePatient.lastName || '',
          age: activePatient.age || 0,
          gender: activePatient.gender || 'M',
          motif: activePatient.motif || 'CONSULTATION',
          service: activePatient.service || 'Médecine Générale',
          ...queuePayload,
          createdAt: activePatient.createdAt || today.toISOString()
        }, user, establishment)), { merge: true }).catch(() => {});
      }

      if (pId) {
        getDocs(query(collection(db, 'service_queues'), where('patientId', '==', pId)))
          .then(snap => {
            snap.docs.forEach(d => updateDoc(doc(db, 'service_queues', d.id), queuePayload).catch(() => {}));
          })
          .catch(() => {});
      }

      const triageDocRef = doc(collection(db, 'triage_records'));
      const safeTriagePatientName =
        `${activePatient.lastName || ''} ${activePatient.firstName || ''}`.trim() ||
        activePatient.patientName ||
        activePatient.name ||
        'Patient';
      setDoc(triageDocRef, sanitizeData(stampTenantData({
        id: triageDocRef.id,
        patientId: pId,
        patientName: safeTriagePatientName,
        queueId: directQueueDocId || fallbackDocId,
        vitals: finalVitalsData,
        priority: assessPriority.priority,
        priorityAlerts: assessPriority.alerts,
        nurseName: nurseName,
        nurseId: user?.id || '',
        executedBy: nurseName,
        executedById: user?.id || '',
        executed_by_user_id: user?.id || '',
        practitionerId: user?.id || '',
        practitionerName: nurseName,
        practitionerRole: user?.role || 'INFIRMIER',
        isClotured: true,
        cloturedAt: today.toISOString(),
        createdAt: today.toISOString()
      }, user, establishment))).catch(() => {});

      setDoc(doc(collection(db, 'audit_logs')), {
        user: nurseName,
        role: 'NURSE',
        date: today.toLocaleDateString('fr-FR'),
        time: today.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }),
        timestamp: today.toISOString(),
        action: `Triage infirmier validé (${assessPriority.priority.toUpperCase()}) -> Transféré vers la file médecin`,
        details: {
          patientId: pId,
          patientName: `${activePatient.lastName} ${activePatient.firstName}`,
          priority: assessPriority.priority,
          alerts: assessPriority.alerts,
          practitionerId: user?.id || ''
        },
        module: 'Soins Infirmiers'
      }).catch(() => {});
    } catch (err: any) {
      console.error("Error finalizing nurse triage:", err);
      setIsSubmitting(false);
    }
  };

  // Action for patients who came purely for nursing care (pansement, injection, etc.)
  const handleCompleteNursingCareDirectly = async () => {
    if (!activePatient) return;
    setIsSubmitting(true);
    try {
      const today = new Date();
      const nurseName = user?.name || user?.username || 'Infirmier(ère)';
      const nurseId = user?.id || '';

      const finalVitalsData = {
        bpSys: vitals.bpSys,
        bpDia: vitals.bpDia,
        bp: `${vitals.bpSys}/${vitals.bpDia}`,
        heartRate: vitals.heartRate,
        pulse: vitals.pulse,
        respRate: vitals.respRate,
        spo2: vitals.spo2,
        temp: vitals.temp,
        height: vitals.height,
        weight: vitals.weight,
        waistCirc: vitals.waistCirc,
        bmi: computedBMI,
        bloodGlucose: vitals.bloodGlucose,
        painScore: vitals.painScore,
        glasgowScore: vitals.glasgowScore,
        clinicalNotes: vitals.clinicalNotes
      };

      const pId = activePatient.patientId || activePatient.dmeId || activePatient.id;
      const directQueueDocId = activePatient.queueDocId || activePatient.docId;

      const queuePayload = {
        status: 'completed',
        isClotured: true,
        cloturedAt: today.toISOString(),
        cloturedBy: nurseName,
        vitals: finalVitalsData,
        triagedAt: today.toISOString(),
        triagedBy: nurseName,
        triagedById: nurseId
      };

      // 1. Optimistic Offline-First UI Update (0ms delay)
      if (setGlobalWaitingQueue) {
        setGlobalWaitingQueue((prev: any[]) => prev.filter(p =>
          !(p.id === pId || p.patientId === pId || p.queueDocId === directQueueDocId)
        ));
      }
      setActivePatient(null);
      setIsSubmitting(false);

      window.dispatchEvent(new CustomEvent('app-notification', {
        detail: `✓ Soin infirmier ambulatoire validé & clôturé pour ${activePatient.lastName} ${activePatient.firstName} (Sans transfert en consultation).`
      }));

      // 2. Persist queue update
      if (directQueueDocId) {
        setDoc(doc(db, 'service_queues', directQueueDocId), sanitizeData(stampTenantData(queuePayload, user, establishment)), { merge: true }).catch(() => {});
      }

      // 3. Mark or create act in nursing_acts as FAIT
      const actDocRef = doc(collection(db, 'nursing_acts'));
      const actLabel = activePatient.motifLabel || activePatient.motif || 'Soin Infirmier Ambulatoire';
      const safeCarePatientName =
        `${activePatient.lastName || ''} ${activePatient.firstName || ''}`.trim() ||
        activePatient.patientName ||
        activePatient.name ||
        'Patient';
      setDoc(actDocRef, sanitizeData(stampTenantData({
        id: actDocRef.id,
        patientId: pId,
        patientDme: activePatient.dmeId || pId,
        patientName: safeCarePatientName,
        careName: actLabel,
        actName: actLabel,
        name: actLabel,
        actType: actLabel,
        motif: actLabel,
        source: 'ACCUEIL',
        origin: 'ACCUEIL',
        status: 'FAIT',
        statut: 'FAIT',
        priority: 'NORMAL',
        nurseName: nurseName,
        nurseId: nurseId,
        executedBy: nurseName,
        executedById: nurseId,
        executed_by_user_id: nurseId,
        practitionerId: nurseId,
        practitionerName: nurseName,
        executedAt: today.toISOString(),
        createdAt: today.toISOString()
      }, user, establishment)), { merge: true }).catch(() => {});

      // 4. Record triage record
      const triageDocRef = doc(collection(db, 'triage_records'));
      setDoc(triageDocRef, sanitizeData(stampTenantData({
        id: triageDocRef.id,
        patientId: pId,
        patientName: safeCarePatientName,
        queueId: directQueueDocId || '',
        vitals: finalVitalsData,
        priority: assessPriority.priority,
        priorityAlerts: assessPriority.alerts,
        nurseName: nurseName,
        nurseId: nurseId,
        executedBy: nurseName,
        executedById: nurseId,
        executed_by_user_id: nurseId,
        practitionerId: nurseId,
        practitionerName: nurseName,
        practitionerRole: user?.role || 'INFIRMIER',
        isClotured: true,
        cloturedAt: today.toISOString(),
        createdAt: today.toISOString()
      }, user, establishment))).catch(() => {});

    } catch (err: any) {
      console.error("Error completing nursing care:", err);
      setIsSubmitting(false);
    }
  };

  const isActBeforeScheduledTime = (act: any): boolean => {
    if (!act?.scheduledTime && !act?.scheduledAt) return false;
    const schedMs = getActScheduledMs(act);
    if (schedMs === Number.MAX_SAFE_INTEGER) return false;
    return Date.now() < schedMs;
  };

  const openValidationModal = (act: any) => {
    const now = new Date();
    const hhmm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    setValidationModalAct(act);
    setValidationExecTime(hhmm);
    setValidationNotes('');
    setValidationEarlyReason('');
  };

  // Mark prescribed nursing care act as Done (FAIT) - Assigned to practitioner ONLY upon completion
  const handleMarkActAsDone = async (
    act: any,
    options?: string | { overrideReason?: string; customExecTime?: string; clinicalNotes?: string }
  ) => {
    if (!act?.id) return;

    const overrideReason = typeof options === 'string' ? options : options?.overrideReason;
    const customExecTime = typeof options === 'object' ? options?.customExecTime : undefined;
    const clinicalNotes = typeof options === 'object' ? options?.clinicalNotes : undefined;

    // Logic Trap: intercept if executing before Heure Prévue without a justification reason
    if (overrideReason === undefined && isActBeforeScheduledTime(act)) {
      setEarlyExecModalAct(act);
      setEarlyExecReason('');
      return;
    }

    setIsExecutingAct(true);
    try {
      const today = new Date();
      const nurseName = user?.name || user?.username || user?.email || 'Infirmier(ère)';
      const nurseId = user?.id || '';
      const actRef = doc(db, 'nursing_acts', act.id);

      const cleanOverrideReason = typeof overrideReason === 'string' ? overrideReason.trim() : '';
      const cleanClinicalNotes = typeof clinicalNotes === 'string' ? clinicalNotes.trim() : '';
      const notesToSave =
        cleanClinicalNotes ||
        cleanOverrideReason ||
        executionNotes.trim() ||
        'Soin réalisé conformément aux prescriptions médicales.';
      const dateStr = today.toLocaleDateString('fr-FR');
      const timeStr =
        (customExecTime && customExecTime.trim()) ||
        today.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
      const isoNow = today.toISOString();
      const schedTimeSnapshot = act.scheduledTime || (act.scheduledAt ? new Date(act.scheduledAt).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }) : '');

      const completedActPayload: Record<string, any> = {
        status: 'FAIT',
        statut: 'FAIT',
        clinicalStatus: 'Fait',
        isClotured: true,
        cloturedAt: isoNow,
        cloturedBy: nurseName,
        cloturedById: nurseId,
        practitionerId: nurseId,
        practitionerName: nurseName,
        practitionerRole: user?.role || 'INFIRMIER',
        nurseId: nurseId,
        nurseName: nurseName,
        executedBy: nurseName,
        executedById: nurseId,
        executed_by_user_id: nurseId,
        completedBy: nurseName,
        executedByRole: 'Infirmier(ère)',
        executionNotes: notesToSave,
        executionDate: dateStr,
        executionTime: timeStr,
        heure_execution: timeStr,
        completedAt: isoNow,
        executedAt: isoNow,
        updatedAt: isoNow
      };

      if (cleanOverrideReason) {
        completedActPayload.executedEarly = true;
        completedActPayload.earlyExecutionReason = cleanOverrideReason;
        completedActPayload.motifAnticipation = cleanOverrideReason;
        if (schedTimeSnapshot) {
          completedActPayload.scheduledTimeSnapshot = schedTimeSnapshot;
        }
      }

      // 1. Optimistic Offline-First UI Update (0ms delay)
      setSelectedActForExecution((prev: any) => prev ? {
        ...prev,
        ...completedActPayload
      } : null);
      setExecutionNotes('');
      setIsExecutingAct(false);

      window.dispatchEvent(new CustomEvent('app-notification', {
        detail: `✓ Soin « ${act.actType} » validé, clôturé et assigné à ${nurseName} (${act.patientName}).`
      }));

      // 2. Background Firestore persistence via local IndexedDB cache
      setDoc(actRef, sanitizeData(stampTenantData(completedActPayload, user, establishment)), { merge: true }).catch(() => {});

      // 2a. Cascading Schedule Recalculation if this multi-stage Soin was executed late
      recalculateLateCareSchedule({
        executedAct: act,
        allActs: nursingActs,
        actualExecutionDate: today,
      })
        .then((adjustedCount) => {
          if (adjustedCount > 0) {
            window.dispatchEvent(new CustomEvent('app-notification', {
              detail: `⏱️ Retard détecté : ${adjustedCount} étape(s) suivante(s) automatiquement recalculée(s) pour ${act.patientName}.`
            }));
          }
        })
        .catch((err) => console.warn('Cascading care schedule recalculation error:', err));

      // 2b. Automated Stock Decrement (Consommables linked to this act in Paramètres — idempotent via stock_deduit)
      deductConsumablesForAct({
        actId: act.actId,
        actName: act.actName || act.actType || act.careName,
        user,
        establishment,
        moduleSource: 'Soins Infirmiers',
        sourceDocCollection: 'nursing_acts',
        sourceDocId: act.id,
        visiteId: act.visite_id || '',
        patientId: act.patientId || '',
        patientName: act.patientName || '',
      }).catch(() => {});

      // Also assign any related payment request for this soin to the nurse who executed it
      if (act.paymentRequestId) {
        setDoc(doc(db, 'payment_requests', act.paymentRequestId), sanitizeData(stampTenantData({
          practitionerId: nurseId,
          practitionerName: nurseName,
          practitionerRole: user?.role || 'INFIRMIER',
          isClotured: true,
          cloturedAt: isoNow,
          cloturedBy: nurseName
        }, user, establishment)), { merge: true }).catch(() => {});
      }
    } catch (err: any) {
      console.error("Error marking nursing act as done:", err);
      setIsExecutingAct(false);
    }
  };

  return (
    <div className={`h-screen md:h-[calc(100vh-8px)] flex flex-col overflow-hidden p-3 sm:p-5 font-sans ${theme === 'dark' ? 'bg-transparent text-zinc-100' : 'bg-transparent text-slate-900'}`}>
      <MicroHeader
        icon={Heart}
        breadcrumbs={[
          { label: 'Soins Infirmiers', onClick: () => setActiveTab('triage') },
          { 
            label: (activeTab === 'soins' || activeTab === 'soins_hosp' || activeTab === 'hospitalisation') ? 'Soins & Actes Infirmiers' :
                   activeTab === 'historique' ? 'Historique' : 'Triage & Constantes',
            active: true
          }
        ]}
        onHomeClick={onBackToDashboard}
        onBackClick={activeTab !== 'triage' ? () => setActiveTab('triage') : undefined}
        user={{ name: user?.name || 'Infirmier(ère)' }}
        theme={theme}
        actions={
          <div className="flex items-center gap-1.5 overflow-x-auto">
            <button
              onClick={() => setActiveTab('triage')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl font-semibold text-xs transition-all whitespace-nowrap cursor-pointer ${
                activeTab === 'triage' || activeTab === 'dashboard'
                  ? 'bg-teal-600 text-white shadow-xs'
                  : theme === 'dark'
                  ? 'bg-slate-800/80 border border-slate-700/80 text-slate-300 hover:bg-slate-800'
                  : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
              }`}
            >
              <Stethoscope size={14} />
              <span>Triage ({waitingTriageList.length})</span>
            </button>
            <button
              onClick={() => setActiveTab('soins')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl font-semibold text-xs transition-all whitespace-nowrap cursor-pointer ${
                activeTab === 'soins' || activeTab === 'soins_hosp' || activeTab === 'hospitalisation'
                  ? 'bg-indigo-600 text-white shadow-xs'
                  : theme === 'dark'
                  ? 'bg-slate-800/80 border border-slate-700/80 text-slate-300 hover:bg-slate-800'
                  : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
              }`}
            >
              <Syringe size={14} />
              <span>Soins & Actes ({pendingActsCount})</span>
              {urgPendingCount > 0 && (
                <span className="px-1.5 py-0.5 rounded-full text-[11px] font-bold bg-rose-600 text-white animate-pulse">
                  {urgPendingCount} URG
                </span>
              )}
            </button>
            <button
              onClick={() => setActiveTab('historique')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl font-semibold text-xs transition-all whitespace-nowrap cursor-pointer ${
                activeTab === 'historique'
                  ? 'bg-blue-600 text-white shadow-xs'
                  : theme === 'dark'
                  ? 'bg-slate-800/80 border border-slate-700/80 text-slate-300 hover:bg-slate-800'
                  : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
              }`}
            >
              <FileText size={14} />
              <span>Historique</span>
            </button>
          </div>
        }
      />

      <main className="flex-1 min-h-0 overflow-y-auto custom-scrollbar space-y-5">

      {/* TAB 1: TRIAGE & CONSTANTES */}
      {(activeTab === 'triage' || activeTab === 'dashboard') && (
        <div className="space-y-6 animate-in fade-in duration-300">
          {/* Key Metric Cards for Tab 1 */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div 
              className="bg-white dark:bg-slate-900 p-5 rounded-[24px] border border-slate-200/80 dark:border-slate-800 shadow-xs"
            >
              <div className="flex items-center justify-between mb-2">
                <span className="text-[10px] font-black text-slate-400 uppercase tracking-widest">En attente de Triage</span>
                <div className="w-9 h-9 rounded-xl bg-teal-50 dark:bg-teal-950/40 text-teal-600 flex items-center justify-center">
                  <Clock size={18} />
                </div>
              </div>
              <p className="text-2xl font-black text-slate-900 dark:text-white">{waitingTriageList.length}</p>
              <p className="text-[11px] text-teal-600 font-bold mt-1">Accueil ➔ Prise de constantes</p>
            </div>

            <div 
              onClick={() => setActiveTab('historique')}
              className="bg-white dark:bg-slate-900 p-5 rounded-[24px] border border-slate-200/80 dark:border-slate-800 shadow-xs hover:border-blue-300 transition-all cursor-pointer group"
            >
              <div className="flex items-center justify-between mb-2">
                <span className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Triés Aujourd'hui</span>
                <div className="w-9 h-9 rounded-xl bg-blue-50 dark:bg-blue-950/40 text-blue-600 flex items-center justify-center group-hover:scale-110 transition-transform">
                  <CheckCircle2 size={18} />
                </div>
              </div>
              <p className="text-2xl font-black text-slate-900 dark:text-white">{triagedTodayList.length}</p>
              <p className="text-[11px] text-slate-400 font-medium mt-1">Transférés vers consultation</p>
            </div>

            <div 
              className="bg-white dark:bg-slate-900 p-5 rounded-[24px] border border-slate-200/80 dark:border-slate-800 shadow-xs"
            >
              <div className="flex items-center justify-between mb-2">
                <span className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Cas Critiques (Rouge)</span>
                <div className="w-9 h-9 rounded-xl bg-rose-50 dark:bg-rose-950/40 text-rose-600 flex items-center justify-center">
                  <ShieldAlert size={18} />
                </div>
              </div>
              <p className="text-2xl font-black text-rose-600">{criticalCount}</p>
              <p className="text-[11px] text-rose-500 font-medium mt-1">Urgences vitales détectées</p>
            </div>

            <div 
              onClick={() => setActiveTab('soins')}
              className="bg-white dark:bg-slate-900 p-5 rounded-[24px] border border-slate-200/80 dark:border-slate-800 shadow-xs hover:border-indigo-300 transition-all cursor-pointer group"
            >
              <div className="flex items-center justify-between mb-2">
                <span className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Soins Prescrits (Tab 2)</span>
                <div className="w-9 h-9 rounded-xl bg-indigo-50 dark:bg-indigo-950/40 text-indigo-600 flex items-center justify-center group-hover:scale-110 transition-transform">
                  <Syringe size={18} />
                </div>
              </div>
              <div className="flex items-baseline gap-2">
                <p className="text-2xl font-black text-slate-900 dark:text-white">{pendingActsCount}</p>
                {urgPendingCount > 0 && (
                  <span className="px-2 py-0.5 rounded-full text-[9px] font-black bg-red-600 text-white animate-pulse">
                    {urgPendingCount} URG
                  </span>
                )}
              </div>
              <p className="text-[11px] text-indigo-600 font-bold mt-1 flex items-center gap-1">
                <span>File d'exécution des soins</span>
                <ArrowRight size={12} />
              </p>
            </div>
          </div>
          {/* Compact Triage Header Strip */}
          <div className="bg-slate-900 text-white px-4 py-2.5 rounded-2xl shadow-sm flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="p-2 bg-teal-500/20 text-teal-400 rounded-xl border border-teal-500/30 shrink-0">
                <Stethoscope size={18} />
              </div>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-sm sm:text-base font-black tracking-tight">Prise de Constantes &amp; Évaluation</h2>
                  <span className="bg-teal-500/20 text-teal-300 border border-teal-500/40 px-2 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider">
                    {waitingTriageList.length} en attente
                  </span>
                </div>
              </div>
            </div>

            {activePatient && (
              <button
                onClick={() => setActivePatient(null)}
                className="px-3 py-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer shrink-0"
              >
                <X size={13} />
                <span>Changer de patient</span>
              </button>
            )}
          </div>

          {/* Patient Selection & Vitals Workspace */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 items-start">
            
            {/* Left Column: Waiting Queue */}
            <div className="bg-white p-6 rounded-[32px] border border-slate-200 shadow-xs space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-black text-slate-900 uppercase tracking-wider flex items-center gap-2">
                  <Clock size={16} className="text-teal-600" />
                  <span>File d'Attente ({waitingTriageList.length})</span>
                </h3>
              </div>

              {/* Search bar */}
              <div className="relative">
                <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" size={16} />
                <input
                  type="text"
                  value={searchFilter}
                  onChange={(e) => setSearchFilter(e.target.value)}
                  placeholder="Rechercher patient, motif..."
                  className="w-full pl-10 pr-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 placeholder:text-slate-400 focus:bg-white focus:ring-2 focus:ring-teal-500"
                />
              </div>

              <div className="space-y-2.5 max-h-[550px] overflow-y-auto custom-scrollbar pr-1">
                {filteredQueue.length === 0 ? (
                  <div className="py-12 text-center text-slate-400 text-xs font-medium">
                    Aucun patient trouvé dans la file.
                  </div>
                ) : (
                  filteredQueue.map((patient, idx) => {
                    const isSelected = activePatient && (activePatient.id === patient.id || activePatient.patientId === patient.patientId);
                    return (
                      <div
                        key={idx}
                        onClick={() => handleSelectPatientForTriage(patient)}
                        className={`p-4 rounded-2xl border-2 transition-all cursor-pointer ${
                          isSelected
                            ? 'bg-teal-50 border-teal-600 shadow-md scale-[1.01]'
                            : 'bg-slate-50 hover:bg-slate-100 border-slate-200/70'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1 mb-1">
                          <p className="font-black text-slate-900 text-xs truncate max-w-[150px]">
                            {patient.lastName} {patient.firstName}
                          </p>
                          <span className="text-[9px] font-bold text-slate-400 shrink-0">
                            {patient.time || 'Aujourd\'hui'}
                          </span>
                        </div>
                        <div className="mb-1.5">
                          <PaymentStatusBadge
                            status={resolvePaymentBadgeStatus({
                              item: patient,
                              paymentRequests,
                              patientIds: [patient.patientId, patient.dmeId, patient.id].filter(Boolean),
                              visiteId: patient.visite_id,
                            })}
                          />
                        </div>
                        <p className="text-[11px] text-slate-500 font-medium truncate">
                          {patient.motifLabel || patient.motif || 'Consultation'}
                        </p>
                        <div className="flex items-center justify-between mt-2 pt-2 border-t border-slate-200/60 text-[10px]">
                          <span className="text-teal-700 font-bold">{patient.speciality || patient.queueName || 'Médecine Générale'}</span>
                          <span className="font-mono text-slate-400">#{patient.patientId || patient.dmeId || patient.id}</span>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>

            {/* Center/Right Columns: Vitals Form & Priority Evaluation */}
            <div className="lg:col-span-2 space-y-6">
              {activePatient ? (
                <div className="bg-white p-6 md:p-8 rounded-[36px] border border-slate-200 shadow-xs space-y-8 animate-in zoom-in-95 duration-200">
                  
                  {/* Selected Patient Banner */}
                  <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 p-4 rounded-2xl bg-teal-50/80 border border-teal-200">
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-[9px] font-black uppercase tracking-widest text-teal-700">Patient en cours d'évaluation</span>
                        <PaymentStatusBadge
                          status={resolvePaymentBadgeStatus({
                            item: activePatient,
                            paymentRequests,
                            patientIds: [activePatient.patientId, activePatient.dmeId, activePatient.id].filter(Boolean),
                            visiteId: activePatient.visite_id,
                          })}
                        />
                      </div>
                      <h3 className="text-xl font-black text-slate-900">{activePatient.lastName} {activePatient.firstName}</h3>
                      <p className="text-xs text-slate-600 font-medium">
                        {activePatient.age ? `${activePatient.age} ans • ` : ''}{activePatient.gender === 'F' ? 'Femme' : 'Homme'} • Motif: <strong>{activePatient.motifLabel || activePatient.motif}</strong>
                      </p>
                    </div>

                    {/* Calculated Priority Tag & Hospitalisation Action */}
                    <div className="text-right flex flex-col items-end gap-2">
                      <button
                        type="button"
                        onClick={() => setShowHospitalisationModal(true)}
                        className="px-3.5 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-[11px] font-black uppercase tracking-wider flex items-center gap-1.5 shadow-sm cursor-pointer"
                      >
                        <BedDouble size={14} />
                        <span>Hospitaliser le patient</span>
                      </button>
                      <span className="text-[9px] font-black uppercase tracking-widest text-slate-400">Niveau de Priorité</span>
                      <div className={`px-4 py-1.5 rounded-full text-xs font-black uppercase tracking-widest border transition-all ${
                        assessPriority.priority === 'critique' ? 'bg-rose-500 text-white border-transparent animate-pulse' :
                        assessPriority.priority === 'urgent' ? 'bg-amber-500 text-white border-transparent' :
                        'bg-emerald-100 text-emerald-800 border-emerald-300'
                      }`}>
                        {assessPriority.priority === 'critique' ? '🔴 Critique (Rouge)' :
                         assessPriority.priority === 'urgent' ? '🟡 Urgent (Orange)' :
                         '🟢 Normal (Vert)'}
                      </div>
                    </div>
                  </div>

                  {/* Priority Alerts Warning if any */}
                  {assessPriority.alerts.length > 0 && (
                    <div className="p-4 rounded-2xl bg-rose-50 border border-rose-200 text-rose-800 text-xs space-y-1">
                      <p className="font-black uppercase tracking-wider flex items-center gap-1.5 text-rose-700">
                        <AlertTriangle size={16} />
                        <span>Signes d'alerte détectés par l'algorithme :</span>
                      </p>
                      <ul className="list-disc list-inside space-y-0.5 text-[11px] font-bold">
                        {assessPriority.alerts.map((alt, i) => (
                          <li key={i}>{alt}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {/* Vitals Form Grid */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-5">
                    {/* Tension Artérielle */}
                    <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200">
                      <label className="block text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1.5 flex items-center gap-1.5">
                        <Activity size={14} className="text-teal-600" />
                        <span>Tension Artérielle (mmHg)</span>
                      </label>
                      <div className="flex items-center gap-2">
                        <input
                          type="number"
                          value={vitals.bpSys}
                          onChange={(e) => setVitals({ ...vitals, bpSys: parseInt(e.target.value) || 0 })}
                          placeholder="PAS"
                          className="w-full p-2.5 bg-white border border-slate-200 rounded-xl font-bold text-sm text-center"
                        />
                        <span className="text-slate-400 font-black">/</span>
                        <input
                          type="number"
                          value={vitals.bpDia}
                          onChange={(e) => setVitals({ ...vitals, bpDia: parseInt(e.target.value) || 0 })}
                          placeholder="PAD"
                          className="w-full p-2.5 bg-white border border-slate-200 rounded-xl font-bold text-sm text-center"
                        />
                      </div>
                      <p className="text-[10px] text-slate-400 font-medium mt-1">Ex: 120 / 80 mmHg</p>
                    </div>

                    {/* Pouls / Fréquence Cardiaque */}
                    <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200">
                      <label className="block text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1.5 flex items-center gap-1.5">
                        <Heart size={14} className="text-rose-500" />
                        <span>Fréquence Cardiaque (bpm)</span>
                      </label>
                      <input
                        type="number"
                        value={vitals.heartRate}
                        onChange={(e) => setVitals({ ...vitals, heartRate: parseInt(e.target.value) || 0, pulse: parseInt(e.target.value) || 0 })}
                        className="w-full p-2.5 bg-white border border-slate-200 rounded-xl font-bold text-sm text-center"
                      />
                      <p className="text-[10px] text-slate-400 font-medium mt-1">Normal: 60 - 100 bpm</p>
                    </div>

                    {/* Température */}
                    <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200">
                      <label className="block text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1.5 flex items-center gap-1.5">
                        <Thermometer size={14} className="text-amber-500" />
                        <span>Température (°C)</span>
                      </label>
                      <input
                        type="number"
                        step="0.1"
                        value={vitals.temp}
                        onChange={(e) => setVitals({ ...vitals, temp: parseFloat(e.target.value) || 0 })}
                        className="w-full p-2.5 bg-white border border-slate-200 rounded-xl font-bold text-sm text-center"
                      />
                      <p className="text-[10px] text-slate-400 font-medium mt-1">Normal: 36.5 - 37.5 °C</p>
                    </div>

                    {/* Saturation SpO2 */}
                    <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200">
                      <label className="block text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1.5 flex items-center gap-1.5">
                        <Droplets size={14} className="text-blue-500" />
                        <span>Saturation SpO2 (%)</span>
                      </label>
                      <input
                        type="number"
                        value={vitals.spo2}
                        onChange={(e) => setVitals({ ...vitals, spo2: parseInt(e.target.value) || 0 })}
                        className="w-full p-2.5 bg-white border border-slate-200 rounded-xl font-bold text-sm text-center"
                      />
                      <p className="text-[10px] text-slate-400 font-medium mt-1">Normal: &gt;= 95%</p>
                    </div>

                    {/* Fréquence Respiratoire */}
                    <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200">
                      <label className="block text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1.5">
                        Fréquence Resp. (/min)
                      </label>
                      <input
                        type="number"
                        value={vitals.respRate}
                        onChange={(e) => setVitals({ ...vitals, respRate: parseInt(e.target.value) || 0 })}
                        className="w-full p-2.5 bg-white border border-slate-200 rounded-xl font-bold text-sm text-center"
                      />
                      <p className="text-[10px] text-slate-400 font-medium mt-1">Normal: 12 - 20 /min</p>
                    </div>

                    {/* Taille */}
                    <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200">
                      <label className="block text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1.5">
                        Taille (cm)
                      </label>
                      <input
                        type="number"
                        value={vitals.height}
                        onChange={(e) => setVitals({ ...vitals, height: parseInt(e.target.value) || 0 })}
                        className="w-full p-2.5 bg-white border border-slate-200 rounded-xl font-bold text-sm text-center"
                      />
                    </div>

                    {/* Poids */}
                    <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200">
                      <label className="block text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1.5">
                        Poids (kg)
                      </label>
                      <input
                        type="number"
                        step="0.1"
                        value={vitals.weight}
                        onChange={(e) => setVitals({ ...vitals, weight: parseFloat(e.target.value) || 0 })}
                        className="w-full p-2.5 bg-white border border-slate-200 rounded-xl font-bold text-sm text-center"
                      />
                    </div>

                    {/* Calcul IMC Dynamique */}
                    <div className="p-4 rounded-2xl bg-teal-50 border border-teal-200 flex flex-col justify-between">
                      <span className="text-[10px] font-black text-teal-800 uppercase tracking-widest">IMC Dynamique</span>
                      <div>
                        <p className="text-2xl font-black text-teal-900">{computedBMI} <span className="text-xs font-normal">kg/m²</span></p>
                        <p className={`text-[10px] font-bold ${getBmiCategory(computedBMI).color}`}>
                          {getBmiCategory(computedBMI).label}
                        </p>
                      </div>
                    </div>

                    {/* Douleur (EVA 0-10) */}
                    <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200">
                      <label className="block text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1.5">
                        Douleur (EVA 0 - 10) : <strong className="text-slate-900">{vitals.painScore}/10</strong>
                      </label>
                      <input
                        type="range"
                        min="0"
                        max="10"
                        value={vitals.painScore}
                        onChange={(e) => setVitals({ ...vitals, painScore: parseInt(e.target.value) || 0 })}
                        className="w-full accent-teal-600"
                      />
                      <div className="flex justify-between text-[8px] text-slate-400 font-bold mt-1">
                        <span>0: Nulle</span>
                        <span>5: Modérée</span>
                        <span>10: Intense</span>
                      </div>
                    </div>

                    {/* Glasgow Score (3-15) */}
                    <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200">
                      <label className="block text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1.5">
                        Score Glasgow : <strong className="text-slate-900">{vitals.glasgowScore}/15</strong>
                      </label>
                      <input
                        type="range"
                        min="3"
                        max="15"
                        value={vitals.glasgowScore}
                        onChange={(e) => setVitals({ ...vitals, glasgowScore: parseInt(e.target.value) || 15 })}
                        className="w-full accent-teal-600"
                      />
                      <div className="flex justify-between text-[8px] text-slate-400 font-bold mt-1">
                        <span>3: Coma profond</span>
                        <span>15: Conscient</span>
                      </div>
                    </div>

                    {/* Tour de taille */}
                    <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200">
                      <label className="block text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1.5">
                        Tour de Taille (cm)
                      </label>
                      <input
                        type="number"
                        value={vitals.waistCirc}
                        onChange={(e) => setVitals({ ...vitals, waistCirc: parseInt(e.target.value) || 0 })}
                        className="w-full p-2.5 bg-white border border-slate-200 rounded-xl font-bold text-sm text-center"
                      />
                    </div>
                  </div>

                  {/* Clinical Notes */}
                  <div>
                    <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                      <label className="block text-xs font-black text-slate-700 uppercase tracking-wider">
                        Observations & Antécédents relevés au Triage
                      </label>
                      <VoiceDictationButton
                        currentValue={vitals.clinicalNotes}
                        onTranscript={(txt) => setVitals(prev => ({ ...prev, clinicalNotes: txt }))}
                        fieldLabel="Observations Triage"
                      />
                    </div>
                    <textarea
                      rows={3}
                      value={vitals.clinicalNotes}
                      onChange={(e) => setVitals({ ...vitals, clinicalNotes: e.target.value })}
                      placeholder="Signes fonctionnels, allergies signalées, remarques pour le médecin..."
                      className="w-full p-4 bg-slate-50 border border-slate-200 rounded-2xl text-xs font-medium text-slate-800 focus:bg-white focus:ring-2 focus:ring-teal-500"
                    />
                  </div>

                  {/* THE TRANSFER / CLOTURE ACTIONS */}
                  {(() => {
                    const isSoinOnly = activePatient && (
                      activePatient.motif === 'SOIN_INFIRMIER' ||
                      (activePatient.service || '').toLowerCase().includes('soin') ||
                      (activePatient.motifLabel || '').toLowerCase().includes('soin') ||
                      (activePatient.motifLabel || '').toLowerCase().includes('pansement') ||
                      (activePatient.motifLabel || '').toLowerCase().includes('injection') ||
                      (activePatient.serviceId || '').includes('INFIRMIER')
                    );

                    return isSoinOnly ? (
                      <div className="pt-4 border-t border-slate-100 flex flex-col sm:flex-row items-center justify-between gap-4">
                        <div className="text-xs text-slate-500">
                          <p className="text-amber-700 font-bold flex items-center gap-1.5">
                            <Syringe size={14} className="text-amber-600" />
                            Patient admis pour Soin Ambulatoire uniquement (Sans consultation médicale).
                          </p>
                          <p className="text-[11px] text-slate-400 mt-0.5">
                            Enregistrez les constantes et validez le soin pour clôturer sa prise en charge sans encombrer la file du médecin.
                          </p>
                        </div>

                        <div className="flex items-center gap-3 w-full sm:w-auto">
                          <button
                            disabled={isSubmitting}
                            onClick={handleCompleteNursingCareDirectly}
                            className="w-full sm:w-auto px-6 py-4 bg-emerald-600 hover:bg-emerald-700 text-white rounded-2xl font-black text-xs uppercase tracking-widest transition-all shadow-lg hover:shadow-emerald-600/30 flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                          >
                            <Check size={18} />
                            <span>{isSubmitting ? 'Clôture en cours...' : 'Valider & Clôturer le Soin'}</span>
                          </button>

                          <button
                            disabled={isSubmitting}
                            onClick={handleTransferToDoctor}
                            title="Orienter exceptionnellement vers le médecin si l'état du patient nécessite un avis médical"
                            className="px-4 py-4 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-2xl font-bold text-xs uppercase tracking-wider transition-all flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                          >
                            <span>Avis Médecin</span>
                            <ChevronRight size={16} />
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="pt-4 border-t border-slate-100 flex flex-col sm:flex-row items-center justify-between gap-4">
                        <div className="text-xs text-slate-500">
                          <p>✅ En cliquant sur <strong>« Valider le Triage »</strong>, le dossier est instantanément envoyé dans la file de consultation du médecin avec ses constantes.</p>
                        </div>

                        <button
                          disabled={isSubmitting}
                          onClick={handleTransferToDoctor}
                          className="w-full sm:w-auto px-8 py-4 bg-teal-600 hover:bg-teal-700 text-white rounded-2xl font-black text-xs uppercase tracking-widest transition-all shadow-lg hover:shadow-teal-600/30 flex items-center justify-center gap-3 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                        >
                          {isSubmitting ? <RefreshCw size={18} className="animate-spin" /> : <CheckCircle size={18} />}
                          <span>{isSubmitting ? 'Envoi en cours...' : 'Valider le Triage'}</span>
                          {!isSubmitting && <ChevronRight size={18} />}
                        </button>
                      </div>
                    );
                  })()}

                </div>
              ) : (
                <div className="bg-white p-12 rounded-[36px] border border-slate-200 text-center py-24 space-y-4">
                  <div className="w-16 h-16 rounded-full bg-teal-50 text-teal-600 flex items-center justify-center mx-auto">
                    <Stethoscope size={32} />
                  </div>
                  <h3 className="text-lg font-black text-slate-800">Aucun patient sélectionné</h3>
                  <p className="text-xs text-slate-400 max-w-md mx-auto">
                    Sélectionnez un patient dans la file d'attente à gauche pour saisir ses constantes et effectuer l'évaluation de triage.
                  </p>
                </div>
              )}
            </div>

          </div>
        </div>
      )}

      {/* TAB 2 : SOINS & ACTES PRESCRITS - FILE D'EXÉCUTION EN RÉCEPTION STRICTE */}
      {/* Legacy fragmented view superseded by Unified Patient-Grouped Soins & Actes Workspace below */}
      {false && activeTab === 'soins' && (
        <div className="space-y-6 animate-in fade-in duration-300">
          {/* Header Banner & KPIs */}
          <div className="bg-white dark:bg-slate-900 p-6 md:p-8 rounded-[32px] border border-slate-200 dark:border-slate-800 shadow-xs flex flex-col lg:flex-row lg:items-center justify-between gap-6">
            <div className="flex items-center gap-4">
              <div className="p-4 bg-indigo-50 dark:bg-indigo-950/50 text-indigo-600 dark:text-indigo-400 rounded-3xl border border-indigo-200 dark:border-indigo-800">
                <Syringe size={28} />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-[10px] font-black uppercase tracking-[0.2em] text-indigo-600 dark:text-indigo-400">
                    Espace Soins & Actes Médicaux
                  </span>
                  <span className="text-[9px] font-black uppercase px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 border border-slate-200 dark:border-slate-700">
                    File Réception Seule
                  </span>
                </div>
                <h2 className="text-xl md:text-2xl font-black text-slate-900 dark:text-white mt-1">
                  Tab 2 : Soins & Actes Prescrits
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 font-medium mt-0.5">
                  File d'attente d'exécution des actes infirmiers ordonnés par les médecins en Consultation et aux Urgences.
                </p>
              </div>
            </div>

            {/* Harmonized KPI Cards */}
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 self-stretch lg:self-auto">
              <div 
                onClick={() => { setSoinStatusFilter('PENDING'); setSoinOriginFilter('ALL'); }}
                className={`p-3.5 rounded-2xl border text-center transition-all cursor-pointer ${
                  soinStatusFilter === 'PENDING' && soinOriginFilter === 'ALL'
                    ? 'bg-amber-500/10 border-amber-400 ring-2 ring-amber-400/20'
                    : 'bg-slate-50 dark:bg-slate-800/50 border-slate-200 dark:border-slate-700 hover:bg-slate-100'
                }`}
              >
                <span className="block text-2xl font-black text-amber-600 dark:text-amber-400">{pendingActsCount}</span>
                <span className="block text-[9px] font-black uppercase tracking-wider text-slate-500">Total En Attente</span>
              </div>

              <div 
                onClick={() => { setSoinStatusFilter('PENDING'); setSoinOriginFilter('URGENCES'); }}
                className={`p-3.5 rounded-2xl border text-center transition-all cursor-pointer ${
                  soinOriginFilter === 'URGENCES'
                    ? 'bg-red-500/15 border-red-500 ring-2 ring-red-500/20'
                    : 'bg-red-50 dark:bg-red-950/20 border-red-200 dark:border-red-900/40 hover:bg-red-100/50'
                }`}
              >
                <span className="block text-2xl font-black text-red-600 dark:text-red-400 flex items-center justify-center gap-1">
                  {urgPendingCount}
                  {urgPendingCount > 0 && <span className="w-2 h-2 rounded-full bg-red-600 animate-ping inline-block" />}
                </span>
                <span className="block text-[9px] font-black uppercase tracking-wider text-red-700 dark:text-red-300">
                  🚨 URGENCES
                </span>
              </div>

              <div 
                onClick={() => { setSoinStatusFilter('PENDING'); setSoinOriginFilter('CONSULTATION'); }}
                className={`p-3.5 rounded-2xl border text-center transition-all cursor-pointer ${
                  soinOriginFilter === 'CONSULTATION'
                    ? 'bg-blue-500/15 border-blue-500 ring-2 ring-blue-500/20'
                    : 'bg-blue-50 dark:bg-blue-950/20 border-blue-200 dark:border-blue-900/40 hover:bg-blue-100/50'
                }`}
              >
                <span className="block text-2xl font-black text-blue-600 dark:text-blue-400">{consultPendingCount}</span>
                <span className="block text-[9px] font-black uppercase tracking-wider text-blue-700 dark:text-blue-300">
                  🩺 Consultation
                </span>
              </div>

              <div 
                onClick={() => { setSoinStatusFilter('PENDING'); setSoinOriginFilter('ACCUEIL'); }}
                className={`p-3.5 rounded-2xl border text-center transition-all cursor-pointer ${
                  soinOriginFilter === 'ACCUEIL'
                    ? 'bg-purple-500/15 border-purple-500 ring-2 ring-purple-500/20'
                    : 'bg-purple-50 dark:bg-purple-950/20 border-purple-200 dark:border-purple-900/40 hover:bg-purple-100/50'
                }`}
              >
                <span className="block text-2xl font-black text-purple-600 dark:text-purple-400">{accueilPendingCount}</span>
                <span className="block text-[9px] font-black uppercase tracking-wider text-purple-700 dark:text-purple-300">
                  🏥 Ambulatoire / Accueil
                </span>
              </div>

              <div 
                onClick={() => { setSoinStatusFilter('DONE'); setSoinOriginFilter('ALL'); }}
                className={`p-3.5 rounded-2xl border text-center transition-all cursor-pointer ${
                  soinStatusFilter === 'DONE'
                    ? 'bg-emerald-500/15 border-emerald-500 ring-2 ring-emerald-500/20'
                    : 'bg-emerald-50 dark:bg-emerald-950/20 border-emerald-200 dark:border-emerald-900/40 hover:bg-emerald-100/50'
                }`}
              >
                <span className="block text-2xl font-black text-emerald-600 dark:text-emerald-400">{doneActsCount}</span>
                <span className="block text-[9px] font-black uppercase tracking-wider text-emerald-700 dark:text-emerald-300">Exécutés</span>
              </div>
            </div>
          </div>

          {/* Filtering and Search Toolbar */}
          <div className="bg-white dark:bg-slate-900 p-4 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-xs flex flex-col md:flex-row items-stretch md:items-center justify-between gap-4">
            {/* Filter Tabs */}
            <div className="flex flex-wrap items-center gap-2">
              {/* Status tabs */}
              <div className="flex items-center gap-1 bg-slate-100 dark:bg-slate-800 p-1 rounded-xl">
                {[
                  { id: 'PENDING', label: `À Réaliser (${pendingActsCount})` },
                  { id: 'DONE', label: `Exécutés (${doneActsCount})` },
                  { id: 'ALL', label: `Tous (${nursingActs.length})` }
                ].map((tab) => (
                  <button
                    key={tab.id}
                    onClick={() => setSoinStatusFilter(tab.id as any)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                      soinStatusFilter === tab.id
                        ? 'bg-white dark:bg-slate-700 text-indigo-600 dark:text-indigo-300 shadow-xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              {/* Provenance Filter */}
              <div className="flex items-center gap-1 bg-slate-100 dark:bg-slate-800 p-1 rounded-xl">
                <button
                  onClick={() => setSoinOriginFilter('ALL')}
                  className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold transition-all cursor-pointer ${
                    soinOriginFilter === 'ALL'
                      ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-500 hover:text-slate-800'
                  }`}
                >
                  Toutes Provenances
                </button>
                <button
                  onClick={() => setSoinOriginFilter('URGENCES')}
                  className={`px-2.5 py-1.5 rounded-lg text-[11px] font-black uppercase transition-all flex items-center gap-1 cursor-pointer ${
                    soinOriginFilter === 'URGENCES'
                      ? 'bg-red-600 text-white shadow-xs'
                      : 'text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30'
                  }`}
                >
                  <Zap size={11} className="fill-current" />
                  <span>Urgences ({urgPendingCount})</span>
                </button>
                <button
                  onClick={() => setSoinOriginFilter('CONSULTATION')}
                  className={`px-2.5 py-1.5 rounded-lg text-[11px] font-black uppercase transition-all flex items-center gap-1 cursor-pointer ${
                    soinOriginFilter === 'CONSULTATION'
                      ? 'bg-blue-600 text-white shadow-xs'
                      : 'text-blue-600 hover:bg-blue-50 dark:hover:bg-blue-950/30'
                  }`}
                >
                  <Stethoscope size={11} />
                  <span>Consultation ({consultPendingCount})</span>
                </button>
                <button
                  onClick={() => setSoinOriginFilter('ACCUEIL')}
                  className={`px-2.5 py-1.5 rounded-lg text-[11px] font-black uppercase transition-all flex items-center gap-1 cursor-pointer ${
                    soinOriginFilter === 'ACCUEIL'
                      ? 'bg-purple-600 text-white shadow-xs'
                      : 'text-purple-600 hover:bg-purple-50 dark:hover:bg-purple-950/30'
                  }`}
                >
                  <Syringe size={11} />
                  <span>Ambulatoire / Accueil ({accueilPendingCount})</span>
                </button>
              </div>
            </div>

            {/* Search Input */}
            <div className="relative flex-1 md:max-w-xs">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={14} />
              <input
                type="text"
                value={soinSearchQuery}
                onChange={(e) => setSoinSearchQuery(e.target.value)}
                placeholder="Rechercher patient, acte, médecin..."
                className="w-full pl-9 pr-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-xs font-bold text-slate-800 dark:text-slate-200 placeholder-slate-400 focus:outline-hidden focus:ring-2 focus:ring-indigo-500/20"
              />
            </div>
          </div>

          {/* TABLE OF PRESCRIBED CARE ACTS */}
          <div className="bg-white dark:bg-slate-900 rounded-[32px] border border-slate-200 dark:border-slate-800 shadow-xs overflow-hidden">
            {(() => {
              const filteredList = nursingActs.filter((act) => {
                // Status filter
                if (soinStatusFilter === 'PENDING' && act.status === 'FAIT') return false;
                if (soinStatusFilter === 'DONE' && act.status !== 'FAIT') return false;

                // Provenance filter
                const isUrgence = act.source === 'URGENCES' || act.priority === 'HIGH';
                const isAccueil = act.source === 'ACCUEIL' || act.origin === 'ACCUEIL';
                const isConsult = !isUrgence && !isAccueil;

                if (soinOriginFilter === 'URGENCES' && !isUrgence) return false;
                if (soinOriginFilter === 'CONSULTATION' && !isConsult) return false;
                if (soinOriginFilter === 'ACCUEIL' && !isAccueil) return false;

                // Search query
                if (!soinSearchQuery.trim()) return true;
                const q = soinSearchQuery.toLowerCase();
                return (
                  (act.patientName && act.patientName.toLowerCase().includes(q)) ||
                  (act.patientId && String(act.patientId).toLowerCase().includes(q)) ||
                  (act.actType && act.actType.toLowerCase().includes(q)) ||
                  (act.prescribedBy && act.prescribedBy.toLowerCase().includes(q)) ||
                  (act.instructions && act.instructions.toLowerCase().includes(q)) ||
                  (act.source && act.source.toLowerCase().includes(q))
                );
              }).sort((a, b) => {
                // 1. Prioritize pending over done
                const isPendingA = a.status !== 'FAIT';
                const isPendingB = b.status !== 'FAIT';
                if (isPendingA && !isPendingB) return -1;
                if (!isPendingA && isPendingB) return 1;

                // 2. Automatically sort URGENCES requests to the top of the pending list!
                const isUrgA = a.source === 'URGENCES' || a.priority === 'HIGH';
                const isUrgB = b.source === 'URGENCES' || b.priority === 'HIGH';
                if (isUrgA && !isUrgB) return -1;
                if (!isUrgA && isUrgB) return 1;

                // 3. Chronological sorting (DESC) - newest first
                const timeA = new Date(a.createdAt || a.prescribedAt || 0).getTime();
                const timeB = new Date(b.createdAt || b.prescribedAt || 0).getTime();
                return timeB - timeA;
              });

              if (filteredList.length === 0) {
                return (
                  <div className="py-20 text-center space-y-3">
                    <div className="w-16 h-16 rounded-3xl bg-slate-100 dark:bg-slate-800 text-slate-400 flex items-center justify-center mx-auto">
                      <Syringe size={32} />
                    </div>
                    <h3 className="text-base font-black text-slate-800 dark:text-slate-200">
                      Aucun soin dans cette vue
                    </h3>
                    <p className="text-xs text-slate-400 max-w-sm mx-auto">
                      Les prescriptions ordonnées par les médecins en Consultation et aux Urgences s'affichent automatiquement ici.
                    </p>
                  </div>
                );
              }

              return (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead>
                      <tr className="bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800 text-[10px] font-black uppercase tracking-wider text-slate-400">
                        <th className="py-4 px-5">Provenance</th>
                        <th className="py-4 px-4">Priorité / Délai</th>
                        <th className="py-4 px-4">Patient</th>
                        <th className="py-4 px-4">Soin & Consignes Médicales</th>
                        <th className="py-4 px-4">Prescripteur</th>
                        <th className="py-4 px-4">Date & Heure</th>
                        <th className="py-4 px-4">Statut</th>
                        <th className="py-4 px-5 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                      {filteredList.map((act) => {
                        const isUrg = act.source === 'URGENCES' || act.priority === 'HIGH';
                        const isDone = act.status === 'FAIT';
                        const isCritique = act.priority === 'CRITIQUE' || act.priority === 'critique';
                        const isUrgent = act.priority === 'URGENT' || act.priority === 'urgent' || act.priority === 'HIGH';

                        return (
                          <tr
                            key={act.id}
                            className={`hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors ${
                              isUrg && !isDone ? 'bg-red-500/5' : ''
                            }`}
                          >
                            {/* Provenance Column */}
                            <td className="py-4 px-5 whitespace-nowrap">
                              {isUrg ? (
                                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[10px] font-black uppercase tracking-wider bg-red-600 text-white shadow-sm ring-2 ring-red-500/20">
                                  <Zap size={11} className="fill-current animate-pulse" />
                                  <span>URGENCES</span>
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[10px] font-black uppercase tracking-wider bg-blue-600 text-white shadow-sm">
                                  <Stethoscope size={11} />
                                  <span>CONSULTATION</span>
                                </span>
                              )}
                            </td>

                            {/* Priorité & Délai Column */}
                            <td className="py-4 px-4 whitespace-nowrap">
                              <div className="flex flex-col gap-1">
                                <span className={`inline-block px-2 py-0.5 rounded-md text-[10px] font-black uppercase border w-fit ${
                                  isUrg || isCritique
                                    ? 'bg-rose-100 text-rose-800 border-rose-300 dark:bg-rose-950/40 dark:text-rose-300'
                                    : isUrgent
                                    ? 'bg-amber-100 text-amber-800 border-amber-300 dark:bg-amber-950/40 dark:text-amber-300'
                                    : 'bg-teal-50 text-teal-700 border-teal-200 dark:bg-teal-950/40 dark:text-teal-300'
                                }`}>
                                  {isUrg ? 'HAUTE (URGENCES)' : (act.priority || 'NORMAL')}
                                </span>
                                {act.timing && (
                                  <span className="text-[10px] text-slate-500 font-bold">
                                    {act.timing}
                                  </span>
                                )}
                              </div>
                            </td>

                            {/* Patient Column */}
                            <td className="py-4 px-4">
                              <div className="flex items-center gap-2 flex-wrap">
                                <p className="font-black text-slate-900 dark:text-white text-sm">
                                  {act.patientName}
                                </p>
                                <PaymentStatusBadge
                                  status={resolvePaymentBadgeStatus({
                                    item: act,
                                    paymentRequests,
                                    patientIds: [act.patientId, act.dmeId].filter(Boolean),
                                    visiteId: act.visite_id,
                                  })}
                                />
                              </div>
                              {act.locationBadge && (
                                <span className="inline-flex items-center gap-1 mt-0.5 mb-0.5 px-2 py-0.5 rounded-md bg-indigo-50 text-indigo-700 border border-indigo-200 text-[10px] font-black uppercase">
                                  🛏️ {act.locationBadge}
                                </span>
                              )}
                              <p className="text-[11px] text-slate-400 font-medium">
                                #{act.patientId || act.id?.slice(0, 6)}
                                {act.age ? ` • ${act.age} ans` : ''}
                                {act.gender ? ` • ${act.gender}` : ''}
                              </p>
                            </td>

                            {/* Acte / Soin Prescrit Column */}
                            <td className="py-4 px-4 max-w-xs">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <p className="font-black text-slate-900 dark:text-white text-xs flex items-center gap-1.5">
                                  <Syringe size={13} className="text-indigo-600 shrink-0" />
                                  <span>{act.actType}</span>
                                </p>
                                <PaymentStatusBadge
                                  status={resolvePaymentBadgeStatus({
                                    item: act,
                                    paymentRequests,
                                    patientIds: [act.patientId, act.dmeId].filter(Boolean),
                                    visiteId: act.visite_id,
                                  })}
                                />
                              </div>
                              {act.instructions ? (
                                <p className="text-[11px] text-slate-500 dark:text-slate-400 font-medium truncate mt-0.5" title={act.instructions}>
                                  {act.instructions}
                                </p>
                              ) : (
                                <span className="text-[10px] text-slate-400 italic">Protocole standard</span>
                              )}
                            </td>

                            {/* Prescripteur Column */}
                            <td className="py-4 px-4 whitespace-nowrap">
                              <p className="font-bold text-slate-800 dark:text-slate-200 text-xs">
                                {act.prescribedBy || (isUrg ? 'Dr. Urgentiste' : 'Dr. Traitant')}
                              </p>
                              <span className="text-[10px] text-slate-400">
                                {act.prescribedByRole || (isUrg ? 'Médecin Urgentiste' : 'Médecin')}
                              </span>
                            </td>

                            {/* Date & Heure Column */}
                            <td className="py-4 px-4 whitespace-nowrap">
                              <p className="text-xs font-bold text-slate-700 dark:text-slate-300">
                                {act.date || '--'}
                              </p>
                              <p className="text-[10px] text-slate-400">
                                {act.time || '--'}
                              </p>
                            </td>

                            {/* Statut Column */}
                            <td className="py-4 px-4 whitespace-nowrap">
                              {isDone ? (
                                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-black uppercase bg-emerald-100 text-emerald-800 border border-emerald-300 dark:bg-emerald-950/40 dark:text-emerald-300">
                                  <CheckCircle2 size={11} />
                                  <span>FAIT</span>
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-black uppercase bg-amber-100 text-amber-800 border border-amber-300 dark:bg-amber-950/40 dark:text-amber-300">
                                  <Clock size={11} />
                                  <span>EN ATTENTE</span>
                                </span>
                              )}
                            </td>

                            {/* Action Column */}
                            <td className="py-4 px-5 text-right whitespace-nowrap">
                              {isDone ? (
                                <button
                                  type="button"
                                  onClick={() => setSelectedActForExecution(act)}
                                  className="px-3.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-300 rounded-xl text-xs font-bold transition-all inline-flex items-center gap-1.5 cursor-pointer"
                                >
                                  <FileText size={13} />
                                  <span>Voir Rapport</span>
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={async () => {
                                    setSelectedActForExecution(act);
                                    setExecutionNotes(act.instructions ? `Soin réalisé selon consignes médicales.` : '');
                                    // Auto-clear from Accueil Salle d'Attente upon nurse taking charge
                                    try {
                                      const pid = act.patientId || act.patientDme;
                                      if (pid) {
                                        const qSnap = await getDocs(query(collection(db, 'service_queues'), where('patientId', '==', pid)));
                                        qSnap.docs.forEach(d => {
                                          const qData = d.data();
                                          if (belongsToTenant(qData, activeTenantId) && (qData.status === 'waiting' || qData.status === 'waiting_triage')) {
                                            updateDoc(d.ref, {
                                              takenInCharge: true,
                                              attente_module: 'EN_COURS',
                                              calledAt: new Date().toISOString()
                                            }).catch(() => {});
                                          }
                                        });
                                      }
                                    } catch (e) {
                                      console.error('Error clearing queue on act execution:', e);
                                    }
                                  }}
                                  className={`px-4 py-2 text-white rounded-xl text-xs font-black uppercase tracking-wider transition-all inline-flex items-center gap-1.5 shadow-sm cursor-pointer ${
                                    isUrg
                                      ? 'bg-red-600 hover:bg-red-700 ring-2 ring-red-500/20 animate-pulse'
                                      : 'bg-indigo-600 hover:bg-indigo-700'
                                  }`}
                                >
                                  <Syringe size={13} />
                                  <span>Exécuter le Soin</span>
                                </button>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              );
            })()}
          </div>

          {/* EXECUTION MODAL / DRAWER */}
          {selectedActForExecution && (
            <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 animate-in fade-in duration-200">
              <div className="bg-white dark:bg-slate-900 rounded-[32px] border border-slate-200 dark:border-slate-800 max-w-2xl w-full p-6 md:p-8 space-y-6 shadow-2xl relative max-h-[90vh] overflow-y-auto">
                {/* Modal Top Bar */}
                <div className="flex items-start justify-between gap-4 pb-4 border-b border-slate-100 dark:border-slate-800">
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      {/* Provenance Badge */}
                      {selectedActForExecution.source === 'URGENCES' || selectedActForExecution.priority === 'HIGH' ? (
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase bg-red-600 text-white shadow-xs">
                          <Zap size={10} className="fill-current" />
                          <span>URGENCES</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase bg-blue-600 text-white shadow-xs">
                          <Stethoscope size={10} />
                          <span>CONSULTATION</span>
                        </span>
                      )}

                      <span className={`text-[10px] font-black uppercase px-2.5 py-0.5 rounded-full border ${
                        selectedActForExecution.status === 'FAIT'
                          ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                          : 'bg-amber-100 text-amber-800 border-amber-300'
                      }`}>
                        {selectedActForExecution.status === 'FAIT' ? '✓ Soin Réalisé' : '● À Exécuter'}
                      </span>
                    </div>

                    <h3 className="text-xl font-black text-slate-900 dark:text-white mt-2">
                      {selectedActForExecution.actType}
                    </h3>
                    <p className="text-xs text-slate-500 font-bold mt-0.5">
                      Patient : <strong className="text-slate-800 dark:text-slate-200">{selectedActForExecution.patientName}</strong>
                      <span className="font-mono text-slate-400 ml-2">#{selectedActForExecution.patientId}</span>
                    </p>
                  </div>

                  <button
                    onClick={() => setSelectedActForExecution(null)}
                    className="p-2 text-slate-400 hover:text-slate-600 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                  >
                    <X size={20} />
                  </button>
                </div>

                {/* Prescription details box */}
                <div className="p-4 bg-indigo-50/70 dark:bg-indigo-950/40 border border-indigo-200 dark:border-indigo-800 rounded-2xl space-y-3">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-black text-indigo-900 dark:text-indigo-300 flex items-center gap-1.5">
                      <Stethoscope size={15} />
                      Prescription Médicale
                    </span>
                    <span className="text-[10px] font-bold text-indigo-600 dark:text-indigo-400">
                      {selectedActForExecution.date} à {selectedActForExecution.time}
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-3 text-xs">
                    <div>
                      <span className="text-[10px] font-bold text-slate-400 uppercase block">Prescrit par</span>
                      <strong className="text-slate-800 dark:text-slate-200">
                        {selectedActForExecution.prescribedBy || 'Médecin'}
                      </strong>
                    </div>
                    <div>
                      <span className="text-[10px] font-bold text-slate-400 uppercase block">Priorité & Échéance</span>
                      <strong className="text-slate-800 dark:text-slate-200 uppercase">
                        {selectedActForExecution.priority || 'NORMAL'} • {selectedActForExecution.timing || 'STAT'}
                      </strong>
                    </div>
                  </div>

                  {selectedActForExecution.instructions && (
                    <div className="pt-2 border-t border-indigo-100 dark:border-indigo-900/60">
                      <span className="text-[10px] font-black uppercase text-indigo-700 dark:text-indigo-400 block mb-1">
                        Consignes & Posologie du Médecin :
                      </span>
                      <p className="text-xs text-slate-800 dark:text-slate-200 font-medium whitespace-pre-wrap bg-white dark:bg-slate-900 p-3 rounded-xl border border-indigo-100 dark:border-indigo-900/80">
                        {selectedActForExecution.instructions}
                      </p>
                    </div>
                  )}
                </div>

                {/* Action form or completion record */}
                {selectedActForExecution.status !== 'FAIT' ? (
                  <div className="space-y-4 pt-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h4 className="text-xs font-black uppercase tracking-wider text-slate-800 dark:text-slate-200 flex items-center gap-2">
                        <div className="w-2 h-2 rounded-full bg-amber-500 animate-ping" />
                        Observations et Rapport d'Exécution Infirmier
                      </h4>
                      <VoiceDictationButton
                        currentValue={executionNotes}
                        onTranscript={(txt) => setExecutionNotes(txt)}
                        fieldLabel="Rapport d'exécution infirmier"
                      />
                    </div>

                    <div>
                      <textarea
                        rows={4}
                        value={executionNotes}
                        onChange={(e) => setExecutionNotes(e.target.value)}
                        placeholder="Précisez le matériel utilisé, le site d'injection / pansement, la tolérance du patient, les constantes de contrôle..."
                        className="w-full p-3.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-2xl text-xs font-medium text-slate-800 dark:text-slate-200 placeholder-slate-400 focus:outline-hidden focus:ring-2 focus:ring-indigo-500/20"
                      />
                    </div>

                    <div className="flex items-center gap-3 pt-2">
                      <button
                        type="button"
                        onClick={() => setSelectedActForExecution(null)}
                        className="px-5 py-3 rounded-2xl border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-all cursor-pointer"
                      >
                        Annuler
                      </button>

                      <button
                        type="button"
                        disabled={isExecutingAct}
                        onClick={() => handleMarkActAsDone(selectedActForExecution)}
                        className="flex-1 py-3.5 px-6 bg-emerald-600 hover:bg-emerald-700 text-white rounded-2xl text-xs font-black uppercase tracking-wider transition-all shadow-md flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
                      >
                        {isExecutingAct ? (
                          <>
                            <RefreshCw size={14} className="animate-spin" />
                            <span>Validation du soin en cours...</span>
                          </>
                        ) : (
                          <>
                            <Check size={16} />
                            <span>Valider la Réalisation du Soin (Marquer FAIT)</span>
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="p-5 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 rounded-2xl space-y-3">
                    <div className="flex items-center gap-2 text-emerald-800 dark:text-emerald-300 font-black text-xs uppercase tracking-wider">
                      <CheckCircle2 size={18} className="text-emerald-600 dark:text-emerald-400" />
                      <span>Rapport d'Exécution Médicale & Traçabilité</span>
                    </div>

                    <div className="text-xs text-slate-700 dark:text-slate-300 space-y-1">
                      <p>
                        <strong>Soignant exécutant :</strong> {selectedActForExecution.executedBy || 'Infirmier(ère)'}
                      </p>
                      <p>
                        <strong>Horodatage d'exécution :</strong> {selectedActForExecution.executionDate} à {selectedActForExecution.executionTime}
                      </p>
                    </div>

                    {selectedActForExecution.executionNotes && (
                      <div className="p-3 bg-white dark:bg-slate-900 rounded-xl border border-emerald-100 dark:border-emerald-900/60 text-xs text-slate-800 dark:text-slate-200">
                        <span className="text-[10px] font-black text-slate-400 uppercase tracking-widest block mb-1">
                          Observations cliniques infirmières :
                        </span>
                        <p className="font-medium whitespace-pre-wrap">{selectedActForExecution.executionNotes}</p>
                      </div>
                    )}

                    <div className="pt-2 text-right">
                      <button
                        onClick={() => setSelectedActForExecution(null)}
                        className="px-5 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-bold cursor-pointer"
                      >
                        Fermer
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* HISTORIQUE SOINS & TRIAGES TAB (Tous les infirmiers de l'établissement) */}
      {activeTab === 'historique' && (() => {
        const executedSoinsHistory = nursingActs.filter((a) => {
          const st = String(a.statut || a.status || a.clinicalStatus || '').toUpperCase();
          return ['FAIT', 'REALISE', 'RÉALISÉ', 'TERMINE', 'TERMINÉ', 'EFFECTUE', 'EFFECTUÉ', 'COMPLETED', 'DONE'].includes(st);
        });

        // Distinct executing nurse names across both soins and triages for optional filter
        const availableNurses = Array.from(
          new Set([
            ...executedSoinsHistory.map((a) => resolveHistoryNurseName(a)),
            ...triageHistory.map((t) => resolveHistoryNurseName(t)),
          ].filter((n) => n && n !== '--'))
        ).sort((a, b) => a.localeCompare(b, 'fr'));

        const qLower = historySearch.trim().toLowerCase();

        const filteredSoinsHistory = executedSoinsHistory.filter((a) => {
          const ts = a.executedAt || a.completedAt || a.cloturedAt || a.createdAt || '';
          const matchesDate = !selectedDate || ts.startsWith(selectedDate);
          const pName = resolveHistoryPatientName(a);
          const nName = resolveHistoryNurseName(a);
          const actLabel = String(a.careName || a.actName || a.actType || a.name || a.motif || '').trim();
          const matchesNurse = historyNurseFilter === 'ALL' || nName === historyNurseFilter;
          const matchesSearch =
            !qLower ||
            pName.toLowerCase().includes(qLower) ||
            nName.toLowerCase().includes(qLower) ||
            actLabel.toLowerCase().includes(qLower);
          return matchesDate && matchesNurse && matchesSearch;
        });

        const filteredTriageHistory = triageHistory.filter((t) => {
          const matchesDate = !selectedDate || t.createdAt?.startsWith(selectedDate);
          const pName = resolveHistoryPatientName(t);
          const nName = resolveHistoryNurseName(t);
          const matchesNurse = historyNurseFilter === 'ALL' || nName === historyNurseFilter;
          const matchesSearch =
            !qLower ||
            pName.toLowerCase().includes(qLower) ||
            nName.toLowerCase().includes(qLower);
          return matchesDate && matchesNurse && matchesSearch;
        });

        const formatDateTimeCell = (iso?: string) => {
          if (!iso) return '--';
          const d = new Date(iso);
          if (isNaN(d.getTime())) return iso;
          const timeStr = d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
          if (selectedDate) return timeStr;
          return `${d.toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit' })} • ${timeStr}`;
        };

        return (
          <div className="bg-white p-6 md:p-8 rounded-[32px] border border-slate-200 shadow-xs space-y-6 animate-in fade-in duration-300">
            <div className="flex flex-col lg:flex-row items-start lg:items-center justify-between gap-4">
              <div>
                <h3 className="text-xl font-black text-slate-900">
                  {historySubView === 'soins'
                    ? 'Historique des Soins & Actes Réalisés'
                    : 'Historique & Registre des Triages'}
                </h3>
                <p className="text-xs text-slate-500 font-medium">
                  Traçabilité complète de tous les infirmiers de l&apos;établissement ({executedSoinsHistory.length} soin{executedSoinsHistory.length > 1 ? 's' : ''} réalisé{executedSoinsHistory.length > 1 ? 's' : ''} • {triageHistory.length} triage{triageHistory.length > 1 ? 's' : ''})
                </p>
              </div>

              {/* Sub-view Switcher: Soins Réalisés vs Triages */}
              <div className="inline-flex items-center p-1 rounded-xl bg-slate-100 border border-slate-200">
                <button
                  type="button"
                  onClick={() => setHistorySubView('soins')}
                  className={`px-3.5 py-1.5 rounded-lg text-xs font-black transition-all flex items-center gap-1.5 ${
                    historySubView === 'soins'
                      ? 'bg-emerald-600 text-white shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Syringe size={13} />
                  Soins Réalisés ({filteredSoinsHistory.length})
                </button>
                <button
                  type="button"
                  onClick={() => setHistorySubView('triages')}
                  className={`px-3.5 py-1.5 rounded-lg text-xs font-black transition-all flex items-center gap-1.5 ${
                    historySubView === 'triages'
                      ? 'bg-blue-600 text-white shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Activity size={13} />
                  Triages & Constantes ({filteredTriageHistory.length})
                </button>
              </div>
            </div>

            {/* Filters row */}
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex items-center gap-1.5">
                <input
                  type="date"
                  value={selectedDate}
                  onChange={(e) => setSelectedDate(e.target.value)}
                  className="p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800"
                />
                {selectedDate && (
                  <button
                    type="button"
                    onClick={() => setSelectedDate('')}
                    className="px-2.5 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-600 rounded-xl text-[11px] font-bold transition-colors"
                    title="Afficher toutes les dates"
                  >
                    Toutes dates
                  </button>
                )}
              </div>

              <select
                value={historyNurseFilter}
                onChange={(e) => setHistoryNurseFilter(e.target.value)}
                className="p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800"
              >
                <option value="ALL">Tous les infirmiers ({availableNurses.length})</option>
                {availableNurses.map((nurse) => (
                  <option key={nurse} value={nurse}>{nurse}</option>
                ))}
              </select>

              <div className="relative flex-1 min-w-[220px]">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={14} />
                <input
                  type="text"
                  value={historySearch}
                  onChange={(e) => setHistorySearch(e.target.value)}
                  placeholder="Rechercher patient, soin ou infirmier(ère)..."
                  className="w-full pl-9 pr-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold"
                />
              </div>
            </div>

            {historySubView === 'soins' ? (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-[10px] font-black text-slate-400 uppercase tracking-wider">
                      <th className="pb-3">Heure & Date</th>
                      <th className="pb-3">Patient</th>
                      <th className="pb-3">Soin / Acte Réalisé</th>
                      <th className="pb-3">Origine</th>
                      <th className="pb-3">Notes / Observations</th>
                      <th className="pb-3">Statut</th>
                      <th className="pb-3">Infirmier(ère) Exécutant(e)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredSoinsHistory.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="py-10 text-center text-slate-400 font-medium">
                          Aucun soin réalisé trouvé pour les filtres sélectionnés.
                        </td>
                      </tr>
                    ) : (
                      filteredSoinsHistory.map((act, idx) => {
                        const pName = resolveHistoryPatientName(act);
                        const nName = resolveHistoryNurseName(act);
                        const actLabel = act.careName || act.actName || act.actType || act.name || act.motif || 'Soin infirmier';
                        const originLabel = act.origin || act.source || act.service || 'SOINS';
                        const ts = act.executedAt || act.completedAt || act.cloturedAt || act.createdAt;
                        return (
                          <tr
                            key={act.id || idx}
                            onClick={() =>
                              setSelectedActDetail({
                                act,
                                group: {
                                  patientName: pName,
                                  patientDme: act.patientDme || act.dmeId || act.patientId || '',
                                  locationLabel: originLabel,
                                  originBadgeStyle: 'bg-emerald-100 text-emerald-800 border-emerald-200',
                                },
                              })
                            }
                            className="hover:bg-emerald-50/40 transition-colors cursor-pointer"
                            title="Cliquer pour voir tous les détails du soin"
                          >
                            <td className="py-3 font-mono text-[11px] text-slate-500 whitespace-nowrap">
                              {formatDateTimeCell(ts)}
                            </td>
                            <td className="py-3 font-black text-slate-900">{pName}</td>
                            <td className="py-3 font-bold text-slate-800">{actLabel}</td>
                            <td className="py-3">
                              <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-600 text-[10px] font-bold uppercase">
                                {originLabel}
                              </span>
                            </td>
                            <td className="py-3 text-slate-500 max-w-[240px] truncate" title={act.executionNotes || ''}>
                              {act.executionNotes || '—'}
                            </td>
                            <td className="py-3">
                              <span className="px-2.5 py-0.5 rounded-full text-[9px] font-black uppercase tracking-wider bg-emerald-100 text-emerald-700">
                                FAIT
                              </span>
                            </td>
                            <td className="py-3 font-bold text-slate-800">
                              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-blue-50 text-blue-800 border border-blue-100 text-[11px] font-bold">
                                <User size={12} className="text-blue-600 shrink-0" />
                                {nName}
                              </span>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-[10px] font-black text-slate-400 uppercase tracking-wider">
                      <th className="pb-3">Heure & Date</th>
                      <th className="pb-3">Patient</th>
                      <th className="pb-3">TA (mmHg)</th>
                      <th className="pb-3">FC (bpm)</th>
                      <th className="pb-3">T° (°C)</th>
                      <th className="pb-3">SpO2 (%)</th>
                      <th className="pb-3">IMC</th>
                      <th className="pb-3">Priorité</th>
                      <th className="pb-3">Infirmier(ère)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredTriageHistory.length === 0 ? (
                      <tr>
                        <td colSpan={9} className="py-10 text-center text-slate-400 font-medium">
                          Aucun triage enregistré pour les filtres sélectionnés.
                        </td>
                      </tr>
                    ) : (
                      filteredTriageHistory.map((t, idx) => {
                        const pName = resolveHistoryPatientName(t);
                        const nName = resolveHistoryNurseName(t);
                        return (
                          <tr key={t.id || idx} className="hover:bg-slate-50/70 transition-colors">
                            <td className="py-3 font-mono text-[11px] text-slate-500 whitespace-nowrap">
                              {formatDateTimeCell(t.createdAt)}
                            </td>
                            <td className="py-3 font-black text-slate-900">{pName}</td>
                            <td className="py-3 font-bold text-slate-700">{t.vitals?.bp || (t.vitals?.bpSys ? `${t.vitals.bpSys}/${t.vitals.bpDia}` : '--')}</td>
                            <td className="py-3 font-bold text-slate-700">{t.vitals?.heartRate || t.vitals?.pulse || '--'}</td>
                            <td className="py-3 font-bold text-slate-700">{t.vitals?.temp ? `${t.vitals.temp}°` : '--'}</td>
                            <td className="py-3 font-bold text-slate-700">{t.vitals?.spo2 ? `${t.vitals.spo2}%` : '--'}</td>
                            <td className="py-3 font-bold text-slate-700">{t.vitals?.bmi || '--'}</td>
                            <td className="py-3">
                              <span className={`px-2.5 py-0.5 rounded-full text-[9px] font-black uppercase tracking-wider ${
                                t.priority === 'critique' ? 'bg-rose-100 text-rose-700' :
                                t.priority === 'urgent' ? 'bg-amber-100 text-amber-700' :
                                'bg-emerald-100 text-emerald-700'
                              }`}>
                                {t.priority || 'normal'}
                              </span>
                            </td>
                            <td className="py-3 font-bold text-slate-800">
                              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-100 text-slate-800 text-[11px] font-bold">
                                {nName}
                              </span>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        );
      })()}

      {/* UNIFIED SOINS & ACTES INFIRMIERS — GROUPED BY PATIENT ACROSS ALL MODULES */}
      {(activeTab === 'soins' || activeTab === 'soins_hosp' || activeTab === 'hospitalisation') && (
        <div className="bg-white rounded-[28px] border border-slate-200 p-4 sm:p-5 shadow-xs space-y-4 animate-in fade-in duration-200">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100 pb-3">
            <div>
              <h2 className="text-base font-black text-slate-900 flex items-center gap-2">
                <Syringe size={18} className="text-indigo-600" />
                <span>Soins &amp; Actes Infirmiers à Exécuter</span>
              </h2>
              <p className="text-[11px] text-slate-500 font-medium">
                Hospitalisation, Urgences, Consultation &amp; Accueil • Les soins déjà exécutés sont archivés dans Historique.
              </p>
            </div>
            <div className="flex items-center gap-2 flex-wrap shrink-0">
              <span className="px-3 py-1 bg-indigo-50 text-indigo-700 border border-indigo-200 rounded-xl text-xs font-black">
                {pendingActsCount} soin(s) à faire • {groupedHospitalisationPatients.length} patient(s)
              </span>
              <button
                type="button"
                onClick={() => {
                  setHistorySubView('soins');
                  setActiveTab('historique');
                }}
                className="px-3 py-1.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 rounded-xl text-xs font-black cursor-pointer transition-colors flex items-center gap-1.5"
              >
                <History size={13} />
                <span>Historique des soins exécutés →</span>
              </button>
            </div>
          </div>

          {/* Structured 2-Row Filter Bar: Row 1 Search & Time, Row 2 Clearly Labeled Origin & Status Groups */}
          <div className="bg-slate-50/90 p-3.5 rounded-2xl border border-slate-200/80 space-y-3">
            <div className="flex flex-col sm:flex-row gap-2.5">
              <div className="relative flex-1">
                <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={hospSearchQuery}
                  onChange={(e) => setHospSearchQuery(e.target.value)}
                  data-guide-title="Recherche Patient / Lit"
                  data-guide-desc="Filtre instantanément les cartes de soins infirmiers par nom de patient, N° DME, chambre ou numéro de lit."
                  placeholder="Rechercher Patient, N° DME, Chambre ou Lit..."
                  className="w-full pl-9 pr-7 py-2 bg-white border border-slate-200 rounded-xl text-xs font-bold text-slate-800 outline-none focus:border-indigo-500"
                />
                {hospSearchQuery && (
                  <button
                    type="button"
                    onClick={() => setHospSearchQuery('')}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                  >
                    <X size={13} />
                  </button>
                )}
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <label className="text-[10px] font-black uppercase tracking-wider text-slate-500">Heure :</label>
                <input
                  type="time"
                  value={hospTimeFilter}
                  onChange={(e) => setHospTimeFilter(e.target.value)}
                  className="px-2.5 py-1.5 bg-white border border-slate-200 rounded-xl text-xs font-bold text-slate-700 outline-none focus:border-indigo-500"
                />
                {hospTimeFilter && (
                  <button
                    type="button"
                    onClick={() => setHospTimeFilter('')}
                    className="text-[10px] font-bold text-slate-500 hover:text-rose-600 cursor-pointer"
                  >
                    Effacer
                  </button>
                )}
              </div>
            </div>

            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5 pt-2 border-t border-slate-200/70">
              {/* Origin Filter Group */}
              <div
                data-guide-title="Filtre par Service d'Origine"
                data-guide-desc="Isole les soins prescrits provenant de l'Hospitalisation, des Urgences ou de la Consultation / Accueil dans une vue unifiée."
                className="flex flex-wrap items-center gap-1.5"
              >
                <span className="text-[10px] font-black uppercase tracking-wider text-slate-500 mr-1">
                  Origine :
                </span>
                {[
                  { id: 'ALL' as const, label: 'Toutes', count: groupedHospitalisationPatients.length },
                  { id: 'HOSPITALISATION' as const, label: '🛏️ Hospitalisation', count: groupedHospitalisationPatients.filter(g => g.origins.has('HOSPITALISATION')).length },
                  { id: 'URGENCES' as const, label: '🚨 Urgences', count: groupedHospitalisationPatients.filter(g => g.origins.has('URGENCES')).length },
                  { id: 'CONSULTATION_ACCUEIL' as const, label: '🩺 Consult / Accueil', count: groupedHospitalisationPatients.filter(g => g.origins.has('CONSULTATION') || g.origins.has('ACCUEIL')).length },
                ].map((pill) => (
                  <button
                    key={pill.id}
                    type="button"
                    onClick={() => setUnifiedOriginFilter(pill.id)}
                    className={`px-2.5 py-1.5 rounded-xl text-[10px] font-black uppercase tracking-wider border transition-colors cursor-pointer whitespace-nowrap ${
                      unifiedOriginFilter === pill.id
                        ? 'bg-indigo-600 text-white border-indigo-600 shadow-xs'
                        : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    {pill.label} ({pill.count})
                  </button>
                ))}
              </div>

              {/* SLA / Status Filter Group */}
              <div
                data-guide-title="Filtres SLA & Retard"
                data-guide-desc="Priorise les soins en retard (rouge), imminents (jaune) ou à venir."
                className="flex flex-wrap items-center gap-1.5"
              >
                <span className="text-[10px] font-black uppercase tracking-wider text-slate-500 mr-1">
                  Priorité :
                </span>
                {[
                  { id: 'ALL' as const, label: 'Tous', activeCls: 'bg-slate-900 text-white border-slate-900', idleCls: 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100' },
                  { id: 'OVERDUE' as const, label: `🔴 Retard (${groupedHospitalisationPatients.filter(g => g.overdueCount > 0).length})`, activeCls: 'bg-rose-600 text-white border-rose-600', idleCls: 'bg-white text-rose-700 border-rose-200 hover:bg-rose-50' },
                  { id: 'IMMINENT' as const, label: `🟡 Imminent (${groupedHospitalisationPatients.filter(g => g.imminentCount > 0).length})`, activeCls: 'bg-amber-500 text-white border-amber-500', idleCls: 'bg-white text-amber-700 border-amber-200 hover:bg-amber-50' },
                  { id: 'UPCOMING' as const, label: '🕒 À exécuter', activeCls: 'bg-teal-600 text-white border-teal-600', idleCls: 'bg-white text-teal-700 border-teal-200 hover:bg-teal-50' },
                ].map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => setHospSlaFilter(s.id)}
                    className={`px-2.5 py-1.5 rounded-xl text-[10px] font-black uppercase tracking-wider border transition-colors cursor-pointer whitespace-nowrap ${
                      hospSlaFilter === s.id ? s.activeCls : s.idleCls
                    }`}
                  >
                    {s.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {filteredHospitalisationPatients.length === 0 ? (
            <div className="py-10 text-center text-slate-400 text-xs font-bold">
              Aucun patient ne correspond aux filtres sélectionnés.
            </div>
          ) : (
            <div className="space-y-3">
              {filteredHospitalisationPatients.map((group) => {
                const isCollapsed = Boolean(collapsedBedGroups[group.groupKey]);
                const hasOverdue = group.overdueCount > 0;
                const hasImminent = !hasOverdue && group.imminentCount > 0;

                const cardBorderClass = hasOverdue
                  ? 'border-2 border-rose-400 ring-4 ring-rose-500/15 shadow-md shadow-rose-500/10'
                  : hasImminent
                  ? 'border-2 border-amber-300 ring-2 ring-amber-400/15 shadow-xs'
                  : 'border border-slate-200';

                const headerBgClass = hasOverdue
                  ? 'bg-rose-50/80 hover:bg-rose-50'
                  : hasImminent
                  ? 'bg-amber-50/60 hover:bg-amber-50'
                  : 'bg-slate-50/80 hover:bg-slate-100/70';

                return (
                  <div
                    key={group.groupKey}
                    className={`rounded-2xl overflow-hidden bg-white transition-all ${cardBorderClass}`}
                  >
                    {/* Smart Header (Accordion Toggle + Overdue Roll-up) */}
                    <button
                      type="button"
                      onClick={() =>
                        setCollapsedBedGroups((prev) => ({
                          ...prev,
                          [group.groupKey]: !prev[group.groupKey],
                        }))
                      }
                      className={`w-full px-4 py-3 flex items-center justify-between gap-3 text-left transition-colors cursor-pointer ${headerBgClass}`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0 flex-wrap">
                        {hasOverdue && (
                          <span
                            className="w-3 h-3 rounded-full bg-rose-600 animate-pulse ring-4 ring-rose-500/30 shrink-0"
                            title="Soin(s) en retard"
                          />
                        )}
                        {hasImminent && (
                          <span
                            className="w-2.5 h-2.5 rounded-full bg-amber-500 animate-pulse shrink-0"
                            title="Soin(s) imminent(s)"
                          />
                        )}
                        <span className={`px-2.5 py-0.5 border rounded-lg text-[11px] font-black uppercase tracking-wide shrink-0 ${group.originBadgeStyle || 'bg-purple-100 text-purple-800 border-purple-200'}`}>
                          {group.locationLabel}
                        </span>
                        <span className="text-sm sm:text-base font-black text-slate-900 truncate">
                          {group.patientName}
                        </span>
                        {group.patientDme && (
                          <span className="text-[10px] font-mono font-bold text-slate-500 bg-white/80 px-2 py-0.5 rounded-md border border-slate-200 shrink-0">
                            {group.patientDme}
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        {hasOverdue && (
                          <span className="px-2.5 py-0.5 rounded-full bg-rose-600 text-white text-[10px] font-black uppercase tracking-wider flex items-center gap-1 animate-pulse">
                            <AlertTriangle size={11} />
                            {group.overdueCount} en retard
                          </span>
                        )}
                        {group.imminentCount > 0 && (
                          <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 border border-amber-300 text-[10px] font-black uppercase">
                            {group.imminentCount} imminent(s)
                          </span>
                        )}
                        <span className="px-2.5 py-0.5 rounded-full bg-white border border-slate-200 text-slate-700 text-[10px] font-black">
                          {group.pendingTasks.length} à faire
                        </span>
                        <ChevronRight
                          size={16}
                          className={`text-slate-500 transition-transform duration-150 ${
                            isCollapsed ? '' : 'rotate-90'
                          }`}
                        />
                      </div>
                    </button>

                    {/* Accordion Body: Card Grid of Pending Tasks */}
                    {!isCollapsed && (
                      <div className="p-3.5 border-t border-slate-100">
                        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
                          {group.pendingTasks.map((act) => {
                            const isExplicitSched = hasExplicitSchedule(act);
                            const prescribedTimeStr = act.createdAt && !isNaN(new Date(act.createdAt).getTime())
                              ? new Date(act.createdAt).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })
                              : '--:--';
                            const prescribedDateStr = act.createdAt && !isNaN(new Date(act.createdAt).getTime())
                              ? new Date(act.createdAt).toLocaleDateString('fr-FR')
                              : (act.admittedAt || '');
                            const schedTime = isExplicitSched
                              ? (act.scheduledTime ||
                                new Date(act.scheduledAt).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }))
                              : prescribedTimeStr;
                            const schedDate = isExplicitSched
                              ? (act.scheduledDate || act.date || '')
                              : prescribedDateStr;
                            const schedMs = isExplicitSched ? getActScheduledMs(act) : Number.MAX_SAFE_INTEGER;
                            const diffMin = isExplicitSched && schedMs !== Number.MAX_SAFE_INTEGER ? (schedMs - nowMs) / 60000 : 999;
                            const slaState: 'OVERDUE' | 'IMMINENT' | 'UPCOMING' | 'UNSCHEDULED' = !isExplicitSched
                              ? 'UNSCHEDULED'
                              : diffMin <= 0
                              ? 'OVERDUE'
                              : diffMin <= 30
                              ? 'IMMINENT'
                              : 'UPCOMING';

                            const rowStyle =
                              slaState === 'OVERDUE'
                                ? 'bg-rose-50/75 border-rose-300 shadow-2xs hover:border-rose-400 hover:shadow-md'
                                : slaState === 'IMMINENT'
                                ? 'bg-amber-50/70 border-amber-300 shadow-2xs hover:border-amber-400 hover:shadow-md'
                                : slaState === 'UNSCHEDULED'
                                ? 'bg-teal-50/35 border-teal-200 hover:border-teal-400 hover:shadow-md'
                                : 'bg-white border-slate-200 hover:border-indigo-300 hover:shadow-md';

                            const timeBadgeStyle =
                              slaState === 'OVERDUE'
                                ? 'bg-rose-600 text-white border-rose-600'
                                : slaState === 'IMMINENT'
                                ? 'bg-amber-500 text-white border-amber-500 animate-pulse'
                                : slaState === 'UNSCHEDULED'
                                ? 'bg-teal-100 text-teal-800 border-teal-200'
                                : 'bg-slate-200/80 text-slate-700 border-slate-300';

                            const slaLabel =
                              slaState === 'OVERDUE'
                                ? 'En retard'
                                : slaState === 'IMMINENT'
                                ? 'Imminent'
                                : slaState === 'UNSCHEDULED'
                                ? 'À exécuter'
                                : 'À venir';

                            const prescriberLabel = act.prescriberName || act.requestedBy || act.doctorName || '';
                            const notePreview = act.instructions || act.notes || act.motif || '';
                            const isPaidCard = isNursingActPaid(act);
                            const unitPCard = Number(act.unitPrice ?? act.price ?? 0);

                            return (
                              <div
                                key={act.id}
                                onClick={() => setSelectedActDetail({ act, group })}
                                className={`p-3.5 rounded-2xl border flex flex-col justify-between gap-2.5 transition-all cursor-pointer ${rowStyle}`}
                                title="Cliquer pour voir tous les détails du soin"
                              >
                                <div className="space-y-2">
                                  <div className="flex items-center justify-between gap-2">
                                    <div className="flex items-center gap-1.5 flex-wrap">
                                      <span className={`px-2 py-0.5 rounded-lg border font-mono text-[11px] font-black ${timeBadgeStyle}`}>
                                        {schedTime}
                                      </span>
                                      <span
                                        className={`px-2 py-0.5 rounded-md text-[9px] font-black uppercase tracking-wider ${
                                          slaState === 'OVERDUE'
                                            ? 'bg-rose-100 text-rose-700'
                                            : slaState === 'IMMINENT'
                                            ? 'bg-amber-100 text-amber-800'
                                            : slaState === 'UNSCHEDULED'
                                            ? 'bg-teal-100 text-teal-800'
                                            : 'bg-slate-100 text-slate-600'
                                        }`}
                                      >
                                        {slaLabel}
                                      </span>
                                    </div>
                                    <div className="flex items-center gap-1 shrink-0">
                                      {act._originInfo?.shortTag && (
                                        <span className={`px-1.5 py-0.5 rounded-md text-[9px] font-black border ${act._originInfo.badgeStyle}`}>
                                          {act._originInfo.shortTag}
                                        </span>
                                      )}
                                      {isPaidCard ? (
                                        <span className="px-1.5 py-0.5 rounded-md text-[9px] font-black bg-emerald-50 text-emerald-700 border border-emerald-200">
                                          🟢 Payé
                                        </span>
                                      ) : unitPCard > 0 ? (
                                        <span className="px-1.5 py-0.5 rounded-md text-[9px] font-black bg-rose-50 text-rose-700 border border-rose-200">
                                          🔴 Caisse
                                        </span>
                                      ) : null}
                                    </div>
                                  </div>

                                  <div>
                                    <h4 className="text-xs sm:text-sm font-black text-slate-900 leading-snug line-clamp-2">
                                      {act.actName || act.actType || act.type}
                                      {Number(act.quantity || 1) > 1 ? ` (×${act.quantity})` : ''}
                                    </h4>
                                    <p className="text-[10px] font-bold text-slate-500 mt-0.5">
                                      {isExplicitSched ? '📅 Prévu' : '🕒 Prescrit'} {schedTime}{schedDate ? ` (${schedDate})` : ''}
                                      {prescriberLabel ? ` • Par ${prescriberLabel}` : ''}
                                    </p>
                                  </div>

                                  {notePreview && (
                                    <p className="text-[11px] text-slate-700 bg-white/80 px-2.5 py-1.5 rounded-xl border border-slate-200/70 line-clamp-2">
                                      {notePreview}
                                    </p>
                                  )}

                                  {act.horaire_recalcule && (
                                    <span
                                      className="inline-block px-2 py-0.5 rounded-md text-[9px] font-black bg-indigo-50 text-indigo-700 border border-indigo-200"
                                      title={act.originalScheduledTime ? `Horaire initialement prévu : ${act.originalScheduledTime}` : 'Recalculé suite au retard de l’étape précédente'}
                                    >
                                      ⏱️ Horaire ajusté
                                    </span>
                                  )}
                                </div>

                                <div className="pt-2 border-t border-slate-200/60 flex items-center justify-between gap-2">
                                  <span className="text-[10px] font-bold text-indigo-600">
                                    Cliquer pour détails →
                                  </span>
                                  <button
                                    type="button"
                                    disabled={isExecutingAct}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      openValidationModal(act);
                                    }}
                                    className={`px-3 py-1.5 disabled:opacity-50 disabled:cursor-not-allowed text-white rounded-xl text-[11px] font-black uppercase tracking-wider flex items-center gap-1 shadow-2xs cursor-pointer shrink-0 transition-colors ${
                                      slaState === 'OVERDUE'
                                        ? 'bg-rose-600 hover:bg-rose-700'
                                        : slaState === 'IMMINENT'
                                        ? 'bg-amber-600 hover:bg-amber-700'
                                        : 'bg-emerald-600 hover:bg-emerald-700'
                                    }`}
                                  >
                                    {isExecutingAct ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} />}
                                    <span>{isExecutingAct ? 'En cours...' : 'Exécuter'}</span>
                                  </button>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
      </main>

      <UniversalHospitalisationModal
        isOpen={showHospitalisationModal}
        onClose={() => setShowHospitalisationModal(false)}
        patient={activePatient ? {
          id: activePatient.patientId || activePatient.dmeId || activePatient.id,
          firstName: activePatient.firstName,
          lastName: activePatient.lastName,
          age: activePatient.age,
          gender: activePatient.gender,
          dossier: activePatient.dmeId || activePatient.patientId || activePatient.id,
          motif: activePatient.motifLabel || activePatient.motif
        } : null}
        sourceModule="Soins Infirmiers"
        user={user}
        establishment={establishment}
        onSuccess={async () => {
          if (activePatient?.queueDocId || activePatient?.docId || activePatient?.id) {
            const qId = activePatient.queueDocId || activePatient.docId || activePatient.id;
            await updateDoc(doc(db, 'service_queues', qId), {
              status: 'hospitalized',
              attente_module: 'Hospitalisation',
              lastUpdated: new Date().toISOString()
            }).catch(() => {});
          }
          setActivePatient(null);
        }}
      />

      {/* VALIDATION DU SOIN MODAL (with Heure d'exécution & Notes cliniques) */}
      {validationModalAct && (() => {
        const isEarly = isActBeforeScheduledTime(validationModalAct);
        const canSubmit = !isExecutingAct && (!isEarly || validationEarlyReason.trim().length > 0);
        return (
          <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 animate-in fade-in duration-150">
            <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-700 max-w-md w-full p-6 shadow-2xl space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3 className="text-base font-black text-slate-900 dark:text-white flex items-center gap-2">
                    <CheckCircle2 size={18} className="text-emerald-600" />
                    <span>Validation du Soin</span>
                  </h3>
                  <p className="text-xs font-bold text-slate-500 mt-0.5">
                    {validationModalAct.patientName} • {validationModalAct.locationBadge || `${validationModalAct.roomName || 'Chambre'} - ${validationModalAct.bedName || 'Lit'}`}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setValidationModalAct(null)}
                  className="p-1.5 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
                >
                  <X size={16} />
                </button>
              </div>

              <div className="p-3 bg-slate-50 dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700 text-xs space-y-0.5">
                <p className="font-black text-slate-800 dark:text-slate-100">
                  {validationModalAct.actName || validationModalAct.actType || validationModalAct.type}
                </p>
                <p className="font-bold text-slate-500">
                  📅 Prévu pour : {validationModalAct.scheduledTime || '--:--'}
                </p>
              </div>

              {isEarly && (
                <div className="p-3 rounded-2xl bg-amber-50 border border-amber-200 space-y-2">
                  <p className="text-xs font-bold text-amber-800">
                    Vous exécutez ce soin avant l'heure prévue. Veuillez indiquer le motif de cette anticipation.
                  </p>
                  <input
                    type="text"
                    value={validationEarlyReason}
                    onChange={(e) => setValidationEarlyReason(e.target.value)}
                    placeholder="Motif d'anticipation obligatoire (ex: Patient en douleur)..."
                    className="w-full px-3 py-2 bg-white border border-amber-300 rounded-xl text-xs font-semibold text-slate-900 outline-none focus:ring-2 focus:ring-amber-500/30"
                    autoFocus
                  />
                </div>
              )}

              <div className="space-y-1.5">
                <label className="text-[11px] font-black uppercase tracking-wider text-slate-600 dark:text-slate-300">
                  Heure d'exécution
                </label>
                <input
                  type="time"
                  value={validationExecTime}
                  onChange={(e) => setValidationExecTime(e.target.value)}
                  className="w-full px-3.5 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-xs font-black text-slate-900 dark:text-white outline-none focus:ring-2 focus:ring-emerald-500/30"
                />
              </div>

              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="text-[11px] font-black uppercase tracking-wider text-slate-600 dark:text-slate-300">
                    Notes cliniques / Observations
                  </label>
                  <VoiceDictationButton
                    currentValue={validationNotes}
                    onTranscript={(txt) => setValidationNotes(txt)}
                    fieldLabel="Notes cliniques soin"
                  />
                </div>
                <textarea
                  rows={3}
                  value={validationNotes}
                  onChange={(e) => setValidationNotes(e.target.value)}
                  placeholder="Ex : Patient a bien toléré l'injection, saignement léger observé..."
                  className="w-full px-3.5 py-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-2xl text-xs font-semibold text-slate-900 dark:text-white outline-none focus:ring-2 focus:ring-emerald-500/30"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setValidationModalAct(null)}
                  className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-black uppercase tracking-wider cursor-pointer"
                >
                  Annuler
                </button>
                <button
                  type="button"
                  disabled={!canSubmit}
                  onClick={() => {
                    const targetAct = validationModalAct;
                    const reason = validationEarlyReason.trim();
                    const customTime = validationExecTime.trim();
                    const notes = validationNotes.trim();
                    setValidationModalAct(null);
                    handleMarkActAsDone(targetAct, {
                      overrideReason: isEarly ? reason : undefined,
                      customExecTime: customTime,
                      clinicalNotes: notes,
                    });
                  }}
                  className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 disabled:cursor-not-allowed text-white text-xs font-black uppercase tracking-wider cursor-pointer flex items-center gap-1.5"
                >
                  <Check size={14} />
                  <span>Valider le Soin</span>
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* MANDATORY EARLY EXECUTION CONFIRMATION MODAL */}
      {earlyExecModalAct && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 animate-in fade-in duration-150">
          <div className="bg-white dark:bg-slate-900 rounded-3xl border border-amber-200 dark:border-amber-800 max-w-md w-full p-6 shadow-2xl space-y-4">
            <div className="flex items-start gap-3">
              <div className="w-11 h-11 rounded-2xl bg-amber-100 text-amber-700 flex items-center justify-center shrink-0">
                <Clock size={22} />
              </div>
              <div className="space-y-1">
                <h3 className="text-base font-black text-slate-900 dark:text-white">
                  Exécution anticipée du soin
                </h3>
                <p className="text-xs font-bold text-amber-700 dark:text-amber-400">
                  Vous exécutez ce soin avant l'heure prévue. Veuillez indiquer le motif de cette anticipation.
                </p>
              </div>
            </div>

            <div className="p-3 bg-slate-50 dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700 text-xs space-y-1">
              <p className="font-black text-slate-800 dark:text-slate-100">
                {earlyExecModalAct.actName || earlyExecModalAct.actType || earlyExecModalAct.type}
              </p>
              <p className="font-bold text-slate-500">
                Patient : {earlyExecModalAct.patientName} • 📅 Prévu pour : {earlyExecModalAct.scheduledTime || '--:--'}
              </p>
            </div>

            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="text-[11px] font-black uppercase tracking-wider text-slate-600 dark:text-slate-300">
                  Motif de l'anticipation <span className="text-rose-500">*</span>
                </label>
                <VoiceDictationButton
                  currentValue={earlyExecReason}
                  onTranscript={(txt) => setEarlyExecReason(txt)}
                  fieldLabel="Motif d'anticipation"
                />
              </div>
              <textarea
                rows={3}
                value={earlyExecReason}
                onChange={(e) => setEarlyExecReason(e.target.value)}
                placeholder="Ex : Patient en douleur, demande expresse du médecin..."
                className="w-full px-3.5 py-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-2xl text-xs font-semibold text-slate-900 dark:text-white outline-none focus:ring-2 focus:ring-amber-500/30 focus:border-amber-500"
                autoFocus
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => {
                  setEarlyExecModalAct(null);
                  setEarlyExecReason('');
                }}
                className="px-4 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-black uppercase tracking-wider cursor-pointer"
              >
                Annuler
              </button>
              <button
                type="button"
                disabled={!earlyExecReason.trim() || isExecutingAct}
                onClick={() => {
                  const targetAct = earlyExecModalAct;
                  const reason = earlyExecReason.trim();
                  setEarlyExecModalAct(null);
                  setEarlyExecReason('');
                  handleMarkActAsDone(targetAct, reason);
                }}
                className="px-4 py-2.5 rounded-xl bg-amber-600 hover:bg-amber-700 disabled:opacity-40 disabled:cursor-not-allowed text-white text-xs font-black uppercase tracking-wider cursor-pointer flex items-center gap-1.5"
              >
                <Check size={14} />
                <span>Confirmer & Exécuter</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Care Detail Modal when clicking any soin row */}
      {selectedActDetail && (() => {
        const dAct = selectedActDetail.act;
        const dGrp = selectedActDetail.group;
        const isDone = ['FAIT', 'REALISE', 'RÉALISÉ'].includes(String(dAct.status || '').toUpperCase());
        const isExplicit = hasExplicitSchedule(dAct);
        const createdTime = dAct.createdAt && !isNaN(new Date(dAct.createdAt).getTime())
          ? new Date(dAct.createdAt).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })
          : (dAct.admittedAt || '—');
        const schedStr = isExplicit
          ? `${dAct.scheduledTime || new Date(dAct.scheduledAt).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}${dAct.scheduledDate ? ` (${dAct.scheduledDate})` : ''}`
          : 'Non planifié (à exécuter dès que possible)';
        const isPaidFlag = isNursingActPaid(dAct);
        const unitP = Number(dAct.unitPrice ?? dAct.price ?? 0);

        return (
          <div
            className="fixed inset-0 z-[130] bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4 animate-in fade-in duration-150"
            onClick={() => setSelectedActDetail(null)}
          >
            <div
              className="bg-white w-full max-w-lg rounded-3xl shadow-2xl border border-slate-200 overflow-hidden"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="px-5 py-4 bg-slate-900 text-white flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className={`px-2 py-0.5 rounded-md text-[10px] font-black uppercase ${dAct._originInfo?.badgeStyle || dGrp.originBadgeStyle}`}>
                      {dAct._originInfo?.badge || dGrp.locationLabel}
                    </span>
                    {dGrp.patientDme && (
                      <span className="text-[10px] font-mono text-slate-300">{dGrp.patientDme}</span>
                    )}
                  </div>
                  <h3 className="text-base font-black text-white mt-1 truncate">
                    {dGrp.patientName}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedActDetail(null)}
                  className="p-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-white cursor-pointer"
                >
                  <X size={16} />
                </button>
              </div>

              <div className="p-5 space-y-4 text-xs">
                <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200">
                  <p className="text-[10px] font-black uppercase tracking-wider text-slate-400">Acte / Soin Infirmier</p>
                  <p className="text-sm font-black text-slate-900 mt-0.5">
                    {dAct.actName || dAct.actType || dAct.type || 'Soin Infirmier'}
                    {Number(dAct.quantity || 1) > 1 ? ` (×${dAct.quantity})` : ''}
                  </p>
                  {dAct.stepLabel && (
                    <p className="text-[11px] font-bold text-indigo-700 mt-1">{dAct.stepLabel}</p>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                    <p className="text-[10px] font-black uppercase text-slate-400">Prescrit le</p>
                    <p className="font-bold text-slate-800 mt-0.5">{createdTime}</p>
                  </div>
                  <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                    <p className="text-[10px] font-black uppercase text-slate-400">Horaire prévu</p>
                    <p className="font-bold text-slate-800 mt-0.5">{schedStr}</p>
                  </div>
                  <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                    <p className="text-[10px] font-black uppercase text-slate-400">Prescripteur</p>
                    <p className="font-bold text-slate-800 mt-0.5">
                      {dAct.prescriberName || dAct.requestedBy || dAct.doctorName || '—'}
                    </p>
                  </div>
                  <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                    <p className="text-[10px] font-black uppercase text-slate-400">Statut Paiement</p>
                    <p className={`font-black mt-0.5 ${isPaidFlag ? 'text-emerald-700' : unitP > 0 ? 'text-rose-700' : 'text-blue-700'}`}>
                      {isPaidFlag ? '🟢 Payé' : unitP > 0 ? `🔴 En attente Caisse (${unitP.toLocaleString('fr-FR')} F)` : '🔵 Exonéré / Inclus'}
                    </p>
                  </div>
                </div>

                {(dAct.instructions || dAct.motif || dAct.notes) && (
                  <div className="p-3.5 rounded-2xl bg-indigo-50/60 border border-indigo-200">
                    <p className="text-[10px] font-black uppercase tracking-wider text-indigo-700">Instructions / Consignes</p>
                    <p className="text-slate-800 font-semibold mt-1 whitespace-pre-wrap">
                      {dAct.instructions || dAct.notes || dAct.motif}
                    </p>
                  </div>
                )}

                {isDone && (
                  <div className="p-3.5 rounded-2xl bg-emerald-50 border border-emerald-200 space-y-1">
                    <p className="text-[10px] font-black uppercase tracking-wider text-emerald-700">Exécution</p>
                    <p className="font-bold text-emerald-900">
                      Réalisé par {dAct.executedBy || 'Infirmier(ère)'} à {dAct.heure_execution || dAct.executionTime || '—'}
                    </p>
                    {(dAct.observation_infirmier || dAct.executionNotes) && (
                      <p className="text-emerald-800 italic">
                        « {dAct.observation_infirmier || dAct.executionNotes} »
                      </p>
                    )}
                  </div>
                )}
              </div>

              <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setSelectedActDetail(null)}
                  className="px-4 py-2 rounded-xl bg-white border border-slate-200 hover:bg-slate-100 text-slate-700 text-xs font-black uppercase cursor-pointer"
                >
                  Fermer
                </button>
                {!isDone && (
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedActDetail(null);
                      openValidationModal(dAct);
                    }}
                    className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black uppercase cursor-pointer flex items-center gap-1.5"
                  >
                    <Check size={14} />
                    <span>Exécuter ce soin</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        );
      })()}

    </div>
  );
};

export default SoinsInfirmiers;
