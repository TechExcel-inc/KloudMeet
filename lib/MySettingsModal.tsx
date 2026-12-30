'use client';

import { useEffect, useRef, useState, type ComponentProps } from 'react';
import { ScanFace, UserRound, X } from 'lucide-react';
import { useI18n } from './i18n';
import { MyProfileModal } from './MyProfileModal';
import { PortraitLibrary } from './PortraitLibrary';
import layout from '../styles/SystemSettingsModal.module.css';
import s from '../styles/MySettingsModal.module.css';

export function MySettingsModal({
  token,
  onClose,
  onSave,
}: {
  token: string;
  onClose: () => void;
  onSave: ComponentProps<typeof MyProfileModal>['onSave'];
}) {
  const { t } = useI18n();
  const dialog = useRef<HTMLDialogElement>(null);
  const [portraits, setPortraits] = useState(false);
  const [visited, setVisited] = useState(false);
  const [notice, setNotice] = useState('');
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(''), 3500);
    return () => window.clearTimeout(timer);
  }, [notice]);

  function close() {
    if (!dialog.current?.querySelector('[aria-busy="true"]')) onClose();
  }
  return (
    <dialog
      ref={dialog}
      className={s.dialog}
      aria-labelledby="my-settings-title"
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
    >
      <div className={layout.header}>
        <h2 id="my-settings-title" className={layout.title}>
          {t('nav.mySettings')}
        </h2>
        <button
          type="button"
          className={layout.closeBtn}
          aria-label={t('common.close')}
          onClick={close}
        >
          <X size={21} />
        </button>
      </div>
      <div className={s.body}>
        <nav className={s.sidebar} aria-label={t('nav.mySettings')}>
          <button
            type="button"
            className={!portraits ? layout.tabActive : layout.tab}
            aria-pressed={!portraits}
            onClick={() => setPortraits(false)}
          >
            <UserRound size={18} />
            {t('nav.myProfile')}
          </button>
          <button
            type="button"
            className={portraits ? layout.tabActive : layout.tab}
            aria-pressed={portraits}
            onClick={() => {
              setVisited(true);
              setPortraits(true);
            }}
          >
            <ScanFace size={18} />
            {t('portraits.title')}
          </button>
        </nav>
        <div className={s.pane} hidden={portraits}>
          <MyProfileModal
            embedded
            user={{ token }}
            onSave={onSave}
            onClose={close}
            toast={{ show: setNotice }}
          />
        </div>
        {visited && (
          <div className={s.pane} hidden={!portraits}>
            <PortraitLibrary embedded token={token} onClose={close} />
          </div>
        )}
      </div>
      {notice && (
        <div role="status" className={s.notice}>
          {notice}
        </div>
      )}
    </dialog>
  );
}
