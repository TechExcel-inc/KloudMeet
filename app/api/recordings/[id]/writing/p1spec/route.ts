import type { NextRequest } from 'next/server';
import { apiJson } from '@/lib/apiMsg';
import { prisma } from '@/lib/db';
import { appOrigin } from '@/lib/googleOAuth';
import { fileP1Spec } from '@/lib/p1Spec.server';
import { isRecordingResponse, loadManagedRecording } from '@/lib/recordingShare';
import { isWritingId } from '@/lib/replayWriting';
import { writingState } from '@/lib/replayWriting.server';

export const runtime = 'nodejs';
export const maxDuration = 120;
const headers = { 'Cache-Control': 'private, no-store' };
type Params = { params: Promise<{ id: string }> };

/**
 * Files an opened Coding or Test Spec write in P1 when it has no P1 Spec yet, as the person who opened
 * it. Only people who manage the recording may, since the Spec is made under their P1 account.
 * Answers with the write's P1 Spec state, filed or not.
 */
export async function POST(req: NextRequest, { params }: Params) {
  const access = await loadManagedRecording(req, (await params).id);
  if (isRecordingResponse(access)) return access;
  const id = req.nextUrl.searchParams.get('write');
  if (!isWritingId(id)) return apiJson({ error: 'Invalid AI Write' }, { status: 400, headers });
  const { recording } = access;
  const filed = await fileP1Spec(req, recording, id, appOrigin(req));
  if (filed) return apiJson({ p1Spec: filed }, { headers });
  // Nothing to file: say what the write already has.
  const row = await prisma.recordingWriting.findUnique({ where: { recordingId_id: { recordingId: recording.id, id } } });
  const write = row ? writingState(row) : null;
  if (!write) return apiJson({ error: 'AI Write not found' }, { status: 404, headers });
  return apiJson({ p1Spec: write.p1Spec ?? null }, { headers });
}
