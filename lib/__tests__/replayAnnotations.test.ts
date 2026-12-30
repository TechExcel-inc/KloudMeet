import { expect, it } from 'vitest';
import {
  joinPen,
  penStrokes,
  penProgress,
  ungroupPen,
  type ReplayMark,
  resizeElement,
  resizeHandles,
  defaultTiming,
  annotationFrames,
  activeAnnotationFrame,
  onReplaySurface,
  narrationTiming,
  strokeProgress,
  replayViewport,
  cleanMarks,
  alignedEnds,
  animationTime,
} from '../replayAnnotations';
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

it('groups independent timings at one point and replays by media time', () => {
  const first = defaultTiming(9000);
  const next = { ...first, delayMs: 2000, durationMs: 5000, drawMs: 1000 };
  expect(strokeProgress(first, 8999)).toBeNull();
  expect(strokeProgress(first, 9250)).toBe(0.5);
  expect(strokeProgress(first, 18999)).toBe(1);
  expect(strokeProgress(first, 19000)).toBeNull();
  expect(strokeProgress(next, 10999)).toBeNull();
  expect(strokeProgress(next, 11500)).toBe(0.5);
  expect(strokeProgress(next, 16000)).toBeNull();
  expect(strokeProgress(next, 11500)).toBe(0.5);
  expect(strokeProgress({ ...first, drawMs: 0 }, 9000)).toBe(1);
  expect(
    cleanMarks(
      [
        { ...arrow, timing: first },
        { ...arrow, id: 'two', timing: next },
      ],
      1,
    )?.map((m) => m.timing),
  ).toEqual([first, next]);
});
it('rejects invalid and unbounded element timings', () => {
  for (const bad of [
    { pointMs: -1 },
    { delayMs: 0.01 },
    { durationMs: 0 },
    { drawMs: 10001 },
    { pointMs: Infinity },
    { delayMs: '400' },
  ]) {
    expect(cleanMarks([{ ...arrow, timing: { ...defaultTiming(0), ...bad } }], 1)).toBeNull();
  }
});

it('retains narration compression when an AI suggestion becomes editable', () => {
  const t = narrationTiming(2, 3, 2, { delay: 0.5, draw: 1 });
  expect(t).toEqual({ pointMs: 2000, delayMs: 250, durationMs: 10000, drawMs: 500 });
  expect(strokeProgress(t, 2500)).toEqual(0.5);
});

it('groups and sorts frames by narration start and uses the final element end', () => {
  const marks = cleanMarks(
    [
      { ...arrow, id: 'later', section: 1, timing: defaultTiming(1000) },
      { ...arrow, timing: defaultTiming(9000) },
      {
        ...arrow,
        id: 'circle',
        timing: { ...defaultTiming(9000), delayMs: 2000, durationMs: 5000 },
      },
      {
        ...arrow,
        id: 'last',
        timing: { ...defaultTiming(9000), delayMs: 4000, durationMs: 12000 },
      },
      { ...arrow, id: 'removed', ai: 'm1', hidden: true, timing: defaultTiming(1000) },
    ],
    2,
  )!;
  const frames = annotationFrames(marks, [0, 20]);
  expect(frames.map((f) => [f.time, f.duration, f.elements.length])).toEqual([
    [9000, 16000, 3],
    [21000, 10000, 1],
  ]);
  expect(activeAnnotationFrame(frames, 8999, 'shot:8')).toBeUndefined();
  expect(activeAnnotationFrame(frames, 9000, 'shot:8')).toBe(frames[0]);
  expect(activeAnnotationFrame(frames, 20500, 'shot:9')).toBe(frames[0]);
  expect(activeAnnotationFrame(frames, 21000, 'shot:9')).toBe(frames[1]);
  expect(activeAnnotationFrame(frames, 31000, 'shot:9')).toBeUndefined();
  expect(
    annotationFrames(
      marks.filter((m) => m.id !== 'last'),
      [0, 20],
    )[0].duration,
  ).toBe(10000);
});
it('keeps a frame active between strokes and across screenshots, but isolates document pages', () => {
  const marks = cleanMarks([{ ...arrow, timing: { ...defaultTiming(6550), delayMs: 9500 } }], 1)!;
  const frames = annotationFrames(marks, [0]);
  expect(activeAnnotationFrame(frames, 15667, 'shot:10')).toBe(frames[0]);
  expect(onReplaySurface(marks[0], 'doc:10')).toBe(false);
  expect(onReplaySurface({ ...marks[0], frame: 'doc:8' }, 'doc:10')).toBe(false);
  expect(onReplaySurface({ ...marks[0], frame: 'doc:8' }, 'doc:8')).toBe(true);
});

