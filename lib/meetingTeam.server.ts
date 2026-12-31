import type { Prisma } from '@prisma/client';
import { prisma } from './db';

export const teamKey = (id: number) => 'meeting-team:' + id;
export const activeTeam = { status: 1, deletedAt: null };
export function teamsFor(id: number) {
  return {
    ...activeTeam,
    OR: [
      { memberships: { some: { teamMemberId: id, status: 'ACTIVE', deletedAt: null } } },
      { ownersAndAdmins: { some: { teamMemberId: id, status: 'ACTIVE' } } },
    ],
  };
}

// The meeting preference is independent of the subscription and payment account.
export async function meetingTeamId(id: number, db: Prisma.TransactionClient = prisma) {
  const saved = await db.systemSetting.findUnique({
    where: { key: teamKey(id) },
    select: { value: true },
  });
  const preferred = Number(saved?.value);
  if (
    preferred &&
    (await db.kloudMeetAccount.findFirst({
      where: { ...teamsFor(id), id: preferred },
      select: { id: true },
    }))
  )
    return preferred;
  const admin = await db.accountOwnerAndAdmin.findFirst({
    where: { teamMemberId: id, status: 'ACTIVE', account: activeTeam },
    orderBy: { id: 'asc' },
    select: { accountId: true },
  });
  if (admin) return admin.accountId;
  const member = await db.accountMembership.findFirst({
    where: { teamMemberId: id, status: 'ACTIVE', deletedAt: null, account: activeTeam },
    orderBy: { id: 'asc' },
    select: { accountId: true },
  });
  return member?.accountId ?? null;
}

export async function chooseTeam(db: Prisma.TransactionClient, id: number, team: number) {
  const key = teamKey(id);
  const value = String(team);
  return db.systemSetting.upsert({
    where: { key },
    create: { key, value },
    update: { value, modifiedAt: new Date() },
  });
}

export function mayChangeRole(actor: string, target: string, action: string) {
  if (target === 'OWNER') return false;
  if (actor === 'OWNER') return ['ADMIN', 'MEMBER', 'REMOVE'].includes(action);
  return actor === 'ADMIN' && target === 'MEMBER' && action === 'REMOVE';
}
