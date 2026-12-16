import { it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import { GET, PUT } from './route';

const mock = vi.hoisted(() => ({
  member: 1 as number | null,
  rows: new Map<string, { content: { version: string } }>(),
}));
vi.mock('@/lib/recordingShare', () => ({
  findRecordingByKey: async () => ({ id: 3, meetingId: 4 }),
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
    meeting: {
      findUnique: async () => ({
        createdByMemberId: 1,
        meetingRoles: { host: 'km_3_x', cohosts: ['km_4_x'], presenters: ['km_2_x'] },
      }),
    },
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
      body: JSON.stringify({ revision: 'revision', scope: 'meeting', marks: [], ...body }),
    }),
    ctx,
  );
beforeEach(() => {
  mock.member = 1;
  mock.rows.clear();
});
it('only the owner, host and co-host edit one layer, never promoting old drafts', async () => {
  expect((await put({ publish: false })).status).toBe(400);
  const shared = await (await put({})).json();
  let version = shared.version;
  for (const member of [3, 4]) {
    mock.member = member;
    expect((await get()).editable).toBe(true);
    const response = await put({ version });
    expect(response.status).toBe(200);
    version = (await response.json()).version;
  }
  for (const member of [2, 5, null]) {
    mock.member = member;
    const data = await get();
    expect(data).toMatchObject({ editable: false, shared: { version } });
    expect(data).not.toHaveProperty('draft');
    expect((await put({ version })).status).toBe(member === null ? 401 : 403);
  }
});
it('rejects invalid geometry, stale writes and concurrent updates', async () => {
  expect((await put({ marks: [{}] })).status).toBe(400);
  expect((await put({ revision: 'old' })).status).toBe(409);
  const { version } = await (await put({})).json();
  expect((await put({ version })).status).toBe(200);
  expect((await put({ version })).status).toBe(409);
});
