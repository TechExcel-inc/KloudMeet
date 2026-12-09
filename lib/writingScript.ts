/**
 * The illustrated script of AI Play: one section of an AI Write rewritten by a vision model as
 * short spoken beats, each about what is on its screenshot, with the drawings and zoom that go
 * with it. The voice reads the beats, so what is said and what is shown are the same thing.
 * Pure rules only (unit-tested); the model call is in writingScript.server.ts.
 */

import { speakSeconds } from '@/lib/meetingPresentation';
import {
  parseLineShows,
  parseMarks,
  MARKS_VERSION,
  readWritingMarks,
  type LineShow,
  type ShotMarks,
} from '@/lib/writingMarks';

/** Field of the write's content holding the illustrated scripts */
export const SCRIPT_FIELD = 'aiScript';
/** Most beats in one section */
export const SCRIPT_BEATS_MAX = 10;
/** Most screenshots one section's script may use */
export const SCRIPT_SHOTS_MAX = 4;

export interface ScriptPart {
  /** What the voice says, beat by beat. Empty: the section has nothing to show, keep its text. */
  beats: string[];
  /** The screenshot and zoom area of each beat */
  shows: LineShow[];
  /** Drawings by screenshot; a drawing's `line` is its beat */
  shots: Record<string, ShotMarks>;
}

/** The beats as one text for the voice. */
export function scriptText(beats: readonly string[], language: string): string {
  const tight = /^(zh|ja|ko)/i.test(language);
  return beats.map((beat) => beat.trim()).filter(Boolean).join(tight ? '' : ' ');
}

/** Where each beat ends, as a fraction of the section's narration, from how long it takes to say. */
export function beatEnds(beats: readonly string[]): number[] {
  const weights = beats.map((beat) => Math.max(0.1, speakSeconds(beat)));
  const total = weights.reduce((sum, weight) => sum + weight, 0) || 1;
  let covered = 0;
  return weights.map((weight) => (covered += weight) / total);
}

/** The beat being said at `fraction` of the section. */
export function beatAt(ends: readonly number[], fraction: number): number {
  const found = ends.findIndex((end) => fraction < end);
  return found < 0 ? Math.max(0, ends.length - 1) : found;
}

/** Beats with no screenshot take the one before them, or else the first one used. */
function fillShows(shows: LineShow[]): LineShow[] {
  const first = shows.find((show) => show.shot !== null)?.shot ?? null;
  let last = first;
  return shows.map((show) => {
    if (show.shot !== null) {
      last = show.shot;
      return show;
    }
    return { shot: last };
  });
}

/**
 * A section's script from the model's answer
 * `{"beats":[{"say","shot","focus","marks":[…]}]}`. Beats without words are dropped; drawings
 * on a screenshot not offered, or not visible in it, are dropped by `parseMarks`.
 */
export function parseScriptAnswer(
  raw: unknown,
  section: number,
  offered: ReadonlyArray<{ key: string; ink: ShotMarks['ink'] }>,
): ScriptPart {
  const list = raw && typeof raw === 'object' ? (raw as { beats?: unknown }).beats : null;
  const keys = offered.map((shot) => shot.key);
  const beats: string[] = [];
  const lines: Array<{ n: number; shot: unknown; focus: unknown }> = [];
  const marksOf = new Map<string, unknown[]>();
  for (const item of Array.isArray(list) ? list : []) {
    if (!item || typeof item !== 'object' || beats.length >= SCRIPT_BEATS_MAX) continue;
    const value = item as Record<string, unknown>;
    const say = typeof value.say === 'string' ? value.say.replace(/\s+/g, ' ').trim().slice(0, 400) : '';
    if (!say) continue;
    const n = beats.length;
    beats.push(say);
    const shot = value.shot === null || value.shot === undefined ? null : String(value.shot);
    lines.push({ n, shot, focus: value.focus });
    if (shot !== null && keys.includes(shot) && Array.isArray(value.marks)) {
      const kept = marksOf.get(shot) ?? [];
      for (const mark of value.marks) {
        if (mark && typeof mark === 'object') kept.push({ ...(mark as object), line: n });
      }
      marksOf.set(shot, kept);
    }
  }
  if (!beats.length) return { beats: [], shows: [], shots: {} };
  const shows = fillShows(parseLineShows({ lines }, beats.length, keys));
  const shots: Record<string, ShotMarks> = {};
  for (const { key, ink } of offered) {
    if (!shows.some((show) => show.shot === key)) continue;
    shots[key] = {
      section,
      ink,
      marks: parseMarks({ marks: marksOf.get(key) ?? [] }, beats.length, ink.length),
    };
  }
  return { beats, shows, shots };
}

/** A stored script read back; anything malformed gives null. */
export function readScriptPart(raw: unknown): ScriptPart | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const value = raw as Record<string, unknown>;
  if (!Array.isArray(value.beats) || !value.beats.every((beat) => typeof beat === 'string')) return null;
  const beats = value.beats as string[];
  if (!beats.length) return { beats: [], shows: [], shots: {} };
  const shots =
    readWritingMarks({ version: MARKS_VERSION, revision: '-', source: 'ai', shots: value.shots ?? {} })?.shots ?? {};
  const stored = Array.isArray(value.shows) ? value.shows : [];
  const shows = fillShows(
    parseLineShows(
      {
        lines: stored.map((show, n) => (show && typeof show === 'object' ? { ...show, n } : show)),
      },
      beats.length,
      Object.keys(shots),
    ),
  );
  return { beats, shows, shots };
}

/** The beats a screenshot is shown for. */
export function beatsShowing(part: ScriptPart, key: string): number[] {
  return part.shows.flatMap((show, n) => (show.shot === key ? [n] : []));
}

/** Up to `max` items spread evenly over the list, first and last kept. */
export function spread<T>(items: readonly T[], max: number): T[] {
  if (items.length <= max) return [...items];
  if (max <= 1) return items.slice(0, Math.max(0, max));
  return Array.from({ length: max }, (_, k) => items[Math.round((k * (items.length - 1)) / (max - 1))]);
}
