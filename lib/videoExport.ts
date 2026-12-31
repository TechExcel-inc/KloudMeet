import { AVATAR_PLACES, TOPIC_LOOKS, type AvatarPlace, type TopicLook } from '@/lib/playMotionSettings';

/**
 * videoExport — what the AI Play video export shares between the browser, the render page and the server
 *
 * The server opens AI Play in a headless browser and records it while it plays. Every captured
 * frame is placed by the narration clock, not the wall clock, so a slow machine or a pause to load
 * the next section's narration never puts the picture out of step with the voice.
 */

export const VIDEO_ASPECTS = ['16:9', '9:16', '1:1'] as const;
export type VideoAspect = typeof VIDEO_ASPECTS[number];
export const VIDEO_QUALITIES = [720, 1080] as const;
export type VideoQuality = typeof VIDEO_QUALITIES[number];
export type VideoCaptions = 'burn' | 'srt' | 'off';
/** 'short': the opening and the most important topics. 'full': every topic. */
export type VideoLength = 'short' | 'full';

export type VideoOptions = {
  aspect: VideoAspect;
  length: VideoLength;
  quality: VideoQuality;
  look: TopicLook;
  captions: VideoCaptions;
  /** The opening poster */
  cover: boolean;
  /** "What this part settled" at the end of a topic */
  recap: boolean;
  /** Pen marks and highlights on screenshots */
  marks: boolean;
  /** AI Play's sound effects, mixed under the narration */
  sound: boolean;
  /** A short closing card with the Kloud mark */
  end: boolean;
  /** The write's chosen portrait as narrator; writes without one show nothing either way */
  avatar: AvatarPlace;
};

export const DEFAULT_VIDEO_OPTIONS: VideoOptions = {
  aspect: '16:9', length: 'short', quality: 1080, look: 'business', captions: 'burn',
  cover: true, recap: true, marks: true, sound: false, end: false, avatar: 'corner',
};

/** Checks options sent by a browser. Anything missing keeps its default; anything invalid fails. */
export function readVideoOptions(value: unknown): VideoOptions | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const input = value as Record<string, unknown>;
  const out: VideoOptions = { ...DEFAULT_VIDEO_OPTIONS };
  if (input.aspect !== undefined) {
    if (!VIDEO_ASPECTS.includes(input.aspect as VideoAspect)) return null;
    out.aspect = input.aspect as VideoAspect;
  }
  if (input.length !== undefined) {
    if (input.length !== 'short' && input.length !== 'full') return null;
    out.length = input.length;
  }
  if (input.quality !== undefined) {
    if (!VIDEO_QUALITIES.includes(input.quality as VideoQuality)) return null;
    out.quality = input.quality as VideoQuality;
  }
  if (input.look !== undefined) {
    if (!TOPIC_LOOKS.includes(input.look as TopicLook)) return null;
    out.look = input.look as TopicLook;
  }
  if (input.captions !== undefined) {
    if (input.captions !== 'burn' && input.captions !== 'srt' && input.captions !== 'off') return null;
    out.captions = input.captions;
  }
  if (input.avatar !== undefined) {
    if (!AVATAR_PLACES.includes(input.avatar as AvatarPlace)) return null;
    out.avatar = input.avatar as AvatarPlace;
  }
  for (const key of ['cover', 'recap', 'marks', 'sound', 'end'] as const) {
    if (input[key] === undefined) continue;
    if (typeof input[key] !== 'boolean') return null;
    out[key] = input[key] as boolean;
  }
  return out;
}

/** The page size the render browser uses, and the device scale that turns it into the output pixels. */
export function videoViewport(aspect: VideoAspect, quality: VideoQuality) {
  const short = 720;
  const long = 1280;
  const [width, height] = aspect === '16:9' ? [long, short] : aspect === '9:16' ? [short, long] : [short, short];
  const scale = quality / short;
  return { width, height, scale, pixels: { width: Math.round(width * scale), height: Math.round(height * scale) } };
}

/** The render page's address parameters for these options. */
export function renderQuery(options: VideoOptions): URLSearchParams {
  const query = new URLSearchParams({ render: options.aspect, captions: options.captions });
  for (const key of ['cover', 'recap', 'marks'] as const) if (!options[key]) query.set(key, '0');
  if (options.length === 'short') query.set('length', 'short');
  if (options.avatar !== 'corner') query.set('avatar', options.avatar);
  return query;
}

export type RenderOptions = Pick<VideoOptions, 'aspect' | 'length' | 'captions' | 'cover' | 'recap' | 'marks' | 'avatar'>;

