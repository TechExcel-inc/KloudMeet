import { createHash } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { beforeEach, expect, it, vi } from 'vitest';
import { POST } from '../app/api/recordings/[id]/writing/review/route';
const id = '45bac0a3-aa15-48b2-b723-6798fa3fcc1d';
const state = vi.hoisted(() => ({
  manager: true,
  products: vi.fn(),
  member: 8,
  exists: false,
  create: vi.fn(),
  save: vi.fn(),
  file: vi.fn(),
  put: vi.fn(),
  after: vi.fn(),
}));
vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  after: state.after,
}));
vi.mock('@/lib/recordingShare', () => ({
  loadWritingEditor: async () =>
    state.manager
      ? { recording: { id: 4, status: "READY" }, canManage: true, shareKey: "example", memberId: state.member }
      : NextResponse.json({ error: 'Denied' }, { status: 403 }),
  isRecordingResponse: (x: unknown) => x instanceof Response,
}));
vi.mock('@/lib/billing/limits', () => ({ checkAiSummaryQuota: async () => null }));
vi.mock('@/lib/meetingSummaryServer', () => ({
  callSummaryAI: async () => ({ raw: { prompt: 'Review refresh.' } }),
}));
vi.mock('@/lib/eadPilotProducts.server', () => ({
  loadEadPilotProductP1Link: async () => ({ projectId: 7 }),
  sessionKloudToken: async () => 'verified',
  loadEadPilotProducts: state.products,
}));
vi.mock('@/lib/googleOAuth', () => ({ appOrigin: () => 'https://meet.kloud.cn' }));
vi.mock('@/lib/p1Spec.server', () => ({ fileP1Spec: state.file }));
vi.mock('@/lib/objectStore', () => ({
  putMultipart: state.put,
  screenShotKey: () => 'key',
  storeClient: () => ({ destroy() {}, send: vi.fn() }),
}));
vi.mock('@/lib/replayWriting.server', () => ({
  loadWritingTranscript: async () => [
    { id: 3, content: 'Refresh', offsetSeconds: 12 },
    { id: 4, content: 'Unrelated', offsetSeconds: 25 },
  ],
  loadWritingSuggestions: async () => ({
    suggestedAt: '2026',
    meetingSeconds: 45,
    suggestions: [
      {
        id,
        type: 'coding',
        name: 'Replay',
        description: 'Test',
        choices: [1],
        sourceIds: [3],
        productId: 22,
      },
    ],
  }),
  suggestionCacheKey: () => 'src',
  writingState: (row: unknown) => row,
  writingRevision: () => 'rev',
  loadWritings: async () => [
    {
      id,
      name: 'Existing',
      minutes: 1,
      type: 'coding',
      description: 'Original',
      product: { id: 22, name: 'SiMeet' },
      presentation: { slides: [{ sourceLineIds: [3] }], meetingSeconds: 45 },
    },
  ],
}));
vi.mock('@/lib/db', () => ({
  prisma: {
    recordingWriting: { findUnique: async () => (state.exists ? {} : null) },
    $transaction: async (fn: Function) =>
      fn({
        recordingSection: { create: state.create },
        recordingWriting: { create: state.save, update: vi.fn() },
      }),
  },
}));
const post = (action: string, extra = {}) =>
  POST(
    new NextRequest('http://localhost/api/recordings/k/writing/review', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, id, minutes: 1, ...extra }),
    }),
    { params: Promise.resolve({ id: 'k' }) },
  );
beforeEach(() => {
  vi.clearAllMocks();
  state.manager = true;
  state.products.mockResolvedValue([{ id: 22, name: 'SiMeet', coding: true }]);
  state.member = 8;
  state.exists = false;
  state.create.mockResolvedValue({ id: 55 });
});
it('denies a viewer before sending any meeting excerpts', async () => {
  state.manager = false;
  expect((await post('review')).status).toBe(403);
});
it.each([[false, true], [true, true], [false, false]])('saves once for revision %s with P1 opt-in %s', async (revise, fileP1) => {
  const brief = await (await post('review', { revise })).json();
  expect(brief.lines).toEqual([{ id: 3, text: 'Refresh', sec: 12 }]);
  const image = Buffer.concat([
    Buffer.from([255, 216, 255]),
    Buffer.alloc(65),
    Buffer.from([255, 217]),
  ]).toString('base64');
  const data = {
    revise,
    source: brief.source,
    route: 'pilot',
    target: 'https://meet.kloud.cn',
    scope: 'Refresh',
    digests: [createHash('sha256').update(image).digest('hex')],
  };
  const { confirmation } = await (await post('confirm', data)).json();
  expect(confirmation).toBeTruthy();
  const body = {
    ...data,
    confirmation,
    approved: true,
    fileP1,
    images: [image],
    draft: {
      language: 'en',
      scenes: [
        {
          title: 'Reload',
          shot: 0,
          sourceId: 3,
          observation: 'Seen',
          change: 'Keep',
          test: 'Verify',
        },
      ],
    },
  };
  expect((await post('approve', { ...body, approved: false })).status).toBe(400);
  expect((await post('approve', { ...body, scope: 'out of scope' })).status).toBe(409);
  state.member = 9;
  expect((await post('approve', body)).status).toBe(409);
  state.member = 8;
  expect(state.put).not.toHaveBeenCalled();
  expect(state.after).not.toHaveBeenCalled();
  expect((await post('approve', body)).status).toBe(200);
  expect(state.save.mock.calls[0][0].data.id === id).toBe(!revise);
  expect(state.save.mock.calls[0][0].data.content.slides[0].specShotId).toBe(55);
  state.exists = true;
  expect((await post('approve', body)).status).toBe(409);
  expect(state.put).toHaveBeenCalledTimes(1);
  if (!fileP1) {
    expect(state.after).not.toHaveBeenCalled();
    expect(state.file).not.toHaveBeenCalled();
    return;
  }
  expect(state.after).toHaveBeenCalledTimes(1);
  await state.after.mock.calls[0][0]();
  expect(state.file).toHaveBeenCalledTimes(1);
});

it('preserves a P1 target without a second product lookup or returning credentials', async () => {
  const { redeemSpec } = await import('./pilotSpec.server');
  const signIn = vi.fn(async () => Response.json({success:true,token:'pilot-session'}));
  vi.stubGlobal('fetch', signIn);
  vi.stubEnv('AI_WRITER_LINK_SECRET','test-only');
  try {
    const response = await post('review', { handoff: { host: 'codex', productId: 91, productName: 'P1',
      topic: 'Dashboard', description:'Refresh the board', sourceIds:[3], prompt:'Check refresh', language:'en' } });
    const result = await response.json();
    expect(result).toEqual({ok:true,code:expect.stringMatching(/^[a-f0-9]{64}$/)});
    expect(state.products).not.toHaveBeenCalled();
    expect(redeemSpec(result.code, 'claude')).toBeNull();
    const grant = redeemSpec(result.code, 'codex');
    expect(grant?.task).toMatchObject({productId:91,productName:'P1',recording:'example',topic:'Dashboard'});
    expect(grant?.task.evidence).not.toContain('Unrelated');
    expect(redeemSpec(result.code, 'codex')).toBeNull();
    expect(state.save).not.toHaveBeenCalled();
  } finally { vi.unstubAllEnvs(); vi.unstubAllGlobals(); }
});
