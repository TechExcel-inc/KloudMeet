import type { NextRequest } from 'next/server';
import { GetObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { apiJson } from '@/lib/apiMsg';
import { prisma } from '@/lib/db';
import { storeClient } from '@/lib/objectStore';
import { authorizeRecordingView, findRecordingByKey, isRecordingResponse, loadManagedRecording } from '@/lib/recordingShare';
import { isWritingId } from '@/lib/replayWriting';
import { writingRevision, writingState } from '@/lib/replayWriting.server';
import { readStoredVideo, readVideoLiveDoc, highlightSections, readVideoOptions, videoFileName } from '@/lib/videoExport';
import { cancelVideo, clearVideoFailure, deleteVideo, startVideo, videoFailure, videoJob } from '@/lib/videoExport.server';

export const runtime = 'nodejs';
const headers = { 'Cache-Control': 'private, no-store' };
type Params = { params: Promise<{ id: string }> };

async function loadWrite(recordingId: number, id: string) {
  const row = await prisma.recordingWriting.findUnique({ where: { recordingId_id: { recordingId, id } } });
  return row ? { row, write: writingState(row) } : null;
}

/** The export's state for a write, or (with `file`) the finished MP4 or SRT. */
export async function GET(req: NextRequest, { params }: Params) {
  const recording = await findRecordingByKey((await params).id);
  if (!recording) return apiJson({ error: 'Recording not found' }, { status: 404, headers });
  const access = await authorizeRecordingView(req, recording);
  if (isRecordingResponse(access)) return access;
  const id = req.nextUrl.searchParams.get('write');
  if (!isWritingId(id)) return apiJson({ error: 'Invalid AI Write' }, { status: 400, headers });
  const found = await loadWrite(recording.id, id);
  if (!found?.write) return apiJson({ error: 'AI Write not found' }, { status: 404, headers });
  const video = readStoredVideo(found.row.content);
  const file = req.nextUrl.searchParams.get('file');
  if (file === 'poster') {
    if (!video?.posterKey) return apiJson({ error: 'Video is not ready' }, { status: 404, headers });
    const url = await getSignedUrl(storeClient(), new GetObjectCommand({
      Bucket: process.env.S3_BUCKET, Key: video.posterKey, ResponseContentType: 'image/jpeg',
    }), { expiresIn: 3600 });
    return apiJson({ url }, { headers });
  }
  if (file === 'mp4' || file === 'srt') {
    const key = file === 'mp4' ? video?.storageKey : video?.srtKey;
    if (!key) return apiJson({ error: 'Video is not ready' }, { status: 404, headers });
    const title = found.write.name || found.write.presentation?.title || 'AI Play';
    const name = videoFileName(title, file);
    const url = await getSignedUrl(storeClient(), new GetObjectCommand({
      Bucket: process.env.S3_BUCKET, Key: key,
      ResponseContentDisposition: `attachment; filename*=UTF-8''${encodeURIComponent(name)}`,
      ResponseContentType: file === 'mp4' ? 'video/mp4' : 'application/x-subrip',
    }), { expiresIn: 3600 });
    if (req.nextUrl.searchParams.get('link') === '1') return apiJson({ url }, { headers });
    return Response.redirect(url, 302);
  }
  const copy = readVideoLiveDoc(found.row.content);
  const meeting = video ? await prisma.meeting.findUnique({ where: { id: recording.meetingId }, select: { kloudMeetingId: true } }) : null;
  return apiJson({
    job: videoJob(recording.id, id),
    // Board 27: whether the meeting has a LiveDoc to save into, and the copy saved there, if any
    liveDoc: { available: !!meeting?.kloudMeetingId, copy: copy && { attachmentId: copy.attachmentId, current: !!video && copy.videoCreatedAt === video.createdAt } },
    failure: videoFailure(recording.id, id),
    video: video && {
      bytes: video.bytes, seconds: video.seconds, options: video.options, createdAt: video.createdAt, srt: !!video.srtKey, poster: !!video.posterKey,
      stale: video.revision !== writingRevision(found.write),
    },
  }, { headers });
}

/** Starts an export with the options in the body. */
export async function POST(req: NextRequest, { params }: Params) {
  const access = await loadManagedRecording(req, (await params).id);
  if (isRecordingResponse(access)) return access;
  const id = req.nextUrl.searchParams.get('write');
  if (!isWritingId(id)) return apiJson({ error: 'Invalid AI Write' }, { status: 400, headers });
  const options = readVideoOptions(await req.json().catch(() => null));
  if (!options) return apiJson({ error: 'Invalid video options' }, { status: 400, headers });
  const found = await loadWrite(access.recording.id, id);
  const write = found?.write;
  if (!write?.presentation || write.status !== 'READY') return apiJson({ error: 'AI Write is not ready' }, { status: 409, headers });
  const started = startVideo({
    recordingId: access.recording.id, recordingKey: access.shareKey, writingId: id, memberId: access.memberId,
    revision: writingRevision(write), title: write.name || write.presentation.title || 'AI Play',
    sections: options.length === 'short'
      ? highlightSections(write.presentation.slides).length
      : write.presentation.slides.length,
    options,
  });
  if (!started) return apiJson({ error: 'A video is already being made', code: 'VIDEO_BUSY' }, { status: 409, headers });
  return apiJson({ job: videoJob(access.recording.id, id) }, { status: 202, headers });
}

/** Stops a running export, dismisses a failure (`?failure=1`), or deletes the finished video. */
export async function DELETE(req: NextRequest, { params }: Params) {
  const access = await loadManagedRecording(req, (await params).id);
  if (isRecordingResponse(access)) return access;
  const id = req.nextUrl.searchParams.get('write');
  if (!isWritingId(id)) return apiJson({ error: 'Invalid AI Write' }, { status: 400, headers });
  if (cancelVideo(access.recording.id, id)) return apiJson({ cancelled: true }, { headers });
  if (req.nextUrl.searchParams.get('failure') === '1') {
    clearVideoFailure(access.recording.id, id);
    return apiJson({ ok: true }, { headers });
  }
  try {
    await deleteVideo(access.recording.id, id);
  } catch {
    return apiJson({ error: 'Could not delete the video' }, { status: 500, headers });
  }
  return apiJson({ deleted: true }, { headers });
}
