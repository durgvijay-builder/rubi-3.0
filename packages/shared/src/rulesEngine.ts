import { z } from 'zod';
import {
  detectDependencyCycle,
  resolveHinglishDateTime,
  routeVoiceIntent,
  type CycleCheckResult
} from './index.js';
import {
  TaskPrioritySchema,
  type TaskDto,
  type TaskPriority
} from './types.js';

export interface DictionaryWord {
  spoken: string;
  replacement: string;
}

export const ProposedActionSchema = z.enum(['add', 'reschedule', 'update', 'delete']);
export type ProposedAction = z.infer<typeof ProposedActionSchema>;

export const ProposedChangeSchema = z.object({
  id: z.string(),
  action: ProposedActionSchema,
  badge: z.enum(['New', 'Moved', 'Removed']),
  targetTaskId: z.string().nullable().optional(),
  targetTaskTitle: z.string().nullable().optional(),
  title: z.string().trim().min(1).max(200),
  description: z.string().trim().max(2000).nullable().optional(),
  priority: TaskPrioritySchema.optional().default('medium'),
  effortMinutes: z.number().int().min(5).max(1440).optional().default(30),
  timeSlot: z.string().nullable().optional(),
  scheduledFor: z.string().nullable().optional(),
  deadline: z.string().nullable().optional(),
  reminderOffsetMinutes: z.number().int().min(0).max(10080).nullable().optional(),
  subtasks: z.array(z.object({ title: z.string(), done: z.boolean().optional().default(false) })).optional().default([]),
  dependencyIds: z.array(z.string()).optional().default([]),
  status: z.enum(['todo', 'done']).optional(),
  reason: z.string().optional()
});

export type ProposedChange = z.infer<typeof ProposedChangeSchema>;

export interface UnderstandResponseDto {
  rawTranscript: string;
  cleanedTranscript: string;
  changes: ProposedChange[];
  commandAction?: { type: 'show_tasks' | 'none'; message: string };
  summary: {
    totalTasks: number;
    totalMinutes: number;
  };
  cycleCheck: CycleCheckResult;
  engineUsed: string;
}

const FILLER_PATTERN = /\b(um+|uh+|uhh+|hmm+|err+|like,?|matlab,?|yaar,?|you know,?)\b/gi;

function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Cleans spoken transcript: removes fillers, applies spoken self-corrections
 * ("nahi", "scratch that", "actually"), and substitutes custom Dictionary terms.
 */
export function cleanTranscript(
  raw: string,
  dictionary: DictionaryWord[] = []
): string {
  let text = raw.trim().replace(/\s+/g, ' ');

  // Spoken self-correction: "... scratch that ..." -> keep clause after "scratch that" within a sentence
  const sentences = text.split(/(?<=[.!?])\s+/);
  const correctedSentences = sentences.map((sentence) => {
    let s = sentence;

    // Handle "scratch that" / "cancel that" -> discard preceding fragment of same sentence
    const scratchMatch = s.match(/^(?:.*?)\b(?:scratch that|cancel that|forget that)\b[,:\s]*(.+)$/i);
    if (scratchMatch && scratchMatch[1]?.trim()) {
      s = scratchMatch[1].trim();
    }

    // Handle inline numeric/time correction: "5 baje nahi 7 baje" / "5 pm actually 7 pm"
    s = s.replace(
      /\b(\d{1,2}(?::\d{2})?\s*(?:am|pm|baje)?)\s*,?\s*\b(?:nahi|actually|no wait)\b\s*,?\s*(\d{1,2}(?::\d{2})?\s*(?:am|pm|baje)?)\b/gi,
      '$2'
    );

    // Handle day anchor correction: "aaj nahi kal" / "kal actually parso"
    s = s.replace(
      /\b(?:aaj|today|kal|tomorrow|subah|shaam|sham|raat)\s*,?\s*\b(?:nahi|actually)\b\s*,?\s*(aaj|today|kal|tomorrow|parso|subah|shaam|sham|raat)\b/gi,
      '$1'
    );

    // Handle effort correction: "ek ghanta nahi do ghante"
    s = s.replace(
      /\b(?:ek|do|teen|1|2|3)\s*(?:ghanta|ghante|hour|hours)\s*,?\s*\b(?:nahi|actually)\b\s*,?\s*((?:ek|do|teen|char|\d+)\s*(?:ghanta|ghante|hour|hours|min|minutes))\b/gi,
      '$1'
    );

    // Remove fillers cleanly
    s = s.replace(FILLER_PATTERN, ' ').replace(/\s{2,}/g, ' ').replace(/\s+,/g, ',').trim();
    return s;
  });

  text = correctedSentences.filter(Boolean).join(' ');

  // Apply custom Dictionary substitutions (longest spoken term first)
  const sortedDict = [...dictionary].sort((a, b) => b.spoken.length - a.spoken.length);
  for (const entry of sortedDict) {
    if (!entry.spoken.trim() || !entry.replacement.trim()) continue;
    const pattern = new RegExp(`\\b${escapeRegex(entry.spoken.trim())}\\b`, 'gi');
    text = text.replace(pattern, entry.replacement.trim());
  }

  return text.trim();
}

