import { PrismaClient } from '@prisma/client';
import {
  detectDependencyCycle,
  findExistingOverlaps,
  type ActivityLogDto,
  type CreateTaskInput,
  type DashboardSummaryDto,
  type ReminderDto,
  type TaskDto,
  type TaskPriority,
  type TaskStatus,
  type UpdateTaskInput
} from '@rubi/shared';

export interface TaskFilterQuery {
  filter?: 'all' | 'today' | 'upcoming' | 'completed';
  priority?: TaskPriority;
  q?: string;
}

export interface TaskRepository {
  init(): Promise<void>;
  listTasks(query?: TaskFilterQuery): Promise<TaskDto[]>;
  getTask(id: string): Promise<TaskDto | null>;
  createTask(input: CreateTaskInput): Promise<TaskDto>;
  updateTask(id: string, input: UpdateTaskInput): Promise<TaskDto | null>;
  deleteTask(id: string): Promise<boolean>;
  getSummary(): Promise<DashboardSummaryDto>;
  listReminders(onlyPending?: boolean): Promise<ReminderDto[]>;
  dismissReminder(id: string): Promise<ReminderDto | null>;
  markReminderFired(id: string): Promise<ReminderDto | null>;
  addActivity(entry: { type: string; summary: string; transcript?: string | null; payloadJson?: string | null }): Promise<ActivityLogDto>;
  listActivities(limit?: number): Promise<ActivityLogDto[]>;
  restoreTasksSnapshot(tasks: TaskDto[]): Promise<void>;
  seedDefaultsIfEmpty(): Promise<void>;
}

function getDemoSeedTasks(): CreateTaskInput[] {
  const now = new Date();

  const todayAt = (hour: number, minute = 0): Date => {
    const d = new Date(now);
    d.setHours(hour, minute, 0, 0);
    return d;
  };

  const nextWeek = todayAt(17, 0);
  nextWeek.setDate(nextWeek.getDate() + 4);

  return [
    {
      title: 'Lab record',
      description: 'Complete experiment observations and circuit diagrams',
      status: 'todo',
      priority: 'medium',
      effortMinutes: 45,
      timeSlot: 'Evening',
      scheduledFor: todayAt(18, 0).toISOString(),
      deadline: todayAt(21, 0).toISOString(),
      reminderOffsetMinutes: 30,
      subtasks: [],
      dependencyIds: []
    },
    {
      title: 'OS reading',
      description: 'Process scheduling chapter notes',
      status: 'todo',
      priority: 'medium',
      effortMinutes: 45,
      timeSlot: 'Afternoon',
      scheduledFor: todayAt(16, 0).toISOString(),
      deadline: null,
      reminderOffsetMinutes: 15,
      subtasks: [],
      dependencyIds: []
    },
    {
      title: 'Hostel laundry',
      description: 'Wash and fold hostel clothes',
      status: 'todo',
      priority: 'low',
      effortMinutes: 30,
      timeSlot: 'Night',
      scheduledFor: todayAt(20, 0).toISOString(),
      deadline: null,
      reminderOffsetMinutes: null,
      subtasks: [],
      dependencyIds: []
    },
    {
      title: 'Physics viva prep',
      description: 'Oral exam revision for physics lab',
      status: 'todo',
      priority: 'high',
      effortMinutes: 60,
      timeSlot: 'Evening',
      scheduledFor: todayAt(19, 0).toISOString(),
      deadline: null,
      reminderOffsetMinutes: null,
      subtasks: [],
      dependencyIds: []
    },
    {
      title: 'ML test preparation',
      description: 'Revision notes and practice questions',
      status: 'todo',
      priority: 'low',
      effortMinutes: 90,
      timeSlot: 'Afternoon',
      scheduledFor: nextWeek.toISOString(),
      deadline: nextWeek.toISOString(),
      reminderOffsetMinutes: 60,
      subtasks: [],
      dependencyIds: []
    }
  ];
}

function isSameLocalDay(dateIso: string | null, ref: Date): boolean {
  if (!dateIso) return false;
  const d = new Date(dateIso);
  return (
    d.getFullYear() === ref.getFullYear() &&
    d.getMonth() === ref.getMonth() &&
    d.getDate() === ref.getDate()
  );
}

