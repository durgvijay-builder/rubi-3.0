import { findLibraryModel, LIBRARY_PROVIDER_ID } from '@rubi/shared';
import type { ProviderStore } from '../db/providerStore.js';
import { findSpeechRuntime } from './librarySpeech.js';
import { getModelLibrary, ollamaChatCompletionsUrl } from './modelLibraryService.js';

/**
 * Selects a downloaded model that was already marked in use on this computer.
 * A fresh clone has no library state, so it stays on the normal defaults.
 */
export async function activateSavedLibraryModels(providerStore: ProviderStore): Promise<void> {
  const library = getModelLibrary();

  const sttId = await library.selectedId('stt');
  const stt = sttId ? findLibraryModel(sttId) : null;
  if (stt && (await library.fileFor(stt)) && (await findSpeechRuntime())) {
    await providerStore.saveConfig({
      job: 'stt',
      providerId: LIBRARY_PROVIDER_ID.stt,
      model: stt.name,
      baseUrl: null,
      isActive: true,
      isConnected: true,
      lastError: null
    });
  }

  const llmId = await library.selectedId('llm');
  const llm = llmId ? findLibraryModel(llmId) : null;
  const llmFile = llm ? await library.fileFor(llm) : null;
  if (llm && llmFile && (await library.prepareDecisionRuntime(llm, llmFile))) {
    await providerStore.saveConfig({
      job: 'llm',
      providerId: LIBRARY_PROVIDER_ID.llm,
      model: llm.name,
      baseUrl: ollamaChatCompletionsUrl(),
      isActive: true,
      isConnected: true,
      lastError: null
    });
  }
}
