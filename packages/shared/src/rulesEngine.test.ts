import { describe, expect, it } from 'vitest';
import {
  cleanTranscript,
  cleanTitle,
  extractProposedChangesWithRules,
  groundProposedChanges,
  limitEffortToSpokenWords,
  matchTask,
  preferRulesTasks,
  resolveHinglishDateTime,
  SAMPLE_VOICE_SENTENCE,
  validateBatchDependencies,
  type ProposedChange,
  type TaskDto
} from './index.js';

const REF = new Date('2026-12-01T09:00:00+05:30');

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

function mockTask(
  partial: Pick<TaskDto, 'id' | 'title' | 'priority' | 'effortMinutes' | 'scheduledFor'> &
    Partial<TaskDto>
): TaskDto {
  return {
    description: null,
    status: 'todo',
    timeSlot: null,
    deadline: null,
    reminderOffsetMinutes: null,
    createdAt: '2026-11-30T08:00:00.000Z',
    updatedAt: '2026-11-30T08:00:00.000Z',
    subtasks: [],
    reminders: [],
    dependencyIds: [],
    ...partial
  };
}

/** Demo-shaped seed on 30 Nov 2026 IST (fixed, not relative to now). */
const DEMO_SEED_TASKS: TaskDto[] = [
  mockTask({
    id: 't1',
    title: 'Lab record',
    priority: 'medium',
    effortMinutes: 45,
    timeSlot: 'Evening',
    scheduledFor: '2026-11-30T12:30:00.000Z',
    deadline: '2026-11-30T15:30:00.000Z',
    reminderOffsetMinutes: 30
  }),
  mockTask({
    id: 't2',
    title: 'ML test preparation',
    priority: 'low',
    effortMinutes: 90,
    timeSlot: 'Afternoon',
    scheduledFor: '2026-12-04T11:30:00.000Z',
    deadline: '2026-12-04T11:30:00.000Z',
    reminderOffsetMinutes: 60
  }),
  mockTask({
    id: 't3',
    title: 'Hostel laundry',
    priority: 'low',
    effortMinutes: 30,
    timeSlot: 'Night',
    scheduledFor: '2026-11-30T14:30:00.000Z'
  }),
  mockTask({
    id: 't4',
    title: 'OS reading',
    priority: 'medium',
    effortMinutes: 45,
    timeSlot: 'Afternoon',
    scheduledFor: '2026-11-30T10:30:00.000Z',
    reminderOffsetMinutes: 15
  }),
  mockTask({
    id: 't5',
    title: 'Physics viva prep',
    priority: 'high',
    effortMinutes: 60,
    timeSlot: 'Evening',
    scheduledFor: '2026-11-30T13:30:00.000Z'
  })
];

const MOCK_TASKS: TaskDto[] = [DEMO_SEED_TASKS[0], DEMO_SEED_TASKS[1]];

