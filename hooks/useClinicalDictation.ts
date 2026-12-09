import { useState, useEffect, useRef, useCallback } from 'react';
import { getApiUrl } from '../src/utils/apiConfig';

export interface UseClinicalDictationOptions {
  value: string;
  onChange: (nextValue: string) => void;
  lang?: string;
}

export interface UseClinicalDictationResult {
  isRecording: boolean;
  isTranscribing: boolean;
  isSupported: boolean;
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

/** Downsample Float32 PCM chunks to 16kHz mono 16-bit WAV base64 (compact & universally accepted by Speech LLMs). */
function encodePcmChunksToWavBase64(chunks: Float32Array[], sourceSampleRate: number): string {
  const totalLen = chunks.reduce((acc, c) => acc + c.length, 0);
  if (totalLen === 0) return '';

  const merged = new Float32Array(totalLen);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.length;
  }

  const targetRate = 16000;
  let samples: Float32Array;
  if (sourceSampleRate > targetRate) {
    const ratio = sourceSampleRate / targetRate;
    const newLen = Math.max(1, Math.round(merged.length / ratio));
    samples = new Float32Array(newLen);
    for (let i = 0; i < newLen; i++) {
      const start = Math.floor(i * ratio);
      const end = Math.min(merged.length, Math.floor((i + 1) * ratio));
      let sum = 0;
      let count = 0;
      for (let j = start; j < end; j++) {
        sum += merged[j];
        count++;
      }
      samples[i] = count > 0 ? sum / count : 0;
    }
  } else {
    samples = merged;
  }

  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);

  const writeStr = (pos: number, s: string) => {
    for (let i = 0; i < s.length; i++) {
      view.setUint8(pos + i, s.charCodeAt(i));
    }
  };

  const sampleRate = sourceSampleRate > targetRate ? targetRate : sourceSampleRate;
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + samples.length * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // byte rate
  view.setUint16(32, 2, true); // block align
  view.setUint16(34, 16, true); // 16-bit
  writeStr(36, 'data');
  view.setUint32(40, samples.length * 2, true);

  let dataOffset = 44;
  for (let i = 0; i < samples.length; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(dataOffset, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
    dataOffset += 2;
  }

  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

export function useClinicalDictation({
  value,
  onChange,
  lang = 'auto',
}: UseClinicalDictationOptions): UseClinicalDictationResult {
  const [isRecording, setIsRecording] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [audioLevel, setAudioLevel] = useState(0);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [engineLabel, setEngineLabel] = useState<string | null>(null);

  // Web Audio in-memory capture refs (discarded immediately after transcription)
  const streamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const sourceNodeRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const pcmChunksRef = useRef<Float32Array[]>([]);
  const sampleRateRef = useRef<number>(16000);

  // Optional silent Web Speech live preview refs
  const recognitionRef = useRef<any>(null);
  const timerRef = useRef<number | null>(null);

  // Always holds the latest controlled textarea value (including manual user edits)
  const latestValueRef = useRef<string>(value || '');
  const onChangeRef = useRef(onChange);

  // Per-session dictation buffers (reset cleanly on stop/start, never wiping prefix)
  const prefixRef = useRef<string>('');
  const webSpeechFinalRef = useRef<string>('');
  const webSpeechInterimRef = useRef<string>('');
  const userStoppedRef = useRef<boolean>(true);
  const activeLangRef = useRef<string>(lang);

  useEffect(() => {
    latestValueRef.current = value || '';
  }, [value]);

  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

  useEffect(() => {
    activeLangRef.current = lang;
  }, [lang]);

  const isSupported =
    typeof navigator !== 'undefined' &&
    Boolean(
      navigator.mediaDevices?.getUserMedia ||
        (typeof window !== 'undefined' &&
          ((window as any).SpeechRecognition || (window as any).webkitSpeechRecognition))
    );

  const cleanupTimers = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const releaseMicrophone = useCallback(() => {
    if (processorRef.current) {
      try {
        processorRef.current.onaudioprocess = null;
        processorRef.current.disconnect();
      } catch {}
      processorRef.current = null;
    }
    if (sourceNodeRef.current) {
      try {
        sourceNodeRef.current.disconnect();
      } catch {}
      sourceNodeRef.current = null;
    }
    if (audioCtxRef.current) {
      try {
        audioCtxRef.current.close();
      } catch {}
      audioCtxRef.current = null;
    }
    if (streamRef.current) {
      try {
        streamRef.current.getTracks().forEach((t) => t.stop());
      } catch {}
      streamRef.current = null;
    }
    setAudioLevel(0);
  }, []);

  const stopOptionalWebSpeech = useCallback(() => {
    if (recognitionRef.current) {
      const rec = recognitionRef.current;
      recognitionRef.current = null;
      try {
        rec.onstart = null;
        rec.onresult = null;
        rec.onerror = null;
        rec.onend = null;
        rec.stop();
      } catch {}
    }
  }, []);

  const stop = useCallback(async () => {
    if (userStoppedRef.current) return;
    userStoppedRef.current = true;
    cleanupTimers();
    stopOptionalWebSpeech();

    // Grab in-memory PCM samples and immediately release the microphone + discard raw buffers
    const capturedChunks = pcmChunksRef.current;
    const capturedRate = sampleRateRef.current;
    pcmChunksRef.current = [];
    releaseMicrophone();
    setIsRecording(false);

    const webSpeechFallback = [webSpeechFinalRef.current.trim(), webSpeechInterimRef.current.trim()]
      .filter(Boolean)
      .join(' ')
      .trim();
    webSpeechFinalRef.current = '';
    webSpeechInterimRef.current = '';

    // If we captured audio, transcribe with NVIDIA Nemotron 3.5 Transcribe (Bilingual FR + EN)
    if (capturedChunks.length > 0) {
      const wavBase64 = encodePcmChunksToWavBase64(capturedChunks, capturedRate);
      if (wavBase64 && wavBase64.length > 200) {
        setIsTranscribing(true);
        try {
          let localNvidiaKey = '';
          let localGeminiKey = '';
          try {
            localNvidiaKey = localStorage.getItem('smart_hosto_nvidia_key') || '';
            localGeminiKey = localStorage.getItem('smart_hosto_gemini_key') || '';
          } catch {}

          const resp = await fetch(getApiUrl('/api/ai/transcribe'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              audioBase64: wavBase64,
              mimeType: 'audio/wav',
              format: 'wav',
              lang: activeLangRef.current || 'auto',
              ...(localNvidiaKey ? { nvidiaApiKey: localNvidiaKey } : {}),
              ...(localGeminiKey ? { geminiApiKey: localGeminiKey } : {}),
            }),
          });

          if (resp.ok) {
            const data = await resp.json();
            const aiText = String(data?.text || '').trim();
            if (aiText) {
              const committed = combineDictationText(prefixRef.current, aiText, '');
              latestValueRef.current = committed;
              onChangeRef.current(committed);
              setEngineLabel(
                data?.engine === 'gemini-audio-fallback'
                  ? 'IA Audio (FR/EN)'
                  : 'Nemotron Transcribe (FR/EN)'
              );
              setErrorMessage(null);
              setIsTranscribing(false);
              return;
            }
            if (webSpeechFallback) {
              const committed = combineDictationText(prefixRef.current, webSpeechFallback, '');
              latestValueRef.current = committed;
              onChangeRef.current(committed);
              setIsTranscribing(false);
              return;
            }
            setErrorMessage("Aucune parole intelligible détectée. Parlez plus près du micro et réessayez.");
            setIsTranscribing(false);
            return;
          }

          // Backend returned an error: fall back cleanly to any Web Speech text if present
          if (webSpeechFallback) {
            const committed = combineDictationText(prefixRef.current, webSpeechFallback, '');
            latestValueRef.current = committed;
            onChangeRef.current(committed);
            setIsTranscribing(false);
            return;
          }

          const errPayload = await resp.json().catch(() => ({}));
          setErrorMessage(
            errPayload?.message ||
              "La transcription IA n'a pas pu aboutir. Vérifiez votre connexion Internet et réessayez."
          );
        } catch {
          if (webSpeechFallback) {
            const committed = combineDictationText(prefixRef.current, webSpeechFallback, '');
            latestValueRef.current = committed;
            onChangeRef.current(committed);
          } else {
            setErrorMessage(
              "Connexion au moteur de transcription IA impossible (mode hors-ligne ou réseau interrompu)."
            );
          }
        } finally {
          setIsTranscribing(false);
        }
        return;
      }
    }

    // Fallback if only Web Speech ran
    if (webSpeechFallback) {
      const committed = combineDictationText(prefixRef.current, webSpeechFallback, '');
      latestValueRef.current = committed;
      onChangeRef.current(committed);
    }
  }, [cleanupTimers, releaseMicrophone, stopOptionalWebSpeech]);

  const startOptionalWebSpeech = useCallback(() => {
    const SpeechRecognitionCtor =
      typeof window !== 'undefined' &&
      ((window as any).SpeechRecognition || (window as any).webkitSpeechRecognition);
    if (!SpeechRecognitionCtor) return;

    try {
      const recognition = new SpeechRecognitionCtor();
      recognition.lang = activeLangRef.current === 'auto' ? 'fr-FR' : activeLangRef.current;
      recognition.continuous = true;
      recognition.interimResults = true;
      recognition.maxAlternatives = 1;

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
        webSpeechFinalRef.current = sessionFinal;
        webSpeechInterimRef.current = sessionInterim;

        const livePreview = combineDictationText(
          prefixRef.current,
          webSpeechFinalRef.current,
          webSpeechInterimRef.current
        );
        latestValueRef.current = livePreview;
        onChangeRef.current(livePreview);
      };

      // Silently ignore Web Speech errors — NVIDIA Nemotron AI transcription is the primary engine
      recognition.onerror = () => {};
      recognition.onend = () => {};

      recognitionRef.current = recognition;
      recognition.start();
    } catch {
      // Optional live preview unavailable; AI recording still works
    }
  }, []);

  const start = useCallback(async () => {
    if (isTranscribing) return;
    setErrorMessage(null);

    if (!isSupported) {
      setErrorMessage("Le microphone n'est pas pris en charge sur cet appareil.");
      return;
    }

    // Lock in the field's exact current text (including any manual edits) as the immutable prefix
    prefixRef.current = latestValueRef.current || '';
    webSpeechFinalRef.current = '';
    webSpeechInterimRef.current = '';
    pcmChunksRef.current = [];
    userStoppedRef.current = false;
    setElapsedSec(0);

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      streamRef.current = stream;

      const AudioCtxCtor =
        (window as any).AudioContext || (window as any).webkitAudioContext;
      const audioCtx: AudioContext = new AudioCtxCtor();
      audioCtxRef.current = audioCtx;
      sampleRateRef.current = audioCtx.sampleRate || 16000;

      const sourceNode = audioCtx.createMediaStreamSource(stream);
      sourceNodeRef.current = sourceNode;

      const processor = audioCtx.createScriptProcessor(4096, 1, 1);
      processorRef.current = processor;

      processor.onaudioprocess = (e: AudioProcessingEvent) => {
        if (userStoppedRef.current) return;
        const input = e.inputBuffer.getChannelData(0);
        // Copy buffer into memory (discarded immediately on stop)
        pcmChunksRef.current.push(new Float32Array(input));

        // Compute normalized RMS level for live voice feedback indicator
        let sumSq = 0;
        for (let i = 0; i < input.length; i += 8) {
          sumSq += input[i] * input[i];
        }
        const rms = Math.sqrt(sumSq / (input.length / 8));
        setAudioLevel(Math.min(1, rms * 6));
      };

      sourceNode.connect(processor);
      processor.connect(audioCtx.destination);

      // Start optional silent live preview if available
      startOptionalWebSpeech();

      setIsRecording(true);
      cleanupTimers();
      timerRef.current = window.setInterval(() => {
        setElapsedSec((prev) => prev + 1);
      }, 1000);
    } catch (err: any) {
      userStoppedRef.current = true;
      releaseMicrophone();
      if (err?.name === 'NotAllowedError' || err?.name === 'PermissionDeniedError') {
        setErrorMessage(
          "Accès au microphone refusé. Autorisez le microphone dans les paramètres du navigateur."
        );
      } else if (err?.name === 'NotFoundError' || err?.name === 'DevicesNotFoundError') {
        setErrorMessage('Aucun microphone détecté sur cet appareil.');
      } else {
        setErrorMessage("Impossible d'accéder au microphone. Vérifiez qu'il n'est pas utilisé par une autre application.");
      }
    }
  }, [isSupported, isTranscribing, cleanupTimers, releaseMicrophone, startOptionalWebSpeech]);

  const toggle = useCallback(() => {
    if (isTranscribing) return;
    if (isRecording) {
      stop();
    } else {
      start();
    }
  }, [isRecording, isTranscribing, start, stop]);

  useEffect(() => {
    return () => {
      userStoppedRef.current = true;
      cleanupTimers();
      stopOptionalWebSpeech();
      pcmChunksRef.current = [];
      releaseMicrophone();
    };
  }, [cleanupTimers, releaseMicrophone, stopOptionalWebSpeech]);

  const mins = Math.floor(elapsedSec / 60);
  const secs = elapsedSec % 60;
  const formattedTime = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;

  return {
    isRecording,
    isTranscribing,
    isSupported,
    audioLevel,
    elapsedSec,
    formattedTime,
    errorMessage,
    engineLabel,
    hasExistingText: Boolean((value || '').trim().length > 0),
    clearError: () => setErrorMessage(null),
    start,
    stop,
    toggle,
  };
}

export default useClinicalDictation;
