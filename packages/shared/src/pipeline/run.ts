import { normalizeTranscript } from '../normalize.js';
import {
  DEFAULT_DURATION_MIN,
  nextFreeSlot,
  toInterval,
  type Interval
} from '../schedule.js';
import type { TaskDto } from '../types.js';
import type { ProposedChange, UnderstandResponseDto } from '../rulesEngine.js';
import {
  addMinutes,
  clauseHasDay,
  dayWord,
  effortMinutes,
  extractClauseTitle,
  hasDateCue,
  isDeadlineOnly,
  matchMention,
  readPriority,
  reminderOffset,
  resolveExistingWhen,
  resolveWhen,
  shiftCalendar,
  shiftDeltaMinutes,
  slotLabel
} from './extract.js';
import { scoreClause, type PipelineIntent } from './intent.js';
import { splitClauses, type ClausePiece } from './split.js';

type CommandAction = NonNullable<UnderstandResponseDto['commandAction']>;

export interface PipelineRunResult {
  changes: ProposedChange[];
  commandAction?: CommandAction;
  /** Legacy-only shapes (gifts, subtasks, calendar dates) stay on the old parser. */
  deferred: boolean;
}

const LEGACY_SHAPE =
  /\b(sub\s*tasks?|birthdays?|gifts?|shoes|machine\s+learning|non-urgent|next month|chapters?|subjects?|will take|ghante\s+ka|last date)\b/i;

function shouldDefer(text: string): boolean {
  if (LEGACY_SHAPE.test(text)) return true;
  if (
    /\b\d{1,2}(?:st|nd|rd|th)?\s+(?:january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec)\b/i.test(
      text
    )
  ) {
    return true;
  }
  if (/\bwatch\b/i.test(text) || /घड़ी/.test(text)) return true;
  return false;
}

function commandOf(clause: string): CommandAction['type'] | 'cancel' | null {
  const c = clause.trim();
  if (/^(?:cancel karo|cancel|nahi)$/i.test(c)) return 'cancel';
  if (/^(?:undo|undo that|undo last change|revert|undo karo|wapas|wapas karo|pichla hatao)$/i.test(c)) {
    return 'undo';
  }
  if (
    /\b(?:show tasks|list tasks|what'?s today|tasks dikhao|aaj ke tasks|kya kaam hai)\b/i.test(c) &&
    c.split(/\s+/).length <= 6
  ) {
    return 'show_tasks';
  }
  if (
    /\b(?:next task|what'?s next|agla task|aage kya hai)\b/i.test(c) &&
    !/\b(?:move|shift|reschedule|kar do|add|schedule)\b/i.test(c)
  ) {
    return 'next_task';
  }
  return null;
}

function pickNext(tasks: TaskDto[], referenceDate: Date): TaskDto | null {
  const now = referenceDate.getTime();
  const todos = tasks
    .filter((task) => task.status === 'todo' && task.scheduledFor)
    .sort((a, b) => Date.parse(a.scheduledFor ?? '') - Date.parse(b.scheduledFor ?? ''));
  return todos.find((task) => Date.parse(task.scheduledFor ?? '') >= now) ?? todos[0] ?? null;
}

function formatClock(iso: string): string {
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true
  }).format(new Date(iso));
}

function unclearCard(seq: number, clause: string): ProposedChange {
  return {
    id: `chg_${seq}`,
    action: 'unclear',
    badge: 'Check',
    title: "Didn't understand",
    rawText: clause,
    reason: 'Edit this into a task or dismiss it.',
    priority: 'medium',
    subtasks: [],
    dependencyIds: []
  };
}

function previousOf(task: TaskDto): NonNullable<ProposedChange['previous']> {
  return {
    scheduledFor: task.scheduledFor,
    deadline: task.deadline,
    priority: task.priority,
    reminderOffsetMinutes: task.reminderOffsetMinutes,
    status: task.status
  };
}

function copiedTaskFields(task: TaskDto): Pick<
  ProposedChange,
  | 'description'
  | 'priority'
  | 'effortMinutes'
  | 'timeSlot'
  | 'scheduledFor'
  | 'deadline'
  | 'reminderOffsetMinutes'
  | 'subtasks'
  | 'dependencyIds'
> {
  return {
    description: task.description,
    priority: task.priority,
    effortMinutes: task.effortMinutes,
    timeSlot: task.timeSlot,
    scheduledFor: task.scheduledFor,
    deadline: task.deadline,
    reminderOffsetMinutes: task.reminderOffsetMinutes,
    subtasks: task.subtasks.map((subtask) => ({ title: subtask.title, done: subtask.done })),
    dependencyIds: task.dependencyIds
  };
}

