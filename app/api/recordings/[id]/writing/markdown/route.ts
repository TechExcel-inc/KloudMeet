import type { Prisma } from '@prisma/client';
import { after, type NextRequest } from 'next/server';
import { apiJson } from '@/lib/apiMsg';
import { publicOrigin } from '@/lib/calendar/server';
import { prisma } from '@/lib/db';
import { authorizeRecordingView, ensureShareKey, findRecordingByKey, isRecordingResponse, loadManagedRecording } from '@/lib/recordingShare';
import { recordingReplayPath } from '@/lib/recordingReplayPath';
import { isWritingId } from '@/lib/replayWriting';
import { readWritingAttachment, writingRevision, writingState } from '@/lib/replayWriting.server';
import { writingMarkdown } from '@/lib/writingDocument';
import { loadWritingDocument, shotPath } from '@/lib/writingDocument.server';
import { loadReplaySpokenNames } from '@/lib/replaySpokenNames.server';
import { prepareSmartPlayVoice } from '@/lib/smartPlayNarration.server';
import { playScriptPath, playToken, withPlayLink } from '@/lib/writingPlay';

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
  const key = (await params).id;
  const write = req.nextUrl.searchParams.get('write');
  // Someone opening the file's address in a browser gets the page: laid out, with the screenshots shown.
  if (req.headers.get('sec-fetch-dest') === 'document' && req.nextUrl.searchParams.get('download') !== '1' && isWritingId(write)) {
    return new Response(null, { status: 302, headers: { ...headers, Location: recordingReplayPath(key, write, 'md') } });
  }
  const recording = await findRecordingByKey(key);
  if (!recording) return apiJson({ error: 'Recording not found' }, { status: 404, headers });
  const access = await authorizeRecordingView(req, recording);
  if (isRecordingResponse(access)) return access;
  const id = write;
  if (!isWritingId(id)) return apiJson({ error: 'Invalid AI Write' }, { status: 400, headers });
  try {
    const row = await prisma.recordingWriting.findUnique({ where: { recordingId_id: { recordingId: recording.id, id } } });
    const saved = row ? writingState(row) : null;
    const presentation = saved?.presentation;
    if (!saved || !presentation) return apiJson({ error: 'AI Write is not ready' }, { status: 404, headers });
    const shareKey = await ensureShareKey(recording);
    const origin = publicOrigin(req);
    const doc = await loadWritingDocument(recording, { ...saved, presentation });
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

/**
 * POST /api/recordings/[id]/writing/markdown?write=<id> — save the AI Write as a Markdown LiveDoc.
 *
 * Two steps, as for the PDF: the first answers with the Markdown for the browser to hand to
 * LiveDoc; `link=1` then records the LiveDoc attachment it became. Only who manages the recording.
 *
 * The Markdown ends with the write's play link (lib/writingPlay.ts), so LiveDoc can play it with
 * its voice; the narration clips are prepared meanwhile, so playing starts without a wait.
 */
export async function POST(req: NextRequest, { params }: Params) {
  const access = await loadManagedRecording(req, (await params).id);
  if (isRecordingResponse(access)) return access;
  const id = req.nextUrl.searchParams.get('write');
  if (!isWritingId(id)) return apiJson({ error: 'Invalid AI Write' }, { status: 400, headers });
  const recording = access.recording;
  const row = await prisma.recordingWriting.findUnique({ where: { recordingId_id: { recordingId: recording.id, id } } });
  const saved = row ? writingState(row) : null;
  const presentation = saved?.presentation;
  if (!row || !saved || !presentation || !row.content || typeof row.content !== 'object' || Array.isArray(row.content)) {
    return apiJson({ error: 'AI Write is not ready' }, { status: 409, headers });
  }
  const meeting = await prisma.meeting.findUnique({ where: { id: recording.meetingId }, select: { kloudMeetingId: true } });
  if (!meeting?.kloudMeetingId) return apiJson({ error: 'This meeting has no LiveDoc session' }, { status: 409, headers });

  const existing = readWritingAttachment(row.content, 'markdownDoc');
  if (existing) return apiJson({ markdownDoc: existing }, { headers });
  const revision = writingRevision(saved);
  try {
    const doc = await loadWritingDocument(recording, { ...saved, presentation });
    const name = (doc.title.replace(/[\x00-\x1f\\/]/g, '').slice(0, 176).trim() || 'AI Write') + '.md';
    if (req.nextUrl.searchParams.get('link') === '1') {
      const body = await req.json().catch(() => null);
      if (!Number.isSafeInteger(body?.attachmentId) || body.attachmentId < 1 || body.revision !== revision) {
        return apiJson({ error: 'Invalid attachment or AI Write changed' }, { status: 409, headers });
      }
      const markdownDoc = { name, attachmentId: body.attachmentId as number };
      const updated = await prisma.recordingWriting.updateMany({
        where: { recordingId: row.recordingId, id, status: 'READY', content: { equals: row.content as Prisma.InputJsonObject } },
        data: { content: { ...row.content, markdownDoc } },
      });
      if (!updated.count) return apiJson({ error: 'AI Write has changed. Try again.' }, { status: 409, headers });
      return apiJson({ markdownDoc }, { headers });
    }
    const shareKey = await ensureShareKey(recording);
    const origin = publicOrigin(req);
    let markdown = writingMarkdown(doc, shot => `${origin}${shotPath(shareKey, shot.id)}`);
    let token: string | null = null;
    try {
      token = playToken(recording.id, id);
    } catch {
      console.warn('[ai-write-play] no secret for play links; saving the Markdown without its voice');
    }
    if (token) {
      markdown = withPlayLink(markdown, `${origin}${playScriptPath(shareKey, id, token)}`);
      const voice = saved.voice;
      after(async () => {
        try {
          const spoken = await loadReplaySpokenNames(recording.meetingId, presentation.language);
          await prepareSmartPlayVoice(recording.id, presentation, voice, spoken);
        } catch (error) {
          console.warn('[ai-write-play] could not prepare the narration', error instanceof Error ? error.name : 'UnknownError');
        }
      });
    }
    return new Response(markdown, { headers: {
      ...headers, 'Content-Type': 'text/markdown; charset=utf-8',
      'X-Writing-Revision': revision, 'X-LiveDoc-Meeting': String(meeting.kloudMeetingId), 'X-Doc-Name': encodeURIComponent(name),
    } });
  } catch {
    return apiJson({ error: 'Could not prepare the Markdown LiveDoc' }, { status: 500, headers });
  }
}
