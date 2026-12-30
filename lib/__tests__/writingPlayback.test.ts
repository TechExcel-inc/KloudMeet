import { describe, expect, it } from 'vitest';
import type { WritingBlock, WritingDocument } from '@/lib/writingDocument';
import { continueAfterSeek, cueSpan, followScrollTop, imageLines, playbackCue, playbackSections } from '@/lib/writingPlayback';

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
});

describe('continueAfterSeek', () => {
  it('respects a loaded player even if a previous play request is stale', () => {
    const media = { readyState: 4, paused: true, ended: false };
    expect(continueAfterSeek(media, true)).toBe(false);
    expect(continueAfterSeek({ ...media, paused: false }, false)).toBe(true);
    expect(continueAfterSeek({ ...media, paused: false, ended: true }, true)).toBe(false);
  });

  it('keeps the requested state across repeated seeks while loading', () => {
    for (const requested of [true, false]) {
      const pending = continueAfterSeek(null, requested);
      expect(continueAfterSeek({ readyState: 0, paused: true, ended: false }, pending)).toBe(requested);
    }
  });
});
