import { Prisma } from '@prisma/client';
import { prisma } from './db';
import { WRITING_SUGGESTIONS_ID, summaryMeetingTitle } from './replayWriting';

export async function recordingTitles(ids: number[]) {
  const titles = new Map<number, string>();
  const topicTimes = new Map<number, number>();
  if (ids.length) {
    // Avoid loading entire slide decks just to read the segment subject.
    try {
      const topics = await prisma.$queryRaw<Array<{ recordingId: number; startedAt: Date; topic: string | null }>>`
        SELECT recordingId, startedAt, JSON_UNQUOTE(JSON_EXTRACT(content, '$.segmentSummary.topic')) AS topic
        FROM RecordingWriting WHERE recordingId IN (${Prisma.join(ids)})
        AND id = 'segment-presentation' AND status = 'READY'
        AND JSON_TYPE(JSON_EXTRACT(content, '$.segmentSummary.topic')) = 'STRING'`;
      for (const { recordingId, startedAt, topic } of topics) {
        if (topic?.trim()) {
          titles.set(recordingId, topic.trim());
          topicTimes.set(recordingId, startedAt.getTime());
        }
      }
    } catch (error) {
      console.warn('Could not load segment topics', error);
    }
    // A newer AI Write analysis supersedes an older segment summary, and vice versa.
    try {
      const suggestions = await prisma.recordingWriting.findMany({
        where: { recordingId: { in: ids }, id: WRITING_SUGGESTIONS_ID },
        select: { recordingId: true, content: true },
      });
      for (const { recordingId, content } of suggestions) {
        if (!content || typeof content !== 'object' || Array.isArray(content)) continue;
        const topicTime = topicTimes.get(recordingId);
        const analysisTime = typeof content.suggestedAt === 'string' ? Date.parse(content.suggestedAt) : NaN;
        if (topicTime != null && !(analysisTime > topicTime)) continue;
        const cards = Array.isArray(content.suggestions) ? content.suggestions.flatMap(item =>
          item && typeof item === 'object' && !Array.isArray(item) &&
          typeof item.type === 'string' && typeof item.name === 'string' && item.edited !== true
            ? [{ type: item.type, name: item.name }] : []) : [];
        const title = typeof content.segmentTitle === 'string' && content.segmentTitle.trim() || summaryMeetingTitle(cards, typeof content.meetingTitle === 'string' ? content.meetingTitle : undefined);
        if (title) titles.set(recordingId, title);
      }
    } catch (error) {
      console.warn('Could not load recording titles', error);
    }
  }
  return titles;
}
