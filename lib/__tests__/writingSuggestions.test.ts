import { describe, expect, it } from 'vitest';
import { isDefaultMeetingTitle, shapeWritingSuggestions, summaryPlan, type WritingProduct } from '@/lib/replayWriting';

const fallback = {
  brief: { name: 'Brief', description: 'Short summary' },
  standard: { name: 'Standard', description: 'Medium summary' },
  detail: { name: 'Detailed', description: 'Long summary' },
};
const products: WritingProduct[] = [
  { id: 1, name: 'Kloud Meet', coding: true, testing: true },
  { id: 2, name: 'DevSuite', coding: false, testing: true },
];
const item = (type: string, name: string, extra: Record<string, unknown> = {}) =>
  ({ type, name, description: `${name} covers it`, minutes: 5, ...extra });
const MIN = 60;
const shape = (suggestions: unknown[], seconds = 20 * MIN, list: WritingProduct[] | null = products, meetingTitle?: string) =>
  shapeWritingSuggestions({ suggestions, ...(meetingTitle ? { meetingTitle } : {}) }, list, seconds, fallback);

describe('AI Write summary levels', () => {
  it('offers Brief and Detailed under 30 minutes, and Standard from 30 minutes', () => {
    expect(Object.keys(summaryPlan(29 * MIN))).toEqual(['brief', 'detail']);
    expect(Object.keys(summaryPlan(30 * MIN))).toEqual(['brief', 'standard', 'detail']);
  });

  it('lets the detailed summary grow with the meeting', () => {
    expect(summaryPlan(20 * MIN).detail).toEqual([5, 10]);
    expect(summaryPlan(45 * MIN).detail).toEqual([10, 20]);
    expect(summaryPlan(75 * MIN).detail).toEqual([20, 30]);
    expect(summaryPlan(120 * MIN).detail).toEqual([30, 40]);
  });

  it('always offers the planned summaries, named after the meeting title', () => {
    const { suggestions, meetingTitle } = shape([item('recap', 'Plan')], 45 * MIN, products, 'Weekly sync');
    expect(meetingTitle).toBe('Weekly sync');
    expect(suggestions.map(s => [s.type, s.name, s.minutes])).toEqual([
      ['brief', 'Weekly sync · Brief', 3], ['standard', 'Weekly sync · Standard', 5], ['detail', 'Weekly sync · Detailed', 20],
      ['recap', 'Plan', 5],
    ]);
  });

  it('keeps the AI names and moves its lengths to the nearest allowed one', () => {
    const { suggestions } = shape([item('detail', 'Sync in detail', { minutes: 10 }), item('brief', 'Sync recap', { minutes: 20 })], 120 * MIN);
    expect(suggestions.slice(0, 3).map(s => [s.name, s.minutes])).toEqual([
      ['Sync recap', 5], ['Meeting summary · Standard', 10], ['Sync in detail', 30],
    ]);
  });

  it('drops a Standard summary for a short meeting', () => {
    const { suggestions } = shape([item('standard', 'Middle')], 10 * MIN);
    expect(suggestions.map(s => s.type)).toEqual(['brief', 'detail']);
  });
});

describe('AI Write suggestion groups', () => {
  it('keeps one coding and one testing write per product, grouped by product', () => {
    const { suggestions } = shape([
      item('testing', 'DevSuite run', { productId: 2 }),
      item('testing', 'Meet cases', { productId: 1 }),
      item('coding', 'Meet change', { productId: 1 }),
      item('coding', 'Meet change again', { productId: 1 }),
      item('coding', 'DevSuite code', { productId: 2 }),
      item('coding', 'Unknown product', { productId: 9 }),
      item('coding', 'No product'),
    ]);
    expect(suggestions.slice(2).map(s => [s.name, s.productId])).toEqual([
      ['Meet change', 1], ['Meet cases', 1], ['DevSuite run', 2],
    ]);
  });

  it('keeps a few unassigned specs when no product list is known', () => {
    const { suggestions } = shape([
      item('coding', 'A', { productId: 1 }), item('testing', 'B'), item('coding', 'C'), item('coding', 'D'), item('testing', 'E'),
    ], 20 * MIN, null);
    const specs = suggestions.slice(2);
    expect(specs.map(s => s.name)).toEqual(['A', 'B', 'C', 'D']);
    expect(specs.every(s => s.productId === undefined)).toBe(true);
  });

  it('drops malformed items and caps topics', () => {
    const { suggestions } = shape([
      { type: 'recap', name: '', description: 'x', minutes: 3 },
      { type: 'recap', name: 'Bad length', description: 'x', minutes: 7 },
      ...['1', '2', '3', '4', '5', '6'].map(n => item('recap', `Topic ${n}`)),
    ]);
    expect(suggestions.filter(s => s.type === 'recap').map(s => s.name)).toEqual(['Topic 1', 'Topic 2', 'Topic 3', 'Topic 4', 'Topic 5']);
  });
});

describe('Meeting titles an AI summary may replace', () => {
  const owner = { fullName: 'Ann Lee', username: 'ann' };
  it('replaces an empty title or the personal room title', () => {
    expect(isDefaultMeetingTitle(null, owner)).toBe(true);
    expect(isDefaultMeetingTitle('  ', owner)).toBe(true);
    expect(isDefaultMeetingTitle("Ann Lee's Room", owner)).toBe(true);
    expect(isDefaultMeetingTitle("ann's Room", owner)).toBe(true);
  });
  it('never replaces a title someone typed', () => {
    expect(isDefaultMeetingTitle('Sprint review', owner)).toBe(false);
    expect(isDefaultMeetingTitle("Bob's Room", owner)).toBe(false);
  });
});
