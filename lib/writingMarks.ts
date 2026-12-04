/**
 * AI drawings on an AI Write's screenshots: rectangles, ovals, arrows, lines and underlines with
 * colors and labels, planned by AI from the screenshot, the narration and the presenter's own pen
 * strokes, and drawn during AI Play in time with the voice. Pure rules only (unit-tested).
 *
 * Coordinates are 0–1 within the screenshot, origin top left.
 */

import { inkShape, type InkStroke } from '@/lib/shareInk';
import { imageLines, type PlaybackSection } from '@/lib/writingPlayback';
import type { WritingBlock, WritingShot } from '@/lib/writingDocument';

export const MARK_SHAPES = ['rect', 'ellipse', 'arrow', 'line', 'underline'] as const;
export type MarkShape = (typeof MARK_SHAPES)[number];
/** Most drawings one screenshot gets */
export const MARKS_PER_SHOT = 6;
/** Colors offered to the model, by meaning; it may pick another. */
export const MARK_COLORS = {
  problem: '#ef4444',
  attention: '#f59e0b',
  done: '#22c55e',
  info: '#3b82f6',
  idea: '#a855f7',
} as const;

export interface WritingMark {
  shape: MarkShape;
  /** rect, ellipse: two corners; arrow, line, underline: from and to */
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

export interface WritingMarks {
  version: 1;
  /** writingRevision() of the write they were made for */
  revision: string;
  /** ai: a model planned them; ink: only the presenter's strokes, cleaned up */
  source: 'ai' | 'ink';
  /** By screenshot key */
  shots: Record<string, ShotMarks>;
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
    if (shape === 'rect' || shape === 'ellipse') {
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
  return shape === 'ellipse' ? 1.1 : shape === 'rect' ? 1.2 : shape === 'arrow' ? 0.8 : 0.6;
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
  const lines = imageLines(section, blocks, image);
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

/** Read stored drawings back; anything malformed is dropped. */
export function readWritingMarks(raw: unknown): WritingMarks | null {
  if (!raw || typeof raw !== 'object') return null;
  const value = raw as Record<string, unknown>;
  if (
    value.version !== 1 ||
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
  return { version: 1, revision: value.revision, source: value.source, shots };
}
