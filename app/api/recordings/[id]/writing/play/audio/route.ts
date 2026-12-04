import { NextResponse, type NextRequest } from 'next/server';
import { apiJson } from '@/lib/apiMsg';
import { prisma } from '@/lib/db';
import { findRecordingByKey } from '@/lib/recordingShare';
import { isWritingId } from '@/lib/replayWriting';
import { writingState } from '@/lib/replayWriting.server';
import { loadReplaySpokenNames } from '@/lib/replaySpokenNames.server';
import { smartPlayNarration } from '@/lib/smartPlayNarration.server';
import { isPlayToken, PLAY_CORS_HEADERS } from '@/lib/writingPlay';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const headers = { ...PLAY_CORS_HEADERS, 'Cache-Control': 'no-store' };
type Params = { params: Promise<{ id: string }> };

export function OPTIONS() {
  return new Response(null, { status: 204, headers });
}

/**
 * GET /api/recordings/[id]/writing/play/audio?write=<id>&token=<key>&section=<n> — one section's
 * narration in the write's voice, as a short-lived link to the stored clip.
 *
 * A lasting address for the audio in a LiveDoc play script. A clip not made yet is made now
 * (the same clip the replay page plays), so the first request for it can take a while.
 */
export async function GET(req: NextRequest, { params }: Params) {
  const write = req.nextUrl.searchParams.get('write');
  const token = req.nextUrl.searchParams.get('token');
  const section = Number(req.nextUrl.searchParams.get('section'));
  const recording = await findRecordingByKey((await params).id);
  if (
    !recording ||
    recording.deletedAt ||
    !isWritingId(write) ||
    !isPlayToken(recording.id, write, token) ||
    !Number.isSafeInteger(section) ||
    section < 0
  ) {
    return apiJson({ error: 'Narration not found' }, { status: 404, headers });
  }
  try {
    const row = await prisma.recordingWriting.findUnique({
      where: { recordingId_id: { recordingId: recording.id, id: write } },
    });
    const saved = row ? writingState(row) : null;
    const slide = saved?.presentation?.slides[section];
    if (!saved?.presentation || !slide?.narration.trim())
      return apiJson({ error: 'Narration not found' }, { status: 404, headers });
    const language = saved.presentation.language;
    const narration = (await loadReplaySpokenNames(recording.meetingId, language))(slide);
    const clip = await smartPlayNarration(recording.id, narration, language, true, {
      voice: saved.voice,
    });
    if (clip === 'busy')
      return apiJson(
        { error: 'Narration is busy' },
        { status: 503, headers: { ...headers, 'Retry-After': '2' } },
      );
    if (typeof clip === 'string')
      return apiJson({ error: 'Could not prepare the narration' }, { status: 502, headers });
    return NextResponse.redirect(clip.url, {
      status: 302,
      headers: { ...PLAY_CORS_HEADERS, 'Cache-Control': 'private, max-age=300' },
    });
  } catch (error) {
    console.warn(
      '[ai-write-play] narration failed',
      error instanceof Error ? error.name : 'UnknownError',
    );
    return apiJson({ error: 'Could not access narration audio' }, { status: 502, headers });
  }
}
