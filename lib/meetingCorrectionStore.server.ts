import type { Prisma } from '@prisma/client';
import { prisma } from '@/lib/db';
import { readCorrectionList, type MeetingCorrection } from '@/lib/meetingCorrections';

/*
 * A meeting's corrections are one hidden row (minutes 0, like the suggestions cache) next to its AI Writes,
 * kept with the meeting's first recording so every recording of the meeting shares one list.
 */
export const CORRECTIONS_ID = 'meeting-corrections';

async function listHome(meetingId: number) {
  return prisma.recording.findFirst({ where: { meetingId }, orderBy: { id: 'asc' }, select: { id: true } });
}

/** `removed`: corrections taken back, kept so a write that was written knowing one can be turned back as well. */
export type CorrectionState = { list: MeetingCorrection[]; removed: MeetingCorrection[] };
const REMOVED_LIMIT = 50;

const read = (content: unknown): CorrectionState =>
  ({ list: readCorrectionList(content), removed: readCorrectionList(content, 'removed') });

/** The meeting's corrections. A list that cannot be read must never stop a write or a replay. */
export async function loadCorrectionState(meetingId: number): Promise<CorrectionState> {
  try {
    const home = await listHome(meetingId);
    const row = home && await prisma.recordingWriting.findUnique({
      where: { recordingId_id: { recordingId: home.id, id: CORRECTIONS_ID } }, select: { content: true },
    });
    return read(row?.content);
  } catch (error) {
    console.warn('[corrections] Could not read the list', error instanceof Error ? error.name : 'Unknown');
    return { list: [], removed: [] };
  }
}

export const loadMeetingCorrections = async (meetingId: number) => (await loadCorrectionState(meetingId)).list;

/** Changes the list under a lock, so two people correcting at once both keep their corrections. */
export async function changeCorrections(
  meetingId: number,
  change: (list: MeetingCorrection[], removed: MeetingCorrection[]) => { list: MeetingCorrection[]; removed: MeetingCorrection[] },
): Promise<CorrectionState & { taken: MeetingCorrection[] }> {
  const home = await listHome(meetingId);
  if (!home) throw new Error('This meeting has no recording');
  const key = { recordingId: home.id, id: CORRECTIONS_ID };
  return prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM Recording WHERE id = ${home.id} FOR UPDATE`;
    const row = await tx.recordingWriting.findUnique({ where: { recordingId_id: key }, select: { content: true } });
    const state = read(row?.content);
    const next = change(state.list, state.removed);
    const removed = [...next.removed, ...state.removed].filter(item => !next.list.some(({ id }) => id === item.id)).slice(0, REMOVED_LIMIT);
    const content = { corrections: next.list, removed } as unknown as Prisma.InputJsonValue;
    if (row) await tx.recordingWriting.update({ where: { recordingId_id: key }, data: { content } });
    else await tx.recordingWriting.create({ data: { ...key, minutes: 0, status: 'READY', content } });
    return { list: next.list, removed, taken: next.removed };
  });
}
