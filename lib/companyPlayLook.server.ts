import { prisma } from '@/lib/db';
import { isCompanyMember } from '@/lib/meetingAccess.server';
import { isLookChoice, type CompanyPlayLook, type LookChoice } from '@/lib/playLooks';

/** A company's AI Play settings as stored: no look means it has not chosen one. */
export function companyPlayLookOf(row: { playLook: string | null; playLookMembersChoose: boolean } | null): CompanyPlayLook | null {
  if (!row || !isLookChoice(row.playLook)) return null;
  return { look: row.playLook, locked: !row.playLookMembersChoose };
}

/** The look the recording's company sets, for a viewer who belongs to that company. Viewers from
 * outside it (customers, partners, anyone signed out) keep their own settings, so they get none. */
export async function companyPlayLookForViewer(meetingId: number, memberId: number | null): Promise<CompanyPlayLook | null> {
  if (!memberId) return null;
  const meeting = await prisma.meeting.findUnique({
    where: { id: meetingId },
    select: { account: { select: { id: true, deletedAt: true, playLook: true, playLookMembersChoose: true } } },
  });
  const account = meeting?.account;
  if (!account || account.deletedAt) return null;
  const look = companyPlayLookOf(account);
  if (!look || !(await isCompanyMember(account.id, memberId))) return null;
  return look;
}

/** What Company settings → AI Play shows for one company. */
export async function companyPlayForAdmin(accountId: number): Promise<{ id: number; name: string; look: LookChoice | null; membersChoose: boolean } | null> {
  const account = await prisma.kloudMeetAccount.findUnique({
    where: { id: accountId },
    select: { id: true, accountName: true, playLook: true, playLookMembersChoose: true },
  });
  if (!account) return null;
  return {
    id: account.id,
    name: account.accountName,
    look: isLookChoice(account.playLook) ? account.playLook : null,
    membersChoose: account.playLookMembersChoose,
  };
}
