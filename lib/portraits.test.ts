import { GET as getVoices, PUT as putVoices } from '@/app/api/account/company/avatars/voices/route';
import { avatarVoices } from './portraits';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import sharp from 'sharp';
import { NextRequest, NextResponse } from 'next/server';
import { DeleteObjectCommand, ListObjectsV2Command, PutObjectCommand } from '@aws-sdk/client-s3';
import { allowsNarrationVoice } from './portraitStore.server';
import { canUseWritingPortrait, portraitVideoRef, writingPortraitUrl } from './writingPortrait.server';
import { GET, POST, PATCH, DELETE } from '@/app/api/account/portraits/route';
import {
  autoFrames,
  companyAvatarEndpoint,
  frameSoft,
  frameWidths,
  portraitUses,
  readFrames,
  spokenSeconds,
  useRatio,
  wideFrame,
  zoomFrame,
  type Portrait,
  replayAvatarLibrary,
  portraitMaxSide,
  portraitSizeError,
  shrinkSize,
  validPortraitDimensions,
} from './portraits';

const { send, session } = vi.hoisted(() => ({ send: vi.fn(), session: vi.fn() }));
const admins = vi.hoisted(() => vi.fn());
const companies = vi.hoisted(() => vi.fn());
const editor = vi.hoisted(() => vi.fn());
vi.mock('@/lib/recordingShare', () => ({ loadWritingEditor: editor, isRecordingResponse: (v: unknown) => v instanceof NextResponse }));
vi.mock('@/lib/db', () => ({ prisma: { accountOwnerAndAdmin: { findMany: admins }, kloudMeetAccount: { findMany: companies } } }));
vi.mock('@/lib/objectStore', () => ({ storeClient: () => ({ send }) }));
vi.mock('@/lib/apiAuth', () => ({
  forbidden: () => NextResponse.json({ error: 'forbidden' }, { status: 403 }),
  requireSession: session,
  isAuthError: (v: unknown) => v instanceof NextResponse,
}));
vi.mock('@aws-sdk/s3-request-presigner', () => ({
  getSignedUrl: async (_: unknown, command: { input: { Key: string } }) =>
    'https://store.test/' + command.input.Key,
}));

const url = 'https://meet.test/api/account/portraits?accountId=42';
function upload(bytes: Buffer, type = 'image/png') {
  const body = new FormData();
  body.set('file', new Blob([new Uint8Array(bytes)], { type }), 'test.' + type.split('/')[1]);
  body.set('name', ' 林老师 ');
  return POST(new NextRequest(url, { method: 'POST', body }));
}

function png(width = 600) {
  return sharp({ create: { width, height: 800, channels: 3, background: 'white' } })
    .png()
    .toBuffer();
}

