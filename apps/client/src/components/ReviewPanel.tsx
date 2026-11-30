import React, { forwardRef, useState } from 'react';
import { motion } from 'motion/react';
import { AlertTriangle, Bell, Check, Clock, Pencil, X } from 'lucide-react';
import {
  formatDurationMinutes,
  stripFillerFromTitle,
  type CycleCheckResult,
  type ProposedChange,
  type TaskPriority
} from '@rubi/shared';

interface ReviewPanelProps {
  cleanedTranscript: string;
  engineUsed: string;
  changes: ProposedChange[];
  cycleCheck: CycleCheckResult;
  approving: boolean;
  conflictCount?: number;
  statusMessage?: string;
  noticeMessage?: string;
  onUpdateChange: (id: string, patch: Partial<ProposedChange>) => void;
  onRejectChange: (id: string) => void;
  onApproveSingle: (change: ProposedChange) => void;
  onApproveAll: () => void;
  onDiscardAll: () => void;
  onResolveConflict?: (
    id: string,
    resolution: NonNullable<ProposedChange['resolution']>,
    patch?: Partial<ProposedChange>
  ) => void;
  onPickCustomTime?: (id: string) => void;
}

function badgeClass(badge: ProposedChange['badge']): string {
  if (badge === 'New') return 'text-success border-success/30 bg-surface-muted';
  if (badge === 'Moved') return 'text-warning border-warning/30 bg-surface-muted';
  if (badge === 'Reminder') return 'text-accent border-accent/30 bg-surface-muted';
  if (badge === 'Done') return 'text-success border-success/30 bg-surface-muted';
  if (badge === 'Priority') return 'text-warning border-warning/30 bg-surface-muted';
  if (badge === 'Choose' || badge === 'Check') return 'text-muted border-hairline-strong bg-surface-muted';
  return 'text-error border-error/30 bg-surface-muted';
}

function formatClock(iso: string | null | undefined): string {
  if (!iso) return 'none';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'none';
  return d.toLocaleString('en-IN', {
    hour: 'numeric',
    minute: '2-digit',
    timeZone: 'Asia/Kolkata'
  });
}

function clashWindowLabel(change: ProposedChange, conflict: NonNullable<ProposedChange['conflicts']>[number]): string {
  if (conflict.kind === 'dependency_order') {
    return `Starts before '${conflict.withTitle}' ends (it depends on it)`;
  }
  const effortMin = change.effortMinutes ?? 30;
  const selfStart = change.scheduledFor;
  const selfEnd =
    selfStart != null
      ? new Date(Date.parse(selfStart) + effortMin * 60_000).toISOString()
      : null;
  const yours =
    selfStart != null
      ? `Your ${formatClock(selfStart)}–${formatClock(selfEnd)} overlaps `
      : '';
  return `${yours}${conflict.withTitle}, ${formatClock(conflict.withStart)}–${formatClock(conflict.withEnd)} (${conflict.overlapMinutes} min overlap)`;
}

function previousDiffLines(change: ProposedChange): string[] {
  const prev = change.previous;
  if (!prev) return [];
  const lines: string[] = [];
  if (
    prev.scheduledFor !== undefined &&
    (prev.scheduledFor ?? null) !== (change.scheduledFor ?? null)
  ) {
    lines.push(`${formatClock(prev.scheduledFor)} → ${formatClock(change.scheduledFor)}`);
  }
  if (prev.priority !== undefined && prev.priority !== change.priority) {
    lines.push(`Priority: ${capitalize(prev.priority)} → ${capitalize(change.priority ?? 'medium')}`);
  }
  if (
    prev.reminderOffsetMinutes !== undefined &&
    prev.reminderOffsetMinutes !== change.reminderOffsetMinutes
  ) {
    const from =
      prev.reminderOffsetMinutes == null ? 'none' : `${prev.reminderOffsetMinutes} min before`;
    const to =
      change.reminderOffsetMinutes == null
        ? 'none'
        : `${change.reminderOffsetMinutes} min before`;
    lines.push(`Reminder: ${from} → ${to}`);
  }
  if (prev.status !== undefined && prev.status !== change.status) {
    lines.push(`Status: ${prev.status} → ${change.status ?? 'todo'}`);
  }
  if (change.action === 'complete' || change.badge === 'Done') {
    lines.push('Mark as done');
  }
  if (change.action === 'remind' || change.badge === 'Reminder') {
    const offset = change.reminderOffsetMinutes ?? 0;
    lines.push(`Remind ${offset} min before (${formatClock(change.remindAt)})`);
  }
  return lines;
}