function reasonFor(clause: string, scheduledFor: string | null, deadline: string | null): string {
  if (scheduledFor && deadline && Date.parse(scheduledFor) > Date.parse(deadline)) {
    return `${clause}. Starts after its deadline`;
  }
  return clause;
}

function moveKind(clause: string): 'next_day' | 'next_week' | 'next_free_slot' {
  if (/\b(next week|agle hafte)\b/i.test(clause)) return 'next_week';
  if (/\b(next slot|next free slot|free slot|khali time)\b/i.test(clause)) return 'next_free_slot';
  return 'next_day';
}

function nextFreeIso(task: TaskDto, tasks: TaskDto[], referenceDate: Date): string | null {
  const durationMin = task.effortMinutes ?? DEFAULT_DURATION_MIN;
  const start = task.scheduledFor ? Date.parse(task.scheduledFor) : referenceDate.getTime();
  const desired = Math.max(start + durationMin * 60_000, referenceDate.getTime());
  const busy: Interval[] = [];
  for (const other of tasks) {
    if (other.id === task.id) continue;
    const interval = toInterval(other, other.id);
    if (interval) busy.push(interval);
  }
  const slot = nextFreeSlot({
    desiredStart: desired,
    durationMin,
    busy,
    now: referenceDate.getTime()
  });
  return slot != null ? new Date(slot).toISOString() : null;
}

function editKindForReschedule(clause: string): 'time' | 'date' | 'datetime' {
  const clock = /\b\d{1,2}(?::\d{2})?\s*(?:am|pm|baje)\b/i.test(clause) || /\b(?:subah|shaam|sham|raat|morning|evening|night|afternoon)\b/i.test(clause);
  const day = clauseHasDay(clause);
  if (clock && day) return 'datetime';
  if (clock) return 'time';
  return 'date';
}

function applyReminder(
  change: ProposedChange,
  clause: string,
  referenceDate: Date,
  inheritDay: string | null
): ProposedChange {
  const relative = reminderOffset(clause);
  const anchor = change.deadline ?? change.scheduledFor ?? null;
  if (relative != null && anchor) {
    return {
      ...change,
      reminderOffsetMinutes: relative,
      remindAt: addMinutes(anchor, -relative)
    };
  }
  if (relative != null) {
    return { ...change, reminderOffsetMinutes: relative };
  }
  const mentionsWhen = hasDateCue(clause);
  if (!mentionsWhen) {
    if (anchor && /\b(remind|yaad|alarm|notify)\b/i.test(clause)) {
      return { ...change, reminderOffsetMinutes: change.reminderOffsetMinutes ?? 0, remindAt: anchor };
    }
    return change;
  }
  const absolute = resolveWhen(clause, referenceDate, inheritDay);
  if (change.action === 'add' && !change.scheduledFor && !isDeadlineOnly(clause)) {
    return {
      ...change,
      scheduledFor: absolute,
      timeSlot: slotLabel(absolute),
      reminderOffsetMinutes: 0,
      remindAt: absolute
    };
  }
  const base = anchor ?? absolute;
  const diff = Math.round((Date.parse(base) - Date.parse(absolute)) / 60_000);
  const afterStart = change.scheduledFor != null && Date.parse(absolute) > Date.parse(change.scheduledFor);
  let reminderOffsetMinutes = change.reminderOffsetMinutes ?? null;
  if (diff >= 0 && diff <= 10080) reminderOffsetMinutes = diff;
  else if (!afterStart) reminderOffsetMinutes = 0;
  const reason = afterStart
    ? `${change.reason ?? clause}. Reminder is after the task starts`
    : change.reason;
  return { ...change, reminderOffsetMinutes, remindAt: absolute, reason };
}

function attachMergedReminder(
  change: ProposedChange,
  clause: string,
  referenceDate: Date
): ProposedChange {
  const relative = reminderOffset(clause);
  const anchor = change.deadline ?? change.scheduledFor ?? null;
  if (relative != null && anchor) {
    return { ...change, reminderOffsetMinutes: relative, remindAt: addMinutes(anchor, -relative) };
  }
  if (hasDateCue(clause)) {
    const absolute = resolveWhen(clause, referenceDate, null);
    const base = anchor ?? absolute;
    const diff = Math.round((Date.parse(base) - Date.parse(absolute)) / 60_000);
    const afterStart = anchor != null && Date.parse(absolute) > Date.parse(anchor);
    return {
      ...change,
      reminderOffsetMinutes: diff >= 0 && diff <= 10080 ? diff : 0,
      remindAt: absolute,
      reason: afterStart ? `${change.reason ?? clause}. Reminder is after the task starts` : change.reason
    };
  }
  return change;
}

