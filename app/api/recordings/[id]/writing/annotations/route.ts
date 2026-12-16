import { createHash, randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { canManageRecording } from '@/lib/apiAuth';
import {
  authorizeRecordingView,
  findRecordingByKey,
  isRecordingResponse,
} from '@/lib/recordingShare';
import { isWritingId } from '@/lib/replayWriting';
import { writingRevision, writingState } from '@/lib/replayWriting.server';
import { cleanMarks } from '@/lib/replayAnnotations';

type Context = { params: Promise<{ id: string }> };
const respond = (body: unknown, status = 200) =>
  NextResponse.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });

// Like the suggestions cache, annotation rows have minutes=0 and never appear as playable writes.
async function annotations(req: NextRequest, ctx: Context) {
  const id = req.nextUrl.searchParams.get('write');
  if (!isWritingId(id)) return respond({}, 400);
  const rec = await findRecordingByKey((await ctx.params).id);
  if (!rec) return respond({}, 404);
  const access = await authorizeRecordingView(req, rec);
  if (isRecordingResponse(access)) return access;
  const member = access.memberId;
  const manage = member !== null && (await canManageRecording(member, rec));
  const recordingId = rec.id;
  const write = await prisma.recordingWriting.findUnique({
    where: { recordingId_id: { recordingId, id } },
  });
  const saved = write && writingState(write);
  if (!saved?.presentation) return respond({}, 404);
  const revision = writingRevision(saved);
  const key = (owner: number | null) => ({
    recordingId,
    id:
      'ink-' +
      createHash('sha256')
        .update(JSON.stringify([id, revision, owner]))
        .digest('hex')
        .slice(0, 32),
  });
  const read = async (owner: number | null) => {
    const row = await prisma.recordingWriting.findUnique({
      where: { recordingId_id: key(owner) },
      select: { content: true },
    });
    const data = row?.content;
    return data && typeof data === 'object' && !Array.isArray(data) ? data : null;
  };
  if (req.method === 'GET') {
    const shared = await read(null);
    const draft = member !== null ? await read(member) : null;
    return respond({ revision, manage, editable: member !== null, shared, draft });
  }
  if (member === null) return respond({}, 401);
  if (Number(req.headers.get('content-length')) > 512000) return respond({}, 413);
  const body = await req.json().catch(() => null);
  if (body?.revision !== revision) return respond({}, 409);
  if (body.publish && !manage) return respond({}, 403);
  const marks = cleanMarks(body.marks, saved.presentation.slides.length);
  if (!marks || JSON.stringify(marks).length > 480000) return respond({}, 400);
  const owner = body.publish ? null : member;
  const where = key(owner);
  const content = {
    marks,
    author: member,
    version: randomUUID(),
    base: typeof body.base === 'string' ? body.base.slice(0, 36) : null,
  };
  try {
    if (!body.version) {
      await prisma.recordingWriting.create({
        data: { ...where, content, minutes: 0, status: 'READY' },
      });
    } else {
      if (typeof body.version !== 'string') return respond({}, 400);
      const changed = await prisma.recordingWriting.updateMany({
        where: { ...where, content: { path: '$.version', equals: body.version } },
        data: { content },
      });
      if (!changed.count) return respond({}, 409);
    }
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002')
      return respond({}, 409);
    throw err;
  }
  return respond(content);
}
export { annotations as GET, annotations as PUT };
