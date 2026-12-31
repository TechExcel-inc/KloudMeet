/**
 * How replay annotations look: the preset colors and weights, and the shapes each tool draws.
 * Pure rules (unit-tested); the drawing layer turns them into SVG.
 *
 * Coordinates in are 0–1 within the picture; paths out are in pixels of a `width` × `height` picture.
 */

/** Eight presets that read on both light and dark pictures. */
export const ANNOTATION_COLORS = [
  { key: 'red', hex: '#ff5449' },
  { key: 'orange', hex: '#ff9f1a' },
  { key: 'yellow', hex: '#facc15' },
  { key: 'green', hex: '#22c55e' },
  { key: 'blue', hex: '#3b82f6' },
  { key: 'purple', hex: '#8b5cf6' },
  { key: 'white', hex: '#ffffff' },
  { key: 'black', hex: '#111827' },
] as const;

export const ANNOTATION_WEIGHTS = [
  { key: 'thin', width: 3 },
  { key: 'medium', width: 5 },
  { key: 'thick', width: 8 },
] as const;

export const DEFAULT_COLOR = '#ff5449';
export const DEFAULT_WIDTH = 5;
/** Line widths are pixels at this picture width; they scale with the picture so full screen stays as bold. */
export const REFERENCE_WIDTH = 1000;
/** Most custom colors kept under Recent. */
export const RECENT_LIMIT = 6;

export const isWeight = (v: unknown): v is 3 | 5 | 8 => v === 3 || v === 5 || v === 8;

/** Stroke width in pixels for a picture `pictureWidth` wide. */
export function strokePx(width: number | undefined, pictureWidth: number) {
  return ((isWeight(width) ? width : DEFAULT_WIDTH) * Math.max(1, pictureWidth)) / REFERENCE_WIDTH;
}

