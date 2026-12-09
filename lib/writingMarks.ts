/**
 * AI drawings on an AI Write's screenshots: rectangles, ovals, brush strokes, underlines, lines,
 * arrows, crosses and ticks with colors and labels, planned by AI from the screenshots, the narration
 * and the presenter's own pen strokes, and drawn during AI Play in time with the voice. The AI also
 * picks, for each sentence, the screenshot that shows it and the area to zoom to. Pure rules only
 * (unit-tested).
 *
 * Coordinates are 0–1 within the screenshot, origin top left.
 */

import { inkShape, type InkStroke } from '@/lib/shareInk';
import { imageLines, type PlaybackSection } from '@/lib/writingPlayback';
import type { WritingBlock, WritingShot } from '@/lib/writingDocument';

export const MARK_SHAPES = ['rect', 'ellipse', 'brush', 'underline', 'line', 'arrow', 'cross', 'tick'] as const;
export type MarkShape = (typeof MARK_SHAPES)[number];
/** Shapes given by two corners of their box; the others go from one point to another. */
const BOX_SHAPES: ReadonlySet<MarkShape> = new Set(['rect', 'ellipse', 'cross', 'tick']);
/** Most drawings one screenshot gets */
export const MARKS_PER_SHOT = 6;
/** Colors offered to the model, by meaning; it may pick another. */
export const MARK_COLORS = {
  problem: '#ef4444',
  attention: '#f59e0b',
  done: '#22c55e',
  info: '#3b82f6',
  idea: '#7c5cff',
} as const;

export type Box = [number, number, number, number];

export interface WritingMark {
  shape: MarkShape;
  /** rect, ellipse, cross, tick: two corners; brush, underline, line, arrow: from and to */
  points: [number, number, number, number];
  color: string;
  /** A few words shown beside the drawing */
  label?: string;
  /** Sentence of the section (position in its playback lines) at which it is drawn */
  line: number;
  /** Cleaned up from the presenter's stroke with this number */
  basedOn?: number;
}

export interface ShotMarks {
  /** The write's own section number the screenshot sits in */
  section: number;
  /** One sentence on what the screen shows */
  summary?: string;
  /** The presenter's own strokes over this screen, replayed first */
  ink: InkStroke[];
  marks: WritingMark[];
}

/** What AI Play shows while one sentence is read. */
export interface LineShow {
  /** Key of the screenshot that shows what the sentence is about; null: none does */
  shot: string | null;
  /** Area of that screenshot to zoom to, 0–1 */
  focus?: Box;
}

/**
 * Version of stored drawings. 3: a set with nothing in it is kept with the time it was made, so it is
 * made again later; sets of version 2 (some stored empty after every model call failed) are rebuilt.
 */
export const MARKS_VERSION = 3;

export interface WritingMarks {
  version: typeof MARKS_VERSION;
  /** writingRevision() of the write they were made for */
  revision: string;
  /** ai: a model planned them; ink: only the presenter's strokes, cleaned up */
  source: 'ai' | 'ink';
  /** By screenshot key */
  shots: Record<string, ShotMarks>;
  /** By the write's own section number: per sentence (playback line), what to show */
  sections: Record<string, LineShow[]>;
  /** When they were made (ms since epoch) */
  at?: number;
}

/** Nothing to show or draw: no drawing, no pen stroke and no chosen screenshot anywhere. */
export function marksEmpty(marks: Pick<WritingMarks, 'shots' | 'sections'>): boolean {
  return Object.values(marks.shots).every(shot => !shot.marks.length && !shot.ink.length)
    && Object.values(marks.sections).every(lines => lines.every(line => !line.shot));
}

/**
 * Whether stored drawings can be served as they are. An empty set counts only for `retryMs` after it
 * was made (or not at all without a time), so pressing AI Play later makes them again.
 */
export function marksUsable(marks: WritingMarks, now: number, retryMs: number): boolean {
  if (!marksEmpty(marks)) return true;
  return typeof marks.at === 'number' && now - marks.at < retryMs;
}

const HEX_RE = /^#[0-9a-f]{6}$/i;
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/**
 * The drawings a model answered with, made safe: known shapes, coordinates kept on the picture,
 * six-digit colors, short labels, and sentence numbers among `lineCount`.
 */
