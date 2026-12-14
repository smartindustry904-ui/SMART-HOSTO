import React, { useState } from 'react';
import {
  Zap,
  Stethoscope,
  FileText,
  TestTube,
  Pill,
  CheckCircle2,
  Save,
  ArrowUpRight,
  Sparkles,
  Loader2,
  ChevronDown,
  ChevronUp,
  ClipboardCheck,
} from 'lucide-react';
import { User } from '../../types';
import VoiceDictationButton from '../VoiceDictationButton';
import {
  SmartAutocompleteInput,
  SmartAutocompleteTextarea,
} from '../common/SmartAutocompleteField';
import ExamensTab from '../../pages/consultation/ExamensTab';
import OrdonnanceTab from '../../pages/consultation/OrdonnanceTab';
import { getActiveTenantId } from '../../src/utils/tenant';

export interface ClinicalSharedDraft {
  motif: string;
  observation: string;
  diagnosticPrincipal: string;
  diagnosticDifferentiel: string;
}

interface SimplifiedConsultationWorkspaceProps {
  patient: any;
  user: User;
  draft: ClinicalSharedDraft;
  onChangeDraft: (updater: (prev: ClinicalSharedDraft) => ClinicalSharedDraft) => void;
  onSaveEnCours: () => Promise<void> | void;
  onOpenClosureModal: () => void;
  isSaving?: boolean;
  isClosing?: boolean;
}

/**
 * Consultation Simplifiée (Libre) — Single-page streamlined clinical workspace:
 * 1. Motif de consultation (autocomplete + voice dictation)
 * 2. Observations cliniques (expansive textarea + live direct-to-textbox dictation + autocomplete)
 * 3. Examens de Laboratoire & Prescriptions Médicaments (reuses ExamensTab & OrdonnanceTab with Protocoles & Externe support)
 * 4. Diagnostic Différentiel & Diagnostic Principal (with 1-click promote + autocomplete + dictation)
 */
