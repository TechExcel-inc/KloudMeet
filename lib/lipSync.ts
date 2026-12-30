/**
 * Lip sync for AI Play's narrator portrait (board 28): the digital human server turns the portrait
 * and each section's narration into a short talking video, played in place of the still photo.
 */

/** How far a write's lip sync has got, for the writing panel. */
export type LipSyncStatus = {
  /** The server is set up for lip sync. Without it nothing about lip sync shows. */
  available: boolean;
  /** The write's switch (on unless turned off) */
  enabled: boolean;
  /** Sections with narration */
  total: number;
  done: number;
  /** Sections that could not be made, 0-based */
  failed: number[];
  running: boolean;
};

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
