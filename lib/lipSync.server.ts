import { createHash } from 'node:crypto';
import { GetObjectCommand, HeadObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { prisma } from '@/lib/db';
import type { Prisma } from '@prisma/client';
import { lipSyncBlocked, lipSyncEnabled, readPortraitFace, type LipSyncStatus } from '@/lib/lipSync';
import type { FaceVerdict } from '@/lib/portraitFace';
import { readPresentation } from '@/lib/meetingPresentation';
import { storeClient } from '@/lib/objectStore';
import { DEFAULT_WRITING_VOICE, isWritingVoice } from '@/lib/replayWriting';
import { loadReplaySpokenNames } from '@/lib/replaySpokenNames.server';
import { narrationObject } from '@/lib/smartPlayNarration.server';
import { writingPortraitUrl } from '@/lib/writingPortrait.server';

/*
 * Talking videos come from WaveSpeed InfiniteTalk, which Kloud already uses for LiveDoc's
 * avatar presentations (board 28a). KloudMeet calls it from its own server:
 *   POST https://api.wavespeed.ai/api/v3/wavespeed-ai/{infinitetalk-fast | infinitetalk}
 *        Authorization: Bearer WAVESPEED_API_KEY   { image, audio[, resolution] }   → data.id
 *   GET  https://api.wavespeed.ai/api/v3/predictions/{id}/result → data.status, data.outputs[0], data.error
 * Billed per second of audio (Fast about $0.015/s, 480p $0.03/s, 720p $0.06/s), at most 10 minutes a job.
 * A submit is never retried by itself: each one is billed.
 */
const POLL_MS = Number(process.env.LIPSYNC_POLL_MS) || 3000;
const JOB_LIMIT_MS = 20 * 60_000;
const API = 'https://api.wavespeed.ai/api/v3';
const MODELS = {
  fast: { path: 'wavespeed-ai/infinitetalk-fast', resolution: undefined },
  '480p': { path: 'wavespeed-ai/infinitetalk', resolution: '480p' },
  '720p': { path: 'wavespeed-ai/infinitetalk', resolution: '720p' },
} as const;
const FAILED = ['failed', 'cancelled', 'canceled', 'timeout', 'deleted'];

function service() {
  const key = process.env.WAVESPEED_API_KEY;
  const mode = process.env.LIPSYNC_MODEL as keyof typeof MODELS | undefined;
  return key ? { key, model: MODELS[mode && mode in MODELS ? mode : 'fast'] } : null;
}

export function lipSyncConfigured() {
  return !!service();
}

export async function makeTalkingVideo(input: { imageUrl: string; audioUrl: string }, stop: AbortSignal): Promise<Buffer> {
  const api = service();
  if (!api) throw new Error('Lip sync is not configured');
  const call = async (url: string, init?: RequestInit) => {
    const response = await fetch(url, {
      ...init, headers: { Authorization: `Bearer ${api.key}`, 'Content-Type': 'application/json' },
      signal: AbortSignal.any([stop, AbortSignal.timeout(30_000)]),
    });
    const body = await response.json().catch(() => null) as { data?: Record<string, unknown> } & Record<string, unknown> | null;
    return { status: response.status, data: (body?.data ?? body) as Record<string, unknown> | null };
  };
  const started = await call(`${API}/${api.model.path}`, { method: 'POST', body: JSON.stringify({
    image: input.imageUrl, audio: input.audioUrl, ...(api.model.resolution ? { resolution: api.model.resolution } : {}),
  }) });
  const jobId = started.status === 200 && typeof started.data?.id === 'string' ? started.data.id : '';
  if (!jobId) throw new Error(`Lip sync request failed (${started.status})`);
  const until = Date.now() + JOB_LIMIT_MS;
  while (Date.now() < until) {
    await new Promise(resolve => setTimeout(resolve, POLL_MS));
    if (stop.aborted) throw new Error('Lip sync stopped');
    const job = await call(`${API}/predictions/${encodeURIComponent(jobId)}/result`).catch(() => null);
    // Asking again is free: wait out busy or failed answers.
    if (!job || job.status === 429 || job.status >= 500) continue;
    if (job.status !== 200 || !job.data) throw new Error(`Lip sync result failed (${job.status})`);
    const status = String(job.data.status ?? '');
    if (FAILED.includes(status)) throw new Error(`Lip sync job ${status}`);
    if (status !== 'completed') continue;
    const output = Array.isArray(job.data.outputs) ? job.data.outputs[0] : undefined;
    if (typeof output !== 'string' || !/^https:\/\//.test(output)) throw new Error('Lip sync gave no video');
    const video = await fetch(output, { signal: AbortSignal.any([stop, AbortSignal.timeout(120_000)]) });
    if (!video.ok) throw new Error('Could not fetch the lip sync video');
    const bytes = Buffer.from(await video.arrayBuffer());
    if (bytes.length < 1000 || bytes.length > 200 * 1048576) throw new Error('Lip sync video has a bad size');
    return bytes;
  }
  throw new Error('Lip sync timed out');
}

/** The talking video for one narration clip with one portrait. A new voice, text or portrait is a new key. */
export function lipObject(recordingId: number, narrationKey: string, portraitRef: string) {
  const bucket = process.env.S3_BUCKET;
  if (!bucket) throw new Error('Storage is not configured');
  const hash = createHash('sha256').update(JSON.stringify(['wavespeed-infinitetalk', service()?.model.path ?? '', service()?.model.resolution ?? '', narrationKey, portraitRef])).digest('hex');
  return { Bucket: bucket, Key: `SmartPlay/${recordingId}/lips/${hash}.mp4` };
}

const storage = storeClient();
const known = new Set<string>();
async function exists(item: { Bucket: string; Key: string }) {
  if (known.has(item.Key)) return true;
  const found = await storage.send(new HeadObjectCommand(item), { abortSignal: AbortSignal.timeout(3000) }).then(() => true, () => false);
  if (found) {
    if (known.size >= 4096) known.delete(known.values().next().value!);
    known.add(item.Key);
  }
  return found;
}

/** What one write's sections need: narration clip keys and their talking-video keys, by section. */
async function sectionsOf(recordingId: number, writingId: string) {
  const row = await prisma.recordingWriting.findUnique({ where: { recordingId_id: { recordingId, id: writingId } } });
  const presentation = row?.status === 'READY' ? readPresentation(row.content) : null;
  const content = row?.content as { portraitRef?: unknown; portraitOwner?: unknown } | null;
  if (!row || !presentation || typeof content?.portraitRef !== 'string') return null;
  const recording = await prisma.recording.findUnique({ where: { id: recordingId }, select: { meetingId: true } });
  if (!recording) return null;
  const speak = await loadReplaySpokenNames(recording.meetingId, presentation.language);
  const voice = isWritingVoice(row.voice) ? row.voice : DEFAULT_WRITING_VOICE;
  const portraitRef = content.portraitRef;
  const sections = presentation.slides.map((slide, index) => {
    const text = speak(slide);
    if (!text.trim()) return null;
    const audio = narrationObject(recordingId, text, presentation.language, voice);
    return { index, audio, lip: lipObject(recordingId, audio.Key, portraitRef) };
  }).filter(section => section !== null);
  return {
    enabled: lipSyncEnabled(row.content), face: readPortraitFace(row.content), blocked: lipSyncBlocked(row.content), sections, language: presentation.language, portraitRef,
    portraitOwners: [Number.isSafeInteger(content.portraitOwner) ? content.portraitOwner as number : null, (await prisma.meeting.findUnique({
      where: { id: recording.meetingId }, select: { createdByMemberId: true } }))?.createdByMemberId],
  };
}

type Run = { failed: Set<number>; stop: AbortController };
const runs = new Map<string, Run>();
const failures = new Map<string, Set<number>>();
let active = 0;
const waiting: (() => void)[] = [];
const MAX_ACTIVE = 2;
async function slot<T>(work: () => Promise<T>) {
  if (active >= MAX_ACTIVE) await new Promise<void>(resolve => waiting.push(resolve));
  active++;
  try {
    return await work();
  } finally {
    active--;
    waiting.shift()?.();
  }
}

/**
 * Makes the talking videos a write is still missing, in the background. Sections whose narration
 * is not ready yet are left for the next call. `retry` tries failed sections again.
 */
export function queueLipSync(recordingId: number, writingId: string, retry = false) {
  if (!lipSyncConfigured()) return;
  const id = `${recordingId}/${writingId}`;
  if (runs.has(id)) return;
  const failed = retry ? new Set<number>() : failures.get(id) ?? new Set<number>();
  const run: Run = { failed, stop: new AbortController() };
  runs.set(id, run);
  void (async () => {
    const write = await sectionsOf(recordingId, writingId);
    if (!write?.enabled || write.blocked) return;
    const imageUrl = await writingPortraitUrl(write.portraitRef, write.portraitOwners);
    if (!imageUrl) return;
    for (const section of write.sections) {
      if (failed.has(section.index) || await exists(section.lip) || !await exists(section.audio)) continue;
      await slot(async () => {
        try {
          const audioUrl = await getSignedUrl(storage, new GetObjectCommand(section.audio), { expiresIn: 3 * 3600 });
          const video = await makeTalkingVideo({ imageUrl, audioUrl }, run.stop.signal);
          await storage.send(new PutObjectCommand({ ...section.lip, Body: video, ContentType: 'video/mp4' }));
          known.add(section.lip.Key);
        } catch (error) {
          failed.add(section.index);
          console.warn('[lip sync] section failed', recordingId, writingId, section.index, error instanceof Error ? error.message : 'unknown');
        }
      });
    }
  })().catch(error => console.warn('[lip sync] write failed', error instanceof Error ? error.message : 'unknown')).finally(() => {
    runs.delete(id);
    if (failed.size) failures.set(id, failed); else failures.delete(id);
  });
}

export async function lipSyncStatus(recordingId: number, writingId: string): Promise<LipSyncStatus> {
  const off: LipSyncStatus = { available: false, enabled: true, total: 0, done: 0, failed: [], running: false };
  if (!lipSyncConfigured()) return off;
  const write = await sectionsOf(recordingId, writingId);
  if (!write) return { ...off, available: true };
  const id = `${recordingId}/${writingId}`;
  const failed = runs.get(id)?.failed ?? failures.get(id) ?? new Set<number>();
  let done = 0;
  for (const section of write.sections) if (await exists(section.lip)) done++;
  return {
    available: true, enabled: write.enabled, total: write.sections.length, done,
    failed: write.sections.filter(section => failed.has(section.index)).map(section => section.index),
    running: runs.has(id),
    ...(write.face ? { face: write.face } : {}), blocked: write.blocked,
  };
}

/**
 * Keeps the browser's face check of the write's current portrait (board 28C). A new check
 * replaces an older one unless a manager chose to make it anyway; `forced` is that choice.
 * Returns false when the write is gone or has no portrait.
 */
export async function savePortraitFace(recordingId: number, writingId: string, verdict: FaceVerdict, forced = false) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const row = await prisma.recordingWriting.findUnique({ where: { recordingId_id: { recordingId, id: writingId } } });
    const content = row?.content;
    if (!content || typeof content !== 'object' || Array.isArray(content)) return false;
    const portraitRef = (content as { portraitRef?: unknown }).portraitRef;
    if (typeof portraitRef !== 'string') return false;
    const stored = readPortraitFace(content);
    if (stored && (forced ? stored.forced : stored.forced || stored.verdict === verdict)) return true;
    const updated = await prisma.recordingWriting.updateMany({
      where: { recordingId, id: writingId, content: { equals: content as Prisma.InputJsonObject } },
      data: { content: { ...content, portraitFace: { ref: portraitRef, verdict: stored && forced ? stored.verdict : verdict, ...(forced ? { forced: true } : {}) } } as Prisma.InputJsonObject },
    });
    if (updated.count) return true;
  }
  return false;
}

/** The talking video for a narration clip, when lip sync is on for the write and it is ready. */
export async function lipVideoUrl(recordingId: number, narrationKey: string, content: unknown) {
  const portraitRef = (content as { portraitRef?: unknown } | null)?.portraitRef;
  if (!lipSyncConfigured() || typeof portraitRef !== 'string' || !lipSyncEnabled(content)) return null;
  const item = lipObject(recordingId, narrationKey, portraitRef);
  if (!await exists(item)) return null;
  return getSignedUrl(storage, new GetObjectCommand(item), { expiresIn: 3600 });
}

/** Turning the write's switch off stops what is running. */
export function stopLipSync(recordingId: number, writingId: string) {
  runs.get(`${recordingId}/${writingId}`)?.stop.abort();
}
