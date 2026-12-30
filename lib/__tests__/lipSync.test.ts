import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { lipDrift, lipSyncEnabled } from '@/lib/lipSync';

vi.mock('@/lib/db', () => ({ prisma: {} }));
vi.mock('@/lib/objectStore', () => ({ storeClient: () => ({ send: vi.fn() }) }));
vi.mock('@/lib/replaySpokenNames.server', () => ({ loadReplaySpokenNames: vi.fn() }));
vi.mock('@/lib/writingPortrait.server', () => ({ writingPortraitUrl: vi.fn() }));

describe('lip sync switch and timing', () => {
  it('is on unless the write turns it off', () => {
    expect(lipSyncEnabled({})).toBe(true);
    expect(lipSyncEnabled(null)).toBe(true);
    expect(lipSyncEnabled({ lipSyncOff: false })).toBe(true);
    expect(lipSyncEnabled({ lipSyncOff: true })).toBe(false);
  });

  it('corrects the video only when it drifts from the narration', () => {
    expect(lipDrift(10, 10.1, 30)).toBeNull();
    expect(lipDrift(10, 12, 30)).toBe(10);
    expect(lipDrift(35, 20, 30)).toBe(30);
    expect(lipDrift(NaN, 1, 30)).toBeNull();
  });
});

describe('the WaveSpeed InfiniteTalk client', () => {
  const calls: { url: string; init?: RequestInit }[] = [];
  beforeEach(() => {
    vi.resetModules();
    calls.length = 0;
    process.env.WAVESPEED_API_KEY = 'test-key';
    process.env.LIPSYNC_POLL_MS = '1';
    process.env.S3_BUCKET = 'bucket';
    delete process.env.LIPSYNC_MODEL;
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.WAVESPEED_API_KEY;
    delete process.env.LIPSYNC_MODEL;
  });

  const answer = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
  const input = { imageUrl: 'https://store/p.png', audioUrl: 'https://store/a.wav' };

  it('submits to InfiniteTalk Fast, waits through busy answers and downloads the video', async () => {
    let queries = 0;
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, init });
      if (url.endsWith('/wavespeed-ai/infinitetalk-fast')) return answer({ code: 200, data: { id: 'p1', status: 'created', outputs: [] } });
      if (url.includes('/predictions/p1/result')) {
        queries++;
        if (queries === 1) return answer({}, 429);
        if (queries === 2) return answer({ code: 200, data: { status: 'processing', outputs: [] } });
        return answer({ code: 200, data: { status: 'completed', outputs: ['https://cdn.wavespeed.test/v.mp4'] } });
      }
      return new Response(Buffer.alloc(4000));
    }));
    const { makeTalkingVideo } = await import('@/lib/lipSync.server');
    const video = await makeTalkingVideo(input, new AbortController().signal);
    expect(video.length).toBe(4000);
    expect(calls[0].url).toBe('https://api.wavespeed.ai/api/v3/wavespeed-ai/infinitetalk-fast');
    expect((calls[0].init?.headers as Record<string, string>).Authorization).toBe('Bearer test-key');
    expect(JSON.parse(String(calls[0].init?.body))).toEqual({ image: input.imageUrl, audio: input.audioUrl });
    expect(calls.filter(call => call.url.endsWith('/wavespeed-ai/infinitetalk-fast'))).toHaveLength(1);
    expect(queries).toBe(3);
  });

  it('uses InfiniteTalk with a resolution when set, and a new model makes new videos', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, init });
      return url.includes('/predictions/') ? answer({ data: { status: 'completed', outputs: ['https://cdn/v.mp4'] } })
        : url.startsWith('https://api.') ? answer({ data: { id: 'p2' } }) : new Response(Buffer.alloc(2000));
    }));
    const fast = (await import('@/lib/lipSync.server')).lipObject(1, 'a.wav', 'p1').Key;
    vi.resetModules();
    process.env.LIPSYNC_MODEL = '720p';
    const server = await import('@/lib/lipSync.server');
    await server.makeTalkingVideo(input, new AbortController().signal);
    expect(calls[0].url).toBe('https://api.wavespeed.ai/api/v3/wavespeed-ai/infinitetalk');
    expect(JSON.parse(String(calls[0].init?.body))).toMatchObject({ resolution: '720p' });
    expect(server.lipObject(1, 'a.wav', 'p1').Key).not.toBe(fast);
    expect(server.lipObject(1, 'a.wav', 'p1').Key).not.toBe(server.lipObject(1, 'a.wav', 'p2').Key);
    expect(server.lipObject(1, 'a.wav', 'p1').Key).not.toBe(server.lipObject(1, 'b.wav', 'p1').Key);
    expect(server.lipObject(1, 'a.wav', 'p1').Key).toMatch(/^SmartPlay\/1\/lips\/[0-9a-f]{64}\.mp4$/);
  });

  it('fails when the job fails or the key is refused', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => url.includes('/predictions/')
      ? answer({ data: { status: 'failed', error: 'no face' } }) : answer({ data: { id: 'p3' } })));
    const { makeTalkingVideo } = await import('@/lib/lipSync.server');
    await expect(makeTalkingVideo(input, new AbortController().signal)).rejects.toThrow('Lip sync job failed');
    vi.stubGlobal('fetch', vi.fn(async () => answer({ message: 'unauthorized' }, 401)));
    await expect(makeTalkingVideo(input, new AbortController().signal)).rejects.toThrow('Lip sync request failed (401)');
  });

  it('stays off without a WaveSpeed key', async () => {
    delete process.env.WAVESPEED_API_KEY;
    const { lipSyncConfigured, lipSyncStatus } = await import('@/lib/lipSync.server');
    expect(lipSyncConfigured()).toBe(false);
    expect(await lipSyncStatus(1, 'w')).toMatchObject({ available: false, total: 0 });
  });
});
