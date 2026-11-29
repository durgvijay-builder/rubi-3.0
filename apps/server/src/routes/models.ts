import { Router } from 'express';
import { z } from 'zod';
import { findCatalogEntry, MISSING_KEY_MESSAGE } from '@rubi/shared';
import { type ProviderStore } from '../db/providerStore.js';
import { type TaskRepository } from '../db/repository.js';
import { testProviderConnection, transcribeAudioWithProvider } from '../services/sttService.js';

const ConnectSchema = z.object({
  job: z.enum(['stt', 'llm']),
  providerId: z.string().min(1),
  apiKey: z.string().optional(),
  baseUrl: z.string().optional(),
  model: z.string().optional(),
  language: z.enum(['english', 'hindi', 'hinglish']).optional().default('hinglish')
});

const UseProviderSchema = z.object({
  job: z.enum(['stt', 'llm']),
  providerId: z.string().min(1),
  language: z.enum(['english', 'hindi', 'hinglish']).optional()
});

const TranscribeSchema = z.object({
  audioBase64: z.string().min(1),
  mimeType: z.string().optional().default('audio/webm'),
  language: z.enum(['english', 'hindi', 'hinglish']).optional()
});

export function createModelsRouter(
  providerStore: ProviderStore,
  taskRepo: TaskRepository
): Router {
  const router = Router();

  router.get('/models', async (_req, res) => {
    try {
      const overview = await providerStore.getOverview();
      res.json(overview);
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  router.post('/models/connect', async (req, res) => {
    const parsed = ConnectSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid provider payload' });
      return;
    }

    const { job, providerId, apiKey, baseUrl, model, language } = parsed.data;
    const entry = findCatalogEntry(job, providerId);
    if (!entry) {
      res.status(404).json({ error: 'Provider not found' });
      return;
    }

    const existing = await providerStore.getRawConfig(job, providerId);
    const effectiveKey = apiKey && apiKey.trim().length > 0 ? apiKey.trim() : existing?.apiKey ?? null;
    const effectiveBaseUrl = baseUrl?.trim() || existing?.baseUrl || entry.defaultBaseUrl || null;
    const effectiveModel = model?.trim() || existing?.model || entry.defaultModel;

    if (entry.requiresKey && !effectiveKey) {
      res.status(400).json({ code: 'MISSING_KEY', error: MISSING_KEY_MESSAGE });
      return;
    }

    const test = await testProviderConnection({
      job,
      providerId,
      apiKey: effectiveKey,
      baseUrl: effectiveBaseUrl,
      model: effectiveModel
    });

    const saved = await providerStore.saveConfig({
      job,
      providerId,
      apiKey: effectiveKey,
      baseUrl: effectiveBaseUrl,
      model: effectiveModel,
      language,
      isConnected: test.ok,
      isActive: test.ok ? true : existing?.isActive ?? false,
      lastTestedAt: new Date(),
      lastError: test.ok ? null : test.message
    });

    if (!test.ok) {
      res.status(400).json({
        ok: false,
        error: test.message,
        provider: saved
      });
      return;
    }

    await taskRepo.addActivity({
      type: 'model_connect',
      summary: `Connected ${entry.name} (${job === 'stt' ? 'Speech to text' : 'Task understanding'})`
    });

    const overview = await providerStore.getOverview();
    res.json({ ok: true, message: test.message, provider: saved, overview });
  });

  router.post('/models/use', async (req, res) => {
    const parsed = UseProviderSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid request' });
      return;
    }

    const { job, providerId, language } = parsed.data;
    const entry = findCatalogEntry(job, providerId);
    if (!entry) {
      res.status(404).json({ error: 'Provider not found' });
      return;
    }

    const existing = await providerStore.getRawConfig(job, providerId);
    if (entry.requiresKey && !existing?.apiKey) {
      res.status(400).json({ code: 'MISSING_KEY', error: MISSING_KEY_MESSAGE });
      return;
    }

    const saved = await providerStore.saveConfig({
      job,
      providerId,
      language: language ?? existing?.language ?? 'hinglish',
      isActive: true,
      isConnected: !entry.requiresKey ? true : Boolean(existing?.isConnected)
    });

    const overview = await providerStore.getOverview();
    res.json({ ok: true, provider: saved, overview });
  });

  router.post('/voice/transcribe', async (req, res) => {
    const parsed = TranscribeSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Audio payload is required.' });
      return;
    }

    const active = await providerStore.getActiveRawConfig('stt');
    if (!active) {
      res.status(400).json({ code: 'MISSING_KEY', error: MISSING_KEY_MESSAGE });
      return;
    }

    if (active.catalog.requiresKey && !active.config.apiKey?.trim()) {
      res.status(400).json({ code: 'MISSING_KEY', error: MISSING_KEY_MESSAGE });
      return;
    }

    if (active.catalog.mode === 'browser') {
      res.status(400).json({
        error: 'Browser speech runs directly in your browser. Switch to a cloud or local model for audio upload.'
      });
      return;
    }

    try {
      const result = await transcribeAudioWithProvider({
        providerId: active.catalog.id,
        apiKey: active.config.apiKey,
        baseUrl: active.config.baseUrl,
        model: active.config.model || active.catalog.defaultModel,
        language: parsed.data.language ?? active.config.language ?? 'hinglish',
        audioBase64: parsed.data.audioBase64,
        mimeType: parsed.data.mimeType
      });

      if (!result.transcript) {
        res.status(422).json({ error: 'No speech detected. Try again.' });
        return;
      }

      res.json(result);
    } catch (err) {
      const typed = err as Error & { code?: string };
      if (typed.code === 'MISSING_KEY') {
        res.status(400).json({ code: 'MISSING_KEY', error: MISSING_KEY_MESSAGE });
        return;
      }
      res.status(502).json({ error: typed.message });
    }
  });

  return router;
}