describe('@rubi/shared rules engine & transcript cleanup (M4)', () => {
  it('cleans fillers, spoken corrections, and applies Dictionary terms', () => {
    const cleaned = cleanTranscript(
      'Um, kal 5 baje nahi 7 baje dbs assignment submit karna hai',
      [{ spoken: 'dbs', replacement: 'DBMS' }]
    );
    expect(cleaned).toContain('7 baje');
    expect(cleaned).not.toContain('5 baje');
    expect(cleaned).toContain('DBMS');
  });

  it('handles scratch that corrections cleanly', () => {
    const cleaned = cleanTranscript('Add quiz prep scratch that Add DSA practice 1 hour');
    // Phase A normalizeTranscript lowercases the cleaned transcript.
    expect(cleaned).toBe('add dsa practice 1 hour');
  });

  it('extracts reschedule, delete, and two adds from the exact Hinglish sample sentence', () => {
    const ref = new Date('2026-11-30T14:30:00+05:30');
    const { changes } = extractProposedChangesWithRules(
      SAMPLE_VOICE_SENTENCE,
      DEMO_SEED_TASKS,
      ref
    );

    const moved = changes.filter((c) => c.action === 'reschedule');
    const removed = changes.filter((c) => c.action === 'delete');
    const added = changes.filter((c) => c.action === 'add');

    expect(removed).toHaveLength(1);
    expect(removed[0]?.targetTaskTitle).toBe('ML test preparation');
    expect(
      changes.filter(
        (c) =>
          c.action !== 'delete' &&
          (c.targetTaskId === 't2' || c.targetTaskTitle === 'ML test preparation')
      )
    ).toHaveLength(0);

    const byTitle = (title: string) => moved.find((c) => c.title === title);
    expect(byTitle('Lab record')?.scheduledFor).toBe('2026-12-01T12:30:00.000Z');
    expect(byTitle('Hostel laundry')?.scheduledFor).toBe('2026-12-01T14:30:00.000Z');
    expect(byTitle('OS reading')?.scheduledFor).toBe('2026-12-01T10:30:00.000Z');
    expect(byTitle('Physics viva prep')).toBeUndefined();

    const mathsTask = added.find((c) => c.title.toLowerCase().includes('maths for ml'));
    expect(mathsTask).toBeDefined();
    expect(mathsTask?.effortMinutes).toBe(120);
    expect(mathsTask?.reminderOffsetMinutes).toBe(120);
    expect(mathsTask?.timeSlot).toBe('Night');
    const mathsWhen = new Date(mathsTask?.scheduledFor ?? mathsTask?.deadline ?? '');
    expect(mathsWhen.toISOString()).toBe('2026-12-01T15:30:00.000Z');

    const dsaTask = added.find((c) => c.title.toLowerCase().includes('dsa practice'));
    expect(dsaTask).toBeDefined();
    expect(dsaTask?.effortMinutes).toBe(60);

    expect(added.length).toBeGreaterThanOrEqual(2);
    expect(moved.length).toBeGreaterThanOrEqual(1);
    expect(removed).toHaveLength(1);
  });

  it('splits a paragraph into a short title, an empty effort, a subtask, a deadline, and a reminder', () => {
    const ref = new Date('2026-11-30T10:00:00+05:30');
    const { changes } = extractProposedChangesWithRules(
      'Schedule one task for tomorrow at 9:00 for the math subject and also add a subtask of Chapter 1 to the assignment which has a last date of 7 December but remind me on 4 December at 7 pm.',
      [],
      ref
    );

    const math = changes.find((change) => change.title.toLowerCase() === 'math');
    expect(math?.action).toBe('add');
    expect(math?.effortMinutes ?? null).toBeNull();
    expect(math?.subtasks ?? []).toHaveLength(0);
    const scheduled = new Date(math?.scheduledFor ?? '');
    expect(scheduled.getFullYear()).toBe(2026);
    expect(scheduled.getMonth()).toBe(11);
    expect(scheduled.getDate()).toBe(1);
    expect(scheduled.getHours()).toBe(9);

    const assignment = changes.find((change) => change.title.toLowerCase().includes('assignment'));
    expect(assignment?.subtasks?.map((subtask) => subtask.title)).toEqual(['Chapter 1']);
    expect(assignment?.effortMinutes ?? null).toBeNull();
    const due = new Date(assignment?.deadline ?? '');
    expect(due.getMonth()).toBe(11);
    expect(due.getDate()).toBe(7);
    const reminded = new Date(due.getTime() - (assignment?.reminderOffsetMinutes ?? 0) * 60_000);
    expect(reminded.getMonth()).toBe(11);
    expect(reminded.getDate()).toBe(4);
    expect(reminded.getHours()).toBe(19);
  });

  it('splits a mixed English and Hindi reminder into each thing that was said', () => {
    const ref = new Date('2026-11-30T10:00:00+05:30');
    const { changes } = extractProposedChangesWithRules(
      "Okay remind me uh nine PM today to do the Python assignment Python Assignment with my own with my own modules uh I does not have to use prebuilt libraries we have to build on libraries to do that assignment and for the tomorrow uh five PM my friend Rohit's birthday and I have to give him a nice watch and shoes remind me for the shoes just remind and remind me tomorrow uh morning nine PM to buy the source for my friend's birthday and also for the watch just remind me the three घड़ी खरीदना है वो भी मुझे याद दिला देना।",
      [],
      ref
    );
    const titles = changes.map((change) => change.title.toLowerCase());
    expect(titles.some((title) => title.includes('python'))).toBe(true);
    expect(titles.some((title) => title.includes('rohit'))).toBe(true);
    expect(titles.some((title) => title === 'shoes')).toBe(true);
    expect(titles.some((title) => title.includes('source'))).toBe(true);
    expect(titles.some((title) => title === 'watch')).toBe(true);
    expect(changes.some((change) => /calculator|chapter/i.test(`${change.title} ${change.description ?? ''} ${(change.subtasks ?? []).map((subtask) => subtask.title).join(' ')}`))).toBe(false);

    const python = changes.find((change) => change.title.toLowerCase().includes('python'));
    expect(python?.description?.toLowerCase()).toContain('modules');
    expect(python?.deadline ?? null).toBeNull();
    const pythonAt = new Date(python?.remindAt ?? python?.scheduledFor ?? '');
    expect(pythonAt.getDate()).toBe(30);
    expect(pythonAt.getHours()).toBe(21);

    const birthday = changes.find((change) => change.title.toLowerCase().includes('rohit'));
    const birthdayAt = new Date(birthday?.scheduledFor ?? '');
    expect(birthdayAt.getDate()).toBe(1);
    expect(birthdayAt.getHours()).toBe(17);

    const source = changes.find((change) => change.title.toLowerCase().includes('source'));
    const sourceAt = new Date(source?.remindAt ?? source?.scheduledFor ?? '');
    expect(sourceAt.getDate()).toBe(1);
    expect(sourceAt.getHours()).toBe(21);
  });

  it('keeps one card when the model repeats a task under a shorter name', () => {
    const ref = new Date('2026-11-30T10:00:00+05:30');
    const line =
      "Okay remind me uh nine PM today to do the Python assignment Python Assignment with my own with my own modules uh I does not have to use prebuilt libraries we have to build on libraries to do that assignment and for the tomorrow uh five PM my friend Rohit's birthday and I have to give him a nice watch and shoes remind me for the shoes just remind and remind me tomorrow uh morning nine PM to buy the source for my friend's birthday and also for the watch just remind me the three घड़ी खरीदना है वो भी मुझे याद दिला देना।";
    const rules = extractProposedChangesWithRules(line, [], ref).changes;
    const echoed: ProposedChange = {
      ...(rules.find((change) => change.title.toLowerCase().includes('source')) as ProposedChange),
      id: 'llm_source',
      title: 'Buy Source',
      action: 'update',
      badge: 'Moved',
      scheduledFor: rules.find((change) => change.title.toLowerCase().includes('python'))?.scheduledFor ?? null
    };
    const merged = preferRulesTasks(rules, [echoed], line);
    const sources = merged.filter((change) => change.title.toLowerCase().includes('source'));
    expect(sources).toHaveLength(1);
    expect(new Date(sources[0]?.scheduledFor ?? '').getDate()).toBe(1);
    expect(sources[0]?.action).toBe('add');
  });

  it('keeps the assignment deadline and puts each gift reminder on its own card', () => {
    const ref = new Date('2026-11-30T10:00:00+05:30');
    const { changes } = extractProposedChangesWithRules(
      'Uh okay today schedulate suffer by than in the Python we have to create a library to do uh to complete the assignment the deadline of the assignment is five December uh remind me five PM today so I can complete the assignment and one more thing to move my friend birthday uh Roth birthday and remind me to give him gift gift shoes or watch for the for the shoes remind me it might be nine AM tomorrow and watch के तीन बजे मुझे यहाँ से लाना।',
      [],
      ref
    );
    expect(changes.some((change) => change.title.toLowerCase() === 'okay')).toBe(false);
    const python = changes.find((change) => change.title.toLowerCase().includes('python'));
    expect(python?.description?.toLowerCase()).toContain('library');
    expect((python?.description ?? '').length).toBeLessThan(80);
    const due = new Date(python?.deadline ?? '');
    expect(due.getMonth()).toBe(11);
    expect(due.getDate()).toBe(5);
    const reminded = new Date(python?.remindAt ?? '');
    expect(reminded.getDate()).toBe(30);
    expect(reminded.getHours()).toBe(17);

    const shoes = changes.find((change) => change.title.toLowerCase().includes('shoes'));
    const shoesAt = new Date(shoes?.remindAt ?? shoes?.scheduledFor ?? '');
    expect(shoesAt.getDate()).toBe(1);
    expect(shoesAt.getHours()).toBe(9);

    const watch = changes.find((change) => change.title.toLowerCase().includes('watch'));
    const watchAt = new Date(watch?.remindAt ?? watch?.scheduledFor ?? '');
    expect(watchAt.getDate()).toBe(1);
    expect(watchAt.getHours()).toBe(15);
    expect(changes.some((change) => change.title.toLowerCase().includes('birthday'))).toBe(false);
  });

  it('sets high and low priority from zyada important and kam important', () => {
    const ref = new Date('2026-11-30T10:00:00+05:30');
    const { changes } = extractProposedChangesWithRules(
      'Python assignment tomorrow at 9, yeh zyada important hai. Remind me for the shoes tomorrow at 5, yeh kam important hai.',
      [],
      ref
    );
    expect(changes.find((change) => change.title.toLowerCase().includes('python'))?.priority).toBe('high');
    expect(changes.find((change) => change.title.toLowerCase() === 'shoes')?.priority).toBe('low');
  });

  it('sets a reminder from a clock time, not only from hours before', () => {
    const ref = new Date('2026-11-30T10:00:00+05:30');
    const { changes } = extractProposedChangesWithRules(
      'Schedule the math assignment tomorrow at 9:00 and remind me tomorrow at 7:00 am.',
      [],
      ref
    );
    const math = changes.find((change) => change.title.toLowerCase().includes('math'));
    expect(math?.reminderOffsetMinutes).toBe(120);
    const reminded = new Date(math?.remindAt ?? '');
    expect(reminded.getDate()).toBe(1);
    expect(reminded.getHours()).toBe(7);
  });

  it('adjusts a named task instead of inventing a new one', () => {
    const { changes } = extractProposedChangesWithRules(
      'Adjust the lab record for Friday',
      MOCK_TASKS,
      new Date('2026-11-30T10:00:00+05:30')
    );
    expect(changes).toHaveLength(1);
    expect(changes[0]?.action).toBe('update');
    expect(changes[0]?.title).toBe('Lab record');
  });

  it('drops tasks the person did not say and does not copy an existing task', () => {
    const invented: ProposedChange = {
      id: 'chg_ml',
      action: 'add',
      badge: 'New',
      targetTaskId: null,
      targetTaskTitle: null,
      title: 'Maths for ML assignment',
      description: 'Complete the Maths for ML assignment.',
      priority: 'high',
      effortMinutes: null,
      subtasks: [
        { title: 'Notes', done: false },
        { title: 'Problems', done: false }
      ],
      dependencyIds: []
    };
    const copy: ProposedChange = {
      ...invented,
      id: 'chg_lab',
      title: 'Lab record',
      description: 'Update lab record'
    };
    const grounded = groundProposedChanges(
      [invented, copy, { ...copy, id: 'chg_lab_2' }],
      'Please adjust the lab record for Friday',
      MOCK_TASKS
    );
    expect(grounded.some((change) => change.title.toLowerCase().includes('ml'))).toBe(false);
    expect(grounded).toHaveLength(1);
    expect(grounded[0]?.action).toBe('update');
    expect(grounded[0]?.targetTaskId).toBe('t1');
  });

  it('marks DBMS assignment done without clearing its schedule or effort', () => {
    const dbms = mockTask({
      id: 'dbms',
      title: 'DBMS assignment',
      priority: 'medium',
      effortMinutes: 60,
      scheduledFor: '2026-12-01T04:30:00.000Z'
    });
    const { changes } = extractProposedChangesWithRules(
      'Mark DBMS assignment done',
      [dbms],
      new Date('2026-11-30T14:30:00+05:30')
    );
    expect(changes).toHaveLength(1);
    expect(changes[0]?.action).toBe('complete');
    expect(changes[0]?.badge).toBe('Done');
    expect(changes[0]?.status).toBe('done');
    expect(changes[0]?.scheduledFor).toBe('2026-12-01T04:30:00.000Z');
    expect(changes[0]?.effortMinutes).toBe(60);
  });

  it('blocks batch approval when proposed dependencies introduce a cycle', () => {
    const existingWithDep: TaskDto[] = [
      { ...MOCK_TASKS[0], dependencyIds: ['t2'] },
      MOCK_TASKS[1]
    ];
    const check = validateBatchDependencies(existingWithDep, [
      {
        id: 'chg_1',
        action: 'update',
        badge: 'Moved',
        targetTaskId: 't2',
        targetTaskTitle: 'ML test preparation',
        title: 'ML test preparation',
        priority: 'low',
        effortMinutes: 90,
        subtasks: [],
        dependencyIds: ['t1']
      }
    ]);
    expect(check.hasCycle).toBe(true);
  });
});

