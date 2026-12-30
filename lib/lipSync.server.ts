import { createHash } from 'node:crypto';
import { GetObjectCommand, HeadObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { prisma } from '@/lib/db';
import { lipSyncEnabled, type LipSyncStatus } from '@/lib/lipSync';
import { readPresentation } from '@/lib/meetingPresentation';
import { storeClient } from '@/lib/objectStore';
import { DEFAULT_WRITING_VOICE, isWritingVoice } from '@/lib/replayWriting';
import { loadReplaySpokenNames } from '@/lib/replaySpokenNames.server';
import { narrationObject } from '@/lib/smartPlayNarration.server';
import { writingPortraitUrl } from '@/lib/writingPortrait.server';

/*
 * The digital human server's job API, as drafted on board 28a (not confirmed yet):
 *   POST {LIPSYNC_API_URL}/api/job/start   X-Service-Key   { job_type: "lipsync-photo", image_url, audio_url, audio_language, ref }
 *     → { code: 200, data: { job_id } }
 *   GET  {LIPSYNC_API_URL}/api/job/query?job_id=…
 *     → { code: 200, data: { status: 0–99 | 100 | -100, video_url, error } }
 * Only this block talks to it, so the confirmed API changes only here.
 */
const POLL_MS = Number(process.env.LIPSYNC_POLL_MS) || 3000;
const JOB_LIMIT_MS = 15 * 60_000;

function service() {
  const base = process.env.LIPSYNC_API_URL?.replace(/\/+$/, '');
  const key = process.env.LIPSYNC_API_KEY;
  return base && key ? { base, key } : null;
}

export function lipSyncConfigured() {
  return !!service();
}

export async function makeTalkingVideo(input: { imageUrl: string; audioUrl: string; language: string; ref: string }, stop: AbortSignal): Promise<Buffer> {
  const api = service();
  if (!api) throw new Error('Lip sync is not configured');
  const call = async (path: string, init?: RequestInit) => {
    const response = await fetch(api.base + path, {
      ...init, headers: { 'X-Service-Key': api.key, 'Content-Type': 'application/json', ...init?.headers },
      signal: AbortSignal.any([stop, AbortSignal.timeout(30_000)]),
    });
    const body = await response.json().catch(() => null) as { code?: number; data?: Record<string, unknown> } | null;
    if (!response.ok || body?.code !== 200 || !body.data) throw new Error(`Lip sync request failed (${response.status})`);
    return body.data;
  };
  const started = await call('/api/job/start', { method: 'POST', body: JSON.stringify({
    job_type: 'lipsync-photo', image_url: input.imageUrl, audio_url: input.audioUrl, audio_language: input.language, ref: input.ref,
  }) });
  const jobId = typeof started.job_id === 'string' || typeof started.job_id === 'number' ? String(started.job_id) : '';
  if (!jobId) throw new Error('Lip sync gave no job');
  const until = Date.now() + JOB_LIMIT_MS;
  while (Date.now() < until) {
    await new Promise(resolve => setTimeout(resolve, POLL_MS));
    if (stop.aborted) throw new Error('Lip sync stopped');
    const job = await call(`/api/job/query?job_id=${encodeURIComponent(jobId)}`);
    if (job.status === -100) throw new Error('Lip sync job failed');
    if (job.status !== 100) continue;
    if (typeof job.video_url !== 'string' || !/^https:\/\//.test(job.video_url)) throw new Error('Lip sync gave no video');
    const video = await fetch(job.video_url, { signal: AbortSignal.any([stop, AbortSignal.timeout(120_000)]) });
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
  const hash = createHash('sha256').update(JSON.stringify(['lipsync-photo', 'v1', narrationKey, portraitRef])).digest('hex');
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
    enabled: lipSyncEnabled(row.content), sections, language: presentation.language, portraitRef,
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
    if (!write?.enabled) return;
    const imageUrl = await writingPortraitUrl(write.portraitRef, write.portraitOwners);
    if (!imageUrl) return;
    for (const section of write.sections) {
      if (failed.has(section.index) || await exists(section.lip) || !await exists(section.audio)) continue;
      await slot(async () => {
        try {
          const audioUrl = await getSignedUrl(storage, new GetObjectCommand(section.audio), { expiresIn: 3 * 3600 });
          const video = await makeTalkingVideo({ imageUrl, audioUrl, language: write.language, ref: `recording:${recordingId}/write:${writingId}/section:${section.index}` }, run.stop.signal);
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
  };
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
