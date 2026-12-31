import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GetObjectCommand, HeadObjectCommand, ListObjectsV2Command, PutObjectCommand } from '@aws-sdk/client-s3';
import sharp from 'sharp';

const files = vi.hoisted(() => {
  process.env.S3_BUCKET = 'bucket';
  return new Map<string, { Body: Buffer; Metadata?: Record<string, string> }>();
});
const row = vi.hoisted(() => ({ findUnique: vi.fn(), updateMany: vi.fn() }));
vi.mock('@/lib/db', () => ({ prisma: { recordingWriting: row, meeting: { findUnique: async () => ({ createdByMemberId: 1 }) } } }));
vi.mock('@/lib/replayScenes.server', () => ({ avatarSource: async () => ({ id: 1, meetingId: 2 }) }));
vi.mock('@/lib/replaySpokenNames.server', () => ({ loadReplaySpokenNames: async () => (slide: { narration: string }) => slide.narration }));
vi.mock('@/lib/meetingSummaryServer', () => ({ callSummaryAI: vi.fn() }));
vi.mock('@/lib/objectStore', () => ({ storeClient: () => ({ send: async (command: { input: { Key: string; Prefix: string; Body: Buffer | string; Metadata?: Record<string, string> } }) => {
  const { Key, Prefix, Body, Metadata } = command.input;
  if (command instanceof ListObjectsV2Command) return { Contents: [...files.keys()].filter(key => key.startsWith(Prefix)).map(name => ({ Key: name })) };
  if (command instanceof PutObjectCommand) { files.set(Key, { Body: Buffer.from(Body), Metadata }); return {}; }
  const file = files.get(Key);
  if (!file) throw Object.assign(new Error(), { name: command instanceof HeadObjectCommand ? 'NotFound' : 'NoSuchKey', $metadata: { httpStatusCode: 404 } });
  if (command instanceof GetObjectCommand) return { Body: { transformToString: async () => file.Body.toString(), transformToByteArray: async () => file.Body } };
  return { ETag: String(file.Body.length), Metadata: file.Metadata };
} }) }));
vi.mock('@aws-sdk/s3-request-presigner', () => ({
  getSignedUrl: async (_: unknown, command: { input: { Key: string } }) => 'https://store.test/' + command.input.Key,
}));
import { callSummaryAI } from '@/lib/meetingSummaryServer';
import { chooseMoments, planAvatars, playAvatars, playImage } from '@/lib/avatarPlay.server';
import { lipSyncStatus, savePortraitFace } from '@/lib/lipSync.server';
import { avatarKeys, clipPrefix } from '@/lib/portraitStore.server';

const ref = 'c42-1700000000000-11111111-1111-4111-8111-111111111111';
const id = ref + '_YQ.jpg';
const keys = avatarKeys(42, id);
const photo = (width: number, height: number) => sharp({ create: { width, height, channels: 3, background: '#888' } }).jpeg().toBuffer();
const frame = { left: .25, top: 0, width: .5, height: .5 };
const prince = { key: 'member:1', name: 'Prince', ref };
const slides = [0, 1, 2].map(i => ({ kind: 'topic', bullets: [], seconds: 10, title: 'T' + i, narration: 'We ship on Friday. Then we rest. Part ' + i, startSec: 0, endSec: 1, attribution: { key: i === 1 ? 'member:2' : 'member:1', name: 'x' } }));
const presentation = { version: 1, title: 'T', language: 'en', slides } as never;

describe('the picture an avatar plays with', () => {
  beforeEach(() => files.clear());
  it('sends viewers only the framed part, made once per framing', async () => {
    files.set(keys.shown, { Body: await photo(400, 400) });
    files.set(keys.photo, { Body: await photo(2000, 2000) });
    files.set(keys.details, { Body: Buffer.from(JSON.stringify({ frames: { window: frame, half: frame, full: frame } })) });
    const first = (await playImage(ref))!;
    expect(first.Key.startsWith(clipPrefix(42, ref))).toBe(true);
    const made = files.get(first.Key)!;
    expect(await sharp(made.Body).metadata()).toMatchObject({ width: 1000, height: 1000 });
    expect(first.frames.full).toEqual({ left: 0, top: 0, width: 1, height: 1 });
    made.Body = Buffer.from('kept');
    expect(await playImage(ref)).toEqual(first);
    expect(files.get(first.Key)!.Body.toString()).toBe('kept');
  });
  it('plays an avatar from before framing, says where it is too small, and leaves a deleted one out', async () => {
    files.set(keys.shown, { Body: await photo(300, 400) });
    const old = (await playImage(ref))!;
    expect(old.soft).toContain('full');
    const gone = 'c42-1700000000001-11111111-1111-4111-8111-111111111111';
    expect(await playImage(gone)).toBeNull();
    expect(await playImage('not-an-avatar')).toBeNull();
    const pictures = await playAvatars([{ index: 0, use: 'full', key: 'member:1' }, { index: 1, use: 'full', key: 'b' }], [prince, { key: 'b', name: 'B', ref: gone }]);
    expect(Object.keys(pictures)).toEqual([ref]);
    expect(JSON.stringify(pictures)).not.toContain('Prince');
  });
});

