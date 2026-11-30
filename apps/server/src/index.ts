import { createApp } from './app.js';
import { createTaskRepository } from './db/repository.js';
import { createProviderStore } from './db/providerStore.js';
import { createExtrasStore } from './db/extrasStore.js';
import { activateSavedLibraryModels } from './services/activateLibrary.js';

async function bootstrap(): Promise<void> {
  const defaultPort = process.env.NODE_ENV === 'production' ? 3000 : 3001;
  const port = Number(process.env.PORT || defaultPort);
  const [taskRepo, providerStore, extrasStore] = await Promise.all([
    createTaskRepository(),
    createProviderStore(),
    createExtrasStore()
  ]);
  await activateSavedLibraryModels(providerStore).catch((err) => {
    console.error('[R.U.B.I. 3.0] Could not start the selected local model:', err);
  });
  const app = createApp({ taskRepo, providerStore, extrasStore });

  app.listen(port, '0.0.0.0', () => {
    console.log(`[R.U.B.I. 3.0] Server running on http://localhost:${port}`);
  });
}

bootstrap().catch((err) => {
  console.error('[R.U.B.I. 3.0] Fatal startup error:', err);
  process.exit(1);
});
