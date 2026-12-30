import type { Prisma } from '@prisma/client';
import { isSummaryLevel, isWritingLanguage } from './replayWriting';
import { readPresentation } from './meetingPresentation';

// Lock the recording before publishing so overlapping writers cannot both become current.
// Keep superseded content for revision checks and restoring a dismissed improvement.
export async function retireSummaryEditions(
  tx: Prisma.TransactionClient,
  recordingId: number,
  language: string,
) {
  const lang = language.toLowerCase().split(/[-_]/)[0];
  if (!isWritingLanguage(lang) || lang === 'auto') return;
  const rows = await tx.recordingWriting.findMany({
    where: { recordingId, status: 'READY', minutes: { gt: 0 } },
    orderBy: [{ startedAt: 'desc' }, { id: 'desc' }],
    select: { id: true, content: true },
  });
  const same = rows.filter((row) => {
    const c = row.content;
    return (
      c &&
      typeof c === 'object' &&
      !Array.isArray(c) &&
      isSummaryLevel(c.writingType) &&
      readPresentation(c)?.language?.toLowerCase().split(/[-_]/)[0] === lang
    );
  });
  if (same.length > 1)
    await tx.recordingWriting.updateMany({
      where: { recordingId, status: 'READY', id: { in: same.slice(1).map((r) => r.id) } },
      data: { status: 'SUPERSEDED' },
    });
}
