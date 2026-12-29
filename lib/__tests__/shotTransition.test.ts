import { describe, expect, it } from 'vitest';
import { SHOT_TRANSITIONS, TOPIC_LOOKS, shotTransition } from '@/lib/playMotionSettings';

describe('shot transitions', () => {
  it('takes the look set in turn, so two screenshots in a row never share one', () => {
    for (const look of TOPIC_LOOKS) {
      const picks = Array.from({ length: 12 }, (_, n) => shotTransition(look, 'write-1', 0, n));
      for (const pick of picks) expect(SHOT_TRANSITIONS[look]).toContain(pick);
      for (let n = 1; n < picks.length; n++) expect(picks[n]).not.toBe(picks[n - 1]);
    }
  });
  it('is the same for the same write and changes with Try another', () => {
    expect(shotTransition('neon', 'abc', 0, 3)).toBe(shotTransition('neon', 'abc', 0, 3));
    expect(shotTransition('neon', 'abc', 1, 3)).not.toBe(shotTransition('neon', 'abc', 0, 3));
  });
});
