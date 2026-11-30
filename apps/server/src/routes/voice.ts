import { Router } from 'express';
import { z } from 'zod';
import {
  cleanTranscript,
  cleanTitle,
  extractProposedChangesWithRules,
  applySpokenReminders,
  groundProposedChanges,
  limitEffortToSpokenWords,
  preferRulesTasks,
  MISSING_KEY_MESSAGE,
  ProposedChangeSchema,
  roundToNearest15Minutes,
  routeVoiceIntent,
  annotateConflicts,
  titlesReferToSameTask,
  validateBatchDependencies,
  type ProposedChange,
  type TaskDto,
  type UnderstandResponseDto
} from '@rubi/shared';
import { type TaskRepository } from '../db/repository.js';
import { type ProviderStore } from '../db/providerStore.js';
import { type ExtrasStore } from '../db/extrasStore.js';
import { understandWithLlmProvider } from '../services/llmService.js';

const MODEL_UNAVAILABLE_MESSAGE =
  'The Hindi model is not running, so I used the built-in rules.';

function isLocalLlmUnreachable(err: unknown): boolean {
  const msg = err instanceof Error ? `${err.name} ${err.message}` : String(err);
  return /fetch failed|ECONNREFUSED|ENOTFOUND|ECONNRESET|AbortError|aborted|abort|timeout|network|Failed to fetch|socket/i.test(
    msg
  );
}

const UnderstandRequestSchema = z.object({
  transcript: z.string().trim().min(1, 'Transcript is required'),
  confidence: z.number().min(0).max(1).nullable().optional(),
  language: z.enum(['english', 'hindi', 'hinglish']).optional()
});

function clampIso(value: unknown): string | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  const parsed = Date.parse(value);
  if (Number.isNaN(parsed)) return null;
  return roundToNearest15Minutes(new Date(parsed)).toISOString();
}

function clampEffort(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return null;
  return Math.max(5, Math.min(1440, Math.round(value)));
}

function clampOffset(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  return Math.max(0, Math.min(10080, Math.round(value)));
}

function titleWasSpoken(title: string, transcript: string): boolean {
  const tokens = title
    .toLowerCase()
    .split(/\s+/)
    .filter((word) => word.length > 2);
  if (tokens.length === 0) return false;
  const lower = transcript.toLowerCase();
  return tokens.every((token) => lower.includes(token));
}

function shortenCardTitle(raw: string): string {
  const cleaned = cleanTitle(raw).trim();
  if (cleaned && cleaned.toLowerCase() !== 'task') return cleaned.slice(0, 200);
  return raw.trim().slice(0, 200);
}

function clauseMatch(card: ProposedChange, rule: ProposedChange): boolean {
  if (card.targetTaskId && rule.targetTaskId && card.targetTaskId === rule.targetTaskId) return true;
  const names = [card.title, card.targetTaskTitle].filter((value): value is string => Boolean(value));
  if (
    names.some(
      (name) =>
        titlesReferToSameTask(name, rule.title) ||
        (rule.targetTaskTitle ? titlesReferToSameTask(name, rule.targetTaskTitle) : false)
    )
  ) {
    return true;
  }
  const raw = `${rule.rawText ?? ''} ${rule.reason ?? ''}`.toLowerCase();
  return names.some((name) => name.length > 1 && raw.includes(name.toLowerCase()));
}

/** Keep LLM cards that pass Rules checks. A failed card is replaced by the Rules card for that clause. */
function mergeValidatedLlm(
  llmChanges: ProposedChange[],
  rulesChanges: ProposedChange[],
  existingTasks: TaskDto[],
  transcript: string
): { changes: ProposedChange[]; usedLlm: boolean } {
  const liveIds = new Set(
    existingTasks.filter((task) => task.status !== 'cancelled').map((task) => task.id)
  );
  const accepted: ProposedChange[] = [];
  const failed: ProposedChange[] = [];
  const fromLlm = new Set<string>();
  const covered = new Set<number>();

  for (const raw of llmChanges) {
    const card = acceptLlmCard(raw, liveIds, transcript);
    if (!card) {
      failed.push(raw);
      continue;
    }
    accepted.push(card);
    fromLlm.add(card.id);
    const index = rulesChanges.findIndex((rule, ruleIndex) => !covered.has(ruleIndex) && clauseMatch(card, rule));
    if (index >= 0) covered.add(index);
  }

  for (const bad of failed) {
    let index = rulesChanges.findIndex((rule, ruleIndex) => !covered.has(ruleIndex) && clauseMatch(bad, rule));
    if (index < 0) index = rulesChanges.findIndex((_, ruleIndex) => !covered.has(ruleIndex));
    if (index >= 0) {
      covered.add(index);
      accepted.push(rulesChanges[index] as ProposedChange);
    }
  }

  if (fromLlm.size === 0) {
    return { changes: rulesChanges, usedLlm: false };
  }
  return { changes: accepted, usedLlm: true };
}

