import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import express, { type Express } from 'express';
import cors from 'cors';
import { type HealthResponse } from '@rubi/shared';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export function createApp(): Express {
  const app = express();

  app.use(cors());
  app.use(express.json({ limit: '10mb' }));

  app.get('/api/health', (_req, res) => {
    const payload: HealthResponse = {
      status: 'ok',
      service: 'rubi-3.0',
      timezone: process.env.DEFAULT_TIMEZONE || 'Asia/Kolkata',
      timestamp: new Date().toISOString()
    };
    res.json(payload);
  });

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
