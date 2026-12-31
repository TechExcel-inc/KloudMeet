import { describe, expect, it } from 'vitest';
import { improveLengthChoices, isWritingLength, shapeWritingSuggestions, summaryLengthChoices, summaryLimits, writingSeconds, writingDurationMetadata } from '../replayWriting';

const dense = [{ id: 1, content: 'We agreed to test the new flow. '.repeat(480) }];
const sparse = Array(100).fill({ content: 'We agreed to test the new flow.' });
const fallback = { brief: { name: 'Meeting', description: 'Highlights' }, detail: { name: 'Meeting', description: 'Context' } };

describe('summary playback choices', () => {
  it('uses evidence and recording length together', () => {
    const groups = summaryLengthChoices(1189, dense);
    expect(groups.brief.map(writingSeconds)).toEqual([150, 300, 570]);
    expect(groups.detail.map(writingSeconds)).toEqual([690, 930]);
    expect(summaryLengthChoices(1189, sparse).detail).toEqual([]);
    expect(summaryLengthChoices(60, dense).detail).toEqual([]);
    expect(summaryLengthChoices(1189, dense, { briefOnly: true }).detail).toEqual([]);
  });

  it('uses model estimates and handles multilingual speech', () => {
    const lines = [{ content: '验证新功能并明确验收条件。'.repeat(500) }];
    const groups = summaryLengthChoices(1200, lines, { briefSeconds: 90, detailSeconds: 420 });
    expect(groups.brief[1]).toBe(1.5);
    expect(groups.detail[0]).toBeGreaterThan(groups.brief[2]);
    expect(groups.detail.length).toBeLessThanOrEqual(3);
  });

  it('keeps each depth ordered and valid even with malformed estimates', () => {
    for (const clock of [1, 2, 3, 5, 14, 29, 30, 90, 119, 120, 121, 300, 540, 3600, 10000]) {
      const { brief, detail } = summaryLengthChoices(clock, dense, { briefSeconds: -10, detailSeconds: 1e20 });
      expect(brief.length).toBeGreaterThan(0);
      expect(brief.length).toBeLessThanOrEqual(3);
      expect(detail.length).toBeLessThanOrEqual(3);
      if (clock < 120) expect(detail).toEqual([]);
      const all = [...brief, ...detail];
      expect(all.every(n => isWritingLength(n) && writingSeconds(n) <= clock)).toBe(true);
      for (const choices of clock < 600 ? [brief, detail] : [all]) {
        expect(choices).toEqual([...new Set(choices)].sort((a,b) => a-b));
        if (clock < 600) expect(choices.length).toBeLessThanOrEqual(2);
      }
    }
  });

  it('offers full coverage for a rich 8:21 meeting', () => {
    const { brief, detail } = summaryLengthChoices(501, dense);
    expect(brief.map(writingSeconds)).toEqual([150, 501]);
    expect(detail.map(writingSeconds)).toEqual([360, 501]);
    expect(writingDurationMetadata(detail[1])).toEqual({ writingSeconds: 501 });
  });

  it('keeps full coverage available in both groups despite a short estimate', () => {
    const timing = { briefSeconds: 45, detailSeconds: 150, maxCoverageSeconds: 150 };
    const result = shapeWritingSuggestions({ timing }, null, 501, dense, fallback);
    expect(result.suggestions.map(row => [row.type, ...row.choices.map(writingSeconds)]))
      .toEqual([['brief', 45, 501], ['detail', 270, 501]]);
    expect(summaryLengthChoices(501, sparse, timing).brief.every(n => writingSeconds(n) < 501)).toBe(true);
    expect(summaryLengthChoices(501, dense, { briefOnly: true }).detail).toEqual([]);
    expect(summaryLengthChoices(600, dense).brief.slice(-1)[0]).toBe(5);
  });

  it('extends only evidence-backed short summaries and collapses similar choices', () => {
    const timing = { maxCoverageSeconds: 660, detailSeconds: 600 };
    expect(summaryLengthChoices(599, dense, timing).detail.slice(-1)[0]).toBe(11);
    expect(summaryLengthChoices(600, dense, timing).detail.slice(-1)[0]).toBe(8);
    expect(summaryLengthChoices(501, sparse, timing).detail).toEqual([]);
    expect(summaryLengthChoices(501, dense, { detailSeconds: 660 }).detail.slice(-1)[0]).toBe(11);
    expect(summaryLengthChoices(10000, dense, { detailSeconds: 2400 }).detail.length).toBeLessThanOrEqual(2);
    expect(summaryLengthChoices(9000, [{content:'Rich evidence. '.repeat(12000)}]).detail).toEqual([40]);
  });

  it('scales the ceilings between 20 and 30 minutes and respects the 40-minute writing limit', () => {
    const rich = [{ content: 'A customer needs predictable playback after reopening. '.repeat(4000) }];
    for (const [minutes, briefMax, detailMax] of [[10,5,8],[20,10,16],[25,9.375,16.25],[30,7.5,15],[40,10,20],[60,15,30],[100,25,40],[120,30,40]]) {
      const clock = minutes * 60;
      expect(summaryLimits(clock, clock)).toEqual({brief:Math.floor(briefMax*60), detail:detailMax*60});
      const { brief, detail } = summaryLengthChoices(clock, rich);
      expect(brief).toHaveLength(3);
      expect(detail.length).toBeLessThanOrEqual(3);
      expect(detail.every((n, i) => !i || n >= detail[i - 1] * 1.2)).toBe(true);
      expect(brief[2]).toBe(Math.floor(briefMax*2)/2);
      expect(detail.slice(-1)[0]).toBe(Math.floor(detailMax*2)/2);
    }
  });

  it('honors a smaller content budget without losing the two groups', () => {
    const { brief, detail } = summaryLengthChoices(1200, dense, { maxCoverageSeconds: 300 });
    expect(brief[2]).toBeLessThan(detail[0]);
    expect(detail.slice(-1)[0]).toBe(5);
  });

  it('allows the model to return only a summary and drops unsupported suggestions', () => {
    const lines = [{ id: 1, content: 'The demo included new playback controls.' }];
    for (const suggestions of [[], [{ type: 'coding', name: 'Playback', description: 'Fix playback', lineRanges: [[8,9]] }]]) {
      expect(shapeWritingSuggestions({ suggestions }, null, 600, lines, fallback).suggestions.map(s => s.type)).toEqual(['brief']);
    }
  });

  it('omits redundant topics, merges engineering and keeps independent evidence', () => {
    const item = { name: 'Playback', description: 'Fix playback', lineRanges: [[1,1]] };
    const items = ['coding','testing','recap'].map(type => ({ ...item, type }));
    const shape = (suggestions: unknown[]) => shapeWritingSuggestions({ suggestions, engineeringPrimary: true },
      null, 60, [{ id: 1, content: 'Playback should resume at the same point after reopening.' }, { id: 2, content: 'The office move needs a separate budget decision by Friday.' }], fallback).suggestions.map(s => s.type);
    expect(shape(items)).toEqual(['brief','coding']);
    expect(shape([...items, { ...item, type: 'recap', independent: true }])).toEqual(['brief','coding']);
    expect(shape([...items, { ...item, type: 'recap', name: 'Office', independent: true, lineRanges: [[2,2]] }])).toEqual(['brief','coding','recap']);
  });
});

