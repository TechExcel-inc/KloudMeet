import { expect, it } from 'vitest';
import { replayViewport, cleanMarks, alignedEnds, animationTime } from '../replayAnnotations';
import { speechPauses } from '../speechPauses';

const arrow = {
  id: 'one',
  frame: 'shot:8',
  section: 0,
  line: 0,
  until: 1,
  shape: 'arrow',
  points: [0, 0.1, 0.4, 1],
  color: '#ff4444',
};
it('keeps normalized geometry and rejects invalid marks and oversized drawings', () => {
  expect(cleanMarks([{ ...arrow, author: 'spoof' }], 1)).toEqual([arrow]);
  for (const invalid of [
    { points: [0, 0, -1, 1] },
    { shape: 'pen', path: [0, 0, 1] },
    { color: 'url(x)' },
    { section: 1 },
    { until: -1 },
    { frame: 'unknown' },
  ]) {
    expect(cleanMarks([{ ...arrow, ...invalid }], 1)).toBeNull();
  }
  expect(cleanMarks([arrow, arrow], 1)).toBeNull();
  expect(
    cleanMarks(
      Array.from({ length: 201 }, (_, i) => ({ ...arrow, id: String(i) })),
      1,
    ),
  ).toBeNull();
});
it('locates speech pauses without counting silent lead-in or tail', () => {
  const quiet = Buffer.alloc(400);
  const sound = Buffer.alloc(800, 30);
  expect(speechPauses(Buffer.concat([quiet, sound, quiet, sound, quiet]), 1000)).toEqual([0.7]);
});
it('keeps boundaries ordered and falls back for old clips', () => {
  expect(alignedEnds([0.3, 0.6, 1], 10, [3.3, 9.9])).toEqual([3.3 / 10, 0.6, 1]);
  expect(alignedEnds([0.3, 0.6, 1], 10)).toEqual([0.3, 0.6, 1]);
});
it('reverses on seek, freezes at the same media time and fits quick sentences', () => {
  expect([1, 2, 2.5, 2.5, 3, 2.25].map((t) => animationTime(t, 2, 3, 2))).toEqual([
    0, 0, 1000, 1000, 2000, 500,
  ]);
  expect(animationTime(2.5, 2, 6, 2)).toBe(500);
});
it('anchors the same LiveDoc page across zoom and scroll and rejects invalid frames', () => {
  const page = {
    type: 'Kloud-ReplayViewport',
    ready: true,
    ms: 125,
    recordingId: 9,
    documentId: 'abc',
    revision: 'v2',
    page: 3,
    left: 0,
    top: 0,
    width: 1,
    height: 1,
  };
  const frame = replayViewport(page, 9)?.frame;
  expect(frame).toBe('doc:9:abc:v2:3');
  expect(replayViewport({ ...page, left: -1, width: 2 }, 9)?.frame).toBe(frame);
  expect(replayViewport({ ...page, page: 4 }, 9)?.frame).not.toBe(frame);
  expect(replayViewport(page, 10)).toBeNull();
  for (const patch of [{ ready: false }, { revision: null }, { top: 2 }, { width: NaN }]) {
    expect(replayViewport({ ...page, ...patch }, 9)).toBeNull();
  }
});
