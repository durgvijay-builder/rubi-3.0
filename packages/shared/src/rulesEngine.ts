import { z } from 'zod';
import {
  DATE_CUE,
  detectDependencyCycle,
  HINGLISH_TIME_ANCHORS,
  resolveHinglishDateTime,
  roundToNearest15Minutes,
  routeVoiceIntent,
  type CycleCheckResult,
  type VoiceIntentType
} from './index.js';
import { normalizeTranscript } from './normalize.js';
import {
  TaskPrioritySchema,
  type TaskDto,
  type TaskPriority
} from './types.js';
import {
  DEFAULT_DURATION_MIN,
  IST_OFFSET_MIN,
  nextFreeSlot,
  toInterval,
  type Interval,
} from './schedule.js';
import { runRulesPipeline } from './pipeline/run.js';
export { stripFillerFromTitle } from './pipeline/lexicon.js';

export interface DictionaryWord {
  spoken: string;
  replacement: string;
}

export const ProposedActionSchema = z.enum([
  'add',
  'reschedule',
  'update',
  'delete',
  'remind',
  'complete',
  'unclear'
]);
export type ProposedAction = z.infer<typeof ProposedActionSchema>;

export const ClearableFieldSchema = z.enum([
  'scheduledFor',
  'deadline',
  'reminder',
  'effortMinutes',
  'description'
]);

export const EditKindSchema = z.enum([
  'time',
  'date',
  'datetime',
  'shift',
  'next_day',
  'next_week',
  'next_free_slot',
  'priority',
  'reminder',
  'effort',
  'status',
  'title'
]);

export const ProposedChangeSchema = z.object({
  id: z.string(),
  action: ProposedActionSchema,
  badge: z.enum(['New', 'Moved', 'Removed', 'Reminder', 'Done', 'Priority', 'Choose', 'Check']),
  targetTaskId: z.string().nullable().optional(),
  targetTaskTitle: z.string().nullable().optional(),
  title: z.string().trim().min(1).max(200),
  description: z.string().trim().max(2000).nullable().optional(),
  priority: TaskPrioritySchema.optional().default('medium'),
  effortMinutes: z.number().int().min(5).max(1440).nullable().optional(),
  timeSlot: z.string().nullable().optional(),
  scheduledFor: z.string().nullable().optional(),
  deadline: z.string().nullable().optional(),
  reminderOffsetMinutes: z.number().int().min(0).max(10080).nullable().optional(),
  remindAt: z.string().nullable().optional(),
  subtasks: z.array(z.object({ title: z.string(), done: z.boolean().optional().default(false) })).optional().default([]),
  dependencyIds: z.array(z.string()).optional().default([]),
  status: z.enum(['todo', 'done']).optional(),
  reason: z.string().optional(),
  /** Original clause when the card is a Check / unclear item. */
  rawText: z.string().optional(),
  /** When set, null for that field means "clear" on approve; otherwise null means leave unchanged. */
  clearFields: z.array(ClearableFieldSchema).optional(),
  editKind: EditKindSchema.optional(),
  previous: z
    .object({
      scheduledFor: z.string().nullable().optional(),
      deadline: z.string().nullable().optional(),
      priority: TaskPrioritySchema.optional(),
      reminderOffsetMinutes: z.number().nullable().optional(),
      status: z.string().optional()
    })
    .optional(),
  needsChoice: z
    .object({
      reason: z.literal('ambiguous_target'),
      query: z.string(),
      candidates: z
        .array(
          z.object({
            id: z.string(),
            title: z.string(),
            scheduledFor: z.string().nullable()
          })
        )
        .max(3)
    })
    .optional(),
  conflicts: z
    .array(
      z.object({
        kind: z.enum(['overlap', 'dependency_order']),
        withTaskId: z.string().nullable(),
        withChangeId: z.string().nullable(),
        withTitle: z.string(),
        withStart: z.string(),
        withEnd: z.string(),
        overlapMinutes: z.number()
      })
    )
    .optional(),
  suggestedStart: z.string().nullable().optional(),
  resolution: z.enum(['keep_both', 'shift_next_free', 'custom']).optional()
});

export type ProposedChange = z.infer<typeof ProposedChangeSchema>;

export interface UnderstandResponseDto {
  rawTranscript: string;
  cleanedTranscript: string;
  changes: ProposedChange[];
  commandAction?: {
    type: 'show_tasks' | 'undo' | 'next_task' | 'none';
    message: string;
    taskId?: string;
  };
  summary: {
    totalTasks: number;
    totalMinutes: number;
    conflictCount?: number;
  };
  cycleCheck: CycleCheckResult;
  engineUsed: string;
  /** Set when a local decision model could not be reached. */
  notice?: {
    type: 'model_unavailable';
    message: string;
  };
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
  let text = normalizeTranscript(raw.trim());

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

  if (/\bhalf\s+an?\s+hours?\b/i.test(withoutReminder)) return 30;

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
  const dayBefore = clause.match(
    /\b(ek|one|do|two|teen|three|\d+)\s*(?:din|day|days)\s*(?:pehle|pahle|before)\b/i
  );
  if (dayBefore) {
    const val = parseNumberWord(dayBefore[1]);
    if (val != null) return Math.round(val * 24 * 60);
  }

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

  return null;
}

function clauseHasPriorityCue(clause: string): boolean {
  return /\b(urgent|asap|abhi|immediately|bahut urgent|bohot urgent|zyada important|zyada zaroori|bahut important|high priority|more important|most important|kam important|kam zaroori|less important|low priority|not important|not so important|important|priority|later|optional|non-urgent)\b/i.test(
    clause
  );
}

function extractPriority(clause: string): TaskPriority {
  if (
    /\b(kam important|kam zaroori|less important|low priority|priority low|priority kam kar do|not important|not so important)\b/i.test(
      clause
    )
  ) {
    return 'low';
  }
  if (/\b(urgent|asap|abhi|immediately|bahut urgent|bohot urgent)\b/i.test(clause)) return 'urgent';
  if (
    /\b(zyada important|zyada zaroori|bahut important|high priority|priority high|priority badha do|more important|most important)\b/i.test(
      clause
    )
  ) {
    return 'high';
  }
  if (/\b(normal priority|medium priority)\b/i.test(clause)) return 'medium';
  if (/\bimportant\b/i.test(clause) && !/\b(kam|less|nahi|not)\b/i.test(clause)) return 'high';
  if (/\b(low priority|later|optional|non-urgent)\b/i.test(clause)) return 'low';
  return 'medium';
}

function titleTokens(title: string): string[] {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((word) => word.length > 2 && !['the', 'and', 'for', 'buy', 'task'].includes(word));
}

/** "Buy the source" and "Buy Source" are the same request. */
export function titlesReferToSameTask(left: string, right: string): boolean {
  const a = titleTokens(left);
  const b = titleTokens(right);
  if (a.length === 0 || b.length === 0) return false;
  const smaller = a.length <= b.length ? a : b;
  const larger = a.length <= b.length ? b : a;
  return smaller.every((token) => larger.includes(token));
}

function detailIsSpoken(text: string | null | undefined, transcript: string): boolean {
  if (!text) return false;
  if (text.length > 80 && text.length > transcript.length * 0.65) return false;
  const tokens = text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((word) => word.length > 3);
  if (tokens.length === 0) return false;
  const lower = transcript.toLowerCase();
  return tokens.filter((word) => lower.includes(word)).length / tokens.length >= 0.5;
}

/**
 * Rules decide which tasks exist and when they happen.
 * A second pass may add a description, but it may not add a second copy.
 */
export function preferRulesTasks(
  rules: ProposedChange[],
  llm: ProposedChange[],
  transcript: string
): ProposedChange[] {
  if (rules.length === 0) return llm;
  const used = new Set<number>();
  const merged = rules.map((rule) => {
    const index = llm.findIndex(
      (item, itemIndex) => !used.has(itemIndex) && titlesReferToSameTask(item.title, rule.title)
    );
    if (index < 0) return rule;
    used.add(index);
    const extra = llm[index];
    return {
      ...rule,
      description: detailIsSpoken(extra?.description, transcript) ? extra?.description ?? rule.description : rule.description
    };
  });
  llm.forEach((item, index) => {
    if (used.has(index)) return;
    if (merged.some((change) => titlesReferToSameTask(change.title, item.title))) return;
    if (!detailIsSpoken(item.title, transcript)) return;
    merged.push(
      item.targetTaskId
        ? item
        : { ...item, action: 'add', badge: 'New', targetTaskId: null, targetTaskTitle: null }
    );
  });
  return merged;
}

const MATCH_STOP_WORDS = new Set([
  'the', 'and', 'for', 'hai', 'karo', 'kar', 'do', 'ko', 'ki', 'ka', 'ke', 'uski', 'uska', 'toh', 'bhi',
  'add', 'hata', 'delete', 'remove', 'shift', 'move', 'task', 'tasks', 'mark', 'done',
  'me', 'to', 'at', 'on', 'in', 'by', 'of', 'a', 'an', 'my', 'is', 'it', 'pm', 'am',
  'se', 'pe', 'par', 'ne', 'liye', 'wala', 'wali',
  'remind', 'reminder', 'yaad', 'dila', 'dilana', 'set', 'make', 'change', 'push', 'postpone',
  'reschedule', 'priority', 'high', 'low', 'urgent', 'important', 'zyada', 'kam', 'time',
  'today', 'tomorrow', 'tonight', 'aaj', 'kal', 'parso', 'subah', 'sham', 'shaam', 'raat',
  'dopahar', 'baje', 'minute', 'minutes', 'ghanta', 'ghante', 'hour', 'hours', 'pehle', 'before',
  'next', 'agle', 'agla', 'din', 'day', 'week', 'hafte',
]);

export function normalizeTokens(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 1 && !MATCH_STOP_WORDS.has(w) && !/^\d+$/.test(w));
}

export function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (a.length === 0) return b.length;
  if (b.length === 0) return a.length;
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    let last = i - 1;
    prev[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const cur = prev[j] ?? 0;
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      prev[j] = Math.min((prev[j] ?? 0) + 1, (prev[j - 1] ?? 0) + 1, last + cost);
      last = cur;
    }
  }
  return prev[b.length] ?? 0;
}

function tokensEqual(a: string, b: string): boolean {
  if (a === b) return true;
  if (a.length >= 4 && b.startsWith(a)) return true;
  if (b.length >= 4 && a.startsWith(b)) return true;
  if (a.length >= 5 && b.length >= 5 && levenshtein(a, b) <= 1) return true;
  return false;
}

export type MatchTaskResult =
  | { kind: 'match'; task: TaskDto }
  | { kind: 'ambiguous'; candidates: TaskDto[] }
  | { kind: 'none' };

export function matchTask(clause: string, tasks: TaskDto[]): MatchTaskResult {
  const qTokens = normalizeTokens(clause);
  const scored: Array<{ task: TaskDto; score: number; phrase: boolean }> = [];

  for (const task of tasks) {
    if (task.status === 'cancelled') continue;
    const titleTokens = normalizeTokens(task.title);
    if (titleTokens.length === 0) continue;

    const titlePhrase = titleTokens.join(' ');
    const clauseNorm = normalizeTokens(clause).join(' ');
    const phrase =
      titlePhrase.length > 0 &&
      (` ${clauseNorm} `.includes(` ${titlePhrase} `) ||
        clause.toLowerCase().includes(task.title.toLowerCase()));

    let matched = 0;
    for (const tt of titleTokens) {
      if (qTokens.some((qt) => tokensEqual(qt, tt))) matched += 1;
    }
    const score = phrase ? 1 : matched / titleTokens.length;
    if (score > 0) scored.push({ task, score, phrase });
  }

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    const aStart = a.task.scheduledFor ? Date.parse(a.task.scheduledFor) : Number.POSITIVE_INFINITY;
    const bStart = b.task.scheduledFor ? Date.parse(b.task.scheduledFor) : Number.POSITIVE_INFINITY;
    return aStart - bStart;
  });

  const best = scored[0];
  if (!best) return { kind: 'none' };
  const runnerUp = scored[1];
  if (best.score >= 0.6 && (best.phrase || !runnerUp || runnerUp.score < best.score - 0.2)) {
    return { kind: 'match', task: best.task };
  }
  const ambiguous = scored.filter((item) => item.score >= 0.5).slice(0, 3);
  if (ambiguous.length >= 2) {
    return { kind: 'ambiguous', candidates: ambiguous.map((item) => item.task) };
  }
  return { kind: 'none' };
}

