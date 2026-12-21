import { NextRequest } from 'next/server';
import { expect, it, vi } from 'vitest';
import { GET } from './route';

const suggestions = vi.hoisted(() => vi.fn());
vi.mock('@/lib/apiAuth', () => ({ requireSession: async () => ({ id: 7 }), isAuthError: () => false }));
vi.mock('@/lib/livekitRooms', () => ({ listRoomsByNames: async () => [] }));
vi.mock('@/lib/meetingRejoin', () => ({
  expireIdleMeetingIfNeeded: async (row: unknown) => row,
  isMeetingPermanentlyClosed: () => true,
}));
vi.mock('@/lib/db', () => ({
  prisma: {
    meeting: { findMany: async () => [{
      id: 10, createdByMemberId: 8, status: 'ENDED',
      recordings: [1, 2, 3, 4].map(id => ({
        id, shareKey: String(id), visibility: id === 3 ? 'PRIVATE' : 'PUBLIC',
        status: id === 4 ? 'UPLOADING' : 'READY', durationSeconds: 60,
      })),
    }] },
    meetingParticipant: { findMany: async () => [] },
    recordingWriting: { findMany: suggestions },
  },
}));

async function refresh() {
  const response = await GET(new NextRequest('https://meet.test/api/account/meetings?ids=10'));
  expect(response.status).toBe(200);
  return (await response.json()).meetings[0].recordings;
}

it('matches titles by recording id and only queries visible ready segments', async () => {
  suggestions.mockResolvedValueOnce([
    { recordingId: 2, content: { suggestions: [null], meetingTitle: 'Release dates' } },
    { recordingId: 1, content: { suggestions: [{ type: 'brief', name: 'Pricing plan' }] } },
  ]);
  expect(await refresh()).toMatchObject([
    { id: 1, title: 'Pricing plan' }, { id: 2, title: 'Release dates' }, { id: 4 },
  ]);
  expect(suggestions).toHaveBeenCalledWith(expect.objectContaining({
    where: { recordingId: { in: [1, 2] }, id: 'writing-suggestions' },
  }));
});

it('keeps the recording list available when titles cannot be loaded', async () => {
  suggestions.mockRejectedValueOnce(new Error('unavailable'));
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    expect(await refresh()).toMatchObject([{ id: 1 }, { id: 2 }, { id: 4 }]);
  } finally {
    warn.mockRestore();
  }
});
