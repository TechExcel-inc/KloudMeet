import { createHash, randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { canAnnotateMeeting } from '@/lib/replayAnnotationAccess.server';
import {
  authorizeRecordingView,
  findRecordingByKey,
  isRecordingResponse,
} from '@/lib/recordingShare';
import { isWritingId } from '@/lib/replayWriting';
import { writingRevision, writingState } from '@/lib/replayWriting.server';
import { carryMarks, cleanMarks } from '@/lib/replayAnnotations';
import { readPresentation } from '@/lib/meetingPresentation';

const inkId = (id: string, revision: string) =>
  'ink-' + createHash('sha256').update(JSON.stringify([id, revision, null])).digest('hex').slice(0, 32);
const objectOf = (value: Prisma.JsonValue | undefined) =>
  value && typeof value === 'object' && !Array.isArray(value) ? value : null;
const titlesOf = (value: Prisma.JsonValue | undefined) =>
  Array.isArray(value) && value.every(item => typeof item === 'string') ? value as string[] : null;

/**
 * Annotations from the version this one replaced, when it has none of its own yet: an earlier revision
 * of the same write, or the write it was improved from. They are shown, and saved with the first edit.
 */
async function carriedMarks(recordingId: number, id: string, revision: string, sourceId: string | undefined,
  sourceRevision: string | undefined, titles: string[]) {
  const earlier = await prisma.recordingWriting.findFirst({
    where: { recordingId, minutes: 0, id: { startsWith: 'ink-', not: inkId(id, revision) },
      content: { path: '$.writeId', equals: id } },
    orderBy: { startedAt: 'desc' },
    select: { content: true },
  });
  const fromEarlier = objectOf(earlier?.content);
  if (fromEarlier && Array.isArray(fromEarlier.marks)) {
    const oldTitles = titlesOf(fromEarlier.titles);
    if (oldTitles) return carryMarks(fromEarlier.marks as never, oldTitles, titles);
  }
  if (!sourceId || !sourceRevision) return null;
  const [source, layer] = await Promise.all([
    prisma.recordingWriting.findUnique({ where: { recordingId_id: { recordingId, id: sourceId } }, select: { content: true } }),
    prisma.recordingWriting.findUnique({ where: { recordingId_id: { recordingId, id: inkId(sourceId, sourceRevision) } }, select: { content: true } }),
  ]);
  const before = readPresentation(source?.content);
  const marks = objectOf(layer?.content)?.marks;
  if (!before || !Array.isArray(marks)) return null;
  return carryMarks(marks as never, before.slides.map(slide => slide.title), titles);
}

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
  const editable = await canAnnotateMeeting(member, rec.meetingId);
  const recordingId = rec.id;
  const write = await prisma.recordingWriting.findUnique({
    where: { recordingId_id: { recordingId, id } },
  });
  const saved = write && writingState(write);
  if (!saved?.presentation) return respond({}, 404);
  const revision = writingRevision(saved);
  const where = { recordingId, id: inkId(id, revision) };
  const titles = saved.presentation.slides.map(slide => slide.title);
  if (req.method === 'GET') {
    const row = await prisma.recordingWriting.findUnique({
      where: { recordingId_id: where },
      select: { content: true },
    });
    const shared = objectOf(row?.content);
    if (shared) return respond({ revision, editable, shared });
    const sourceRevision = objectOf(write?.content)?.sourceRevision;
    const carried = await carriedMarks(recordingId, id, revision, saved.sourceId,
      typeof sourceRevision === 'string' ? sourceRevision : undefined, titles).catch(() => null);
    const marks = carried && cleanMarks(carried, titles.length);
    return respond({ revision, editable, shared: marks?.length ? { marks, carried: true } : null });
  }
  if (!editable) return respond({}, member === null ? 401 : 403);
  if (Number(req.headers.get('content-length')) > 512000) return respond({}, 413);
  const body = await req.json().catch(() => null);
  if (body?.revision !== revision) return respond({}, 409);
  // Never turn an old client's private save into a meeting-wide change.
  if (body.scope !== 'meeting' || 'publish' in body) return respond({}, 400);
  const marks = cleanMarks(body.marks, saved.presentation.slides.length);
  if (!marks || JSON.stringify(marks).length > 480000) return respond({}, 400);
  // The write and its topics go with the marks, so a later version of the write can take them over.
  const content = {
    marks,
    author: member,
    version: randomUUID(),
    writeId: id,
    titles,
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
