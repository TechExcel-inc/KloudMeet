'use client';

import { useEffect, useState } from 'react';
import { authFetch } from './kloudSession';
import { inspectReplayFrame } from './replayFrame';
import type { ShareShot } from './shareShot';

type Status = 'ready' | 'empty' | 'failed';
type Entry = { image: HTMLImageElement; pending: Promise<Status>; status?: Status };
const cache = new Map<string, Entry>();
const limit = 24;

async function inspect(image: HTMLImageElement, url: string, endpoint?: string): Promise<Status> {
  // Prefer a direct, browser-cacheable download. If the bucket disallows
  // CORS, read only this recording's authorized capture through the app.
  if (endpoint) image.crossOrigin = 'anonymous';
  image.src = url;
  try {
    await image.decode();
    return inspectReplayFrame(image) ? 'empty' : 'ready';
  } catch {
    if (!endpoint) return 'failed';
  }
  try {
    const response = await authFetch(endpoint, { signal: AbortSignal.timeout(5000) });
    if (!response.ok || !response.headers.get('content-type')?.startsWith('image/'))
      throw new Error();
    const objectUrl = URL.createObjectURL(await response.blob());
    try {
      image.src = objectUrl;
      await image.decode();
      return inspectReplayFrame(image) ? 'empty' : 'ready';
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  } catch {
    // A legacy server may only support display via the signed link.
    image.removeAttribute('crossorigin');
    image.src = url;
    return image.decode().then(
      () => 'ready' as const,
      () => 'failed' as const,
    );
  }
}

function preload(shot: Pick<ShareShot, 'id' | 'url'>, recordingKey?: string) {
  const { url, id } = shot;
  const hit = cache.get(url);
  if (hit) {
    cache.delete(url);
    cache.set(url, hit);
    return hit;
  }
  const endpoint =
    id && recordingKey && /^https?:\/\//i.test(url)
      ? '/api/recordings/' + encodeURIComponent(recordingKey) + '/shots/' + id + '?pixels=1'
      : undefined;
  const image = new Image();
  const entry: Entry = { image, pending: inspect(image, url, endpoint) };
  cache.set(url, entry);
  if (cache.size > limit) cache.delete(cache.keys().next().value!);
  void entry.pending.then((status) => {
    entry.status = status;
    // A missing upcoming image should not retry on every clock tick.
    if (status === 'failed')
      setTimeout(() => {
        if (cache.get(url) === entry) cache.delete(url);
      }, 30000);
  });
  return entry;
}

/** Never leave the last speaker's screen under a new sentence or annotation. */
export function useShotCache(
  active: ShareShot | null | undefined,
  upcoming: readonly ShareShot[],
  recordingKey?: string,
) {
  const [result, setResult] = useState<{ url: string; status: Status }>();
  const url = active?.url;
  const id = active?.id;
  useEffect(() => {
    if (!url) return;
    let cancelled = false;
    const entry = preload({ url, id }, recordingKey);
    const timer = window.setTimeout(() => {
      if (!cancelled) setResult({ url, status: 'failed' });
    }, 6500);
    void entry.pending.then((status) => {
      clearTimeout(timer);
      if (!cancelled) setResult({ url, status });
    });
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [url, id, recordingKey]);
  useEffect(() => {
    for (const shot of upcoming) if (shot.url) preload(shot, recordingKey);
  }, [upcoming, recordingKey]);
  if (!url) return 'none';
  return cache.get(url)?.status ?? (result?.url === url ? result.status : 'loading');
}

/** Keep the same quality decision for the script thumbnails and the stage.
 * Inspect only nearby sections, sharing the player's bounded decode cache. */
export function useRejectedShots(shots: readonly ShareShot[], recordingKey: string) {
  const [rejected, setRejected] = useState<ReadonlySet<string>>(() => new Set());
  useEffect(() => {
    let current = true;
    async function inspectNearby() {
      for (let i = 0; current && i < shots.length; i += 3) {
        await Promise.all(shots.slice(i, i + 3).map(async shot => {
          const status = await preload(shot, recordingKey).pending;
          if (current && status === 'empty') {
            setRejected(old => old.has(shot.url) ? old : new Set([...old, shot.url]));
          }
        }));
      }
    }
    void inspectNearby();
    return () => { current = false; };
  }, [shots, recordingKey]);
  return rejected;
}
