import { useState, useEffect, useRef, useCallback } from 'react';

export interface UseClinicalDictationOptions {
  value: string;
  onChange: (nextValue: string) => void;
  lang?: string;
}

export interface UseClinicalDictationResult {
  isRecording: boolean;
  isTranscribing: boolean;
  isSupported: boolean;
  activeLang: 'fr-FR' | 'en-US';
  setActiveLang: (next: 'fr-FR' | 'en-US') => void;
  audioLevel: number;
  elapsedSec: number;
  formattedTime: string;
  errorMessage: string | null;
  engineLabel: string | null;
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
  const initialLang: 'fr-FR' | 'en-US' = String(lang).toLowerCase().startsWith('en')
    ? 'en-US'
    : 'fr-FR';
  const [activeLang, setActiveLangState] = useState<'fr-FR' | 'en-US'>(initialLang);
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
  const userStoppedRef = useRef<boolean>(true);
  const activeLangRef = useRef<'fr-FR' | 'en-US'>(initialLang);

  useEffect(() => {
    latestValueRef.current = value || '';
  }, [value]);

  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

  const setActiveLang = useCallback((next: 'fr-FR' | 'en-US') => {
    activeLangRef.current = next;
    setActiveLangState(next);
  }, []);

  const isSupported =
    typeof window !== 'undefined' &&
    Boolean((window as any).SpeechRecognition || (window as any).webkitSpeechRecognition);

  const cleanupTimers = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const stop = useCallback(() => {
    userStoppedRef.current = true;
    cleanupTimers();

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

    // Reset session buffers so next restart appends cleanly without duplication
    finalizedSessionRef.current = '';
    interimSessionRef.current = '';

    if (recognitionRef.current) {
      const rec = recognitionRef.current;
      recognitionRef.current = null;
      try {
        rec.onstart = null;
        rec.onresult = null;
        rec.onerror = null;
        rec.onend = null;
        rec.stop();
      } catch {
        // Ignore already stopped
      }
    }

    setIsRecording(false);
  }, [cleanupTimers]);

  const launchRecognitionSession = useCallback(
    (targetLang: 'fr-FR' | 'en-US') => {
      const SpeechRecognitionCtor =
        (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
      if (!SpeechRecognitionCtor) return;

      const recognition = new SpeechRecognitionCtor();
      recognition.lang = targetLang;
      recognition.continuous = true;
      recognition.interimResults = true;
      recognition.maxAlternatives = 1;

      recognition.onstart = () => {
        if (userStoppedRef.current) return;
        setIsRecording(true);
      };

      recognition.onresult = (event: any) => {
        if (userStoppedRef.current) return;

        let sessionFinal = '';
        let sessionInterim = '';
        for (let i = 0; i < event.results.length; i++) {
          const res = event.results[i];
          const text = String(res?.[0]?.transcript || '').trim();
          if (!text) continue;
          if (res.isFinal) {
            sessionFinal = sessionFinal ? `${sessionFinal} ${text}` : text;
          } else {
            sessionInterim = sessionInterim ? `${sessionInterim} ${text}` : text;
          }
        }

        finalizedSessionRef.current = sessionFinal;
        interimSessionRef.current = sessionInterim;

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
          setErrorMessage('Aucun microphone actif détecté sur cet appareil.');
          stop();
        } else if (errCode === 'network') {
          setErrorMessage(
            "Erreur réseau du moteur vocal du navigateur. Vérifiez votre connexion Internet."
          );
          stop();
        }
        // Ignore benign 'no-speech' / 'aborted' — onend auto-restarts seamlessly
      };

      recognition.onend = () => {
        if (userStoppedRef.current) return;

        // Browser ended recognition after a pause: lock in spoken text to prefixRef and keep listening
        const committedSoFar = combineDictationText(
          prefixRef.current,
          finalizedSessionRef.current,
          interimSessionRef.current
        );
        if (committedSoFar !== latestValueRef.current) {
          latestValueRef.current = committedSoFar;
          onChangeRef.current(committedSoFar);
        }
        prefixRef.current = committedSoFar;
        finalizedSessionRef.current = '';
        interimSessionRef.current = '';

        try {
          launchRecognitionSession(activeLangRef.current);
        } catch {
          stop();
        }
      };

      recognitionRef.current = recognition;
      recognition.start();
    },
    [stop]
  );

  const start = useCallback(() => {
    setErrorMessage(null);

    if (!isSupported) {
      setErrorMessage(
        "La dictée vocale temps réel n'est pas prise en charge par ce navigateur (utilisez Chrome ou Edge)."
      );
      return;
    }

    // Lock in the field's exact current text (including any manual edits) as immutable prefix
    prefixRef.current = latestValueRef.current || '';
    finalizedSessionRef.current = '';
    interimSessionRef.current = '';
    userStoppedRef.current = false;
    setElapsedSec(0);
    setIsRecording(true);

    try {
      // Do NOT call getUserMedia beforehand — lets SpeechRecognition claim the mic directly with 0ms latency
      launchRecognitionSession(activeLangRef.current);

      cleanupTimers();
      timerRef.current = window.setInterval(() => {
        setElapsedSec((prev) => prev + 1);
      }, 1000);
    } catch {
      setErrorMessage("Impossible de démarrer la dictée vocale. Vérifiez vos permissions micro.");
      stop();
    }
  }, [isSupported, launchRecognitionSession, cleanupTimers, stop]);

  const toggle = useCallback(() => {
    if (isRecording) {
      stop();
    } else {
      start();
    }
  }, [isRecording, start, stop]);

  useEffect(() => {
    return () => {
      userStoppedRef.current = true;
      cleanupTimers();
      if (recognitionRef.current) {
        try {
          recognitionRef.current.onstart = null;
          recognitionRef.current.onresult = null;
          recognitionRef.current.onerror = null;
          recognitionRef.current.onend = null;
          recognitionRef.current.stop();
        } catch {}
        recognitionRef.current = null;
      }
    };
  }, [cleanupTimers]);

  const mins = Math.floor(elapsedSec / 60);
  const secs = elapsedSec % 60;
  const formattedTime = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;

  return {
    isRecording,
    isTranscribing: false,
    isSupported,
    activeLang,
    setActiveLang,
    audioLevel: 0,
    elapsedSec,
    formattedTime,
    errorMessage,
    engineLabel: 'Temps réel',
    hasExistingText: Boolean((value || '').trim().length > 0),
    clearError: () => setErrorMessage(null),
    start,
    stop,
    toggle,
  };
}

export default useClinicalDictation;
