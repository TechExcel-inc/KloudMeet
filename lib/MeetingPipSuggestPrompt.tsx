'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useI18n } from '@/lib/i18n';
import styles from '@/styles/MeetingPipSuggestPrompt.module.css';

const MARGIN = 16;
/** Space between the pill and the toolbar; same as SpeakWhileMutedPrompt, so the two line up. */
const TOOLBAR_GAP = 12;
/** Space kept beside a tile's pin button when the default spot would cover it. */
const PIN_GAP = 8;
/** Right edge of SpeakWhileMutedPrompt (16px + 420px) plus a gap: further left, the two would overlap. */
const SPEAK_PROMPT_EDGE = 448;
const PIN_BUTTONS = '.lk-participant-tile .lk-focus-toggle-button';
const DRAG_THRESHOLD = 4;

export interface MeetingPipSuggestPromptProps {
  visible: boolean;
  attendeeCount: number;
  onEnable: () => void;
}

function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

function rootPx(name: string, fallback: number): number {
  const value = parseFloat(document.documentElement.style.getPropertyValue(name));
  return Number.isFinite(value) ? value : fallback;
}

function DockGlyph() {
  return (
    <svg viewBox="0 0 24 24" className={styles.glyph} fill="none" aria-hidden="true">
      <circle cx="8.2" cy="7.2" r="2.1" fill="currentColor" />
      <circle cx="15.8" cy="7.2" r="2.1" fill="currentColor" />
      <path
        d="M5.4 18.2V12.6c0-1.5 1.2-2.7 2.7-2.7h1.2c.6 0 1.2.2 1.6.6L12 11.8l1.1-1.3c.4-.4 1-.6 1.6-.6h1.2c1.5 0 2.7 1.2 2.7 2.7v5.6"
        stroke="currentColor"
        strokeWidth="1.85"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function MeetingPipSuggestPrompt({
  visible,
  attendeeCount,
  onEnable,
}: MeetingPipSuggestPromptProps) {
  const { t } = useI18n();
  const rootRef = useRef<HTMLDivElement>(null);
  const [collapsed, setCollapsed] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [pos, setPos] = useState<{ cx: number; y: number } | null>(null);
  const dragRef = useRef<{
    pointer: number;
    startX: number;
    startY: number;
    origCx: number;
    origY: number;
    moved: boolean;
    action: 'enable' | 'collapse' | null;
  } | null>(null);
  const stopDragRef = useRef<(() => void) | null>(null);
  /** Once dragged, the pill stays where the person put it. */
  const userMovedRef = useRef(false);

  const showFull = !collapsed;
  const badge = Math.max(1, attendeeCount);

  /** Width of the full pill; the collapsed icon stays centred where the pill was. */
  const fullWidthRef = useRef(0);

  // Default spot: bottom-right, just above the toolbar and clear of the side panel. When a tile
  // reaches down there, the pill moves left of its pin button instead of covering it.
  const pinToDefault = useCallback(() => {
    const el = rootRef.current;
    if (!el) return;
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    if (showFull) fullWidthRef.current = w;
    const full = Math.max(fullWidthRef.current, w);
    const bottom = window.innerHeight - rootPx('--km-toolbar-h', 72) - TOOLBAR_GAP;
    const top = clamp(bottom - h, MARGIN, Math.max(MARGIN, window.innerHeight - h - MARGIN));
    let right = window.innerWidth - rootPx('--km-dock-w', 0) - MARGIN;
    document.querySelectorAll(PIN_BUTTONS).forEach((button) => {
      const pin = button.getBoundingClientRect();
      if (!pin.width || pin.bottom <= top || pin.top >= top + h) return;
      if (pin.right <= right - full || pin.left >= right) return;
      right = pin.left - PIN_GAP;
    });
    const cx = Math.max(MARGIN + w / 2, right - full / 2);
    setPos((prev) => (prev && prev.cx === cx && prev.y === top ? prev : { cx, y: top }));
  }, [showFull]);

  // Until it is dragged, the pill follows the layout: people joining, the view or the window changing.
  useEffect(() => {
    if (!visible) return;
    const follow = () => {
      if (!userMovedRef.current && !dragRef.current) pinToDefault();
    };
    follow();
    const timer = window.setInterval(follow, 1000);
    window.addEventListener('resize', follow);
    window.addEventListener('km-dock-change', follow);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('resize', follow);
      window.removeEventListener('km-dock-change', follow);
    };
  }, [visible, pinToDefault]);

  // No room beside the speaking prompt (narrow window, side panel open): it sits above the pill.
  const freePlaced = !visible || !pos || userMovedRef.current;
  useEffect(() => {
    const el = rootRef.current;
    if (freePlaced || !pos || !el || pos.cx - el.offsetWidth / 2 >= SPEAK_PROMPT_EDGE) return;
    const root = document.documentElement;
    root.dataset.kmPillCrowded = 'true';
    return () => {
      delete root.dataset.kmPillCrowded;
    };
  }, [freePlaced, pos, showFull]);

  useEffect(() => {
    if (!pos) return;
    const fit = () => {
      if (!userMovedRef.current) return;
      const el = rootRef.current;
      if (!el) return;
      const w = el.offsetWidth;
      const h = el.offsetHeight;
      setPos((prev) => {
        if (!prev) return prev;
        const half = w / 2;
        return {
          cx: clamp(prev.cx, MARGIN + half, Math.max(MARGIN + half, window.innerWidth - MARGIN - half)),
          y: clamp(prev.y, MARGIN, Math.max(MARGIN, window.innerHeight - h - MARGIN)),
        };
      });
    };
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, [pos, showFull]);

  useEffect(() => () => stopDragRef.current?.(), []);

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    if (!(e.target instanceof Element)) return;
    e.preventDefault();
    const button = e.target.closest('button');
    const raw = button?.dataset.action;
    const action = raw === 'enable' || raw === 'collapse' ? raw : null;
    const el = e.currentTarget;
    const rect = el.getBoundingClientRect();
    stopDragRef.current?.();
    dragRef.current = {
      pointer: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      origCx: pos?.cx ?? rect.left + rect.width / 2,
      origY: pos?.y ?? rect.top,
      moved: false,
      action,
    };

    const onMove = (ev: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag || ev.pointerId !== drag.pointer) return;
      const dx = ev.clientX - drag.startX;
      const dy = ev.clientY - drag.startY;
      if (!drag.moved && Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
      if (!drag.moved) setDragging(true);
      drag.moved = true;
      userMovedRef.current = true;
      const node = rootRef.current;
      const w = node?.offsetWidth ?? 0;
      const h = node?.offsetHeight ?? 0;
      const half = w / 2;
      setPos({
        cx: clamp(drag.origCx + dx, MARGIN + half, Math.max(MARGIN + half, window.innerWidth - MARGIN - half)),
        y: clamp(drag.origY + dy, MARGIN, Math.max(MARGIN, window.innerHeight - h - MARGIN)),
      });
    };

    const onUp = (ev: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag || ev.pointerId !== drag.pointer) return;
      stop();
      if (drag.moved) return;
      if (drag.action === 'enable') {
        onEnable();
        return;
      }
      if (drag.action === 'collapse') {
        setCollapsed(true);
        return;
      }
      if (collapsed) setCollapsed(false);
    };

    const stop = () => {
      dragRef.current = null;
      setDragging(false);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      if (stopDragRef.current === stop) stopDragRef.current = null;
    };

    stopDragRef.current = stop;
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  if (!visible) return null;

  return (
    <div
      ref={rootRef}
      className={`${styles.root}${showFull ? ` ${styles.rootFull}` : ` ${styles.rootMini}`}${dragging ? ` ${styles.rootDrag}` : ''}`}
      role="dialog"
      aria-label={t('meeting.pipSuggestEnable')}
      style={
        pos
          ? ({
              left: pos.cx,
              right: 'auto',
              top: pos.y,
              bottom: 'auto',
              transform: 'translateX(-50%)',
            } as React.CSSProperties)
          : undefined
      }
      onPointerDown={onPointerDown}
    >
      {showFull ? (
        <div className={styles.bar}>
          <div className={styles.iconMark}>
            <DockGlyph />
            <span className={styles.badge}>{badge}</span>
          </div>
          <button type="button" className={styles.enableBtn} data-action="enable">
            {t('meeting.pipSuggestEnable')}
          </button>
          <button
            type="button"
            className={styles.chevron}
            data-action="collapse"
            aria-label={t('meeting.pipSuggestCollapse')}
            title={t('meeting.pipSuggestCollapse')}
          >
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2.4">
              <polyline points="15 6 9 12 15 18" />
            </svg>
          </button>
        </div>
      ) : (
        <div className={styles.mini}>
          <div className={styles.miniIcon}>
            <DockGlyph />
            <span className={styles.badge}>{badge}</span>
          </div>
        </div>
      )}
    </div>
  );
}
