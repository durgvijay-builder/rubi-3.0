import type { TaskDto } from './types.js';
import type { ProposedChange } from './rulesEngine.js';
import { validateBatchDependencies } from './rulesEngine.js';

export const DEFAULT_DURATION_MIN = 30;
export const WORK_START_MIN = 8 * 60;
export const WORK_END_MIN = 22 * 60;
export const SLOT_STEP_MIN = 15;
export const MAX_SEARCH_DAYS = 7;
export const IST_OFFSET_MIN = 330;

export interface Interval {
  key: string;
  taskId: string | null;
  changeId: string | null;
  title: string;
  start: number;
  end: number;
}

export interface Conflict {
  kind: 'overlap' | 'dependency_order';
  withTaskId: string | null;
  withChangeId: string | null;
  withTitle: string;
  withStart: string;
  withEnd: string;
  overlapMinutes: number;
}

export function istMinuteOfDay(utcMs: number): number {
  return ((utcMs / 60_000 + IST_OFFSET_MIN) % 1440 + 1440) % 1440;
}

function istDayStartUtc(utcMs: number): number {
  return utcMs - istMinuteOfDay(utcMs) * 60_000;
}

function withIstMinute(dayStartUtc: number, minute: number): number {
  return dayStartUtc + minute * 60_000;
}

export function roundUpTo15(utcMs: number): number {
  const istMin = istMinuteOfDay(utcMs);
  let target = istMin;
  if (istMin % SLOT_STEP_MIN !== 0) {
    target = Math.ceil(istMin / SLOT_STEP_MIN) * SLOT_STEP_MIN;
  }
  const dayStart = istDayStartUtc(utcMs);
  if (target >= 1440) {
    return withIstMinute(dayStart + 24 * 60 * 60_000, target - 1440);
  }
  return withIstMinute(dayStart, target);
}

function halfOpenOverlap(a: Interval, b: Interval): boolean {
  return a.start < b.end && b.start < a.end;
}

function overlapMinutes(a: Interval, b: Interval): number {
  if (!halfOpenOverlap(a, b)) return 0;
  return Math.max(0, Math.min(a.end, b.end) - Math.max(a.start, b.start)) / 60_000;
}

function msToIso(ms: number): string {
  return new Date(ms).toISOString();
}

export function toInterval(
  item: {
    id: string;
    title: string;
    scheduledFor?: string | null;
    effortMinutes?: number | null;
    status?: string;
  },
  key: string,
  changeId: string | null = null
): Interval | null {
  const status = item.status ?? 'todo';
  if (status === 'done' || status === 'cancelled') return null;
  if (!item.scheduledFor) return null;
  const start = Date.parse(item.scheduledFor);
  if (Number.isNaN(start)) return null;
  const duration = (item.effortMinutes ?? DEFAULT_DURATION_MIN) * 60_000;
  return {
    key,
    taskId: changeId ? null : item.id,
    changeId,
    title: item.title,
    start,
    end: start + duration
  };
}

function taskFromChange(change: ProposedChange, base?: TaskDto): TaskDto {
  const id = change.action === 'add' ? change.id : (change.targetTaskId ?? change.id);
  const prev = base ?? {
    id,
    title: change.title,
    description: change.description ?? null,
    status: 'todo' as const,
    priority: change.priority ?? 'medium',
    effortMinutes: change.effortMinutes ?? null,
    timeSlot: change.timeSlot ?? null,
    scheduledFor: change.scheduledFor ?? null,
    deadline: change.deadline ?? null,
    reminderOffsetMinutes: change.reminderOffsetMinutes ?? null,
    createdAt: new Date(0).toISOString(),
    updatedAt: new Date(0).toISOString(),
    subtasks: [],
    reminders: [],
    dependencyIds: change.dependencyIds ?? []
  };
  if (!base) return prev;
  return {
    ...base,
    title: change.title || base.title,
    description: change.description !== undefined ? change.description : base.description,
    priority: change.priority ?? base.priority,
    effortMinutes: change.effortMinutes !== undefined ? change.effortMinutes : base.effortMinutes,
    timeSlot: change.timeSlot !== undefined ? change.timeSlot : base.timeSlot,
    scheduledFor: change.scheduledFor !== undefined ? change.scheduledFor : base.scheduledFor,
    deadline: change.deadline !== undefined ? change.deadline : base.deadline,
    reminderOffsetMinutes:
      change.reminderOffsetMinutes !== undefined
        ? change.reminderOffsetMinutes
        : base.reminderOffsetMinutes,
    dependencyIds:
      change.dependencyIds && change.dependencyIds.length > 0
        ? change.dependencyIds
        : base.dependencyIds,
    status: change.status === 'done' ? 'done' : base.status
  };
}

