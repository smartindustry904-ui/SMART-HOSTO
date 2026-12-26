import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowLeft,
  Printer,
  Stethoscope,
  BedDouble,
  Beaker,
  Pill,
  Syringe,
  CreditCard,
  Activity,
  Calendar,
  User,
  CheckCircle2,
  Clock,
  ExternalLink,
  ChevronDown,
  ChevronUp,
  Handshake,
  FolderOpen,
  MessageSquare,
} from 'lucide-react';
import { EstablishmentConfig } from '../../types';
import { ConsultationEpisode } from '../../src/utils/consultationHistoryEngine';
import { useHospitalBranding, getPrintFontCss } from '../../src/utils/hospitalBranding';
import { PrintableHeader } from '../common/PrintableHeader';
import { printElementDirectly } from '../../src/utils/print';
import { WhatsAppDocumentModal } from '../common/WhatsAppDocumentModal';
import { buildConsultationReportPdfDoc } from '../../src/utils/consultationReportPdf';
import { navigateToInpatientPatientFile } from '../../src/utils/patientAtomicity';

interface ConsultationDetailModalProps {
  episode: ConsultationEpisode;
  establishment: EstablishmentConfig;
  onClose: () => void;
  onOpenPatientFile?: (patient: any) => void;
}

/**
 * Unified Consultation Episode Detail View shared identically by
 * Historique Patient and Consultation > Archives (online & offline).
 */
