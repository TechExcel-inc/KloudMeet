import type { NextRequest } from 'next/server';
import { apiJson } from '@/lib/apiMsg';
import { publicOrigin } from '@/lib/calendar/server';
import { prisma } from '@/lib/db';
import { authorizeRecordingView, ensureShareKey, findRecordingByKey, isRecordingResponse } from '@/lib/recordingShare';
import { isWritingId } from '@/lib/replayWriting';
import { writingState } from '@/lib/replayWriting.server';
import { writingMarkdown } from '@/lib/writingDocument';
import { loadWritingDocument, shotPath } from '@/lib/writingDocument.server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const headers = { 'Cache-Control': 'private, no-store' };
type Params = { params: Promise<{ id: string }> };

/**
 * GET /api/recordings/[id]/writing/markdown?write=<id> — an AI Write as a Markdown file.
 *
 * What a coding tool is given: the text with each screenshot at its place, linked full size.
 * `download=1` saves it as a file. Open to whoever may view the recording.
 */
export async function GET(req: NextRequest, { params }: Params) {
  const recording = await findRecordingByKey((await params).id);
  if (!recording) return apiJson({ error: 'Recording not found' }, { status: 404, headers });
  const access = await authorizeRecordingView(req, recording);
  if (isRecordingResponse(access)) return access;
  const id = req.nextUrl.searchParams.get('write');
  if (!isWritingId(id)) return apiJson({ error: 'Invalid AI Write' }, { status: 400, headers });
  try {
    const row = await prisma.recordingWriting.findUnique({ where: { recordingId_id: { recordingId: recording.id, id } } });
    const write = row ? writingState(row) : null;
    const presentation = write?.presentation;
    if (!write || !presentation) return apiJson({ error: 'AI Write is not ready' }, { status: 404, headers });
    const shareKey = await ensureShareKey(recording);
    const origin = publicOrigin(req);
    const doc = await loadWritingDocument(recording, { ...write, presentation });
    const markdown = writingMarkdown(doc, shot => `${origin}${shotPath(shareKey, shot.id)}`);
    const name = (doc.title.replace(/[\x00-\x1f\\/]/g, '').slice(0, 176).trim() || 'AI Write') + '.md';
    return new Response(markdown, { headers: {
      ...headers,
      'Content-Type': 'text/markdown; charset=utf-8',
      'X-Content-Type-Options': 'nosniff',
      ...(req.nextUrl.searchParams.get('download') === '1'
        ? { 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(name).replace(/['()*]/g, char => '%' + char.charCodeAt(0).toString(16))}` }
        : {}),
    } });
  } catch {
    return apiJson({ error: 'Could not prepare the AI Write Markdown' }, { status: 500, headers });
  }
}
