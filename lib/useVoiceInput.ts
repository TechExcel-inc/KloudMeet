'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { authFetch } from '@/lib/kloudSession';
import { captionLanguageFor, loadCaptionSettings } from '@/lib/RtasrHelper/captionLanguage';
import { defaultMicSource } from '@/lib/RtasrHelper/captionMic';
import { toCaptionError, type CaptionFailure } from '@/lib/RtasrHelper/captionErrors';
import type { CaptionEngine } from '@/lib/RtasrHelper/RtasrHelper';
import { resolveSttProvider } from '@/lib/RtasrHelper/sttProvider';

/*
 * Speaking instead of typing, outside a meeting (board 35, states 10 to 12). Uses the speech services
 * captions use. The audio only becomes text; nothing is stored.
 */

const BARS = 30;
const QUIET = Array.from({ length: BARS }, () => 0);

/** Sentences follow each other with a space, except where Chinese or Japanese needs none. */
export function joinSpoken(parts: readonly string[]): string {
  return parts.map(part => part.trim()).filter(Boolean).reduce((text, part) =>
    !text ? part : /[\u3000-\u30ff\u3400-\u9fff\uff00-\uffef]$/.test(text) && /^[\u3000-\u30ff\u3400-\u9fff\uff00-\uffef]/.test(part)
      ? text + part : text + ' ' + part, '');
}

export type VoiceState = 'idle' | 'starting' | 'listening';

export function useVoiceInput({ tokenUrl, locale, onText }: {
  /** Endpoint that gives a signed-in person a speech ticket. */
  tokenUrl: string;
  locale: string;
  /** Everything heard since `start`, settled words first. Also called shortly after `stop` with the last words. */
  onText: (text: string) => void;
}) {
  const [state, setState] = useState<VoiceState>('idle');
  const [problem, setProblem] = useState<CaptionFailure>();
  const [seconds, setSeconds] = useState(0);
  const [levels, setLevels] = useState<readonly number[]>(QUIET);
  const engine = useRef<CaptionEngine | null>(null);
  const attempt = useRef(0);
  const meter = useRef<() => void>(() => undefined);
  const listener = useRef(onText);
  listener.current = onText;

  const release = useCallback(() => {
    meter.current();
    meter.current = () => undefined;
    engine.current?.Stop();
    engine.current = null;
    setState('idle');
  }, []);

  /** Ends listening and keeps the words. */
  const stop = release;
  /** Ends listening and ignores anything still on its way. */
  const cancel = useCallback(() => {
    attempt.current++;
    release();
  }, [release]);

  const start = useCallback(async () => {
    const mine = ++attempt.current;
    const current = () => attempt.current === mine;
    const heard = new Map<string, string>();
    setProblem(undefined);
    setSeconds(0);
    setLevels(QUIET);
    setState('starting');
    try {
      const provider = await resolveSttProvider();
      const helper = provider === 'bailian'
        ? new (await import('@/lib/RtasrHelper/FunAsrHelper')).FunAsrHelper(() => '')
        : new (await import('@/lib/RtasrHelper/AssemblyAiHelper')).AssemblyAiHelper(() => '');
      if (!current()) return;
      helper.languageCode = loadCaptionSettings(captionLanguageFor(locale)).speakLanguage;
      helper.requestToken = () => authFetch(`${tokenUrl}?provider=${provider}`, { method: 'POST' });
      helper.micSource = async () => {
        const stream = await defaultMicSource();
        if (current()) meter.current = watchLevel(stream, level => setLevels(bars => [...bars.slice(1), level]));
        return stream;
      };
      helper.OnMessage = message => {
        if (!current()) return;
        heard.set(String(message.id), message.src);
        listener.current(joinSpoken([...heard.values()]));
      };
      helper.OnDropped = error => {
        if (!current()) return;
        engine.current = null;
        release();
        setProblem(error.kind);
      };
      engine.current = helper;
      await helper.Start();
      if (!current() || engine.current !== helper) { helper.Stop(); return; }
      setState('listening');
    } catch (error) {
      if (!current()) return;
      engine.current = null;
      release();
      setProblem(toCaptionError(error).kind);
    }
  }, [locale, release, tokenUrl]);

  useEffect(() => {
    if (state !== 'listening') return;
    const started = Date.now();
    const timer = window.setInterval(() => setSeconds(Math.floor((Date.now() - started) / 1000)), 250);
    return () => window.clearInterval(timer);
  }, [state]);

  // Leaving the page always lets go of the microphone.
  useEffect(() => () => {
    attempt.current++;
    meter.current();
    engine.current?.Stop();
    engine.current = null;
  }, []);

  return { state, problem, seconds, levels, start, stop, cancel, clearProblem: useCallback(() => setProblem(undefined), []) };
}

/** Follows how loud the microphone is, ten times a second. Returns what stops it. */
function watchLevel(stream: MediaStream, onLevel: (level: number) => void): () => void {
  let context: AudioContext;
  try {
    context = new AudioContext();
  } catch {
    return () => undefined;
  }
  const analyser = context.createAnalyser();
  analyser.fftSize = 512;
  context.createMediaStreamSource(stream).connect(analyser);
  const samples = new Uint8Array(analyser.fftSize);
  const timer = window.setInterval(() => {
    analyser.getByteTimeDomainData(samples);
    const power = samples.reduce((sum, value) => sum + ((value - 128) / 128) ** 2, 0) / samples.length;
    onLevel(Math.min(1, Math.sqrt(power) * 5));
  }, 100);
  return () => {
    window.clearInterval(timer);
    void context.close().catch(() => undefined);
  };
}
