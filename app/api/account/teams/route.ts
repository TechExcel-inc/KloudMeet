import { randomBytes } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/db';
import { requireSession, isAuthError } from '@/lib/apiAuth';
import { chooseTeam, meetingTeamId, teamsFor, mayChangeRole } from '@/lib/meetingTeam.server';
import { verifiedCompanies, syncTeamAdmins } from '@/lib/teamSync.server';
import { canMapKloudCompany, syncKloudMemberships } from '@/lib/kloudAuth';

const reply = (data: unknown, status = 200) =>
  NextResponse.json(data, { status, headers: { 'Cache-Control': 'no-store' } });
const denied = () => reply({ error: 'denied' }, 403);
const invalid = () => reply({ error: 'invalid' }, 400);
const conflict = () => reply({ error: 'changed' }, 409);
const code = () => randomBytes(12).toString('hex').toUpperCase();
const positive = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
const roleName = (role?: string) => (!role ? 'MEMBER' : role === 'OWNER' ? 'OWNER' : 'ADMIN');

export async function GET(req: NextRequest) {
  const member = await requireSession(req);
  if (isAuthError(member)) return member;
  const id = member.id;
  const teams = await prisma.kloudMeetAccount.findMany({
    where: teamsFor(id),
    orderBy: { accountName: 'asc' },
    select: {
      id: true,
      accountName: true,
      accountCode: true,
      kloudCompanyName: true,
      ownersAndAdmins: { where: { status: 'ACTIVE', teamMemberId: id }, select: { role: true } },
    },
  });
  const active = await meetingTeamId(id);
  const selected = Number(req.nextUrl.searchParams.get('team')) || active;
  const team = teams.find((t) => t.id === selected);
  if (!team) return reply({ active: null, teams: [], people: [], meetings: [], id });
  const accountId = team.id;
  const [members, admins, meetings] = await Promise.all([
    prisma.accountMembership.findMany({
      where: {
        accountId,
        status: 'ACTIVE',
        deletedAt: null,
        teamMember: { status: 'ACTIVE', deletedAt: null },
      },
      select: { teamMember: { select: { id: true, fullName: true, username: true } } },
    }),
    prisma.accountOwnerAndAdmin.findMany({
      where: { accountId, status: 'ACTIVE' },
      select: { teamMemberId: true, role: true },
    }),
    prisma.meeting.findMany({
      where: {
        createdByMemberId: id,
        deletedAt: null,
        status: 'ENDED',
        OR: [
          { accountId: null },
          {
            accountId: { not: accountId },
            account: { ownersAndAdmins: { some: { teamMemberId: id, status: 'ACTIVE' } } },
          },
        ],
      },
      select: {
        id: true,
        title: true,
        startedAt: true,
        accountId: true,
        account: { select: { accountName: true } },
        accessLevel: true,
      },
      orderBy: { startedAt: 'desc' },
      take: 100,
    }),
  ]);
  const roles = new Map(admins.map((a) => [a.teamMemberId, a.role]));
  return reply({
    id,
    active,
    selected: accountId,
    meetings,
    teams: teams.map((t) => ({
      id: t.id,
      name: t.accountName,
      roleSync: Boolean(t.kloudCompanyName && t.accountCode.startsWith('linked-team-')),
      company: t.kloudCompanyName,
      role: roleName(t.ownersAndAdmins[0]?.role),
    })),
    people: members.map(({ teamMember: m }) => ({
      id: m.id,
      name: m.fullName || m.username,
      role: roleName(roles.get(m.id)),
    })),
  });
}

