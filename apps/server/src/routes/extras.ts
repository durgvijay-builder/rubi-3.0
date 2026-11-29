import { Router } from 'express';
import { z } from 'zod';
import { UpdateSettingsInputSchema } from '@rubi/shared';
import { type ExtrasStore } from '../db/extrasStore.js';
import { type TaskRepository } from '../db/repository.js';

const AddDictionarySchema = z.object({
  spoken: z.string().trim().min(1, 'Spoken phrase is required').max(120),
  replacement: z.string().trim().min(1, 'Replacement word is required').max(120)
});

export function createExtrasRouter(
  extrasStore: ExtrasStore,
  taskRepo: TaskRepository
): Router {
  const router = Router();

  router.get('/dictionary', async (_req, res) => {
    try {
      const entries = await extrasStore.listDictionary();
      res.json({ entries });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  router.post('/dictionary', async (req, res) => {
    const parsed = AddDictionarySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid dictionary entry' });
      return;
    }
    try {
      const entry = await extrasStore.addDictionaryEntry(parsed.data.spoken, parsed.data.replacement);
      res.status(201).json({ entry });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  router.delete('/dictionary/:id', async (req, res) => {
    try {
      const deleted = await extrasStore.deleteDictionaryEntry(req.params.id);
      if (!deleted) {
        res.status(404).json({ error: 'Dictionary entry not found' });
        return;
      }
      res.json({ deleted: true });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  router.get('/activity', async (req, res) => {
    try {
      const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 25));
      const activities = await taskRepo.listActivities(limit);
      res.json({ activities });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  router.get('/settings', async (_req, res) => {
    try {
      const settings = await extrasStore.getSettings();
      res.json({ settings });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  router.patch('/settings', async (req, res) => {
    const parsed = UpdateSettingsInputSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid settings' });
      return;
    }
    try {
      const settings = await extrasStore.updateSettings(parsed.data);
      res.json({ settings });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  router.post('/tasks/undo/:id', async (req, res) => {
    try {
      const snapshot = await extrasStore.consumeUndoSnapshot(req.params.id);
      if (!snapshot) {
        res.status(410).json({ error: 'Undo window expired.' });
        return;
      }
      await taskRepo.restoreTasksSnapshot(snapshot.tasks);
      await taskRepo.addActivity({
        type: 'batch_undo',
        summary: `Undid: ${snapshot.summary}`
      });
      const summary = await taskRepo.getSummary();
      res.json({ ok: true, summary });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  return router;
}
