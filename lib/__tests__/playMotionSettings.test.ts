import { describe, expect, it } from 'vitest';
import { effectiveMotion, readPlayMotionSettings, resolveLook, TOPIC_LOOKS } from '@/lib/playMotionSettings';
import { recapPointAt, RECAP_SECONDS } from '@/lib/PlayMotion';

describe('AI Play motion settings', () => {
  it('starts at standard motion with sound effects off', () => {
    expect(readPlayMotionSettings(null)).toEqual({ motion: 'standard', sound: false, look: 'auto', shuffle: 0, avatar: 'corner' });
    expect(readPlayMotionSettings('not json')).toEqual({ motion: 'standard', sound: false, look: 'auto', shuffle: 0, avatar: 'corner' });
    expect(readPlayMotionSettings('{"motion":"wild","sound":"yes"}')).toEqual({ motion: 'standard', sound: false, look: 'auto', shuffle: 0, avatar: 'corner' });
  });
  it('keeps a saved choice', () => {
    expect(readPlayMotionSettings('{"motion":"off","sound":true}')).toEqual({ motion: 'off', sound: true, look: 'auto', shuffle: 0, avatar: 'corner' });
  });
  it('plays standard as simple when the system asks for less motion, and leaves the other levels alone', () => {
    expect(effectiveMotion('standard', true)).toBe('simple');
    expect(effectiveMotion('off', true)).toBe('off');
    expect(effectiveMotion('standard', false)).toBe('standard');
  });
  it('fits every recap point, four decisions and four to-dos, inside the recap', () => {
    expect(recapPointAt(7)).toBeLessThan(RECAP_SECONDS);
  });
  it('keeps a chosen look and ignores unknown ones', () => {
    expect(readPlayMotionSettings('{"look":"neon","shuffle":3}')).toMatchObject({ look: 'neon', shuffle: 3 });
    expect(readPlayMotionSettings('{"look":"glitter","shuffle":-1}')).toMatchObject({ look: 'auto', shuffle: 0, avatar: 'corner' });
  });
  it('gives each write a steady Auto look, and Try another always changes it', () => {
    expect(resolveLook('cinema', 7, 'w1')).toBe('cinema');
    const first = resolveLook('auto', 0, 'writing-a');
    expect(resolveLook('auto', 0, 'writing-a')).toBe(first);
    expect(resolveLook('auto', 1, 'writing-a')).not.toBe(first);
    const seen = new Set(Array.from({ length: TOPIC_LOOKS.length }, (_, i) => resolveLook('auto', i, 'writing-a')));
    expect(seen.size).toBe(TOPIC_LOOKS.length);
  });
});

describe('digital avatar setting', () => {
  it('shows in the corner by default and keeps a valid choice', () => {
    expect(readPlayMotionSettings('{"avatar":"side"}').avatar).toBe('side');
    expect(readPlayMotionSettings('{"avatar":"off"}').avatar).toBe('off');
    expect(readPlayMotionSettings('{"avatar":"floating"}').avatar).toBe('corner');
  });
});
