import { afterEach, beforeEach, expect, test, vi } from 'vitest';

let made = 0;
const revoked: string[] = [];

beforeEach(() => {
  vi.resetModules();
  made = 0;
  revoked.length = 0;
  vi.spyOn(URL, 'createObjectURL').mockImplementation(() => 'blob:' + ++made);
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(url => { revoked.push(url); });
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers(); });

test('loads a clip once and plays it from memory', async () => {
  const get = vi.fn(async () => new Response('video'));
  vi.stubGlobal('fetch', get);
  const { loadTalkingClip } = await import('@/lib/talkingClip');
  expect(await Promise.all([loadTalkingClip('https://a/1.mp4'), loadTalkingClip('https://a/1.mp4')])).toEqual(['blob:1', 'blob:1']);
  expect(get).toHaveBeenCalledTimes(1);
});

test('falls back to the clip itself when it cannot be read', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 403 })));
  const { loadTalkingClip } = await import('@/lib/talkingClip');
  expect(await loadTalkingClip('https://a/1.mp4')).toBe('https://a/1.mp4');
});

test('keeps only the latest clips in memory', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response('video')));
  const { loadTalkingClip } = await import('@/lib/talkingClip');
  for (let i = 0; i < 10; i++) await loadTalkingClip('https://a/' + i + '.mp4');
  await Promise.resolve();
  expect(revoked).toEqual(['blob:1', 'blob:2']);
});

test('a slow clip does not hold the sound back for long', async () => {
  vi.useFakeTimers();
  vi.stubGlobal('fetch', vi.fn(() => new Promise(() => undefined)));
  const { talkingClipReady } = await import('@/lib/talkingClip');
  let ready = false;
  void talkingClipReady('https://a/1.mp4', 5000).then(() => { ready = true; });
  await vi.advanceTimersByTimeAsync(4900);
  expect(ready).toBe(false);
  await vi.advanceTimersByTimeAsync(200);
  expect(ready).toBe(true);
});
