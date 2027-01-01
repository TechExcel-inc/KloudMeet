import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { avatarPollDelay, lipStep, lipSyncEnabled } from '@/lib/lipSync';

const writing = vi.hoisted(() => vi.fn());
vi.mock('@/lib/db', () => ({ prisma: {
  recordingWriting: { findUnique: writing }, meeting: { findUnique: async () => null },
} }));
vi.mock('@/lib/replayScenes.server', () => ({ avatarSource: async () => ({ meetingId: 2 }) }));
vi.mock('@/lib/avatarPlay.server', () => ({
  planAvatars: vi.fn(), playImage: async () => ({ version: 'v1' }), signedPlayImage: async () => 'https://store/portrait.jpg',
}));
vi.mock('@/lib/smartPlayNarration.server', () => ({
  narrationObject: () => ({ Key: 'narration.wav' }), smartPlayNarration: async () => ({ url: 'https://store/a.wav' }),
}));
const send = vi.hoisted(() => vi.fn());
vi.mock('@/lib/objectStore', () => ({ storeClient: () => ({ send }) }));
vi.mock('@aws-sdk/s3-request-presigner', () => ({
  getSignedUrl: async (_client: unknown, command: { input: { Key: string } }) => 'https://signed.test/' + command.input.Key,
}));
vi.mock('@/lib/replaySpokenNames.server', () => ({ loadReplaySpokenNames: async () => (slide: { narration: string }) => slide.narration }));
vi.mock('@/lib/writingPortrait.server', () => ({ writingPortraitUrl: vi.fn() }));
vi.mock('@/lib/seekableClip.server', () => ({ seekableClip: async (video: Buffer) => video }));

describe('lip sync switch and timing', () => {
  const waiting = { available: true, enabled: true, total: 3, done: 1, failed: [], running: false };
  it('keeps checking delayed jobs, temporary errors and partially failed batches', () => {
    expect(avatarPollDelay(waiting, 0)).toBe(3000);
    expect(avatarPollDelay(waiting, 12)).toBe(30000);
    expect(avatarPollDelay(null, 2)).toBeGreaterThan(0);
    expect(avatarPollDelay({ ...waiting, failed: [1], running: true }, 12)).toBe(4000);
    expect(avatarPollDelay({ ...waiting, failed: [1] }, 3)).toBeGreaterThan(0);
  });

  it('stops polling finished, disabled, blocked or fully failed batches', () => {
    for (const change of [{ done: 3 }, { enabled: false }, { available: false }, { blocked: true }, { failed: [1, 2] }]) {
      expect(avatarPollDelay({ ...waiting, ...change }, 0)).toBe(0);
    }
  });

  it('is on unless the write turns it off', () => {
    expect(lipSyncEnabled({})).toBe(true);
    expect(lipSyncEnabled(null)).toBe(true);
    expect(lipSyncEnabled({ lipSyncOff: false })).toBe(true);
    expect(lipSyncEnabled({ lipSyncOff: true })).toBe(false);
  });

  it('corrects the video only when it drifts from the narration', () => {
    const step = (audio: number, video: number, playing = true, jump = 0.3) => lipStep(audio, video, 10, playing, jump);
    expect(step(5, 5)).toEqual({ speed: 1 });
    expect(step(5, 4.8).speed).toBeCloseTo(1.2);
    expect(step(5, 5.5)).toEqual({ hold: true, speed: 1 });
    expect(step(5, 2, true, 1.2)).toEqual({ jump: 6.2, speed: 1 });
    expect(step(5, 2, false, 1.2)).toEqual({ jump: 5, speed: 1 });
    expect(step(35, 2).jump).toBe(10);
    expect(step(NaN, 1)).toEqual({ speed: 1 });
  });
});

