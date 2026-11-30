import { Router } from 'express';
import { z } from 'zod';
import {
  cleanTranscript,
  extractProposedChangesWithRules,
  applySpokenReminders,
  groundProposedChanges,
  limitEffortToSpokenWords,
  MISSING_KEY_MESSAGE,
  ProposedChangeSchema,
  routeVoiceIntent,
  validateBatchDependencies,
  type ProposedChange,
  type UnderstandResponseDto
} from '@rubi/shared';
import { type TaskRepository } from '../db/repository.js';
import { type ProviderStore } from '../db/providerStore.js';
import { type ExtrasStore } from '../db/extrasStore.js';
import { understandWithLlmProvider } from '../services/llmService.js';

const UnderstandRequestSchema = z.object({
  transcript: z.string().trim().min(1, 'Transcript is required'),
  confidence: z.number().min(0).max(1).nullable().optional(),
  language: z.enum(['english', 'hindi', 'hinglish']).optional()
});

const BatchApproveSchema = z.object({
  changes: z.array(ProposedChangeSchema).min(1, 'At least one change is required'),
  transcript: z.string().optional()
});

export function createVoiceRouter(
  taskRepo: TaskRepository,
  providerStore: ProviderStore,
  extrasStore: ExtrasStore
): Router {
  const router = Router();

  router.post('/voice/understand', async (req, res) => {
    const parsed = UnderstandRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Transcript is required.' });
      return;
    }

    try {
      const [existingTasks, dictionary, settings, activeLlm] = await Promise.all([
        taskRepo.listTasks({ filter: 'all' }),
        extrasStore.listDictionary(),
        extrasStore.getSettings(),
        providerStore.getActiveRawConfig('llm')
      ]);

      const cleanedTranscript = cleanTranscript(parsed.data.transcript, dictionary);
      if (!cleanedTranscript) {
        res.status(422).json({ error: 'No speech detected. Try again.' });
        return;
      }

      // Simple commands handled directly by rules with no model call
      const simpleIntent = routeVoiceIntent(cleanedTranscript);
      const isSimpleSingleCommand =
        !cleanedTranscript.includes('.') &&
        (simpleIntent === 'command_show' || simpleIntent === 'command_done');

      // 1. Run deterministic Rules Engine first (100% offline, pure Hinglish domain logic)
      const rulesResult = extractProposedChangesWithRules(cleanedTranscript, existingTasks, new Date());
      let changes: ProposedChange[] = rulesResult.changes;
      let commandAction: UnderstandResponseDto['commandAction'] = rulesResult.commandAction;
      let engineUsed = 'Rules';

      // 2. If a Cloud or Local LLM is active, run in Hybrid Mode (Rules + LLM)
      if (!isSimpleSingleCommand && activeLlm && activeLlm.catalog.id !== 'rules') {
        if (activeLlm.catalog.requiresKey && !activeLlm.config.apiKey?.trim()) {
          res.status(400).json({ code: 'MISSING_KEY', error: MISSING_KEY_MESSAGE });
          return;
        }

        try {
          const llmChanges = await understandWithLlmProvider({
            providerId: activeLlm.catalog.id,
            apiKey: activeLlm.config.apiKey,
            baseUrl: activeLlm.config.baseUrl,
            model: activeLlm.config.model || activeLlm.catalog.defaultModel,
            cleanedTranscript,
            existingTasks,
            timezone: settings.timezone || 'Asia/Kolkata'
          });

          if (llmChanges.length > 0) {
            const llmCopiedTheParagraph = llmChanges.some((change) => change.title.trim().split(/\s+/).length > 10);
            if (llmCopiedTheParagraph && rulesResult.changes.length > 0) {
              changes = rulesResult.changes;
              engineUsed = 'Rules';
            } else {
              changes = llmChanges.map((lc, idx) => {
                const ruleMatch =
                  rulesResult.changes.find(
                    (rule) =>
                      rule.action === lc.action &&
                      (rule.title.toLowerCase() === lc.title.toLowerCase() ||
                        rule.targetTaskId === lc.targetTaskId)
                  ) ?? rulesResult.changes[idx];
                const llmTitleIsLong = lc.title.trim().split(/\s+/).length > 8;
                return {
                  ...lc,
                  title: llmTitleIsLong && ruleMatch ? ruleMatch.title : lc.title,
                  description: lc.description || ruleMatch?.description || null,
                  subtasks: lc.subtasks?.length ? lc.subtasks : ruleMatch?.subtasks ?? [],
                  deadline: lc.deadline || ruleMatch?.deadline || null,
                  scheduledFor: lc.scheduledFor || ruleMatch?.scheduledFor || null,
                  reminderOffsetMinutes: ruleMatch?.reminderOffsetMinutes ?? lc.reminderOffsetMinutes ?? null,
                  remindAt: ruleMatch?.remindAt ?? lc.remindAt ?? null
                };
              });
              engineUsed = activeLlm.catalog.name;
            }
          } else if (rulesResult.changes.length > 0) {
            changes = rulesResult.changes;
            engineUsed = 'Rules';
          }
        } catch (llmErr) {
          // Graceful fallback to Rules engine if local server or cloud API encounters an error
          if (rulesResult.changes.length > 0) {
            changes = rulesResult.changes;
            commandAction = rulesResult.commandAction;
            engineUsed = 'Rules';
          } else {
            throw llmErr;
          }
        }
      }

      changes = limitEffortToSpokenWords(changes, cleanedTranscript);
      changes = groundProposedChanges(changes, cleanedTranscript, existingTasks);
      changes = applySpokenReminders(
        changes,
        cleanedTranscript,
        new Date(),
        settings.defaultReminderOffsetMinutes ?? 30
      );

      const cycleCheck = validateBatchDependencies(existingTasks, changes);
      const addedAndMoved = changes.filter((c) => c.action !== 'delete');
      const totalMinutes = addedAndMoved.reduce((sum, c) => sum + (c.effortMinutes ?? 0), 0);

      await taskRepo.addActivity({
        type: 'voice_capture',
        summary: `Captured ${changes.length} proposed change${changes.length === 1 ? '' : 's'} (${engineUsed})`,
        transcript: cleanedTranscript
      });

      const payload: UnderstandResponseDto = {
        rawTranscript: parsed.data.transcript,
        cleanedTranscript,
        changes,
        commandAction,
        summary: {
          totalTasks: changes.length,
          totalMinutes
        },
        cycleCheck,
        engineUsed
      };

      res.json(payload);
    } catch (err) {
      const typed = err as Error & { code?: string };
      if (typed.code === 'MISSING_KEY') {
        res.status(400).json({ code: 'MISSING_KEY', error: MISSING_KEY_MESSAGE });
        return;
      }
      res.status(502).json({ error: typed.message });
    }
  });

  router.post('/tasks/batch', async (req, res) => {
    const parsed = BatchApproveSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid batch payload' });
      return;
    }

    try {
      const existingTasks = await taskRepo.listTasks({ filter: 'all' });
      const cycleCheck = validateBatchDependencies(existingTasks, parsed.data.changes);
      if (cycleCheck.hasCycle) {
        res.status(400).json({
          error: `Cannot approve: dependency cycle detected (${cycleCheck.cyclePath.join(' -> ')})`
        });
        return;
      }

      const snapshotSummary = `${parsed.data.changes.length} task change${parsed.data.changes.length === 1 ? '' : 's'}`;
      const undo = await extrasStore.createUndoSnapshot(snapshotSummary, existingTasks);

      let appliedCount = 0;
      for (const ch of parsed.data.changes) {
        if (ch.action === 'add') {
          await taskRepo.createTask({
            title: ch.title,
            description: ch.description ?? null,
            status: ch.status ?? 'todo',
            priority: ch.priority ?? 'medium',
            effortMinutes: ch.effortMinutes ?? null,
            timeSlot: ch.timeSlot ?? null,
            scheduledFor: ch.scheduledFor ?? null,
            deadline: ch.deadline ?? null,
            reminderOffsetMinutes: ch.reminderOffsetMinutes ?? null,
            remindAt: ch.remindAt ?? null,
            subtasks: ch.subtasks ?? [],
            dependencyIds: ch.dependencyIds ?? []
          });
          appliedCount += 1;
        } else if ((ch.action === 'reschedule' || ch.action === 'update') && ch.targetTaskId) {
          await taskRepo.updateTask(ch.targetTaskId, {
            title: ch.title,
            description: ch.description,
            status: ch.status,
            priority: ch.priority,
            effortMinutes: ch.effortMinutes,
            timeSlot: ch.timeSlot,
            scheduledFor: ch.scheduledFor,
            deadline: ch.deadline,
            reminderOffsetMinutes: ch.reminderOffsetMinutes,
            remindAt: ch.remindAt,
            subtasks: ch.subtasks,
            dependencyIds: ch.dependencyIds
          });
          appliedCount += 1;
        } else if (ch.action === 'delete' && ch.targetTaskId) {
          await taskRepo.deleteTask(ch.targetTaskId);
          appliedCount += 1;
        }
      }

      await taskRepo.addActivity({
        type: 'batch_approve',
        summary: `Approved ${appliedCount} task change${appliedCount === 1 ? '' : 's'}`,
        transcript: parsed.data.transcript ?? null
      });

      const summary = await taskRepo.getSummary();
      res.json({ ok: true, appliedCount, undoId: undo.id, summary });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  return router;
}
