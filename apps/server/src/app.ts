import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import express, { type Express } from 'express';
import cors from 'cors';
import { type HealthResponse } from '@rubi/shared';
import { InMemoryTaskRepository, type TaskRepository } from './db/repository.js';
import { createTasksRouter } from './routes/tasks.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export interface AppDependencies {
  taskRepo?: TaskRepository;
}

export function createApp(deps?: AppDependencies): Express {
  const app = express();
  const taskRepo = deps?.taskRepo ?? new InMemoryTaskRepository();

  app.use(cors());
  app.use(express.json({ limit: '15mb' }));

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
