import { it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import { GET, PUT } from './route';

const mock = vi.hoisted(() => ({
  member: 1 as number | null,
  rows: new Map<string, { content: { version: string } }>(),
}));
vi.mock('@/lib/recordingShare', () => ({
  findRecordingByKey: async () => ({ id: 3 }),
  authorizeRecordingView: async () => ({ memberId: mock.member }),
  isRecordingResponse: () => false,
}));
vi.mock('@/lib/apiAuth', () => ({ canManageRecording: async (id: number) => id === 1 }));
vi.mock('@/lib/replayWriting.server', () => ({
  writingState: () => ({ presentation: { slides: [{}] } }),
  writingRevision: () => 'revision',
}));
vi.mock('@/lib/db', () => ({
  prisma: {
    recordingWriting: {
      findUnique: vi.fn(({ where }) =>
        where.recordingId_id.id === 'legacy-3' ? {} : mock.rows.get(where.recordingId_id.id),
      ),
      create: vi.fn(({ data }) => mock.rows.set(data.id, data)),
      updateMany: vi.fn(({ where, data }) => {
        if (mock.rows.get(where.id)?.content.version !== where.content.equals) return { count: 0 };
        mock.rows.set(where.id, data);
        return { count: 1 };
      }),
    },
  },
}));
const url = 'http://localhost/api/recordings/test/writing/annotations?write=legacy-3';
const ctx = { params: Promise.resolve({ id: 'test' }) };
const get = async () => (await GET(new NextRequest(url), ctx)).json();
const put = (body: object) =>
  PUT(
    new NextRequest(url, {
      method: 'PUT',
      body: JSON.stringify({ revision: 'revision', marks: [], ...body }),
    }),
    ctx,
  );
beforeEach(() => {
  mock.member = 1;
  mock.rows.clear();
});
it('isolates drafts, restricts publishing and gives guests read-only published marks', async () => {
  mock.member = 2;
  expect((await put({ publish: true })).status).toBe(403);
  const draft = await (await put({})).json();
  expect((await get()).draft.version).toBe(draft.version);
  mock.member = 1;
  expect((await get()).draft).toBeNull();
  const shared = await (await put({ publish: true })).json();
  mock.member = null;
  expect(await get()).toMatchObject({
    draft: null,
    shared: { version: shared.version },
    editable: false,
    manage: false,
  });
  expect((await put({})).status).toBe(401);
});
it('rejects invalid geometry, stale writes and concurrent updates', async () => {
  expect((await put({ marks: [{}] })).status).toBe(400);
  expect((await put({ revision: 'old' })).status).toBe(409);
  const { version } = await (await put({})).json();
  expect((await put({ version })).status).toBe(200);
  expect((await put({ version })).status).toBe(409);
});
