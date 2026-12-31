'use client';

import React, { useRef } from 'react';
import { useI18n } from './i18n';
import { frameWidths, useRatio, type Frame, type PortraitUse } from './portraits';
import s from '../styles/AvatarPage.module.css';

const clamp = (v: number, low: number, high: number) => Math.max(low, Math.min(v, high));

/** The whole photo with the frame for one use on it. The shape is fixed by the use (board 36a). */
export function PortraitCrop({ url, name, use, frame, width, height, disabled, onChange }: {
  url: string;
  name: string;
  use: PortraitUse;
  frame: Frame;
  /** The photo's own size, in pixels */
  width: number;
  height: number;
  disabled: boolean;
  onChange: (frame: Frame) => void;
}) {
  const { t } = useI18n();
  const drag = useRef<{ id: number; x: number; y: number; scale: number; from: Frame; corner: string }>();
  const ratio = useRatio[use];
  const limits = frameWidths(use, width, height);
  const px = (f: Frame) => ({ left: f.left * width, top: f.top * height, width: f.width * width, height: f.height * height });
  const parts = (left: number, top: number, w: number) => ({
    left: left / width, top: top / height, width: w / width, height: w / ratio / height,
  });

  function move(dx: number, dy: number, from: Frame) {
    const a = px(from);
    onChange(parts(clamp(a.left + dx, 0, width - a.width), clamp(a.top + dy, 0, height - a.height), a.width));
  }
  function resize(dx: number, dy: number, from: Frame, corner: string) {
    const a = px(from);
    const west = corner.includes('w'), north = corner.includes('n');
    // The corner across stays where it is.
    const x = west ? a.left + a.width : a.left, y = north ? a.top + a.height : a.top;
    const room = Math.min(west ? x : width - x, (north ? y : height - y) * ratio);
    const byX = a.width + (west ? -dx : dx), byY = (a.height + (north ? -dy : dy)) * ratio;
    const w = Math.min(room, clamp(Math.abs(byX - a.width) >= Math.abs(byY - a.width) ? byX : byY, limits.min, limits.max));
    onChange(parts(west ? x - w : x, north ? y - w / ratio : y, w));
  }

  return (
    <div className={s.crop} style={{ aspectRatio: width + '/' + height, '--ratio': width / height } as React.CSSProperties}>
      <img src={url} alt={name} draggable={false} />
      <div
        className={s.frame}
        role="group"
        tabIndex={disabled ? -1 : 0}
        aria-label={t('portraits.drag')}
        style={{ left: frame.left * 100 + '%', top: frame.top * 100 + '%', width: frame.width * 100 + '%', height: frame.height * 100 + '%' }}
        onKeyDown={(e) => {
          if (disabled) return;
          const n = e.shiftKey ? 10 : 1;
          const step = { ArrowLeft: [-n, 0], ArrowRight: [n, 0], ArrowUp: [0, -n], ArrowDown: [0, n] }[e.key];
          if (step) {
            e.preventDefault();
            move(step[0], step[1], frame);
          } else if (['+', '=', '-'].includes(e.key)) {
            e.preventDefault();
            const a = px(frame);
            const w = clamp(a.width + (e.key === '-' ? -4 : 4) * n, limits.min, limits.max);
            onChange(parts(
              clamp(a.left + (a.width - w) / 2, 0, width - w),
              clamp(a.top + (a.height - w / ratio) / 2, 0, height - w / ratio), w));
          }
        }}
        onPointerDown={(e) => {
          if (disabled || !e.isPrimary) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          drag.current = {
            id: e.pointerId, x: e.clientX, y: e.clientY, from: frame,
            scale: width / e.currentTarget.parentElement!.getBoundingClientRect().width,
            corner: (e.target as HTMLElement).dataset.corner ?? '',
          };
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (!d || d.id !== e.pointerId || disabled) return;
          const dx = (e.clientX - d.x) * d.scale, dy = (e.clientY - d.y) * d.scale;
          if (d.corner) resize(dx, dy, d.from, d.corner);
          else move(dx, dy, d.from);
        }}
        onLostPointerCapture={() => { drag.current = undefined; }}
      >
        {['nw', 'ne', 'sw', 'se'].map((c) => <i key={c} data-corner={c} />)}
      </div>
    </div>
  );
}
