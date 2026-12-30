import type { NextRequest } from 'next/server';
import type { Prisma } from '@prisma/client';
import { apiJson } from '@/lib/apiMsg';
import { prisma } from '@/lib/db';
import { isRecordingResponse, loadManagedRecording } from '@/lib/recordingShare';
import { isWritingId } from '@/lib/replayWriting';
import { lipSyncConfigured, lipSyncStatus, queueLipSync, savePortraitFace, stopLipSync } from '@/lib/lipSync.server';
import { isFaceVerdict } from '@/lib/portraitFace';

export const runtime = 'nodejs';
const headers = { 'Cache-Control': 'private, no-store' };
type Params = { params: Promise<{ id: string }> };

/**
 * Lip sync for a write's narrator (board 28), for who manages the recording:
 * GET its state (and starts what is missing; `face` is the browser's check of the portrait, board 28C),
 * POST tries failed sections again, or with { force: true } makes a portrait that failed the check anyway,
 * PATCH { enabled } is the write's switch.
 */
async function load(req: NextRequest, params: Params['params']) {
  const access = await loadManagedRecording(req, (await params).id);
  if (isRecordingResponse(access)) return { error: access };
  const id = req.nextUrl.searchParams.get('write');
  if (!isWritingId(id)) return { error: apiJson({ error: 'Invalid AI Write' }, { status: 400, headers }) };
  return { recordingId: access.recording.id, id };
}

export async function GET(req: NextRequest, { params }: Params) {
  const found = await load(req, params);
  if ('error' in found) return found.error;
  const face = req.nextUrl.searchParams.get('face');
  if (isFaceVerdict(face) && lipSyncConfigured()) await savePortraitFace(found.recordingId, found.id, face);
  const status = await lipSyncStatus(found.recordingId, found.id);
  if (status.enabled && !status.blocked && status.total && status.done + status.failed.length < status.total) queueLipSync(found.recordingId, found.id);
  return apiJson({ ...status, running: status.running || (status.enabled && !status.blocked && status.done + status.failed.length < status.total) }, { headers });
}

export async function POST(req: NextRequest, { params }: Params) {
  const found = await load(req, params);
  if ('error' in found) return found.error;
  if (!lipSyncConfigured()) return apiJson({ error: 'Lip sync is not set up' }, { status: 409, headers });
  const body = await req.json().catch(() => null) as { force?: unknown } | null;
  if (body?.force === true) {
    const current = await lipSyncStatus(found.recordingId, found.id);
    await savePortraitFace(found.recordingId, found.id, current.face?.verdict ?? 'ok', true);
  }
  queueLipSync(found.recordingId, found.id, true);
  return apiJson(await lipSyncStatus(found.recordingId, found.id), { status: 202, headers });
}

export async function PATCH(req: NextRequest, { params }: Params) {
  const found = await load(req, params);
  if ('error' in found) return found.error;
  const body = await req.json().catch(() => null) as { enabled?: unknown } | null;
  if (typeof body?.enabled !== 'boolean') return apiJson({ error: 'Invalid switch' }, { status: 400, headers });
  for (let attempt = 0; attempt < 3; attempt++) {
    const row = await prisma.recordingWriting.findUnique({ where: { recordingId_id: { recordingId: found.recordingId, id: found.id } } });
    if (!row?.content || typeof row.content !== 'object' || Array.isArray(row.content)) {
      return apiJson({ error: 'AI Write not found' }, { status: 404, headers });
    }
    const { lipSyncOff: _old, ...rest } = row.content as Prisma.JsonObject;
    const updated = await prisma.recordingWriting.updateMany({
      where: { recordingId: found.recordingId, id: found.id, content: { equals: row.content as Prisma.InputJsonObject } },
      data: { content: (body.enabled ? rest : { ...rest, lipSyncOff: true }) as Prisma.InputJsonObject },
    });
    if (updated.count) {
      if (body.enabled) queueLipSync(found.recordingId, found.id);
      else stopLipSync(found.recordingId, found.id);
      return apiJson(await lipSyncStatus(found.recordingId, found.id), { headers });
    }
  }
  return apiJson({ error: 'AI Write has changed. Try again.' }, { status: 409, headers });
}