export function runRulesPipeline(
  transcript: string,
  tasks: TaskDto[],
  referenceDate: Date = new Date()
): PipelineRunResult {
  const raw = transcript.trim();
  if (!raw) return { changes: [], deferred: false };
  if (shouldDefer(raw) || shouldDefer(normalizeTranscript(raw))) {
    return { changes: [], deferred: true };
  }

  const text = normalizeTranscript(raw);
  const whole = commandOf(text);
  if (whole === 'cancel') {
    return { changes: [], deferred: false, commandAction: { type: 'none', message: 'Nothing changed.' } };
  }
  if (whole === 'undo') {
    return { changes: [], deferred: false, commandAction: { type: 'undo', message: 'Undo requested.' } };
  }
  if (whole === 'show_tasks') {
    return { changes: [], deferred: false, commandAction: { type: 'show_tasks', message: 'Showing your tasks.' } };
  }
  if (whole === 'next_task') {
    const next = pickNext(tasks, referenceDate);
    if (!next?.scheduledFor) {
      return { changes: [], deferred: false, commandAction: { type: 'none', message: 'No upcoming tasks found.' } };
    }
    return {
      changes: [],
      deferred: false,
      commandAction: {
        type: 'next_task',
        message: `Next up: ${next.title} at ${formatClock(next.scheduledFor)}`,
        taskId: next.id
      }
    };
  }

  const clauses = splitClauses(text, tasks.map((task) => task.title));
  const changes: ProposedChange[] = [];
  let seq = 1;
  let carryDay: string | null = null;
  let lastScheduled: string | null = null;
  let lastTask: TaskDto | null = null;
  let commandAction: CommandAction | undefined;

  const emit = (change: ProposedChange, task: TaskDto | null, scheduled: string | null): void => {
    changes.push(change);
    if (scheduled) lastScheduled = scheduled;
    if (task) lastTask = task;
  };

  for (const piece of clauses.length > 0 ? clauses : [{ text, start: 0, end: text.length, followsPrevious: false }]) {
    const clause = piece.text;
    const asCommand = commandOf(clause);
    if (asCommand === 'cancel') {
      commandAction = { type: 'none', message: 'Nothing changed.' };
      continue;
    }
    if (asCommand === 'undo') {
      commandAction = { type: 'undo', message: 'Undo requested.' };
      continue;
    }
    if (asCommand === 'show_tasks') {
      commandAction = { type: 'show_tasks', message: 'Showing your tasks.' };
      continue;
    }
    if (asCommand === 'next_task') {
      const next = pickNext(tasks, referenceDate);
      commandAction = next?.scheduledFor
        ? { type: 'next_task', message: `Next up: ${next.title} at ${formatClock(next.scheduledFor)}`, taskId: next.id }
        : { type: 'none', message: 'No upcoming tasks found.' };
      continue;
    }

    const foundDay = dayWord(clause);
    const mention = pronounTarget(clause, tasks, lastTask);
    const delta = shiftDeltaMinutes(clause);
    const score = scoreClause(clause, {
      hasTask: mention.kind === 'match',
      ambiguous: mention.kind === 'ambiguous',
      hasDate: hasDateCue(clause),
      hasDuration: delta != null,
      hasClock: clauseHasClock(clause)
    });

    if (
      score?.intent === 'remind' &&
      score.confidence < 1 &&
      mention.kind !== 'match' &&
      changes.at(-1)?.action === 'add'
    ) {
      const last = changes.at(-1);
      if (last) Object.assign(last, attachMergedReminder(last, clause, referenceDate));
      continue;
    }

    if ((!score || score.confidence < 0.5) && changes.at(-1)?.action === 'delete' && mention.kind === 'match') {
      emit(deleteCard(seq++, mention.task, clause), mention.task, null);
      continue;
    }

    const looseTitle = extractClauseTitle(clause);
    const timedActivity =
      (!score || score.confidence < 0.5) &&
      mention.kind === 'none' &&
      looseTitle.length > 0 &&
      (clauseHasClock(clause) || clauseHasDay(clause));
    if (timedActivity) {
      const card = addCard(seq++, clause, looseTitle, referenceDate, carryDay, piece, lastScheduled);
      emit(card, null, card.scheduledFor ?? card.deadline ?? null);
      if (foundDay) carryDay = foundDay;
      continue;
    }

    if (!score || score.confidence < 0.5) {
      emit(unclearCard(seq++, clause), null, null);
      continue;
    }

    if (score.intent === 'add') {
      const title = extractClauseTitle(clause);
      if (!title) {
        emit(unclearCard(seq++, clause), null, null);
        continue;
      }
      const card = addCard(seq++, clause, title, referenceDate, carryDay, piece, lastScheduled);
      emit(card, null, card.scheduledFor ?? card.deadline ?? null);
      if (foundDay) carryDay = foundDay;
      continue;
    }

    if (mention.kind === 'ambiguous') {
      emit(chooseCard(seq++, score.intent, clause, mention.candidates), null, null);
      if (foundDay) carryDay = foundDay;
      continue;
    }

    if (mention.kind !== 'match') {
      emit(unclearCard(seq++, clause), null, null);
      if (foundDay) carryDay = foundDay;
      continue;
    }

    const task = mention.task;
    const card = editCard(seq++, score.intent, clause, task, tasks, referenceDate);
    if (!card) {
      emit(unclearCard(seq++, clause), null, null);
      continue;
    }
    emit(card, task, card.scheduledFor ?? null);
    if (foundDay) carryDay = foundDay;
  }

  return {
    changes,
    deferred: false,
    ...(commandAction ? { commandAction } : {})
  };
}