it('limits per-topic estimates independently of a long meeting and validates product recommendations', () => {
  const catalog = [{ id: 7, name: 'SiMeet', coding: true, testing: false }];
  const make = (maxCoverageSeconds: number, productId: number) => shapeWritingSuggestions({ suggestions: [{
    type: 'coding', name: 'Refresh', description: 'Save preference', seconds: 300, maxCoverageSeconds, productId,
    lineRanges: [[1, 1]], productReason: 'Playback settings', relatedProductIds: [7, 999],
  }] }, catalog, 7200, dense, fallback).suggestions.find(item => item.type === 'coding')!;
  expect(make(480, 7)).toMatchObject({ choices: [3, 5, 8], productId: 7, relatedProductIds: [7] });
  expect(make(1200, 7).choices.length).toBeLessThanOrEqual(3);
  expect(make(1800, 7).choices).toHaveLength(5);
  expect(make(480, 999).productId).toBeUndefined();
  expect(make(480, 999).productReason).toBeUndefined();
});

it('combines separate changes and tests per product, keeping distinct products separate', () => {
  const products = [1, 2].map(id => ({ id, name: 'Product ' + id, coding: true, testing: true }));
  const lines = ['Fix playback', 'Add export', 'Test export', 'Test playback'].map((content,i) => ({ id: i + 10, content }));
  const suggestions = lines.map(({ content }, i) => ({
    name: content, description: content, type: i < 2 ? 'coding' : 'testing',
    lineRanges: [[i + 1, i + 1]], productId: i === 3 ? 2 : 1,
  }));
  const specs = shapeWritingSuggestions({ suggestions }, products, 300, lines, fallback)
    .suggestions.filter(item => item.type === 'coding' || item.type === 'testing');
  expect(specs).toHaveLength(2);
  expect(specs[0]).toMatchObject({ productId: 1, sourceIds: [10,11,12], description: 'Fix playback Add export Test export' });
  expect(specs[1]).toMatchObject({ productId: 2, productName: 'Product 2', sourceIds: [13] });
});

it('offers Improve every five minutes the meeting has room for, and keeps the current length', () => {
  expect(improveLengthChoices(1800, 3)).toEqual(expect.arrayContaining([3, 5, 10, 15, 20, 25, 30]));
  expect(Math.max(...improveLengthChoices(789, 2))).toBeLessThanOrEqual(13);
  for (const clock of [5, 45, 170, 789, 1800, 9000]) {
    const choices = improveLengthChoices(clock);
    expect(choices.length).toBeGreaterThan(0);
    expect(choices).toEqual([...new Set(choices)].sort((a, b) => a - b));
    expect(choices.every(n => isWritingLength(n) && writingSeconds(n) <= clock)).toBe(true);
  }
});
