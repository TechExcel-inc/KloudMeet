import type { NextRequest } from 'next/server';
import { apiJson } from '@/lib/apiMsg';
import { publicOrigin } from '@/lib/calendar/server';
import { prisma } from '@/lib/db';
import { ensureShareKey, findRecordingByKey } from '@/lib/recordingShare';
import { isWritingId } from '@/lib/replayWriting';
import { writingState } from '@/lib/replayWriting.server';
import { loadWritingDocument } from '@/lib/writingDocument.server';
import {
  isPlayToken,
  playAudioPath,
  PLAY_CORS_HEADERS,
  writingPlayScript,
} from '@/lib/writingPlay';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const headers = { ...PLAY_CORS_HEADERS, 'Cache-Control': 'private, no-store' };
type Params = { params: Promise<{ id: string }> };

export function OPTIONS() {
  return new Response(null, { status: 204, headers });
}

/**
 * GET /api/recordings/[id]/writing/play?write=<id>&token=<key> — the script LiveDoc plays a saved
 * Markdown write with: each section's heading, narration and audio address (lib/writingPlay.ts).
 *
 * Open to whoever has the write's play key, which the Markdown saved in LiveDoc carries.
 */
export async function GET(req: NextRequest, { params }: Params) {
  const write = req.nextUrl.searchParams.get('write');
  const token = req.nextUrl.searchParams.get('token');
  const recording = await findRecordingByKey((await params).id);
  if (
    !recording ||
    recording.deletedAt ||
    !isWritingId(write) ||
    !isPlayToken(recording.id, write, token)
  ) {
    return apiJson({ error: 'AI Write not found' }, { status: 404, headers });
  }
  try {
    const row = await prisma.recordingWriting.findUnique({
      where: { recordingId_id: { recordingId: recording.id, id: write } },
    });
    const saved = row ? writingState(row) : null;
    const presentation = saved?.presentation;
    if (!saved || !presentation)
      return apiJson({ error: 'AI Write is not ready' }, { status: 404, headers });
    const doc = await loadWritingDocument(recording, { ...saved, presentation });
    const shareKey = await ensureShareKey(recording);
    const origin = publicOrigin(req);
    const script = writingPlayScript(
      doc,
      presentation.slides.map((slide) => slide.narration),
      saved.voice,
      (section) => `${origin}${playAudioPath(shareKey, write, token!, section)}`,
    );
    return apiJson(script, { headers });
  } catch {
    return apiJson(
      { error: 'Could not prepare the AI Write play script' },
      { status: 500, headers },
    );
  }
}
