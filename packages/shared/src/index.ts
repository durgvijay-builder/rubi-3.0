import { z } from 'zod';

/**
 * Exact missing API key rule message (Hard Rule 3)
 */
export const MISSING_KEY_MESSAGE = 'The key is not set. First of all set the key.';

/**
 *Ported Pure Logic 1: Hinglish Time Anchors (from rubi-2.0)
 * Maps natural Hindi/Hinglish time-of-day anchors and relative day words to structured offsets & hours.
 */
export interface TimeAnchorMatch {
  anchor: string;
  defaultHour: number;
  defaultMinute: number;
  timeSlotLabel: 'Morning' | 'Afternoon' | 'Evening' | 'Night';
}

export const HINGLISH_TIME_ANCHORS: Record<string, TimeAnchorMatch> = {
  subah: { anchor: 'subah', defaultHour: 9, defaultMinute: 0, timeSlotLabel: 'Morning' },
  savere: { anchor: 'savere', defaultHour: 8, defaultMinute: 0, timeSlotLabel: 'Morning' },
  morning: { anchor: 'morning', defaultHour: 9, defaultMinute: 0, timeSlotLabel: 'Morning' },
  dopahar: { anchor: 'dopahar', defaultHour: 14, defaultMinute: 0, timeSlotLabel: 'Afternoon' },
  afternoon: { anchor: 'afternoon', defaultHour: 14, defaultMinute: 0, timeSlotLabel: 'Afternoon' },
  shaam: { anchor: 'shaam', defaultHour: 17, defaultMinute: 0, timeSlotLabel: 'Evening' },
  sham: { anchor: 'sham', defaultHour: 17, defaultMinute: 0, timeSlotLabel: 'Evening' },
  evening: { anchor: 'evening', defaultHour: 18, defaultMinute: 0, timeSlotLabel: 'Evening' },
  raat: { anchor: 'raat', defaultHour: 21, defaultMinute: 0, timeSlotLabel: 'Night' },
  tonight: { anchor: 'tonight', defaultHour: 21, defaultMinute: 0, timeSlotLabel: 'Night' },
  night: { anchor: 'night', defaultHour: 21, defaultMinute: 0, timeSlotLabel: 'Night' }
};

/**
 * Ported Pure Logic 2: Date Resolver with 15-minute rounding & Asia/Kolkata orientation (from rubi-2.0)
 */
export function roundToNearest15Minutes(date: Date): Date {
  const result = new Date(date.getTime());
  const minutes = result.getMinutes();
  const remainder = minutes % 15;
  const rounded = remainder >= 8 ? minutes + (15 - remainder) : minutes - remainder;
  result.setMinutes(rounded, 0, 0);
  return result;
}

export interface ResolvedDateTime {
  isoDate: string;
  timeSlot: string;
  matchedAnchor?: string;
}

const WEEKDAY_NAMES: Array<{ dow: number; pattern: RegExp }> = [
  { dow: 0, pattern: /\b(sunday|sun|ravivar|raviwar|itvaar|itwar|रविवार)\b/i },
  { dow: 1, pattern: /\b(monday|mon|somvar|somvaar|somwar|सोमवार)\b/i },
  { dow: 2, pattern: /\b(tuesday|tue|tues|mangalvar|mangalwar|मंगलवार)\b/i },
  { dow: 3, pattern: /\b(wednesday|wed|budhvar|budhwar|बुधवार)\b/i },
  { dow: 4, pattern: /\b(thursday|thu|thurs|guruvar|guruwar|brihaspativar|गुरुवार)\b/i },
  { dow: 5, pattern: /\b(friday|fri|shukravar|shukrawar|शुक्रवार)\b/i },
  { dow: 6, pattern: /\b(saturday|sat|shanivar|shaniwar|शनिवार)\b/i }
];

