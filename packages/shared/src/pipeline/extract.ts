import { DATE_CUE, resolveHinglishDateTime } from '../index.js';
import { stripFillerFromTitle } from './lexicon.js';
import {
  clauseHasClockOrAnchor,
  extractEffortMinutes,
  extractReminderOffsetMinutes,
  levenshtein,
  matchTask,
  normalizeTokens,
  resolveScheduleForExistingTask,
  type MatchTaskResult
} from '../rulesEngine.js';
import type { TaskDto, TaskPriority } from '../types.js';

const WEEKDAY =
  'sunday|monday|tuesday|wednesday|thursday|friday|saturday|somvar|somvaar|somwar|mangalvar|mangalwar|budhvar|budhwar|guruvar|guruwar|brihaspativar|shukravar|shukrawar|shanivar|shaniwar|ravivar|raviwar|itvaar|itwar';

const DAY_WORD =
  'aaj|today|kal|tomorrow|parso|parson|tonight|next week|agle hafte|next day|agle din';

export function clauseHasDay(clause: string): boolean {
  return new RegExp(`\\b(${DAY_WORD}|${WEEKDAY})\\b`, 'i').test(clause);
}

export function dayWord(clause: string): string | null {
  const match = clause.match(new RegExp(`\\b(${DAY_WORD}|${WEEKDAY})\\b`, 'i'));
  return match?.[1] ?? null;
}

export function hasDateCue(clause: string): boolean {
  return DATE_CUE.test(clause) || clauseHasDay(clause) || clauseHasClockOrAnchor(clause);
}

/** Deadline phrasing ("by Thursday") rather than a start time. */
export function isDeadlineOnly(clause: string): boolean {
  if (/\b\d{1,3}\s*(?:minutes?|mins?|min|hours?|hrs?|ghanta|ghante)\s*(?:pehle|pahle|before)\b/i.test(clause)) {
    return false;
  }
  return /\b(by|tak|deadline|due)\b/i.test(clause);
}

export function shiftDeltaMinutes(clause: string): number | null {
  const hourPush = clause.match(
    /\b(?:push|delay|postpone)\b.{0,40}?\bby\s+(?:an?\s+)?(\d+(?:\.\d+)?|half|aadha|ek|one|do|two)\s*(?:hours?|hrs?|ghante|ghanta)\b/i
  );
  if (hourPush?.[1]) {
    const val = numberWord(hourPush[1]);
    if (val != null) return Math.round(val * 60);
  }
  const hinglishHour = clause.match(/\b(\d+|ek|one|do|two|half|aadha)\s*(?:ghante|ghanta|hours?|hrs?)\s+(?:aage|baad)\b/i);
  if (hinglishHour?.[1]) {
    const val = numberWord(hinglishHour[1]);
    if (val != null) return Math.round(val * 60);
  }
  const minPush = clause.match(/\b(?:push|delay|postpone)\b.{0,40}?\bby\s+(\d+)\s*(?:minutes?|mins?|min)\b/i);
  if (minPush?.[1]) return parseInt(minPush[1], 10);
  const hinglishMin = clause.match(/\b(\d+)\s*(?:minute|min|minutes)\s+(?:aage|baad)\b/i);
  if (hinglishMin?.[1]) return parseInt(hinglishMin[1], 10);
  if (/\b(?:push|delay)\b.{0,40}?\bby\s+(?:one|an)\s+hour\b/i.test(clause)) return 60;
  if (/\b(?:one|an)\s+hour\b/i.test(clause) && /\b(push|aage|delay|postpone)\b/i.test(clause)) return 60;
  if (/\bhalf\s+an?\s+hour\b/i.test(clause) && /\b(aage|baad|push|delay)\b/i.test(clause)) return 30;
  return null;
}

function numberWord(token: string): number | null {
  const map: Record<string, number> = {
    half: 0.5,
    aadha: 0.5,
    ek: 1,
    one: 1,
    an: 1,
    a: 1,
    do: 2,
    two: 2
  };
  const lower = token.toLowerCase();
  if (lower in map) return map[lower] ?? null;
  const n = Number(lower);
  return Number.isFinite(n) ? n : null;
}

function tokenClose(a: string, b: string): boolean {
  if (a === b) return true;
  if (a.length >= 4 && b.startsWith(a)) return true;
  if (b.length >= 4 && a.startsWith(b)) return true;
  if (a.length >= 5 && b.length >= 5 && levenshtein(a, b) <= 1) return true;
  return false;
}

