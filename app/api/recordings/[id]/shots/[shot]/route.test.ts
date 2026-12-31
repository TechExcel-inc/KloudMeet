import { NextRequest } from 'next/server';
import { beforeEach, expect, test, vi } from 'vitest';
import { GET } from './route';
import { SHOT_MAX_BYTES } from '@/lib/shareShot';
const mocks = vi.hoisted(() => ({
  access: vi.fn(),
  lookup: vi.fn(),
  send: vi.fn(),
  destroy: vi.fn(),
  sign: vi.fn(),
}));
vi.mock('@/lib/recordingShare', () => ({
  findRecordingByKey: async () => ({ id: 19 }),
  authorizeRecordingView: mocks.access,
  isRecordingResponse: (v: unknown) => v instanceof Response,
}));
vi.mock('@/lib/db', () => ({ prisma: { recordingSection: { findFirst: mocks.lookup } } }));
vi.mock('@/lib/objectStore', () => ({
  storeClient: () => ({ send: mocks.send, destroy: mocks.destroy }),
}));
vi.mock('@aws-sdk/s3-request-presigner', () => ({ getSignedUrl: mocks.sign }));
const read = (query = '?pixels=1') =>
  GET(new NextRequest('https://meet.test/api/recordings/key/shots/21' + query), {
    params: Promise.resolve({ id: 'key', shot: '21' }),
  });
beforeEach(() => {
  vi.clearAllMocks();
  mocks.access.mockResolvedValue({ memberId: 2 });
  mocks.lookup.mockResolvedValue({ storageKey: 'recordings/19/test.jpg', kind: 'shot' });
  mocks.sign.mockResolvedValue('https://store.test/image.jpg');
});
test('recording authorization precedes any capture access', async () => {
  mocks.access.mockResolvedValueOnce(new Response(null, { status: 403 }));
  expect((await read()).status).toBe(403);
  expect(mocks.lookup).not.toHaveBeenCalled();
  expect(mocks.send).not.toHaveBeenCalled();
});
test('only a bounded JPEG from this recording can be read inline', async () => {
  const jpeg = Uint8Array.from([255, 216, 255, 217]);
  mocks.send.mockResolvedValueOnce({
    ContentLength: jpeg.length,
    Body: { transformToByteArray: async () => jpeg },
  });
  const res = await read();
  expect(mocks.lookup.mock.calls[0][0].where).toMatchObject({
    id: 21,
    recordingId: 19,
    status: 'READY',
  });
  expect(mocks.send.mock.calls[0][0].input).toMatchObject({
    Range: 'bytes=0-' + SHOT_MAX_BYTES,
    Key: 'recordings/19/test.jpg',
  });
  expect(res.headers.get('content-type')).toBe('image/jpeg');
  expect(res.headers.get('cache-control')).toContain('no-store');
  expect(new Uint8Array(await res.arrayBuffer())).toEqual(jpeg);
  expect(mocks.destroy).toHaveBeenCalledOnce();
});
test('refuses oversized or mislabelled objects', async () => {
  mocks.send.mockResolvedValueOnce({ ContentLength: SHOT_MAX_BYTES + 1, Body: {} });
  expect((await read()).status).toBe(413);
  mocks.send.mockResolvedValueOnce({
    ContentLength: 3,
    Body: { transformToByteArray: async () => new Uint8Array(3) },
  });
  expect((await read()).status).toBe(415);
});
test('documents keep using signed redirects', async () => {
  expect((await read('')).status).toBe(302);
  mocks.lookup.mockResolvedValueOnce({ storageKey: 'spec.png', kind: 'spec-shot' });
  expect((await read()).status).toBe(302);
  expect(mocks.send).not.toHaveBeenCalled();
});
