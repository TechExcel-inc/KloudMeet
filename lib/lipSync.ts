import { isFaceVerdict, type FaceVerdict } from './portraitFace';

/**
 * Lip sync for AI Play's narrator portrait (board 28): WaveSpeed InfiniteTalk turns the portrait
 * and each section's narration into a short talking video, played in place of the still photo.
 */

/** How far a write's lip sync has got, for the writing panel. */
export type LipSyncStatus = {
  /** The server is set up for lip sync. Without it nothing about lip sync shows. */
  available: boolean;
  /** The write's switch (on unless turned off) */
  enabled: boolean;
  /** Narrated sections selected for an avatar appearance. */
  appearances?: number[];
  total: number;
  done: number;
  /** Sections that could not be made, 0-based */
  failed: number[];
  running: boolean;
  /** A paid job was cut short by a server restart; opening the write picks it up. */
  interrupted?: boolean;
  phase?: 'preparing' | 'submitting' | 'generating' | 'recovering' | 'saving' | 'uncertain';
  startedAt?: number;
  /** The face check of the write's portrait (board 28C), when the browser has sent one. */
  face?: { verdict: FaceVerdict; forced: boolean };
  /** The portrait failed the face check and nobody chose to make it anyway: nothing is made. */
  blocked?: boolean;
  faces?: Record<number, string>;
};

/** The status endpoint reports stages, not frame counts. Keep estimates inside each
 * stage's range and reserve completion for a video confirmed in storage. */
export function estimatedLipSyncPercent(phase: LipSyncStatus['phase'] | 'checking' | 'waiting', seconds: number) {
  const [start, end, scale] = phase === 'checking' ? [1, 5, 3]
    : phase === 'waiting' ? [5, 5, 1]
    : phase === 'preparing' ? [6, 14, 8]
    : phase === 'submitting' ? [15, 19, 12]
    : phase === 'saving' ? [96, 99, 8]
    : [20, 95, 90];
  return Math.round(start + (end - start) * (1 - Math.exp(-Math.max(0, seconds) / scale)));
}

/** Keep watching during queue startup or across workers that cannot see each other's jobs.
 * Back off on idle queues and temporary network errors. Never start jobs from a read. */
export function avatarPollDelay(status: LipSyncStatus | null, idleChecks: number) {
  if (status) {
    if (!status.available || !status.enabled || status.blocked || status.done >= status.total) return 0;
    if (status.running) return 4000;
    if (status.done + status.failed.length >= status.total) return 0;
  }
  return idleChecks < 3 ? 3000 : idleChecks < 8 ? 10000 : 30000;
}

/** The face check stored on a write for its current portrait, or null. */
export function readPortraitFace(content: unknown): { verdict: FaceVerdict; forced: boolean } | null {
  if (!content || typeof content !== 'object' || Array.isArray(content)) return null;
  const { portraitRef, portraitFace } = content as { portraitRef?: unknown; portraitFace?: unknown };
  if (!portraitFace || typeof portraitFace !== 'object' || Array.isArray(portraitFace)) return null;
  const face = portraitFace as { ref?: unknown; verdict?: unknown; forced?: unknown };
  if (typeof portraitRef !== 'string' || face.ref !== portraitRef || !isFaceVerdict(face.verdict)) return null;
  return { verdict: face.verdict, forced: face.forced === true };
}

/** Lip sync waits for a manager when the portrait failed the check. An unknown result never blocks. */
export function lipSyncBlocked(content: unknown) {
  const face = readPortraitFace(content);
  return !!face && face.verdict !== 'ok' && !face.forced;
}

/** Whether the write's content turns lip sync off. On unless it says so. */
export function lipSyncEnabled(content: unknown) {
  return !(content && typeof content === 'object' && !Array.isArray(content) && (content as { lipSyncOff?: unknown }).lipSyncOff === true);
}

/** Keeps a talking video in step with its narration: the gap to correct, in seconds, or null when close enough. */
export function lipDrift(audioTime: number, videoTime: number, videoSeconds: number) {
  if (!Number.isFinite(audioTime) || !Number.isFinite(videoTime)) return null;
  const target = Number.isFinite(videoSeconds) && videoSeconds > 0 ? Math.min(audioTime, videoSeconds) : audioTime;
  return Math.abs(target - videoTime) > 0.15 ? target : null;
}

/**
 * The narrator talks for only this many seconds, at the start of the first section; then the
 * still photo carries on. WaveSpeed bills per second of audio, so a write costs a few cents.
 */
export const LIP_SYNC_SECONDS = 10;

/**
 * The first `seconds` of a PCM WAV file, as a WAV file. Returns the file unchanged when it is
 * already short enough, and null when it is not a WAV this can cut.
 */
export function trimWav(bytes: Uint8Array, seconds: number): Uint8Array | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (at: number) => String.fromCharCode(bytes[at], bytes[at + 1], bytes[at + 2], bytes[at + 3]);
  if (bytes.length < 12 || tag(0) !== 'RIFF' || tag(8) !== 'WAVE') return null;
  let byteRate = 0;
  let blockAlign = 0;
  for (let at = 12; at + 8 <= bytes.length;) {
    const size = view.getUint32(at + 4, true);
    if (tag(at) === 'fmt ' && at + 24 <= bytes.length) {
      byteRate = view.getUint32(at + 16, true);
      blockAlign = view.getUint16(at + 20, true);
    }
    if (tag(at) === 'data') {
      if (!byteRate || !blockAlign) return null;
      const start = at + 8;
      // Streamed WAVs may leave the data size unset (0 or 0xFFFFFFFF): the data runs to the end.
      const available = size && size !== 0xffffffff ? Math.min(size, bytes.length - start) : bytes.length - start;
      const keep = Math.min(available, Math.floor((byteRate * seconds) / blockAlign) * blockAlign);
      if (keep >= available && size === available) return bytes;
      const out = bytes.slice(0, start + keep);
      const edit = new DataView(out.buffer);
      edit.setUint32(4, out.length - 8, true);
      edit.setUint32(at + 4, keep, true);
      return out;
    }
    at += 8 + size + (size % 2);
  }
  return null;
}
