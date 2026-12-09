import { describe, expect, it } from 'vitest';
import type { WritingBlock, WritingDocument } from '@/lib/writingDocument';
import {
  arrowHead,
  cameraFor,
  containSize,
  inkMarks,
  markPath,
  marksFocus,
  parseBox,
  parseLineShows,
  parseMarks,
  planLineMarks,
  planShotMarks,
  marksEmpty,
  marksUsable,
  MARKS_VERSION,
  readWritingMarks,
  type WritingMarks,
} from '@/lib/writingMarks';
import { playbackSections } from '@/lib/writingPlayback';

describe('parseMarks', () => {
  it('keeps known shapes on the picture, with safe colors, labels and sentences', () => {
    const marks = parseMarks(
      {
        marks: [
          {
            shape: 'rect',
            points: [0.6, 0.5, 0.2, 0.1],
            color: '#22C55E',
            label: '  Save   button ',
            line: 9,
          },
          { shape: 'arrow', points: [10, 20, 30, 40], color: 'red', line: 0, basedOn: 1 },
          { shape: 'star', points: [0, 0, 1, 1] },
          { shape: 'ellipse', points: [0.5, 0.5, 0.505, 0.6] },
          { shape: 'line', points: [0.2, 0.2, 0.2, 0.2] },
        ],
      },
      3,
      2,
    );
    expect(marks).toEqual([
      { shape: 'arrow', points: [0.1, 0.2, 0.3, 0.4], color: '#f59e0b', line: 0, basedOn: 1 },
      {
        shape: 'rect',
        points: [0.2, 0.1, 0.6, 0.5],
        color: '#22c55e',
        label: 'Save button',
        line: 2,
      },
    ]);
    expect(parseMarks({ marks: 'nope' }, 3)).toEqual([]);
  });

  it('allows at most six drawings', () => {
    const many = Array.from({ length: 9 }, () => ({ shape: 'rect', points: [0.1, 0.1, 0.3, 0.3] }));
    expect(parseMarks({ marks: many }, 1)).toHaveLength(6);
  });
});

describe('inkMarks', () => {
  it('cleans the presenter strokes into shapes', () => {
    const loop = Array.from({ length: 24 }, (_, k) => [
      0.5 + Math.cos((k / 24) * Math.PI * 2) * 0.1,
      0.5 + Math.sin((k / 24) * Math.PI * 2) * 0.1,
    ]).flat();
    const marks = inkMarks(
      [
        { c: '#3B82F6', w: 3, p: loop },
        { c: '#ef4444', w: 3, p: [0.1, 0.1, 0.2, 0.2, 0.3, 0.3] },
        { c: '#ef4444', w: 3, p: [0.1, 0.5, 0.15, 0.6, 0.3, 0.3] },
      ],
      4,
    );
    expect(marks.map((mark) => [mark.shape, mark.color, mark.line, mark.basedOn])).toEqual([
      ['ellipse', '#3b82f6', 4, 0],
      ['arrow', '#ef4444', 4, 1],
    ]);
  });
});

describe('planShotMarks', () => {
  const image: WritingBlock = {
    kind: 'image',
    shot: { key: 'a', startMs: 0, endMs: null },
    seconds: 0,
  };
  const blocks: WritingBlock[] = [
    { kind: 'text', text: 'One. Two.' },
    image,
    { kind: 'text', text: 'Three. Four.' },
  ];
  const doc: WritingDocument = {
    title: 'T',
    description: '',
    language: 'en',
    reviewTerms: [],
    groups: [{ sections: [{ index: 0, title: 'S', startSec: 0, endSec: 10, blocks }] }],
  };
  const [section] = playbackSections(doc);

  it('moves drawings onto sentences read with the screenshot, one after another, after the presenter strokes', () => {
    const plan = planShotMarks(
      {
        section: 0,
        ink: [
          { c: '#fff', w: 3, p: [0, 0, 1, 1] },
          { c: '#fff', w: 3, p: [0, 1, 1, 0] },
        ],
        marks: [
          { shape: 'rect', points: [0, 0, 0.5, 0.5], color: '#ef4444', line: 0 },
          { shape: 'ellipse', points: [0, 0, 0.5, 0.5], color: '#ef4444', line: 1 },
          { shape: 'arrow', points: [0, 0, 0.5, 0.5], color: '#ef4444', line: 3 },
        ],
      },
      section,
      blocks,
      1,
    )!;
    expect(plan.inkSeconds).toBeCloseTo(0.9);
    expect(plan.marks.map((mark) => mark.line)).toEqual([1, 1, 3]);
    expect(plan.marks[0].delay).toBeCloseTo(1.2);
    expect(plan.marks[1].delay).toBeCloseTo(2.1);
    expect(plan.marks[2].delay).toBeCloseTo(0.25);
    expect(planShotMarks({ section: 0, ink: [], marks: [] }, section, blocks, 0)).toBeNull();
  });
});