/** matchTask, plus "X wala kaam" / "X ka" when the shared scorer is too strict. */
export function matchMention(clause: string, tasks: TaskDto[]): MatchTaskResult {
  const stripped = clause
    .replace(/\b(uski|iski)\s+jagah\b/gi, ' ')
    .replace(/\binstead(?:\s+of)?\b/gi, ' ');
  const direct = matchTask(stripped, tasks);
  if (direct.kind !== 'none') return direct;

  const hint =
    stripped.match(/\b([a-z0-9]{2,})\s+(?:wala|wali)\b/i) ??
    stripped.match(/\b([a-z0-9]{3,})\s+(?:ka|ki|ke)\b/i);
  if (!hint?.[1]) return direct;
  const token = hint[1].toLowerCase();
  const hits = tasks.filter((task) => {
    if (task.status === 'cancelled') return false;
    return normalizeTokens(task.title).some((part) => tokenClose(token, part));
  });
  if (hits.length === 1) return { kind: 'match', task: hits[0]! };
  if (hits.length >= 2) return { kind: 'ambiguous', candidates: hits.slice(0, 3) };
  return { kind: 'none' };
}

export function readPriority(clause: string): TaskPriority {
  if (
    /\b(kam important|kam zaroori|less important|low priority|priority low|priority kam|not important|not so important)\b/i.test(
      clause
    )
  ) {
    return 'low';
  }
  if (/\b(urgent|asap|abhi|immediately|bahut urgent)\b/i.test(clause) && !/\bnon-urgent\b/i.test(clause)) {
    return 'urgent';
  }
  if (
    /\b(zyada important|zyada zaroori|bahut important|high priority|priority high|more important|most important)\b/i.test(
      clause
    ) ||
    (/\bhigh\b/i.test(clause) && /\b(priority|important)\b/i.test(clause))
  ) {
    return 'high';
  }
  if (/\b(low)\b/i.test(clause) && /\bpriority\b/i.test(clause)) return 'low';
  if (/\bimportant\b/i.test(clause) && !/\b(kam|less|nahi|not)\b/i.test(clause)) return 'high';
  return 'medium';
}

const ACRONYMS = new Set(['os', 'dbms', 'dsa', 'ml', 'ai', 'sql', 'api', 'pdf', 'nlp']);

export function presentTitle(raw: string): string {
  const words = raw
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => {
      const lower = word.toLowerCase();
      return ACRONYMS.has(lower) ? lower.toUpperCase() : lower;
    });
  if (words.length === 0) return '';
  const first = words[0] ?? '';
  if (!ACRONYMS.has(first.toLowerCase())) {
    words[0] = first.charAt(0).toUpperCase() + first.slice(1);
  }
  return words.join(' ');
}

const CONTENT_STOP = new Set([
  'a', 'an', 'the', 'to', 'for', 'of', 'on', 'at', 'by', 'in', 'and', 'or', 'me', 'my', 'i',
  'ko', 'ka', 'ki', 'ke', 'se', 'pe', 'par', 'tak', 'ne', 'hai', 'hain', 'ho', 'gaya', 'gya',
  'kar', 'karo', 'do', 'bhi', 'hi', 'yeh', 'ye', 'woh', 'aur', 'also', 'then', 'phir', 'it',
  'usko', 'uski', 'uska', 'isko', 'iski', 'that', 'this', 'just', 'please', 'from'
]);

