import { describe, expect, it } from 'vitest';
import { endCardMarks, frameBounds, type AnnotationFrame, type ReplayMark } from '@/lib/replayAnnotations';

const mark = (over: Partial<ReplayMark>): ReplayMark => ({
  id: 'm', section: 0, frame: 'shot:1', line: 0, until: 0, shape: 'rect',
  points: [0.2, 0.3, 0.4, 0.5], color: '#ff5449', ...over,
});
const point = (section: number, elements: ReplayMark[]): AnnotationFrame => ({ section, ms: 0, time: section * 1000, duration: 0, elements });

describe('end card marks', () => {
  it('bounds every element of a point, padded and kept on the picture', () => {
    const box = frameBounds([mark({}), mark({ shape: 'pen', points: [0, 0, 0, 0], path: [0.9, 0.95, 0.85, 0.9] })])!;
    expect(box[0]).toBe(0);
    expect(box[1]).toBe(0);
    expect(box[2]).toBeCloseTo(0.94);
    expect(box[3]).toBe(0.99);
    expect(frameBounds([])).toBeUndefined();
  });
  it('numbers points in order, with their picture, colour and section name', () => {
    const marks = endCardMarks(
      [point(0, [mark({})]), point(2, [mark({ frame: 'doc:7:a', color: '#3b82f6' })])],
      frame => frame === 'shot:1' ? '/s1.png' : undefined,
      section => 'Topic ' + section,
    );
    expect(marks).toEqual([
      { n: 1, color: '#ff5449', label: 'Topic 0', src: '/s1.png', box: [0.16, 0.26, 0.44, 0.54] },
      { n: 2, color: '#3b82f6', label: 'Topic 2' },
    ]);
  });
  it('shows at most six', () => {
    const frames = Array.from({ length: 9 }, (_, i) => point(i, [mark({})]));
    expect(endCardMarks(frames, () => undefined, String)).toHaveLength(6);
  });
});
