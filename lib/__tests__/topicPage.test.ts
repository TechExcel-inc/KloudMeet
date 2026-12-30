import { previewMatches } from '../livedoc/replayPage';
import { expect, it } from 'vitest';
import { readPresentation } from '../meetingPresentation';
import { buildReplayWriting } from '../replayWriting';
import { activePoint, pointTimes, spokenCount, topicPage, varyLayouts, visualContrast, visualFigure, visualPhrases, type TopicPage } from '../topicPage';
import { writingDocument } from '../writingDocument';
import { draftAssistant } from '../writingImprovements';

const text = '域名已迁移，证书已更新。接口仍需验证。';
const raw = { sections: [{ title: 'Cloud 配置', text,
  visualPhrases: ['接口仍需验证', '未讨论的产品', '域名已迁移', '域名已迁移', '证书已更新'] }] };
const brief = buildReplayWriting(raw, [], 'Cloud', false, 'zh', true)!;

it('persists only quoted visual phrases and restores their spoken order', () => {
  const slide = readPresentation(JSON.parse(JSON.stringify(brief)))!.slides[0];
  expect(slide.visualPhrases).toEqual(['域名已迁移', '证书已更新', '接口仍需验证']);
  const page = topicPage(slide)!;
  expect(activePoint(page, text, 1)).toBe(0);
  expect(activePoint(page, text, text.length)).toBe(2);
  expect(activePoint(page, text, 8)).toBe(1);
  expect(visualPhrases(['<svg>', 'https://example.org', '192.0.2.1', false, {}],
    '<svg> https://example.org 192.0.2.1')).toEqual([]);
});

it('illustrates older summaries without changing saved content, speech or evidence', () => {
  const old = buildReplayWriting(raw, [], 'Cloud', false, 'zh')!;
  const section = writingDocument({}, old, []).groups[0].sections[0];
  expect(old.slides[0].visualPhrases).toBeUndefined();
  expect(section.page?.points).toEqual(['域名已迁移', '证书已更新', '接口仍需验证']);
  expect(section.blocks).toEqual([{ kind: 'text', text }]);
  expect(topicPage({ ...old.slides[0], title: 'Li：Cloud 配置', speaker: 'Li' })?.title).toBe('Cloud 配置');
  expect(topicPage({ ...old.slides[0], specShotId: 100 })).toBeUndefined();
  expect(topicPage({ ...old.slides[0], part: 'expected' })).toBeUndefined();
});

it('keeps genuine screenshots and page links separate from the fallback image', () => {
  const doc = writingDocument({}, { ...brief, slides: [{ ...brief.slides[0],
    startSec: 4, endSec: 38, visualCues: [{ page: 3, sec: 5 }, { shot: 23, sec: 15 }, { page: 0, sec: 20 }],
  }] }, [{ key: '23', startMs: 15000, endMs: 22000 }]);
  const section = doc.groups[0].sections[0];
  expect(section.page?.pages).toEqual([{ page: 3, sec: 5 }]);
  expect(section.blocks.filter(block => block.kind === 'image')).toMatchObject([{ shot: { key: '23' }, seconds: 15 }]);
  expect(section.page?.points).toHaveLength(3);
});

it('only identifies a known assistant when a Pilot draft was supplied', () => {
  expect(draftAssistant(raw, 'pilot')).toBe('pilot');
  expect(draftAssistant(undefined, 'pilot')).toBeUndefined();
  expect(draftAssistant(raw, 'unknown')).toBeUndefined();
  expect(draftAssistant(raw, 'constructor')).toBeUndefined();
});

it('does not reveal a welcome screen or the wrong document at the same page number', () => {
  const viewport = { type: 'Kloud-ReplayViewport', ready: true, recordingId: 12, documentId: 4,
    revision: 7, page: 3, ms: 9000, width: 1, height: 1, left: 0, top: 0 };
  const check = (change: object) => previewMatches({ ...viewport, ...change }, 12, 'doc:12:4:7:3', 9000);
  expect(check({})).toBe(true);
  for (const change of [{ ready: false }, { recordingId: 13 }, { page: 0 }, { page: 2 },
    { documentId: 0 }, { documentId: 9 }, { revision: 8 }, { ms: 7000 }, { width: 0 }]) {
    expect(check(change)).toBe(false);
  }
});