describe('markPath', () => {
  it('draws each shape in pixels of the picture', () => {
    expect(markPath({ shape: 'rect', points: [0.1, 0.1, 0.5, 0.5] }, 100, 100)).toMatch(/^M\d/);
    expect(
      markPath({ shape: 'ellipse', points: [0, 0, 1, 1] }, 200, 100).split(' ').length,
    ).toBeGreaterThan(40);
    expect(markPath({ shape: 'arrow', points: [0, 0, 1, 0] }, 100, 100)).toBe('M0 0Q50 8 100 0');
    expect(arrowHead({ points: [0, 0, 1, 0] }, 100, 100)).toContain('L100 0L');
  });
});

describe('readWritingMarks', () => {
  it('reads stored drawings back and refuses anything else', () => {
    const stored = {
      version: MARKS_VERSION,
      revision: 'r',
      source: 'ai',
      shots: {
        7: {
          section: 0,
          ink: [{ c: '#fff', w: 3, p: [0, 0] }],
          marks: [{ shape: 'rect', points: [0, 0, 0.5, 0.5], color: '#ef4444', line: 2 }],
        },
      },
    };
    expect(readWritingMarks(stored)?.shots['7'].marks).toHaveLength(1);
    expect(readWritingMarks({ status: 'generating' })).toBeNull();
    // Drawings from before sentences had their own screenshot are made again.
    expect(readWritingMarks({ ...stored, version: 1 })).toBeNull();
    // Version 2 sets were sometimes stored empty when every model call failed: made again too.
    expect(readWritingMarks({ ...stored, version: 2 })).toBeNull();
    expect(readWritingMarks({ ...stored, at: 123 })?.at).toBe(123);
  });

  it('reads what each sentence shows', () => {
    const read = readWritingMarks({
      version: MARKS_VERSION,
      revision: 'r',
      source: 'ai',
      shots: { 7: { section: 0, ink: [], marks: [] } },
      sections: { 0: [{ shot: '7', focus: [0.1, 0.1, 0.4, 0.3] }, { shot: '9' }, { shot: null }] },
    });
    expect(read?.sections['0']).toEqual([
      { shot: '7', focus: [0.1, 0.1, 0.4, 0.3] },
      { shot: '7' },
      { shot: null },
    ]);
  });
});

describe('marksEmpty and marksUsable', () => {
  const empty: WritingMarks = {
    version: MARKS_VERSION,
    revision: 'r',
    source: 'ink',
    shots: { 202: { section: 0, ink: [], marks: [] }, 203: { section: 1, ink: [], marks: [] } },
    sections: {},
    at: 1000,
  };

  it('finds a set with nothing to show', () => {
    expect(marksEmpty(empty)).toBe(true);
    expect(marksEmpty({ ...empty, sections: { 0: [{ shot: null }] } })).toBe(true);
    expect(marksEmpty({ ...empty, sections: { 0: [{ shot: '202' }] } })).toBe(false);
    expect(marksEmpty({ ...empty, shots: { 202: { section: 0, ink: [{ c: '#fff', w: 3, p: [0, 0, 1, 1] }], marks: [] } } })).toBe(false);
    expect(marksEmpty({
      ...empty,
      shots: { 202: { section: 0, ink: [], marks: [{ shape: 'rect', points: [0, 0, 0.5, 0.5], color: '#ef4444', line: 0 }] } },
    })).toBe(false);
  });

  it('serves an empty set only for a while after it was made', () => {
    expect(marksUsable(empty, 1000 + 59_000, 60_000)).toBe(true);
    expect(marksUsable(empty, 1000 + 61_000, 60_000)).toBe(false);
    // Without a time it is never taken as made.
    expect(marksUsable({ ...empty, at: undefined }, 1000, 60_000)).toBe(false);
    // A set with drawings is always served.
    expect(marksUsable({ ...empty, sections: { 0: [{ shot: '202' }] } }, 1e12, 60_000)).toBe(true);
  });
});

