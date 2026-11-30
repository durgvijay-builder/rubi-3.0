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

function mergeFloat32(chunks: Float32Array[]): Float32Array {
  const length = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const merged = new Float32Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.length;
  }
  return merged;
}

function downsample(input: Float32Array, fromRate: number, toRate: number): Float32Array {
  if (fromRate === toRate || input.length === 0) return input;
  const ratio = fromRate / toRate;
  const length = Math.max(1, Math.floor(input.length / ratio));
  const output = new Float32Array(length);
  for (let index = 0; index < length; index += 1) {
    const start = Math.floor(index * ratio);
    const end = Math.min(input.length, Math.floor((index + 1) * ratio));
    let sum = 0;
    let count = 0;
    for (let sample = start; sample < end; sample += 1) {
      sum += input[sample] ?? 0;
      count += 1;
    }
    output[index] = count > 0 ? sum / count : 0;
  }
  return output;
}

function encodeWav(samples: Float32Array, sampleRate: number): Blob {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);
  const writeText = (offset: number, text: string): void => {
    for (let index = 0; index < text.length; index += 1) view.setUint8(offset + index, text.charCodeAt(index));
  };
  writeText(0, 'RIFF');
  view.setUint32(4, 36 + samples.length * 2, true);
  writeText(8, 'WAVE');
  writeText(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeText(36, 'data');
  view.setUint32(40, samples.length * 2, true);
  for (let index = 0; index < samples.length; index += 1) {
    const clamped = Math.max(-1, Math.min(1, samples[index] ?? 0));
    view.setInt16(44 + index * 2, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
  }
  return new Blob([buffer], { type: 'audio/wav' });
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
  const pcmStopRef = useRef<(() => void) | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const browserTranscriptRef = useRef<string>('');
  const browserConfidenceRef = useRef<number | null>(null);
  const hadErrorRef = useRef<boolean>(false);
  const userStoppedRef = useRef<boolean>(false);
  const elapsedRef = useRef<number>(0);
  const onReadyRef = useRef(onTranscriptReady);
  onReadyRef.current = onTranscriptReady;

  useEffect(() => {
    elapsedRef.current = elapsedSeconds;
  }, [elapsedSeconds]);

  useEffect(() => {
    if (phase !== 'listening') {
      setElapsedSeconds(0);
      elapsedRef.current = 0;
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
    pcmStopRef.current = null;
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
          setError('Browser speech is not supported in this browser. Switch to a cloud model in Models or type below.');
          return;
        }
        const langMeta = LANGUAGE_OPTIONS.find((l) => l.id === language) ?? LANGUAGE_OPTIONS[2];
        const recognition = new Ctor();
        recognition.lang = langMeta.bcp47;
        recognition.continuous = true;
        recognition.interimResults = true;
        browserTranscriptRef.current = '';
        browserConfidenceRef.current = null;
        hadErrorRef.current = false;
        userStoppedRef.current = false;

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
          hadErrorRef.current = true;
          if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
            setError(
              'Microphone or speech service was blocked by the browser. If using Brave, Brave shields disable cloud speech recognition by default. Please allow access, configure a Cloud STT model (Groq/OpenAI/Deepgram) in Models, or type below.'
            );
          } else if (event.error === 'network') {
            setError(
              'Browser speech recognition service is unreachable. Configure a Cloud STT model (e.g. Groq) in Models or type below.'
            );
          } else if (event.error === 'no-speech') {
            setError('No speech detected. Please speak into your microphone and try again.');
          } else if (event.error !== 'aborted') {
            setError(`Speech recognition error: ${event.error}`);
          }
          setPhase('ready');
        };

        recognition.onend = () => {
          recognitionRef.current = null;
          // If an error already occurred, do not overwrite the specific error message
          if (hadErrorRef.current) {
            setPhase('ready');
            return;
          }
          const finalText = browserTranscriptRef.current.trim();
          if (!finalText) {
            if (!userStoppedRef.current && elapsedRef.current >= 1) {
              setError('No speech detected. Try again.');
            }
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
          hadErrorRef.current = true;
          setError((err as Error).message);
          setPhase('ready');
        }
        return;
      }

      // Path B: Cloud or Local STT. Local models receive raw 16 kHz audio.
      // A compressed browser recording is a poor match for the same speech file.
      if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
        setError('Microphone capture is not available in this browser. Type below instead.');
        return;
      }

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            channelCount: 1,
            echoCancellation: false,
            noiseSuppression: false,
            autoGainControl: false
          }
        });
        streamRef.current = stream;
        const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
          ? 'audio/webm;codecs=opus'
          : MediaRecorder.isTypeSupported('audio/webm')
            ? 'audio/webm'
            : '';
        const useRawAudio = activeStt.catalog.id === 'library-stt' && typeof AudioContext !== 'undefined';
        if (useRawAudio) {
          const audioContext = new AudioContext();
          const source = audioContext.createMediaStreamSource(stream);
          const processor = audioContext.createScriptProcessor(4096, 1, 1);
          const silent = audioContext.createGain();
          silent.gain.value = 0;
          const pcmChunks: Float32Array[] = [];
          processor.onaudioprocess = (event) => {
            pcmChunks.push(new Float32Array(event.inputBuffer.getChannelData(0)));
          };
          source.connect(processor);
          processor.connect(silent);
          silent.connect(audioContext.destination);
          pcmStopRef.current = () => {
            pcmStopRef.current = null;
            processor.disconnect();
            source.disconnect();
            silent.disconnect();
            const sampleRate = audioContext.sampleRate;
            void audioContext.close();
            cleanupMedia();
            const samples = downsample(mergeFloat32(pcmChunks), sampleRate, 16000);
            if (samples.length < 1600) {
              setError('No speech detected. Try again.');
              setPhase('ready');
              return;
            }
            const blob = encodeWav(samples, 16000);
            setPhase('transcribing');
            void blobToBase64(blob)
              .then((audioBase64) => transcribeAudio({ audioBase64, mimeType: 'audio/wav', language }))
              .then((result) => {
                setTranscript(result.transcript);
                setConfidence(result.confidence);
                setPhase('ready');
                onReadyRef.current?.(result.transcript, result.confidence);
              })
              .catch((err: Error) => {
                if (err.message === MISSING_KEY_MESSAGE) setMissingKeyError(true);
                setError(err.message);
                setPhase('ready');
              });
          };
          setTranscript('');
          setPhase('listening');
          return;
        }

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
    userStoppedRef.current = true;
    if (recognitionRef.current) {
      recognitionRef.current.stop();
      return;
    }
    if (pcmStopRef.current) {
      pcmStopRef.current();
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
