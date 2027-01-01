import { portraitUses, type Frames, type PortraitUse } from './portraits';
import { LIP_SYNC_SECONDS } from './lipSync';
import { readOwnVoice, SAY_LIMIT, type OwnVoice } from './ownVoice';
import { isFaceVerdict, type FaceVerdict } from './portraitFace';

/**
 * Whose avatar may appear in a write (board 36b), and when. A person's avatar shows only in a section
 * that tells what that person said, in one of three places: a small window at the top right, the right
 * half, or the whole frame. AI picks the moments; these rules check its picks and stand in without it.
 */
export type WritingAvatar = {
  /** The speaker's key in the meeting, such as `member:12`, or their name when they have none */
  key: string;
  name: string;
  /** The avatar in the company's library */
  ref: string;
  /** The photo can't lip sync, so it shows as a still photo */
  still?: FaceVerdict;
};
export type AvatarMoment = {
  /** Saved with the request. Older clips retain their original server default. */
  resolution?: '720p';
  /** Smart Video clips cover only the opening of the selected theme. */
  seconds?: number;
  index: number;
  use: PortraitUse;
  key: string;
  /** The words beside a person in the right half: always the narration's own */
  line?: string;
  /** Half screen overlays the current theme unless the director requests a split. */
  beside?: true;
  /** The person's own words from the recording, played before the narration (board 37) */
  say?: OwnVoice;
};
/** What a viewer's player gets: one framed picture per avatar, and nothing about the library. */
export type PlayAvatar = { url: string; frames: Frames; soft: PortraitUse[] };

export const AVATAR_LIMIT = 12;
/** Each appearance is a paid clip of LIP_SYNC_SECONDS, so there are only a few. */
export const MOMENT_LIMIT = 4;
const LINE_LIMIT = 140;

type Slide = {
  avatarSegment?: 'intro' | 'closing';
  narration: string;
  speaker?: string | null;
  attribution?: { key: string; name: string } | null;
  bullets?: readonly unknown[];
  workflow?: readonly string[];
  visualFigure?: unknown;
  visualQuote?: unknown;
  specShotId?: number;
  visualCues?: readonly unknown[];
  decisions?: readonly string[];
  importance?: number;
  startSec?: number | null;
  endSec?: number | null;
};

const field = (content: unknown, name: string): unknown =>
  content && typeof content === 'object' && !Array.isArray(content) ? (content as Record<string, unknown>)[name] : undefined;
const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** The people whose avatars a write may show, from its content or a request; null when it is not a list of them. */
export function readWritingAvatars(value: unknown): WritingAvatar[] | null {
  if (!Array.isArray(value) || value.length > AVATAR_LIMIT) return null;
  const out: WritingAvatar[] = [];
  for (const item of value) {
    const { key, name, ref, still } = (item ?? {}) as Record<string, unknown>;
    if (typeof key !== 'string' || !key.trim() || key.length > 200 || typeof name !== 'string' || !name.trim() || name.length > 200
      || typeof ref !== 'string' || !ref || ref.length > 100 || out.some(entry => entry.key === key)) return null;
    out.push({ key, name: name.trim(), ref, ...(isFaceVerdict(still) && still !== 'ok' ? { still } : {}) });
  }
  return out;
}

export function writingAvatars(content: unknown): WritingAvatar[] {
  return readWritingAvatars(field(content, 'avatars')) ?? [];
}

/** Whose words a section tells. A section of nobody in particular has none. */
export function slideAvatar(slide: Slide, avatars: readonly WritingAvatar[]): WritingAvatar | undefined {
  if (slide.attribution === null || !slide.narration.trim()) return undefined;
  const key = slide.attribution?.key;
  const name = slide.attribution?.name ?? slide.speaker;
  return avatars.find(item => item.key === key)
    ?? (key || !name ? undefined : avatars.find(item => same(item.name, name)));
}

/** A page with a chart, a list, steps or screenshots leads, so the person only keeps it company. */
export function pageLeads(slide: Slide) {
  return !!slide.specShotId || !!slide.workflow?.length || !!slide.visualFigure || !!slide.visualCues?.length || (slide.bullets?.length ?? 0) > 1;
}

export function momentBudget(slides: readonly Slide[]) {
  return Math.min(MOMENT_LIMIT, Math.max(1, Math.ceil(slides.filter(slide => slide.narration.trim()).length / 3)));
}

/** The first sentence of the narration, when it is short enough to read beside a person. */
export function keySentence(narration: string) {
  const text = narration.trim();
  const end = /[.!?](?=\s|$)|[\u3002\uff01\uff1f]/u.exec(text);
  const first = end ? text.slice(0, end.index + end[0].length) : text;
  return first.length <= LINE_LIMIT ? first : undefined;
}

/**
 * The words beside a person: AI's line when the voice reaches it while the person is there, or else the
 * opening sentence, so nobody stands next to words that are only said after they left.
 */
export function wordsBeside(line: string | undefined, narration: string, shownSeconds: number, seconds: number) {
  const at = line ? narration.indexOf(line) : -1;
  return at >= 0 && at / narration.length * seconds <= shownSeconds - 1 ? line : keySentence(narration);
}