it('resizes endpoints, corners and pen strokes without changing timing', () => {
  const timing = defaultTiming(6550);
  const [a, box, pen] = cleanMarks(
    [
      { ...arrow, timing },
      { ...arrow, id: 'box', shape: 'rect', timing },
      { ...arrow, id: 'p', shape: 'pen', path: [0, 0.1, 0.2, 0.4, 0.4, 1], timing },
    ],
    1,
  )!;
  expect(resizeElement(a, 1, 0.6, 0.7).points).toEqual([0, 0.1, 0.6, 0.7]);
  expect(resizeHandles(box)).toHaveLength(4);
  const resized = resizeElement(box, 2, 0.7, 0.85);
  resized.points.forEach((v, i) => expect(v).toBeCloseTo([0, 0.1, 0.7, 0.85][i]));
  expect(resized.timing).toEqual(timing);
  const stroke = resizeElement(pen, 2, 0.8, 1);
  stroke.path!.forEach((v, i) => expect(v).toBeCloseTo([0, 0.1, 0.4, 0.4, 0.8, 1][i]));
  expect(pen.path![2]).toBe(0.2);
});
it('round trips Unicode labels and rejects blank or oversized text', () => {
  const label = { ...arrow, shape: 'text', text: '刷新 Refresh', timing: defaultTiming(6550) };
  expect(cleanMarks([label], 1)).toEqual([label]);
  for (const text of [undefined, '  ', {}, 'a'.repeat(241)])
    expect(cleanMarks([{ ...label, text }], 1)).toBeNull();
});

it('saves an opening theme at zero and keeps it on its own player surface', () => {
  const mark = { ...arrow, frame: 'stage:title:0', timing: defaultTiming(0) };
  const saved = cleanMarks([mark], 2);
  expect(saved).toEqual([mark]);
  const themes = annotationFrames(saved!, [0, 15]);
  expect(activeAnnotationFrame(themes, 0, mark.frame)).toMatchObject({
    time: 0,
    duration: 10000,
    elements: [mark],
  });
  for (const surface of ['stage:title:1', 'stage:workflow:0', 'stage:video:0', 'shot:1', 'doc:1']) {
    expect(activeAnnotationFrame(themes, 0, surface)).toBeUndefined();
  }
  expect(cleanMarks([{ ...mark, frame: 'stage:title:1' }], 2)).toBeNull();
});

it('groups nearby handwriting as one timed element with individually animated strokes', () => {
  const first: ReplayMark = {
    ...arrow,
    shape: 'pen',
    points: [0, 0, 0.1, 0.1],
    path: [0, 0, 0.1, 0.1],
    timing: defaultTiming(0),
  };
  const next: ReplayMark = {
    ...first,
    id: 'two',
    points: [0.13, 0, 0.2, 0.1],
    path: [0.13, 0, 0.2, 0.1],
  };
  const group = joinPen(first, next)!;
  expect(cleanMarks([group], 1)).toEqual([group]);
  expect(annotationFrames([group], [0])[0].elements).toHaveLength(1);
  expect(penStrokes(group)).toEqual([first.path, next.path]);
  expect(first.path).toHaveLength(4);
  expect(penProgress(0.25, 0, 2)).toBe(0.5);
  expect(penProgress(0.25, 1, 2)).toBe(0);
  expect(penProgress(0.75, 1, 2)).toBe(0.5);
  const resized = resizeElement(group, 2, 0.4, 0.2);
  expect(penStrokes(resized).map((path) => path.map((n) => Number(n.toFixed(6))))).toEqual([
    [0, 0, 0.2, 0.2],
    [0.26, 0, 0.4, 0.2],
  ]);
  const split = ungroupPen(resized);
  expect(split.map((m) => m.path)).toEqual(penStrokes(resized));
  expect(split[1].timing).toEqual({ ...defaultTiming(0), delayMs: 500, durationMs: 9500 });
  expect(cleanMarks(split, 1)).toEqual(split);
  for (const patch of [
    { path: [0.6, 0.6, 0.7, 0.7] },
    { frame: 'shot:2' },
    { color: '#ffffff' },
    { timing: defaultTiming(50) },
  ]) {
    expect(joinPen({ ...first, ...patch }, next)).toBeNull();
  }
  for (const breaks of [[], [0], [3], [6], [4, 4], [4, 8], ['4'], null])
    expect(cleanMarks([{ ...group, breaks }], 1)).toBeNull();
});