/** Text on a badge of this color: dark on yellow, orange and white, white on the rest. */
export function badgeInk(color: string) {
  const c = color.toLowerCase();
  if (c === '#facc15' || c === '#ff9f1a' || c === '#ffffff') return '#1a1500';
  const n = /^#[0-9a-f]{6}$/.test(c) ? parseInt(c.slice(1), 16) : 0;
  const lum = (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
  return lum > 0.72 ? '#1a1500' : '#ffffff';
}

/** Put a new custom color first in Recent, without repeats and presets, at most RECENT_LIMIT. */
export function pushRecent(recent: readonly string[], color: string) {
  const c = color.toLowerCase();
  if (ANNOTATION_COLORS.some((p) => p.hex === c)) return [...recent];
  return [c, ...recent.filter((r) => r !== c)].slice(0, RECENT_LIMIT);
}

const f1 = (n: number) => Math.round(n * 10) / 10;

/** Snap the end of a line to 0°, 45° or 90° from its start (Shift while drawing), in picture pixels. */
export function snapEnd(x1: number, y1: number, x2: number, y2: number, width: number, height: number) {
  const dx = (x2 - x1) * width;
  const dy = (y2 - y1) * height;
  const length = Math.hypot(dx, dy);
  if (!length) return [x2, y2];
  const angle = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
  const clamp = (v: number) => Math.max(0, Math.min(1, v));
  return [clamp(x1 + (Math.cos(angle) * length) / width), clamp(y1 + (Math.sin(angle) * length) / height)];
}

/** A straight line; for an arrow it stops where the head begins. */
export function linePath(points: readonly number[], width: number, height: number, headLength = 0) {
  const [x1, y1, x2, y2] = [points[0] * width, points[1] * height, points[2] * width, points[3] * height];
  const length = Math.hypot(x2 - x1, y2 - y1) || 1;
  const cut = Math.min(headLength * 0.7, length * 0.6);
  const ex = x2 - ((x2 - x1) / length) * cut;
  const ey = y2 - ((y2 - y1) / length) * cut;
  return `M${f1(x1)} ${f1(y1)}L${f1(ex)} ${f1(ey)}`;
}

/** A solid triangle head, `stroke` × 4 long, sharp at the tip. */
export function arrowTriangle(points: readonly number[], width: number, height: number, stroke: number) {
  const [x1, y1, x2, y2] = [points[0] * width, points[1] * height, points[2] * width, points[3] * height];
  const length = Math.hypot(x2 - x1, y2 - y1) || 1;
  const head = Math.min(stroke * 4, length * 0.6);
  const ux = (x2 - x1) / length;
  const uy = (y2 - y1) / length;
  const bx = x2 - ux * head;
  const by = y2 - uy * head;
  const half = head * 0.5;
  return `M${f1(x2)} ${f1(y2)}L${f1(bx - uy * half)} ${f1(by + ux * half)}L${f1(bx + uy * half)} ${f1(by - ux * half)}Z`;
}

export function arrowHeadLength(points: readonly number[], width: number, height: number, stroke: number) {
  const length = Math.hypot((points[2] - points[0]) * width, (points[3] - points[1]) * height) || 1;
  return Math.min(stroke * 4, length * 0.6);
}

/** A rectangle with 6px corners. */
export function rectPath(points: readonly number[], width: number, height: number) {
  const x1 = Math.min(points[0], points[2]) * width;
  const x2 = Math.max(points[0], points[2]) * width;
  const y1 = Math.min(points[1], points[3]) * height;
  const y2 = Math.max(points[1], points[3]) * height;
  const r = Math.min(6, (x2 - x1) / 2, (y2 - y1) / 2);
  return (
    `M${f1(x1 + r)} ${f1(y1)}H${f1(x2 - r)}A${f1(r)} ${f1(r)} 0 0 1 ${f1(x2)} ${f1(y1 + r)}V${f1(y2 - r)}` +
    `A${f1(r)} ${f1(r)} 0 0 1 ${f1(x2 - r)} ${f1(y2)}H${f1(x1 + r)}A${f1(r)} ${f1(r)} 0 0 1 ${f1(x1)} ${f1(y2 - r)}` +
    `V${f1(y1 + r)}A${f1(r)} ${f1(r)} 0 0 1 ${f1(x1 + r)} ${f1(y1)}Z`
  );
}

/** A clean closed ellipse, starting at the top so it draws clockwise. */
export function ellipsePath(points: readonly number[], width: number, height: number) {
  const cx = ((points[0] + points[2]) / 2) * width;
  const cy = ((points[1] + points[3]) / 2) * height;
  const rx = (Math.abs(points[2] - points[0]) / 2) * width;
  const ry = (Math.abs(points[3] - points[1]) / 2) * height;
  return (
    `M${f1(cx)} ${f1(cy - ry)}A${f1(rx)} ${f1(ry)} 0 1 1 ${f1(cx)} ${f1(cy + ry)}` +
    `A${f1(rx)} ${f1(ry)} 0 1 1 ${f1(cx)} ${f1(cy - ry)}Z`
  );
}

/** Average each point with its neighbours to take the jitter out of a hand stroke. */
export function smoothPoints(pts: readonly [number, number][], passes = 2): [number, number][] {
  let out = pts.map((p) => [p[0], p[1]] as [number, number]);
  for (let pass = 0; pass < passes; pass++) {
    if (out.length < 3) return out;
    out = out.map((p, i) => {
      if (i === 0 || i === out.length - 1) return p;
      const a = out[i - 1];
      const b = out[i + 1];
      return [(a[0] + 2 * p[0] + b[0]) / 4, (a[1] + 2 * p[1] + b[1]) / 4];
    });
  }
  return out;
}

/**
 * A pen stroke as a filled outline with a nib: sharp at both ends, thinner where the hand moved
 * fast (wider gaps between samples), fuller where it was slow. Works on old strokes as stored.
 * `fraction` draws only the first part of the stroke, for playback.
 */
export function penOutline(flat: readonly number[], width: number, height: number, stroke: number, fraction = 1) {
  const raw: [number, number][] = [];
  for (let i = 0; i + 1 < flat.length; i += 2) raw.push([flat[i] * width, flat[i + 1] * height]);
  const all = smoothPoints(raw);
  if (all.length < 2) {
    const [x, y] = all[0] ?? [0, 0];
    const r = stroke / 2;
    return `M${f1(x - r)} ${f1(y)}a${f1(r)} ${f1(r)} 0 1 0 ${f1(2 * r)} 0a${f1(r)} ${f1(r)} 0 1 0 ${f1(-2 * r)} 0Z`;
  }
  const count = Math.max(2, Math.ceil(all.length * Math.max(0, Math.min(1, fraction))));
  const pts = all.slice(0, count);
  const gaps = all.slice(1).map((p, i) => Math.hypot(p[0] - all[i][0], p[1] - all[i][1]));
  const typical = gaps.slice().sort((a, b) => a - b)[Math.floor(gaps.length / 2)] || 1;
  const total = gaps.reduce((a, b) => a + b, 0) || 1;
  const taper = Math.min(total / 3, stroke * 6);
  let run = 0;
  const widths = all.map((_, i) => {
    if (i) run += gaps[i - 1];
    const speed = (gaps[Math.min(i, gaps.length - 1)] + gaps[Math.max(0, i - 1)]) / 2 / typical;
    const pressure = Math.max(0.55, Math.min(1.15, 1.25 - 0.3 * speed));
    const ends = Math.min(1, (run + stroke * 0.25) / taper, (total - run + stroke * 0.25) / taper);
    return stroke * pressure * Math.max(0.12, Math.sqrt(Math.max(0, ends)));
  });
  const left: string[] = [];
  const right: string[] = [];
  pts.forEach((p, i) => {
    const a = pts[Math.max(0, i - 1)];
    const b = pts[Math.min(pts.length - 1, i + 1)];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const len = Math.hypot(dx, dy) || 1;
    const half = widths[i] / 2;
    left.push(`${f1(p[0] - (dy / len) * half)} ${f1(p[1] + (dx / len) * half)}`);
    right.push(`${f1(p[0] + (dy / len) * half)} ${f1(p[1] - (dx / len) * half)}`);
  });
  return `M${left[0]}L${left.slice(1).join(' ')}L${right.reverse().join(' ')}Z`;
}
