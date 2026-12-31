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
  /** The face check of the write's portrait (board 28C), when the browser has sent one. */
  face?: { verdict: FaceVerdict; forced: boolean };
  /** The portrait failed the face check and nobody chose to make it anyway: nothing is made. */
  blocked?: boolean;
  faces?: Record<number, string>;
};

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

export function speechEndpoint(recording: string, write: string) {
  return '/api/account/company/avatars/speech?' + new URLSearchParams({ recording, write });
}
