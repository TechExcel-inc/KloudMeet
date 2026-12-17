'use client';

import React, { useEffect, useRef } from 'react';

/**
 * Logged-out landing backdrop: a live "participant network".
 * Dots (participants) drift and link up when close, pulses travel along the links like voice and video,
 * dots breathe as if speaking, a call ripple spreads from behind the join card every few seconds, and the
 * pointer joins the network with its own links. Density and brightness drop around the centre so the
 * title and join card stay clear.
 *
 * Decoration only: aria-hidden, no pointer events. Follows html[data-theme] (light uses Kloud purple on
 * white, dark uses lavender on the night canvas). One still frame with prefers-reduced-motion; pauses
 * while the tab is hidden.
 */

type Node = { x: number; y: number; vx: number; vy: number; r: number; ph: number };
type Pulse = { a: Node; b: Node; t0: number; dur: number };

const PALETTE = {
  dark: {
    line: '139,137,242',
    dot: '200,199,255',
    pulse: '160,220,255',
    glow: '111,200,255',
    ring: '139,137,242',
    lineA: 0.22,
    dotA: 1,
  },
  light: {
    line: '85,82,217',
    dot: '85,82,217',
    pulse: '62,168,255',
    glow: '62,168,255',
    ring: '85,82,217',
    lineA: 0.16,
    dotA: 0.7,
  },
};

/**
 * Where the network shows. `full`: the whole page, thinned around the centre (landing, sign-in).
 * `top` / `bottom`: a fainter band without the call ripple, for pages people work on
 * (signed-in home, pre-join). Bands run from `full` (strongest) to `none` (gone), as page-height fractions.
 */
const AREAS = {
  full: null,
  top: { alpha: 0.75, full: 0.22, none: 0.55 },
  bottom: { alpha: 0.6, full: 1, none: 0.8 },
};

