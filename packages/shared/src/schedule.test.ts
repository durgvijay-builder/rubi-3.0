import { describe, expect, it } from 'vitest';
import {
  annotateConflicts,
  DEFAULT_DURATION_MIN,
  findConflicts,
  findExistingOverlaps,
  MAX_SEARCH_DAYS,
  nextFreeSlot,
  toInterval,
  type Interval
} from './schedule.js';
import { validateBatchDependencies, type ProposedChange, type TaskDto } from './rulesEngine.js';

const NOW = new Date('2026-12-01T09:00:00+05:30');

function mockTask(
  partial: Pick<TaskDto, 'id' | 'title'> &
    Partial<Omit<TaskDto, 'id' | 'title'>>
): TaskDto {
  return {
    id: partial.id,
    title: partial.title,
    description: null,
    status: 'todo',
    priority: 'medium',
    effortMinutes: 30,
    timeSlot: 'Evening',
    scheduledFor: null,
    deadline: null,
    reminderOffsetMinutes: null,
    createdAt: '2026-12-01T03:30:00.000Z',
    updatedAt: '2026-12-01T03:30:00.000Z',
    subtasks: [],
    reminders: [],
    dependencyIds: [],
    ...partial
  };
}

function isoAtIst(y: number, m: number, d: number, h: number, min = 0): string {
  const sign = h >= 0 ? '+' : '-';
  const hh = String(Math.abs(h)).padStart(2, '0');
  const mm = String(min).padStart(2, '0');
  return new Date(`${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}T${hh}:${mm}:00${sign}05:30`).toISOString();
}

function istSlot(h: number, min: number, day = 1, month = 12): string {
  return isoAtIst(2026, month, day, h, min);
}

describe('toInterval', () => {
  it('defaults effort to 30 minutes and returns null without scheduledFor', () => {
    const iv = toInterval(
      { id: 'a', title: 'Task', scheduledFor: istSlot(18, 0) },
      'a'
    );
    expect(iv).not.toBeNull();
    expect(iv!.end - iv!.start).toBe(DEFAULT_DURATION_MIN * 60_000);
    expect(toInterval({ id: 'b', title: 'None' }, 'b')).toBeNull();
  });
});

describe('half-open overlap', () => {
  it('does not clash adjacent slots and reports 30 min overlap when overlapping', () => {
    const a: Interval = {
      key: 'a',
      taskId: 'a',
      changeId: null,
      title: 'A',
      start: Date.parse(istSlot(18, 0)),
      end: Date.parse(istSlot(19, 0))
    };
    const b: Interval = {
      key: 'b',
      taskId: 'b',
      changeId: null,
      title: 'B',
      start: Date.parse(istSlot(19, 0)),
      end: Date.parse(istSlot(20, 0))
    };
    const c: Interval = {
      key: 'c',
      taskId: 'c',
      changeId: null,
      title: 'C',
      start: Date.parse(istSlot(18, 30)),
      end: Date.parse(istSlot(19, 30))
    };
    expect(
      findExistingOverlaps(
        [
          mockTask({
            id: 'a',
            title: 'A',
            scheduledFor: istSlot(18, 0),
            effortMinutes: 60
          }),
          mockTask({
            id: 'b',
            title: 'B',
            scheduledFor: istSlot(19, 0),
            effortMinutes: 60
          })
        ],
        NOW
      )
    ).toBe(0);

    const overlap = findConflicts(
      [
        {
          id: 'chg-1',
          action: 'reschedule',
          badge: 'Moved',
          title: 'A',
          targetTaskId: 'a',
          scheduledFor: istSlot(18, 0),
          effortMinutes: 60
        } as ProposedChange
      ],
      [
        mockTask({
          id: 'a',
          title: 'A',
          scheduledFor: istSlot(18, 0),
          effortMinutes: 60
        }),
        mockTask({
          id: 'c',
          title: 'C',
          scheduledFor: istSlot(18, 30),
          effortMinutes: 60
        })
      ]
    );
    const hits = overlap.get('chg-1');
    expect(hits?.[0]?.overlapMinutes).toBe(30);
    void a;
    void b;
    void c;
  });
});

