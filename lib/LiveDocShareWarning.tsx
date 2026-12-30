'use client';

import React, { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useI18n } from '@/lib/i18n';
import styles from '@/styles/LiveDocShareWarning.module.css';

interface LiveDocShareWarningProps {
  /** 是否显示。本机正在屏幕共享、且用户请求切到 LiveDoc 时为 true */
  open: boolean;
  /** 取消：保持当前屏幕共享与视图 */
  onCancel: () => void;
  /** 确认：停止共享并切换到 LiveDoc */
  onConfirm: () => void;
}

/**
 * LiveDocShareWarning — 屏幕共享中切到 LiveDoc 前的确认框。
 * 只有点确认才会执行切换；取消、点遮罩或按 Esc 都保持现状。
 */
export function LiveDocShareWarning({ open, onCancel, onConfirm }: LiveDocShareWarningProps) {
  const { t } = useI18n();
  const dialogRef = useRef<HTMLDivElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const onCancelRef = useRef(onCancel);
  onCancelRef.current = onCancel;

  useEffect(() => {
    if (!open) return;
    cancelRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onCancelRef.current();
        return;
      }
      if (event.key !== 'Tab') return;
      const root = dialogRef.current;
      if (!root) return;
      const items = root.querySelectorAll<HTMLButtonElement>('button');
      const first = items[0];
      const last = items[items.length - 1];
      if (!first || !last) return;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  if (!open || typeof document === 'undefined') return null;

  return createPortal(
    <div className={styles.backdrop} onClick={onCancel}>
      <div
        ref={dialogRef}
        className={styles.dialog}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="livedoc-share-warn-title"
        aria-describedby="livedoc-share-warn-desc"
        onClick={(event) => event.stopPropagation()}
      >
        <div className={styles.mark} aria-hidden="true">
          <span className={styles.markScreen}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6">
              <path d="M9.75 17L9 20l-1 1h8l-1-1-.75-3M3 13h18M5 17h14a2 2 0 002-2V5a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" />
            </svg>
          </span>
          <span className={styles.markArrow}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
              <path d="M5 12h14M13 6l6 6-6 6" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </span>
          <span className={styles.markDoc}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6">
              <path d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
            </svg>
          </span>
        </div>
        <h2 id="livedoc-share-warn-title" className={styles.title}>
          {t('toolbar.liveDocShareWarnTitle')}
        </h2>
        <p id="livedoc-share-warn-desc" className={styles.body}>
          {t('toolbar.liveDocShareWarnBody')}
        </p>
        <p className={styles.note}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
            <path d="M12 9v4M12 17h.01" strokeLinecap="round" />
            <path d="M10.3 4.8L2.8 18a2 2 0 001.7 3h15a2 2 0 001.7-3L13.7 4.8a2 2 0 00-3.4 0z" />
          </svg>
          <span>{t('toolbar.liveDocShareWarnNote')}</span>
        </p>
        <div className={styles.actions}>
          <button ref={cancelRef} type="button" className={styles.cancel} onClick={onCancel}>
            {t('toolbar.liveDocShareWarnCancel')}
          </button>
          <button type="button" className={styles.confirm} onClick={onConfirm}>
            {t('toolbar.liveDocShareWarnConfirm')}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
