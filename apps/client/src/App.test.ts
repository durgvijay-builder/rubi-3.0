import { describe, expect, it } from 'vitest';
import { MISSING_KEY_MESSAGE } from '@rubi/shared';

describe('@rubi/client M0 smoke check', () => {
  it('links @rubi/shared constants cleanly', () => {
    expect(MISSING_KEY_MESSAGE).toBe('The key is not set. First of all set the key.');
  });
});