function acceptLlmCard(raw: ProposedChange, liveIds: Set<string>, transcript: string): ProposedChange | null {
  if (!raw || typeof raw !== 'object') return null;
  const title = shortenCardTitle(typeof raw.title === 'string' ? raw.title : '');
  if (!title) return null;
  const targetTaskId = typeof raw.targetTaskId === 'string' && raw.targetTaskId.trim() ? raw.targetTaskId : null;
  if (targetTaskId && !liveIds.has(targetTaskId)) return null;
  const needsTarget =
    raw.action === 'reschedule' ||
    raw.action === 'update' ||
    raw.action === 'delete' ||
    raw.action === 'remind' ||
    raw.action === 'complete';
  if (needsTarget && !targetTaskId) return null;
  if (raw.action === 'add' && !titleWasSpoken(title, transcript)) return null;

  const parsed = ProposedChangeSchema.safeParse({
    ...raw,
    title,
    targetTaskId,
    scheduledFor: clampIso(raw.scheduledFor),
    deadline: clampIso(raw.deadline),
    remindAt: clampIso(raw.remindAt),
    effortMinutes: clampEffort(raw.effortMinutes),
    reminderOffsetMinutes: clampOffset(raw.reminderOffsetMinutes),
    subtasks: Array.isArray(raw.subtasks) ? raw.subtasks : [],
    dependencyIds: Array.isArray(raw.dependencyIds) ? raw.dependencyIds : []
  });
  return parsed.success ? parsed.data : null;
}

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
      let notice: UnderstandResponseDto['notice'];

      // 2. An active model proposes cards. Rules validate them. Local failures stay on Rules.
      if (!isSimpleSingleCommand && activeLlm && activeLlm.catalog.id !== 'rules') {
        if (activeLlm.catalog.requiresKey && !activeLlm.config.apiKey?.trim()) {
          res.status(400).json({ code: 'MISSING_KEY', error: MISSING_KEY_MESSAGE });
          return;
        }

        const localMode =
          activeLlm.catalog.mode === 'local' ||
          activeLlm.catalog.id === 'local-llm' ||
          activeLlm.catalog.id === 'library-llm';

        try {
          const llmChanges = await understandWithLlmProvider({
            providerId: activeLlm.catalog.id,
            apiKey: activeLlm.config.apiKey,
            baseUrl: activeLlm.config.baseUrl,
            model: activeLlm.config.model || activeLlm.catalog.defaultModel,
            cleanedTranscript,
            originalTranscript: parsed.data.transcript,
            existingTasks,
            timezone: settings.timezone || 'Asia/Kolkata'
          });

          const merged = mergeValidatedLlm(llmChanges, rulesResult.changes, existingTasks, cleanedTranscript);
          if (merged.usedLlm) {
            // Rules keep spoken clocks/days; LLM may only enrich description / extra spoken cards.
            changes = preferRulesTasks(rulesResult.changes, merged.changes, cleanedTranscript);
            engineUsed = activeLlm.catalog.name;
            if (commandAction?.type === 'none') commandAction = undefined;
          } else {
            changes = merged.changes;
            commandAction = rulesResult.commandAction;
            engineUsed = 'Rules';
          }
        } catch (llmErr) {
          if (localMode && isLocalLlmUnreachable(llmErr)) {
            changes = rulesResult.changes;
            engineUsed = 'Rules (model unavailable)';
            notice = { type: 'model_unavailable', message: MODEL_UNAVAILABLE_MESSAGE };
            commandAction = rulesResult.commandAction ?? {
              type: 'none',
              message: MODEL_UNAVAILABLE_MESSAGE
            };
          } else if (rulesResult.changes.length > 0 || rulesResult.commandAction) {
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

      const now = new Date();
      const annotated = annotateConflicts(changes, existingTasks, now);
      changes = annotated.changes;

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
          totalMinutes,
          conflictCount: annotated.conflictCount
        },
        cycleCheck,
        engineUsed,
        ...(notice ? { notice } : {})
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

    const needsChoice = parsed.data.changes.find((ch) => ch.needsChoice);
    if (needsChoice) {
      res.status(400).json({ error: 'Pick a task for each Choose card before approving.' });
      return;
    }

    let snapshotTasks: Awaited<ReturnType<TaskRepository['listTasks']>> | null = null;
    try {
      const existingTasks = await taskRepo.listTasks({ filter: 'all' });
      snapshotTasks = existingTasks;
      const byId = new Map(existingTasks.map((task) => [task.id, task]));

      for (const ch of parsed.data.changes) {
        if (!ch.targetTaskId || ch.action === 'add') continue;
        const target = byId.get(ch.targetTaskId);
        if (!target || target.status === 'cancelled') {
          res.status(409).json({
            error: `Task "${ch.targetTaskTitle || ch.title}" no longer exists. Refresh and review again.`
          });
          return;
        }
      }

      const cycleCheck = validateBatchDependencies(existingTasks, parsed.data.changes);
      if (cycleCheck.hasCycle) {
        const titled = cycleCheck.cyclePath.map((id) => byId.get(id)?.title ?? id);
        res.status(400).json({
          error: `Cannot approve: dependency cycle (${titled.join(' → ')})`
        });
        return;
      }

      const fresh = annotateConflicts(parsed.data.changes, existingTasks, new Date());
      for (const ch of parsed.data.changes) {
        if (ch.resolution !== 'shift_next_free') continue;
        const annotated = fresh.changes.find((item) => item.id === ch.id);
        const stillClash = (annotated?.conflicts?.length ?? 0) > 0;
        if (stillClash) {
          res.status(409).json({
            error: 'That free slot was just taken.',
            changeId: ch.id,
            suggestedStart: annotated?.suggestedStart ?? null
          });
          return;
        }
      }

      const conflictsKept = parsed.data.changes.filter(
        (ch) =>
          (ch.resolution === 'keep_both' || ch.resolution == null) &&
          (fresh.changes.find((item) => item.id === ch.id)?.conflicts?.length ?? 0) > 0
      ).length;

      const snapshotSummary = `${parsed.data.changes.length} task change${parsed.data.changes.length === 1 ? '' : 's'}`;
      const undo = await extrasStore.createUndoSnapshot(snapshotSummary, existingTasks);

      const deletes = parsed.data.changes.filter((ch) => ch.action === 'delete');
      const updates = parsed.data.changes.filter((ch) =>
        ['update', 'reschedule', 'remind', 'complete'].includes(ch.action)
      );
      const adds = parsed.data.changes.filter((ch) => ch.action === 'add');
      const ordered = [...deletes, ...updates, ...adds];

      const applied: Array<{ changeId: string; taskId: string; scheduledFor: string | null }> = [];
      let appliedCount = 0;

      try {
        for (const ch of ordered) {
          if (ch.action === 'unclear') continue;
          if (ch.action === 'add') {
            const created = await taskRepo.createTask({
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
            applied.push({
              changeId: ch.id,
              taskId: created.id,
              scheduledFor: created.scheduledFor
            });
            appliedCount += 1;
          } else if (ch.action === 'remind' && ch.targetTaskId) {
            const updated = await taskRepo.updateTask(ch.targetTaskId, {
              reminderOffsetMinutes: ch.reminderOffsetMinutes,
              remindAt: ch.remindAt
            });
            applied.push({
              changeId: ch.id,
              taskId: ch.targetTaskId,
              scheduledFor: updated?.scheduledFor ?? null
            });
            appliedCount += 1;
          } else if (ch.action === 'complete' && ch.targetTaskId) {
            const updated = await taskRepo.updateTask(ch.targetTaskId, { status: 'done' });
            applied.push({
              changeId: ch.id,
              taskId: ch.targetTaskId,
              scheduledFor: updated?.scheduledFor ?? null
            });
            appliedCount += 1;
          } else if ((ch.action === 'reschedule' || ch.action === 'update') && ch.targetTaskId) {
            const clear = new Set(ch.clearFields ?? []);
            const updated = await taskRepo.updateTask(ch.targetTaskId, {
              title: ch.title,
              description: clear.has('description') ? ch.description : (ch.description ?? undefined),
              status: ch.status,
              priority: ch.priority,
              effortMinutes: clear.has('effortMinutes')
                ? ch.effortMinutes
                : (ch.effortMinutes ?? undefined),
              timeSlot: ch.timeSlot ?? undefined,
              scheduledFor: clear.has('scheduledFor') ? ch.scheduledFor : (ch.scheduledFor ?? undefined),
              deadline: clear.has('deadline') ? ch.deadline : (ch.deadline ?? undefined),
              reminderOffsetMinutes: clear.has('reminder')
                ? ch.reminderOffsetMinutes
                : (ch.reminderOffsetMinutes ?? undefined),
              remindAt: clear.has('reminder') ? ch.remindAt : (ch.remindAt ?? undefined),
              subtasks: ch.subtasks,
              dependencyIds: ch.dependencyIds
            });
            applied.push({
              changeId: ch.id,
              taskId: ch.targetTaskId,
              scheduledFor: updated?.scheduledFor ?? ch.scheduledFor ?? null
            });
            appliedCount += 1;
          } else if (ch.action === 'delete' && ch.targetTaskId) {
            await taskRepo.deleteTask(ch.targetTaskId);
            applied.push({
              changeId: ch.id,
              taskId: ch.targetTaskId,
              scheduledFor: null
            });
            appliedCount += 1;
          }
        }
      } catch (applyErr) {
        await taskRepo.restoreTasksSnapshot(snapshotTasks);
        res.status(500).json({
          error: (applyErr as Error).message,
          rolledBack: true
        });
        return;
      }

      await taskRepo.addActivity({
        type: 'batch_approve',
        summary: `Approved ${appliedCount} task change${appliedCount === 1 ? '' : 's'}`,
        transcript: parsed.data.transcript ?? null
      });

      const summary = await taskRepo.getSummary();
      res.json({
        ok: true,
        appliedCount,
        undoId: undo.id,
        summary,
        applied,
        conflictsKept
      });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  return router;
}
