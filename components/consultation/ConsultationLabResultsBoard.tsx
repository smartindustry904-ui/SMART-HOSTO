import React, { useMemo, useState } from 'react';
import {
  Beaker,
  Printer,
  Download,
  CheckCircle2,
  Clock,
  AlertTriangle,
  Calendar,
  User,
  FileText,
  Stethoscope,
  Eye,
  X,
} from 'lucide-react';
import { EstablishmentConfig, Patient } from '../../types';
import {
  ConsultationEpisode,
  EpisodeLabExam,
  useConsultationEpisodes,
} from '../../src/utils/consultationHistoryEngine';
import { useHospitalBranding, getPrintFontCss } from '../../src/utils/hospitalBranding';
import { PrintableHeader } from '../common/PrintableHeader';
import { printElementDirectly } from '../../src/utils/print';

interface BulletinGroup {
  bulletinKey: string;
  bulletinRef: string;
  prescribedAt: string;
  prescribedMs: number;
  validatedAt?: string;
  validatedMs: number;
  sortMs: number;
  status: 'VALIDE' | 'PARTIEL' | 'EN_ATTENTE';
  statusLabel: 'Validé' | 'Partiel' | 'En attente';
  technicianName?: string;
  exams: EpisodeLabExam[];
}

interface ConsultationLabGroup {
  episode: ConsultationEpisode;
  bulletins: BulletinGroup[];
  sortMs: number;
}

interface ConsultationLabResultsBoardProps {
  patient: Patient;
  activeTenantId: string;
  establishment: EstablishmentConfig;
  onNewRequestClick?: () => void;
}

