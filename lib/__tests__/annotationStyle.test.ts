import { describe, expect, it } from 'vitest';
import {
  arrowTriangle,
  badgeInk,
  ellipsePath,
  linePath,
  penOutline,
  pushRecent,
  rectPath,
  snapEnd,
  strokePx,
} from '../annotationStyle';

describe('annotation style', () => {
  it('scales stroke width with the picture and defaults to medium', () => {
    expect(strokePx(undefined, 1000)).toBe(5);
    expect(strokePx(8, 2000)).toBe(16);
    expect(strokePx(4 as never, 1000)).toBe(5);
  });

  it('uses dark text on light badges', () => {
    expect(badgeInk('#facc15')).toBe('#1a1500');
    expect(badgeInk('#FFFFFF')).toBe('#1a1500');
    expect(badgeInk('#ff5449')).toBe('#ffffff');
    expect(badgeInk('#111827')).toBe('#ffffff');
  });

  it('keeps recent custom colors unique, newest first, at most six', () => {
    let recent: string[] = [];
    for (const c of ['#000001', '#000002', '#000003', '#000004', '#000005', '#000006', '#000007'])
      recent = pushRecent(recent, c);
    expect(recent).toHaveLength(6);
    expect(recent[0]).toBe('#000007');
    expect(pushRecent(recent, '#000003')[0]).toBe('#000003');
    expect(pushRecent(recent, '#FF5449')).toEqual(recent);
  });

  it('snaps a line to 45 degree steps', () => {
    const [x, y] = snapEnd(0, 0, 1, 0.1, 100, 100);
    expect(y).toBeCloseTo(0);
    expect(x).toBeCloseTo(Math.hypot(100, 10) / 100);
    const [u, v] = snapEnd(0, 0, 0.5, 0.45, 100, 100);
    expect(u).toBeCloseTo(v);
  });

  it('draws straight lines, a solid head, rounded rectangles and closed ellipses', () => {
    expect(linePath([0, 0, 1, 0], 100, 100)).toBe('M0 0L100 0');
    expect(linePath([0, 0, 1, 0], 100, 100, 20)).toBe('M0 0L86 0');
    expect(arrowTriangle([0, 0, 1, 0], 100, 100, 5)).toMatch(/^M100 0L80 .*Z$/);
    expect(rectPath([0.1, 0.1, 0.5, 0.5], 100, 100)).toMatch(/A6 6/);
    expect(ellipsePath([0, 0, 1, 1], 100, 100)).toMatch(/Z$/);
  });

  it('outlines a pen stroke that narrows at both ends', () => {
    const flat = Array.from({ length: 20 }, (_, i) => [i / 20, 0.5]).flat();
    const d = penOutline(flat, 100, 100, 5);
    expect(d.startsWith('M')).toBe(true);
    expect(d.endsWith('Z')).toBe(true);
    const ys = d.slice(1, -1).split(/[L ]+/).filter(Boolean).map(Number).filter((_, i) => i % 2);
    expect(Math.max(...ys) - Math.min(...ys)).toBeLessThan(7);
    expect(penOutline(flat, 100, 100, 5, 0.3).length).toBeLessThan(d.length);
  });
});
