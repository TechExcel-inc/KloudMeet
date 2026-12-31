'use client';

import { useEffect, useState } from 'react';

const KEEP = 8;
const clips = new Map<string, Promise<string>>();

/**
 * Loads a whole talking clip into memory and gives its local address, or the clip's own address when that fails.
 * A clip that is still downloading starts again at every seek, so it could miss the words it was made for.
 */
export function loadTalkingClip(src: string): Promise<string> {
  const known = clips.get(src);
  if (known) return known;
  const loading = fetch(src).then(async response => {
    if (!response.ok) throw new Error('clip');
    return URL.createObjectURL(await response.blob());
  }).catch(() => src);
  clips.set(src, loading);
  for (const old of [...clips.keys()].slice(0, -KEEP)) {
    void clips.get(old)!.then(url => { if (url !== old) URL.revokeObjectURL(url); });
    clips.delete(old);
  }
  return loading;
}

/** Waits for a clip, but never keeps the sound back for longer than `limit` milliseconds. */
export function talkingClipReady(src: string | undefined, limit = 5000): Promise<unknown> {
  if (!src) return Promise.resolve();
  return Promise.race([loadTalkingClip(src), new Promise(resolve => { setTimeout(resolve, limit); })]);
}

/** The address to play a clip from: undefined until it is loaded. */
export function useTalkingClip(src: string | undefined) {
  const [local, setLocal] = useState<{ src: string; url: string }>();
  useEffect(() => {
    if (!src) return;
    let current = true;
    void loadTalkingClip(src).then(url => { if (current) setLocal({ src, url }); });
    return () => { current = false; };
  }, [src]);
  return local && local.src === src ? local.url : undefined;
}
