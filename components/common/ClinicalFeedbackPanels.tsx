import React, { useState, useEffect, useMemo } from 'react';
import {
  Beaker,
  CheckCircle2,
  Clock,
  AlertTriangle,
  Syringe,
  UserCheck,
  FileText,
  Sparkles,
} from 'lucide-react';
import { collection, onSnapshot } from 'firebase/firestore';
import { db } from '../../src/firebase';
import { getActiveTenantId, belongsToTenant } from '../../src/utils/tenant';
import { isStatusTermine, isStatusPrelevementFait } from '../../src/utils/labStatus';

interface ClinicalFeedbackProps {
  patientIds: string[];
  visiteId?: string;
  user?: any;
  compact?: boolean;
}

const matchesPatientOrVisit = (docData: any, cleanIds: Set<string>, visiteId?: string): boolean => {
  if (visiteId && docData?.visite_id && String(docData.visite_id) === String(visiteId)) {
    return true;
  }
  const candidates = [
    docData?.patientId,
    docData?.patientDme,
    docData?.dmeId,
    docData?.patient_id,
  ].filter(Boolean).map(String);
  return candidates.some(id => cleanIds.has(id));
};

const isValueAbnormal = (param: any): boolean => {
  if (!param) return false;
  if (param.isAbnormal === true || param.abnormal === true || param.horsNorme === true) return true;
  const flag = String(param.flag || param.interpretation || param.status || '').toUpperCase();
  if (['HIGH', 'LOW', 'ABNORMAL', 'ANORMAL', 'CRITIQUE', 'POSITIF', 'POSITIVE', 'H', 'L'].includes(flag)) {
    return true;
  }
  const valNum = parseFloat(String(param.valeur ?? param.value ?? '').replace(',', '.'));
  if (!isNaN(valNum) && param.min !== undefined && param.max !== undefined) {
    const minN = Number(param.min);
    const maxN = Number(param.max);
    if (!isNaN(minN) && !isNaN(maxN) && (valNum < minN || valNum > maxN)) return true;
  }
  return false;
};

/**
 * Real-Time Auto-Synced Lab Results Panel for Urgences & Hospitalisation.
 * Subscribes live to `lab_requests` and `lab_results` via Firestore `onSnapshot`.
 */
