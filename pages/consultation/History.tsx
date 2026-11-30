import React, { useState, useEffect, useMemo } from 'react';
import {
  Search, Eye, Calendar, X, Pill, Beaker, Stethoscope, Syringe,
  ChevronRight, FolderOpen, ChevronDown, ChevronUp, CreditCard, Activity
} from 'lucide-react';
import { db } from '../../src/firebase';
import { collection, onSnapshot } from 'firebase/firestore';
import { useSettings } from '../../hooks/useSettings';
import { getActiveTenantId, belongsToTenant } from '../../src/utils/tenant';

interface HistoryProps {
  patientId?: string;
  onOpenPatientFile?: (patient: any) => void;
}

export interface TimelineItem {
  id: string;
  patientId: string;
  patientName: string;
  age?: number | string;
  gender?: string;
  date: string;
  time?: string;
  timestamp: number;
  itemType: 'CONSULTATION' | 'MEDICATION' | 'EXAM' | 'SOIN';
  category: 'GENERAL' | 'GYNECO' | 'CPN' | 'PRESCRIPTION' | 'LAB' | 'SOINS';
  title: string;
  doctor: string;
  diagnosis?: string;
  treatment?: string;
  exams?: string;
  observation?: string;
  itemsList?: any[];
  status?: string;
  executedBy?: string;
  executionNotes?: string;
}