export function parseMarks(raw: unknown, lineCount: number, strokeCount = 0): WritingMark[] {
  const list = raw && typeof raw === 'object' ? (raw as { marks?: unknown }).marks : null;
  if (!Array.isArray(list)) return [];
  const palette = Object.values(MARK_COLORS);
  const marks = list.flatMap((item, index): WritingMark[] => {
    if (!item || typeof item !== 'object') return [];
    const value = item as Record<string, unknown>;
    const shape = MARK_SHAPES.find((name) => name === value.shape);
    const coords = Array.isArray(value.points) ? value.points.map(num) : [];
    if (!shape || coords.length !== 4 || coords.some((v) => v === null)) return [];
    let [x1, y1, x2, y2] = (coords as number[]).map((v) =>
      clamp01(v > 1 && v <= 100 ? v / 100 : v),
    );
    if (BOX_SHAPES.has(shape)) {
      [x1, x2] = [Math.min(x1, x2), Math.max(x1, x2)];
      [y1, y2] = [Math.min(y1, y2), Math.max(y1, y2)];
      if (x2 - x1 < 0.01 || y2 - y1 < 0.01) return [];
    } else if (Math.hypot(x2 - x1, y2 - y1) < 0.01) return [];
    const line = num(value.line);
    const basedOn = num(value.basedOn);
    const label =
      typeof value.label === 'string' ? value.label.replace(/\s+/g, ' ').trim().slice(0, 40) : '';
    return [
      {
        shape,
        points: [x1, y1, x2, y2],
        color:
          typeof value.color === 'string' && HEX_RE.test(value.color)
            ? value.color.toLowerCase()
            : palette[index % palette.length],
        ...(label ? { label } : {}),
        line:
          line === null ? 0 : Math.min(Math.max(0, Math.round(line)), Math.max(0, lineCount - 1)),
        ...(basedOn !== null && Number.isInteger(basedOn) && basedOn >= 0 && basedOn < strokeCount
          ? { basedOn }
          : {}),
      },
    ];
  });
  return marks.slice(0, MARKS_PER_SHOT).sort((a, b) => a.line - b.line);
}

/** A box 0–1 from a model's answer, or null. */
export function parseBox(raw: unknown): Box | null {
  if (!Array.isArray(raw) || raw.length !== 4) return null;
  const values = raw.map(num);
  if (values.some((v) => v === null)) return null;
  const [a, b, c, d] = (values as number[]).map((v) => clamp01(v > 1 && v <= 100 ? v / 100 : v));
  const box: Box = [Math.min(a, c), Math.min(b, d), Math.max(a, c), Math.max(b, d)];
  return box[2] - box[0] >= 0.02 && box[3] - box[1] >= 0.02 ? box : null;
}

/**
 * What to show for each of a section's `lineCount` sentences, from a model's `lines` answer. A
 * sentence the model left out keeps the screenshot of the sentence before it.
 */
export function parseLineShows(raw: unknown, lineCount: number, shotKeys: readonly string[]): LineShow[] {
  const list = raw && typeof raw === 'object' ? (raw as { lines?: unknown }).lines : null;
  const given = new Map<number, LineShow>();
  if (Array.isArray(list)) {
    for (const item of list) {
      if (!item || typeof item !== 'object') continue;
      const value = item as Record<string, unknown>;
      const n = num(value.n ?? value.line);
      if (n === null || !Number.isInteger(n) || n < 0 || n >= lineCount) continue;
      const shot = value.shot === null ? null : String(value.shot ?? '');
      if (shot !== null && !shotKeys.includes(shot)) continue;
      const focus = shot === null ? null : parseBox(value.focus);
      given.set(n, { shot, ...(focus ? { focus } : {}) });
    }
  }
  const out: LineShow[] = [];
  for (let n = 0; n < lineCount; n++) {
    const before = out[n - 1];
    out.push(given.get(n) ?? (before ? { shot: before.shot } : { shot: null }));
  }
  return out;
}

/**
 * Without a model: the presenter's strokes cleaned up into shapes (a loop becomes an oval, a
 * straight stroke an arrow), all drawn with the first sentence.
 */
export function inkMarks(ink: readonly InkStroke[], line: number): WritingMark[] {
  return ink
    .flatMap((stroke, index): WritingMark[] => {
      const { form, box } = inkShape(stroke);
      const color = HEX_RE.test(stroke.c) ? stroke.c.toLowerCase() : MARK_COLORS.problem;
      if (form === 'circle') {
        const pad = 0.006;
        return [
          {
            shape: 'ellipse',
            points: [
              clamp01(box[0] - pad),
              clamp01(box[1] - pad),
              clamp01(box[2] + pad),
              clamp01(box[3] + pad),
            ],
            color,
            line,
            basedOn: index,
          },
        ];
      }
      if (form === 'line') {
        const n = stroke.p.length;
        return [
          {
            shape: 'arrow',
            points: [stroke.p[0], stroke.p[1], stroke.p[n - 2], stroke.p[n - 1]],
            color,
            line,
            basedOn: index,
          },
        ];
      }
      return [];
    })
    .slice(0, MARKS_PER_SHOT);
}

