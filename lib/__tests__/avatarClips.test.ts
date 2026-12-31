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
import { dailyClips } from '@/lib/avatarClips.server';

const ref = 'c42-1700000000000-11111111-1111-4111-8111-111111111111';
const id = ref + '_YQ.jpg';
const url = 'https://meet.test/api/account/company/avatars/clips?accountId=42&id=' + id;
const say = (text: string, more = {}) => POST(new NextRequest(url, { method: 'POST', body: JSON.stringify({ kind: 'test', text, voice: 'marin', ...more }) }));

describe('talking clips of an avatar', () => {
  const running = new Set<string>();
  beforeEach(() => {
    files.clear();
    running.clear();
    files.set('portraits/company/42/' + id, 'photo');
    allowed.mockReset().mockResolvedValue([{ id: 42, name: 'Example' }]);
    configured.mockReset().mockReturnValue(true);
    render.mockReset().mockImplementation(async (job: string) => void running.add(job));
    status.mockReset().mockImplementation(async (job: string, write: { sections: { lip: { Key: string } }[] }) => {
      const { Key } = write.sections[0].lip;
      return { running: running.has(job), interrupted: false, faces: files.has(Key) ? { 0: 'https://store.test/' + Key } : {} };
    });
  });
  const finish = () => { for (const job of running) files.set(job.replace(/^avatar\//, ''), 'video'); running.clear(); };

  it('pays once for a line: asking again while it runs or after it is ready is free', async () => {
    expect(await (await GET(new NextRequest(url))).json()).toEqual({ available: true, sample: { state: 'none' }, test: { state: 'none' } });
    expect(render).not.toHaveBeenCalled();
    expect((await (await say('Hello')).json()).test).toEqual({ state: 'running', text: 'Hello', voice: 'marin' });
    await say('Hello');
    finish();
    expect((await (await say(' Hello ')).json()).test).toMatchObject({ state: 'ready', url: expect.any(String) });
    expect(render).toHaveBeenCalledTimes(1);
    expect((await (await GET(new NextRequest(url))).json()).test.state).toBe('ready');
    await say('Hello', { voice: 'cedar' });
    expect(render).toHaveBeenCalledTimes(2);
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
    expect((await say('x'.repeat(201))).status).toBe(400);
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
