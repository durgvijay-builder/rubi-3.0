import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MISSING_KEY_MESSAGE, SAMPLE_VOICE_SENTENCE, UNSEEN_SENTENCES, type UnderstandResponseDto } from '@rubi/shared';
import { createApp } from './app.js';
import { InMemoryTaskRepository } from './db/repository.js';
import { InMemoryProviderStore } from './db/providerStore.js';
import { InMemoryExtrasStore } from './db/extrasStore.js';
import { ModelLibrary, ollamaBaseUrl } from './services/modelLibraryService.js';

const llmStub = vi.hoisted(() => ({
  mode: 'real' as 'real' | 'return' | 'throw',
  value: [] as unknown,
  error: null as Error | null
}));

vi.mock('./services/llmService.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./services/llmService.js')>();
  return {
    ...actual,
    understandWithLlmProvider: (params: Parameters<typeof actual.understandWithLlmProvider>[0]) => {
      if (llmStub.mode === 'throw') return Promise.reject(llmStub.error ?? new Error('stub'));
      if (llmStub.mode === 'return') return Promise.resolve(llmStub.value);
      return actual.understandWithLlmProvider(params);
    }
  };
});

const ROW3 = UNSEEN_SENTENCES.find((row) => row.id === 3)?.sentence ?? '';
const MODEL_UNAVAILABLE = 'The Hindi model is not running, so I used the built-in rules.';

function taskSnapshot(tasks: Array<{ id: string; title: string; status: string; scheduledFor: string | null; priority: string }>) {
  return tasks.map((task) => ({
    id: task.id,
    title: task.title,
    status: task.status,
    scheduledFor: task.scheduledFor,
    priority: task.priority
  }));
}

