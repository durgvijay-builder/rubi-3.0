import {
  type ActivityLogDto,
  type CreateTaskInput,
  type DashboardSummaryDto,
  type DictionaryEntryDto,
  type LanguagePreference,
  type LibraryModelView,
  type ModelsOverviewDto,
  type ProposedChange,
  type ProviderJob,
  type ProviderStateDto,
  type ReminderDto,
  type TaskDto,
  type TaskPriority,
  type UnderstandResponseDto,
  type UpdateSettingsInput,
  type UpdateTaskInput,
  type UserSettingsDto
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

export async function fetchModels(): Promise<ModelsOverviewDto> {
  return requestJson<ModelsOverviewDto>('/api/models');
}

export async function discoverModels(url: string, apiKey?: string): Promise<string[]> {
  const search = new URLSearchParams({ url });
  if (apiKey) search.set('apiKey', apiKey);
  const data = await requestJson<{ ok: boolean; models: string[] }>(`/api/models/discover?${search.toString()}`);
  return data.models;
}

export async function connectProvider(input: {
  job: ProviderJob;
  providerId: string;
  apiKey?: string;
  baseUrl?: string;
  model?: string;
  language: LanguagePreference;
}): Promise<{ ok: boolean; message?: string; provider: ProviderStateDto; overview: ModelsOverviewDto }> {
  return requestJson('/api/models/connect', {
    method: 'POST',
    body: JSON.stringify(input)
  });
}

export async function useProvider(input: {
  job: ProviderJob;
  providerId: string;
  language?: LanguagePreference;
}): Promise<{ ok: boolean; provider: ProviderStateDto; overview: ModelsOverviewDto }> {
  return requestJson('/api/models/use', {
    method: 'POST',
    body: JSON.stringify(input)
  });
}

export async function fetchModelLibrary(): Promise<LibraryModelView[]> {
  const data = await requestJson<{ models: LibraryModelView[] }>('/api/models/library');
  return data.models;
}

export async function downloadLibraryModel(
  id: string
): Promise<{ models: LibraryModelView[] }> {
  return requestJson('/api/models/library/download', {
    method: 'POST',
    body: JSON.stringify({ id })
  });
}

export async function cancelLibraryDownload(id: string): Promise<{ models: LibraryModelView[] }> {
  return requestJson('/api/models/library/cancel', {
    method: 'POST',
    body: JSON.stringify({ id })
  });
}

export async function useLibraryModel(id: string): Promise<{
  overview: ModelsOverviewDto;
  models: LibraryModelView[];
  notice?: string | null;
}> {
  return requestJson('/api/models/library/use', {
    method: 'POST',
    body: JSON.stringify({ id })
  });
}

export const TRANSLATE_SPEECH_KEY = 'rubi.translateSpeech';

export function getTranslateSpeechPreference(): boolean {
  if (typeof window === 'undefined') return false;
  return window.localStorage.getItem(TRANSLATE_SPEECH_KEY) === '1';
}

export function setTranslateSpeechPreference(on: boolean): void {
  if (typeof window === 'undefined') return;
  window.localStorage.setItem(TRANSLATE_SPEECH_KEY, on ? '1' : '0');
}

export async function transcribeAudio(input: {
  audioBase64: string;
  mimeType: string;
  language?: LanguagePreference;
  translate?: boolean;
}): Promise<{ transcript: string; confidence: number | null; providerId: string; language: LanguagePreference }> {
  return requestJson('/api/voice/transcribe', {
    method: 'POST',
    body: JSON.stringify({
      ...input,
      translate: input.translate ?? getTranslateSpeechPreference()
    })
  });
}

export async function understandTranscript(input: {
  transcript: string;
  confidence?: number | null;
  language?: LanguagePreference;
}): Promise<UnderstandResponseDto> {
  return requestJson<UnderstandResponseDto>('/api/voice/understand', {
    method: 'POST',
    body: JSON.stringify(input)
  });
}

export async function approveBatch(input: {
  changes: ProposedChange[];
  transcript?: string;
}): Promise<{ ok: boolean; appliedCount: number; summary: DashboardSummaryDto; undoId?: string }> {
  return requestJson('/api/tasks/batch', {
    method: 'POST',
    body: JSON.stringify(input)
  });
}

export async function checkSchedule(changes: ProposedChange[]): Promise<{
  changes: ProposedChange[];
  summary: { totalTasks: number; totalMinutes: number; conflictCount?: number };
  cycleCheck: { hasCycle: boolean; cyclePath: string[] };
}> {
  return requestJson('/api/schedule/check', {
    method: 'POST',
    body: JSON.stringify({ changes })
  });
}

export async function fetchPendingReminders(): Promise<ReminderDto[]> {
  const data = await requestJson<{ reminders: ReminderDto[] }>('/api/reminders?pending=true');
  return data.reminders;
}

export async function markReminderFired(id: string): Promise<ReminderDto> {
  const data = await requestJson<{ reminder: ReminderDto }>(`/api/reminders/${id}/fired`, {
    method: 'PATCH'
  });
  return data.reminder;
}

export async function undoBatch(undoId: string): Promise<{ ok: boolean; summary: DashboardSummaryDto }> {
  return requestJson(`/api/tasks/undo/${undoId}`, { method: 'POST' });
}

export async function fetchDictionary(): Promise<DictionaryEntryDto[]> {
  const data = await requestJson<{ entries: DictionaryEntryDto[] }>('/api/dictionary');
  return data.entries;
}

export async function addDictionaryEntry(
  spoken: string,
  replacement: string
): Promise<DictionaryEntryDto> {
  const data = await requestJson<{ entry: DictionaryEntryDto }>('/api/dictionary', {
    method: 'POST',
    body: JSON.stringify({ spoken, replacement })
  });
  return data.entry;
}

export async function deleteDictionaryEntry(id: string): Promise<void> {
  await requestJson<{ deleted: boolean }>(`/api/dictionary/${id}`, {
    method: 'DELETE'
  });
}

export async function fetchActivityLog(limit = 25): Promise<ActivityLogDto[]> {
  const data = await requestJson<{ activities: ActivityLogDto[] }>(`/api/activity?limit=${limit}`);
  return data.activities;
}

export async function fetchSettings(): Promise<UserSettingsDto> {
  const data = await requestJson<{ settings: UserSettingsDto }>('/api/settings');
  return data.settings;
}

export async function updateSettings(input: UpdateSettingsInput): Promise<UserSettingsDto> {
  const data = await requestJson<{ settings: UserSettingsDto }>('/api/settings', {
    method: 'PATCH',
    body: JSON.stringify(input)
  });
  return data.settings;
}



