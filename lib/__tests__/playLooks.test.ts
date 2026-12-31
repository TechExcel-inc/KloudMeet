import { describe, expect, it } from 'vitest';
import { isLookChoice, pickLook } from '@/lib/playLooks';
import { readPlayMotionSettings } from '@/lib/playMotionSettings';
import { companyPlayLookOf } from '@/lib/companyPlayLook.server';

describe('company AI Play look (board 25)', () => {
  const mine = { look: 'editorial' as const, ownLook: true };
  const untouched = { look: 'auto' as const, ownLook: false };

  it('keeps everyone on their own look when the company sets none', () => {
    expect(pickLook(mine, null)).toEqual({ choice: 'editorial', fromCompany: false });
    expect(pickLook(untouched, null)).toEqual({ choice: 'auto', fromCompany: false });
  });

  it('locks every member to the company look', () => {
    expect(pickLook(mine, { look: 'neon', locked: true })).toEqual({ choice: 'neon', fromCompany: true });
  });

  it('starts members on the company look until they pick their own', () => {
    const company = { look: 'neon' as const, locked: false };
    expect(pickLook(untouched, company)).toEqual({ choice: 'neon', fromCompany: true });
    expect(pickLook(mine, company)).toEqual({ choice: 'editorial', fromCompany: false });
  });

  it('reads the stored company setting: no look means none set', () => {
    expect(companyPlayLookOf({ playLook: null, playLookMembersChoose: false })).toBeNull();
    expect(companyPlayLookOf({ playLook: 'bogus', playLookMembersChoose: false })).toBeNull();
    expect(companyPlayLookOf({ playLook: 'auto', playLookMembersChoose: false })).toEqual({ look: 'auto', locked: true });
    expect(companyPlayLookOf({ playLook: 'cinema', playLookMembersChoose: true })).toEqual({ look: 'cinema', locked: false });
  });

  it('knows the looks, and settings saved before this change have not picked their own', () => {
    expect(isLookChoice('poster')).toBe(true);
    expect(isLookChoice('company')).toBe(false);
    expect(readPlayMotionSettings(JSON.stringify({ look: 'neon' })).ownLook).toBe(false);
    expect(readPlayMotionSettings(JSON.stringify({ look: 'neon', ownLook: true })).ownLook).toBe(true);
  });
});
