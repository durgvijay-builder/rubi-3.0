import { useCallback, useEffect, useRef, useState } from 'react';
import {
  LANGUAGE_OPTIONS,
  MISSING_KEY_MESSAGE,
  type LanguagePreference,
  type ProviderStateDto
} from '@rubi/shared';
import { transcribeAudio } from '../lib/api';

export type VoicePhase = 'ready' | 'listening' | 'transcribing' | 'understanding';

interface SpeechRecognitionAlternativeLike {
  transcript: string;
  confidence: number;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  length: number;
  [index: number]: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  results: {
    length: number;
    [index: number]: SpeechRecognitionResultLike;
  };
}

interface SpeechRecognitionErrorEventLike {
  error: string;
}

interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const base64 = result.includes(',') ? result.split(',')[1] : result;
      resolve(base64);
    };
    reader.onerror = () => reject(new Error('Could not read audio recording.'));
    reader.readAsDataURL(blob);
  });
}

export interface VoiceCaptureController {
  phase: VoicePhase;
  setPhase: (p: VoicePhase) => void;
  elapsedSeconds: number;
  transcript: string;
  setTranscript: (t: string) => void;
  confidence: number | null;
  error: string | null;
  missingKeyError: boolean;
  clearError: () => void;
  startListening: (activeStt: ProviderStateDto | null, language: LanguagePreference) => Promise<void>;
  stopListening: () => void;
}

export function useVoiceCapture(onTranscriptReady?: (text: string, confidence: number | null) => void): VoiceCaptureController {
  const [phase, setPhase] = useState<VoicePhase>('ready');
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [transcript, setTranscript] = useState('');
  const [confidence, setConfidence] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [missingKeyError, setMissingKeyError] = useState(false);

  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const browserTranscriptRef = useRef<string>('');
  const browserConfidenceRef = useRef<number | null>(null);
  const onReadyRef = useRef(onTranscriptReady);
  onReadyRef.current = onTranscriptReady;

  useEffect(() => {
    if (phase !== 'listening') {
      setElapsedSeconds(0);
      return;
    }
    const timer = window.setInterval(() => {
      setElapsedSeconds((prev) => prev + 1);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [phase]);

  const cleanupMedia = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    mediaRecorderRef.current = null;
    chunksRef.current = [];
  }, []);

  useEffect(() => {
    return () => {
      recognitionRef.current?.abort();
      cleanupMedia();
    };
  }, [cleanupMedia]);

  const clearError = useCallback(() => {
    setError(null);
    setMissingKeyError(false);
  }, []);

  const startListening = useCallback(
    async (activeStt: ProviderStateDto | null, language: LanguagePreference) => {
      setError(null);
      setMissingKeyError(false);
      setConfidence(null);

      // Hard Rule 3: Missing key check before activating mic for key-required engine
      if (!activeStt || (activeStt.catalog.requiresKey && !activeStt.hasKey)) {
        setMissingKeyError(true);
        setError(MISSING_KEY_MESSAGE);
        setPhase('ready');
        return;
      }

      // Path A: Browser speech (Web Speech API, en-IN / hi-IN)
      if (activeStt.catalog.mode === 'browser') {
        const Ctor = getSpeechRecognitionCtor();
        if (!Ctor) {
          setError('Browser speech is not supported in this browser. Switch to a cloud model or type below.');
          return;
        }
        const langMeta = LANGUAGE_OPTIONS.find((l) => l.id === language) ?? LANGUAGE_OPTIONS[2];
        const recognition = new Ctor();
        recognition.lang = langMeta.bcp47;
        recognition.continuous = true;
        recognition.interimResults = true;
        browserTranscriptRef.current = '';
        browserConfidenceRef.current = null;

        recognition.onresult = (event) => {
          let combined = '';
          let confSum = 0;
          let confCount = 0;
          for (let i = 0; i < event.results.length; i += 1) {
            const alt = event.results[i]?.[0];
            if (alt) {
              combined += `${alt.transcript} `;
              if (typeof alt.confidence === 'number' && alt.confidence > 0) {
                confSum += alt.confidence;
                confCount += 1;
              }
            }
          }
          const clean = combined.trim();
          browserTranscriptRef.current = clean;
          browserConfidenceRef.current = confCount > 0 ? Number((confSum / confCount).toFixed(2)) : null;
          setTranscript(clean);
          setConfidence(browserConfidenceRef.current);
        };

        recognition.onerror = (event) => {
          if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
            setError('Microphone permission was denied. Allow mic access or type below.');
          } else if (event.error === 'no-speech') {
            setError('No speech detected. Try again.');
          } else if (event.error !== 'aborted') {
            setError(`Speech recognition error: ${event.error}`);
          }
          setPhase('ready');
        };

        recognition.onend = () => {
          recognitionRef.current = null;
          const finalText = browserTranscriptRef.current.trim();
          if (!finalText) {
            setError('No speech detected. Try again.');
            setPhase('ready');
            return;
          }
          setTranscript(finalText);
          setPhase('ready');
          onReadyRef.current?.(finalText, browserConfidenceRef.current);
        };

        recognitionRef.current = recognition;
        setTranscript('');
        setPhase('listening');
        try {
          recognition.start();
        } catch (err) {
          setError((err as Error).message);
          setPhase('ready');
        }
        return;
      }

      // Path B: Cloud or Local STT via MediaRecorder -> /api/voice/transcribe
      if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
        setError('Microphone capture is not available in this browser. Type below instead.');
        return;
      }

      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        streamRef.current = stream;
        const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
          ? 'audio/webm;codecs=opus'
          : MediaRecorder.isTypeSupported('audio/webm')
            ? 'audio/webm'
            : '';
        const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
        chunksRef.current = [];

        recorder.ondataavailable = (ev) => {
          if (ev.data.size > 0) chunksRef.current.push(ev.data);
        };

        recorder.onstop = async () => {
          const capturedChunks = [...chunksRef.current];
          const finalMime = recorder.mimeType || 'audio/webm';
          cleanupMedia();

          if (capturedChunks.length === 0) {
            setError('No speech detected. Try again.');
            setPhase('ready');
            return;
          }

          const blob = new Blob(capturedChunks, { type: finalMime });
          if (blob.size < 400) {
            setError('No speech detected. Try again.');
            setPhase('ready');
            return;
          }

          setPhase('transcribing');
          try {
            const audioBase64 = await blobToBase64(blob);
            const result = await transcribeAudio({
              audioBase64,
              mimeType: finalMime,
              language
            });
            setTranscript(result.transcript);
            setConfidence(result.confidence);
            setPhase('ready');
            onReadyRef.current?.(result.transcript, result.confidence);
          } catch (err) {
            const msg = (err as Error).message;
            if (msg === MISSING_KEY_MESSAGE) {
              setMissingKeyError(true);
            }
            setError(msg);
            setPhase('ready');
          }
        };

        mediaRecorderRef.current = recorder;
        setTranscript('');
        setPhase('listening');
        recorder.start();
      } catch {
        cleanupMedia();
        setError('Microphone permission was denied. Allow mic access or type below.');
        setPhase('ready');
      }
    },
    [cleanupMedia]
  );

  const stopListening = useCallback(() => {
    if (recognitionRef.current) {
      recognitionRef.current.stop();
      return;
    }
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
      return;
    }
    setPhase('ready');
  }, []);

  return {
    phase,
    setPhase,
    elapsedSeconds,
    transcript,
    setTranscript,
    confidence,
    error,
    missingKeyError,
    clearError,
    startListening,
    stopListening
  };
}