function computeReminderDate(task: {
  deadline?: string | null;
  scheduledFor?: string | null;
  reminderOffsetMinutes?: number | null;
  remindAt?: string | null;
}): Date | null {
  if (task.remindAt && !Number.isNaN(Date.parse(task.remindAt))) {
    return new Date(task.remindAt);
  }
  if (task.reminderOffsetMinutes == null) return null;
  const anchorIso = task.deadline ?? task.scheduledFor;
  if (!anchorIso) return null;
  const anchor = new Date(anchorIso);
  return new Date(anchor.getTime() - task.reminderOffsetMinutes * 60_000);
}

export class InMemoryTaskRepository implements TaskRepository {
  private tasks = new Map<string, TaskDto>();
  private activities: ActivityLogDto[] = [];
  private seq = 1;

  private nextId(prefix: string): string {
    this.seq += 1;
    return `${prefix}_${Date.now()}_${this.seq}`;
  }

  async init(): Promise<void> {
    await this.seedDefaultsIfEmpty();
  }

  async seedDefaultsIfEmpty(): Promise<void> {
    if (this.tasks.size > 0) return;
    for (const seed of getDemoSeedTasks()) {
      await this.createTask(seed);
    }
  }

  private assertNoCycles(candidateTaskId: string, dependencyIds: string[]): void {
    const edges: Array<{ taskId: string; dependsOnId: string }> = [];
    for (const t of this.tasks.values()) {
      const deps = t.id === candidateTaskId ? dependencyIds : t.dependencyIds;
      for (const depId of deps) {
        edges.push({ taskId: t.id, dependsOnId: depId });
      }
    }
    if (!this.tasks.has(candidateTaskId)) {
      for (const depId of dependencyIds) {
        edges.push({ taskId: candidateTaskId, dependsOnId: depId });
      }
    }
    const check = detectDependencyCycle(edges);
    if (check.hasCycle) {
      const titled = check.cyclePath.map((id) => this.tasks.get(id)?.title ?? id);
      throw new Error(`Dependency cycle detected: ${titled.join(' → ')}`);
    }
  }

  async listTasks(query?: TaskFilterQuery): Promise<TaskDto[]> {
    const now = new Date();
    let list = Array.from(this.tasks.values()).sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );

    if (query?.filter === 'completed') {
      list = list.filter((t) => t.status === 'done');
    } else if (query?.filter === 'today') {
      list = list.filter(
        (t) =>
          t.status !== 'cancelled' &&
          (isSameLocalDay(t.scheduledFor, now) || isSameLocalDay(t.deadline, now) || (!t.scheduledFor && !t.deadline))
      );
    } else if (query?.filter === 'upcoming') {
      list = list.filter((t) => {
        if (t.status !== 'todo') return false;
        const target = t.scheduledFor ?? t.deadline;
        if (!target) return false;
        return new Date(target).getTime() >= now.getTime() && !isSameLocalDay(target, now);
      });
    } else {
      list = list.filter((t) => t.status !== 'cancelled');
    }

    if (query?.priority) {
      list = list.filter((t) => t.priority === query.priority);
    }

    if (query?.q && query.q.trim()) {
      const term = query.q.trim().toLowerCase();
      list = list.filter(
        (t) =>
          t.title.toLowerCase().includes(term) ||
          (t.description && t.description.toLowerCase().includes(term))
      );
    }