const WEEKDAY_ALT =
  'sunday|sun|monday|mon|tuesday|tue|tues|wednesday|wed|thursday|thu|thurs|friday|fri|saturday|sat|somvar|somvaar|somwar|mangalvar|mangalwar|budhvar|budhwar|guruvar|guruwar|brihaspativar|shukravar|shukrawar|shanivar|shaniwar|ravivar|raviwar|itvaar|itwar|सोमवार|मंगलवार|बुधवार|गुरुवार|शुक्रवार|शनिवार|रविवार';

/** Shared schedule cue: days, anchors, clocks, weekdays, next week. */
export const DATE_CUE = new RegExp(
  String.raw`\b(aaj|today|kal|tomorrow|parso|parson|day after tomorrow|next week|agle hafte|subah|savere|morning|dopahar|afternoon|shaam|sham|evening|raat|tonight|night|(?:next|agle)\s+(?:${WEEKDAY_ALT})|${WEEKDAY_ALT}|\d{1,2}(?::\d{2})?\s*(?:am|pm|baje))\b`,
  'i'
);

function findWeekday(text: string): { dow: number; forceFuture: boolean } | null {
  const nextWeekday = text.match(
    new RegExp(String.raw`\b(?:next|agle)\s+(${WEEKDAY_ALT})\b`, 'i')
  );
  if (nextWeekday) {
    for (const entry of WEEKDAY_NAMES) {
      if (entry.pattern.test(nextWeekday[1] ?? '')) {
        return { dow: entry.dow, forceFuture: true };
      }
    }
  }
  for (const entry of WEEKDAY_NAMES) {
    if (entry.pattern.test(text)) return { dow: entry.dow, forceFuture: false };
  }
  return null;
}

function sameLocalDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

function slotFromHour(hour: number): string {
  if (hour < 12) return 'Morning';
  if (hour < 17) return 'Afternoon';
  if (hour < 20) return 'Evening';
  return 'Night';
}

export function resolveHinglishDateTime(
  text: string,
  referenceDate: Date = new Date()
): ResolvedDateTime {
  const lower = text.toLowerCase();
  const target = new Date(referenceDate.getTime());
  const weekday = findWeekday(lower);
  const nextWeek = /\b(next week|agle hafte)\b/i.test(lower);
  // "tomorrow Friday" / "kal shukravar" — relative day wins; bare weekday alone still lands on that DOW.
  const relativeDay = /\b(parso|parson|day after tomorrow|kal|tomorrow|aaj|today)\b/i.test(lower);

  if (weekday && (!relativeDay || weekday.forceFuture)) {
    const refDow = referenceDate.getDay();
    let delta = (weekday.dow - refDow + 7) % 7;
    if (weekday.forceFuture && delta === 0) delta = 7;
    target.setDate(referenceDate.getDate() + delta);
  } else if (nextWeek) {
    target.setDate(target.getDate() + 7);
  } else if (/\b(parso|parson|day after tomorrow)\b/i.test(lower)) {
    target.setDate(target.getDate() + 2);
  } else if (/\b(kal|tomorrow)\b/i.test(lower)) {
    target.setDate(target.getDate() + 1);
  }

  let matchedAnchor: TimeAnchorMatch | undefined;
  for (const [key, val] of Object.entries(HINGLISH_TIME_ANCHORS)) {
    const regex = new RegExp(`\\b${key}\\b`, 'i');
    if (regex.test(lower)) {
      matchedAnchor = val;
      break;
    }
  }

  // The first number may be a date ("5 December"). Use the first real clock.
  const clockPattern = /\b(\d{1,2})(?::(\d{2}))?\s*(am|pm|baje)?\b/gi;
  let clockMatch: RegExpMatchArray | undefined;
  for (const match of lower.matchAll(clockPattern)) {
    if (match[3] || match[2]) {
      clockMatch = match;
      break;
    }
  }

  let setClock = false;
  if (clockMatch && (clockMatch[3] || clockMatch[2])) {
    let hour = parseInt(clockMatch[1], 10);
    const minute = clockMatch[2] ? parseInt(clockMatch[2], 10) : 0;
    const meridian = clockMatch[3]?.toLowerCase();

    if (meridian === 'pm' && hour < 12) {
      hour += 12;
    } else if (meridian === 'am' && hour === 12) {
      hour = 0;
    } else if (meridian === 'baje') {
      if (matchedAnchor) {
        if (
          (matchedAnchor.timeSlotLabel === 'Afternoon' ||
            matchedAnchor.timeSlotLabel === 'Evening' ||
            matchedAnchor.timeSlotLabel === 'Night') &&
          hour < 12
        ) {
          hour += 12;
        } else if (matchedAnchor.timeSlotLabel === 'Night' && hour === 12) {
          hour = 0;
        }
      } else if (hour >= 1 && hour <= 10) {
        // Bare "7 baje" usually means evening; "11 baje" stays morning.
        hour += 12;
      }
    }
    target.setHours(hour, minute, 0, 0);
    setClock = true;
  } else if (matchedAnchor) {
    target.setHours(matchedAnchor.defaultHour, matchedAnchor.defaultMinute, 0, 0);
    setClock = true;
  } else if (sameLocalDay(target, referenceDate)) {
    target.setHours(referenceDate.getHours() + 1, referenceDate.getMinutes(), 0, 0);
    setClock = true;
  } else {
    target.setHours(9, 0, 0, 0);
    setClock = true;
  }

  // Plain weekday on today: if the clock is not still in the future, jump one week.
  if (weekday && !weekday.forceFuture && !nextWeek && sameLocalDay(target, referenceDate)) {
    if (target.getTime() <= referenceDate.getTime()) {
      target.setDate(target.getDate() + 7);
    }
  }

  void setClock;
  const rounded = roundToNearest15Minutes(target);
  const clockNamedMeridian = Boolean(clockMatch && /^(am|pm)$/i.test(clockMatch[3] || ''));
  const timeSlot = clockNamedMeridian
    ? slotFromHour(rounded.getHours())
    : (matchedAnchor?.timeSlotLabel ?? slotFromHour(rounded.getHours()));

  return {
    isoDate: rounded.toISOString(),
    timeSlot,
    matchedAnchor: matchedAnchor?.anchor
  };
}

