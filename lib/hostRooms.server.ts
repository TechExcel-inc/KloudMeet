import { Prisma } from '@prisma/client';
import { prisma } from './db';
import { meetingTeamId } from './meetingTeam.server';

function activeHosts(accountId: number): Prisma.TeamMemberWhereInput {
  return {
    status: 'ACTIVE', deletedAt: null,
    OR: [
      { memberships: { some: { accountId, status: 'ACTIVE', deletedAt: null } } },
      { ownerRoles: { some: { accountId, status: 'ACTIVE' } } },
    ],
  };
}

export async function hostRooms(viewer: number) {
  const team = await meetingTeamId(viewer);
  const rows = await prisma.teamMember.findMany({
    where: { OR: [{ id: viewer }, ...(team ? [activeHosts(team)] : [])] },
    select: { id: true, personalRoomId: true, fullName: true, username: true },
    orderBy: { fullName: 'asc' },
  });
  return rows.map(row => ({
    id: row.id, name: row.fullName || row.username, roomId: row.personalRoomId,
  }));
}

type Filter = { accessFilter: Prisma.MeetingWhereInput; accessSql: Prisma.Sql; teamId?: number };

// The creator stays stable across room code changes, scheduled meetings and replays.
// Keep the raw paging predicate and Prisma count/calendar predicate together.
export async function hostFilter(viewer: number, params: URLSearchParams): Promise<Filter> {
  const own = { createdByMemberId: viewer };
  const ownSql = Prisma.sql`m.createdByMemberId = ${viewer}`;
  const attended = { participants: { some: { teamMemberId: viewer } } };
  const attendedSql = Prisma.sql`EXISTS (SELECT 1 FROM MeetingParticipant p
    WHERE p.meetingId = m.id AND p.teamMemberId = ${viewer})`;
  const raw = params.get('hosts');
  if (raw === null) {
    if (params.get('scope') === 'hosted') return { accessFilter: own, accessSql: ownSql };
    return { accessFilter: { OR: [own, attended] }, accessSql: Prisma.sql`(${ownSql} OR ${attendedSql})` };
  }
  const none = { accessFilter: { id: { in: [] } }, accessSql: Prisma.sql`1 = 0` };
  const ids = [...new Set(raw.split(',').map(Number))];
  if (!/^\d+(,\d+)*$/.test(raw) || ids.length > 100 || ids.some(id => id < 1 || id > 2147483647)) return none;
  const fallback = ids.includes(viewer) ? { accessFilter: own, accessSql: ownSql } : none;
  const others = ids.filter(id => id !== viewer);
  if (!others.length) return fallback;
  const teamId = await meetingTeamId(viewer);
  if (!teamId) return fallback;
  const hosts = await prisma.teamMember.findMany({
    where: { ...activeHosts(teamId), id: { in: others } }, select: { id: true },
  });
  const allowed = hosts.map(h => h.id);
  if (!allowed.length) return fallback;
  const shared = {
    accountId: teamId, createdByMemberId: { in: allowed },
    OR: [{ accessLevel: { in: ['PUBLIC', 'PROTECTED'] } }, attended],
  };
  const sharedSql = Prisma.sql`(m.accountId = ${teamId} AND m.createdByMemberId IN (${Prisma.join(allowed)})
    AND (m.accessLevel IN ('PUBLIC','PROTECTED') OR ${attendedSql}))`;
  return {
    teamId,
    accessFilter: ids.includes(viewer) ? { OR: [own, shared] } : shared,
    accessSql: ids.includes(viewer) ? Prisma.sql`(${ownSql} OR ${sharedSql})` : sharedSql,
  };
}
