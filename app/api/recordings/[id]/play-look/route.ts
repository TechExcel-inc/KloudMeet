import type { NextRequest } from 'next/server';
import { apiJson, runWithLocale } from '@/lib/apiMsg';
import { companyPlayLookForViewer } from '@/lib/companyPlayLook.server';
import { authorizeRecordingView, findRecordingByKey, isRecordingResponse } from '@/lib/recordingShare';

type Params = { params: Promise<{ id: string }> };

/** The AI Play look the recording's company sets for this viewer (board 25), or null when the
 * company has not set one or the viewer is not in that company. */
export async function GET(req: NextRequest, { params }: Params) {
  return runWithLocale(req, async () => {
    const headers = { 'Cache-Control': 'private, max-age=300' };
    const recording = await findRecordingByKey((await params).id);
    if (!recording) return apiJson({ error: 'Recording not found' }, { status: 404, headers });
    const access = await authorizeRecordingView(req, recording);
    if (isRecordingResponse(access)) return access;
    try {
      return apiJson({ company: await companyPlayLookForViewer(recording.meetingId, access.memberId) }, { headers });
    } catch (error) {
      console.error('[play-look GET]', error);
      return apiJson({ company: null }, { headers: { 'Cache-Control': 'no-store' } });
    }
  });
}
