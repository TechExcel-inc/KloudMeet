'use client';

import { useEffect, useId, useRef } from 'react';
import { useI18n } from './i18n';
import s from './CuteConfirmPopup.module.css';

// EAD Pilot's compact confirmation pattern, using the top layer for fullscreen playback.
export function CuteConfirmPopup({
  badge,
  title,
  message,
  confirmLabel,
  onCancel,
  onConfirm,
}: {
  badge: string;
  title: string;
  message: string;
  confirmLabel?: string;
  onCancel: () => void;
  onConfirm?: () => void;
}) {
  const { t } = useI18n();
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog
      ref={ref}
      role="alertdialog"
      aria-labelledby={id}
      aria-describedby={id + '-message'}
      className={s.popup}
      onCancel={(event) => {
        event.preventDefault();
        onCancel();
      }}
      onKeyDown={(event) => event.stopPropagation()}
      onClick={(event) => {
        event.stopPropagation();
        if (event.target === event.currentTarget) onCancel();
      }}
    >
      <div className={s.content}>
        <span className={s.badge}>{badge}</span>
        <h2 id={id}>{title}</h2>
        <p id={id + '-message'}>{message}</p>
        <div className={s.actions}>
          {onConfirm && (
            <button type="button" onClick={onCancel}>
              {t('common.cancel')}
            </button>
          )}
          <button type="button" className={s.primary} onClick={onConfirm ?? onCancel}>
            {confirmLabel ?? t('common.close')}
          </button>
        </div>
      </div>
    </dialog>
  );
}
