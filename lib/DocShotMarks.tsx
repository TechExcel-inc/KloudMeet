'use client';

import { useId, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { REFERENCE_CONTENT_WIDTH } from '@/lib/annotationModel';
import {
  inkPath,
  markBox,
  markPath,
  type PlannedMark,
  type ShotPlan,
} from '@/lib/writingMarks';
import s from '@/styles/Replay.module.css';
import { arrowHeadLength, arrowTriangle, ellipsePath, linePath, rectPath } from '@/lib/annotationStyle';

import { animationTime } from './replayAnnotations';
export type PenClock = {
  audio: React.RefObject<HTMLAudioElement | null>;
  start: number;
  end: number;
};

type Vars = CSSProperties & Record<`--${string}`, string | number>;

/** Each AI drawing takes the next of these, so neighbours never share a color. */
const ROTATION = ['#ff5449', '#ff9f1a', '#3b82f6', '#22c55e'];

/** The color a drawing plays in: crosses are always red and ticks green; the rest take turns. */
export function markColor(plan: ShotPlan, mark: PlannedMark): string {
  if (mark.shape === 'cross') return '#ef4444';
  if (mark.shape === 'tick') return '#22c55e';
  return ROTATION[Math.max(0, plan.marks.indexOf(mark)) % ROTATION.length];
}

/** Lighter end of the stroke's gradient. */
const lighter = (hex: string) => `color-mix(in srgb, ${hex} 62%, #fff)`;

/** The drawing as it plays: straight lines, 6px corners, a closed oval; the rest drawn by hand. */
function playPath(mark: PlannedMark, width: number, height: number, stroke: number) {
  switch (mark.shape) {
    case 'rect':
      return rectPath(mark.points, width, height);
    case 'ellipse':
      return ellipsePath(mark.points, width, height);
    case 'arrow':
      return linePath(mark.points, width, height, arrowHeadLength(mark.points, width, height, stroke));
    case 'line':
    case 'brush':
    case 'underline':
      return linePath(mark.points, width, height);
    default:
      return markPath(mark, width, height);
  }
}

/**
 * DocShotMarks — the drawings on the screenshot being shown during AI Play
 *
 * Lies exactly over the picture. First the presenter's own strokes are drawn again, in their
 * order; then each AI drawing is drawn by a glowing pen when its sentence is read, with its label,
 * and the area of the newest one stays lit while the rest of the picture dims. Drawings stay until
 * the screenshot changes. Paused playback pauses the pen too.
 */
export function DocShotMarks({
  plan,
  line,
  paused,
  numbered = false,
  preview = false,
  clock,
}: {
  plan: ShotPlan;
  /** Sentence being read, as a position in its section's lines */
  line: number;
  paused: boolean;
  /** Put a number by each drawing, matching the badges beside the sentence */
  numbered?: boolean;
  preview?: boolean;
  clock?: PenClock;
}) {
  const layer = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  const mask = useId().replace(/:/g, '');

  useLayoutEffect(() => {
    const element = layer.current;
    if (!element) return;
    const measure = () => {
      // Layout size, not the size on screen: the layer may sit inside a zoomed camera.
      const width = element.clientWidth;
      const height = element.clientHeight;
      if (width > 1 && height > 1)
        setSize((old) =>
          old && Math.abs(old.width - width) < 0.5 && Math.abs(old.height - height) < 0.5
            ? old
            : { width, height },
        );
    };
    measure();
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    observer?.observe(element);
    return () => observer?.disconnect();
  }, []);

  const shown = plan.marks.filter((mark) => mark.line <= line);
  const sequence = Math.max(
    plan.inkSeconds,
    ...shown.filter((m) => m.line === line).map((m) => m.delay + m.draw + 0.35),
  );
  const signature = shown.map((m) => m.id).join(',');
  useLayoutEffect(() => {
    const element = layer.current;
    if (!size || !element || (!clock && !preview)) return;
    const media = clock?.audio.current;
    let frame = 0;
    // Scrub the SVG paths directly. Delayed CSS animations can remain pending
    // when a document is paused before the browser's first animation frame.
    const parts = Array.from(
      element.querySelectorAll<HTMLElement>('[data-cue], [data-ink]'),
      (part) => ({
        part,
        old: Number(part.dataset.cue) < line,
        delay: parseFloat(part.style.getPropertyValue('--delay')),
        duration:
          parseFloat(part.style.getPropertyValue('--draw')) ||
          (part.hasAttribute('data-ink') ? 0.55 : 0.35),
      }),
    );
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const fraction = (v: number) => Math.min(1, Math.max(0, v));
    const paint = () => {
      const time =
        preview || !clock || reduced
          ? 60
          : animationTime(media?.currentTime ?? 0, clock.start, clock.end, sequence) / 1000;
      for (const { part, old, delay, duration } of parts) {
        const elapsed = (old ? 60 : time) - delay;
        const t = fraction(elapsed / duration);
        const progress = t * t * (3 - 2 * t);
        part.style.setProperty('--progress', String(progress));
        part.style.setProperty('--head', String(fraction((elapsed - duration) / 0.22)));
        part.style.setProperty('--tip', String(Math.min(1, t * 12, (1 - t) * 8)));
      }
    };
    function tick() {
      paint();
      if (!paused && !preview) frame = requestAnimationFrame(tick);
    }
    tick();
    media?.addEventListener('seeked', paint);
    media?.addEventListener('timeupdate', paint);
    return () => {
      cancelAnimationFrame(frame);
      media?.removeEventListener('seeked', paint);
      media?.removeEventListener('timeupdate', paint);
    };
  }, [clock, line, preview, paused, sequence, signature, size]);
  // The spotlight follows the sentence being read: its newest box or oval, else its newest drawing.
  const current = shown.filter((mark) => mark.line === line);
  const focus =
    [...current].reverse().find((mark) => mark.shape === 'rect' || mark.shape === 'ellipse') ??
    current[current.length - 1];
  // At most one drawing glows at a time: the newest of the sentence being read.
  const lit = [...shown].reverse().find((mark) => mark.line === line)?.id;
  const stroke = size ? Math.max(2.5, (4.5 * size.width) / 1000) : 4.5;

  return (
    <div
      ref={layer}
      className={s.docMarks}
      data-paused={paused ? '' : undefined}
      data-synced={clock || preview ? '' : undefined}
      aria-hidden="true"
    >
      {size && (
        <>
          {focus && <SpotBlur mark={focus} width={size.width} height={size.height} />}
          <svg
            className={s.docMarksSvg}
            viewBox={`0 0 ${size.width} ${size.height}`}
            width={size.width}
            height={size.height}
          >
            <defs>
              {shown.map((mark) => {
                const [x1, y1, x2, y2] = mark.points;
                const color = markColor(plan, mark);
                return (
                  <linearGradient
                    key={mark.id}
                    id={`${mask}g${plan.marks.indexOf(mark)}`}
                    gradientUnits="userSpaceOnUse"
                    x1={x1 * size.width}
                    y1={y1 * size.height}
                    x2={x2 * size.width}
                    y2={y2 * size.height}
                  >
                    <stop offset="0" stopColor={color} />
                    <stop offset="1" stopColor={lighter(color)} />
                  </linearGradient>
                );
              })}
            </defs>
            {focus && (
              <Spotlight
                key={focus.id}
                mark={focus}
                id={mask}
                width={size.width}
                height={size.height}
              />
            )}
            {plan.ink.map((stroke, index) => (
              <path
                key={`ink${index}`}
                data-ink=""
                className={s.docInk}
                d={inkPath(stroke, size.width, size.height)}
                pathLength={1}
                style={
                  {
                    stroke: stroke.c,
                    strokeWidth: Math.max(1.5, (stroke.w * size.width) / REFERENCE_CONTENT_WIDTH),
                    '--delay': `${index * 0.35}s`,
                  } as Vars
                }
              />
            ))}
            {shown.map((mark) => {
              const color = markColor(plan, mark);
              const d = playPath(mark, size.width, size.height, stroke);
              const paint = `url(#${mask}g${plan.marks.indexOf(mark)})`;
              return (
                <g
                  key={mark.id}
                  data-cue={mark.line}
                  className={s.docMark}
                  data-shape={mark.shape}
                  data-old={mark.line < line ? '' : undefined}
                  data-lit={mark.id === lit ? '' : undefined}
                  style={
                    {
                      '--delay': `${mark.delay}s`,
                      '--draw': `${mark.draw}s`,
                      '--pen': color,
                      stroke: paint,
                    } as Vars
                  }
                >
                  <path className={s.docMarkGlow} d={d} pathLength={1} style={{ stroke: color }} />
                  <path className={s.docMarkTail} d={d} pathLength={1} style={{ stroke: color }} />
                  <path className={s.docMarkStroke} d={d} pathLength={1} />
                  <path className={s.docMarkShine} d={d} pathLength={1} />
                  {mark.shape === 'arrow' && (
                    <path
                      className={s.docMarkHead}
                      d={arrowTriangle(mark.points, size.width, size.height, stroke)}
                      style={{ fill: color, stroke: color, transformOrigin: `${mark.points[2] * size.width}px ${mark.points[3] * size.height}px` }}
                    />
                  )}
                </g>
              );
            })}
          </svg>
          {shown.map((mark) => (
            <Pen key={mark.id} mark={mark} color={markColor(plan, mark)} d={playPath(mark, size.width, size.height, stroke)} />
          ))}
          {shown
            .filter((mark) => mark.label)
            .map((mark) => (
              <Label
                key={mark.id}
                mark={mark}
                color={markColor(plan, mark)}
                number={numbered ? markNumber(plan, mark) : undefined}
                width={size.width}
                height={size.height}
              />
            ))}
          {numbered &&
            shown.filter((mark) => !mark.label).map((mark) => (
              <Badge
                key={mark.id}
                mark={mark}
                color={markColor(plan, mark)}
                number={markNumber(plan, mark)}
                width={size.width}
                height={size.height}
              />
            ))}
        </>
      )}
    </div>
  );
}

/** The rest of the picture dims around the newest drawing. */
function Spotlight({
  mark,
  id,
  width,
  height,
}: {
  mark: PlannedMark;
  id: string;
  width: number;
  height: number;
}) {
  const [x1, y1, x2, y2] = markBox(mark);
  const pad = 14;
  const box = {
    x: Math.max(0, x1 * width - pad),
    y: Math.max(0, y1 * height - pad),
    width: Math.min(width, x2 * width + pad) - Math.max(0, x1 * width - pad),
    height: Math.min(height, y2 * height + pad) - Math.max(0, y1 * height - pad),
  };
  // A spotlight on most of the picture would only darken the edges.
  if (box.width * box.height > width * height * 0.6) return null;
  return (
    <g
      data-cue={mark.line}
      className={s.docMarkShade}
      style={{ '--delay': `${mark.delay + mark.draw * 0.6}s` } as Vars}
    >
      <defs>
        <filter id={id + 'f'} x="-20%" y="-20%" width="140%" height="140%">
          <feGaussianBlur stdDeviation={10} />
        </filter>
        <mask id={id}>
          <rect width={width} height={height} fill="#fff" />
          <rect {...box} rx={14} fill="#000" filter={`url(#${id + 'f'})`} />
        </mask>
      </defs>
      <rect width={width} height={height} mask={`url(#${id})`} />
    </g>
  );
}

/** Box around the newest drawing that stays sharp while the rest of the picture softens. */
function spotBox(mark: PlannedMark, width: number, height: number) {
  const [x1, y1, x2, y2] = markBox(mark);
  const pad = 14;
  const left = Math.max(0, x1 * width - pad);
  const top = Math.max(0, y1 * height - pad);
  return {
    left,
    top,
    width: Math.min(width, x2 * width + pad) - left,
    height: Math.min(height, y2 * height + pad) - top,
  };
}

/** The rest of the picture goes slightly out of focus around the newest drawing. */
function SpotBlur({ mark, width, height }: { mark: PlannedMark; width: number; height: number }) {
  const box = spotBox(mark, width, height);
  if (box.width * box.height > width * height * 0.6) return null;
  return (
    <span
      data-cue={mark.line}
      className={s.docMarkBlur}
      style={
        {
          '--delay': `${mark.delay + mark.draw * 0.6}s`,
          maskPosition: `0 0, ${box.left}px ${box.top}px`,
          maskSize: `100% 100%, ${box.width}px ${box.height}px`,
          WebkitMaskPosition: `0 0, ${box.left}px ${box.top}px`,
          WebkitMaskSize: `100% 100%, ${box.width}px ${box.height}px`,
        } as Vars
      }
    />
  );
}

/** A glowing pen tip that travels the drawing's path while it is drawn. */
function Pen({ mark, color, d }: { mark: PlannedMark; color: string; d: string }) {
  return (
    <span
      data-cue={mark.line}
      className={s.docMarkPen}
      style={
        {
          offsetPath: `path("${d}")`,
          '--delay': `${mark.delay}s`,
          '--draw': `${mark.draw}s`,
          '--pen': color,
        } as Vars
      }
    />
  );
}

/** The drawing's card: number and words on frosted glass beside it, joined by a thin line. */
function Label({
  mark,
  color,
  number,
  width,
  height,
}: {
  mark: PlannedMark;
  color: string;
  number?: number;
  width: number;
  height: number;
}) {
  const [x1, y1, x2, y2] = markBox(mark);
  const tip =
    mark.shape === 'arrow' || mark.shape === 'line'
      ? { x: mark.points[0], y: mark.points[1] }
      : null;
  // Below the drawing when there is room, otherwise above it.
  const below = (tip ? tip.y : y2) < 0.78;
  const x = (tip ? tip.x : (x1 + x2) / 2) * width;
  const y = (tip ? tip.y : below ? y2 : y1) * height;
  const style: Vars = {
    left: Math.min(Math.max(x, 110), width - 110),
    top: y,
    '--delay': `${mark.delay + mark.draw}s`,
    '--draw': '0.25s',
    '--pen': color,
    '--stem': `${x - Math.min(Math.max(x, 110), width - 110)}px`,
  };
  return (
    <span data-cue={mark.line} className={s.docMarkLabel} data-below={below ? '' : undefined} style={style}>
      {number !== undefined && <b className={s.docMarkLabelNo}>{number}</b>}
      <span className={s.docMarkLabelText}>
        <span>{mark.label}</span>
        {mark.note && <small>{mark.note}</small>}
      </span>
    </span>
  );
}

/** A drawing's number: its place among the drawings of the picture, from 1. */
export function markNumber(plan: ShotPlan, mark: PlannedMark): number {
  return plan.marks.indexOf(mark) + 1;
}

/** The drawing's number by its top left corner (an arrow's or line's start). */
function Badge({
  mark,
  color,
  number,
  width,
  height,
}: {
  mark: PlannedMark;
  color: string;
  number: number;
  width: number;
  height: number;
}) {
  const [x1, y1] = markBox(mark);
  const start = mark.shape === 'arrow' || mark.shape === 'line';
  const style: Vars = {
    left: Math.min(Math.max((start ? mark.points[0] : x1) * width, 12), width - 12),
    top: Math.min(Math.max((start ? mark.points[1] : y1) * height, 12), height - 12),
    '--delay': `${mark.delay + 0.1}s`,
    '--pen': color,
  };
  return (
    <span data-cue={mark.line} className={s.docMarkBadge} style={style}>
      {number}
    </span>
  );
}
