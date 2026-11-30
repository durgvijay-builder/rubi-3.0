import React, { useCallback, useEffect, useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { Bell, Check, Clock, Plus, Search, Trash2, X } from 'lucide-react';
import { toast } from 'sonner';
import {
  countOpenWithoutEstimate,
  findExistingClashPartners,
  formatDurationMinutes,
  sumOpenEffort,
  type CreateTaskInput,
  type TaskDto,
  type TaskPriority
} from '@rubi/shared';
import { createTask, deleteTask, fetchTasks, updateTask } from '../lib/api';
import { DataRegion, type RegionState } from '../components/DataRegion';

type TaskFilter = 'all' | 'today' | 'upcoming' | 'completed';

const FILTERS: Array<{ id: TaskFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'today', label: 'Today' },
  { id: 'upcoming', label: 'Upcoming' },
  { id: 'completed', label: 'Completed' }
];

const PRIORITIES: Array<{ id: TaskPriority; label: string }> = [
  { id: 'low', label: 'Low' },
  { id: 'medium', label: 'Medium' },
  { id: 'high', label: 'High' },
  { id: 'urgent', label: 'Urgent' }
];

function toLocalDateTimeInput(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(
    d.getMinutes()
  )}`;
}

function formatDeadline(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('en-IN', {
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit'
  });
}

function getInitialFilter(): TaskFilter {
  if (typeof window === 'undefined') return 'all';
  const f = new URLSearchParams(window.location.search).get('filter');
  if (f === 'today' || f === 'upcoming' || f === 'completed') return f;
  return 'all';
}

interface TaskFormState {
  title: string;
  description: string;
  priority: TaskPriority;
  effortMinutes: number | null;
  deadlineLocal: string;
  reminderOffsetMinutes: string;
  subtasks: Array<{ title: string; done: boolean }>;
  dependencyIds: string[];
}

function emptyFormState(): TaskFormState {
  return {
    title: '',
    description: '',
    priority: 'medium',
    effortMinutes: null,
    deadlineLocal: '',
    reminderOffsetMinutes: '',
    subtasks: [],
    dependencyIds: []
  };
}

function taskToFormState(task: TaskDto): TaskFormState {
  return {
    title: task.title,
    description: task.description ?? '',
    priority: task.priority,
    effortMinutes: task.effortMinutes,
    deadlineLocal: toLocalDateTimeInput(task.deadline ?? task.scheduledFor),
    reminderOffsetMinutes:
      task.reminderOffsetMinutes != null ? String(task.reminderOffsetMinutes) : '',
    subtasks: task.subtasks.map((s) => ({ title: s.title, done: s.done })),
    dependencyIds: task.dependencyIds
  };
}

export function TasksPage(): React.JSX.Element {
  const [filter, setFilter] = useState<TaskFilter>(getInitialFilter);
  const [priorityFilter, setPriorityFilter] = useState<TaskPriority | ''>('');
  const [searchQuery, setSearchQuery] = useState('');
  const [tasks, setTasks] = useState<TaskDto[]>([]);
  const [state, setState] = useState<RegionState>('loading');
  const [errorMsg, setErrorMsg] = useState<string>('');

  const [addOpen, setAddOpen] = useState(false);
  const [editingTask, setEditingTask] = useState<TaskDto | null>(null);
  const [form, setForm] = useState<TaskFormState>(emptyFormState);
  const [newSubtaskTitle, setNewSubtaskTitle] = useState('');
  const [saving, setSaving] = useState(false);

  const loadTasks = useCallback(async () => {
    setState('loading');
    setErrorMsg('');
    try {
      const list = await fetchTasks({
        filter,
        priority: priorityFilter,
        q: searchQuery
      });
      setTasks(list);
      setState(list.length === 0 ? 'empty' : 'full');
    } catch (err) {
      setErrorMsg((err as Error).message);
      setState('error');
    }
  }, [filter, priorityFilter, searchQuery]);

  useEffect(() => {
    void loadTasks();
  }, [loadTasks]);

  const handleFilterChange = (next: TaskFilter): void => {
    setFilter(next);
    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      if (next === 'all') url.searchParams.delete('filter');
      else url.searchParams.set('filter', next);
      window.history.replaceState({}, '', url.toString());
    }
  };

  const editTriggerRef = React.useRef<HTMLElement | null>(null);

  const openAddDialog = (): void => {
    editTriggerRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setForm(emptyFormState());
    setNewSubtaskTitle('');
    setAddOpen(true);
  };

  const openEditSheet = (task: TaskDto): void => {
    editTriggerRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setForm(taskToFormState(task));
    setNewSubtaskTitle('');
    setEditingTask(task);
  };

  const buildPayload = (): CreateTaskInput => {
    const deadlineIso = form.deadlineLocal ? new Date(form.deadlineLocal).toISOString() : null;
    const offset =
      form.reminderOffsetMinutes.trim() === '' ? null : Number(form.reminderOffsetMinutes);
    return {
      title: form.title.trim(),
      description: form.description.trim() || null,
      status: editingTask?.status ?? 'todo',
      priority: form.priority,
      effortMinutes:
        form.effortMinutes == null ? null : Math.max(5, Number(form.effortMinutes) || 5),
      timeSlot: null,
      scheduledFor: deadlineIso,
      deadline: deadlineIso,
      reminderOffsetMinutes: Number.isFinite(offset) ? offset : null,
      subtasks: form.subtasks.filter((s) => s.title.trim().length > 0),
      dependencyIds: form.dependencyIds
    };
  };

  const handleCreateSubmit = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault();
    if (!form.title.trim()) return;
    setSaving(true);
    try {
      await createTask(buildPayload());
      setAddOpen(false);
      await loadTasks();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const handleEditSubmit = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault();
    if (!editingTask || !form.title.trim()) return;
    setSaving(true);
    try {
      await updateTask(editingTask.id, buildPayload());
      setEditingTask(null);
      await loadTasks();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const handleToggleDone = async (task: TaskDto): Promise<void> => {
    try {
      const nextStatus = task.status === 'done' ? 'todo' : 'done';
      await updateTask(task.id, { status: nextStatus });
      await loadTasks();
    } catch (err) {
      toast.error((err as Error).message);
    }
  };

  const handleDelete = async (taskId: string): Promise<void> => {
    try {
      await deleteTask(taskId);
      setEditingTask(null);
      await loadTasks();
    } catch (err) {
      toast.error((err as Error).message);
    }
  };

  const addSubtaskToForm = (): void => {
    const clean = newSubtaskTitle.trim();
    if (!clean) return;
    setForm((prev) => ({
      ...prev,
      subtasks: [...prev.subtasks, { title: clean, done: false }]
    }));
    setNewSubtaskTitle('');
  };

  const activeTodo = tasks.filter((t) => t.status === 'todo');
  // Completed filter loads done tasks from the API; other filters load open todos.
  const headerTasks = filter === 'completed' ? tasks : activeTodo;
  const clashPartners = findExistingClashPartners(activeTodo);

  return (
    <div className="space-y-6 flex-1 flex flex-col">
      {/* Header Row */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1" data-tour="tasks-header">
          <h1 className="text-token-2xl sm:text-token-3xl text-ink">Tasks</h1>
          <div className="flex items-center gap-4 text-token-sm text-muted tabular-nums">
            <span>
              {filter === 'completed' ? 'Completed' : 'Total tasks'}: {headerTasks.length}
            </span>
            {filter !== 'completed' && (
              <span>
                Total time: {formatDurationMinutes(sumOpenEffort(activeTodo)) || '0m'}
                {countOpenWithoutEstimate(activeTodo) > 0
                  ? ` · ${countOpenWithoutEstimate(activeTodo)} without estimate`
                  : ''}
              </span>
            )}
          </div>
        </div>

        <button
          type="button"
          data-tour="tasks-add"
          onClick={openAddDialog}
          className="rubi-btn-primary h-control-md px-4 inline-flex items-center gap-2 text-token-sm self-start sm:self-auto"
        >
          <Plus className="w-4 h-4" aria-hidden={true} />
          <span>Add task</span>
        </button>
      </div>

      {/* Filter & Search Toolbar */}
      <div
        data-tour="tasks-filters"
        className="flex flex-col md:flex-row md:items-center justify-between gap-3 border-b border-hairline pb-4"
      >
        <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Task filters">
          {FILTERS.map((f) => {
            const active = filter === f.id;
            return (
              <button
                key={f.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => handleFilterChange(f.id)}
                className={`h-control-sm px-3.5 rounded-token-md text-token-sm whitespace-nowrap transition-colors ${
                  active
                    ? 'bg-surface text-accent border border-hairline shadow-card font-medium'
                    : 'text-muted hover:text-ink hover:bg-surface-strong border border-transparent'
                }`}
              >
                {f.label}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex-1 sm:w-56">
            <Search
              className="w-4 h-4 text-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden={true}
            />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search tasks"
              aria-label="Search tasks"
              className="rubi-input h-control-sm w-full pl-9 pr-3 text-token-sm"
            />
          </div>

          <select
            value={priorityFilter}
            onChange={(e) => setPriorityFilter(e.target.value as TaskPriority | '')}
            aria-label="Priority"
            className="rubi-input h-control-sm px-3 text-token-sm"
          >
            <option value="">All priorities</option>
            {PRIORITIES.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Tasks List */}
      <div data-tour="tasks-list">
      <DataRegion
        state={state}
        emptyMedia={
          <div className="rounded-token-lg overflow-hidden bg-art-paper border border-hairline w-36 h-36 mx-auto">
            <img
              src="/media/empty-tasks.webp"
              alt="Blank rounded checklist card on pale grey-green paper"
              width={144}
              height={144}
              loading="lazy"
              className="w-full h-full object-cover block"
            />
          </div>
        }
        emptyTitle="No tasks match this view"
        emptyDescription="Add a task manually or capture one by voice from Home."
        emptyAction={
          <button
            type="button"
            onClick={openAddDialog}
            className="rubi-btn-primary h-control-md px-4 text-token-sm"
          >
            Add task
          </button>
        }
        errorMessage={errorMsg}
        onRetry={() => void loadTasks()}
      >
        <div className="rubi-surface divide-y divide-hairline overflow-hidden">
          {tasks.map((task) => {
            const done = task.status === 'done';
            const completedSubtasks = task.subtasks.filter((s) => s.done).length;
            return (
              <div
                key={task.id}
                className="p-4 sm:px-5 flex items-start justify-between gap-4 hover:bg-surface-muted transition-colors"
              >
                <div className="flex items-start gap-3.5 min-w-0 flex-1">
                  <button
                    type="button"
                    onClick={() => void handleToggleDone(task)}
                    aria-label={done ? `Mark ${task.title} incomplete` : `Mark ${task.title} done`}
                    className={`mt-0.5 h-5 w-5 shrink-0 rounded-md border flex items-center justify-center transition-colors ${
                      done
                        ? 'bg-accent-fill border-accent-fill text-on-primary'
                        : 'border-hairline-strong bg-surface hover:border-accent'
                    }`}
                  >
                    {done && <Check className="w-3.5 h-3.5" aria-hidden={true} />}
                  </button>

                  <div className="min-w-0 flex-1 space-y-1">
                    <button
                      type="button"
                      onClick={() => openEditSheet(task)}
                      className={`text-left text-token-base font-medium block truncate max-w-full ${
                        done ? 'line-through text-muted' : 'text-ink hover:text-accent'
                      }`}
                    >
                      {task.title}
                    </button>

                    {task.description && (
                      <p className="text-token-sm text-muted line-clamp-1">{task.description}</p>
                    )}

                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-token-xs text-muted pt-0.5">
                      <span className="capitalize">{task.priority}</span>
                      <span className="inline-flex items-center gap-1 tabular-nums">
                        <Clock className="w-3.5 h-3.5" aria-hidden={true} />
                        {formatDurationMinutes(task.effortMinutes)}
                      </span>
                      {task.deadline && <span>{formatDeadline(task.deadline)}</span>}
                      {clashPartners.has(task.id) && (
                        <span
                          className="text-warning border border-warning/30 bg-surface-muted px-1.5 py-0.5 rounded-token-sm"
                          aria-label={`Time clash with ${clashPartners.get(task.id)}`}
                        >
                          Clash
                        </span>
                      )}
                      {task.reminders.some((r) => !r.dismissed) && (
                        <span className="inline-flex items-center gap-1 text-accent">
                          <Bell className="w-3.5 h-3.5" aria-hidden={true} />
                          Reminder {formatDeadline(task.reminders.find((r) => !r.dismissed)?.remindAt ?? null)}
                        </span>
                      )}
                      {task.subtasks.length > 0 && (
                        <span className="tabular-nums">
                          Subtasks {completedSubtasks}/{task.subtasks.length}
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => openEditSheet(task)}
                  className="rubi-btn-secondary h-control-sm px-3 text-token-xs shrink-0"
                >
                  Edit
                </button>
              </div>
            );
          })}
        </div>
      </DataRegion>
      </div>

      {/* Manual Add Task Dialog */}
      <Dialog.Root open={addOpen} onOpenChange={setAddOpen}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 bg-ink/30 backdrop-blur-[1px] z-40" />
          <Dialog.Content
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              editTriggerRef.current?.focus();
            }}
            className="fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-[calc(100%-2rem)] max-w-lg max-h-[90dvh] overflow-y-auto rubi-surface p-6 z-50 space-y-5"
          >
            <div className="flex items-center justify-between gap-4">
              <Dialog.Title className="text-token-lg text-ink">Add task</Dialog.Title>
              <Dialog.Close asChild>
                <button
                  type="button"
                  aria-label="Close"
                  className="h-9 w-9 inline-flex items-center justify-center rounded-token-sm text-muted hover:text-ink hover:bg-surface-strong"
                >
                  <X className="w-4 h-4" aria-hidden={true} />
                </button>
              </Dialog.Close>
            </div>

            <TaskFormFields
              form={form}
              setForm={setForm}
              allTasks={tasks}
              newSubtaskTitle={newSubtaskTitle}
              setNewSubtaskTitle={setNewSubtaskTitle}
              onAddSubtask={addSubtaskToForm}
              onSubmit={handleCreateSubmit}
              saving={saving}
              submitLabel="Save"
            />
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>

      {/* Edit Task Dialog (Centered Modal) */}
      <Dialog.Root open={Boolean(editingTask)} onOpenChange={(open) => !open && setEditingTask(null)}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 bg-ink/30 backdrop-blur-[1px] z-40" />
          <Dialog.Content
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              editTriggerRef.current?.focus();
            }}
            className="fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-[calc(100%-2rem)] max-w-lg max-h-[90dvh] overflow-y-auto rubi-surface p-6 z-50 space-y-5"
          >
            <div className="flex items-center justify-between gap-4">
              <Dialog.Title className="text-token-lg text-ink">Edit</Dialog.Title>
              <Dialog.Close asChild>
                <button
                  type="button"
                  aria-label="Close"
                  className="h-9 w-9 inline-flex items-center justify-center rounded-token-sm text-muted hover:text-ink hover:bg-surface-strong"
                >
                  <X className="w-4 h-4" aria-hidden={true} />
                </button>
              </Dialog.Close>
            </div>

            <TaskFormFields
              form={form}
              setForm={setForm}
              allTasks={tasks.filter((t) => t.id !== editingTask?.id)}
              newSubtaskTitle={newSubtaskTitle}
              setNewSubtaskTitle={setNewSubtaskTitle}
              onAddSubtask={addSubtaskToForm}
              onSubmit={handleEditSubmit}
              saving={saving}
              submitLabel="Save"
              onDelete={editingTask ? () => void handleDelete(editingTask.id) : undefined}
            />
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </div>
  );
}

function TaskFormFields({
  form,
  setForm,
  allTasks,
  newSubtaskTitle,
  setNewSubtaskTitle,
  onAddSubtask,
  onSubmit,
  saving,
  submitLabel,
  onDelete
}: {
  form: TaskFormState;
  setForm: React.Dispatch<React.SetStateAction<TaskFormState>>;
  allTasks: TaskDto[];
  newSubtaskTitle: string;
  setNewSubtaskTitle: (v: string) => void;
  onAddSubtask: () => void;
  onSubmit: (e: React.FormEvent) => Promise<void>;
  saving: boolean;
  submitLabel: string;
  onDelete?: () => void;
}): React.JSX.Element {
  return (
    <form onSubmit={(e) => void onSubmit(e)} className="space-y-4">
      <div className="space-y-1.5">
        <label htmlFor="task-title" className="text-token-sm text-ink block">
          Title
        </label>
        <input
          id="task-title"
          type="text"
          required
          value={form.title}
          onChange={(e) => setForm((p) => ({ ...p, title: e.target.value }))}
          className="rubi-input h-control-md w-full px-3 text-token-sm"
        />
      </div>

      <div className="space-y-1.5">
        <label htmlFor="task-desc" className="text-token-sm text-ink block">
          Description
        </label>
        <textarea
          id="task-desc"
          rows={2}
          value={form.description}
          onChange={(e) => setForm((p) => ({ ...p, description: e.target.value }))}
          className="rubi-input w-full p-3 text-token-sm"
        />
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div className="space-y-1.5">
          <label htmlFor="task-priority" className="text-token-sm text-ink block">
            Priority
          </label>
          <select
            id="task-priority"
            value={form.priority}
            onChange={(e) => setForm((p) => ({ ...p, priority: e.target.value as TaskPriority }))}
            className="rubi-input h-control-md w-full px-3 text-token-sm"
          >
            {PRIORITIES.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </select>
        </div>

        <div className="space-y-1.5">
          <label htmlFor="task-effort" className="text-token-sm text-ink block">
            Effort (minutes)
          </label>
          <input
            id="task-effort"
            type="number"
            min={5}
            max={1440}
            step={5}
            placeholder="Not set"
            value={form.effortMinutes ?? ''}
            onChange={(e) =>
              setForm((p) => ({
                ...p,
                effortMinutes: e.target.value === '' ? null : Number(e.target.value)
              }))
            }
            className="rubi-input h-control-md w-full px-3 text-token-sm tabular-nums"
          />
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div className="space-y-1.5">
          <label htmlFor="task-deadline" className="text-token-sm text-ink block">
            Deadline
          </label>
          <input
            id="task-deadline"
            type="datetime-local"
            value={form.deadlineLocal}
            onChange={(e) => setForm((p) => ({ ...p, deadlineLocal: e.target.value }))}
            className="rubi-input h-control-md w-full px-3 text-token-sm"
          />
        </div>

        <div className="space-y-1.5">
          <label htmlFor="task-reminder" className="text-token-sm text-ink block">
            Reminder before (min)
          </label>
          <input
            id="task-reminder"
            type="number"
            min={0}
            max={1440}
            value={form.reminderOffsetMinutes}
            onChange={(e) => setForm((p) => ({ ...p, reminderOffsetMinutes: e.target.value }))}
            className="rubi-input h-control-md w-full px-3 text-token-sm tabular-nums"
          />
        </div>
      </div>

      {/* Subtasks */}
      <div className="space-y-2 pt-1">
        <label htmlFor="new-subtask" className="text-token-sm text-ink block">
          Subtasks
        </label>
        <div className="flex gap-2">
          <input
            id="new-subtask"
            type="text"
            value={newSubtaskTitle}
            onChange={(e) => setNewSubtaskTitle(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                onAddSubtask();
              }
            }}
            placeholder="Add subtask"
            className="rubi-input h-control-sm flex-1 px-3 text-token-sm"
          />
          <button
            type="button"
            onClick={onAddSubtask}
            className="rubi-btn-secondary h-control-sm px-3 text-token-sm"
          >
            Add
          </button>
        </div>
        {form.subtasks.length > 0 && (
          <ul className="space-y-1.5">
            {form.subtasks.map((st, idx) => (
              <li
                key={`${st.title}-${idx}`}
                className="flex items-center justify-between gap-2 px-3 py-1.5 rounded-token-sm bg-surface-muted text-token-sm"
              >
                <label className="flex items-center gap-2 min-w-0 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={st.done}
                    onChange={() =>
                      setForm((p) => ({
                        ...p,
                        subtasks: p.subtasks.map((item, i) =>
                          i === idx ? { ...item, done: !item.done } : item
                        )
                      }))
                    }
                  />
                  <span className={st.done ? 'line-through text-muted' : 'text-ink'}>{st.title}</span>
                </label>
                <button
                  type="button"
                  aria-label="Remove subtask"
                  onClick={() =>
                    setForm((p) => ({
                      ...p,
                      subtasks: p.subtasks.filter((_, i) => i !== idx)
                    }))
                  }
                  className="text-muted hover:text-error"
                >
                  <X className="w-3.5 h-3.5" aria-hidden={true} />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Dependencies */}
      {allTasks.length > 0 && (
        <div className="space-y-1.5">
          <p className="text-token-sm text-ink">Depends on</p>
          <div className="max-h-28 overflow-y-auto space-y-1 rounded-token-md border border-hairline p-2 bg-surface-muted">
            {allTasks.map((t) => {
              const checked = form.dependencyIds.includes(t.id);
              return (
                <label key={t.id} className="flex items-center gap-2 text-token-xs text-body cursor-pointer">
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() =>
                      setForm((p) => ({
                        ...p,
                        dependencyIds: checked
                          ? p.dependencyIds.filter((id) => id !== t.id)
                          : [...p.dependencyIds, t.id]
                      }))
                    }
                  />
                  <span className="truncate">{t.title}</span>
                </label>
              );
            })}
          </div>
        </div>
      )}

      <div className="flex items-center justify-between gap-3 pt-3 border-t border-hairline">
        {onDelete ? (
          <button
            type="button"
            onClick={onDelete}
            className="h-control-md px-3 rounded-token-md text-token-sm text-error hover:bg-surface-strong inline-flex items-center gap-1.5"
          >
            <Trash2 className="w-4 h-4" aria-hidden={true} />
            <span>Delete</span>
          </button>
        ) : (
          <div />
        )}

        <button
          type="submit"
          disabled={saving || !form.title.trim()}
          className="rubi-btn-primary h-control-md px-5 text-token-sm"
        >
          {saving ? 'Saving…' : submitLabel}
        </button>
      </div>
    </form>
  );
}