const PHASE1_TASKS: TaskDto[] = [
  mockTask({
    id: 't1',
    title: 'Lab record',
    priority: 'medium',
    effortMinutes: 45,
    timeSlot: 'Evening',
    scheduledFor: '2026-12-01T12:30:00.000Z',
    deadline: '2026-12-01T15:30:00.000Z'
  }),
  mockTask({
    id: 't2',
    title: 'ML test preparation',
    priority: 'low',
    effortMinutes: 90,
    timeSlot: 'Afternoon',
    scheduledFor: '2026-12-03T11:30:00.000Z'
  }),
  mockTask({
    id: 't3',
    title: 'DBMS assignment',
    priority: 'medium',
    effortMinutes: 60,
    timeSlot: 'Morning',
    scheduledFor: '2026-12-02T04:30:00.000Z',
    deadline: '2026-12-03T18:29:00.000Z'
  }),
  mockTask({
    id: 't4',
    title: 'Gym',
    priority: 'medium',
    effortMinutes: 60,
    timeSlot: 'Evening',
    scheduledFor: '2026-12-01T13:30:00.000Z'
  }),
  mockTask({
    id: 't5',
    title: 'Maths for ML assignment',
    priority: 'high',
    effortMinutes: 120,
    timeSlot: 'Night',
    scheduledFor: '2026-12-02T15:30:00.000Z',
    deadline: '2026-12-02T15:30:00.000Z'
  })
];

