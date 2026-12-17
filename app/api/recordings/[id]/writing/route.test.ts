import { expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { DELETE } from './route';

const fixture = vi.hoisted(() => ({
  remove: vi.fn(), manager: false,
}));
vi.mock('@/lib/recordingShare', () => ({
  loadManagedRecording: async () => fixture.manager
    ? { recording: { id: 9, status: 'READY' } } : new Response(null, { status: 403 }),
  isRecordingResponse: (value: unknown) => value instanceof Response,
}));
vi.mock('@/lib/db', () => ({
  prisma: { recordingWriting: { deleteMany: fixture.remove, findUnique: async () => ({}) } },
}));
vi.mock('@/lib/replayWriting.server', () => ({
  WRITING_STALE_MS: 600000, loadWritings: async () => [{ id: 'legacy-5' }],
}));
const remove = () => DELETE(new NextRequest('https://example.org/api/recordings/test/writing', {
  method: 'DELETE', body: JSON.stringify({ id: 'legacy-3' }),
}), { params: Promise.resolve({ id: 'test' }) });

it('rejects viewers, protects active jobs and removes only the selected recording write', async () => {
  expect((await remove()).status).toBe(403);
  expect(fixture.remove).not.toHaveBeenCalled();
  fixture.manager = true;
  fixture.remove.mockResolvedValueOnce({ count: 0 }).mockResolvedValueOnce({ count: 1 });
  expect((await remove()).status).toBe(409);
  expect(await (await remove()).json()).toMatchObject({ writings: [{ id: 'legacy-5' }] });
  expect(fixture.remove).toHaveBeenCalledWith({ where: {
    recordingId: 9, id: 'legacy-3', OR: [
      { status: { not: 'GENERATING' } },
      { status: 'GENERATING', startedAt: { lte: expect.any(Date) } },
    ],
  } });
});
