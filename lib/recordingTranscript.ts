import type { Prisma, Recording } from '@prisma/client';
import { parsePauseSpans } from './recordingControls';

type Segment = Pick<Recording, 'id' | 'meetingId' | 'mediaStartedAt' | 'createdAt' | 'durationSeconds' | 'pauseSpans'>;

/** Imported transcripts carry a recording id. Room captions use wall time, never the meeting-wide offset. */
export function recordingTranscriptWhere(rec: Segment): Prisma.MeetingTranscriptWhereInput {
  const start = rec.mediaStartedAt ?? rec.createdAt;
  const sources = ['assemblyai', 'aliyun', 'live'].map(provider => ({
    sourceId: { startsWith: `${provider}-${rec.id}-` },
  }));
  const OR: Prisma.MeetingTranscriptWhereInput[] = [...sources];
  if (rec.durationSeconds != null && rec.durationSeconds > 0) {
    OR.push({
      sourceId: null,
      captionTime: { gte: start, lt: new Date(start.getTime() + rec.durationSeconds * 1000) },
      NOT: parsePauseSpans(rec.pauseSpans).map(({ from, to }) => ({ captionTime: { gte: from, lt: to } })),
    });
  }
  return { meetingId: rec.meetingId, OR };
}

export function segmentLines<T extends { sourceId: string | null; captionTime: Date; offsetSeconds: number | null }>(
  rec: Segment, rows: T[],
): T[] {
  for (const provider of ['assemblyai', 'aliyun', 'live']) {
    const tagged = rows.filter(row => row.sourceId?.startsWith(`${provider}-${rec.id}-`));
    if (tagged.length) return tagged;
  }
  const start = (rec.mediaStartedAt ?? rec.createdAt).getTime();
  return rows.filter(row => row.sourceId === null).map(row => ({
    ...row, offsetSeconds: Math.max(0, Math.floor((row.captionTime.getTime() - start) / 1000)),
  }));
}