describe('Phase 1 parser correctness', () => {
  it('does not match call-mom reminder against Maths for ML assignment', () => {
    expect(matchTask('Remind me to call mom tonight at 9 pm', PHASE1_TASKS).kind).toBe('none');
  });

  it('returns ambiguous for Delete physics with two physics tasks', () => {
    const tasks = [
      mockTask({ id: 'p1', title: 'Physics lab', priority: 'medium', effortMinutes: 30, scheduledFor: '2026-12-01T12:30:00.000Z' }),
      mockTask({ id: 'p2', title: 'Physics revision', priority: 'medium', effortMinutes: 30, scheduledFor: '2026-12-01T14:30:00.000Z' })
    ];
    const result = matchTask('Delete physics', tasks);
    expect(result.kind).toBe('ambiguous');
    if (result.kind === 'ambiguous') {
      expect(result.candidates.map((t) => t.title).sort()).toEqual(['Physics lab', 'Physics revision']);
    }
  });

  it('matches Gym, Lab record typo, and ML test prep', () => {
    expect(matchTask('Gym hata do', PHASE1_TASKS)).toMatchObject({ kind: 'match', task: { id: 't4' } });
    expect(matchTask('Lab recrd shift kar do', PHASE1_TASKS)).toMatchObject({
      kind: 'match',
      task: { id: 't1' }
    });
    expect(matchTask('ML test prep hata do', PHASE1_TASKS)).toMatchObject({
      kind: 'match',
      task: { id: 't2' }
    });
  });

  it('adds Call mom from remind-me-to with no existing match', () => {
    const { changes } = extractProposedChangesWithRules(
      'Remind me to call mom tonight at 9 pm',
      PHASE1_TASKS,
      REF
    );
    expect(changes).toHaveLength(1);
    expect(changes[0]?.action).toBe('add');
    expect(changes[0]?.title).toBe('Call mom');
    expect(ist(changes[0]?.scheduledFor)).toContain('01 Dec');
    expect(ist(changes[0]?.scheduledFor)).toContain('21:00');
    expect(changes[0]?.reminderOffsetMinutes).toBe(0);
  });

  it('keeps one Call mom card when add and remind-before are spoken together', () => {
    const { changes } = extractProposedChangesWithRules(
      'Add call mom at 9 pm and remind me 10 minutes before',
      PHASE1_TASKS,
      REF
    );
    expect(changes).toHaveLength(1);
    expect(changes[0]?.title).toBe('Call mom');
    expect(changes[0]?.reminderOffsetMinutes).toBe(10);
    expect(ist(changes[0]?.scheduledFor)).toContain('21:00');
  });

  it('sets a Gym reminder ten minutes before start', () => {
    const { changes } = extractProposedChangesWithRules(
      'Gym ke liye 10 minute pehle yaad dilana',
      PHASE1_TASKS,
      REF
    );
    expect(changes).toHaveLength(1);
    expect(changes[0]?.targetTaskId).toBe('t4');
    expect(changes[0]?.reminderOffsetMinutes).toBe(10);
    expect(ist(changes[0]?.remindAt)).toContain('18:50');
  });

  it('warns when a reminder falls after the task start', () => {
    const withDsa = [
      ...PHASE1_TASKS,
      mockTask({
        id: 'dsa',
        title: 'DSA practice',
        priority: 'medium',
        effortMinutes: 60,
        scheduledFor: '2026-12-01T12:30:00.000Z'
      })
    ];
    const { changes } = extractProposedChangesWithRules(
      'Remind me about DSA practice tomorrow at 9 am',
      withDsa,
      REF
    );
    expect(changes).toHaveLength(1);
    expect(changes[0]?.targetTaskId).toBe('dsa');
    expect(ist(changes[0]?.remindAt)).toContain('02 Dec');
    expect(ist(changes[0]?.remindAt)).toContain('09:00');
    expect(changes[0]?.reason).toContain('Reminder is after the task starts');
  });

  it('resolves English and Hinglish weekdays', () => {
    expect(ist(resolveHinglishDateTime('Friday 5 pm', REF).isoDate)).toContain('04 Dec');
    expect(ist(resolveHinglishDateTime('Friday 5 pm', REF).isoDate)).toContain('17:00');
    expect(ist(resolveHinglishDateTime('shukravar sham 5 baje', REF).isoDate)).toContain('17:00');
    expect(ist(resolveHinglishDateTime('Tuesday 6 pm', REF).isoDate)).toContain('01 Dec');
    expect(ist(resolveHinglishDateTime('Tuesday 6 pm', REF).isoDate)).toContain('18:00');
    expect(ist(resolveHinglishDateTime('Tuesday 8 am', REF).isoDate)).toContain('08 Dec');
    expect(ist(resolveHinglishDateTime('next Tuesday 6 pm', REF).isoDate)).toContain('08 Dec');
    expect(ist(resolveHinglishDateTime('next Tuesday 6 pm', REF).isoDate)).toContain('18:00');
  });

  it('prefers tomorrow over a stray weekday name in the same clause', () => {
    // REF Tue 1 Dec — Friday alone is 4 Dec; with "tomorrow" must stay 2 Dec.
    expect(ist(resolveHinglishDateTime('study physics tomorrow Friday at 7 pm', REF).isoDate)).toContain(
      '02 Dec'
    );
    expect(ist(resolveHinglishDateTime('study physics tomorrow Friday at 7 pm', REF).isoDate)).toContain(
      '19:00'
    );
    expect(ist(resolveHinglishDateTime('kal shukravar sham 7 baje', REF).isoDate)).toContain('02 Dec');
  });

  it('adds Physics notes on Somvar at 09:00', () => {
    const { changes } = extractProposedChangesWithRules(
      'Somvar ko physics notes banana hai',
      [],
      REF
    );
    expect(changes[0]?.title).toBe('Physics notes');
    expect(ist(changes[0]?.scheduledFor)).toContain('07 Dec');
    expect(ist(changes[0]?.scheduledFor)).toContain('09:00');
  });

  it('reschedules DBMS assignment to Friday 5 pm', () => {
    const { changes } = extractProposedChangesWithRules(
      'Reschedule DBMS assignment to Friday 5 pm',
      PHASE1_TASKS,
      REF
    );
    expect(changes[0]?.action).toBe('reschedule');
    expect(changes[0]?.targetTaskId).toBe('t3');
    expect(ist(changes[0]?.scheduledFor)).toContain('04 Dec');
    expect(ist(changes[0]?.scheduledFor)).toContain('17:00');
  });

  it('cleans titles while keeping schedule and reminder fields', () => {
    const { changes } = extractProposedChangesWithRules(
      'Kal subah 9 baje DBMS assignment submit karna hai, ek ghanta pehle yaad dilana',
      [],
      REF
    );
    expect(changes[0]?.title).toBe('DBMS assignment');
    expect(ist(changes[0]?.scheduledFor)).toContain('02 Dec');
    expect(ist(changes[0]?.scheduledFor)).toContain('09:00');
    expect(changes[0]?.reminderOffsetMinutes).toBe(60);
    expect(changes[0]?.effortMinutes ?? null).toBeNull();

    expect(cleanTitle('Aaj shaam 6 baje gym jaana hai')).toBe('Gym');
    expect(cleanTitle('Add call mom at 9 pm')).toBe('Call mom');
    expect(cleanTitle('Somvar ko physics notes banana hai')).toBe('Physics notes');
    expect(cleanTitle('physics revision add kar dena, kal shaam 7 baje ke liye 1 ghante ka task hai')).toBe(
      'Physics revision'
    );

    const groceries = extractProposedChangesWithRules(
      'Add buy groceries tomorrow at 6 pm for 30 minutes',
      [],
      REF
    ).changes[0];
    expect(groceries?.title).toBe('Buy groceries');
    expect(groceries?.effortMinutes).toBe(30);
  });

  it('adds Hinglish tasks from date cue plus action verb', () => {
    expect(
      extractProposedChangesWithRules('Aaj shaam 6 baje gym jaana hai', [], REF).changes[0]
    ).toMatchObject({ title: 'Gym', action: 'add' });
    expect(
      ist(
        extractProposedChangesWithRules('Aaj shaam 6 baje gym jaana hai', [], REF).changes[0]
          ?.scheduledFor
      )
    ).toContain('18:00');

    const corrected = extractProposedChangesWithRules(
      cleanTranscript('Um matlab kal 5 baje nahi 7 baje gym jaana hai'),
      [],
      REF
    ).changes[0];
    expect(corrected?.title).toBe('Gym');
    expect(ist(corrected?.scheduledFor)).toContain('02 Dec');
    expect(ist(corrected?.scheduledFor)).toContain('19:00');

    const doctor = extractProposedChangesWithRules(
      'Kal 11 baje doctor se milna hai',
      [],
      REF
    ).changes[0];
    expect(doctor?.title.toLowerCase().startsWith('doctor')).toBe(true);
    expect(ist(doctor?.scheduledFor)).toContain('11:00');

    expect(extractProposedChangesWithRules('cancel karo', [], REF).changes).toHaveLength(0);
  });

  it('reads Devanagari physics revision as a short English title with 1 hour effort', () => {
    const cleaned = cleanTranscript(
      'फिजिक्स रिवीजन ऐड कर दो, कल शाम सात बजे के लिए एक घंटे का टैक्स है।'
    );
    const { changes } = extractProposedChangesWithRules(cleaned, [], REF);
    const limited = limitEffortToSpokenWords(changes, cleaned);
    expect(limited[0]?.title.toLowerCase()).toBe('physics revision');
    expect(limited[0]?.effortMinutes).toBe(60);
    expect(ist(limited[0]?.scheduledFor)).toContain('19:00');
  });

  it('recovers demo Nemotron physics 8 am line to tomorrow morning', () => {
    const cleaned = cleanTranscript('आई वांट टू स्टडी फिजिक्स टुमॉरो एट एट एम');
    const { changes } = extractProposedChangesWithRules(cleaned, [], REF);
    expect(changes[0]?.title.toLowerCase()).toMatch(/physics/);
    // REF is 1 Dec 09:00 IST → tomorrow = 2 Dec
    expect(ist(changes[0]?.scheduledFor)).toContain('02 Dec');
    expect(ist(changes[0]?.scheduledFor)).toContain('08:00');
  });

  it('keeps Rules schedule when preferRulesTasks merges a wrong LLM clock', () => {
    const cleaned = cleanTranscript('I want to study physics tomorrow at 7 pm');
    const rules = extractProposedChangesWithRules(cleaned, [], REF).changes;
    const badLlm = rules.map((card) => ({
      ...card,
      id: 'llm-bad',
      scheduledFor: '2026-12-04T11:30:00.000Z'
    }));
    const merged = preferRulesTasks(rules, badLlm, cleaned);
    expect(ist(merged[0]?.scheduledFor)).toContain('02 Dec');
    expect(ist(merged[0]?.scheduledFor)).toContain('19:00');
  });

  it('keeps the deadline on reschedule and warns when start is after it', () => {
    const { changes } = extractProposedChangesWithRules(
      'Lab record ko kal sham 6 baje shift kar do',
      PHASE1_TASKS,
      REF
    );
    expect(changes[0]?.targetTaskId).toBe('t1');
    expect(ist(changes[0]?.scheduledFor)).toContain('02 Dec');
    expect(ist(changes[0]?.scheduledFor)).toContain('18:00');
    expect(changes[0]?.deadline).toBe('2026-12-01T15:30:00.000Z');
    expect(changes[0]?.reason).toContain('Starts after its deadline');
  });

  it('updates priority only for spoken priority edits', () => {
    for (const line of [
      'Make gym high priority',
      'Gym ko high priority kar do',
      'Gym zyada important hai'
    ]) {
      const { changes } = extractProposedChangesWithRules(line, PHASE1_TASKS, REF);
      expect(changes).toHaveLength(1);
      expect(changes[0]?.targetTaskId).toBe('t4');
      expect(changes[0]?.priority).toBe('high');
      expect(changes[0]?.scheduledFor).toBe(PHASE1_TASKS[3].scheduledFor);
      expect(changes[0]?.effortMinutes).toBe(60);
    }
    const low = extractProposedChangesWithRules(
      'Lab record low priority kar do',
      PHASE1_TASKS,
      REF
    ).changes[0];
    expect(low?.priority).toBe('low');
    expect(low?.targetTaskId).toBe('t1');
  });

  it('applies clock-only and day-only edits relative to the task', () => {
    const clock = extractProposedChangesWithRules(
      'Change DBMS assignment time to 7 pm',
      PHASE1_TASKS,
      REF
    ).changes[0];
    expect(clock?.targetTaskId).toBe('t3');
    expect(ist(clock?.scheduledFor)).toContain('02 Dec');
    expect(ist(clock?.scheduledFor)).toContain('19:00');

    const day = extractProposedChangesWithRules(
      'DBMS assignment parso kar do',
      PHASE1_TASKS,
      REF
    ).changes[0];
    expect(day?.targetTaskId).toBe('t3');
    expect(ist(day?.scheduledFor)).toContain('03 Dec');
    expect(ist(day?.scheduledFor)).toContain('10:00');
  });
});

