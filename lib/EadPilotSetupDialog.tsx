'use client';

import { useLayoutEffect, useRef } from 'react';
import { ArrowUpRight, X } from 'lucide-react';
import { EAD_PILOT_WEB_URL, type EadPilotSetupState } from '@/lib/eadPilotIntegration';
import { useI18n } from '@/lib/i18n';
import s from '@/styles/Replay.module.css';

export function EadPilotSetupDialog({ setup, onRefresh, onClose }: {
  setup?: EadPilotSetupState;
  onRefresh: () => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const dialog = useRef<HTMLDialogElement>(null);

  useLayoutEffect(() => {
    dialog.current?.showModal();
  }, []);

  const status = setup?.status ?? 'checking';
  return (
    <dialog ref={dialog} className={s.writingDialog} aria-labelledby="ead-pilot-setup-title" onClose={onClose}>
      <div className={s.writingChooser}>
        <header className={s.writingDialogHeader}>
          <h2 id="ead-pilot-setup-title">{t('eadPilot.setup')}</h2>
          <button className={s.iconBtn} type="button" aria-label={t('replay.write.close')}
            onClick={() => dialog.current?.close()}><X aria-hidden="true" /></button>
        </header>
        <p className={s.eadPilotDetail}>{t('eadPilot.accountScope')}</p>
        <dl className={s.eadPilotSetupDetails} aria-live="polite">
          <div><dt>{t('eadPilot.connection')}</dt><dd data-connected={status === 'connected' || undefined}>
            {t(`eadPilot.status.${status}`)}
          </dd></div>
          <div><dt>{t('eadPilot.plan')}</dt><dd>{setup?.status === 'connected' && setup.plan ? setup.plan.name : '—'}</dd></div>
          {setup?.status === 'connected' && <div>
            <dt>{t('eadPilot.products')}</dt><dd>{setup.productCount}</dd>
          </div>}
        </dl>
        <p className={s.eadPilotDetail}>{t(`eadPilot.detail.${status}`)}</p>
        <div className={s.writingActions}>
          {setup?.status !== 'serverUpdate' &&
            <button type="button" className={s.tab} disabled={!setup} onClick={onRefresh}>{t('eadPilot.refresh')}</button>}
          <a className={s.primaryBtn} href={setup?.webUrl ?? EAD_PILOT_WEB_URL} target="_blank" rel="noopener noreferrer">
            {t('eadPilot.open')} <ArrowUpRight size={15} aria-hidden="true" />
          </a>
        </div>
      </div>
    </dialog>
  );
}
