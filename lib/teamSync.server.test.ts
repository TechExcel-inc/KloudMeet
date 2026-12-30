import { beforeEach, expect, it, vi } from 'vitest';
import type { TeamMember } from '@prisma/client';
import { adminDirectory, syncTeamAdmins } from './teamSync.server';

const mock = vi.hoisted(() => ({
  get: vi.fn(),
  sync: vi.fn(),
  login: vi.fn(),
  kloudMeetAccount: { findFirst: vi.fn() },
  teamMember: { findMany: vi.fn() },
  accountOwnerAndAdmin: { updateMany: vi.fn() },
  accountMembership: { updateMany: vi.fn() },
}));
vi.mock('./db', () => ({
  prisma: { ...mock, $transaction: (run: (tx: unknown) => unknown) => run(mock) },
}));
vi.mock('./kloudAuth', async (original) => ({
  ...(await original<typeof import('./kloudAuth')>()),
  meetingServerGet: mock.get,
  syncCompanyRole: mock.sync,
}));
vi.mock('./kloudSubsystem.server', () => ({
  kloudSubsystemConfig: () => ({ id: 99 }),
  ensureKloudMembership: mock.login,
}));
const owner = { id: 1, kloudUserId: '10' } as TeamMember;
const row = { companyId: 42, memberId: 10, role: 7 };
beforeEach(() => {
  vi.resetAllMocks();
  mock.kloudMeetAccount.findFirst.mockResolvedValue({ kloudCompanyId: '42' });
  mock.login.mockResolvedValue({ kloudUserId: '10', token: 'test' });
});
it('does not import from a different company or incomplete directory', async () => {
  mock.get.mockResolvedValueOnce({ total: 1, companyMemberVOList: [row] });
  expect(await adminDirectory('43', 'test')).toBeNull();
  mock.get
    .mockResolvedValueOnce({ total: 2, companyMemberVOList: [row] })
    .mockResolvedValueOnce(null);
  expect(await adminDirectory('42', 'test')).toBeNull();
});
it('rejects mismatched identities and a demoted caller', async () => {
  mock.login.mockResolvedValueOnce({ kloudUserId: '12' });
  expect(await syncTeamAdmins(owner, 2)).toBe(false);
  mock.get.mockResolvedValueOnce({ ...row, role: 2 });
  expect(await syncTeamAdmins(owner, 2)).toBe(false);
  expect(mock.sync).not.toHaveBeenCalled();
});
it('syncs only linked administrator profiles from the complete company directory', async () => {
  mock.get
    .mockResolvedValueOnce(row)
    .mockResolvedValueOnce({
      total: 3,
      companyMemberVOList: [row, { ...row, memberId: 11, role: 2 }],
    })
    .mockResolvedValueOnce({ total: 3, companyMemberVOList: [{ ...row, memberId: 12, role: 8 }] });
  mock.teamMember.findMany.mockResolvedValue([
    { id: 1, kloudUserId: '10' },
    { id: 5, kloudUserId: '12' },
  ]);
  expect(await syncTeamAdmins(owner, 2)).toBe(true);
  expect(mock.teamMember.findMany.mock.calls[0][0].where.kloudUserId.in).toEqual(['10', '12']);
  expect(mock.sync).toHaveBeenCalledTimes(1);
  expect(mock.sync).toHaveBeenCalledWith(
    mock,
    2,
    5,
    expect.objectContaining({ id: '42', role: 8 }),
    true,
  );
  expect(mock.accountOwnerAndAdmin.updateMany.mock.calls[0][0].where).toMatchObject({
    accountId: 2,
    createdBy: 'team-sync',
    role: 'CO_OWNER',
  });
});