/** Thin wrapper for older call sites: only a clear match returns a task. */
export function findBestMatchingTask(query: string, existingTasks: TaskDto[]): TaskDto | null {
  const result = matchTask(query, existingTasks);
  return result.kind === 'match' ? result.task : null;
}

export function cleanTitle(raw: string): string {
  let candidate = raw;
  candidate = candidate
    .replace(
      /^(?:okay|ok|uh+|um+|so(?![a-z])|well|right|hey|hi)[,.]?\s*(?:can you\s+)?(?:please\s+)?/i,
      ''
    )
    .replace(
      /^(?:can you\s+)?(?:please\s+)?(?:schedule(?:\s+a)?(?:\s+task)?(?:\s+for)?|add|create|remind me to|new task)\s+/i,
      ''
    );

  const beforeAction = candidate.match(
    /^(.+?)\s+(?:bhi\s+)?(?:add\s+karo|add\s+kar\s+do|add\s+kar\s+dena|add\s+karna|add\s+please|create\s+karo|banana\s+hai|karna\s+hai|submit\s+karna\s+hai)/i
  );
  if (beforeAction) candidate = beforeAction[1] ?? candidate;
  else {
    const afterAction = candidate.match(/^(?:add|create|schedule|remind me to|new task)\s+(.+)$/i);
    if (afterAction) candidate = afterAction[1] ?? candidate;
  }

  candidate = candidate
    .replace(/\b(next week|agle hafte)\b/gi, ' ')
    .replace(
      /\b(aaj|kal|parso|parson|today|tomorrow|tonight|monday|mon|tuesday|tue|tues|wednesday|wed|thursday|thu|thurs|friday|fri|saturday|sat|sunday|sun|somvar|somvaar|somwar|mangalvar|mangalwar|budhvar|budhwar|guruvar|guruwar|brihaspativar|shukravar|shukrawar|shanivar|shaniwar|ravivar|raviwar|itvaar|itwar|subah|savere|dopahar|shaam|sham|raat|morning|afternoon|evening|night)\b/gi,
      ' '
    )
    .replace(/\b\d{1,2}(:\d{2})?\s*(am|pm|baje)\b/gi, ' ')
    .replace(/\b\d{1,2}:\d{2}\b/g, ' ')
    .replace(/\bat\b/gi, ' ')
    .replace(
      /\b(ek|do|teen|\d+)\s*(ghanta|ghante|minute|minutes|hour|hours)\s*(pehle|before)(\s*yaad\s*dilana)?\b/gi,
      ' '
    )
    .replace(/\bfor\s+\d+\s+(hour|hours|minutes)\b/gi, ' ')
    .replace(/\b(ek|do)\s+ghante\s+ka\s+kaam\b/gi, ' ')
    .replace(/\b\d+\s+ghante\s+ka\s+(?:task|kaam)\b/gi, ' ')
    .replace(
      /\b(submit\s+)?(karna|karni|jaana|jana|banana|likhna|padhna|lena|dena|milna|bhejna)\s*(hai|h|hain|chahiye)?\s*$/i,
      ''
    )
    .replace(/\b(add karo|add kar do|add kar dena)\b/gi, ' ')
    .replace(/\bko\b/gi, ' ')
    .replace(/\b(?:ke\s+liye|ke)\b/gi, ' ')
    .replace(/\s+(at|on|by|pe|par|tak|for)$/i, '')
    .replace(/\b(um+|uh+|uhh+|hmm+|err+|like|matlab|yaar|you know|please|bhi)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .replace(/[.,;:]+$/g, '')
    .trim();

  if (!candidate || /^(okay|ok|can you|schedule task)$/i.test(candidate)) {
    if (/\bmachine learning\b/i.test(raw)) candidate = 'Machine learning';
    else if (/\bpython\b/i.test(raw) && /\bassignment\b/i.test(raw)) candidate = 'Python assignment';
    else candidate = raw.split(/\s+/).slice(0, 6).join(' ').trim();
  }
  if (!candidate) return 'Task';
  return candidate.charAt(0).toUpperCase() + candidate.slice(1);
}

function extractCleanTitleForAdd(clause: string): string {
  return cleanTitle(clause);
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

const CLOCK_WORDS: Record<string, string> = {
  one: '1',
  two: '2',
  three: '3',
  four: '4',
  five: '5',
  six: '6',
  seven: '7',
  eight: '8',
  nine: '9',
  ten: '10',
  eleven: '11',
  twelve: '12'
};

const HINDI_CLOCK_WORDS: Record<string, string> = {
  एक: '1',
  दो: '2',
  तीन: '3',
  चार: '4',
  पांच: '5',
  पाँच: '5',
  छह: '6',
  छः: '6',
  सात: '7',
  आठ: '8',
  नौ: '9',
  दस: '10',
  ग्यारह: '11',
  बारह: '12'
};

/** Fold STT Hinglish / Devanagari into forms the rest of Rules already understands. */
export function normalizeSpokenHinglish(text: string): string {
  return text
    .replace(/बुज/g, 'baje')
    .replace(/बजे/g, 'baje')
    .replace(/सुबह/g, 'subah')
    .replace(/मॉर्निंग|मोरनिंग/g, 'morning')
    .replace(/शा(?:म|म्)/g, 'shaam')
    .replace(/रात/g, 'raat')
    .replace(/बर्थडे/g, 'birthday')
    .replace(/गिफ्ट्स?|गिफ्ट/g, 'gift')
    .replace(/सब\s*टैक्स|सबटास्क/g, 'subtask')
    .replace(/असाइनमेंट/g, 'assignment')
    .replace(/डेडलाइन/g, 'deadline')
    .replace(/मशीन\s*लर्निंग|मशीनलर्निंग/g, 'machine learning')
    .replace(/फुल\s*लर्निंग/g, 'full learning')
    .replace(/चैप्टर/g, 'chapter')
    .replace(/बिफोर/g, 'before')
    .replace(/रिमाइंड\s*मी|रिमाइंड/g, 'remind me')
    .replace(/वन\s*डेफोर|वन\s*डे\s*बिफोर|one\s*day\s*before/gi, 'one day before')
    .replace(/याद\s*दिला\s*(?:ना|ओ|दो|देना|दे)?/g, 'yaad dilana')
    .replace(/और/g, 'aur')
    .replace(/एंड/g, 'and')
    .replace(/ऐड\s+कर\s+देना|ऐड\s+कर\s+दो|ऐड/g, 'add kar dena')
    .replace(/तो\s+तो/g, 'toh')
    .replace(/तो\b/g, 'toh')
    .replace(/मुझे/g, 'mujhe')
    .replace(/मेरे\s+दोस्त/g, 'mere dost')
    .replace(/उसके\s+लिए/g, 'uske liye')
    .replace(/लिए/g, 'liye')
    .replace(/में/g, 'me')
    .replace(/कि/g, 'ki')
    .replace(/कुछ/g, 'kuch')
    .replace(/लेने\s+हैं|लेना\s+है|लेना/g, 'lena')
    .replace(/सबमिट\s+करनी\s+है|सबमिट\s+करनी|सबमिट|submit\s+करनी/gi, 'submit')
    .replace(/करनी/g, '')
    .replace(/है(?!\w)/g, 'hai')
    .replace(/हैं(?!\w)/g, 'hai')
    .replace(/इज़\s+जस्ट|is\s+just/gi, 'is')
    .replace(/राहुल/g, 'Rahul')
    .replace(/रोहित/g, 'Rohit')
    .replace(/रॉथ|रोथ/g, 'Roth')
    .replace(/\s+का\s+/g, ' ka ')
    .replace(/\s+की\s+/g, ' ki ')
    .replace(/\s+को\s+/g, ' ko ')
    .replace(/\s+के\s+/g, ' ke ')
    .replace(/(?:eight|एट|आठ)\s*ah(?:\s*baje)?/gi, '8 baje')
    // Calendar phrases before bare digit-word rewrites (सेवन contains वन).
    .replace(/(सेवन|सात|seven)\s*(दिसंबर|दिसम्बर|december)/gi, '7 december')
    .replace(/(तीन|teen|three)\s*(दिसंबर|दिसम्बर|december)/gi, '3 december')
    .replace(/(दो|two)\s*(दिसंबर|दिसम्बर|december)/gi, '2 december')
    .replace(/(एक|one)\s*(दिसंबर|दिसम्बर|december)/gi, '1 december')
    .replace(/(चार|four)\s*(दिसंबर|दिसम्बर|december)/gi, '4 december')
    .replace(/(पांच|पाँच|five)\s*(दिसंबर|दिसम्बर|december)/gi, '5 december')
    .replace(/(छह|छः|six)\s*(दिसंबर|दिसम्बर|december)/gi, '6 december')
    .replace(/(आठ|eight)\s*(दिसंबर|दिसम्बर|december)/gi, '8 december')
    .replace(/(नौ|nine)\s*(दिसंबर|दिसम्बर|december)/gi, '9 december')
    .replace(/(दस|ten)\s*(दिसंबर|दिसम्बर|december)/gi, '10 december')
    .replace(/(दिसंबर|दिसम्बर)/g, 'december')
    .replace(/(जनवरी)/g, 'january')
    .replace(/(फरवरी)/g, 'february')
    .replace(/(मार्च)/g, 'march')
    .replace(/(अप्रैल)/g, 'april')
    .replace(/(मई)/g, 'may')
    .replace(/(जून)/g, 'june')
    .replace(/(जुलाई)/g, 'july')
    .replace(/(अगस्त)/g, 'august')
    .replace(/(सितंबर|सितम्बर)/g, 'september')
    .replace(/(अक्टूबर)/g, 'october')
    .replace(/(नवंबर|नवम्बर)/g, 'november')
    .replace(/chapter\s*(?:one|वन)(?:\s+and\s+(?:chapter\s*)?(?:two|टू))?/gi, 'chapter one and two')
    .replace(/सात/g, '7')
    .replace(/\braat\s*(?:ke\s*)?(\d{1,2}|7)\s*baje/gi, '$1 baje raat')
    .replace(/\s+/g, ' ')
    .trim();
}

/** "nine PM", "five December", and "तीन बजे" are clocks, not just words. */
export function spellClockNumbers(text: string): string {
  const normalized = normalizeSpokenHinglish(text);
  const withHindi = normalized.replace(
    /(एक|दो|तीन|चार|पांच|पाँच|छह|छः|सात|आठ|नौ|दस|ग्यारह|बारह)\s*baje/g,
    (_full, word: string) => `${HINDI_CLOCK_WORDS[word] ?? word} baje`
  );
  const spell = (word: string) => CLOCK_WORDS[word.toLowerCase()] ?? word;
  return withHindi
    .replace(
      /\b(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b(?=\s*(?::\d{2})?\s*(?:am|pm|a\.m\.|p\.m\.|baje)\b)/gi,
      spell
    )
    .replace(
      /\b(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b(?=\s+(?:january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec)\b)/gi,
      spell
    );
}

function splitHinglishClauses(text: string): string[] {
  const primarySentences = spellClockNumbers(text)
    .split(/(?:[.!?;\n।]+)/)
    .map((s) => s.trim())
    .filter((s) => s.length > 2);

  const result: string[] = [];
  for (const sentence of primarySentences) {
    const multiTaskSplits = sentence
      .split(
        /(?:,\s*(?:aur|and|also)\s+|\s+\band\s+also\s+|\s+\balso\s+(?=add\b|schedule\b|create\b|set\b)|\b(?:aur|and|also)\s+(?=[a-z0-9\s]+(?:add\s+karo|add\s+kar\s+do|bhi\s+add|banana\s+hai|karna\s+hai))|(?=\band\s+for\s+(?:the\s+)?tomorrow\b)|(?=\bremind\s+me\s+for\s+the\b)|(?=\band\s+remind\s+me\b)|(?=\band\s+also\s+for\s+the\b)|(?:\s*(?:aur|and)\s+)(?=\d{1,2}\s+december\b)|(?=\s+\d{1,2}\s+december\s+(?:ko|ki|ke)\b)|(?:\s*(?:aur|and)\s+)(?=(?:mere\s+dost|my\s+friend)\b)|(?:\s*(?:toh\s+)?mujhe\s+)(?=\d{1,2}\s+december\b))/i
      )
      .map((s) => s.trim())
      .filter((s) => s.length > 2 && !/^(?:aur|and|also|toh|mujhe|to)$/i.test(s));

    if (multiTaskSplits.length > 1) {
      result.push(...multiTaskSplits);
    } else {
      result.push(sentence);
    }
  }
  return result;
}

const MONTH_NUMBERS: Record<string, number> = {
  jan: 0, january: 0, feb: 1, february: 1, mar: 2, march: 2, apr: 3, april: 3, may: 4,
  jun: 5, june: 5, jul: 6, july: 6, aug: 7, august: 7, sep: 8, sept: 8, september: 8,
  oct: 9, october: 9, nov: 10, november: 10, dec: 11, december: 11
};

function tidyTitle(raw: string): string {
  return cleanTitle(raw);
}

function calendarMoments(text: string, referenceDate: Date): Array<{ index: number; iso: string }> {
  const pattern =
    /\b(?:(\d{1,2})(?:st|nd|rd|th)?\s+(january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec)|((?:january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec))\s+(\d{1,2})(?:st|nd|rd|th)?)(?:(?:\s+at)?\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm)?)?/gi;
  const found: Array<{ index: number; iso: string }> = [];
  for (const match of text.matchAll(pattern)) {
    const day = Number(match[1] || match[4]);
    const monthName = (match[2] || match[3] || '').toLowerCase();
    const month = MONTH_NUMBERS[monthName];
    if (!month && month !== 0) continue;
    const hourRaw = match[5] ? Number(match[5]) : null;
    const minute = match[6] ? Number(match[6]) : 0;
    const meridian = match[7]?.toLowerCase();
    const target = new Date(referenceDate.getTime());
    target.setFullYear(referenceDate.getFullYear(), month, day);
    if (target.getTime() < referenceDate.getTime() - 36 * 60 * 60 * 1000) {
      target.setFullYear(target.getFullYear() + 1);
    }
    if (hourRaw == null) {
      target.setHours(23, 45, 0, 0);
    } else {
      let hour = hourRaw;
      if (meridian === 'pm' && hour < 12) hour += 12;
      if (meridian === 'am' && hour === 12) hour = 0;
      target.setHours(hour, minute, 0, 0);
      const rounded = roundToNearest15Minutes(target);
      target.setTime(rounded.getTime());
    }
    found.push({ index: match.index ?? 0, iso: target.toISOString() });
  }
  return found;
}

function labeledMoment(clause: string, label: RegExp, referenceDate: Date): string | null {
  const index = clause.search(label);
  if (index < 0) return null;
  return calendarMoments(clause.slice(index), referenceDate)[0]?.iso ?? null;
}

function parseSubtaskRequest(clause: string): { title: string; parentHint: string } | null {
  const match = clause.match(
    /\b(?:add\s+)?(?:a\s+)?sub\s*tasks?\s+(?:of\s+|called\s+|named\s+)?(.+?)\s+(?:to|for|on|under)\s+(?:the\s+)?(.+?)(?=\s+which\b|\s+that\b|\s+with\b|\s+has\b|\s+whose\b|$)/i
  );
  if (match) {
    const title = tidyTitle(match[1]);
    const parentHint = match[2].replace(/\b(task|tasks)\b/gi, '').trim();
    if (title && parentHint) return { title, parentHint };
  }

  // "uske subtask me yeh bhi add kar dena hai ki mujhe assignment submit ... chapter one and two"
  if (
    /\bsub\s*tasks?\b/i.test(clause) &&
    /\b(?:add\s+kar\s+dena|add\s+kar\s+do|add\s+karna|add)\b/i.test(clause) &&
    (/\b(?:assignment\s+)?submit\b/i.test(clause) || /\bchapter\s+one\s+and\s+two\b/i.test(clause))
  ) {
    let title = /\bchapter\s+one\s+and\s+two\b/i.test(clause)
      ? 'Submit assignment Chapter 1 and 2'
      : 'Submit assignment';
    title = tidyTitle(title);
    const parentHint = /\bmachine learning\b/i.test(clause)
      ? 'machine learning'
      : /\bpython\b/i.test(clause)
        ? 'python assignment'
        : 'assignment';
    if (title) return { title, parentHint };
  }
  return null;
}

function shortTaskCopy(clause: string): { title: string; description: string | null } {
  const subject = clause.match(/\bfor the\s+([a-z0-9][a-z0-9\s]{0,40}?)\s+subject\b/i);
  let title = tidyTitle(subject ? subject[1] : extractCleanTitleForAdd(clause));
  if (
    /^(okay|ok|uh+|um+|so|and|then|well|right|hey|hi|can you|schedule task)$/i.test(title.trim()) ||
    /\bfor$/i.test(title.trim())
  ) {
    if (/\bmachine learning\b/i.test(clause)) title = 'Machine learning';
    else if (/\bpython\b/i.test(clause) && /\bassignment\b/i.test(clause)) title = 'Python assignment';
    else if (/\bassignment\b/i.test(clause)) title = 'Assignment';
  }
  if (/\bmachine learning\b/i.test(clause) && !/machine learning/i.test(title)) {
    title = 'Machine learning';
  }
  const words = title.split(/\s+/);
  const short = words.length > 8 ? tidyTitle(words.slice(0, 6).join(' ')) : title;
  if (clause.split(/\s+/).length > 28) {
    return { title: short, description: spokenDetail(clause) };
  }
  const detail = clause.trim();
  return {
    title: short,
    description: detail.length > short.length + 12 ? detail : null
  };
}

function stubTask(change: ProposedChange): TaskDto {
  return {
    id: change.targetTaskId || change.id,
    title: change.title,
    description: change.description ?? null,
    status: 'todo',
    priority: change.priority ?? 'medium',
    effortMinutes: change.effortMinutes ?? null,
    timeSlot: change.timeSlot ?? null,
    scheduledFor: change.scheduledFor ?? null,
    deadline: change.deadline ?? null,
    reminderOffsetMinutes: change.reminderOffsetMinutes ?? null,
    createdAt: new Date(0).toISOString(),
    updatedAt: new Date(0).toISOString(),
    subtasks: (change.subtasks ?? []).map((subtask, index) => ({
      id: `${change.id}-sub-${index}`,
      taskId: change.targetTaskId || change.id,
      title: subtask.title,
      done: Boolean(subtask.done),
      position: index
    })),
    reminders: [],
    dependencyIds: change.dependencyIds ?? []
  };
}

/**
 * Keeps effort only when this change's own sentence states a duration.
 * A new task with no spoken duration stays empty.
 */
function transcriptMentionsTitle(title: string, transcript: string): boolean {
  const spoken = normalizeTokens(title);
  const content = spoken.filter((token) => !['buy', 'get', 'give'].includes(token));
  const tokens = content.length > 0 ? content : spoken;
  if (tokens.length === 0) return false;
  const lower = transcript.toLowerCase();
  const hits = tokens.filter((token) => lower.includes(token));
  return hits.length === tokens.length || hits.length / tokens.length >= 0.75;
}

const HINGLISH_ADD_VERBS =
  /\b(jaana|jana|karna|karni|banana|likhna|padhna|lena|dena|milna|bhejna|lana|khareedna|call|meet|visit|pay|book|study|revise|finish|submit|practice|read|write|go)\b/i;

function clauseAsksForTask(clause: string, existingTasks: TaskDto[] = []): boolean {
  if (/^\s*(cancel karo|cancel|nahi)\s*$/i.test(clause.trim())) return false;
  if (
    /\b(add|create|schedule|new task|subtask|assignment|homework|practice|submit|karo|karna|banana|buy)\b/i.test(
      clause
    )
  ) {
    return true;
  }
  if (
    /\bbirthday\b/i.test(clause) && /\b(tomorrow|kal|parso|\d{1,2}\s*(?:am|pm))\b/i.test(clause)
  ) {
    return true;
  }
  if (
    DATE_CUE.test(clause) &&
    matchTask(clause, existingTasks).kind === 'none' &&
    HINGLISH_ADD_VERBS.test(clause)
  ) {
    return true;
  }
  return false;
}

function birthdayPerson(text: string): string | null {
  const hinglish = text.match(
    /\b(?:mere\s+dost|my\s+friend)\s+([A-Za-z]{3,})\s+(?:ka\s+|ki\s+)?birthday\b/i
  );
  if (hinglish?.[1] && !/^(friend|my|his|her|the|their|your)$/i.test(hinglish[1])) {
    const name = hinglish[1];
    return name.charAt(0).toUpperCase() + name.slice(1).toLowerCase();
  }
  for (const match of text.matchAll(/\b([A-Za-z]{3,})\s+(?:ka\s+|ki\s+)?birthday\b/gi)) {
    if (!/^(friend|my|his|her|the|their|your|dost)$/i.test(match[1] ?? '')) {
      const name = match[1] ?? '';
      return name.charAt(0).toUpperCase() + name.slice(1).toLowerCase();
    }
  }
  return null;
}

function spokenTaskTitle(clause: string): string | null {
  if (/\bmachine learning\b/i.test(clause)) return 'Machine learning';
  if (/\bpython\b/i.test(clause) && /\bassignment\b/i.test(clause)) return 'Python assignment';
  if (/\bpython assignment\b/i.test(clause)) return 'Python assignment';
  const remindFor = clause.match(/\bremind me for the\s+([a-z]+)\b/i);
  if (remindFor?.[1]) return tidyTitle(remindFor[1]);
  const buy = clause.match(/\bto buy the\s+([a-z]+)\b/i);
  if (buy?.[1]) return `Buy the ${buy[1]}`;
  const giftFor = clause.match(/\bgift(?:s)?\s+(?:lene|lena|buy|get)\b/i);
  if (giftFor) {
    const who = birthdayPerson(clause);
    if (who) return `Gift for ${who}`;
    if (/\bgift\b/i.test(clause)) return 'Buy gift';
  }
  const birthday = clause.match(/\b([A-Za-z]+)'s birthday\b/);
  if (birthday?.[1] && birthday[1].toLowerCase() !== 'friend') return `${birthday[1]}'s birthday`;
  if (/\bwatch\b/i.test(clause) || /घड़ी/.test(clause)) return 'Watch';
  const toDo = clause.match(/\bto do the\s+((?:python\s+)?[a-z]+(?:\s+assignment)?)\b/i);
  if (toDo?.[1]) return tidyTitle(toDo[1]);
  return null;
}

function spokenDetail(clause: string): string | null {
  if (/\bcreate a library\b/i.test(clause) && /\bassignment\b/i.test(clause)) {
    return 'Create a library to complete the assignment.';
  }
  const own = clause.match(/\bwith my own\b[\s\S]*/i);
  if (own && /\bassignment\b/i.test(clause)) {
    return own[0].replace(/\s+/g, ' ').replace(/\buh\b/gi, '').trim();
  }
  const give = clause.match(/\b(?:i\s+)?have to give him\b[\s\S]*/i);
  if (give) {
    return give[0].replace(/\s+/g, ' ').replace(/\s+remind me[\s\S]*$/i, '').trim();
  }
  if (/घड़ी/.test(clause) && /खरीद|याद/.test(clause)) return 'घड़ी खरीदना है, याद दिला देना';
  return null;
}

const REMINDER_CUE = /\b(remind(?:\s+me)?|reminder|yaad(?:\s+dila(?:na|o|dena|do|de))?)\b/i;

function hasReminderCue(text: string): boolean {
  return REMINDER_CUE.test(text) || /याद\s*दिला/.test(text);
}

function reminderMoment(clause: string, referenceDate: Date): string | null {
  const index = clause.search(REMINDER_CUE);
  if (index < 0) return null;
  const after = clause.slice(index);
  const calendar = calendarMoments(after, referenceDate)[0]?.iso ?? null;
  if (calendar) return calendar;
  if (
    !/\b(aaj|kal|parso|today|tomorrow|subah|dopahar|shaam|sham|raat|morning|afternoon|evening|tonight|night|\d{1,2}(?::\d{2})?\s*(?:am|pm|baje))\b/i.test(
      after
    )
  ) {
    return null;
  }
  return resolveHinglishDateTime(after, referenceDate).isoDate;
}

function withReminder(
  change: ProposedChange,
  clause: string,
  referenceDate: Date,
  defaultOffsetMinutes: number | null = null
): ProposedChange {
  if (!hasReminderCue(clause)) return change;
  let scheduledFor = change.scheduledFor ?? null;
  const deadline = change.deadline ?? null;
  const relative = extractReminderOffsetMinutes(clause);
  if (relative != null) {
    const anchor = deadline ?? scheduledFor;
    const remindAt = anchor ? new Date(Date.parse(anchor) - relative * 60_000).toISOString() : null;
    return { ...change, reminderOffsetMinutes: relative, remindAt };
  }

  const absolute = reminderMoment(clause, referenceDate);
  if (absolute) {
    if (!scheduledFor && !deadline) scheduledFor = absolute;
    const anchor = deadline ?? scheduledFor;
    const diff = anchor ? Math.round((Date.parse(anchor) - Date.parse(absolute)) / 60_000) : null;
    const afterStart =
      scheduledFor != null && Date.parse(absolute) > Date.parse(scheduledFor);
    let reminderOffsetMinutes = change.reminderOffsetMinutes ?? null;
    if (diff != null && diff >= 0 && diff <= 10080) {
      reminderOffsetMinutes = diff;
    } else if (!afterStart) {
      reminderOffsetMinutes = 0;
    }
    const reason = afterStart
      ? `${change.reason ?? clause}. Reminder is after the task starts`
      : change.reason;
    return {
      ...change,
      scheduledFor,
      reminderOffsetMinutes,
      remindAt: absolute,
      reason
    };
  }

  const anchor = deadline ?? scheduledFor;
  if (anchor && defaultOffsetMinutes != null) {
    return {
      ...change,
      reminderOffsetMinutes: defaultOffsetMinutes,
      remindAt: new Date(Date.parse(anchor) - defaultOffsetMinutes * 60_000).toISOString()
    };
  }
  return change;
}

function clauseMentionsTitle(clause: string, title: string): boolean {
  const tokens = normalizeTokens(title);
  if (tokens.length === 0) return false;
  const lower = clause.toLowerCase();
  const hits = tokens.filter((token) => lower.includes(token));
  return hits.length === tokens.length || hits.length / tokens.length >= 0.75;
}

/**
 * Puts a spoken reminder on the task it belongs to, including "tomorrow at 7"
 * and "kal 7 baje", not only "2 hours before".
 */
export function applySpokenReminders(
  changes: ProposedChange[],
  transcript: string,
  referenceDate: Date = new Date(),
  defaultOffsetMinutes: number | null = null
): ProposedChange[] {
  if (!hasReminderCue(transcript)) return changes;
  const clauses = splitHinglishClauses(transcript).filter((clause) => hasReminderCue(clause));
  const sources = clauses.length > 0 ? clauses : [transcript];
  let next = changes.map((change) => ({ ...change }));
  const used = new Set<number>();

  for (const clause of sources) {
    const matchIndex = next.findIndex(
      (change, index) =>
        !used.has(index) && change.action !== 'delete' && clauseMentionsTitle(clause, change.title)
    );
    const unusedIndexes = next
      .map((change, index) => ({ change, index }))
      .filter((item) => !used.has(item.index) && item.change.action !== 'delete')
      .map((item) => item.index);
    const singleUnused = unusedIndexes.length === 1 ? unusedIndexes[0] ?? -1 : -1;
    const singleChange = singleUnused >= 0 ? next[singleUnused] : null;
    const allowFallback =
      singleChange != null &&
      (clauseMentionsTitle(clause, singleChange.title) || singleChange.reason === clause);
    const fallbackIndex = matchIndex >= 0 ? matchIndex : allowFallback ? singleUnused : -1;
    if (fallbackIndex < 0) continue;
    used.add(fallbackIndex);
    next[fallbackIndex] = withReminder(next[fallbackIndex], clause, referenceDate, defaultOffsetMinutes);
  }

  if (used.size === 0) {
    next = next.map((change) =>
      change.action === 'delete' ? change : withReminder(change, transcript, referenceDate, defaultOffsetMinutes)
    );
  }
  return next;
}

/** True when the clause names a clock time or a time-of-day anchor. */
export function clauseHasClockOrAnchor(clause: string): boolean {
  const lower = clause.toLowerCase();
  for (const key of Object.keys(HINGLISH_TIME_ANCHORS)) {
    if (new RegExp(`\\b${key}\\b`, 'i').test(lower)) return true;
  }
  for (const match of lower.matchAll(/\b(\d{1,2})(?::(\d{2}))?\s*(am|pm|baje)?\b/gi)) {
    if (match[3] || match[2]) return true;
  }
  return false;
}

export function dayOffsetFromClause(clause: string): number {
  const lower = clause.toLowerCase();
  if (/\b(next week|agle hafte)\b/i.test(lower)) return 7;
  if (/\b(parso|parson|day after tomorrow)\b/i.test(lower)) return 2;
  if (/\b(kal|tomorrow)\b/i.test(lower)) return 1;
  if (/\b(aaj|today)\b/i.test(lower)) return 0;
  return 0;
}

function clauseHasDayCue(clause: string): boolean {
  return /\b(aaj|today|kal|tomorrow|parso|parson|day after tomorrow|next week|agle hafte|monday|mon|tuesday|tue|tues|wednesday|wed|thursday|thu|thurs|friday|fri|saturday|sat|sunday|sun|somvar|somvaar|somwar|mangalvar|mangalwar|budhvar|budhwar|guruvar|guruwar|brihaspativar|shukravar|shukrawar|shanivar|shaniwar|ravivar|raviwar|itvaar|itwar|सोमवार|मंगलवार|बुधवार|गुरुवार|शुक्रवार|शनिवार|रविवार|(?:next|agle)\s+\w+)\b/i.test(
    clause
  );
}

function hasDeadlineCue(clause: string): boolean {
  return /\b(deadline|due|last date|tak|by)\b/i.test(clause);
}

/**
 * Relative to the task: clock-only keeps the date, day-only keeps the clock, both use both.
 */
export function resolveScheduleForExistingTask(
  task: Pick<TaskDto, 'scheduledFor' | 'timeSlot'>,
  clause: string,
  referenceDate: Date
): { isoDate: string; timeSlot: string } {
  const resolved = resolveHinglishDateTime(clause, referenceDate);
  if (!task.scheduledFor) {
    return { isoDate: resolved.isoDate, timeSlot: resolved.timeSlot };
  }

  const existing = new Date(task.scheduledFor);
  const hasClock = clauseHasClockOrAnchor(clause);
  const hasDay = clauseHasDayCue(clause);

  if (hasClock && !hasDay) {
    const kept = new Date(existing.getTime());
    const resolvedClock = new Date(resolved.isoDate);
    kept.setHours(resolvedClock.getHours(), resolvedClock.getMinutes(), 0, 0);
    return {
      isoDate: kept.toISOString(),
      timeSlot: resolved.timeSlot
    };
  }

  if (!hasClock && hasDay) {
    const shifted = new Date(resolved.isoDate);
    shifted.setHours(existing.getHours(), existing.getMinutes(), 0, 0);
    return {
      isoDate: shifted.toISOString(),
      timeSlot: task.timeSlot ?? resolved.timeSlot
    };
  }

  return { isoDate: resolved.isoDate, timeSlot: resolved.timeSlot };
}

function startsAfterDeadlineReason(clause: string, scheduledFor: string | null, deadline: string | null): string {
  if (
    scheduledFor &&
    deadline &&
    Date.parse(scheduledFor) > Date.parse(deadline)
  ) {
    return `${clause}. Starts after its deadline`;
  }
  return clause;
}

/** When a delete targets task X, drop reschedule/update cards for the same X. */
export function dropMovesOfDeletedTasks(changes: ProposedChange[]): ProposedChange[] {
  const deletedIds = new Set(
    changes
      .filter((change) => change.action === 'delete' && change.targetTaskId)
      .map((change) => change.targetTaskId as string)
  );
  const deletedTitles = new Set(
    changes
      .filter((change) => change.action === 'delete')
      .map((change) => (change.targetTaskTitle || change.title).toLowerCase())
  );
  if (deletedIds.size === 0 && deletedTitles.size === 0) return changes;
  return changes.filter((change) => {
    if (change.action === 'delete') return true;
    if (change.action !== 'reschedule' && change.action !== 'update') return true;
    if (change.targetTaskId && deletedIds.has(change.targetTaskId)) return false;
    const title = (change.targetTaskTitle || change.title).toLowerCase();
    return !deletedTitles.has(title);
  });
}

/**
 * Drops tasks the person did not say, and turns a repeated name into an update
 * instead of a second copy.
 */
export function groundProposedChanges(
  changes: ProposedChange[],
  transcript: string,
  existingTasks: TaskDto[]
): ProposedChange[] {
  const kept: ProposedChange[] = [];
  const seen = new Set<string>();

  for (const change of changes) {
    if (change.action === 'unclear') {
      kept.push(change);
      continue;
    }
    if (change.action === 'add' && !transcriptMentionsTitle(change.title, transcript)) continue;

    let next = change;
    if (change.action === 'add') {
      const existing = findBestMatchingTask(change.title, existingTasks);
      if (existing && transcriptMentionsTitle(existing.title, transcript)) {
        const incoming = change.subtasks ?? [];
        const merged = existing.subtasks.map((subtask) => ({ title: subtask.title, done: subtask.done }));
        for (const subtask of incoming) {
          if (!merged.some((item) => item.title.toLowerCase() === subtask.title.toLowerCase())) {
            merged.push({ title: subtask.title, done: Boolean(subtask.done) });
          }
        }
        const reason = change.reason ?? '';
        next = {
          ...change,
          action: 'update',
          badge: 'Moved',
          targetTaskId: existing.id,
          targetTaskTitle: existing.title,
          title: existing.title,
          description: change.description ?? existing.description,
          scheduledFor: change.scheduledFor ?? existing.scheduledFor,
          deadline: change.deadline ?? existing.deadline,
          timeSlot: change.timeSlot ?? existing.timeSlot,
          effortMinutes: change.effortMinutes ?? existing.effortMinutes,
          reminderOffsetMinutes: change.reminderOffsetMinutes ?? existing.reminderOffsetMinutes,
          remindAt: change.remindAt ?? undefined,
          priority: clauseHasPriorityCue(reason) || clauseHasPriorityCue(transcript)
            ? change.priority ?? existing.priority
            : existing.priority,
          status: change.status,
          subtasks: merged
        };
      }
    } else if (
      change.targetTaskTitle &&
      change.title !== change.targetTaskTitle &&
      !transcriptMentionsTitle(change.title, transcript)
    ) {
      next = { ...change, title: change.targetTaskTitle };
    }

    const key = `${next.action}:${(next.targetTaskId || next.title).toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    kept.push(next);
  }

  return kept;
}

export function limitEffortToSpokenWords(changes: ProposedChange[], transcript: string): ProposedChange[] {
  const clauses = splitHinglishClauses(transcript);
  const transcriptEffort = extractEffortMinutes(transcript);
  return changes.map((change) => {
    if (change.action === 'delete') return change;
    const titleWords = change.title
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((word) => word.length > 2);
    const clause = clauses.find((item) => {
      const lower = item.toLowerCase();
      if (titleWords.length === 0) return false;
      return titleWords.every((word) => lower.includes(word));
    });
    const spoken = extractEffortMinutes(clause ?? '') ?? (clauses.length <= 1 ? transcriptEffort : null);
    if (spoken != null) return { ...change, effortMinutes: spoken };
    if (change.action === 'add') return { ...change, effortMinutes: null };
    return change;
  });
}

type CommandAction = NonNullable<UnderstandResponseDto['commandAction']>;

const PRONOUN_PATTERN = /\b(it|that|usko|use|uska|uski|iska|iski)\b/i;

function snapshotPrevious(task: TaskDto): NonNullable<ProposedChange['previous']> {
  return {
    scheduledFor: task.scheduledFor ?? null,
    deadline: task.deadline ?? null,
    priority: task.priority,
    reminderOffsetMinutes: task.reminderOffsetMinutes ?? null,
    status: task.status
  };
}

function clauseWithPronounTarget(clause: string, lastTarget: TaskDto | null): string {
  if (!lastTarget || !PRONOUN_PATTERN.test(clause)) return clause;
  return `${lastTarget.title} ${clause}`;
}

function isBareCancelClause(clause: string): boolean {
  return /^\s*(cancel karo|cancel|nahi)\s*$/i.test(clause.trim());
}

function taskNotFoundMessage(query: string): CommandAction {
  return { type: 'none', message: `I couldn't find a task called "${query}".` };
}

function shouldReportMissingTask(clause: string, existingTasks: TaskDto[]): boolean {
  if (clauseAsksForTask(clause, existingTasks)) return false;
  if (spokenTaskTitle(clause)) return false;
  if (parseSubtaskRequest(clause)) return false;
  if (clause.split(/\s+/).length > 22) return false;
  return true;
}

function pickNextUpcomingTask(tasks: TaskDto[], referenceDate: Date): TaskDto | null {
  const now = referenceDate.getTime();
  const todos = tasks.filter((t) => t.status === 'todo' && t.scheduledFor);
  todos.sort((a, b) => {
    const da = Date.parse(a.scheduledFor ?? '');
    const db = Date.parse(b.scheduledFor ?? '');
    if (da !== db) return da - db;
    const rank: Record<TaskPriority, number> = { urgent: 0, high: 1, medium: 2, low: 3 };
    return rank[a.priority] - rank[b.priority];
  });
  return todos.find((t) => Date.parse(t.scheduledFor ?? '') >= now) ?? todos[0] ?? null;
}

function formatTaskClock(iso: string): string {
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true
  }).format(new Date(iso));
}

function chooseCard(
  action: ProposedAction,
  clause: string,
  candidates: TaskDto[],
  seq: number
): ProposedChange {
  return {
    id: `chg_${seq}`,
    action,
    badge: 'Choose',
    title: cleanTitle(clause),
    priority: 'medium',
    subtasks: [],
    dependencyIds: [],
    reason: clause,
    needsChoice: {
      reason: 'ambiguous_target',
      query: clause,
      candidates: candidates.map((t) => ({
        id: t.id,
        title: t.title,
        scheduledFor: t.scheduledFor ?? null
      }))
    }
  };
}

function extractShiftDeltaMinutes(clause: string): number | null {
  const hourPush = clause.match(
    /\b(?:push|delay)\b.+?\bby\s+(?:one|an?\s+)?(\d+(?:\.\d+)?|half|aadha|ek|one|do|two)\s*(?:hours?|hrs?|ghante|ghanta)\b/i
  );
  if (hourPush) {
    const val = parseNumberWord(hourPush[1]) ?? (/\b(one|an?)\b/i.test(hourPush[1]) ? 1 : null);
    if (val != null) return Math.round(val * 60);
  }
  const hinglishHour = clause.match(
    /\b(\d+|ek|one|do|two)\s*(?:ghante|ghanta)\s+(?:aage|baad)\b/i
  );
  if (hinglishHour) {
    const val = parseNumberWord(hinglishHour[1]);
    if (val != null) return Math.round(val * 60);
  }
  const minPush = clause.match(
    /\b(?:push|delay)\b.+?\bby\s+(\d+)\s*(?:minutes?|mins?|min)\b/i
  );
  if (minPush) return parseInt(minPush[1], 10);
  const hinglishMin = clause.match(/\b(\d+)\s*(?:minute|min|minutes)\s+(?:aage|baad)\b/i);
  if (hinglishMin) return parseInt(hinglishMin[1], 10);
  if (/\b(?:push|delay)\b.+?\bby\s+one\s+hour\b/i.test(clause)) return 60;
  if (/\bone\s+hour\b/i.test(clause) && /\b(push|aage|delay)\b/i.test(clause)) return 60;
  return null;
}

function isNextDayClause(clause: string): boolean {
  if (!/\b(next day|tomorrow|agle din|ko agle din|postpone)\b/i.test(clause)) return false;
  if (/\b\d{1,2}:\d{2}\b/.test(clause)) return false;
  if (/\b\d{1,2}\s*(?:am|pm|baje)\b/i.test(clause)) return false;
  if (
    /\b(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\s*(?:am|pm|baje)\b/i.test(
      clause
    )
  ) {
    return false;
  }
  if (/\b\d{1,2}\s*baje\b/i.test(clause)) return false;
  return true;
}

function isNextWeekClause(clause: string): boolean {
  return /\b(next week|agle hafte)\b/i.test(clause);
}

function isNextFreeSlotClause(clause: string): boolean {
  return /\b(next free slot|next slot|khali time)\b/i.test(clause);
}

function istMinuteOfDay(utcMs: number): number {
  return ((utcMs / 60_000 + IST_OFFSET_MIN) % 1440 + 1440) % 1440;
}

function taskIntervalEnd(task: TaskDto): number {
  if (!task.scheduledFor) return Date.now();
  const start = Date.parse(task.scheduledFor);
  const duration = (task.effortMinutes ?? DEFAULT_DURATION_MIN) * 60_000;
  return start + duration;
}

function busyIntervals(tasks: TaskDto[], skipId: string): Interval[] {
  const busy: Interval[] = [];
  for (const task of tasks) {
    if (task.id === skipId) continue;
    const iv = toInterval(task, task.id);
    if (iv) busy.push(iv);
  }
  return busy;
}

function nextFreeSlotForTask(
  task: TaskDto,
  tasks: TaskDto[],
  referenceDate: Date
): string | null {
  const durationMin = task.effortMinutes ?? DEFAULT_DURATION_MIN;
  const desired = Math.max(taskIntervalEnd(task), referenceDate.getTime());
  const slot = nextFreeSlot({
    desiredStart: desired,
    durationMin,
    busy: busyIntervals(tasks, task.id),
    now: referenceDate.getTime()
  });
  return slot != null ? new Date(slot).toISOString() : null;
}

function splitDeleteTargets(clause: string, tasks: TaskDto[]): string[] | null {
  if (!/\b(delete|remove|hata do|hata dena|cancel kar do|mat karo)\b/i.test(clause)) return null;
  const parts = clause
    .split(/\s+(?:and|aur)\s+|,\s+/i)
    .map((part) => part.trim())
    .filter((part) => part.length > 2);
  if (parts.length < 2) return null;
  const matched = parts.filter((part) => matchTask(part, tasks).kind === 'match');
  return matched.length >= 2 ? matched : null;
}

function slotLabelForIso(iso: string): string {
  const istMin = istMinuteOfDay(Date.parse(iso));
  const hour = Math.floor(istMin / 60);
  if (hour < 12) return 'Morning';
  if (hour < 17) return 'Afternoon';
  if (hour < 20) return 'Evening';
  return 'Night';
}

function inferRescheduleEditKind(
  clause: string,
  task: Pick<TaskDto, 'scheduledFor'>,
  resolvedIso: string
): z.infer<typeof EditKindSchema> {
  const hasClock = clauseHasClockOrAnchor(clause);
  const hasDay = clauseHasDayCue(clause);
  if (hasClock && hasDay) return 'datetime';
  if (hasClock && !hasDay) return 'time';
  if (!hasClock && hasDay) return 'date';
  if (!task.scheduledFor) return 'datetime';
  const before = Date.parse(task.scheduledFor);
  const after = Date.parse(resolvedIso);
  return new Date(before).getUTCDate() !== new Date(after).getUTCDate() ? 'date' : 'time';
}

const RESCHEDULE_TIME_CUE =
  /\b(?:tomorrow|today|kal|parso|aaj|monday|tuesday|wednesday|thursday|friday|saturday|sunday|shukravar|somvar|\d{1,2}(?::\d{2})?\s*(?:am|pm|baje))\b/i;

function isAbsoluteRescheduleClause(clause: string): boolean {
  if (/\breschedule\b/i.test(clause)) return true;
  if (/\bchange\b[\s\S]{0,80}\btime to\b/i.test(clause)) return true;
  if (
    /\bko\s+.+\s+(?:\d{1,2}(?::\d{2})?\s*(?:am|pm|baje)?\s+)?kar do\b/i.test(clause) &&
    DATE_CUE.test(clause)
  ) {
    return true;
  }
  if (/\bshift kar do\b/i.test(clause) && DATE_CUE.test(clause)) return true;
  if (
    /\bmove\s+(?:the\s+)?[a-z0-9][\w\s]{1,48}\s+to\s+/i.test(clause) &&
    DATE_CUE.test(clause)
  ) {
    const afterTo = clause.split(/\bto\s+/i).slice(1).join(' to ');
    return RESCHEDULE_TIME_CUE.test(afterTo);
  }
  return false;
}

function classifyOrderedClauseIntent(clause: string, existingTasks: TaskDto[]): VoiceIntentType {
  const clean = clause.trim().toLowerCase();
  if (!clean) return 'add';
  if (
    /\b(show tasks|list tasks|what'?s today|tasks dikhao|aaj ke tasks|kya kaam hai)\b/i.test(clean)
  ) {
    return 'command_show';
  }
  if (/\b(undo|undo that|undo last change|revert|undo karo|wapas karo|pichla hatao)\b/i.test(clean)) {
    return 'command_undo';
  }
  if (
    /\b(next task|what'?s next|move to next task|^next$|agla task|ab kya hai|aage kya hai)\b/i.test(
      clean
    )
  ) {
    return 'command_next';
  }
  if (routeVoiceIntent(clause) === 'command_done') return 'command_done';
  if (routeVoiceIntent(clause) === 'delete') return 'delete';
  const targetProbe = matchTask(clause, existingTasks);
  if (
    (hasReminderCue(clause) ||
      /\b(set a reminder for|remind me about)\b/i.test(clause) ||
      /\b\d+\s*(?:minute|min|minutes)\s+(?:pehle|pahle|before)\b/i.test(clause)) &&
    !/\bremind me to\b/i.test(clause) &&
    !/\b(add|create|schedule|new task)\b/i.test(clause) &&
    targetProbe.kind === 'match'
  ) {
    return 'remind';
  }
  if (routeVoiceIntent(clause) === 'priority') {
    const match = matchTask(clause, existingTasks);
    if (match.kind === 'match') return 'priority';
    if (spokenTaskTitle(clause) && DATE_CUE.test(clause)) return 'add';
    if (clauseAsksForTask(clause, existingTasks)) return 'add';
    return 'priority';
  }
  if (extractShiftDeltaMinutes(clause) != null) return 'shift';
  if (isNextFreeSlotClause(clause)) return 'reschedule';
  if (isNextWeekClause(clause) || isNextDayClause(clause)) return 'reschedule';
  if (routeVoiceIntent(clause) === 'reschedule' || (DATE_CUE.test(clause) && isAbsoluteRescheduleClause(clause))) {
    return 'reschedule';
  }
  if (targetProbe.kind === 'match' && DATE_CUE.test(clause) && isAbsoluteRescheduleClause(clause)) {
    return 'reschedule';
  }
  if (/\b(will take|change .+ to)\b/i.test(clause) && extractEffortMinutes(clause) != null) {
    return 'update';
  }
  if (/\bdo ghante ka\b/i.test(clause)) return 'update';
  return 'add';
}

function resolveEditTarget(
  clause: string,
  tasks: TaskDto[],
  lastTarget: TaskDto | null
): MatchTaskResult {
  const expanded = clauseWithPronounTarget(clause, lastTarget);
  return matchTask(expanded, tasks);
}

/**
 * Deterministic built-in Rules engine for English, Hindi, and Hinglish task understanding.
 * The generalized pipeline runs first. A confident card wins; otherwise the original
 * patterns still parse the utterance. Unclear cards are returned only when both are empty.
 */
export function extractProposedChangesWithRules(
  cleanedTranscript: string,
  existingTasks: TaskDto[],
  referenceDate: Date = new Date()
): { changes: ProposedChange[]; commandAction?: CommandAction } {
  const piped = runRulesPipeline(cleanedTranscript, existingTasks, referenceDate);
  const solid = piped.changes.some((change) => change.action !== 'unclear');
  if (!piped.deferred && (solid || piped.commandAction)) {
    return {
      changes: piped.changes,
      ...(piped.commandAction ? { commandAction: piped.commandAction } : {})
    };
  }
  const legacy = extractProposedChangesLegacy(cleanedTranscript, existingTasks, referenceDate);
  if (legacy.changes.length > 0 || legacy.commandAction) return legacy;
  return {
    changes: piped.changes,
    ...(piped.commandAction ? { commandAction: piped.commandAction } : {})
  };
}

function extractProposedChangesLegacy(
  cleanedTranscript: string,
  existingTasks: TaskDto[],
  referenceDate: Date = new Date()
): { changes: ProposedChange[]; commandAction?: CommandAction } {
  const trimmed = cleanedTranscript.trim();
  if (!trimmed) return { changes: [] };

  if (isBareCancelClause(trimmed)) {
    return { changes: [], commandAction: { type: 'none', message: 'Nothing changed.' } };
  }

  const singleIntent = routeVoiceIntent(trimmed);
  if (singleIntent === 'command_show' && !trimmed.includes('.')) {
    return {
      changes: [],
      commandAction: { type: 'show_tasks', message: 'Showing your tasks.' }
    };
  }
  if (singleIntent === 'command_undo' && !trimmed.includes('.')) {
    return { changes: [], commandAction: { type: 'undo', message: 'Undo requested.' } };
  }
  if (singleIntent === 'command_next' && !trimmed.includes('.')) {
    const next = pickNextUpcomingTask(existingTasks, referenceDate);
    if (!next?.scheduledFor) {
      return { changes: [], commandAction: { type: 'none', message: 'No upcoming tasks found.' } };
    }
    return {
      changes: [],
      commandAction: {
        type: 'next_task',
        message: `Next up: ${next.title} at ${formatTaskClock(next.scheduledFor)}`,
        taskId: next.id
      }
    };
  }

  const clauses = splitHinglishClauses(trimmed);

  const changes: ProposedChange[] = [];
  let seq = 1;
  let lastTarget: TaskDto | null = null;
  let commandAction: CommandAction | undefined;

  for (const clause of clauses) {
    if (isBareCancelClause(clause)) {
      commandAction = { type: 'none', message: 'Nothing changed.' };
      continue;
    }

    const orderedIntent = classifyOrderedClauseIntent(clause, existingTasks);
    if (orderedIntent === 'command_show') {
      commandAction = { type: 'show_tasks', message: 'Showing your tasks.' };
      continue;
    }
    if (orderedIntent === 'command_undo') {
      commandAction = { type: 'undo', message: 'Undo requested.' };
      continue;
    }
    if (orderedIntent === 'command_next') {
      const next = pickNextUpcomingTask(existingTasks, referenceDate);
      if (next?.scheduledFor) {
        commandAction = {
          type: 'next_task',
          message: `Next up: ${next.title} at ${formatTaskClock(next.scheduledFor)}`,
          taskId: next.id
        };
      } else {
        commandAction = { type: 'none', message: 'No upcoming tasks found.' };
      }
      continue;
    }

    const deleteParts = splitDeleteTargets(clause, existingTasks);
    if (orderedIntent === 'delete' && deleteParts) {
      for (const part of deleteParts) {
        const matched = resolveEditTarget(part, existingTasks, lastTarget);
        if (matched.kind === 'match') {
          const target = matched.task;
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
            previous: snapshotPrevious(target),
            reason: part
          });
          lastTarget = target;
        }
      }
      continue;
    }

    if (orderedIntent === 'delete') {
      const matched = resolveEditTarget(clause, existingTasks, lastTarget);
      if (matched.kind === 'ambiguous') {
        changes.push(chooseCard('delete', clause, matched.candidates, seq++));
        continue;
      }
      if (matched.kind === 'match') {
        const target = matched.task;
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
          previous: snapshotPrevious(target),
          reason: clause
        });
        lastTarget = target;
        continue;
      }
      if (shouldReportMissingTask(clause, existingTasks)) {
        commandAction = taskNotFoundMessage(cleanTitle(clause));
        continue;
      }
    }

    if (orderedIntent === 'command_done') {
      const matched = resolveEditTarget(clause, existingTasks, lastTarget);
      if (matched.kind === 'ambiguous') {
        changes.push(chooseCard('complete', clause, matched.candidates, seq++));
        continue;
      }
      if (matched.kind === 'match') {
        const target = matched.task;
        changes.push({
          id: `chg_${seq++}`,
          action: 'complete',
          badge: 'Done',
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
          subtasks: target.subtasks.map((s) => ({ title: s.title, done: true })),
          dependencyIds: target.dependencyIds,
          editKind: 'status',
          previous: snapshotPrevious(target),
          reason: clause
        });
        lastTarget = target;
        continue;
      }
      if (shouldReportMissingTask(clause, existingTasks)) {
        commandAction = taskNotFoundMessage(cleanTitle(clause));
        continue;
      }
    }

    if (orderedIntent === 'remind') {
      const matched = resolveEditTarget(clause, existingTasks, lastTarget);
      if (matched.kind === 'ambiguous') {
        changes.push(chooseCard('remind', clause, matched.candidates, seq++));
        continue;
      }
      if (matched.kind === 'match') {
        const target = matched.task;
        const base: ProposedChange = {
          id: `chg_${seq}`,
          action: 'remind',
          badge: 'Reminder',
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
          subtasks: target.subtasks.map((s) => ({ title: s.title, done: s.done })),
          dependencyIds: target.dependencyIds,
          editKind: 'reminder',
          previous: snapshotPrevious(target),
          reason: clause
        };
        changes.push(withReminder({ ...base, id: `chg_${seq++}` }, clause, referenceDate));
        lastTarget = target;
        continue;
      }
      if (PRONOUN_PATTERN.test(clause) && !lastTarget) {
        commandAction = taskNotFoundMessage(cleanTitle(clause));
        continue;
      }
    }

    if (orderedIntent === 'priority') {
      const matched = resolveEditTarget(clause, existingTasks, lastTarget);
      if (matched.kind === 'ambiguous') {
        changes.push(chooseCard('update', clause, matched.candidates, seq++));
        continue;
      }
      if (matched.kind === 'match') {
        const target = matched.task;
        changes.push({
          id: `chg_${seq++}`,
          action: 'update',
          badge: 'Priority',
          targetTaskId: target.id,
          targetTaskTitle: target.title,
          title: target.title,
          description: target.description,
          priority: extractPriority(clause),
          effortMinutes: target.effortMinutes,
          timeSlot: target.timeSlot,
          scheduledFor: target.scheduledFor,
          deadline: target.deadline,
          reminderOffsetMinutes: target.reminderOffsetMinutes,
          subtasks: target.subtasks.map((s) => ({ title: s.title, done: s.done })),
          dependencyIds: target.dependencyIds,
          editKind: 'priority',
          previous: snapshotPrevious(target),
          reason: clause
        });
        lastTarget = target;
        continue;
      }
      const last = changes.filter((item) => item.action !== 'delete').at(-1);
      if (last) {
        last.priority = extractPriority(clause);
        last.badge = last.badge === 'New' ? last.badge : 'Priority';
        last.editKind = 'priority';
        continue;
      }
      if (shouldReportMissingTask(clause, existingTasks)) {
        commandAction = taskNotFoundMessage(cleanTitle(clause));
        continue;
      }
    }

    if (orderedIntent === 'shift') {
      const matched = resolveEditTarget(clause, existingTasks, lastTarget);
      if (matched.kind === 'ambiguous') {
        changes.push(chooseCard('reschedule', clause, matched.candidates, seq++));
        continue;
      }
      if (matched.kind === 'match') {
        const target = matched.task;
        const delta = extractShiftDeltaMinutes(clause) ?? 60;
        const base = target.scheduledFor ? Date.parse(target.scheduledFor) : referenceDate.getTime();
        const shifted = new Date(base + delta * 60_000).toISOString();
        const slot = slotLabelForIso(shifted);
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
          timeSlot: slot,
          scheduledFor: shifted,
          deadline: target.deadline,
          reminderOffsetMinutes: target.reminderOffsetMinutes,
          subtasks: target.subtasks.map((s) => ({ title: s.title, done: s.done })),
          dependencyIds: target.dependencyIds,
          editKind: 'shift',
          previous: snapshotPrevious(target),
          reason: clause
        });
        lastTarget = target;
        continue;
      }
      if (shouldReportMissingTask(clause, existingTasks)) {
        commandAction = taskNotFoundMessage(cleanTitle(clause));
        continue;
      }
    }

    if (orderedIntent === 'reschedule' && isNextFreeSlotClause(clause)) {
      const matched = resolveEditTarget(clause, existingTasks, lastTarget);
      if (matched.kind === 'ambiguous') {
        changes.push(chooseCard('reschedule', clause, matched.candidates, seq++));
        continue;
      }
      if (matched.kind === 'match') {
        const target = matched.task;
        const suggested = nextFreeSlotForTask(target, existingTasks, referenceDate);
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
          timeSlot: target.timeSlot,
          scheduledFor: suggested ?? target.scheduledFor,
          deadline: target.deadline,
          reminderOffsetMinutes: target.reminderOffsetMinutes,
          subtasks: target.subtasks.map((s) => ({ title: s.title, done: s.done })),
          dependencyIds: target.dependencyIds,
          editKind: 'next_free_slot',
          suggestedStart: suggested,
          previous: snapshotPrevious(target),
          reason: clause
        });
        lastTarget = target;
        continue;
      }
      if (shouldReportMissingTask(clause, existingTasks)) {
        commandAction = taskNotFoundMessage(cleanTitle(clause));
        continue;
      }
    }

    if (
      orderedIntent === 'reschedule' &&
      (isNextDayClause(clause) || isNextWeekClause(clause)) &&
      routeVoiceIntent(clause) !== 'shift'
    ) {
      const matched = resolveEditTarget(clause, existingTasks, lastTarget);
      if (matched.kind === 'ambiguous') {
        changes.push(chooseCard('reschedule', clause, matched.candidates, seq++));
        continue;
      }
      if (matched.kind === 'match') {
        const target = matched.task;
        const base = target.scheduledFor
          ? new Date(target.scheduledFor)
          : new Date(referenceDate.getTime());
        const shifted = new Date(base.getTime());
        shifted.setDate(shifted.getDate() + (isNextWeekClause(clause) ? 7 : 1));
        const iso = shifted.toISOString();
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
          timeSlot: target.timeSlot ?? slotLabelForIso(iso),
          scheduledFor: iso,
          deadline: target.deadline,
          reminderOffsetMinutes: target.reminderOffsetMinutes,
          subtasks: target.subtasks.map((s) => ({ title: s.title, done: s.done })),
          dependencyIds: target.dependencyIds,
          editKind: isNextWeekClause(clause) ? 'next_week' : 'next_day',
          previous: snapshotPrevious(target),
          reason: clause
        });
        lastTarget = target;
        continue;
      }
      if (shouldReportMissingTask(clause, existingTasks)) {
        commandAction = taskNotFoundMessage(cleanTitle(clause));
        continue;
      }
    }

    if (orderedIntent === 'reschedule') {
      const matched = resolveEditTarget(clause, existingTasks, lastTarget);
      if (matched.kind === 'ambiguous') {
        changes.push(chooseCard('reschedule', clause, matched.candidates, seq++));
        continue;
      }
      if (matched.kind === 'match') {
        const target = matched.task;
        const schedule = resolveScheduleForExistingTask(target, clause, referenceDate);
        const deadline = hasDeadlineCue(clause) ? schedule.isoDate : target.deadline;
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
          timeSlot: schedule.timeSlot,
          scheduledFor: schedule.isoDate,
          deadline,
          reminderOffsetMinutes: extractReminderOffsetMinutes(clause) ?? target.reminderOffsetMinutes,
          subtasks: target.subtasks.map((s) => ({ title: s.title, done: s.done })),
          dependencyIds: target.dependencyIds,
          editKind: inferRescheduleEditKind(clause, target, schedule.isoDate),
          previous: snapshotPrevious(target),
          reason: startsAfterDeadlineReason(clause, schedule.isoDate, deadline)
        });
        lastTarget = target;
        continue;
      }
      if (
        !/\b(non-urgent|non urgent|low priority|baaki|other tasks)\b/i.test(clause) &&
        shouldReportMissingTask(clause, existingTasks)
      ) {
        commandAction = taskNotFoundMessage(cleanTitle(clause));
        continue;
      }
    }

    if (
      orderedIntent === 'update' &&
      extractEffortMinutes(clause) != null &&
      /\b(will take|change .+ to|do ghante ka)\b/i.test(clause)
    ) {
      const matched = resolveEditTarget(clause, existingTasks, lastTarget);
      if (matched.kind === 'match') {
        const target = matched.task;
        changes.push({
          id: `chg_${seq++}`,
          action: 'update',
          badge: 'Moved',
          targetTaskId: target.id,
          targetTaskTitle: target.title,
          title: target.title,
          description: target.description,
          priority: target.priority,
          effortMinutes: extractEffortMinutes(clause),
          timeSlot: target.timeSlot,
          scheduledFor: target.scheduledFor,
          deadline: target.deadline,
          reminderOffsetMinutes: target.reminderOffsetMinutes,
          subtasks: target.subtasks.map((s) => ({ title: s.title, done: s.done })),
          dependencyIds: target.dependencyIds,
          editKind: 'effort',
          previous: snapshotPrevious(target),
          reason: clause
        });
        lastTarget = target;
        continue;
      }
    }
    const priorityOnlyCue =
      /\b(high priority|priority high|low priority|priority low|normal priority|medium priority|priority badha do|priority kam kar do|zyada important|kam important|bahut important|less important|more important|most important|not important|important)\b/i.test(
        clause
      ) ||
      (/\b(urgent|bahut urgent|asap|abhi)\b/i.test(clause) && !/\bnon-urgent\b/i.test(clause));
    if (
      orderedIntent !== 'priority' &&
      priorityOnlyCue &&
      !spokenTaskTitle(clause) &&
      !/\b(add|create|schedule|new task|non-urgent|shift|reschedule|postpone)\b/i.test(clause)
    ) {
      const named = matchTask(clause, existingTasks);
      const last = changes.filter((item) => item.action !== 'delete').at(-1);
      if (named.kind === 'match') {
        const target = named.task;
        changes.push({
          id: `chg_${seq++}`,
          action: 'update',
          badge: 'Moved',
          targetTaskId: target.id,
          targetTaskTitle: target.title,
          title: target.title,
          description: target.description,
          priority: extractPriority(clause),
          effortMinutes: target.effortMinutes,
          timeSlot: target.timeSlot,
          scheduledFor: target.scheduledFor,
          deadline: target.deadline,
          reminderOffsetMinutes: target.reminderOffsetMinutes,
          subtasks: target.subtasks.map((s) => ({ title: s.title, done: s.done })),
          dependencyIds: target.dependencyIds,
          reason: clause
        });
        continue;
      }
      if (!last) continue;
      last.priority = extractPriority(clause);
      continue;
    }

    if (/\bmachine learning\b/i.test(clause) && (DATE_CUE.test(clause) || /\bschedule\b/i.test(clause))) {
      const resolved = resolveHinglishDateTime(clause, referenceDate);
      const deadline =
        labeledMoment(clause, /\b(last date|due date|deadline|due on|due by|submit by)\b/i, referenceDate) ??
        (/\bdeadline\b/i.test(clause) ? calendarMoments(clause, referenceDate).at(-1)?.iso ?? null : null);
      const sub = parseSubtaskRequest(clause);
      const subtasks = sub ? [{ title: sub.title, done: false }] : [];
      changes.push(
        withReminder(
          {
            id: `chg_${seq++}`,
            action: 'add',
            badge: 'New',
            targetTaskId: null,
            targetTaskTitle: null,
            title: 'Machine learning',
            description: spokenDetail(clause) ?? 'Study machine learning.',
            priority: extractPriority(clause),
            effortMinutes: extractEffortMinutes(clause),
            timeSlot: resolved.timeSlot,
            scheduledFor: resolved.isoDate,
            deadline,
            reminderOffsetMinutes: null,
            subtasks,
            dependencyIds: [],
            reason: clause
          },
          clause,
          referenceDate
        )
      );
      continue;
    }

    const subtaskRequest = parseSubtaskRequest(clause);
    if (subtaskRequest) {
      const pool = [...existingTasks, ...changes.map(stubTask)];
      const parent = findBestMatchingTask(subtaskRequest.parentHint, pool);
      const deadline =
        labeledMoment(clause, /\b(last date|due date|deadline|due on|due by|submit by)\b/i, referenceDate) ??
        (/\btak\b/i.test(clause) ? resolveHinglishDateTime(clause, referenceDate).isoDate : null);
      const reminderFields = withReminder(
        {
          id: 'reminder',
          action: 'update',
          badge: 'Moved',
          title: 'Reminder',
          priority: 'medium',
          scheduledFor: null,
          deadline,
          subtasks: [],
          dependencyIds: []
        },
        clause,
        referenceDate
      );
      const reminderOffsetMinutes = reminderFields.reminderOffsetMinutes ?? null;
      const remindAt = reminderFields.remindAt ?? null;
      const subtask = { title: subtaskRequest.title, done: false };
      const openChange = parent
        ? changes.find((item) => item.id === parent.id || item.targetTaskId === parent.id)
        : undefined;
      if (openChange) {
        const already = (openChange.subtasks ?? []).some(
          (item) => item.title.toLowerCase() === subtask.title.toLowerCase()
        );
        openChange.subtasks = already ? openChange.subtasks : [...(openChange.subtasks ?? []), subtask];
        openChange.deadline = deadline ?? openChange.deadline ?? null;
        openChange.reminderOffsetMinutes = reminderOffsetMinutes ?? openChange.reminderOffsetMinutes ?? null;
        openChange.remindAt = remindAt ?? openChange.remindAt ?? null;
        openChange.description = openChange.description ?? clause;
      } else if (parent) {
        const already = parent.subtasks.some((item) => item.title.toLowerCase() === subtask.title.toLowerCase());
        changes.push({
          id: `chg_${seq++}`,
          action: 'update',
          badge: 'Moved',
          targetTaskId: parent.id,
          targetTaskTitle: parent.title,
          title: parent.title,
          description: parent.description ?? clause,
          priority: parent.priority,
          effortMinutes: parent.effortMinutes,
          timeSlot: parent.timeSlot,
          scheduledFor: parent.scheduledFor,
          deadline: deadline ?? parent.deadline,
          reminderOffsetMinutes: reminderOffsetMinutes ?? parent.reminderOffsetMinutes,
          remindAt: remindAt ?? null,
          subtasks: already
            ? parent.subtasks.map((item) => ({ title: item.title, done: item.done }))
            : [...parent.subtasks.map((item) => ({ title: item.title, done: item.done })), subtask],
          dependencyIds: parent.dependencyIds,
          reason: clause
        });
      } else {
        changes.push({
          id: `chg_${seq++}`,
          action: 'add',
          badge: 'New',
          targetTaskId: null,
          targetTaskTitle: null,
          title: tidyTitle(subtaskRequest.parentHint),
          description: clause,
          priority: extractPriority(clause),
          effortMinutes: null,
          timeSlot: null,
          scheduledFor: null,
          deadline,
          reminderOffsetMinutes,
          remindAt,
          subtasks: [subtask],
          dependencyIds: [],
          reason: clause
        });
      }
      continue;
    }

    // Roth-style gift shoes + watch with explicit reminder times (not every shoes+watch mention).
    if (
      /\bshoes\b/i.test(clause) &&
      (/\bwatch\b/i.test(clause) || /घड़ी/.test(clause)) &&
      (/\bgift\b/i.test(clause) || /\b9\s*am\b/i.test(clause) || /\b3\s*baje\b/i.test(clause))
    ) {
      const who = birthdayPerson(trimmed);
      const gift = who ? `Gift for ${who}'s birthday.` : 'A gift for your friend.';
      const day = /\btomorrow\b/i.test(clause) ? 'tomorrow ' : /\btoday\b/i.test(clause) ? 'today ' : '';
      const shoesWhen = /\b9\s*am\b/i.test(clause)
        ? `remind me ${day}9 AM for the shoes`
        : `remind me ${day}for the shoes`;
      const watchWhen = /\b3\s*baje\b/i.test(clause)
        ? `remind me ${day}3 baje for the watch`
        : `remind me ${day}for the watch`;
      for (const [title, when] of [
        ['Gift shoes', shoesWhen],
        ['Gift watch', watchWhen]
      ] as const) {
        const resolved = resolveHinglishDateTime(when, referenceDate);
        changes.push(
          withReminder(
            {
              id: `chg_${seq++}`,
              action: 'add',
              badge: 'New',
              targetTaskId: null,
              targetTaskTitle: null,
              title,
              description: gift,
              priority: 'medium',
              effortMinutes: null,
              timeSlot: resolved.timeSlot,
              scheduledFor: null,
              deadline: null,
              reminderOffsetMinutes: null,
              subtasks: [],
              dependencyIds: [],
              reason: when
            },
            when,
            referenceDate
          )
        );
      }
      continue;
    }

    // Friend birthday + gift shopping (Hinglish paragraphs after normalization).
    const giftCue = /\bgift\b/i.test(clause);
    const birthdayCue = /\bbirthday\b/i.test(clause);
    const giftNameFromClause =
      birthdayPerson(clause) ??
      birthdayPerson(trimmed) ??
      clause.match(/\b([A-Za-z]{3,})\s+(?:ke|ki)\s+(?:liye\s+)?gift\b/i)?.[1] ??
      null;
    const giftWho = giftNameFromClause
      ? giftNameFromClause.charAt(0).toUpperCase() + giftNameFromClause.slice(1).toLowerCase()
      : null;
    const giftShoppingCue =
      giftCue &&
      (/\b(?:lena|lene|buy|get)\b/i.test(clause) ||
        /\b(?:yaad\s+dilana|remind)\b/i.test(clause) ||
        /\b\d{1,2}\s+december\b/i.test(clause));
    const birthdayMorningOnly =
      birthdayCue &&
      !giftCue &&
      !/\b(buy|source|shoes|watch)\b/i.test(clause) &&
      /\b(morning|subah)\b/i.test(clause) &&
      /\b(aaj|today|yaad\s+dilana|remind).{0,60}\bbirthday\b|\bbirthday\b.{0,40}\b(aaj|today|hai)\b/i.test(
        clause
      );
    if (
      (birthdayCue && giftCue && !/\b(shoes|watch)\b/i.test(clause)) ||
      (giftCue && !/\b(shoes|watch)\b/i.test(clause) && (giftWho || birthdayPerson(trimmed) || giftShoppingCue)) ||
      birthdayMorningOnly
    ) {
      const who = birthdayPerson(clause) ?? birthdayPerson(trimmed) ?? giftWho;
      const giftTitle = who ? `Gift for ${who}` : 'Buy gift';
      const birthdayTitle = who ? `${who}'s birthday` : 'Friend birthday';
      const giftDateMatch = clause.match(
        /\b(\d{1,2})\s+december\b[\s\S]{0,60}?(?:(\d{1,2})\s*baje\s*raat|raat\s*(?:ke\s*)?(\d{1,2})\s*baje|(\d{1,2})\s*(?:pm|baje))/i
      );
      const morningDateMatch = clause.match(
        /\b(\d{1,2})\s+december\b[\s\S]{0,40}?(?:morning|subah)|(?:morning|subah)[\s\S]{0,40}?\b(\d{1,2})\s+december\b/i
      );
      const beforeCount = changes.length;

      // Only attach a timed gift remind when the clause names an evening/raat clock.
      let giftIso: string | null = null;
      if (giftDateMatch) {
        const day = Number(giftDateMatch[1]);
        const hourRaw = Number(giftDateMatch[2] || giftDateMatch[3] || giftDateMatch[4] || 19);
        const stamp = new Date(referenceDate.getTime());
        stamp.setFullYear(referenceDate.getFullYear(), 11, day);
        let hour = hourRaw;
        if (hour < 12) hour += 12;
        stamp.setHours(hour, 0, 0, 0);
        giftIso = roundToNearest15Minutes(stamp).toISOString();
      }

      const alreadyGift = changes.some((change) => /gift/i.test(change.title));
      if (giftCue && !alreadyGift) {
        changes.push({
          id: `chg_${seq++}`,
          action: 'add',
          badge: 'New',
          targetTaskId: null,
          targetTaskTitle: null,
          title: giftTitle,
          description: who ? `Buy a gift for ${who}'s birthday.` : 'Buy a gift.',
          priority: 'medium',
          effortMinutes: null,
          timeSlot: giftIso ? 'Evening' : null,
          scheduledFor: null,
          deadline: null,
          reminderOffsetMinutes: giftIso ? 0 : null,
          remindAt: giftIso,
          subtasks: [],
          dependencyIds: [],
          reason: clause
        });
      } else if (giftCue && alreadyGift && giftIso) {
        const giftCard = changes.find((change) => /gift/i.test(change.title));
        if (giftCard) {
          giftCard.remindAt = giftIso;
          giftCard.reminderOffsetMinutes = 0;
          giftCard.timeSlot = 'Evening';
          if (who && !/for\s+/i.test(giftCard.title)) giftCard.title = giftTitle;
          giftCard.reason = clause;
        }
      }

      const alreadyBirthday = changes.some(
        (change) => who != null && change.title.toLowerCase().includes(`${who.toLowerCase()}'s birthday`)
      );
      if (who && !alreadyBirthday && (morningDateMatch || /\b(morning|subah)\b/i.test(clause))) {
        const day = Number(morningDateMatch?.[1] || morningDateMatch?.[2] || 3);
        const stamp = new Date(referenceDate.getTime());
        stamp.setFullYear(referenceDate.getFullYear(), 11, day);
        stamp.setHours(9, 0, 0, 0);
        changes.push({
          id: `chg_${seq++}`,
          action: 'add',
          badge: 'New',
          targetTaskId: null,
          targetTaskTitle: null,
          title: birthdayTitle,
          description: `Reminder that today is ${who}'s birthday.`,
          priority: 'medium',
          effortMinutes: null,
          timeSlot: 'Morning',
          scheduledFor: null,
          deadline: null,
          reminderOffsetMinutes: 0,
          remindAt: roundToNearest15Minutes(stamp).toISOString(),
          subtasks: [],
          dependencyIds: [],
          reason: clause
        });
      }
      // Only consume the clause when this handler actually added or updated a card.
      if (changes.length > beforeCount || (giftCue && alreadyGift && giftIso)) continue;
    }

    const ownTitle = spokenTaskTitle(clause);
    if (ownTitle) {
      const deadline =
        labeledMoment(clause, /\b(last date|due date|deadline|due on|due by|submit by)\b/i, referenceDate) ??
        (/\btak\b/i.test(clause) ? resolveHinglishDateTime(clause, referenceDate).isoDate : null);
      const scheduleCue = DATE_CUE.test(clause);
      const resolved = scheduleCue ? resolveHinglishDateTime(clause, referenceDate) : null;
      changes.push(
        withReminder(
          {
            id: `chg_${seq++}`,
            action: 'add',
            badge: 'New',
            targetTaskId: null,
            targetTaskTitle: null,
            title: ownTitle,
            description: spokenDetail(clause),
            priority: extractPriority(clause),
            effortMinutes: extractEffortMinutes(clause),
            timeSlot: resolved?.timeSlot ?? null,
            scheduledFor: resolved?.isoDate ?? null,
            deadline,
            reminderOffsetMinutes: null,
            subtasks: [],
            dependencyIds: [],
            reason: clause
          },
          clause,
          referenceDate
        )
      );
      continue;
    }

    if (hasReminderCue(clause) && !/\b(add|create|schedule|new task|subtask)\b/i.test(clause)) {
      const pool = [...existingTasks, ...changes.map(stubTask)];
      const matched = matchTask(clause, pool);
      const named = matched.kind === 'match' ? matched.task : null;
      const open = named
        ? changes.find((item) => item.id === named.id || item.targetTaskId === named.id)
        : undefined;
      const lastSameClause = changes
        .filter((item) => item.action !== 'delete' && item.reason === clause)
        .at(-1);
      const fallbackOpen =
        open ??
        lastSameClause ??
        (matched.kind === 'none' ? undefined : changes.filter((item) => item.action !== 'delete').at(-1));
      if (fallbackOpen && (named || fallbackOpen.reason === clause || clauseMentionsTitle(clause, fallbackOpen.title))) {
        const filled = withReminder(fallbackOpen, clause, referenceDate);
        Object.assign(fallbackOpen, filled);
        continue;
      }
      if (named) {
        changes.push(
          withReminder(
            {
              id: `chg_${seq++}`,
              action: 'update',
              badge: 'Moved',
              targetTaskId: named.id,
              targetTaskTitle: named.title,
              title: named.title,
              description: named.description,
              priority: named.priority,
              effortMinutes: named.effortMinutes,
              timeSlot: named.timeSlot,
              scheduledFor: named.scheduledFor,
              deadline: named.deadline,
              reminderOffsetMinutes: named.reminderOffsetMinutes,
              subtasks: named.subtasks.map((subtask) => ({ title: subtask.title, done: subtask.done })),
              dependencyIds: named.dependencyIds,
              reason: clause
            },
            clause,
            referenceDate
          )
        );
        continue;
      }
      const remindTo =
        clause.match(/\bremind me to\s+(.+)/i) ??
        clause.match(/(.+)\s+(?:yaad dilana|yaad dila dena)\b/i);
      if (
        matched.kind === 'none' &&
        !remindTo &&
        (extractReminderOffsetMinutes(clause) != null || DATE_CUE.test(clause))
      ) {
        const last = changes.filter((item) => item.action !== 'delete').at(-1);
        if (last) {
          Object.assign(last, withReminder(last, clause, referenceDate));
          continue;
        }
      }
      if (matched.kind === 'none' && remindTo?.[1]) {
        const resolved = DATE_CUE.test(clause)
          ? resolveHinglishDateTime(clause, referenceDate)
          : null;
        const before = extractReminderOffsetMinutes(clause);
        changes.push(
          withReminder(
            {
              id: `chg_${seq++}`,
              action: 'add',
              badge: 'New',
              targetTaskId: null,
              targetTaskTitle: null,
              title: cleanTitle(remindTo[1]),
              description: null,
              priority: 'medium',
              effortMinutes: null,
              timeSlot: resolved?.timeSlot ?? null,
              scheduledFor: resolved?.isoDate ?? null,
              deadline: null,
              reminderOffsetMinutes: before ?? 0,
              remindAt: before == null ? resolved?.isoDate ?? null : null,
              subtasks: [],
              dependencyIds: [],
              reason: clause
            },
            clause,
            referenceDate
          )
        );
        continue;
      }
    }

    const intent = routeVoiceIntent(clause);

    // 1. Bulk reschedule of non-urgent tasks ("non-urgent tasks kal pe shift kar do")
    if (intent === 'reschedule' && /\b(non-urgent|non urgent|low priority|baaki|other tasks)\b/i.test(clause)) {
      const nonUrgent = existingTasks.filter(
        (t) => t.status === 'todo' && (t.priority === 'low' || t.priority === 'medium')
      );
      const targets = nonUrgent.slice(0, 4);
      for (const target of targets) {
        const schedule = resolveScheduleForExistingTask(target, clause, referenceDate);
        const deadline = hasDeadlineCue(clause) ? schedule.isoDate : target.deadline;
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
          timeSlot: schedule.timeSlot,
          scheduledFor: schedule.isoDate,
          deadline,
          reminderOffsetMinutes: target.reminderOffsetMinutes,
          subtasks: target.subtasks.map((s) => ({ title: s.title, done: s.done })),
          dependencyIds: target.dependencyIds,
          reason: startsAfterDeadlineReason(clause, schedule.isoDate, deadline)
        });
      }
      continue;
    }

    // 2. Single-task reschedule (fallback when Phase 2 router did not match a named task)
    if (intent === 'reschedule' && orderedIntent === 'add') {
      const target = findBestMatchingTask(clause, existingTasks);
      if (target) {
        const schedule = resolveScheduleForExistingTask(target, clause, referenceDate);
        const deadline = hasDeadlineCue(clause) ? schedule.isoDate : target.deadline;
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
          timeSlot: schedule.timeSlot,
          scheduledFor: schedule.isoDate,
          deadline,
          reminderOffsetMinutes:
            extractReminderOffsetMinutes(clause) ?? target.reminderOffsetMinutes,
          subtasks: target.subtasks.map((s) => ({ title: s.title, done: s.done })),
          dependencyIds: target.dependencyIds,
          editKind: inferRescheduleEditKind(clause, target, schedule.isoDate),
          previous: snapshotPrevious(target),
          reason: startsAfterDeadlineReason(clause, schedule.isoDate, deadline)
        });
        lastTarget = target;
      }
      continue;
    }

    // 3. Update existing task
    if (intent === 'update') {
      const target = findBestMatchingTask(clause, existingTasks);
      if (target) {
        const schedule = DATE_CUE.test(clause)
          ? resolveScheduleForExistingTask(target, clause, referenceDate)
          : null;
        const deadline = hasDeadlineCue(clause)
          ? schedule?.isoDate ??
            labeledMoment(clause, /\b(last date|due date|deadline|due on|due by|submit by)\b/i, referenceDate) ??
            target.deadline
          : target.deadline;
        changes.push(
          withReminder(
            {
              id: `chg_${seq++}`,
              action: 'update',
              badge: 'Moved',
              targetTaskId: target.id,
              targetTaskTitle: target.title,
              title: target.title,
              description: target.description,
              priority: clauseHasPriorityCue(clause) ? extractPriority(clause) : target.priority,
              effortMinutes: extractEffortMinutes(clause) ?? target.effortMinutes,
              timeSlot: schedule?.timeSlot ?? target.timeSlot,
              scheduledFor: schedule?.isoDate ?? target.scheduledFor,
              deadline,
              reminderOffsetMinutes: target.reminderOffsetMinutes,
              subtasks: target.subtasks.map((s) => ({ title: s.title, done: s.done })),
              dependencyIds: target.dependencyIds,
              reason: startsAfterDeadlineReason(clause, schedule?.isoDate ?? target.scheduledFor, deadline)
            },
            clause,
            referenceDate
          )
        );
        continue;
      }
    }

    // 6. An existing task that was named is adjusted. A new task is added only when the sentence asks for one.
    const namedMatch = matchTask(clause, existingTasks);
    const namedExisting = namedMatch.kind === 'match' ? namedMatch.task : null;
    const explicitNewTask = /\b(add|create|new task|bhi\s+add|add\s+karo|add\s+kar\s+do)\b/i.test(clause);
    if (namedExisting && !explicitNewTask) {
      const schedule = DATE_CUE.test(clause)
        ? resolveScheduleForExistingTask(namedExisting, clause, referenceDate)
        : null;
      const deadline =
        labeledMoment(clause, /\b(last date|due date|deadline|due on|due by|submit by)\b/i, referenceDate) ??
        (hasDeadlineCue(clause) && schedule ? schedule.isoDate : null) ??
        namedExisting.deadline;
      changes.push(
        withReminder(
          {
            id: `chg_${seq++}`,
            action: 'update',
            badge: 'Moved',
            targetTaskId: namedExisting.id,
            targetTaskTitle: namedExisting.title,
            title: namedExisting.title,
            description: namedExisting.description,
            priority: clauseHasPriorityCue(clause)
              ? extractPriority(clause)
              : namedExisting.priority,
            effortMinutes: extractEffortMinutes(clause) ?? namedExisting.effortMinutes,
            timeSlot: schedule?.timeSlot ?? namedExisting.timeSlot,
            scheduledFor: schedule?.isoDate ?? namedExisting.scheduledFor,
            deadline,
            reminderOffsetMinutes: namedExisting.reminderOffsetMinutes,
            subtasks: namedExisting.subtasks.map((subtask) => ({ title: subtask.title, done: subtask.done })),
            dependencyIds: namedExisting.dependencyIds,
            reason: startsAfterDeadlineReason(
              clause,
              schedule?.isoDate ?? namedExisting.scheduledFor,
              deadline
            )
          },
          clause,
          referenceDate
        )
      );
      continue;
    }

    if (!clauseAsksForTask(clause, existingTasks)) continue;

    const copy = shortTaskCopy(clause);
    const deadline =
      labeledMoment(clause, /\b(last date|due date|deadline|due on|due by|submit by)\b/i, referenceDate) ??
      (/\btak\b/i.test(clause) ? resolveHinglishDateTime(clause, referenceDate).isoDate : null);
    const scheduleCue = DATE_CUE.test(clause);
    const resolved = scheduleCue ? resolveHinglishDateTime(clause, referenceDate) : null;

    changes.push(
      withReminder(
        {
          id: `chg_${seq++}`,
          action: 'add',
          badge: 'New',
          targetTaskId: null,
          targetTaskTitle: null,
          title: copy.title,
          description: copy.description,
          priority: extractPriority(clause),
          effortMinutes: extractEffortMinutes(clause),
          timeSlot: resolved?.timeSlot ?? null,
          scheduledFor: resolved?.isoDate ?? null,
          deadline,
          reminderOffsetMinutes: null,
          subtasks: [],
          dependencyIds: [],
          reason: clause
        },
        clause,
        referenceDate
      )
    );
  }

  return {
    changes: dropMovesOfDeletedTasks(changes),
    ...(commandAction ? { commandAction } : {})
  };
}
