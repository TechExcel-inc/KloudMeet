import { beforeEach, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { loadManagedRecording, loadWritingEditor } from './recordingShare';

const db = vi.hoisted(() => ({
  meeting: { findUnique: vi.fn() },
  recording: { findUnique: vi.fn() },
  accountOwnerAndAdmin: { findFirst: vi.fn() },
  session: vi.fn(), view: vi.fn(),
}));
vi.mock('@/lib/db', () => ({ prisma: db }));
vi.mock('@/lib/getSessionTeamMember', () => ({ getSessionTeamMember: db.session }));
vi.mock('@/lib/meetingAccess.server', () => ({ evaluateRecordingView: db.view }));

const req = new NextRequest('https://example.org/api/recordings/7/writing');
const recording = { createdAt: new Date(), id: 7, meetingId: 3, teamMemberId: 2, shareKey: 'example' };
beforeEach(() => {
  vi.resetAllMocks();
  db.recording.findUnique.mockResolvedValue(recording);
  db.meeting.findUnique.mockResolvedValue({ createdByMemberId: 1, accountId: 12 });
  db.session.mockResolvedValue({ id: 8 });
  db.view.mockResolvedValue({ kind: 'watch' });
  db.accountOwnerAndAdmin.findFirst.mockResolvedValue({ id: 9 });
});

it('grants AI editing only for active administration of the meeting account', async () => {
  expect(await loadWritingEditor(req, '7')).toMatchObject({ memberId: 8, canManage: false });
  expect(db.accountOwnerAndAdmin.findFirst).toHaveBeenCalledWith({
    where: { accountId: 12, teamMemberId: 8, status: 'ACTIVE', account: { status: 1 } },
    select: { id: true },
  });
  expect(await loadManagedRecording(req, '7')).toMatchObject({ status: 403 });
});
it('rejects viewers without a matching active role and meetings without an account', async () => {
  db.accountOwnerAndAdmin.findFirst.mockResolvedValueOnce(null);
  expect(await loadWritingEditor(req, '7')).toMatchObject({ status: 403 });
  db.meeting.findUnique.mockResolvedValue({ createdByMemberId: 1, accountId: null });
  expect(await loadWritingEditor(req, '7')).toMatchObject({ status: 403 });
  expect(db.accountOwnerAndAdmin.findFirst).toHaveBeenCalledTimes(1);
});
it('does not bypass private replay restrictions, deletion or sign-in', async () => {
  db.view.mockResolvedValueOnce({ kind: 'refused' });
  expect(await loadWritingEditor(req, '7')).toMatchObject({ status: 403 });
  db.recording.findUnique.mockResolvedValueOnce({ ...recording, deletedAt: new Date() });
  expect(await loadWritingEditor(req, '7')).toMatchObject({ status: 404 });
  db.session.mockResolvedValue(null);
  expect(await loadWritingEditor(req, '7')).toMatchObject({ status: 401 });
  expect(db.accountOwnerAndAdmin.findFirst).not.toHaveBeenCalled();
});
it.each([1, 2])('retains manager rights for host and recorder %i', async id => {
  db.session.mockResolvedValue({ id });
  expect(await loadWritingEditor(req, '7')).toMatchObject({ memberId: id, canManage: true });
  expect(db.accountOwnerAndAdmin.findFirst).not.toHaveBeenCalled();
});

it('allows an admin through create and edit validation but rejects deletion', async () => {
  const { POST, PATCH, DELETE } = await import('../app/api/recordings/[id]/writing/route');
  const context = { params: Promise.resolve({ id: '7' }) };
  const request = (method: string) => new NextRequest(req.url, { method, body: '{}' });
  expect((await POST(request('POST'), context)).status).toBe(400);
  expect((await PATCH(request('PATCH'), context)).status).toBe(400);
  expect((await DELETE(request('DELETE'), context)).status).toBe(403);
  db.accountOwnerAndAdmin.findFirst.mockResolvedValue(null);
  expect((await POST(request('POST'), context)).status).toBe(403);
  expect((await PATCH(request('PATCH'), context)).status).toBe(403);
});
