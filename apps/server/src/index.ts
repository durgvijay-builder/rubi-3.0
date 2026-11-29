import { createApp } from './app.js';
import { createTaskRepository } from './db/repository.js';
import { createProviderStore } from './db/providerStore.js';

async function bootstrap(): Promise<void> {
  const port = Number(process.env.PORT || 3000);
  const [taskRepo, providerStore] = await Promise.all([
    createTaskRepository(),
    createProviderStore()
  ]);
  const app = createApp({ taskRepo, providerStore });

  app.listen(port, '0.0.0.0', () => {
    console.log(`[R.U.B.I. 3.0] Server running on http://localhost:${port}`);
  });
}

bootstrap().catch((err) => {
  console.error('[R.U.B.I. 3.0] Fatal startup error:', err);
  process.exit(1);
});
