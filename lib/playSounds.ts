'use client';

/**
 * playSounds — AI Play's optional sound effects, made in the browser with Web Audio
 *
 * whoosh: a new topic. tick: a recap point appears. rustle: a pen starts drawing.
 * Each is quiet and short so it stays under the narration. No audio files are fetched.
 */
export type PlaySound = 'whoosh' | 'tick' | 'rustle';

/** Peak loudness of each effect, on Web Audio's 0 to 1 scale. */
export const SOUND_GAIN: Record<PlaySound, number> = { whoosh: 0.05, tick: 0.06, rustle: 0.035 };

let context: AudioContext | null = null;
function audio(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Context = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Context) return null;
  context ??= new Context();
  if (context.state === 'suspended') void context.resume().catch(() => undefined);
  return context;
}

function noise(ctx: BaseAudioContext, seconds: number) {
  const buffer = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * seconds), ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  const source = ctx.createBufferSource();
  source.buffer = buffer;
  return source;
}

function envelope(ctx: BaseAudioContext, peak: number, attack: number, length: number, now: number) {
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(peak, now + attack);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + length);
  gain.connect(ctx.destination);
  return gain;
}

/** Notified of each effect AI Play plays: the video export mixes them into its soundtrack. */
let listener: ((kind: PlaySound) => void) | null = null;
export function onPlaySound(next: ((kind: PlaySound) => void) | null) {
  listener = next;
}

export function playSound(kind: PlaySound) {
  listener?.(kind);
  const ctx = audio();
  if (ctx) scheduleSound(ctx, kind, ctx.currentTime);
}

/** Schedules one effect on any audio context, live or offline, at `now` seconds on its clock. */
export function scheduleSound(ctx: BaseAudioContext, kind: PlaySound, now: number) {
  if (kind === 'tick') {
    const tone = ctx.createOscillator();
    tone.type = 'triangle';
    tone.frequency.setValueAtTime(1800, now);
    tone.frequency.exponentialRampToValueAtTime(900, now + 0.05);
    tone.connect(envelope(ctx, SOUND_GAIN.tick, 0.004, 0.08, now));
    tone.start(now);
    tone.stop(now + 0.1);
    return;
  }
  const length = kind === 'whoosh' ? 0.45 : 0.3;
  const source = noise(ctx, length);
  const filter = ctx.createBiquadFilter();
  if (kind === 'whoosh') {
    filter.type = 'bandpass';
    filter.Q.value = 0.9;
    filter.frequency.setValueAtTime(300, now);
    filter.frequency.exponentialRampToValueAtTime(2400, now + length * 0.7);
  } else {
    filter.type = 'highpass';
    filter.frequency.value = 3200;
  }
  filter.connect(envelope(ctx, SOUND_GAIN[kind], kind === 'whoosh' ? 0.12 : 0.03, length, now));
  source.connect(filter);
  source.start(now);
  source.stop(now + length);
}