describe('@rubi/server API (M0 + M2 + M3)', () => {
  afterEach(() => {
    llmStub.mode = 'real';
    llmStub.value = [];
    llmStub.error = null;
  });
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
        (r) => r.json() as Promise<{ tasks: Array<{ title: string; effortMinutes: number | null; status: string }> }>
      );
      expect(seeded.tasks.length).toBe(5);
      expect(seeded.tasks.some((t) => t.title === 'Lab record')).toBe(true);
      expect(seeded.tasks.some((t) => t.title === 'Physics viva prep')).toBe(true);
      expect(seeded.tasks.some((t) => t.title === 'Maths for ML assignment')).toBe(false);

      const seedEffortSum = seeded.tasks
        .filter((t) => t.status === 'todo')
        .reduce((sum, t) => sum + (t.effortMinutes ?? 0), 0);
      const seedSummary = await fetch(`${base}/api/tasks/summary`).then(
        (r) => r.json() as Promise<{ totalTasks: number; totalMinutes: number }>
      );
      expect(seedSummary.totalTasks).toBe(seeded.tasks.length);
      expect(seedSummary.totalMinutes).toBe(seedEffortSum);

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
      expect(summary.totalTasks).toBe(seeded.tasks.length + 1);
      expect(summary.totalMinutes).toBe(seedEffortSum + 45);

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

      // Fresh models overview: browser speech is in use, rules stay in use
      const models = await fetch(`${base}/api/models`).then(
        (r) =>
          r.json() as Promise<{
            activeStt: { status: string; hasKey: boolean; catalog: { id: string } };
            activeLlm: { catalog: { id: string } };
          }>
      );
      expect(models.activeStt.catalog.id).toBe('browser-speech');
      expect(models.activeStt.status).toBe('In use');
      expect(models.activeLlm.catalog.id).toBe('rules');

      await providerStore.saveConfig({
        job: 'stt',
        providerId: 'groq',
        isActive: true,
        isConnected: false
      });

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

  it('understands Hinglish sample sentence without auto-saving, then commits on approval (M4)', async () => {
    const taskRepo = new InMemoryTaskRepository();
    const providerStore = new InMemoryProviderStore();
    await Promise.all([taskRepo.init(), providerStore.init()]);
    const app = createApp({ taskRepo, providerStore });
    const server = app.listen(0);
    try {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      const base = `http://127.0.0.1:${port}`;

      const beforeCount = (await taskRepo.listTasks()).length;
      expect(beforeCount).toBe(5);
      const understandRes = await fetch(`${base}/api/voice/understand`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ transcript: SAMPLE_VOICE_SENTENCE })
      });
      expect(understandRes.status).toBe(200);
      const understood = (await understandRes.json()) as UnderstandResponseDto;
      expect(understood.changes.filter((c) => c.badge === 'New').length).toBeGreaterThanOrEqual(2);
      expect(understood.changes.filter((c) => c.badge === 'Moved').length).toBeGreaterThanOrEqual(1);
      expect(understood.changes.filter((c) => c.badge === 'Removed')).toHaveLength(1);
      // Hard Rule 5: nothing saved yet before approval
      expect((await taskRepo.listTasks()).length).toBe(beforeCount);

      // Approve batch: 5 - 1 delete + 2 adds = 6
      const approveRes = await fetch(`${base}/api/tasks/batch`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          changes: understood.changes,
          transcript: understood.cleanedTranscript
        })
      });
      expect(approveRes.status).toBe(200);
      const approved = (await approveRes.json()) as {
        ok: boolean;
        appliedCount: number;
        undoId: string;
        summary: { totalTasks: number };
      };
      expect(approved.ok).toBe(true);
      expect(approved.appliedCount).toBe(understood.changes.length);
      expect(approved.undoId).toBeTruthy();
      expect(approved.summary.totalTasks).toBe(6);

      // M5: Undo restores exact prior state atomically
      const undoRes = await fetch(`${base}/api/tasks/undo/${approved.undoId}`, { method: 'POST' });
      expect(undoRes.status).toBe(200);
      expect((await taskRepo.listTasks()).length).toBe(beforeCount);
    } finally {
      server.close();
    }
  });

  it('supports Dictionary substitution, Activity Log, and offline mock LLM extraction (M5)', async () => {
    const taskRepo = new InMemoryTaskRepository();
    const providerStore = new InMemoryProviderStore();
    const extrasStore = new InMemoryExtrasStore();
    await Promise.all([taskRepo.init(), providerStore.init(), extrasStore.init()]);
    const app = createApp({ taskRepo, providerStore, extrasStore });
    const server = app.listen(0);
    process.env.RUBI_MOCK_LLM = '1';
    try {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      const base = `http://127.0.0.1:${port}`;

      // Add custom dictionary word
      const dictRes = await fetch(`${base}/api/dictionary`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ spoken: 'mlops', replacement: 'MLOps' })
      });
      expect(dictRes.status).toBe(201);

      // Activate cloud LLM with fake key in mock mode
      await providerStore.saveConfig({
        job: 'llm',
        providerId: 'gemini',
        apiKey: 'mock_test_key_1234',
        isActive: true,
        isConnected: true
      });

      const res = await fetch(`${base}/api/voice/understand`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ transcript: 'Add mlops lab record tomorrow evening 1 hour' })
      });
      expect(res.status).toBe(200);
      const data = (await res.json()) as UnderstandResponseDto;
      expect(data.cleanedTranscript).toContain('MLOps');
      expect(data.engineUsed).toBe('Gemini');
      expect(data.changes.length).toBe(1);

      const actRes = await fetch(`${base}/api/activity`).then(
        (r) => r.json() as Promise<{ activities: Array<{ type: string }> }>
      );
      expect(actRes.activities.some((a) => a.type === 'voice_capture')).toBe(true);
    } finally {
      delete process.env.RUBI_MOCK_LLM;
      server.close();
    }
  });

  it('lists the speech and decision catalogs and keeps one cloud model in use', async () => {
    const taskRepo = new InMemoryTaskRepository();
    const providerStore = new InMemoryProviderStore();
    await Promise.all([taskRepo.init(), providerStore.init()]);
    const library = new ModelLibrary(fs.mkdtempSync(path.join(os.tmpdir(), 'rubi-models-')), []);
    const app = createApp({ taskRepo, providerStore, modelLibrary: library });
    const server = app.listen(0);
    try {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      const base = `http://127.0.0.1:${port}`;

      const listed = await fetch(`${base}/api/models/library`).then(
        (r) => r.json() as Promise<{ models: Array<{ id: string; job: string; name: string }> }>
      );
      expect(listed.models.some((model) => model.id === 'nemotron-3.5-asr-streaming-0.6b')).toBe(true);
      expect(listed.models.some((model) => model.id === 'gemma-4-e2b' && model.job === 'llm')).toBe(true);

      const tooSoon = await fetch(`${base}/api/models/library/use`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: 'nemotron-3.5-asr-streaming-0.6b' })
      });
      expect(tooSoon.status).toBe(400);

      await providerStore.saveConfig({
        job: 'stt',
        providerId: 'openai',
        apiKey: 'sk-test-key-1234567890',
        isConnected: true,
        isActive: false
      });
      const switched = await fetch(`${base}/api/models/use`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ job: 'stt', providerId: 'openai' })
      });
      expect(switched.status).toBe(200);
      const body = (await switched.json()) as {
        overview: { activeStt: { catalog: { id: string } }; stt: Array<{ catalog: { id: string }; isActive: boolean }> };
      };
      expect(body.overview.activeStt.catalog.id).toBe('openai');
      expect(body.overview.stt.filter((provider) => provider.isActive)).toHaveLength(1);
    } finally {
      server.close();
    }
  });

  it('approving mark-done keeps the schedule and drops the open-task count', async () => {
    const taskRepo = new InMemoryTaskRepository();
    const providerStore = new InMemoryProviderStore();
    await Promise.all([taskRepo.init(), providerStore.init()]);
    const created = await taskRepo.createTask({
      title: 'DBMS assignment',
      status: 'todo',
      priority: 'medium',
      effortMinutes: 60,
      scheduledFor: '2026-12-01T04:30:00.000Z',
      subtasks: [],
      dependencyIds: []
    });
    const before = await taskRepo.getSummary();
    const app = createApp({ taskRepo, providerStore });
    const server = app.listen(0);
    try {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      const base = `http://127.0.0.1:${port}`;

      const understandRes = await fetch(`${base}/api/voice/understand`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ transcript: 'Mark DBMS assignment done' })
      });
      expect(understandRes.status).toBe(200);
      const understood = (await understandRes.json()) as UnderstandResponseDto;
      expect(understood.changes).toHaveLength(1);
      expect(understood.changes[0]?.status).toBe('done');
      expect(understood.changes[0]?.scheduledFor).toBe(created.scheduledFor);

      const approveRes = await fetch(`${base}/api/tasks/batch`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ changes: understood.changes })
      });
      expect(approveRes.status).toBe(200);
      const approved = (await approveRes.json()) as { summary: { totalTasks: number } };
      const updated = await taskRepo.getTask(created.id);
      expect(updated?.status).toBe('done');
      expect(updated?.scheduledFor).toBe(created.scheduledFor);
      expect(approved.summary.totalTasks).toBe(before.totalTasks - 1);
    } finally {
      server.close();
    }
  });

  it('treats null schedule as unchanged unless clearFields asks to clear it', async () => {
    const taskRepo = new InMemoryTaskRepository();
    const providerStore = new InMemoryProviderStore();
    await Promise.all([taskRepo.init(), providerStore.init()]);
    const created = await taskRepo.createTask({
      title: 'Keep schedule',
      status: 'todo',
      priority: 'medium',
      effortMinutes: 30,
      scheduledFor: '2026-12-01T04:30:00.000Z',
      subtasks: [],
      dependencyIds: []
    });
    const app = createApp({ taskRepo, providerStore });
    const server = app.listen(0);
    try {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      const base = `http://127.0.0.1:${port}`;

      const keepRes = await fetch(`${base}/api/tasks/batch`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          changes: [
            {
              id: 'chg_keep',
              action: 'update',
              badge: 'Moved',
              targetTaskId: created.id,
              targetTaskTitle: created.title,
              title: created.title,
              priority: 'high',
              scheduledFor: null,
              subtasks: [],
              dependencyIds: []
            }
          ]
        })
      });
      expect(keepRes.status).toBe(200);
      expect((await taskRepo.getTask(created.id))?.scheduledFor).toBe(created.scheduledFor);

      const clearRes = await fetch(`${base}/api/tasks/batch`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          changes: [
            {
              id: 'chg_clear',
              action: 'update',
              badge: 'Moved',
              targetTaskId: created.id,
              targetTaskTitle: created.title,
              title: created.title,
              priority: 'high',
              scheduledFor: null,
              clearFields: ['scheduledFor'],
              subtasks: [],
              dependencyIds: []
            }
          ]
        })
      });
      expect(clearRes.status).toBe(200);
      expect((await taskRepo.getTask(created.id))?.scheduledFor).toBeNull();
    } finally {
      server.close();
    }
  });

  it('does not write tasks on understand for Phase 2 voice edits', async () => {
    const taskRepo = new InMemoryTaskRepository();
    const providerStore = new InMemoryProviderStore();
    await Promise.all([taskRepo.init(), providerStore.init()]);
    await taskRepo.createTask({
      title: 'Gym',
      status: 'todo',
      priority: 'medium',
      effortMinutes: 60,
      scheduledFor: '2026-12-01T13:30:00.000Z',
      subtasks: [],
      dependencyIds: []
    });
    const before = await taskRepo.listTasks();
    const app = createApp({ taskRepo, providerStore });
    const server = app.listen(0);
    try {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      const base = `http://127.0.0.1:${port}`;
      for (const transcript of [
        'Push gym by one hour',
        'Make gym high priority',
        'Mark DBMS assignment done',
        'undo',
        'next task',
        'cancel karo'
      ]) {
        const res = await fetch(`${base}/api/voice/understand`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ transcript })
        });
        expect(res.status).toBe(200);
        expect((await taskRepo.listTasks()).map((t) => t.id).sort()).toEqual(
          before.map((t) => t.id).sort()
        );
      }
    } finally {
      server.close();
    }
  });

  it('rejects needsChoice and missing targets, and rolls back on apply failure', async () => {
    const taskRepo = new InMemoryTaskRepository();
    const providerStore = new InMemoryProviderStore();
    await Promise.all([taskRepo.init(), providerStore.init()]);
    const gym = await taskRepo.createTask({
      title: 'Gym',
      status: 'todo',
      priority: 'medium',
      effortMinutes: 60,
      scheduledFor: '2026-12-01T13:30:00.000Z',
      subtasks: [],
      dependencyIds: []
    });
    const before = await taskRepo.listTasks();
    const app = createApp({ taskRepo, providerStore });
    const server = app.listen(0);
    try {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      const base = `http://127.0.0.1:${port}`;

      const chooseRes = await fetch(`${base}/api/tasks/batch`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          changes: [
            {
              id: 'chg_choose',
              action: 'delete',
              badge: 'Choose',
              title: 'Physics',
              priority: 'medium',
              needsChoice: {
                reason: 'ambiguous_target',
                query: 'physics',
                candidates: [
                  { id: 'a', title: 'Physics lab', scheduledFor: null },
                  { id: 'b', title: 'Physics revision', scheduledFor: null }
                ]
              },
              subtasks: [],
              dependencyIds: []
            }
          ]
        })
      });
      expect(chooseRes.status).toBe(400);

      const missingRes = await fetch(`${base}/api/tasks/batch`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          changes: [
            {
              id: 'chg_missing',
              action: 'update',
              badge: 'Moved',
              targetTaskId: 'missing_task',
              targetTaskTitle: 'Gone',
              title: 'Gone',
              priority: 'high',
              subtasks: [],
              dependencyIds: []
            }
          ]
        })
      });
      expect(missingRes.status).toBe(409);
      expect((await taskRepo.listTasks()).length).toBe(before.length);

      const originalUpdate = taskRepo.updateTask.bind(taskRepo);
      let calls = 0;
      taskRepo.updateTask = async (id, input) => {
        calls += 1;
        if (calls === 2) throw new Error('simulated failure');
        return originalUpdate(id, input);
      };

      const rollbackRes = await fetch(`${base}/api/tasks/batch`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          changes: [
            {
              id: 'chg_1',
              action: 'update',
              badge: 'Priority',
              targetTaskId: gym.id,
              targetTaskTitle: gym.title,
              title: gym.title,
              priority: 'high',
              subtasks: [],
              dependencyIds: []
            },
            {
              id: 'chg_2',
              action: 'update',
              badge: 'Priority',
              targetTaskId: gym.id,
              targetTaskTitle: gym.title,
              title: gym.title,
              priority: 'low',
              subtasks: [],
              dependencyIds: []
            }
          ]
        })
      });
      expect(rollbackRes.status).toBe(500);
      const body = (await rollbackRes.json()) as { rolledBack?: boolean };
      expect(body.rolledBack).toBe(true);
      expect((await taskRepo.getTask(gym.id))?.priority).toBe('medium');
    } finally {
      server.close();
    }
  });

  it('ollamaBaseUrl uses LOCAL_LLM_URL origin when OLLAMA_BASE_URL is unset', () => {
    const prevOllama = process.env.OLLAMA_BASE_URL;
    const prevLlm = process.env.LOCAL_LLM_URL;
    delete process.env.OLLAMA_BASE_URL;
    process.env.LOCAL_LLM_URL = 'http://example.test:11434/v1/chat/completions';
    expect(ollamaBaseUrl()).toBe('http://example.test:11434');
    if (prevOllama === undefined) delete process.env.OLLAMA_BASE_URL;
    else process.env.OLLAMA_BASE_URL = prevOllama;
    if (prevLlm === undefined) delete process.env.LOCAL_LLM_URL;
    else process.env.LOCAL_LLM_URL = prevLlm;
  });

  it('falls back to Rules when the active local LLM is unreachable', async () => {
    const taskRepo = new InMemoryTaskRepository();
    const providerStore = new InMemoryProviderStore();
    await Promise.all([taskRepo.init(), providerStore.init()]);
    await providerStore.saveConfig({
      job: 'llm',
      providerId: 'local-llm',
      baseUrl: 'http://127.0.0.1:1/v1/chat/completions',
      model: 'llama3.2',
      isActive: true,
      isConnected: true,
      lastError: null
    });
    const before = await taskRepo.listTasks();
    const app = createApp({ taskRepo, providerStore });
    const server = app.listen(0);
    try {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      const base = `http://127.0.0.1:${port}`;

      const gymRes = await fetch(`${base}/api/voice/understand`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ transcript: 'Aaj shaam 6 baje gym jaana hai' })
      });
      expect(gymRes.status).toBe(200);
      const gymBody = (await gymRes.json()) as UnderstandResponseDto;
      expect(gymBody.engineUsed).toBe('Rules (model unavailable)');
      expect(gymBody.notice).toEqual({ type: 'model_unavailable', message: MODEL_UNAVAILABLE });
      expect(gymBody.changes.length).toBeGreaterThan(0);
      expect((await taskRepo.listTasks()).map((t) => t.id).sort()).toEqual(
        before.map((t) => t.id).sort()
      );

      const missRes = await fetch(`${base}/api/voice/understand`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ transcript: 'xyz' })
      });
      expect(missRes.status).toBe(200);
      const missBody = (await missRes.json()) as UnderstandResponseDto;
      // Junk speech becomes Check/unclear cards instead of inventing a task.
      expect(missBody.changes.every((c) => c.action === 'unclear')).toBe(true);
      expect(missBody.changes.some((c) => c.action === 'add')).toBe(false);
      expect(missBody.engineUsed).toBe('Rules (model unavailable)');
      expect(missBody.notice).toEqual({ type: 'model_unavailable', message: MODEL_UNAVAILABLE });
      expect(missBody.commandAction?.message ?? '').toMatch(/not reachable|not running|unavailable/i);
    } finally {
      server.close();
    }
  });

  it('lets a valid LLM answer decide row 3, and drops a bad target', async () => {
    const taskRepo = new InMemoryTaskRepository();
    const providerStore = new InMemoryProviderStore();
    await Promise.all([taskRepo.init(), providerStore.init()]);
    await providerStore.saveConfig({
      job: 'llm',
      providerId: 'gemini',
      apiKey: 'test-key-not-used',
      model: 'gemini-2.5-flash',
      isActive: true,
      isConnected: true
    });
    const before = taskSnapshot(await taskRepo.listTasks());
    const lab = (await taskRepo.listTasks()).find((task) => task.title === 'Lab record');
    expect(lab?.id).toBeTruthy();
    const app = createApp({ taskRepo, providerStore });
    const server = app.listen(0);
    try {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      const base = `http://127.0.0.1:${port}`;

      llmStub.mode = 'return';
      llmStub.value = [
        {
          id: 'llm_gym',
          action: 'add',
          badge: 'New',
          title: 'Gym',
          description: 'LLM decided gym shift',
          priority: 'medium',
          scheduledFor: '2026-12-03T13:30:00.000Z',
          subtasks: [],
          dependencyIds: []
        },
        {
          id: 'llm_lab',
          action: 'remind',
          badge: 'Reminder',
          targetTaskId: lab?.id,
          targetTaskTitle: 'Lab record',
          title: 'Lab record',
          description: 'LLM decided lab reminder',
          priority: 'medium',
          reminderOffsetMinutes: 60,
          subtasks: [],
          dependencyIds: []
        }
      ];
      const validRes = await fetch(`${base}/api/voice/understand`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ transcript: ROW3 })
      });
      expect(validRes.status).toBe(200);
      const validBody = (await validRes.json()) as UnderstandResponseDto;
      expect(validBody.engineUsed).toBe('Gemini');
      expect(validBody.changes.some((change) => change.description === 'LLM decided gym shift')).toBe(true);
      expect(validBody.changes.some((change) => change.description === 'LLM decided lab reminder')).toBe(true);
      expect(validBody.notice).toBeUndefined();
      expect(taskSnapshot(await taskRepo.listTasks())).toEqual(before);

      llmStub.mode = 'throw';
      llmStub.error = new SyntaxError('Unexpected token i in JSON');
      const invalidRes = await fetch(`${base}/api/voice/understand`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ transcript: ROW3 })
      });
      expect(invalidRes.status).toBe(200);
      const invalidBody = (await invalidRes.json()) as UnderstandResponseDto;
      expect(invalidBody.engineUsed).toBe('Rules');
      expect(invalidBody.notice).toBeUndefined();
      expect(invalidBody.changes.length).toBeGreaterThan(0);
      expect(invalidBody.changes.some((change) => change.description === 'LLM decided gym shift')).toBe(false);
      expect(taskSnapshot(await taskRepo.listTasks())).toEqual(before);

      llmStub.mode = 'return';
      llmStub.value = [
        {
          id: 'llm_bad',
          action: 'reschedule',
          badge: 'Moved',
          targetTaskId: 'missing-task',
          title: 'Gym',
          priority: 'medium',
          subtasks: [],
          dependencyIds: []
        },
        {
          id: 'llm_lab_ok',
          action: 'remind',
          badge: 'Reminder',
          targetTaskId: lab?.id,
          targetTaskTitle: 'Lab record',
          title: 'Lab record',
          description: 'LLM decided lab reminder',
          priority: 'medium',
          reminderOffsetMinutes: 60,
          subtasks: [],
          dependencyIds: []
        }
      ];
      const droppedRes = await fetch(`${base}/api/voice/understand`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ transcript: ROW3 })
      });
      expect(droppedRes.status).toBe(200);
      const droppedBody = (await droppedRes.json()) as UnderstandResponseDto;
      expect(droppedBody.changes.some((change) => change.targetTaskId === 'missing-task')).toBe(false);
      expect(droppedBody.changes.some((change) => change.description === 'LLM decided lab reminder')).toBe(true);
      expect(droppedBody.engineUsed).toBe('Gemini');
      expect(taskSnapshot(await taskRepo.listTasks())).toEqual(before);
    } finally {
      server.close();
    }
  });

  it('answers 200 with Rules when the local model throws a network error', async () => {
    const taskRepo = new InMemoryTaskRepository();
    const providerStore = new InMemoryProviderStore();
    await Promise.all([taskRepo.init(), providerStore.init()]);
    await providerStore.saveConfig({
      job: 'llm',
      providerId: 'local-llm',
      baseUrl: 'http://127.0.0.1:9/v1/chat/completions',
      model: 'qwen2.5:7b',
      isActive: true,
      isConnected: true
    });
    const before = taskSnapshot(await taskRepo.listTasks());
    llmStub.mode = 'throw';
    llmStub.error = new Error('fetch failed');
    const app = createApp({ taskRepo, providerStore });
    const server = app.listen(0);
    try {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      const base = `http://127.0.0.1:${port}`;
      const res = await fetch(`${base}/api/voice/understand`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ transcript: ROW3 })
      });
      expect(res.status).toBe(200);
      const body = (await res.json()) as UnderstandResponseDto;
      expect(body.engineUsed).toBe('Rules (model unavailable)');
      expect(body.notice).toEqual({ type: 'model_unavailable', message: MODEL_UNAVAILABLE });
      expect(body.changes.length).toBeGreaterThan(0);
      expect(taskSnapshot(await taskRepo.listTasks())).toEqual(before);
    } finally {
      server.close();
    }
  });

  it('annotates clashes on understand and schedule/check without writes', async () => {
    const taskRepo = new InMemoryTaskRepository();
    const providerStore = new InMemoryProviderStore();
    await Promise.all([taskRepo.init(), providerStore.init()]);
    const before = await taskRepo.listTasks();
    const seedSummary = await taskRepo.getSummary();
    expect(seedSummary.conflictCount ?? 0).toBe(0);

    const app = createApp({ taskRepo, providerStore });
    const server = app.listen(0);
    try {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      const base = `http://127.0.0.1:${port}`;

      const understandRes = await fetch(`${base}/api/voice/understand`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          transcript:
            'Add chemistry notes tomorrow at 6 pm for 1 hour. Add biology notes tomorrow at 6 pm for 1 hour.'
        })
      });
      expect(understandRes.status).toBe(200);
      const understood = (await understandRes.json()) as UnderstandResponseDto;
      expect(understood.summary.conflictCount).toBe(2);
      expect(understood.changes.every((c) => (c.conflicts?.length ?? 0) > 0)).toBe(true);
      expect((await taskRepo.listTasks()).map((t) => t.id).sort()).toEqual(
        before.map((t) => t.id).sort()
      );

      const checkRes = await fetch(`${base}/api/schedule/check`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ changes: understood.changes })
      });
      expect(checkRes.status).toBe(200);
      const checked = (await checkRes.json()) as {
        summary: { conflictCount?: number };
        changes: UnderstandResponseDto['changes'];
      };
      expect(checked.summary.conflictCount).toBe(2);
      expect(checked.changes.every((c) => (c.conflicts?.length ?? 0) > 0)).toBe(true);
      expect((await taskRepo.listTasks()).map((t) => t.id).sort()).toEqual(
        before.map((t) => t.id).sort()
      );

      await taskRepo.createTask({
        title: 'Overlap A',
        status: 'todo',
        priority: 'medium',
        effortMinutes: 60,
        scheduledFor: '2026-12-01T12:30:00.000Z',
        subtasks: [],
        dependencyIds: []
      });
      await taskRepo.createTask({
        title: 'Overlap B',
        status: 'todo',
        priority: 'medium',
        effortMinutes: 60,
        scheduledFor: '2026-12-01T12:30:00.000Z',
        subtasks: [],
        dependencyIds: []
      });
      const overlapSummary = await fetch(`${base}/api/tasks/summary`).then(
        (r) => r.json() as Promise<{ conflictCount?: number }>
      );
      expect(overlapSummary.conflictCount).toBe(2);
    } finally {
      server.close();
    }
  });

  it('batch keep_both and shift_next_free clash resolutions', async () => {
    const taskRepo = new InMemoryTaskRepository();
    const providerStore = new InMemoryProviderStore();
    await Promise.all([taskRepo.init(), providerStore.init()]);
    const app = createApp({ taskRepo, providerStore });
    const server = app.listen(0);
    try {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      const base = `http://127.0.0.1:${port}`;

      const keepRes = await fetch(`${base}/api/tasks/batch`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          changes: [
            {
              id: 'chg_chem',
              action: 'add',
              badge: 'New',
              title: 'Chemistry notes',
              priority: 'medium',
              effortMinutes: 60,
              scheduledFor: '2026-12-02T12:30:00.000Z',
              resolution: 'keep_both',
              subtasks: [],
              dependencyIds: []
            },
            {
              id: 'chg_bio',
              action: 'add',
              badge: 'New',
              title: 'Biology notes',
              priority: 'medium',
              effortMinutes: 60,
              scheduledFor: '2026-12-02T12:30:00.000Z',
              resolution: 'keep_both',
              subtasks: [],
              dependencyIds: []
            }
          ]
        })
      });
      expect(keepRes.status).toBe(200);
      const kept = (await keepRes.json()) as { conflictsKept?: number; appliedCount: number };
      expect(kept.appliedCount).toBe(2);
      expect(kept.conflictsKept).toBe(2);

      const freeSlot = '2026-12-03T14:30:00.000Z';
      const staleRes = await fetch(`${base}/api/tasks/batch`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          changes: [
            {
              id: 'chg_stale',
              action: 'add',
              badge: 'New',
              title: 'Taken slot task',
              priority: 'medium',
              effortMinutes: 60,
              scheduledFor: freeSlot,
              resolution: 'shift_next_free',
              subtasks: [],
              dependencyIds: []
            }
          ]
        })
      });
      // First approve lands the slot; second approve of the same slot should 409.
      expect(staleRes.status).toBe(200);

      const clashRes = await fetch(`${base}/api/tasks/batch`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          changes: [
            {
              id: 'chg_taken',
              action: 'add',
              badge: 'New',
              title: 'Wants same slot',
              priority: 'medium',
              effortMinutes: 60,
              scheduledFor: freeSlot,
              resolution: 'shift_next_free',
              suggestedStart: freeSlot,
              subtasks: [],
              dependencyIds: []
            }
          ]
        })
      });
      expect(clashRes.status).toBe(409);
      const clashBody = (await clashRes.json()) as {
        error: string;
        changeId?: string;
        suggestedStart?: string | null;
      };
      expect(clashBody.error).toBe('That free slot was just taken.');
      expect(clashBody.changeId).toBe('chg_taken');
      expect(clashBody.suggestedStart).toBeTruthy();
      expect(clashBody.suggestedStart).not.toBe(freeSlot);

      const okSlot = clashBody.suggestedStart!;
      const okRes = await fetch(`${base}/api/tasks/batch`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          changes: [
            {
              id: 'chg_ok',
              action: 'add',
              badge: 'New',
              title: 'Moved free slot',
              priority: 'medium',
              effortMinutes: 60,
              scheduledFor: okSlot,
              resolution: 'shift_next_free',
              subtasks: [],
              dependencyIds: []
            }
          ]
        })
      });
      expect(okRes.status).toBe(200);
      const okBody = (await okRes.json()) as {
        applied: Array<{ scheduledFor: string | null }>;
      };
      expect(okBody.applied[0]?.scheduledFor).toBe(okSlot);
    } finally {
      server.close();
    }
  });

  it('approving a complete card reduces totalTasks and totalMinutes', async () => {
    const taskRepo = new InMemoryTaskRepository();
    const providerStore = new InMemoryProviderStore();
    await Promise.all([taskRepo.init(), providerStore.init()]);
    const created = await taskRepo.createTask({
      title: 'Finish lab',
      status: 'todo',
      priority: 'medium',
      effortMinutes: 45,
      scheduledFor: '2026-12-01T12:30:00.000Z',
      subtasks: [],
      dependencyIds: []
    });
    const before = await taskRepo.getSummary();
    const app = createApp({ taskRepo, providerStore });
    const server = app.listen(0);
    try {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      const base = `http://127.0.0.1:${port}`;
      const approveRes = await fetch(`${base}/api/tasks/batch`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          changes: [
            {
              id: 'chg_done',
              action: 'complete',
              badge: 'Done',
              targetTaskId: created.id,
              targetTaskTitle: created.title,
              title: created.title,
              priority: 'medium',
              status: 'done',
              subtasks: [],
              dependencyIds: []
            }
          ]
        })
      });
      expect(approveRes.status).toBe(200);
      const approved = (await approveRes.json()) as {
        summary: { totalTasks: number; totalMinutes: number };
      };
      expect(approved.summary.totalTasks).toBe(before.totalTasks - 1);
      expect(approved.summary.totalMinutes).toBe(before.totalMinutes - 45);
    } finally {
      server.close();
    }
  });
});