export const LiveLabResultsPanel: React.FC<ClinicalFeedbackProps> = ({
  patientIds,
  visiteId,
  user,
  compact = false,
}) => {
  const activeTenantId = useMemo(() => getActiveTenantId(user), [user]);
  const cleanIds = useMemo(() => new Set((patientIds || []).filter(Boolean).map(String)), [patientIds]);
  const [requests, setRequests] = useState<any[]>([]);
  const [results, setResults] = useState<any[]>([]);

  useEffect(() => {
    if (cleanIds.size === 0 && !visiteId) return;
    const unsubReq = onSnapshot(collection(db, 'lab_requests'), (snap) => {
      const list = snap.docs
        .map(d => ({ id: d.id, ...d.data() }))
        .filter(d => belongsToTenant(d, activeTenantId) && matchesPatientOrVisit(d, cleanIds, visiteId))
        .sort((a: any, b: any) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
      setRequests(list);
    });
    const unsubRes = onSnapshot(collection(db, 'lab_results'), (snap) => {
      const list = snap.docs
        .map(d => ({ id: d.id, ...d.data() }))
        .filter(d => belongsToTenant(d, activeTenantId) && matchesPatientOrVisit(d, cleanIds, visiteId))
        .sort((a: any, b: any) => String(b.validatedAt || b.dateValidation || b.createdAt || '').localeCompare(String(a.validatedAt || a.dateValidation || a.createdAt || '')));
      setResults(list);
    });
    return () => {
      unsubReq();
      unsubRes();
    };
  }, [activeTenantId, cleanIds, visiteId]);

  const completedResults = useMemo(
    () => results.filter(r => isStatusTermine(r.statut, r.status)),
    [results]
  );

  const pendingRequests = useMemo(() => {
    const completedReqIds = new Set(completedResults.map(r => r.demandeId || r.requestId).filter(Boolean));
    return requests.filter(req => !isStatusTermine(req.statut, req.status) && !completedReqIds.has(req.id));
  }, [requests, completedResults]);

  return (
    <div className={`space-y-4 ${compact ? '' : 'bg-white rounded-3xl border border-slate-200 p-5 shadow-xs'}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-black uppercase tracking-wider text-slate-900 flex items-center gap-2">
          <Beaker size={17} className="text-purple-600" />
          Résultats Laboratoire (Temps Réel)
        </h3>
        <div className="flex items-center gap-1.5 text-[10px] font-black uppercase">
          <span className="px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
            {completedResults.length} Terminé{completedResults.length > 1 ? 's' : ''}
          </span>
          <span className="px-2.5 py-1 rounded-full bg-amber-50 text-amber-700 border border-amber-200">
            {pendingRequests.length} En attente
          </span>
        </div>
      </div>

      {/* Pending Exams */}
      {pendingRequests.length > 0 && (
        <div className="space-y-2">
          <p className="text-[10px] font-black uppercase tracking-widest text-slate-400">
            Examens en cours / en attente
          </p>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            {pendingRequests.map((req) => {
              const examNames = Array.isArray(req.exams) && req.exams.length > 0
                ? req.exams.map((e: any) => typeof e === 'string' ? e : (e.name || e.nom)).filter(Boolean).join(', ')
                : (req.examName || req.examen || 'Examen Laboratoire');
              const sampled = isStatusPrelevementFait(req.status, req.statut);
              return (
                <div key={req.id} className="p-3 bg-amber-50/60 border border-amber-200/80 rounded-2xl flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-xs font-black text-slate-900 truncate">{examNames}</p>
                    <p className="text-[10px] font-semibold text-slate-500">
                      Prescrit le {req.date || '--'} {req.time || ''} • {req.doctorName || req.doctor || 'Médecin'}
                    </p>
                  </div>
                  <span className="px-2.5 py-1 rounded-full text-[10px] font-black bg-amber-100 text-amber-900 border border-amber-300 shrink-0">
                    {sampled ? '🧪 Prélèvement fait' : '⏳ En attente de résultat'}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Completed Results */}
      {completedResults.length > 0 ? (
        <div className="space-y-3">
          <p className="text-[10px] font-black uppercase tracking-widest text-emerald-600">
            Résultats Validés (TERMINÉ)
          </p>
          {completedResults.map((res) => {
            const paramsList: any[] = Array.isArray(res.parametres)
              ? res.parametres
              : (Array.isArray(res.parameters) ? res.parameters : (Array.isArray(res.results) ? res.results : []));
            const hasAnyAbnormal = paramsList.some(isValueAbnormal) || Boolean(res.isAbnormal);
            const examTitle = res.examen || res.examName || res.nomExamen || 'Examen Biologique';
            const validatedAt = res.dateValidation || res.validatedAt || res.updatedAt || res.createdAt;
            const validatedAtStr = validatedAt ? new Date(validatedAt).toLocaleString('fr-FR') : (res.date || '--');
            const techName = res.validatedBy || res.technicianName || res.practitionerName || 'Technicien Labo';

            return (
              <div
                key={res.id}
                className={`p-4 rounded-2xl border space-y-3 ${
                  hasAnyAbnormal
                    ? 'bg-rose-50/40 border-rose-300'
                    : 'bg-slate-50/70 border-slate-200'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/70 pb-2">
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <h4 className="text-sm font-black text-slate-900">{examTitle}</h4>
                      <span className="px-2 py-0.5 rounded-full text-[9px] font-black uppercase bg-emerald-100 text-emerald-800 border border-emerald-200">
                        ✓ Terminé
                      </span>
                      {hasAnyAbnormal && (
                        <span className="px-2 py-0.5 rounded-full text-[9px] font-black uppercase bg-rose-100 text-rose-700 border border-rose-300 flex items-center gap-1">
                          <AlertTriangle size={10} /> Valeur anormale
                        </span>
                      )}
                    </div>
                    <p className="text-[10px] font-bold text-slate-500 mt-0.5">
                      Validé par <span className="text-slate-800">{techName}</span> • {validatedAtStr}
                    </p>
                  </div>
                </div>

                {paramsList.length > 0 ? (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {paramsList.map((p: any, idx: number) => {
                      const abnormal = isValueAbnormal(p);
                      const label = p.nom || p.name || p.parameter || `Paramètre ${idx + 1}`;
                      const val = p.valeur ?? p.value ?? '-';
                      const unit = p.unite || p.unit || '';
                      const refRange = p.valeursNormales || p.referenceRange || (p.min !== undefined && p.max !== undefined ? `${p.min} - ${p.max}` : '');
                      return (
                        <div
                          key={idx}
                          className={`px-3 py-2 rounded-xl border flex items-center justify-between gap-2 text-xs ${
                            abnormal
                              ? 'bg-rose-50 border-rose-300 text-rose-900'
                              : 'bg-white border-slate-200/80 text-slate-800'
                          }`}
                        >
                          <div className="min-w-0">
                            <span className="font-bold block truncate">{label}</span>
                            {refRange && (
                              <span className="text-[10px] text-slate-400 font-medium">Réf : {refRange} {unit}</span>
                            )}
                          </div>
                          <span className={`font-mono font-black shrink-0 ${abnormal ? 'text-rose-700' : 'text-slate-900'}`}>
                            {val} {unit} {abnormal ? '⚠️' : ''}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <p className="text-xs font-bold text-slate-800 bg-white p-3 rounded-xl border border-slate-200">
                    {res.valeur || res.resultat || res.conclusion || res.interpretation || 'Résultat validé disponible.'}
                  </p>
                )}

                {(res.interpretation || res.conclusion || res.commentaire) && (
                  <div className="p-2.5 bg-white rounded-xl border border-slate-200/80 text-xs text-slate-700">
                    <span className="font-black text-slate-900 uppercase text-[10px] mr-1.5">Interprétation :</span>
                    {res.interpretation || res.conclusion || res.commentaire}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      ) : pendingRequests.length === 0 ? (
        <div className="py-10 text-center text-xs text-slate-400 italic bg-slate-50 rounded-2xl border border-dashed border-slate-200">
          Aucun examen de laboratoire prescrit ou validé pour cette visite.
        </div>
      ) : null}
    </div>
  );
};

/**
 * Real-Time Executed Soins Summary Panel for Urgences & Hospitalisation (and Fiche de Suivi).
 * Strictly displays ONLY physically executed Soins (`status === 'FAIT'`) with nurse name,
 * exact execution time, clinical observation, and multi-stage progress (e.g. "Dose 2/4 administrée").
 */
export const ExecutedSoinsSummaryPanel: React.FC<ClinicalFeedbackProps> = ({
  patientIds,
  visiteId,
  user,
  compact = false,
}) => {
  const activeTenantId = useMemo(() => getActiveTenantId(user), [user]);
  const cleanIds = useMemo(() => new Set((patientIds || []).filter(Boolean).map(String)), [patientIds]);
  const [allPatientActs, setAllPatientActs] = useState<any[]>([]);

  useEffect(() => {
    if (cleanIds.size === 0 && !visiteId) return;
    const unsub = onSnapshot(collection(db, 'nursing_acts'), (snap) => {
      const list = snap.docs
        .map(d => ({ id: d.id, ...d.data() }))
        .filter(d => belongsToTenant(d, activeTenantId) && matchesPatientOrVisit(d, cleanIds, visiteId));
      setAllPatientActs(list);
    });
    return () => unsub();
  }, [activeTenantId, cleanIds, visiteId]);

  // Compute multi-stage progress per prescriptionGroupId
  const groupProgressMap = useMemo(() => {
    const map = new Map<string, { total: number; doneIdsOrdered: string[] }>();
    const grouped = new Map<string, any[]>();
    allPatientActs.forEach(a => {
      if (!a.prescriptionGroupId) return;
      const arr = grouped.get(a.prescriptionGroupId) || [];
      arr.push(a);
      grouped.set(a.prescriptionGroupId, arr);
    });
    grouped.forEach((arr, grpId) => {
      const doneSorted = arr
        .filter(a => {
          const st = String(a.status || '').toUpperCase();
          return st === 'FAIT' || st === 'REALISE' || st === 'RÉALISÉ';
        })
        .sort((a, b) => String(a.executedAt || a.completedAt || '').localeCompare(String(b.executedAt || b.completedAt || '')))
        .map(a => a.id);
      map.set(grpId, { total: arr.length, doneIdsOrdered: doneSorted });
    });
    return map;
  }, [allPatientActs]);

  const executedSoins = useMemo(() => {
    return allPatientActs
      .filter(a => {
        const st = String(a.status || '').toUpperCase();
        return st === 'FAIT' || st === 'REALISE' || st === 'RÉALISÉ';
      })
      .sort((a, b) => String(b.executedAt || b.completedAt || b.updatedAt || '').localeCompare(String(a.executedAt || a.completedAt || a.updatedAt || '')));
  }, [allPatientActs]);

  return (
    <div className={`space-y-3 ${compact ? '' : 'bg-white rounded-3xl border border-slate-200 p-5 shadow-xs'}`}>
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-black uppercase tracking-wider text-slate-900 flex items-center gap-2">
          <Syringe size={16} className="text-emerald-600" />
          Résumé des Soins Exécutés (Temps Réel)
        </h3>
        <span className="px-2.5 py-1 rounded-full text-[10px] font-black uppercase bg-emerald-50 text-emerald-700 border border-emerald-200">
          {executedSoins.length} exécuté{executedSoins.length > 1 ? 's' : ''}
        </span>
      </div>

      {executedSoins.length === 0 ? (
        <div className="py-6 text-center text-xs text-slate-400 italic bg-slate-50 rounded-2xl border border-dashed border-slate-200">
          Aucun soin infirmier physiquement exécuté (FAIT) pour le moment.
        </div>
      ) : (
        <div className="space-y-2 max-h-96 overflow-y-auto custom-scrollbar pr-1">
          {executedSoins.map((act) => {
            const grp = act.prescriptionGroupId ? groupProgressMap.get(act.prescriptionGroupId) : null;
            const stageIdx = grp && grp.total > 1 ? grp.doneIdsOrdered.indexOf(act.id) + 1 : 0;
            const execTime = act.heure_execution || act.executionTime || (act.executedAt ? new Date(act.executedAt).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }) : '--:--');
            const execDate = act.executionDate || (act.executedAt ? new Date(act.executedAt).toLocaleDateString('fr-FR') : '');
            const nurseName = act.executedBy || act.completedBy || act.practitionerName || 'Infirmier(ère)';

            return (
              <div key={act.id} className="p-3 bg-emerald-50/40 border border-emerald-200/80 rounded-2xl space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 flex-wrap min-w-0">
                    <CheckCircle2 size={14} className="text-emerald-600 shrink-0" />
                    <span className="text-xs font-black text-slate-900 truncate">
                      {act.actName || act.actType || act.careName || 'Soin Infirmier'}
                    </span>
                    {grp && grp.total > 1 && stageIdx > 0 && (
                      <span className="px-2 py-0.5 rounded-full text-[9px] font-black bg-indigo-100 text-indigo-800 border border-indigo-200">
                        Dose {stageIdx}/{grp.total} administrée
                      </span>
                    )}
                  </div>
                  <span className="text-[10px] font-mono font-black text-emerald-800 bg-white px-2 py-0.5 rounded-lg border border-emerald-200 shrink-0">
                    🕒 {execTime}{execDate ? ` (${execDate})` : ''}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-600 font-semibold">
                  <span className="inline-flex items-center gap-1">
                    <UserCheck size={12} className="text-emerald-600" />
                    Exécuté par : <strong className="text-slate-800">{nurseName}</strong>
                  </span>
                </div>
                {act.executionNotes && (
                  <p className="text-[11px] text-slate-700 bg-white px-2.5 py-1.5 rounded-xl border border-emerald-100 flex items-start gap-1.5">
                    <FileText size={12} className="text-slate-400 shrink-0 mt-0.5" />
                    <span>{act.executionNotes}</span>
                  </p>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
