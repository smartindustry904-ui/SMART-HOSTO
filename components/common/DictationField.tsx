import React from 'react';
import { Mic, Square, AlertCircle, X, Loader2 } from 'lucide-react';
import { useClinicalDictation } from '../../hooks/useClinicalDictation';

interface DictationFieldProps {
  label?: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  rows?: number;
  disabled?: boolean;
  required?: boolean;
  className?: string;
  textareaClassName?: string;
  labelClassName?: string;
  lang?: string;
}

/**
 * Standardized SmartHosto clinical dictation field:
 * Places the microphone control directly above its paired textarea, streams live speech-to-text
 * into the textarea, appends seamlessly on restart, and persists text only (zero raw audio).
 */
export const DictationField: React.FC<DictationFieldProps> = ({
  label,
  value,
  onChange,
  placeholder = 'Saisissez ou dictez vos observations cliniques...',
  rows = 3,
  disabled = false,
  required = false,
  className = '',
  textareaClassName = '',
  labelClassName = '',
  lang = 'fr-FR',
}) => {
  const {
    isRecording,
    activeLang,
    setActiveLang,
    formattedTime,
    errorMessage,
    hasExistingText,
    clearError,
    toggle,
  } = useClinicalDictation({ value, onChange, lang });

  return (
    <div className={`space-y-1.5 ${className}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        {label ? (
          <label
            className={
              labelClassName ||
              'block text-[11px] font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300'
            }
          >
            {label}
            {required && <span className="text-rose-500 ml-1">*</span>}
          </label>
        ) : (
          <span />
        )}

        <div className="inline-flex items-center gap-1">
          {!isRecording && (
            <button
              type="button"
              disabled={disabled}
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setActiveLang(activeLang === 'fr-FR' ? 'en-US' : 'fr-FR');
              }}
              title="Changer la langue de dictée temps réel (Français / English)"
              className="px-1.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200 text-[10px] font-black uppercase cursor-pointer"
            >
              {activeLang === 'fr-FR' ? 'FR' : 'EN'}
            </button>
          )}
          <button
            type="button"
            disabled={disabled}
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              toggle();
            }}
            title={
              isRecording
                ? 'Arrêter la dictée temps réel'
                : hasExistingText
                ? `Reprendre la dictée temps réel (${activeLang === 'fr-FR' ? 'FR' : 'EN'})`
                : `Démarrer la dictée temps réel (${activeLang === 'fr-FR' ? 'FR' : 'EN'})`
            }
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl text-[11px] font-bold border transition-all cursor-pointer disabled:opacity-60 ${
              isRecording
                ? 'bg-rose-600 text-white border-rose-500 shadow-sm shadow-rose-500/25'
                : 'bg-blue-50 hover:bg-blue-100 text-blue-700 border-blue-200 dark:bg-blue-500/15 dark:text-sky-300 dark:border-blue-400/30'
            }`}
          >
            {isRecording ? (
              <>
                <span className="w-2 h-2 rounded-full bg-white animate-pulse" />
                <Square size={11} className="fill-current" />
                <span>Dictée active... {formattedTime}</span>
              </>
            ) : (
              <>
                <Mic size={12} />
                <span>{hasExistingText ? 'Reprendre la dictée' : 'Dicter'}</span>
              </>
            )}
          </button>
        </div>
      </div>

      {errorMessage && (
        <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-amber-50 border border-amber-200 text-amber-800 text-[11px] font-semibold">
          <span className="flex items-center gap-1.5">
            <AlertCircle size={13} className="shrink-0 text-amber-600" />
            <span>{errorMessage}</span>
          </span>
          <button
            type="button"
            onClick={clearError}
            className="p-0.5 text-amber-600 hover:text-amber-900 cursor-pointer"
            aria-label="Fermer l'alerte"
          >
            <X size={12} />
          </button>
        </div>
      )}

      <textarea
        rows={rows}
        value={value}
        disabled={disabled}
        required={required}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className={
          textareaClassName ||
          `w-full p-3 bg-slate-50 dark:bg-slate-900/60 border rounded-xl text-xs sm:text-sm font-medium text-slate-900 dark:text-white outline-none transition-all ${
            isRecording
              ? 'border-rose-400 ring-2 ring-rose-500/20'
              : 'border-slate-200 dark:border-white/15 focus:border-blue-500 focus:ring-2 focus:ring-blue-500/15'
          }`
        }
      />
    </div>
  );
};

export default DictationField;