function exportLabBulletinsToCsv(
  filename: string,
  patientName: string,
  dme: string,
  bulletins: BulletinGroup[]
) {
  const rows: string[][] = [
    [
      'Patient',
      'DME',
      'Bulletin Ref',
      'Date Prescription',
      'Date Validation',
      'Examen',
      'Statut',
      'Paramètre',
      'Résultat',
      'Unité',
      'Normes',
      'Anormal',
      'Conclusion',
      'Laborantin',
    ],
  ];

  bulletins.forEach((b) => {
    b.exams.forEach((ex) => {
      if (ex.results.length === 0) {
        rows.push([
          patientName,
          dme,
          b.bulletinRef,
          b.prescribedAt || '',
          ex.validatedAt || b.validatedAt || '',
          ex.name,
          ex.statusLabel,
          '—',
          '—',
          '',
          '',
          '',
          ex.conclusion || '',
          ex.technicianName || b.technicianName || '',
        ]);
      } else {
        ex.results.forEach((r) => {
          rows.push([
            patientName,
            dme,
            b.bulletinRef,
            b.prescribedAt || '',
            ex.validatedAt || b.validatedAt || '',
            ex.name,
            ex.statusLabel,
            r.name,
            r.value,
            r.unit || '',
            r.refRange || '',
            r.isAbnormal ? 'OUI' : 'NON',
            ex.conclusion || '',
            ex.technicianName || b.technicianName || '',
          ]);
        });
      }
    });
  });

  const csv = rows
    .map((r) => r.map((cell) => `"${String(cell || '').replace(/"/g, '""')}"`).join(';'))
    .join('\n');
  const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

/**
 * Consultation-Grouped, Multi-Bulletin Lab Results Board sorted by most recently completed
 * (`date_validation DESC`, falling back to `date_prescription DESC`), with branded PDF/Print & CSV export.
 */
export const ConsultationLabResultsBoard: React.FC<ConsultationLabResultsBoardProps> = ({
  patient,
  activeTenantId,
  establishment,
  onNewRequestClick,
}) => {
  const branding = useHospitalBranding(establishment);
  const { episodes, loading } = useConsultationEpisodes(activeTenantId, patient.id);
  const [printTarget, setPrintTarget] = useState<{
    title: string;
    episode: ConsultationEpisode;
    bulletins: BulletinGroup[];
  } | null>(null);
  const [selectedExamModal, setSelectedExamModal] = useState<{
    exam: EpisodeLabExam;
    bulletin: BulletinGroup;
    episode: ConsultationEpisode;
  } | null>(null);

  const patientFullName =
    `${patient.lastName || ''} ${patient.firstName || ''}`.trim() || 'Patient';
  const dmeRef = (patient as any).dmeNumber || (patient as any).dmeId || patient.id;

  // Group lab exams by parent consultation -> sub-grouped into distinct Bulletins d'examens
  const consultationLabGroups: ConsultationLabGroup[] = useMemo(() => {
    const groups: ConsultationLabGroup[] = [];

    episodes.forEach((ep) => {
      if (!ep.labExams || ep.labExams.length === 0) return;

      const byBulletin = new Map<string, EpisodeLabExam[]>();
      ep.labExams.forEach((ex) => {
        const bKey = ex.requestId || ex.bulletinRef || `${ep.id}-B1`;
        const list = byBulletin.get(bKey) || [];
        list.push(ex);
        byBulletin.set(bKey, list);
      });

      const bulletins: BulletinGroup[] = Array.from(byBulletin.entries())
        .map(([bKey, exams], idx) => {
          const doneCount = exams.filter((e) => e.status === 'TERMINE').length;
          const status: BulletinGroup['status'] =
            doneCount === exams.length ? 'VALIDE' : doneCount > 0 ? 'PARTIEL' : 'EN_ATTENTE';
          const statusLabel: BulletinGroup['statusLabel'] =
            status === 'VALIDE' ? 'Validé' : status === 'PARTIEL' ? 'Partiel' : 'En attente';

          const maxValMs = Math.max(0, ...exams.map((e) => e.validatedMs || 0));
          const maxPrescMs = Math.max(ep.timestamp || 0, ...exams.map((e) => e.prescribedMs || 0));
          const latestValExam = exams.find((e) => (e.validatedMs || 0) === maxValMs && maxValMs > 0);
          const firstPresc = exams.find((e) => e.prescribedAt)?.prescribedAt || `${ep.dateFormatted}${ep.timeFormatted ? ` à ${ep.timeFormatted}` : ''}`;

          return {
            bulletinKey: bKey,
            bulletinRef: exams[0]?.bulletinRef || `BUL-${idx + 1}`,
            prescribedAt: firstPresc,
            prescribedMs: maxPrescMs,
            validatedAt: latestValExam?.validatedAt,
            validatedMs: maxValMs,
            sortMs: maxValMs > 0 ? maxValMs : maxPrescMs,
            status,
            statusLabel,
            technicianName: exams.find((e) => e.technicianName)?.technicianName,
            exams: [...exams].sort((a, b) => (b.validatedMs || b.prescribedMs || 0) - (a.validatedMs || a.prescribedMs || 0)),
          };
        })
        .sort((a, b) => b.sortMs - a.sortMs);

      const groupSortMs = Math.max(ep.timestamp || 0, ...bulletins.map((b) => b.sortMs));
      groups.push({ episode: ep, bulletins, sortMs: groupSortMs });
    });

    return groups.sort((a, b) => b.sortMs - a.sortMs);
  }, [episodes]);

  const triggerBrandedPrint = (
    title: string,
    episode: ConsultationEpisode,
    bulletins: BulletinGroup[]
  ) => {
    setPrintTarget({ title, episode, bulletins });
    window.setTimeout(() => {
      printElementDirectly('lab-bulletin-branded-print', {
        format: 'A4',
        title,
        onAfterPrint: () => setPrintTarget(null),
      });
    }, 120);
  };

  const statusBadgeCls = (status: BulletinGroup['status']) =>
    status === 'VALIDE'
      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
      : status === 'PARTIEL'
      ? 'bg-blue-50 text-blue-700 border-blue-200'
      : 'bg-amber-50 text-amber-700 border-amber-200';

  return (
    <div className="space-y-4 animate-in fade-in duration-200">
      {/* Compact Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 bg-white px-4 py-2.5 rounded-2xl border border-slate-200 shadow-2xs">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-xl bg-purple-100 text-purple-700 flex items-center justify-center shrink-0">
            <Beaker size={16} />
          </div>
          <div>
            <h3 className="text-sm font-black text-slate-900">
              Résultats d&apos;Examens par Consultation ({consultationLabGroups.length})
            </h3>
            <p className="text-[11px] text-slate-500 font-medium">
              Triés par date de validation la plus récente • Bulletins multiples &amp; export PDF/CSV
            </p>
          </div>
        </div>
        {onNewRequestClick && (
          <button
            type="button"
            onClick={onNewRequestClick}
            className="px-3.5 py-2 rounded-xl bg-purple-600 hover:bg-purple-700 text-white text-xs font-black uppercase tracking-wider cursor-pointer transition-colors shadow-xs"
          >
            + Prescrire des Examens
          </button>
        )}
      </div>

      {/* Grouped Consultation Lab Results */}
      {loading ? (
        <div className="p-10 text-center text-xs font-bold text-slate-400 bg-white rounded-2xl border border-slate-200">
          Chargement des bulletins d&apos;examens...
        </div>
      ) : consultationLabGroups.length === 0 ? (
        <div className="p-12 text-center bg-white rounded-2xl border border-slate-200 space-y-2">
          <Beaker size={32} className="mx-auto text-slate-300" />
          <p className="text-sm font-bold text-slate-600">
            Aucun examen de laboratoire enregistré pour ce patient.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {consultationLabGroups.map(({ episode, bulletins }) => (
            <div
              key={episode.id}
              className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden"
            >
              {/* Parent Consultation Header */}
              <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2 min-w-0">
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-blue-100 text-blue-800 text-[10px] font-black uppercase">
                    <Stethoscope size={11} /> {episode.service}
                  </span>
                  <span className="text-xs font-black text-slate-900 truncate">
                    {episode.diagnosis || episode.motif}
                  </span>
                  <span className="text-[11px] font-mono font-bold text-slate-500">
                    • {episode.dateFormatted}
                    {episode.timeFormatted ? ` à ${episode.timeFormatted}` : ''}
                  </span>
                  <span className="text-[11px] text-slate-500 font-semibold">
                    • Prescripteur : {episode.doctor}
                  </span>
                </div>

                {/* Global Consultation Lab Export Buttons */}
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() =>
                      exportLabBulletinsToCsv(
                        `Labo_${dmeRef}_${episode.dateFormatted.replace(/\//g, '-')}.csv`,
                        patientFullName,
                        dmeRef,
                        bulletins
                      )
                    }
                    className="px-2.5 py-1 rounded-lg bg-white hover:bg-slate-100 text-slate-700 border border-slate-200 text-[10.5px] font-black inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Download size={11} /> CSV Global
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      triggerBrandedPrint(
                        `Bilan Complet Labo — ${patientFullName} (${episode.dateFormatted})`,
                        episode,
                        bulletins
                      )
                    }
                    className="px-2.5 py-1 rounded-lg bg-slate-900 hover:bg-blue-700 text-white text-[10.5px] font-black inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Printer size={11} /> Exporter Tout (PDF)
                  </button>
                </div>
              </div>

              {/* Distinct Multi-Bulletin Sub-Cards */}
              <div className="p-3.5 space-y-3 bg-slate-50/40">
                {bulletins.map((b, bIdx) => (
                  <div
                    key={b.bulletinKey}
                    className="bg-white rounded-xl border border-slate-200 p-3.5 space-y-3 shadow-2xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-100">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="inline-flex items-center gap-1 text-xs font-black text-slate-900">
                          <FileText size={13} className="text-purple-600" />
                          Bulletin #{bIdx + 1} — <span className="font-mono text-purple-700">{b.bulletinRef}</span>
                        </span>
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[10px] font-black uppercase ${statusBadgeCls(
                            b.status
                          )}`}
                        >
                          {b.status === 'VALIDE' ? <CheckCircle2 size={10} /> : <Clock size={10} />}
                          {b.statusLabel}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 text-[10.5px] text-slate-500 font-semibold">
                        <span className="inline-flex items-center gap-1">
                          <Calendar size={11} /> Prescrit : {b.prescribedAt}
                        </span>
                        {b.validatedAt && (
                          <span className="text-emerald-700 font-bold">
                            • Validé : {b.validatedAt}
                          </span>
                        )}
                        {b.technicianName && (
                          <span className="inline-flex items-center gap-1">
                            • <User size={11} /> {b.technicianName}
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            exportLabBulletinsToCsv(
                              `Bulletin_${b.bulletinRef}.csv`,
                              patientFullName,
                              dmeRef,
                              [b]
                            )
                          }
                          className="px-2 py-0.5 rounded-md bg-slate-100 hover:bg-slate-200 text-slate-700 font-black inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Download size={10} /> CSV
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            triggerBrandedPrint(
                              `Bulletin Labo ${b.bulletinRef} — ${patientFullName}`,
                              episode,
                              [b]
                            )
                          }
                          className="px-2 py-0.5 rounded-md bg-purple-600 hover:bg-purple-700 text-white font-black inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Printer size={10} /> PDF / Imprimer
                        </button>
                      </div>
                    </div>

                    {/* Exams & Typed Parameter Results inside this Bulletin */}
                    <div className="space-y-2.5">
                      {b.exams.map((ex) => (
                        <div key={ex.id} className="space-y-1.5">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-xs font-extrabold text-slate-900">{ex.name}</span>
                            <div className="flex items-center gap-1.5">
                              {ex.status === 'TERMINE' && (
                                <button
                                  type="button"
                                  onClick={() => setSelectedExamModal({ exam: ex, bulletin: b, episode: grp.episode })}
                                  className="px-2 py-0.5 rounded-md bg-purple-50 hover:bg-purple-100 border border-purple-200 text-purple-700 text-[10px] font-black inline-flex items-center gap-1 cursor-pointer transition-colors"
                                >
                                  <Eye size={11} /> Voir conclusion
                                </button>
                              )}
                              <span
                                className={`px-2 py-0.5 rounded text-[9.5px] font-black uppercase border ${
                                  ex.status === 'TERMINE'
                                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                    : 'bg-amber-50 text-amber-700 border-amber-200'
                                }`}
                              >
                                {ex.statusLabel}
                              </span>
                            </div>
                          </div>

                          {ex.results.length > 0 ? (
                            <div className="rounded-lg border border-slate-200 overflow-hidden">
                              <table className="w-full text-[11px]">
                                <thead>
                                  <tr className="bg-slate-50 border-b border-slate-200 text-[10px] uppercase text-slate-500">
                                    <th className="py-1.5 px-2.5 text-left">Paramètre</th>
                                    <th className="py-1.5 px-2.5 text-right">Résultat</th>
                                    <th className="py-1.5 px-2.5 text-right">Normes de Référence</th>
                                    <th className="py-1.5 px-2.5 text-right">Statut</th>
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-100">
                                  {ex.results.map((r, rIdx) => (
                                    <tr key={rIdx} className={r.isAbnormal ? 'bg-rose-50/70' : ''}>
                                      <td className="py-1.5 px-2.5 font-bold text-slate-800">{r.name}</td>
                                      <td
                                        className={`py-1.5 px-2.5 text-right font-mono font-black ${
                                          r.isAbnormal ? 'text-rose-700' : 'text-slate-900'
                                        }`}
                                      >
                                        {r.value} {r.unit || ''}
                                      </td>
                                      <td className="py-1.5 px-2.5 text-right font-mono text-slate-500">
                                        {r.refRange || '—'}
                                      </td>
                                      <td className="py-1.5 px-2.5 text-right">
                                        {r.isAbnormal ? (
                                          <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-rose-100 text-rose-700 text-[9.5px] font-black uppercase">
                                            <AlertTriangle size={9} /> Anormal
                                          </span>
                                        ) : (
                                          <span className="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 text-[9.5px] font-bold">
                                            Normal
                                          </span>
                                        )}
                                      </td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          ) : ex.status === 'TERMINE' ? (
                            <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-slate-50 border border-slate-200 text-[11px] text-slate-600">
                              <span>Examen validé au laboratoire.</span>
                              <button
                                type="button"
                                onClick={() => setSelectedExamModal({ exam: ex, bulletin: b, episode: grp.episode })}
                                className="text-purple-700 hover:text-purple-900 font-black inline-flex items-center gap-1 cursor-pointer underline underline-offset-2"
                              >
                                <Eye size={11} /> Voir conclusion &amp; détails
                              </button>
                            </div>
                          ) : (
                            <p className="text-[11px] text-slate-400 italic">
                              En attente de prélèvement / saisie des résultats au Laboratoire.
                            </p>
                          )}

                          {ex.conclusion && (
                            <div className="p-2 rounded-lg bg-purple-50/70 border border-purple-100 text-[11px] text-purple-950">
                              <strong className="uppercase text-[9.5px] text-purple-700 mr-1.5">
                                Conclusion biologique :
                              </strong>
                              <span>{ex.conclusion}</span>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Hidden Branded A4 Print Container (Hospital Logo + Custom Colors/Fonts + Structured Result Tables) */}
      {printTarget && (
        <div className="hidden">
          <div
            id="lab-bulletin-branded-print"
            className="bg-white p-6 text-slate-900 space-y-5"
            style={{ fontFamily: getPrintFontCss(branding.printFontFamily) }}
          >
            <PrintableHeader
              branding={branding}
              variant="A4"
              documentBadge="LABORATOIRE D'ANALYSES MÉDICALES"
              documentTitle="RAPPORT D'EXAMENS BIOLOGIQUES"
              documentRef={
                printTarget.bulletins.length === 1
                  ? printTarget.bulletins[0].bulletinRef
                  : printTarget.episode.visiteId || printTarget.episode.consultationId
              }
              documentDate={`${printTarget.episode.dateFormatted}${
                printTarget.episode.timeFormatted ? ` • ${printTarget.episode.timeFormatted}` : ''
              }`}
            />

            <div className="grid grid-cols-2 gap-4 bg-slate-50 p-3.5 rounded-xl border border-slate-200 text-xs">
              <div>
                <p className="text-[10px] font-black uppercase text-slate-400">Patient</p>
                <p className="font-black text-slate-900 text-sm">{patientFullName}</p>
                <p className="font-mono text-[11px] text-slate-600">DME : {dmeRef}</p>
              </div>
              <div>
                <p className="text-[10px] font-black uppercase text-slate-400">Prescripteur &amp; Consultation</p>
                <p className="font-bold text-slate-900">{printTarget.episode.doctor}</p>
                <p className="text-[11px] text-slate-600">
                  {printTarget.episode.service} • {printTarget.episode.diagnosis || printTarget.episode.motif}
                </p>
              </div>
            </div>

            {printTarget.bulletins.map((b) => (
              <div key={b.bulletinKey} className="space-y-2 border border-slate-200 rounded-xl p-3.5">
                <div className="flex justify-between items-center border-b border-slate-200 pb-1.5 text-xs">
                  <span className="font-black">Bulletin N° {b.bulletinRef}</span>
                  <span className="text-slate-600">
                    Prescrit : {b.prescribedAt}
                    {b.validatedAt ? ` • Validé : ${b.validatedAt}` : ''}
                    {b.technicianName ? ` • Laborantin : ${b.technicianName}` : ''}
                  </span>
                </div>
                {b.exams.map((ex) => (
                  <div key={ex.id} className="space-y-1 pt-1">
                    <p className="font-extrabold text-xs">{ex.name}</p>
                    {ex.results.length > 0 && (
                      <table className="w-full text-[11px] border-collapse border border-slate-200">
                        <thead>
                          <tr className="bg-slate-100">
                            <th className="p-1.5 text-left border border-slate-200">Paramètre</th>
                            <th className="p-1.5 text-right border border-slate-200">Résultat</th>
                            <th className="p-1.5 text-right border border-slate-200">Unité</th>
                            <th className="p-1.5 text-right border border-slate-200">Valeurs de Référence</th>
                            <th className="p-1.5 text-right border border-slate-200">Statut</th>
                          </tr>
                        </thead>
                        <tbody>
                          {ex.results.map((r, i) => (
                            <tr key={i}>
                              <td className="p-1.5 border border-slate-200 font-bold">{r.name}</td>
                              <td className="p-1.5 border border-slate-200 text-right font-mono font-black">
                                {r.value}
                              </td>
                              <td className="p-1.5 border border-slate-200 text-right">{r.unit || ''}</td>
                              <td className="p-1.5 border border-slate-200 text-right font-mono">
                                {r.refRange || '—'}
                              </td>
                              <td className="p-1.5 border border-slate-200 text-right font-bold">
                                {r.isAbnormal ? 'ANORMAL' : 'Normal'}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    )}
                    {ex.conclusion && (
                      <p className="text-[11px] italic pt-0.5">
                        <strong>Conclusion :</strong> {ex.conclusion}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            ))}

            <div className="pt-3 border-t border-slate-200 text-center text-[10px] text-slate-500">
              {branding.invoiceFooter}
            </div>
          </div>
        </div>
      )}
      {/* Active Modal: Voir conclusion & Résultats détaillés d'un examen */}
      {selectedExamModal && (
        <div
          className="fixed inset-0 z-[130] bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setSelectedExamModal(null)}
        >
          <div
            className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-2xl max-h-[88vh] flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3 px-4 py-3 bg-slate-900 text-white shrink-0">
              <div className="min-w-0">
                <p className="text-xs font-black truncate flex items-center gap-1.5">
                  <Beaker size={14} className="text-purple-300 shrink-0" />
                  {selectedExamModal.exam.name}
                </p>
                <p className="text-[10.5px] text-slate-300 truncate">
                  Bulletin N° {selectedExamModal.bulletin.bulletinRef} • {patientFullName} (#{dmeRef})
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    const target = selectedExamModal;
                    setSelectedExamModal(null);
                    handlePrintBulletins(
                      `Bulletin_${target.bulletin.bulletinRef}`,
                      target.episode,
                      [target.bulletin]
                    );
                  }}
                  className="px-2.5 py-1.5 rounded-lg bg-purple-600 hover:bg-purple-500 text-white text-[11px] font-black inline-flex items-center gap-1 cursor-pointer"
                >
                  <Printer size={12} /> PDF / Imprimer
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedExamModal(null)}
                  className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white cursor-pointer"
                  aria-label="Fermer"
                >
                  <X size={15} />
                </button>
              </div>
            </div>

            <div className="p-4 overflow-y-auto space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-[11px] bg-slate-50 p-3 rounded-xl border border-slate-200">
                <div>
                  <span className="text-[9.5px] font-black uppercase text-slate-400 block">Prescrit le</span>
                  <span className="font-bold text-slate-800">
                    {selectedExamModal.exam.prescribedAt || selectedExamModal.bulletin.prescribedAt}
                  </span>
                </div>
                <div>
                  <span className="text-[9.5px] font-black uppercase text-slate-400 block">Validé le</span>
                  <span className="font-bold text-emerald-700">
                    {selectedExamModal.exam.validatedAt || selectedExamModal.bulletin.validatedAt || 'Validé'}
                  </span>
                </div>
                <div>
                  <span className="text-[9.5px] font-black uppercase text-slate-400 block">Laborantin / Biologiste</span>
                  <span className="font-bold text-slate-800">
                    {selectedExamModal.exam.technicianName || selectedExamModal.bulletin.technicianName || 'Laboratoire'}
                  </span>
                </div>
              </div>

              {selectedExamModal.exam.results.length > 0 ? (
                <div className="rounded-xl border border-slate-200 overflow-hidden">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-200 text-[10px] uppercase text-slate-500">
                        <th className="py-2 px-3 text-left">Paramètre</th>
                        <th className="py-2 px-3 text-right">Résultat</th>
                        <th className="py-2 px-3 text-right">Normes de Référence</th>
                        <th className="py-2 px-3 text-right">Interprétation</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {selectedExamModal.exam.results.map((r, idx) => (
                        <tr key={idx} className={r.isAbnormal ? 'bg-rose-50/70' : ''}>
                          <td className="py-2 px-3 font-bold text-slate-800">{r.name}</td>
                          <td
                            className={`py-2 px-3 text-right font-mono font-black ${
                              r.isAbnormal ? 'text-rose-700' : 'text-slate-900'
                            }`}
                          >
                            {r.value} {r.unit || ''}
                          </td>
                          <td className="py-2 px-3 text-right font-mono text-slate-500">
                            {r.refRange || '—'}
                          </td>
                          <td className="py-2 px-3 text-right">
                            {r.isAbnormal ? (
                              <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-rose-100 text-rose-700 text-[10px] font-black uppercase">
                                <AlertTriangle size={10} /> Anormal
                              </span>
                            ) : (
                              <span className="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 text-[10px] font-bold">
                                Normal
                              </span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-500 italic">
                  Aucun paramètre tabulaire saisi pour cet examen. Consultez la conclusion biologique ci-dessous.
                </div>
              )}

              <div className="p-3.5 rounded-xl bg-purple-50 border border-purple-200 space-y-1">
                <p className="text-[10px] font-black uppercase tracking-wider text-purple-700">
                  Conclusion biologique &amp; Interprétation
                </p>
                <p className="text-xs font-semibold text-purple-950 whitespace-pre-line">
                  {selectedExamModal.exam.conclusion ||
                    'Examen validé sans commentaire additionnel du biologiste.'}
                </p>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default ConsultationLabResultsBoard;
