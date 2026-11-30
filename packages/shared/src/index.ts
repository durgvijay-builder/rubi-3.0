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

export function resolveHinglishDateTime(
  text: string,
  referenceDate: Date = new Date()
): ResolvedDateTime {
  const lower = text.toLowerCase();
  const target = new Date(referenceDate.getTime());

  // Day offset detection (aaj, kal, parso)
  if (/\b(parso|parson|day after tomorrow)\b/i.test(lower)) {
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
      } else if (hour >= 1 && hour <= 6) {
        hour += 12;
      }
    }
    target.setHours(hour, minute, 0, 0);
  } else if (matchedAnchor) {
    target.setHours(matchedAnchor.defaultHour, matchedAnchor.defaultMinute, 0, 0);
  } else {
    target.setHours(target.getHours() + 1);
  }

  const rounded = roundToNearest15Minutes(target);
  const clockNamedMeridian = Boolean(clockMatch && /^(am|pm)$/i.test(clockMatch[3] || ''));
  const timeSlot = clockNamedMeridian
    ? rounded.getHours() < 12
      ? 'Morning'
      : rounded.getHours() < 17
        ? 'Afternoon'
        : rounded.getHours() < 20
          ? 'Evening'
          : 'Night'
    : (matchedAnchor?.timeSlotLabel ??
      (rounded.getHours() < 12
        ? 'Morning'
        : rounded.getHours() < 17
          ? 'Afternoon'
          : rounded.getHours() < 20
            ? 'Evening'
            : 'Night'));

  return {
    isoDate: rounded.toISOString(),
    timeSlot,
    matchedAnchor: matchedAnchor?.anchor
  };
}

/**
 * Ported Pure Logic 3: Intent Router (from rubi-2.0, extended with reschedule/update/delete)
 */
export type VoiceIntentType = 'add' | 'reschedule' | 'update' | 'delete' | 'command_done' | 'command_show';

export function routeVoiceIntent(utterance: string): VoiceIntentType {
  const clean = utterance.trim().toLowerCase();

  if (/\b(show tasks|dikhao|tasks dikhao|aaj ke tasks|list tasks|kya kaam hai)\b/i.test(clean)) {
    return 'command_show';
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
  if (/\b(delete|remove|hata do|hata dena|cancel kar|drop kar|mat karo|nahi karna)\b/i.test(clean)) {
    return 'delete';
  }
  if (/\b(reschedule|shift kar|postpone|aage badha|delay kar|move to|shift to|pe shift)\b/i.test(clean)) {
    return 'reschedule';
  }
  if (/\b(update|change|rename|edit|priority badal|badal do)\b/i.test(clean)) {
    return 'update';
  }
  return 'add';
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



