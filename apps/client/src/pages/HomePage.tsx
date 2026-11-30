import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Bell, Check, Clock, Mic, Square } from 'lucide-react';
import { toast } from 'sonner';
import {
  formatDurationMinutes,
  SAMPLE_VOICE_SENTENCE,
  MISSING_KEY_MESSAGE,
  type CycleCheckResult,
  type DashboardSummaryDto,
  type ModelsOverviewDto,
  type ProposedChange,
  type TaskDto
} from '@rubi/shared';
import { type AppRoute } from '../hooks/useRoute';
import {
  approveBatch,
  checkSchedule,
  dismissReminder,
  fetchDashboardSummary,
  fetchModels,
  understandTranscript,
  undoBatch,
  updateTask
} from '../lib/api';
import { useVoiceCapture } from '../hooks/useVoiceCapture';
import { DataRegion, type RegionState } from '../components/DataRegion';
import { ReviewPanel } from '../components/ReviewPanel';
import { isTextEntryTarget } from '../lib/a11y';

interface HomePageProps {
  onNavigate: (next: AppRoute) => void;
}

export function HomePage({ onNavigate }: HomePageProps): React.JSX.Element {
  const [summary, setSummary] = useState<DashboardSummaryDto | null>(null);
  const [modelsOverview, setModelsOverview] = useState<ModelsOverviewDto | null>(null);
  const [regionState, setRegionState] = useState<RegionState>('loading');
  const [errorMsg, setErrorMsg] = useState('');

  // Review state (Hard Rule 5: nothing from voice saves without review)
  const [reviewChanges, setReviewChanges] = useState<ProposedChange[] | null>(null);
  const [reviewCleaned, setReviewCleaned] = useState('');
  const [reviewEngine, setReviewEngine] = useState('Rules');
  const [reviewCycleCheck, setReviewCycleCheck] = useState<CycleCheckResult>({
    hasCycle: false,
    cyclePath: []
  });
  const [approving, setApproving] = useState(false);
  const [understandError, setUnderstandError] = useState<string | null>(null);
  const [understandMissingKey, setUnderstandMissingKey] = useState(false);
  const [pendingUndo, setPendingUndo] = useState<{ id: string; count: number } | null>(null);
  const [liveAnnouncement, setLiveAnnouncement] = useState('');
  const [focusedTaskId, setFocusedTaskId] = useState<string | null>(null);
  const [reviewConflictCount, setReviewConflictCount] = useState(0);
  const [reviewStatusMessage, setReviewStatusMessage] = useState('');
  const [reviewNotice, setReviewNotice] = useState('');
  const scheduleCheckTimer = useRef<number | null>(null);
  const reviewHeadingRef = useRef<HTMLHeadingElement | null>(null);
  const summaryRef = useRef<HTMLElement | null>(null);
  const hadReviewRef = useRef(false);

  const refreshScheduleCheck = useCallback((nextChanges: ProposedChange[]) => {
    if (scheduleCheckTimer.current != null) {
      window.clearTimeout(scheduleCheckTimer.current);
    }
    scheduleCheckTimer.current = window.setTimeout(() => {
      void checkSchedule(nextChanges)
        .then((res) => {
          // Preserve keep_both resolutions the server annotation may clear for other cases.
          const merged = res.changes.map((change) => {
            const prior = nextChanges.find((c) => c.id === change.id);
            if (prior?.resolution === 'keep_both') {
              return { ...change, resolution: 'keep_both' as const };
            }
            if (prior?.resolution === 'custom' || prior?.resolution === 'shift_next_free') {
              return { ...change, resolution: prior.resolution };
            }
            return change;
          });
          setReviewChanges(merged);
          setReviewCycleCheck(res.cycleCheck);
          const open = merged.filter(
            (change) => (change.conflicts?.length ?? 0) > 0 && change.resolution !== 'keep_both'
          ).length;
          setReviewConflictCount(open);
          setReviewStatusMessage(
            open === 0 ? 'No clashes left.' : `${open} time clash${open === 1 ? '' : 'es'}.`
          );
        })
        .catch((err) => toast.error((err as Error).message));
    }, 250);
  }, []);

  useEffect(() => {
    if (!pendingUndo) return;
    const timer = window.setTimeout(() => {
      setPendingUndo(null);
    }, 10_000);
    return () => window.clearTimeout(timer);
  }, [pendingUndo]);

  const handleUndo = useCallback(async (undoId: string) => {
    try {
      const res = await undoBatch(undoId);
      setSummary(res.summary);
      setRegionState(res.summary.todayTasks.length === 0 ? 'empty' : 'full');
      setPendingUndo(null);
      toast.success('Changes undone');
    } catch (err) {
      toast.error((err as Error).message);
      setPendingUndo(null);
    }
  }, []);

  const loadData = useCallback(async () => {
    setRegionState('loading');
    setErrorMsg('');
    try {
      const [sumData, modData] = await Promise.all([fetchDashboardSummary(), fetchModels()]);
      setSummary(sumData);
      setModelsOverview(modData);
      setRegionState(sumData.todayTasks.length === 0 ? 'empty' : 'full');
    } catch (err) {
      setErrorMsg((err as Error).message);
      setRegionState('error');
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  useEffect(() => {
    if (reviewChanges !== null && !hadReviewRef.current) {
      reviewHeadingRef.current?.focus();
    }
    hadReviewRef.current = reviewChanges !== null;
  }, [reviewChanges]);

  const focusSummary = useCallback((announcement: string) => {
    summaryRef.current?.focus();
    setLiveAnnouncement(announcement);
  }, []);

  const runUnderstanding = useCallback(
    async (text: string, confidence: number | null) => {
      const trimmed = text.trim();
      if (!trimmed) {
        setUnderstandError('No speech detected. Try again.');
        return;
      }

      setUnderstandError(null);
      setUnderstandMissingKey(false);
      voice.setPhase('understanding');

      try {
        const res = await understandTranscript({
          transcript: trimmed,
          confidence,
          language: modelsOverview?.activeStt?.language ?? 'hinglish'
        });

        if (res.commandAction?.type === 'show_tasks') {
          onNavigate('tasks');
          setLiveAnnouncement(res.commandAction.message || 'Showing your tasks.');
          return;
        }

        if (res.commandAction?.type === 'undo') {
          if (pendingUndo) {
            await handleUndo(pendingUndo.id);
            setLiveAnnouncement('Changes undone');
          } else {
            setLiveAnnouncement('Nothing to undo');
            toast.message('Nothing to undo');
          }
          return;
        }

        if (res.commandAction?.type === 'next_task') {
          const message = res.commandAction.message || 'No upcoming task.';
          setLiveAnnouncement(message);
          toast.message(message);
          if (res.commandAction.taskId) {
            setFocusedTaskId(res.commandAction.taskId);
            window.setTimeout(() => {
              document
                .querySelector(`[data-task-id="${res.commandAction?.taskId}"]`)
                ?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
            }, 50);
          }
          return;
        }

        if (res.changes.length === 0) {
          const message =
            res.commandAction?.message || 'No task changes found. Edit the text and try again.';
          setUnderstandError(message);
          setLiveAnnouncement(message);
          return;
        }

        setReviewCleaned(res.cleanedTranscript);
        setReviewEngine(res.engineUsed);
        setReviewNotice(res.notice?.message ?? '');
        setReviewChanges(res.changes);
        setReviewCycleCheck(res.cycleCheck);
        setReviewConflictCount(res.summary.conflictCount ?? 0);
        setReviewStatusMessage(
          (res.summary.conflictCount ?? 0) > 0
            ? `${res.summary.conflictCount} time clash${res.summary.conflictCount === 1 ? '' : 'es'}.`
            : ''
        );
      } catch (err) {
        const msg = (err as Error).message;
        if (msg === MISSING_KEY_MESSAGE) {
          setUnderstandMissingKey(true);
        }
        setUnderstandError(msg);
      } finally {
        voice.setPhase('ready');
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [modelsOverview, onNavigate, pendingUndo, handleUndo]
  );

  const voice = useVoiceCapture((capturedText, conf) => {
    // Never auto-process a shaky transcript (< 0.65 confidence): let user review/edit text first
    if (conf !== null && conf < 0.65) {
      setUnderstandError('Low confidence transcript. Edit the text below before reviewing.');
      return;
    }
    void runUnderstanding(capturedText, conf);
  });

  const handleMicToggle = useCallback((): void => {
    setUnderstandError(null);
    setUnderstandMissingKey(false);
    if (voice.phase === 'listening') {
      voice.stopListening();
      return;
    }
    const activeStt = modelsOverview?.activeStt ?? null;
    void voice.startListening(activeStt, activeStt?.language ?? 'hinglish');
  }, [modelsOverview?.activeStt, voice]);

  const handleApproveChanges = async (toApprove: ProposedChange[]): Promise<void> => {
    if (toApprove.length === 0) return;
    setApproving(true);
    try {
      const res = await approveBatch({
        changes: toApprove,
        transcript: reviewCleaned || voice.transcript
      });
      setSummary(res.summary);
      setRegionState(res.summary.todayTasks.length === 0 ? 'empty' : 'full');

      const approvedIds = new Set(toApprove.map((c) => c.id));
      setReviewChanges((prev) => {
        if (!prev) return null;
        const remaining = prev.filter((c) => !approvedIds.has(c.id));
        return remaining.length === 0 ? null : remaining;
      });

      if (toApprove.length === (reviewChanges?.length ?? 0)) {
        voice.setTranscript('');
      }
      focusSummary(
        `Saved ${res.appliedCount} change${res.appliedCount === 1 ? '' : 's'}. Total tasks ${res.summary.totalTasks}, total time ${formatDurationMinutes(res.summary.totalMinutes) || '0m'}`
      );
      if (res.undoId) {
        const currentUndoId = res.undoId;
        setPendingUndo({ id: currentUndoId, count: res.appliedCount });
        toast(`Saved ${res.appliedCount} change${res.appliedCount === 1 ? '' : 's'}`, {
          duration: 10_000,
          action: {
            label: 'Undo',
            onClick: () => {
              void handleUndo(currentUndoId);
            }
          }
        });
      }
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setApproving(false);
    }
  };

  const handleToggleTask = async (task: TaskDto): Promise<void> => {
    try {
      await updateTask(task.id, { status: task.status === 'done' ? 'todo' : 'done' });
      await loadData();
    } catch (err) {
      toast.error((err as Error).message);
    }
  };

  const handleDismissReminder = async (id: string): Promise<void> => {
    try {
      await dismissReminder(id);
      await loadData();
    } catch (err) {
      toast.error((err as Error).message);
    }
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      if (isTextEntryTarget(e.target)) return;
      if (e.altKey && (e.key === 'm' || e.key === 'M')) {
        e.preventDefault();
        handleMicToggle();
        return;
      }
      if (
        e.altKey &&
        e.key === 'Enter' &&
        reviewChanges &&
        reviewChanges.length > 0 &&
        !approving &&
        !reviewCycleCheck.hasCycle &&
        !reviewChanges.some((change) => change.needsChoice)
      ) {
        e.preventDefault();
        void handleApproveChanges(reviewChanges.filter((change) => change.action !== 'unclear'));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  const formattedElapsed = `${String(Math.floor(voice.elapsedSeconds / 60)).padStart(2, '0')}:${String(
    voice.elapsedSeconds % 60
  ).padStart(2, '0')}`;

  const phaseLabel =
    voice.phase === 'listening'
      ? 'Listening…'
      : voice.phase === 'transcribing'
        ? 'Transcribing…'
        : voice.phase === 'understanding'
          ? 'Understanding…'
          : 'Ready';

  const activeSttName =
    modelsOverview?.activeStt?.catalog.id === 'library-stt'
      ? modelsOverview.activeStt.model
      : modelsOverview?.activeStt?.catalog.name ?? 'Speech to text';
  const activeSttStatus = modelsOverview?.activeStt?.status ?? 'Needs key';
  const activeError = voice.error || understandError;
  const browserSpeechBlocked =
    Boolean(activeError) &&
    modelsOverview?.activeStt?.catalog.mode === 'browser' &&
    /unreachable|blocked|Cloud STT|configure a Cloud/i.test(activeError || '');
  const showOpenModelsForError =
    voice.missingKeyError ||
    understandMissingKey ||
    activeError === MISSING_KEY_MESSAGE ||
    browserSpeechBlocked;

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
        <div className="rubi-surface p-5 sm:p-6 space-y-4" data-tour="mic-control">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-5">
            <div className="flex items-center gap-4 min-w-0">
              <div className="relative flex items-center justify-center shrink-0">
                {voice.phase === 'listening' && (
                  <span
                    aria-hidden="true"
                    className="mic-breathe-ring absolute inset-0 rounded-full border-2 border-accent"
                  />
                )}
                <button
                  type="button"
                  onClick={handleMicToggle}
                  disabled={voice.phase === 'transcribing' || voice.phase === 'understanding'}
                  aria-label={voice.phase === 'listening' ? 'Stop recording' : 'Start recording'}
                  aria-pressed={voice.phase === 'listening'}
                  className="rubi-btn-primary relative z-10 h-control-lg w-control-lg rounded-full inline-flex items-center justify-center"
                >
                  {voice.phase === 'listening' ? (
                    <Square className="w-4 h-4 fill-current" aria-hidden={true} />
                  ) : (
                    <Mic className="w-5 h-5" aria-hidden={true} />
                  )}
                </button>
              </div>

              <div className="min-w-0 space-y-0.5">
                <div className="flex items-center gap-3">
                  <span className="text-token-sm font-medium text-ink">{phaseLabel}</span>
                  {voice.phase === 'listening' && (
                    <span className="text-token-xs text-accent tabular-nums">{formattedElapsed}</span>
                  )}
                </div>
                <p className="text-token-xs text-muted truncate">
                  {activeSttName} ({activeSttStatus})
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {voice.phase === 'listening' ? (
                <button
                  type="button"
                  onClick={() => voice.stopListening()}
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

          {/* Editable Transcript / Type-Instead Area */}
          <div className="space-y-2.5 pt-2 border-t border-hairline">
            <div className="flex items-center justify-between gap-2">
              <label htmlFor="voice-transcript-input" className="text-token-xs text-muted">
                Transcript
              </label>
              {voice.confidence !== null && (
                <span
                  className={`text-token-xs tabular-nums ${
                    voice.confidence < 0.65 ? 'text-warning' : 'text-muted'
                  }`}
                >
                  Confidence {Math.round(voice.confidence * 100)}%
                </span>
              )}
            </div>
            <textarea
              id="voice-transcript-input"
              rows={2}
              value={voice.transcript}
              onChange={(e) => voice.setTranscript(e.target.value)}
              placeholder={
                voice.phase === 'listening'
                  ? 'Still listening — text appears when you stop, or type here…'
                  : voice.phase === 'transcribing'
                    ? 'Turning speech into text…'
                    : 'Speak or type your tasks in English, Hindi, or Hinglish…'
              }
              className="rubi-input w-full p-3 text-token-sm"
            />
            {voice.phase === 'listening' && !voice.transcript.trim() && (
              <p className="text-token-xs text-muted">
                Streaming models may stay blank until you stop. That is normal — not a hang.
              </p>
            )}
            <div className="flex flex-wrap items-center justify-end gap-3">
              <button
                type="button"
                disabled={
                  voice.phase === 'listening' ||
                  voice.phase === 'transcribing' ||
                  voice.phase === 'understanding'
                }
                onClick={() => {
                  voice.setTranscript(SAMPLE_VOICE_SENTENCE);
                  void runUnderstanding(SAMPLE_VOICE_SENTENCE, null);
                }}
                className="rubi-btn-secondary h-control-sm px-4 text-token-sm"
              >
                Use sample sentence
              </button>
              <button
                type="button"
                data-tour="review-anchor"
                disabled={
                  !voice.transcript.trim() ||
                  voice.phase === 'listening' ||
                  voice.phase === 'transcribing' ||
                  voice.phase === 'understanding'
                }
                onClick={() => void runUnderstanding(voice.transcript, voice.confidence)}
                className="rubi-btn-primary h-control-sm px-4 text-token-sm"
              >
                {voice.phase === 'understanding' ? 'Understanding…' : 'Review your changes'}
              </button>
            </div>
          </div>
        </div>

        {/* Rule 3 Missing Key Alert or Calm Voice Error */}
        {activeError && (
          <div
            role="alert"
            className="rubi-surface p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-hairline-strong"
          >
            <p className="text-token-sm font-medium text-error">{activeError}</p>
            <div className="flex items-center gap-2 self-start sm:self-auto">
              {showOpenModelsForError ? (
                <button
                  type="button"
                  onClick={() => {
                    voice.clearError();
                    setUnderstandError(null);
                    setUnderstandMissingKey(false);
                    onNavigate('models');
                  }}
                  className="rubi-btn-primary h-control-sm px-4 text-token-sm"
                >
                  Open Models
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    voice.clearError();
                    setUnderstandError(null);
                  }}
                  className="rubi-btn-secondary h-control-sm px-4 text-token-sm"
                >
                  Try again
                </button>
              )}
            </div>
          </div>
        )}
      </section>

      <div
        role="status"
        aria-live="polite"
        className="absolute w-px h-px p-0 -m-px overflow-hidden whitespace-nowrap border-0"
        style={{ clip: 'rect(0, 0, 0, 0)' }}
      >
        {voice.phase === 'listening'
          ? 'Listening…'
          : voice.phase === 'transcribing'
            ? 'Transcribing…'
            : voice.phase === 'understanding'
              ? 'Understanding…'
              : null}
        {liveAnnouncement}
      </div>

      {/* 10-Second Undo Bar */}
      {pendingUndo && (
        <div
          role="status"
          className="rubi-surface p-4 flex items-center justify-between gap-3 border-accent"
        >
          <p className="text-token-sm text-ink">
            Saved {pendingUndo.count} change{pendingUndo.count === 1 ? '' : 's'}.
          </p>
          <button
            type="button"
            onClick={() => void handleUndo(pendingUndo.id)}
            className="rubi-btn-secondary h-control-sm px-4 text-token-sm"
          >
            Undo
          </button>
        </div>
      )}

      {/* Review Screen (Mandatory Approval Gate — Rule 5) */}
      {reviewChanges !== null && (
        <ReviewPanel
          ref={reviewHeadingRef}
          cleanedTranscript={reviewCleaned}
          engineUsed={reviewEngine}
          changes={reviewChanges}
          cycleCheck={reviewCycleCheck}
          approving={approving}
          conflictCount={reviewConflictCount}
          statusMessage={reviewStatusMessage}
          noticeMessage={reviewNotice}
          onUpdateChange={(id, patch) =>
            setReviewChanges((prev) => {
              if (!prev) return null;
              const next = prev.map((c) => (c.id === id ? { ...c, ...patch } : c));
              refreshScheduleCheck(next);
              return next;
            })
          }
          onRejectChange={(id) =>
            setReviewChanges((prev) => {
              if (!prev) return null;
              const next = prev.filter((c) => c.id !== id);
              if (next.length === 0) {
                setReviewConflictCount(0);
                setReviewStatusMessage('');
                setReviewNotice('');
                return null;
              }
              refreshScheduleCheck(next);
              return next;
            })
          }
          onApproveSingle={(change) => void handleApproveChanges([change])}
          onApproveAll={() =>
            void handleApproveChanges(reviewChanges.filter((change) => change.action !== 'unclear'))
          }
          onDiscardAll={() => {
            setReviewChanges(null);
            setReviewConflictCount(0);
            setReviewStatusMessage('');
            setReviewNotice('');
            focusSummary(
              `Discarded review. Total tasks ${summary?.totalTasks ?? 0}, total time ${formatDurationMinutes(summary?.totalMinutes ?? 0) || '0m'}`
            );
          }}
          onResolveConflict={(id, resolution, patch) => {
            setReviewChanges((prev) => {
              if (!prev) return null;
              const target = prev.find((c) => c.id === id);
              const next = prev.map((c) =>
                c.id === id
                  ? {
                      ...c,
                      ...patch,
                      resolution,
                      conflicts: resolution === 'keep_both' ? c.conflicts : undefined
                    }
                  : c
              );
              if (resolution === 'shift_next_free') {
                refreshScheduleCheck(next);
                const when = patch?.scheduledFor
                  ? new Date(patch.scheduledFor).toLocaleString('en-IN', {
                      hour: 'numeric',
                      minute: '2-digit'
                    })
                  : '';
                setReviewStatusMessage(
                  `${target?.title ?? 'Task'}${when ? ` moved to ${when}` : ' moved'}. Checking clashes…`
                );
              } else if (resolution === 'keep_both') {
                const open = next.filter(
                  (change) =>
                    (change.conflicts?.length ?? 0) > 0 && change.resolution !== 'keep_both'
                ).length;
                setReviewConflictCount(open);
                setReviewStatusMessage(
                  open === 0 ? 'No clashes left.' : `${open} time clash${open === 1 ? '' : 'es'}.`
                );
              }
              return next;
            });
          }}
        />
      )}

      {/* Summary Figures */}
      <section
        ref={summaryRef}
        tabIndex={-1}
        aria-label="Summary"
        data-tour="home-summary"
        className="grid grid-cols-2 sm:grid-cols-4 gap-4 border-y border-hairline py-5 outline-none"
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
            {summary ? formatDurationMinutes(summary.totalMinutes) || '0m' : '0m'}
          </p>
          {(summary?.withoutEstimateCount ?? 0) > 0 && (
            <p className="text-token-xs text-muted">
              · {summary?.withoutEstimateCount} without estimate
            </p>
          )}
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
        {(summary?.conflictCount ?? 0) > 0 && (
          <p className="sm:col-span-4 text-token-sm text-muted">
            <button
              type="button"
              className="text-accent hover:text-accent-strong underline-offset-2 hover:underline"
              onClick={() => onNavigate('tasks')}
            >
              {summary?.conflictCount} task{(summary?.conflictCount ?? 0) === 1 ? '' : 's'} clash in
              the next 7 days
            </button>
          </p>
        )}
      </section>

      {/* Main Content Split */}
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
            onRetry={() => void loadData()}
          >
            <div className="rubi-surface divide-y divide-hairline overflow-hidden">
              {(summary?.todayTasks ?? []).map((task) => {
                const done = task.status === 'done';
                return (
                  <div
                    key={task.id}
                    data-task-id={task.id}
                    tabIndex={focusedTaskId === task.id ? -1 : undefined}
                    className={`p-4 flex items-center justify-between gap-3 hover:bg-surface-muted transition-colors ${
                      focusedTaskId === task.id ? 'ring-2 ring-accent' : ''
                    }`}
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
                      aria-label={`Dismiss reminder for ${rem.taskTitle ?? 'task'}`}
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

          <section className="space-y-3">
            <h2 className="text-token-lg text-ink">Recent activity</h2>
            {summary && summary.recentCaptures.length > 0 ? (
              <div className="rubi-surface divide-y divide-hairline overflow-hidden">
                {summary.recentCaptures.map((act) => (
                  <div key={act.id} className="p-3.5 space-y-1">
                    <p className="text-token-sm text-ink">{act.summary}</p>
                    {act.transcript && (
                      <p className="text-token-xs text-muted line-clamp-2">{act.transcript}</p>
                    )}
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
