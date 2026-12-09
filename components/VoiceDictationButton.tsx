import React from 'react';
import { Mic, Square, AlertCircle, X, Loader2 } from 'lucide-react';
import { useClinicalDictation } from '../hooks/useClinicalDictation';

interface VoiceDictationButtonProps {
  onTranscript: (transcribedText: string) => void;
  /** Retained as optional legacy prop for compatibility; raw audio is never recorded or stored. */
  onAudioRecorded?: (audioDataUrl: string, durationSec: number, transcript: string) => void;
  currentValue?: string;
  fieldLabel?: string;
  className?: string;
  size?: 'sm' | 'md' | 'lg';
  variant?: 'inline' | 'button';
  appendMode?: boolean;
  enableAudioRecording?: boolean;
  lang?: string;
}

/**
 * Standardized text-only microphone dictation control powered by `useClinicalDictation`.
 * Streams live interim & finalized speech directly into the paired text box immediately below it,
 * appends seamlessly on mic restart without wiping or duplicating text, and discards all raw audio.
 */
export const VoiceDictationButton: React.FC<VoiceDictationButtonProps> = ({
  onTranscript,
  currentValue = '',
  fieldLabel = '',
  className = '',
  size = 'sm',
  lang = 'fr-FR',
}) => {
  const {
    isRecording,
    isTranscribing,
    audioLevel,
    formattedTime,
    errorMessage,
    hasExistingText,
    clearError,
    toggle,
  } = useClinicalDictation({
    value: currentValue,
    onChange: onTranscript,
    lang,
  });

  const sizeClass =
    size === 'lg'
      ? 'px-3.5 py-2 text-xs'
      : size === 'md'
      ? 'px-3 py-1.5 text-xs'
      : 'px-2.5 py-1 text-[11px]';

  return (
    <div className={`inline-flex flex-col items-end gap-1 ${className}`}>
      <button
        type="button"
        disabled={isTranscribing}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          toggle();
        }}
        title={
          isTranscribing
            ? 'Transcription IA bilingue (FR/EN) en cours...'
            : isRecording
            ? `Arrêter et transcrire par IA (FR/EN)${fieldLabel ? ` (${fieldLabel})` : ''}`
            : hasExistingText
            ? `Reprendre la dictée IA (FR/EN) à la suite${fieldLabel ? ` (${fieldLabel})` : ''}`
            : `Dicter en Français ou Anglais${fieldLabel ? ` : ${fieldLabel}` : ''}`
        }
        className={`inline-flex items-center gap-1.5 rounded-xl font-bold border transition-all cursor-pointer select-none disabled:opacity-60 ${sizeClass} ${
          isTranscribing
            ? 'bg-indigo-600 text-white border-indigo-500 shadow-sm'
            : isRecording
            ? 'bg-rose-600 text-white border-rose-500 shadow-sm shadow-rose-500/25'
            : 'bg-blue-50 hover:bg-blue-100 text-blue-700 border-blue-200 dark:bg-blue-500/15 dark:text-sky-300 dark:border-blue-400/30'
        }`}
      >
        {isTranscribing ? (
          <>
            <Loader2 size={12} className="animate-spin" />
            <span>Transcription IA...</span>
          </>
        ) : isRecording ? (
          <>
            <span
              className="w-2 h-2 rounded-full bg-white transition-transform duration-75"
              style={{ transform: `scale(${0.85 + audioLevel * 0.7})` }}
            />
            <Square size={11} className="fill-current" />
            <span>Dictée active... {formattedTime}</span>
          </>
        ) : (
          <>
            <Mic size={12} />
            <span>{hasExistingText ? 'Reprendre la dictée' : 'Dicter (FR/EN)'}</span>
          </>
        )}
      </button>

      {errorMessage && (
        <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-50 border border-amber-200 text-amber-800 text-[10.5px] font-semibold max-w-xs">
          <AlertCircle size={12} className="shrink-0 text-amber-600" />
          <span>{errorMessage}</span>
          <button
            type="button"
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              clearError();
            }}
            className="text-amber-600 hover:text-amber-900 cursor-pointer"
            aria-label="Fermer"
          >
            <X size={11} />
          </button>
        </div>
      )}
    </div>
  );
};

export default VoiceDictationButton;
