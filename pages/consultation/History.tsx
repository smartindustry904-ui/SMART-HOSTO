import React, { useState, useMemo } from 'react';
import {
  Search,
  Eye,
  Calendar,
  X,
  Pill,
  Beaker,
  Stethoscope,
  Syringe,
  ChevronRight,
  FolderOpen,
  CreditCard,
  Activity,
  BedDouble,
  User,
} from 'lucide-react';
import { useSettings } from '../../hooks/useSettings';
import { getActiveTenantId } from '../../src/utils/tenant';
import {
  ConsultationEpisode,
  useConsultationEpisodes,
} from '../../src/utils/consultationHistoryEngine';
import { ConsultationDetailModal } from '../../components/consultation/ConsultationDetailModal';

interface HistoryProps {
  patientId?: string;
  onOpenPatientFile?: (patient: any) => void;
}

type EpisodeFilterMode = 'ALL' | 'WITH_HOSPI' | 'WITH_LAB' | 'WITH_MEDS' | 'WITH_SOINS';

/** Compact summary badges shared between Historique Patient cards and Consultation > Archives rows. */
const EpisodeSummaryBadges: React.FC<{ ep: ConsultationEpisode }> = ({ ep }) => (
  <div className="flex flex-wrap items-center gap-1.5">
    {ep.hospitalisation && (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-indigo-100 text-indigo-800 border border-indigo-300 text-[10px] font-black">
        <BedDouble size={11} />
        Hospitalisation associée
      </span>
    )}
    {ep.medications.length > 0 && (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-bold">
        <Pill size={10} />
        {ep.medications.length} Médicament{ep.medications.length > 1 ? 's' : ''}
      </span>
    )}
    {ep.labExams.length > 0 && (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-purple-50 text-purple-700 border border-purple-200 text-[10px] font-bold">
        <Beaker size={10} />
        {ep.labExams.length} Examen{ep.labExams.length > 1 ? 's' : ''} Labo
      </span>
    )}
    {ep.nursingActs.length > 0 && (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-teal-50 text-teal-700 border border-teal-200 text-[10px] font-bold">
        <Syringe size={10} />
        {ep.nursingActs.length} Soin{ep.nursingActs.length > 1 ? 's' : ''}
      </span>
    )}
  </div>
);

/** Reusable scannable Consultation Episode Card (used in Historique Patient and Patient Drawer). */
const ConsultationEpisodeCard: React.FC<{
  ep: ConsultationEpisode;
  onSelect: (ep: ConsultationEpisode) => void;
}> = ({ ep, onSelect }) => (
  <div
    onClick={() => onSelect(ep)}
    className="p-3.5 bg-white hover:bg-blue-50/40 rounded-2xl border border-slate-200 hover:border-blue-300 transition-all cursor-pointer space-y-2 shadow-2xs group"
  >
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-blue-50 text-blue-700 border border-blue-200 text-[10px] font-black uppercase">
          <Stethoscope size={11} /> {ep.service}
        </span>
        <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 text-[10px] font-black uppercase">
          {ep.statusLabel}
        </span>
        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-500">
          <User size={11} className="text-slate-400" />
          {ep.doctor}
        </span>
      </div>
      <div className="flex items-center gap-2">
        <span className="text-[11px] font-mono font-bold text-slate-600">
          {ep.dateFormatted}
          {ep.timeFormatted ? ` • ${ep.timeFormatted}` : ''}
        </span>
        <ChevronRight
          size={14}
          className="text-slate-400 group-hover:text-blue-600 group-hover:translate-x-0.5 transition-all"
        />
      </div>
    </div>

    <div className="min-w-0">
      <p className="text-xs sm:text-sm font-extrabold text-slate-900 truncate">
        {ep.diagnosis || ep.motif || 'Consultation médicale'}
      </p>
      {ep.diagnosis && ep.motif && ep.motif !== ep.diagnosis && (
        <p className="text-[11px] text-slate-500 truncate">Motif : {ep.motif}</p>
      )}
    </div>

    <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
      <EpisodeSummaryBadges ep={ep} />
      <span className="text-[11px] font-black text-blue-600 group-hover:underline ml-auto">
        Voir le détail complet
      </span>
    </div>
  </div>
);

