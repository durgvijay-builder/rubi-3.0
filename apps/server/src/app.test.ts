import { describe, expect, it } from 'vitest';
import { MISSING_KEY_MESSAGE } from '@rubi/shared';
import { createApp } from './app.js';
import { InMemoryTaskRepository } from './db/repository.js';
import { InMemoryProviderStore } from './db/providerStore.js';

describe('@rubi/server API (M0 + M2 + M3)', () => {
  it('responds on /api/health and serves tasks CRUD + summary', async () => {
    const taskRepo = new InMemoryTaskRepository();
    const providerStore = new InMemoryProviderStore();
    await Promise.all([taskRepo.init(), providerStore.init()]);
    const app = createApp({ taskRepo, providerStore });
    const server = app.listen(0);
    try {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      const base = `http://127.0.0.1:${port}`;

      const health = await fetch(`${base}/api/health`).then(
        (r) => r.json() as Promise<{ status: string; service: string }>
      );
      expect(health.status).toBe('ok');
      expect(health.service).toBe('rubi-3.0');

      const seeded = await fetch(`${base}/api/tasks`).then(
        (r) => r.json() as Promise<{ tasks: Array<{ title: string }> }>
      );
      expect(seeded.tasks.length).toBe(4);
      expect(seeded.tasks.some((t) => t.title === 'Maths for ML assignment')).toBe(true);

      const createdRes = await fetch(`${base}/api/tasks`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: 'Lab record final review',
          priority: 'high',
          effortMinutes: 45,
          timeSlot: 'Evening'
        })
      });
      expect(createdRes.status).toBe(201);
      const created = (await createdRes.json()) as { task: { id: string; title: string } };
      expect(created.task.title).toBe('Lab record final review');

      const summary = await fetch(`${base}/api/tasks/summary`).then(
        (r) => r.json() as Promise<{ totalTasks: number; totalMinutes: number }>
      );
      expect(summary.totalTasks).toBe(5);
      expect(summary.totalMinutes).toBeGreaterThan(300);

      const delRes = await fetch(`${base}/api/tasks/${created.task.id}`, { method: 'DELETE' });
      expect(delRes.status).toBe(200);
    } finally {
      server.close();
    }
  });

  it('enforces Rule 3 missing-key message and never leaks raw API keys', async () => {
    const taskRepo = new InMemoryTaskRepository();
    const providerStore = new InMemoryProviderStore();
    await Promise.all([taskRepo.init(), providerStore.init()]);
    const app = createApp({ taskRepo, providerStore });
    const server = app.listen(0);
    try {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      const base = `http://127.0.0.1:${port}`;

      // Fresh models overview: groq active with Needs key, rules active with In use
      const models = await fetch(`${base}/api/models`).then(
        (r) => r.json() as Promise<{ activeStt: { status: string; hasKey: boolean }; activeLlm: { catalog: { id: string } } }>
      );
      expect(models.activeStt.status).toBe('Needs key');
      expect(models.activeStt.hasKey).toBe(false);
      expect(models.activeLlm.catalog.id).toBe('rules');

      // Transcribing without a key returns exact Rule 3 message
      const noKeyRes = await fetch(`${base}/api/voice/transcribe`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ audioBase64: 'AAAA', mimeType: 'audio/webm' })
      });
      expect(noKeyRes.status).toBe(400);
      const noKeyBody = (await noKeyRes.json()) as { code: string; error: string };
      expect(noKeyBody.code).toBe('MISSING_KEY');
      expect(noKeyBody.error).toBe(MISSING_KEY_MESSAGE);

      // Switching to browser-speech succeeds with no key
      const switchRes = await fetch(`${base}/api/models/use`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ job: 'stt', providerId: 'browser-speech' })
      });
      expect(switchRes.status).toBe(200);
      const switched = (await switchRes.json()) as { overview: { activeStt: { catalog: { id: string } } } };
      expect(switched.overview.activeStt.catalog.id).toBe('browser-speech');

      // Stored keys are always masked in API responses
      await providerStore.saveConfig({
        job: 'stt',
        providerId: 'groq',
        apiKey: 'gsk_secret_1234567890_realkey',
        isConnected: true
      });
      const rawText = await fetch(`${base}/api/models`).then((r) => r.text());
      expect(rawText).not.toContain('gsk_secret_1234567890_realkey');
      expect(rawText).toContain('gsk_••••lkey');
    } finally {
      server.close();
    }
  });
});
