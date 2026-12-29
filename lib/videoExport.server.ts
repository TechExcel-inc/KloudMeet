import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Readable, Writable } from 'node:stream';
import { DeleteObjectCommand } from '@aws-sdk/client-s3';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/db';
import { putMultipart, storeClient } from '@/lib/objectStore';
import { chromiumPath } from '@/lib/renderReplayWritingPdf.server';
import type { RenderSoundEvent } from '@/lib/renderBridge';
import {
  captionsSrt, frameTimeline, narrationAt, readStoredVideo, renderQuery, videoViewport,
  type CaptionChange, type ClockSample, type StoredVideo, type VideoFailure, type VideoJobState, type VideoOptions,
} from '@/lib/videoExport';

/**
 * videoExport.server — makes the MP4 of an AI Play
 *
 * Opens the write's AI Play page in a headless browser signed in as the person who asked, records the
 * stage while it plays, then encodes the pictures with the narration with ffmpeg and saves the file next
 * to the narration in object storage. One export runs at a time on this server; others wait their turn.
 */

const FPS = 25;
/** Longest wait for the narration clock to move before the export gives up. */
const STALL_MS = 90_000;
const END_SECONDS = 3;

type Job = {
  key: string;
  recordingId: number;
  recordingKey: string;
  writingId: string;
  memberId: number;
  revision: string;
  title: string;
  state: VideoJobState;
  stop: AbortController;
};

const jobs = new Map<string, Job>();
const failures = new Map<string, VideoFailure>();
let queue: Promise<void> = Promise.resolve();

const jobKey = (recordingId: number, writingId: string) => `${recordingId}:${writingId}`;

export function videoJob(recordingId: number, writingId: string): VideoJobState | null {
  return jobs.get(jobKey(recordingId, writingId))?.state ?? null;
}

export function videoFailure(recordingId: number, writingId: string): VideoFailure | null {
  return failures.get(jobKey(recordingId, writingId)) ?? null;
}

export function clearVideoFailure(recordingId: number, writingId: string) {
  failures.delete(jobKey(recordingId, writingId));
}

/** Stops a running or waiting export. Returns whether there was one. */
export function cancelVideo(recordingId: number, writingId: string): boolean {
  const job = jobs.get(jobKey(recordingId, writingId));
  if (!job) return false;
  job.stop.abort();
  jobs.delete(job.key);
  return true;
}

/** Puts an export in the queue. Returns false when one is already running for this write. */
export function startVideo(input: {
  recordingId: number; recordingKey: string; writingId: string; memberId: number; revision: string; title: string;
  sections: number; options: VideoOptions;
}): boolean {
  const key = jobKey(input.recordingId, input.writingId);
  if (jobs.has(key)) return false;
  failures.delete(key);
  const job: Job = {
    key, recordingId: input.recordingId, recordingKey: input.recordingKey, writingId: input.writingId,
    memberId: input.memberId, revision: input.revision, title: input.title, stop: new AbortController(),
    state: { stage: 'queued', progress: 0, section: 0, sections: input.sections, options: input.options },
  };
  jobs.set(key, job);
  queue = queue.then(async () => {
    if (job.stop.signal.aborted) return;
    try {
      await runVideo(job);
    } catch (error) {
      if (!job.stop.signal.aborted) {
        console.error('[video export]', job.key, error);
        failures.set(key, error instanceof VideoError ? error.failure : { reason: 'unknown' });
      }
    } finally {
      if (jobs.get(key) === job) jobs.delete(key);
    }
  });
  return true;
}

class VideoError extends Error {
  constructor(readonly failure: VideoFailure) { super(failure.reason); }
}

/** A minimal Chrome DevTools Protocol client over --remote-debugging-pipe. */
class Devtools {
  private next = 1;
  private pending = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>();
  private listeners = new Map<string, (params: Record<string, unknown>) => void>();
  private buffer = '';

