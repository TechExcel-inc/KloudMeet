import { expect, it, vi } from 'vitest';
import { avatarUsage } from '../avatarUsage.server';

const db = vi.hoisted(() => ({ $queryRaw: vi.fn(), teamMember: { findMany: vi.fn() } }));
vi.mock('../db', () => ({ prisma: db }));

it('lists each assigned member once and ignores guests and unrelated companies', async () => {
  const assignments = JSON.stringify([
    { key: 'member:7', name: 'Old', ref: 'c42-1' },
    { key: 'guest:7', name: 'Guest', ref: 'c42-2' },
    { key: 'member:8', name: 'Other', ref: 'c420-1' },
  ]);
  db.$queryRaw.mockResolvedValue([{ assignments }, { assignments }, { assignments: '{}'}]);
  db.teamMember.findMany.mockResolvedValue([{ id: 7, fullName: 'Alex', username: 'a' }]);
  expect(await avatarUsage(42)).toEqual({ 'c42-1': ['Alex'] });
  expect(db.teamMember.findMany.mock.calls[0][0].where).toMatchObject({
    id: { in: [7] }, status: 'ACTIVE', deletedAt: null,
    OR: [{ memberships: { some: { accountId: 42, status: 'ACTIVE', deletedAt: null } } },
      { ownerRoles: { some: { accountId: 42, status: 'ACTIVE' } } }],
  });
});
