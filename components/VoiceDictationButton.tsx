import React, { useState, useEffect, useRef } from 'react';
import { Mic, Square, Trash2, Volume2 } from 'lucide-react';

interface VoiceDictationButtonProps {
  onTranscript: (transcribedText: string) => void;
  onAudioRecorded?: (audioDataUrl: string, durationSec: number, transcript: string) => void;
  currentValue?: string;
  fieldLabel?: string;
  className?: string;
  size?: 'sm' | 'md' | 'lg';
  variant?: 'inline' | 'button';
  appendMode?: boolean;
  enableAudioRecording?: boolean;
}

export const VoiceDictationButton: React.FC<VoiceDictationButtonProps> = ({
  onTranscript,
  onAudioRecorded,
  currentValue = '',
  fieldLabel = '',
  className = '',
  size = 'sm',
  appendMode = true,
  enableAudioRecording = true,
}) => {
  const [isRecording, setIsRecording] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [interimText, setInterimText] = useState('');
  const [recordedAudioUrl, setRecordedAudioUrl] = useState<string | null>(null);
  const [recordedDuration, setRecordedDuration] = useState(0);

  const recognitionRef = useRef<any>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<any>(null);
  const currentValueRef = useRef(currentValue);
  const sessionTranscriptRef = useRef('');
  const elapsedRef = useRef(0);

  useEffect(() => {
    currentValueRef.current = currentValue;
  }, [currentValue]);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
      if (recognitionRef.current) {
        try { recognitionRef.current.stop(); } catch (_) {}
      }
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        try { mediaRecorderRef.current.stop(); } catch (_) {}
      }
      if (streamRef.current) {
        streamRef.current.getTracks().forEach(t => t.stop());
      }
    };
  }, []);

  const formatTimer = (sec: number) => {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  };

  const stopAll = () => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (recognitionRef.current) {
      try { recognitionRef.current.stop(); } catch (_) {}
      recognitionRef.current = null;
    }
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      try { mediaRecorderRef.current.stop(); } catch (_) {}
    } else if (streamRef.current) {
      streamRef.current.getTracks().forEach(t => t.stop());
      streamRef.current = null;
    }
    setIsRecording(false);
    setInterimText('');
  };

  const toggleRecording = async (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();

    if (isRecording) {
      stopAll();
      return;
    }

    const SpeechRecognition =
      typeof window !== 'undefined'
        ? (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition
        : null;
    const hasMediaRecorder =
      typeof window !== 'undefined' &&
      Boolean(navigator.mediaDevices?.getUserMedia) &&
      typeof MediaRecorder !== 'undefined';

    if (!SpeechRecognition && !hasMediaRecorder) {
      alert("L'enregistrement audio et la dictée vocale ne sont pas pris en charge sur ce navigateur.");
      return;
    }

    setRecordedAudioUrl(null);
    setRecordedDuration(0);
    setElapsedSec(0);
    elapsedRef.current = 0;
    sessionTranscriptRef.current = '';
    setInterimText('');
    chunksRef.current = [];

    // 1. Start MediaRecorder for playable audio capture
    if (enableAudioRecording && hasMediaRecorder) {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        streamRef.current = stream;
        const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
          ? 'audio/webm;codecs=opus'
          : MediaRecorder.isTypeSupported('audio/webm')
            ? 'audio/webm'
            : '';
        const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
        mediaRecorderRef.current = recorder;

        recorder.ondataavailable = (ev) => {
          if (ev.data && ev.data.size > 0) chunksRef.current.push(ev.data);
        };

        recorder.onstop = () => {
          stream.getTracks().forEach(t => t.stop());
          streamRef.current = null;
          if (chunksRef.current.length > 0) {
            const blob = new Blob(chunksRef.current, { type: mimeType || 'audio/webm' });
            const reader = new FileReader();
            reader.onloadend = () => {
              const dataUrl = reader.result as string;
              const finalDur = Math.max(1, elapsedRef.current);
              setRecordedAudioUrl(dataUrl);
              setRecordedDuration(finalDur);
              onAudioRecorded?.(dataUrl, finalDur, sessionTranscriptRef.current.trim());
            };
            reader.readAsDataURL(blob);
          }
        };

        recorder.start(250);
      } catch (err: any) {
        if (err?.name === 'NotAllowedError' || err?.name === 'PermissionDeniedError') {
          alert("L'accès au microphone a été refusé. Autorisez le microphone dans votre navigateur pour enregistrer et transcrire.");
          return;
        }
        console.warn('MediaRecorder start warning:', err);
      }
    }

    // 2. Start live French SpeechRecognition transcription in parallel
    if (SpeechRecognition) {
      try {
        const recognition = new SpeechRecognition();
        recognition.lang = 'fr-FR';
        recognition.continuous = true;
        recognition.interimResults = true;
        recognition.maxAlternatives = 1;

        recognition.onresult = (event: any) => {
          let finalChunk = '';
          let interimChunk = '';
          for (let i = event.resultIndex; i < event.results.length; i++) {
            const txt = event.results[i][0]?.transcript || '';
            if (event.results[i].isFinal) {
              finalChunk += txt + ' ';
            } else {
              interimChunk += txt;
            }
          }
          setInterimText(interimChunk.trim());
          const cleanFinal = finalChunk.trim();
          if (cleanFinal) {
            sessionTranscriptRef.current = sessionTranscriptRef.current
              ? `${sessionTranscriptRef.current} ${cleanFinal}`
              : cleanFinal;
            if (appendMode) {
              const prevVal = currentValueRef.current || '';
              const sep = prevVal && !prevVal.endsWith(' ') && !prevVal.endsWith('\n') ? ' ' : '';
              const nextText = prevVal ? `${prevVal}${sep}${cleanFinal}` : cleanFinal;
              currentValueRef.current = nextText;
              onTranscript(nextText);
            } else {
              onTranscript(cleanFinal);
            }
          }
        };

        recognition.onerror = (event: any) => {
          if (event.error === 'not-allowed') {
            alert("L'accès au microphone a été refusé pour la transcription vocale.");
            stopAll();
          }
        };

        recognitionRef.current = recognition;
        recognition.start();
      } catch (err) {
        console.warn('SpeechRecognition start warning:', err);
      }
    }

    setIsRecording(true);
    timerRef.current = setInterval(() => {
      elapsedRef.current += 1;
      setElapsedSec(elapsedRef.current);
    }, 1000);
  };

  const sizeClasses = {
    sm: 'text-[10px] px-2.5 py-1 gap-1.5',
    md: 'text-xs px-3 py-1.5 gap-2',
    lg: 'text-sm px-4 py-2 gap-2.5',
  };

  const iconSizes = { sm: 12, md: 14, lg: 17 };

  return (
    <div className={`inline-flex flex-wrap items-center gap-2 ${className}`}>
      <button
        type="button"
        onClick={toggleRecording}
        className={`inline-flex items-center rounded-xl font-black uppercase tracking-wider select-none cursor-pointer transition-all ${sizeClasses[size]} ${
          isRecording
            ? 'bg-rose-600 hover:bg-rose-700 text-white shadow-md shadow-rose-500/30 ring-2 ring-rose-400/70 border border-rose-400'
            : 'bg-slate-100 hover:bg-blue-50 text-slate-700 hover:text-blue-700 border border-slate-200 shadow-2xs'
        }`}
        title={
          isRecording
            ? 'Arrêter l’enregistrement audio & la transcription'
            : `Enregistrer audio + transcription vocale (${fieldLabel || 'note clinique'})`
        }
      >
        {isRecording ? (
          <>
            <Square size={iconSizes[size]} className="fill-current" />
            <span>Stop • {formatTimer(elapsedSec)}</span>
          </>
        ) : (
          <>
            <Mic size={iconSizes[size]} className="text-rose-500" />
            <span>Audio / Dicter</span>
          </>
        )}
      </button>

      {isRecording && interimText && (
        <span className="text-[11px] italic text-rose-600 bg-rose-50 border border-rose-200 px-2 py-0.5 rounded-lg max-w-xs truncate">
          🎙️ {interimText}...
        </span>
      )}

      {!isRecording && recordedAudioUrl && (
        <div className="inline-flex items-center gap-1.5 bg-blue-50/90 border border-blue-200 rounded-xl px-2 py-1">
          <Volume2 size={13} className="text-blue-600 shrink-0" />
          <audio src={recordedAudioUrl} controls className="h-6 w-40 sm:w-48" />
          <span className="text-[10px] font-mono font-bold text-blue-700 shrink-0">
            {formatTimer(recordedDuration)}
          </span>
          <button
            type="button"
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              setRecordedAudioUrl(null);
              setRecordedDuration(0);
            }}
            className="p-1 text-slate-400 hover:text-rose-600 rounded-md cursor-pointer"
            title="Supprimer l'enregistrement audio"
          >
            <Trash2 size={12} />
          </button>
        </div>
      )}
    </div>
  );
};

export default VoiceDictationButton;
