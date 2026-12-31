import { GetObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { NextResponse, type NextRequest } from 'next/server';
import { apiJson } from '@/lib/apiMsg';
import { prisma } from '@/lib/db';
import { storeClient } from '@/lib/objectStore';
import { authorizeRecordingView, findRecordingByKey, isRecordingResponse } from '@/lib/recordingShare';
import { SHOT_KIND, SHOT_MAX_BYTES } from '@/lib/shareShot';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ id: string; shot: string }> };

/**
 * GET /api/recordings/[id]/shots/[shot] — one shared-screen capture, full size.
 *
 * A lasting address for the screenshots in a shared AI Write (Markdown, PDF page): it answers
 * with a short-lived link to the stored image, for anyone who may view the recording.
 */
export async function GET(req: NextRequest, { params }: Params) {
  const { id, shot } = await params;
  const recording = await findRecordingByKey(id);
  if (!recording) return apiJson({ error: 'Recording not found' }, { status: 404 });
  const access = await authorizeRecordingView(req, recording);
  if (isRecordingResponse(access)) return access;
  const shotId = Number(shot);
  if (!Number.isSafeInteger(shotId) || shotId < 1) return apiJson({ error: 'Screenshot not found' }, { status: 404 });
  const section = await prisma.recordingSection.findFirst({
    where: { id: shotId, recordingId: recording.id, kind: { in: [SHOT_KIND, 'spec-shot'] }, status: 'READY' },
    select: { storageKey: true, kind: true },
  });
  if (!section) return apiJson({ error: 'Screenshot not found' }, { status: 404 });
  const store = storeClient();
  try {
    // Some object stores allow display but block cross-origin canvas reads.
    // Only serve bounded meeting captures for the authorized replay above.
    if (req.nextUrl.searchParams.get('pixels') === '1' && section.kind === SHOT_KIND) {
      const object = await store.send(new GetObjectCommand({
        Bucket: process.env.S3_BUCKET!, Key: section.storageKey, Range: 'bytes=0-' + SHOT_MAX_BYTES,
      }), { abortSignal: req.signal });
      if (!object.Body || !object.ContentLength || object.ContentLength > SHOT_MAX_BYTES) {
        return new NextResponse(null, { status: 413 });
      }
      const bytes = await object.Body.transformToByteArray();
      if (bytes.length !== object.ContentLength || bytes[0] !== 0xff || bytes[1] !== 0xd8) {
        return new NextResponse(null, { status: 415 });
      }
      return new NextResponse(Buffer.from(bytes), { headers: {
        'Content-Type': 'image/jpeg', 'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
      } });
    }
    const url = await getSignedUrl(
      store,
      new GetObjectCommand({ Bucket: process.env.S3_BUCKET!, Key: section.storageKey }),
      { expiresIn: 600 },
    );
    return NextResponse.redirect(url, { status: 302, headers: { 'Cache-Control': 'private, max-age=300' } });
  } catch {
    return apiJson({ error: 'Could not open the screenshot' }, { status: 502 });
  } finally {
    store.destroy();
  }
}
