import { NextRequest, NextResponse } from 'next/server';
import { beforeEach, expect, it, vi } from 'vitest';
import { POST } from './route';
import { meetingTeamId } from '@/lib/meetingTeam.server';

const mock = vi.hoisted(() => ({
  session: vi.fn(),
  verified: vi.fn(),
  kloudMeetAccount: { findFirst: vi.fn(), create: vi.fn() },
  accountMembership: { findUnique: vi.fn(), update: vi.fn(), findFirst: vi.fn() },
  accountOwnerAndAdmin: { findFirst: vi.fn(), findUnique: vi.fn(), upsert: vi.fn() },
  systemSetting: { findUnique: vi.fn(), upsert: vi.fn() },
  meeting: { updateMany: vi.fn() },
}));
vi.mock('@/lib/db', () => ({
  prisma: { ...mock, $transaction: (fn: (tx: unknown) => unknown) => fn(mock) },
}));
vi.mock('@/lib/apiAuth', () => ({
  requireSession: mock.session,
  isAuthError: (v: unknown) => v instanceof NextResponse,
}));
vi.mock('@/lib/teamSync.server', () => ({ verifiedCompanies: mock.verified }));
const send = (action: string, body: object = {}) =>
  POST(
    new NextRequest('https://example.org/api/account/teams', {
      method: 'POST',
      body: JSON.stringify({ action, accountId: 10, target: 5, prior: 'MEMBER', ...body }),
    }),
  );
beforeEach(() => {
  vi.resetAllMocks();
  mock.session.mockResolvedValue({ id: 1, username: 'test' });
  mock.kloudMeetAccount.findFirst.mockResolvedValue({ ownersAndAdmins: [{ role: 'OWNER' }] });
  mock.accountMembership.findUnique.mockResolvedValue({ status: 'ACTIVE' });
});
it('requires an authenticated session and active target membership', async () => {
  mock.session.mockResolvedValueOnce(NextResponse.json({}, { status: 401 }));
  expect((await send('choose')).status).toBe(401);
  mock.kloudMeetAccount.findFirst.mockResolvedValue(null);
  for (const action of ['choose', 'move', 'invite', 'ADMIN'])
    expect((await send(action)).status).toBe(403);
  expect(mock.systemSetting.upsert).not.toHaveBeenCalled();
});
it('rechecks membership before using a saved team and falls back to an active account', async () => {
  mock.systemSetting.findUnique.mockResolvedValue({ value: '99' });
  mock.kloudMeetAccount.findFirst.mockResolvedValue(null);
  mock.accountMembership.findFirst.mockResolvedValue({ accountId: 2 });
  expect(await meetingTeamId(1)).toBe(2);
});
it('checks verified Kloud roles and ignores client claims on create', async () => {
  mock.verified.mockResolvedValue([{ id: '8', name: 'Org', role: 2 }]);
  expect((await send('link', { companyId: '8', role: 8 })).status).toBe(403);
  expect(mock.kloudMeetAccount.create).not.toHaveBeenCalled();
  mock.verified.mockResolvedValue([{ id: '8', name: 'Org', role: 7 }]);
  mock.kloudMeetAccount.create.mockResolvedValue({ id: 11 });
  expect((await send('link', { companyId: '8' })).status).toBe(200);
  expect(mock.kloudMeetAccount.create.mock.calls[0][0].data).toMatchObject({
    kloudCompanyId: '8',
    accountName: 'Org',
    ownersAndAdmins: { create: { role: 'OWNER', teamMemberId: 1 } },
  });
  expect(mock.systemSetting.upsert.mock.calls[0][0].create.value).toBe('11');
});
it('allows only an owner to promote a member and preserves owner access', async () => {
  mock.kloudMeetAccount.findFirst.mockResolvedValueOnce({
    ownersAndAdmins: [{ role: 'CO_OWNER' }],
  });
  expect((await send('ADMIN')).status).toBe(403);
  mock.accountOwnerAndAdmin.findUnique.mockResolvedValueOnce({ status: 'ACTIVE', role: 'OWNER' });
  expect((await send('REMOVE', { prior: 'OWNER' })).status).toBe(403);
  expect((await send('REMOVE', { target: 1 })).status).toBe(400);
  expect((await send('ADMIN')).status).toBe(200);
  expect(mock.accountOwnerAndAdmin.upsert).toHaveBeenCalledTimes(1);
});
it('requires source administration and only moves an ended, undeleted meeting owned by the caller', async () => {
  expect((await send('move', { from: 7 })).status).toBe(403);
  expect(mock.meeting.updateMany).not.toHaveBeenCalled();
  mock.accountOwnerAndAdmin.findFirst.mockResolvedValue({ id: 3 });
  mock.meeting.updateMany.mockResolvedValueOnce({ count: 0 }).mockResolvedValueOnce({ count: 1 });
  expect((await send('move', { from: 7 })).status).toBe(409);
  expect((await send('move', { from: 7 })).status).toBe(200);
  expect(mock.meeting.updateMany.mock.calls[0][0]).toMatchObject({
    where: { id: 5, createdByMemberId: 1, status: 'ENDED', accountId: 7, deletedAt: null },
    data: { accountId: 10 },
  });
});
