import { expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { DELETE } from './route';

const fixture = vi.hoisted(() => ({
  remove: vi.fn(), manager: false, restore: vi.fn(), active: vi.fn(),
}));
vi.mock('@/lib/recordingShare', () => ({
  loadManagedRecording: async () => fixture.manager
    ? { recording: { id: 9, status: 'READY' } } : new Response(null, { status: 403 }),
  isRecordingResponse: (value: unknown) => value instanceof Response,
}));
vi.mock('@/lib/db', () => ({
  prisma: {
    recordingWriting: { findUnique: async () => ({}) },
    $transaction: (fn: (tx: unknown) => unknown)=>fn({recordingWriting:{deleteMany:fixture.remove,findMany:async()=>[],findUnique:async()=>({}),updateMany:fixture.restore}}),
  },
}));
vi.mock('@/lib/replayWriting.server', () => ({
  writingState:fixture.active, WRITING_STALE_MS: 600000, loadWritings: async () => [{ id: 'legacy-5' }],
}));
const remove = () => DELETE(new NextRequest('https://example.org/api/recordings/test/writing', {
  method: 'DELETE', body: JSON.stringify({ id: 'legacy-3' }),
}), { params: Promise.resolve({ id: 'test' }) });

it('rejects viewers, protects active jobs and removes only the selected recording write', async () => {
  expect((await remove()).status).toBe(403);
  expect(fixture.remove).not.toHaveBeenCalled();
  fixture.manager = true;
  fixture.remove.mockResolvedValueOnce({ count: 0 }).mockResolvedValueOnce({ count: 1 });
  expect((await remove()).status).toBe(409);
  expect(await (await remove()).json()).toMatchObject({ writings: [{ id: 'legacy-5' }] });
  expect(fixture.remove).toHaveBeenCalledWith({ where: {
    recordingId: 9, id: 'legacy-3', OR: [
      { status: { notIn: ['GENERATING','SUPERSEDED'] } },
      { status: 'GENERATING', startedAt: { lte: expect.any(Date) } },
    ],
  } });
});

it('restores the prior language edition only when dismissing a completed repair', async()=>{
  fixture.manager=true;
  fixture.active.mockReturnValueOnce({canApplyRepair:true,sourceId:'legacy-5',type:'brief'});
  fixture.remove.mockResolvedValueOnce({count:1});
  expect((await remove()).status).toBe(200);
  expect(fixture.restore).toHaveBeenCalledWith({where:{recordingId:9,id:'legacy-5',status:'SUPERSEDED'},data:{status:'READY'}});
});