describe('batch projection clashes', () => {
  const chemistry: ProposedChange = {
    id: 'c1',
    action: 'add',
    badge: 'New',
    title: 'Chemistry notes',
    scheduledFor: istSlot(18, 0, 2),
    effortMinutes: 60,
    subtasks: [],
    dependencyIds: []
  };
  const biology: ProposedChange = {
    id: 'c2',
    action: 'add',
    badge: 'New',
    title: 'Biology notes',
    scheduledFor: istSlot(18, 0, 2),
    effortMinutes: 60,
    subtasks: [],
    dependencyIds: []
  };

  it('flags same-batch adds against each other via withChangeId', () => {
    const map = findConflicts([chemistry, biology], []);
    expect(map.size).toBe(2);
    expect(map.get('c1')?.[0]?.withChangeId).toBe('c2');
    expect(map.get('c2')?.[0]?.withChangeId).toBe('c1');
  });

  it('clears clash when delete removes the busy interval in the same batch', () => {
    const lab = mockTask({
      id: 'lab',
      title: 'Lab record',
      effortMinutes: 45,
      scheduledFor: istSlot(18, 0)
    });
    const gymMove: ProposedChange = {
      id: 'gym-move',
      action: 'reschedule',
      badge: 'Moved',
      title: 'Gym',
      targetTaskId: 'gym',
      scheduledFor: istSlot(18, 0),
      effortMinutes: 60,
      subtasks: [],
      dependencyIds: []
    };
    const gym = mockTask({
      id: 'gym',
      title: 'Gym',
      effortMinutes: 60,
      scheduledFor: istSlot(19, 0)
    });
    const alone = findConflicts([gymMove], [lab, gym]);
    expect(alone.get('gym-move')?.[0]?.overlapMinutes).toBe(45);

    const delLab: ProposedChange = {
      id: 'del-lab',
      action: 'delete',
      badge: 'Removed',
      title: 'Lab record',
      targetTaskId: 'lab',
      subtasks: [],
      dependencyIds: []
    };
    const cleared = findConflicts([delLab, gymMove], [lab, gym]);
    expect(cleared.size).toBe(0);
  });

  it('removes busy interval when complete is in the same batch', () => {
    const lab = mockTask({
      id: 'lab',
      title: 'Lab record',
      effortMinutes: 45,
      scheduledFor: istSlot(18, 0)
    });
    const doneLab: ProposedChange = {
      id: 'done-lab',
      action: 'complete',
      badge: 'Done',
      title: 'Lab record',
      targetTaskId: 'lab',
      status: 'done',
      subtasks: [],
      dependencyIds: []
    };
    const addOther: ProposedChange = {
      id: 'add-x',
      action: 'add',
      badge: 'New',
      title: 'Other',
      scheduledFor: istSlot(18, 15),
      effortMinutes: 30,
      subtasks: [],
      dependencyIds: []
    };
    const before = findConflicts([addOther], [lab]);
    expect(before.size).toBe(1);
    const after = findConflicts([doneLab, addOther], [lab]);
    expect(after.size).toBe(0);
  });
});