export const SimplifiedConsultationWorkspace: React.FC<SimplifiedConsultationWorkspaceProps> = ({
  patient,
  user,
  draft,
  onChangeDraft,
  onSaveEnCours,
  onOpenClosureModal,
  isSaving = false,
  isClosing = false,
}) => {
  const hospitalId = getActiveTenantId();
  const [activePrescriptionPane, setActivePrescriptionPane] = useState<'BOTH' | 'EXAMS' | 'MEDS'>('BOTH');
  const [showPrescriptionsSection, setShowPrescriptionsSection] = useState(true);

  const handlePromoteDifferential = () => {
    const diff = (draft.diagnosticDifferentiel || '').trim();
    if (!diff) return;
    // If multiple lines or comma-separated hypotheses, promote the full text cleanly (or first line if multiline and user wants to refine)
    onChangeDraft((prev) => ({
      ...prev,
      diagnosticPrincipal: diff,
    }));
  };

  return (
    <div className="space-y-4 pb-24 animate-in fade-in duration-150">
      {/* Subtle Mode Banner */}
      <div className="bg-gradient-to-r from-blue-600/10 via-indigo-600/5 to-emerald-600/10 dark:from-blue-500/15 dark:via-indigo-500/10 dark:to-emerald-500/15 border border-blue-200/80 dark:border-blue-500/30 rounded-2xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs font-bold text-slate-700 dark:text-slate-200">
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-blue-600 text-white text-[10px] font-black uppercase tracking-wider">
            <Zap size={11} /> Mode Simplifié
          </span>
          <span>
            Saisie libre sur écran unique — utilisez <kbd className="px-1.5 py-0.5 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded text-[10px] font-mono">Tab</kbd> pour l&apos;autocomplétion ou le micro pour dicter.
          </span>
        </div>
        <span className="text-[10px] font-bold text-slate-500 dark:text-slate-400">
          Vos saisies sont préservées si vous basculez en Mode Structuré.
        </span>
      </div>

      {/* SECTION 1: MOTIF DE CONSULTATION */}
      <section className="bg-white dark:bg-slate-900/90 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-4 sm:p-5 shadow-xs space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label className="flex items-center gap-2 text-xs font-black uppercase tracking-wider text-slate-800 dark:text-slate-100">
            <span className="w-6 h-6 rounded-lg bg-blue-50 dark:bg-blue-500/15 text-blue-600 dark:text-blue-400 flex items-center justify-center">
              <Stethoscope size={14} />
            </span>
            1. Motif de consultation
          </label>
          <VoiceDictationButton
            currentValue={draft.motif}
            fieldLabel="Motif de consultation"
            onTranscript={(text) =>
              onChangeDraft((prev) => ({ ...prev, motif: text }))
            }
          />
        </div>
        <SmartAutocompleteInput
          value={draft.motif}
          onValueChange={(val) => onChangeDraft((prev) => ({ ...prev, motif: val }))}
          domain="motif"
          hospitalId={hospitalId}
          placeholder="Ex: Fièvre persistante depuis 48h, céphalées frontales, toux sèche..."
          className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/60 dark:bg-slate-950/60 text-sm font-semibold text-slate-900 dark:text-white focus:bg-white dark:focus:bg-slate-950 focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500 outline-none transition-all"
        />
      </section>

      {/* SECTION 2: OBSERVATIONS CLINIQUES */}
      <section className="bg-white dark:bg-slate-900/90 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-4 sm:p-5 shadow-xs space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label className="flex items-center gap-2 text-xs font-black uppercase tracking-wider text-slate-800 dark:text-slate-100">
            <span className="w-6 h-6 rounded-lg bg-indigo-50 dark:bg-indigo-500/15 text-indigo-600 dark:text-indigo-400 flex items-center justify-center">
              <FileText size={14} />
            </span>
            2. Observations cliniques (Anamnèse &amp; Examen)
          </label>
          <VoiceDictationButton
            currentValue={draft.observation}
            fieldLabel="Observations cliniques"
            onTranscript={(text) =>
              onChangeDraft((prev) => ({ ...prev, observation: text }))
            }
          />
        </div>
        <SmartAutocompleteTextarea
          value={draft.observation}
          onValueChange={(val) =>
            onChangeDraft((prev) => ({ ...prev, observation: val }))
          }
          domain="observation"
          hospitalId={hospitalId}
          rows={6}
          placeholder="Saisissez ou dictez librement vos observations cliniques, l'histoire de la maladie, l'examen physique et la conduite à tenir..."
          className="w-full px-3.5 py-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/60 dark:bg-slate-950/60 text-sm font-medium text-slate-900 dark:text-white leading-relaxed focus:bg-white dark:focus:bg-slate-950 focus:ring-2 focus:ring-indigo-500/30 focus:border-indigo-500 outline-none transition-all resize-y min-h-[140px]"
        />
      </section>

      {/* SECTION 3: EXAMENS DE LABORATOIRE & PRESCRIPTIONS MÉDICAMENTS */}
      <section className="bg-white dark:bg-slate-900/90 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-xs overflow-hidden">
        <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200/80 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 bg-slate-50/70 dark:bg-slate-900">
          <div className="flex items-center gap-2">
            <span className="w-6 h-6 rounded-lg bg-emerald-50 dark:bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 flex items-center justify-center">
              <ClipboardCheck size={14} />
            </span>
            <h3 className="text-xs font-black uppercase tracking-wider text-slate-800 dark:text-slate-100">
              3. Examens de Laboratoire &amp; Prescriptions Médicaments
            </h3>
          </div>

          <div className="flex items-center gap-2">
            <div className="inline-flex bg-white dark:bg-slate-800 p-0.5 rounded-xl border border-slate-200 dark:border-slate-700 text-[10px] font-black uppercase">
              <button
                type="button"
                onClick={() => {
                  setActivePrescriptionPane('BOTH');
                  setShowPrescriptionsSection(true);
                }}
                className={`px-2.5 py-1 rounded-lg cursor-pointer transition-colors ${
                  activePrescriptionPane === 'BOTH'
                    ? 'bg-slate-900 text-white dark:bg-blue-600'
                    : 'text-slate-500 hover:text-slate-800 dark:text-slate-300'
                }`}
              >
                Tout afficher
              </button>
              <button
                type="button"
                onClick={() => {
                  setActivePrescriptionPane('EXAMS');
                  setShowPrescriptionsSection(true);
                }}
                className={`px-2.5 py-1 rounded-lg cursor-pointer transition-colors flex items-center gap-1 ${
                  activePrescriptionPane === 'EXAMS'
                    ? 'bg-purple-600 text-white'
                    : 'text-slate-500 hover:text-slate-800 dark:text-slate-300'
                }`}
              >
                <TestTube size={11} /> Labo
              </button>
              <button
                type="button"
                onClick={() => {
                  setActivePrescriptionPane('MEDS');
                  setShowPrescriptionsSection(true);
                }}
                className={`px-2.5 py-1 rounded-lg cursor-pointer transition-colors flex items-center gap-1 ${
                  activePrescriptionPane === 'MEDS'
                    ? 'bg-emerald-600 text-white'
                    : 'text-slate-500 hover:text-slate-800 dark:text-slate-300'
                }`}
              >
                <Pill size={11} /> Ordonnance
              </button>
            </div>

            <button
              type="button"
              onClick={() => setShowPrescriptionsSection((v) => !v)}
              className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              title={showPrescriptionsSection ? 'Réduire' : 'Déplier'}
            >
              {showPrescriptionsSection ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
            </button>
          </div>
        </div>

        {showPrescriptionsSection && (
          <div className="p-4 sm:p-5 space-y-6">
            {(activePrescriptionPane === 'BOTH' || activePrescriptionPane === 'EXAMS') && (
              <div className="space-y-2">
                <div className="flex items-center gap-2 text-[11px] font-black uppercase tracking-wider text-purple-700 dark:text-purple-300">
                  <TestTube size={13} /> Examens de Laboratoire &amp; Protocoles
                </div>
                <div className="rounded-2xl border border-purple-200/70 dark:border-purple-500/20 bg-purple-50/20 dark:bg-purple-950/10 p-2 sm:p-3">
                  <ExamensTab patient={patient} user={user} />
                </div>
              </div>
            )}

            {(activePrescriptionPane === 'BOTH' || activePrescriptionPane === 'MEDS') && (
              <div className="space-y-2">
                <div className="flex items-center gap-2 text-[11px] font-black uppercase tracking-wider text-emerald-700 dark:text-emerald-300">
                  <Pill size={13} /> Prescriptions Médicaments (Catalogue Pharmacie, Protocoles &amp; Externe)
                </div>
                <div className="rounded-2xl border border-emerald-200/70 dark:border-emerald-500/20 bg-emerald-50/20 dark:bg-emerald-950/10 p-2 sm:p-3">
                  <OrdonnanceTab patient={patient} user={user} />
                </div>
              </div>
            )}
          </div>
        )}
      </section>

      {/* SECTION 4: DIAGNOSTIC DIFFÉRENTIEL & DIAGNOSTIC PRINCIPAL */}
      <section className="bg-white dark:bg-slate-900/90 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-4 sm:p-5 shadow-xs space-y-4">
        <div className="flex items-center gap-2">
          <span className="w-6 h-6 rounded-lg bg-amber-50 dark:bg-amber-500/15 text-amber-600 dark:text-amber-400 flex items-center justify-center">
            <Sparkles size={14} />
          </span>
          <h3 className="text-xs font-black uppercase tracking-wider text-slate-800 dark:text-slate-100">
            4. Diagnostic Différentiel &amp; Diagnostic Principal
          </h3>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* Diagnostic Différentiel */}
          <div className="space-y-2 p-3.5 rounded-2xl bg-amber-50/50 dark:bg-amber-950/15 border border-amber-200/80 dark:border-amber-500/25">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="text-[11px] font-black uppercase tracking-wider text-amber-900 dark:text-amber-200">
                Diagnostic Différentiel (Hypothèses)
              </label>
              <div className="flex items-center gap-1.5">
                {draft.diagnosticDifferentiel.trim() && (
                  <button
                    type="button"
                    onClick={handlePromoteDifferential}
                    title="Promouvoir ce diagnostic différentiel en Diagnostic Principal"
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-[10px] font-black uppercase tracking-wider transition-colors cursor-pointer"
                  >
                    <ArrowUpRight size={11} /> Retenir comme Principal
                  </button>
                )}
                <VoiceDictationButton
                  currentValue={draft.diagnosticDifferentiel}
                  fieldLabel="Diagnostic Différentiel"
                  onTranscript={(text) =>
                    onChangeDraft((prev) => ({ ...prev, diagnosticDifferentiel: text }))
                  }
                />
              </div>
            </div>
            <SmartAutocompleteTextarea
              value={draft.diagnosticDifferentiel}
              onValueChange={(val) =>
                onChangeDraft((prev) => ({ ...prev, diagnosticDifferentiel: val }))
              }
              domain="diagnosis"
              hospitalId={hospitalId}
              rows={3}
              placeholder="Ex: Paludisme simple, Fièvre typhoïde, Infection urinaire haute..."
              className="w-full px-3 py-2.5 rounded-xl border border-amber-200 dark:border-amber-500/30 bg-white dark:bg-slate-950 text-sm font-medium text-slate-900 dark:text-white focus:ring-2 focus:ring-amber-500/30 focus:border-amber-500 outline-none transition-all resize-y"
            />
          </div>

          {/* Diagnostic Principal */}
          <div className="space-y-2 p-3.5 rounded-2xl bg-emerald-50/50 dark:bg-emerald-950/15 border border-emerald-200/80 dark:border-emerald-500/25">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="text-[11px] font-black uppercase tracking-wider text-emerald-900 dark:text-emerald-200">
                Diagnostic Principal Retenu
              </label>
              <VoiceDictationButton
                currentValue={draft.diagnosticPrincipal}
                fieldLabel="Diagnostic Principal"
                onTranscript={(text) =>
                  onChangeDraft((prev) => ({ ...prev, diagnosticPrincipal: text }))
                }
              />
            </div>
            <SmartAutocompleteTextarea
              value={draft.diagnosticPrincipal}
              onValueChange={(val) =>
                onChangeDraft((prev) => ({ ...prev, diagnosticPrincipal: val }))
              }
              domain="diagnosis"
              hospitalId={hospitalId}
              rows={3}
              placeholder="Ex: Accès palustre simple à Plasmodium falciparum..."
              className="w-full px-3 py-2.5 rounded-xl border border-emerald-300 dark:border-emerald-500/35 bg-white dark:bg-slate-950 text-sm font-bold text-slate-900 dark:text-white focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 outline-none transition-all resize-y"
            />
          </div>
        </div>
      </section>

      {/* STICKY BOTTOM WORKSPACE ACTION BAR */}
      <div className="sticky bottom-3 z-20 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border border-slate-200 dark:border-slate-800 rounded-2xl px-4 py-3 shadow-xl flex flex-wrap items-center justify-between gap-3">
        <div className="text-xs text-slate-500 dark:text-slate-400 font-semibold hidden sm:block">
          {draft.diagnosticPrincipal.trim() ? (
            <span className="text-emerald-700 dark:text-emerald-400 font-bold">
              Diagnostic principal : {draft.diagnosticPrincipal.slice(0, 60)}
              {draft.diagnosticPrincipal.length > 60 ? '…' : ''}
            </span>
          ) : (
            <span>Vous pouvez enregistrer en attente de résultats Labo ou clôturer directement.</span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2.5 w-full sm:w-auto justify-end">
          <button
            type="button"
            disabled={isSaving || isClosing}
            onClick={onSaveEnCours}
            className="flex-1 sm:flex-none inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 dark:bg-slate-800 dark:hover:bg-slate-700 text-white text-xs font-black uppercase tracking-wider transition-all cursor-pointer disabled:opacity-60 shadow-sm"
          >
            {isSaving ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
            <span>{isSaving ? 'Enregistrement...' : 'Enregistrer / En cours'}</span>
          </button>

          <button
            type="button"
            disabled={isSaving || isClosing}
            onClick={onOpenClosureModal}
            className="flex-1 sm:flex-none inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black uppercase tracking-wider transition-all cursor-pointer disabled:opacity-60 shadow-md shadow-emerald-600/25"
          >
            {isClosing ? <Loader2 size={14} className="animate-spin" /> : <CheckCircle2 size={14} />}
            <span>Clôturer la consultation</span>
          </button>
        </div>
      </div>
    </div>
  );
};

export default SimplifiedConsultationWorkspace;
