import { expect, it, vi } from 'vitest';
import type { Prisma } from '@prisma/client';
import { writingEditions } from '../writingEditions';
import { retireSummaryEditions } from '../summaryEditions.server';
import { buildReplayWriting, type ReplayWriting } from '../replayWriting';

function entry(id: string, type: ReplayWriting['type'], language = 'en'): ReplayWriting {
  const p = buildReplayWriting(
    { sections: [{ title: 'Report', text: 'The meeting ended.' }] },
    [],
    'Meeting',
  )!;
  p.language = language;
  return {
    id,
    type,
    language: 'auto',
    minutes: 3,
    voice: 'marin',
    status: 'READY',
    presentation: p,
    name: id,
    description: '',
  };
}
const old = entry('old', 'detail', 'en-US'),
  newest = entry('new', 'brief'),
  zh = entry('cn', 'detail', 'zh');
it('groups brief and detailed by actual narration language and keeps different specs accessible', () => {
  const groups = writingEditions(
    [
      old,
      zh,
      newest,
      entry('a', 'coding'),
      entry('b', 'coding'),
      entry('c', 'recap'),
      entry('d', undefined),
    ],
    'cn',
  );
  expect(groups.entries.map((e) => e.id)).toEqual(['cn', 'b', 'c', 'd']);
  expect(groups.editions.map((e) => e.id)).toEqual(['new', 'cn']);
  expect(groups.specs.map((e) => e.id)).toEqual(['a', 'b']);
});
it('keeps the playable edition and retry controls during a failed or pending generation', () => {
  const groups = writingEditions([
    old,
    { ...newest, status: 'GENERATING', presentation: null },
    { ...zh, status: 'FAILED', presentation: null },
  ]);
  expect(groups.entries).toEqual([old]);
  expect(groups.jobs).toHaveLength(2);
});
it('retires only older playable summaries from the same recording and output language', async () => {
  const items = [newest, entry('topic', 'recap'), entry('spec', 'coding'), zh, old];
  const updateMany = vi.fn();
  const findMany = vi
    .fn()
    .mockResolvedValue(
      items.map((w) => ({ id: w.id, content: { ...w.presentation, writingType: w.type } })),
    );
  const tx = { recordingWriting: { findMany, updateMany } } as unknown as Prisma.TransactionClient;
  await retireSummaryEditions(tx, 7, 'en');
  expect(findMany.mock.calls[0][0].where).toMatchObject({ recordingId: 7, status: 'READY' });
  expect(updateMany).toHaveBeenCalledWith({
    where: { recordingId: 7, status: 'READY', id: { in: ['old'] } },
    data: { status: 'SUPERSEDED' },
  });
  await retireSummaryEditions(tx, 7, 'zh');
  await retireSummaryEditions(tx, 7, 'auto');
  expect(updateMany).toHaveBeenCalledTimes(1);
});
