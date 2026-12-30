import { describe, expect, it } from 'vitest';
import { carryMarks, type ReplayMark } from '@/lib/replayAnnotations';

const mark = (id: string, section: number, frame = 'shot:7'): ReplayMark => ({
  id, section, frame, line: 0, until: 0, shape: 'arrow', points: [0.1, 0.1, 0.4, 0.4], color: '#ff0000',
  timing: { pointMs: 1000, delayMs: 0, durationMs: 10000, drawMs: 500 },
});

describe('carrying annotations to a new version of a write', () => {
  it('follows each mark to the topic with the same title', () => {
    const carried = carryMarks([mark('a', 0), mark('b', 1, 'stage:title:1')], ['Intro', 'Plan'], ['Plan', 'Risks', 'Intro']);
    expect(carried.map(m => [m.id, m.section, m.frame])).toEqual([['a', 2, 'shot:7'], ['b', 0, 'stage:title:0']]);
  });
  it('keeps places when the topics were only renamed, and drops marks whose topic is gone', () => {
    expect(carryMarks([mark('a', 1)], ['One', 'Two'], ['Uno', 'Dos']).map(m => m.section)).toEqual([1]);
    expect(carryMarks([mark('a', 1)], ['One', 'Two'], ['Uno', 'Dos', 'Tres'])).toEqual([]);
  });
});