it('finds a spoken count, but not a year, a date, a time or a version', () => {
  expect(spokenCount('这次一共清理了 78 台服务器')).toEqual({ value: '78', unit: '台' });
  expect(spokenCount('About 1,200 users signed in')).toEqual({ value: '1,200', unit: 'users' });
  expect(spokenCount('转化率提升 12.5%')).toEqual({ value: '12.5', unit: '%' });
  expect(spokenCount('只有 1 个问题')).toBeUndefined();
  expect(spokenCount('2026年12月28日上线')).toBeUndefined();
  expect(spokenCount('v2.3 版本 10:30 开会')).toBeUndefined();
});

it('keeps a figure or a before and after only when the words were said', () => {
  const said = '我们清理了 78 台服务器，之前权限混乱，现在统一由管理员分配。';
  expect(visualFigure({ phrase: '78 台服务器', label: '清理了' }, said)).toEqual({ phrase: '78 台服务器', label: '清理了' });
  expect(visualFigure({ phrase: '80 台服务器', label: '清理了' }, said)).toBeUndefined();
  expect(visualFigure({ phrase: '清理了', label: '之前权限混乱' }, said)).toBeUndefined();
  expect(visualContrast({ before: '之前权限混乱', after: '现在统一由管理员分配' }, said))
    .toEqual({ before: '之前权限混乱', after: '现在统一由管理员分配' });
  expect(visualContrast({ before: '之前权限混乱', after: '之前权限混乱' }, said)).toBeUndefined();
  expect(visualContrast({ before: '权限很好', after: '现在统一由管理员分配' }, said)).toBeUndefined();
  expect(visualContrast('之前权限混乱', said)).toBeUndefined();
});

it('lets the content pick the layout: number, settled point, change, then list', () => {
  const narration = '我们清理了 78 台服务器，之前权限混乱，现在统一由管理员分配。';
  const base = { title: '服务器清理', narration, speaker: '桂芙' };
  expect(topicPage({ ...base, visualFigure: { phrase: '78 台服务器', label: '清理了' } })!.layout).toBe('figure');
  const settled = topicPage({ ...base, visualPhrases: ['清理了'], decisions: ['统一由管理员分配'],
    visualContrast: { before: '之前权限混乱', after: '现在统一由管理员分配' } })!;
  expect(settled.layouts).toEqual(['quote', 'contrast', 'list']);
  expect(settled.decision).toBe('统一由管理员分配');
  expect(topicPage({ ...base, visualPhrases: ['清理了'] })!.layout).toBe('list');
  // Writes made before the new fields still get a number from the narration itself.
  expect(topicPage(base)!.figure).toMatchObject({ value: '78', unit: '台' });
});

it('does not show the same layout twice in a row when another one fits', () => {
  const page = (layouts: TopicPage['layouts']): { page: TopicPage } =>
    ({ page: { title: 't', points: ['a'], pages: [], layouts, layout: layouts[0] } });
  const result = varyLayouts([page(['figure', 'list']), page(['figure', 'list']), page(['figure']), page(['list'])]);
  expect(result.map(s => s.page.layout)).toEqual(['figure', 'list', 'figure', 'list']);
});

it('ties a day or date to a point only when its clause says exactly one', () => {
  const plan = 'ying 安排下周三完成回放页改版，周五做一次全员试用，并收集手机端反馈。';
  expect(pointTimes(['完成回放页改版', '全员试用', '收集手机端反馈'], plan)).toEqual(['下周三', '周五', undefined]);
  expect(pointTimes(['ship it', 'review'], 'We ship it next Monday and review on Friday.')).toEqual([undefined, undefined]);
  const page = topicPage({ title: '下周计划', narration: plan, speaker: 'ying', visualPhrases: ['完成回放页改版', '全员试用', '收集手机端反馈'], todos: ['发通知'] })!;
  expect(page.times).toEqual(['下周三', '周五', undefined]);
  expect(page.todo).toBe('发通知');
  // One dated point is not a route.
  expect(topicPage({ title: 't', narration: '周五试用，然后收集反馈。', speaker: 'ying', visualPhrases: ['试用', '收集反馈'] })!.times).toBeUndefined();
});

