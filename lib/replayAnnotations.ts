import { MARK_SHAPES, type PlannedMark, type WritingMark } from './writingMarks';
import { isWeight } from './annotationStyle';

export const drawingTools = ['arrow', 'line', 'rect', 'ellipse', 'pen', 'text'] as const;
export type DrawingTool = (typeof drawingTools)[number];
export type ReplayMark = {
  id: string;
  section: number;
  frame: string;
  line: number;
  until: number;
  // Elements at the same section and playback offset share one annotation point.
  // Untimed legacy drawings keep their original sentence range.
  timing?: { pointMs: number; delayMs: number; durationMs: number; drawMs: number };
  shape: DrawingTool | WritingMark['shape'];
  points: WritingMark['points'];
  path?: number[];
  breaks?: number[];
  text?: string;
  color: string;
  /** Stroke weight at the reference width: 3 thin, 5 medium (default), 8 thick */
  width?: 3 | 5 | 8;
  // A reviewed AI mark supersedes its generated counterpart, including after deletion.
  ai?: string;
  hidden?: boolean;
};

export function defaultTiming(pointMs: number) {
  return { pointMs, delayMs: 0, durationMs: 10000, drawMs: 500 };
}

// Convert the narration pen's compressed sequence back to playback milliseconds.
export function narrationTiming(
  start: number,
  end: number,
  sequence: number,
  proposal: Pick<PlannedMark, 'delay' | 'draw'>,
) {
  const span = Math.max(0.001, end - start);
  const scale = 1000 / Math.max(1, sequence / span);
  return {
    ...defaultTiming(Math.ceil(start * 1000)),
    delayMs: Math.round(proposal.delay * scale),
    drawMs: Math.round(proposal.draw * scale),
  };
}

function validTiming(t: NonNullable<ReplayMark['timing']>) {
  return (
    t &&
    [t.pointMs, t.delayMs, t.durationMs, t.drawMs].every(
      (n) => Number.isSafeInteger(n) && n >= 0 && n <= 86400000,
    ) &&
    t.durationMs > 0 &&
    t.drawMs <= t.durationMs
  );
}

// Use the narration clock, so seeking, pausing and changing speed need no timers.
export function strokeProgress(t: NonNullable<ReplayMark['timing']>, elapsedMs: number) {
  const age = elapsedMs - t.pointMs - t.delayMs;
  if (age < 0 || age >= t.durationMs) return null;
  return t.drawMs ? Math.min(1, age / t.drawMs) : 1;
}

// Offsets into the flat coordinate array keep transforms shared with single strokes.
export function penStrokes(mark: ReplayMark) {
  const path = mark.path!;
  if (!mark.breaks) return [path];
  const starts = [0, ...mark.breaks];
  return starts.map((start, i) => path.slice(start, starts[i + 1]));
}

function validPen(path: number[], breaks?: number[]) {
  if (!breaks)
    return breaks === undefined && path.length >= 4 && path.length <= 1024 && !(path.length % 2);
  if (!Array.isArray(breaks) || !breaks.length || breaks.length >= 200) return false;
  let start = 0;
  for (const end of [...breaks, path.length]) {
    if (!Number.isSafeInteger(end) || end % 2 || end - start < 4 || end - start > 1024)
      return false;
    start = end;
  }
  return true;
}

export function joinPen(group: ReplayMark, stroke: ReplayMark): ReplayMark | null {
  if (
    group.shape !== 'pen' ||
    stroke.shape !== 'pen' ||
    group.ai ||
    stroke.ai ||
    group.frame !== stroke.frame ||
    group.section !== stroke.section ||
    group.timing?.pointMs !== stroke.timing?.pointMs ||
    group.color !== stroke.color ||
    group.width !== stroke.width ||
    (group.breaks?.length ?? 0) >= 199 ||
    group.path!.length + stroke.path!.length > 32768
  )
    return null;
  // Compare each stroke separately so empty space inside a large group stays free.
  const [[left, top], , [right, bottom]] = resizeHandles(stroke);
  const nearby = penStrokes(group).some((path) => {
    const [[x, y], , [u, v]] = resizeHandles({ ...group, path });
    // Normalized 16:9 canvas, allowing roughly half a handwritten character of space.
    return (
      Math.hypot(Math.max(0, left - u, x - right), (Math.max(0, top - v, y - bottom) * 9) / 16) <=
      0.05
    );
  });
  if (!nearby) return null;
  const breaks = [...(group.breaks ?? []), group.path!.length];
  const timing = group.timing;
  return {
    ...group,
    breaks,
    path: [...group.path!, ...stroke.path!],
    points: [group.points[0], group.points[1], stroke.points[2], stroke.points[3]],
    ...(timing && {
      timing: { ...timing, drawMs: Math.min(timing.durationMs, timing.drawMs + 500) },
    }),
  };
}

