import React, { useState } from 'react';
import { Mic, Square, Check, AlertCircle, X } from 'lucide-react';
import { useClinicalDictation } from '../../hooks/useClinicalDictation';

interface VoiceNoteRecorderProps {
  /** Text-only callback: audioUrl is always empty string (no raw audio stored). */
  onSaveVoiceNote: (audioUrl: string, durationSec: number, transcript: string) => void;
  onCancel?: () => void;
  disabled?: boolean;
  initialText?: string;
}

/**
 * Legacy-compatible wrapper refactored to strict text-only live dictation.
 * Never records raw audio blobs or renders <audio> players; appends cleanly on restart.
 */
export const VoiceNoteRecorder: React.FC<VoiceNoteRecorderProps> = ({
  onSaveVoiceNote,
  onCancel,
  disabled = false,
  initialText = '',
}) => {
  const [text, setText] = useState(initialText);
  const {
    isRecording,
    elapsedSec,
    formattedTime,
    errorMessage,
    hasExistingText,
    clearError,
    stop,
    toggle,
  } = useClinicalDictation({ value: text, onChange: setText });

  const handleConfirm = () => {
    if (isRecording) stop();
    const cleaned = text.trim();
    if (!cleaned) return;
    onSaveVoiceNote('', elapsedSec, cleaned);
  };

  return (
    <div className="space-y-2.5 p-3.5 rounded-2xl border border-slate-200 bg-slate-50/80">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-[11px] font-black uppercase tracking-wider text-slate-600">
          Dictée Clinique (Texte Uniquement)
        </span>
        <button
          type="button"
          disabled={disabled}
          onClick={toggle}
          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold border transition-all cursor-pointer ${
            isRecording
              ? 'bg-rose-600 text-white border-rose-500'
              : 'bg-blue-600 hover:bg-blue-700 text-white border-blue-600'
          }`}
        >
          {isRecording ? (
            <>
              <span className="w-2 h-2 rounded-full bg-white animate-pulse" />
              <Square size={12} className="fill-current" />
              <span>Dictée active... {formattedTime}</span>
            </>
          ) : (
            <>
              <Mic size={13} />
              <span>{hasExistingText ? 'Reprendre la dictée' : 'Démarrer la dictée'}</span>
            </>
          )}
        </button>
      </div>

      {errorMessage && (
        <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-amber-50 border border-amber-200 text-amber-800 text-xs font-semibold">
          <span className="flex items-center gap-1.5">
            <AlertCircle size={13} className="shrink-0" />
            <span>{errorMessage}</span>
          </span>
          <button type="button" onClick={clearError} className="cursor-pointer">
            <X size={12} />
          </button>
        </div>
      )}

      <textarea
        rows={3}
        value={text}
        disabled={disabled}
        onChange={(e) => setText(e.target.value)}
        placeholder="Le texte dicté apparaît ici en temps réel et reste entièrement modifiable..."
        className={`w-full p-3 bg-white border rounded-xl text-xs font-medium text-slate-900 outline-none ${
          isRecording ? 'border-rose-400 ring-2 ring-rose-500/20' : 'border-slate-200 focus:border-blue-500'
        }`}
      />

      <div className="flex justify-end gap-2">
        {onCancel && (
          <button
            type="button"
            onClick={() => {
              if (isRecording) stop();
              onCancel();
            }}
            className="px-3 py-1.5 rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-200/70 cursor-pointer"
          >
            Annuler
          </button>
        )}
        <button
          type="button"
          disabled={disabled || !text.trim()}
          onClick={handleConfirm}
          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold cursor-pointer"
        >
          <Check size={13} />
          <span>Appliquer le texte</span>
        </button>
      </div>
    </div>
  );
};

export default VoiceNoteRecorder;