function pronounTarget(
  clause: string,
  tasks: TaskDto[],
  lastTask: TaskDto | null
): ReturnType<typeof matchMention> {
  if (/\b(uski|iski)\s+jagah\b/i.test(clause) || /\binstead\b/i.test(clause)) {
    return matchMention(clause, tasks);
  }
  const direct = matchMention(clause, tasks);
  if (direct.kind !== 'none') return direct;
  if (lastTask && /\b(it|that|usko|uska|uski|isko|iski)\b/i.test(clause)) {
    return { kind: 'match', task: lastTask };
  }
  return direct;
}

function deleteCard(seq: number, task: TaskDto, clause: string): ProposedChange {
  return {
    id: `chg_${seq}`,
    action: 'delete',
    badge: 'Removed',
    targetTaskId: task.id,
    targetTaskTitle: task.title,
    title: task.title,
    ...copiedTaskFields(task),
    previous: previousOf(task),
    reason: clause
  };
}

function chooseCard(
  seq: number,
  intent: PipelineIntent,
  clause: string,
  candidates: TaskDto[]
): ProposedChange {
  const action =
    intent === 'delete' ? 'delete' : intent === 'done' ? 'complete' : intent === 'remind' ? 'remind' : intent === 'priority' ? 'update' : 'reschedule';
  return {
    id: `chg_${seq}`,
    action,
    badge: 'Choose',
    title: extractClauseTitle(clause) || clause.slice(0, 80),
    priority: 'medium',
    subtasks: [],
    dependencyIds: [],
    reason: clause,
    needsChoice: {
      reason: 'ambiguous_target',
      query: clause,
      candidates: candidates.slice(0, 3).map((task) => ({
        id: task.id,
        title: task.title,
        scheduledFor: task.scheduledFor ?? null
      }))
    }
  };
}

function addCard(
  seq: number,
  clause: string,
  title: string,
  referenceDate: Date,
  carryDay: string | null,
  piece: ClausePiece,
  lastScheduled: string | null
): ProposedChange {
  const deadlineLed = isDeadlineOnly(clause) && !clauseHasClock(clause);
  const hasWhen = hasDateCue(clause) || Boolean(carryDay && clauseHasClock(clause));
  let scheduledFor: string | null = null;
  let deadline: string | null = null;
  if (piece.followsPrevious && lastScheduled && !clauseHasClock(clause) && !clauseHasDay(clause)) {
    scheduledFor = addMinutes(lastScheduled, 60);
  } else if (deadlineLed && (clauseHasDay(clause) || hasDateCue(clause))) {
    deadline = resolveWhen(clause, referenceDate, null);
  } else if (hasWhen || clauseHasDay(clause) || clauseHasClock(clause)) {
    const inherit = clauseHasDay(clause) ? null : carryDay;
    scheduledFor = resolveWhen(clause, referenceDate, inherit);
  } else if (carryDay && piece.followsPrevious) {
    scheduledFor = resolveWhen(carryDay, referenceDate, null);
  }
  const effort = effortMinutes(clause);
  const priority = readPriority(clause);
  let card: ProposedChange = {
    id: `chg_${seq}`,
    action: 'add',
    badge: 'New',
    targetTaskId: null,
    targetTaskTitle: null,
    title,
    description: null,
    priority,
    effortMinutes: effort,
    timeSlot: scheduledFor ? slotLabel(scheduledFor) : null,
    scheduledFor,
    deadline,
    reminderOffsetMinutes: null,
    subtasks: [],
    dependencyIds: [],
    reason: clause
  };
  if (/\b(remind|reminder|yaad|alarm|notify)\b/i.test(clause)) {
    card = applyReminder(card, clause, referenceDate, carryDay);
  }
  return card;
}

