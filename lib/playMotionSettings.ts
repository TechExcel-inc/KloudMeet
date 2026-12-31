'use client';

import { useSyncExternalStore } from 'react';
import { TOPIC_LOOKS, type LookChoice, type TopicLook } from '@/lib/playLooks';

export { TOPIC_LOOKS, isLookChoice, pickLook, type CompanyPlayLook, type LookChoice, type TopicLook } from '@/lib/playLooks';

/**
 * How much motion AI Play shows, and whether it plays sound effects. A personal choice kept in
 * this browser, shared by every AI Play on the page.
 *
 * standard: every effect. simple: annotations and transitions only. off: neither.
 * The system's reduce-motion setting turns standard into simple.
 */
export const MOTION_LEVELS = ['standard', 'simple', 'off'] as const;
export type MotionLevel = (typeof MOTION_LEVELS)[number];
/** Where avatars appear: where AI placed them, always small, always beside the page, or not at all.
 * A write with one narrator has nothing for AI to place, so `auto` is its corner bubble. */
export const AVATAR_PLACES = ['auto', 'corner', 'side', 'off'] as const;
export type AvatarPlace = (typeof AVATAR_PLACES)[number];
export interface PlayMotionSettings {
  motion: MotionLevel;
  sound: boolean;
  look: LookChoice;
  shuffle: number;
  avatar: AvatarPlace;
  /** The person picked where avatars appear; before `auto` existed, `corner` was only the default */
  ownAvatar: boolean;
  /** The person picked a look themselves (the menu or "Try another"); until then a company's look applies */
  ownLook: boolean;
}

const KEY = 'km.aiPlay.motion';
const CHANGED = 'km-ai-play-motion';
const DEFAULTS: PlayMotionSettings = { motion: 'standard', sound: false, look: 'auto', shuffle: 0, avatar: 'auto', ownAvatar: false, ownLook: false };

export function readPlayMotionSettings(raw: string | null): PlayMotionSettings {
  try {
    const value = raw ? JSON.parse(raw) : null;
    return {
      motion: MOTION_LEVELS.includes(value?.motion) ? value.motion : DEFAULTS.motion,
      sound: value?.sound === true,
      look: value?.look === 'auto' || TOPIC_LOOKS.includes(value?.look) ? value.look : DEFAULTS.look,
      shuffle: Number.isSafeInteger(value?.shuffle) && value.shuffle >= 0 ? value.shuffle : 0,
      avatar: AVATAR_PLACES.includes(value?.avatar) && (value.avatar !== 'corner' || value.ownAvatar === true) ? value.avatar : DEFAULTS.avatar,
      ownAvatar: value?.ownAvatar === true,
      ownLook: value?.ownLook === true,
    };
  } catch {
    return DEFAULTS;
  }
}

/** What Auto starts from for each kind of write (board 20): the look that suits what it is for. */
export const AUTO_LOOKS: Record<string, TopicLook> = {
  brief: 'business',
  detail: 'editorial',
  recap: 'cinema',
  coding: 'neon',
  testing: 'poster',
};

/** The look a write plays in: the chosen one, or for Auto the one that suits the kind of write
 * (any other in turn after "Try another"); a write of no known kind gets one that stays put for it. */
export function resolveLook(choice: LookChoice, shuffle: number, writingId: string, writingType?: string): TopicLook {
  if (choice !== 'auto') return choice;
  const suited = writingType ? AUTO_LOOKS[writingType] : undefined;
  if (suited) return TOPIC_LOOKS[(TOPIC_LOOKS.indexOf(suited) + shuffle) % TOPIC_LOOKS.length];
  let hash = 0;
  for (const char of writingId) hash = (hash * 31 + char.codePointAt(0)!) >>> 0;
  return TOPIC_LOOKS[(hash + shuffle) % TOPIC_LOOKS.length];
}

/** How one screenshot gives way to the next; each look keeps its own set. */
export const SHOT_TRANSITIONS = {
  business: ['push', 'wipe', 'zoom'],
  // Board 13: neon also lifts the picture up like a browser window tipping toward you.
  neon: ['tilt', 'zoom', 'iris', 'flash'],
  sketch: ['flip', 'push', 'wipe'],
  cinema: ['flash', 'zoom'],
  poster: ['push', 'wipe', 'iris'],
  editorial: ['wipe', 'push', 'flash'],
} as const satisfies Record<TopicLook, readonly string[]>;
export type ShotTransition = (typeof SHOT_TRANSITIONS)[TopicLook][number];

/**
 * The transition for the `count`-th screenshot of a play: the look's set taken in turn from a
 * point the write and its shuffle choose, so two in a row never match and "Try another" changes them.
 */
export function shotTransition(look: TopicLook, writingId: string, shuffle: number, count: number): ShotTransition {
  const set = SHOT_TRANSITIONS[look];
  let hash = 7;
  for (const char of writingId) hash = (hash * 33 + char.codePointAt(0)!) >>> 0;
  return set[(hash + shuffle + Math.max(0, count)) % set.length];
}

/** The level that actually plays, once the system's reduce-motion setting is applied. */
export function effectiveMotion(level: MotionLevel, reduceMotion: boolean): MotionLevel {
  return reduceMotion && level === 'standard' ? 'simple' : level;
}

let cached: { raw: string | null; value: PlayMotionSettings } | null = null;
function snapshot(): PlayMotionSettings {
  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem(KEY);
  } catch {
    // Storage can be blocked; the defaults still apply.
  }
  if (!cached || cached.raw !== raw) cached = { raw, value: readPlayMotionSettings(raw) };
  return cached.value;
}

function subscribe(onChange: () => void) {
  window.addEventListener(CHANGED, onChange);
  window.addEventListener('storage', onChange);
  return () => {
    window.removeEventListener(CHANGED, onChange);
    window.removeEventListener('storage', onChange);
  };
}

export function setPlayMotionSettings(change: Partial<PlayMotionSettings>) {
  try {
    window.localStorage.setItem(KEY, JSON.stringify({ ...snapshot(), ...change }));
  } catch {
    // Not kept, but nothing else breaks.
  }
  window.dispatchEvent(new Event(CHANGED));
}

export function usePlayMotionSettings(): PlayMotionSettings {
  return useSyncExternalStore(subscribe, snapshot, () => DEFAULTS);
}

function subscribeReduce(onChange: () => void) {
  const query = window.matchMedia('(prefers-reduced-motion: reduce)');
  query.addEventListener('change', onChange);
  return () => query.removeEventListener('change', onChange);
}

export function useReducedMotion(): boolean {
  return useSyncExternalStore(
    subscribeReduce,
    () => window.matchMedia('(prefers-reduced-motion: reduce)').matches,
    () => false,
  );
}
