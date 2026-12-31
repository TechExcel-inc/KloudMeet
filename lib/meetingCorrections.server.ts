import { Prisma, type Recording, type RecordingWriting } from '@prisma/client';
import { prisma } from '@/lib/db';
import { correctWriting, sameJson } from '@/lib/meetingCorrections';
import { loadCorrectionState, type CorrectionState } from '@/lib/meetingCorrectionStore.server';
import { readPresentation, type MeetingPresentation } from '@/lib/meetingPresentation';
import { writingPermissionsForViewer } from '@/lib/recordingShare';
import { isWritingVoice, NOTES_AUDIO_ID, WRITING_SUGGESTIONS_ID } from '@/lib/replayWriting';
import { writingRevision, writingState } from '@/lib/replayWriting.server';
import { loadReplaySpokenNames } from '@/lib/replaySpokenNames.server';
import { prepareSmartPlayVoice } from '@/lib/smartPlayNarration.server';
import { queueLipSync } from '@/lib/lipSync.server';
import { writingInkId } from '@/lib/writingInk';
import { isWritingVersionRow } from '@/lib/writingVersions.server';

/*
 * Board 35: brings the AI Writes of a meeting in line with its corrections. Each write is worked out from its
 * own original wording (lib/meetingCorrections.ts), so running this again is always safe.
 */

export type WriteResult = { id: string; status: 'done' | 'failed'; places: number };
type Changed = { recordingId: number; id: string };

const isObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const keyOf = (row: Pick<RecordingWriting, 'recordingId' | 'id'>) => ({ recordingId_id: { recordingId: row.recordingId, id: row.id } });
const revisionOf = (row: RecordingWriting) => {
  const state = writingState({ ...row, status: 'READY' });
  return state && writingRevision(state);
};

/** Writes whose words can be corrected: finished ones, languages switched off, and originals waiting for a repair to be applied. */
export async function correctableRows(recordingId: number) {
  const rows = await prisma.recordingWriting.findMany({
    where: { recordingId, minutes: { gt: 0 }, id: { notIn: [NOTES_AUDIO_ID, WRITING_SUGGESTIONS_ID] }, status: { in: ['READY', 'LANGUAGE_OFF', 'SUPERSEDED'] } },
    orderBy: [{ startedAt: 'asc' }, { id: 'asc' }],
  });
  return rows.filter(row => readPresentation(row.content) && !isWritingVersionRow(row));
}

export function correctRow(row: RecordingWriting, state: CorrectionState) {
  const content = readPresentation(row.content) as MeetingPresentation;
  return correctWriting({ name: row.name ?? content.title, description: row.description ?? '', content }, state.list, state.removed);
}

/** What people drew stays on the write: the same drawings, now under the corrected topics. */
async function carryInk(row: RecordingWriting, from: string, to: string) {
  const ink = await prisma.recordingWriting.findUnique({ where: { recordingId_id: { recordingId: row.recordingId, id: writingInkId(row.id, from) } } });
  const titles = readPresentation(row.content)?.slides.map(slide => slide.title);
  if (!ink || !isObject(ink.content) || !titles) return;
  const id = writingInkId(row.id, to);
  const content = { ...ink.content, titles } as Prisma.InputJsonValue;
  await prisma.recordingWriting.upsert({
    where: { recordingId_id: { recordingId: row.recordingId, id } },
    create: { recordingId: row.recordingId, id, minutes: 0, status: 'READY', content },
    update: { content, startedAt: new Date() },
  });
}

/** Corrects one write. Null when someone else kept changing it. */
async function syncRow(first: RecordingWriting, state: CorrectionState) {
  let row: RecordingWriting | null = first;
  for (let attempt = 0; attempt < 3 && row; attempt++) {
    const result = correctRow(row, state);
    const stored = row.content as Prisma.JsonObject;
    const next = result.content as unknown as Prisma.JsonObject;
    const places = Object.values(result.counts).reduce((sum, count) => sum + count, 0);
    const bookkeeping = !sameJson([stored.uncorrected, stored.correctionsKnown], [next.uncorrected, next.correctionsKnown]);
    if (!result.changed && !bookkeeping) return { places, changed: false };
    const before = revisionOf(row);
    const saved = await prisma.recordingWriting.updateMany({
      where: { recordingId: row.recordingId, id: row.id, status: row.status, startedAt: row.startedAt, content: { equals: stored } },
      data: { name: row.name === null ? null : result.name.slice(0, 200), description: row.description === null ? null : result.description, content: next },
    });
    const now: RecordingWriting | null = await prisma.recordingWriting.findUnique({ where: keyOf(row) });
    if (!saved.count) { row = now; continue; }
    // Everything tied to the exact words of a write follows it to the corrected words. The hash is taken from
    // the stored row, because MySQL reorders JSON keys.
    const after = now && revisionOf(now);
    if (now && before && after && before !== after) {
      const content = now.content as Prisma.JsonObject;
      if (isObject(content.aiMarks) && content.aiMarks.revision === before) {
        await prisma.recordingWriting.updateMany({ where: { recordingId: now.recordingId, id: now.id, content: { equals: content } },
          data: { content: { ...content, aiMarks: { ...content.aiMarks, revision: after } } as Prisma.InputJsonValue } });
      }
      await carryInk(now, before, after).catch(() => undefined);
      return { places, changed: result.changed, moved: { before, after } };
    }
    return { places, changed: result.changed };
  }
  return null;
}

