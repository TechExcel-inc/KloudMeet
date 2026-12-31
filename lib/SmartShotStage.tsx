'use client';

import { useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { DocShotMarks, type PenClock } from '@/lib/DocShotMarks';
import { cameraFor, containSize, type Box, type ShotPlan } from '@/lib/writingMarks';
import s from '@/styles/Replay.module.css';

type Size = { width: number; height: number };
type Vars = CSSProperties & Record<`--${string}`, string | number>;

/**
 * SmartShotStage — the screenshot of AI Play, illustrated
 *
 * The picture fits the stage; a camera eases in on the area the sentence is about (`focus`) and
 * back out when there is none, and the drawings for the sentences read so far are drawn on it by
 * the pen, with their numbers. The drawings move with the picture because they sit on it.
 */
export function SmartShotStage({
  src,
  alt,
  plan,
  line,
  focus,
  paused,
  overlay,
  clock,
  onDecoded,
  onFailed,
  opening,
  transition,
}: {
  src: string;
  alt: string;
  plan: ShotPlan | null;
  /** Sentence being read, as a position in its section's lines */
  line: number;
  focus: Box | null;
  paused: boolean;
  overlay?: React.ReactNode;
  clock?: PenClock;
  opening?: boolean;
  /** How this picture comes in (lib/playMotionSettings.ts SHOT_TRANSITIONS); none keeps the default push-in */
  transition?: string;
  onFailed?: (url: string) => void;
  onDecoded?: (url: string) => void;
}) {
  const stage = useRef<HTMLDivElement>(null);
  const image = useRef<HTMLImageElement>(null);
  const [frame, setFrame] = useState<Size | null>(null);
  const [picture, setPicture] = useState<Size | null>(null);

  useLayoutEffect(() => {
    const element = stage.current;
    if (!element) return;
    const measure = () => {
      const width = element.clientWidth;
      const height = element.clientHeight;
      if (width > 1 && height > 1) {
        setFrame((old) =>
          old && old.width === width && old.height === height ? old : { width, height },
        );
      }
    };
    measure();
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    observer?.observe(element);
    return () => observer?.disconnect();
  }, []);

  useLayoutEffect(() => {
    // A cached picture may be loaded before React listens for it.
    const element = image.current;
    if (element?.complete && element.naturalWidth > 0) {
      onDecoded?.(src);
      setPicture({ width: element.naturalWidth, height: element.naturalHeight });
    }
  }, [src, onDecoded]);

  const fit = frame && picture ? containSize(picture, frame) : null;
  const camera = fit ? cameraFor(focus, fit.width, fit.height) : { scale: 1, x: 0, y: 0 };
  const style: Vars | undefined = fit
    ? {
        width: fit.width,
        height: fit.height,
        transform: `translate(${camera.x}px, ${camera.y}px) scale(${camera.scale})`,
        '--zoom': camera.scale,
      }
    : undefined;

  return (
    <div ref={stage} className={s.smartShot} data-transition={opening ? undefined : transition}
      style={opening ? {animation:'none'} : focus ? {
        '--iris-x': ((focus[0] + focus[2]) / 2 * 100).toFixed(1) + '%', '--iris-y': ((focus[1] + focus[3]) / 2 * 100).toFixed(1) + '%',
      } as Vars : undefined}
      data-drift={!opening && camera.scale <= 1 ? '' : undefined}>
      <div
        className={s.smartShotFrame}
        style={style}
        data-zoomed={camera.scale > 1 ? '' : undefined}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          ref={image}
          src={src}
          alt={alt}
          loading="eager"
          decoding="sync"
          onError={() => onFailed?.(src)}
          onLoad={(event) => {
            onDecoded?.(src);
            setPicture({
              width: event.currentTarget.naturalWidth,
              height: event.currentTarget.naturalHeight,
            });
          }}
        />
        {plan && fit && (
          <DocShotMarks
            plan={plan}
            line={line}
            paused={paused}
            clock={clock}
            preview={!clock}
            numbered
          />
        )}
        {fit && overlay}
      </div>
    </div>
  );
}
