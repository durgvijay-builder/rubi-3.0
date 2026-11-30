import {
  findCatalogEntry,
  LANGUAGE_OPTIONS,
  MISSING_KEY_MESSAGE,
  type LanguagePreference,
  type ProviderJob
} from '@rubi/shared';
import { transcribeDownloadedSpeech } from './librarySpeech.js';

export interface ConnectionTestResult {
  ok: boolean;
  message: string;
}

export interface TranscriptionResult {
  transcript: string;
  confidence: number | null;
  providerId: string;
  language: LanguagePreference;
}

async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs = 12_000): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

function cleanBaseUrl(url: string): string {
  return url.replace(/\/+$/, '');
}

/**
 * Performs a real live test request against the chosen provider to validate credentials / reachability.
 */
export async function testProviderConnection(params: {
  job: ProviderJob;
  providerId: string;
  apiKey?: string | null;
  baseUrl?: string | null;
  model?: string | null;
}): Promise<ConnectionTestResult> {
  const entry = findCatalogEntry(params.job, params.providerId);
  if (!entry) {
    return { ok: false, message: `Unknown provider: ${params.providerId}` };
  }

  if (entry.id === 'rules' || entry.mode === 'browser' || entry.id === 'library-stt' || entry.id === 'library-llm') {
    return { ok: true, message: 'Ready' };
  }

  const key = params.apiKey?.trim() || '';
  if (entry.requiresKey && !key) {
    return { ok: false, message: MISSING_KEY_MESSAGE };
  }

  const base = cleanBaseUrl(params.baseUrl || entry.defaultBaseUrl || '');

  try {
    // Local servers: check reachability on /models or root
    if (entry.mode === 'local') {
      if (!base) return { ok: false, message: 'Endpoint URL is required.' };
      const probeUrl = base.replace(/\/(audio\/transcriptions|chat\/completions)$/, '/models');
      const res = await fetchWithTimeout(probeUrl, { method: 'GET' }, 5000);
      if (res.ok || res.status === 404 || res.status === 405) {
        return { ok: true, message: 'Local server reachable.' };
      }
      return { ok: false, message: `Local server responded with HTTP ${res.status}.` };
    }

    if (params.providerId === 'groq' || params.providerId === 'openai' || params.providerId === 'mistral' || params.providerId === 'openrouter' || params.providerId === 'openai-compatible') {
      const url = `${base}/models`;
      const res = await fetchWithTimeout(url, {
        method: 'GET',
        headers: { Authorization: `Bearer ${key}` }
      });
      if (res.ok) return { ok: true, message: 'Connected' };
      const errText = await res.text().catch(() => '');
      return { ok: false, message: extractProviderError(res.status, errText) };
    }

    if (params.providerId === 'deepgram') {
      const res = await fetchWithTimeout(`${base}/projects`, {
        method: 'GET',
        headers: { Authorization: `Token ${key}` }
      });
      if (res.ok) return { ok: true, message: 'Connected' };
      const errText = await res.text().catch(() => '');
      return { ok: false, message: extractProviderError(res.status, errText) };
    }

    if (params.providerId === 'elevenlabs') {
      const res = await fetchWithTimeout(`${base}/user`, {
        method: 'GET',
        headers: { 'xi-api-key': key }
      });
      if (res.ok) return { ok: true, message: 'Connected' };
      const errText = await res.text().catch(() => '');
      return { ok: false, message: extractProviderError(res.status, errText) };
    }

    if (params.providerId === 'gemini') {
      const res = await fetchWithTimeout(`${base}/models?key=${encodeURIComponent(key)}`, {
        method: 'GET'
      });
      if (res.ok) return { ok: true, message: 'Connected' };
      const errText = await res.text().catch(() => '');
      return { ok: false, message: extractProviderError(res.status, errText) };
    }

    if (params.providerId === 'anthropic') {
      const res = await fetchWithTimeout(`${base}/models`, {
        method: 'GET',
        headers: {
          'x-api-key': key,
          'anthropic-version': '2023-06-01'
        }
      });
      if (res.ok) return { ok: true, message: 'Connected' };
      const errText = await res.text().catch(() => '');
      return { ok: false, message: extractProviderError(res.status, errText) };
    }

    if (params.providerId === 'gnani') {
      const res = await fetchWithTimeout(base, {
        method: 'GET',
        headers: { Authorization: `Bearer ${key}` }
      });
      if (res.ok) return { ok: true, message: 'Connected' };
      const errText = await res.text().catch(() => '');
      return { ok: false, message: extractProviderError(res.status, errText) };
    }

    return { ok: false, message: `Unsupported provider test: ${params.providerId}` };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Connection test failed';
    return { ok: false, message };
  }
}

function extractProviderError(status: number, rawBody: string): string {
  try {
    const parsed = JSON.parse(rawBody) as {
      error?: { message?: string } | string;
      message?: string;
      detail?: { message?: string } | string;
    };
    if (typeof parsed.error === 'string') return `HTTP ${status}: ${parsed.error}`;
    if (parsed.error && typeof parsed.error === 'object' && parsed.error.message) {
      return `HTTP ${status}: ${parsed.error.message}`;
    }
    if (typeof parsed.detail === 'string') return `HTTP ${status}: ${parsed.detail}`;
    if (parsed.detail && typeof parsed.detail === 'object' && parsed.detail.message) {
      return `HTTP ${status}: ${parsed.detail.message}`;
    }
    if (parsed.message) return `HTTP ${status}: ${parsed.message}`;
  } catch {
    // plain text fallback
  }
  const snippet = rawBody.trim().slice(0, 180);
  return snippet ? `HTTP ${status}: ${snippet}` : `Provider returned HTTP ${status}`;
}

/**
 * Sends recorded audio to the configured Cloud or Local Speech-to-Text engine.
 */
