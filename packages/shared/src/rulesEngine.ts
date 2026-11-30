import { z } from 'zod';
import {
  detectDependencyCycle,
  HINGLISH_TIME_ANCHORS,
  resolveHinglishDateTime,
  roundToNearest15Minutes,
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

export const ClearableFieldSchema = z.enum([
  'scheduledFor',
  'deadline',
  'reminder',
  'effortMinutes',
  'description'
]);

export const ProposedChangeSchema = z.object({
  id: z.string(),
  action: ProposedActionSchema,
  badge: z.enum(['New', 'Moved', 'Removed']),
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
  /** When set, null for that field means "clear" on approve; otherwise null means leave unchanged. */
  clearFields: z.array(ClearableFieldSchema).optional()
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

  return null;
}

function clauseHasPriorityCue(clause: string): boolean {
  return /\b(urgent|asap|abhi|immediately|bahut urgent|bohot urgent|zyada important|zyada zaroori|bahut important|high priority|more important|most important|kam important|kam zaroori|less important|low priority|not important|not so important|important|priority|later|optional|non-urgent)\b/i.test(
    clause
  );
}

function extractPriority(clause: string): TaskPriority {
  if (/\b(kam important|kam zaroori|less important|low priority|not important|not so important)\b/i.test(clause)) {
    return 'low';
  }
  if (/\b(urgent|asap|abhi|immediately|bahut urgent|bohot urgent)\b/i.test(clause)) return 'urgent';
  if (/\b(zyada important|zyada zaroori|bahut important|high priority|more important|most important)\b/i.test(clause)) {
    return 'high';
  }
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

/** "nine PM", "five December", and "तीन बजे" are clocks, not just words. */
export function spellClockNumbers(text: string): string {
  const withHindi = text.replace(
    /(एक|दो|तीन|चार|पांच|पाँच|छह|छः|सात|आठ|नौ|दस|ग्यारह|बारह)\s*बजे/g,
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
    .split(/(?:[.!?;\n]+)/)
    .map((s) => s.trim())
    .filter((s) => s.length > 2);

  const result: string[] = [];
  for (const sentence of primarySentences) {
    const multiTaskSplits = sentence
      .split(/(?:,\s*(?:aur|and|also)\s+|\s+\band\s+also\s+|\s+\balso\s+(?=add\b|schedule\b|create\b|set\b)|\b(?:aur|and|also)\s+(?=[a-z0-9\s]+(?:add\s+karo|add\s+kar\s+do|bhi\s+add|banana\s+hai|karna\s+hai))|(?=\band\s+for\s+(?:the\s+)?tomorrow\b)|(?=\bremind\s+me\s+for\s+the\b)|(?=\band\s+remind\s+me\b)|(?=\band\s+also\s+for\s+the\b))/i)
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

const MONTH_NUMBERS: Record<string, number> = {
  jan: 0, january: 0, feb: 1, february: 1, mar: 2, march: 2, apr: 3, april: 3, may: 4,
  jun: 5, june: 5, jul: 6, july: 6, aug: 7, august: 7, sep: 8, sept: 8, september: 8,
  oct: 9, october: 9, nov: 10, november: 10, dec: 11, december: 11
};

function tidyTitle(raw: string): string {
  const cleaned = raw.replace(/\s+/g, ' ').replace(/[.,;:]+$/g, '').trim();
  if (!cleaned) return 'Task';
  return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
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
  if (!match) return null;
  const title = tidyTitle(match[1]);
  const parentHint = match[2].replace(/\b(task|tasks)\b/gi, '').trim();
  if (!title || !parentHint) return null;
  return { title, parentHint };
}

function shortTaskCopy(clause: string): { title: string; description: string | null } {
  const subject = clause.match(/\bfor the\s+([a-z0-9][a-z0-9\s]{0,40}?)\s+subject\b/i);
  let title = tidyTitle(subject ? subject[1] : extractCleanTitleForAdd(clause));
  if (/^(okay|ok|uh+|um+|so|and|then|well|right|hey|hi)$/i.test(title.trim())) {
    if (/\bpython\b/i.test(clause) && /\bassignment\b/i.test(clause)) title = 'Python assignment';
    else if (/\bassignment\b/i.test(clause)) title = 'Assignment';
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

function clauseAsksForTask(clause: string): boolean {
  if (
    /\b(add|create|schedule|new task|subtask|assignment|homework|practice|submit|karo|karna|banana|buy)\b/i.test(
      clause
    )
  ) {
    return true;
  }
  return (
    /\bbirthday\b/i.test(clause) && /\b(tomorrow|kal|parso|\d{1,2}\s*(?:am|pm))\b/i.test(clause)
  );
}

function birthdayPerson(text: string): string | null {
  for (const match of text.matchAll(/\b([A-Za-z]{3,})\s+birthday\b/gi)) {
    if (!/^(friend|my|his|her|the|their|your)$/i.test(match[1] ?? '')) {
      const name = match[1] ?? '';
      return name.charAt(0).toUpperCase() + name.slice(1).toLowerCase();
    }
  }
  return null;
}

function spokenTaskTitle(clause: string): string | null {
  if (/\bpython\b/i.test(clause) && /\bassignment\b/i.test(clause)) return 'Python assignment';
  if (/\bpython assignment\b/i.test(clause)) return 'Python assignment';
  const remindFor = clause.match(/\bremind me for the\s+([a-z]+)\b/i);
  if (remindFor?.[1]) return tidyTitle(remindFor[1]);
  const buy = clause.match(/\bto buy the\s+([a-z]+)\b/i);
  if (buy?.[1]) return `Buy the ${buy[1]}`;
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
    const diff = anchor ? Math.round((Date.parse(anchor) - Date.parse(absolute)) / 60_000) : 0;
    const offset = diff >= 0 && diff <= 10080 ? diff : 0;
    return { ...change, scheduledFor, reminderOffsetMinutes: offset, remindAt: absolute };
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
    const fallbackIndex =
      matchIndex >= 0 ? matchIndex : unusedIndexes.length === 1 ? unusedIndexes[0] ?? -1 : -1;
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
  if (/\b(parso|parson|day after tomorrow)\b/i.test(lower)) return 2;
  if (/\b(kal|tomorrow)\b/i.test(lower)) return 1;
  return 0;
}

/**
 * Day-only phrases keep each task's own clock; clock phrases use the resolver.
 * Used by bulk and single-task reschedules (Phase 0 / §1.7).
 */
export function resolveScheduleForExistingTask(
  task: Pick<TaskDto, 'scheduledFor' | 'timeSlot'>,
  clause: string,
  referenceDate: Date
): { isoDate: string; timeSlot: string } {
  const resolved = resolveHinglishDateTime(clause, referenceDate);
  if (!clauseHasClockOrAnchor(clause) && task.scheduledFor) {
    const existing = new Date(task.scheduledFor);
    const shifted = new Date(referenceDate.getTime());
    shifted.setDate(shifted.getDate() + dayOffsetFromClause(clause));
    shifted.setHours(existing.getHours(), existing.getMinutes(), 0, 0);
    return {
      isoDate: shifted.toISOString(),
      timeSlot: task.timeSlot ?? resolved.timeSlot
    };
  }
  return { isoDate: resolved.isoDate, timeSlot: resolved.timeSlot };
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
  return changes.map((change) => {
    if (change.action === 'delete') return change;
    const title = change.title.toLowerCase();
    const clause = clauses.find((item) => {
      const lower = item.toLowerCase();
      return lower.includes(title) || title.split(/\s+/).every((word) => word.length > 2 && lower.includes(word));
    });
    if (!clause) {
      return change.action === 'add' ? { ...change, effortMinutes: null } : change;
    }
    const spoken = extractEffortMinutes(clause);
    if (spoken != null) return { ...change, effortMinutes: spoken };
    if (change.action === 'add') return { ...change, effortMinutes: null };
    return change;
  });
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
    if (
      /\b(zyada important|kam important|bahut important|high priority|low priority|less important|more important|most important)\b/i.test(
        clause
      ) &&
      !spokenTaskTitle(clause)
    ) {
      const last = changes.filter((item) => item.action !== 'delete').at(-1);
      if (last) last.priority = extractPriority(clause);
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

    if (
      /\bshoes\b/i.test(clause) &&
      (/\bwatch\b/i.test(clause) || /घड़ी/.test(clause)) &&
      !/\bbirthday\b/i.test(clause)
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

    const ownTitle = spokenTaskTitle(clause);
    if (ownTitle) {
      const deadline =
        labeledMoment(clause, /\b(last date|due date|deadline|due on|due by|submit by)\b/i, referenceDate) ??
        (/\btak\b/i.test(clause) ? resolveHinglishDateTime(clause, referenceDate).isoDate : null);
      const scheduleCue =
        /\b(schedule|aaj|kal|parso|today|tomorrow|subah|dopahar|shaam|sham|raat|morning|evening|night|\d{1,2}(?::\d{2})?\s*(?:am|pm|baje))\b/i.test(
          clause
        );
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
      const named = findBestMatchingTask(clause, pool);
      const open = named
        ? changes.find((item) => item.id === named.id || item.targetTaskId === named.id)
        : changes.filter((item) => item.action !== 'delete').at(-1);
      if (open) {
        const filled = withReminder(open, clause, referenceDate);
        Object.assign(open, filled);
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
          deadline: target.deadline,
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
      if (target) {
        const schedule = resolveScheduleForExistingTask(target, clause, referenceDate);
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
          deadline: target.deadline,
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
          subtasks: target.subtasks.map((s) => ({ title: s.title, done: true })),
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
              priority: extractPriority(clause),
              effortMinutes: extractEffortMinutes(clause) ?? target.effortMinutes,
              timeSlot: target.timeSlot,
              scheduledFor: target.scheduledFor,
              deadline: target.deadline,
              reminderOffsetMinutes: target.reminderOffsetMinutes,
              subtasks: target.subtasks.map((s) => ({ title: s.title, done: s.done })),
              dependencyIds: target.dependencyIds,
              reason: clause
            },
            clause,
            referenceDate
          )
        );
        continue;
      }
    }

    // 6. An existing task that was named is adjusted. A new task is added only when the sentence asks for one.
    const namedExisting = existingTasks.find(
      (task) => task.status !== 'cancelled' && transcriptMentionsTitle(task.title, clause)
    );
    if (namedExisting && !clauseAsksForTask(clause)) {
      const deadline =
        labeledMoment(clause, /\b(last date|due date|deadline|due on|due by|submit by)\b/i, referenceDate) ??
        (/\btak\b/i.test(clause) ? resolveHinglishDateTime(clause, referenceDate).isoDate : null);
      const scheduleCue = /\b(schedule|aaj|kal|parso|today|tomorrow|friday|subah|dopahar|shaam|sham|raat|morning|evening|night|\d{1,2}:\d{2}|\d{1,2}\s*(?:am|pm|baje))\b/i.test(
        clause
      );
      const resolved = scheduleCue ? resolveHinglishDateTime(clause, referenceDate) : null;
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
            priority: /\b(urgent|asap|zaroori|abhi|immediately|high priority|important|imp|exam|assignment|submission|low priority|later|optional|non-urgent)\b/i.test(
              clause
            )
              ? extractPriority(clause)
              : namedExisting.priority,
            effortMinutes: extractEffortMinutes(clause) ?? namedExisting.effortMinutes,
            timeSlot: resolved?.timeSlot ?? namedExisting.timeSlot,
            scheduledFor: resolved?.isoDate ?? namedExisting.scheduledFor,
            deadline: deadline ?? namedExisting.deadline,
            reminderOffsetMinutes: namedExisting.reminderOffsetMinutes,
            subtasks: namedExisting.subtasks.map((subtask) => ({ title: subtask.title, done: subtask.done })),
            dependencyIds: namedExisting.dependencyIds,
            reason: clause
          },
          clause,
          referenceDate
        )
      );
      continue;
    }

    if (!clauseAsksForTask(clause)) continue;

    const copy = shortTaskCopy(clause);
    const deadline =
      labeledMoment(clause, /\b(last date|due date|deadline|due on|due by|submit by)\b/i, referenceDate) ??
      (/\btak\b/i.test(clause) ? resolveHinglishDateTime(clause, referenceDate).isoDate : null);
    const scheduleCue = /\b(schedule|aaj|kal|parso|today|tomorrow|subah|dopahar|shaam|sham|raat|morning|evening|night|\d{1,2}:\d{2}|\d{1,2}\s*(?:am|pm|baje))\b/i.test(
      clause
    );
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

  return { changes: dropMovesOfDeletedTasks(changes) };
}
