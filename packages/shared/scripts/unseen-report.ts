/**
 * Baseline / regression reporter for the 15 unseen Hinglish sentences.
 * Run after `pnpm --filter @rubi/shared build`:
 *   pnpm --filter @rubi/shared exec tsx scripts/unseen-report.ts
 * or: node --import tsx scripts/unseen-report.ts
 */
import {
  annotateConflicts,
  applySpokenReminders,
  cleanTranscript,
  extractProposedChangesWithRules,
  groundProposedChanges,
  limitEffortToSpokenWords,
  UNSEEN_REF,
  UNSEEN_SENTENCES,
  UNSEEN_TASKS
} from '../src/index.js';

function ist(iso: string | null | undefined): string {
  if (!iso) return '—';
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    weekday: 'short',
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  }).format(new Date(iso));
}

function summarizeCard(c: {
  action: string;
  badge: string;
  title: string;
  scheduledFor?: string | null;
  deadline?: string | null;
  remindAt?: string | null;
  reminderOffsetMinutes?: number | null;
  effortMinutes?: number | null;
  priority?: string;
  conflicts?: unknown[];
}): string {
  const bits = [`${c.badge}/${c.action} "${c.title}"`];
  if (c.scheduledFor) bits.push(`sched ${ist(c.scheduledFor)}`);
  if (c.deadline) bits.push(`due ${ist(c.deadline)}`);
  if (c.remindAt) bits.push(`remind ${ist(c.remindAt)}`);
  if (c.reminderOffsetMinutes != null) bits.push(`offset ${c.reminderOffsetMinutes}`);
  if (c.effortMinutes != null) bits.push(`effort ${c.effortMinutes}`);
  if (c.priority && c.priority !== 'medium') bits.push(`pri ${c.priority}`);
  if (c.conflicts?.length) bits.push(`clash×${c.conflicts.length}`);
  return bits.join(' · ');
}

const lines: string[] = [];
lines.push('Unseen baseline report');
lines.push(`REF=${UNSEEN_REF.toISOString()} tasks=${UNSEEN_TASKS.length}`);
lines.push('');

for (const row of UNSEEN_SENTENCES) {
  const cleaned = cleanTranscript(row.sentence, []);
  const extracted = extractProposedChangesWithRules(cleaned, UNSEEN_TASKS, UNSEEN_REF);
  let changes = limitEffortToSpokenWords(extracted.changes, cleaned);
  changes = groundProposedChanges(changes, cleaned, UNSEEN_TASKS);
  changes = applySpokenReminders(changes, cleaned, UNSEEN_REF, 30);
  const annotated = annotateConflicts(changes, UNSEEN_TASKS, UNSEEN_REF);
  changes = annotated.changes;

  const cmd = extracted.commandAction
    ? ` cmd=${extracted.commandAction.type}${extracted.commandAction.taskId ? `(${extracted.commandAction.taskId})` : ''}`
    : '';
  const cards =
    changes.length === 0
      ? '(no cards)'
      : changes.map(summarizeCard).join(' | ');
  const line = `#${row.id} → ${cards}${cmd}`;
  lines.push(line);
  console.log(line);
}

console.log('');
console.log('--- markdown ---');
console.log(lines.join('\n'));