describe('a clip whose jumps are slow to land', () => {
  // Steps the player at 60 frames a second against a voice that never waits.
  const play = (jumpTakes: number, audio: number, video = 0) => {
    let landing = 0, jumpSeconds = 0.3, moved = 0;
    for (let i = 0; i < 60 * 5; i++) {
      audio += 1 / 60;
      if (landing > 0) { landing -= 1 / 60; if (landing <= 0) jumpSeconds = jumpTakes; continue; }
      const step = lipStep(audio, video, 60, true, jumpSeconds);
      if (step.jump !== undefined) { video = step.jump; landing = jumpTakes; }
      else if (!step.hold) { video += step.speed / 60; moved++; }
    }
    return { gap: Math.abs(audio - video), moved };
  };
  it('catches up and keeps talking instead of jumping for ever', () => {
    for (const takes of [0.05, 0.5, 1.3, 2]) {
      const { gap, moved } = play(takes, 2.5);
      expect(gap).toBeLessThan(0.16);
      expect(moved).toBeGreaterThan(30);
    }
  });
});

describe('the WaveSpeed InfiniteTalk client', () => {
  const calls: { url: string; init?: RequestInit }[] = [];
  beforeEach(() => {
    vi.resetModules();
    send.mockReset();
    writing.mockReset();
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
  const wav = Buffer.alloc(44 + 32000 * 12);
  wav.write('RIFF', 0); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(16000, 24); wav.writeUInt32LE(32000, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34);
  wav.write('data', 36); wav.writeUInt32LE(32000 * 12, 40);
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
    expect(server.lipObject(1, 'a.wav', 'p1', 5).Key).not.toBe(server.lipObject(1, 'a.wav', 'p1', 7).Key);
    expect(server.lipObject(1, 'a.wav', 'p1', 10).Key).toBe(server.lipObject(1, 'a.wav', 'p1').Key);
    expect(server.lipObject(1, 'a.wav', 'p1').Key).not.toBe(fast);
    expect(server.lipObject(1, 'a.wav', 'p1').Key).not.toBe(server.lipObject(1, 'a.wav', 'p2').Key);
    expect(server.lipObject(1, 'a.wav', 'p1').Key).not.toBe(server.lipObject(1, 'b.wav', 'p1').Key);
    expect(server.lipObject(1, 'a.wav', 'p1').Key).toMatch(/^SmartPlay\/1\/lips\/[0-9a-f]{64}\.mp4$/);
  });

  it('submits Smart Video at 720p even on Fast servers and keeps legacy playback separate', async () => {
    const { smartVideoPlan } = await import('../smartVideo');
    const server = await import('../lipSync.server');
    const slides = [{ kind: 'topic' as const, title: 'Planning', narration: 'Let us review.',
      speaker: 'Presenter', bullets: [], quote: null, importance: 3, startSec: 0, endSec: 20, seconds: 20 }];
    const plan = smartVideoPlan(slides, 'photo');
    const content = { version: 1, language: 'en', slides, ...plan };
    writing.mockResolvedValue({ status: 'READY', voice: 'cedar', content });
    const legacy = server.lipObject(82, 'narration.wav', 'photo:v1', plan.avatarPlan[0].seconds);
    const hd = server.lipObject(82, 'narration.wav', 'photo:v1', plan.avatarPlan[0].seconds, { model: '720p' });
    expect(hd.Key).not.toBe(legacy.Key);
    send.mockImplementation(async command => {
      if (command.constructor.name === 'HeadObjectCommand' && command.input.Key !== legacy.Key) throw { name: 'NotFound' };
      if (command.constructor.name === 'GetObjectCommand') throw { name: 'NoSuchKey' };
      return { ETag: 'revision' };
    });
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      if (url === input.audioUrl) return new Response(wav);
      if (init?.method === 'POST') { calls.push({ url, init }); return answer({ data: { id: 'hd' } }); }
      if (url.includes('/predictions/')) return answer({ data: { status: 'completed', outputs: ['https://cdn/v.mp4'] } });
      return new Response(Buffer.alloc(4000));
    }));
    await server.queueLipSync(82, 'hd');
    await server.queueLipSync(82, 'hd');
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe('https://api.wavespeed.ai/api/v3/wavespeed-ai/infinitetalk');
    expect(JSON.parse(String(calls[0].init?.body)).resolution).toBe('720p');
    expect((await server.lipSyncStatus(82, 'hd', true)).faces?.[0]).toContain(hd.Key);
    delete content.avatarPlan[0].resolution;
    expect((await server.lipSyncStatus(82, 'hd', true)).faces?.[0]).toContain(legacy.Key);
  });

  it('fails when the job fails or the key is refused', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => url.includes('/predictions/')
      ? answer({ data: { status: 'failed', error: 'no face' } }) : answer({ data: { id: 'p3' } })));
    const { makeTalkingVideo } = await import('@/lib/lipSync.server');
    await expect(makeTalkingVideo(input, new AbortController().signal)).rejects.toThrow('Lip sync job failed');
    vi.stubGlobal('fetch', vi.fn(async () => answer({ message: 'unauthorized' }, 401)));
    await expect(makeTalkingVideo(input, new AbortController().signal)).rejects.toThrow('Lip sync request failed (401)');
  });

  it('runs two sections concurrently, coalesces repeated text and reuses saved video', async () => {
    send.mockImplementation(async (command) => {
      if (command.constructor.name === 'HeadObjectCommand') throw { name: 'NotFound' };
      if (command.constructor.name === 'GetObjectCommand') throw { name: 'NoSuchKey' };
      return { ETag: 'revision' };
    });
    // The narration is a WAV: only its opening seconds go to WaveSpeed.
    const narration = Buffer.alloc(44 + 32000 * 12);
    narration.write('RIFF', 0); narration.writeUInt32LE(narration.length - 8, 4); narration.write('WAVEfmt ', 8);
    narration.writeUInt32LE(16, 16); narration.writeUInt16LE(1, 20); narration.writeUInt16LE(1, 22);
    narration.writeUInt32LE(16000, 24); narration.writeUInt32LE(32000, 28); narration.writeUInt16LE(2, 32); narration.writeUInt16LE(16, 34);
    narration.write('data', 36); narration.writeUInt32LE(32000 * 12, 40);
    let started = 0;
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.includes('infinitetalk-fast')) {
        const id = String(++started);
        await gate;
        return answer({ data: { id } });
      }
      if (url.includes('predictions')) return answer({ data: { status: 'completed', outputs: ['https://cdn/v.mp4'] } });
      if (url === input.audioUrl) return new Response(narration);
      return new Response(Buffer.alloc(4000));
    }));
    const { renderTalkingWrite, talkingStatus, lipObject } = await import('@/lib/lipSync.server');
    const write = { enabled: true, imageUrl: async () => input.imageUrl,
      sections: ['a', 'b', 'a', 'c'].map((key, index) => ({
        index, lip: lipObject(18, key, 'photo'), audioUrl: async () => input.audioUrl,
      })) };
    const first = renderTalkingWrite('18/test', write);
    expect(renderTalkingWrite('18/test', write)).toBe(first);
    await vi.waitFor(() => expect(started).toBe(2));
    const progress = await talkingStatus('18/test', write);
    expect(progress).toMatchObject({ running: true, total: 4, done: 0, startedAt: expect.any(Number) });
    expect(progress.batchPercent).toBeGreaterThan(0);
    expect(progress.batchPercent).toBeLessThan(20);
    expect((await talkingStatus('18/test', write)).startedAt).toBe(progress.startedAt);
    release();
    await first;
    await renderTalkingWrite('18/test', write);
    expect(started).toBe(3);
    expect(await talkingStatus('18/test', write)).toMatchObject({ total: 4, done: 4, running: false, failed: [] });
    const saved = send.mock.calls.map(([command]) => command.input as { Key?: string; Body?: Uint8Array })
      .filter(item => item.Key?.endsWith('-audio.wav'));
    expect(saved.length).toBeGreaterThan(0);
    expect(saved.every(item => item.Body?.length === 44 + 32000 * 10)).toBe(true);
  });

  describe('after a restart', () => {
    const note = (id: string, at = Date.now()) => ({ Body: { transformToString: async () => JSON.stringify({ id, at }) } });
    const write = (lip: { Bucket: string; Key: string }) => ({ enabled: true, imageUrl: async () => input.imageUrl,
      sections: [{ index: 0, lip, audioUrl: async () => input.audioUrl }] });

    it.each(['storage', 'download', 'authorization', 'occupied', 'unknown'])('does not rebill after %s problems', async reason => {
      const server = await import('@/lib/lipSync.server');
      const lip = server.lipObject(24, reason, 'photo');
      const id = '24/' + reason;
      send.mockImplementation(async command => {
        if (command.constructor.name === 'HeadObjectCommand') throw { name: 'NotFound' };
        if (command.constructor.name === 'GetObjectCommand') {
          if (reason === 'storage') throw Error('S3 unavailable');
          if (reason === 'occupied') throw { name: 'NoSuchKey' };
          if (reason === 'unknown') return { Body: { transformToString: async () =>
            JSON.stringify({ reservation: 'pending', at: Date.now() - 120000 }) } };
          return { ...note('previous'), ETag: 'old' };
        }
        if (command.input.IfNoneMatch === '*') throw { $metadata: { httpStatusCode: 412 } };
        return {};
      });
      const fetcher = vi.fn(async (url: string) => {
        if (url === input.audioUrl) return new Response(wav);
        if (url.includes('predictions')) return reason === 'authorization' ? answer({}, 401)
          : answer({ data: { status: 'completed', outputs: ['https://cdn/prior.mp4'] } });
        return answer({}, 503);
      });
      vi.stubGlobal('fetch', fetcher);
      await server.renderTalkingWrite(id, write(lip), true);
      expect(fetcher.mock.calls.some(([url]) => url.includes('infinitetalk-fast'))).toBe(false);
      if (reason === 'unknown') expect(await server.talkingStatus(id, write(lip))).toMatchObject({ phase: 'uncertain', running: false });
      if (reason === 'occupied') expect(send.mock.calls.some(([c]) => c.input.IfNoneMatch === '*')).toBe(true);
    });

    it('replaces a confirmed failure only on explicit retry with the matching receipt version', async () => {
      const server = await import('@/lib/lipSync.server');
      const lip = server.lipObject(25, 'retry', 'photo');
      send.mockImplementation(async command => {
        if (command.constructor.name === 'HeadObjectCommand') throw { name: 'NotFound' };
        if (command.constructor.name === 'GetObjectCommand') return { ...note('previous'), ETag: 'old' };
        return { ETag: 'claim' };
      });
      const fetcher = vi.fn(async (url: string) => {
        if (url === input.audioUrl) return new Response(wav);
        if (url.includes('predictions')) return answer({ data: { status: 'failed' } });
        return answer({}, 401);
      });
      vi.stubGlobal('fetch', fetcher);
      await server.renderTalkingWrite('25/retry', write(lip));
      expect(fetcher).toHaveBeenCalledTimes(1);
      await server.renderTalkingWrite('25/retry', write(lip), true);
      expect(fetcher.mock.calls.filter(([url]) => url.includes('infinitetalk-fast'))).toHaveLength(1);
      expect(send.mock.calls.some(([c]) => c.input.IfMatch === 'old')).toBe(true);
      expect(send.mock.calls.some(([c]) => c.constructor.name === 'DeleteObjectCommand' && c.input.IfMatch === 'claim')).toBe(true);
    });

    it('keeps the reservation on an ambiguous submit, even after manual retry', async () => {
      const server = await import('@/lib/lipSync.server');
      const lip = server.lipObject(27, 'timeout', 'photo');
      const id = '27/timeout';
      let reservation: string | undefined;
      send.mockImplementation(async command => {
        if (command.constructor.name === 'HeadObjectCommand') throw { name: 'NotFound' };
        if (command.constructor.name === 'GetObjectCommand') {
          if (!reservation) throw { name: 'NoSuchKey' };
          return { Body: { transformToString: async () => reservation }, ETag: 'held' };
        }
        if (command.input.IfNoneMatch) reservation = command.input.Body;
        if (command.constructor.name === 'DeleteObjectCommand') reservation = undefined;
        return { ETag: 'held' };
      });
      const fetcher = vi.fn(async (url: string) => {
        if (url === input.audioUrl) return new Response(wav);
        throw Error('Connection lost after submit');
      });
      vi.stubGlobal('fetch', fetcher);
      await server.renderTalkingWrite(id, write(lip));
      expect(reservation).toBeTruthy();
      await server.renderTalkingWrite(id, write(lip), true);
      expect(fetcher.mock.calls.filter(([url]) => url.includes('infinitetalk-fast'))).toHaveLength(1);
    });

    it('notes a billed job beside its video', async () => {
      send.mockImplementation(async (command) => {
        if (command.constructor.name === 'HeadObjectCommand') throw { name: 'NotFound' };
        if (command.constructor.name === 'GetObjectCommand') throw { name: 'NoSuchKey' };
        return { ETag: 'revision' };
      });
      vi.stubGlobal('fetch', vi.fn(async (url: string) => {
        if (url.includes('infinitetalk-fast')) return answer({ data: { id: 'job-7' } });
        if (url.includes('predictions')) return answer({ data: { status: 'completed', outputs: ['https://cdn/v.mp4'] } });
        if (url === input.audioUrl) return new Response(wav);
        return new Response(Buffer.alloc(4000));
      }));
      const { renderTalkingWrite, lipObject } = await import('@/lib/lipSync.server');
      const lip = lipObject(18, 'note', 'photo');
      await renderTalkingWrite('18/note', write(lip));
      const saved = send.mock.calls.filter(([command]) => command.constructor.name === 'PutObjectCommand')
        .map(([command]) => command.input as { Key?: string; Body?: unknown });
      const job = saved.find(item => item.Key === lip.Key.replace('.mp4', '.job.json') && JSON.parse(String(item.Body)).id);
      expect(JSON.parse(String(job?.Body))).toMatchObject({ id: 'job-7' });
      expect(job).toMatchObject({ IfMatch: 'revision' });
      expect(send.mock.calls.some(([c]) => c.constructor.name === 'DeleteObjectCommand' &&
        c.input.Key === job?.Key && c.input.IfMatch === 'revision')).toBe(true);
      expect(saved.some(item => item.Key === lip.Key)).toBe(true);
    });

    it('picks up the noted job instead of paying again, and opening reports it', async () => {
      send.mockImplementation(async (command) => {
        if (command.constructor.name === 'HeadObjectCommand') throw { name: 'NotFound' };
        if (command.constructor.name === 'GetObjectCommand') return note('job-8');
        return {};
      });
      const fetched = vi.fn(async (url: string) => {
        if (url.includes('predictions/job-8')) return answer({ data: { status: 'completed', outputs: ['https://cdn/v.mp4'] } });
        return new Response(Buffer.alloc(4000));
      });
      vi.stubGlobal('fetch', fetched);
      const { renderTalkingWrite, talkingStatus, lipObject } = await import('@/lib/lipSync.server');
      const lip = lipObject(18, 'resume', 'photo');
      expect(await talkingStatus('18/resume', write(lip))).toMatchObject({ interrupted: true, running: false, done: 0 });
      await renderTalkingWrite('18/resume', write(lip), false, true);
      expect(fetched.mock.calls.some(([url]) => String(url).includes('infinitetalk-fast'))).toBe(false);
      expect(send.mock.calls.some(([command]) => (command.input as { Key?: string }).Key === lip.Key)).toBe(true);
    });

    it('resuming without a note, or with an old one, submits nothing', async () => {
      for (const reply of [() => { throw { name: 'NoSuchKey' }; }, () => note('job-9', Date.now() - 7 * 3600_000)]) {
        send.mockReset();
        send.mockImplementation(async (command) => {
          if (command.constructor.name === 'HeadObjectCommand') throw { name: 'NotFound' };
          if (command.constructor.name === 'GetObjectCommand') return reply();
          return {};
        });
        const fetched = vi.fn(async () => new Response(Buffer.alloc(4000)));
        vi.stubGlobal('fetch', fetched);
        const { renderTalkingWrite, talkingStatus, lipObject } = await import('@/lib/lipSync.server');
        const lip = lipObject(18, 'none', 'photo');
        expect((await talkingStatus('18/none', write(lip))).interrupted).toBeUndefined();
        await renderTalkingWrite('18/none', write(lip), false, true);
        expect(fetched).not.toHaveBeenCalled();
      }
    });
  });

  it('stays off without a WaveSpeed key', async () => {
    delete process.env.WAVESPEED_API_KEY;
    const { lipSyncConfigured, lipSyncStatus } = await import('@/lib/lipSync.server');
    expect(lipSyncConfigured()).toBe(false);
    expect(await lipSyncStatus(1, 'w')).toMatchObject({ available: false, total: 0 });
  });
});
