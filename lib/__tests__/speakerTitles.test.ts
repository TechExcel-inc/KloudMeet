import { describe, expect, it } from 'vitest';
import { speakerTitles, type ReplayMember } from '@/lib/replayScript';

const member = (id: number, displayName: string, fullName: string | null, jobTitle?: string | null): ReplayMember =>
  ({ displayName, member: { id, username: 'u' + id, fullName, jobTitle } });

describe('speaker job titles (board 26)', () => {
  it('finds a title by the speaker key or by their name', () => {
    const titleOf = speakerTitles([member(1, 'Wang', 'Wang Xiaoming', ' Product manager ')]);
    expect(titleOf({ key: 'member:1', name: 'anything' })).toBe('Product manager');
    expect(titleOf({ name: 'Wang' })).toBe('Product manager');
    expect(titleOf({ name: 'Wang Xiaoming' })).toBe('Product manager');
  });

  it('gives none to guests, people without a title, unknown speakers and shared names', () => {
    const titleOf = speakerTitles([
      { displayName: 'Guest', member: null },
      member(2, 'Li', 'Li Na', ''),
      member(3, 'Zhang', null, 'Designer'),
      member(4, 'Zhang', null, 'Engineer'),
    ]);
    expect(titleOf({ name: 'Guest' })).toBeUndefined();
    expect(titleOf({ name: 'Li' })).toBeUndefined();
    expect(titleOf({ name: 'Speaker 2' })).toBeUndefined();
    expect(titleOf({ name: 'Zhang' })).toBeUndefined();
    expect(titleOf({ key: 'member:4', name: 'Zhang' })).toBe('Engineer');
    expect(titleOf(null)).toBeUndefined();
  });
});