/** Corrects every write of one recording. A write that cannot be saved keeps its words and is reported. */
export async function syncRecording(recordingId: number, state: CorrectionState) {
  const rows = await correctableRows(recordingId);
  const results: WriteResult[] = [];
  const changed: Changed[] = [];
  const moved = new Map<string, { before: string; after: string }>();
  for (const row of rows) {
    const result = await syncRow(row, state).catch(error => {
      console.warn('[corrections] A write was not corrected', error instanceof Error ? error.name : 'Unknown');
      return null;
    });
    if (row.status === 'READY') results.push({ id: row.id, status: result ? 'done' : 'failed', places: result?.places ?? 0 });
    if (result?.changed && row.status === 'READY') changed.push({ recordingId, id: row.id });
    if (result?.moved) moved.set(row.id, result.moved);
  }
  // A proposed fix remembers which version of the original it was made from.
  if (moved.size) for (const row of await correctableRows(recordingId)) {
    const content = row.content as Prisma.JsonObject;
    const source = typeof content.sourceId === 'string' ? moved.get(content.sourceId) : undefined;
    if (source && content.sourceRevision === source.before) {
      await prisma.recordingWriting.updateMany({ where: { recordingId, id: row.id, content: { equals: content } },
        data: { content: { ...content, sourceRevision: source.after } } });
    }
  }
  return { results, changed };
}

/** Every recording of the meeting this person may edit AI Writes in. */
export async function editableRecordings(recording: Recording, memberId: number) {
  const siblings = await prisma.recording.findMany({
    where: { meetingId: recording.meetingId, deletedAt: null, status: 'READY', id: { not: recording.id } }, orderBy: { id: 'asc' },
  });
  const allowed = await Promise.all(siblings.map(async item => (await writingPermissionsForViewer(memberId, item)).canEditWriting));
  return [recording, ...siblings.filter((_, index) => allowed[index])];
}

export async function syncMeeting(recordings: readonly Recording[], state: CorrectionState) {
  const results: WriteResult[] = [];
  const changed: Changed[] = [];
  for (const recording of recordings) {
    const one = await syncRecording(recording.id, state);
    results.push(...one.results);
    changed.push(...one.changed);
  }
  return { results, changed };
}

/** New words get a new voice; pages whose words are the same keep the one they have. */
export async function refreshVoices(meetingId: number, changed: readonly Changed[]) {
  for (const { recordingId, id } of changed) {
    const row = await prisma.recordingWriting.findUnique({ where: { recordingId_id: { recordingId, id } } });
    const presentation = row?.status === 'READY' ? readPresentation(row.content) : null;
    if (!row || !presentation || !isWritingVoice(row.voice)) continue;
    const speak = await loadReplaySpokenNames(meetingId, presentation.language);
    await prepareSmartPlayVoice(recordingId, presentation, row.voice, speak);
    await queueLipSync(recordingId, id);
  }
}

/** Brings one recording's writes in line after a write was restored, repaired or added outside the writer. */
export async function followCorrections(recording: Pick<Recording, 'id' | 'meetingId'>) {
  const state = await loadCorrectionState(recording.meetingId);
  if (!state.list.length && !state.removed.length) return;
  await syncRecording(recording.id, state).catch(error =>
    console.warn('[corrections] Could not follow the list', error instanceof Error ? error.name : 'Unknown'));
}

/** Corrects the names in the meeting's own title, and remembers what it was. */
export async function correctMeetingTitle(meetingId: number, correctTitle: (title: string) => string) {
  const meeting = await prisma.meeting.findUnique({ where: { id: meetingId }, select: { title: true } });
  if (!meeting?.title) return undefined;
  return renameMeeting(meetingId, meeting.title, correctTitle(meeting.title));
}

export async function renameMeeting(meetingId: number, from: string | null, to: string) {
  const title = to.trim().slice(0, 200);
  if (!title || title === from) return undefined;
  const saved = await prisma.meeting.updateMany({ where: { id: meetingId, title: from }, data: { title } });
  return saved.count ? { from: from ?? '', to: title } : undefined;
}
