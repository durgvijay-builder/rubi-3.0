import { describe, expect, it } from 'vitest';
import {
  annotateConflicts,
  cleanTranscript,
  extractProposedChangesWithRules,
  type ProposedChange
} from './index.js';
import { UNSEEN_JUNK_GUARDS, UNSEEN_REF, UNSEEN_SENTENCES, UNSEEN_TASKS } from './fixtures/unseen.js';

function ist(iso: string | null | undefined): string {
  if (!iso) return '';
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

function istHour(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    hourCycle: 'h23'
  }).formatToParts(new Date(iso));
  const hour = parts.find((part) => part.type === 'hour')?.value;
  return hour == null ? null : Number(hour);
}

function parse(sentence: string) {
  const cleaned = cleanTranscript(sentence, []);
  return extractProposedChangesWithRules(cleaned, UNSEEN_TASKS, UNSEEN_REF);
}

function real(changes: ProposedChange[]): ProposedChange[] {
  return changes.filter((change) => change.action !== 'unclear');
}

describe('unseen Hinglish sentences', () => {
  it('lists the fifteen brief sentences', () => {
    expect(UNSEEN_SENTENCES).toHaveLength(15);
    expect(UNSEEN_JUNK_GUARDS).toHaveLength(5);
  });

  it('1 adds Physics revision on Wednesday at 19:00', () => {
    const { changes } = parse(UNSEEN_SENTENCES[0]!.sentence);
    const added = real(changes).filter((change) => change.action === 'add');
    expect(added).toHaveLength(1);
    expect(added[0]?.title.toLowerCase()).toContain('physics revision');
    expect(ist(added[0]?.scheduledFor)).toContain('02 Dec');
    expect(ist(added[0]?.scheduledFor)).toContain('19:00');
  });

  it('2 moves DBMS assignment to Thursday at 17:00', () => {
    const { changes } = parse(UNSEEN_SENTENCES[1]!.sentence);
    const cards = real(changes);
    expect(cards.some((change) => change.action === 'add')).toBe(false);
    const dbms = cards.find((change) => change.targetTaskId === 't2');
    expect(dbms).toBeDefined();
    expect(dbms?.action === 'reschedule' || dbms?.action === 'update').toBe(true);
    const when = dbms?.scheduledFor ?? dbms?.deadline;
    expect(ist(when)).toContain('03 Dec');
    expect(ist(when)).toContain('17:00');
  });

  it('3 shifts Gym to Thursday 19:00 and reminds Lab an hour ahead', () => {
    const { changes } = parse(UNSEEN_SENTENCES[2]!.sentence);
    const cards = real(changes);
    const gym = cards.find((change) => change.targetTaskId === 't3');
    expect(gym?.action).toBe('reschedule');
    expect(ist(gym?.scheduledFor)).toContain('03 Dec');
    expect(ist(gym?.scheduledFor)).toContain('19:00');
    const lab = cards.find((change) => change.targetTaskId === 't1');
    expect(lab?.action).toBe('remind');
    expect(lab?.reminderOffsetMinutes).toBe(60);
  });

  it('4 adds a Rahul call at 15:00 and Market later that Wednesday', () => {
    const { changes } = parse(UNSEEN_SENTENCES[3]!.sentence);
    const cards = real(changes).filter((change) => change.action === 'add');
    const rahul = cards.find((change) => /rahul/i.test(change.title));
    const market = cards.find((change) => /market/i.test(change.title));
    expect(rahul).toBeDefined();
    expect(ist(rahul?.scheduledFor)).toContain('02 Dec');
    expect(ist(rahul?.scheduledFor)).toContain('15:00');
    expect(market).toBeDefined();
    expect(ist(market?.scheduledFor ?? market?.deadline)).toContain('02 Dec');
    const hour = istHour(market?.scheduledFor);
    if (hour != null) expect(hour).toBeGreaterThanOrEqual(15);
  });

  it('5 adds Room on Sunday and a Saturday-night reminder', () => {
    const { changes } = parse(UNSEEN_SENTENCES[4]!.sentence);
    const cards = real(changes);
    expect(cards).toHaveLength(1);
    expect(cards[0]?.title.toLowerCase()).toContain('room');
    expect(ist(cards[0]?.scheduledFor)).toContain('06 Dec');
    expect(ist(cards[0]?.remindAt)).toContain('05 Dec');
    expect(ist(cards[0]?.remindAt)).toContain('21:00');
    expect(cards.every((change) => change.targetTaskId == null)).toBe(true);
  });

  it('6 adds OS notes due Thursday and moves Gym to 20:00', () => {
    const { changes } = parse(UNSEEN_SENTENCES[5]!.sentence);
    const cards = real(changes);
    const notes = cards.find((change) => /os notes/i.test(change.title));
    expect(notes?.action).toBe('add');
    expect(ist(notes?.deadline ?? notes?.scheduledFor)).toContain('03 Dec');
    const gym = cards.find((change) => change.targetTaskId === 't3');
    expect(gym?.action).toBe('reschedule');
    expect(ist(gym?.scheduledFor)).toContain('01 Dec');
    expect(ist(gym?.scheduledFor)).toContain('20:00');
  });

  it('7 completes DBMS without moving it', () => {
    const { changes } = parse(UNSEEN_SENTENCES[6]!.sentence);
    const cards = real(changes);
    expect(cards).toHaveLength(1);
    expect(cards[0]?.action).toBe('complete');
    expect(cards[0]?.targetTaskId).toBe('t2');
    expect(cards[0]?.scheduledFor).toBe(UNSEEN_TASKS[1]?.scheduledFor);
  });

  it('8 sets Lab record to high priority only', () => {
    const { changes } = parse(UNSEEN_SENTENCES[7]!.sentence);
    const cards = real(changes);
    expect(cards).toHaveLength(1);
    expect(cards[0]?.targetTaskId).toBe('t1');
    expect(cards[0]?.priority).toBe('high');
    expect(cards[0]?.badge).toBe('Priority');
  });

  it('9 adds Medicine Wednesday at 08:00 with a reminder', () => {
    const { changes } = parse(UNSEEN_SENTENCES[8]!.sentence);
    const cards = real(changes);
    expect(cards).toHaveLength(1);
    expect(cards[0]?.action).toBe('add');
    expect(cards[0]?.title.toLowerCase()).toContain('medicine');
    expect(ist(cards[0]?.scheduledFor)).toContain('02 Dec');
    expect(ist(cards[0]?.scheduledFor)).toContain('08:00');
    const reminded = cards[0]?.remindAt ?? cards[0]?.scheduledFor;
    expect(ist(reminded)).toContain('08:00');
  });

  it('10 answers next task with no cards', () => {
    const result = parse(UNSEEN_SENTENCES[9]!.sentence);
    expect(real(result.changes)).toHaveLength(0);
    expect(result.changes).toHaveLength(0);
    expect(result.commandAction?.type).toBe('next_task');
    expect(result.commandAction?.taskId).toBe('t1');
  });

  it('11 shifts Gym forward one hour to 20:00', () => {
    const { changes } = parse(UNSEEN_SENTENCES[10]!.sentence);
    const cards = real(changes);
    expect(cards).toHaveLength(1);
    expect(cards[0]?.action).toBe('reschedule');
    expect(cards[0]?.targetTaskId).toBe('t3');
    expect(ist(cards[0]?.scheduledFor)).toContain('01 Dec');
    expect(ist(cards[0]?.scheduledFor)).toContain('20:00');
  });

  it('12 adds Python practice and DSA practice at 21:00, clashing', () => {
    const { changes } = parse(UNSEEN_SENTENCES[11]!.sentence);
    const cards = real(changes).filter((change) => change.action === 'add');
    expect(cards).toHaveLength(2);
    const python = cards.find((change) => /python practice/i.test(change.title));
    const dsa = cards.find((change) => /dsa practice/i.test(change.title));
    expect(ist(python?.scheduledFor)).toContain('01 Dec');
    expect(ist(python?.scheduledFor)).toContain('21:00');
    expect(ist(dsa?.scheduledFor)).toContain('01 Dec');
    expect(ist(dsa?.scheduledFor)).toContain('21:00');
    const annotated = annotateConflicts(cards, UNSEEN_TASKS, UNSEEN_REF);
    expect(annotated.changes.every((change) => (change.conflicts?.length ?? 0) > 0)).toBe(true);
  });

  it('13 adds Meeting with professor Wednesday 11:00 for 30 minutes', () => {
    const { changes } = parse(UNSEEN_SENTENCES[12]!.sentence);
    const cards = real(changes);
    expect(cards).toHaveLength(1);
    expect(cards[0]?.title).toBe('Meeting with professor');
    expect(ist(cards[0]?.scheduledFor)).toContain('02 Dec');
    expect(ist(cards[0]?.scheduledFor)).toContain('11:00');
    expect(cards[0]?.effortMinutes).toBe(30);
  });

  it('14 deletes ML test preparation and adds Project report on Wednesday', () => {
    const { changes } = parse(UNSEEN_SENTENCES[13]!.sentence);
    const cards = real(changes);
    const removed = cards.find((change) => change.action === 'delete');
    const added = cards.find((change) => change.action === 'add');
    expect(removed?.targetTaskId).toBe('t4');
    expect(added?.title.toLowerCase()).toContain('project report');
    expect(ist(added?.scheduledFor ?? added?.deadline)).toContain('02 Dec');
  });

  it('15 adds Yoga Tuesday at 19:00 clashing with Gym', () => {
    const { changes } = parse(UNSEEN_SENTENCES[14]!.sentence);
    const cards = real(changes);
    expect(cards).toHaveLength(1);
    expect(cards[0]?.title.toLowerCase()).toContain('yoga');
    expect(ist(cards[0]?.scheduledFor)).toContain('01 Dec');
    expect(ist(cards[0]?.scheduledFor)).toContain('19:00');
    const annotated = annotateConflicts(cards, UNSEEN_TASKS, UNSEEN_REF);
    expect(annotated.changes[0]?.conflicts?.some((conflict) => /gym/i.test(conflict.withTitle))).toBe(true);
  });

  it('junk guards never become tasks', () => {
    for (const line of UNSEEN_JUNK_GUARDS) {
      const { changes } = parse(line);
      expect(changes.every((change) => change.action === 'unclear')).toBe(true);
      expect(changes.some((change) => change.action === 'add' || change.action === 'update')).toBe(false);
    }
  });
});