const HINDI_NUMBERS: Record<string, number> = {
  aadha: 0.5,
  half: 0.5,
  ek: 1,
  one: 1,
  dedh: 1.5,
  do: 2,
  two: 2,
  dhai: 2.5,
  teen: 3,
  three: 3,
  char: 4,
  four: 4,
  paanch: 5,
  five: 5,
  chhe: 6,
  six: 6
};

function parseNumberWord(token: string): number | null {
  const lower = token.toLowerCase();
  if (lower in HINDI_NUMBERS) return HINDI_NUMBERS[lower];
  const n = Number(lower);
  return Number.isFinite(n) ? n : null;
}

export function extractEffortMinutes(clause: string): number | null {
  // Ignore reminder phrases like "do ghante pehle yaad dilana" when parsing task effort
  const withoutReminder = clause.replace(
    /\b(?:aadha|half|ek|one|dedh|do|two|teen|three|char|four|paanch|five|\d+(?:\.\d+)?)\s*(?:ghante|ghanta|hours?|hrs?|minutes?|mins?)\s*(?:pehle|pahle|before)\b[^,.]*/gi,
    ''
  );

  const hourMatch = withoutReminder.match(
    /\b(aadha|half|ek|one|dedh|do|two|dhai|teen|three|char|four|paanch|five|\d+(?:\.\d+)?)\s*(?:ghante|ghanta|hours?|hrs?)\b/i
  );
  if (hourMatch) {
    const val = parseNumberWord(hourMatch[1]);
    if (val != null) return Math.max(15, Math.round(val * 60));
  }

  const minMatch = withoutReminder.match(/\b(\d{1,3})\s*(?:minutes?|mins?|min)\b/i);
  if (minMatch) {
    return Math.max(5, Math.min(1440, parseInt(minMatch[1], 10)));
  }

  return null;
}

export function extractReminderOffsetMinutes(clause: string): number | null {
  const hourBefore = clause.match(
    /\b(aadha|half|ek|one|do|two|teen|three|\d+(?:\.\d+)?)\s*(?:ghante|ghanta|hours?|hrs?)\s*(?:pehle|pahle|before)\b/i
  );
  if (hourBefore) {
    const val = parseNumberWord(hourBefore[1]);
    if (val != null) return Math.round(val * 60);
  }

  const minBefore = clause.match(/\b(\d{1,3})\s*(?:minutes?|mins?|min)\s*(?:pehle|pahle|before)\b/i);
  if (minBefore) {
    return parseInt(minBefore[1], 10);
  }

  if (/\b(yaad dilana|remind me|reminder)\b/i.test(clause)) {
    return 30;
  }

  return null;
}

