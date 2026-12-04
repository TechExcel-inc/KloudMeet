import { describe, expect, it } from 'vitest';
import { inkByShot, inkShape, parseInkBatch, parseTimedInk, thinPoints } from '@/lib/shareInk';

const loop = Array.from({ length: 24 }, (_, k) => {
  const a = (k / 24) * Math.PI * 2;
  return [0.5 + Math.cos(a) * 0.1, 0.5 + Math.sin(a) * 0.05];
}).flat();

describe('thinPoints', () => {
  it('keeps short strokes and thins long ones, first and last point kept', () => {
    expect(thinPoints([0.1, 0.2, 0.3, 0.4])).toEqual([0.1, 0.2, 0.3, 0.4]);
    const long = Array.from({ length: 500 }, (_, k) => [k / 499, 0.5]).flat();
    const thin = thinPoints(long, 10);
    expect(thin).toHaveLength(20);
    expect(thin.slice(0, 2)).toEqual([0, 0.5]);
    expect(thin.slice(-2)).toEqual([1, 0.5]);
  });
});

describe('parseInkBatch', () => {
  it('keeps valid strokes and drops the rest', () => {
    const strokes = parseInkBatch({
      strokes: [
        { c: '#ef4444', w: 3, p: [0.1, 0.1, 0.2, 0.2], ago: 100 },
        { c: 'red', w: 3, p: [0.1, 0.1], ago: 0 },
        { c: '#fff', w: 3, p: [0.1, 1.5], ago: 0 },
        { c: '#fff', w: 3, p: [0.1, 0.1], ago: -1 },
        { c: '#fff', w: 0, p: [0.1, 0.1], ago: 0 },
      ],
    });
    expect(strokes).toEqual([{ c: '#ef4444', w: 3, p: [0.1, 0.1, 0.2, 0.2], ago: 100 }]);
    expect(parseInkBatch(null)).toEqual([]);
    expect(
      parseTimedInk({
        strokes: [
          { c: '#fff', w: 3, p: [0, 0], ms: 5 },
          { c: '#fff', w: 3, p: [0, 0] },
        ],
      }),
    ).toHaveLength(1);
  });
});

describe('inkByShot', () => {
  it('puts each stroke on the screenshot on screen when it was finished', () => {
    const shots = [
      { key: 'a', startMs: 0, endMs: 1000 },
      { key: 'b', startMs: 1000, endMs: null },
    ];
    const at = (ms: number) => ({ c: '#fff', w: 3, p: [0, 0], ms });
    const grouped = inkByShot(shots, [at(500), at(1500), at(999), at(50_000)]);
    expect(grouped.get('a')?.map((stroke) => stroke.ms)).toEqual([500, 999]);
    expect(grouped.get('b')?.map((stroke) => stroke.ms)).toEqual([1500, 50_000]);
    expect(inkByShot([{ key: 'late', startMs: 2000, endMs: null }], [at(10)]).size).toBe(0);
  });
});

describe('inkShape', () => {
  it('tells a loop, a straight line and a tick apart', () => {
    expect(inkShape({ c: '#fff', w: 3, p: loop }).form).toBe('circle');
    expect(inkShape({ c: '#fff', w: 3, p: [0.1, 0.1, 0.2, 0.2, 0.3, 0.31] }).form).toBe('line');
    expect(inkShape({ c: '#fff', w: 3, p: [0.1, 0.5, 0.15, 0.6, 0.3, 0.3] }).form).toBe('mark');
    expect(inkShape({ c: '#fff', w: 3, p: loop }).box[0]).toBeCloseTo(0.4);
  });
});
