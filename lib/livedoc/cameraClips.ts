/** Milliseconds from the start of Kloud's saved document actions, like screen sections. */
export interface SpeakerCameraClip {
  url: string;
  startMs: number;
  endMs: number;
  speakerKey?: string;
  name?: string;
}

export const CAMERA_CLIP_MS = 10_000;
export const CAMERA_MAX_BYTES = 1024 * 1024;

/** A summary can compress minutes of discussion into one sentence. Play an
 * excerpt at narration speed, even for a single timestamp, and only show
 * someone the transcript identifies as the contributor for that passage. */
export function narratedCameraTime(
  clips: readonly SpeakerCameraClip[] | undefined,
  offsetMs: number,
  slide: { startSec: number | null; endSec: number | null; attribution?: { key: string } | null },
  elapsed: number,
) {
  const key = slide.attribution?.key;
  if (!key || !clips?.length || slide.startSec === null) return null;
  const start = slide.startSec * 1000 + offsetMs;
  const end =
    slide.endSec !== null && slide.endSec > slide.startSec
      ? slide.endSec * 1000 + offsetMs
      : start + CAMERA_CLIP_MS;
  const first = clips.find((c) => c.speakerKey === key && c.endMs > start && c.startMs < end);
  if (!first) return null;
  const time = Math.max(first.startMs, start) + elapsed * 1000;
  return time < end ? { seconds: (time - offsetMs) / 1000, speakerKey: key } : null;
}

export function cameraAt(
  clips: readonly SpeakerCameraClip[] | undefined,
  ms: number,
  speakerKey?: string | null,
) {
  if (!clips || speakerKey === null) return;
  // The most recent handoff wins. Never leave a frozen face through silence.
  for (let i = clips.length - 1; i >= 0; i--) {
    const clip = clips[i];
    if (clip.startMs > ms) continue;
    return ms < clip.endMs && (!speakerKey || speakerKey === clip.speakerKey) ? clip : undefined;
  }
}