/** A drawing as it is played: when (sentence), and how long after the sentence starts. */
export interface PlannedMark extends WritingMark {
  id: string;
  /** Seconds after its sentence starts */
  delay: number;
  /** Seconds the pen takes */
  draw: number;
}

export interface ShotPlan {
  ink: InkStroke[];
  /** Seconds the presenter's strokes take to replay */
  inkSeconds: number;
  marks: PlannedMark[];
}

const INK_STEP = 0.35;
const INK_DRAW = 0.55;
const MARK_GAP = 0.9;

export function drawSeconds(shape: MarkShape): number {
  return shape === 'ellipse' ? 1.1 : shape === 'rect' ? 1.2 : shape === 'arrow' ? 0.8 : shape === 'brush' ? 0.7 : 0.6;
}

/**
 * When each drawing of a screenshot plays, given the sentences (`lines`) read while it is shown. A
 * drawing planned for another sentence moves to the nearest of those, so none is left out; drawings
 * on the same sentence follow one another, and the first sentence waits for the presenter's strokes.
 */
export function planLineMarks(marks: ShotMarks, lines: readonly number[]): ShotPlan | null {
  if (!lines.length) return null;
  const ink = marks.ink.slice(0, 24);
  const inkSeconds = ink.length ? (ink.length - 1) * INK_STEP + INK_DRAW : 0;
  const used = new Map<number, number>();
  const planned = marks.marks.map((mark, index): PlannedMark => {
    const line = lines.reduce(
      (best, at) => (Math.abs(at - mark.line) < Math.abs(best - mark.line) ? at : best),
      lines[0],
    );
    const order = used.get(line) ?? 0;
    used.set(line, order + 1);
    const delay = (line === lines[0] ? inkSeconds + 0.3 : 0.25) + order * MARK_GAP;
    return { ...mark, line, id: `m${index}`, delay, draw: drawSeconds(mark.shape) };
  });
  return { ink, inkSeconds, marks: planned };
}

/**
 * When each drawing of a screenshot plays. A drawing whose sentence is read while another screenshot
 * shows is moved to the nearest sentence read with this one, so none is left out; drawings on the
 * same sentence follow one another, and the first sentence waits for the presenter's strokes.
 */
export function planShotMarks<S extends WritingShot>(
  marks: ShotMarks,
  section: PlaybackSection,
  blocks: readonly WritingBlock<S>[],
  image: number,
): ShotPlan | null {
  return planLineMarks(marks, imageLines(section, blocks, image));
}

const f1 = (v: number) => Math.round(v * 10) / 10;

/**
 * The pen's path for a drawing on a picture `width` × `height` pixels, starting where a presenter
 * would put the pen down, so drawing it from start to end looks hand made.
 */
