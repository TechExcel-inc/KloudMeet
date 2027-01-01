import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { ListObjectsV2Command, PutObjectCommand } from '@aws-sdk/client-s3';

const files = vi.hoisted(() => {
  process.env.S3_BUCKET = 'bucket';
  return new Map<string, string>();
});
const render = vi.hoisted(() => vi.fn());
const status = vi.hoisted(() => vi.fn());
const configured = vi.hoisted(() => vi.fn());
const allowed = vi.hoisted(() => vi.fn());
vi.mock('@/lib/objectStore', () => ({ storeClient: () => ({ send: async (command: { input: { Key: string; Prefix: string; Body: string } }) => {
  const { Key, Prefix, Body } = command.input;
  if (command instanceof ListObjectsV2Command) return { Contents: [...files.keys()].filter(key => key.startsWith(Prefix)).map(name => ({ Key: name })) };
  if (command instanceof PutObjectCommand) { files.set(Key, Body); return {}; }
  if (!files.has(Key)) throw Object.assign(new Error(), { name: 'NoSuchKey' });
  return { Body: { transformToString: async () => files.get(Key) } };
} }) }));
vi.mock('@aws-sdk/s3-request-presigner', () => ({
  getSignedUrl: async (_: unknown, command: { input: { Key: string } }) => 'https://store.test/' + command.input.Key,
}));
vi.mock('@/lib/lipSync.server', () => ({ lipSyncConfigured: configured, lipSyncModel: () => 'model', renderTalkingWrite: render, talkingStatus: status }));
vi.mock('@/lib/smartPlayNarration.server', () => ({ synthesize: vi.fn() }));
vi.mock('@/lib/writingPortrait.server', () => ({ portraitPrefix: (id: number) => `portraits/company/${id}/` }));
vi.mock('@/lib/portraitAccess.server', () => ({
  allowedCompanies: allowed, error: (code: string, code2 = 400) => Response.json({ error: code }, { status: code2 }),
}));
import { GET, POST } from '@/app/api/account/company/avatars/clips/route';
import { synthesize } from '@/lib/smartPlayNarration.server';
import { pcmToWav } from '@/lib/wav';
import { autoFrames } from '@/lib/portraits';
import { dailyClips } from '@/lib/avatarClips.server';

const ref = 'c42-1700000000000-11111111-1111-4111-8111-111111111111';
const details = 'portraits/company/42/' + ref + '.json';
const id = ref + '_YQ.jpg';
const url = 'https://meet.test/api/account/company/avatars/clips?accountId=42&id=' + id;
const say = (text: string, more = {}) => POST(new NextRequest(url, { method: 'POST', body: JSON.stringify({ kind: 'test', text, voice: 'marin', ...more }) }));

