import { describe, expect, it } from 'vitest';
import { SHOT_MOVING_MS, SHOT_RETRY_MS, shotDue } from '@/lib/shareShot';

const look = (over: Partial<Parameters<typeof shotDue>[0]>) =>
  shotDue({ changed: true, moving: false, sinceSentMs: 0, sinceFailMs: null, ...over });

describe('shotDue', () => {
  it('captures a changed screen once it is still', () => {
    expect(look({})).toBe(true);
  });

  it('does not capture a screen that has not changed', () => {
    expect(look({ changed: false, sinceSentMs: SHOT_MOVING_MS * 10 })).toBe(false);
  });

  it('waits while the screen is moving, but not for ever', () => {
    expect(look({ moving: true, sinceSentMs: SHOT_MOVING_MS - 1 })).toBe(false);
    expect(look({ moving: true, sinceSentMs: SHOT_MOVING_MS })).toBe(true);
  });

  it('tries the same screen again after a failed upload, after a pause', () => {
    expect(look({ sinceFailMs: SHOT_RETRY_MS - 1 })).toBe(false);
    expect(look({ sinceFailMs: SHOT_RETRY_MS })).toBe(true);
  });

  it('holds back a moving screen too while a failure is recent', () => {
    expect(look({ moving: true, sinceSentMs: SHOT_MOVING_MS, sinceFailMs: 0 })).toBe(false);
  });
});