export function projectBatch(existing: TaskDto[], changes: ProposedChange[]): Interval[] {
  const tasks = new Map<string, TaskDto>();
  for (const task of existing) {
    if (task.status === 'todo') {
      tasks.set(task.id, { ...task });
    }
  }

  for (const change of changes) {
    if (change.action === 'delete' && change.targetTaskId) {
      tasks.delete(change.targetTaskId);
    }
  }

  for (const change of changes) {
    if (change.action === 'delete') continue;
    if (change.action === 'complete' && change.targetTaskId) {
      const task = tasks.get(change.targetTaskId);
      if (task) tasks.set(change.targetTaskId, { ...task, status: 'done' });
      continue;
    }
    if (change.action === 'add') {
      tasks.set(change.id, taskFromChange(change));
      continue;
    }
    if (change.targetTaskId) {
      const task = tasks.get(change.targetTaskId);
      if (task) {
        tasks.set(change.targetTaskId, taskFromChange(change, task));
      }
    }
  }

  const addIds = new Set(changes.filter((c) => c.action === 'add').map((c) => c.id));
  const intervals: Interval[] = [];
  for (const [id, task] of tasks) {
    const isAdd = addIds.has(id);
    const iv = toInterval(task, id, isAdd ? id : null);
    if (iv) intervals.push(iv);
  }
  return intervals;
}

function conflictFromInterval(
  kind: 'overlap' | 'dependency_order',
  other: Interval,
  self: Interval
): Conflict {
  return {
    kind,
    withTaskId: other.taskId,
    withChangeId: other.changeId,
    withTitle: other.title,
    withStart: msToIso(other.start),
    withEnd: msToIso(other.end),
    overlapMinutes: kind === 'overlap' ? overlapMinutes(self, other) : 0
  };
}

export function findConflicts(
  changes: ProposedChange[],
  existing: TaskDto[]
): Map<string, Conflict[]> {
  const projected = projectBatch(existing, changes);
  const result = new Map<string, Conflict[]>();

  const projectedTasks = new Map<string, TaskDto>();
  for (const task of existing) {
    if (task.status === 'todo') projectedTasks.set(task.id, { ...task });
  }
  for (const change of changes) {
    if (change.action === 'delete' && change.targetTaskId) {
      projectedTasks.delete(change.targetTaskId);
    }
  }
  for (const change of changes) {
    if (change.action === 'delete') continue;
    if (change.action === 'complete' && change.targetTaskId) {
      const t = projectedTasks.get(change.targetTaskId);
      if (t) projectedTasks.set(change.targetTaskId, { ...t, status: 'done' });
      continue;
    }
    if (change.action === 'add') {
      projectedTasks.set(change.id, taskFromChange(change));
      continue;
    }
    if (change.targetTaskId) {
      const t = projectedTasks.get(change.targetTaskId);
      if (t) projectedTasks.set(change.targetTaskId, taskFromChange(change, t));
    }
  }

  for (const change of changes) {
    if (change.action === 'delete') continue;
    const selfKey = change.action === 'add' ? change.id : (change.targetTaskId ?? change.id);
    const self = projected.find((iv) => iv.key === selfKey);
    if (!self) continue;

    const list: Conflict[] = [];
    for (const other of projected) {
      if (other.key === self.key) continue;
      if (halfOpenOverlap(self, other)) {
        list.push(conflictFromInterval('overlap', other, self));
      }
    }

    const selfTask =
      change.action === 'add'
        ? projectedTasks.get(change.id)
        : change.targetTaskId
          ? projectedTasks.get(change.targetTaskId)
          : undefined;
    const deps = selfTask?.dependencyIds ?? change.dependencyIds ?? [];
    for (const depId of deps) {
      const prereq = projected.find((iv) => iv.key === depId || iv.taskId === depId);
      if (!prereq) continue;
      if (self.start < prereq.end) {
        list.push(conflictFromInterval('dependency_order', prereq, self));
      }
    }

    if (list.length > 0) result.set(change.id, list);
  }

  return result;
}