export function ungroupPen(group: ReplayMark): ReplayMark[] {
  if (!group.breaks) return [group];
  const paths = penStrokes(group);
  return paths.map((path, i) => {
    const timing = group.timing;
    const start = timing
      ? Math.min(
          timing.durationMs - 1,
          86400000 - timing.delayMs,
          Math.round((timing.drawMs * i) / paths.length),
        )
      : 0;
    return {
      ...group,
      id: i ? crypto.randomUUID() : group.id,
      breaks: undefined,
      path,
      points: [path[0], path[1], path[path.length - 2], path[path.length - 1]],
      ...(timing && {
        timing: {
          ...timing,
          delayMs: timing.delayMs + start,
          durationMs: timing.durationMs - start,
          drawMs: Math.round((timing.drawMs * (i + 1)) / paths.length) - start,
        },
      }),
    };
  });
}

export function penProgress(progress: number, index: number, count: number) {
  return Math.max(0, Math.min(1, progress * count - index));
}

export function cleanMarks(value: unknown, sections: number): ReplayMark[] | null {
  if (!Array.isArray(value) || value.length > 200) return null;
  const ids = new Set<string>();
  const result: ReplayMark[] = [];
  const coords = (p: unknown) =>
    Array.isArray(p) && p.every((v) => Number.isFinite(v) && v >= 0 && v <= 1);
  for (const m of value) {
    if (
      !m ||
      typeof m !== 'object' ||
      typeof m.id !== 'string' ||
      !/^[\w-]{1,64}$/.test(m.id) ||
      ids.has(m.id) ||
      (m.timing !== undefined && !validTiming(m.timing)) ||
      !Number.isInteger(m.section) ||
      m.section < 0 ||
      m.section >= sections ||
      !Number.isInteger(m.line) ||
      !Number.isInteger(m.until) ||
      m.line < 0 ||
      m.until < m.line ||
      m.until > 10000 ||
      typeof m.frame !== 'string' ||
      (!/^(shot|video|doc):[\w.:-]{1,128}$/.test(m.frame) &&
        !['title', 'workflow', 'video'].some((kind) => m.frame === `stage:${kind}:${m.section}`)) ||
      (!drawingTools.includes(m.shape) && !(m.ai && MARK_SHAPES.includes(m.shape))) ||
      !coords(m.points) ||
      m.points.length !== 4 ||
      typeof m.color !== 'string' ||
      !/^#[a-f0-9]{6}$/i.test(m.color) ||
      (m.width !== undefined && !isWeight(m.width)) ||
      (m.shape === 'text' &&
        (typeof m.text !== 'string' ||
          !m.text.trim() ||
          m.text.length > 240 ||
          m.ai !== undefined)) ||
      (m.shape === 'pen' &&
        (!coords(m.path) || m.path.length > 32768 || !validPen(m.path, m.breaks))) ||
      (m.breaks !== undefined && (m.shape !== 'pen' || m.ai !== undefined)) ||
      (m.ai !== undefined && (typeof m.ai !== 'string' || !/^m\d+$/.test(m.ai)))
    )
      return null;
    ids.add(m.id);
    result.push({
      id: m.id,
      ...(m.timing
        ? {
            timing: {
              pointMs: m.timing.pointMs,
              delayMs: m.timing.delayMs,
              durationMs: m.timing.durationMs,
              drawMs: m.timing.drawMs,
            },
          }
        : {}),
      section: m.section,
      frame: m.frame,
      line: m.line,
      until: m.until,
      shape: m.shape,
      points: m.points,
      color: m.color,
      ...(m.width !== undefined ? { width: m.width } : {}),
      ...(m.shape === 'text' ? { text: m.text } : {}),
      ...(m.shape === 'pen' ? { path: m.path } : {}),
      ...(m.breaks ? { breaks: m.breaks } : {}),
      ...(m.ai ? { ai: m.ai, hidden: m.hidden === true } : {}),
    });
  }
  return result;
}

// Align estimated sentence breaks only to nearby pauses, preserving order even for short lines.
export function alignedEnds(ends: number[], duration: number, pauses: number[] = []) {
  return ends.map((end, i) => {
    if (i === ends.length - 1 || !(duration > 0)) return end;
    const tolerance = Math.min(
      1.5 / duration,
      0.42 * Math.min(end - (ends[i - 1] ?? 0), ends[i + 1] - end),
    );
    let best = end,
      distance = tolerance;
    for (const pause of pauses) {
      const delta = Math.abs(pause / duration - end);
      if (delta < distance) {
        best = pause / duration;
        distance = delta;
      }
    }
    return best;
  });
}