describe('talking clips of an avatar', () => {
  const running = new Set<string>();
  beforeEach(() => {
    files.clear();
    running.clear();
    files.set('portraits/company/42/' + id, 'photo');
    files.set(details, JSON.stringify({ sex: 'female', frames: autoFrames(1600, 1200) }));
    allowed.mockReset().mockResolvedValue([{ id: 42, name: 'Example' }]);
    configured.mockReset().mockReturnValue(true);
    render.mockReset().mockImplementation(async (job: string) => void running.add(job));
    status.mockReset().mockImplementation(async (job: string, write: { sections: { lip: { Key: string } }[] }) => {
      const { Key } = write.sections[0].lip;
      return { running: running.has(job), interrupted: false, faces: files.has(Key) ? { 0: 'https://store.test/' + Key } : {} };
    });
  });
  const finish = () => { for (const job of running) files.set(job.replace(/^avatar\//, ''), 'video'); running.clear(); };

  it('returns the render stage and original start time on a later poll', async () => {
    await say('Hello');
    const progress = { phase: 'generating', startedAt: Date.now() - 12000 };
    status.mockResolvedValueOnce({ running: true, faces: {}, ...progress });
    expect((await (await GET(new NextRequest(url))).json()).test).toMatchObject({ state: 'running', ...progress });
  });

  it('pays once for a line: asking again while it runs or after it is ready is free', async () => {
    expect(await (await GET(new NextRequest(url))).json()).toEqual({ available: true, sample: { state: 'none' }, test: { state: 'none' } });
    expect(render).not.toHaveBeenCalled();
    expect((await (await say('Hello')).json()).test).toEqual({ state: 'running', text: 'Hello', voice: 'marin', maxSeconds: 30 });
    await say('Hello');
    finish();
    expect((await (await say(' Hello ')).json()).test).toMatchObject({ state: 'ready', url: expect.any(String) });
    expect(render).toHaveBeenCalledTimes(1);
    expect((await (await GET(new NextRequest(url))).json()).test.state).toBe('ready');
    await say('Hello', { voice: 'coral' });
    expect(render).toHaveBeenCalledTimes(2);
  });

  it.each([17, 30, 38])('sends up to 30 seconds of a %i-second sample without the opening cut', async seconds => {
    vi.mocked(synthesize).mockResolvedValueOnce(pcmToWav(Buffer.alloc(48000 * seconds), 24000));
    expect((await say('Testing the sample duration. '.repeat(12))).status).toBe(200);
    const section = render.mock.calls[0][1].sections[0];
    expect(section.whole).toBe(true);
    await section.audioUrl();
    const wav = [...files].find(([key]) => key.endsWith('-voice.wav'))![1];
    expect(wav.length).toBe(44 + 48000 * Math.min(seconds, 30));
  });

  it('applies the company voice catalog before starting a job', async () => {
    files.set('portraits/company/42/avatar-voices.json', JSON.stringify({ female: ['coral'], male: ['cedar', 'alloy'] }));
    expect((await say('Hello')).status).toBe(400);
    expect(render).not.toHaveBeenCalled();
    expect((await say('Hi', { voice: 'coral' })).status).toBe(200);
  });

  it('rejects incompatible or unset voices before starting any job', async () => {
    for (const voice of ['alloy', 'cedar', 'ash', 'ballad', 'echo', 'verse']) {
      expect((await say('你好', { voice, language: 'zh' })).status).toBe(400);
    }
    files.set(details, '{}');
    expect((await say('Hi')).status).toBe(400);
    files.set(details, JSON.stringify({ sex: 'male' }));
    expect((await say('Hi')).status).toBe(400);
    expect(render).not.toHaveBeenCalled();
    expect((await say('Hi', { voice: 'cedar' })).status).toBe(200);
  });

  it('saves five named clips per layout, retaining the crop and video across new jobs', async () => {
    await say('Hello');
    finish();
    const read = async () => (await GET(new NextRequest(url))).json();
    const { token } = (await read()).test;
    const save = (layout: string, name: string, key = token) => say('', { action: 'save', layout, name, token: key });
    expect((await save('half', 'invalid', 'other.mp4')).status).toBe(400);
    expect((await save('unknown', 'test')).status).toBe(400);
    expect((await save('half', '  ')).status).toBe(400);
    const layouts = ['half', 'full', 'window'];
    for (const name of ['A', 'B', 'C', 'D', 'E']) {
      if (name !== 'A') { await say('Hello ' + name); finish(); }
      const current = (await read()).test.token;
      for (const layout of layouts) expect((await save(layout, name, current)).status).toBe(200);
      expect((await read()).test.savedIds).toHaveLength(3);
      expect(await (await save('half', 'Another name', current)).json()).toEqual({ error: 'alreadySaved' });
    }
    for (const layout of layouts) expect(await (await save(layout, 'F', 'new.mp4')).json()).toEqual({ error: 'full' });
    expect(render).toHaveBeenCalledTimes(5);
    await say('Next');
    const { saved } = await read();
    expect(saved).toHaveLength(15);
    expect(saved[0]).toMatchObject({ name: 'A', language: 'en', voice: 'marin', layout: 'half', frame: autoFrames(1600, 1200).half });
    expect(saved[0].url).toContain(token);
    expect((await say('', { action: 'remove', layout: 'half', sampleId: saved[0].id })).status).toBe(200);
    expect((await read()).saved).toHaveLength(14);
  });

  it('persists the speech language independently of the UI and validates it before rendering', async () => {
    expect((await say('Hello', { language: 'bad' })).status).toBe(400);
    expect(render).not.toHaveBeenCalled();
    await say('你好', { language: 'zh' });
    finish();
    const { test } = await (await GET(new NextRequest(url))).json();
    const saved = await say('', { action: 'save', layout: 'half', name: 'Greeting', token: test.token });
    expect((await saved.json()).saved[0]).toMatchObject({ voice: 'marin', language: 'zh' });
    expect(render).toHaveBeenCalledTimes(1);
  });

  it('stops new clips at the daily limit but still plays finished ones', async () => {
    await say('First');
    finish();
    for (let i = 1; i < dailyClips; i++) expect((await say('Line ' + i)).status).toBe(200);
    expect((await say('One more')).status).toBe(429);
    expect(render).toHaveBeenCalledTimes(dailyClips);
    expect((await say('First')).status).toBe(200);
  });

  it('checks the company, the avatar, the line and the voice before paying', async () => {
    expect((await say('')).status).toBe(400);
    expect((await say('x'.repeat(801))).status).toBe(400);
    expect((await say('Hi', { voice: 'nobody' })).status).toBe(400);
    expect((await say('Hi', { kind: 'other' })).status).toBe(400);
    files.clear();
    expect((await say('Hi')).status).toBe(404);
    configured.mockReturnValue(false);
    expect((await say('Hi')).status).toBe(503);
    expect((await (await GET(new NextRequest(url))).json()).available).toBe(false);
    allowed.mockResolvedValue([{ id: 7, name: 'Other' }]);
    expect((await say('Hi')).status).toBe(403);
    expect(render).not.toHaveBeenCalled();
  });
});
