import { avatarOpening } from './avatarAppearances';
import { avatarSource } from './replayScenes.server';
import { createHash } from 'node:crypto';
import { GetObjectCommand, HeadObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { prisma } from '@/lib/db';
import type { Prisma } from '@prisma/client';
import { LIP_SYNC_SECONDS, lipSyncBlocked, lipSyncEnabled, readPortraitFace, trimWav, type LipSyncStatus } from '@/lib/lipSync';
import type { FaceVerdict } from '@/lib/portraitFace';
import { readPresentation } from '@/lib/meetingPresentation';
import { storeClient } from '@/lib/objectStore';
import { DEFAULT_WRITING_VOICE, isWritingVoice } from '@/lib/replayWriting';
import { loadReplaySpokenNames } from '@/lib/replaySpokenNames.server';
import { narrationObject, smartPlayNarration } from '@/lib/smartPlayNarration.server';
import { portraitVideoRef, writingPortraitUrl } from '@/lib/writingPortrait.server';

/*
 * Talking videos come from WaveSpeed InfiniteTalk, which Kloud already uses for LiveDoc's
 * avatar presentations (board 28a). KloudMeet calls it from its own server:
 *   POST https://api.wavespeed.ai/api/v3/wavespeed-ai/{infinitetalk-fast | infinitetalk}
 *        Authorization: Bearer WAVESPEED_API_KEY   { image, audio[, resolution] }   → data.id
 *   GET  https://api.wavespeed.ai/api/v3/predictions/{id}/result → data.status, data.outputs[0], data.error
 * Billed per second of audio (Fast about $0.015/s, 480p $0.03/s, 720p $0.06/s), at most 10 minutes a job.
 * A submit is never retried by itself: each one is billed.
 * Only the opening is made: the first LIP_SYNC_SECONDS of the first narrated section (lib/lipSync.ts).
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
  const key = process.env.WAVESPEED_API_KEY?.trim();
  const mode = process.env.LIPSYNC_MODEL as keyof typeof MODELS | undefined;
  return key ? { key, model: MODELS[mode && mode in MODELS ? mode : 'fast'] } : null;
}

export function lipSyncConfigured() {
  return !!service();
}

/**
 * Submits (or, with `jobId`, picks up) one InfiniteTalk job and returns its MP4. `onJob` hears a new
 * job's id as soon as it is billed, so a server restart can pick the same job up instead of paying again.
 */
export async function makeTalkingVideo(input: { imageUrl: string; audioUrl: string } | { jobId: string }, stop: AbortSignal,
  onJob?: (jobId: string) => Promise<void>): Promise<Buffer> {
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
  let jobId = 'jobId' in input ? input.jobId : '';
  if (!jobId) {
    const { imageUrl, audioUrl } = input as { imageUrl: string; audioUrl: string };
    const started = await call(`${API}/${api.model.path}`, { method: 'POST', body: JSON.stringify({
      image: imageUrl, audio: audioUrl, ...(api.model.resolution ? { resolution: api.model.resolution } : {}),
    }) });
    jobId = started.status === 200 && typeof started.data?.id === 'string' ? started.data.id : '';
    if (!jobId) throw new Error(`Lip sync request failed (${started.status})`);
    await onJob?.(jobId).catch(() => undefined);
  }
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

/** The talking opening for one narration clip with one portrait. A new voice, text, portrait or length is a new key. */
export function lipObject(recordingId: number, narrationKey: string, portraitRef: string) {
  const bucket = process.env.S3_BUCKET;
  if (!bucket) throw new Error('Storage is not configured');
  const hash = createHash('sha256').update(JSON.stringify(['wavespeed-infinitetalk', service()?.model.path ?? '', service()?.model.resolution ?? '', narrationKey, portraitRef, `opening:${LIP_SYNC_SECONDS}`])).digest('hex');
  return { Bucket: bucket, Key: `SmartPlay/${recordingId}/lips/${hash}.mp4` };
}

const storage = storeClient();
const known = new Set<string>();
async function exists(item: { Bucket: string; Key: string }) {
  if (known.has(item.Key)) return true;
  const found = await storage.send(new HeadObjectCommand(item), { abortSignal: AbortSignal.timeout(5000) }).then(() => true, error => {
    if (error?.$metadata?.httpStatusCode === 404 || error?.name === 'NotFound') return false;
    throw error; // Never submit a paid job when the cache is unreachable.
  });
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
  const recording = await avatarSource(recordingId);
  if (!recording) return null;
  const speak = await loadReplaySpokenNames(recording.meetingId, presentation.language);
  const voice = isWritingVoice(row.voice) ? row.voice : DEFAULT_WRITING_VOICE;
  const portraitRef = content.portraitRef;
  const videoRef = await portraitVideoRef(portraitRef);
  const sections = avatarOpening(presentation.slides).map(index => {
    const slide = presentation.slides[index];
    const text = speak(slide);
    if (!text.trim()) return null;
    const audio = narrationObject(recordingId, text, presentation.language, voice);
    return { index, lip: lipObject(recordingId, audio.Key, videoRef), audioUrl: async () => {
      for (let attempt = 0; attempt < 5; attempt++) {
        const clip = await smartPlayNarration(recordingId, text, presentation.language, true, { voice });
        if (typeof clip !== 'string') return clip.url;
        if (clip !== 'busy') break;
        await new Promise(resolve => setTimeout(resolve, 1500));
      }
      throw Error('Narration unavailable');
    } };
  }).filter(section => section !== null);
  return {
    enabled: lipSyncEnabled(row.content), face: readPortraitFace(row.content), blocked: lipSyncBlocked(row.content), sections, language: presentation.language, portraitRef,
    portraitOwners: [Number.isSafeInteger(content.portraitOwner) ? content.portraitOwner as number : null, (await prisma.meeting.findUnique({
      where: { id: recording.meetingId }, select: { createdByMemberId: true } }))?.createdByMemberId],
  };
}

type Section = { index: number; lip: ReturnType<typeof lipObject>; audioUrl: () => Promise<string> };
export type TalkingWrite = {
  enabled: boolean;
  blocked?: boolean;
  face?: LipSyncStatus['face'] | null;
  sections: Section[];
  imageUrl: () => Promise<string | null>;
};
type Run = { stop: AbortController; job: Promise<void>; version: string };
// Route handlers are bundled separately by Next. Share the queue inside this Node process.
function newQueue() {
  return {
    runs: new Map<string, Run>(),
    failures: new Map<string, Set<string>>(),
    pending: new Map<string, Promise<void>>(),
    waiting: [] as (() => void)[],
    active: 0,
  };
}
const host = globalThis as typeof globalThis & { skyMeetLipQueue?: ReturnType<typeof newQueue> };
const queue = host.skyMeetLipQueue ??= newQueue();
const { runs, failures, pending, waiting } = queue;
const limit = Math.max(1, Math.min(4, Math.floor(Number(process.env.LIPSYNC_CONCURRENCY) || 2)));


async function slot(work: () => Promise<void>) {
  if (queue.active >= limit) await new Promise<void>(resolve => waiting.push(resolve));
  else queue.active++;
  try {
    await work();
  } finally {
    const next = waiting.shift();
    if (next) next(); else queue.active--;
  }
}

/** The narration's opening seconds, saved beside the talking video, so WaveSpeed only hears (and bills) those. */
async function openingAudioUrl(section: Section, signal: AbortSignal) {
  const response = await fetch(await section.audioUrl(), { signal: AbortSignal.any([signal, AbortSignal.timeout(60_000)]) });
  if (!response.ok) throw Error('Narration unavailable');
  const opening = trimWav(new Uint8Array(await response.arrayBuffer()), LIP_SYNC_SECONDS);
  if (!opening) throw Error('Narration is not a WAV that can be cut');
  const item = { ...section.lip, Key: section.lip.Key.replace(/\.mp4$/, '-audio.wav') };
  await storage.send(new PutObjectCommand({ ...item, Body: opening, ContentType: 'audio/wav' }), { abortSignal: signal });
  return getSignedUrl(storage, new GetObjectCommand(item), { expiresIn: 3 * 3600 });
}

/*
 * The queue lives in memory, so a restart (every release restarts the server) drops what is running.
 * Each billed job leaves a note beside its video: `{ id, at }` in `<video>.job.json`. Whoever runs the
 * section next picks that job up instead of paying for a new one; with no video and a note, the write
 * was asked for and interrupted, so opening it resumes the job (see resumeLipSync).
 */
const JOB_NOTE_MS = 6 * 3600_000;
function jobNote(lip: Section['lip']) {
  return { Bucket: lip.Bucket, Key: lip.Key.replace(/\.mp4$/, '.job.json') };
}
async function readJobNote(lip: Section['lip']): Promise<string | null> {
  try {
    const response = await storage.send(new GetObjectCommand(jobNote(lip)), { abortSignal: AbortSignal.timeout(5000) });
    const note = JSON.parse(await response.Body?.transformToString() ?? '') as { id?: unknown; at?: unknown };
    return typeof note.id === 'string' && note.id && typeof note.at === 'number' && Date.now() - note.at < JOB_NOTE_MS ? note.id : null;
  } catch {
    return null;
  }
}

// A repeated sentence can occur twice in a write. Share its paid job as well as its MP4.
function renderSection(section: Section, image: TalkingWrite['imageUrl'], signal: AbortSignal, resumeOnly = false) {
  const key = section.lip.Key;
  const existing = pending.get(key);
  if (existing) return existing;
  const job = slot(async () => {
    if (signal.aborted || await exists(section.lip) || signal.aborted) return;
    const noted = await readJobNote(section.lip);
    let video: Buffer | null = null;
    if (noted) {
      try {
        video = await makeTalkingVideo({ jobId: noted }, signal);
      } catch (error) {
        // An interrupted job that can't be picked up waits for a manager's Try again, which pays for a new one.
        if (resumeOnly || signal.aborted) throw error;
      }
    } else if (resumeOnly) {
      return;
    }
    if (!video) {
      const imageUrl = await image();
      if (!imageUrl) throw Error('Portrait unavailable');
      if (signal.aborted) return;
      const audioUrl = await openingAudioUrl(section, signal);
      if (signal.aborted) return;
      video = await makeTalkingVideo({ imageUrl, audioUrl }, signal, id => storage.send(new PutObjectCommand({
        ...jobNote(section.lip), Body: JSON.stringify({ id, at: Date.now() }), ContentType: 'application/json',
      })).then(() => undefined));
    }
    await storage.send(new PutObjectCommand({ ...section.lip, Body: video, ContentType: 'video/mp4' }));
    known.add(key);
  }).finally(() => pending.delete(key));
  pending.set(key, job);
  return job;
}

export function renderTalkingWrite(id: string, write: TalkingWrite, retry = false, resumeOnly = false): Promise<void> {
  const version = write.sections.map(s => s.lip.Key).join('|');
  const prior = runs.get(id);
  // Resuming never stops or replaces what is running, and never retries what failed in this process.
  if (resumeOnly && (prior || failures.get(id)?.size)) return prior?.job ?? Promise.resolve();
  if (write.enabled && !write.blocked && prior?.version === version && !prior.stop.signal.aborted) return prior.job;
  prior?.stop.abort();
  if (!write.enabled || write.blocked || !lipSyncConfigured()) return Promise.resolve();
  const stop = new AbortController();
  const failed = new Set<string>();
  if (!retry) {
    const previous = failures.get(id);
    for (const section of write.sections) if (previous?.has(section.lip.Key)) failed.add(section.lip.Key);
  }
  failures.set(id, failed);
  const work = async () => {
    if (prior) await prior.job;
    await Promise.all(write.sections.map(async section => {
      if (stop.signal.aborted || failed.has(section.lip.Key)) return;
      try {
        await renderSection(section, write.imageUrl, stop.signal, resumeOnly);
      } catch (error) {
        if (!stop.signal.aborted) {
          failed.add(section.lip.Key);
          console.warn('[lip sync] failed section', section.index, error instanceof Error ? error.name : 'unknown');
        }
      }
    }));
  };
  const job = work().finally(() => {
    if (runs.get(id)?.stop === stop) {
      runs.delete(id);
      if (!failed.size) failures.delete(id);
    }
  });
  runs.set(id, { version, stop, job });
  return job;
}

export async function queueLipSync(recordingId: number, writingId: string, retry = false, resumeOnly = false) {
  if (!lipSyncConfigured()) return;
  try {
    const write = await sectionsOf(recordingId, writingId);
    if (!write) return resumeOnly ? undefined : stopLipSync(recordingId, writingId);
    await renderTalkingWrite(recordingId + '/' + writingId, {
      ...write, imageUrl: () => writingPortraitUrl(write.portraitRef, write.portraitOwners),
    }, retry, resumeOnly);
  } catch (error) {
    console.warn('[lip sync] unavailable', error instanceof Error ? error.name : 'unknown');
  }
}

/**
 * Picks up jobs a restart interrupted: only sections whose paid job left a note and whose video is
 * missing. Never submits a new job, so opening a write stays free.
 */
export function resumeLipSync(recordingId: number, writingId: string) {
  return queueLipSync(recordingId, writingId, false, true);
}

export async function talkingStatus(id: string, write: Pick<TalkingWrite, 'enabled' | 'sections' | 'face' | 'blocked'>, includeUrls = false) {
  const failed = failures.get(id);
  const faces: Record<number, string> = {};
  let done = 0;
  let interrupted = false;
  const running = runs.has(id);
  await Promise.all(write.sections.map(async section => {
    if (!await exists(section.lip)) {
      // A billed job with no video and nothing running here: a restart cut it short.
      if (!running && write.enabled && !write.blocked && !failed?.has(section.lip.Key) && await readJobNote(section.lip)) interrupted = true;
      return;
    }
    done++;
    failed?.delete(section.lip.Key);
    if (includeUrls && write.enabled) faces[section.index] = await getSignedUrl(storage, new GetObjectCommand(section.lip), { expiresIn: 3600 });
  }));
  return {
    available: true, enabled: write.enabled, total: write.sections.length, done, faces, blocked: write.blocked, ...(write.face ? { face: write.face } : {}),
    failed: write.sections.filter(section => failed?.has(section.lip.Key)).map(section => section.index),
    appearances: write.sections.map(section => section.index), running,
    ...(interrupted ? { interrupted } : {}),
  };
}

export async function lipSyncStatus(recordingId: number, writingId: string, includeUrls = false): Promise<LipSyncStatus> {
  const off = { available: lipSyncConfigured(), enabled: true, total: 0, done: 0, failed: [], running: false };
  if (!off.available) return off;
  const write = await sectionsOf(recordingId, writingId);
  return write ? talkingStatus(recordingId + '/' + writingId, write, includeUrls) : off;
}

/** Turning the write's switch off stops what is running. */
export function stopLipSync(recordingId: number, writingId: string) {
  runs.get(`${recordingId}/${writingId}`)?.stop.abort();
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