// Play the pen at natural speed unless the cue is shorter than its drawing sequence.
export function animationTime(now: number, start: number, end: number, sequence: number) {
  const span = Math.max(0.001, end - start);
  return 1000 * Math.min(span, Math.max(0, now - start)) * Math.max(1, sequence / span);
}

// The embedded viewer must report the full page rectangle in viewport units after each
// replay tick, zoom or scroll. A page may extend outside the visible iframe.
export type ReplayViewport = {
  frame: string;
  ms: number;
  left: number;
  top: number;
  width: number;
  height: number;
};
export function replayViewport(value: unknown, recordingId: number): ReplayViewport | null {
  if (!value || typeof value !== 'object') return null;
  const v = value as Record<string, unknown>;
  if (v.type !== 'Kloud-ReplayViewport' || v.recordingId !== recordingId || v.ready !== true)
    return null;
  const keys = [v.documentId, v.revision, v.page];
  if (
    !keys.every(
      (k) => (typeof k === 'string' || Number.isSafeInteger(k)) && /^[\w-]{1,30}$/.test(String(k)),
    )
  )
    return null;
  const { ms, left, top, width, height } = v;
  if (
    typeof ms !== 'number' ||
    !Number.isSafeInteger(ms) ||
    ms < 0 ||
    typeof left !== 'number' ||
    typeof top !== 'number' ||
    typeof width !== 'number' ||
    typeof height !== 'number' ||
    ![left, top, width, height].every(Number.isFinite) ||
    width <= 0 ||
    width > 16 ||
    height <= 0 ||
    height > 16 ||
    left >= 1 ||
    top >= 1 ||
    left + width <= 0 ||
    top + height <= 0
  )
    return null;
  return { frame: 'doc:' + recordingId + ':' + keys.join(':'), ms, left, top, width, height };
}

// The stored frame field identifies the underlying visual. Annotation Frames
// group elements by their narration section and start offset within that section.
export type AnnotationFrame = {
  section: number;
  ms: number;
  time: number;
  duration: number;
  elements: ReplayMark[];
};

export function annotationFrames(marks: ReplayMark[], starts: number[]) {
  const groups = new Map<string, AnnotationFrame>();
  for (const mark of marks) {
    const t = mark.timing;
    if (!t || mark.hidden || !Number.isFinite(starts[mark.section])) continue;
    const key = mark.section + ':' + t.pointMs;
    let group = groups.get(key);
    if (!group) {
      group = {
        section: mark.section,
        ms: t.pointMs,
        time: Math.round(starts[mark.section] * 1000) + t.pointMs,
        duration: 0,
        elements: [],
      };
      groups.set(key, group);
    }
    group.elements.push(mark);
    group.duration = Math.max(group.duration, t.delayMs + t.durationMs);
  }
  return [...groups.values()].sort((a, b) => a.time - b.time);
}

export function onReplaySurface(mark: ReplayMark, surface: string | null) {
  // Screenshot sequences share a normalized screen. LiveDoc page coordinates
  // belong only to the page where they were drawn.
  return (
    mark.frame === surface ||
    !!(mark.timing && mark.frame.startsWith('shot:') && surface?.startsWith('shot:'))
  );
}

export function activeAnnotationFrame(
  frames: AnnotationFrame[],
  clockMs: number,
  surface: string | null,
) {
  // For overlapping frames, edit the latest start. Earlier strokes still play.
  for (let i = frames.length - 1; i >= 0; i--) {
    const f = frames[i];
    if (
      f.time <= clockMs &&
      clockMs < f.time + f.duration &&
      f.elements.some((m) => onReplaySurface(m, surface))
    )
      return f;
  }
  return undefined;
}
export function resizeHandles(mark: ReplayMark) {
  const [x, y, u, v] = mark.points;
  if (mark.shape === 'line' || mark.shape === 'arrow')
    return [
      [x, y],
      [u, v],
    ];
  const values = mark.path ?? mark.points;
  const xs = values.filter((_, i) => !(i % 2)),
    ys = values.filter((_, i) => i % 2);
  const left = Math.min(...xs),
    right = Math.max(...xs),
    top = Math.min(...ys),
    bottom = Math.max(...ys);
  return [
    [left, top],
    [right, top],
    [right, bottom],
    [left, bottom],
  ];
}

// Corners first (0 top left, clockwise), then the middle of each side: top, right, bottom, left.
export function selectionHandles(mark: ReplayMark) {
  const corners = resizeHandles(mark);
  if (corners.length === 2) return corners;
  const [[l, t], , [r, b]] = corners;
  return [...corners, [(l + r) / 2, t], [r, (t + b) / 2], [(l + r) / 2, b], [l, (t + b) / 2]];
}

