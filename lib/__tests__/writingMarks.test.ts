import { describe, expect, it } from 'vitest';
import type { WritingBlock, WritingDocument } from '@/lib/writingDocument';
import {
  arrowHead,
  inkMarks,
  markPath,
  parseMarks,
  planShotMarks,
  readWritingMarks,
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
      version: 1,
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
  });
});
