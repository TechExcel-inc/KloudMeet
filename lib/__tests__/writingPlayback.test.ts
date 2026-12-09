import { describe, expect, it } from 'vitest';
import type { WritingBlock, WritingDocument } from '@/lib/writingDocument';
import { cueSpan, followScrollTop, imageLines, playbackCue, playbackLengths, playbackSections } from '@/lib/writingPlayback';

const image: WritingBlock = { kind: 'image', shot: { key: 'a', startMs: 0, endMs: null }, seconds: 0 };
const section = (index: number, blocks: WritingBlock[]) => ({ index, title: `S${index}`, startSec: 0, endSec: 40, blocks });
const doc = (...groups: ReturnType<typeof section>[][]): WritingDocument => ({
  title: 'T', description: '', language: 'en', reviewTerms: [], groups: groups.map(sections => ({ sections })),
});

describe('playbackSections', () => {
  it('reads in document order and skips sections with nothing to read', () => {
    const queue = playbackSections(doc([section(2, [{ kind: 'text', text: 'Later.' }])], [section(0, [image]), section(1, [{ kind: 'item', text: 'Check.' }])]));
    expect(queue.map(item => item.index)).toEqual([2, 1]);
  });

  it('gives each sentence its share of the narration, ending at 1', () => {
    const [only] = playbackSections(doc([section(0, [{ kind: 'text', text: 'One two. Three four five six.' }])]));
    expect(only.lines.map(line => [line.block, line.sentence])).toEqual([[0, 0], [0, 1]]);
    expect(only.lines[0].end).toBeCloseTo(1 / 3);
    expect(only.lines[1].end).toBeCloseTo(1);
  });
});

describe('playbackCue', () => {
  const blocks: WritingBlock[] = [{ kind: 'text', text: 'One. Two.' }, image, { kind: 'text', text: 'Three. Four.' }];
  const [only] = playbackSections(doc([section(7, blocks)]));
  it('follows the sentences, with the screenshot from the sentence that leads to it', () => {
    expect(playbackCue(only, blocks, 0)).toEqual({ section: 7, block: 0, sentence: 0, line: 0, image: null });
    expect(playbackCue(only, blocks, 0.3)).toEqual({ section: 7, block: 0, sentence: 1, line: 1, image: 1 });
    expect(playbackCue(only, blocks, 0.6)).toEqual({ section: 7, block: 2, sentence: 0, line: 2, image: 1 });
    expect(playbackCue(only, blocks, 1)).toEqual({ section: 7, block: 2, sentence: 1, line: 3, image: 1 });
  });

  it('lists the sentences read while a screenshot is shown', () => {
    expect(imageLines(only, blocks, 1)).toEqual([1, 2, 3]);
    expect(imageLines(only, blocks, 0)).toEqual([]);
  });
});

describe('cueSpan', () => {
  const [only] = playbackSections(doc([section(0, [{ kind: 'text', text: 'One two. Three four five six.' }])]));
  it('gives the start and end of the sentence being read', () => {
    expect(cueSpan(only, 0.1)).toEqual({ start: 0, end: only.lines[0].end });
    expect(cueSpan(only, 0.5)).toEqual({ start: only.lines[0].end, end: 1 });
    expect(cueSpan(only, 1)).toEqual({ start: only.lines[0].end, end: 1 });
  });
});

