import type { NextRequest } from 'next/server';
import { readAiWriterCode } from '@/lib/aiWriterCode.server';
import { apiJson, runWithLocale } from '@/lib/apiMsg';
import { prisma } from '@/lib/db';
import { ensureShareKey } from '@/lib/recordingShare';
import { isWritingId } from '@/lib/replayWriting';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const headers = { 'Cache-Control': 'private, no-store' };

/**
 * GET /api/ai-writer/[code] — the recording and AI Write a short address stands for.
 * Says only where to look: opening the recording still goes through its access rules.
 */
export async function GET(req: NextRequest, { params }: { params: Promise<{ code: string }> }) {
  return runWithLocale(req, async () => {
    const target = readAiWriterCode((await params).code);
    try {
      const recording = target && await prisma.recording.findUnique({
        where: { id: target.recordingId }, select: { id: true, shareKey: true, deletedAt: true },
      });
      const writing = recording && !recording.deletedAt ? await prisma.recordingWriting.findFirst({
        where: { recordingId: recording.id, id: target.idStart.startsWith('legacy-') ? target.idStart : { startsWith: target.idStart } },
        select: { id: true },
      }) : null;
      if (!recording || !writing || !isWritingId(writing.id)) return apiJson({ error: 'AI Write not found' }, { status: 404, headers });
      return apiJson({ recordingKey: await ensureShareKey(recording), writingId: writing.id }, { headers });
    } catch {
      return apiJson({ error: 'Could not open AI Write' }, { status: 500, headers });
    }
  });
}
