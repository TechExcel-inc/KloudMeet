import type { PresentationSlide } from './meetingPresentation';
import type { Scene } from './replayScenes';

type Span = { startMs: number; endMs: number | null };
type Source = {
  scenes?: readonly Scene[];
  shots?: readonly Span[];
  livedoc?: { offsetMs: number; screens: readonly Span[]; cameras?: readonly Span[] } | null;
};
type Passage = Pick<PresentationSlide, 'narration'> & Partial<Pick<PresentationSlide,
  'importance' | 'startSec' | 'endSec' | 'visualCues' | 'decisions' | 'todos'>>;

// Scene changes, LiveDoc tracks and still captures use different clocks. Coalesce
// adjacent clips from the same continuous share/camera session before choosing a passage.
function sessions(source: Source, kind: 'screen' | 'camera') {
  const spans: [number, number][] = [];
  const scenes = source.scenes ?? [];
  scenes.forEach((scene, index) => {
    if (scene.kind === kind) spans.push([scene.atMs, scenes[index + 1]?.atMs ?? Infinity]);
  });
  const doc = source.livedoc;
  if (doc) {
    for (const clip of (kind === 'screen' ? doc.screens : doc.cameras) ?? []) {
      spans.push([clip.startMs - doc.offsetMs, (clip.endMs ?? Infinity) - doc.offsetMs]);
    }
  }
  if (kind === 'screen' && !spans.length) {
    for (const shot of source.shots ?? []) {
      spans.push([shot.startMs, shot.endMs ?? shot.startMs + 10000]);
    }
  }
  const merged: [number, number][] = [];
  for (const [start, end] of spans.sort((a, b) => a[0] - b[0])) {
    if (end <= start || end <= 0) continue;
    const last = merged[merged.length - 1];
    if (last && start <= last[1]) last[1] = Math.max(last[1], end);
    else merged.push([start, end]);
  }
  return merged;
}

/** Original slide indexes, never renumbered after skipping narration. */
export function avatarAppearances(slides: readonly Passage[], source: Source): number[] {
  const spoken = slides.flatMap((slide, index) => slide.narration.trim() ? [index] : []);
  const selected = new Set<number>();
  const priority = (i: number) => (slides[i].importance ?? 0) +
    (slides[i].decisions?.length || slides[i].todos?.length ? 2 : 0);
  for (const kind of ['screen', 'camera'] as const) {
    for (const [start, end] of sessions(source, kind)) {
      let best = -1;
      let score = 0;
      for (const i of spoken) {
        const slide = slides[i];
        const from = slide.startSec == null ? null : slide.startSec * 1000;
        const to = slide.endSec == null ? from : slide.endSec * 1000;
        const cue = slide.visualCues?.some(c => c.sec * 1000 >= start && c.sec * 1000 < end);
        const overlap = from === null || to === null ? 0 : to <= from
          ? Number(start <= from && from < end)
          : Math.max(0, Math.min(to, end) - Math.max(from, start)) / (to - from);
        if (!overlap && !cue) continue;
        const weight = overlap + (cue ? 1 : 0) + priority(i) / 100;
        if (weight > score) { best = i; score = weight; }
      }
      if (best >= 0) selected.add(best);
    }
  }

  // Required sessions take precedence. Spend any remaining slots on a spaced
  // opening, closing and key takeaway. Avoid back-to-back optional appearances.
  const budget = Math.min(3, Math.ceil(spoken.length / 4));
  const middle = (slides.length - 1) / 2;
  const ranked = [...spoken].sort((a, b) =>
    priority(b) - priority(a) || Math.abs(a - middle) - Math.abs(b - middle));
  for (const i of [spoken[0], spoken[spoken.length - 1], ...ranked]) {
    if (selected.size >= budget) break;
    if ([...selected].every(other => Math.abs(other - i) >= 2)) selected.add(i);
  }
  return [...selected].sort((a, b) => a - b);
}

/**
 * Where the narrator's avatar appears now: only the opening, the first narrated section, where it
 * talks for its first LIP_SYNC_SECONDS (lib/lipSync.ts). `avatarAppearances` above is the earlier
 * pick of one to three sections, kept for when appearances widen again.
 */
export function avatarOpening(slides: readonly Pick<PresentationSlide, 'narration'>[]): number[] {
  const first = slides.findIndex(slide => slide.narration.trim());
  return first < 0 ? [] : [first];
}
