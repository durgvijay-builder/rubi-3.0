import { describe, expect, it } from 'vitest';
import {
  cleanTranscript,
  extractProposedChangesWithRules,
  groundProposedChanges,
  SAMPLE_VOICE_SENTENCE,
  validateBatchDependencies,
  type ProposedChange,
  type TaskDto
} from './index.js';

const MOCK_TASKS: TaskDto[] = [
  {
    id: 't1',
    title: 'Lab record',
    description: null,
    status: 'todo',
    priority: 'medium',
    effortMinutes: 45,
    timeSlot: 'Evening',
    scheduledFor: '2026-11-29T12:30:00.000Z',
    deadline: null,
    reminderOffsetMinutes: 30,
    createdAt: '2026-11-29T08:00:00.000Z',
    updatedAt: '2026-11-29T08:00:00.000Z',
    subtasks: [],
    reminders: [],
    dependencyIds: []
  },
  {
    id: 't2',
    title: 'ML test preparation',
    description: null,
    status: 'todo',
    priority: 'low',
    effortMinutes: 90,
    timeSlot: 'Afternoon',
    scheduledFor: '2026-12-03T11:30:00.000Z',
    deadline: null,
    reminderOffsetMinutes: 60,
    createdAt: '2026-11-29T08:00:00.000Z',
    updatedAt: '2026-11-29T08:00:00.000Z',
    subtasks: [],
    reminders: [],
    dependencyIds: []
  }
];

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
    expect(cleaned).toBe('Add DSA practice 1 hour');
  });

  it('extracts reschedule, delete, and two adds from the exact Hinglish sample sentence', () => {
    const ref = new Date('2026-11-29T11:00:00.000+05:30');
    const { changes } = extractProposedChangesWithRules(SAMPLE_VOICE_SENTENCE, MOCK_TASKS, ref);

    const moved = changes.filter((c) => c.action === 'reschedule');
    const removed = changes.filter((c) => c.action === 'delete');
    const added = changes.filter((c) => c.action === 'add');

    expect(moved.length).toBeGreaterThanOrEqual(1);
    expect(removed.some((c) => c.targetTaskTitle === 'ML test preparation')).toBe(true);

    const mathsTask = added.find((c) => c.title.toLowerCase().includes('maths for ml'));
    expect(mathsTask).toBeDefined();
    expect(mathsTask?.effortMinutes).toBe(120);
    expect(mathsTask?.reminderOffsetMinutes).toBe(120);
    expect(mathsTask?.timeSlot).toBe('Night');

    const dsaTask = added.find((c) => c.title.toLowerCase().includes('dsa practice'));
    expect(dsaTask).toBeDefined();
    expect(dsaTask?.effortMinutes).toBe(60);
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