export default function ParticipantNetwork({
  className,
  area = 'full',
}: {
  className?: string;
  area?: keyof typeof AREAS;
}) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const g = c.getContext('2d');
    if (!g) return;
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

    const band = AREAS[area];

    let nodes: Node[] = [];
    let pulses: Pulse[] = [];
    let rings: number[] = [];
    let nextRing = 0;
    let nextPulse = 0;
    let mouse: { x: number; y: number } | null = null;
    let raf = 0;
    let W = 0;
    let H = 0;
    let dark = document.documentElement.getAttribute('data-theme') === 'dark';

    const seed = () => {
      const rnd = (a: number, b: number) => a + Math.random() * (b - a);
      // About one participant per 11k px² (40–90), thinned out around the centre.
      const count = Math.round(Math.min(90, Math.max(40, (W * H) / 11000)));
      nodes = [];
      let guard = 0;
      while (nodes.length < count && guard++ < count * 20) {
        const x = rnd(0, W);
        const y = rnd(0, H);
        const dc = Math.hypot((x - W / 2) / W, (y - H * 0.5) / H);
        if (dc < 0.2 && Math.random() < 0.75) continue;
        nodes.push({
          x,
          y,
          vx: rnd(-0.12, 0.12),
          vy: rnd(-0.1, 0.1),
          r: rnd(1, 2.2),
          ph: rnd(0, 6.28),
        });
      }
      pulses = [];
      rings = [];
    };

    const resize = () => {
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      W = c.clientWidth;
      H = c.clientHeight;
      c.width = Math.round(W * dpr);
      c.height = Math.round(H * dpr);
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      seed();
    };

    const draw = (now: number) => {
      if (!W || !H) return; // hidden by CSS (e.g. on phones)
      const p = dark ? PALETTE.dark : PALETTE.light;
      g.clearRect(0, 0, W, H);
      const t = now / 1000;
      const cx = W / 2;
      const cy = H * 0.5;
      const LINK = Math.min(150, Math.max(120, W / 8));
      const fade = (x: number, y: number) =>
        band
          ? band.alpha * Math.max(0, Math.min(1, (band.none - y / H) / (band.none - band.full)))
          : Math.min(1, 0.25 + Math.hypot((x - cx) / (W * 0.32), (y - cy) / (H * 0.36)) * 0.75);

      // Call ripple from behind the join card.
      if (!band && now > nextRing) {
        rings.push(now);
        nextRing = now + 4200;
      }
      rings = rings.filter((r0) => now - r0 < 5200);
      for (const r0 of rings) {
        const k = (now - r0) / 5200;
        const rad = 140 + k * Math.max(W, H) * 0.45;
        g.beginPath();
        g.ellipse(cx, cy + 40, rad, rad * 0.62, 0, 0, Math.PI * 2);
        g.strokeStyle = `rgba(${p.ring},${0.16 * (1 - k) * (1 - k)})`;
        g.lineWidth = 1;
        g.stroke();
      }

      // Drift, wrap at the edges, lean gently towards the pointer.
      for (const n of nodes) {
        n.x += n.vx;
        n.y += n.vy;
        if (n.x < -20) n.x = W + 20;
        if (n.x > W + 20) n.x = -20;
        if (n.y < -20) n.y = H + 20;
        if (n.y > H + 20) n.y = -20;
        if (mouse) {
          const dx = mouse.x - n.x;
          const dy = mouse.y - n.y;
          const d = Math.hypot(dx, dy);
          if (d < 200 && d > 60) {
            n.x += (dx / d) * 0.12;
            n.y += (dy / d) * 0.12;
          }
        }
      }

      // Links between nearby participants.
      const links: [Node, Node][] = [];
      g.lineWidth = 1;
      for (let i = 0; i < nodes.length; i++) {
        for (let j = i + 1; j < nodes.length; j++) {
          const a = nodes[i];
          const b = nodes[j];
          const d = Math.hypot(a.x - b.x, a.y - b.y);
          if (d >= LINK) continue;
          links.push([a, b]);
          const al = (1 - d / LINK) * p.lineA * Math.min(fade(a.x, a.y), fade(b.x, b.y));
          g.beginPath();
          g.moveTo(a.x, a.y);
          g.lineTo(b.x, b.y);
          g.strokeStyle = `rgba(${p.line},${al})`;
          g.stroke();
        }
      }

      // The pointer joins the call.
      if (mouse) {
        for (const n of nodes) {
          const d = Math.hypot(mouse.x - n.x, mouse.y - n.y);
          if (d >= 200) continue;
          g.beginPath();
          g.moveTo(mouse.x, mouse.y);
          g.lineTo(n.x, n.y);
          g.strokeStyle = `rgba(${p.glow},${(1 - d / 200) * 0.35 * (band ? fade(n.x, n.y) : 1)})`;
          g.stroke();
        }
      }

      // Pulses travelling along links.
      if (now > nextPulse && links.length) {
        const l = links[Math.floor(Math.random() * links.length)];
        pulses.push({ a: l[0], b: l[1], t0: now, dur: 900 + Math.random() * 900 });
        nextPulse = now + 160;
      }
      pulses = pulses.filter((q) => now - q.t0 < q.dur);
      for (const q of pulses) {
        const k = (now - q.t0) / q.dur;
        const x = q.a.x + (q.b.x - q.a.x) * k;
        const y = q.a.y + (q.b.y - q.a.y) * k;
        const al = Math.sin(k * Math.PI) * fade(x, y);
        const gr = g.createRadialGradient(x, y, 0, x, y, 6);
        gr.addColorStop(0, `rgba(${p.pulse},${0.9 * al})`);
        gr.addColorStop(1, `rgba(${p.glow},0)`);
        g.fillStyle = gr;
        g.beginPath();
        g.arc(x, y, 6, 0, Math.PI * 2);
        g.fill();
      }

      // Participants breathe, as if speaking.
      for (const n of nodes) {
        const s = 0.55 + 0.45 * Math.sin(t * 1.6 + n.ph);
        const f = fade(n.x, n.y);
        g.beginPath();
        g.arc(n.x, n.y, n.r, 0, Math.PI * 2);
        g.fillStyle = `rgba(${p.dot},${(0.35 + 0.45 * s) * f * p.dotA})`;
        g.fill();
        if (s > 0.93) {
          g.beginPath();
          g.arc(n.x, n.y, n.r + (4 * (s - 0.93)) / 0.07, 0, Math.PI * 2);
          g.strokeStyle = `rgba(${p.glow},${0.35 * f})`;
          g.stroke();
        }
      }
    };

    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      draw(now);
    };
    const start = () => {
      if (!raf && !reduce) raf = requestAnimationFrame(loop);
    };
    const stop = () => {
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
    };
    const still = () => {
      if (reduce) draw(performance.now());
    };

    const onMove = (e: PointerEvent) => {
      if (e.pointerType === 'touch') return;
      const r = c.getBoundingClientRect();
      const x = e.clientX - r.left;
      const y = e.clientY - r.top;
      mouse = x >= 0 && y >= 0 && x <= r.width && y <= r.height ? { x, y } : null;
    };
    const onLeave = () => {
      mouse = null;
    };
    const onVis = () => (document.hidden ? stop() : start());
    const ro = new ResizeObserver(() => {
      resize();
      still();
    });
    const themeObs = new MutationObserver(() => {
      dark = document.documentElement.getAttribute('data-theme') === 'dark';
      still();
    });

    resize();
    ro.observe(c);
    themeObs.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme'],
    });
    window.addEventListener('pointermove', onMove, { passive: true });
    document.documentElement.addEventListener('pointerleave', onLeave);
    document.addEventListener('visibilitychange', onVis);
    if (reduce) still();
    else start();

    return () => {
      stop();
      ro.disconnect();
      themeObs.disconnect();
      window.removeEventListener('pointermove', onMove);
      document.documentElement.removeEventListener('pointerleave', onLeave);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [area]);

  return <canvas ref={ref} className={className} aria-hidden="true" />;
}
