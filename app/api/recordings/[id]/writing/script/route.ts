import { after, type NextRequest } from 'next/server';
import { apiJson } from '@/lib/apiMsg';
import { prisma } from '@/lib/db';
import { authorizeRecordingView, findRecordingByKey, isRecordingResponse } from '@/lib/recordingShare';
import { isWritingId } from '@/lib/replayWriting';
import { writingRevision, writingState } from '@/lib/replayWriting.server';
import { readScriptPart } from '@/lib/writingScript';
import {
  makeScriptPart,
  SCRIPT_RETRY_MS,
  SCRIPT_STALE_MS,
  scriptParts,
  scriptProgress,
  storeScriptPart,
} from '@/lib/writingScript.server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

const headers = { 'Cache-Control': 'private, no-store' };
type Params = { params: Promise<{ id: string }> };

/** Sections whose scripts this server is making now */
const making = new Set<string>();

/**
 * GET /api/recordings/[id]/writing/script?write=<id>&section=<n>[&generate=1] — the illustrated
 * script AI Play reads and draws for one section of a write.
 *
 * Answers `{ status: 'ready', part }` once made for the write as it is now. With `generate=1` a
 * missing script is started in the background (members only, as for the voice) and the answer is
 * `{ status: 'generating' }` until it is ready; ask again. `failed` and `none` mean: play the text.
 */
export async function GET(req: NextRequest, { params }: Params) {
  const recording = await findRecordingByKey((await params).id);
  if (!recording) return apiJson({ error: 'Recording not found' }, { status: 404, headers });
  const access = await authorizeRecordingView(req, recording);
  if (isRecordingResponse(access)) return access;
  const id = req.nextUrl.searchParams.get('write');
  const section = Number(req.nextUrl.searchParams.get('section'));
  if (!isWritingId(id) || !Number.isInteger(section) || section < 0) {
    return apiJson({ error: 'Invalid AI Write section' }, { status: 400, headers });
  }
  const key = { recordingId: recording.id, id };
  try {
    const row = await prisma.recordingWriting.findUnique({ where: { recordingId_id: key } });
    const saved = row ? writingState(row) : null;
    const presentation = saved?.presentation;
    const content = row?.content;
    if (!saved || !presentation || !content || typeof content !== 'object' || Array.isArray(content)) {
      return apiJson({ error: 'AI Write is not ready' }, { status: 404, headers });
    }
    if (!presentation.slides[section]) return apiJson({ error: 'Section not found' }, { status: 404, headers });
    const revision = writingRevision(saved);
    const stored = scriptParts(content, revision)[String(section)];
    const part = readScriptPart(stored);
    if (part) return apiJson({ status: 'ready', part }, { headers });

    const now = Date.now();
    const state = scriptProgress(stored);
    if (state?.status === 'generating' && now - state.at < SCRIPT_STALE_MS) {
      return apiJson({ status: 'generating' }, { status: 202, headers });
    }
    if (state?.status === 'failed' && now - state.at < SCRIPT_RETRY_MS) return apiJson({ status: 'failed' }, { headers });
    if (req.nextUrl.searchParams.get('generate') !== '1' || access.memberId === null || !process.env.OPENAI_API_KEY) {
      return apiJson({ status: 'none' }, { headers });
    }

    const job = `${recording.id}:${id}:${revision}:${section}`;
    if (making.has(job)) return apiJson({ status: 'generating' }, { status: 202, headers });
    // Claim it, so another server or a second viewer does not make the same script again.
    const claimed = await storeScriptPart(key, revision, section, { status: 'generating', at: now }, (current) => {
      const other = scriptProgress(current);
      return !readScriptPart(current) && !(other?.status === 'generating' && Date.now() - other.at < SCRIPT_STALE_MS);
    });
    if (!claimed) return apiJson({ status: 'generating' }, { status: 202, headers });
    making.add(job);
    after(async () => {
      const ours = (current: unknown) => scriptProgress(current)?.status === 'generating';
      try {
        const made = await makeScriptPart(recording, { ...saved, presentation }, section);
        await storeScriptPart(key, revision, section, JSON.parse(JSON.stringify(made)), ours);
      } catch (error) {
        console.error('[ai-play script]', section, error instanceof Error ? error.message : error);
        await storeScriptPart(key, revision, section, { status: 'failed', at: Date.now() }, ours).catch(() => undefined);
      } finally {
        making.delete(job);
      }
    });
    return apiJson({ status: 'generating' }, { status: 202, headers });
  } catch {
    return apiJson({ error: 'Could not load the AI Play script' }, { status: 500, headers });
  }
}
