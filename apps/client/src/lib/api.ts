import {
  type CreateTaskInput,
  type DashboardSummaryDto,
  type ReminderDto,
  type TaskDto,
  type TaskPriority,
  type UpdateTaskInput
} from '@rubi/shared';

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {})
    }
  });
  const payload = (await response.json().catch(() => ({}))) as { error?: string } & T;
  if (!response.ok) {
    throw new Error(payload.error || `Request failed (${response.status})`);
  }
  return payload;
}

export async function fetchTasks(params?: {
  filter?: 'all' | 'today' | 'upcoming' | 'completed';
  priority?: TaskPriority | '';
  q?: string;
}): Promise<TaskDto[]> {
  const search = new URLSearchParams();
  if (params?.filter && params.filter !== 'all') search.set('filter', params.filter);
  if (params?.priority) search.set('priority', params.priority);
  if (params?.q && params.q.trim()) search.set('q', params.q.trim());
  const qs = search.toString();
  const data = await requestJson<{ tasks: TaskDto[] }>(`/api/tasks${qs ? `?${qs}` : ''}`);
  return data.tasks;
}

export async function fetchDashboardSummary(): Promise<DashboardSummaryDto> {
  return requestJson<DashboardSummaryDto>('/api/tasks/summary');
}

export async function createTask(input: CreateTaskInput): Promise<TaskDto> {
  const data = await requestJson<{ task: TaskDto }>('/api/tasks', {
    method: 'POST',
    body: JSON.stringify(input)
  });
  return data.task;
}

export async function updateTask(id: string, input: UpdateTaskInput): Promise<TaskDto> {
  const data = await requestJson<{ task: TaskDto }>(`/api/tasks/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(input)
  });
  return data.task;
}

export async function deleteTask(id: string): Promise<void> {
  await requestJson<{ deleted: boolean }>(`/api/tasks/${id}`, {
    method: 'DELETE'
  });
}

export async function dismissReminder(id: string): Promise<ReminderDto> {
  const data = await requestJson<{ reminder: ReminderDto }>(`/api/reminders/${id}/dismiss`, {
    method: 'PATCH'
  });
  return data.reminder;
}