/** The moments without AI: the opening fills the frame, decisions and quotes take the right half. */
function plainMoments(slides: readonly Slide[], avatars: readonly WritingAvatar[]): AvatarMoment[] {
  const opening = slides.findIndex(slide => slide.narration.trim());
  const found = slides.flatMap((slide, index) => {
    const who = slideAvatar(slide, avatars);
    if (!who) return [];
    const said = !!slide.decisions?.length || !!slide.visualQuote || (slide.importance ?? 0) >= 4;
    const use: PortraitUse = index === opening ? 'full' : pageLeads(slide) || !said ? 'window' : 'half';
    return [{ index, use, key: who.key, worth: (index === opening ? 100 : 0) + (said ? 10 : 0) + (slide.importance ?? 0) }];
  });
  const budget = momentBudget(slides);
  const picked: typeof found = [];
  for (const item of [...found].sort((a, b) => b.worth - a.worth || a.index - b.index)) {
    if (picked.length >= budget) break;
    if (picked.every(other => Math.abs(other.index - item.index) > 1)) picked.push(item);
  }
  return picked.sort((a, b) => a.index - b.index).map(({ index, use, key }) => ({ index, use, key }));
}

/**
 * Checks what AI chose: only sections of the people switched on, a few of them, at most two filling the
 * frame, and beside a person only words the narration says. Null when nothing usable is left.
 */
export function readMoments(value: unknown, slides: readonly Slide[], avatars: readonly WritingAvatar[]): AvatarMoment[] | null {
  if (!Array.isArray(value)) return null;
  // Reserve space for the introduction and both closing turns independently of topic clips.
  const segments = Math.min(3, slides.filter(s => s.avatarSegment).length);
  const budget = segments + momentBudget(slides.filter(s => !s.avatarSegment));
  const out = new Map<number, AvatarMoment>();
  let full = 0;
  let told = 0;
  for (const raw of value.slice(0, 40)) {
    const { index, use, line, beside, seconds, resolution } = (raw ?? {}) as Record<string, unknown>;
    const say = readOwnVoice((raw as { say?: unknown } | null)?.say);
    if (say ? out.size - told >= SAY_LIMIT : told >= budget) continue;
    if (!Number.isSafeInteger(index) || out.has(index as number)) continue;
    const slide = slides[index as number];
    const who = slide?.avatarSegment && !say
      ? avatars.find(a => !a.still && a.key === raw.key && a.name === slide.speaker)
      : slide && slideAvatar(slide, avatars);
    if (!who || !portraitUses.includes(use as PortraitUse)) continue;
    const place = use === 'full' && ++full > 2 ? 'half' : use as PortraitUse;
    const split = place === 'half' && use === 'half' && beside === true ? { beside: true as const } : {};
    if (say) {
      // A section edited to tell another part of the meeting no longer goes with these words.
      const from = slide.startSec;
      if (from != null && (say.end < from - 30 || say.start > Math.max(from, slide.endSec ?? from) + 60)) continue;
      out.set(index as number, { index: index as number, use: place, key: who.key, say, ...split });
      continue;
    }
    told++;
    const words = typeof line === 'string' ? line.trim() : '';
    out.set(index as number, { index: index as number, use: place, key: who.key, ...split,
      ...(resolution === '720p' ? { resolution } : {}),
      ...(typeof seconds === 'number' && Number.isInteger(seconds) && seconds >= 3 && seconds <= LIP_SYNC_SECONDS ? { seconds } : {}),
      ...(words && words.length <= LINE_LIMIT && slide.narration.includes(words) ? { line: words } : {}) });
  }
  return out.size ? [...out.values()].sort((a, b) => a.index - b.index) : null;
}

/** When and where each avatar appears in a write. */
export function avatarMoments(content: unknown, slides: readonly Slide[]): AvatarMoment[] {
  const avatars = writingAvatars(content);
  if (!avatars.length) return [];
  return readMoments(field(content, 'avatarPlan'), slides, avatars) ?? plainMoments(slides, avatars);
}

/** A photo not sharp enough for a place takes the next smaller one. */
export function placeFor(use: PortraitUse, soft: readonly PortraitUse[]): PortraitUse {
  if (use === 'full' && soft.includes('full')) use = 'half';
  return use === 'half' && soft.includes('half') ? 'window' : use;
}

/**
 * The seconds of a section an avatar stays: about as long as its clip talks, leaving between two
 * sentences when it can. `ends` are the sentence ends in seconds.
 */
export function momentEnd(ends: readonly number[], seconds: number) {
  if (seconds <= LIP_SYNC_SECONDS + 2) return seconds;
  const last = ends.filter(end => end <= LIP_SYNC_SECONDS).pop() ?? 0;
  return last >= 4 ? last : LIP_SYNC_SECONDS;
}

/** The part of a photo that covers all three frames, in whole pixels, and the frames within it. */
export function framesArea(frames: Frames, width: number, height: number) {
  const all = Object.values(frames);
  const left = Math.max(0, Math.floor(Math.min(...all.map(f => f.left)) * width));
  const top = Math.max(0, Math.floor(Math.min(...all.map(f => f.top)) * height));
  const right = Math.min(width, Math.ceil(Math.max(...all.map(f => f.left + f.width)) * width));
  const bottom = Math.min(height, Math.ceil(Math.max(...all.map(f => f.top + f.height)) * height));
  const area = { left, top, width: Math.max(1, right - left), height: Math.max(1, bottom - top) };
  const inside = {} as Frames;
  for (const use of portraitUses) {
    const f = frames[use];
    inside[use] = {
      left: Math.max(0, (f.left * width - left) / area.width), top: Math.max(0, (f.top * height - top) / area.height),
      width: Math.min(1, f.width * width / area.width), height: Math.min(1, f.height * height / area.height),
    };
  }
  return { area, frames: inside };
}


/** A write's content without its people and their planned moments, for text that gets its own. */
export function withoutAvatars<T extends object>(content: T): T {
  if (!('avatars' in content) && !('avatarPlan' in content)) return content;
  const { avatars: _people, avatarPlan: _plan, ...rest } = content as T & { avatars?: unknown; avatarPlan?: unknown };
  return rest as T;
}
