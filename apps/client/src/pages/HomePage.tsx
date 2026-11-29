import React, { useCallback, useEffect, useState } from 'react';
import { Bell, Check, Clock, Mic, Square } from 'lucide-react';
import { toast } from 'sonner';
import {
  formatDurationMinutes,
  MISSING_KEY_MESSAGE,
  SAMPLE_VOICE_SENTENCE,
  type DashboardSummaryDto,
  type TaskDto
} from '@rubi/shared';
import { type AppRoute } from '../hooks/useRoute';
import { dismissReminder, fetchDashboardSummary, updateTask } from '../lib/api';
import { DataRegion, type RegionState } from '../components/DataRegion';

interface HomePageProps {
  onNavigate: (next: AppRoute) => void;
}

type MicUiState = 'ready' | 'listening';

export function HomePage({ onNavigate }: HomePageProps): React.JSX.Element {
  const [micState, setMicState] = useState<MicUiState>('ready');
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [showKeyAlert, setShowKeyAlert] = useState(false);

  const [summary, setSummary] = useState<DashboardSummaryDto | null>(null);
  const [regionState, setRegionState] = useState<RegionState>('loading');
  const [errorMsg, setErrorMsg] = useState('');

  const loadSummary = useCallback(async () => {
    setRegionState('loading');
    setErrorMsg('');
    try {
      const data = await fetchDashboardSummary();
      setSummary(data);
      setRegionState(data.todayTasks.length === 0 ? 'empty' : 'full');
    } catch (err) {
      setErrorMsg((err as Error).message);
      setRegionState('error');
    }
  }, []);

  useEffect(() => {
    void loadSummary();
  }, [loadSummary]);

  useEffect(() => {
    if (micState !== 'listening') {
      setElapsedSeconds(0);
      return;
    }
    const timer = window.setInterval(() => {
      setElapsedSeconds((prev) => prev + 1);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [micState]);

  const handleMicToggle = (): void => {
    if (micState === 'ready') {
      setShowKeyAlert(true);
      setMicState('listening');
    } else {
      setMicState('ready');
    }
  };

  const handleToggleTask = async (task: TaskDto): Promise<void> => {
    try {
      await updateTask(task.id, { status: task.status === 'done' ? 'todo' : 'done' });
      await loadSummary();
    } catch (err) {
      toast.error((err as Error).message);
    }
  };

  const handleDismissReminder = async (id: string): Promise<void> => {
    try {
      await dismissReminder(id);
      await loadSummary();
    } catch (err) {
      toast.error((err as Error).message);
    }
  };

  const formattedElapsed = `${String(Math.floor(elapsedSeconds / 60)).padStart(2, '0')}:${String(
    elapsedSeconds % 60
  ).padStart(2, '0')}`;

  return (
    <div className="space-y-8 flex-1 flex flex-col">
      {/* Feature Banner (Single Instrument Serif headline) */}
      <section className="space-y-5">
        <div className="space-y-2 max-w-2xl">
          <h1 className="banner-serif text-token-3xl sm:text-token-banner text-ink">
            Speak your tasks. Review before saving.
          </h1>
          <p className="text-token-sm sm:text-token-base text-muted">
            English, Hindi, and Hinglish speech to text. Nothing saves without approval.
          </p>
        </div>

        {/* Voice Capture Surface */}
        <div className="rubi-surface p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-5">
          <div className="flex items-center gap-4 min-w-0">
            <div className="relative flex items-center justify-center shrink-0">
              {micState === 'listening' && (
                <span
                  aria-hidden="true"
                  className="mic-breathe-ring absolute inset-0 rounded-full border-2 border-accent"
                />
              )}
              <button
                type="button"
                onClick={handleMicToggle}
                aria-label={micState === 'listening' ? 'Stop' : 'Ready'}
                className="rubi-btn-primary relative z-10 h-control-lg w-control-lg rounded-full inline-flex items-center justify-center"
              >
                {micState === 'listening' ? (
                  <Square className="w-4 h-4 fill-current" aria-hidden={true} />
                ) : (
                  <Mic className="w-5 h-5" aria-hidden={true} />
                )}
              </button>
            </div>

            <div className="min-w-0 space-y-0.5">
              <div className="flex items-center gap-3">
                <span className="text-token-sm font-medium text-ink">
                  {micState === 'listening' ? 'Listening…' : 'Ready'}
                </span>
                {micState === 'listening' && (
                  <span className="text-token-xs text-accent tabular-nums">{formattedElapsed}</span>
                )}
              </div>
              <p className="text-token-xs text-muted truncate">{SAMPLE_VOICE_SENTENCE}</p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {micState === 'listening' ? (
              <button
                type="button"
                onClick={() => setMicState('ready')}
                className="rubi-btn-secondary h-control-md px-4 text-token-sm"
              >
                Stop
              </button>
            ) : (
              <button
                type="button"
                onClick={() => onNavigate('models')}
                className="rubi-btn-secondary h-control-md px-4 text-token-sm"
              >
                Open Models
              </button>
            )}
          </div>
        </div>

        {/* Rule 3 Missing Key Alert */}
        {showKeyAlert && (
          <div
            role="alert"
            className="rubi-surface p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-hairline-strong"
          >
            <p className="text-token-sm font-medium text-error">{MISSING_KEY_MESSAGE}</p>
            <button
              type="button"
              onClick={() => {
                setShowKeyAlert(false);
                setMicState('ready');
                onNavigate('models');
              }}
              className="rubi-btn-primary h-control-sm px-4 text-token-sm self-start sm:self-auto"
            >
              Open Models
            </button>
          </div>
        )}
      </section>

      {/* Summary Figures */}
      <section
        aria-label="Summary"
        className="grid grid-cols-2 sm:grid-cols-4 gap-4 border-y border-hairline py-5"
      >
        <div className="space-y-1">
          <p className="text-token-xs text-muted">Total tasks</p>
          <p className="text-token-2xl font-medium text-ink tabular-nums">
            {summary ? summary.totalTasks : 0}
          </p>
        </div>
        <div className="space-y-1">
          <p className="text-token-xs text-muted">Total time</p>
          <p className="text-token-2xl font-medium text-ink tabular-nums">
            {summary ? formatDurationMinutes(summary.totalMinutes) : '0m'}
          </p>
        </div>
        <div className="space-y-1">
          <p className="text-token-xs text-muted">Reminders</p>
          <p className="text-token-2xl font-medium text-ink tabular-nums">
            {summary ? summary.upcomingReminders.length : 0}
          </p>
        </div>
        <div className="space-y-1">
          <p className="text-token-xs text-muted">Timezone</p>
          <p className="text-token-sm font-medium text-ink pt-2">Asia/Kolkata</p>
        </div>
      </section>

      {/* Main Content Split: Today's Tasks + Reminders & Recent Captures */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 flex-1">
        <section className="lg:col-span-7 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-token-lg text-ink">Tasks</h2>
            <button
              type="button"
              onClick={() => onNavigate('tasks')}
              className="text-token-sm text-accent hover:text-accent-strong transition-colors whitespace-nowrap"
            >
              View all
            </button>
          </div>

          <DataRegion
            state={regionState}
            emptyTitle="No tasks yet"
            emptyDescription="Open Tasks to add a task or capture one by voice."
            emptyAction={
              <button
                type="button"
                onClick={() => onNavigate('tasks')}
                className="rubi-btn-primary h-control-md px-4 text-token-sm"
              >
                Tasks
              </button>
            }
            errorMessage={errorMsg}
            onRetry={() => void loadSummary()}
          >
            <div className="rubi-surface divide-y divide-hairline overflow-hidden">
              {(summary?.todayTasks ?? []).map((task) => {
                const done = task.status === 'done';
                return (
                  <div
                    key={task.id}
                    className="p-4 flex items-center justify-between gap-3 hover:bg-surface-muted transition-colors"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <button
                        type="button"
                        onClick={() => void handleToggleTask(task)}
                        aria-label={done ? `Mark ${task.title} incomplete` : `Mark ${task.title} done`}
                        className={`h-5 w-5 shrink-0 rounded-md border flex items-center justify-center transition-colors ${
                          done
                            ? 'bg-accent-fill border-accent-fill text-on-primary'
                            : 'border-hairline-strong bg-surface hover:border-accent'
                        }`}
                      >
                        {done && <Check className="w-3.5 h-3.5" aria-hidden={true} />}
                      </button>
                      <div className="min-w-0">
                        <p className={`text-token-sm font-medium truncate ${done ? 'line-through text-muted' : 'text-ink'}`}>
                          {task.title}
                        </p>
                        <p className="text-token-xs text-muted capitalize">
                          {task.priority}
                          {task.timeSlot ? `, ${task.timeSlot}` : ''}
                        </p>
                      </div>
                    </div>

                    <span className="text-token-xs text-muted inline-flex items-center gap-1 shrink-0 tabular-nums">
                      <Clock className="w-3.5 h-3.5" aria-hidden={true} />
                      {formatDurationMinutes(task.effortMinutes)}
                    </span>
                  </div>
                );
              })}
            </div>
          </DataRegion>
        </section>

        <aside className="lg:col-span-5 space-y-6">
          {/* Upcoming Reminders */}
          <section className="space-y-3">
            <h2 className="text-token-lg text-ink">Reminders</h2>
            {summary && summary.upcomingReminders.length > 0 ? (
              <div className="rubi-surface divide-y divide-hairline overflow-hidden">
                {summary.upcomingReminders.map((rem) => (
                  <div key={rem.id} className="p-3.5 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <Bell className="w-4 h-4 text-accent shrink-0" aria-hidden={true} />
                      <div className="min-w-0">
                        <p className="text-token-sm text-ink truncate">{rem.message}</p>
                        <p className="text-token-xs text-muted">
                          {new Date(rem.remindAt).toLocaleString('en-IN', {
                            day: 'numeric',
                            month: 'short',
                            hour: 'numeric',
                            minute: '2-digit'
                          })}
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleDismissReminder(rem.id)}
                      className="text-token-xs text-muted hover:text-ink whitespace-nowrap"
                    >
                      Dismiss
                    </button>
                  </div>
                ))}
              </div>
            ) : (
              <div className="rubi-surface p-4 text-token-sm text-muted">No upcoming reminders.</div>
            )}
          </section>

          {/* Recent Activity */}
          <section className="space-y-3">
            <h2 className="text-token-lg text-ink">Recent activity</h2>
            {summary && summary.recentCaptures.length > 0 ? (
              <div className="rubi-surface divide-y divide-hairline overflow-hidden">
                {summary.recentCaptures.map((act) => (
                  <div key={act.id} className="p-3.5 space-y-0.5">
                    <p className="text-token-sm text-ink">{act.summary}</p>
                    <p className="text-token-xs text-muted">
                      {new Date(act.createdAt).toLocaleTimeString('en-IN', {
                        hour: 'numeric',
                        minute: '2-digit'
                      })}
                    </p>
                  </div>
                ))}
              </div>
            ) : (
              <div className="rubi-surface p-4 text-token-sm text-muted">
                No recent captures yet.
              </div>
            )}
          </section>
        </aside>
      </div>
    </div>
  );
}
