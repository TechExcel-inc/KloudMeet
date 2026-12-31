import { after, type NextRequest } from 'next/server';
import { apiJson, runWithLocale } from '@/lib/apiMsg';
import { prisma } from '@/lib/db';
import { authorizeRecordingView, findRecordingByKey, isRecordingResponse } from '@/lib/recordingShare';
import { isWritingId } from '@/lib/replayWriting';
import { writingState } from '@/lib/replayWriting.server';
import { writingPortraitFaceImage, writingPortraitUrl } from '@/lib/writingPortrait.server';
import { faceImageResponse } from '@/lib/portraitFaceImage.server';
import { avatarMoments } from '@/lib/avatarMoments';
import { playAvatars } from '@/lib/avatarPlay.server';
import { lipSyncStatus, resumeLipSync } from '@/lib/lipSync.server';

type Params = { params: Promise<{ id: string }> };

/** The portrait a write's AI Play shows as its speaker. Anyone who may watch the replay may see it;
 * the address expires after an hour and the portrait's name is never sent. */
export async function GET(req: NextRequest, { params }: Params) {
  return runWithLocale(req, async () => {
    const headers = { 'Cache-Control': 'private, no-store' };
    const recording = await findRecordingByKey((await params).id);
    if (!recording) return apiJson({ error: 'Recording not found' }, { status: 404, headers });
    const access = await authorizeRecordingView(req, recording);
    if (isRecordingResponse(access)) return access;
    const id = req.nextUrl.searchParams.get('writing');
    if (!isWritingId(id)) return apiJson({ error: 'AI Write not found' }, { status: 404, headers });
    const row = await prisma.recordingWriting.findUnique({ where: { recordingId_id: { recordingId: recording.id, id } } });
    const writing = row && writingState(row);
    if (row && writing?.avatars?.length && writing.presentation) {
      // Several speakers: when each appears, where, and the picture framed for it. Names stay out of it.
      try {
        const { avatars, presentation } = writing;
        const planned = avatarMoments(row.content, presentation.slides);
        const [pictures, status] = await Promise.all([
          playAvatars(planned, avatars), lipSyncStatus(recording.id, id, true).catch(() => null)]);
        const moments = planned.flatMap(({ key, ...moment }) => {
          const ref = avatars.find(item => item.key === key)?.ref;
          return ref && pictures[ref] ? [{ ...moment, ref }] : [];
        });
        if (!moments.length) return apiJson({ error: 'No portrait' }, { status: 404, headers });
        if (status?.interrupted) {
          after(() => resumeLipSync(recording.id, id));
          status.running = true;
        }
        return apiJson({ url: pictures[moments[0].ref].url, moments, pictures, ...status }, { headers });
      } catch {
        return apiJson({ error: 'Portrait unavailable' }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
      }
    }
    if (!writing?.portraitRef) return apiJson({ error: 'No portrait' }, { status: 404, headers });
    try {
      const meeting = writing.portraitOwner ? null
        : await prisma.meeting.findUnique({ where: { id: recording.meetingId }, select: { createdByMemberId: true } });
      const owners = [writing.portraitOwner, meeting?.createdByMemberId];
      if (req.nextUrl.searchParams.get('face') === '1') {
        // A small copy from this site, for the browser's face check (board 28C).
        const image = await writingPortraitFaceImage(writing.portraitRef, owners);
        if (!image) return apiJson({ error: 'No portrait' }, { status: 404, headers });
        return faceImageResponse(image);
      }
      const url = await writingPortraitUrl(writing.portraitRef, owners);
      if (!url) return apiJson({ error: 'No portrait' }, { status: 404, headers });
      const status = await lipSyncStatus(recording.id, id, true).catch(() => null);
      if (status?.interrupted) {
        // A viewer can collect a previously billed result but cannot create a job.
        after(() => resumeLipSync(recording.id, id));
        status.running = true;
      }
      return apiJson({ url, ...status }, { headers });
    } catch {
      return apiJson({ error: 'Portrait unavailable' }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
    }
  });
}
