import { beforeEach, expect, test, vi } from 'vitest';
import { POST } from './route';
import { cameraAt, narratedCameraTime } from '@/lib/livedoc/cameraClips';

const { findUnique, create, send } = vi.hoisted(() => ({
  findUnique: vi.fn(),
  create: vi.fn(),
  send: vi.fn(),
}));
vi.mock('@/lib/db', () => ({
  prisma: { recording: { findUnique }, recordingSection: { create } },
}));
vi.mock('@/lib/objectStore', () => ({ storeClient: () => ({ send }) }));

const now = Date.now();
const recording = {
  id: 3,
  mode: 'full',
  kind: 'livedoc_full',
  livedocRecordingId: 22,
  status: 'PROCESSING',
  livedocStartedAt: new Date(now - 7000),
  storageProvider: 'S3',
};
const body = Buffer.alloc(48);
body.write('ftyp', 4);
const submit = (headers: Record<string, string> = {}) =>
  POST(
    new Request('https://test.local/api/recordings/speaker-camera', {
      method: 'POST',
      body,
      headers: {
        'content-type': 'video/mp4',
        'content-length': String(body.length),
        authorization: 'Bearer abc',
        'x-start-ms': String(now - 2000),
        'x-end-ms': String(now),
        'x-camera-identity': 'km_32_test',
        ...headers,
      },
    }),
  );
beforeEach(() => {
  vi.clearAllMocks();
  findUnique.mockResolvedValue(recording);
  send.mockResolvedValue({});
});
test('accepts a scoped clip and places it on the document clock', async () => {
  expect((await submit()).status).toBe(204);
  expect(findUnique).toHaveBeenCalledWith(
    expect.objectContaining({ where: { activityToken: 'abc' } }),
  );
  expect(create).toHaveBeenCalledWith({
    data: expect.objectContaining({
      kind: 'camera',
      recordingId: 3,
      startMs: 5000,
      endMs: 7000,
      userId: 'km_32_test',
      status: 'READY',
    }),
  });
  expect(send).toHaveBeenCalledOnce();
});
test('no camera uploads for missing tokens, invalid clips, or unsupported media', async () => {
  expect((await submit({ authorization: '' })).status).toBe(401);
  const badHeaders: Record<string, string>[] = [
    { 'content-type': 'audio/wav' },
    { 'content-length': '9000000' },
    { 'x-end-ms': String(now - 2200) },
    { 'x-camera-identity': '%xx' },
  ];
  for (const headers of badHeaders) {
    expect((await submit(headers)).status).toBe(400);
  }
  expect(send).not.toHaveBeenCalled();
});
test('does not store clips from notes, paused, deleted, ended or unbound sessions', async () => {
  for (const patch of [
    { mode: 'ai_notes' },
    { storageProvider: 'NONE' },
    { pausedAt: new Date(now - 500) },
    {
      pauseSpans: [
        { from: new Date(now - 1300).toISOString(), to: new Date(now - 300).toISOString() },
      ],
    },
    { deletedAt: new Date() },
    { status: 'READY' },
    { kind: 'screen_share' },
    { livedocRecordingId: null },
    { livedocStartedAt: new Date(now - 500) },
  ]) {
    findUnique.mockResolvedValueOnce({ ...recording, ...patch });
    expect((await submit()).status).toBe(403);
  }
  expect(send).not.toHaveBeenCalled();
  expect(create).not.toHaveBeenCalled();
});
test('camera follows speaker handoffs and seeks, disappears in silence and never illustrates another speaker', () => {
  const a = { url: 'a', startMs: 500, endMs: 3000, speakerKey: 'member:1' };
  const b = { url: 'b', startMs: 2900, endMs: 4200, speakerKey: 'member:2' };
  const clips = [a, b];
  expect(cameraAt(clips, 499)).toBeUndefined();
  expect(cameraAt(clips, 2900)).toBe(b);
  expect(cameraAt(clips, 4200)).toBeUndefined();
  expect(cameraAt(clips, 2000, 'member:1')).toBe(a);
  expect(cameraAt(clips, 2900, 'member:1')).toBeUndefined();
  expect(cameraAt(clips, 600, null)).toBeUndefined();
});
test('narration uses a natural-speed excerpt of the verified contributor even for a single timestamp', () => {
  const clips = [
    { url: 'a', startMs: 500, endMs: 4000, speakerKey: 'member:1' },
    { url: 'b', startMs: 4000, endMs: 9400, speakerKey: 'member:2' },
  ];
  const slide = { startSec: 5, endSec: 5, attribution: { key: 'member:2' } };
  expect(narratedCameraTime(clips, -2000, slide, 1.5)).toEqual({
    seconds: 7.5,
    speakerKey: 'member:2',
  });
  expect(narratedCameraTime(clips, -2000, { ...slide, endSec: 180 }, 1.5)?.seconds).toBe(7.5);
  expect(narratedCameraTime(clips, -2000, { ...slide, endSec: 7 }, 1.5)).toBeNull();
  expect(narratedCameraTime(clips, -2000, { ...slide, attribution: null }, 1)).toBeNull();
});