function capitalize(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

function formatIso(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('en-IN', {
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
    timeZone: 'Asia/Kolkata'
  });
}

function formatMoveTo(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('en-IN', {
    weekday: 'short',
    hour: 'numeric',
    minute: '2-digit',
    timeZone: 'Asia/Kolkata'
  });
}

function timeSlotFromIso(iso: string): string {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return 'Morning';
  const istMin = ((ms / 60_000 + 330) % 1440 + 1440) % 1440;
  const hour = Math.floor(istMin / 60);
  if (hour < 12) return 'Morning';
  if (hour < 17) return 'Afternoon';
  if (hour < 20) return 'Evening';
  return 'Night';
}

export const ReviewPanel = forwardRef<HTMLHeadingElement, ReviewPanelProps>(function ReviewPanel(
  {
    cleanedTranscript,
    engineUsed,
    changes,
    cycleCheck,
    approving,
    conflictCount: _conflictCount = 0,
    statusMessage = '',
    noticeMessage = '',
    onUpdateChange,
    onRejectChange,
    onApproveSingle,
    onApproveAll,
    onDiscardAll,
    onResolveConflict,
    onPickCustomTime
  },
  headingRef
): React.JSX.Element {
  const [editingId, setEditingId] = useState<string | null>(null);

  const [subtaskDraft, setSubtaskDraft] = useState('');
  const needsChoiceCount = changes.filter((change) => change.needsChoice).length;
  const approvableCount = changes.filter((change) => change.action !== 'unclear' && !change.needsChoice).length;
  const approveBlocked = approving || cycleCheck.hasCycle || needsChoiceCount > 0;
  const openConflicts = changes.filter(
    (change) => (change.conflicts?.length ?? 0) > 0 && change.resolution !== 'keep_both'
  ).length;

  return (
    <section
      aria-label="Review your changes"
      data-tour="review-panel"
      className="rubi-surface p-5 sm:p-6 space-y-5 border-hairline-strong"
    >
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-hairline pb-4">
        <div className="space-y-1 min-w-0">
          <h2 ref={headingRef} tabIndex={-1} className="text-token-xl text-ink outline-none">
            Review your changes
          </h2>
          <p className="text-token-xs text-muted truncate">
            {engineUsed}: {cleanedTranscript}
          </p>
          {noticeMessage ? (
            <p role="status" className="text-token-sm text-ink">
              {noticeMessage}
            </p>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-4 text-token-sm tabular-nums shrink-0">
          <span className="text-muted">
            Total tasks: <strong className="text-ink font-medium">{changes.length}</strong>
          </span>
          <span className="text-muted">
            Total time:{' '}
            <strong className="text-ink font-medium">
              {formatDurationMinutes(
                changes
                  .filter((change) => change.action !== 'delete')
                  .reduce((sum, change) => sum + (change.effortMinutes ?? 0), 0)
              ) || '0m'}
            </strong>
          </span>
          <div role="status" aria-live="polite" className="flex flex-wrap items-center gap-3">
            {openConflicts > 0 && (
              <span className="text-warning">
                {openConflicts} time clash{openConflicts === 1 ? '' : 'es'}
              </span>
            )}
            {statusMessage ? <span className="text-token-xs text-muted">{statusMessage}</span> : null}
          </div>
        </div>
      </div>

      {/* Dependency Cycle Blocker */}
      {cycleCheck.hasCycle && (
        <div
          role="alert"
          className="p-4 rounded-token-md bg-surface-muted border border-error text-token-sm text-error flex items-start gap-3"
        >
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden={true} />
          <p>
            Dependency cycle detected ({cycleCheck.cyclePath.join(' to ')}). Remove or edit the
            conflicting dependency before approving.
          </p>
        </div>
      )}

      {/* Proposed Change Cards (no card-inside-card: hairline list rows with motion entrance) */}
      {changes.length === 0 ? (
        <div className="py-6 text-center flex flex-col items-center gap-3">
          <div className="rounded-token-lg overflow-hidden bg-art-paper border border-hairline w-32 h-32">
            <img
              src="/media/nothing-to-review.webp"
              alt="Two blank paper cards resting across a teal ribbon"
              width={128}
              height={128}
              loading="lazy"
              className="w-full h-full object-cover block"
            />
          </div>
          <p className="text-token-sm text-muted">Nothing left to review.</p>
          <button
            type="button"
            onClick={onDiscardAll}
            className="rubi-btn-secondary h-control-sm px-4 text-token-sm"
          >
            Close
          </button>
        </div>
      ) : (
        <div className="divide-y divide-hairline border-y border-hairline">
          {changes.map((change, idx) => {
            const isEditing = editingId === change.id;
            return (
              <motion.div
                key={change.id}
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{
                  duration: 0.3,
                  delay: Math.min(idx * 0.05, 0.2),
                  ease: [0.22, 1, 0.36, 1]
                }}
                className="py-4 space-y-3"
              >
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                  <div className="space-y-1.5 min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`px-2 py-0.5 rounded-token-sm text-token-xs font-medium border ${badgeClass(
                          change.badge
                        )}`}
                      >
                        {change.badge}
                      </span>
                      <p className="text-token-base font-medium text-ink">{change.title}</p>
                    </div>
                    {change.action === 'unclear' && change.rawText && (
                      <p className="text-token-sm text-ink">{change.rawText}</p>
                    )}
                    {change.action === 'unclear' && change.reason && (
                      <p className="text-token-xs text-muted">{change.reason}</p>
                    )}
                    {change.description && change.action !== 'unclear' && (
                      <p className="text-token-sm text-muted">{change.description}</p>
                    )}
                    {(change.subtasks ?? []).length > 0 && (
                      <ul className="text-token-xs text-ink space-y-0.5">
                        {(change.subtasks ?? []).map((subtask) => (
                          <li key={subtask.title}>Subtask: {subtask.title}</li>
                        ))}
                      </ul>
                    )}

                    <div className={`flex flex-wrap items-center gap-x-4 gap-y-1 text-token-xs text-muted ${change.action === 'unclear' ? 'hidden' : ''}`}>
                      <span className="capitalize">{change.priority}</span>
                      <span className="inline-flex items-center gap-1 tabular-nums">
                        <Clock className="w-3.5 h-3.5" aria-hidden={true} />
                        {formatDurationMinutes(change.effortMinutes)}
                      </span>
                      {change.timeSlot && <span>{change.timeSlot}</span>}
                      {change.scheduledFor && <span>Scheduled {formatIso(change.scheduledFor)}</span>}
                      {change.deadline && <span>Due {formatIso(change.deadline)}</span>}
                      {(change.remindAt || change.reminderOffsetMinutes != null) && (
                        <span className="inline-flex items-center gap-1 text-accent tabular-nums">
                          <Bell className="w-3.5 h-3.5" aria-hidden={true} />
                          {change.remindAt
                            ? `Reminder ${formatIso(change.remindAt)}`
                            : `${change.reminderOffsetMinutes}m before`}
                        </span>
                      )}
                    </div>
                    {previousDiffLines(change).map((line) => (
                      <p key={line} className="text-token-xs text-ink">
                        {line}
                      </p>
                    ))}
                    {change.needsChoice && (
                      <div
                        role="radiogroup"
                        aria-label="Which task did you mean?"
                        className="mt-2 space-y-2"
                      >
                        {change.needsChoice.candidates.map((candidate) => (
                          <label
                            key={candidate.id}
                            className="flex items-center gap-2 text-token-sm text-ink"
                          >
                            <input
                              type="radio"
                              name={`choose-${change.id}`}
                              checked={change.targetTaskId === candidate.id}
                              onChange={() =>
                                onUpdateChange(change.id, {
                                  targetTaskId: candidate.id,
                                  targetTaskTitle: candidate.title,
                                  title: candidate.title,
                                  scheduledFor: candidate.scheduledFor,
                                  needsChoice: undefined,
                                  badge:
                                    change.action === 'delete'
                                      ? 'Removed'
                                      : change.action === 'complete'
                                        ? 'Done'
                                        : change.action === 'remind'
                                          ? 'Reminder'
                                          : change.editKind === 'priority'
                                            ? 'Priority'
                                            : 'Moved',
                                  previous: {
                                    scheduledFor: candidate.scheduledFor,
                                    priority: change.priority,
                                    reminderOffsetMinutes: change.reminderOffsetMinutes ?? null,
                                    status: 'todo'
                                  }
                                })
                              }
                            />
                            <span>
                              {candidate.title}
                              {candidate.scheduledFor
                                ? ` · ${formatIso(candidate.scheduledFor)}`
                                : ''}
                            </span>
                          </label>
                        ))}
                      </div>
                    )}
                    {(change.conflicts?.length ?? 0) > 0 && change.resolution === 'keep_both' && (
                      <p className="text-token-xs text-muted">Clash kept</p>
                    )}
                    {(change.conflicts?.length ?? 0) > 0 && change.resolution !== 'keep_both' && (
                      <div className="mt-2 space-y-2">
                        <div
                          id={`conflict-${change.id}`}
                          className="text-token-xs text-warning flex items-start gap-2"
                        >
                          <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden={true} />
                          <div className="space-y-1">
                            {change.conflicts?.map((conflict) => (
                              <p key={`${conflict.withTitle}-${conflict.withStart}`}>
                                {clashWindowLabel(change, conflict)}
                              </p>
                            ))}
                          </div>
                        </div>
                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            aria-describedby={`conflict-${change.id}`}
                            className="rubi-btn-secondary h-control-sm px-3 text-token-xs"
                            onClick={() => onResolveConflict?.(change.id, 'keep_both')}
                          >
                            Keep both
                          </button>
                          {change.suggestedStart ? (
                            <button
                              type="button"
                              aria-describedby={`conflict-${change.id}`}
                              className="rubi-btn-secondary h-control-sm px-3 text-token-xs"
                              onClick={() =>
                                onResolveConflict?.(change.id, 'shift_next_free', {
                                  scheduledFor: change.suggestedStart,
                                  timeSlot: timeSlotFromIso(change.suggestedStart!)
                                })
                              }
                            >
                              Move to {formatMoveTo(change.suggestedStart)}
                            </button>
                          ) : (
                            <span className="text-token-xs text-muted self-center">
                              No free slot in the next 7 days (8 AM–10 PM)
                            </span>
                          )}
                          <button
                            type="button"
                            aria-describedby={`conflict-${change.id}`}
                            className="rubi-btn-secondary h-control-sm px-3 text-token-xs"
                            onClick={() => {
                              setEditingId(change.id);
                              onPickCustomTime?.(change.id);
                              onUpdateChange(change.id, { resolution: 'custom' });
                            }}
                          >
                            Pick another time
                          </button>
                        </div>
                      </div>
                    )}
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {change.action === 'unclear' ? (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            const cleaned = stripFillerFromTitle(change.rawText ?? '').trim();
                            onUpdateChange(change.id, {
                              action: 'add',
                              badge: 'New',
                              title: cleaned || (change.rawText ?? '').trim() || change.title,
                              rawText: undefined,
                              targetTaskId: null,
                              targetTaskTitle: null
                            });
                            setEditingId(change.id);
                          }}
                          className="rubi-btn-secondary h-control-sm px-3 text-token-xs inline-flex items-center gap-1"
                        >
                          <Pencil className="w-3.5 h-3.5" aria-hidden={true} />
                          <span>Edit as new task</span>
                        </button>
                        <button
                          type="button"
                          disabled={approving}
                          onClick={() => onRejectChange(change.id)}
                          className="rubi-btn-secondary h-control-sm px-3 text-token-xs inline-flex items-center gap-1"
                        >
                          <X className="w-3.5 h-3.5" aria-hidden={true} />
                          <span>Dismiss</span>
                        </button>
                      </>
                    ) : (
                      <>
                    {change.action !== 'delete' && (
                      <button
                        type="button"
                        onClick={() => setEditingId(isEditing ? null : change.id)}
                        className="rubi-btn-secondary h-control-sm px-3 text-token-xs inline-flex items-center gap-1"
                      >
                        <Pencil className="w-3.5 h-3.5" aria-hidden={true} />
                        <span>Edit</span>
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={approving}
                      onClick={() => onRejectChange(change.id)}
                      className="rubi-btn-secondary h-control-sm px-3 text-token-xs inline-flex items-center gap-1"
                    >
                      <X className="w-3.5 h-3.5" aria-hidden={true} />
                      <span>Reject</span>
                    </button>
                    <button
                      type="button"
                      disabled={approveBlocked || Boolean(change.needsChoice)}
                      onClick={() => onApproveSingle(change)}
                      className="rubi-btn-primary h-control-sm px-3.5 text-token-xs inline-flex items-center gap-1"
                    >
                      <Check className="w-3.5 h-3.5" aria-hidden={true} />
                      <span>Approve</span>
                    </button>
                      </>
                    )}
                  </div>
                </div>

                {/* Inline Edit Form */}
                {isEditing && (
                  <div className="p-3.5 rounded-token-md bg-surface-muted border border-hairline grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div className="sm:col-span-3 space-y-1">
                      <label htmlFor={`edit-title-${change.id}`} className="text-token-xs text-muted block">
                        Title
                      </label>
                      <input
                        id={`edit-title-${change.id}`}
                        type="text"
                        value={change.title}
                        onChange={(e) => onUpdateChange(change.id, { title: e.target.value })}
                        className="rubi-input h-control-sm w-full px-3 text-token-sm"
                      />
                    </div>
                    <div className="space-y-1">
                      <label htmlFor={`edit-prio-${change.id}`} className="text-token-xs text-muted block">
                        Priority
                      </label>
                      <select
                        id={`edit-prio-${change.id}`}
                        value={change.priority}
                        onChange={(e) =>
                          onUpdateChange(change.id, { priority: e.target.value as TaskPriority })
                        }
                        className="rubi-input h-control-sm w-full px-2.5 text-token-sm"
                      >
                        <option value="low">Low</option>
                        <option value="medium">Medium</option>
                        <option value="high">High</option>
                        <option value="urgent">Urgent</option>
                      </select>
                    </div>
                    <div className="space-y-1">
                      <label htmlFor={`edit-effort-${change.id}`} className="text-token-xs text-muted block">
                        Effort (min)
                      </label>
                      <input
                        id={`edit-effort-${change.id}`}
                        type="number"
                        min={5}
                        max={1440}
                        step={5}
                        placeholder="Not set"
                        value={change.effortMinutes ?? ''}
                        onChange={(e) => {
                          const empty = e.target.value === '';
                          const clearFields = empty
                            ? Array.from(new Set([...(change.clearFields ?? []), 'effortMinutes' as const]))
                            : (change.clearFields ?? []).filter((f) => f !== 'effortMinutes');
                          onUpdateChange(change.id, {
                            effortMinutes: empty ? null : Math.max(5, Number(e.target.value) || 5),
                            clearFields
                          });
                        }}
                        className="rubi-input h-control-sm w-full px-2.5 text-token-sm tabular-nums"
                      />
                    </div>
                    <div className="sm:col-span-3 space-y-2">
                      <label className="text-token-xs text-muted block" htmlFor={`edit-subtask-${change.id}`}>
                        Subtasks
                      </label>
                      <div className="flex gap-2">
                        <input
                          id={`edit-subtask-${change.id}`}
                          type="text"
                          value={subtaskDraft}
                          placeholder="Add subtask"
                          onChange={(e) => setSubtaskDraft(e.target.value)}
                          className="rubi-input h-control-sm flex-1 px-3 text-token-sm"
                        />
                        <button
                          type="button"
                          className="rubi-btn-secondary h-control-sm px-3 text-token-xs"
                          onClick={() => {
                            const title = subtaskDraft.trim();
                            if (!title) return;
                            onUpdateChange(change.id, {
                              subtasks: [...(change.subtasks ?? []), { title, done: false }]
                            });
                            setSubtaskDraft('');
                          }}
                        >
                          Add
                        </button>
                      </div>
                    </div>
                    <div className="space-y-1">
                      <label htmlFor={`edit-rem-${change.id}`} className="text-token-xs text-muted block">
                        Reminder (min before)
                      </label>
                      <input
                        id={`edit-rem-${change.id}`}
                        type="number"
                        min={0}
                        max={1440}
                        value={change.reminderOffsetMinutes ?? ''}
                        onChange={(e) => {
                          const empty = e.target.value === '';
                          const clearFields = empty
                            ? Array.from(new Set([...(change.clearFields ?? []), 'reminder' as const]))
                            : (change.clearFields ?? []).filter((f) => f !== 'reminder');
                          onUpdateChange(change.id, {
                            reminderOffsetMinutes: empty ? null : Math.max(0, Number(e.target.value)),
                            clearFields
                          });
                        }}
                        className="rubi-input h-control-sm w-full px-2.5 text-token-sm tabular-nums"
                      />
                    </div>
                  </div>
                )}
              </motion.div>
            );
          })}
        </div>
      )}

      {/* Footer Actions */}
      {changes.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <button
            type="button"
            disabled={approving}
            onClick={onDiscardAll}
            className="rubi-btn-secondary h-control-md px-4 text-token-sm"
          >
            Reject
          </button>

          <button
            type="button"
            disabled={approveBlocked || approvableCount === 0}
            aria-describedby={needsChoiceCount > 0 ? 'review-choose-hint' : undefined}
            onClick={onApproveAll}
            className="rubi-btn-primary h-control-md px-5 text-token-sm"
          >
            {approving ? 'Saving…' : 'Approve all'}
          </button>
          {needsChoiceCount > 0 && (
            <p id="review-choose-hint" className="w-full text-token-xs text-muted">
              Pick a task for {needsChoiceCount} card{needsChoiceCount === 1 ? '' : 's'} first
            </p>
          )}
        </div>
      )}
    </section>
  );
});