  constructor(private input: Writable, output: Readable) {
    output.setEncoding('utf8');
    output.on('data', (chunk: string) => {
      this.buffer += chunk;
      let end: number;
      while ((end = this.buffer.indexOf('\0')) >= 0) {
        const raw = this.buffer.slice(0, end);
        this.buffer = this.buffer.slice(end + 1);
        const message = JSON.parse(raw) as { id?: number; method?: string; params?: Record<string, unknown>; result?: unknown; error?: { message: string } };
        if (message.id) {
          const waiting = this.pending.get(message.id);
          this.pending.delete(message.id);
          if (message.error) waiting?.reject(new Error(message.error.message));
          else waiting?.resolve(message.result);
        } else if (message.method) this.listeners.get(message.method)?.(message.params ?? {});
      }
    });
    output.on('close', () => {
      for (const waiting of this.pending.values()) waiting.reject(new Error('Browser closed'));
      this.pending.clear();
    });
  }

  send<T = Record<string, unknown>>(method: string, params: object = {}, sessionId?: string): Promise<T> {
    const id = this.next++;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as (value: unknown) => void, reject });
      this.input.write(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }) + '\0');
    });
  }

  on(method: string, listener: (params: Record<string, unknown>) => void) {
    this.listeners.set(method, listener);
  }
}

function renderOrigin(): string {
  if (process.env.VIDEO_RENDER_ORIGIN) return process.env.VIDEO_RENDER_ORIGIN.replace(/\/$/, '');
  return `http://127.0.0.1:${process.env.PORT || 3000}`;
}

function ffmpegPath() {
  return process.env.FFMPEG_PATH || 'ffmpeg';
}

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

function run(command: string, args: string[], stop: AbortSignal, feed?: (stdin: Writable) => Promise<void>) {
  return new Promise<void>((resolve, reject) => {
    const child = spawn(command, args, { stdio: [feed ? 'pipe' : 'ignore', 'ignore', 'pipe'] });
    let log = '';
    child.stderr!.on('data', (chunk: Buffer) => { log = (log + chunk.toString()).slice(-4000); });
    const kill = () => child.kill('SIGKILL');
    stop.addEventListener('abort', kill, { once: true });
    child.on('error', reject);
    child.on('close', code => {
      stop.removeEventListener('abort', kill);
      if (code === 0) resolve();
      else reject(new Error(`${command} exited ${code}: ${log}`));
    });
    if (feed) feed(child.stdin!).then(() => child.stdin!.end(), error => { child.kill('SIGKILL'); reject(error); });
  });
}

/** Writes to a stream, waiting when its buffer is full. */
function write(stream: Writable, data: Buffer) {
  return new Promise<void>((resolve, reject) => {
    if (stream.write(data)) return resolve();
    const done = (error?: Error) => {
      stream.off('drain', done);
      stream.off('error', done);
      if (error) reject(error); else resolve();
    };
    stream.on('drain', done);
    stream.on('error', done);
  });
}

/** One mono 16-bit WAV's samples. Only reads the WAVs the render page makes. */
function wavSamples(bytes: Buffer): Int16Array {
  const data = bytes.subarray(44);
  return new Int16Array(data.buffer, data.byteOffset, Math.floor(data.length / 2));
}

/** The sound effects on one track, as long as the video. */
function soundTrack(events: RenderSoundEvent[], clips: Record<string, string>, seconds: number): Buffer {
  const rate = 44100;
  const decoded = Object.fromEntries(Object.entries(clips).map(([kind, base64]) => [kind, wavSamples(Buffer.from(base64, 'base64'))]));
  const out = new Float32Array(Math.ceil(seconds * rate));
  for (const event of events) {
    const clip = decoded[event.kind];
    if (!clip) continue;
    const start = Math.round(event.at * rate);
    for (let i = 0; i < clip.length && start + i < out.length; i++) if (start + i >= 0) out[start + i] += clip[i] / 0x8000;
  }
  const bytes = Buffer.alloc(44 + out.length * 2);
  bytes.write('RIFF', 0); bytes.writeUInt32LE(36 + out.length * 2, 4); bytes.write('WAVE', 8); bytes.write('fmt ', 12);
  bytes.writeUInt32LE(16, 16); bytes.writeUInt16LE(1, 20); bytes.writeUInt16LE(1, 22); bytes.writeUInt32LE(rate, 24);
  bytes.writeUInt32LE(rate * 2, 28); bytes.writeUInt16LE(2, 32); bytes.writeUInt16LE(16, 34); bytes.write('data', 36);
  bytes.writeUInt32LE(out.length * 2, 40);
  for (let i = 0; i < out.length; i++) bytes.writeInt16LE(Math.round(Math.max(-1, Math.min(1, out[i])) * 0x7fff), 44 + i * 2);
  return bytes;
}

