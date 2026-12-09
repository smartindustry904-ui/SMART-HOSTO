import { useState, useEffect, useRef, useCallback } from 'react';

export interface UseClinicalDictationOptions {
  value: string;
  onChange: (nextValue: string) => void;
  lang?: string;
}

export interface UseClinicalDictationResult {
  isRecording: boolean;
  isSupported: boolean;
  elapsedSec: number;
  formattedTime: string;
  errorMessage: string | null;
  hasExistingText: boolean;
  clearError: () => void;
  start: () => void;
  stop: () => void;
  toggle: () => void;
}

/**
 * Joins existing field prefix with newly finalized & interim speech segments without
 * duplicating or wiping prior text, inserting a single space only when needed.
 */
export function combineDictationText(
  prefix: string,
  finalizedSession: string,
  interimSegment: string
): string {
  const spokenParts = [finalizedSession.trim(), interimSegment.trim()].filter(Boolean);
  const spoken = spokenParts.join(' ');
  if (!spoken) return prefix;
  if (!prefix) return spoken;
  const needsSpace = !/\s$/.test(prefix);
  return `${prefix}${needsSpace ? ' ' : ''}${spoken}`;
}

export function useClinicalDictation({
  value,
  onChange,
  lang = 'fr-FR',
}: UseClinicalDictationOptions): UseClinicalDictationResult {
  const [isRecording, setIsRecording] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const recognitionRef = useRef<any>(null);
  const timerRef = useRef<number | null>(null);

  // Always holds the latest controlled textarea value (including manual user edits)
  const latestValueRef = useRef<string>(value || '');
  const onChangeRef = useRef(onChange);

  // Per-session dictation buffers (reset cleanly on stop/start, never wiping prefix)
  const prefixRef = useRef<string>('');
  const finalizedSessionRef = useRef<string>('');
  const interimSessionRef = useRef<string>('');
  const isStoppingRef = useRef<boolean>(false);

  useEffect(() => {
    latestValueRef.current = value || '';
  }, [value]);

  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

  const isSupported =
    typeof window !== 'undefined' &&
    Boolean((window as any).SpeechRecognition || (window as any).webkitSpeechRecognition);

  const cleanupTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const stop = useCallback(() => {
    isStoppingRef.current = true;
    cleanupTimer();

    // Commit any remaining finalized + interim speech into the controlled text field
    if (finalizedSessionRef.current || interimSessionRef.current) {
      const committed = combineDictationText(
        prefixRef.current,
        finalizedSessionRef.current,
        interimSessionRef.current
      );
      latestValueRef.current = committed;
      onChangeRef.current(committed);
    }

    // Reset internal session buffers so next restart appends cleanly without duplication
    finalizedSessionRef.current = '';
    interimSessionRef.current = '';

    if (recognitionRef.current) {
      const rec = recognitionRef.current;
      recognitionRef.current = null;
      try {
        rec.onresult = null;
        rec.onerror = null;
        rec.onend = null;
        rec.stop();
      } catch {
        // Ignore already-stopped recognition
      }
    }

    setIsRecording(false);
  }, [cleanupTimer]);

  const start = useCallback(() => {
    setErrorMessage(null);

    if (!isSupported) {
      setErrorMessage(
        "La dictée vocale n'est pas prise en charge par ce navigateur (utilisez Chrome ou Edge)."
      );
      return;
    }

    const SpeechRecognitionCtor =
      (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;

    // Lock in the field's exact current text (including any manual edits) as the immutable prefix
    prefixRef.current = latestValueRef.current || '';
    finalizedSessionRef.current = '';
    interimSessionRef.current = '';
    isStoppingRef.current = false;
    setElapsedSec(0);

    try {
      const recognition = new SpeechRecognitionCtor();
      recognition.lang = lang;
      recognition.continuous = true;
      recognition.interimResults = true;
      recognition.maxAlternatives = 1;

      recognition.onresult = (event: any) => {
        if (isStoppingRef.current) return;
        let interim = '';
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const res = event.results[i];
          const text = String(res?.[0]?.transcript || '').trim();
          if (!text) continue;
          if (res.isFinal) {
            finalizedSessionRef.current = finalizedSessionRef.current
              ? `${finalizedSessionRef.current} ${text}`
              : text;
          } else {
            interim = interim ? `${interim} ${text}` : text;
          }
        }

        interimSessionRef.current = interim;
        const liveCombined = combineDictationText(
          prefixRef.current,
          finalizedSessionRef.current,
          interimSessionRef.current
        );
        latestValueRef.current = liveCombined;
        onChangeRef.current(liveCombined);
      };

      recognition.onerror = (event: any) => {
        const errCode = String(event?.error || '');
        if (errCode === 'not-allowed' || errCode === 'service-not-allowed') {
          setErrorMessage(
            "Accès au microphone refusé. Autorisez le microphone dans les paramètres du navigateur."
          );
          stop();
        } else if (errCode === 'audio-capture') {
          setErrorMessage('Aucun microphone détecté sur cet appareil.');
          stop();
        } else if (errCode === 'network') {
          setErrorMessage('Service de reconnaissance vocale momentanément indisponible.');
          stop();
        }
        // Ignore benign 'no-speech' / 'aborted' events
      };

      recognition.onend = () => {
        // If browser ended session unexpectedly (e.g. silence timeout) while user hasn't clicked Stop,
        // lock in text cleanly and stop without losing or duplicating content.
        if (!isStoppingRef.current) {
          stop();
        }
      };

      recognitionRef.current = recognition;
      recognition.start();
      setIsRecording(true);

      cleanupTimer();
      timerRef.current = window.setInterval(() => {
        setElapsedSec((prev) => prev + 1);
      }, 1000);
    } catch {
      setErrorMessage("Impossible de démarrer le microphone. Vérifiez vos permissions.");
      stop();
    }
  }, [isSupported, lang, stop, cleanupTimer]);

  const toggle = useCallback(() => {
    if (isRecording) {
      stop();
    } else {
      start();
    }
  }, [isRecording, start, stop]);

  useEffect(() => {
    return () => {
      cleanupTimer();
      if (recognitionRef.current) {
        try {
          recognitionRef.current.onresult = null;
          recognitionRef.current.onerror = null;
          recognitionRef.current.onend = null;
          recognitionRef.current.stop();
        } catch {
          // Ignore
        }
        recognitionRef.current = null;
      }
    };
  }, [cleanupTimer]);

  const mins = Math.floor(elapsedSec / 60);
  const secs = elapsedSec % 60;
  const formattedTime = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;

  return {
    isRecording,
    isSupported,
    elapsedSec,
    formattedTime,
    errorMessage,
    hasExistingText: Boolean((value || '').trim().length > 0),
    clearError: () => setErrorMessage(null),
    start,
    stop,
    toggle,
  };
}

export default useClinicalDictation;
