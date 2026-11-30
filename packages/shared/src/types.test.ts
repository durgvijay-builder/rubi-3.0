import { describe, expect, it } from 'vitest';
import { countOpenWithoutEstimate, sumOpenEffort } from './types.js';

describe('sumOpenEffort', () => {
  it('sums todo efforts and treats null as 0', () => {
    expect(
      sumOpenEffort([
        { status: 'todo', effortMinutes: 60 },
        { status: 'todo', effortMinutes: 45 },
        { status: 'todo', effortMinutes: null }
      ])
    ).toBe(105);
  });

  it('excludes done tasks', () => {
    expect(
      sumOpenEffort([
        { status: 'todo', effortMinutes: 60 },
        { status: 'done', effortMinutes: 90 }
      ])
    ).toBe(60);
  });

  it('returns 0 for an empty list', () => {
    expect(sumOpenEffort([])).toBe(0);
  });
});

describe('countOpenWithoutEstimate', () => {
  it('counts open tasks with null effort', () => {
    expect(
      countOpenWithoutEstimate([
        { status: 'todo', effortMinutes: 60 },
        { status: 'todo', effortMinutes: null },
        { status: 'done', effortMinutes: null }
      ])
    ).toBe(1);
  });
});
