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

describe('the digital human job API (board 28a draft)', () => {
  const calls: { url: string; init?: RequestInit }[] = [];
  beforeEach(() => {
    vi.resetModules();
    calls.length = 0;
    process.env.LIPSYNC_API_URL = 'https://dh.example.test/';
    process.env.LIPSYNC_API_KEY = 'test-key';
    process.env.LIPSYNC_POLL_MS = '1';
    process.env.S3_BUCKET = 'bucket';
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.LIPSYNC_API_URL;
    delete process.env.LIPSYNC_API_KEY;
  });

  const answer = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
  const input = { imageUrl: 'https://store/p.png', audioUrl: 'https://store/a.wav', language: 'zh', ref: 'r' };

  it('starts a job, waits for it and downloads the video', async () => {
    let queries = 0;
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, init });
      if (url.endsWith('/api/job/start')) return answer({ code: 200, data: { job_id: 'j1' } });
      if (url.includes('/api/job/query')) return answer({ code: 200, data: queries++ ? { status: 100, video_url: 'https://dh.example.test/v.mp4' } : { status: 40 } });
      return new Response(Buffer.alloc(4000));
    }));
    const { makeTalkingVideo, lipObject } = await import('@/lib/lipSync.server');
    const video = await makeTalkingVideo(input, new AbortController().signal);
    expect(video.length).toBe(4000);
    expect(calls[0].url).toBe('https://dh.example.test/api/job/start');
    expect((calls[0].init?.headers as Record<string, string>)['X-Service-Key']).toBe('test-key');
    expect(JSON.parse(String(calls[0].init?.body))).toMatchObject({ job_type: 'lipsync-photo', image_url: input.imageUrl, audio_url: input.audioUrl, audio_language: 'zh' });
    expect(calls.filter(call => call.url.includes('job_id=j1'))).toHaveLength(2);
    // A new portrait or a new narration clip is a new video.
    expect(lipObject(1, 'a.wav', 'p1').Key).not.toBe(lipObject(1, 'a.wav', 'p2').Key);
    expect(lipObject(1, 'a.wav', 'p1').Key).not.toBe(lipObject(1, 'b.wav', 'p1').Key);
    expect(lipObject(1, 'a.wav', 'p1').Key).toMatch(/^SmartPlay\/1\/lips\/[0-9a-f]{64}\.mp4$/);
  });

  it('fails when the job fails or the server refuses', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => url.endsWith('/api/job/start')
      ? answer({ code: 200, data: { job_id: 'j2' } }) : answer({ code: 200, data: { status: -100 } })));
    const { makeTalkingVideo } = await import('@/lib/lipSync.server');
    await expect(makeTalkingVideo(input, new AbortController().signal)).rejects.toThrow('Lip sync job failed');
    vi.stubGlobal('fetch', vi.fn(async () => answer({ code: 401 }, 401)));
    await expect(makeTalkingVideo(input, new AbortController().signal)).rejects.toThrow('Lip sync request failed (401)');
  });

  it('stays off without the service settings', async () => {
    delete process.env.LIPSYNC_API_URL;
    const { lipSyncConfigured, lipSyncStatus } = await import('@/lib/lipSync.server');
    expect(lipSyncConfigured()).toBe(false);
    expect(await lipSyncStatus(1, 'w')).toMatchObject({ available: false, total: 0 });
  });
});
