import { SPEECH_CATALOG } from './speechCatalogData.js';

export type LibraryJob = 'stt' | 'llm';

/** One downloadable speech or decision model. */
export interface LibraryModel {
  id: string;
  job: LibraryJob;
  name: string;
  description: string;
  languages: string[];
  languageCount: number;
  /** 0–100, higher is more accurate. */
  accuracy: number;
  /** 0–100, higher is faster. */
  speed: number;
  sizeBytes: number;
  filename: string;
  quant: string;
  downloadUrl: string;
  mirrorUrl?: string;
  sha256?: string;
  recommended: boolean;
  recommendedRank: number | null;
  streaming: boolean;
  translate: boolean;
}

export interface LibraryModelView extends LibraryModel {
  downloaded: boolean;
  downloading: boolean;
  /** 0–100 while a download is running. */
  progress: number;
  error: string | null;
  inUse: boolean;
}

const DECISION_LANGUAGES = [
  'en',
  'hi',
  'zh',
  'de',
  'es',
  'fr',
  'it',
  'pt',
  'ru',
  'ja',
  'ko',
  'ar',
  'vi',
  'id',
  'tr',
  'pl',
  'nl'
];

const DECISION_MODELS: LibraryModel[] = [
  {
    id: 'speakoflow-mini',
    job: 'llm',
    name: 'SpeakoFlow Mini',
    description:
      'Tiny, fast, and trained for one job: turning spoken English into clean written English. English only.',
    languages: ['en'],
    languageCount: 1,
    accuracy: 72,
    speed: 99,
    sizeBytes: 833_591_776,
    filename: 'SpeakoFlow-Mini-0.8B-Q8_0.gguf',
    quant: 'Q8_0',
    downloadUrl:
      'https://huggingface.co/SpeakoFlow/speakoflow-mini/resolve/main/SpeakoFlow-Mini-0.8B-Q8_0.gguf',
    sha256: '696769bb6911f51bc231b112926e934cf7bfc760e6cdfa24212907bc5ad41fc9',
    recommended: true,
    recommendedRank: 1,
    streaming: false,
    translate: false
  },
  {
    id: 'gemma-3-1b',
    job: 'llm',
    name: 'Gemma 3 1B',
    description: 'Very small and quick, but limited for open-ended conversation. Text only.',
    languages: DECISION_LANGUAGES,
    languageCount: DECISION_LANGUAGES.length,
    accuracy: 45,
    speed: 97,
    sizeBytes: 806 * 1024 * 1024,
    filename: 'gemma-3-1b-it-Q4_K_M.gguf',
    quant: 'Q4_K_M',
    downloadUrl:
      'https://huggingface.co/ggml-org/gemma-3-1b-it-GGUF/resolve/main/gemma-3-1b-it-Q4_K_M.gguf',
    recommended: true,
    recommendedRank: 2,
    streaming: false,
    translate: false
  },
  {
    id: 'gemma-4-e2b',
    job: 'llm',
    name: 'Gemma 4 E2B',
    description: 'The quickest current Gemma for everyday conversation. Less capable on complex requests.',
    languages: DECISION_LANGUAGES,
    languageCount: DECISION_LANGUAGES.length,
    accuracy: 66,
    speed: 86,
    sizeBytes: 4135 * 1024 * 1024,
    filename: 'gemma-4-E2B_q4_0-it.gguf',
    quant: 'Q4_0',
    downloadUrl:
      'https://huggingface.co/google/gemma-4-E2B-it-qat-q4_0-gguf/resolve/main/gemma-4-E2B_q4_0-it.gguf',
    recommended: true,
    recommendedRank: 3,
    streaming: false,
    translate: false
  },
  {
    id: 'gemma-4-e4b',
    job: 'llm',
    name: 'Gemma 4 E4B',
    description: 'A stronger quality-and-speed balance for everyday conversation.',
    languages: DECISION_LANGUAGES,
    languageCount: DECISION_LANGUAGES.length,
    accuracy: 80,
    speed: 68,
    sizeBytes: 5862 * 1024 * 1024,
    filename: 'gemma-4-E4B_q4_0-it.gguf',
    quant: 'Q4_0',
    downloadUrl:
      'https://huggingface.co/google/gemma-4-E4B-it-qat-q4_0-gguf/resolve/main/gemma-4-E4B_q4_0-it.gguf',
    recommended: false,
    recommendedRank: 4,
    streaming: false,
    translate: false
  },
  {
    id: 'qwen3-5-2b',
    job: 'llm',
    name: 'Qwen 3.5 2B',
    description: 'A small general model for task understanding when you want more than the lightest Gemma.',
    languages: DECISION_LANGUAGES,
    languageCount: DECISION_LANGUAGES.length,
    accuracy: 70,
    speed: 80,
    sizeBytes: 1400 * 1024 * 1024,
    filename: 'Qwen_Qwen3.5-2B-Q4_K_M.gguf',
    quant: 'Q4_K_M',
    downloadUrl:
      'https://huggingface.co/bartowski/Qwen_Qwen3.5-2B-GGUF/resolve/main/Qwen_Qwen3.5-2B-Q4_K_M.gguf',
    recommended: false,
    recommendedRank: 5,
    streaming: false,
    translate: false
  }
];

const SPEECH_MODELS: LibraryModel[] = SPEECH_CATALOG.map((entry) => ({
  ...entry,
  job: 'stt' as const
}));

export const LIBRARY_MODELS: LibraryModel[] = [...SPEECH_MODELS, ...DECISION_MODELS];

export const LIBRARY_PROVIDER_ID: Record<LibraryJob, string> = {
  stt: 'library-stt',
  llm: 'library-llm'
};

export function findLibraryModel(id: string): LibraryModel | undefined {
  return LIBRARY_MODELS.find((model) => model.id === id);
}

export function libraryModelsFor(job: LibraryJob): LibraryModel[] {
  return LIBRARY_MODELS.filter((model) => model.job === job);
}

/** Catalog order: editorial rank, then recommended, then accuracy, then speed. */
export function compareLibraryModels(a: LibraryModel, b: LibraryModel): number {
  const rankA = a.recommendedRank ?? Number.MAX_SAFE_INTEGER;
  const rankB = b.recommendedRank ?? Number.MAX_SAFE_INTEGER;
  return (
    rankA - rankB ||
    Number(b.recommended) - Number(a.recommended) ||
    b.accuracy - a.accuracy ||
    b.speed - a.speed ||
    a.name.localeCompare(b.name)
  );
}

/** The short recommended list. Three picks, not a ranking of this computer. */
export function recommendedLibraryModels(models: readonly LibraryModel[], limit = 3): LibraryModel[] {
  return models
    .filter((model) => model.recommended)
    .slice()
    .sort(compareLibraryModels)
    .slice(0, limit);
}

export function formatModelSize(sizeBytes: number): string {
  const gb = sizeBytes / (1024 * 1024 * 1024);
  if (gb >= 1) {
    return gb >= 10 ? `${Math.round(gb)} GB` : `${gb.toFixed(1)} GB`;
  }
  return `${Math.max(1, Math.round(sizeBytes / (1024 * 1024)))} MB`;
}

export function languageLabel(code: string): string {
  try {
    const display = new Intl.DisplayNames(['en'], { type: 'language' });
    const label = display.of(code);
    if (label && label.toLowerCase() !== code.toLowerCase()) return label;
  } catch {
    // Intl.DisplayNames is missing in a few older runtimes.
  }
  return code;
}

/** Ollama model name created from a downloaded decision-model file. */
export function ollamaModelName(modelId: string): string {
  return `rubi-${modelId}`;
}
