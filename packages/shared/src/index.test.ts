import { describe, expect, it } from 'vitest';
import {
  detectDependencyCycle,
  libraryModelsFor,
  MISSING_KEY_MESSAGE,
  PROVIDER_CATALOG,
  recommendedLibraryModels,
  resolveHinglishDateTime,
  roundToNearest15Minutes,
  routeVoiceIntent
} from './index.js';

describe('@rubi/shared ported domain logic', () => {
  it('exposes the exact Hard Rule 3 missing key message', () => {
    expect(MISSING_KEY_MESSAGE).toBe('The key is not set. First of all set the key.');
  });

  it('rounds dates to nearest 15-minute interval', () => {
    const d1 = new Date('2026-11-29T09:07:00.000Z');
    expect(roundToNearest15Minutes(d1).getUTCMinutes()).toBe(0);

    const d2 = new Date('2026-11-29T09:08:00.000Z');
    expect(roundToNearest15Minutes(d2).getUTCMinutes()).toBe(15);
  });

  it('resolves Hinglish time anchors (kal subah 9 baje)', () => {
    const ref = new Date('2026-11-29T10:00:00.000+05:30');
    const resolved = resolveHinglishDateTime('Kal subah 9 baje DBMS assignment submit karna hai', ref);
    expect(resolved.matchedAnchor).toBe('subah');
    expect(resolved.timeSlot).toBe('Morning');
    const parsed = new Date(resolved.isoDate);
    expect(parsed.getHours()).toBe(9);
  });

  it('routes Hinglish and English intents accurately', () => {
    expect(routeVoiceIntent('Kal subah 9 baje DBMS assignment karna hai')).toBe('add');
    expect(routeVoiceIntent('Physics lab report ko Friday sham 5 baje shift kar do')).toBe('reschedule');
    expect(routeVoiceIntent('Maths quiz ko delete kar do')).toBe('delete');
    expect(routeVoiceIntent('OS reading mark done')).toBe('command_done');
    expect(routeVoiceIntent('Mark DBMS assignment done')).toBe('command_done');
    expect(routeVoiceIntent('Gym ho gaya')).toBe('command_done');
    expect(routeVoiceIntent('Lab record khatam')).toBe('command_done');
  });

  it('offers three recommended speech models and three decision models', () => {
    expect(recommendedLibraryModels(libraryModelsFor('stt'), 3).map((model) => model.name)).toEqual([
      'Parakeet Unified EN 0.6B',
      'Nemotron Streaming 3.5',
      'Canary 180M Flash'
    ]);
    // Qwen 2.5 7B is the Hindi/Hinglish pick, so the previous ranks move down by one.
    expect(recommendedLibraryModels(libraryModelsFor('llm'), 3).map((model) => model.id)).toEqual([
      'qwen2-5-7b-instruct',
      'speakoflow-mini',
      'gemma-4-e2b'
    ]);
    expect(libraryModelsFor('stt').length).toBeGreaterThan(20);
  });

  it('lists Hindi decision models and keeps Llama selectable on Groq', () => {
    const decision = libraryModelsFor('llm');
    for (const id of ['qwen2-5-7b-instruct', 'llama3-1-8b-instruct', 'gemma-3-4b-it']) {
      const model = decision.find((entry) => entry.id === id);
      expect(model?.tags).toContain('Hindi/Hinglish');
      expect(model?.downloadUrl.startsWith('https://')).toBe(true);
      expect(model?.sizeBytes ?? 0).toBeGreaterThan(0);
      expect(model?.languages).toEqual(expect.arrayContaining(['hi', 'en']));
    }
    expect(decision.some((entry) => /qwen2\.5-3b/i.test(entry.filename))).toBe(false);
    expect(decision.find((entry) => entry.id === 'speakoflow-mini')?.recommendedRank).toBe(2);

    const groq = PROVIDER_CATALOG.find((entry) => entry.job === 'llm' && entry.id === 'groq');
    expect(groq?.defaultModel).toBe('openai/gpt-oss-120b');
    expect(groq?.models).toContain('llama-3.3-70b-versatile');
    expect(groq?.note).toMatch(/Hindi/);
    const gemini = PROVIDER_CATALOG.find((entry) => entry.job === 'llm' && entry.id === 'gemini');
    expect(gemini?.note).toMatch(/Hindi/);
  });

  it('detects dependency cycles cleanly', () => {
    const acyclic = detectDependencyCycle([
      { taskId: 'A', dependsOnId: 'B' },
      { taskId: 'B', dependsOnId: 'C' }
    ]);
    expect(acyclic.hasCycle).toBe(false);

    const cyclic = detectDependencyCycle([
      { taskId: 'A', dependsOnId: 'B' },
      { taskId: 'B', dependsOnId: 'C' },
      { taskId: 'C', dependsOnId: 'A' }
    ]);
    expect(cyclic.hasCycle).toBe(true);
    expect(cyclic.cyclePath).toEqual(['A', 'B', 'C', 'A']);
  });
});