export function nextFreeSlot(args: {
  desiredStart: number;
  durationMin: number;
  busy: Interval[];
  notBefore?: number;
  now: number;
}): number | null {
  const { desiredStart, durationMin, busy, notBefore, now } = args;
  if (durationMin > WORK_END_MIN - WORK_START_MIN) return null;

  const floor = Math.max(desiredStart, now, notBefore ?? Number.NEGATIVE_INFINITY);
  let t = roundUpTo15(floor);
  const limit = desiredStart + MAX_SEARCH_DAYS * 1440 * 60_000;
  const sorted = [...busy].sort((a, b) => a.start - b.start);
  const durationMs = durationMin * 60_000;

  while (t < limit) {
    let mod = istMinuteOfDay(t);
    if (mod < WORK_START_MIN) {
      t = withIstMinute(istDayStartUtc(t), WORK_START_MIN);
      t = roundUpTo15(t);
      mod = istMinuteOfDay(t);
    }
    if (mod + durationMin > WORK_END_MIN) {
      t = withIstMinute(istDayStartUtc(t) + 24 * 60 * 60_000, WORK_START_MIN);
      continue;
    }
    const end = t + durationMs;
    const clash = sorted.filter((b) => b.start < end && t < b.end);
    if (clash.length === 0) return t;
    const jump = Math.max(...clash.map((b) => b.end));
    t = roundUpTo15(jump);
  }
  return null;
}

export function annotateConflicts(
  changes: ProposedChange[],
  existing: TaskDto[],
  now: Date
): { changes: ProposedChange[]; conflictCount: number } {
  const cycle = validateBatchDependencies(existing, changes);
  if (cycle.hasCycle) {
    return { changes, conflictCount: 0 };
  }

  const conflictMap = findConflicts(changes, existing);
  const allIntervals = projectBatch(existing, changes);
  const nowMs = now.getTime();
  let conflictCount = 0;

  const annotated = changes.map((change) => {
    const conflicts = conflictMap.get(change.id);
    if (!conflicts?.length) {
      return { ...change, conflicts: undefined, suggestedStart: undefined, resolution: undefined };
    }
    conflictCount += 1;

    const selfKey = change.action === 'add' ? change.id : (change.targetTaskId ?? change.id);
    const self = allIntervals.find((iv) => iv.key === selfKey);
    const durationMin = change.effortMinutes ?? DEFAULT_DURATION_MIN;
    const busy = allIntervals.filter((iv) => iv.key !== selfKey);
    const depConflict = conflicts.find((c) => c.kind === 'dependency_order');
    const prereqEnd = depConflict ? Date.parse(depConflict.withEnd) : undefined;
    const desired = self?.start ?? (change.scheduledFor ? Date.parse(change.scheduledFor) : nowMs);

    const slotMs = nextFreeSlot({
      desiredStart: desired,
      durationMin,
      busy,
      notBefore: prereqEnd,
      now: nowMs
    });

    return {
      ...change,
      conflicts,
      suggestedStart: slotMs != null ? msToIso(slotMs) : null,
      // Preserve keep_both across re-checks; other resolutions are client-driven.
      resolution: change.resolution === 'keep_both' ? ('keep_both' as const) : undefined
    };
  });

  return { changes: annotated, conflictCount };
}

export function findExistingOverlaps(tasks: TaskDto[], now: Date = new Date()): number {
  return findExistingClashPartners(tasks, now).size;
}

/** Map of todo task id → title of the first overlapping peer in the next 7 days. */
export function findExistingClashPartners(
  tasks: TaskDto[],
  now: Date = new Date()
): Map<string, string> {
  const nowMs = now.getTime();
  const limit = nowMs + MAX_SEARCH_DAYS * 24 * 60 * 60_000;
  const intervals = tasks
    .filter((t) => t.status === 'todo' && t.scheduledFor)
    .map((t) => toInterval(t, t.id))
    .filter((iv): iv is Interval => iv != null && iv.end > nowMs && iv.start < limit);

  const partners = new Map<string, string>();
  for (let i = 0; i < intervals.length; i++) {
    const a = intervals[i];
    for (let j = 0; j < intervals.length; j++) {
      if (i === j) continue;
      const b = intervals[j];
      if (halfOpenOverlap(a, b)) {
        partners.set(a.taskId ?? a.key, b.title);
        break;
      }
    }
  }
  return partners;
}