function supportsWhisperTranslate(providerId: string, model: string): boolean {
  if (providerId === 'local-stt') return true;
  if (providerId === 'openai' && /whisper/i.test(model)) return true;
  if (providerId === 'groq' && /whisper-large-v3/i.test(model)) return true;
  return false;
}

export async function transcribeAudioWithProvider(params: {
  providerId: string;
  apiKey: string | null;
  baseUrl: string | null;
  model: string;
  language: LanguagePreference;
  audioBase64: string;
  mimeType: string;
  translate?: boolean;
}): Promise<TranscriptionResult> {
  const entry = findCatalogEntry('stt', params.providerId);
  if (!entry) throw new Error(`Unknown speech provider: ${params.providerId}`);

  if (entry.requiresKey && !params.apiKey?.trim()) {
    const err = new Error(MISSING_KEY_MESSAGE) as Error & { code?: string };
    err.code = 'MISSING_KEY';
    throw err;
  }

  if (entry.id === 'library-stt') {
    const transcript = await transcribeDownloadedSpeech({
      modelName: params.model,
      language: params.language,
      audio: Buffer.from(params.audioBase64, 'base64'),
      mimeType: params.mimeType
    });
    return {
      transcript,
      confidence: null,
      providerId: params.providerId,
      language: params.language
    };
  }

  const audioBuffer = Buffer.from(params.audioBase64, 'base64');
  const ext = params.mimeType.includes('wav')
    ? 'wav'
    : params.mimeType.includes('ogg')
      ? 'ogg'
      : params.mimeType.includes('mp4')
        ? 'm4a'
        : 'webm';
  const langMeta = LANGUAGE_OPTIONS.find((l) => l.id === params.language) ?? LANGUAGE_OPTIONS[2];
  const base = cleanBaseUrl(params.baseUrl || entry.defaultBaseUrl || '');

  // Deepgram raw binary upload
  if (params.providerId === 'deepgram') {
    const url = `${base}/listen?model=${encodeURIComponent(params.model)}&smart_format=true&language=${encodeURIComponent(langMeta.iso639)}`;
    const res = await fetchWithTimeout(
      url,
      {
        method: 'POST',
        headers: {
          Authorization: `Token ${params.apiKey}`,
          'Content-Type': params.mimeType || 'audio/webm'
        },
        body: audioBuffer
      },
      30_000
    );
    if (!res.ok) {
      throw new Error(extractProviderError(res.status, await res.text().catch(() => '')));
    }
    const data = (await res.json()) as {
      results?: { channels?: Array<{ alternatives?: Array<{ transcript?: string; confidence?: number }> }> };
    };
    const alt = data.results?.channels?.[0]?.alternatives?.[0];
    return {
      transcript: (alt?.transcript || '').trim(),
      confidence: typeof alt?.confidence === 'number' ? alt.confidence : null,
      providerId: params.providerId,
      language: params.language
    };
  }

  // ElevenLabs Scribe multipart upload
  if (params.providerId === 'elevenlabs') {
    const form = new FormData();
    form.append('file', new Blob([audioBuffer], { type: params.mimeType }), `capture.${ext}`);
    form.append('model_id', params.model);
    if (params.language !== 'hinglish') {
      form.append('language_code', langMeta.iso639);
    }
    const res = await fetchWithTimeout(
      `${base}/speech-to-text`,
      {
        method: 'POST',
        headers: { 'xi-api-key': params.apiKey || '' },
        body: form
      },
      30_000
    );
    if (!res.ok) {
      throw new Error(extractProviderError(res.status, await res.text().catch(() => '')));
    }
    const data = (await res.json()) as { text?: string };
    return {
      transcript: (data.text || '').trim(),
      confidence: null,
      providerId: params.providerId,
      language: params.language
    };
  }

  // OpenAI-compatible multipart upload (Groq, OpenAI, Mistral, Gnani Prisma, Local STT)
  const wantTranslate =
    params.translate === true && supportsWhisperTranslate(params.providerId, params.model);
  let modelName = params.model;
  // Groq translations require whisper-large-v3 (turbo has no translation support).
  if (wantTranslate && params.providerId === 'groq' && /turbo/i.test(modelName)) {
    modelName = 'whisper-large-v3';
  }

  let endpoint: string;
  if (params.providerId === 'local-stt') {
    endpoint = wantTranslate
      ? base.replace(/\/audio\/transcriptions\/?$/i, '/audio/translations')
      : base;
  } else {
    endpoint = wantTranslate ? `${base}/audio/translations` : `${base}/audio/transcriptions`;
  }

  const form = new FormData();
  form.append('file', new Blob([audioBuffer], { type: params.mimeType }), `capture.${ext}`);
  form.append('model', modelName);
  if (!wantTranslate && params.language !== 'hinglish') {
    form.append('language', langMeta.iso639);
  }
  if (wantTranslate) {
    form.append('language', 'en');
  }
  form.append(
    'prompt',
    wantTranslate
      ? 'Translate spoken English, Hindi, or Hinglish task planning speech into clear English.'
      : 'Transcribe natural English, Hindi, or Hinglish task planning speech accurately.'
  );

  const headers: Record<string, string> = {};
  if (params.apiKey?.trim()) {
    headers.Authorization = `Bearer ${params.apiKey.trim()}`;
  }

  const res = await fetchWithTimeout(
    endpoint,
    {
      method: 'POST',
      headers,
      body: form
    },
    30_000
  );
  if (!res.ok) {
    throw new Error(extractProviderError(res.status, await res.text().catch(() => '')));
  }
  const data = (await res.json()) as { text?: string };
  return {
    transcript: (data.text || '').trim(),
    confidence: null,
    providerId: params.providerId,
    language: params.language
  };
}