/**
 * Ported Pure Logic 3: Intent Router (from rubi-2.0, extended with reschedule/update/delete)
 */
export type VoiceIntentType =
  | 'add'
  | 'reschedule'
  | 'update'
  | 'delete'
  | 'command_done'
  | 'command_show'
  | 'remind'
  | 'shift'
  | 'priority'
  | 'command_undo'
  | 'command_next';

export function routeVoiceIntent(utterance: string): VoiceIntentType {
  const clean = utterance.trim().toLowerCase();
  if (!clean) return 'add';

  if (
    /\b(show tasks|list tasks|what'?s today|tasks dikhao|aaj ke tasks|kya kaam hai)\b/i.test(clean)
  ) {
    return 'command_show';
  }
  if (
    /\b(undo|undo that|undo last change|revert|undo karo|wapas karo|pichla hatao)\b/i.test(clean)
  ) {
    return 'command_undo';
  }
  if (
    /\b(next task|what'?s next|move to next task|^next$|agla task|ab kya hai|aage kya hai)\b/i.test(
      clean
    )
  ) {
    return 'command_next';
  }
  if (
    /\b(mark done|complete kar|ho gaya|khatam kar|finish kar|tick kar|done mark kar)\b/i.test(clean) ||
    /\bmark\b.*\b(done|complete)\b/i.test(clean) ||
    /\b(complete|completed|finished)\b/i.test(clean) ||
    /\bkar (diya|liya)\b/i.test(clean) ||
    /\bho gaya\b/i.test(clean) ||
    /\bkhatam\b/i.test(clean)
  ) {
    return 'command_done';
  }
  if (
    /\b(delete|remove|hata do|hata dena|drop kar|mat karo|nahi karna)\b/i.test(clean) &&
    !/^\s*(cancel karo|cancel|nahi)\s*$/i.test(clean)
  ) {
    return 'delete';
  }
  if (
    hasReminderEditCue(clean) &&
    !/\bremind me to\b/i.test(clean) &&
    !/\b(add|create|schedule|new task)\b/i.test(clean)
  ) {
    return 'remind';
  }
  if (
    /\b(high priority|priority high|low priority|priority low|normal priority|medium priority|priority badha do|priority kam kar do|zyada important|kam important|bahut important|less important|more important|most important|not important|important)\b/i.test(
      clean
    ) ||
    (/\b(urgent|bahut urgent|asap)\b/i.test(clean) && !/\bnon-urgent\b/i.test(clean))
  ) {
    return 'priority';
  }
  if (
    /\b(push .+ by|delay .+ by|.+ aage badha|minute baad kar|ghanta aage kar)\b/i.test(clean)
  ) {
    return 'shift';
  }
  if (/\b(next free slot|next slot|khali time)\b/i.test(clean)) {
    return 'reschedule';
  }
  if (
    /\b(cancel kar do|cancel)\b/i.test(clean) &&
    /\b(hata do|delete|remove|mat karo)\b/i.test(clean)
  ) {
    return 'delete';
  }
  if (/\b(reschedule|shift kar|postpone|move to|shift to|pe shift)\b/i.test(clean)) {
    return 'reschedule';
  }
  if (/\b(update|change|rename|edit|priority badal|badal do)\b/i.test(clean)) {
    return 'update';
  }
  return 'add';
}

/** Reminder on an existing task (not "remind me to" new-task add). */
function hasReminderEditCue(text: string): boolean {
  return (
    /\b(remind me about|set a reminder for)\b/i.test(text) ||
    /\bke liye\s+(?:\d+\s*(?:minute|min|minutes).*)?(?:pehle|pahle)\s+yaad\b/i.test(text) ||
    /\bka reminder laga do\b/i.test(text) ||
    /\byaad dilana\b/i.test(text) ||
    /याद\s*दिला/.test(text)
  );
}

/**
 * Ported Pure Logic 4: Dependency Cycle Check (DAG validation from rubi-2.0)
 * Detects if any task dependency graph contains a directed cycle.
 */
export interface DependencyEdge {
  taskId: string;
  dependsOnId: string;
}

export interface CycleCheckResult {
  hasCycle: boolean;
  cyclePath: string[];
}

export function detectDependencyCycle(edges: DependencyEdge[]): CycleCheckResult {
  const adj = new Map<string, string[]>();
  const nodes = new Set<string>();

  for (const { taskId, dependsOnId } of edges) {
    nodes.add(taskId);
    nodes.add(dependsOnId);
    const list = adj.get(taskId) ?? [];
    list.push(dependsOnId);
    adj.set(taskId, list);
  }

  const visited = new Set<string>();
  const inStack = new Set<string>();
  const parentStack: string[] = [];

  function dfs(node: string): string[] | null {
    visited.add(node);
    inStack.add(node);
    parentStack.push(node);

    const neighbors = adj.get(node) ?? [];
    for (const next of neighbors) {
      if (!visited.has(next)) {
        const cycle = dfs(next);
        if (cycle) return cycle;
      } else if (inStack.has(next)) {
        const startIdx = parentStack.indexOf(next);
        return [...parentStack.slice(startIdx), next];
      }
    }

    parentStack.pop();
    inStack.delete(node);
    return null;
  }

  for (const node of nodes) {
    if (!visited.has(node)) {
      const cycle = dfs(node);
      if (cycle) {
        return { hasCycle: true, cyclePath: cycle };
      }
    }
  }

  return { hasCycle: false, cyclePath: [] };
}

export const HealthResponseSchema = z.object({
  status: z.literal('ok'),
  service: z.literal('rubi-3.0'),
  timezone: z.string(),
  timestamp: z.string()
});

export type HealthResponse = z.infer<typeof HealthResponseSchema>;

export * from './types.js';
export * from './catalog.js';
export * from './modelLibrary.js';
export * from './rulesEngine.js';
export * from './schedule.js';
export * from './fixtures/unseen.js';
export * from './normalize.js';



