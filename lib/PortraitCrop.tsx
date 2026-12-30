'use client';

import React, { useRef, useState } from 'react';
import { RotateCcw } from 'lucide-react';
import { useI18n } from './i18n';
import { portraitLimits, portraitMaxSide, shrinkSize, type CropRect } from './portraits';
import s from '../styles/PortraitLibrary.module.css';

const min = portraitLimits.minSide;
const clamp = (v: number, max: number, low = 0) => Math.max(low, Math.min(Math.round(v), max));

export function PortraitCrop({
  url,
  name,
  initial,
  onChange,
  disabled,
  saved,
}: {
  url: string;
  name: string;
  initial?: CropRect;
  onChange: (rect: CropRect | undefined) => void;
  disabled: boolean;
  saved: boolean;
}) {
  const { t } = useI18n();
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [error, setError] = useState(false);
  const [typing, setTyping] = useState<{ key: 'width' | 'height'; value: string }>();
  const [ratio, setRatio] = useState(0);
  const [rect, setRect] = useState<CropRect>();
  const drag = useRef<{
    id: number;
    x: number;
    y: number;
    scale: number;
    rect: CropRect;
    corner: string;
  }>();
  const { width: w, height: h } = size;
  function update(next: CropRect) {
    setRect(next);
    onChange(next.width === w && next.height === h ? undefined : next);
  }
  function resize(key: 'width' | 'height', v: number) {
    if (!rect || v === rect[key]) return;
    setRatio(0);
    const next = { ...rect, [key]: v };
    update({
      ...next,
      left: Math.min(rect.left, w - next.width),
      top: Math.min(rect.top, h - next.height),
    });
  }
  function preset(r: number) {
    setRatio(r);
    const width = r ? Math.min(w, Math.round(h * r)) : w;
    const height = r ? Math.min(h, Math.round(w / r)) : h;
    update({ left: Math.floor((w - width) / 2), top: Math.floor((h - height) / 2), width, height });
  }
  function move(e: React.PointerEvent) {
    const d = drag.current;
    if (!d || d.id !== e.pointerId || disabled || !e.currentTarget.hasPointerCapture(e.pointerId))
      return;
    const a = d.rect;
    const dx = (e.clientX - d.x) * d.scale,
      dy = (e.clientY - d.y) * d.scale;
    if (!d.corner) {
      update({ ...a, left: clamp(a.left + dx, w - a.width), top: clamp(a.top + dy, h - a.height) });
      return;
    }
    const west = d.corner.includes('w'),
      north = d.corner.includes('n');
    const x = west ? a.left + a.width : a.left,
      y = north ? a.top + a.height : a.top;
    const maxW = west ? x : w - x,
      maxH = north ? y : h - y;
    let width = clamp(a.width + (west ? -dx : dx), maxW, min);
    let height = clamp(a.height + (north ? -dy : dy), maxH, min);
    if (ratio) {
      width = clamp(
        Math.abs(dx) >= Math.abs(dy) ? width : height * ratio,
        Math.min(maxW, Math.round(maxH * ratio)),
        Math.max(min, Math.round(min * ratio)),
      );
      height = clamp(width / ratio, maxH, min);
    }
    update({ width, height, left: west ? x - width : x, top: north ? y - height : y });
  }
  const side = rect ? Math.min(rect.width, rect.height) : 1;
  const output = rect && shrinkSize(rect.width, rect.height, portraitMaxSide);
  return (
    <div className={s.editor}>
      <div className={s.stage}>
        {error && <span role="alert">{t('portraits.loadFailed')}</span>}
        <div className={s.photo}>
          <img
            src={url}
            alt={name}
            draggable={false}
            onError={() => setError(true)}
            onLoad={(e) => {
              const { naturalWidth: width, naturalHeight: height } = e.currentTarget;
              setSize({ width, height });
              setRect(initial ?? { left: 0, top: 0, width, height });
            }}
          />
          {rect && (
            <div
              className={s.frame}
              tabIndex={0}
              aria-label={t('portraits.drag')}
              style={{
                left: (rect.left / w) * 100 + '%',
                top: (rect.top / h) * 100 + '%',
                width: (rect.width / w) * 100 + '%',
                height: (rect.height / h) * 100 + '%',
              }}
              onKeyDown={(e) => {
                if (
                  disabled ||
                  !['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)
                )
                  return;
                e.preventDefault();
                const n = e.shiftKey ? 10 : 1;
                update({
                  ...rect,
                  left: clamp(
                    rect.left + (e.key === 'ArrowRight' ? n : e.key === 'ArrowLeft' ? -n : 0),
                    w - rect.width,
                  ),
                  top: clamp(
                    rect.top + (e.key === 'ArrowDown' ? n : e.key === 'ArrowUp' ? -n : 0),
                    h - rect.height,
                  ),
                });
              }}
              onPointerDown={(e) => {
                if (disabled || !e.isPrimary) return;
                e.currentTarget.setPointerCapture(e.pointerId);
                drag.current = {
                  id: e.pointerId,
                  x: e.clientX,
                  y: e.clientY,
                  scale: w / e.currentTarget.parentElement!.getBoundingClientRect().width,
                  rect,
                  corner: (e.target as HTMLElement).dataset.corner ?? '',
                };
              }}
              onPointerMove={move}
              onLostPointerCapture={() => {
                drag.current = undefined;
              }}
            >
              {['nw', 'ne', 'sw', 'se'].map((c) => (
                <i key={c} data-corner={c} />
              ))}
            </div>
          )}
        </div>
      </div>
      {rect && output && (
        <div className={s.controls}>
          <div className={s.sample}>
            <div>
              <img
                alt=""
                src={url}
                style={{
                  width: (w / side) * 100 + '%',
                  left: (-(rect.left + (rect.width - side) * 0.5) / side) * 100 + '%',
                  top: (-(rect.top + (rect.height - side) * 0.22) / side) * 100 + '%',
                }}
              />
            </div>
            <strong>{t('portraits.preview')}</strong>
          </div>
          <p>{t('portraits.drag')}</p>
          <div className={s.ratios}>
            {[
              [t('portraits.free'), 0],
              ['1:1', 1],
              ['4:5', 0.8],
              ['3:4', 0.75],
              ['16:9', 16 / 9],
            ].map(([label, r]) => (
              <button
                type="button"
                key={label}
                disabled={
                  disabled ||
                  (!!r && (w < Math.round(min * Number(r)) || h < Math.round(min / Number(r))))
                }
                aria-pressed={ratio === r}
                onClick={() => (r ? preset(Number(r)) : setRatio(0))}
              >
                {label}
              </button>
            ))}
          </div>
          <div className={s.fields}>
            {(['width', 'height'] as const).map((key, i) => (
              <React.Fragment key={key}>
                {!!i && '×'}
                <input
                  type="number"
                  aria-label={t('portraits.' + key)}
                  disabled={disabled}
                  min={min}
                  max={i ? h : w}
                  value={typing?.key === key ? typing.value : rect[key]}
                  onChange={(e) => {
                    setTyping({ key, value: e.target.value });
                    const v = e.target.valueAsNumber;
                    if (Number.isInteger(v) && v >= min && v <= (i ? h : w)) resize(key, v);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      e.currentTarget.blur();
                    }
                  }}
                  onBlur={(e) => {
                    const v = clamp(e.target.valueAsNumber || rect[key], i ? h : w, min);
                    setTyping(undefined);
                    resize(key, v);
                  }}
                />
              </React.Fragment>
            ))}{' '}
            px
          </div>
          <small>
            {t('portraits.output')} · {output.width} × {output.height} px
          </small>
          <button type="button" disabled={disabled} onClick={() => preset(0)}>
            <RotateCcw size={14} />
            {t('portraits.reset')}
          </button>
          {saved && <small>{t('portraits.replace')}</small>}
        </div>
      )}
    </div>
  );
}
