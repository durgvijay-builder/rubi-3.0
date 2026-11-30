export type ProviderJob = 'stt' | 'llm';
export type ProviderMode = 'cloud' | 'local' | 'browser';
export type LanguagePreference = 'english' | 'hindi' | 'hinglish';

export interface ProviderCatalogEntry {
  id: string;
  job: ProviderJob;
  mode: ProviderMode;
  name: string;
  monogram: string;
  requiresKey: boolean;
  supportsCustomUrl?: boolean;
  defaultBaseUrl?: string;
  defaultModel: string;
  models: string[];
  getKeyUrl?: string;
  envKeyName?: string;
  note?: string;
  runtimeLabel?: string;
}

export type ProviderStatusLabel =
  | 'Needs key'
  | 'Connected'
  | 'In use'
  | 'Not downloaded'
  | 'Not connected'
  | 'Not reachable'
  | 'Optional'
  | 'Ready';

export interface ProviderStateDto {
  catalog: ProviderCatalogEntry;
  status: ProviderStatusLabel;
  isActive: boolean;
  isConnected: boolean;
  hasKey: boolean;
  maskedKey: string | null;
  model: string;
  language: LanguagePreference;
  baseUrl: string | null;
  lastError: string | null;
  lastTestedAt: string | null;
}

export interface ModelsOverviewDto {
  stt: ProviderStateDto[];
  llm: ProviderStateDto[];
  activeStt: ProviderStateDto | null;
  activeLlm: ProviderStateDto | null;
}

export const LANGUAGE_OPTIONS: Array<{ id: LanguagePreference; label: string; bcp47: string; iso639: string }> = [
  { id: 'english', label: 'English', bcp47: 'en-IN', iso639: 'en' },
  { id: 'hindi', label: 'Hindi', bcp47: 'hi-IN', iso639: 'hi' },
  { id: 'hinglish', label: 'Hinglish', bcp47: 'en-IN', iso639: 'en' }
];

/**
 * Single unified provider catalog. Adding a provider is one entry here.
 */