/** Reads the render page's parameters. Null when the page is not being recorded. */
export function readRenderQuery(search: string): RenderOptions | null {
  const query = new URLSearchParams(search);
  const aspect = query.get('render') as VideoAspect | null;
  if (!aspect || !VIDEO_ASPECTS.includes(aspect)) return null;
  const captions = query.get('captions');
  return {
    aspect,
    length: query.get('length') === 'short' ? 'short' : 'full',
    captions: captions === 'srt' || captions === 'off' ? captions : 'burn',
    cover: query.get('cover') !== '0',
    recap: query.get('recap') !== '0',
    marks: query.get('marks') !== '0',
    avatar: AVATAR_PLACES.find(place => place === query.get('avatar')) ?? 'corner',
  };
}

/** One reading of the narration clock: wall time in ms, narration time in seconds, and whether it was running. */
export type ClockSample = { w: number; at: number; run: boolean };

/** The narration time at a wall time, from the readings around it. */
export function narrationAt(samples: readonly ClockSample[], wall: number): number {
  if (!samples.length) return 0;
  let low = 0;
  let high = samples.length - 1;
  if (wall < samples[0].w) return samples[0].at;
  while (low < high) {
    const mid = (low + high + 1) >> 1;
    if (samples[mid].w <= wall) low = mid; else high = mid - 1;
  }
  const sample = samples[low];
  if (!sample.run) return sample.at;
  const next = samples[low + 1];
  const moved = sample.at + Math.max(0, wall - sample.w) / 1000;
  return next ? Math.min(moved, Math.max(sample.at, next.at)) : moved;
}

/**
 * For each output frame, which captured frame to show.
 *
 * `times` holds each captured frame's narration time, in capture order. Output frame k shows the
 * picture at k / fps: the latest captured frame at or before that time. While the clock stood still
 * (loading the next narration), the first picture of that moment stands for the rest.
 */
export function frameTimeline(times: readonly number[], fps: number, seconds: number): number[] {
  const starts: number[] = [];
  let highest = -Infinity;
  times.forEach((time, index) => {
    if (time > highest + 1e-6) {
      starts.push(index);
      highest = time;
    }
  });
  const total = Math.max(1, Math.round(seconds * fps));
  const out: number[] = [];
  let pick = 0;
  for (let k = 0; k < total; k++) {
    const at = k / fps + 1e-6;
    while (pick + 1 < starts.length && times[starts[pick + 1]] <= at) pick++;
    out.push(starts.length ? starts[pick] : 0);
  }
  return out;
}

/** A caption change: from `at` seconds, this text shows (empty: none). */
export type CaptionChange = { at: number; text: string };

function srtClock(seconds: number) {
  const ms = Math.max(0, Math.round(seconds * 1000));
  const pad = (value: number, size = 2) => String(value).padStart(size, '0');
  return `${pad(Math.floor(ms / 3600000))}:${pad(Math.floor(ms / 60000) % 60)}:${pad(Math.floor(ms / 1000) % 60)},${pad(ms % 1000, 3)}`;
}

/** Captions as an SRT file. A caption that grows word by word counts as one, shown at its fullest. */
export function captionsSrt(changes: readonly CaptionChange[], seconds: number): string {
  const cues: { from: number; to: number; text: string }[] = [];
  for (const change of changes) {
    const text = change.text.replace(/\s+/g, ' ').trim();
    const last = cues[cues.length - 1];
    if (last && last.to === Infinity) last.to = change.at;
    if (!text) continue;
    if (last && (text.startsWith(last.text) || last.text.startsWith(text)) && change.at - last.to < 0.05) {
      last.to = Infinity;
      if (text.length > last.text.length) last.text = text;
      continue;
    }
    cues.push({ from: change.at, to: Infinity, text });
  }
  return cues.filter(cue => Math.min(cue.to, seconds) - cue.from >= 0.2).map((cue, i) =>
    `${i + 1}\n${srtClock(cue.from)} --> ${srtClock(Math.min(cue.to, seconds))}\n${cue.text}\n`).join('\n');
}

/** Mono 16-bit PCM WAV bytes for samples between -1 and 1. */
export function wavBytes(samples: Float32Array, rate: number): Uint8Array {
  const bytes = new Uint8Array(44 + samples.length * 2);
  const view = new DataView(bytes.buffer);
  const text = (at: number, value: string) => { for (let i = 0; i < value.length; i++) bytes[at + i] = value.charCodeAt(i); };
  text(0, 'RIFF');
  view.setUint32(4, 36 + samples.length * 2, true);
  text(8, 'WAVE');
  text(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  text(36, 'data');
  view.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) {
    const value = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(44 + i * 2, value < 0 ? value * 0x8000 : value * 0x7fff, true);
  }
  return bytes;
}

/** A finished export, as stored with the write. */
export type StoredVideo = {
  storageKey: string;
  srtKey?: string;
  /** A still from the video, shown on the finished card */
  posterKey?: string;
  bytes: number;
  seconds: number;
  options: VideoOptions;
  revision: string;
  createdAt: string;
};

