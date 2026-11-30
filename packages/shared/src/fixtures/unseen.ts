import type { TaskDto } from '../types.js';

/** Fixed Tuesday morning IST reference for unseen-sentence regressions. */
export const UNSEEN_REF = new Date('2026-12-01T09:00:00+05:30');

function mockUnseenTask(
  partial: Pick<TaskDto, 'id' | 'title' | 'priority' | 'effortMinutes' | 'scheduledFor'>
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

/**
 * Seed tasks for §B.6 unseen sentences (IST clocks stored as UTC ISO).
 * Tue 1 Dec 18:00 / 19:00, Wed 2 Dec 10:00, Thu 3 Dec 17:00.
 */
export const UNSEEN_TASKS: TaskDto[] = [
  mockUnseenTask({
    id: 't1',
    title: 'Lab record',
    priority: 'medium',
    effortMinutes: 45,
    scheduledFor: '2026-12-01T12:30:00.000Z'
  }),
  mockUnseenTask({
    id: 't2',
    title: 'DBMS assignment',
    priority: 'medium',
    effortMinutes: 60,
    scheduledFor: '2026-12-02T04:30:00.000Z'
  }),
  mockUnseenTask({
    id: 't3',
    title: 'Gym',
    priority: 'medium',
    effortMinutes: 60,
    scheduledFor: '2026-12-01T13:30:00.000Z'
  }),
  mockUnseenTask({
    id: 't4',
    title: 'ML test preparation',
    priority: 'low',
    effortMinutes: 90,
    scheduledFor: '2026-12-03T11:30:00.000Z'
  })
];

export interface UnseenSentence {
  id: number;
  sentence: string;
  expected: string;
}

/** Fifteen unseen sentences from the hinglish-pipeline brief §B.6. */
export const UNSEEN_SENTENCES: UnseenSentence[] = [
  {
    id: 1,
    sentence: 'Okay can you schedule task for physics revision kal shaam ko 7 baje',
    expected: 'add "Physics revision", Wed 2 Dec 19:00'
  },
  {
    id: 2,
    sentence: 'परसों शाम पांच बजे डीबीएमएस असाइनमेंट जमा करना है',
    expected: 'DBMS assignment (t2) moved to Thu 3 Dec 17:00 (reschedule or deadline)'
  },
  {
    id: 3,
    sentence: 'Gym ko parso shift kar do aur lab record ka reminder ek ghanta pehle laga do',
    expected: 'reschedule Gym → Thu 3 Dec 19:00; remind Lab record offset 60'
  },
  {
    id: 4,
    sentence: 'Kal teen baje Rahul ko call karna hai phir uske baad market jaana hai',
    expected: 'add Rahul call Wed 2 Dec 15:00; add Market Wed 2 Dec'
  },
  {
    id: 5,
    sentence: 'Sunday ko room saaf karna hai, also remind me on Saturday night',
    expected: 'add Room Sun 6 Dec; reminder Sat 5 Dec 21:00'
  },
  {
    id: 6,
    sentence:
      'So basically I need to finish OS notes by Thursday and also the gym thing move it to 8 pm',
    expected: 'add OS notes deadline Thu 3 Dec; reschedule Gym → Tue 1 Dec 20:00'
  },
  {
    id: 7,
    sentence: 'DBMS wala kaam ho gaya',
    expected: 'complete DBMS assignment'
  },
  {
    id: 8,
    sentence: 'Lab record ko high priority bana do please',
    expected: 'priority high on Lab record'
  },
  {
    id: 9,
    sentence: 'Mujhe yaad dilana ki kal subah 8 baje medicine leni hai',
    expected: 'add Medicine Wed 2 Dec 08:00 with reminder'
  },
  {
    id: 10,
    sentence: 'Next task kya hai',
    expected: '0 cards; commandAction next_task → Lab record'
  },
  {
    id: 11,
    sentence: 'Gym ek ghanta aage kar do',
    expected: 'reschedule Gym → Tue 1 Dec 20:00'
  },
  {
    id: 12,
    sentence: 'Aaj raat 9 baje Python practice aur 9 baje hi DSA practice bhi',
    expected: 'add Python practice + DSA practice Tue 21:00 (clash)'
  },
  {
    id: 13,
    sentence: 'Meeting with professor wednesday 11 am for half an hour',
    expected: 'add Meeting with professor Wed 2 Dec 11:00 effort 30'
  },
  {
    id: 14,
    sentence: 'ML test prep cancel karo, uski jagah project report likhni hai kal',
    expected: 'delete ML test preparation + add Project report Wed 2 Dec'
  },
  {
    id: 15,
    sentence: 'सात बजे योगा करना है',
    expected: 'add Yoga Tue 1 Dec 19:00 (clash with Gym)'
  }
];

export const UNSEEN_JUNK_GUARDS: string[] = [
  'okay so um',
  'can you',
  'haan theek hai',
  'matlab woh wala',
  'asdf qwer'
];
