import type { NextRequest } from 'next/server';
import { apiJson, runWithLocale } from '@/lib/apiMsg';
import { checkCaptionQuotaForRoom } from '@/lib/billing/limits';
import { prisma } from '@/lib/db';
import { issueFunAsrTicket } from '@/lib/funAsrToken';
import { isRecordingResponse, loadWritingEditor } from '@/lib/recordingShare';
import { assemblyAiKey } from '@/lib/speechSettings.server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const headers = { 'Cache-Control': 'no-store' };

/**
 * Board 35: lets someone who may edit this recording's AI Writes speak to the Edit conversation, with the
 * same speech services as captions. In a meeting the LiveKit token proves who is asking; here the signed-in
 * editor does. One short-lived ticket per use; the audio goes straight to the service and is not stored.
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return runWithLocale(req, async () => {
    const loaded = await loadWritingEditor(req, (await params).id);
    if (isRecordingResponse(loaded)) return loaded;
    const provider = req.nextUrl.searchParams.get('provider');
    if (provider !== 'bailian' && provider !== 'assemblyai') return apiJson({ error: 'Unknown speech service' }, { status: 400, headers });
    const meeting = await prisma.meeting.findUnique({ where: { id: loaded.recording.meetingId }, select: { roomName: true } });
    const quota = await checkCaptionQuotaForRoom(meeting?.roomName);
    if (quota) return quota;
    try {
      if (provider === 'bailian') {
        const key = process.env.DASHSCOPE_API_KEY || '';
        if (!key) return apiJson({ error: 'Fun-ASR is not configured' }, { status: 503, headers });
        return apiJson({ token: issueFunAsrTicket(key) }, { headers });
      }
      const key = await assemblyAiKey();
      if (!key) return apiJson({ error: 'AssemblyAI is disabled or not configured' }, { status: 503, headers });
      const response = await fetch('https://streaming.assemblyai.com/v3/token?expires_in_seconds=60', {
        headers: { Authorization: key }, cache: 'no-store', signal: AbortSignal.timeout(10_000),
      });
      const data = response.ok ? await response.json() : null;
      if (typeof data?.token !== 'string' || !data.token) return apiJson({ error: 'Failed to create AssemblyAI token' }, { status: 502, headers });
      return apiJson({ token: data.token }, { headers });
    } catch {
      return apiJson({ error: 'Failed to create a speech token' }, { status: 502, headers });
    }
  });
}
