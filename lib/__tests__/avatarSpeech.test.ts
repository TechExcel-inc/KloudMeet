import { NextRequest } from 'next/server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { GET, POST, DELETE } from '@/app/api/account/company/avatars/speech/route';
import { speechEndpoint } from '../lipSync';

const hooks = vi.hoisted(() => ({ lip: vi.fn(() => ({ Key: 'face.mp4' })), after: vi.fn(), render: vi.fn(), stop: vi.fn() }));
vi.mock('next/server', async importOriginal => ({
  ...await importOriginal<typeof import('next/server')>(), after: hooks.after,
}));
vi.mock('../lipSync.server', () => ({
  lipObject: hooks.lip,
  lipSyncConfigured: () => true,
  renderTalkingWrite: hooks.render,
  stopLipSync: hooks.stop,
  talkingStatus: async () => ({ done: 0, total: 2, running: false }),
}));
vi.mock('../writingPortrait.server', () => ({ portraitVideoRef: async () => 'photo:crop', writingPortraitUrl: async () => 'https://storage.test/photo' }));

const request = (method: string) => new NextRequest('https://meet.test' + speechEndpoint('abc', 'legacy-3'), {
  method, headers: { Authorization: 'Bearer session' },
});
const remote = vi.fn();
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('NEXT_PUBLIC_REMOTE_API', 'https://remote.test');
  vi.stubGlobal('fetch', remote);
  remote.mockImplementation(async (url: string, init: RequestInit) => {
    if (url.endsWith('/writing')) return Response.json({ writings: [{
      id: 'legacy-3', portraitRef: 'portrait', voice: 'marin', status: 'READY',
      presentation: { language: 'en', slides: [{ narration: 'One', startSec: 0, endSec: 4 }, { narration: 'Voice only', startSec: 4, endSec: 9 }, { narration: 'Two', startSec: 9, endSec: 14 }] },
    }] });
    if (url.endsWith('/summary')) return Response.json({ recording: { id: 8, canEditWriting: true, scenes: [{ atMs: 0, kind: 'screen' }, { atMs: 4000, kind: 'voice' }, { atMs: 9000, kind: 'camera' }] } });
    return Response.json({ url: 'https://storage.test/audio-' + JSON.parse(String(init.body)).section });
  });
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

it('leaves playback read-only and starts the opening section after saving', async () => {
  expect((await GET(request('GET'))).status).toBe(200);
  expect(hooks.lip).toHaveBeenCalledWith(8, expect.any(String), 'photo:crop');
  expect(hooks.after).not.toHaveBeenCalled();
  expect((await POST(request('POST'))).status).toBe(200);
  await hooks.after.mock.calls[0][0]();
  const [id, write] = hooks.render.mock.calls[0];
  expect(id).toBe('8/legacy-3');
  expect(write.sections).toHaveLength(1);
  expect(write.sections[0].index).toBe(0);
  expect(await write.sections[0].audioUrl()).toBe('https://storage.test/audio-0');
  expect(await write.imageUrl()).toBe('https://storage.test/photo');
  expect((await DELETE(request('DELETE'))).status).toBe(200);
  expect(hooks.stop).toHaveBeenCalledWith(8, 'legacy-3');
});

it('does not allow a viewer to submit a paid job', async () => {
  remote.mockResolvedValueOnce(Response.json({ writings: [{ id: 'legacy-3', portraitRef: 'p' }] }))
    .mockResolvedValueOnce(Response.json({ recording: { id: 8, canEditWriting: false } }));
  expect((await POST(request('POST'))).status).toBe(403);
  expect(hooks.after).not.toHaveBeenCalled();
});