function extractPriority(clause: string): TaskPriority {
  if (/\b(urgent|asap|zaroori|abhi|immediately)\b/i.test(clause)) return 'urgent';
  if (/\b(high priority|important|imp|exam|assignment|submission)\b/i.test(clause)) return 'high';
  if (/\b(low priority|later|optional|non-urgent)\b/i.test(clause)) return 'low';
  return 'medium';
}

function normalizeTokens(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 1 && !['the', 'and', 'for', 'hai', 'karo', 'kar', 'do', 'ko', 'ki', 'ka', 'ke', 'uski', 'uska', 'toh', 'bhi', 'add', 'hata', 'delete', 'remove', 'shift', 'move', 'task', 'tasks', 'mark', 'done'].includes(w));
}

export function findBestMatchingTask(query: string, existingTasks: TaskDto[]): TaskDto | null {
  const qTokens = normalizeTokens(query);
  if (qTokens.length === 0) return null;

  let best: TaskDto | null = null;
  let bestScore = 0;

  for (const task of existingTasks) {
    if (task.status === 'cancelled') continue;
    const tLower = task.title.toLowerCase();
    const tTokens = normalizeTokens(task.title);

    let overlap = 0;
    for (const qt of qTokens) {
      if (tLower.includes(qt)) {
        overlap += 1.2;
      } else if (tTokens.some((tt) => tt.startsWith(qt) || qt.startsWith(tt))) {
        overlap += 0.9;
      }
    }

    const score = overlap / Math.max(1, Math.min(qTokens.length, tTokens.length));
    if (score > bestScore && score >= 0.45) {
      bestScore = score;
      best = task;
    }
  }

  return best;
}

function extractCleanTitleForAdd(clause: string): string {
  // Prefer text right before "add karo" / "bhi add karo" / "banana hai" / "submit karna hai"
  const beforeAction = clause.match(
    /^(.+?)\s+(?:bhi\s+)?(?:add\s+karo|add\s+kar\s+do|add\s+karna|add\s+please|create\s+karo|banana\s+hai|karna\s+hai|submit\s+karna\s+hai)/i
  );
  let candidate = beforeAction ? beforeAction[1] : clause;

  // Or text right after "add" / "create" / "remind me to"
  if (!beforeAction) {
    const afterAction = clause.match(/^(?:add|create|schedule|remind me to|new task)\s+(.+)$/i);
    if (afterAction) candidate = afterAction[1];
  }

  // Strip trailing time/duration/reminder fragments
  candidate = candidate
    .replace(/,.*$/, '')
    .replace(/\b(aaj|kal|parso|today|tomorrow|subah|dopahar|shaam|sham|raat|morning|evening|night)\b.*$/i, '')
    .replace(/\b(\d{1,2}(?::\d{2})?\s*(?:am|pm|baje))\b.*$/i, '')
    .replace(/\b(bhi|please|ek|do|teen)\s*$/i, '')
    .trim();

  if (!candidate) return clause.slice(0, 80).trim();
  return candidate.charAt(0).toUpperCase() + candidate.slice(1);
}

/**
 * Validates that applying a batch of proposed changes will not introduce a dependency cycle.
 */
export function validateBatchDependencies(
  existingTasks: TaskDto[],
  changes: ProposedChange[]
): CycleCheckResult {
  const deletedIds = new Set(
    changes
      .filter((c) => c.action === 'delete' && c.targetTaskId)
      .map((c) => c.targetTaskId as string)
  );

  const edgeMap = new Map<string, string[]>();
  for (const t of existingTasks) {
    if (deletedIds.has(t.id)) continue;
    edgeMap.set(
      t.id,
      t.dependencyIds.filter((d) => !deletedIds.has(d))
    );
  }

  for (const change of changes) {
    if (change.action === 'delete') continue;
    const nodeId = change.targetTaskId ?? change.id;
    const deps = (change.dependencyIds ?? []).filter((d) => !deletedIds.has(d));
    if (deps.length > 0 || !edgeMap.has(nodeId)) {
      edgeMap.set(nodeId, deps);
    }
  }

  const edges: Array<{ taskId: string; dependsOnId: string }> = [];
  for (const [taskId, deps] of edgeMap.entries()) {
    for (const dependsOnId of deps) {
      edges.push({ taskId, dependsOnId });
    }
  }

  return detectDependencyCycle(edges);
}

