import { beforeEach, describe, expect, it, vi } from 'vitest';
import { hostFilter } from '../hostRooms.server';
import { meetingTeamId } from '../meetingTeam.server';

const findMany = vi.hoisted(() => vi.fn());
vi.mock('../db', () => ({ prisma: { teamMember: { findMany } } }));
vi.mock('../meetingTeam.server', () => ({ meetingTeamId: vi.fn() }));

const filter = (query: string) => hostFilter(2, new URLSearchParams(query));
describe('host room history', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(meetingTeamId).mockResolvedValue(7);
    findMany.mockResolvedValue([{ id: 1 }]);
  });

  it('uses the creator across historical join codes and team changes', async () => {
    expect((await filter('hosts=2')).accessFilter).toEqual({ createdByMemberId: 2 });
    expect(meetingTeamId).not.toHaveBeenCalled();
    expect((await filter('')).accessFilter.OR).toHaveLength(2);
  });

  it('limits multiple rooms to verified teammates and restricts private and legacy history to attendance', async () => {
    const result = await filter('hosts=2,1,1,99');
    expect(findMany.mock.calls[0][0].where).toMatchObject({
      status: 'ACTIVE', deletedAt: null, id: { in: [1, 99] },
      OR: [{ memberships: { some: { accountId: 7, status: 'ACTIVE', deletedAt: null } } },
        { ownerRoles: { some: { accountId: 7, status: 'ACTIVE' } } }],
    });
    expect(result.accessFilter.OR).toEqual([{ createdByMemberId: 2 }, {
      accountId: 7, createdByMemberId: { in: [1] },
      OR: [{ accessLevel: { in: ['PUBLIC', 'PROTECTED'] } }, { participants: { some: { teamMemberId: 2 } } }],
    }]);
    expect(result.accessSql.values).toEqual([2, 7, 1, 2]);
  });

  it('switches away from own history and fails closed after team removal', async () => {
    expect((await filter('hosts=1')).accessFilter.createdByMemberId).toEqual({ in: [1] });
    vi.mocked(meetingTeamId).mockResolvedValue(null);
    expect((await filter('hosts=1')).accessSql.sql).toBe('1 = 0');
  });

  it.each(['', '-1', '2,abc', '0', '2147483648'])('rejects invalid selection %s', async raw => {
    expect((await filter('hosts=' + raw)).accessSql.sql).toBe('1 = 0');
  });
});