describe('portrait library', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });
  beforeEach(() => {
    vi.stubEnv('NEXT_PUBLIC_REMOTE_API', '');
    admins.mockReset().mockResolvedValue([]);
    companies.mockReset().mockResolvedValue([{ id: 42, accountName: 'Example' }]);
    session.mockReset().mockResolvedValue({ id: 7 });
    send.mockReset().mockResolvedValue({});
  });

  it('keeps the verified company when its library is empty in proxy mode', async () => {
    vi.stubEnv('NEXT_PUBLIC_REMOTE_API', 'https://api.test');
    const remote = vi.fn().mockImplementation(async () => Response.json({ companies: [{ id: 42, name: 'Example' }] }));
    vi.stubGlobal('fetch', remote);
    const headers = { Authorization: 'Bearer test' };
    const response = await GET(new NextRequest(url + '&library=1', { headers }));
    expect(remote).toHaveBeenCalledWith('https://api.test/api/account/company/backgrounds',
      expect.objectContaining({ headers: { authorization: 'Bearer test' } }));
    expect(await response.json()).toEqual([{ id: 42, name: 'Example', items: [] }]);
    expect(session).not.toHaveBeenCalled();
    expect((await DELETE(new NextRequest(url.replace('42', '43'), { headers, method: 'DELETE' }))).status).toBe(403);
  });

  it('loads ordinary members from the remote teams endpoint when backgrounds are admin-only', async () => {
    vi.stubEnv('NEXT_PUBLIC_REMOTE_API', 'https://api.test');
    const remote = vi.fn().mockResolvedValueOnce(new Response(null, { status: 403 }))
      .mockResolvedValueOnce(Response.json({ teams: [{ id: 42, name: 'Example', role: 'MEMBER' }] }));
    vi.stubGlobal('fetch', remote);
    const response = await GET(new NextRequest(url + '&library=1', { headers: { Authorization: 'Bearer test' } }));
    expect(await response.json()).toEqual([{ id: 42, name: 'Example', items: [] }]);
    expect(remote.mock.calls[1][0]).toBe('https://api.test/api/account/teams');
  });

  it('selects the replay meeting company even when p4 is first in the remote list', async () => {
    vi.stubEnv('NEXT_PUBLIC_REMOTE_API', 'https://api.test');
    const remote = vi.fn()
      .mockResolvedValueOnce(Response.json({ recording: { canEditWriting: true }, meeting: { id: 15, roomName: 'demo' } }))
      .mockResolvedValueOnce(Response.json({ id: 15, accountId: 2 }))
      .mockResolvedValueOnce(Response.json({ teams: [{ id: 4, name: 'p4' }, { id: 2, name: 'p2' }] }));
    vi.stubGlobal('fetch', remote);
    const request = new NextRequest('https://meet.test' + companyAvatarEndpoint + '?recording=abc&library=1&accountId=4', {
      headers: { Authorization: 'Bearer test' },
    });
    const result = await GET(request);
    expect(replayAvatarLibrary(await result.json())).toEqual({ id: 2, name: 'p2', items: [] });
    expect(remote.mock.calls.map(call => call[0])).toEqual([
      'https://api.test/api/recordings/abc/summary',
      'https://api.test/api/meetings/demo',
      'https://api.test/api/account/teams?team=2',
    ]);
    expect(send.mock.calls[0][0].input.Prefix).toBe('portraits/company/2/');
  });

  it('rejects an unfiltered replay response and never uses a newer meeting in a reused room', async () => {
    expect(() => replayAvatarLibrary([{ id: 4, name: 'p4', items: [] }, { id: 2, name: 'p2', items: [] }])).toThrow();
    vi.stubEnv('NEXT_PUBLIC_REMOTE_API', 'https://api.test');
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(Response.json({ recording: { canEditWriting: true }, meeting: { id: 15, roomName: 'demo' } }))
      .mockResolvedValueOnce(Response.json({ id: 16, accountId: 4 })));
    const request = new NextRequest(url + '&recording=abc&library=1', { headers: { Authorization: 'Bearer test' } });
    expect(await (await GET(request)).json()).toEqual([]);
    expect(send).not.toHaveBeenCalled();
  });

  it('denies cross-company edits even if the editor belongs to both companies', async () => {
    vi.stubEnv('NEXT_PUBLIC_REMOTE_API', 'https://api.test');
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(Response.json({ recording: { canEditWriting: true }, meeting: { id: 15, accountId: 2 } }))
      .mockResolvedValueOnce(Response.json({ teams: [{ id: 42, name: 'Other' }, { id: 2, name: 'Meeting' }] })));
    const response = await DELETE(new NextRequest(url + '&recording=abc', {
      method: 'DELETE', headers: { Authorization: 'Bearer test' },
    }));
    expect(response.status).toBe(403);
    expect(send).not.toHaveBeenCalled();
  });

  it('requires a session before using storage', async () => {
    session.mockResolvedValue(new NextResponse(null, { status: 401 }));
    for (const method of ['GET', 'POST', 'PATCH', 'DELETE']) {
      expect((await GET(new NextRequest(url, { method }))).status).toBe(401);
    }
    expect(companies).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it('preserves framing, saves JPEG, and lists the named photo in the shared company library', async () => {
    const response = await upload(await png());
    expect(response.status).toBe(201);
    const item = await response.json();
    expect(item.name).toBe('林老师');
    const put = send.mock.calls[1][0];
    expect(put).toBeInstanceOf(PutObjectCommand);
    expect(put.input.Key).toBe('portraits/company/42/' + item.id);
    expect(put.input.ACL).toBeUndefined();
    expect(await sharp(put.input.Body).metadata()).toMatchObject({
      width: 600,
      height: 800,
      format: 'jpeg',
    });
    send.mockResolvedValueOnce({ Contents: [{ Key: put.input.Key }] });
    expect(await (await GET(new NextRequest(url))).json()).toEqual([item]);
    const ref = item.id.split('_')[0];
    send.mockResolvedValue({ Contents: [{ Key: put.input.Key }] });
    expect(await canUseWritingPortrait(7, 100, ref)).toBe(true);
    expect(await canUseWritingPortrait(8, 100, ref)).toBe(true);
    expect(await writingPortraitUrl(ref, [])).toBe(item.url);
    companies.mockResolvedValueOnce([{ id: 99, accountName: 'Other' }]);
    expect(await canUseWritingPortrait(9, 100, ref)).toBe(false);
    expect(await canUseWritingPortrait(7, 100, item.url)).toBe(false);
    session.mockResolvedValue({ id: 8 });
    await DELETE(new NextRequest(url + '&id=' + item.id, { method: 'DELETE' }));
    const del = send.mock.calls[send.mock.calls.length - 1][0];
    expect(del).toBeInstanceOf(DeleteObjectCommand);
    expect(del.input.Key).toBe('portraits/company/42/' + item.id);
  });

  it('blocks writes to another company and keeps personal portraits out of new selections', async () => {
    companies.mockResolvedValue([{ id: 99, accountName: 'Other' }]);
    for (const method of ['POST', 'PATCH', 'DELETE']) {
      expect((await POST(new NextRequest(url, { method }))).status).toBe(403);
    }
    const legacy = '1700000000000-11111111-1111-1111-1111-111111111111';
    expect(await canUseWritingPortrait(7, 100, legacy)).toBe(false);
    expect(send).not.toHaveBeenCalled();
    const Key = 'portraits/7/' + legacy + '_YQ.jpg';
    send.mockResolvedValue({ Contents: [{ Key }] });
    expect(await writingPortraitUrl(legacy, [7])).toBe('https://store.test/' + Key);
  });

  it('uses the Camera backgrounds company order and loads only the selected library', async () => {
    admins.mockResolvedValue([4, 3, 2, 1].map(id => ({ account: { id, accountName: 'p' + id } })));
    const base = url.split('?')[0] + '?library=1';
    const groups = await (await GET(new NextRequest(base))).json();
    expect(groups.map((g: { name: string }) => g.name)).toEqual(['p4', 'p3', 'p2', 'p1']);
    expect(companies).not.toHaveBeenCalled();
    send.mockClear();
    expect(await (await GET(new NextRequest(base + '&accountId=2'))).json())
      .toEqual([{ id: 2, name: 'p2', items: [] }]);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][0].input.Prefix).toBe('portraits/company/2/');
  });

  it('groups avatars by company and rejects edits with mismatched company IDs', async () => {
    const item = await (await upload(await png())).json();
    companies.mockResolvedValue([{ id: 42, accountName: 'A' }, { id: 43, accountName: 'B' }]);
    send.mockResolvedValue({ Contents: [{ Key: 'portraits/company/42/' + item.id }] });
    const response = await GET(new NextRequest(url.split('?')[0] + '?library=1'));
    expect(await response.json()).toEqual([
      { id: 42, name: 'A', items: [item] },
      { id: 43, name: 'B', items: [] },
    ]);
    const other = url.replace('42', '43') + '&id=' + item.id;
    expect((await DELETE(new NextRequest(other, { method: 'DELETE' }))).status).toBe(400);
  });

  it('shows an empty library without falling back to personal storage for unaffiliated users', async () => {
    companies.mockResolvedValue([]);
    expect(await (await GET(new NextRequest(url + '&library=1'))).json()).toEqual([]);
    expect((await upload(await png())).status).toBe(403);
    expect(send).not.toHaveBeenCalled();
  });

  it('scopes replay browsing and selection to the recording meeting, ignoring a supplied account', async () => {
    const item = await (await upload(await png())).json();
    editor.mockResolvedValue({ recording: { meetingId: 101 } });
    companies.mockResolvedValue([{ id: 43, accountName: 'Meeting team' }]);
    const request = new NextRequest(url + '&library=1&recording=abc');
    const response = await GET(request);
    expect(editor).toHaveBeenCalledWith(request, 'abc');
    expect(companies.mock.lastCall?.[0].where).toMatchObject({
      meetings: { some: { id: 101 } },
      OR: expect.any(Array),
    });
    expect(await response.json()).toEqual([{ id: 43, name: 'Meeting team', items: [] }]);
    expect(send.mock.lastCall?.[0].input.Prefix).toBe('portraits/company/43/');
    expect(await canUseWritingPortrait(7, 101, item.id.split('_')[0])).toBe(false);
    expect(companies.mock.lastCall?.[0].where.meetings.some.id).toBe(101);
    expect((await DELETE(new NextRequest(url + '&recording=abc&id=' + item.id, { method: 'DELETE' }))).status).toBe(403);
  });

  it('does not fall back to other companies for an unlinked or inaccessible meeting', async () => {
    editor.mockResolvedValueOnce(new NextResponse(null, { status: 403 }));
    const request = new NextRequest(url + '&library=1&recording=abc');
    expect((await GET(request)).status).toBe(403);
    expect(companies).not.toHaveBeenCalled();
    editor.mockResolvedValueOnce({ recording: { meetingId: 102 } });
    companies.mockResolvedValue([]);
    expect(await (await GET(request)).json()).toEqual([]);
    expect(send).not.toHaveBeenCalled();
  });

  describe('with stored photos', () => {
    const files = new Map<string, { Body: Buffer; Metadata?: Record<string, string>; ETag: string }>();
    const base = 'portraits/company/42/';
    const writes = () => send.mock.calls.flatMap(([c]) => c instanceof PutObjectCommand ? [String(c.input.Key).slice(base.length)] : []);
    beforeEach(() => {
      files.clear();
      send.mockImplementation(async (command: { input: Record<string, never>; constructor: { name: string } }) => {
        const { Key, Prefix = '', Body, Metadata, IfMatch } = command.input as Record<string, string | undefined> & { Metadata?: Record<string, string> };
        if (command instanceof ListObjectsV2Command)
          return { Contents: [...files.keys()].filter(key => key.startsWith(Prefix)).map(name => ({ Key: name })) };
        if (command instanceof PutObjectCommand) {
          if (IfMatch && files.get(Key!)?.ETag !== IfMatch) throw Object.assign(new Error(), { name: 'PreconditionFailed' });
          files.set(Key!, { Body: Buffer.from(Body as string), Metadata, ETag: 'e' + files.size + Math.random() });
          return {};
        }
        if (command instanceof DeleteObjectCommand) { files.delete(Key!); return {}; }
        const file = files.get(Key!);
        if (!file) throw Object.assign(new Error(), { name: 'NoSuchKey' });
        return { ...file, Body: { transformToByteArray: async () => file.Body, transformToString: async () => file.Body.toString() } };
      });
    });
    const patch = (body: object) => PATCH(new NextRequest(url, { method: 'PATCH', body: JSON.stringify(body) }));
    const listed = async () => (await (await GET(new NextRequest(url))).json()) as Portrait[];
    const size = async (Key: string) => {
      const { width, height } = await sharp(files.get(base + Key)!.Body).metadata();
      return [width, height];
    };

    it('frames an old avatar, keeps its whole photo and its writing reference', async () => {
      const item = await (await upload(await png())).json();
      const ref = item.id.split('_')[0];
      const frames = autoFrames(600, 800);
      frames.window = { left: 0.1, top: 0.1, width: 0.5, height: 0.375 };
      expect((await patch({ id: item.id, frames: { ...frames, window: { left: 0.9, top: 0, width: 0.5, height: 0.375 } } })).status).toBe(400);
      expect((await patch({ id: item.id, frames: { ...frames, half: frames.window } })).status).toBe(400);
      expect(await portraitVideoRef(ref)).toBe(ref);
      const saved = await (await patch({ id: item.id, frames })).json();
      expect(saved).toMatchObject({ id: item.id, name: item.name, url: item.url, photo: 'https://store.test/' + base + ref + '.orig.jpg', frames });
      expect(await size(item.id)).toEqual([300, 300]);
      expect(await size(ref + '.orig.jpg')).toEqual([600, 800]);
      expect(await listed()).toEqual([saved]);
      // The picture changed, so AI Play makes its talking opening again.
      const crop = files.get(base + item.id)!.Metadata!.crop;
      expect(await portraitVideoRef(ref)).toBe(ref + ':' + crop);

      // Framing again starts from the whole photo; other places leave the picture alone.
      send.mockClear();
      await patch({ id: item.id, frames: { ...frames, full: { left: 0, top: 0, width: 1, height: 0.421875 } } });
      expect(writes()).toEqual([ref + '.json']);
      await patch({ id: item.id, frames: { ...frames, window: { left: 0, top: 0, width: 1, height: 0.75 } } });
      expect(await size(item.id)).toEqual([600, 600]);
    });

    it('leaves the picture alone when an old avatar keeps what it shows', async () => {
      const item = await (await upload(await png())).json();
      send.mockClear();
      const frames = { ...autoFrames(600, 800), window: wideFrame('window', 600, 800) };
      expect((await patch({ id: item.id, frames })).status).toBe(200);
      expect(writes()).not.toContain(item.id);
    });

    it('restricts voice edits to company admins and applies changes to existing avatars', async () => {
      const endpoint = 'https://meet.test/api/account/company/avatars/voices?accountId=42';
      const save = (body: unknown) => putVoices(new NextRequest(endpoint, { method: 'PUT', body: JSON.stringify(body) }));
      expect((await save(avatarVoices)).status).toBe(403);
      admins.mockResolvedValue([{ account: { id: 42, accountName: 'Example' } }]);
      expect(await (await getVoices(new NextRequest(endpoint))).json()).toEqual(avatarVoices);
      expect((await getVoices(new NextRequest(endpoint.replace('42', '43')))).status).toBe(403);
      for (const female of [[], ['cedar'], ['foo']]) {
        expect((await save({ female, male: ['cedar'] })).status).toBe(400);
      }
      const item = await (await upload(await png())).json();
      await patch({ id: item.id, sex: 'female', defaultVoice: 'marin' });
      const custom = { female: ['coral'], male: ['cedar', 'alloy', 'marin'] };
      expect((await save(custom)).status).toBe(200);
      expect(await (await getVoices(new NextRequest(endpoint))).json()).toEqual(custom);
      expect((await listed())[0]).toMatchObject({ defaultVoice: 'coral', allowedVoices: ['coral'] });
      expect((await patch({ id: item.id, defaultVoice: 'marin' })).status).toBe(400);
      expect(await allowsNarrationVoice(item.id.split('_')[0], 'marin')).toBe(false);
    });

    it('persists the chosen sex and rejects other values', async () => {
      const item = await (await upload(await png())).json();
      expect((await patch({ id: item.id, sex: 'unknown' })).status).toBe(400);
      expect((await patch({ id: item.id, sex: 'female' })).status).toBe(200);
      expect((await listed())[0]).toMatchObject({ sex: 'female', defaultVoice: 'marin' });
      expect((await patch({ id: item.id, defaultVoice: 'cedar' })).status).toBe(400);
      expect((await patch({ id: item.id, defaultVoice: 'alloy' })).status).toBe(400);
      const ref = item.id.split('_')[0];
      expect(await allowsNarrationVoice(ref, 'alloy')).toBe(false);
      expect(await allowsNarrationVoice(ref, 'cedar')).toBe(false);
      expect(await allowsNarrationVoice(ref, 'marin')).toBe(true);
      expect((await patch({ id: item.id, defaultVoice: 'coral' })).status).toBe(200);
      expect((await listed())[0].defaultVoice).toBe('coral');
      expect((await patch({ id: item.id, sex: 'male' })).status).toBe(200);
      expect((await listed())[0].defaultVoice).toBe('cedar');
    });

    it('names an avatar and its person without touching the picture', async () => {
      const item = await (await upload(await png())).json();
      send.mockClear();
      expect(await (await patch({ id: item.id, name: 'Office', person: ' Ying ' })).json()).toMatchObject({ id: item.id, name: 'Office', person: 'Ying' });
      expect(writes()).toEqual([item.id.split('_')[0] + '.json']);
      expect((await patch({ id: item.id, name: ' ' })).status).toBe(400);
      expect((await listed())[0]).toMatchObject({ name: 'Office', person: 'Ying' });
    });

    it('saves a framed upload, copies it, replaces the photo and deletes everything', async () => {
      const body = new FormData();
      body.set('file', new Blob([new Uint8Array(await png())], { type: 'image/png' }), 'a.png');
      body.set('name', 'Office');
      body.set('person', 'Ying');
      body.set('sex', 'female');
      body.set('defaultVoice', 'sage');
      body.set('frames', JSON.stringify(autoFrames(600, 800)));
      const item = await (await POST(new NextRequest(url, { method: 'POST', body }))).json();
      expect(item.sex).toBe('female');
      expect(item.defaultVoice).toBe('sage');
      expect(item).toMatchObject({ name: 'Office', person: 'Ying', photo: expect.any(String), frames: autoFrames(600, 800) });

      const copy = await (await POST(new NextRequest(url, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ copyOf: item.id, name: 'Studio' }),
      }))).json();
      expect(copy).toMatchObject({ name: 'Studio', person: 'Ying', frames: item.frames });
      expect(copy.defaultVoice).toBe('sage');
      expect(copy.id).not.toBe(item.id);

      const next = new FormData();
      next.set('replace', item.id);
      next.set('file', new Blob([new Uint8Array(await png(1200))], { type: 'image/png' }), 'b.png');
      expect((await POST(new NextRequest(url, { method: 'POST', body: next }))).status).toBe(400);
      next.set('frames', JSON.stringify(autoFrames(1200, 800)));
      const replaced = await (await POST(new NextRequest(url, { method: 'POST', body: next }))).json();
      expect(replaced).toMatchObject({ id: item.id, name: 'Office', person: 'Ying' });
      expect(replaced.sex).toBeUndefined();
      expect(replaced.version).not.toBe(item.version);
      expect(await size(item.id.split('_')[0] + '.orig.jpg')).toEqual([1200, 800]);
      expect(await size(copy.id.split('_')[0] + '.orig.jpg')).toEqual([600, 800]);

      for (const { id } of [item, copy]) await DELETE(new NextRequest(url + '&id=' + id, { method: 'DELETE' }));
      expect(files.size).toBe(0);
    });
  });

  it('rejects path injection without accessing storage', async () => {
    expect(
      (await DELETE(new NextRequest(url + '&id=../7/file', { method: 'DELETE' }))).status,
    ).toBe(400);
    expect(send).not.toHaveBeenCalled();
  });

  it('accepts a WebP at the official example size and keeps its framing', async () => {
    const bytes = await sharp({
      create: { width: 1344, height: 768, channels: 3, background: 'white' },
    })
      .webp()
      .toBuffer();
    expect((await upload(bytes, 'image/webp')).status).toBe(201);
    expect(await sharp(send.mock.calls[1][0].input.Body).metadata()).toMatchObject({
      width: 1344,
      height: 768,
      format: 'jpeg',
    });
  });

  it('scales down large images without cropping', async () => {
    expect((await upload(await png(8192))).status).toBe(201);
    expect(await sharp(send.mock.calls[1][0].input.Body).metadata()).toMatchObject({
      width: 4096,
      height: 400,
    });
  });

  it('rejects bad files independently and still stores a valid photo', async () => {
    expect(await (await upload(Buffer.from('bad'))).json()).toEqual({ error: 'format' });
    expect(await (await upload(await png(255))).json()).toEqual({ error: 'dimensions' });
    expect(send.mock.calls.every(([cmd]) => cmd instanceof ListObjectsV2Command)).toBe(true);
    expect((await upload(await png(256))).status).toBe(201);
    expect(validPortraitDimensions(6144, 8192)).toBe(true);
    expect(validPortraitDimensions(8193, 700)).toBe(false);
    expect(portraitSizeError(10 * 1024 ** 2 + 1)).toBe(true);
  });
});