function blankSpans(clause: string): string {
  let text = clause;
  const patterns = [
    /\b(?:remind(?:\s+me)?(?:\s+to|\s+about|\s+for)?|set\s+a\s+reminder(?:\s+for)?|yaad\s+dilana|yaad\s+dila(?:na|o|do|dena)?|alarm|notify)\b/gi,
    /\b(?:uski|iski)\s+jagah\b/gi,
    /\binstead(?:\s+of(?:\s+that)?)?\b/gi,
    /\b(?:for\s+)?half\s+an?\s+hours?\b/gi,
    /\b(?:for\s+)?(?:an?\s+)?(?:\d+|ek|one|do|two|aadha)\s*(?:hours?|hrs?|ghanta|ghante|minutes?|mins?|min)\b(?:\s*(?:pehle|pahle|before|aage|baad|ka|ki|ke))?/gi,
    /\b(?:on|by|at|for|before)\s+(?:the\s+)?(?:next\s+)?(?:\d{1,2}(?::\d{2})?\s*(?:am|pm|baje)?)/gi,
    /\b\d{1,2}(?::\d{2})?\s*(?:am|pm|baje)\b/gi,
    /\b\d{1,2}:\d{2}\b/gi,
    new RegExp(`\\b(?:on|by|at|for)?\\s*(?:next\\s+)?(?:${DAY_WORD}|${WEEKDAY})\\b`, 'gi'),
    /\b(?:subah|savere|morning|dopahar|afternoon|shaam|sham|evening|raat|tonight|night)\b/gi,
    /\b(?:next week|agle hafte|next day|agle din|next slot|next free slot|free slot|khali time)\b/gi,
    /\b(?:high|low|medium|normal|urgent)\s+priority\b/gi,
    /\bpriority\s+(?:high|low|medium|kam|badha do|kam kar do)\b/gi,
    /\b(?:zyada|bahut|kam)\s+important\b/gi
  ];
  for (const pattern of patterns) text = text.replace(pattern, ' ');
  return text;
}

/** Title for an add: clause minus time, filler, intent wrappers, and verb tails. */
export function extractClauseTitle(clause: string): string {
  let text = blankSpans(clause);
  text = text
    .replace(/^(?:please\s+)?(?:can you\s+|could you\s+|would you\s+)?/i, ' ')
    .replace(/\b(?:add|create|schedule|new task|new)\b/gi, ' ')
    .replace(/\b(?:reschedule|delete|remove|shift|move|postpone|cancel)\b/gi, ' ')
    .replace(/\b(?:mark|set|make|change)\b/gi, ' ')
    .replace(/\b(?:karna|karni|karne|jaana|jana|leni|lena|likhni|likhna|banana|banani|padhna|padhni|dena|milna|bhejna|saaf)\s*(?:hai|hain|h)?\b/gi, ' ')
    .replace(/\b(?:jama|submit)(?:\s+karna)?(?:\s+hai)?\b/gi, ' ')
    .replace(/\b(?:kar do|karo|kar diya|kar liya|ho gaya|ho gya|bana do|banao|laga do|hata do|hatao)\b/gi, ' ')
    .replace(/\b(?:done|finished|completed|complete|khatam)\b/gi, ' ')
    .replace(/\b(?:finish|need|want|have)\b/gi, ' ')
    .replace(/\b(?:ko|ka|ki|ke|se|pe|par|tak|for|at|on|by|to|a|an|the)\b/gi, ' ');
  text = stripFillerFromTitle(text);
  text = text.replace(/[.,;:!?]+/g, ' ').replace(/\s+/g, ' ').trim();
  const content = text
    .split(/\s+/)
    .filter((word) => word.length >= 2 && !CONTENT_STOP.has(word.toLowerCase()) && !/^\d+$/.test(word));
  if (content.length < 1) return '';
  return presentTitle(content.join(' '));
}

export function effortMinutes(clause: string): number | null {
  if (shiftDeltaMinutes(clause) != null && /\b(aage|baad|push|delay|postpone)\b/i.test(clause)) return null;
  return extractEffortMinutes(clause);
}

export function reminderOffset(clause: string): number | null {
  return extractReminderOffsetMinutes(clause);
}

export function resolveWhen(clause: string, referenceDate: Date, inheritDay: string | null): string {
  const needsDay = inheritDay && !clauseHasDay(clause);
  const text = needsDay ? `${inheritDay} ${clause}` : clause;
  return resolveHinglishDateTime(text, referenceDate).isoDate;
}

export function resolveExistingWhen(
  task: Pick<TaskDto, 'scheduledFor' | 'timeSlot'>,
  clause: string,
  referenceDate: Date
): { isoDate: string; timeSlot: string } {
  return resolveScheduleForExistingTask(task, clause, referenceDate);
}

export function slotLabel(iso: string): string {
  const istMin = ((Date.parse(iso) / 60_000 + 330) % 1440 + 1440) % 1440;
  const hour = Math.floor(istMin / 60);
  if (hour < 12) return 'Morning';
  if (hour < 17) return 'Afternoon';
  if (hour < 20) return 'Evening';
  return 'Night';
}

export function addMinutes(iso: string, minutes: number): string {
  return new Date(Date.parse(iso) + minutes * 60_000).toISOString();
}

export function shiftCalendar(iso: string, days: number): string {
  const next = new Date(iso);
  next.setDate(next.getDate() + days);
  return next.toISOString();
}
