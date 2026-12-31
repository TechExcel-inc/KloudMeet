import { NextRequest, NextResponse } from 'next/server';
import { beforeEach, expect, it, vi } from 'vitest';
import { GET } from '@/app/api/recordings/[id]/writing/portrait/route';

const hooks = vi.hoisted(() => ({
  after: vi.fn(), resume: vi.fn(), access: vi.fn(), status: vi.fn(),
}));
vi.mock('next/server', async original => ({
  ...await original<typeof import('next/server')>(), after: hooks.after,
}));
vi.mock('@/lib/recordingShare', () => ({
  findRecordingByKey: async () => ({ id: 18 }),
  authorizeRecordingView: hooks.access,
  isRecordingResponse: (value: unknown) => value instanceof NextResponse,
}));
vi.mock('@/lib/db', () => ({ prisma: { recordingWriting: { findUnique: async () => ({}) } } }));
vi.mock('@/lib/replayWriting.server', () => ({
  writingState: () => ({ portraitRef: 'photo', portraitOwner: 7 }),
}));
vi.mock('@/lib/writingPortrait.server', () => ({ writingPortraitUrl: async () => 'https://store/photo' }));
vi.mock('@/lib/lipSync.server', () => ({ lipSyncStatus: hooks.status, resumeLipSync: hooks.resume }));

const open = () => GET(new NextRequest('https://meet.test/portrait?writing=legacy-3'),
  { params: Promise.resolve({ id: 'abc' }) });
beforeEach(() => {
  vi.clearAllMocks();
  hooks.access.mockResolvedValue({ canManage: false });
  hooks.status.mockResolvedValue({ interrupted: true, running: false });
});

it('allows an authorized viewer to recover only an interrupted job', async () => {
  expect(await (await open()).json()).toMatchObject({ running: true });
  expect(hooks.after).toHaveBeenCalledTimes(1);
  await hooks.after.mock.calls[0][0]();
  expect(hooks.resume).toHaveBeenCalledWith(18, 'legacy-3');
  hooks.status.mockResolvedValue({ running: false });
  await open();
  expect(hooks.after).toHaveBeenCalledTimes(1);
});

it('denies access before checking or recovering any jobs', async () => {
  hooks.access.mockResolvedValue(new NextResponse(null, { status: 403 }));
  expect((await open()).status).toBe(403);
  expect(hooks.status).not.toHaveBeenCalled();
  expect(hooks.after).not.toHaveBeenCalled();
});