    return list;
  }

  async getTask(id: string): Promise<TaskDto | null> {
    return this.tasks.get(id) ?? null;
  }

  async createTask(input: CreateTaskInput): Promise<TaskDto> {
    const id = this.nextId('task');
    const deps = input.dependencyIds ?? [];
    this.assertNoCycles(id, deps);

    const nowIso = new Date().toISOString();
    const remindAt = computeReminderDate(input);
    const reminders: ReminderDto[] = remindAt
      ? [
          {
            id: this.nextId('rem'),
            taskId: id,
            taskTitle: input.title,
            remindAt: remindAt.toISOString(),
            message: input.title,
            fired: false,
            dismissed: false,
            createdAt: nowIso
          }
        ]
      : [];

    const task: TaskDto = {
      id,
      title: input.title,
      description: input.description ?? null,
      status: input.status ?? 'todo',
      priority: input.priority ?? 'medium',
      effortMinutes: input.effortMinutes ?? null,
      timeSlot: input.timeSlot ?? null,
      scheduledFor: input.scheduledFor ?? null,
      deadline: input.deadline ?? null,
      reminderOffsetMinutes: input.reminderOffsetMinutes ?? null,
      createdAt: nowIso,
      updatedAt: nowIso,
      subtasks: (input.subtasks ?? []).map((s, idx) => ({
        id: s.id ?? this.nextId('sub'),
        taskId: id,
        title: s.title,
        done: Boolean(s.done),
        position: idx
      })),
      reminders,
      dependencyIds: deps
    };

    this.tasks.set(id, task);
    return task;
  }

  async updateTask(id: string, input: UpdateTaskInput): Promise<TaskDto | null> {
    const existing = this.tasks.get(id);
    if (!existing) return null;

    const nextDeps = input.dependencyIds ?? existing.dependencyIds;
    this.assertNoCycles(id, nextDeps);

    const nextScheduled = input.scheduledFor !== undefined ? input.scheduledFor : existing.scheduledFor;
    const nextDeadline = input.deadline !== undefined ? input.deadline : existing.deadline;
    const nextOffset =
      input.reminderOffsetMinutes !== undefined
        ? input.reminderOffsetMinutes
        : existing.reminderOffsetMinutes;

    let nextReminders = existing.reminders;
    if (
      input.scheduledFor !== undefined ||
      input.deadline !== undefined ||
      input.reminderOffsetMinutes !== undefined ||
      input.remindAt !== undefined ||
      input.title !== undefined
    ) {
      const remindAt = computeReminderDate({
        scheduledFor: nextScheduled,
        deadline: nextDeadline,
        reminderOffsetMinutes: nextOffset,
        remindAt: input.remindAt
      });
      nextReminders = remindAt
        ? [
            {
              id: this.nextId('rem'),
              taskId: id,
              taskTitle: input.title ?? existing.title,
              remindAt: remindAt.toISOString(),
              message: input.title ?? existing.title,
              fired: false,
              dismissed: false,
              createdAt: new Date().toISOString()
            }
          ]
        : [];
    }

    const updated: TaskDto = {
      ...existing,
      title: input.title ?? existing.title,
      description: input.description !== undefined ? input.description : existing.description,
      status: input.status ?? existing.status,
      priority: input.priority ?? existing.priority,
      effortMinutes: input.effortMinutes !== undefined ? input.effortMinutes : existing.effortMinutes,
      timeSlot: input.timeSlot !== undefined ? input.timeSlot : existing.timeSlot,
      scheduledFor: nextScheduled,
      deadline: nextDeadline,
      reminderOffsetMinutes: nextOffset,
      updatedAt: new Date().toISOString(),
      subtasks:
        input.subtasks !== undefined
          ? input.subtasks.map((s, idx) => ({
              id: s.id ?? this.nextId('sub'),
              taskId: id,
              title: s.title,
              done: Boolean(s.done),
              position: idx
            }))
          : input.status === 'done'
            ? existing.subtasks.map((subtask) => ({ ...subtask, done: true }))
            : existing.subtasks,
      reminders: nextReminders,
      dependencyIds: nextDeps
    };

    this.tasks.set(id, updated);
    return updated;
  }

  async deleteTask(id: string): Promise<boolean> {
    if (!this.tasks.has(id)) return false;
    this.tasks.delete(id);
    for (const [tid, t] of this.tasks.entries()) {
      if (t.dependencyIds.includes(id)) {
        this.tasks.set(tid, {
          ...t,
          dependencyIds: t.dependencyIds.filter((d) => d !== id)
        });
      }
    }
    return true;
  }

  async getSummary(): Promise<DashboardSummaryDto> {
    const active = await this.listTasks({ filter: 'all' });
    const todayTasks = await this.listTasks({ filter: 'today' });
    const todoActive = active.filter((t) => t.status === 'todo');
    const completedTasks = active.filter((t) => t.status === 'done').length;
    const totalMinutes = todoActive.reduce((sum, t) => sum + (t.effortMinutes ?? 0), 0);
    const withoutEstimateCount = todoActive.filter((t) => t.effortMinutes == null).length;
    const upcomingReminders = (await this.listReminders(true)).slice(0, 5);
    const recentCaptures = this.activities.slice(0, 5);

    return {
      todayTasks: todayTasks.length > 0 ? todayTasks : active.slice(0, 6),
      totalTasks: todoActive.length,
      completedTasks,
      totalMinutes,
      withoutEstimateCount,
      conflictCount: findExistingOverlaps(todoActive),
      upcomingReminders,
      recentCaptures
    };
  }

  async listReminders(onlyPending = false): Promise<ReminderDto[]> {
    const all: ReminderDto[] = [];
    for (const task of this.tasks.values()) {
      if (task.status !== 'todo') continue;
      for (const rem of task.reminders) {
        if (onlyPending && rem.dismissed) continue;
        all.push({ ...rem, taskTitle: task.title });
      }
    }
    return all.sort((a, b) => new Date(a.remindAt).getTime() - new Date(b.remindAt).getTime());
  }

  async dismissReminder(id: string): Promise<ReminderDto | null> {
    for (const task of this.tasks.values()) {
      const rem = task.reminders.find((r) => r.id === id);
      if (rem) {
        rem.dismissed = true;
        return { ...rem, taskTitle: task.title };
      }
    }
    return null;
  }

  async markReminderFired(id: string): Promise<ReminderDto | null> {
    for (const task of this.tasks.values()) {
      const rem = task.reminders.find((r) => r.id === id);
      if (rem) {
        rem.fired = true;
        return { ...rem, taskTitle: task.title };
      }
    }
    return null;
  }

  async addActivity(entry: {
    type: string;
    summary: string;
    transcript?: string | null;
    payloadJson?: string | null;
  }): Promise<ActivityLogDto> {
    const item: ActivityLogDto = {
      id: this.nextId('act'),
      type: entry.type,
      summary: entry.summary,
      transcript: entry.transcript ?? null,
      createdAt: new Date().toISOString()
    };
    this.activities.unshift(item);
    return item;
  }

  async listActivities(limit = 25): Promise<ActivityLogDto[]> {
    return this.activities.slice(0, limit);
  }

  async restoreTasksSnapshot(tasks: TaskDto[]): Promise<void> {
    this.tasks.clear();
    for (const t of tasks) {
      this.tasks.set(t.id, structuredClone(t));
    }
  }
}