export const PROVIDER_CATALOG: ProviderCatalogEntry[] = [
  // --- SPEECH TO TEXT (Cloud) ---
  {
    id: 'groq',
    job: 'stt',
    mode: 'cloud',
    name: 'Groq',
    monogram: 'G',
    requiresKey: true,
    defaultBaseUrl: 'https://api.groq.com/openai/v1',
    defaultModel: 'whisper-large-v3-turbo',
    models: ['whisper-large-v3-turbo', 'whisper-large-v3'],
    getKeyUrl: 'https://console.groq.com/keys',
    envKeyName: 'GROQ_API_KEY'
  },
  {
    id: 'openai',
    job: 'stt',
    mode: 'cloud',
    name: 'OpenAI',
    monogram: 'O',
    requiresKey: true,
    defaultBaseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4o-mini-transcribe',
    models: ['gpt-4o-mini-transcribe', 'whisper-1'],
    getKeyUrl: 'https://platform.openai.com/api-keys',
    envKeyName: 'OPENAI_API_KEY'
  },
  {
    id: 'deepgram',
    job: 'stt',
    mode: 'cloud',
    name: 'Deepgram',
    monogram: 'D',
    requiresKey: true,
    defaultBaseUrl: 'https://api.deepgram.com/v1',
    defaultModel: 'nova-3',
    models: ['nova-3', 'nova-2'],
    getKeyUrl: 'https://console.deepgram.com/',
    envKeyName: 'DEEPGRAM_API_KEY'
  },
  {
    id: 'elevenlabs',
    job: 'stt',
    mode: 'cloud',
    name: 'ElevenLabs',
    monogram: 'E',
    requiresKey: true,
    defaultBaseUrl: 'https://api.elevenlabs.io/v1',
    defaultModel: 'scribe_v1',
    models: ['scribe_v1'],
    getKeyUrl: 'https://elevenlabs.io/app/settings/api-keys',
    envKeyName: 'ELEVENLABS_API_KEY'
  },
  {
    id: 'mistral',
    job: 'stt',
    mode: 'cloud',
    name: 'Mistral',
    monogram: 'M',
    requiresKey: true,
    defaultBaseUrl: 'https://api.mistral.ai/v1',
    defaultModel: 'voxtral-mini-latest',
    models: ['voxtral-mini-latest'],
    getKeyUrl: 'https://console.mistral.ai/api-keys',
    envKeyName: 'MISTRAL_API_KEY'
  },
  {
    id: 'gnani',
    job: 'stt',
    mode: 'cloud',
    name: 'Gnani Prisma',
    monogram: 'P',
    requiresKey: true,
    defaultBaseUrl: 'https://asr.gnani.ai/v1',
    defaultModel: 'prisma-indic-v1',
    models: ['prisma-indic-v1'],
    getKeyUrl: 'https://www.gnani.ai/',
    envKeyName: 'GNANI_API_KEY'
  },
  // --- SPEECH TO TEXT (Browser - Free, Needs Internet) ---
  {
    id: 'browser-speech',
    job: 'stt',
    mode: 'browser',
    name: 'Browser speech (free, needs internet)',
    monogram: 'B',
    requiresKey: false,
    defaultModel: 'web-speech-api',
    models: ['web-speech-api'],
    note: 'Uses browser Web Speech API (en-IN, hi-IN). Not local; requires internet.'
  },
  // --- SPEECH TO TEXT (On this computer) ---
  {
    id: 'local-stt',
    job: 'stt',
    mode: 'local',
    name: 'Local transcription server',
    monogram: 'L',
    requiresKey: false,
    supportsCustomUrl: true,
    defaultBaseUrl: 'http://localhost:8000/v1/audio/transcriptions',
    defaultModel: 'whisper-large-v3-turbo',
    models: ['whisper-large-v3-turbo', 'whisper-medium', 'whisper-small'],
    runtimeLabel: 'Optional — only if you already run LOCAL_STT_URL'
  },
  {
    id: 'library-stt',
    job: 'stt',
    mode: 'local',
    name: 'Downloaded speech model',
    monogram: 'D',
    requiresKey: false,
    defaultModel: 'downloaded-speech-model',
    models: ['downloaded-speech-model'],
    note: 'Selected from the one-click speech catalog.'
  },

  // --- TASK UNDERSTANDING (Cloud) ---
  {
    id: 'gemini',
    job: 'llm',
    mode: 'cloud',
    name: 'Gemini',
    monogram: 'G',
    requiresKey: true,
    defaultBaseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    defaultModel: 'gemini-2.5-flash',
    models: ['gemini-2.5-flash', 'gemini-2.0-flash'],
    getKeyUrl: 'https://aistudio.google.com/apikey',
    envKeyName: 'GEMINI_API_KEY',
    note: 'Supports Hindi and Hinglish.'
  },
  {
    id: 'openai',
    job: 'llm',
    mode: 'cloud',
    name: 'OpenAI',
    monogram: 'O',
    requiresKey: true,
    defaultBaseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4o-mini',
    models: ['gpt-4o-mini', 'gpt-4.1-mini'],
    getKeyUrl: 'https://platform.openai.com/api-keys',
    envKeyName: 'OPENAI_API_KEY'
  },
  {
    id: 'groq',
    job: 'llm',
    mode: 'cloud',
    name: 'Groq',
    monogram: 'Q',
    requiresKey: true,
    defaultBaseUrl: 'https://api.groq.com/openai/v1',
    defaultModel: 'openai/gpt-oss-120b',
    models: ['openai/gpt-oss-120b', 'llama-3.3-70b-versatile', 'llama-3.1-8b-instant'],
    getKeyUrl: 'https://console.groq.com/keys',
    envKeyName: 'GROQ_API_KEY',
    note: 'Supports Hindi and Hinglish.'
  },
  {
    id: 'anthropic',
    job: 'llm',
    mode: 'cloud',
    name: 'Anthropic',
    monogram: 'A',
    requiresKey: true,
    defaultBaseUrl: 'https://api.anthropic.com/v1',
    defaultModel: 'claude-3-5-haiku-latest',
    models: ['claude-3-5-haiku-latest', 'claude-3-7-sonnet-latest'],
    getKeyUrl: 'https://console.anthropic.com/settings/keys',
    envKeyName: 'ANTHROPIC_API_KEY'
  },
  {
    id: 'openrouter',
    job: 'llm',
    mode: 'cloud',
    name: 'OpenRouter',
    monogram: 'R',
    requiresKey: true,
    defaultBaseUrl: 'https://openrouter.ai/api/v1',
    defaultModel: 'google/gemini-2.0-flash-001',
    models: ['google/gemini-2.0-flash-001', 'meta-llama/llama-3.3-70b-instruct'],
    getKeyUrl: 'https://openrouter.ai/keys',
    envKeyName: 'OPENROUTER_API_KEY'
  },
  {
    id: 'openai-compatible',
    job: 'llm',
    mode: 'cloud',
    name: 'OpenAI-compatible URL',
    monogram: 'U',
    requiresKey: true,
    supportsCustomUrl: true,
    defaultBaseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4o-mini',
    models: ['gpt-4o-mini'],
    envKeyName: 'CUSTOM_OPENAI_API_KEY'
  },

  // --- TASK UNDERSTANDING (On this computer) ---
  {
    id: 'rules',
    job: 'llm',
    mode: 'local',
    name: 'Rules',
    monogram: 'R',
    requiresKey: false,
    defaultModel: 'built-in-rules',
    models: ['built-in-rules'],
    note: 'Built in, always ready, no key required.'
  },
  {
    id: 'local-llm',
    job: 'llm',
    mode: 'local',
    name: 'Local model server',
    monogram: 'L',
    requiresKey: false,
    supportsCustomUrl: true,
    defaultBaseUrl: 'http://localhost:11434/v1/chat/completions',
    defaultModel: 'llama3.2',
    models: ['llama3.2', 'qwen2.5:7b', 'llama3.1:8b', 'gemma3:4b', 'mistral'],
    runtimeLabel: 'OpenAI-compatible server (LOCAL_LLM_URL)',
    note: 'If Ollama is already running: ollama pull qwen2.5:7b, ollama pull llama3.1:8b, or ollama pull gemma3:4b. This app does not pull them.'
  },
  {
    id: 'library-llm',
    job: 'llm',
    mode: 'local',
    name: 'Downloaded decision model',
    monogram: 'D',
    requiresKey: false,
    defaultBaseUrl: 'http://127.0.0.1:11434/v1/chat/completions',
    defaultModel: 'downloaded-decision-model',
    models: ['downloaded-decision-model'],
    note: 'Selected from the one-click decision catalog. Runs through Ollama when it is installed.'
  }
];

export function findCatalogEntry(job: ProviderJob, providerId: string): ProviderCatalogEntry | undefined {
  return PROVIDER_CATALOG.find((entry) => entry.job === job && entry.id === providerId);
}