export function resizeElement(mark: ReplayMark, handle: number, x: number, y: number): ReplayMark {
  const handles = resizeHandles(mark);
  if (handle >= 4 && handles.length === 4) {
    // A side handle moves one axis only: drag the corner it leads, keeping the other axis.
    const [[l, t], , [r, b]] = handles;
    return handle === 4
      ? resizeElement(mark, 0, l, y)
      : handle === 5
        ? resizeElement(mark, 1, x, t)
        : handle === 6
          ? resizeElement(mark, 2, r, y)
          : resizeElement(mark, 3, x, b);
  }
  if (handles.length === 2) {
    const [a, b, c, d] = mark.points;
    return { ...mark, points: handle === 0 ? [x, y, c, d] : [a, b, x, y] };
  }
  const fixed = handles[(handle + 2) % 4],
    from = handles[handle];
  const scale = (n: number, i: number) => {
    const axis = i % 2,
      origin = fixed[axis],
      span = from[axis] - origin;
    if (!span) return n;
    const delta = (axis ? y : x) - origin;
    const extent =
      Math.sign(span) * Math.max(Math.min(0.008, Math.abs(span)), Math.sign(span) * delta);
    return Math.min(1, Math.max(0, origin + ((n - origin) * extent) / span));
  };
  return {
    ...mark,
    points: mark.points.map(scale) as ReplayMark['points'],
    ...(mark.path ? { path: mark.path.map(scale) } : {}),
  };
}

/**
 * Brings annotations drawn on an earlier version of a write onto a new one (board 2): each mark goes to
 * the topic with the same title, or stays at its place when the topics are the same in number but were
 * renamed. Marks whose topic is gone are left behind rather than put on the wrong picture.
 */
export function carryMarks(marks: readonly ReplayMark[], oldTitles: readonly string[], newTitles: readonly string[]): ReplayMark[] {
  const key = (title: string | undefined) => (title ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
  const sameCount = oldTitles.length === newTitles.length;
  const carried: ReplayMark[] = [];
  for (const mark of marks) {
    const title = key(oldTitles[mark.section]);
    const byTitle = title ? newTitles.findIndex(item => key(item) === title) : -1;
    const section = byTitle >= 0 ? byTitle : sameCount && mark.section < newTitles.length ? mark.section : -1;
    if (section < 0) continue;
    const frame = mark.frame.startsWith('stage:') ? mark.frame.replace(/:\d+$/, ':' + section) : mark.frame;
    carried.push({ ...mark, section, frame });
  }
  return carried;
}

/** One annotation point on the end card (boards 11/13): its number, colour, picture and where on it the marks sit. */
export type EndCardMark = {
  n: number;
  color: string;
  label: string;
  /** The screenshot the marks were drawn on, when there is one */
  src?: string;
  /** The marks' bounds on that picture, 0-1: left, top, right, bottom */
  box?: [number, number, number, number];
};

/** Where a point's marks sit on their picture, padded a little; undefined when none carries a position. */
export function frameBounds(elements: readonly ReplayMark[]): [number, number, number, number] | undefined {
  let x0 = 1, y0 = 1, x1 = 0, y1 = 0, seen = false;
  for (const mark of elements) {
    const values = [...(mark.points ?? []), ...(mark.path ?? [])];
    for (let i = 0; i + 1 < values.length; i += 2) {
      const x = values[i], y = values[i + 1];
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      seen = true;
      x0 = Math.min(x0, x); x1 = Math.max(x1, x);
      y0 = Math.min(y0, y); y1 = Math.max(y1, y);
    }
  }
  if (!seen) return undefined;
  const clamp = (v: number) => Math.min(1, Math.max(0, v));
  return [clamp(x0 - 0.04), clamp(y0 - 0.04), clamp(x1 + 0.04), clamp(y1 + 0.04)];
}

/**
 * The end card's annotation points, in play order and numbered as the annotation panel numbers them;
 * `pictureOf` finds the screenshot behind a stored frame, `labelOf` names a section.
 */
export function endCardMarks(
  frames: readonly AnnotationFrame[],
  pictureOf: (frame: string) => string | undefined,
  labelOf: (section: number) => string,
  limit = 6,
): EndCardMark[] {
  return frames.slice(0, limit).map((point, index) => {
    const first = point.elements[0];
    const src = first ? pictureOf(first.frame) : undefined;
    return {
      n: index + 1,
      color: first?.color ?? '#5552D9',
      label: labelOf(point.section),
      ...(src ? { src, box: frameBounds(point.elements.filter(mark => mark.frame === first.frame)) } : {}),
    };
  });
}
