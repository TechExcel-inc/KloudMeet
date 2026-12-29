import type { TeamMember } from '@prisma/client';
import { prisma } from './db';
import {
  canMapKloudCompany,
  meetingServerGet,
  syncCompanyRole,
  fetchKloudUser,
  freshKloudCompanies,
} from './kloudAuth';
import { ensureKloudMembership, kloudSubsystemConfig } from './kloudSubsystem.server';

export async function verifiedCompanies(member: TeamMember) {
  const config = kloudSubsystemConfig();
  if (!config) return member.kloudUserId ? freshKloudCompanies(member) : null;
  const login = await ensureKloudMembership(member);
  if (!login || (member.kloudUserId && login.kloudUserId !== member.kloudUserId)) return null;
  const linked = await prisma.teamMember.findUnique({
    where: { id: member.id },
    select: { kloudUserId: true },
  });
  if (linked?.kloudUserId !== login.kloudUserId) return null;
  const user = await fetchKloudUser(login.token);
  if (user?.id !== linked.kloudUserId) return null;
  // The shared document subsystem is never itself a team.
  return user.companies.filter((c) => c.id !== String(config.id));
}

type DirectoryPage = {
  total: number;
  companyMemberVOList: Array<{ companyId: number; memberId: number; role: number }>;
};

// Read the authoritative directory with the owner's own Kloud login. Never use the cached
// sign-in snapshots of other people or match a display name or email address.
export async function adminDirectory(companyId: string, token: string) {
  const members = new Map<string, number>();
  for (let page = 1; page <= 100; page++) {
    const data = (await meetingServerGet(
      '/company_member/all_members?companyId=' +
        encodeURIComponent(companyId) +
        '&pageIndex=' +
        page +
        '&pageSize=100',
      token,
    )) as DirectoryPage | null;
    if (
      !data ||
      !Number.isSafeInteger(data.total) ||
      !Array.isArray(data.companyMemberVOList) ||
      !data.companyMemberVOList.length
    )
      return null;
    for (const row of data.companyMemberVOList) {
      if (
        String(row.companyId) !== companyId ||
        !Number.isSafeInteger(row.memberId) ||
        row.memberId <= 0
      )
        return null;
      members.set(String(row.memberId), Number.isInteger(row.role) ? row.role : 0);
    }
    if (members.size === data.total) return members;
  }
  return null;
}

export async function syncTeamAdmins(member: TeamMember, accountId: number) {
  const owner = { teamMemberId: member.id, role: 'OWNER', status: 'ACTIVE' };
  const where = {
    id: accountId,
    status: 1,
    deletedAt: null,
    ownersAndAdmins: { some: owner },
    accountCode: { startsWith: 'linked-team-' },
  };
  const team = await prisma.kloudMeetAccount.findFirst({
    where,
    select: { kloudCompanyId: true, kloudCompanyName: true },
  });
  const companyId = team?.kloudCompanyId;
  if (
    !companyId ||
    !member.kloudUserId ||
    !kloudSubsystemConfig() ||
    companyId === String(kloudSubsystemConfig()?.id)
  )
    return false;
  const login = await ensureKloudMembership(member);
  if (!login || login.kloudUserId !== member.kloudUserId) return false;
  const company = { id: companyId, name: team.kloudCompanyName || '' };
  const current = (await meetingServerGet(
    '/company_member/member?companyId=' +
      encodeURIComponent(companyId) +
      '&memberId=' +
      encodeURIComponent(login.kloudUserId),
    login.token,
  )) as { role: number; companyId: number; memberId: number } | null;
  if (
    !current ||
    String(current.memberId) !== login.kloudUserId ||
    String(current.companyId) !== companyId ||
    !canMapKloudCompany({ ...company, role: current.role })
  )
    return false;
  const directory = await adminDirectory(companyId, login.token);
  if (
    !directory ||
    !canMapKloudCompany({ ...company, role: directory.get(login.kloudUserId) ?? null })
  )
    return false;
  const ids = [...directory]
    .filter(([, role]) => canMapKloudCompany({ ...company, role }))
    .map(([id]) => id);
  return prisma.$transaction(
    async (tx) => {
      if (
        !(await tx.kloudMeetAccount.findFirst({
          where: { ...where, kloudCompanyId: companyId },
          select: { id: true },
        }))
      )
        return false;
      const admins = await tx.teamMember.findMany({
        where: { status: 'ACTIVE', deletedAt: null, kloudUserId: { in: ids } },
        select: { id: true, kloudUserId: true },
      });
      for (const user of admins) {
        if (user.id !== member.id && user.kloudUserId) {
          await syncCompanyRole(
            tx,
            accountId,
            user.id,
            { ...company, role: directory.get(user.kloudUserId) ?? null },
            true,
          );
        }
      }
      await tx.accountMembership.updateMany({
        where: {
          accountId,
          joinedVia: 'KLOUD',
          status: 'ACTIVE',
          teamMember: { kloudUserId: { notIn: [...directory.keys()] } },
        },
        data: { status: 'REMOVED', deletedBy: 'kloud-sync', deletedAt: new Date() },
      });
      await tx.accountOwnerAndAdmin.updateMany({
        where: {
          accountId,
          createdBy: 'team-sync',
          role: 'CO_OWNER',
          status: 'ACTIVE',
          teamMemberId: { notIn: admins.map((a) => a.id) },
        },
        data: { status: 'INACTIVE', modifiedAt: new Date() },
      });
      return true;
    },
    { isolationLevel: 'Serializable', timeout: 15000 },
  );
}
