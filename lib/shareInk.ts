/**
 * The presenter's pen strokes on a shared screen, kept with their time during AI Notes Only so an
 * AI Write can replay them on the screenshot they were drawn over. Pure rules only (unit-tested).
 *
 * Points are 0–1 positions within the shared picture, the same as annotationModel.ts uses, so a
 * stroke lands on the screenshot where it was drawn.
 */

export const INK_KIND = 'ink';
/** Window event the drawing layer sends when the local presenter finishes a stroke. */
export const INK_EVENT = 'kloud:annotation-stroke';
/** How often the sharer's browser sends finished strokes. */
export const INK_SEND_MS = 3000;
/** Most strokes one upload carries, and points one stroke keeps. */
export const INK_BATCH_MAX = 200;
export const INK_POINTS_MAX = 96;
/** Oldest a stroke may be when it is sent. */
export const INK_AGE_MAX_MS = 5 * 60 * 1000;

const COLOR_RE = /^#[0-9a-f]{3,8}$/i;

export interface InkStroke {
  /** Display name reported by the sharing client, not verified identity. */
  author?: string;
  c: string;
  /** Line width in pixels at 1280 wide */
  w: number;
  /** Flat [x0, y0, x1, y1, …], 0–1 */
  p: number[];
}

/** A stroke as the browser sends it: how long ago it was finished, so the server's clock places it. */
export interface InkPost extends InkStroke {
  ago: number;
}

/** A stored stroke, at its time on the recording's timeline. */
export interface TimedInk extends InkStroke {
  ms: number;
}

const isUnit = (v: unknown) => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1;

/**
 * Keep at most `max` points of a stroke, always its first and last. Evenly spaced by index, which is
 * enough for strokes drawn at pointer speed.
 */
export function thinPoints(points: readonly number[], max = INK_POINTS_MAX): number[] {
  const count = Math.floor(points.length / 2);
  if (count <= max) return points.slice(0, count * 2).map(round4);
  const out: number[] = [];
  for (let k = 0; k < max; k++) {
    const at = Math.round((k * (count - 1)) / (max - 1));
    out.push(round4(points[at * 2]), round4(points[at * 2 + 1]));
  }
  return out;
}

const round4 = (v: number) => Math.round(v * 10000) / 10000;

/** Validate an upload from the sharer's browser; malformed strokes are dropped. */
export function parseInkBatch(raw: unknown): InkPost[] {
  const strokes = raw && typeof raw === 'object' ? (raw as { strokes?: unknown }).strokes : null;
  if (!Array.isArray(strokes)) return [];
  return strokes.slice(0, INK_BATCH_MAX).flatMap((item): InkPost[] => {
    if (!item || typeof item !== 'object') return [];
    const { c, w, p, ago } = item as Record<string, unknown>;
    if (typeof c !== 'string' || !COLOR_RE.test(c)) return [];
    if (typeof w !== 'number' || !Number.isFinite(w) || w <= 0 || w > 64) return [];
    if (typeof ago !== 'number' || !Number.isFinite(ago) || ago < 0 || ago > INK_AGE_MAX_MS)
      return [];
    if (
      !Array.isArray(p) ||
      p.length < 2 ||
      p.length % 2 !== 0 ||
      p.length > INK_POINTS_MAX * 2 ||
      !p.every(isUnit)
    )
      return [];
    const author = typeof item.author === 'string' ? item.author.trim().slice(0, 80) : '';
    return [{ c, w, p: p as number[], ago, ...(author ? { author } : {}) }];
  });
}

/** Stored strokes as read back from a file; anything malformed is dropped. */
export function parseTimedInk(raw: unknown): TimedInk[] {
  const strokes = raw && typeof raw === 'object' ? (raw as { strokes?: unknown }).strokes : null;
  if (!Array.isArray(strokes)) return [];
  return strokes.flatMap((item): TimedInk[] => {
    if (!item || typeof item !== 'object') return [];
    const { c, w, p, ms } = item as Record<string, unknown>;
    if (typeof c !== 'string' || !COLOR_RE.test(c) || typeof w !== 'number' || !(w > 0 && w <= 64))
      return [];
    if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) return [];
    if (!Array.isArray(p) || p.length < 2 || p.length % 2 !== 0 || !p.every(isUnit)) return [];
    const author = typeof item.author === 'string' ? item.author.trim().slice(0, 80) : '';
    return [{ c, w, p: p as number[], ms, ...(author ? { author } : {}) }];
  });
}

/** The strokes drawn while each screenshot was the one on screen, by screenshot key. */
export function inkByShot<S extends { key: string; startMs: number; endMs: number | null }>(
  shots: readonly S[],
  ink: readonly TimedInk[],
): Map<string, TimedInk[]> {
  const out = new Map<string, TimedInk[]>();
  const sorted = [...shots].sort((a, b) => a.startMs - b.startMs);
  for (const stroke of [...ink].sort((a, b) => a.ms - b.ms)) {
    let found: S | undefined;
    for (const shot of sorted) {
      if (stroke.ms < shot.startMs) break;
      if (shot.endMs === null || stroke.ms < shot.endMs) found = shot;
    }
    if (!found) continue;
    const list = out.get(found.key) ?? [];
    list.push(stroke);
    out.set(found.key, list);
  }
  return out;
}

export interface InkShape {
  /** circle: a closed loop; line: nearly straight; mark: anything else (a tick, a scribble) */
  form: 'circle' | 'line' | 'mark';
  box: [number, number, number, number];
}

/** What a stroke looks like, to tell a model or to clean it up into a shape. */
export function inkShape(stroke: InkStroke): InkShape {
  const xs = stroke.p.filter((_, i) => i % 2 === 0);
  const ys = stroke.p.filter((_, i) => i % 2 === 1);
  const box: [number, number, number, number] = [
    Math.min(...xs),
    Math.min(...ys),
    Math.max(...xs),
    Math.max(...ys),
  ];
  const size = Math.hypot(box[2] - box[0], box[3] - box[1]);
  if (xs.length < 3 || size < 0.005) return { form: 'mark', box };
  let length = 0;
  for (let i = 1; i < xs.length; i++) length += Math.hypot(xs[i] - xs[i - 1], ys[i] - ys[i - 1]);
  const gap = Math.hypot(xs[xs.length - 1] - xs[0], ys[ys.length - 1] - ys[0]);
  if (gap < size * 0.3 && length > size * 1.8) return { form: 'circle', box };
  if (gap > length * 0.88) return { form: 'line', box };
  return { form: 'mark', box };
}
