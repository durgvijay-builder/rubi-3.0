import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import express, { type Express } from 'express';
import cors from 'cors';
import { type HealthResponse } from '@rubi/shared';
import { InMemoryTaskRepository, type TaskRepository } from './db/repository.js';
import { InMemoryProviderStore, type ProviderStore } from './db/providerStore.js';
import { InMemoryExtrasStore, type ExtrasStore } from './db/extrasStore.js';
import { createTasksRouter } from './routes/tasks.js';
import { createModelsRouter } from './routes/models.js';
import { getModelLibrary, type ModelLibrary } from './services/modelLibraryService.js';
import { createVoiceRouter } from './routes/voice.js';
import { createScheduleRouter } from './routes/schedule.js';
import { createExtrasRouter } from './routes/extras.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export interface AppDependencies {
  taskRepo?: TaskRepository;
  providerStore?: ProviderStore;
  extrasStore?: ExtrasStore;
  modelLibrary?: ModelLibrary;
}

export function createApp(deps?: AppDependencies): Express {
  const app = express();
  const taskRepo = deps?.taskRepo ?? new InMemoryTaskRepository();
  const providerStore = deps?.providerStore ?? new InMemoryProviderStore();
  const extrasStore = deps?.extrasStore ?? new InMemoryExtrasStore();
  const modelLibrary = deps?.modelLibrary ?? getModelLibrary();

  app.use(cors());
  app.use(express.json({ limit: '20mb' }));

  app.get('/api/health', (_req, res) => {
    const payload: HealthResponse = {
      status: 'ok',
      service: 'rubi-3.0',
      timezone: process.env.DEFAULT_TIMEZONE || 'Asia/Kolkata',
      timestamp: new Date().toISOString()
    };
    res.json(payload);
  });

  app.use('/api', createTasksRouter(taskRepo));
  app.use('/api', createModelsRouter(providerStore, taskRepo, modelLibrary));
  app.use('/api', createVoiceRouter(taskRepo, providerStore, extrasStore));
  app.use('/api', createScheduleRouter(taskRepo));
  app.use('/api', createExtrasRouter(extrasStore, taskRepo));

  // Serve built client in single-port production / Docker mode
  const clientDistCandidates = [
    path.resolve(__dirname, '../../client/dist'),
    path.resolve(process.cwd(), 'apps/client/dist'),
    path.resolve(process.cwd(), '../client/dist')
  ];

  const clientDist = clientDistCandidates.find((dir) => fs.existsSync(path.join(dir, 'index.html')));

  if (clientDist) {
    app.use(express.static(clientDist));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/')) {
        next();
        return;
      }
      res.sendFile(path.join(clientDist, 'index.html'));
    });
  }

  return app;
}
