import { describe, expect, it } from 'vitest';
import { effectiveMotion, readPlayMotionSettings } from '@/lib/playMotionSettings';
import { recapPointAt, RECAP_SECONDS } from '@/lib/PlayMotion';

describe('AI Play motion settings', () => {
  it('starts at standard motion with sound effects off', () => {
    expect(readPlayMotionSettings(null)).toEqual({ motion: 'standard', sound: false });
    expect(readPlayMotionSettings('not json')).toEqual({ motion: 'standard', sound: false });
    expect(readPlayMotionSettings('{"motion":"wild","sound":"yes"}')).toEqual({ motion: 'standard', sound: false });
  });
  it('keeps a saved choice', () => {
    expect(readPlayMotionSettings('{"motion":"off","sound":true}')).toEqual({ motion: 'off', sound: true });
  });
  it('plays standard as simple when the system asks for less motion, and leaves the other levels alone', () => {
    expect(effectiveMotion('standard', true)).toBe('simple');
    expect(effectiveMotion('off', true)).toBe('off');
    expect(effectiveMotion('standard', false)).toBe('standard');
  });
  it('fits every recap point, four decisions and four to-dos, inside the recap', () => {
    expect(recapPointAt(7)).toBeLessThan(RECAP_SECONDS);
  });
});