describe('parseBox', () => {
  it('reads fractions or percents and refuses tiny or broken boxes', () => {
    expect(parseBox([0.5, 0.6, 0.1, 0.2])).toEqual([0.1, 0.2, 0.5, 0.6]);
    expect(parseBox([10, 20, 50, 60])).toEqual([0.1, 0.2, 0.5, 0.6]);
    expect(parseBox([0.1, 0.1, 0.11, 0.5])).toBeNull();
    expect(parseBox([0.1, 'x', 0.5, 0.5])).toBeNull();
    expect(parseBox(null)).toBeNull();
  });
});

describe('parseLineShows', () => {
  it('gives every sentence a known screenshot, keeping the one before when left out', () => {
    const shows = parseLineShows(
      {
        lines: [
          { n: 0, shot: 'a', focus: [0, 0, 0.5, 0.5] },
          { n: 2, shot: 'b' },
          { n: 3, shot: 'zzz' },
          { n: 9, shot: 'a' },
        ],
      },
      5,
      ['a', 'b'],
    );
    expect(shows).toEqual([
      { shot: 'a', focus: [0, 0, 0.5, 0.5] },
      { shot: 'a' },
      { shot: 'b' },
      { shot: 'b' },
      { shot: 'b' },
    ]);
    expect(parseLineShows(null, 2, [])).toEqual([{ shot: null }, { shot: null }]);
  });
});

describe('planLineMarks', () => {
  it('plays each drawing with the sentence it belongs to, or the nearest one shown', () => {
    const plan = planLineMarks(
      {
        section: 0,
        ink: [],
        marks: [
          { shape: 'brush', points: [0.1, 0.1, 0.5, 0.2], color: '#7c5cff', line: 1 },
          { shape: 'tick', points: [0.6, 0.6, 0.7, 0.7], color: '#22c55e', line: 4 },
          { shape: 'cross', points: [0.2, 0.6, 0.3, 0.7], color: '#ef4444', line: 4 },
        ],
      },
      [1, 2, 3],
    );
    expect(plan?.marks.map((mark) => mark.line)).toEqual([1, 3, 3]);
    expect(plan?.marks[2].delay).toBeGreaterThan(plan!.marks[1].delay);
    expect(planLineMarks({ section: 0, ink: [], marks: [] }, [])).toBeNull();
  });
});

describe('new shapes', () => {
  it('draws a brush, a cross and a tick', () => {
    expect(markPath({ shape: 'cross', points: [0, 0, 1, 1] }, 100, 100)).toBe('M0 0L100 100M100 0L0 100');
    expect(markPath({ shape: 'tick', points: [0, 0, 1, 1] }, 100, 100)).toMatch(/^M0 55L38 100L100 0$/);
    expect(markPath({ shape: 'brush', points: [0, 0.5, 1, 0.5] }, 100, 100)).toMatch(/^M0 50/);
  });
});

describe('camera', () => {
  it('zooms in on a small focus, keeping the picture over the whole view', () => {
    expect(cameraFor(null, 800, 450)).toEqual({ scale: 1, x: 0, y: 0 });
    expect(cameraFor([0, 0, 1, 1], 800, 450)).toEqual({ scale: 1, x: 0, y: 0 });
    const near = cameraFor([0.4, 0.4, 0.6, 0.6], 800, 450);
    expect(near.scale).toBe(1.8);
    expect(near.x).toBe(400 - 400 * 1.8);
    // A corner: moved only as far as the picture's edge allows.
    const corner = cameraFor([0, 0, 0.2, 0.2], 800, 450);
    expect(corner).toEqual({ scale: 1.8, x: 0, y: 0 });
    const far = cameraFor([0.8, 0.8, 1, 1], 800, 450);
    expect(far.x).toBeCloseTo(800 - 800 * 1.8);
    expect(far.y).toBeCloseTo(450 - 450 * 1.8);
  });

  it('frames the drawings of a sentence', () => {
    expect(marksFocus([])).toBeNull();
    const focus = marksFocus([
      { shape: 'rect', points: [0.2, 0.2, 0.3, 0.3] },
      { shape: 'arrow', points: [0.5, 0.5, 0.4, 0.4] },
    ]);
    expect(focus?.map((v) => Math.round(v * 100) / 100)).toEqual([0.16, 0.16, 0.54, 0.54]);
  });

  it('fits the screenshot in the stage', () => {
    expect(containSize({ width: 1600, height: 900 }, { width: 800, height: 600 })).toEqual({ width: 800, height: 450 });
    expect(containSize({ width: 1000, height: 1000 }, { width: 800, height: 400 })).toEqual({ width: 400, height: 400 });
  });
});