export function markPath(
  mark: Pick<WritingMark, 'shape' | 'points'>,
  width: number,
  height: number,
): string {
  const [x1, y1, x2, y2] = [
    mark.points[0] * width,
    mark.points[1] * height,
    mark.points[2] * width,
    mark.points[3] * height,
  ];
  switch (mark.shape) {
    case 'rect': {
      const r = Math.min(10, Math.abs(x2 - x1) / 4, Math.abs(y2 - y1) / 4);
      return (
        `M${f1(x1 + r)} ${f1(y1)}H${f1(x2 - r)}Q${f1(x2)} ${f1(y1)} ${f1(x2)} ${f1(y1 + r)}V${f1(y2 - r)}Q${f1(x2)} ${f1(y2)} ${f1(x2 - r)} ${f1(y2)}` +
        `H${f1(x1 + r)}Q${f1(x1)} ${f1(y2)} ${f1(x1)} ${f1(y2 - r)}V${f1(y1 + r)}Q${f1(x1)} ${f1(y1)} ${f1(x1 + r)} ${f1(y1)}`
      );
    }
    case 'ellipse': {
      // A little past full circle, ending above where it began, the way a pen circles something.
      const cx = (x1 + x2) / 2;
      const cy = (y1 + y2) / 2;
      const rx = Math.abs(x2 - x1) / 2;
      const ry = Math.abs(y2 - y1) / 2;
      const steps = 40;
      const start = -Math.PI * 0.6;
      const sweep = Math.PI * 2.12;
      const points = Array.from({ length: steps + 1 }, (_, k) => {
        const a = start + (sweep * k) / steps;
        const grow = 1 + (0.045 * k) / steps;
        return `${f1(cx + Math.cos(a) * rx * grow)} ${f1(cy + Math.sin(a) * ry * grow)}`;
      });
      return `M${points[0]}L${points.slice(1).join(' ')}`;
    }
    case 'brush': {
      // A marker swipe: a little wavy, the way a hand moves a highlighter.
      const third = (x2 - x1) / 3;
      const wave = Math.min(3, Math.abs(x2 - x1) * 0.01);
      return `M${f1(x1)} ${f1(y1)}C${f1(x1 + third)} ${f1(y1 - wave)} ${f1(x2 - third)} ${f1(y2 + wave)} ${f1(x2)} ${f1(y2)}`;
    }
    case 'cross':
      return `M${f1(x1)} ${f1(y1)}L${f1(x2)} ${f1(y2)}M${f1(x2)} ${f1(y1)}L${f1(x1)} ${f1(y2)}`;
    case 'tick': {
      const w = x2 - x1;
      const h = y2 - y1;
      return `M${f1(x1)} ${f1(y1 + h * 0.55)}L${f1(x1 + w * 0.38)} ${f1(y2)}L${f1(x2)} ${f1(y1)}`;
    }
    case 'underline': {
      const mx = (x1 + x2) / 2;
      return `M${f1(x1)} ${f1(y1)}Q${f1(mx)} ${f1((y1 + y2) / 2 + 3)} ${f1(x2)} ${f1(y2)}`;
    }
    case 'arrow':
    case 'line': {
      // A slight bow, as a hand draws it.
      const dx = x2 - x1;
      const dy = y2 - y1;
      const length = Math.hypot(dx, dy) || 1;
      const bow = Math.min(18, length * 0.08);
      const cx = (x1 + x2) / 2 - (dy / length) * bow;
      const cy = (y1 + y2) / 2 + (dx / length) * bow;
      return `M${f1(x1)} ${f1(y1)}Q${f1(cx)} ${f1(cy)} ${f1(x2)} ${f1(y2)}`;
    }
  }
}

/** The two strokes of an arrow's head at its end, in pixels. */
export function arrowHead(
  mark: Pick<WritingMark, 'points'>,
  width: number,
  height: number,
  size = 16,
): string {
  const [x1, y1, x2, y2] = [
    mark.points[0] * width,
    mark.points[1] * height,
    mark.points[2] * width,
    mark.points[3] * height,
  ];
  const length = Math.hypot(x2 - x1, y2 - y1) || 1;
  const bow = Math.min(18, length * 0.08);
  // Direction at the end of the bowed line: from its control point to the tip.
  const cx = (x1 + x2) / 2 - ((y2 - y1) / length) * bow;
  const cy = (y1 + y2) / 2 + ((x2 - x1) / length) * bow;
  const angle = Math.atan2(y2 - cy, x2 - cx);
  const side = (turn: number) =>
    `${f1(x2 - Math.cos(angle + turn) * size)} ${f1(y2 - Math.sin(angle + turn) * size)}`;
  return `M${side(0.5)}L${f1(x2)} ${f1(y2)}L${side(-0.5)}`;
}

/** A presenter's stroke as a path on a picture `width` × `height` pixels. */
export function inkPath(stroke: InkStroke, width: number, height: number): string {
  const out: string[] = [];
  for (let i = 0; i + 1 < stroke.p.length; i += 2)
    out.push(`${f1(stroke.p[i] * width)} ${f1(stroke.p[i + 1] * height)}`);
  if (out.length === 1) out.push(out[0]);
  return `M${out[0]}L${out.slice(1).join(' ')}`;
}

/** The box a drawing covers, 0–1, for the spotlight and the label. */
export function markBox(
  mark: Pick<WritingMark, 'shape' | 'points'>,
): [number, number, number, number] {
  const [x1, y1, x2, y2] = mark.points;
  return [Math.min(x1, x2), Math.min(y1, y2), Math.max(x1, x2), Math.max(y1, y2)];
}

