import { describe, expect, it } from 'vitest';
import { isWritingLength, shapeWritingSuggestions, summaryLengthChoices, writingSeconds } from '../replayWriting';

const dense = [{ id: 1, content: 'We agreed to test the new flow. '.repeat(480) }];
const sparse = Array(100).fill({ content: 'We agreed to test the new flow.' });
const fallback = { brief: { name: 'Meeting', description: 'Highlights' }, detail: { name: 'Meeting', description: 'Context' } };

describe('summary playback choices', () => {
  it('uses evidence and recording length together', () => {
    const groups = summaryLengthChoices(1189, dense);
    expect(groups.brief.map(writingSeconds)).toEqual([30, 60]);
    expect(groups.detail.map(writingSeconds)).toEqual([300]);
    expect(summaryLengthChoices(1189, sparse).detail).toEqual([]);
    expect(summaryLengthChoices(60, dense).detail).toEqual([]);
    expect(summaryLengthChoices(1189, dense, { briefOnly: true }).detail).toEqual([]);
  });

  it('uses model estimates and handles multilingual speech', () => {
    const lines = [{ content: '验证新功能并明确验收条件。'.repeat(500) }];
    const groups = summaryLengthChoices(1200, lines, { briefSeconds: 90, detailSeconds: 420 });
    expect(groups.brief[1]).toBe(1.5);
    expect(groups.detail[0]).toBe(7);
  });

  it('keeps ordered, valid, non-overlapping choices even with malformed estimates', () => {
    for (const clock of [1, 2, 3, 5, 14, 29, 30, 90, 119, 120, 121, 300, 540, 3600, 10000]) {
      const { brief, detail } = summaryLengthChoices(clock, dense, { briefSeconds: -10, detailSeconds: 1e20 });
      expect(brief.length).toBeGreaterThan(0);
      expect(brief.length).toBeLessThanOrEqual(3);
      expect(detail.length).toBe(clock < 120 ? 0 : 1);
      const all = [...brief, ...detail];
      expect(all.every(n => isWritingLength(n) && writingSeconds(n) <= clock)).toBe(true);
      expect(all).toEqual([...new Set(all)].sort((a,b) => a-b));
    }
  });

  it('uses the maximum useful coverage across both levels, including the 20-minute boundary', () => {
    const long = [{ content: 'A customer needs predictable playback after reopening. '.repeat(1800) }];
    for (const [maxCoverageSeconds, count] of [[1200, 3], [1800, 5]]) {
      const { brief, detail } = summaryLengthChoices(6000, long, { maxCoverageSeconds });
      expect([...brief, ...detail]).toHaveLength(count);
    }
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
  expect(specs[1]).toMatchObject({ productId: 2, sourceIds: [13] });
});