describe('compressing before upload', () => {
  it('keeps every pixel up to the size the server stores, and never enlarges', () => {
    expect(shrinkSize(3024, 4032, portraitMaxSide)).toEqual({ width: 3024, height: 4032 });
    expect(shrinkSize(6016, 4016, portraitMaxSide)).toEqual({ width: 4096, height: 2734 });
    expect(shrinkSize(800, 600, portraitMaxSide)).toEqual({ width: 800, height: 600 });
  });
});

describe('framing a photo for its three places', () => {
  it('zooms each layout independently and keeps edge crops inside the photo', () => {
    const frames = autoFrames(1600, 1200);
    for (const use of portraitUses) {
      const original = frames[use];
      const closer = zoomFrame(use, 1600, 1200, original, 2);
      expect(closer.width).toBeCloseTo(original.width / 2);
      expect(closer.left + closer.width / 2).toBeCloseTo(original.left + original.width / 2);
      const wider = zoomFrame(use, 1600, 1200, { ...closer, left: 0, top: 0 }, 1);
      expect(wider.left).toBe(0);
      expect(wider.top).toBe(0);
      expect(readFrames({ ...frames, [use]: wider }, 1600, 1200)).toBeTruthy();
    }
  });

  it('keeps each shape and stays inside the photo, wherever the face is', () => {
    for (const [w, h] of [[600, 800], [1600, 900], [256, 4096], [4096, 256]])
      for (const face of [undefined, { left: 0.4, top: 0.1, width: 0.2, height: 0.3 }, { left: 0.9, top: 0.8, width: 0.1, height: 0.2 }]) {
        const frames = autoFrames(w, h, face);
        for (const use of portraitUses) {
          const f = frames[use];
          expect((f.width * w) / (f.height * h)).toBeCloseTo(useRatio[use], 3);
          expect(Math.min(f.left, f.top)).toBeGreaterThanOrEqual(-1e-9);
          expect(Math.max(f.left + f.width, f.top + f.height)).toBeLessThanOrEqual(1 + 1e-9);
          expect(f.width * w).toBeLessThanOrEqual(frameWidths(use, w, h).max + 1e-6);
        }
        expect(readFrames(frames, w, h)).toBeTruthy();
      }
  });

  it('keeps the hair above the face in the picture whenever the photo allows', () => {
    const face = { left: 0.3, top: 0.3, width: 0.4, height: 0.25 };
    const { window: small, half, full } = autoFrames(900, 1200, face);
    for (const frame of [small, half]) {
      expect(frame.top).toBeLessThanOrEqual(face.top - face.height * 0.6);
      expect(frame.top + frame.height).toBeGreaterThan(face.top + face.height);
    }
    // A wide frame of a tall photo has less room: the chin comes first.
    expect(full.top + full.height).toBeGreaterThan(face.top + face.height);
  });

  it('refuses broken frames, warns about soft ones and times a line', () => {
    expect(readFrames({ ...autoFrames(600, 800), full: { left: 0, top: 0, width: NaN, height: 1 } }, 600, 800)).toBeNull();
    expect(readFrames(null, 600, 800)).toBeNull();
    const whole = { left: 0, top: 0, width: 1, height: 1 };
    expect(frameSoft('full', whole, 400)).toBe(true);
    expect(frameSoft('full', whole, 4000)).toBe(false);
    expect(spokenSeconds('')).toBe(0);
    expect(spokenSeconds('We agreed on the date. Will sends the notes by Friday.')).toBeGreaterThan(2);
  });
});
