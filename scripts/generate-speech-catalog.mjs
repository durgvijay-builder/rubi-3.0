import fs from 'node:fs';

const source = process.env.TEMP + '/speakflow-catalog.json';
const catalog = JSON.parse(fs.readFileSync(source, 'utf8'));
const names = new Map([
  ['cohere-transcribe-arabic-07-2026', 'Cohere Transcribe (Arabic)']
]);

const models = catalog.models.map((model) => {
  const file = model.files.find((entry) => entry.quant === model.default_quant) || model.files[0];
  const revision = model.revision;
  return {
    id: model.slug,
    name: names.get(model.slug) || model.name,
    description: model.description,
    languages: model.languages,
    languageCount: model.language_count,
    accuracy: model.accuracy_score,
    speed: model.speed_score,
    sizeBytes: file.size_bytes,
    filename: file.filename,
    quant: file.quant,
    downloadUrl: `https://huggingface.co/${model.id}/resolve/${revision}/${file.filename}`,
    mirrorUrl: `https://blob.handy.computer/${model.id}/${revision}/${file.filename}`,
    sha256: file.sha256,
    recommended: Boolean(model.recommended),
    recommendedRank: model.recommended_rank ?? null,
    streaming: Boolean(model.capabilities && model.capabilities.streaming),
    translate: Boolean(model.capabilities && model.capabilities.translate)
  };
});

const header = `export interface SpeechCatalogEntry {
  id: string;
  name: string;
  description: string;
  languages: string[];
  languageCount: number;
  accuracy: number;
  speed: number;
  sizeBytes: number;
  filename: string;
  quant: string;
  downloadUrl: string;
  mirrorUrl: string;
  sha256: string;
  recommended: boolean;
  recommendedRank: number | null;
  streaming: boolean;
  translate: boolean;
}

export const SPEECH_CATALOG: SpeechCatalogEntry[] = `;

const out = `${header}${JSON.stringify(models, null, 2)};\n`;
const dest = new URL('../packages/shared/src/speechCatalogData.ts', import.meta.url);
fs.writeFileSync(dest, out);
console.log(`wrote ${models.length} models, ${out.length} bytes`);
