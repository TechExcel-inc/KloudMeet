import { prisma } from './db';
import { isSceneKind, type Scene } from './replayScenes';
import { shotAnchor, SHOT_KIND } from './shareShot';
import { recordingModeOf } from './recordingControls';
import { hasNoMedia } from './liveNotes';

// Scene events are measured from reservation. Convert once to the media clock.
export async function loadScenes(recordingId: number, offset: number): Promise<Scene[]> {
  try {
    const rows = await prisma.recordingPresence.findMany({
      where: { recordingId, kind: 'scene' },
      orderBy: [{ atMs: 'asc' }, { id: 'asc' }],
      select: { name: true, atMs: true },
    });
    return rows.flatMap(row => isSceneKind(row.name)
      ? [{kind: row.name, atMs: Math.max(0, row.atMs + offset)}] : []);
  } catch (err) {
    console.error('[replay summary] scenes unavailable', err);
    return [];
  }
}

/** Same media clock as the replay summary, without signing or loading the media files. */
export async function avatarSource(recordingId: number) {
  const recording = await prisma.recording.findUnique({
    where: { id: recordingId },
    select: {
      meetingId: true, mediaStartedAt: true, createdAt: true, livedocStartedAt: true,
      mode: true, storageProvider: true,
      sections: {
        where: { status: 'READY', kind: { in: [SHOT_KIND, 'screen', 'camera'] } },
        select: { kind: true, startMs: true, endMs: true },
      },
    },
  });
  if (!recording) return null;
  const start = (recording.mediaStartedAt ?? recording.createdAt).getTime();
  const notes = recordingModeOf(recording.mode) === 'ai_notes';
  const offset = shotAnchor(recording).getTime() - start;
  const ranges = (kind: string, delta = 0) => recording.sections.flatMap(section => {
    if (section.kind !== kind || section.startMs === null) return [];
    return [{ startMs: section.startMs + delta, endMs: section.endMs === null ? null : section.endMs + delta }];
  });
  return {
    meetingId: recording.meetingId,
    scenes: notes ? [] : await loadScenes(recordingId, recording.createdAt.getTime() - start),
    shots: ranges(SHOT_KIND, offset),
    livedoc: {
      offsetMs: recording.livedocStartedAt ? start - recording.livedocStartedAt.getTime() : 0,
      screens: ranges('screen'),
      cameras: notes || hasNoMedia(recording) ? [] : ranges('camera').filter(c => c.endMs !== null),
    },
  };
}
