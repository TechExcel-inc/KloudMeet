import { prisma } from '@/lib/db';
import { recordingModeOf } from '@/lib/recordingControls';
import { isSceneKind } from '@/lib/replayScenes';

// The same recording-scoped bot token and egress clock as speak-activity.
// Store changes of surface only. Never record extra camera images or names.
export async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  if (
    !body ||
    typeof body.token !== 'string' ||
    !body.token ||
    !isSceneKind(body.kind) ||
    !Number.isSafeInteger(body.time) ||
    Math.abs(Date.now() - body.time) > 120000
  )
    return new Response(null, { status: 400 });
  const recording = await prisma.recording.findUnique({
    where: { activityToken: body.token },
    select: { id: true, createdAt: true, mode: true, deletedAt: true, status: true },
  });
  if (!recording || recording.deletedAt || !['STARTING', 'PROCESSING'].includes(recording.status))
    return new Response(null, { status: 404 });
  if (recordingModeOf(recording.mode) === 'full') {
    await prisma.recordingPresence.create({
      data: {
        recordingId: recording.id,
        identity: 'stage',
        kind: 'scene',
        name: body.kind,
        on: true,
        atMs: Math.max(0, body.time - recording.createdAt.getTime()),
      },
    });
  }
  return new Response(null, { status: 204 });
}
