import { beforeEach, expect, it, vi } from 'vitest';
import type { Recording, RecordingWriting } from '@prisma/client';
import { editLanguages } from '../writingLanguages.server';

const mocks = vi.hoisted(() => ({
  findMany: vi.fn(),
  updateMany: vi.fn(),
  create: vi.fn(),
  generate: vi.fn(),
  after: vi.fn(),
  queue: vi.fn(),
  stop: vi.fn(),
}));
vi.mock('../lipSync.server', () => ({ queueLipSync: mocks.queue, stopLipSync: mocks.stop }));
vi.mock('next/server', () => ({ after: mocks.after }));
vi.mock('../db', () => ({
  prisma: {
    recordingWriting: mocks,
    $transaction: (fn: (tx: unknown) => unknown) =>
      fn({ recordingWriting: mocks, $queryRaw: vi.fn() }),
  },
}));
vi.mock('../billing/limits', () => ({ checkAiSummaryQuota: async () => null }));
vi.mock('../replayWriting.server', () => ({
  generateReplayWriting: mocks.generate,
  loadWritingTranscript: async () => [{}],
  writingState: (r: RecordingWriting) => ({
    ...r,
    ...(r.content as object),
    presentation: r.content,
  }),
}));
const recording = { id: 5 } as Recording;
const original = {
  id: 'a', recordingId: 5, name: 'Demo', description: '', voice: 'marin', startedAt: new Date(),
  status: 'READY',
  minutes: 2,
  content: { language: 'en', type: 'recap' },
} as RecordingWriting;
const translated = {
  ...original,
  id: 'b',
  content: { language: 'zh', type: 'recap', editionOf: 'a', title: '演示', slides: [{title:'演示', narration:'今天介绍新功能。'}] },
};
const other = { ...original, id: 'other' };
const save = (languages: string[]) =>
  editLanguages(recording, 1, original, { name: 'Demo', description: '' }, 'marin', languages);
beforeEach(() => {
  vi.clearAllMocks();
  mocks.findMany.mockResolvedValue([original, other]);
  mocks.updateMany.mockResolvedValue({ count: 1 });
});
it('queues the saved portrait without rewriting the script and stops when cleared', async () => {
  for (const portraitRef of ['chosen', null]) {
    const row = portraitRef ? original : { ...original, content: { ...original.content as object, portraitRef: 'chosen' } };
    await editLanguages(recording, 1, row, { name: 'Demo', description: '' }, 'marin', ['en'], portraitRef);
    if (portraitRef) await mocks.after.mock.calls[0][0]();
    expect(mocks.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ content: expect.objectContaining({ portraitRef, language: 'en' }) }),
    }));
  }
  expect(mocks.queue).toHaveBeenCalledWith(5, 'a');
  expect(mocks.stop).toHaveBeenCalledWith(5, 'a');
  expect(mocks.generate).not.toHaveBeenCalled();
});
it.each([true, false])('saves presenter animation %s in voice settings without rewriting the script', async enabled => {
  await editLanguages(recording, 1, original, { name: 'Demo', description: '' }, 'marin', ['en'], 'chosen',
    undefined, false, undefined, enabled);
  await Promise.all(mocks.after.mock.calls.map(([task]) => task()));
  expect(mocks.updateMany).toHaveBeenCalledWith(expect.objectContaining({
    data: expect.objectContaining({ content: expect.objectContaining({ lipSyncOff: !enabled }) }),
  }));
  expect(enabled ? mocks.queue : mocks.stop).toHaveBeenCalledWith(5, 'a');
  expect(enabled ? mocks.stop : mocks.queue).not.toHaveBeenCalled();
  expect(mocks.generate).not.toHaveBeenCalled();
});
it('passes the portrait to newly requested translations', async () => {
  await editLanguages(recording, 1, original, { name: 'Demo', description: '' }, 'marin', ['en','zh'], 'chosen');
  await Promise.all(mocks.after.mock.calls.map(([task]) => task()));
  expect(mocks.generate.mock.calls[0][5].portraitRef).toBe('chosen');
});
it('rejects empty and ambiguous language lists before making any writes', async () => {
  for (const list of [[], ['auto'], ['en', 'en'], ['xx']])
    expect(await save(list)).toMatchObject({ status: 400 });
  expect(mocks.updateMany).not.toHaveBeenCalled();
});
it('disables only the selected family language and restores it without generating', async () => {
  mocks.findMany.mockResolvedValue([original, translated, other]);
  expect(await save(['zh'])).toEqual({ selectedId: 'b', pending: false });
  expect(mocks.updateMany).toHaveBeenCalledWith({
    where: { recordingId: 5, id: { in: ['a'] } },
    data: { status: 'LANGUAGE_OFF' },
  });
  mocks.findMany.mockResolvedValue([original, { ...translated, status: 'LANGUAGE_OFF' }, other]);
  await save(['en', 'zh']);
  expect(mocks.updateMany).toHaveBeenCalledWith({
    where: { recordingId: 5, id: { in: ['a', 'b'] } },
    data: { status: 'READY' },
  });
  expect(mocks.create).not.toHaveBeenCalled();
});
it('keeps the last playable version until a replacement succeeds', async () => {
  expect(await save(['zh', 'ko'])).toEqual({ selectedId: 'a', pending: true });
  expect(mocks.create).toHaveBeenCalledTimes(2);
  expect(mocks.updateMany).toHaveBeenCalledTimes(1);
  await mocks.after.mock.calls[0][0]();
  expect(mocks.generate.mock.calls.map((call) => call[5].language)).toEqual(['zh', 'ko']);
  for (const call of mocks.generate.mock.calls)
    expect(call[5]).toMatchObject({ editionOf: 'a', disableAfterSuccess: ['a'] });
});
it('rejects simultaneous edits without duplicating generation', async () => {
  mocks.findMany.mockResolvedValueOnce([original]).mockResolvedValueOnce([original, translated]);
  await expect(save(['zh'])).rejects.toThrow('Language selection changed');
  expect(mocks.create).not.toHaveBeenCalled();
});

it('replaces a mislabeled edition only after successful generation', async () => {
  mocks.findMany.mockResolvedValue([original, {...translated, content:{...translated.content,
    slides:[{title:'Demo', narration:'The product team reviewed the latest updates to the feature today.'}]}}]);
  expect(await save(['en','zh'])).toMatchObject({pending:true});
  await mocks.after.mock.calls[0][0]();
  expect(mocks.generate.mock.calls[0][5]).toMatchObject({language:'zh',disableAfterSuccess:['b']});
});
it('can explicitly rebuild one translation from the original while keeping the current version until success', async () => {
  mocks.findMany.mockResolvedValue([original, translated]);
  await editLanguages(recording, 1, translated, { name:'Demo', description:'' }, 'marin', ['en','zh'], null, null, true);
  await mocks.after.mock.calls[0][0]();
  expect(mocks.generate.mock.calls[0][5]).toMatchObject({
    language:'zh', edit:{presentation:original.content}, disableAfterSuccess:['b'],
  });
});
