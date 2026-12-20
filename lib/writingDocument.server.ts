import { readPresentation } from './meetingPresentation';
import { reuseEditionVisuals } from './editionVisuals';
import type { Recording } from '@prisma/client';
import { prisma } from '@/lib/db';
import { SHOT_KIND, shotAnchor } from '@/lib/shareShot';
import type { ReplayWriting } from '@/lib/replayWriting';
import { writingDocument, type WritingShot } from '@/lib/writingDocument';

/** A stored shared-screen capture, on the replay timeline. */
export interface StoredShot extends WritingShot {
  id: number;
  storageKey: string;
}

/** The recording's screenshots, timed the way the replay page times them. */
export async function loadWritingShots(
  recording: Pick<Recording, 'id' | 'createdAt' | 'livedocStartedAt' | 'mediaStartedAt'>,
): Promise<StoredShot[]> {
  const sections = await prisma.recordingSection.findMany({
    where: { recordingId: recording.id, kind: SHOT_KIND, status: 'READY' },
    select: { id: true, storageKey: true, startMs: true, endMs: true },
  });
  const offset = shotAnchor(recording).getTime() - (recording.mediaStartedAt ?? recording.createdAt).getTime();
  return sections.flatMap(section => section.startMs === null ? [] : [{
    id: section.id,
    key: String(section.id),
    storageKey: section.storageKey,
    startMs: section.startMs + offset,
    endMs: section.endMs === null ? null : section.endMs + offset,
  }]).sort((a, b) => a.startMs - b.startMs);
}

/** The write as a document with its stored screenshots placed. */
export async function loadWritingDocument(
  recording: Pick<Recording, 'id' | 'createdAt' | 'livedocStartedAt' | 'mediaStartedAt'>,
  writing: ReplayWriting & { presentation: NonNullable<ReplayWriting['presentation']> },
) {
  let presentation = writing.presentation;
  if (writing.editionOf) {
    const row = await prisma.recordingWriting.findUnique({
      where: { recordingId_id: { recordingId: recording.id, id: writing.editionOf } },
      select: { content: true, status: true },
    });
    const original = row && ['READY', 'LANGUAGE_OFF'].includes(row.status) && readPresentation(row.content);
    if (original) presentation = reuseEditionVisuals(original, presentation);
  }
  const ids = presentation.slides.flatMap(slide => slide.specShotId ? [slide.specShotId] : []);
  if (!ids.length) return writingDocument(writing, presentation, await loadWritingShots(recording));
  const rows = await prisma.recordingSection.findMany({
    where: {recordingId: recording.id, kind:'spec-shot', status:'READY', id:{in:ids}},
    select: {id:true,storageKey:true,startMs:true,endMs:true},
  });
  return writingDocument(writing, presentation, rows.map(row => ({...row,key:String(row.id),startMs:row.startMs??0})));
}

/** The address of one screenshot for readers of a shared document. It works as long as the reader may view the recording. */
export function shotPath(shareKey: string, shotId: number): string {
  return `/api/recordings/${encodeURIComponent(shareKey)}/shots/${shotId}`;
}
