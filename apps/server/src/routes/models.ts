import { Router } from 'express';
import { z } from 'zod';
import { findCatalogEntry, findLibraryModel, LIBRARY_PROVIDER_ID, MISSING_KEY_MESSAGE } from '@rubi/shared';
import { type ProviderStore } from '../db/providerStore.js';
import { type TaskRepository } from '../db/repository.js';
import { ollamaChatCompletionsUrl, type ModelLibrary } from '../services/modelLibraryService.js';
import { findSpeechRuntime } from '../services/librarySpeech.js';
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
  language: z.enum(['english', 'hindi', 'hinglish']).optional(),
  /** Whisper-style translation to English (/audio/translations). */
  translate: z.boolean().optional()
});

export function createModelsRouter(
  providerStore: ProviderStore,
  taskRepo: TaskRepository,
  modelLibrary?: ModelLibrary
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

  router.get('/models/discover', async (req, res) => {
    const rawUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
    const apiKey = typeof req.query.apiKey === 'string' ? req.query.apiKey.trim() : '';
    if (!rawUrl) {
      res.status(400).json({ error: 'URL parameter is required' });
      return;
    }

    const cleanUrl = rawUrl.replace(/\/+$/, '');
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

    const candidates = [
      cleanUrl.endsWith('/models') ? cleanUrl : `${cleanUrl}/models`,
      cleanUrl.endsWith('/v1') ? `${cleanUrl}/models` : `${cleanUrl}/v1/models`,
      `${cleanUrl.replace(/\/v1.*$/, '')}/api/tags` // Ollama native
    ];

    const discovered = new Set<string>();
    let lastError = '';

    for (const endpoint of candidates) {
      try {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 4000);
        const response = await fetch(endpoint, { method: 'GET', headers, signal: controller.signal });
        clearTimeout(timeout);
        if (response.ok) {
          const data = (await response.json()) as {
            data?: Array<{ id?: string }>;
            models?: Array<{ name?: string; model?: string; id?: string }>;
          };
          if (Array.isArray(data.data)) {
            for (const item of data.data) {
              if (item.id) discovered.add(item.id);
            }
          }
          if (Array.isArray(data.models)) {
            for (const item of data.models) {
              const name = item.name || item.model || item.id;
              if (name) discovered.add(name);
            }
          }
          if (discovered.size > 0) break;
        }
      } catch (err) {
        lastError = (err as Error).message;
      }
    }

    if (discovered.size === 0) {
      res.status(404).json({
        ok: false,
        error: `Could not discover models from ${cleanUrl}. Ensure the local model server (Ollama, LM Studio, etc.) is running.`,
        details: lastError
      });
      return;
    }

    res.json({ ok: true, models: Array.from(discovered).sort() });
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

    if (test.ok && modelLibrary && providerId !== LIBRARY_PROVIDER_ID[job]) {
      await modelLibrary.clearSelected(job);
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

    if (
      (providerId === 'local-llm' || providerId === 'local-stt') &&
      existing?.lastError
    ) {
      res.status(409).json({
        error: `Connect failed: ${existing.lastError}. Fix the URL or start the server first.`
      });
      return;
    }

    const saved = await providerStore.saveConfig({
      job,
      providerId,
      language: language ?? existing?.language ?? 'hinglish',
      isActive: true,
      isConnected: !entry.requiresKey ? true : Boolean(existing?.isConnected)
    });

    if (modelLibrary && providerId !== LIBRARY_PROVIDER_ID[job]) {
      await modelLibrary.clearSelected(job);
    }

    const overview = await providerStore.getOverview();
    res.json({ ok: true, provider: saved, overview });
  });

  router.get('/models/library', async (_req, res) => {
    if (!modelLibrary) {
      res.json({ models: [] });
      return;
    }
    try {
      const models = await libraryViews(providerStore, modelLibrary);
      res.json({ models });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  router.post('/models/library/download', async (req, res) => {
    if (!modelLibrary) {
      res.status(503).json({ error: 'Model library is not available.' });
      return;
    }
    const id = typeof req.body?.id === 'string' ? req.body.id : '';
    if (!findLibraryModel(id)) {
      res.status(404).json({ error: 'Model not found' });
      return;
    }
    try {
      modelLibrary.startDownload(id);
      const models = await libraryViews(providerStore, modelLibrary);
      res.status(202).json({ ok: true, models });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  router.post('/models/library/cancel', async (req, res) => {
    if (!modelLibrary) {
      res.status(503).json({ error: 'Model library is not available.' });
      return;
    }
    const id = typeof req.body?.id === 'string' ? req.body.id : '';
    modelLibrary.cancelDownload(id);
    const models = await libraryViews(providerStore, modelLibrary);
    res.json({ ok: true, models });
  });

  router.post('/models/library/remove', async (req, res) => {
    if (!modelLibrary) {
      res.status(503).json({ error: 'Model library is not available.' });
      return;
    }
    const id = typeof req.body?.id === 'string' ? req.body.id : '';
    try {
      await modelLibrary.removeDownload(id);
      const overview = await providerStore.getOverview();
      const models = await libraryViews(providerStore, modelLibrary);
      res.json({ ok: true, models, overview });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  router.post('/models/library/use', async (req, res) => {
    if (!modelLibrary) {
      res.status(503).json({ error: 'Model library is not available.' });
      return;
    }
    const id = typeof req.body?.id === 'string' ? req.body.id : '';
    const entry = findLibraryModel(id);
    if (!entry) {
      res.status(404).json({ error: 'Model not found' });
      return;
    }

    try {
      const filePath = await modelLibrary.fileFor(entry);
      if (!filePath) {
        res.status(400).json({ error: 'Download the model first.' });
        return;
      }

      let notice: string | null = null;
      if (entry.job === 'llm') {
        const running = await modelLibrary.prepareDecisionRuntime(entry, filePath);
        if (!running) {
          res.status(400).json({
            error:
              'The model is saved on this computer. Install Ollama and click Use again so R.U.B.I. can run it for task understanding.'
          });
          return;
        }
        notice = 'Ollama is running this model for task understanding.';
      }

      await modelLibrary.select(id);

      await providerStore.saveConfig({
        job: entry.job,
        providerId: LIBRARY_PROVIDER_ID[entry.job],
        model: entry.name,
        baseUrl: entry.job === 'llm' ? ollamaChatCompletionsUrl() : null,
        isActive: true,
        isConnected: true,
        lastError: null
      });

      if (entry.job === 'stt') {
        const runtime = await findSpeechRuntime();
        notice = runtime
          ? 'This downloaded speech model is ready. The first transcription loads it, so that one can take a little longer.'
          : 'The model is saved on this computer, but the local speech program is not installed. A clone does not include it.';
      }

      const overview = await providerStore.getOverview();
      const models = await libraryViews(providerStore, modelLibrary);
      res.json({ ok: true, overview, models, notice });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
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
        mimeType: parsed.data.mimeType,
        translate: parsed.data.translate === true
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

async function libraryViews(providerStore: ProviderStore, modelLibrary: ModelLibrary) {
  const overview = await providerStore.getOverview();
  const [sttId, llmId] = await Promise.all([modelLibrary.selectedId('stt'), modelLibrary.selectedId('llm')]);
  return modelLibrary.list({
    stt: overview.activeStt?.catalog.id === LIBRARY_PROVIDER_ID.stt ? sttId : null,
    llm: overview.activeLlm?.catalog.id === LIBRARY_PROVIDER_ID.llm ? llmId : null
  });
}
