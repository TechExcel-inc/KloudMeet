import { beforeEach, describe, expect, it, vi } from 'vitest';
import sharp from 'sharp';
import { NextRequest, NextResponse } from 'next/server';
import { DeleteObjectCommand, ListObjectsV2Command, PutObjectCommand } from '@aws-sdk/client-s3';
import { ownsWritingPortrait } from './writingPortrait.server';
import { GET, POST, PATCH, DELETE } from '@/app/api/account/portraits/route';
import {
  portraitMaxSide,
  portraitSizeError,
  shrinkSize,
  validPortraitDimensions,
} from './portraits';

const { send, session } = vi.hoisted(() => ({ send: vi.fn(), session: vi.fn() }));
vi.mock('@/lib/objectStore', () => ({ storeClient: () => ({ send }) }));
vi.mock('@/lib/apiAuth', () => ({
  requireSession: session,
  isAuthError: (v: unknown) => v instanceof NextResponse,
}));
vi.mock('@aws-sdk/s3-request-presigner', () => ({
  getSignedUrl: async (_: unknown, command: { input: { Key: string } }) =>
    'https://store.test/' + command.input.Key,
}));

const url = 'https://meet.test/api/account/portraits';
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
  beforeEach(() => {
    session.mockReset().mockResolvedValue({ id: 7 });
    send.mockReset().mockResolvedValue({});
  });

  it('requires a session before using storage', async () => {
    session.mockResolvedValue(new NextResponse(null, { status: 401 }));
    expect((await GET(new NextRequest(url))).status).toBe(401);
    expect(send).not.toHaveBeenCalled();
  });

  it('preserves framing, saves JPEG, and lists the named photo under the signed-in member', async () => {
    const response = await upload(await png());
    expect(response.status).toBe(201);
    const item = await response.json();
    expect(item.name).toBe('林老师');
    const put = send.mock.calls[1][0];
    expect(put).toBeInstanceOf(PutObjectCommand);
    expect(put.input.Key).toBe('portraits/7/' + item.id);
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
    expect(await ownsWritingPortrait(7, ref)).toBe(true);
    expect(await ownsWritingPortrait(8, ref)).toBe(false);
    expect(await ownsWritingPortrait(7, item.url)).toBe(false);
    session.mockResolvedValue({ id: 8 });
    await DELETE(new NextRequest(url + '?id=' + item.id, { method: 'DELETE' }));
    const del = send.mock.calls[send.mock.calls.length - 1][0];
    expect(del).toBeInstanceOf(DeleteObjectCommand);
    expect(del.input.Key).toBe('portraits/8/' + item.id);
  });

  it('crops only the selected portrait and keeps the writing reference', async () => {
    const item = await (await upload(await png())).json();
    const Key = 'portraits/7/' + item.id;
    const original = send.mock.calls[1][0].input.Body;
    const crop = (left: number) =>
      PATCH(
        new NextRequest(url, {
          method: 'PATCH',
          body: JSON.stringify({
            id: item.id,
            crop: { left, top: 25, width: 320, height: 400 },
          }),
        }),
      );
    expect((await crop(10)).status).toBe(400);
    send.mockResolvedValue({
      Contents: [{ Key }],
      Body: { transformToByteArray: async () => original },
      ETag: 'original',
    });
    expect((await crop(281)).status).toBe(400);
    expect((await crop(-1)).status).toBe(400);
    expect((await crop(1.2)).status).toBe(400);
    expect(await (await crop(10)).json()).toEqual(item);
    const writes = send.mock.calls.filter(([command]) => command instanceof PutObjectCommand);
    expect(writes).toHaveLength(2);
    const put = writes[1][0].input;
    expect(put).toMatchObject({ Key, IfMatch: 'original' });
    expect(await sharp(put.Body).metadata()).toMatchObject({ width: 320, height: 400 });
  });

  it('rejects path injection without accessing storage', async () => {
    expect(
      (await DELETE(new NextRequest(url + '?id=../7/file', { method: 'DELETE' }))).status,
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
