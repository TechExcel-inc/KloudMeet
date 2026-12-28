import { expect, test, vi } from 'vitest';
import { POST } from './route';

const { findUnique, create } = vi.hoisted(() => ({ findUnique: vi.fn(), create: vi.fn() }));
vi.mock('@/lib/db', () => ({
  prisma: { recording: { findUnique }, recordingPresence: { create } },
}));

test('only a recording bot for a current full recording can log stage changes', async () => {
  const time = Date.now();
  const send = (kind: string, token = 'test') =>
    POST(
      new Request('http://localhost/api/recordings/scene', {
        method: 'POST',
        body: JSON.stringify({ token, kind, time }),
      }),
    );
  expect((await send('camera', '')).status).toBe(400);
  expect((await send('unknown')).status).toBe(400);
  expect(findUnique).not.toHaveBeenCalled();
  expect((await send('camera')).status).toBe(404);
  const record = { id: 4, createdAt: new Date(time - 300), mode: 'full', status: 'PROCESSING' };
  for (const change of [{ mode: 'ai_notes' }, { status: 'READY' }, { deletedAt: new Date() }]) {
    findUnique.mockResolvedValueOnce({ ...record, ...change });
    await send('screen');
  }
  expect(create).not.toHaveBeenCalled();
  findUnique.mockResolvedValueOnce(record);
  expect((await send('camera')).status).toBe(204);
  expect(findUnique).toHaveBeenLastCalledWith(
    expect.objectContaining({ where: { activityToken: 'test' } }),
  );
  expect(create).toHaveBeenCalledWith({
    data: { recordingId: 4, identity: 'stage', kind: 'scene', name: 'camera', on: true, atMs: 300 },
  });
});
