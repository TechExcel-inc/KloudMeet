import { followCorrections } from '@/lib/meetingCorrections.server';
import { randomUUID, createHash } from 'node:crypto';
import type { NextRequest } from 'next/server';
import { DeleteObjectCommand } from '@aws-sdk/client-s3';
import type { Prisma } from '@prisma/client';
import { prisma } from '@/lib/db';
import { canManageRecording } from '@/lib/apiAuth';
import {
  findRecordingByKey,
  isRecordingResponse,
  loadManagedRecording,
} from '@/lib/recordingShare';
import { readTicket } from '@/lib/pilotDelivery.server';
import { pilotSlides } from '@/lib/pilotDelivery';
import { playableSeconds } from '@/lib/recordingControls';
import {
  DEFAULT_WRITING_VOICE,
  isWritingLength,
  writingDurationMetadata,
} from '@/lib/replayWriting';
import { writingRevision, writingState } from '@/lib/replayWriting.server';
import { parseMarks, type WritingMarks } from '@/lib/writingMarks';
import { sentences } from '@/lib/writingDocument';
import { putMultipart, screenShotKey, storeClient } from '@/lib/objectStore';
import { recordingReplayPath } from '@/lib/recordingReplayPath';

const reply = (status: number, data: object = {}) =>
  Response.json(
    { ok: status === 200, ...data },
    { status, headers: { 'Cache-Control': 'private, no-store' } },
  );