const HistoryComponent: React.FC<HistoryProps> = ({ patientId, onOpenPatientFile }) => {
  const { establishment } = useSettings();
  const activeTenantId = getActiveTenantId(null, establishment);

  const [timelineItems, setTimelineItems] = useState<TimelineItem[]>([]);
  const [patients, setPatients] = useState<any[]>([]);
  const [paymentRequests, setPaymentRequests] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  // Compact single-line toolbar filters
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedFilter, setSelectedFilter] = useState<'ALL' | 'CONSULTATION' | 'MEDICATION' | 'EXAM' | 'SOIN'>('ALL');
  const [dateRangePreset, setDateRangePreset] = useState<'ALL' | 'TODAY' | '7D' | '30D'>('ALL');

  // Detail drawer state
  const [detailPatientGroup, setDetailPatientGroup] = useState<any | null>(null);
  const [expandedEventIds, setExpandedEventIds] = useState<Record<string, boolean>>({});

  // Subscribe to patients & payment_requests for canonical ID resolution and total amount spent
  useEffect(() => {
    const unsubPatients = onSnapshot(collection(db, 'patients'), (snap) => {
      setPatients(
        snap.docs.map(d => ({ id: d.id, ...d.data() })).filter(p => belongsToTenant(p, activeTenantId))
      );
    }, () => {});

    const unsubPayments = onSnapshot(collection(db, 'payment_requests'), (snap) => {
      setPaymentRequests(
        snap.docs.map(d => ({ id: d.id, ...d.data() })).filter(pr => belongsToTenant(pr, activeTenantId))
      );
    }, () => {});

    return () => {
      unsubPatients();
      unsubPayments();
    };
  }, [activeTenantId]);

  // Subscribe in real-time to consultations, prescriptions, lab requests, and nursing acts
  useEffect(() => {
    let consultationsList: TimelineItem[] = [];
    let prescriptionsList: TimelineItem[] = [];
    let labList: TimelineItem[] = [];
    let nursingList: TimelineItem[] = [];

    const updateAllItems = () => {
      const merged = [...consultationsList, ...prescriptionsList, ...labList, ...nursingList];
      const map = new Map<string, TimelineItem>();
      const seenSemanticKeys = new Set<string>();

      merged.forEach(item => {
        const contentStr = (item.treatment || item.exams || item.diagnosis || item.title || '').trim().toLowerCase();
        const patientKey = String(item.patientId || '').trim();
        const dateKey = String(item.date || '').trim();
        const semanticKey = `${item.itemType}-${patientKey}-${dateKey}-${contentStr}`;

        if (!map.has(item.id)) {
          if (contentStr.length > 5 && seenSemanticKeys.has(semanticKey)) return;
          if (contentStr.length > 5) seenSemanticKeys.add(semanticKey);
          map.set(item.id, item);
        }
      });
      setTimelineItems(Array.from(map.values()).sort((a, b) => b.timestamp - a.timestamp));
      setLoading(false);
    };

    const unsubConsultations = onSnapshot(collection(db, 'consultations'), (snapshot) => {
      consultationsList = snapshot.docs
        .filter(docSnap => belongsToTenant(docSnap.data(), activeTenantId))
        .map(docSnap => {
          const d = docSnap.data();
          const dateStr = d.date || (d.createdAt ? String(d.createdAt).split('T')[0] : 'Récemment');
          const ts = d.createdAt ? new Date(d.createdAt).getTime() : Date.now();
          return {
            id: docSnap.id,
            patientId: d.patientId || d.patientIdRaw || '',
            patientName: d.patient || d.patientName || 'Patient Inconnu',
            age: d.age || 30,
            gender: d.gender || 'M',
            date: dateStr,
            time: d.time || '10:00',
            timestamp: isNaN(ts) ? Date.now() : ts,
            itemType: 'CONSULTATION',
            category: d.type === 'CPN / Maternité' ? 'CPN' : d.type === 'Consultation Gynécologique' ? 'GYNECO' : 'GENERAL',
            title: d.type || 'Consultation Médicale',
            doctor: d.doctor || d.doctorName || 'Dr. Référent',
            diagnosis: d.diagnosis || d.motif || 'Consultation clinique',
            treatment: d.treatment || d.prescription || '',
            exams: d.exams || '',
            observation: d.observation || d.notes || ''
          };
        });
      updateAllItems();
    }, () => updateAllItems());

    const unsubPrescriptions = onSnapshot(collection(db, 'pending_prescriptions'), (snapshot) => {
      prescriptionsList = snapshot.docs
        .filter(docSnap => belongsToTenant(docSnap.data(), activeTenantId))
        .map(docSnap => {
          const d = docSnap.data();
          const dateStr = d.createdAt ? String(d.createdAt).split('T')[0] : 'Récemment';
          const ts = d.createdAt ? new Date(d.createdAt).getTime() : Date.now();
          const items = d.items || [];
          const treatmentSummary = items
            .map((i: any) => `${i.name || i.medicationName || 'Médicament'}${i.posology ? ` (${i.posology})` : ''}`)
            .join(', ');
          return {
            id: docSnap.id,
            patientId: d.patientId || '',
            patientName: d.patientName || d.patient || 'Patient Inconnu',
            age: d.patientAge || 30,
            gender: d.patientGender || 'M',
            date: dateStr,
            time: d.createdAt ? new Date(d.createdAt).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }) : '10:00',
            timestamp: isNaN(ts) ? Date.now() : ts,
            itemType: 'MEDICATION',
            category: 'PRESCRIPTION',
            title: 'Ordonnance Pharmacie',
            doctor: d.doctorName || d.doctor || 'Dr. Référent',
            treatment: treatmentSummary,
            itemsList: items,
            status: d.isDelivered || d.status === 'served' || d.status === 'DELIVERED' ? 'Délivré' : 'En attente'
          };
        });
      updateAllItems();
    }, () => updateAllItems());

    const unsubLab = onSnapshot(collection(db, 'lab_requests'), (snapshot) => {
      labList = snapshot.docs
        .filter(docSnap => belongsToTenant(docSnap.data(), activeTenantId))
        .map(docSnap => {
          const d = docSnap.data();
          const dateStr = d.date || (d.createdAt ? String(d.createdAt).split('T')[0] : 'Récemment');
          const ts = d.createdAt ? new Date(d.createdAt).getTime() : Date.now();
          const examSummary = Array.isArray(d.exams)
            ? d.exams.map((e: any) => (typeof e === 'string' ? e : e.name || e.examName)).filter(Boolean).join(', ')
            : (d.examName || d.name || 'Examen Labo');
          return {
            id: docSnap.id,
            patientId: d.patientId || '',
            patientName: d.patientName || d.patient || 'Patient Inconnu',
            age: d.patientAge || 30,
            gender: d.patientGender || 'M',
            date: dateStr,
            time: d.createdAt ? new Date(d.createdAt).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }) : '10:00',
            timestamp: isNaN(ts) ? Date.now() : ts,
            itemType: 'EXAM',
            category: 'LAB',
            title: 'Examen de Laboratoire',
            doctor: d.doctorName || d.prescriberName || 'Dr. Référent',
            exams: examSummary,
            observation: d.clinicalInfo || d.notes || '',
            itemsList: Array.isArray(d.results) ? d.results : undefined,
            status: d.status || 'En cours'
          };
        });
      updateAllItems();
    }, () => updateAllItems());

    const unsubNursing = onSnapshot(collection(db, 'nursing_acts'), (snapshot) => {
      nursingList = snapshot.docs
        .filter(docSnap => belongsToTenant(docSnap.data(), activeTenantId))
        .map(docSnap => {
          const d = docSnap.data();
          const dateStr = d.date || (d.createdAt ? String(d.createdAt).split('T')[0] : 'Récemment');
          const ts = d.createdAt ? new Date(d.createdAt).getTime() : Date.now();
          return {
            id: docSnap.id,
            patientId: d.patientId ? String(d.patientId) : '',
            patientName: d.patientName || 'Patient Inconnu',
            age: d.patientAge || 30,
            gender: d.patientGender || 'M',
            date: dateStr,
            time: d.time || (d.createdAt ? new Date(d.createdAt).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }) : '10:00'),
            timestamp: isNaN(ts) ? Date.now() : ts,
            itemType: 'SOIN',
            category: 'SOINS',
            title: d.actName || d.actType || 'Soin Infirmier',
            doctor: d.prescribedBy || 'Médecin',
            treatment: d.instructions || d.actName || '',
            observation: d.executionNotes || d.instructions || '',
            executedBy: d.executedBy || '',
            status: d.status === 'FAIT' ? 'FAIT' : 'EN ATTENTE'
          };
        });
      updateAllItems();
    }, () => updateAllItems());

    return () => {
      unsubConsultations();
      unsubPrescriptions();
      unsubLab();
      unsubNursing();
    };
  }, [activeTenantId]);

  const filteredItems = useMemo(() => {
    const now = new Date();
    const todayStr = now.toISOString().split('T')[0];

    return timelineItems.filter(item => {
      if (patientId) {
        const cleanTarget = String(patientId).replace(/^(PAT|DME)-/i, 'CANON-');
        const cleanItem = String(item.patientId || '').replace(/^(PAT|DME)-/i, 'CANON-');
        if (cleanTarget !== cleanItem && String(item.patientId) !== String(patientId)) return false;
      }

      if (selectedFilter !== 'ALL' && item.itemType !== selectedFilter) return false;

      if (dateRangePreset === 'TODAY' && item.date !== todayStr) return false;
      if (dateRangePreset === '7D' && item.timestamp < now.getTime() - 7 * 86400000) return false;
      if (dateRangePreset === '30D' && item.timestamp < now.getTime() - 30 * 86400000) return false;

      if (searchQuery.trim() !== '') {
        const q = searchQuery.toLowerCase().trim();
        const hit =
          (item.patientName || '').toLowerCase().includes(q) ||
          (item.patientId || '').toLowerCase().includes(q) ||
          (item.diagnosis || '').toLowerCase().includes(q) ||
          (item.treatment || '').toLowerCase().includes(q) ||
          (item.exams || '').toLowerCase().includes(q) ||
          (item.doctor || '').toLowerCase().includes(q) ||
          (item.title || '').toLowerCase().includes(q);
        if (!hit) return false;
      }

      return true;
    });
  }, [timelineItems, patientId, selectedFilter, dateRangePreset, searchQuery]);

  // Unified Patient-Grouped Consultation History (1 row per canonical patient)
  const groupedPatients = useMemo(() => {
    const ptLookup = new Map<string, any>();
    patients.forEach((p: any) => {
      if (p.id) ptLookup.set(String(p.id), p);
      if (p.patientId) ptLookup.set(String(p.patientId), p);
      if (p.dmeId) ptLookup.set(String(p.dmeId), p);
    });

    const groups = new Map<string, {
      canonicalKey: string;
      patientId: string;
      dmeId: string;
      patientName: string;
      patientObj: any | null;
      totalConsultations: number;
      totalEvents: number;
      lastConsultDate: string;
      lastConsultTime: string;
      lastTimestamp: number;
      primaryDiagnosisPreview: string;
      totalSpent: number;
      frequencyLabel: string;
      events: TimelineItem[];
    }>();

    filteredItems.forEach((ev) => {
      const matchedPt = ptLookup.get(String(ev.patientId || '')) || null;
      const primaryId = matchedPt?.patientId || matchedPt?.id || ev.patientId || ev.patientName;
      const canonKey = /^(PAT|DME)-/i.test(String(primaryId))
        ? String(primaryId).replace(/^(PAT|DME)-/i, 'CANON-')
        : String(primaryId);

      const resolvedName = matchedPt
        ? `${matchedPt.lastName || ''} ${matchedPt.firstName || ''}`.trim() || ev.patientName
        : ev.patientName;

      const diagPreview = ev.diagnosis || ev.observation || ev.exams || ev.treatment || ev.title || '—';

      const existing = groups.get(canonKey);
      if (!existing) {
        groups.set(canonKey, {
          canonicalKey: canonKey,
          patientId: primaryId,
          dmeId: matchedPt?.dmeId || matchedPt?.id || primaryId,
          patientName: resolvedName,
          patientObj: matchedPt || {
            id: primaryId,
            patientId: primaryId,
            lastName: resolvedName.split(' ')[0] || resolvedName,
            firstName: resolvedName.split(' ').slice(1).join(' '),
            age: ev.age || 30,
            gender: ev.gender || 'M',
          },
          totalConsultations: ev.itemType === 'CONSULTATION' ? 1 : 0,
          totalEvents: 1,
          lastConsultDate: ev.date,
          lastConsultTime: ev.time || '',
          lastTimestamp: ev.timestamp,
          primaryDiagnosisPreview: diagPreview,
          totalSpent: 0,
          frequencyLabel: '1 passage',
          events: [ev],
        });
      } else {
        existing.events.push(ev);
        existing.totalEvents = existing.events.length;
        if (ev.itemType === 'CONSULTATION') existing.totalConsultations += 1;
        if (ev.timestamp > existing.lastTimestamp) {
          existing.lastTimestamp = ev.timestamp;
          existing.lastConsultDate = ev.date;
          existing.lastConsultTime = ev.time || '';
          if (ev.diagnosis || ev.observation) {
            existing.primaryDiagnosisPreview = ev.diagnosis || ev.observation || existing.primaryDiagnosisPreview;
          }
        }
      }
    });

    // Compute Global Patient Stats: Total Amount Spent across modules + Frequency
    return Array.from(groups.values())
      .map((g) => {
        const aliasKeys = new Set([
          g.canonicalKey,
          String(g.patientId).replace(/^(PAT|DME)-/i, 'CANON-'),
          String(g.dmeId).replace(/^(PAT|DME)-/i, 'CANON-'),
        ]);
        const spent = paymentRequests
          .filter((pr: any) => {
            const pKey = String(pr.patientId || '').replace(/^(PAT|DME)-/i, 'CANON-');
            const dKey = String(pr.patientDme || '').replace(/^(PAT|DME)-/i, 'CANON-');
            return aliasKeys.has(pKey) || aliasKeys.has(dKey);
          })
          .reduce((sum: number, pr: any) => {
            const st = String(pr.status || '').toUpperCase();
            if (st === 'PAID' || st === 'SOLDE' || st === 'SOLDÉ') {
              return sum + Number(pr.amountPaid || pr.totalAmount || 0);
            }
            return sum + Number(pr.amountPaid || 0);
          }, 0);

        const consultDates = g.events
          .filter(e => e.itemType === 'CONSULTATION')
          .map(e => e.timestamp)
          .sort((a, b) => a - b);
        let freq = `${g.totalConsultations || g.totalEvents} visite(s)`;
        if (consultDates.length >= 2) {
          const spanDays = Math.max(1, Math.round((consultDates[consultDates.length - 1] - consultDates[0]) / 86400000));
          const avgInterval = Math.max(1, Math.round(spanDays / (consultDates.length - 1)));
          freq = `~1 / ${avgInterval} jour${avgInterval > 1 ? 's' : ''}`;
        }

        return {
          ...g,
          totalSpent: spent,
          frequencyLabel: freq,
        };
      })
      .sort((a, b) => b.lastTimestamp - a.lastTimestamp);
  }, [filteredItems, patients, paymentRequests]);

  const badgeStyleForType = (itemType: TimelineItem['itemType']) => {
    switch (itemType) {
      case 'CONSULTATION':
        return { label: 'Consultation', cls: 'bg-blue-50 text-blue-700 border-blue-200', Icon: Stethoscope };
      case 'MEDICATION':
        return { label: 'Pharmacie', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200', Icon: Pill };
      case 'EXAM':
        return { label: 'Laboratoire', cls: 'bg-purple-50 text-purple-700 border-purple-200', Icon: Beaker };
      default:
        return { label: 'Soin Infirmier', cls: 'bg-teal-50 text-teal-700 border-teal-200', Icon: Syringe };
    }
  };

  // Single-patient embedded tab mode (inside Dossier Patient)
  if (patientId) {
    return (
      <div className="space-y-2.5 animate-in fade-in duration-200">
        <div className="px-3 py-2 bg-white rounded-2xl border border-slate-200 flex flex-wrap items-center gap-2">
          <div className="relative flex-1 min-w-[180px]">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={14} />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filtrer l'historique du patient..."
              className="w-full pl-9 pr-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold outline-none focus:border-blue-500 focus:bg-white"
            />
          </div>
          <select
            value={selectedFilter}
            onChange={(e) => setSelectedFilter(e.target.value as any)}
            className="px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-700 outline-none"
          >
            <option value="ALL">Tous les types ({filteredItems.length})</option>
            <option value="CONSULTATION">Consultations</option>
            <option value="MEDICATION">Ordonnances</option>
            <option value="EXAM">Laboratoire</option>
            <option value="SOIN">Soins Infirmiers</option>
          </select>
        </div>

        <div className="space-y-2">
          {loading ? (
            <div className="p-10 text-center text-xs font-bold text-slate-400">Chargement...</div>
          ) : filteredItems.length === 0 ? (
            <div className="p-10 text-center text-xs font-bold text-slate-400 bg-white rounded-2xl border border-slate-200">
              Aucun antécédent enregistré pour ce patient.
            </div>
          ) : (
            filteredItems.map((ev) => {
              const b = badgeStyleForType(ev.itemType);
              const isExp = Boolean(expandedEventIds[ev.id]);
              return (
                <div key={ev.id} className="p-3.5 bg-white rounded-2xl border border-slate-200 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[10px] font-black uppercase ${b.cls}`}>
                      <b.Icon size={11} /> {b.label}
                    </span>
                    <span className="text-[11px] font-mono font-bold text-slate-500">{ev.date} {ev.time ? `• ${ev.time}` : ''}</span>
                  </div>
                  <p className="text-xs font-extrabold text-slate-900">{ev.diagnosis || ev.title}</p>
                  {(ev.observation || ev.treatment || ev.exams) && (
                    <button
                      type="button"
                      onClick={() => setExpandedEventIds(prev => ({ ...prev, [ev.id]: !prev[ev.id] }))}
                      className="text-[11px] font-bold text-blue-600 flex items-center gap-1 cursor-pointer"
                    >
                      {isExp ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
                      {isExp ? 'Masquer les détails' : 'Voir notes / prescriptions / examens'}
                    </button>
                  )}
                  {isExp && (
                    <div className="pt-2 border-t border-slate-100 space-y-1 text-xs text-slate-700">
                      {ev.observation && <p><strong className="text-slate-900">Notes :</strong> {ev.observation}</p>}
                      {ev.treatment && <p><strong className="text-slate-900">Traitement :</strong> {ev.treatment}</p>}
                      {ev.exams && <p><strong className="text-slate-900">Examens :</strong> {ev.exams}</p>}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>
    );
  }

  // Global Table-First Patient-Grouped Consultation History
  return (
    <div className="space-y-2.5 animate-in fade-in duration-200">
      {/* Compact Single-Line Filter Toolbar */}
      <div className="px-3 py-2 bg-white rounded-2xl border border-slate-200 shadow-2xs flex flex-wrap items-center gap-2">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={14} />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Rechercher patient, DME, diagnostic, médecin..."
            className="w-full pl-9 pr-7 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-800 outline-none focus:border-blue-500 focus:bg-white"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
            >
              <X size={13} />
            </button>
          )}
        </div>

        <select
          value={selectedFilter}
          onChange={(e) => setSelectedFilter(e.target.value as any)}
          className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-700 outline-none cursor-pointer"
        >
          <option value="ALL">Tous les actes</option>
          <option value="CONSULTATION">Consultations</option>
          <option value="MEDICATION">Ordonnances</option>
          <option value="EXAM">Examens Labo</option>
          <option value="SOIN">Soins Infirmiers</option>
        </select>

        <select
          value={dateRangePreset}
          onChange={(e) => setDateRangePreset(e.target.value as any)}
          className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-700 outline-none cursor-pointer"
        >
          <option value="ALL">Toutes périodes</option>
          <option value="TODAY">Aujourd&apos;hui</option>
          <option value="7D">7 jours</option>
          <option value="30D">30 jours</option>
        </select>

        <span className="px-2.5 py-1.5 rounded-xl bg-blue-50 text-blue-700 border border-blue-200 text-[11px] font-black">
          {groupedPatients.length} patient(s)
        </span>
      </div>

      {/* Dominant Patient-Grouped Table */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden min-h-[72vh] flex flex-col">
        <div className="overflow-x-auto flex-1">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-[10px] font-black uppercase tracking-wider text-slate-500">
                <th className="py-3 px-4">Patient</th>
                <th className="py-3 px-3">DME / ID</th>
                <th className="py-3 px-3 text-center">Consultations</th>
                <th className="py-3 px-3">Dernière Consultation</th>
                <th className="py-3 px-3">Diagnostic Principal / Aperçu</th>
                <th className="py-3 px-4 text-right">Détail</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {loading ? (
                <tr>
                  <td colSpan={6} className="py-16 text-center text-slate-400 font-bold">
                    Chargement de l&apos;historique des consultations...
                  </td>
                </tr>
              ) : groupedPatients.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-20 text-center text-slate-400 font-bold">
                    Aucun patient trouvé pour ces critères.
                  </td>
                </tr>
              ) : (
                groupedPatients.map((g) => (
                  <tr
                    key={g.canonicalKey}
                    onClick={() => setDetailPatientGroup(g)}
                    className="hover:bg-blue-50/40 transition-colors cursor-pointer"
                  >
                    <td className="py-3 px-4">
                      <div className="flex items-center gap-2.5">
                        <div className="w-8 h-8 rounded-lg bg-blue-100 text-blue-700 font-black text-xs flex items-center justify-center shrink-0">
                          {(g.patientName[0] || 'P').toUpperCase()}
                        </div>
                        <span className="font-extrabold text-slate-900">{g.patientName}</span>
                      </div>
                    </td>
                    <td className="py-3 px-3 font-mono text-[11px] font-bold text-slate-500">
                      {g.patientId}
                    </td>
                    <td className="py-3 px-3 text-center">
                      <span className="inline-flex items-center justify-center px-2.5 py-0.5 rounded-full bg-blue-50 text-blue-700 border border-blue-200 font-black text-[11px]">
                        {g.totalConsultations || g.totalEvents}
                      </span>
                    </td>
                    <td className="py-3 px-3 font-mono text-[11px] font-bold text-slate-700 whitespace-nowrap">
                      {g.lastConsultDate} {g.lastConsultTime ? `• ${g.lastConsultTime}` : ''}
                    </td>
                    <td className="py-3 px-3 max-w-xs">
                      <p className="text-xs font-semibold text-slate-700 truncate" title={g.primaryDiagnosisPreview}>
                        {g.primaryDiagnosisPreview}
                      </p>
                    </td>
                    <td className="py-3 px-4 text-right">
                      <span className="inline-flex items-center gap-1 text-[11px] font-black text-blue-600">
                        <Eye size={13} /> Voir <ChevronRight size={13} />
                      </span>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Click-to-Detail Patient Drawer */}
      {detailPatientGroup && (
        <div className="fixed inset-0 z-[95] bg-slate-950/60 backdrop-blur-xs flex justify-end animate-in fade-in duration-200">
          <div className="bg-white w-full max-w-2xl h-full shadow-2xl border-l border-slate-200 flex flex-col animate-in slide-in-from-right duration-200">
            {/* Drawer Header */}
            <div className="p-4 sm:p-5 border-b border-slate-200 bg-slate-50 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <h3 className="text-base font-black text-slate-900 truncate">{detailPatientGroup.patientName}</h3>
                  <span className="px-2 py-0.5 rounded-md bg-blue-100 text-blue-800 font-mono text-[10px] font-black">
                    {detailPatientGroup.patientId}
                  </span>
                </div>
                <p className="text-[11px] font-semibold text-slate-500 mt-0.5">
                  Dernière consultation : {detailPatientGroup.lastConsultDate}
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {onOpenPatientFile && detailPatientGroup.patientObj && (
                  <button
                    type="button"
                    onClick={() => {
                      const ptObj = detailPatientGroup.patientObj;
                      setDetailPatientGroup(null);
                      onOpenPatientFile(ptObj);
                    }}
                    className="px-3.5 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-[11px] font-black uppercase tracking-wider shadow-sm cursor-pointer flex items-center gap-1.5"
                  >
                    <FolderOpen size={13} />
                    <span>📂 Ouvrir le Dossier Patient</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setDetailPatientGroup(null)}
                  className="p-2 rounded-xl bg-white border border-slate-200 text-slate-500 hover:text-rose-600 cursor-pointer"
                >
                  <X size={16} />
                </button>
              </div>
            </div>

            {/* Global Patient Stats Strip */}
            <div className="grid grid-cols-3 gap-2.5 p-4 border-b border-slate-100 bg-white">
              <div className="p-3 rounded-xl bg-blue-50/70 border border-blue-100">
                <p className="text-[10px] font-black uppercase text-blue-600 flex items-center gap-1">
                  <Calendar size={11} /> Total Visites
                </p>
                <p className="text-lg font-black text-slate-900 mt-0.5">{detailPatientGroup.totalEvents}</p>
              </div>
              <div className="p-3 rounded-xl bg-emerald-50/70 border border-emerald-100">
                <p className="text-[10px] font-black uppercase text-emerald-700 flex items-center gap-1">
                  <CreditCard size={11} /> Total Dépensé
                </p>
                <p className="text-lg font-black text-emerald-900 font-mono mt-0.5">
                  {detailPatientGroup.totalSpent.toLocaleString()} F
                </p>
              </div>
              <div className="p-3 rounded-xl bg-indigo-50/70 border border-indigo-100">
                <p className="text-[10px] font-black uppercase text-indigo-700 flex items-center gap-1">
                  <Activity size={11} /> Fréquence
                </p>
                <p className="text-sm font-black text-indigo-900 mt-1">{detailPatientGroup.frequencyLabel}</p>
              </div>
            </div>

            {/* Chronological Summary with Expandable Notes, Prescriptions & Lab Results */}
            <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-3 custom-scrollbar">
              {detailPatientGroup.events.map((ev: TimelineItem) => {
                const b = badgeStyleForType(ev.itemType);
                const isExp = Boolean(expandedEventIds[ev.id]);
                const hasDetails = Boolean(ev.observation || ev.treatment || ev.exams || (ev.itemsList && ev.itemsList.length > 0));
                return (
                  <div key={ev.id} className="p-3.5 rounded-2xl border border-slate-200 bg-white space-y-1.5 shadow-2xs">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[10px] font-black uppercase ${b.cls}`}>
                        <b.Icon size={11} /> {b.label}
                      </span>
                      <span className="text-[11px] font-mono font-bold text-slate-500">
                        {ev.date} {ev.time ? `• ${ev.time}` : ''}
                      </span>
                    </div>
                    <p className="text-xs font-extrabold text-slate-900">{ev.diagnosis || ev.title}</p>
                    <p className="text-[10px] font-bold text-slate-400">Praticien : {ev.doctor}</p>

                    {hasDetails && (
                      <button
                        type="button"
                        onClick={() => setExpandedEventIds(prev => ({ ...prev, [ev.id]: !prev[ev.id] }))}
                        className="text-[11px] font-black text-blue-600 hover:underline flex items-center gap-1 pt-1 cursor-pointer"
                      >
                        {isExp ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                        {isExp ? 'Masquer les détails' : 'Afficher notes, ordonnance & résultats'}
                      </button>
                    )}

                    {isExp && (
                      <div className="mt-2 pt-2 border-t border-slate-100 space-y-1.5 text-xs text-slate-700 bg-slate-50/70 p-2.5 rounded-xl">
                        {ev.observation && (
                          <p><strong className="text-slate-900">Observation / Notes :</strong> {ev.observation}</p>
                        )}
                        {ev.treatment && (
                          <p><strong className="text-emerald-800">Ordonnance / Traitement :</strong> {ev.treatment}</p>
                        )}
                        {ev.exams && (
                          <p><strong className="text-purple-800">Examens Labo :</strong> {ev.exams}</p>
                        )}
                        {ev.itemsList && ev.itemsList.length > 0 && ev.itemType === 'EXAM' && (
                          <div className="space-y-1 pt-1">
                            <p className="text-[10px] font-black uppercase text-purple-700">Résultats publiés :</p>
                            {ev.itemsList.map((r: any, i: number) => (
                              <div key={i} className="flex justify-between text-[11px] bg-white px-2 py-1 rounded border border-slate-200">
                                <span className="font-bold">{r.parameter || r.name || 'Paramètre'}</span>
                                <span className="font-mono font-black text-slate-900">{r.value ?? r.result ?? '-'} {r.unit || ''}</span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default HistoryComponent;