function clauseHasClock(clause: string): boolean {
  return (
    /\b(?:subah|savere|morning|dopahar|afternoon|shaam|sham|evening|raat|tonight|night)\b/i.test(clause) ||
    /\b\d{1,2}(?::\d{2})?\s*(?:am|pm|baje)\b/i.test(clause) ||
    /\b\d{1,2}:\d{2}\b/.test(clause)
  );
}

function editCard(
  seq: number,
  intent: PipelineIntent,
  clause: string,
  task: TaskDto,
  tasks: TaskDto[],
  referenceDate: Date
): ProposedChange | null {
  if (intent === 'delete') return deleteCard(seq, task, clause);
  if (intent === 'done') {
    return {
      id: `chg_${seq}`,
      action: 'complete',
      badge: 'Done',
      targetTaskId: task.id,
      targetTaskTitle: task.title,
      title: task.title,
      ...copiedTaskFields(task),
      status: 'done',
      subtasks: task.subtasks.map((subtask) => ({ title: subtask.title, done: true })),
      editKind: 'status',
      previous: previousOf(task),
      reason: clause
    };
  }
  if (intent === 'priority') {
    return {
      id: `chg_${seq}`,
      action: 'update',
      badge: 'Priority',
      targetTaskId: task.id,
      targetTaskTitle: task.title,
      title: task.title,
      ...copiedTaskFields(task),
      priority: readPriority(clause),
      editKind: 'priority',
      previous: previousOf(task),
      reason: clause
    };
  }
  if (intent === 'remind') {
    const base: ProposedChange = {
      id: `chg_${seq}`,
      action: 'remind',
      badge: 'Reminder',
      targetTaskId: task.id,
      targetTaskTitle: task.title,
      title: task.title,
      ...copiedTaskFields(task),
      editKind: 'reminder',
      previous: previousOf(task),
      reason: clause
    };
    return applyReminder(base, clause, referenceDate, null);
  }
  if (intent === 'shift') {
    const delta = shiftDeltaMinutes(clause) ?? 60;
    const baseIso = task.scheduledFor ?? referenceDate.toISOString();
    const scheduledFor = addMinutes(baseIso, delta);
    return {
      id: `chg_${seq}`,
      action: 'reschedule',
      badge: 'Moved',
      targetTaskId: task.id,
      targetTaskTitle: task.title,
      title: task.title,
      ...copiedTaskFields(task),
      timeSlot: slotLabel(scheduledFor),
      scheduledFor,
      editKind: 'shift',
      previous: previousOf(task),
      reason: reasonFor(clause, scheduledFor, task.deadline)
    };
  }
  if (intent === 'move-next') {
    const kind = moveKind(clause);
    let scheduledFor = task.scheduledFor;
    if (kind === 'next_free_slot') {
      scheduledFor = nextFreeIso(task, tasks, referenceDate);
    } else if (task.scheduledFor) {
      scheduledFor = shiftCalendar(task.scheduledFor, kind === 'next_week' ? 7 : 1);
    }
    return {
      id: `chg_${seq}`,
      action: 'reschedule',
      badge: 'Moved',
      targetTaskId: task.id,
      targetTaskTitle: task.title,
      title: task.title,
      ...copiedTaskFields(task),
      timeSlot: scheduledFor ? slotLabel(scheduledFor) : task.timeSlot,
      scheduledFor,
      editKind: kind,
      previous: previousOf(task),
      reason: clause
    };
  }
  if (intent === 'reschedule') {
    const schedule = resolveExistingWhen(task, clause, referenceDate);
    const submit = /\b(jama|submit)\b/i.test(clause);
    const deadline = submit ? schedule.isoDate : task.deadline;
    return {
      id: `chg_${seq}`,
      action: 'reschedule',
      badge: 'Moved',
      targetTaskId: task.id,
      targetTaskTitle: task.title,
      title: task.title,
      ...copiedTaskFields(task),
      timeSlot: schedule.timeSlot,
      scheduledFor: schedule.isoDate,
      deadline,
      editKind: editKindForReschedule(clause),
      previous: previousOf(task),
      reason: reasonFor(clause, schedule.isoDate, deadline)
    };
  }
  return null;
}