type Recorded = {
  frames: { file: string; w: number }[];
  samples: ClockSample[];
  captions: CaptionChange[];
  sounds: RenderSoundEvent[];
  narration: { starts: number[]; clips: { url: string; seconds: number }[] };
  soundClips: Record<string, string> | null;
  endCard: string | null;
  origin: string;
};

/** Plays AI Play at `url` in a headless browser and records it. Null when stopped. */
export async function recordAiPlay({ url, options, directory, user, stop, set }: {
  url: string; options: VideoOptions; directory: string; stop: AbortSignal;
  user?: { id: string; username: string; displayName: string; token: string };
  set: (state: Partial<VideoJobState>) => void;
}): Promise<Recorded | null> {
  let browser: ChildProcess | null = null;
  try {
    const view = videoViewport(options.aspect, options.quality);
    browser = spawn(await chromiumPath(), [
      '--headless=new', '--remote-debugging-pipe', '--no-first-run', '--no-default-browser-check',
      '--autoplay-policy=no-user-gesture-required', '--mute-audio', '--hide-scrollbars', '--disable-gpu',
      '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows',
      `--window-size=${view.width},${view.height}`, `--user-data-dir=${join(directory, 'profile')}`, 'about:blank',
    ], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
    const closeBrowser = () => browser?.kill('SIGKILL');
    stop.addEventListener('abort', closeBrowser, { once: true });
    const devtools = new Devtools(browser.stdio[3] as Writable, browser.stdio[4] as Readable);
    const { targetId } = await devtools.send<{ targetId: string }>('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await devtools.send<{ sessionId: string }>('Target.attachToTarget', { targetId, flatten: true });
    const page = <T = Record<string, unknown>>(method: string, params: object = {}) => devtools.send<T>(method, params, sessionId);
    const evaluate = async <T>(expression: string): Promise<T> => {
      const result = await page<{ result: { value?: T }; exceptionDetails?: { text: string } }>('Runtime.evaluate',
        { expression, awaitPromise: true, returnByValue: true });
      if (result.exceptionDetails) throw new Error(result.exceptionDetails.text);
      return result.result.value as T;
    };
    await page('Page.enable');
    await page('Runtime.enable');
    await page('Emulation.setDeviceMetricsOverride', { width: view.width, height: view.height, deviceScaleFactor: view.scale, mobile: false });
    const motion = { motion: 'standard', sound: options.sound, look: options.look, shuffle: 0, ownLook: true };
    await page('Page.addScriptToEvaluateOnNewDocument', { source:
      `try{${user ? `localStorage.setItem('kloudUser',${JSON.stringify(JSON.stringify(user))});` : ''}` +
      `localStorage.setItem('km.aiPlay.motion',${JSON.stringify(JSON.stringify(motion))});}catch(e){}` });
    await page('Page.navigate', { url });

    type State = { loaded: boolean; index: number; sections: number; at: number; total: number; ended: boolean; error: string | null };
    const state = () => evaluate<State | null>('window.__kmRender ? window.__kmRender.state() : null');
    const opened = Date.now();
    for (;;) {
      if (stop.aborted) return null;
      const now = await state().catch(() => null);
      if (now?.error) throw new VideoError({ reason: 'narration', section: now.index });
      if (now?.loaded) break;
      if (Date.now() - opened > STALL_MS) throw new VideoError({ reason: now ? 'narration' : 'page', section: now?.index });
      await sleep(500);
    }
    // Let the first picture settle before recording.
    await sleep(1500);

    const frames: { file: string; w: number }[] = [];
    let saving = Promise.resolve();
    devtools.on('Page.screencastFrame', params => {
      const meta = params.metadata as { timestamp?: number } | undefined;
      const wall = meta?.timestamp ? meta.timestamp * 1000 : Date.now();
      const file = join(directory, `f${String(frames.length).padStart(6, '0')}.jpg`);
      frames.push({ file, w: wall });
      void page('Page.screencastFrameAck', { sessionId: params.sessionId }).catch(() => undefined);
      const data = Buffer.from(params.data as string, 'base64');
      saving = saving.then(() => writeFile(file, data));
    });
    await page('Page.startScreencast', { format: 'jpeg', quality: 90, maxWidth: view.pixels.width, maxHeight: view.pixels.height, everyNthFrame: 1 });
    await sleep(400);
    set({ stage: 'recording', progress: 0.05 });
    await evaluate('window.__kmRender.play()');

    const samples: ClockSample[] = [];
    const captions: CaptionChange[] = [];
    const sounds: RenderSoundEvent[] = [];
    const takeAll = async () => {
      const taken = await evaluate<{ samples: ClockSample[]; captions: CaptionChange[]; sounds: RenderSoundEvent[] }>('window.__kmRender.take()');
      samples.push(...taken.samples);
      captions.push(...taken.captions);
      sounds.push(...taken.sounds);
    };
    let lastAt = -1;
    let movedAt = Date.now();
    for (;;) {
      if (stop.aborted) return null;
      await sleep(500);
      await takeAll();
      const now = await state();
      if (!now) throw new VideoError({ reason: 'page' });
      if (now.error) throw new VideoError({ reason: 'narration', section: now.index });
      if (now.at > lastAt + 0.01) { lastAt = now.at; movedAt = Date.now(); }
      else if (Date.now() - movedAt > STALL_MS) throw new VideoError({ reason: 'narration', section: now.index });
      set({ section: now.index, sections: now.sections, progress: 0.05 + 0.75 * (now.total ? Math.min(1, now.at / now.total) : 0) });
      if (now.ended) break;
    }
    await sleep(600);
    await page('Page.stopScreencast');
    await takeAll();
    await saving;

    const narration = await evaluate<{ starts: number[]; clips: { url: string; seconds: number }[] }>('window.__kmRender.narration()');
    const soundClips = options.sound && sounds.length
      ? await evaluate<Record<string, string>>('window.__kmRender.soundClips()') : null;
    let endCard: string | null = null;
    if (options.end) {
      await evaluate(`(() => {
        const card = document.createElement('div');
        card.style.cssText = 'position:fixed;inset:0;z-index:2147483647;display:grid;place-items:center;align-content:center;gap:18px;background:#0b0d1e;color:#fff;font:600 28px system-ui,sans-serif';
        card.innerHTML = '<img src="/images/kloud-header-logo-white.svg" alt="Kloud" style="height:64px">';
        document.body.append(card);
        return new Promise(r => setTimeout(r, 600));
      })()`);
      const shot = await page<{ data: string }>('Page.captureScreenshot', { format: 'jpeg', quality: 92 });
      endCard = join(directory, 'end.jpg');
      await writeFile(endCard, Buffer.from(shot.data, 'base64'));
    }
    closeBrowser();
    browser = null;

    return { frames, samples, captions, sounds, narration, soundClips, endCard, origin: new URL(url).origin };
  } finally {
    browser?.kill('SIGKILL');
  }
}

/** Encodes a recording as an MP4 in `directory`, with the narration and the chosen extras. */
export async function encodeVideo(recorded: Recorded, { options, directory, stop, set }: {
  options: VideoOptions; directory: string; stop: AbortSignal; set: (state: Partial<VideoJobState>) => void;
}) {
  const { frames, samples, captions, sounds, narration, soundClips, endCard } = recorded;
  const view = videoViewport(options.aspect, options.quality);
    const seconds = narration.starts[narration.starts.length - 1] ?? 0;
    if (!frames.length || !(seconds > 0)) throw new VideoError({ reason: 'page' });
    samples.sort((a, b) => a.w - b.w);
    const times = frames.map(frame => narrationAt(samples, frame.w));
    const picks = frameTimeline(times, FPS, seconds);

    set({ stage: 'encoding', progress: 0.82 });
    const inputs: string[] = ['-f', 'image2pipe', '-framerate', String(FPS), '-c:v', 'mjpeg', '-i', 'pipe:0'];
    const filters: string[] = [];
    const { width, height } = view.pixels;
    filters.push(`[0:v]scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2,setsar=1,format=yuv420p[main]`);
    let input = 1;
    let videoOut = '[main]';
    if (endCard) {
      inputs.push('-loop', '1', '-framerate', String(FPS), '-t', String(END_SECONDS), '-i', endCard);
      filters.push(`[${input}:v]scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2,setsar=1,format=yuv420p,fade=in:0:${Math.round(FPS / 2)}[end]`);
      filters.push(`[main][end]concat=n=2:v=1:a=0[video]`);
      videoOut = '[video]';
      input++;
    }
    const parts: string[] = [];
    for (let i = 0; i < narration.clips.length; i++) {
      const file = join(directory, `n${i}`);
      const response = await fetch(new URL(narration.clips[i].url, recorded.origin), { signal: AbortSignal.any([stop, AbortSignal.timeout(60_000)]) });
      if (!response.ok) throw new VideoError({ reason: 'narration', section: i });
      await writeFile(file, Buffer.from(await response.arrayBuffer()));
      inputs.push('-i', file);
      const span = Math.max(0.05, narration.starts[i + 1] - narration.starts[i]);
      filters.push(`[${input}:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=mono,apad=whole_dur=${span.toFixed(3)},atrim=end=${span.toFixed(3)}[n${i}]`);
      parts.push(`[n${i}]`);
      input++;
    }
    filters.push(`${parts.join('')}concat=n=${parts.length}:v=0:a=1[voice]`);
    let audioOut = '[voice]';
    if (soundClips) {
      const file = join(directory, 'sounds.wav');
      await writeFile(file, soundTrack(sounds, soundClips, seconds));
      inputs.push('-i', file);
      filters.push(`[${input}:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=mono[fx]`);
      filters.push(`[voice][fx]amix=inputs=2:duration=first:normalize=0[mixed]`);
      audioOut = '[mixed]';
      input++;
    }
    if (endCard) {
      filters.push(`${audioOut}apad=pad_dur=${END_SECONDS}[audio]`);
      audioOut = '[audio]';
    }
    const output = join(directory, 'out.mp4');
    const length = seconds + (endCard ? END_SECONDS : 0);
    let written = 0;
    await run(ffmpegPath(), ['-y', '-hide_banner', '-loglevel', 'error', ...inputs,
      '-filter_complex', filters.join(';'), '-map', videoOut, '-map', audioOut,
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '21', '-pix_fmt', 'yuv420p', '-r', String(FPS),
      '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart', '-t', length.toFixed(3), output], stop, async stdin => {
      let cached = -1;
      let bytes = Buffer.alloc(0);
      for (const pick of picks) {
            if (pick !== cached) {
          bytes = await readFile(frames[pick].file);
          cached = pick;
        }
        await write(stdin, bytes);
        if (++written % FPS === 0) set({ progress: 0.82 + 0.13 * written / picks.length });
      }
    }).catch(error => {
        throw error instanceof VideoError ? error : Object.assign(new VideoError({ reason: 'encoder' }), { cause: error });
    });

  return { output, seconds: length, captions };
}

async function runVideo(job: Job) {
  const { options } = job.state;
  const stop = job.stop.signal;
  const set = (state: Partial<VideoJobState>) => { job.state = { ...job.state, ...state }; };
  const directory = await mkdtemp(join(tmpdir(), 'ai-play-video-'));
  const token = randomBytes(32).toString('hex');
  try {
    set({ stage: 'opening', progress: 0.02 });
    const member = await prisma.teamMember.findUnique({ where: { id: job.memberId }, select: { id: true, username: true, fullName: true } });
    if (!member) throw new VideoError({ reason: 'page' });
    // A short-lived sign-in for the render browser only, removed when the export ends.
    await prisma.session.create({ data: {
      teamMemberId: member.id, token, expiresAt: new Date(Date.now() + 2 * 60 * 60 * 1000), userAgent: 'KloudMeet video export',
    } });
    const user = { id: String(member.id), username: member.username, displayName: member.fullName || member.username, token };
    const query = renderQuery(options);
    query.set('write', job.writingId);
    query.set('view', 'playback');
    const url = `${renderOrigin()}/recordings/${encodeURIComponent(job.recordingKey)}?${query}`;
    const recorded = await recordAiPlay({ url, options, directory, user, stop, set });
    if (!recorded) return;
    const { output, seconds, captions } = await encodeVideo(recorded, { options, directory, stop, set });
    if (stop.aborted) return;

    set({ stage: 'saving', progress: 0.96 });
    const stamp = Date.now();
    const storageKey = `SmartPlay/${job.recordingId}/video/${job.writingId}-${stamp}.mp4`;
    const body = await readFile(output);
    // A still from the video for the finished card: a third of the way in, past the cover.
    const posterFile = join(directory, 'poster.jpg');
    const poster = await run(ffmpegPath(), ['-y', '-hide_banner', '-loglevel', 'error', '-ss', Math.min(seconds * 0.3, 20).toFixed(2),
      '-i', output, '-frames:v', '1', '-vf', 'scale=640:-2', '-q:v', '4', posterFile], stop)
      .then(() => readFile(posterFile), error => { console.error('[video export] poster', error); return null; });
    let srtKey: string | undefined;
    let posterKey: string | undefined;
    try {
      await putMultipart(storageKey, body, 'video/mp4');
      if (poster) {
        posterKey = `SmartPlay/${job.recordingId}/video/${job.writingId}-${stamp}.jpg`;
        await putMultipart(posterKey, poster, 'image/jpeg');
      }
      if (options.captions === 'srt') {
        srtKey = `SmartPlay/${job.recordingId}/video/${job.writingId}-${stamp}.srt`;
        await putMultipart(srtKey, Buffer.from(captionsSrt(captions, seconds), 'utf8'), 'application/x-subrip');
      }
    } catch (error) {
      throw Object.assign(new VideoError({ reason: 'storage' }), { cause: error });
    }
    const video: StoredVideo = {
      storageKey, srtKey, posterKey, bytes: body.length, seconds, options, revision: job.revision, createdAt: new Date().toISOString(),
    };
    if (stop.aborted) {
      await removeObjects([storageKey, srtKey, posterKey]);
      return;
    }
    const replaced = await saveVideo(job.recordingId, job.writingId, video);
    await removeObjects([replaced?.storageKey, replaced?.srtKey, replaced?.posterKey]);
  } finally {
    await prisma.session.deleteMany({ where: { token } }).catch(() => undefined);
    await rm(directory, { recursive: true, force: true }).catch(() => undefined);
  }
}

async function removeObjects(keys: (string | undefined)[]) {
  const client = storeClient();
  for (const key of keys) {
    if (!key) continue;
    await client.send(new DeleteObjectCommand({ Bucket: process.env.S3_BUCKET, Key: key }))
      .catch(error => console.error('[video export] delete', key, error));
  }
}

/** Stores the finished video with the write (or removes it with null). Returns the one it replaced. */
export async function saveVideo(recordingId: number, writingId: string, video: StoredVideo | null): Promise<StoredVideo | null> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const row = await prisma.recordingWriting.findUnique({ where: { recordingId_id: { recordingId, id: writingId } } });
    if (!row || !row.content || typeof row.content !== 'object' || Array.isArray(row.content)) {
      throw new VideoError({ reason: 'storage' });
    }
    const { video: _old, ...rest } = row.content as Record<string, unknown>;
    const content = video ? { ...rest, video } : rest;
    const updated = await prisma.recordingWriting.updateMany({
      where: { recordingId, id: writingId, content: { equals: row.content as Prisma.InputJsonObject } },
      data: { content: content as Prisma.InputJsonObject },
    });
    if (updated.count) return readStoredVideo(row.content);
    await sleep(200 + attempt * 300);
  }
  throw new VideoError({ reason: 'storage' });
}

/** Removes a stored video and its files. */
export async function deleteVideo(recordingId: number, writingId: string) {
  const removed = await saveVideo(recordingId, writingId, null);
  await removeObjects([removed?.storageKey, removed?.srtKey, removed?.posterKey]);
}