export class PrismaTaskRepository implements TaskRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async init(): Promise<void> {
    await this.prisma.$connect();
    await this.seedDefaultsIfEmpty();
  }

  async seedDefaultsIfEmpty(): Promise<void> {
    const count = await this.prisma.task.count();
    if (count > 0) return;
    for (const seed of getDemoSeedTasks()) {
      await this.createTask(seed);
    }
  }

  private mapTask(row: {
    id: string;
    title: string;
    description: string | null;
    status: string;
    priority: string;
    effortMinutes: number | null;
    timeSlot: string | null;
    scheduledFor: Date | null;
    deadline: Date | null;
    reminderOffsetMinutes: number | null;
    createdAt: Date;
    updatedAt: Date;
    subtasks: Array<{ id: string; taskId: string; title: string; done: boolean; position: number }>;
    reminders: Array<{
      id: string;
      taskId: string;
      remindAt: Date;
      message: string;
      fired: boolean;
      dismissed: boolean;
      createdAt: Date;
    }>;
    dependencies: Array<{ dependsOnId: string }>;
  }): TaskDto {
    return {
      id: row.id,
      title: row.title,
      description: row.description,
      status: row.status as TaskStatus,
      priority: row.priority as TaskPriority,
      effortMinutes: row.effortMinutes,
      timeSlot: row.timeSlot,
      scheduledFor: row.scheduledFor ? row.scheduledFor.toISOString() : null,
      deadline: row.deadline ? row.deadline.toISOString() : null,
      reminderOffsetMinutes: row.reminderOffsetMinutes,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
      subtasks: row.subtasks.sort((a, b) => a.position - b.position),
      reminders: row.reminders.map((r) => ({
        id: r.id,
        taskId: r.taskId,
        taskTitle: row.title,
        remindAt: r.remindAt.toISOString(),
        message: r.message,
        fired: r.fired,
        dismissed: r.dismissed,
        createdAt: r.createdAt.toISOString()
      })),
      dependencyIds: row.dependencies.map((d) => d.dependsOnId)
    };
  }

  private async assertNoCycles(candidateTaskId: string, dependencyIds: string[]): Promise<void> {
    const existingEdges = await this.prisma.taskDependency.findMany({
      select: { taskId: true, dependsOnId: true }
    });
    const edges = existingEdges.filter((e) => e.taskId !== candidateTaskId);
    for (const depId of dependencyIds) {
      edges.push({ taskId: candidateTaskId, dependsOnId: depId });
    }
    const check = detectDependencyCycle(edges);
    if (check.hasCycle) {
      const titles = await this.prisma.task.findMany({
        where: { id: { in: check.cyclePath } },
        select: { id: true, title: true }
      });
      const byId = new Map(titles.map((row) => [row.id, row.title]));
      const titled = check.cyclePath.map((id) => byId.get(id) ?? id);
      throw new Error(`Dependency cycle detected: ${titled.join(' → ')}`);
    }
  }

  async listTasks(query?: TaskFilterQuery): Promise<TaskDto[]> {
    const rows = await this.prisma.task.findMany({
      include: {
        subtasks: true,
        reminders: true,
        dependencies: true
      },
      orderBy: { createdAt: 'desc' }
    });

    const mapped = rows.map((r) => this.mapTask(r));
    const now = new Date();
    let list = mapped;

    if (query?.filter === 'completed') {
      list = list.filter((t) => t.status === 'done');
    } else if (query?.filter === 'today') {
      list = list.filter(
        (t) =>
          t.status !== 'cancelled' &&
          (isSameLocalDay(t.scheduledFor, now) || isSameLocalDay(t.deadline, now) || (!t.scheduledFor && !t.deadline))
      );
    } else if (query?.filter === 'upcoming') {
      list = list.filter((t) => {
        if (t.status !== 'todo') return false;
        const target = t.scheduledFor ?? t.deadline;
        if (!target) return false;
        return new Date(target).getTime() >= now.getTime() && !isSameLocalDay(target, now);
      });
    } else {
      list = list.filter((t) => t.status !== 'cancelled');
    }

    if (query?.priority) {
      list = list.filter((t) => t.priority === query.priority);
    }

    if (query?.q && query.q.trim()) {
      const term = query.q.trim().toLowerCase();
      list = list.filter(
        (t) =>
          t.title.toLowerCase().includes(term) ||
          (t.description && t.description.toLowerCase().includes(term))
      );
    }

    return list;
  }

  async getTask(id: string): Promise<TaskDto | null> {
    const row = await this.prisma.task.findUnique({
      where: { id },
      include: { subtasks: true, reminders: true, dependencies: true }
    });
    return row ? this.mapTask(row) : null;
  }

  async createTask(input: CreateTaskInput): Promise<TaskDto> {
    const remindAt = computeReminderDate(input);
    const created = await this.prisma.task.create({
      data: {
        title: input.title,
        description: input.description ?? null,
        status: input.status ?? 'todo',
        priority: input.priority ?? 'medium',
        effortMinutes: input.effortMinutes ?? null,
        timeSlot: input.timeSlot ?? null,
        scheduledFor: input.scheduledFor ? new Date(input.scheduledFor) : null,
        deadline: input.deadline ? new Date(input.deadline) : null,
        reminderOffsetMinutes: input.reminderOffsetMinutes ?? null,
        subtasks: {
          create: (input.subtasks ?? []).map((s, idx) => ({
            title: s.title,
            done: Boolean(s.done),
            position: idx
          }))
        },
        reminders: remindAt
          ? {
              create: [
                {
                  remindAt,
                  message: input.title
                }
              ]
            }
          : undefined,
        dependencies:
          input.dependencyIds && input.dependencyIds.length > 0
            ? {
                create: input.dependencyIds.map((dependsOnId) => ({ dependsOnId }))
              }
            : undefined
      },
      include: { subtasks: true, reminders: true, dependencies: true }
    });

    if (input.dependencyIds && input.dependencyIds.length > 0) {
      await this.assertNoCycles(created.id, input.dependencyIds);
    }

    return this.mapTask(created);
  }

  async updateTask(id: string, input: UpdateTaskInput): Promise<TaskDto | null> {
    const existing = await this.getTask(id);
    if (!existing) return null;

    if (input.dependencyIds !== undefined) {
      await this.assertNoCycles(id, input.dependencyIds);
    }

    const nextScheduled = input.scheduledFor !== undefined ? input.scheduledFor : existing.scheduledFor;
    const nextDeadline = input.deadline !== undefined ? input.deadline : existing.deadline;
    const nextOffset =
      input.reminderOffsetMinutes !== undefined
        ? input.reminderOffsetMinutes
        : existing.reminderOffsetMinutes;

    const shouldRefreshReminder =
      input.scheduledFor !== undefined ||
      input.deadline !== undefined ||
      input.reminderOffsetMinutes !== undefined ||
      input.remindAt !== undefined ||
      input.title !== undefined;

    const remindAt = shouldRefreshReminder
      ? computeReminderDate({
          scheduledFor: nextScheduled,
          deadline: nextDeadline,
          reminderOffsetMinutes: nextOffset,
          remindAt: input.remindAt
        })
      : null;

    const updated = await this.prisma.$transaction(async (tx) => {
      if (input.subtasks !== undefined) {
        await tx.subtask.deleteMany({ where: { taskId: id } });
      } else if (input.status === 'done') {
        await tx.subtask.updateMany({ where: { taskId: id }, data: { done: true } });
      }
      if (input.dependencyIds !== undefined) {
        await tx.taskDependency.deleteMany({ where: { taskId: id } });
      }
      if (shouldRefreshReminder) {
        await tx.reminder.deleteMany({ where: { taskId: id, dismissed: false } });
      }

      return tx.task.update({
        where: { id },
        data: {
          title: input.title ?? undefined,
          description: input.description !== undefined ? input.description : undefined,
          status: input.status ?? undefined,
          priority: input.priority ?? undefined,
          effortMinutes: input.effortMinutes !== undefined ? input.effortMinutes : undefined,
          timeSlot: input.timeSlot !== undefined ? input.timeSlot : undefined,
          scheduledFor:
            input.scheduledFor !== undefined
              ? input.scheduledFor
                ? new Date(input.scheduledFor)
                : null
              : undefined,
          deadline:
            input.deadline !== undefined
              ? input.deadline
                ? new Date(input.deadline)
                : null
              : undefined,
          reminderOffsetMinutes:
            input.reminderOffsetMinutes !== undefined ? input.reminderOffsetMinutes : undefined,
          subtasks:
            input.subtasks !== undefined
              ? {
                  create: input.subtasks.map((s, idx) => ({
                    title: s.title,
                    done: Boolean(s.done),
                    position: idx
                  }))
                }
              : undefined,
          dependencies:
            input.dependencyIds !== undefined
              ? {
                  create: input.dependencyIds.map((dependsOnId) => ({ dependsOnId }))
                }
              : undefined,
          reminders:
            shouldRefreshReminder && remindAt
              ? {
                  create: [
                    {
                      remindAt,
                      message: input.title ?? existing.title
                    }
                  ]
                }
              : undefined
        },
        include: { subtasks: true, reminders: true, dependencies: true }
      });
    });

    return this.mapTask(updated);
  }

  async deleteTask(id: string): Promise<boolean> {
    try {
      await this.prisma.task.delete({ where: { id } });
      return true;
    } catch {
      return false;
    }
  }

  async getSummary(): Promise<DashboardSummaryDto> {
    const active = await this.listTasks({ filter: 'all' });
    const todayTasks = await this.listTasks({ filter: 'today' });
    const todoActive = active.filter((t) => t.status === 'todo');
    const completedTasks = active.filter((t) => t.status === 'done').length;
    const totalMinutes = todoActive.reduce((sum, t) => sum + (t.effortMinutes ?? 0), 0);
    const withoutEstimateCount = todoActive.filter((t) => t.effortMinutes == null).length;
    const upcomingReminders = (await this.listReminders(true)).slice(0, 5);
    const recentCaptures = await this.listActivities(5);

    return {
      todayTasks: todayTasks.length > 0 ? todayTasks : active.slice(0, 6),
      totalTasks: todoActive.length,
      completedTasks,
      totalMinutes,
      withoutEstimateCount,
      conflictCount: findExistingOverlaps(todoActive),
      upcomingReminders,
      recentCaptures
    };
  }

  async listReminders(onlyPending = false): Promise<ReminderDto[]> {
    const rows = await this.prisma.reminder.findMany({
      where: onlyPending ? { dismissed: false, task: { status: 'todo' } } : undefined,
      include: { task: { select: { title: true } } },
      orderBy: { remindAt: 'asc' }
    });
    return rows.map((r) => ({
      id: r.id,
      taskId: r.taskId,
      taskTitle: r.task.title,
      remindAt: r.remindAt.toISOString(),
      message: r.message,
      fired: r.fired,
      dismissed: r.dismissed,
      createdAt: r.createdAt.toISOString()
    }));
  }

  async dismissReminder(id: string): Promise<ReminderDto | null> {
    try {
      const r = await this.prisma.reminder.update({
        where: { id },
        data: { dismissed: true },
        include: { task: { select: { title: true } } }
      });
      return {
        id: r.id,
        taskId: r.taskId,
        taskTitle: r.task.title,
        remindAt: r.remindAt.toISOString(),
        message: r.message,
        fired: r.fired,
        dismissed: r.dismissed,
        createdAt: r.createdAt.toISOString()
      };
    } catch {
      return null;
    }
  }

  async markReminderFired(id: string): Promise<ReminderDto | null> {
    try {
      const r = await this.prisma.reminder.update({
        where: { id },
        data: { fired: true },
        include: { task: { select: { title: true } } }
      });
      return {
        id: r.id,
        taskId: r.taskId,
        taskTitle: r.task.title,
        remindAt: r.remindAt.toISOString(),
        message: r.message,
        fired: r.fired,
        dismissed: r.dismissed,
        createdAt: r.createdAt.toISOString()
      };
    } catch {
      return null;
    }
  }

  async addActivity(entry: {
    type: string;
    summary: string;
    transcript?: string | null;
    payloadJson?: string | null;
  }): Promise<ActivityLogDto> {
    const row = await this.prisma.activityLog.create({
      data: {
        type: entry.type,
        summary: entry.summary,
        transcript: entry.transcript ?? null,
        payloadJson: entry.payloadJson ?? null
      }
    });
    return {
      id: row.id,
      type: row.type,
      summary: row.summary,
      transcript: row.transcript,
      createdAt: row.createdAt.toISOString()
    };
  }

  async listActivities(limit = 25): Promise<ActivityLogDto[]> {
    const rows = await this.prisma.activityLog.findMany({
      orderBy: { createdAt: 'desc' },
      take: limit
    });
    return rows.map((row) => ({
      id: row.id,
      type: row.type,
      summary: row.summary,
      transcript: row.transcript,
      createdAt: row.createdAt.toISOString()
    }));
  }

  async restoreTasksSnapshot(tasks: TaskDto[]): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await tx.taskDependency.deleteMany();
      await tx.reminder.deleteMany();
      await tx.subtask.deleteMany();
      await tx.task.deleteMany();

      for (const t of tasks) {
        await tx.task.create({
          data: {
            id: t.id,
            title: t.title,
            description: t.description,
            status: t.status,
            priority: t.priority,
            effortMinutes: t.effortMinutes,
            timeSlot: t.timeSlot,
            scheduledFor: t.scheduledFor ? new Date(t.scheduledFor) : null,
            deadline: t.deadline ? new Date(t.deadline) : null,
            reminderOffsetMinutes: t.reminderOffsetMinutes,
            createdAt: new Date(t.createdAt),
            subtasks: {
              create: t.subtasks.map((s) => ({
                id: s.id,
                title: s.title,
                done: s.done,
                position: s.position
              }))
            },
            reminders: {
              create: t.reminders.map((r) => ({
                id: r.id,
                remindAt: new Date(r.remindAt),
                message: r.message,
                fired: r.fired,
                dismissed: r.dismissed
              }))
            }
          }
        });
      }

      for (const t of tasks) {
        for (const depId of t.dependencyIds) {
          await tx.taskDependency.create({
            data: { taskId: t.id, dependsOnId: depId }
          });
        }
      }
    });
  }
}

export async function createTaskRepository(): Promise<TaskRepository> {
  const forceMemory = process.env.RUBI_STORAGE === 'memory' || process.env.NODE_ENV === 'test';
  if (!forceMemory && process.env.DATABASE_URL) {
    const prisma = new PrismaClient();
    const repo = new PrismaTaskRepository(prisma);
    try {
      await repo.init();
      return repo;
    } catch (err) {
      console.warn('[R.U.B.I.] PostgreSQL unreachable, falling back to in-memory repository:', (err as Error).message);
      await prisma.$disconnect().catch(() => {});
    }
  }
  const memoryRepo = new InMemoryTaskRepository();
  await memoryRepo.init();
  return memoryRepo;
}