function splitHinglishClauses(text: string): string[] {
  const primarySentences = text
    .split(/(?:[.!?;\n]+)/)
    .map((s) => s.trim())
    .filter((s) => s.length > 2);

  const result: string[] = [];
  for (const sentence of primarySentences) {
    const multiTaskSplits = sentence
      .split(/(?:,\s*(?:aur|and|also)\s+|\b(?:aur|and|also)\s+(?=[a-z0-9\s]+(?:add\s+karo|add\s+kar\s+do|bhi\s+add|banana\s+hai|karna\s+hai)))/i)
      .map((s) => s.trim())
      .filter((s) => s.length > 2);

    if (multiTaskSplits.length > 1) {
      result.push(...multiTaskSplits);
    } else {
      result.push(sentence);
    }
  }
  return result;
}

/**
 * Deterministic built-in Rules engine for English, Hindi, and Hinglish task understanding.
 * Works 100% offline with zero API keys.
 */
export function extractProposedChangesWithRules(
  cleanedTranscript: string,
  existingTasks: TaskDto[],
  referenceDate: Date = new Date()
): { changes: ProposedChange[]; commandAction?: { type: 'show_tasks' | 'none'; message: string } } {
  const trimmed = cleanedTranscript.trim();
  if (!trimmed) return { changes: [] };

  const singleIntent = routeVoiceIntent(trimmed);
  if (singleIntent === 'command_show' && !trimmed.includes('.')) {
    return {
      changes: [],
      commandAction: { type: 'show_tasks', message: 'Showing your tasks.' }
    };
  }

  const clauses = splitHinglishClauses(trimmed);

  const changes: ProposedChange[] = [];
  let seq = 1;

  for (const clause of clauses) {
    const intent = routeVoiceIntent(clause);

    // 1. Bulk reschedule of non-urgent tasks ("non-urgent tasks kal pe shift kar do")
    if (intent === 'reschedule' && /\b(non-urgent|non urgent|low priority|baaki|other tasks)\b/i.test(clause)) {
      const resolved = resolveHinglishDateTime(clause, referenceDate);
      const nonUrgent = existingTasks.filter(
        (t) => t.status === 'todo' && (t.priority === 'low' || t.priority === 'medium')
      );
      const targets = nonUrgent.slice(0, 4);
      for (const target of targets) {
        changes.push({
          id: `chg_${seq++}`,
          action: 'reschedule',
          badge: 'Moved',
          targetTaskId: target.id,
          targetTaskTitle: target.title,
          title: target.title,
          description: target.description,
          priority: target.priority,
          effortMinutes: target.effortMinutes,
          timeSlot: resolved.timeSlot,
          scheduledFor: resolved.isoDate,
          deadline: resolved.isoDate,
          reminderOffsetMinutes: target.reminderOffsetMinutes,
          subtasks: target.subtasks.map((s) => ({ title: s.title, done: s.done })),
          dependencyIds: target.dependencyIds,
          reason: clause
        });
      }
      continue;
    }

    // 2. Single-task reschedule
    if (intent === 'reschedule') {
      const target = findBestMatchingTask(clause, existingTasks);
      const resolved = resolveHinglishDateTime(clause, referenceDate);
      if (target) {
        changes.push({
          id: `chg_${seq++}`,
          action: 'reschedule',
          badge: 'Moved',
          targetTaskId: target.id,
          targetTaskTitle: target.title,
          title: target.title,
          description: target.description,
          priority: target.priority,
          effortMinutes: extractEffortMinutes(clause) ?? target.effortMinutes,
          timeSlot: resolved.timeSlot,
          scheduledFor: resolved.isoDate,
          deadline: resolved.isoDate,
          reminderOffsetMinutes:
            extractReminderOffsetMinutes(clause) ?? target.reminderOffsetMinutes,
          subtasks: target.subtasks.map((s) => ({ title: s.title, done: s.done })),
          dependencyIds: target.dependencyIds,
          reason: clause
        });
      }
      continue;
    }

    // 3. Delete / cancel task ("ML test next month hai, toh uski prep hata do")
    if (intent === 'delete') {
      const target = findBestMatchingTask(clause, existingTasks);
      if (target) {
        changes.push({
          id: `chg_${seq++}`,
          action: 'delete',
          badge: 'Removed',
          targetTaskId: target.id,
          targetTaskTitle: target.title,
          title: target.title,
          description: target.description,
          priority: target.priority,
          effortMinutes: target.effortMinutes,
          timeSlot: target.timeSlot,
          scheduledFor: target.scheduledFor,
          deadline: target.deadline,
          reminderOffsetMinutes: target.reminderOffsetMinutes,
          subtasks: [],
          dependencyIds: [],
          reason: clause
        });
      }
      continue;
    }

    // 4. Mark done command -> still presented as an update on Review screen (Hard Rule 5!)
    if (intent === 'command_done') {
      const target = findBestMatchingTask(clause, existingTasks);
      if (target) {
        changes.push({
          id: `chg_${seq++}`,
          action: 'update',
          badge: 'Moved',
          targetTaskId: target.id,
          targetTaskTitle: target.title,
          title: target.title,
          description: target.description,
          priority: target.priority,
          effortMinutes: target.effortMinutes,
          timeSlot: target.timeSlot,
          scheduledFor: target.scheduledFor,
          deadline: target.deadline,
          reminderOffsetMinutes: target.reminderOffsetMinutes,
          status: 'done',
          subtasks: target.subtasks.map((s) => ({ title: s.title, done: s.done })),
          dependencyIds: target.dependencyIds,
          reason: 'Mark done'
        });
      }
      continue;
    }

    // 5. Update existing task
    if (intent === 'update') {
      const target = findBestMatchingTask(clause, existingTasks);
      if (target) {
        changes.push({
          id: `chg_${seq++}`,
          action: 'update',
          badge: 'Moved',
          targetTaskId: target.id,
          targetTaskTitle: target.title,
          title: target.title,
          description: target.description,
          priority: extractPriority(clause),
          effortMinutes: extractEffortMinutes(clause) ?? target.effortMinutes,
          timeSlot: target.timeSlot,
          scheduledFor: target.scheduledFor,
          deadline: target.deadline,
          reminderOffsetMinutes:
            extractReminderOffsetMinutes(clause) ?? target.reminderOffsetMinutes,
          subtasks: target.subtasks.map((s) => ({ title: s.title, done: s.done })),
          dependencyIds: target.dependencyIds,
          reason: clause
        });
        continue;
      }
    }

    // 6. Add new task
    const hasTimeCue = /\b(aaj|kal|parso|today|tomorrow|subah|dopahar|shaam|sham|raat|morning|evening|night|\d{1,2}\s*(?:am|pm|baje))\b/i.test(
      clause
    );
    const resolved = hasTimeCue ? resolveHinglishDateTime(clause, referenceDate) : null;
    const effortMinutes = extractEffortMinutes(clause) ?? 30;
    const reminderOffsetMinutes = extractReminderOffsetMinutes(clause);
    const title = extractCleanTitleForAdd(clause);

    changes.push({
      id: `chg_${seq++}`,
      action: 'add',
      badge: 'New',
      targetTaskId: null,
      targetTaskTitle: null,
      title,
      description: null,
      priority: extractPriority(clause),
      effortMinutes,
      timeSlot: resolved?.timeSlot ?? null,
      scheduledFor: resolved?.isoDate ?? null,
      deadline: resolved?.isoDate ?? null,
      reminderOffsetMinutes,
      subtasks: [],
      dependencyIds: [],
      reason: clause
    });
  }

  return { changes };
}
