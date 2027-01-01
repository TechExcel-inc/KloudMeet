import { expect, it, vi } from 'vitest';
import type { Prisma } from '@prisma/client';
import { narrationLanguages, writingEditions, playbackMeetingTitle } from '../writingEditions';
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
  expect(groups.entries.map((e) => e.id)).toEqual(['cn', 'c', 'd', 'a', 'b']);
  expect(groups.editions.map((e) => e.id)).toEqual(['new', 'cn']);
  expect(groups.sections.specs.map((e) => e.id)).toEqual(['a', 'b']);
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

it('keeps translations attached to their own topic and separates testing specs', () => {
  const original = entry('topic', 'recap');
  const translated = { ...entry('translation', 'recap', 'ja'), editionOf: original.id };
  const items = [original, translated, entry('other', 'recap'), entry('spec', 'testing')];
  const groups = writingEditions(items, original.id);
  expect(groups.sections.topics.map(item => item.id)).toEqual(['topic', 'other']);
  expect(groups.sections.specs.map(item => item.id)).toEqual(['spec']);
  expect(groups.editions.map(item => item.id)).toEqual(['topic', 'translation']);
  expect(writingEditions(items, translated.id).entries).toHaveLength(3);
  expect(writingEditions(items).sections.topics[0]).toBe(original);
});

it('reports the primary language first and other narrated passages only once', () => {
  const write = entry('summary', 'detail', 'zh');
  write.presentation!.slides[0].narration = '今天讨论发布。We agreed to ship tomorrow. We will test it first. 次の会議で確認します。';
  expect(narrationLanguages(write)).toEqual(['zh', 'en', 'ja']);
});

it('ignores product names and inline code and distinguishes Japanese from Chinese', () => {
  const write = entry('spec', 'coding', 'ja');
  write.presentation!.slides[0].narration = 'EAD Pilot X の製品仕様を確認します。 `const result = await load test`';
  expect(narrationLanguages(write)).toEqual(['ja']);
  write.presentation!.slides[0].narration += ' 다음 배포를 확인합니다.';
  expect(narrationLanguages(write)).toEqual(['ja', 'ko']);
});

it('recognizes short instructions and distinct Chinese passages in a Japanese topic', () => {
  const write = entry('topic', 'recap', 'ja');
  write.presentation!.slides[0].narration = '要件を確認します。请确认这个需求。Please try again.';
  expect(narrationLanguages(write)).toEqual(['ja', 'zh', 'en']);
});

it('switches the playback header back to the original summary after a translation', () => {
  const original = entry('original','brief','zh');
  original.presentation!.title = '每日站会';
  const english = {...entry('english','brief','en'), editionOf:original.id};
  english.presentation!.title = 'Daily standup';
  const spec = entry('plan','testing','en');
  const items = [original, english, spec];
  expect(playbackMeetingTitle(english,items)).toBe('Daily standup');
  expect(playbackMeetingTitle(original,items)).toBe('每日站会');
  expect(playbackMeetingTitle(spec,items)).toBe('Daily standup');
  expect(playbackMeetingTitle(spec,[spec])).toBeUndefined();
  expect(playbackMeetingTitle(undefined,items)).toBeUndefined();
});

it('uses the selected draft title even when no version is marked as a translation', () => {
  const english = entry('original', 'detail', 'en-US');
  const chinese = entry('other', 'brief', 'zh-CN');
  const japanese = entry('additional', 'detail', 'ja');
  english.presentation!.title = 'Sharing supplier responses';
  chinese.presentation!.title = '共享供应商回复';
  japanese.presentation!.title = '仕入先の回答を共有する';
  const items = [chinese, japanese, english];
  expect([english, chinese, japanese, english].map(item => playbackMeetingTitle(item, items)))
    .toEqual(['Sharing supplier responses', '共享供应商回复', '仕入先の回答を共有する', 'Sharing supplier responses']);
  expect(playbackMeetingTitle(entry('spec', 'coding', 'en'), items)).toBe('Sharing supplier responses');
  expect(playbackMeetingTitle(entry('other-spec', 'testing', 'de'), items)).toBeUndefined();
});

it('falls back to the recording header for missing or blank presentations', () => {
  const summary = entry('empty', 'brief');
  summary.presentation!.title = '  ';
  expect(playbackMeetingTitle(summary, [summary])).toBeUndefined();
  expect(playbackMeetingTitle({ ...summary, presentation: null }, [summary])).toBeUndefined();
});