describe('nextFreeSlot', () => {
  const busy: Interval[] = [
    {
      key: 'lab',
      taskId: 'lab',
      changeId: null,
      title: 'Lab record',
      start: Date.parse(istSlot(18, 0)),
      end: Date.parse(istSlot(18, 45))
    },
    {
      key: 'block',
      taskId: 'block',
      changeId: null,
      title: 'Block',
      start: Date.parse(istSlot(19, 0)),
      end: Date.parse(istSlot(20, 0))
    }
  ];

  it('finds Tue 20:00 after jumping past clashes from 18:00', () => {
    const slot = nextFreeSlot({
      desiredStart: Date.parse(istSlot(18, 0)),
      durationMin: 60,
      busy,
      now: NOW.getTime()
    });
    expect(slot).toBe(Date.parse(istSlot(20, 0)));
  });

  it('rolls 21:30 + 60 past 22:00 to next day 08:00', () => {
    const slot = nextFreeSlot({
      desiredStart: Date.parse(istSlot(21, 30)),
      durationMin: 60,
      busy: [],
      now: NOW.getTime()
    });
    expect(slot).toBe(Date.parse(istSlot(8, 0, 2)));
  });

  it('snaps 07:00 to same-day 08:00', () => {
    const slot = nextFreeSlot({
      desiredStart: Date.parse(istSlot(7, 0)),
      durationMin: 30,
      busy: [],
      now: Date.parse(istSlot(6, 0))
    });
    expect(slot).toBe(Date.parse(istSlot(8, 0)));
  });

  it('returns null when duration exceeds work window or week is full', () => {
    expect(
      nextFreeSlot({
        desiredStart: NOW.getTime(),
        durationMin: 900,
        busy: [],
        now: NOW.getTime()
      })
    ).toBeNull();

    const denseBusy: Interval[] = [
      {
        key: 'wall',
        taskId: 'wall',
        changeId: null,
        title: 'Wall',
        start: NOW.getTime(),
        end: NOW.getTime() + MAX_SEARCH_DAYS * 24 * 60 * 60_000
      }
    ];
    expect(
      nextFreeSlot({
        desiredStart: NOW.getTime(),
        durationMin: 60,
        busy: denseBusy,
        now: NOW.getTime()
      })
    ).toBeNull();
  });

  it('returns 15-minute boundaries and matches under TZ=UTC', () => {
    const prev = process.env.TZ;
    process.env.TZ = 'UTC';
    const slot = nextFreeSlot({
      desiredStart: Date.parse(istSlot(18, 7)),
      durationMin: 30,
      busy: [],
      now: NOW.getTime()
    });
    expect(slot! % (15 * 60_000)).toBe(0);
    process.env.TZ = 'America/Los_Angeles';
    const slot2 = nextFreeSlot({
      desiredStart: Date.parse(istSlot(18, 7)),
      durationMin: 30,
      busy: [],
      now: NOW.getTime()
    });
    expect(slot2).toBe(slot);
    process.env.TZ = prev;
  });
});

describe('dependency_order', () => {
  it('warns when dependent starts before prerequisite ends and suggests after it', () => {
    const prereq = mockTask({
      id: 'b',
      title: 'DBMS assignment',
      scheduledFor: istSlot(18, 0),
      effortMinutes: 60
    });
    const dependent = mockTask({
      id: 'a',
      title: 'DSA',
      scheduledFor: istSlot(19, 0),
      effortMinutes: 60,
      dependencyIds: ['b']
    });
    const move: ProposedChange = {
      id: 'move-a',
      action: 'reschedule',
      badge: 'Moved',
      title: 'DSA',
      targetTaskId: 'a',
      scheduledFor: istSlot(18, 30),
      effortMinutes: 60,
      dependencyIds: ['b'],
      subtasks: [],
    };
    const { changes, conflictCount } = annotateConflicts([move], [prereq, dependent], NOW);
    expect(conflictCount).toBe(1);
    expect(changes[0]?.conflicts?.some((c) => c.kind === 'dependency_order')).toBe(true);
    const suggested = Date.parse(changes[0]?.suggestedStart ?? '');
    expect(suggested).toBeGreaterThanOrEqual(Date.parse(istSlot(19, 0)));
  });
});

describe('annotateConflicts cycle guard', () => {
  it('returns conflictCount 0 when the batch has a dependency cycle', () => {
    const a = mockTask({ id: 'a', title: 'A', dependencyIds: ['b'] });
    const b = mockTask({ id: 'b', title: 'B', dependencyIds: ['a'] });
    const change: ProposedChange = {
      id: 'c1',
      action: 'add',
      badge: 'New',
      title: 'X',
      scheduledFor: istSlot(18, 0),
      dependencyIds: ['a'],
      subtasks: [],
    };
    const cycle = validateBatchDependencies([a, b], [change]);
    expect(cycle.hasCycle).toBe(true);
    const { conflictCount, changes } = annotateConflicts([change], [a, b], NOW);
    expect(conflictCount).toBe(0);
    expect(changes[0]?.conflicts).toBeUndefined();
  });
});