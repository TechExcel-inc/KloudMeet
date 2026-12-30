import type { NextRequest } from 'next/server';
import { GetObjectCommand } from '@aws-sdk/client-s3';
import type { Prisma } from '@prisma/client';
import { apiJson } from '@/lib/apiMsg';
import { prisma } from '@/lib/db';
import { storeClient } from '@/lib/objectStore';
import { isRecordingResponse, loadManagedRecording } from '@/lib/recordingShare';
import { isWritingId } from '@/lib/replayWriting';
import { writingState } from '@/lib/replayWriting.server';
import { readStoredVideo, videoFileName } from '@/lib/videoExport';

export const runtime = 'nodejs';
const headers = { 'Cache-Control': 'private, no-store' };
type Params = { params: Promise<{ id: string }> };

/**
 * Saving the exported AI Play video in the meeting's LiveDoc (board 27), in two steps like the PDF:
 * GET hands the browser the MP4 (from KloudMeet, so no cross-origin fetch from storage) with the
 * LiveDoc meeting and file name; POST then records the LiveDoc attachment it became.
 * Only who manages the recording.
 */
async function load(req: NextRequest, params: Params['params']) {
  const access = await loadManagedRecording(req, (await params).id);
  if (isRecordingResponse(access)) return { error: access };
  const id = req.nextUrl.searchParams.get('write');
  if (!isWritingId(id)) return { error: apiJson({ error: 'Invalid AI Write' }, { status: 400, headers }) };
  const row = await prisma.recordingWriting.findUnique({ where: { recordingId_id: { recordingId: access.recording.id, id } } });
  const write = row ? writingState(row) : null;
  const video = row ? readStoredVideo(row.content) : null;
  if (!row || !write || !video || !row.content || typeof row.content !== 'object' || Array.isArray(row.content)) {
    return { error: apiJson({ error: 'Video is not ready' }, { status: 409, headers }) };
  }
  const meeting = await prisma.meeting.findUnique({ where: { id: access.recording.meetingId }, select: { kloudMeetingId: true } });
  if (!meeting?.kloudMeetingId) return { error: apiJson({ error: 'This meeting has no LiveDoc session' }, { status: 409, headers }) };
  const name = videoFileName(`AI Play · ${write.name || write.presentation?.title || 'AI Write'}`, 'mp4');
  return { row, id, video, name, kloudMeetingId: meeting.kloudMeetingId };
}

export async function GET(req: NextRequest, { params }: Params) {
  const found = await load(req, params);
  if ('error' in found) return found.error;
  try {
    const object = await storeClient().send(new GetObjectCommand({ Bucket: process.env.S3_BUCKET, Key: found.video.storageKey }));
    const body = object.Body?.transformToWebStream();
    if (!body) throw new Error('Empty video');
    return new Response(body, { headers: {
      ...headers, 'Content-Type': 'video/mp4',
      ...(object.ContentLength ? { 'Content-Length': String(object.ContentLength) } : {}),
      'X-LiveDoc-Meeting': String(found.kloudMeetingId),
      'X-Video-Name': encodeURIComponent(found.name),
      'X-Video-Created': found.video.createdAt,
    } });
  } catch {
    return apiJson({ error: 'Could not read the video' }, { status: 500, headers });
  }
}

export async function POST(req: NextRequest, { params }: Params) {
  const found = await load(req, params);
  if ('error' in found) return found.error;
  const body = await req.json().catch(() => null) as { attachmentId?: unknown; videoCreatedAt?: unknown } | null;
  const attachmentId = Number(body?.attachmentId);
  if (!Number.isSafeInteger(attachmentId) || attachmentId < 1 || body?.videoCreatedAt !== found.video.createdAt) {
    return apiJson({ error: 'Invalid attachment or the video changed' }, { status: 409, headers });
  }
  const videoLiveDoc = { attachmentId, name: found.name, videoCreatedAt: found.video.createdAt };
  const content = found.row.content as Prisma.JsonObject;
  const updated = await prisma.recordingWriting.updateMany({
    where: { recordingId: found.row.recordingId, id: found.id, content: { equals: content } },
    data: { content: { ...content, videoLiveDoc } },
  });
  if (!updated.count) return apiJson({ error: 'AI Write has changed. Try again.' }, { status: 409, headers });
  return apiJson({ liveDoc: { attachmentId, current: true } }, { headers });
}
