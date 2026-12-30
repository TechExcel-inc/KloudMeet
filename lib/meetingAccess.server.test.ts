import { describe, expect, it, vi } from 'vitest';
import { evaluateRecordingView } from './meetingAccess.server';

const findMeeting = vi.hoisted(() => vi.fn());
vi.mock('./db', () => ({ prisma: { meeting: { findUnique: findMeeting } } }));

describe('playback follows the current meeting access level', () => {
  it('rechecks the meeting for the same previously public recording link', async () => {
    const recording = { id: 1, meetingId: 2, teamMemberId: 3, visibility: 'PUBLIC' };
    for (const accessLevel of ['PRIVATE', 'PROTECTED', null, 'PUBLIC']) {
      findMeeting.mockResolvedValueOnce({ accessLevel });
      expect(await evaluateRecordingView(recording, null)).toEqual({
        kind: accessLevel === 'PUBLIC' ? 'watch' : 'sign_in',
      });
    }
    findMeeting.mockResolvedValueOnce(null);
    expect(await evaluateRecordingView(recording, null)).toEqual({ kind: 'refused' });
  });
});
