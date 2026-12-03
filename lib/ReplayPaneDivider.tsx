'use client';

import { useRef, type CSSProperties } from 'react';
import { useI18n } from '@/lib/i18n';
import s from '@/styles/Replay.module.css';

const minWidth = 320;
const defaultWidth = 420;

export function replayPaneStyle(width: number | undefined): CSSProperties | undefined {
  return width === undefined ? undefined : { '--replay-pane-width': `${width}px` } as CSSProperties;
}

export function ReplayPaneDivider({ width, onResize, panelId }: {
  width?: number;
  onResize: (width: number) => void;
  panelId: string;
}) {
  const { t } = useI18n();
  const drag = useRef<{ x: number; width: number } | null>(null);

  function resize(divider: HTMLElement, next: number) {
    const total = divider.parentElement?.clientWidth ?? window.innerWidth;
    onResize(Math.round(Math.max(minWidth, Math.min(next, total * 0.58))));
  }

  return <div className={s.replayPaneDivider} role="separator" tabIndex={0} aria-orientation="vertical"
    aria-label={t('replay.resizePanel')} aria-controls={panelId} aria-valuemin={minWidth}
    aria-valuenow={width ?? defaultWidth}
    onPointerDown={event => {
      if (event.button !== 0) return;
      event.currentTarget.focus();
      event.currentTarget.setPointerCapture(event.pointerId);
      drag.current = {
        x: event.clientX,
        width: event.currentTarget.nextElementSibling?.getBoundingClientRect().width ?? defaultWidth,
      };
    }}
    onPointerMove={event => {
      if (drag.current) resize(event.currentTarget, drag.current.width + drag.current.x - event.clientX);
    }}
    onLostPointerCapture={() => { drag.current = null; }}
    onKeyDown={event => {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight' && event.key !== 'Home' && event.key !== 'End') return;
      event.preventDefault();
      const current = event.currentTarget.nextElementSibling?.getBoundingClientRect().width ?? defaultWidth;
      if (event.key === 'Home') resize(event.currentTarget, minWidth);
      else if (event.key === 'End') resize(event.currentTarget, Infinity);
      else resize(event.currentTarget, current + (event.key === 'ArrowLeft' ? 24 : -24));
    }} />;
}