describe('AI choosing the moments', () => {
  beforeEach(() => { row.findUnique.mockReset(); row.updateMany.mockReset().mockResolvedValue({ count: 1 }); vi.mocked(callSummaryAI).mockReset(); });
  const answer = (raw: unknown) => vi.fn().mockResolvedValue({ raw, model: 'm', fallbackReason: null });
  it('offers it only the sections of people who are on', async () => {
    const call = answer({ moments: [{ index: 2, use: 'half', line: 'We ship on Friday.' }, { index: 1, use: 'half' }] });
    expect(await chooseMoments(presentation, [prince], call)).toEqual([{ index: 2, use: 'half', key: 'member:1', line: 'We ship on Friday.' }]);
    expect(JSON.parse(call.mock.calls[0][1]).sections.map((item: { index: number }) => item.index)).toEqual([0, 2]);
    const quiet = answer({});
    expect(await chooseMoments(presentation, [{ ...prince, key: 'member:3', name: 'Z' }], quiet)).toBeNull();
    expect(quiet).not.toHaveBeenCalled();
  });
  it('saves a plan once, and leaves the plain rules in place when AI fails', async () => {
    const content = { ...(presentation as object), avatars: [prince] };
    row.findUnique.mockResolvedValue({ status: 'READY', content });
    vi.mocked(callSummaryAI).mockRejectedValueOnce(new Error('down'));
    await planAvatars(1, 'w');
    expect(row.updateMany).not.toHaveBeenCalled();
    vi.mocked(callSummaryAI).mockResolvedValue({ raw: { moments: [{ index: 0, use: 'full' }] } } as never);
    await planAvatars(1, 'w');
    expect(row.updateMany.mock.calls[0][0]).toMatchObject({ where: { content: { equals: content } }, data: { content: { avatarPlan: [{ index: 0, use: 'full', key: 'member:1' }] } } });
    row.findUnique.mockResolvedValue({ status: 'READY', content: { ...content, avatarPlan: [] } });
    await planAvatars(1, 'w');
    expect(callSummaryAI).toHaveBeenCalledTimes(2);
  });
});

describe('lip sync for several speakers', () => {
  const will = { key: 'member:2', name: 'Will', ref, still: 'side' };
  const write = (avatars: object[]) => row.findUnique.mockResolvedValue({ status: 'READY', content: { ...(presentation as object), slides: [...slides, ...slides], avatars, avatarPlan: [{ index: 0, use: 'full' }, { index: 1, use: 'half' }] } });
  beforeEach(async () => {
    row.findUnique.mockReset();
    row.updateMany.mockReset().mockResolvedValue({ count: 1 });
    files.clear();
    files.set(keys.shown, { Body: await photo(900, 900) });
    process.env.WAVESPEED_API_KEY = 'test-key';
  });
  it('makes one clip per appearance, and none for a photo that stays still', async () => {
    write([prince, { ...will, still: undefined }]);
    expect(await lipSyncStatus(1, 'w')).toMatchObject({ total: 2 });
    write([prince, will]);
    const some = await lipSyncStatus(1, 'w');
    expect(some).toMatchObject({ total: 1 });
    expect(some?.blocked).toBeFalsy();
    write([will]);
    expect(await lipSyncStatus(1, 'w')).toMatchObject({ total: 0, blocked: true, face: { verdict: 'side' } });
  });
  it('makes it anyway only when a manager asks', async () => {
    write([will]);
    await savePortraitFace(1, 'w', 'side');
    expect(row.updateMany).not.toHaveBeenCalled();
    await savePortraitFace(1, 'w', 'side', true);
    expect(row.updateMany.mock.calls[0][0].data.content.avatars).toEqual([{ key: 'member:2', name: 'Will', ref }]);
  });
});