describe('Phase 2 voice edit commands', () => {
  it('reschedules DBMS with previous snapshot (Hinglish and English)', () => {
    for (const line of [
      'DBMS assignment ko kal 5 baje kar do',
      'Move DBMS assignment to tomorrow 5 pm'
    ]) {
      const { changes } = extractProposedChangesWithRules(line, PHASE1_TASKS, REF);
      expect(changes).toHaveLength(1);
      expect(changes[0]?.action).toBe('reschedule');
      expect(changes[0]?.targetTaskId).toBe('t3');
      expect(ist(changes[0]?.scheduledFor)).toContain('02 Dec');
      expect(ist(changes[0]?.scheduledFor)).toContain('17:00');
      expect(changes[0]?.previous?.scheduledFor).toBe(PHASE1_TASKS[2].scheduledFor);
      expect(changes[0]?.deadline).toBe(PHASE1_TASKS[2].deadline);
    }
  });

  it('shifts gym by relative minutes or hours', () => {
    const oneHour = extractProposedChangesWithRules('Push gym by one hour', PHASE1_TASKS, REF)
      .changes[0];
    expect(oneHour?.action).toBe('reschedule');
    expect(oneHour?.editKind).toBe('shift');
    expect(ist(oneHour?.scheduledFor)).toContain('20:00');

    const thirty = extractProposedChangesWithRules(
      'Gym ko 30 minute aage badha do',
      PHASE1_TASKS,
      REF
    ).changes[0];
    expect(ist(thirty?.scheduledFor)).toContain('19:30');
    expect(thirty?.effortMinutes).toBe(60);
  });

  it('moves gym to next day (English and Hinglish)', () => {
    for (const line of ['Move gym to next day', 'Gym ko agle din shift kar do']) {
      const change = extractProposedChangesWithRules(line, PHASE1_TASKS, REF).changes[0];
      expect(change?.editKind).toBe('next_day');
      expect(ist(change?.scheduledFor)).toContain('02 Dec');
      expect(ist(change?.scheduledFor)).toContain('19:00');
    }
  });

  it('postpones DSA practice by one day and lab record by one week', () => {
    const withDsa = [
      ...PHASE1_TASKS,
      mockTask({
        id: 'dsa',
        title: 'DSA practice',
        priority: 'medium',
        effortMinutes: 60,
        scheduledFor: '2026-12-01T12:30:00.000Z'
      })
    ];
    const dsa = extractProposedChangesWithRules('Postpone DSA practice', withDsa, REF).changes[0];
    expect(dsa?.editKind).toBe('next_day');
    expect(ist(dsa?.scheduledFor)).toContain('02 Dec');
    expect(ist(dsa?.scheduledFor)).toContain('18:00');

    const week = extractProposedChangesWithRules(
      'Lab record next week shift kar do',
      PHASE1_TASKS,
      REF
    ).changes[0];
    expect(week?.editKind).toBe('next_week');
    expect(ist(week?.scheduledFor)).toContain('08 Dec');
    expect(ist(week?.scheduledFor)).toContain('18:00');
  });

  it('finds the next free slot for gym among existing tasks', () => {
    const change = extractProposedChangesWithRules(
      'Gym ko next slot pe kar do',
      PHASE1_TASKS,
      REF
    ).changes[0];
    expect(change?.editKind).toBe('next_free_slot');
    expect(ist(change?.scheduledFor)).toContain('Tue');
    expect(ist(change?.scheduledFor)).toContain('01 Dec');
    expect(ist(change?.scheduledFor)).toContain('20:00');
  });

  it('updates priority and reminder with correct badges', () => {
    const priority = extractProposedChangesWithRules('Make gym high priority', PHASE1_TASKS, REF)
      .changes[0];
    expect(priority?.badge).toBe('Priority');
    expect(priority?.editKind).toBe('priority');
    expect(priority?.priority).toBe('high');

    const remind = extractProposedChangesWithRules(
      'Set a reminder for gym 30 minutes before',
      PHASE1_TASKS,
      REF
    ).changes[0];
    expect(remind?.action).toBe('remind');
    expect(remind?.badge).toBe('Reminder');
    expect(remind?.reminderOffsetMinutes).toBe(30);
    expect(ist(remind?.remindAt)).toContain('18:30');
  });

  it('completes tasks without moving schedule', () => {
    const dbms = extractProposedChangesWithRules(
      'Mark DBMS assignment done',
      PHASE1_TASKS,
      REF
    ).changes[0];
    expect(dbms?.action).toBe('complete');
    expect(dbms?.targetTaskId).toBe('t3');
    expect(dbms?.scheduledFor).toBe(PHASE1_TASKS[2].scheduledFor);

    const gym = extractProposedChangesWithRules('Gym ho gaya', PHASE1_TASKS, REF).changes[0];
    expect(gym?.action).toBe('complete');
    expect(gym?.targetTaskId).toBe('t4');
  });

  it('emits Choose for ambiguous delete and splits paired deletes', () => {
    const physicsTasks = [
      mockTask({
        id: 'p1',
        title: 'Physics lab',
        priority: 'medium',
        effortMinutes: 30,
        scheduledFor: '2026-12-01T12:30:00.000Z'
      }),
      mockTask({
        id: 'p2',
        title: 'Physics revision',
        priority: 'medium',
        effortMinutes: 30,
        scheduledFor: '2026-12-01T14:30:00.000Z'
      })
    ];
    const choose = extractProposedChangesWithRules('Delete physics', physicsTasks, REF).changes[0];
    expect(choose?.badge).toBe('Choose');
    expect(choose?.needsChoice?.candidates).toHaveLength(2);

    const pair = [
      ...PHASE1_TASKS,
      mockTask({
        id: 'chem',
        title: 'Chemistry notes',
        priority: 'medium',
        effortMinutes: 30,
        scheduledFor: '2026-12-01T12:30:00.000Z'
      }),
      mockTask({
        id: 'bio',
        title: 'Biology notes',
        priority: 'medium',
        effortMinutes: 30,
        scheduledFor: '2026-12-01T14:30:00.000Z'
      })
    ];
    const deletes = extractProposedChangesWithRules(
      'Delete chemistry notes and biology notes',
      pair,
      REF
    ).changes;
    expect(deletes).toHaveLength(2);
    expect(deletes.every((c) => c.action === 'delete')).toBe(true);
  });

  it('handles undo, next task, and bare cancel as commandAction', () => {
    expect(extractProposedChangesWithRules('undo', PHASE1_TASKS, REF).commandAction?.type).toBe(
      'undo'
    );
    const next = extractProposedChangesWithRules('next task', PHASE1_TASKS, REF);
    expect(next.changes).toHaveLength(0);
    expect(next.commandAction?.type).toBe('next_task');
    expect(next.commandAction?.taskId).toBe('t1');

    expect(
      extractProposedChangesWithRules('cancel karo', PHASE1_TASKS, REF).commandAction
    ).toMatchObject({
      type: 'none',
      message: 'Nothing changed.'
    });
  });

  it('parses Hinglish ML study plus Rahul gift and birthday reminders', () => {
    const spoken =
      'Okay, can you schedule task for tomorrow eight ah बुज सुबह के फुल लर्निंग द मशीन लर्निंग मशीन लर्निंग और उसके सब टैक्स में ये भी ऐड कर देना है कि मुझे असाइनमेंट सबमिट करनी है चैप्टर वन एंड टू बिफोर द डेडलाइन, द डेडलाइन इज़ जस्ट सेवन दिसंबर एंड इफ आई डज़ नॉट कम्प्लीटेड ए टास्क, जस्ट रिमाइंड मी वन डेफोर ओके और तीन दिसंबर को मेरे दोस्त राहुल का बर्थडे है, तो उसके लिए मुझे कुछ गिफ्ट्स लेने हैं। तो तो मुझे तीन दिसंबर की मॉर्निंग में मुझे सुबह याद दिला देना कि आज राहुल का बर्थडे है और दो दिसंबर को रात के सात बजे में मुझे याद दिलाना कि राहुल के लिए गिफ्ट लेना है।';
    const ref = new Date('2026-11-30T12:00:00+05:30');
    const { changes } = extractProposedChangesWithRules(cleanTranscript(spoken, []), [], ref);
    expect(changes).toHaveLength(3);

    const ml = changes.find((c) => c.title === 'Machine learning');
    expect(ml?.action).toBe('add');
    expect(ml?.timeSlot).toBe('Morning');
    expect(ist(ml?.scheduledFor)).toContain('01 Dec');
    expect(ist(ml?.scheduledFor)).toContain('08:00');
    expect(ist(ml?.deadline)).toContain('07 Dec');
    expect(ml?.reminderOffsetMinutes).toBe(1440);
    expect(ist(ml?.remindAt)).toContain('06 Dec');
    expect(ml?.subtasks).toEqual([
      { title: 'Submit assignment Chapter 1 and 2', done: false }
    ]);

    const gift = changes.find((c) => c.title === 'Gift for Rahul');
    expect(gift?.action).toBe('add');
    expect(ist(gift?.remindAt)).toContain('02 Dec');
    expect(ist(gift?.remindAt)).toContain('19:00');

    const birthday = changes.find((c) => c.title === "Rahul's birthday");
    expect(birthday?.action).toBe('add');
    expect(birthday?.timeSlot).toBe('Morning');
    expect(ist(birthday?.remindAt)).toContain('03 Dec');
    expect(ist(birthday?.remindAt)).toContain('09:00');
  });
});
