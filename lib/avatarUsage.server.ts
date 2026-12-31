import { prisma } from './db';
import { readWritingAvatars } from './avatarMoments';

// Only current, identified speakers assigned to company avatars. Never infer
// membership from a matching name, the recording owner or the meeting host.
export async function avatarUsage(accountId: number): Promise<Record<string, string[]>> {
  const rows = await prisma.$queryRaw<{ assignments: string }[]>`
    SELECT CAST(JSON_EXTRACT(w.content, '$.avatars') AS CHAR CHARACTER SET utf8mb4) AS assignments
    FROM RecordingWriting w
    JOIN Recording r ON r.id = w.recordingId
    JOIN Meeting m ON m.id = r.meetingId
    WHERE m.accountId = ${accountId} AND m.deletedAt IS NULL AND r.deletedAt IS NULL
      AND w.status = 'READY' AND JSON_LENGTH(w.content, '$.avatars') > 0`;
  const refs = new Map<number, Set<string>>();
  for (const row of rows) {
    for (const { key, ref } of readWritingAvatars(JSON.parse(row.assignments)) ?? []) {
      const match = /^member:([1-9]\d*)$/.exec(key);
      if (!match || !ref.startsWith('c' + accountId + '-')) continue;
      const id = Number(match[1]);
      if (id > 2147483647) continue;
      if (!refs.has(id)) refs.set(id, new Set());
      refs.get(id)!.add(ref);
    }
  }
  const result: Record<string, string[]> = {};
  if (!refs.size) return result;
  const members = await prisma.teamMember.findMany({
    where: { id: { in: [...refs.keys()] }, status: 'ACTIVE', deletedAt: null, OR: [
      { memberships: { some: { accountId, status: 'ACTIVE', deletedAt: null } } },
      { ownerRoles: { some: { accountId, status: 'ACTIVE' } } },
    ] },
    select: { id: true, fullName: true, username: true },
    orderBy: [{ fullName: 'asc' }, { id: 'asc' }],
  });
  for (const member of members) {
    for (const ref of refs.get(member.id) ?? []) (result[ref] ??= []).push(member.fullName?.trim() || member.username);
  }
  return result;
}