export async function POST(req: NextRequest) {
  const member = await requireSession(req);
  if (isAuthError(member)) return member;
  const id = member.id;
  const body = await req.json().catch(() => null);
  const { action, accountId, target } = body ?? {};
  try {
    if (action === 'admins' && positive(accountId)) {
      return (await syncTeamAdmins(member, accountId)) ? reply({ team: accountId }) : denied();
    }
    if (action === 'sync' || action === 'link') {
      const companies = await verifiedCompanies(member);
      if (!companies?.length) return reply({ error: 'verify' }, 409);
      if (action === 'sync') return reply({ companies: await syncKloudMemberships(id, companies) });
      const company = companies.find((c) => c.id === body.companyId && canMapKloudCompany(c));
      if (!company) return denied();
      return await prisma.$transaction(async (tx) => {
        const team = await tx.kloudMeetAccount.create({
          data: {
            accountName: company.name,
            accountCode: 'linked-team-' + code(),
            createdBy: member.username,
            kloudCompanyId: company.id,
            kloudCompanyName: company.name,
            kloudLinkedAt: new Date(),
            kloudLinkedBy: id,
            memberships: { create: { teamMemberId: id, status: 'ACTIVE', joinedVia: 'MANUAL' } },
            ownersAndAdmins: {
              create: {
                teamMemberId: id,
                role: 'OWNER',
                status: 'ACTIVE',
                createdBy: 'team-owner',
              },
            },
          },
        });
        await chooseTeam(tx, id, team.id);
        return reply({ team: team.id });
      });
    }
    if (!positive(accountId)) return invalid();
    return await prisma.$transaction(
      async (tx) => {
        const team = await tx.kloudMeetAccount.findFirst({
          where: { ...teamsFor(id), id: accountId },
          select: {
            ownersAndAdmins: {
              where: { teamMemberId: id, status: 'ACTIVE' },
              select: { role: true },
            },
          },
        });
        if (!team) return denied();
        if (action === 'choose') {
          await chooseTeam(tx, id, accountId);
          return reply({ team: accountId });
        }
        if (action === 'move') {
          if (
            !positive(target) ||
            (body.from !== null && !positive(body.from)) ||
            body.from === accountId
          )
            return invalid();
          if (
            body.from &&
            !(await tx.accountOwnerAndAdmin.findFirst({
              where: {
                accountId: body.from,
                teamMemberId: id,
                status: 'ACTIVE',
                account: { status: 1, deletedAt: null },
              },
            }))
          )
            return denied();
          const updated = await tx.meeting.updateMany({
            where: {
              id: target,
              createdByMemberId: id,
              deletedAt: null,
              status: 'ENDED',
              accountId: body.from,
            },
            data: { accountId, modifiedBy: member.username, modifiedAt: new Date() },
          });
          return updated.count ? reply({ moved: true }) : conflict();
        }
        const actor = roleName(team.ownersAndAdmins[0]?.role);
        if (actor === 'MEMBER') return denied();
        if (action === 'invite') {
          const joinTeamCode = code();
          await tx.kloudMeetAccount.update({ where: { id: accountId }, data: { joinTeamCode } });
          return reply({ code: joinTeamCode });
        }
        if (!positive(target) || target === id) return invalid();
        const key = { accountId, teamMemberId: target };
        const where = { accountId_teamMemberId: key };
        const person = await tx.accountMembership.findUnique({ where });
        const admin = await tx.accountOwnerAndAdmin.findUnique({ where });
        const prior = roleName(admin?.status === 'ACTIVE' ? admin.role : undefined);
        if (
          !person ||
          person.deletedAt ||
          person.status !== 'ACTIVE' ||
          !mayChangeRole(actor, prior, action)
        )
          return denied();
        if (prior !== body.prior) return conflict();
        const assignment = {
          role: 'CO_OWNER',
          status: action === 'ADMIN' ? 'ACTIVE' : 'INACTIVE',
          assignedByMemberId: id,
          modifiedAt: new Date(),
          createdBy: 'team-admin',
        };
        if (admin || action === 'ADMIN')
          await tx.accountOwnerAndAdmin.upsert({
            where,
            create: { ...key, ...assignment },
            update: assignment,
          });
        if (action === 'REMOVE')
          await tx.accountMembership.update({
            where,
            data: { status: 'REMOVED', deletedBy: 'team-admin', deletedAt: new Date() },
          });
        return reply({ ok: true });
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && ['P2002', 'P2034'].includes(e.code))
      return conflict();
    return reply({ error: 'unavailable' }, 503);
  }
}