/** What the export panel shows while a video is being made. */
export type VideoJobState = {
  stage: 'queued' | 'opening' | 'recording' | 'encoding' | 'saving';
  /** 0 to 1 */
  progress: number;
  section: number;
  sections: number;
  options: VideoOptions;
};

export type VideoFailure = { reason: 'narration' | 'page' | 'encoder' | 'storage' | 'busy' | 'unknown'; section?: number };

/** Reads a stored video from the write's saved content. */
export function readStoredVideo(content: unknown): StoredVideo | null {
  if (!content || typeof content !== 'object' || Array.isArray(content)) return null;
  const video = (content as { video?: unknown }).video as Partial<StoredVideo> | undefined;
  if (!video || typeof video.storageKey !== 'string' || !Number.isFinite(video.bytes) || !Number.isFinite(video.seconds)) return null;
  const options = readVideoOptions(video.options) ?? DEFAULT_VIDEO_OPTIONS;
  return {
    storageKey: video.storageKey,
    srtKey: typeof video.srtKey === 'string' ? video.srtKey : undefined,
    posterKey: typeof video.posterKey === 'string' ? video.posterKey : undefined,
    bytes: video.bytes!, seconds: video.seconds!, options,
    revision: typeof video.revision === 'string' ? video.revision : '',
    createdAt: typeof video.createdAt === 'string' ? video.createdAt : '',
  };
}

/**
 * The copy of the video saved in the meeting's LiveDoc (board 27). Kept apart from `video`, so a new
 * export leaves it in place and the card can offer to save the new version.
 */
export type VideoLiveDocCopy = { attachmentId: number; name: string; videoCreatedAt: string };

export function readVideoLiveDoc(content: unknown): VideoLiveDocCopy | null {
  if (!content || typeof content !== 'object' || Array.isArray(content)) return null;
  const copy = (content as { videoLiveDoc?: unknown }).videoLiveDoc as Partial<VideoLiveDocCopy> | undefined;
  if (!copy || !Number.isSafeInteger(copy.attachmentId) || copy.attachmentId! < 1) return null;
  return {
    attachmentId: copy.attachmentId!,
    name: typeof copy.name === 'string' ? copy.name : '',
    videoCreatedAt: typeof copy.videoCreatedAt === 'string' ? copy.videoCreatedAt : '',
  };
}

export type LiveDocSaveFailure = 'signIn' | 'tooLarge' | 'network' | 'unsupported' | 'timeout' | 'unknown';

/** Which failure to name, from what the LiveDoc save threw. */
export function liveDocSaveFailure(error: unknown): LiveDocSaveFailure {
  const text = error instanceof Error ? error.message : String(error ?? '');
  if (/sign-in|Could not open LiveDoc/i.test(text)) return 'signIn';
  if (/tooLarge/.test(text)) return 'tooLarge';
  if (/timed out/i.test(text)) return 'timeout';
  if (/unsupported|PDF or Markdown|file type/i.test(text)) return 'unsupported';
  if (/network|Failed to fetch/i.test(text)) return 'network';
  return 'unknown';
}

/** A safe file name for the download, from the write's title. */
export function videoFileName(title: string, extension: 'mp4' | 'srt') {
  return (title.replace(/[\x00-\x1f\\/:*?"<>|]/g, '').slice(0, 160).trim() || 'AI Play') + '.' + extension;
}

/** What a topic needs for the short video's choice: what it settled matters most. */
export type HighlightTopic = { importance?: number; decisions?: readonly string[]; todos?: readonly string[]; visualFigure?: unknown };

/** How much a topic belongs in the short video: decisions, then follow-ups, a key number, its importance. */
export function highlightWeight(topic: HighlightTopic) {
  return (topic.decisions?.length ?? 0) * 3 + (topic.todos?.length ?? 0) * 2 + (topic.visualFigure ? 1 : 0)
    + (Number.isFinite(topic.importance) ? topic.importance! : 3) / 5;
}

/**
 * The topics the short video plays, in order: the opening topic (it carries the cover), then the
 * weightiest half of the rest, at least one. Ties go to the earlier topic.
 */
export function highlightSections(topics: readonly HighlightTopic[]): number[] {
  if (topics.length <= 2) return topics.map((_, i) => i);
  const rest = topics.slice(1).map((topic, i) => ({ value: highlightWeight(topic), index: i + 1 }));
  const keep = Math.max(1, Math.ceil(rest.length / 2));
  const kept = rest.sort((a, b) => b.value - a.value || a.index - b.index).slice(0, keep).map(item => item.index);
  return [0, ...kept.sort((a, b) => a - b)];
}

/** The narration clock of only the kept sections: where each kept section starts, plus the end. */
export function keptStarts(starts: readonly number[], kept: readonly number[]): number[] {
  const out = [0];
  for (const index of kept) out.push(out[out.length - 1] + Math.max(0, (starts[index + 1] ?? starts[index] ?? 0) - (starts[index] ?? 0)));
  return out;
}
