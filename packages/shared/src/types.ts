import { z } from 'zod';

export const TaskStatusSchema = z.enum(['todo', 'done', 'cancelled']);
export type TaskStatus = z.infer<typeof TaskStatusSchema>;

export const TaskPrioritySchema = z.enum(['low', 'medium', 'high', 'urgent']);
export type TaskPriority = z.infer<typeof TaskPrioritySchema>;

export const TimeSlotSchema = z.enum(['Morning', 'Afternoon', 'Evening', 'Night']);
export type TimeSlot = z.infer<typeof TimeSlotSchema>;

export const SubtaskInputSchema = z.object({
  id: z.string().optional(),
  title: z.string().trim().min(1).max(200),
  done: z.boolean().optional().default(false)
});

export const CreateTaskInputSchema = z.object({
  title: z.string().trim().min(1, 'Title is required').max(200),
  description: z.string().trim().max(2000).nullable().optional(),
  status: TaskStatusSchema.optional().default('todo'),
  priority: TaskPrioritySchema.optional().default('medium'),
  effortMinutes: z.number().int().min(5).max(1440).nullable().optional(),
  timeSlot: z.string().trim().max(40).nullable().optional(),
  scheduledFor: z.string().datetime({ offset: true }).nullable().optional(),
  deadline: z.string().datetime({ offset: true }).nullable().optional(),
  reminderOffsetMinutes: z.number().int().min(0).max(10080).nullable().optional(),
  remindAt: z.string().datetime({ offset: true }).nullable().optional(),
  subtasks: z.array(SubtaskInputSchema).optional().default([]),
  dependencyIds: z.array(z.string()).optional().default([])
});

export type CreateTaskInput = z.infer<typeof CreateTaskInputSchema>;

export const UpdateTaskInputSchema = CreateTaskInputSchema.partial();
export type UpdateTaskInput = z.infer<typeof UpdateTaskInputSchema>;

export interface SubtaskDto {
  id: string;
  taskId: string;
  title: string;
  done: boolean;
  position: number;
}

export interface ReminderDto {
  id: string;
  taskId: string;
  taskTitle?: string;
  remindAt: string;
  message: string;
  fired: boolean;
  dismissed: boolean;
  createdAt: string;
}

export interface TaskDto {
  id: string;
  title: string;
  description: string | null;
  status: TaskStatus;
  priority: TaskPriority;
  effortMinutes: number | null;
  timeSlot: string | null;
  scheduledFor: string | null;
  deadline: string | null;
  reminderOffsetMinutes: number | null;
  createdAt: string;
  updatedAt: string;
  subtasks: SubtaskDto[];
  reminders: ReminderDto[];
  dependencyIds: string[];
}

export interface ActivityLogDto {
  id: string;
  type: string;
  summary: string;
  transcript: string | null;
  createdAt: string;
}

export interface DictionaryEntryDto {
  id: string;
  spoken: string;
  replacement: string;
  createdAt: string;
}

export interface UserSettingsDto {
  theme: 'light' | 'dark' | 'system';
  language: 'english' | 'hindi' | 'hinglish';
  timezone: string;
  defaultReminderOffsetMinutes: number;
  tourCompleted: boolean;
}

export const UpdateSettingsInputSchema = z.object({
  theme: z.enum(['light', 'dark', 'system']).optional(),
  language: z.enum(['english', 'hindi', 'hinglish']).optional(),
  timezone: z.string().trim().min(1).max(80).optional(),
  defaultReminderOffsetMinutes: z.number().int().min(0).max(1440).optional(),
  tourCompleted: z.boolean().optional()
});

export type UpdateSettingsInput = z.infer<typeof UpdateSettingsInputSchema>;

export interface DashboardSummaryDto {
  todayTasks: TaskDto[];
  totalTasks: number;
  completedTasks: number;
  totalMinutes: number;
  /** Open tasks with no effortMinutes; omitted by older servers. */
  withoutEstimateCount?: number;
  /** Todo tasks overlapping another in the next 7 days. */
  conflictCount?: number;
  upcomingReminders: ReminderDto[];
  recentCaptures: ActivityLogDto[];
}

export const SAMPLE_VOICE_SENTENCE =
  'Aaj dost ka birthday hai, non-urgent tasks kal pe shift kar do. ML test next month hai, toh uski prep hata do. Maths for ML assignment add karo, kal raat 9 baje tak, do ghante ka kaam, do ghante pehle yaad dilana. DSA practice bhi add karo, ek ghanta.';

export function formatDurationMinutes(totalMinutes: number | null | undefined): string {
  if (totalMinutes == null) return 'Not set';
  const safe = Math.max(0, Math.round(totalMinutes));
  const hours = Math.floor(safe / 60);
  const mins = safe % 60;
  if (hours === 0) return `${mins}m`;
  if (mins === 0) return `${hours}h`;
  return `${hours}h ${String(mins).padStart(2, '0')}m`;
}

/** Sum of effortMinutes for open (todo) tasks; null effort counts as 0. */
export function sumOpenEffort(
  tasks: Array<{ status?: string | null; effortMinutes?: number | null }>
): number {
  return tasks
    .filter((task) => (task.status ?? 'todo') === 'todo')
    .reduce((sum, task) => sum + (task.effortMinutes ?? 0), 0);
}

/** Count of open tasks that have no effort estimate. */
export function countOpenWithoutEstimate(
  tasks: Array<{ status?: string | null; effortMinutes?: number | null }>
): number {
  return tasks.filter(
    (task) => (task.status ?? 'todo') === 'todo' && task.effortMinutes == null
  ).length;
}

export function maskApiKey(key: string | null | undefined): string | null {
  if (!key) return null;
  const trimmed = key.trim();
  if (trimmed.length <= 8) return '••••••••';
  return `${trimmed.slice(0, 4)}••••${trimmed.slice(-4)}`;
}
