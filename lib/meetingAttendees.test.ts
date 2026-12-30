import { describe, expect, it } from 'vitest';
import { attendeeName, attendeePreview } from './meetingAttendees';

const member = (id: number, username: string) => ({ teamMemberId: id, displayName: `Member ${id}`, teamMember: { username } });
const guest = (displayName: string) => ({ teamMemberId: null, displayName, teamMember: null });

describe('attendeeName', () => {
  it('uses the login name, without an email domain', () => {
    expect(attendeeName(member(1, 'iris'))).toBe('iris');
    expect(attendeeName(member(1, 'iris@example.com'))).toBe('iris');
  });
  it('uses the typed name for guests', () => {
    expect(attendeeName(guest('Sam'))).toBe('Sam');
  });
});

describe('attendeePreview', () => {
  it('names two people, leaving the host to the host tag', () => {
    expect(attendeePreview([member(1, 'host'), member(2, 'a'), guest('b')], 1)).toEqual(['a', 'b']);
  });
  it('names the host when there is room', () => {
    expect(attendeePreview([member(1, 'host'), member(2, 'a')], 1)).toEqual(['a', 'host']);
    expect(attendeePreview([member(1, 'host')], 1)).toEqual(['host']);
    expect(attendeePreview([], 1)).toEqual([]);
  });
});
