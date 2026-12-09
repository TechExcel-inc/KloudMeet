import { after, type NextRequest } from 'next/server';
import { apiJson } from '@/lib/apiMsg';
import { prisma } from '@/lib/db';
import {
  authorizeRecordingView,
  findRecordingByKey,
  isRecordingResponse,
} from '@/lib/recordingShare';
import { isWritingId } from '@/lib/replayWriting';
import { writingRevision, writingState } from '@/lib/replayWriting.server';
import { marksUsable, readWritingMarks } from '@/lib/writingMarks';
import {
  makeWritingMarks,
  MARKS_FIELD,
  MARKS_RETRY_MS,
  MARKS_STALE_MS,
  storeMarksField,
} from '@/lib/writingMarks.server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

const headers = { 'Cache-Control': 'private, no-store' };
type Params = { params: Promise<{ id: string }> };

/** Writes whose drawings this server is making now */
const making = new Set<string>();

function progress(
  value: unknown,
  revision: string,
): { status: 'generating' | 'failed'; at: number } | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const { status, revision: made, at } = value as Record<string, unknown>;
  if (
    made !== revision ||
    typeof at !== 'number' ||
    (status !== 'generating' && status !== 'failed')
  )
    return null;
  return { status, at };
}

/**
 * GET /api/recordings/[id]/writing/marks?write=<id>[&generate=1] — the AI drawings on a write's screenshots.
 *
 * Answers `{ status: 'ready', marks }` once they are made for the write as it is now. With
 * `generate=1` (someone pressed AI Play) a missing set is started in the background and the answer
 * is `{ status: 'generating' }` until it is ready; ask again. Open to whoever may view the recording.
 * A set with nothing in it (no model, no pen strokes) is served for a while, then made again on the
 * next AI Play; a model that failed everywhere is stored as failed and tried again later.
 */
export async function GET(req: NextRequest, { params }: Params) {
  const recording = await findRecordingByKey((await params).id);
  if (!recording) return apiJson({ error: 'Recording not found' }, { status: 404, headers });
  const access = await authorizeRecordingView(req, recording);
  if (isRecordingResponse(access)) return access;
  const id = req.nextUrl.searchParams.get('write');
  if (!isWritingId(id)) return apiJson({ error: 'Invalid AI Write' }, { status: 400, headers });
  const key = { recordingId: recording.id, id };
  try {
    const row = await prisma.recordingWriting.findUnique({ where: { recordingId_id: key } });
    const saved = row ? writingState(row) : null;
    const presentation = saved?.presentation;
    const content = row?.content;
    if (
      !saved ||
      !presentation ||
      !content ||
      typeof content !== 'object' ||
      Array.isArray(content)
    ) {
      return apiJson({ error: 'AI Write is not ready' }, { status: 404, headers });
    }
    const revision = writingRevision(saved);
    const stored = content[MARKS_FIELD];
    const marks = readWritingMarks(stored);
    const now = Date.now();
    const generate = req.nextUrl.searchParams.get('generate') === '1';
    // An empty set is served, unless someone pressed AI Play after it is due to be made again.
    if (marks?.revision === revision && (marksUsable(marks, now, MARKS_RETRY_MS) || !generate))
      return apiJson({ status: 'ready', marks }, { headers });

    const state = progress(stored, revision);
    if (state?.status === 'generating' && now - state.at < MARKS_STALE_MS)
      return apiJson({ status: 'generating' }, { status: 202, headers });
    if (state?.status === 'failed' && now - state.at < MARKS_RETRY_MS)
      return apiJson({ status: 'failed' }, { headers });
    if (!generate) return apiJson({ status: 'none' }, { headers });

    const job = `${recording.id}:${id}:${revision}`;
    if (making.has(job)) return apiJson({ status: 'generating' }, { status: 202, headers });
    // Claim it, so another server or a second viewer does not make the same drawings again.
    const claimed = await storeMarksField(
      key,
      { status: 'generating', revision, at: now },
      (current) => {
        const other = progress(current[MARKS_FIELD], revision);
        return !(other?.status === 'generating' && Date.now() - other.at < MARKS_STALE_MS);
      },
    );
    if (!claimed) return apiJson({ status: 'generating' }, { status: 202, headers });
    making.add(job);
    after(async () => {
      const sameWrite = (current: Record<string, unknown>) =>
        progress(current[MARKS_FIELD], revision)?.status === 'generating';
      try {
        const made = await makeWritingMarks(recording, { ...saved, presentation }, revision);
        await storeMarksField(key, JSON.parse(JSON.stringify(made)), sameWrite);
      } catch (error) {
        console.error('[ai-write marks]', error);
        await storeMarksField(key, { status: 'failed', revision, at: Date.now() }, sameWrite).catch(
          () => undefined,
        );
      } finally {
        making.delete(job);
      }
    });
    return apiJson({ status: 'generating' }, { status: 202, headers });
  } catch {
    return apiJson({ error: 'Could not load the AI drawings' }, { status: 500, headers });
  }
}
