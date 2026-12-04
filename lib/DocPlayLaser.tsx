'use client';

import { useEffect, useRef, type RefObject } from 'react';
import s from '@/styles/Replay.module.css';

/** How long the laser's trail lingers, in milliseconds */
const TRAIL_MS = 520;
const TRAIL_SEGMENTS = 28;
/** Most lines one sentence covers that get their own sweep bar */
const SWEEP_LINES = 12;

type Fragment = { x: number; y: number; w: number; h: number };

/**
 * DocPlayLaser — the presenter's laser pointer over a document being read aloud
 *
 * A glowing red dot moves along the sentence being read (`[data-reading]` in `page`) as the voice
 * goes, with a fading, narrowing trail like LiveDoc's laser, and a sweep under the words already
 * read. It follows the audio itself, frame by frame, so it moves smoothly between the audio's
 * time updates, and glides to the next sentence instead of jumping. `span` is where the sentence
 * starts and ends, as fractions of the section's narration.
 */
export function DocPlayLaser({
  page,
  audio,
  clipSeconds,
  span,
  active,
}: {
  page: RefObject<HTMLElement | null>;
  audio: RefObject<HTMLAudioElement | null>;
  clipSeconds: number | null;
  span: { start: number; end: number } | null;
  active: boolean;
}) {
  const layer = useRef<HTMLDivElement>(null);
  const latest = useRef({ clipSeconds, span, active });
  latest.current = { clipSeconds, span, active };

  useEffect(() => {
    const host = layer.current;
    if (!host) return;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const dot = host.querySelector<HTMLElement>('[data-laser-dot]')!;
    const svg = host.querySelector<SVGSVGElement>('svg')!;
    const segments = Array.from({ length: TRAIL_SEGMENTS }, () => {
      const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
      svg.appendChild(line);
      return line;
    });
    const bars = Array.from({ length: SWEEP_LINES }, () => {
      const bar = document.createElement('div');
      bar.className = s.docPlaySweep;
      host.appendChild(bar);
      return bar;
    });
    let frame = 0;
    let last = performance.now();
    let pos: { x: number; y: number } | null = null;
    let trail: { x: number; y: number; t: number }[] = [];

    function hide() {
      host!.dataset.on = 'false';
      pos = null;
      trail = [];
      for (const segment of segments) segment.setAttribute('stroke-opacity', '0');
      for (const bar of bars) bar.style.width = '0';
    }

    function tick(now: number) {
      frame = requestAnimationFrame(tick);
      const dt = Math.min(64, now - last);
      last = now;
      const { clipSeconds: seconds, span: sentence, active: on } = latest.current;
      const root = page.current;
      const media = audio.current;
      const mark = root?.querySelector<HTMLElement>('[data-reading]');
      if (!on || !root || !media || !mark || !seconds || !sentence) return hide();

      const base = root.getBoundingClientRect();
      const lines: Fragment[] = Array.from(mark.getClientRects())
        .filter((rect) => rect.width > 1 && rect.height > 1)
        .map((rect) => ({
          x: rect.left - base.left,
          y: rect.top - base.top,
          w: rect.width,
          h: rect.height,
        }));
      if (!lines.length) return hide();
      const length = Math.max(1e-6, sentence.end - sentence.start);
      const read = Math.min(
        1,
        Math.max(0, (media.currentTime / seconds - sentence.start) / length),
      );
      const total = lines.reduce((sum, line) => sum + line.w, 0);
      let left = read * total;
      let target = { x: lines[0].x, y: lines[0].y + lines[0].h * 0.56 };
      lines.forEach((line, index) => {
        const covered = Math.min(line.w, Math.max(0, left));
        if (left > 0 || index === 0) target = { x: line.x + covered, y: line.y + line.h * 0.56 };
        left -= line.w;
        const bar = bars[index];
        if (!bar) return;
        bar.style.transform = `translate(${line.x}px, ${line.y}px)`;
        bar.style.height = `${line.h}px`;
        bar.style.width = `${covered}px`;
      });
      for (let index = lines.length; index < bars.length; index++) bars[index].style.width = '0';

      if (!pos || reduced) pos = target;
      else {
        // Ease toward the voice: quick along a line, a visible glide to the next line or sentence.
        const far = Math.hypot(target.x - pos.x, target.y - pos.y) > 120;
        const ease = 1 - Math.exp(-dt / (far ? 110 : 55));
        pos = { x: pos.x + (target.x - pos.x) * ease, y: pos.y + (target.y - pos.y) * ease };
      }
      host!.dataset.on = 'true';
      dot.style.transform = `translate(${pos.x}px, ${pos.y}px)`;

      if (reduced) return;
      trail.push({ x: pos.x, y: pos.y, t: now });
      trail = trail.filter((point) => now - point.t < TRAIL_MS);
      segments.forEach((segment, index) => {
        const a = trail[trail.length - 1 - index];
        const b = trail[trail.length - 2 - index];
        if (!a || !b) {
          segment.setAttribute('stroke-opacity', '0');
          return;
        }
        const life = 1 - (now - b.t) / TRAIL_MS;
        segment.setAttribute('x1', String(a.x));
        segment.setAttribute('y1', String(a.y));
        segment.setAttribute('x2', String(b.x));
        segment.setAttribute('y2', String(b.y));
        segment.setAttribute('stroke-width', String(1.5 + 5 * life));
        segment.setAttribute('stroke-opacity', String(0.75 * life));
      });
    }

    hide();
    frame = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(frame);
      segments.forEach((segment) => segment.remove());
      bars.forEach((bar) => bar.remove());
    };
  }, [page, audio]);

  return (
    <div ref={layer} className={s.docPlayLaserLayer} aria-hidden="true" data-on="false">
      <svg className={s.docPlayLaserTrail} />
      <div data-laser-dot="" className={s.docPlayLaserDot}>
        <span />
      </div>
    </div>
  );
}
