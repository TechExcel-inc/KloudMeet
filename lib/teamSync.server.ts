import type { TeamMember } from '@prisma/client';
import { prisma } from './db';
import { fetchKloudUser, freshKloudCompanies } from './kloudAuth';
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
