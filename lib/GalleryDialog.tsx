'use client';

import React, { useLayoutEffect, useRef } from 'react';
import { X } from 'lucide-react';
import { useI18n } from './i18n';
import s from '../styles/PortraitLibrary.module.css';

export function GalleryDialog({ title, close, children, video, photo }: {
  photo?: boolean; video?: boolean; title: string; close: () => void; children: React.ReactNode;
}) {
  const { t } = useI18n();
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return <dialog ref={ref} className={s.popup} data-video={video} data-photo={photo} aria-label={title}
    onKeyDown={event => { if (event.key === "Escape") event.stopPropagation(); }}
    onCancel={event => { event.preventDefault(); event.stopPropagation(); close(); }}
    onClick={event => { if (event.target === event.currentTarget) close(); }}>
    <div className={s.popupInner}>
      <div className={s.popupTitle}><strong>{title}</strong>
        <button type="button" onClick={close} aria-label={t('common.close')}><X size={20} /></button>
      </div>
      {children}
    </div>
  </dialog>;
}