const HistoryComponent: React.FC<HistoryProps> = ({ patientId, onOpenPatientFile }) => {
  const { establishment } = useSettings();
  const activeTenantId = getActiveTenantId(null, establishment);

  const { episodes, loading } = useConsultationEpisodes(activeTenantId, patientId);

  // Compact toolbar filters
  const [searchQuery, setSearchQuery] = useState('');
  const [filterMode, setFilterMode] = useState<EpisodeFilterMode>('ALL');
  const [dateRangePreset, setDateRangePreset] = useState<'ALL' | 'TODAY' | '7D' | '30D'>('ALL');
  const [archiveGroupMode, setArchiveGroupMode] = useState<'CONSULTATION' | 'PATIENT'>('CONSULTATION');

  // Unified Consultation Detail Modal state + optional Patient Drawer state
  const [selectedEpisode, setSelectedEpisode] = useState<ConsultationEpisode | null>(null);
  const [detailPatientGroup, setDetailPatientGroup] = useState<{
    canonicalKey: string;
    patientId: string;
    dmeNumber: string;
    patientName: string;
    patientObj: any;
    lastDateFormatted: string;
    lastTimeFormatted: string;
    totalSpent: number;
    frequencyLabel: string;
    episodes: ConsultationEpisode[];
  } | null>(null);

  const filteredEpisodes = useMemo(() => {
    const now = new Date();
    const todayFormatted = `${String(now.getDate()).padStart(2, '0')}/${String(
      now.getMonth() + 1
    ).padStart(2, '0')}/${now.getFullYear()}`;

    return episodes.filter((ep) => {
      if (filterMode === 'WITH_HOSPI' && !ep.hospitalisation) return false;
      if (filterMode === 'WITH_LAB' && ep.labExams.length === 0) return false;
      if (filterMode === 'WITH_MEDS' && ep.medications.length === 0) return false;
      if (filterMode === 'WITH_SOINS' && ep.nursingActs.length === 0) return false;

      if (dateRangePreset === 'TODAY' && ep.dateFormatted !== todayFormatted) return false;
      if (dateRangePreset === '7D' && ep.timestamp < now.getTime() - 7 * 86400000) return false;
      if (dateRangePreset === '30D' && ep.timestamp < now.getTime() - 30 * 86400000) return false;

      if (searchQuery.trim() !== '') {
        const q = searchQuery.toLowerCase().trim();
        const hit =
          ep.patientName.toLowerCase().includes(q) ||
          ep.dmeNumber.toLowerCase().includes(q) ||
          ep.diagnosis.toLowerCase().includes(q) ||
          ep.motif.toLowerCase().includes(q) ||
          ep.doctor.toLowerCase().includes(q) ||
          ep.service.toLowerCase().includes(q) ||
          ep.medications.some((m) => m.name.toLowerCase().includes(q)) ||
          ep.labExams.some((l) => l.name.toLowerCase().includes(q)) ||
          ep.nursingActs.some((n) => n.name.toLowerCase().includes(q));
        if (!hit) return false;
      }
      return true;
    });
  }, [episodes, filterMode, dateRangePreset, searchQuery]);

  // Optional "Par Patient" grouped view for Consultation > Archives
  const groupedPatients = useMemo(() => {
    const map = new Map<
      string,
      {
        canonicalKey: string;
        patientId: string;
        dmeNumber: string;
        patientName: string;
        patientObj: any;
        lastDateFormatted: string;
        lastTimeFormatted: string;
        lastTimestamp: number;
        primaryDiagnosisPreview: string;
        totalSpent: number;
        frequencyLabel: string;
        episodes: ConsultationEpisode[];
      }
    >();

    filteredEpisodes.forEach((ep) => {
      const existing = map.get(ep.canonicalPatientKey);
      if (!existing) {
        map.set(ep.canonicalPatientKey, {
          canonicalKey: ep.canonicalPatientKey,
          patientId: ep.patientId,
          dmeNumber: ep.dmeNumber,
          patientName: ep.patientName,
          patientObj: ep.patientObj,
          lastDateFormatted: ep.dateFormatted,
          lastTimeFormatted: ep.timeFormatted,
          lastTimestamp: ep.timestamp,
          primaryDiagnosisPreview: ep.diagnosis || ep.motif || '—',
          totalSpent: ep.amountPaid,
          frequencyLabel: '1 consultation',
          episodes: [ep],
        });
      } else {
        existing.episodes.push(ep);
        existing.totalSpent += ep.amountPaid;
        if (ep.timestamp > existing.lastTimestamp) {
          existing.lastTimestamp = ep.timestamp;
          existing.lastDateFormatted = ep.dateFormatted;
          existing.lastTimeFormatted = ep.timeFormatted;
          if (ep.diagnosis || ep.motif) {
            existing.primaryDiagnosisPreview = ep.diagnosis || ep.motif;
          }
        }
      }
    });

    return Array.from(map.values())
      .map((g) => {
        const sortedTs = g.episodes
          .map((e) => e.timestamp)
          .filter((t) => t > 0)
          .sort((a, b) => a - b);
        let freq = `${g.episodes.length} consultation${g.episodes.length > 1 ? 's' : ''}`;
        if (sortedTs.length >= 2) {
          const spanDays = Math.max(
            1,
            Math.round((sortedTs[sortedTs.length - 1] - sortedTs[0]) / 86400000)
          );
          const avg = Math.max(1, Math.round(spanDays / (sortedTs.length - 1)));
          freq = `~1 / ${avg} jour${avg > 1 ? 's' : ''}`;
        }
        return { ...g, frequencyLabel: freq };
      })
      .sort((a, b) => b.lastTimestamp - a.lastTimestamp);
  }, [filteredEpisodes]);

  // =========================================================================
  // MODE 1: HISTORIQUE PATIENT (Embedded inside Dossier Patient)
  // =========================================================================
  if (patientId) {
    return (
      <div className="space-y-2.5 animate-in fade-in duration-200">
        <div className="px-3 py-2 bg-white rounded-2xl border border-slate-200 flex flex-wrap items-center gap-2">
          <div className="relative flex-1 min-w-[180px]">
            <Search
              className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
              size={14}
            />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filtrer par diagnostic, médecin, médicament, examen..."
              className="w-full pl-9 pr-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold outline-none focus:border-blue-500 focus:bg-white"
            />
          </div>
          <select
            value={filterMode}
            onChange={(e) => setFilterMode(e.target.value as EpisodeFilterMode)}
            className="px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-700 outline-none cursor-pointer"
          >
            <option value="ALL">Toutes les consultations ({filteredEpisodes.length})</option>
            <option value="WITH_HOSPI">Avec Hospitalisation</option>
            <option value="WITH_LAB">Avec Examens Labo</option>
            <option value="WITH_MEDS">Avec Ordonnance</option>
            <option value="WITH_SOINS">Avec Soins Infirmiers</option>
          </select>
        </div>

        <div className="space-y-2">
          {loading ? (
            <div className="p-10 text-center text-xs font-bold text-slate-400">
              Chargement des consultations...
            </div>
          ) : filteredEpisodes.length === 0 ? (
            <div className="p-10 text-center text-xs font-bold text-slate-400 bg-white rounded-2xl border border-slate-200">
              Aucune consultation enregistrée pour ce patient.
            </div>
          ) : (
            filteredEpisodes.map((ep) => (
              <ConsultationEpisodeCard key={ep.id} ep={ep} onSelect={setSelectedEpisode} />
            ))
          )}
        </div>

        {selectedEpisode && (
          <ConsultationDetailModal
            episode={selectedEpisode}
            establishment={establishment}
            onClose={() => setSelectedEpisode(null)}
            onOpenPatientFile={onOpenPatientFile}
          />
        )}
      </div>
    );
  }

  // =========================================================================
  // MODE 2: CONSULTATION > ARCHIVES (Global Consultation-Grouped Table)
  // =========================================================================
  return (
    <div className="space-y-2.5 animate-in fade-in duration-200">
      {/* Compact Single-Line Filter Toolbar */}
      <div className="px-3 py-2 bg-white rounded-2xl border border-slate-200 shadow-2xs flex flex-wrap items-center gap-2">
        <div className="relative flex-1 min-w-[200px]">
          <Search
            className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
            size={14}
          />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Rechercher patient, DME, diagnostic, médecin, médicament..."
            className="w-full pl-9 pr-7 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-800 outline-none focus:border-blue-500 focus:bg-white"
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
          value={filterMode}
          onChange={(e) => setFilterMode(e.target.value as EpisodeFilterMode)}
          className="px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-700 outline-none cursor-pointer"
        >
          <option value="ALL">Toutes les consultations</option>
          <option value="WITH_HOSPI">Avec Hospitalisation</option>
          <option value="WITH_LAB">Avec Examens Labo</option>
          <option value="WITH_MEDS">Avec Ordonnance</option>
          <option value="WITH_SOINS">Avec Soins Infirmiers</option>
        </select>

        <select
          value={dateRangePreset}
          onChange={(e) => setDateRangePreset(e.target.value as any)}
          className="px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-700 outline-none cursor-pointer"
        >
          <option value="ALL">Toutes périodes</option>
          <option value="TODAY">Aujourd&apos;hui</option>
          <option value="7D">7 jours</option>
          <option value="30D">30 jours</option>
        </select>

        <div className="inline-flex rounded-xl bg-slate-100 p-0.5 border border-slate-200">
          <button
            type="button"
            onClick={() => setArchiveGroupMode('CONSULTATION')}
            className={`px-2.5 py-1 rounded-lg text-[11px] font-black transition-all cursor-pointer ${
              archiveGroupMode === 'CONSULTATION'
                ? 'bg-slate-900 text-white shadow-2xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Par Consultation ({filteredEpisodes.length})
          </button>
          <button
            type="button"
            onClick={() => setArchiveGroupMode('PATIENT')}
            className={`px-2.5 py-1 rounded-lg text-[11px] font-black transition-all cursor-pointer ${
              archiveGroupMode === 'PATIENT'
                ? 'bg-slate-900 text-white shadow-2xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Par Patient ({groupedPatients.length})
          </button>
        </div>
      </div>

      {/* Main Consultation-Grouped Table */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden min-h-[72vh] flex flex-col">
        <div className="overflow-x-auto flex-1">
          {archiveGroupMode === 'CONSULTATION' ? (
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-[10px] font-black uppercase tracking-wider text-slate-500">
                  <th className="py-2.5 px-3.5">Date &amp; Heure</th>
                  <th className="py-2.5 px-3">Patient &amp; DME</th>
                  <th className="py-2.5 px-3">Médecin &amp; Service</th>
                  <th className="py-2.5 px-3">Motif &amp; Diagnostic Principal</th>
                  <th className="py-2.5 px-3">Éléments Associés</th>
                  <th className="py-2.5 px-3.5 text-right">Détail</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {loading ? (
                  <tr>
                    <td colSpan={6} className="py-16 text-center text-slate-400 font-bold">
                      Chargement des consultations archivées...
                    </td>
                  </tr>
                ) : filteredEpisodes.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-20 text-center text-slate-400 font-bold">
                      Aucune consultation trouvée pour ces critères.
                    </td>
                  </tr>
                ) : (
                  filteredEpisodes.map((ep) => (
                    <tr
                      key={ep.id}
                      onClick={() => setSelectedEpisode(ep)}
                      className="hover:bg-blue-50/40 transition-colors cursor-pointer"
                    >
                      <td className="py-2.5 px-3.5 whitespace-nowrap">
                        <div className="font-mono text-[11px] font-bold text-slate-800">
                          {ep.dateFormatted}
                          {ep.timeFormatted ? ` • ${ep.timeFormatted}` : ''}
                        </div>
                        <span className="inline-block mt-0.5 px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 text-[9.5px] font-black uppercase">
                          {ep.statusLabel}
                        </span>
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="font-extrabold text-slate-900">{ep.patientName}</div>
                        <div className="font-mono text-[10.5px] font-bold text-slate-500">
                          {ep.dmeNumber}
                        </div>
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="font-bold text-slate-800">{ep.doctor}</div>
                        <span className="inline-block text-[10px] font-bold text-blue-700 bg-blue-50 px-1.5 py-0.5 rounded">
                          {ep.service}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 max-w-xs">
                        <p
                          className="font-extrabold text-slate-900 truncate"
                          title={ep.diagnosis || ep.motif}
                        >
                          {ep.diagnosis || ep.motif || 'Consultation clinique'}
                        </p>
                        {ep.diagnosis && ep.motif && ep.motif !== ep.diagnosis && (
                          <p className="text-[10.5px] text-slate-500 truncate">{ep.motif}</p>
                        )}
                      </td>
                      <td className="py-2.5 px-3">
                        <EpisodeSummaryBadges ep={ep} />
                      </td>
                      <td className="py-2.5 px-3.5 text-right whitespace-nowrap">
                        <span className="inline-flex items-center gap-1 text-[11px] font-black text-blue-600">
                          <Eye size={13} /> Détail <ChevronRight size={13} />
                        </span>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          ) : (
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-[10px] font-black uppercase tracking-wider text-slate-500">
                  <th className="py-2.5 px-4">Patient</th>
                  <th className="py-2.5 px-3">DME / ID</th>
                  <th className="py-2.5 px-3 text-center">Consultations</th>
                  <th className="py-2.5 px-3">Dernière Consultation</th>
                  <th className="py-2.5 px-3">Diagnostic Principal / Aperçu</th>
                  <th className="py-2.5 px-4 text-right">Détail</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {loading ? (
                  <tr>
                    <td colSpan={6} className="py-16 text-center text-slate-400 font-bold">
                      Chargement de l&apos;historique...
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
                      <td className="py-2.5 px-4">
                        <div className="flex items-center gap-2.5">
                          <div className="w-8 h-8 rounded-lg bg-blue-100 text-blue-700 font-black text-xs flex items-center justify-center shrink-0">
                            {(g.patientName[0] || 'P').toUpperCase()}
                          </div>
                          <span className="font-extrabold text-slate-900">{g.patientName}</span>
                        </div>
                      </td>
                      <td className="py-2.5 px-3 font-mono text-[11px] font-bold text-slate-500">
                        {g.dmeNumber}
                      </td>
                      <td className="py-2.5 px-3 text-center">
                        <span className="inline-flex items-center justify-center px-2.5 py-0.5 rounded-full bg-blue-50 text-blue-700 border border-blue-200 font-black text-[11px]">
                          {g.episodes.length}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 font-mono text-[11px] font-bold text-slate-700 whitespace-nowrap">
                        {g.lastDateFormatted}
                        {g.lastTimeFormatted ? ` • ${g.lastTimeFormatted}` : ''}
                      </td>
                      <td className="py-2.5 px-3 max-w-xs">
                        <p
                          className="text-xs font-semibold text-slate-700 truncate"
                          title={g.primaryDiagnosisPreview}
                        >
                          {g.primaryDiagnosisPreview}
                        </p>
                      </td>
                      <td className="py-2.5 px-4 text-right">
                        <span className="inline-flex items-center gap-1 text-[11px] font-black text-blue-600">
                          <Eye size={13} /> Voir <ChevronRight size={13} />
                        </span>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {/* Patient Drawer (shows Consultation-Grouped Episodes, NEVER fragmented rows) */}
      {detailPatientGroup && (
        <div className="fixed inset-0 z-[95] bg-slate-950/60 backdrop-blur-xs flex justify-end animate-in fade-in duration-200">
          <div className="bg-white w-full max-w-2xl h-full shadow-2xl border-l border-slate-200 flex flex-col animate-in slide-in-from-right duration-200">
            <div className="p-4 border-b border-slate-200 bg-slate-50 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <h3 className="text-base font-black text-slate-900 truncate">
                    {detailPatientGroup.patientName}
                  </h3>
                  <span className="px-2 py-0.5 rounded-md bg-blue-100 text-blue-800 font-mono text-[10px] font-black">
                    {detailPatientGroup.dmeNumber}
                  </span>
                </div>
                <p className="text-[11px] font-semibold text-slate-500 mt-0.5">
                  Dernière consultation : {detailPatientGroup.lastDateFormatted}
                  {detailPatientGroup.lastTimeFormatted
                    ? ` à ${detailPatientGroup.lastTimeFormatted}`
                    : ''}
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
                    className="px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-[11px] font-black uppercase tracking-wider shadow-xs cursor-pointer flex items-center gap-1.5"
                  >
                    <FolderOpen size={13} />
                    <span>Ouvrir le Dossier</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setDetailPatientGroup(null)}
                  className="p-1.5 rounded-xl bg-white border border-slate-200 text-slate-500 hover:text-rose-600 cursor-pointer"
                >
                  <X size={16} />
                </button>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2.5 p-3.5 border-b border-slate-100 bg-white">
              <div className="p-2.5 rounded-xl bg-blue-50/70 border border-blue-100">
                <p className="text-[10px] font-black uppercase text-blue-600 flex items-center gap-1">
                  <Calendar size={11} /> Consultations
                </p>
                <p className="text-base font-black text-slate-900 mt-0.5">
                  {detailPatientGroup.episodes.length}
                </p>
              </div>
              <div className="p-2.5 rounded-xl bg-emerald-50/70 border border-emerald-100">
                <p className="text-[10px] font-black uppercase text-emerald-700 flex items-center gap-1">
                  <CreditCard size={11} /> Total Payé
                </p>
                <p className="text-base font-black text-emerald-900 font-mono mt-0.5">
                  {detailPatientGroup.totalSpent.toLocaleString('fr-FR')} F
                </p>
              </div>
              <div className="p-2.5 rounded-xl bg-indigo-50/70 border border-indigo-100">
                <p className="text-[10px] font-black uppercase text-indigo-700 flex items-center gap-1">
                  <Activity size={11} /> Fréquence
                </p>
                <p className="text-xs font-black text-indigo-900 mt-1">
                  {detailPatientGroup.frequencyLabel}
                </p>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-2.5 bg-slate-50/50">
              {detailPatientGroup.episodes.map((ep) => (
                <ConsultationEpisodeCard key={ep.id} ep={ep} onSelect={setSelectedEpisode} />
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Unified Consultation Episode Detail Modal */}
      {selectedEpisode && (
        <ConsultationDetailModal
          episode={selectedEpisode}
          establishment={establishment}
          onClose={() => setSelectedEpisode(null)}
          onOpenPatientFile={onOpenPatientFile}
        />
      )}
    </div>
  );
};

export default HistoryComponent;
