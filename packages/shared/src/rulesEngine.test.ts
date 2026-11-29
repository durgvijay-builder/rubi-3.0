import { describe, expect, it } from 'vitest';
import {
  cleanTranscript,
  extractProposedChangesWithRules,
  SAMPLE_VOICE_SENTENCE,
  validateBatchDependencies,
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