/** The area the drawings of one sentence cover, padded, or null when there are none. */
export function marksFocus(marks: readonly Pick<WritingMark, 'shape' | 'points'>[]): Box | null {
  if (!marks.length) return null;
  const boxes = marks.map(markBox);
  const pad = 0.04;
  return [
    clamp01(Math.min(...boxes.map((b) => b[0])) - pad),
    clamp01(Math.min(...boxes.map((b) => b[1])) - pad),
    clamp01(Math.max(...boxes.map((b) => b[2])) + pad),
    clamp01(Math.max(...boxes.map((b) => b[3])) + pad),
  ];
}

/** Most the camera zooms in */
export const CAMERA_MAX = 1.8;

/**
 * The camera on a picture `width` × `height` pixels: zoomed so the focus area fills about 80% of
 * the view (never past CAMERA_MAX, never out), and moved to put it in the middle without showing
 * anything beyond the picture's edges. Apply as `translate(x, y) scale(scale)` from the top left.
 */
export function cameraFor(focus: Box | null | undefined, width: number, height: number): { scale: number; x: number; y: number } {
  if (!focus || width <= 0 || height <= 0) return { scale: 1, x: 0, y: 0 };
  const size = Math.max(focus[2] - focus[0], focus[3] - focus[1]);
  const scale = Math.min(CAMERA_MAX, Math.max(1, 0.8 / Math.max(size, 0.05)));
  if (scale < 1.05) return { scale: 1, x: 0, y: 0 };
  const cx = ((focus[0] + focus[2]) / 2) * width;
  const cy = ((focus[1] + focus[3]) / 2) * height;
  const x = Math.min(0, Math.max(width - width * scale, width / 2 - cx * scale));
  const y = Math.min(0, Math.max(height - height * scale, height / 2 - cy * scale));
  return { scale: Math.round(scale * 1000) / 1000, x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10 };
}

/** The largest picture of `picture`'s shape that fits in `frame`. */
export function containSize(
  picture: { width: number; height: number },
  frame: { width: number; height: number },
): { width: number; height: number } {
  if (picture.width <= 0 || picture.height <= 0 || frame.width <= 0 || frame.height <= 0) {
    return { width: 0, height: 0 };
  }
  const scale = Math.min(frame.width / picture.width, frame.height / picture.height);
  return {
    width: Math.round(picture.width * scale * 10) / 10,
    height: Math.round(picture.height * scale * 10) / 10,
  };
}

/** Read stored drawings back; anything malformed is dropped. */
export function readWritingMarks(raw: unknown): WritingMarks | null {
  if (!raw || typeof raw !== 'object') return null;
  const value = raw as Record<string, unknown>;
  if (
    value.version !== MARKS_VERSION ||
    typeof value.revision !== 'string' ||
    (value.source !== 'ai' && value.source !== 'ink')
  )
    return null;
  if (!value.shots || typeof value.shots !== 'object') return null;
  const shots: Record<string, ShotMarks> = {};
  for (const [key, item] of Object.entries(value.shots as Record<string, unknown>)) {
    if (!item || typeof item !== 'object') continue;
    const shot = item as Record<string, unknown>;
    if (typeof shot.section !== 'number' || !Array.isArray(shot.ink)) continue;
    const ink = shot.ink.filter(
      (stroke): stroke is InkStroke =>
        !!stroke &&
        typeof stroke === 'object' &&
        typeof (stroke as InkStroke).c === 'string' &&
        typeof (stroke as InkStroke).w === 'number' &&
        Array.isArray((stroke as InkStroke).p) &&
        (stroke as InkStroke).p.length >= 2 &&
        (stroke as InkStroke).p.every((v) => typeof v === 'number'),
    );
    shots[key] = {
      section: shot.section,
      ...(typeof shot.summary === 'string' ? { summary: shot.summary } : {}),
      ink,
      marks: parseMarks({ marks: shot.marks }, 1000, ink.length),
    };
  }
  const sections: Record<string, LineShow[]> = {};
  const keys = Object.keys(shots);
  if (value.sections && typeof value.sections === 'object') {
    for (const [index, lines] of Object.entries(value.sections as Record<string, unknown>)) {
      if (!Array.isArray(lines)) continue;
      sections[index] = parseLineShows(
        { lines: lines.map((line, n) => (line && typeof line === 'object' ? { ...line, n } : line)) },
        lines.length,
        keys,
      );
    }
  }
  const at = typeof value.at === 'number' && Number.isFinite(value.at) ? { at: value.at } : {};
  return { version: MARKS_VERSION, revision: value.revision, source: value.source, shots, sections, ...at };
}
