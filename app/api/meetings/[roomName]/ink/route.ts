import { NextRequest } from 'next/server';
import { prisma } from '@/lib/db';
import { verifyParticipant } from '@/lib/livekitParticipantAuth';
import { inkKey, putMultipart } from '@/lib/objectStore';
import { recordingModeOf } from '@/lib/recordingControls';
import { INK_KIND, parseInkBatch, type TimedInk } from '@/lib/shareInk';
import { shotAnchor, shotOffset } from '@/lib/shareShot';
import { apiJson, runWithLocale } from '@/lib/apiMsg';

const MAX_BODY = 256 * 1024;

/**
 * POST /api/meetings/[roomName]/ink
 *
 * AI Notes Only: the sharer's browser hands over the pen strokes drawn on the shared screen
 * (its own and everyone else's), each with how long ago it was finished. They are kept on the
 * screenshot timeline so an AI Write can replay them on the screenshot they were drawn over.
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ roomName: string }> },
) {
  return runWithLocale(request, async () => {
    try {
      const roomName = (await params)?.roomName;
      const participant = await verifyParticipant(request, { publish: true });
      if (!roomName || !participant || participant.room !== roomName) {
        return apiJson({ error: 'Unauthorized' }, { status: 401 });
      }
      const text = await request.text();
      if (text.length > MAX_BODY) return apiJson({ error: 'Too many strokes' }, { status: 413 });
      let body: unknown = null;
      try {
        body = JSON.parse(text);
      } catch {
        return apiJson({ error: 'Invalid strokes' }, { status: 400 });
      }
      const strokes = parseInkBatch(body);
      if (!strokes.length) return apiJson({ error: 'Invalid strokes' }, { status: 400 });

      const meeting = await prisma.meeting.findUnique({
        where: { roomName },
        select: { id: true },
      });
      if (!meeting) return apiJson({ error: 'Meeting not found' }, { status: 404 });
      const recording = await prisma.recording.findFirst({
        where: { meetingId: meeting.id, status: 'PROCESSING', deletedAt: null },
        orderBy: { createdAt: 'desc' },
      });
      if (!recording || recordingModeOf(recording.mode) !== 'ai_notes') {
        return apiJson({ error: 'No AI Notes recording' }, { status: 409 });
      }
      if (!process.env.S3_BUCKET)
        return apiJson({ error: 'Storage is not configured' }, { status: 500 });

      const now = Date.now();
      const anchor = shotAnchor(recording);
      const timed: TimedInk[] = strokes.map(({ ago, ...stroke }) => ({
        ...stroke,
        ms: shotOffset(anchor, new Date(now - ago)),
      }));
      const times = timed.map((stroke) => stroke.ms);
      const key = inkKey(roomName, now, crypto.randomUUID().slice(0, 8));
      await putMultipart(key, Buffer.from(JSON.stringify({ strokes: timed })), 'application/json');
      await prisma.recordingSection.create({
        data: {
          recordingId: recording.id,
          kind: INK_KIND,
          storageKey: key,
          status: 'READY',
          startMs: Math.min(...times),
          endMs: Math.max(...times),
          userId: participant.identity,
          providerRef: `ink_${crypto.randomUUID()}`,
        },
      });
      return apiJson({ ok: true, saved: timed.length });
    } catch (err) {
      console.error('[meetings ink POST]', err);
      return apiJson({ error: 'Internal server error' }, { status: 500 });
    }
  });
}