export const ConsultationDetailModal: React.FC<ConsultationDetailModalProps> = ({
  episode,
  establishment,
  onClose,
  onOpenPatientFile,
}) => {
  const branding = useHospitalBranding(establishment);
  const [expandedLabIds, setExpandedLabIds] = useState<Record<string, boolean>>({});
  const [printFormat, setPrintFormat] = useState<'A4' | 'BOOKLET_A5'>('A4');
  const [showWaReportModal, setShowWaReportModal] = useState(false);

  const handlePrintReport = (chosenFormat: 'A4' | 'BOOKLET_A5' = printFormat) => {
    printElementDirectly('consultation-episode-print-area', {
      format: chosenFormat,
      title: `Compte-Rendu Consultation (${chosenFormat === 'BOOKLET_A5' ? 'Petit Carnet A5' : 'A4'}) - ${episode.patientName} (${episode.dateFormatted})`,
    });
  };

  const handleOpenHospitalisation = () => {
    if (!episode.hospitalisation) return;
    onClose();
    navigateToInpatientPatientFile({
      patientId: episode.patientId,
      patientName: episode.patientName,
      visiteId: episode.hospitalisation.visiteId || episode.visiteId,
      bedId: episode.hospitalisation.bedId,
      hospitalisationId: episode.hospitalisation.id,
    });
  };

  const toggleLabExpand = (id: string) => {
    setExpandedLabIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const payBadgeClass =
    episode.paymentStatus === 'PAYE'
      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
      : episode.paymentStatus === 'EXONERE'
      ? 'bg-blue-50 text-blue-700 border-blue-200'
      : 'bg-amber-50 text-amber-700 border-amber-200';

  return createPortal(
    <>
    <div className="fixed inset-0 z-[130] bg-slate-950/65 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4 animate-in fade-in duration-150">
      <div className="bg-white w-full max-w-4xl max-h-[94vh] rounded-3xl shadow-2xl border border-slate-200 flex flex-col overflow-hidden">
        {/* Compact Sticky Top Action Bar (no-print) */}
        <div className="no-print px-4 py-3 bg-slate-900 text-white flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={onClose}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-black cursor-pointer transition-colors shrink-0"
            >
              <ArrowLeft size={14} />
              <span>Retour à l&apos;historique</span>
            </button>
            <div className="min-w-0 hidden sm:block">
              <p className="text-xs font-black truncate">
                {episode.patientName}{' '}
                <span className="font-mono text-slate-400 font-bold">#{episode.dmeNumber}</span>
              </p>
              <p className="text-[10px] text-slate-300 font-semibold">
                {episode.service} • {episode.dateFormatted}
                {episode.timeFormatted ? ` à ${episode.timeFormatted}` : ''}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {/* Dual Print Format Selector: A4 Dossier Patient vs Petit Carnet / Livret (A5 Compact) */}
            <div className="inline-flex items-center p-0.5 rounded-xl bg-white/10 border border-white/15 text-[11px] font-bold">
              <button
                type="button"
                onClick={() => setPrintFormat('A4')}
                className={`px-2.5 py-1 rounded-lg transition-colors cursor-pointer ${
                  printFormat === 'A4'
                    ? 'bg-white text-slate-900 shadow-xs font-black'
                    : 'text-slate-200 hover:text-white'
                }`}
                title="Format A4 standard — Dossier Patient"
              >
                Format A4
              </button>
              <button
                type="button"
                onClick={() => setPrintFormat('BOOKLET_A5')}
                className={`px-2.5 py-1 rounded-lg transition-colors cursor-pointer ${
                  printFormat === 'BOOKLET_A5'
                    ? 'bg-white text-slate-900 shadow-xs font-black'
                    : 'text-slate-200 hover:text-white'
                }`}
                title="Format Petit Carnet / Livret (A5 Compact)"
              >
                Petit Carnet (A5)
              </button>
            </div>

            {onOpenPatientFile && episode.patientObj && (
              <button
                type="button"
                onClick={() => {
                  const pt = episode.patientObj;
                  onClose();
                  onOpenPatientFile(pt);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-black cursor-pointer transition-colors"
              >
                <FolderOpen size={13} />
                <span>Dossier Patient</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setShowWaReportModal(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-black cursor-pointer transition-colors shadow-xs"
              title="Envoyer le compte-rendu de consultation par WhatsApp (PDF)"
            >
              <MessageSquare size={13} />
              <span>Envoyer WhatsApp</span>
            </button>
            <button
              type="button"
              onClick={() => handlePrintReport(printFormat)}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black cursor-pointer transition-colors shadow-xs"
            >
              <Printer size={13} />
              <span>Imprimer ({printFormat === 'BOOKLET_A5' ? 'Carnet A5' : 'A4'})</span>
            </button>
          </div>
        </div>

        {/* Scrollable Printable Episode Content */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 bg-slate-50/70">
          <div
            id="consultation-episode-print-area"
            className={`bg-white rounded-2xl border border-slate-200 text-slate-900 mx-auto transition-all ${
              printFormat === 'BOOKLET_A5'
                ? 'booklet-print-root max-w-[148mm] p-3.5 space-y-3 text-xs'
                : 'a4-print-root p-4 sm:p-6 space-y-5'
            }`}
            style={{ fontFamily: getPrintFontCss(branding.printFontFamily) }}
          >
            {/* Official Hospital Header (visible in print & cleanly compact on screen) */}
            <PrintableHeader
              branding={branding}
              variant="A4"
              compact
              documentBadge={episode.statusLabel.toUpperCase()}
              documentTitle="COMPTE-RENDU DE CONSULTATION"
              documentRef={episode.visiteId || episode.consultationId}
              documentDate={`${episode.dateFormatted}${episode.timeFormatted ? ` • ${episode.timeFormatted}` : ''}`}
            />

            {/* A. RÉSUMÉ CLINIQUE & DIAGNOSTIC */}
            <section className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-1.5 border-b border-slate-200">
                <h3 className="text-xs font-black uppercase tracking-wider text-slate-800 flex items-center gap-1.5">
                  <Stethoscope size={14} className="text-blue-600" />
                  A. Résumé Clinique &amp; Diagnostic
                </h3>
                <div className="flex flex-wrap items-center gap-2 text-[11px] font-bold text-slate-600">
                  <span className="inline-flex items-center gap-1">
                    <Calendar size={12} className="text-slate-400" />
                    {episode.dateFormatted}
                    {episode.timeFormatted ? ` à ${episode.timeFormatted}` : ''}
                  </span>
                  <span>•</span>
                  <span className="inline-flex items-center gap-1">
                    <User size={12} className="text-slate-400" />
                    {episode.doctor} ({episode.service})
                  </span>
                </div>
              </div>

              {/* Patient Strip + Vitals */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 bg-slate-50 p-3 rounded-xl border border-slate-200/80 text-xs">
                <div>
                  <p className="text-[10px] font-black uppercase text-slate-400">Patient</p>
                  <p className="font-black text-slate-900">
                    {episode.patientName}{' '}
                    <span className="font-mono text-blue-700 font-bold">#{episode.dmeNumber}</span>
                  </p>
                  <p className="text-[11px] text-slate-500 font-semibold">
                    {episode.age !== undefined && episode.age !== null && episode.age !== ''
                      ? (typeof episode.age === 'string' && /mois|an|jour/i.test(episode.age)
                          ? episode.age
                          : `${episode.age} ans`)
                      : 'Âge N/R'} •{' '}
                    {episode.gender === 'F' ? 'Féminin' : 'Masculin'}
                  </p>
                </div>

                {episode.vitals &&
                (episode.vitals.temp ||
                  episode.vitals.bp ||
                  episode.vitals.pulse ||
                  episode.vitals.spo2 ||
                  episode.vitals.weight) ? (
                  <div>
                    <p className="text-[10px] font-black uppercase text-slate-400 flex items-center gap-1">
                      <Activity size={11} className="text-emerald-600" /> Constantes Vitales
                    </p>
                    <div className="flex flex-wrap gap-1.5 mt-1 text-[11px] font-bold">
                      {episode.vitals.temp && (
                        <span className="px-2 py-0.5 rounded-md bg-white border border-slate-200">
                          T° {episode.vitals.temp}°C
                        </span>
                      )}
                      {episode.vitals.bp && (
                        <span className="px-2 py-0.5 rounded-md bg-white border border-slate-200">
                          TA {episode.vitals.bp}
                        </span>
                      )}
                      {episode.vitals.pulse && (
                        <span className="px-2 py-0.5 rounded-md bg-white border border-slate-200">
                          Pouls {episode.vitals.pulse} bpm
                        </span>
                      )}
                      {episode.vitals.spo2 && (
                        <span className="px-2 py-0.5 rounded-md bg-white border border-slate-200">
                          SpO2 {episode.vitals.spo2}%
                        </span>
                      )}
                      {episode.vitals.weight && (
                        <span className="px-2 py-0.5 rounded-md bg-white border border-slate-200">
                          Poids {episode.vitals.weight} kg
                        </span>
                      )}
                    </div>
                  </div>
                ) : (
                  <div>
                    <p className="text-[10px] font-black uppercase text-slate-400">Motif de visite</p>
                    <p className="font-bold text-slate-800 mt-0.5">{episode.motif}</p>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                <div className="p-3 rounded-xl border border-slate-200 bg-white space-y-2">
                  <div>
                    <p className="text-[10px] font-black uppercase text-emerald-700">Diagnostic Principal Retenu</p>
                    <p className="font-black text-slate-900 text-sm mt-0.5">
                      {episode.diagnosticPrincipal || episode.diagnosis || 'Diagnostic non précisé'}
                    </p>
                  </div>
                  {episode.diagnosticDifferentiel && (
                    <div className="pt-1.5 border-t border-slate-100">
                      <p className="text-[10px] font-black uppercase text-amber-700">Diagnostic Différentiel</p>
                      <p className="text-xs font-semibold text-slate-700 mt-0.5 whitespace-pre-line">
                        {episode.diagnosticDifferentiel}
                      </p>
                    </div>
                  )}
                  {episode.motif && episode.motif !== (episode.diagnosticPrincipal || episode.diagnosis) && (
                    <p className="text-[11px] text-slate-500 pt-1 border-t border-slate-100">
                      <span className="font-bold">Motif :</span> {episode.motif}
                    </p>
                  )}
                </div>
                <div className="p-3 rounded-xl border border-slate-200 bg-white">
                  <p className="text-[10px] font-black uppercase text-slate-400">Observations Cliniques</p>
                  <p className="text-xs text-slate-700 mt-0.5 whitespace-pre-line">
                    {episode.observation || 'Aucune observation complémentaire consignée.'}
                  </p>
                </div>
              </div>
            </section>

            {/* B. HOSPITALISATION ASSOCIÉE (SI PRÉSENTE) */}
            {episode.hospitalisation && (
              <section className="p-4 rounded-2xl bg-indigo-50/70 border-2 border-indigo-200 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-xs font-black uppercase tracking-wider text-indigo-900 flex items-center gap-1.5">
                    <BedDouble size={15} className="text-indigo-600" />
                    B. Hospitalisation Associée
                  </h3>
                  <div className="flex items-center gap-2">
                    <span
                      className={`px-2 py-0.5 rounded-md text-[10px] font-black uppercase border ${
                        episode.hospitalisation.isOngoing
                          ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                          : 'bg-slate-100 text-slate-700 border-slate-300'
                      }`}
                    >
                      {episode.hospitalisation.isOngoing ? 'En cours' : 'Clôturée'} •{' '}
                      {episode.hospitalisation.durationDays} jour
                      {episode.hospitalisation.durationDays > 1 ? 's' : ''}
                    </span>
                    <button
                      type="button"
                      onClick={handleOpenHospitalisation}
                      className="no-print inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-[11px] font-black cursor-pointer transition-colors"
                    >
                      <ExternalLink size={12} />
                      <span>Ouvrir le dossier d&apos;hospitalisation</span>
                    </button>
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
                  <div className="bg-white/90 p-2.5 rounded-xl border border-indigo-100">
                    <span className="text-[10px] font-black uppercase text-slate-400 block">Chambre &amp; Lit</span>
                    <span className="font-extrabold text-indigo-950">
                      {episode.hospitalisation.roomName} — {episode.hospitalisation.bedName}
                    </span>
                    {episode.hospitalisation.roomStandard && (
                      <span className="block text-[10.5px] text-indigo-700 font-semibold">
                        Standard : {episode.hospitalisation.roomStandard}
                      </span>
                    )}
                  </div>
                  <div className="bg-white/90 p-2.5 rounded-xl border border-indigo-100">
                    <span className="text-[10px] font-black uppercase text-slate-400 block">Date d&apos;admission</span>
                    <span className="font-bold text-slate-800">
                      {episode.hospitalisation.admissionDateFormatted}
                    </span>
                  </div>
                  <div className="bg-white/90 p-2.5 rounded-xl border border-indigo-100">
                    <span className="text-[10px] font-black uppercase text-slate-400 block">Date de sortie</span>
                    <span className="font-bold text-slate-800">
                      {episode.hospitalisation.dischargeDateFormatted || 'Hospitalisation en cours'}
                    </span>
                  </div>
                </div>
              </section>
            )}

            {/* C. EXAMENS DE LABORATOIRE */}
            <section className="space-y-2">
              <div className="flex items-center justify-between pb-1 border-b border-slate-200">
                <h3 className="text-xs font-black uppercase tracking-wider text-slate-800 flex items-center gap-1.5">
                  <Beaker size={14} className="text-purple-600" />
                  C. Examens de Laboratoire ({episode.labExams.length})
                </h3>
              </div>
              {episode.labExams.length === 0 ? (
                <p className="text-xs text-slate-400 italic">Aucun examen de laboratoire prescrit.</p>
              ) : (
                <div className="space-y-2">
                  {episode.labExams.map((exam) => {
                    const hasDetail =
                      exam.results.length > 0 || Boolean(exam.conclusion) || exam.status === 'TERMINE';
                    const isExp = expandedLabIds[exam.id] ?? hasDetail;
                    return (
                      <div key={exam.id} className="p-3 rounded-xl border border-slate-200 bg-slate-50/50 space-y-2">
                        <div
                          onClick={() => hasDetail && toggleLabExpand(exam.id)}
                          className={`flex flex-wrap items-center justify-between gap-2 ${
                            hasDetail ? 'cursor-pointer select-none' : ''
                          }`}
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="font-extrabold text-xs text-slate-900">{exam.name}</span>
                            <span
                              className={`px-2 py-0.5 rounded-md text-[10px] font-black uppercase border ${
                                exam.status === 'TERMINE'
                                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                  : 'bg-amber-50 text-amber-700 border-amber-200'
                              }`}
                            >
                              {exam.statusLabel}
                            </span>
                          </div>
                          <div className="flex items-center gap-2 text-[10.5px] text-slate-500 font-semibold">
                            {exam.technicianName && <span>Laborantin : {exam.technicianName}</span>}
                            {exam.validatedAt && <span>• Validé le {exam.validatedAt}</span>}
                            {hasDetail && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  toggleLabExpand(exam.id);
                                }}
                                className="no-print px-2 py-0.5 rounded-md bg-purple-50 hover:bg-purple-100 border border-purple-200 text-purple-700 font-black inline-flex items-center gap-1 cursor-pointer transition-colors"
                              >
                                {isExp ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
                                {isExp ? 'Voir moins' : 'Voir résultats détaillés'}
                              </button>
                            )}
                          </div>
                        </div>

                        {isExp && (
                          <div className="space-y-2">
                            {exam.results.length > 0 ? (
                              <div className="bg-white rounded-lg border border-slate-200 overflow-hidden">
                                <table className="w-full text-[11px]">
                                  <thead>
                                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-500 text-[10px] uppercase">
                                      <th className="py-1.5 px-2.5 text-left">Paramètre</th>
                                      <th className="py-1.5 px-2.5 text-right">Résultat</th>
                                      <th className="py-1.5 px-2.5 text-right">Valeurs de Référence</th>
                                      <th className="py-1.5 px-2.5 text-right">Interprétation</th>
                                    </tr>
                                  </thead>
                                  <tbody className="divide-y divide-slate-100">
                                    {exam.results.map((r, rIdx) => (
                                      <tr key={rIdx} className={r.isAbnormal ? 'bg-rose-50/60' : ''}>
                                        <td className="py-1.5 px-2.5 font-bold text-slate-800">{r.name}</td>
                                        <td
                                          className={`py-1.5 px-2.5 text-right font-mono font-black ${
                                            r.isAbnormal ? 'text-rose-700' : 'text-slate-900'
                                          }`}
                                        >
                                          {r.value} {r.unit || ''}
                                        </td>
                                        <td className="py-1.5 px-2.5 text-right text-slate-500 font-mono">
                                          {r.refRange || '—'}
                                        </td>
                                        <td className="py-1.5 px-2.5 text-right">
                                          {r.isAbnormal ? (
                                            <span className="px-1.5 py-0.5 rounded bg-rose-100 text-rose-700 text-[9.5px] font-black uppercase">
                                              Anormal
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
                            ) : !exam.conclusion ? (
                              <p className="text-[11px] text-slate-500 italic bg-white px-2.5 py-2 rounded-lg border border-slate-200">
                                Examen validé au laboratoire — aucun paramètre détaillé saisi pour cet acte.
                              </p>
                            ) : null}

                            {exam.conclusion && (
                              <div className="p-2.5 rounded-lg bg-purple-50/70 border border-purple-100 text-[11px] text-purple-950">
                                <span className="font-black uppercase text-[9.5px] text-purple-700 mr-1.5">
                                  Conclusion biologique :
                                </span>
                                <span className="font-semibold">{exam.conclusion}</span>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            {/* D. ORDONNANCE / MÉDICAMENTS PRESCRITS */}
            <section className="space-y-2">
              <div className="flex items-center justify-between pb-1 border-b border-slate-200">
                <h3 className="text-xs font-black uppercase tracking-wider text-slate-800 flex items-center gap-1.5">
                  <Pill size={14} className="text-emerald-600" />
                  D. Ordonnance &amp; Médicaments Prescrits ({episode.medications.length})
                </h3>
              </div>
              {episode.medications.length === 0 ? (
                <p className="text-xs text-slate-400 italic">Aucun médicament prescrit lors de cette consultation.</p>
              ) : (
                <div className="overflow-x-auto rounded-xl border border-slate-200">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-200 text-[10px] font-black uppercase text-slate-500">
                        <th className="py-2 px-3 text-left">Médicament</th>
                        <th className="py-2 px-3 text-left">Posologie / Durée</th>
                        <th className="py-2 px-3 text-center">Qté / Cond.</th>
                        <th className="py-2 px-3 text-right">Statut Pharmacie</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {episode.medications.map((med) => (
                        <tr key={med.id}>
                          <td className="py-2 px-3 font-extrabold text-slate-900">{med.name}</td>
                          <td className="py-2 px-3 text-slate-600">
                            {[med.posology, med.duration].filter(Boolean).join(' • ') || 'Selon prescription'}
                          </td>
                          <td className="py-2 px-3 text-center font-mono font-bold text-slate-700">
                            {med.quantity !== undefined ? `${med.quantity} ${med.packagingLabel || ''}`.trim() : '—'}
                          </td>
                          <td className="py-2 px-3 text-right">
                            <span
                              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-black uppercase border ${
                                med.isExternal || med.status === 'EXTERNE'
                                  ? 'bg-slate-100 text-slate-700 border-slate-300'
                                  : med.status === 'DELIVRE'
                                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                  : 'bg-amber-50 text-amber-700 border-amber-200'
                              }`}
                            >
                              {med.isExternal || med.status === 'EXTERNE' ? (
                                'Hors pharmacie'
                              ) : (
                                <>
                                  {med.status === 'DELIVRE' ? <CheckCircle2 size={10} /> : <Clock size={10} />}
                                  {med.statusLabel}
                                </>
                              )}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            {/* E. SOINS INFIRMIERS */}
            <section className="space-y-2">
              <div className="flex items-center justify-between pb-1 border-b border-slate-200">
                <h3 className="text-xs font-black uppercase tracking-wider text-slate-800 flex items-center gap-1.5">
                  <Syringe size={14} className="text-teal-600" />
                  E. Soins Infirmiers ({episode.nursingActs.length})
                </h3>
              </div>
              {episode.nursingActs.length === 0 ? (
                <p className="text-xs text-slate-400 italic">Aucun soin infirmier prescrit.</p>
              ) : (
                <div className="space-y-1.5">
                  {episode.nursingActs.map((act) => (
                    <div
                      key={act.id}
                      className="p-2.5 rounded-xl border border-slate-200 bg-slate-50/50 flex flex-wrap items-center justify-between gap-2 text-xs"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-extrabold text-slate-900">{act.name}</span>
                          {act.progressLabel && (
                            <span className="px-2 py-0.5 rounded-md bg-teal-50 text-teal-700 border border-teal-200 text-[10px] font-black">
                              {act.progressLabel}
                            </span>
                          )}
                        </div>
                        {act.executionObservation && (
                          <p className="text-[11px] text-teal-900 bg-teal-50/70 border border-teal-100 px-2 py-1 rounded-lg mt-1 font-medium">
                            <strong className="uppercase text-[9.5px] text-teal-700 mr-1">Observation infirmier :</strong>
                            {act.executionObservation}
                          </p>
                        )}
                        {act.instructions && act.instructions !== act.executionObservation && (
                          <p className="text-[10.5px] text-slate-500 mt-0.5">Consigne : {act.instructions}</p>
                        )}
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        {act.executedBy && (
                          <span className="text-[10.5px] font-semibold text-slate-500">
                            Par {act.executedBy}
                            {act.executedAt ? ` (${act.executedAt})` : ''}
                          </span>
                        )}
                        <span
                          className={`px-2 py-0.5 rounded-md text-[10px] font-black uppercase border ${
                            act.status === 'FAIT'
                              ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                              : 'bg-amber-50 text-amber-700 border-amber-200'
                          }`}
                        >
                          {act.statusLabel}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* F. STATUT FINANCIER & PIED DE PAGE */}
            <section className="pt-3 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 font-black uppercase text-[10px] text-slate-500">
                  <CreditCard size={13} className="text-slate-400" /> Statut Financier :
                </span>
                <span className={`px-2.5 py-0.5 rounded-lg border text-[11px] font-black ${payBadgeClass}`}>
                  {episode.paymentStatusLabel}
                </span>
                {episode.partnerName && (
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-lg bg-indigo-50 text-indigo-700 border border-indigo-200 text-[11px] font-black">
                    <Handshake size={12} /> {episode.partnerName}
                  </span>
                )}
              </div>
              <p className="text-[10px] text-slate-400 italic">{branding.invoiceFooter}</p>
            </section>
          </div>
        </div>
      </div>
    </div>
    {showWaReportModal && (
      <WhatsAppDocumentModal
        isOpen={showWaReportModal}
        onClose={() => setShowWaReportModal(false)}
        documentType="CONSULTATION_REPORT"
        patient={{
          id: episode.patientId,
          fullName: episode.patientName,
          phone: episode.patientObj?.phone || episode.patientObj?.telephone,
          dmeNumber: episode.dmeNumber,
        }}
        establishment={establishment}
        documentTitle={`Compte-Rendu Consultation — ${episode.patientName}`}
        pdfFileName={`CompteRendu_${(episode.patientName || 'Patient').replace(/[^a-zA-Z0-9_-]/g, '_')}.pdf`}
        extraContext={{
          dateStr: episode.dateFormatted,
          doctorName: episode.doctor,
          serviceName: episode.service,
          diagnostic: episode.diagnosticPrincipal || episode.diagnosis,
        }}
        generatePdfDoc={() =>
          buildConsultationReportPdfDoc({
            establishment,
            referenceId: episode.consultationId,
            dateStr: episode.dateFormatted,
            timeStr: episode.timeFormatted,
            statusLabel: episode.statusLabel,
            patientName: episode.patientName,
            patientId: episode.dmeNumber || episode.patientId,
            age: episode.age,
            gender: episode.gender,
            doctorName: episode.doctor,
            serviceName: episode.service,
            motif: episode.motif,
            observation: episode.observation,
            diagnosticPrincipal: episode.diagnosticPrincipal || episode.diagnosis,
            diagnosticDifferentiels: episode.diagnosticDifferentiel,
            vitals: episode.vitals,
            examens: episode.labExams.map((ex) => ({
              name: ex.name,
              statusLabel: ex.statusLabel,
              conclusion: ex.conclusion,
              results: ex.results?.map((r) => ({
                name: r.name,
                value: r.value,
                unit: r.unit,
                refRange: r.refRange,
              })),
            })),
            prescriptions: episode.medications.map((m) => ({
              name: m.name,
              posology: m.posology,
              duration: m.duration,
              quantity: m.quantity,
              packagingLabel: m.packagingLabel,
              isExternal: m.isExternal,
              statusLabel: m.statusLabel,
            })),
            soins: episode.nursingActs.map((s) => ({
              name: s.name,
              statusLabel: s.statusLabel,
              progressLabel: s.progressLabel,
              executionObservation: s.executionObservation,
            })),
          })
        }
      />
    )}
    </>,
    document.body
  );
};

export default ConsultationDetailModal;
