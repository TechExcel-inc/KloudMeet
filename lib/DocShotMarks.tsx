'use client';

import { useId, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { REFERENCE_CONTENT_WIDTH } from '@/lib/annotationModel';
import {
  arrowHead,
  inkPath,
  markBox,
  markPath,
  type PlannedMark,
  type ShotPlan,
} from '@/lib/writingMarks';
import s from '@/styles/Replay.module.css';

import { animationTime } from './replayAnnotations';
export type PenClock = {
  audio: React.RefObject<HTMLAudioElement | null>;
  start: number;
  end: number;
};

type Vars = CSSProperties & Record<`--${string}`, string | number>;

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
  const focus =
    [...shown].reverse().find((mark) => mark.shape === 'rect' || mark.shape === 'ellipse') ??
    shown[shown.length - 1];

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
          <svg
            className={s.docMarksSvg}
            viewBox={`0 0 ${size.width} ${size.height}`}
            width={size.width}
            height={size.height}
          >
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
            {shown.map((mark) => (
              <g
                key={mark.id}
                data-cue={mark.line}
                className={s.docMark}
                data-shape={mark.shape}
                data-old={mark.line < line ? '' : undefined}
                style={
                  {
                    '--delay': `${mark.delay}s`,
                    '--draw': `${mark.draw}s`,
                    stroke: mark.color,
                  } as Vars
                }
              >
                <path
                  className={s.docMarkGlow}
                  d={markPath(mark, size.width, size.height)}
                  pathLength={1}
                />
                <path
                  className={s.docMarkStroke}
                  d={markPath(mark, size.width, size.height)}
                  pathLength={1}
                />
                {mark.shape === 'arrow' && (
                  <path
                    className={s.docMarkHead}
                    d={arrowHead(mark, size.width, size.height)}
                    pathLength={1}
                  />
                )}
              </g>
            ))}
          </svg>
          {shown.map((mark) => (
            <Pen key={mark.id} mark={mark} width={size.width} height={size.height} />
          ))}
          {shown
            .filter((mark) => mark.label)
            .map((mark) => (
              <Label key={mark.id} mark={mark} width={size.width} height={size.height} />
            ))}
          {numbered &&
            shown.map((mark) => (
              <Badge
                key={mark.id}
                mark={mark}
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
        <mask id={id}>
          <rect width={width} height={height} fill="#fff" />
          <rect {...box} rx={12} fill="#000" />
        </mask>
      </defs>
      <rect width={width} height={height} mask={`url(#${id})`} />
    </g>
  );
}

/** A glowing pen tip that travels the drawing's path while it is drawn. */
function Pen({ mark, width, height }: { mark: PlannedMark; width: number; height: number }) {
  return (
    <span
      data-cue={mark.line}
      className={s.docMarkPen}
      style={
        {
          offsetPath: `path("${markPath(mark, width, height)}")`,
          '--delay': `${mark.delay}s`,
          '--draw': `${mark.draw}s`,
          '--pen': mark.color,
        } as Vars
      }
    />
  );
}

/** The drawing's label, beside it where there is room. */
function Label({ mark, width, height }: { mark: PlannedMark; width: number; height: number }) {
  const [x1, y1, x2, y2] = markBox(mark);
  const tip =
    mark.shape === 'arrow' || mark.shape === 'line'
      ? { x: mark.points[0], y: mark.points[1] }
      : null;
  const above = (tip ? tip.y : y1) > 0.12;
  const x = (tip ? tip.x : (x1 + x2) / 2) * width;
  const y = (tip ? tip.y : above ? y1 : y2) * height;
  const style: Vars = {
    left: Math.min(Math.max(x, 70), width - 70),
    top: y,
    '--delay': `${mark.delay + mark.draw * 0.7}s`,
    '--pen': mark.color,
  };
  return (
    <span
      data-cue={mark.line}
      className={s.docMarkLabel}
      data-below={above ? undefined : ''}
      style={style}
    >
      {mark.label}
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
  number,
  width,
  height,
}: {
  mark: PlannedMark;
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
    '--pen': mark.color,
  };
  return (
    <span data-cue={mark.line} className={s.docMarkBadge} style={style}>
      {number}
    </span>
  );
}
