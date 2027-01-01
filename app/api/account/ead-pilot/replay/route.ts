import { prisma } from '@/lib/db';
import { lipSyncStatus } from '@/lib/lipSync.server';
import { readReplayReceipt, replayPhase } from '@/lib/pilotReplay.server';

export const runtime = 'nodejs';

// Pilot X polls independently after the browser submits the write. Never return URLs,
// names, clips, titles or recording data, and never start a paid job from a poll.
export async function POST(req: Request) {
  const scope = readReplayReceipt(req.headers.get('authorization')?.replace(/^Bearer /, ''));
  if (!scope) return new Response(null, { status: 403 });
  const { recordingId, writingId } = scope;
  const read = () => prisma.recordingWriting.findUnique({
    where: { recordingId_id: { recordingId, id: writingId } },
    select: { status: true, startedAt: true, content: true },
  });
  let phase = replayPhase(scope, await read());
  let progress;
  if (phase === 'rendering') {
    const media = await lipSyncStatus(recordingId, writingId);
    phase = replayPhase(scope, await read(), media);
    if (phase === 'rendering' || phase === 'ready') {
      progress = { done: media.done, total: media.total, stage: media.phase };
    }
  }
  return Response.json({ phase, progress }, { headers: { 'Cache-Control': 'no-store' } });
}
