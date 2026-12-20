import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  FileText,
  RefreshCw,
  Save,
  ShieldAlert,
} from 'lucide-react';
import { doc, getDoc, setDoc } from 'firebase/firestore';
import { db, sanitizeData } from '../../src/firebase';
import { stampTenantData } from '../../src/utils/tenant';
import {
  MINSANTE_COL_KEYS,
  MINSANTE_ROWS,
  MinsanteColKey,
  MinsanteFacilityMeta,
  MinsanteRowValues,
  MinsanteWeeklyReport,
  computeMinsanteWeeklyData,
  createEmptyMinsanteGrid,
  exportMinsanteCsv,
  exportMinsantePdf,
  formatFrDate,
  getEpiWeekBounds,
  getIsoWeekNumber,
  resolveDefaultMinsanteMeta,
} from '../../src/utils/epidemiologyMinsante';

interface MinsanteSurveillanceBoardProps {
  tenantId: string;
  hospitalName: string;
  user: any;
  establishment: any;
  isDark: boolean;
}

export const MinsanteSurveillanceBoard: React.FC<MinsanteSurveillanceBoardProps> = ({
  tenantId,
  hospitalName,
  user,
  establishment,
  isDark,
}) => {
  const currentIso = useMemo(() => getIsoWeekNumber(new Date()), []);
  const [year, setYear] = useState<number>(currentIso.year);
  const [week, setWeek] = useState<number>(currentIso.week);

  const bounds = useMemo(() => getEpiWeekBounds(year, week), [year, week]);

  const defaultMeta = useMemo(
    () => resolveDefaultMinsanteMeta(tenantId, hospitalName, establishment),
    [tenantId, hospitalName, establishment]
  );

  const [meta, setMeta] = useState<MinsanteFacilityMeta>(defaultMeta);

  const [grid, setGrid] = useState<Record<number, MinsanteRowValues>>(() => createEmptyMinsanteGrid());
  const [otherEventNote, setOtherEventNote] = useState<string>('');
  const [status, setStatus] = useState<'BROUILLON' | 'VALIDE'>('BROUILLON');
  const [validatedBy, setValidatedBy] = useState<string>('');
  const [validatedAt, setValidatedAt] = useState<string>('');

  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [isComputing, setIsComputing] = useState<boolean>(false);
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [bannerMsg, setBannerMsg] = useState<{ type: 'success' | 'info' | 'error'; text: string } | null>(null);

  const reportDocId = `${tenantId}_${year}_W${String(week).padStart(2, '0')}`;
  const configDocId = `${tenantId}_minsante_meta`;

  // Load saved facility MINSANTE metadata once per tenant (with tenant defaults fallback)
  useEffect(() => {
    if (!tenantId) return;
    let cancelled = false;
    (async () => {
      try {
        const snap = await getDoc(doc(db, 'epidemiology_config', configDocId));
        if (!cancelled && snap.exists()) {
          const data = snap.data() as Partial<MinsanteFacilityMeta>;
          setMeta({
            region: data.region || defaultMeta.region,
            districtSante: data.districtSante || defaultMeta.districtSante,
            aireSante: data.aireSante || defaultMeta.aireSante,
            formationSanitaire: data.formationSanitaire || defaultMeta.formationSanitaire,
          });
        } else if (!cancelled) {
          setMeta((prev) => ({
            region: prev.region || defaultMeta.region,
            districtSante: prev.districtSante || defaultMeta.districtSante,
            aireSante: prev.aireSante || defaultMeta.aireSante,
            formationSanitaire: prev.formationSanitaire || defaultMeta.formationSanitaire,
          }));
        }
      } catch (e) {
        console.warn('Unable to load MINSANTE metadata:', e);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [tenantId, configDocId, defaultMeta]);

  const runLiveCalculation = useCallback(
    async (silent = false) => {
      if (!tenantId) return;
      setIsComputing(true);
      try {
        const { rows, matchedCount } = await computeMinsanteWeeklyData(tenantId, bounds.startDate, bounds.endDate);
        setGrid(rows);
        if (!silent) {
          setBannerMsg({
            type: 'info',
            text: `Agrégation en direct terminée (${bounds.startDate} au ${bounds.endDate}) : ${matchedCount} cas/événement(s) détecté(s) dans les registres.`,
          });
        }
      } catch (err: any) {
        console.error('MINSANTE live calculation error:', err);
        setBannerMsg({
          type: 'error',
          text: `Erreur lors du calcul automatique : ${err?.message || 'Erreur inconnue'}`,
        });
      } finally {
        setIsComputing(false);
      }
    },
    [tenantId, bounds.startDate, bounds.endDate]
  );

  // Load saved weekly report or auto-compute from live database
  useEffect(() => {
    if (!tenantId) return;
    let cancelled = false;
    setIsLoading(true);
    setBannerMsg(null);
    (async () => {
      try {
        const snap = await getDoc(doc(db, 'epidemiology_reports', reportDocId));
        if (cancelled) return;
        if (snap.exists()) {
          const data = snap.data() as Partial<MinsanteWeeklyReport>;
          if (data.meta) {
            setMeta((prev) => ({
              region: data.meta?.region || prev.region || defaultMeta.region,
              districtSante: data.meta?.districtSante || prev.districtSante || defaultMeta.districtSante,
              aireSante: data.meta?.aireSante || prev.aireSante || defaultMeta.aireSante,
              formationSanitaire: data.meta?.formationSanitaire || prev.formationSanitaire || defaultMeta.formationSanitaire,
            }));
          }
          setOtherEventNote(data.otherEventNote || '');
          if (data.status === 'VALIDE') {
            const base = createEmptyMinsanteGrid();
            if (data.rows) {
              for (const r of MINSANTE_ROWS) {
                if (data.rows[r.num]) {
                  base[r.num] = { ...base[r.num], ...data.rows[r.num] };
                }
              }
            }
            setGrid(base);
            setStatus('VALIDE');
            setValidatedBy(data.validatedBy || '');
            setValidatedAt(data.validatedAt || '');
          } else {
            setStatus('BROUILLON');
            setValidatedBy('');
            setValidatedAt('');
            await runLiveCalculation(true);
          }
        } else {
          setStatus('BROUILLON');
          setValidatedBy('');
          setValidatedAt('');
          setOtherEventNote('');
          await runLiveCalculation(true);
        }
      } catch (err) {
        console.warn('Error loading saved MINSANTE report:', err);
        await runLiveCalculation(true);
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [tenantId, reportDocId, runLiveCalculation]);

  const handleCellChange = (rowNum: number, colKey: MinsanteColKey, rawVal: string) => {
    const clean = Math.max(0, parseInt(rawVal.replace(/[^0-9]/g, ''), 10) || 0);
    setGrid((prev) => ({
      ...prev,
      [rowNum]: {
        ...(prev[rowNum] || createEmptyMinsanteGrid()[rowNum]),
        [colKey]: clean,
      },
    }));
  };

  const buildReportPayload = (nextStatus: 'BROUILLON' | 'VALIDE'): MinsanteWeeklyReport => {
    const nowIso = new Date().toISOString();
    const authorName = user?.nom || user?.name || user?.username || 'Administrateur';
    return {
      id: reportDocId,
      hospital_id: tenantId,
      year,
      week,
      startDate: bounds.startDate,
      endDate: bounds.endDate,
      meta,
      rows: grid,
      otherEventNote,
      status: nextStatus,
      validatedBy: nextStatus === 'VALIDE' ? authorName : validatedBy,
      validatedAt: nextStatus === 'VALIDE' ? nowIso : validatedAt,
      updatedAt: nowIso,
    };
  };

  const handleSave = async (nextStatus: 'BROUILLON' | 'VALIDE') => {
    if (!tenantId || isSaving) return;
    setIsSaving(true);
    setBannerMsg(null);
    try {
      const payload = buildReportPayload(nextStatus);
      await setDoc(
        doc(db, 'epidemiology_config', configDocId),
        sanitizeData(stampTenantData({ ...meta, updatedAt: new Date().toISOString() }, user, establishment)),
        { merge: true }
      );
      await setDoc(
        doc(db, 'epidemiology_reports', reportDocId),
        sanitizeData(stampTenantData(payload, user, establishment)),
        { merge: true }
      );
      setStatus(nextStatus);
      if (nextStatus === 'VALIDE') {
        setValidatedBy(payload.validatedBy || '');
        setValidatedAt(payload.validatedAt || '');
      }
      setBannerMsg({
        type: 'success',
        text:
          nextStatus === 'VALIDE'
            ? `Fiche Semaine ${String(week).padStart(2, '0')} (${year}) validée et archivée.`
            : `Brouillon Semaine ${String(week).padStart(2, '0')} (${year}) enregistré.`,
      });
    } catch (err: any) {
      console.error('Error saving MINSANTE report:', err);
      setBannerMsg({
        type: 'error',
        text: `Impossible d'enregistrer le rapport : ${err?.message || 'Erreur Firestore'}`,
      });
    } finally {
      setIsSaving(false);
    }
  };

  const summary = useMemo(() => {
    let suspects = 0;
    let deaths = 0;
    let samples = 0;
    let confirmed = 0;
    let immediateAlerts = 0;

    for (const r of MINSANTE_ROWS) {
      const row = grid[r.num];
      if (!row) continue;
      let rowSuspects = 0;
      for (const k of MINSANTE_COL_KEYS) {
        if (r.shadedCols.includes(k)) continue;
        const val = Number(row[k] || 0);
        if (k.startsWith('s_')) {
          suspects += val;
          rowSuspects += val;
        } else if (k.startsWith('d_')) {
          deaths += val;
        } else if (k === 'samplesCollected') {
          samples += val;
        } else if (k === 'confirmedCases') {
          confirmed += val;
        }
      }
      if (r.immediateNotifiable && (rowSuspects > 0 || row.confirmedCases > 0)) {
        immediateAlerts += 1;
      }
    }
    return { suspects, deaths, samples, confirmed, immediateAlerts };
  }, [grid]);

  const inputBase = `px-2.5 py-1.5 rounded-lg border text-xs font-medium outline-none transition-colors ${
    isDark
      ? 'bg-[#1a1a1d] border-white/10 text-slate-100 focus:border-teal-500'
      : 'bg-white border-slate-200 text-slate-800 focus:border-teal-600'
  }`;

  const cardBg = isDark ? 'bg-[#18181b] border-white/[0.08]' : 'bg-white border-slate-200';

  return (
    <div className="space-y-4">
      {/* Top Toolbar: Week Selector + Actions */}
      <div className={`p-3.5 rounded-xl border ${cardBg} flex flex-wrap items-center justify-between gap-3`}>
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 text-teal-500 shrink-0" />
            <div>
              <div className={`text-xs font-bold ${isDark ? 'text-white' : 'text-slate-900'}`}>
                Surveillance Épidémiologique Hebdomadaire (MINSANTE)
              </div>
              <div className={`text-[11px] ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
                Période : Du <span className="font-semibold">{formatFrDate(bounds.startDate)}</span> au{' '}
                <span className="font-semibold">{formatFrDate(bounds.endDate)}</span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5 ml-2">
            <Calendar className="w-3.5 h-3.5 text-slate-400" />
            <label className="text-[11px] font-semibold text-slate-500">Année</label>
            <input
              type="number"
              min={2020}
              max={2035}
              value={year}
              onChange={(e) => setYear(Math.max(2020, Math.min(2035, Number(e.target.value) || currentIso.year)))}
              className={`${inputBase} w-20 text-center`}
            />
            <label className="text-[11px] font-semibold text-slate-500 ml-1">Semaine</label>
            <select
              value={week}
              onChange={(e) => setWeek(Number(e.target.value))}
              className={`${inputBase} w-24`}
            >
              {Array.from({ length: 53 }, (_, i) => i + 1).map((w) => (
                <option key={w} value={w}>
                  S{String(w).padStart(2, '0')}
                </option>
              ))}
            </select>
          </div>

          <span
            className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wide ${
              status === 'VALIDE'
                ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30'
                : 'bg-amber-500/15 text-amber-600 dark:text-amber-400 border border-amber-500/30'
            }`}
          >
            {status === 'VALIDE' ? 'Validée' : 'Brouillon'}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={isComputing || isLoading}
            onClick={() => runLiveCalculation(false)}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
              isDark
                ? 'bg-white/5 border-white/10 text-slate-200 hover:bg-white/10'
                : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
            } disabled:opacity-50`}
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isComputing ? 'animate-spin' : ''}`} />
            <span>{isComputing ? 'Calcul...' : 'Recalculer (Base Live)'}</span>
          </button>

          <button
            type="button"
            disabled={isSaving}
            onClick={() => handleSave('BROUILLON')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
              isDark
                ? 'bg-white/5 border-white/10 text-slate-200 hover:bg-white/10'
                : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
            } disabled:opacity-50`}
          >
            <Save className="w-3.5 h-3.5" />
            <span>{isSaving ? 'Enregistrement...' : 'Sauvegarder'}</span>
          </button>

          <button
            type="button"
            disabled={isSaving}
            onClick={() => handleSave('VALIDE')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-teal-600 hover:bg-teal-700 text-white transition-colors disabled:opacity-50"
          >
            <CheckCircle2 className="w-3.5 h-3.5" />
            <span>Valider Fiche</span>
          </button>

          <button
            type="button"
            disabled={isComputing || isLoading}
            onClick={() => exportMinsantePdf(buildReportPayload(status))}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-800 hover:bg-slate-900 dark:bg-slate-100 dark:hover:bg-white dark:text-slate-900 text-white transition-colors disabled:opacity-50"
          >
            <FileText className="w-3.5 h-3.5" />
            <span>Exporter PDF Officiel</span>
          </button>

          <button
            type="button"
            onClick={() => exportMinsanteCsv(buildReportPayload(status))}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
              isDark
                ? 'bg-white/5 border-white/10 text-slate-200 hover:bg-white/10'
                : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
            }`}
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            <span>CSV</span>
          </button>
        </div>
      </div>

      {bannerMsg && (
        <div
          className={`px-3.5 py-2 rounded-lg text-xs font-medium flex items-center gap-2 border ${
            bannerMsg.type === 'success'
              ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
              : bannerMsg.type === 'error'
              ? 'bg-rose-500/10 border-rose-500/30 text-rose-700 dark:text-rose-300'
              : 'bg-sky-500/10 border-sky-500/30 text-sky-700 dark:text-sky-300'
          }`}
        >
          <Download className="w-3.5 h-3.5 shrink-0" />
          <span>{bannerMsg.text}</span>
        </div>
      )}

      {/* Facility Metadata + Compact KPI Strip */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
        <div className={`lg:col-span-7 p-3 rounded-xl border ${cardBg} grid grid-cols-2 sm:grid-cols-4 gap-2.5`}>
          <div>
            <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">Région / Region</label>
            <input
              type="text"
              placeholder="ex: Centre"
              value={meta.region}
              onChange={(e) => setMeta((m) => ({ ...m, region: e.target.value }))}
              className={`${inputBase} w-full`}
            />
          </div>
          <div>
            <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">District Santé / Health District</label>
            <input
              type="text"
              placeholder="ex: Mfou"
              value={meta.districtSante}
              onChange={(e) => setMeta((m) => ({ ...m, districtSante: e.target.value }))}
              className={`${inputBase} w-full`}
            />
          </div>
          <div>
            <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">Aire de Santé</label>
            <input
              type="text"
              placeholder="ex: Nsimalen"
              value={meta.aireSante}
              onChange={(e) => setMeta((m) => ({ ...m, aireSante: e.target.value }))}
              className={`${inputBase} w-full`}
            />
          </div>
          <div>
            <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">Formation Sanitaire</label>
            <input
              type="text"
              placeholder="Nom FOSA"
              value={meta.formationSanitaire}
              onChange={(e) => setMeta((m) => ({ ...m, formationSanitaire: e.target.value }))}
              className={`${inputBase} w-full`}
            />
          </div>
        </div>

        <div className="lg:col-span-5 grid grid-cols-4 gap-2">
          <div className={`p-2.5 rounded-xl border ${cardBg}`}>
            <div className="text-[10px] font-semibold uppercase text-slate-500">Cas Suspects</div>
            <div className={`text-lg font-bold mt-0.5 ${isDark ? 'text-white' : 'text-slate-900'}`}>
              {summary.suspects}
            </div>
          </div>
          <div className={`p-2.5 rounded-xl border ${cardBg}`}>
            <div className="text-[10px] font-semibold uppercase text-slate-500">Décès</div>
            <div className="text-lg font-bold mt-0.5 text-rose-600">{summary.deaths}</div>
          </div>
          <div className={`p-2.5 rounded-xl border ${cardBg}`}>
            <div className="text-[10px] font-semibold uppercase text-slate-500">Échantillons</div>
            <div className="text-lg font-bold mt-0.5 text-sky-600">{summary.samples}</div>
          </div>
          <div className={`p-2.5 rounded-xl border ${cardBg}`}>
            <div className="text-[10px] font-semibold uppercase text-slate-500 flex items-center gap-1">
              <span>Notif. Imméd.*</span>
              {summary.immediateAlerts > 0 && <AlertTriangle className="w-3 h-3 text-amber-500" />}
            </div>
            <div
              className={`text-lg font-bold mt-0.5 ${
                summary.immediateAlerts > 0 ? 'text-amber-600' : isDark ? 'text-emerald-400' : 'text-emerald-600'
              }`}
            >
              {summary.immediateAlerts}
            </div>
          </div>
        </div>
      </div>

      {/* Official 33-Row MINSANTE Matrix */}
      <div className={`rounded-xl border ${cardBg} overflow-hidden`}>
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-[11px]">
            <thead>
              <tr className={isDark ? 'bg-[#222226] text-slate-200' : 'bg-slate-100 text-slate-800'}>
                <th rowSpan={3} className="border border-slate-300 dark:border-white/10 px-1.5 py-1 text-center w-8">
                  N°
                </th>
                <th
                  rowSpan={3}
                  className="border border-slate-300 dark:border-white/10 px-2 py-1 text-left min-w-[230px] sticky left-0 z-10 bg-inherit"
                >
                  MALADIES / ÉVÉNEMENTS
                </th>
                <th colSpan={8} className="border border-slate-300 dark:border-white/10 px-1 py-1 text-center font-bold">
                  CAS SUSPECTS / SUSPECT CASES
                </th>
                <th colSpan={8} className="border border-slate-300 dark:border-white/10 px-1 py-1 text-center font-bold">
                  DÉCÈS / DEATHS
                </th>
                <th rowSpan={3} className="border border-slate-300 dark:border-white/10 px-1.5 py-1 text-center w-24">
                  Échantillons Prélevés / Samples Collected
                </th>
                <th rowSpan={3} className="border border-slate-300 dark:border-white/10 px-1.5 py-1 text-center w-20">
                  Cas Confirmés / Confirmed Cases
                </th>
              </tr>
              <tr className={isDark ? 'bg-[#1f1f23] text-slate-300' : 'bg-slate-50 text-slate-700'}>
                <th colSpan={2} className="border border-slate-300 dark:border-white/10 py-0.5 text-center">0-14ans</th>
                <th colSpan={2} className="border border-slate-300 dark:border-white/10 py-0.5 text-center">15-24ans</th>
                <th colSpan={2} className="border border-slate-300 dark:border-white/10 py-0.5 text-center">25-64ans</th>
                <th colSpan={2} className="border border-slate-300 dark:border-white/10 py-0.5 text-center">64 et plus</th>
                <th colSpan={2} className="border border-slate-300 dark:border-white/10 py-0.5 text-center">0-14ans</th>
                <th colSpan={2} className="border border-slate-300 dark:border-white/10 py-0.5 text-center">15-24ans</th>
                <th colSpan={2} className="border border-slate-300 dark:border-white/10 py-0.5 text-center">25-64ans</th>
                <th colSpan={2} className="border border-slate-300 dark:border-white/10 py-0.5 text-center">65 et plus</th>
              </tr>
              <tr className={isDark ? 'bg-[#1c1c20] text-slate-400' : 'bg-slate-50 text-slate-600'}>
                {Array.from({ length: 16 }).map((_, idx) => (
                  <th key={idx} className="border border-slate-300 dark:border-white/10 py-0.5 text-center w-9">
                    {idx % 2 === 0 ? 'M' : 'F'}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {MINSANTE_ROWS.map((rowDef) => {
                const rowVals = grid[rowDef.num] || createEmptyMinsanteGrid()[rowDef.num];
                return (
                  <tr
                    key={rowDef.num}
                    className={
                      isDark
                        ? 'hover:bg-white/[0.03] border-b border-white/[0.06]'
                        : 'hover:bg-slate-50/80 border-b border-slate-200'
                    }
                  >
                    <td className="border border-slate-300 dark:border-white/10 px-1.5 py-1 text-center font-semibold">
                      {rowDef.num}
                    </td>
                    <td
                      className={`border border-slate-300 dark:border-white/10 px-2 py-1 sticky left-0 z-10 ${
                        isDark ? 'bg-[#18181b]' : 'bg-white'
                      }`}
                    >
                      <div className="font-medium leading-tight">
                        <span>{rowDef.labelFr}</span>{' '}
                        <span className="text-slate-400 font-normal">/ {rowDef.labelEn}</span>
                        {rowDef.num === 33 && (
                          <input
                            type="text"
                            placeholder="Préciser l'événement / Specify event..."
                            value={otherEventNote}
                            onChange={(e) => setOtherEventNote(e.target.value)}
                            className={`mt-1 w-full px-1.5 py-0.5 rounded border text-[10px] ${
                              isDark
                                ? 'bg-[#1f1f23] border-white/10 text-slate-200'
                                : 'bg-slate-50 border-slate-200 text-slate-800'
                            }`}
                          />
                        )}
                      </div>
                    </td>

                    {rowDef.num === 33 ? (
                      <>
                        <td colSpan={16} className="border border-slate-300 dark:border-white/10 p-0">
                          <input
                            type="number"
                            min={0}
                            value={MINSANTE_COL_KEYS.slice(0, 16).reduce(
                              (sum, k) => sum + Number(rowVals[k] || 0),
                              0
                            )}
                            onChange={(e) => handleCellChange(33, 's_0_14_m', e.target.value)}
                            className={`w-full h-7 text-center text-[11px] bg-transparent outline-none focus:bg-teal-500/15 ${
                              MINSANTE_COL_KEYS.slice(0, 16).some((k) => Number(rowVals[k] || 0) > 0)
                                ? 'font-bold text-teal-600 dark:text-teal-400'
                                : isDark
                                ? 'text-slate-400'
                                : 'text-slate-500'
                            }`}
                          />
                        </td>
                        {(['samplesCollected', 'confirmedCases'] as MinsanteColKey[]).map((colKey) => {
                          const val = rowVals[colKey] ?? 0;
                          return (
                            <td key={colKey} className="border border-slate-300 dark:border-white/10 p-0">
                              <input
                                type="number"
                                min={0}
                                value={val}
                                onChange={(e) => handleCellChange(33, colKey, e.target.value)}
                                className={`w-full h-7 text-center text-[11px] bg-transparent outline-none focus:bg-teal-500/15 ${
                                  val > 0
                                    ? 'font-bold text-teal-600 dark:text-teal-400'
                                    : isDark
                                    ? 'text-slate-400'
                                    : 'text-slate-500'
                                }`}
                              />
                            </td>
                          );
                        })}
                      </>
                    ) : (
                      MINSANTE_COL_KEYS.map((colKey) => {
                        const isShaded = rowDef.shadedCols.includes(colKey);
                        const isDsReserved = Boolean(rowDef.dsReservedCols?.includes(colKey));
                        if (isShaded) {
                          return (
                            <td
                              key={colKey}
                              title="Aucun remplissage"
                              className="border border-slate-400 dark:border-white/10 bg-slate-900 dark:bg-black/90"
                            />
                          );
                        }
                        const val = rowVals[colKey] ?? 0;
                        return (
                          <td
                            key={colKey}
                            title={isDsReserved ? 'Zone réservée au DS' : undefined}
                            className={`border border-slate-300 dark:border-white/10 p-0 ${
                              isDsReserved ? 'bg-slate-200/80 dark:bg-slate-700/60' : ''
                            }`}
                          >
                            <input
                              type="number"
                              min={0}
                              value={val}
                              onChange={(e) => handleCellChange(rowDef.num, colKey, e.target.value)}
                              className={`w-full h-7 text-center text-[11px] bg-transparent outline-none focus:bg-teal-500/15 ${
                                val > 0
                                  ? 'font-bold text-teal-600 dark:text-teal-400'
                                  : isDark
                                  ? 'text-slate-400'
                                  : 'text-slate-500'
                              }`}
                            />
                          </td>
                        );
                      })
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <div
          className={`px-3 py-2 text-[11px] flex flex-wrap items-center justify-between gap-2 border-t ${
            isDark ? 'border-white/10 text-slate-400' : 'border-slate-200 text-slate-500'
          }`}
        >
          <span>* Maladie à notification immédiate / Immediate notifiable diseases • Aucun remplissage / Do not fill</span>
          {validatedBy && validatedAt && (
            <span>
              Validée par <strong>{validatedBy}</strong> le {new Date(validatedAt).toLocaleString('fr-FR')}
            </span>
          )}
        </div>
      </div>
    </div>
  );
};
