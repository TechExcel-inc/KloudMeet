import { PutObjectCommand, DeleteObjectCommand } from '@aws-sdk/client-s3';
import { prisma } from '@/lib/db';
import { hasNoMedia } from '@/lib/liveNotes';
import { CAMERA_CLIP_MS, CAMERA_MAX_BYTES } from '@/lib/livedoc/cameraClips';
import { storeClient } from '@/lib/objectStore';
import { parsePauseSpans } from '@/lib/recordingControls';

const store = storeClient();

export async function POST(req: Request) {
  const token = req.headers.get('authorization')?.match(/^Bearer (\S+)$/)?.[1];
  if (!token) return new Response(null, { status: 401 });
  const type = req.headers.get('content-type');
  const ext = type === 'video/mp4' ? 'mp4' : type === 'video/webm' ? 'webm' : null;
  const start = Number(req.headers.get('x-start-ms'));
  const end = Number(req.headers.get('x-end-ms'));
  const size = Number(req.headers.get('content-length'));
  let identity: string;
  try {
    identity = decodeURIComponent(req.headers.get('x-camera-identity') ?? '');
  } catch {
    return new Response(null, { status: 400 });
  }
  if (
    !identity ||
    identity.length > 191 ||
    !ext ||
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(end) ||
    end - start < 300 ||
    end - start > CAMERA_CLIP_MS + 2000 ||
    Math.abs(Date.now() - end) > 120000 ||
    !Number.isSafeInteger(size) ||
    size < 32 ||
    size > CAMERA_MAX_BYTES
  )
    return new Response(null, { status: 400 });

  // Only the bot for this full recording may submit media. Drop the whole
  // clip on any overlap with a pause, including a delayed in-flight upload.
  const rec = await prisma.recording.findUnique({
    where: { activityToken: token },
    select: {
      id: true,
      deletedAt: true,
      mode: true,
      kind: true,
      status: true,
      livedocStartedAt: true,
      livedocRecordingId: true,
      storageProvider: true,
      pausedAt: true,
      pauseSpans: true,
    },
  });
  if (
    !rec ||
    rec.deletedAt ||
    rec.mode !== 'full' ||
    rec.kind !== 'livedoc_full' ||
    hasNoMedia(rec) ||
    rec.status !== 'PROCESSING' ||
    !rec.livedocRecordingId ||
    !rec.livedocStartedAt ||
    start < rec.livedocStartedAt.getTime() ||
    (rec.pausedAt && end > rec.pausedAt.getTime()) ||
    parsePauseSpans(rec.pauseSpans).some(
      (p) => start < Date.parse(p.to) && end > Date.parse(p.from),
    )
  )
    return new Response(null, { status: 403 });

  const body = Buffer.from(await req.arrayBuffer());
  if (
    body.length !== size ||
    (ext === 'mp4' ? body.toString('ascii', 4, 8) !== 'ftyp' : body.readUInt32BE(0) !== 0x1a45dfa3)
  )
    return new Response(null, { status: 400 });
  const id = crypto.randomUUID();
  const item = {
    Bucket: process.env.S3_BUCKET!,
    Key: 'recordings/' + rec.id + '/camera/' + id + '.' + ext,
  };
  await store.send(new PutObjectCommand({ ...item, Body: body, ContentType: type! }));
  try {
    await prisma.recordingSection.create({
      data: {
        kind: 'camera',
        recordingId: rec.id,
        storageKey: item.Key,
        providerRef: 'camera_' + id,
        status: 'READY',
        userId: identity,
        startMs: start - rec.livedocStartedAt.getTime(),
        endMs: end - rec.livedocStartedAt.getTime(),
      },
    });
  } catch (error) {
    await store.send(new DeleteObjectCommand(item)).catch(() => undefined);
    throw error;
  }
  return new Response(null, { status: 204 });
}