describe('followScrollTop', () => {
  const view = { top: 1000, height: 800 };
  it('leaves the page alone while the sentence is comfortably in view', () => {
    expect(followScrollTop(view, { markTop: 1300, markBottom: 1330 })).toBeNull();
  });

  it('brings a sentence below the view up to the upper third', () => {
    expect(followScrollTop(view, { markTop: 2000, markBottom: 2030 })).toBe(2000 - 240);
  });

  it('shows the heading of a section that has just started', () => {
    expect(followScrollTop(view, { markTop: 2060, markBottom: 2090, headingTop: 2000 })).toBe(Math.round(2000 - 800 * 0.14));
  });

  it('scrolls the screenshot the sentence leads to into view, keeping the sentence in sight', () => {
    const top = followScrollTop(view, { markTop: 1300, markBottom: 1330, shotTop: 1360, shotBottom: 2100 })!;
    expect(top).toBeGreaterThan(1000);
    expect(top).toBeLessThanOrEqual(1300 - 48);
    // A screenshot that fits is shown whole.
    const fits = followScrollTop(view, { markTop: 1300, markBottom: 1330, shotTop: 1360, shotBottom: 1900 })!;
    expect(fits + 800).toBeGreaterThanOrEqual(1900);
  });

  it('shows a screenshot above the sentence whole when both fit', () => {
    const top = followScrollTop({ top: 1300, height: 800 }, { markTop: 1700, markBottom: 1730, shotTop: 1150, shotBottom: 1650 })!;
    expect(top).toBeLessThanOrEqual(1150 - 76);
    expect(top + 800).toBeGreaterThanOrEqual(1730);
    expect(followScrollTop({ top: 1060, height: 800 }, { markTop: 1700, markBottom: 1730, shotTop: 1150, shotBottom: 1650 })).toBeNull();
  });

  it('keeps clear of the play bar at the top', () => {
    expect(followScrollTop(view, { markTop: 1010, markBottom: 1040, shotTop: 1060, shotBottom: 1500 })).toBe(1010 - 128);
  });

  it('ignores a screenshot far above the sentence', () => {
    expect(followScrollTop(view, { markTop: 1300, markBottom: 1330, shotTop: 400, shotBottom: 900 })).toBeNull();
  });
  it('shows a screenshot that fits whole when the sentence above it is too long to go with it', () => {
    // Sentence 1000–1250, screenshot 1270–1900: 900 px together, the view has room for about 700.
    const top = followScrollTop(view, { markTop: 1000, markBottom: 1250, shotTop: 1270, shotBottom: 1900 })!;
    expect(top + 800 * 0.98).toBeGreaterThanOrEqual(1900);
    expect(top + 76 * 0.75).toBeLessThanOrEqual(1270);
    // Already whole in view: left alone.
    expect(followScrollTop({ top: 1150, height: 800 }, { markTop: 1000, markBottom: 1250, shotTop: 1270, shotBottom: 1900 })).toBeNull();
  });

  it('shows a screenshot taller than the view from its top when the sentence is far above it', () => {
    expect(followScrollTop(view, { markTop: 1000, markBottom: 1230, shotTop: 1300, shotBottom: 2300 })).toBe(1300 - 76);
  });
});

describe('playbackLengths', () => {
  it('uses the estimates while no voice is known', () => {
    expect(playbackLengths([30, 20, 10], {})).toEqual([30, 20, 10]);
  });

  it('scales the sections still unknown by how the known voices compare with their estimates', () => {
    // The first two voices run 20% longer than estimated: so will the rest, about.
    const lengths = playbackLengths([30, 20, 10, 40], { 0: 36, 1: 24 });
    expect(lengths).toEqual([36, 24, 12, 48]);
    expect(lengths.reduce((sum, length) => sum + length, 0)).toBe(120);
  });

  it('keeps the total steady as the other voices arrive', () => {
    const estimates = [30, 20, 10, 40];
    const actual = [36, 24, 12, 48];
    const totals = [2, 3, 4].map(known => playbackLengths(estimates,
      Object.fromEntries(actual.slice(0, known).map((length, at) => [at, length]))).reduce((a, b) => a + b, 0));
    expect(totals).toEqual([120, 120, 120]);
  });

  it('keeps the correction within reason and ignores broken lengths', () => {
    expect(playbackLengths([100, 100], { 0: 1 })).toEqual([1, 50]);
    expect(playbackLengths([10, 10], { 0: Number.NaN, 1: 0 })).toEqual([10, 10]);
    expect(playbackLengths([10, 10], [undefined, 15])).toEqual([15, 15]);
  });
});