export async function POST(req: NextRequest) {
  if (process.env.SIMEET_DISABLE_SPEC_REVIEW === '1') return reply(409);
  if (
    !req.headers.get('content-type')?.startsWith('application/json') ||
    Number(req.headers.get('content-length')) > 4000000
  )
    return reply(400);
  const body = await req.json().catch(() => null);
  if (!body) return reply(400);
  const scope = readTicket(body.delivery);
  if (
    !scope &&
    (body.delivery !== undefined ||
      body.format !== 'pilot-spec-v1' ||
      typeof body.recording !== 'string' ||
      !body.recording)
  )
    return reply(403);
  // Recovery of a pre-integration export requires a signed-in manager.
  const loaded = scope ? null : await loadManagedRecording(req, body.recording);
  if (loaded && isRecordingResponse(loaded)) return loaded;
  const recording = loaded?.recording ?? (scope && (await findRecordingByKey(scope.recording)));
  if (
    !recording ||
    recording.deletedAt ||
    recording.status !== 'READY' ||
    !recording.shareKey ||
    (scope &&
      (scope.recordingId !== recording.id ||
        recording.shareKey !== scope.recording ||
        !(await canManageRecording(scope.memberId, recording))))
  )
    return reply(403);
  const { topic, minutes, productId, productName, language } = scope ?? body;
  const { markdown, figures = [] } = body;
  if (
    typeof topic !== 'string' ||
    !topic.trim() ||
    topic.length > 200 ||
    !isWritingLength(minutes) ||
    !Array.isArray(figures) ||
    figures.length > 10 ||
    typeof markdown !== 'string'
  )
    return reply(400);
  let slides;
  try {
    slides = pilotSlides(markdown, topic);
  } catch {
    return reply(422);
  }
  const recordingId = recording.id;
  const digest = createHash('sha256')
    .update(JSON.stringify([recordingId, topic, markdown, figures]))
    .digest('hex');
  const id =
    scope?.id ??
    [
      digest.slice(0, 8),
      digest.slice(8, 12),
      digest.slice(12, 16),
      digest.slice(16, 20),
      digest.slice(20, 32),
    ].join('-');
  const where = { recordingId_id: { recordingId, id } };
  const result = { id, path: recordingReplayPath(recording.shareKey, id, 'md') };
  const existing = async () => {
    const row = await prisma.recordingWriting.findUnique({ where });
    if (!row) return null;
    const content = row.content as Record<string, unknown> | null;
    return row.status === 'READY' && content?.pilotDigest === digest
      ? reply(200, result)
      : reply(409);
  };
  const prior = await existing();
  if (prior) return prior;
  const images = new Map<number, Buffer>();
  for (const f of figures) {
    if (
      !Number.isInteger(f?.section) ||
      !slides[f.section] ||
      images.has(f.section) ||
      typeof f.jpeg !== 'string' ||
      f.jpeg.length > 1000000 ||
      !Number.isFinite(f.sec) ||
      f.sec < 0 ||
      f.sec > (playableSeconds(recording) ?? 86400)
    )
      return reply(400);
    const bytes = Buffer.from(f.jpeg, 'base64');
    if (
      bytes.length < 64 ||
      bytes.readUInt16BE(0) !== 0xffd8 ||
      bytes.readUInt16BE(bytes.length - 2) !== 0xffd9
    )
      return reply(400);
    images.set(f.section, bytes);
  }
  const keys = new Map<number, string>();
  try {
    for (const [index, bytes] of images) {
      const key = screenShotKey('review-' + recordingId, Date.now(), randomUUID());
      await putMultipart(key, bytes, 'image/jpeg');
      keys.set(index, key);
    }
    await prisma.$transaction(async (tx) => {
      const aiMarks: WritingMarks = {
        version: 2,
        revision: '',
        source: 'ai',
        shots: {},
        sections: {},
      };
      for (const f of figures) {
        const slide = slides[f.section],
          startMs = Math.round(f.sec * 1000);
        const shot = await tx.recordingSection.create({
          data: {
            recordingId,
            kind: 'spec-shot',
            status: 'READY',
            startMs,
            endMs: startMs + 1000,
            storageKey: keys.get(f.section)!,
            providerRef: 'spec_' + id,
          },
        });
        slide.specShotId = shot.id;
        slide.startSec = f.sec;
        slide.endSec = f.sec + 1;
        const lines = sentences(slide.narration);
        aiMarks.shots[shot.id] = {
          section: f.section,
          marks: parseMarks(f, lines.length),
          ink: [],
          summary: slide.title,
        };
        aiMarks.sections[f.section] = lines.map(() => ({ shot: String(shot.id) }));
      }
      const content = {
        version: 1,
        title: topic,
        slides,
        speakers: [],
        meetingSeconds: playableSeconds(recording) ?? 0,
        language: ['zh', 'en', 'ko', 'ja'].includes(language)
          ? language
          : /[一-龥]/.test(markdown)
            ? 'zh'
            : 'en',
        writingType: 'coding',
        suggestedTopic: true,
        pilotDigest: digest,
        pilotMarkdown: markdown,
        ...(Number.isSafeInteger(productId) &&
        productId > 0 &&
        typeof productName === 'string' &&
        productName.length <= 140
          ? { writingProduct: { id: productId, name: productName } }
          : {}),
        ...writingDurationMetadata(minutes),
        ...(figures.length ? { aiMarks } : {}),
      } as unknown as Prisma.InputJsonValue;
      const row = await tx.recordingWriting.create({
        data: {
          recordingId,
          id,
          name: topic,
          minutes: Math.ceil(minutes),
          voice: DEFAULT_WRITING_VOICE,
          status: 'READY',
          content,
          description: slides[0].narration.slice(0, 300),
        },
      });
      if (figures.length) {
        aiMarks.revision = writingRevision(writingState(row)!);
        await tx.recordingWriting.update({ where, data: { content } });
      }
    });
    await followCorrections(recording);
    return reply(200, result);
  } catch {
    const saved = await existing();
    for (const Key of keys.values()) {
      if (!(await prisma.recordingSection.findFirst({ where: { recordingId, storageKey: Key } })))
        await storeClient()
          .send(new DeleteObjectCommand({ Bucket: process.env.S3_BUCKET!, Key }))
          .catch(() => {});
    }
    return saved ?? reply(503);
  }
}
