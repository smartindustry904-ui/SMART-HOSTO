import React, { useState, useRef, useEffect } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  ShieldCheck,
  FileText,
  Lock,
  CheckCircle2,
  ChevronRight,
  ChevronLeft,
  AlertTriangle,
  Info,
  Sun,
  Moon,
  ExternalLink,
  X,
  Stethoscope,
  Scale,
  ArrowDown,
  Building2,
  Check,
} from 'lucide-react';
import {
  TERMS_AND_EULA,
  PRIVACY_POLICY,
  LEGAL_DOCS_VERSION,
  LegalLang,
  LegalDocument,
  getSavedLegalAcceptance,
} from '../../src/content/legalDocuments';

interface LegalAgreementWizardProps {
  mode?: 'gate' | 'review';
  initialTab?: 'terms' | 'privacy';
  initialLang?: LegalLang;
  theme: 'light' | 'dark';
  toggleTheme?: () => void;
  onAccept?: (lang: LegalLang) => void;
  onClose?: () => void;
}

const LegalDocumentRenderer: React.FC<{
  doc: LegalDocument;
  isDark: boolean;
}> = ({ doc, isDark }) => {
  return (
    <div className="space-y-5">
      <div
        className={`p-4 rounded-xl border text-[13px] leading-relaxed ${
          isDark
            ? 'bg-white/[0.04] border-white/[0.1] text-zinc-200'
            : 'bg-slate-100 border-slate-300 text-slate-800'
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
          <span
            className={`text-[11px] font-bold uppercase tracking-wider ${
              isDark ? 'text-sky-400' : 'text-[#0b5cad]'
            }`}
          >
            {doc.subtitle}
          </span>
          <span
            className={`text-[11px] font-bold px-2 py-0.5 rounded-md border ${
              isDark
                ? 'bg-white/[0.06] border-white/[0.12] text-zinc-200'
                : 'bg-white border-slate-300 text-slate-800'
            }`}
          >
            {doc.versionLabel} • {doc.effectiveDate}
          </span>
        </div>
        <p>{doc.intro}</p>
      </div>

      {doc.sections.map((section) => (
        <section
          key={section.id}
          className={`pb-4 border-b last:border-b-0 last:pb-0 ${
            isDark ? 'border-white/[0.08]' : 'border-slate-200'
          }`}
        >
          <h3
            className={`text-sm font-bold mb-2 ${
              isDark ? 'text-white' : 'text-slate-950'
            }`}
          >
            {section.title}
          </h3>

          {section.highlight && (
            <div
              className={`mb-2.5 p-3 rounded-xl border text-[12.5px] leading-relaxed flex items-start gap-2.5 ${
                section.highlight.tone === 'warning'
                  ? isDark
                    ? 'bg-amber-500/12 border-amber-400/30 text-amber-200'
                    : 'bg-amber-50 border-amber-300 text-amber-950'
                  : section.highlight.tone === 'emerald'
                  ? isDark
                    ? 'bg-emerald-500/12 border-emerald-400/30 text-emerald-200'
                    : 'bg-emerald-50 border-emerald-300 text-emerald-950'
                  : isDark
                  ? 'bg-sky-500/12 border-sky-400/30 text-sky-200'
                  : 'bg-sky-50 border-sky-300 text-sky-950'
              }`}
            >
              {section.highlight.tone === 'warning' ? (
                <AlertTriangle size={15} className="shrink-0 mt-0.5" />
              ) : (
                <Info size={15} className="shrink-0 mt-0.5" />
              )}
              <div>
                <p className="font-bold text-[10.5px] uppercase tracking-wider mb-0.5">
                  {section.highlight.label}
                </p>
                <p>{section.highlight.text}</p>
              </div>
            </div>
          )}

          {section.paragraphs && (
            <div className="space-y-2">
              {section.paragraphs.map((p, idx) => (
                <p
                  key={idx}
                  className={`text-[13px] leading-relaxed ${
                    isDark ? 'text-zinc-200' : 'text-slate-800'
                  }`}
                >
                  {p}
                </p>
              ))}
            </div>
          )}

          {section.bullets && (
            <ul className="mt-2 space-y-1.5">
              {section.bullets.map((b, idx) => (
                <li
                  key={idx}
                  className={`text-[13px] leading-relaxed flex items-start gap-2 ${
                    isDark ? 'text-zinc-200' : 'text-slate-800'
                  }`}
                >
                  <span
                    className={`mt-1.5 w-1.5 h-1.5 rounded-full shrink-0 ${
                      isDark ? 'bg-sky-400' : 'bg-[#0b5cad]'
                    }`}
                  />
                  <span>{b}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      ))}
    </div>
  );
};

export const LegalAgreementWizard: React.FC<LegalAgreementWizardProps> = ({
  mode = 'gate',
  initialTab = 'terms',
  initialLang = 'FR',
  theme,
  toggleTheme,
  onAccept,
  onClose,
}) => {
  const isDark = theme === 'dark';
  const [lang, setLang] = useState<LegalLang>(initialLang);
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [reviewTab, setReviewTab] = useState<'terms' | 'privacy'>(initialTab);

  // Required acknowledgments for gate mode
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [acceptedPrivacy, setAcceptedPrivacy] = useState(false);
  const [acceptedClinical, setAcceptedClinical] = useState(false);
  const [showDeclineNotice, setShowDeclineNotice] = useState(false);

  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const savedRecord = mode === 'review' ? getSavedLegalAcceptance() : null;

  useEffect(() => {
    if (scrollContainerRef.current) {
      scrollContainerRef.current.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }, [step, reviewTab, lang]);

  const scrollToBottom = () => {
    if (scrollContainerRef.current) {
      scrollContainerRef.current.scrollTo({
        top: scrollContainerRef.current.scrollHeight,
        behavior: 'smooth',
      });
    }
  };

  const termsDoc = TERMS_AND_EULA[lang];
  const privacyDoc = PRIVACY_POLICY[lang];

  const ui = {
    FR: {
      wizardTitle: "Contrat de Licence & Confidentialité",
      wizardSub: "Validation obligatoire avant le premier accès à SmartHosto SIH",
      reviewTitle: "Documents Légaux & Engagements",
      reviewSub: "Consultez à tout moment la licence et la politique de confidentialité",
      step1Label: "Licence & CGU",
      step1Sub: "Droits d'utilisation",
      step2Label: "Confidentialité",
      step2Sub: "Données de santé",
      step3Label: "Validation Finale",
      step3Sub: "Engagement clinique",
      checkTerms:
        "J'ai lu et j'accepte le Contrat de Licence Logicielle (CLUF) ainsi que les Conditions Générales d'Utilisation de SmartHosto.",
      checkPrivacy:
        "J'ai lu et j'accepte la Politique de Confidentialité ainsi que la répartition des droits et responsabilités entre l'Éditeur et l'Établissement.",
      checkClinical:
        "Je reconnais que SmartHosto (y compris le Studio BI IA) est un outil de gestion et d'aide à la décision ne se substituant jamais au jugement clinique d'un professionnel de santé, et je confirme être dûment habilité à accéder à l'application.",
      prev: "Précédent",
      next: "Continuer",
      decline: "Refuser",
      finish: "Accepter et Accéder à SmartHosto",
      close: "Fermer",
      scrollBottom: "Aller en bas",
      printable: "Version imprimable",
      acceptedOn: "Accepté le",
      declineTitle: "Acceptation requise pour utiliser SmartHosto",
      declineDesc:
        "L'accès au Système d'Information Hospitalier SmartHosto nécessite l'acceptation préalable du Contrat de Licence et de la Politique de Confidentialité afin de protéger les patients et les établissements. Vous pouvez fermer cette fenêtre ou revenir à l'accord.",
      declineBack: "Revenir à l'accord",
      step3Heading: "Récapitulatif des Engagements Avant Accès",
      step3Intro:
        "Avant d'accéder à l'écran d'accueil et d'authentification de SmartHosto, veuillez confirmer les trois piliers essentiels de votre utilisation :",
      pillars: [
        {
          icon: Scale,
          title: "Licence & Usage Professionnel",
          desc: "Usage strictement interne à l'établissement habilité, respect des rôles RBAC et interdiction de partage d'identifiants ou d'ingénierie inverse.",
        },
        {
          icon: Lock,
          title: "Confidentialité & Isolation Multi-Tenant",
          desc: "L'établissement reste Responsable de Traitement et propriétaire de ses données ; SmartHosto garantit le cloisonnement, le chiffrement et zéro monétisation.",
        },
        {
          icon: Stethoscope,
          title: "Responsabilité Clinique & IA",
          desc: "Tout diagnostic, prescription, résultat de laboratoire et décision de facturation relève exclusivement des professionnels qualifiés.",
        },
      ],
    },
    EN: {
      wizardTitle: "License Agreement & Privacy Policy",
      wizardSub: "Mandatory validation before first access to SmartHosto HIS",
      reviewTitle: "Legal Documents & Commitments",
      reviewSub: "Review the software license and privacy policy at any time",
      step1Label: "License & Terms",
      step1Sub: "EULA & scope",
      step2Label: "Privacy Policy",
      step2Sub: "Health data rights",
      step3Label: "Final Confirmation",
      step3Sub: "Clinical notice",
      checkTerms:
        "I have read and agree to the SmartHosto Software License Agreement (EULA) and Terms of Service.",
      checkPrivacy:
        "I have read and agree to the Privacy Policy and the mutual rights and responsibilities of the Publisher and Healthcare Facility.",
      checkClinical:
        "I acknowledge that SmartHosto (including AI BI Studio) is a hospital management and decision-support tool that never replaces licensed clinical judgment, and I confirm I am authorized to access this application.",
      prev: "Back",
      next: "Continue",
      decline: "Decline",
      finish: "Accept & Launch SmartHosto",
      close: "Close",
      scrollBottom: "Scroll to bottom",
      printable: "Printable version",
      acceptedOn: "Accepted on",
      declineTitle: "Acceptance Required to Use SmartHosto",
      declineDesc:
        "Accessing the SmartHosto Hospital Information System requires accepting the Software License Agreement and Privacy Policy to protect patients and healthcare facilities. You may close the app window or return to review the agreement.",
      declineBack: "Return to Agreement",
      step3Heading: "Summary of Commitments Before Launch",
      step3Intro:
        "Before entering the SmartHosto welcome and sign-in screen, please confirm the three core pillars governing use of the platform:",
      pillars: [
        {
          icon: Scale,
          title: "License & Professional Use",
          desc: "Internal use restricted to authorized facilities, strict RBAC compliance, and no credential sharing or reverse engineering.",
        },
        {
          icon: Lock,
          title: "Privacy & Multi-Tenant Isolation",
          desc: "The Healthcare Facility remains Data Controller and full owner of its data; SmartHosto enforces tenant isolation, encryption, and zero monetization.",
        },
        {
          icon: Stethoscope,
          title: "Clinical & AI Responsibility",
          desc: "All clinical diagnoses, prescriptions, lab validations, and billing decisions remain solely with qualified professionals.",
        },
      ],
    },
  }[lang];

  const stepsMeta = [
    { num: 1 as const, label: ui.step1Label, sub: ui.step1Sub, icon: FileText, done: acceptedTerms },
    { num: 2 as const, label: ui.step2Label, sub: ui.step2Sub, icon: Lock, done: acceptedPrivacy },
    { num: 3 as const, label: ui.step3Label, sub: ui.step3Sub, icon: ShieldCheck, done: acceptedClinical },
  ];

  const canGoNext =
    (step === 1 && acceptedTerms) ||
    (step === 2 && acceptedPrivacy) ||
    (step === 3 && acceptedTerms && acceptedPrivacy && acceptedClinical);

  const handleNextOrFinish = () => {
    if (step === 1 && acceptedTerms) {
      setStep(2);
    } else if (step === 2 && acceptedPrivacy) {
      setStep(3);
    } else if (step === 3 && acceptedTerms && acceptedPrivacy && acceptedClinical) {
      onAccept?.(lang);
    }
  };

  // REVIEW MODAL MODE (opened from Landing footer)
  if (mode === 'review') {
    const activeDoc = reviewTab === 'terms' ? termsDoc : privacyDoc;
    const printableHref = reviewTab === 'terms' ? '/terms.html' : '/privacy.html';

    return (
      <div className="fixed inset-0 z-[140] flex items-center justify-center p-3 sm:p-5">
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={onClose}
          className="absolute inset-0 bg-slate-950/70 backdrop-blur-md"
        />
        <motion.div
          initial={{ opacity: 0, scale: 0.96, y: 12 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.96, y: 12 }}
          className={`relative w-full max-w-3xl max-h-[88vh] flex flex-col rounded-2xl border overflow-hidden shadow-2xl ${
            isDark
              ? 'bg-[#151c27] border-white/[0.12] text-zinc-100'
              : 'bg-white border-slate-200 text-slate-900'
          }`}
        >
          {/* Header */}
          <div
            className={`px-5 py-4 border-b flex items-center justify-between gap-3 ${
              isDark ? 'border-white/[0.08] bg-[#111722]' : 'border-slate-200 bg-slate-50/80'
            }`}
          >
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-9 h-9 rounded-xl bg-[#0b5cad] text-white flex items-center justify-center shrink-0">
                <ShieldCheck size={18} />
              </div>
              <div className="min-w-0">
                <h2 className="text-sm sm:text-base font-bold truncate">{ui.reviewTitle}</h2>
                <p className={`text-[11px] truncate ${isDark ? 'text-zinc-400' : 'text-slate-500'}`}>
                  {ui.reviewSub}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setLang(lang === 'FR' ? 'EN' : 'FR')}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-colors cursor-pointer ${
                  isDark
                    ? 'bg-white/[0.06] border-white/[0.12] text-zinc-200 hover:bg-white/[0.12]'
                    : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100'
                }`}
              >
                {lang}
              </button>
              <button
                type="button"
                onClick={onClose}
                className={`p-1.5 rounded-lg transition-colors cursor-pointer ${
                  isDark ? 'text-zinc-400 hover:bg-white/[0.08] hover:text-white' : 'text-slate-500 hover:bg-slate-200/70 hover:text-slate-900'
                }`}
                aria-label={ui.close}
              >
                <X size={18} />
              </button>
            </div>
          </div>

          {/* Tabs */}
          <div
            className={`px-5 pt-3 pb-2 border-b flex flex-wrap items-center justify-between gap-2 ${
              isDark ? 'border-white/[0.08]' : 'border-slate-200'
            }`}
          >
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setReviewTab('terms')}
                className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer ${
                  reviewTab === 'terms'
                    ? 'bg-[#0b5cad] text-white'
                    : isDark
                    ? 'text-zinc-300 hover:bg-white/[0.06]'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                <FileText size={13} />
                {ui.step1Label}
              </button>
              <button
                type="button"
                onClick={() => setReviewTab('privacy')}
                className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer ${
                  reviewTab === 'privacy'
                    ? 'bg-[#0b5cad] text-white'
                    : isDark
                    ? 'text-zinc-300 hover:bg-white/[0.06]'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                <Lock size={13} />
                {ui.step2Label}
              </button>
            </div>

            <a
              href={printableHref}
              target="_blank"
              rel="noopener noreferrer"
              className={`text-[11px] font-semibold inline-flex items-center gap-1 hover:underline ${
                isDark ? 'text-sky-400' : 'text-[#0b5cad]'
              }`}
            >
              {ui.printable}
              <ExternalLink size={12} />
            </a>
          </div>

          {/* Scrollable Body */}
          <div ref={scrollContainerRef} className="flex-1 overflow-y-auto px-5 py-4">
            <LegalDocumentRenderer doc={activeDoc} isDark={isDark} />
          </div>

          {/* Footer */}
          <div
            className={`px-5 py-3.5 border-t flex flex-wrap items-center justify-between gap-3 ${
              isDark ? 'border-white/[0.08] bg-[#111722]' : 'border-slate-200 bg-slate-50/80'
            }`}
          >
            <div className={`text-[11px] flex items-center gap-1.5 ${isDark ? 'text-zinc-400' : 'text-slate-500'}`}>
              <CheckCircle2 size={14} className="text-emerald-500 shrink-0" />
              {savedRecord ? (
                <span>
                  {ui.acceptedOn}{' '}
                  {new Date(savedRecord.acceptedAt).toLocaleDateString(lang === 'FR' ? 'fr-FR' : 'en-US', {
                    day: '2-digit',
                    month: 'short',
                    year: 'numeric',
                  })}{' '}
                  (v{savedRecord.version})
                </span>
              ) : (
                <span>SmartHosto SIH • v{LEGAL_DOCS_VERSION}</span>
              )}
            </div>
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-lg text-xs font-semibold bg-[#0b5cad] hover:bg-[#094a8c] text-white transition-colors cursor-pointer"
            >
              {ui.close}
            </button>
          </div>
        </motion.div>
      </div>
    );
  }

  // FIRST-LAUNCH BLOCKING INSTALLER WIZARD MODE
  return (
    <div
      className={`min-h-screen w-full relative overflow-hidden flex items-center justify-center p-3 sm:p-6 transition-colors duration-300 ${
        isDark ? 'bg-[#0b111b] text-zinc-100' : 'bg-[#eef3f8] text-slate-900'
      }`}
    >
      {/* Subtle Hospital Backdrop */}
      <div className="fixed inset-0 z-0 pointer-events-none">
        <div
          className="absolute inset-0 bg-cover bg-center opacity-20"
          style={{ backgroundImage: `url('/images/african-hospital-bg.jpg')` }}
        />
        <div
          className={`absolute inset-0 ${
            isDark
              ? 'bg-gradient-to-b from-[#0b111b]/95 via-[#0b111b]/90 to-[#0b111b]/96'
              : 'bg-gradient-to-b from-[#f4f7fb]/92 via-[#eef3f8]/88 to-[#e6eef6]/94'
          }`}
        />
      </div>

      {/* Installer Window Shell */}
      <motion.div
        initial={{ opacity: 0, y: 14, scale: 0.985 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: 0.3 }}
        className={`relative z-10 w-full max-w-4xl max-h-[92vh] flex flex-col rounded-2xl border overflow-hidden ${
          isDark
            ? 'bg-[#121924] border-white/[0.14] text-zinc-100 shadow-[0_28px_80px_-20px_rgba(0,0,0,0.85)]'
            : 'bg-white border-slate-300 text-slate-950 shadow-[0_24px_70px_-20px_rgba(15,23,42,0.22)]'
        }`}
      >
        {/* Window Titlebar (Installer Style) */}
        <div
          className={`px-5 sm:px-6 py-4 border-b flex items-center justify-between gap-3 ${
            isDark ? 'border-white/[0.08] bg-[#0e141e]' : 'border-slate-200 bg-slate-100'
          }`}
        >
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-[#0b5cad] to-[#1e40af] text-white flex items-center justify-center shadow-sm shrink-0">
              <Building2 size={20} />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="text-sm sm:text-base font-bold tracking-tight truncate">
                  SmartHosto — {ui.wizardTitle}
                </h1>
                <span
                  className={`hidden sm:inline-flex px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                    isDark
                      ? 'bg-sky-500/10 border-sky-400/25 text-sky-300'
                      : 'bg-sky-50 border-sky-200 text-[#0b5cad]'
                  }`}
                >
                  v{LEGAL_DOCS_VERSION}
                </span>
              </div>
              <p className={`text-[11.5px] truncate ${isDark ? 'text-zinc-300' : 'text-slate-700'}`}>
                {ui.wizardSub}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setLang(lang === 'FR' ? 'EN' : 'FR')}
              className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold border transition-colors cursor-pointer ${
                isDark
                  ? 'bg-white/[0.06] border-white/[0.12] text-zinc-200 hover:bg-white/[0.12]'
                  : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100'
              }`}
              title="Switch language FR / EN"
            >
              {lang === 'FR' ? 'FR / EN' : 'EN / FR'}
            </button>
            {toggleTheme && (
              <button
                type="button"
                onClick={toggleTheme}
                className={`p-1.5 rounded-lg border transition-colors cursor-pointer ${
                  isDark
                    ? 'bg-white/[0.06] border-white/[0.12] text-zinc-300 hover:text-white'
                    : 'bg-white border-slate-200 text-slate-600 hover:text-slate-900'
                }`}
                aria-label="Toggle theme"
              >
                {isDark ? <Sun size={15} /> : <Moon size={15} />}
              </button>
            )}
          </div>
        </div>

        {/* Multi-Step Progress Bar */}
        <div
          className={`px-5 sm:px-6 py-3.5 border-b grid grid-cols-3 gap-2 sm:gap-4 ${
            isDark ? 'border-white/[0.08] bg-[#121924]' : 'border-slate-200/80 bg-white'
          }`}
        >
          {stepsMeta.map((s) => {
            const Icon = s.icon;
            const isActive = step === s.num;
            const isCompleted = s.done && step > s.num;
            const isClickable = s.num < step || (s.num === 2 && acceptedTerms) || (s.num === 3 && acceptedTerms && acceptedPrivacy);

            return (
              <button
                key={s.num}
                type="button"
                disabled={!isClickable}
                onClick={() => isClickable && setStep(s.num)}
                className={`flex items-center gap-2.5 p-2 sm:p-2.5 rounded-xl border text-left transition-all ${
                  isActive
                    ? isDark
                      ? 'bg-[#0b5cad]/20 border-[#3898f5]/60 text-white'
                      : 'bg-sky-50/90 border-[#0b5cad]/45 text-slate-900'
                    : isCompleted
                    ? isDark
                      ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                      : 'bg-emerald-50/70 border-emerald-200 text-emerald-900'
                    : isDark
                    ? 'bg-white/[0.03] border-white/[0.08] text-zinc-400'
                    : 'bg-slate-100 border-slate-300 text-slate-600'
                } ${isClickable ? 'cursor-pointer' : 'cursor-default'}`}
              >
                <div
                  className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 text-xs font-bold ${
                    isCompleted
                      ? 'bg-emerald-600 text-white'
                      : isActive
                      ? 'bg-[#0b5cad] text-white'
                      : isDark
                      ? 'bg-white/[0.08] text-zinc-300'
                      : 'bg-slate-300 text-slate-700'
                  }`}
                >
                  {isCompleted ? <Check size={14} /> : <Icon size={14} />}
                </div>
                <div className="min-w-0">
                  <p className="text-[11.5px] sm:text-xs font-bold truncate">
                    {s.num}. {s.label}
                  </p>
                  <p
                    className={`hidden sm:block text-[10.5px] truncate ${
                      isActive
                        ? isDark
                          ? 'text-sky-300'
                          : 'text-[#0b5cad]'
                        : isCompleted
                        ? isDark
                          ? 'text-emerald-400/80'
                          : 'text-emerald-700'
                        : isDark
                        ? 'text-zinc-400'
                        : 'text-slate-600'
                    }`}
                  >
                    {s.sub}
                  </p>
                </div>
              </button>
            );
          })}
        </div>

        {/* Step Content Area */}
        <div className="flex-1 min-h-0 flex flex-col">
          {/* Sub-header for steps 1 & 2 with Scroll-to-bottom & Printable Link */}
          {(step === 1 || step === 2) && (
            <div
              className={`px-5 sm:px-6 py-2.5 border-b flex flex-wrap items-center justify-between gap-2 text-xs ${
                isDark ? 'border-white/[0.06] bg-white/[0.02]' : 'border-slate-100 bg-slate-50/60'
              }`}
            >
              <span className="font-bold truncate">
                {step === 1 ? termsDoc.title : privacyDoc.title}
              </span>
              <div className="flex items-center gap-3 shrink-0">
                <button
                  type="button"
                  onClick={scrollToBottom}
                  className={`text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer ${
                    isDark ? 'text-zinc-400 hover:text-white' : 'text-slate-500 hover:text-slate-900'
                  }`}
                >
                  <ArrowDown size={12} />
                  {ui.scrollBottom}
                </button>
                <a
                  href={step === 1 ? '/terms.html' : '/privacy.html'}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={`text-[11px] font-semibold inline-flex items-center gap-1 hover:underline ${
                    isDark ? 'text-sky-400' : 'text-[#0b5cad]'
                  }`}
                >
                  {ui.printable}
                  <ExternalLink size={11} />
                </a>
              </div>
            </div>
          )}

          {/* Main Scrollable Viewport */}
          <div
            ref={scrollContainerRef}
            className={`flex-1 overflow-y-auto px-5 sm:px-6 py-4 ${
              isDark ? 'bg-[#121924]' : 'bg-white'
            }`}
            style={{ maxHeight: 'calc(92vh - 295px)', minHeight: '240px' }}
          >
            <AnimatePresence mode="wait">
              {step === 1 && (
                <motion.div
                  key={`step1-${lang}`}
                  initial={{ opacity: 0, x: 10 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: -10 }}
                  transition={{ duration: 0.18 }}
                >
                  <LegalDocumentRenderer doc={termsDoc} isDark={isDark} />
                </motion.div>
              )}

              {step === 2 && (
                <motion.div
                  key={`step2-${lang}`}
                  initial={{ opacity: 0, x: 10 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: -10 }}
                  transition={{ duration: 0.18 }}
                >
                  <LegalDocumentRenderer doc={privacyDoc} isDark={isDark} />
                </motion.div>
              )}

              {step === 3 && (
                <motion.div
                  key={`step3-${lang}`}
                  initial={{ opacity: 0, x: 10 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: -10 }}
                  transition={{ duration: 0.18 }}
                  className="space-y-4 py-1"
                >
                  <div>
                    <h2 className="text-base font-bold">{ui.step3Heading}</h2>
                    <p className={`text-xs mt-1 leading-relaxed ${isDark ? 'text-zinc-400' : 'text-slate-600'}`}>
                      {ui.step3Intro}
                    </p>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                    {ui.pillars.map((pillar, idx) => {
                      const PillarIcon = pillar.icon;
                      return (
                        <div
                          key={idx}
                          className={`p-4 rounded-xl border space-y-2 ${
                            isDark
                              ? 'bg-white/[0.03] border-white/[0.08]'
                              : 'bg-slate-50/90 border-slate-200/90'
                          }`}
                        >
                          <div
                            className={`w-8 h-8 rounded-lg flex items-center justify-center ${
                              idx === 0
                                ? 'bg-sky-500/15 text-sky-600 dark:text-sky-400'
                                : idx === 1
                                ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                                : 'bg-amber-500/15 text-amber-600 dark:text-amber-400'
                            }`}
                          >
                            <PillarIcon size={16} />
                          </div>
                          <h3 className="text-xs font-bold">{pillar.title}</h3>
                          <p className={`text-[11.5px] leading-relaxed ${isDark ? 'text-zinc-400' : 'text-slate-600'}`}>
                            {pillar.desc}
                          </p>
                        </div>
                      );
                    })}
                  </div>

                  {/* Verified checks recap */}
                  <div
                    className={`p-3.5 rounded-xl border flex flex-wrap items-center gap-3 text-xs ${
                      isDark
                        ? 'bg-emerald-500/10 border-emerald-500/25 text-emerald-200'
                        : 'bg-emerald-50 border-emerald-200 text-emerald-900'
                    }`}
                  >
                    <span className="inline-flex items-center gap-1.5 font-semibold">
                      <CheckCircle2 size={14} className="text-emerald-500" />
                      {ui.step1Label} (v{LEGAL_DOCS_VERSION})
                    </span>
                    <span className="opacity-40">•</span>
                    <span className="inline-flex items-center gap-1.5 font-semibold">
                      <CheckCircle2 size={14} className="text-emerald-500" />
                      {ui.step2Label} (v{LEGAL_DOCS_VERSION})
                    </span>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          {/* Mandatory Checkbox Band */}
          <div
            className={`px-5 sm:px-6 py-3.5 border-t ${
              isDark ? 'border-white/[0.1] bg-[#0f151f]' : 'border-slate-300 bg-slate-100'
            }`}
          >
            {step === 1 && (
              <label className="flex items-start gap-3 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={acceptedTerms}
                  onChange={(e) => setAcceptedTerms(e.target.checked)}
                  className="mt-0.5 w-4 h-4 rounded accent-[#0b5cad] cursor-pointer shrink-0"
                />
                <span className={`text-xs font-semibold leading-snug ${isDark ? 'text-zinc-200' : 'text-slate-800'}`}>
                  {ui.checkTerms}
                </span>
              </label>
            )}

            {step === 2 && (
              <label className="flex items-start gap-3 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={acceptedPrivacy}
                  onChange={(e) => setAcceptedPrivacy(e.target.checked)}
                  className="mt-0.5 w-4 h-4 rounded accent-[#0b5cad] cursor-pointer shrink-0"
                />
                <span className={`text-xs font-semibold leading-snug ${isDark ? 'text-zinc-200' : 'text-slate-800'}`}>
                  {ui.checkPrivacy}
                </span>
              </label>
            )}

            {step === 3 && (
              <label className="flex items-start gap-3 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={acceptedClinical}
                  onChange={(e) => setAcceptedClinical(e.target.checked)}
                  className="mt-0.5 w-4 h-4 rounded accent-[#0b5cad] cursor-pointer shrink-0"
                />
                <span className={`text-xs font-semibold leading-snug ${isDark ? 'text-zinc-200' : 'text-slate-800'}`}>
                  {ui.checkClinical}
                </span>
              </label>
            )}
          </div>
        </div>

        {/* Installer Action Footer */}
        <div
          className={`px-5 sm:px-6 py-3.5 border-t flex flex-wrap items-center justify-between gap-3 ${
            isDark ? 'border-white/[0.08] bg-[#0c111a]' : 'border-slate-200 bg-white'
          }`}
        >
          <div className="flex items-center gap-2">
            {step > 1 ? (
              <button
                type="button"
                onClick={() => setStep((prev) => (prev === 3 ? 2 : 1))}
                className={`px-3.5 py-2 rounded-xl text-xs font-semibold border inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                  isDark
                    ? 'bg-white/[0.05] border-white/[0.12] text-zinc-200 hover:bg-white/[0.1]'
                    : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
                }`}
              >
                <ChevronLeft size={14} />
                {ui.prev}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setShowDeclineNotice(true)}
                className={`px-3.5 py-2 rounded-xl text-xs font-semibold border transition-colors cursor-pointer ${
                  isDark
                    ? 'border-white/[0.1] text-zinc-400 hover:text-rose-300 hover:border-rose-400/30'
                    : 'border-slate-200 text-slate-500 hover:text-rose-600 hover:border-rose-200'
                }`}
              >
                {ui.decline}
              </button>
            )}
          </div>

          <div className="flex items-center gap-3">
            <span className={`text-[11px] font-medium ${isDark ? 'text-zinc-500' : 'text-slate-400'}`}>
              {lang === 'FR' ? `Étape ${step} sur 3` : `Step ${step} of 3`}
            </span>
            <button
              type="button"
              disabled={!canGoNext}
              onClick={handleNextOrFinish}
              className={`px-5 py-2.5 rounded-xl text-xs sm:text-sm font-bold inline-flex items-center gap-2 transition-all ${
                canGoNext
                  ? 'bg-[#0b5cad] hover:bg-[#094a8c] text-white shadow-md shadow-[#0b5cad]/20 cursor-pointer'
                  : isDark
                  ? 'bg-white/[0.06] text-zinc-400 border border-white/[0.1] cursor-not-allowed'
                  : 'bg-slate-200 text-slate-600 border border-slate-300 cursor-not-allowed'
              }`}
            >
              <span>{step === 3 ? ui.finish : ui.next}</span>
              {step === 3 ? <CheckCircle2 size={15} /> : <ChevronRight size={15} />}
            </button>
          </div>
        </div>

        {/* Decline Confirmation Overlay */}
        <AnimatePresence>
          {showDeclineNotice && (
            <div className="absolute inset-0 z-30 flex items-center justify-center p-4 bg-slate-950/75 backdrop-blur-sm">
              <motion.div
                initial={{ opacity: 0, scale: 0.95 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.95 }}
                className={`w-full max-w-md rounded-2xl p-6 border shadow-2xl ${
                  isDark
                    ? 'bg-[#17202e] border-white/[0.14] text-zinc-100'
                    : 'bg-white border-slate-200 text-slate-900'
                }`}
              >
                <div className="flex items-center gap-3 mb-3">
                  <div className="w-10 h-10 rounded-xl bg-amber-500/15 text-amber-500 flex items-center justify-center shrink-0">
                    <AlertTriangle size={20} />
                  </div>
                  <h3 className="text-sm font-bold">{ui.declineTitle}</h3>
                </div>
                <p className={`text-xs leading-relaxed ${isDark ? 'text-zinc-300' : 'text-slate-600'}`}>
                  {ui.declineDesc}
                </p>
                <div className="mt-5 flex justify-end">
                  <button
                    type="button"
                    onClick={() => setShowDeclineNotice(false)}
                    className="px-4 py-2 rounded-xl text-xs font-bold bg-[#0b5cad] hover:bg-[#094a8c] text-white cursor-pointer"
                  >
                    {ui.declineBack}
                  </button>
                </div>
              </motion.div>
            </div>
          )}
        </AnimatePresence>
      </motion.div>
    </div>
  );
};

export default LegalAgreementWizard;
