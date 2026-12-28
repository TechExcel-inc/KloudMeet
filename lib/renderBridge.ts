'use client';

import { onPlaySound, scheduleSound, type PlaySound } from '@/lib/playSounds';
import { wavBytes, type CaptionChange, type ClockSample } from '@/lib/videoExport';

/** What AI Play tells the recorder on every render. */
export type RenderLive = {
  index: number;
  sections: number;
  /** Where each section starts on the narration clock, plus the total at the end */
  starts: number[];
  loaded: boolean;
  playing: boolean;
  buffering: boolean;
  ended: boolean;
  error: string | null;
  /** The caption on screen now, empty for none */
  cue: string;
  play: () => void;
  seek: (seconds: number) => void;
  clip: (index: number) => Promise<{ url: string; seconds: number }>;
};

export type RenderSoundEvent = { kind: PlaySound; at: number };

/** The page side of the video recorder, reached by the server's headless browser as window.__kmRender. */
export type RenderApi = {
  state: () => { loaded: boolean; index: number; sections: number; at: number; total: number; ended: boolean; error: string | null };
  play: () => void;
  /** Jumps to a moment on the narration clock (used to check single pictures) */
  seek: (seconds: number) => void;
  /** Clock readings, caption changes and sound effects since the last call */
  take: () => { samples: ClockSample[]; captions: CaptionChange[]; sounds: RenderSoundEvent[] };
  /** Every section's narration, with where it starts */
  narration: () => Promise<{ starts: number[]; clips: { url: string; seconds: number }[] }>;
  /** Each sound effect alone, as a base64 WAV, made with the same Web Audio code AI Play plays */
  soundClips: () => Promise<Record<PlaySound, string>>;
};

declare global {
  interface Window { __kmRender?: RenderApi }
}

const SOUND_RATE = 44100;

async function soundClip(kind: PlaySound) {
  const context = new OfflineAudioContext(1, Math.ceil(SOUND_RATE * 0.6), SOUND_RATE);
  scheduleSound(context, kind, 0);
  const rendered = await context.startRendering();
  const bytes = wavBytes(rendered.getChannelData(0), SOUND_RATE);
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
}

/** Starts reporting to the recorder. Returns a stop function. */
export function startRenderBridge(live: () => RenderLive, media: () => HTMLAudioElement | null): () => void {
  let samples: ClockSample[] = [];
  let captions: CaptionChange[] = [];
  let sounds: RenderSoundEvent[] = [];
  let lastCue: string | null = null;
  const at = () => {
    const now = live();
    const audio = media();
    return (now.starts[now.index] ?? 0) + (now.loaded && audio ? audio.currentTime : 0);
  };
  let frame = 0;
  const tick = () => {
    const now = live();
    const time = at();
    samples.push({ w: performance.timeOrigin + performance.now(), at: time, run: now.playing && !now.buffering });
    if (now.cue !== lastCue) {
      captions.push({ at: time, text: now.cue });
      lastCue = now.cue;
    }
    frame = requestAnimationFrame(tick);
  };
  frame = requestAnimationFrame(tick);
  onPlaySound(kind => sounds.push({ kind, at: at() }));
  window.__kmRender = {
    state: () => {
      const now = live();
      return { loaded: now.loaded, index: now.index, sections: now.sections, at: at(),
        total: now.starts[now.starts.length - 1] ?? 0, ended: now.ended, error: now.error };
    },
    play: () => live().play(),
    seek: seconds => live().seek(seconds),
    take: () => {
      const out = { samples, captions, sounds };
      samples = [];
      captions = [];
      sounds = [];
      return out;
    },
    narration: async () => {
      const now = live();
      const clips = await Promise.all(Array.from({ length: now.sections }, (_, i) => now.clip(i)));
      return { starts: live().starts, clips };
    },
    soundClips: async () => ({
      whoosh: await soundClip('whoosh'), tick: await soundClip('tick'), rustle: await soundClip('rustle'),
    }),
  };
  return () => {
    cancelAnimationFrame(frame);
    onPlaySound(null);
    delete window.__kmRender;
  };
}
