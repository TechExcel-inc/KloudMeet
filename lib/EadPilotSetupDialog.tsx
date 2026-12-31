'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowUpRight, Info, X } from 'lucide-react';
import { EAD_PILOT_WEB_URL, type EadPilotSetupState } from '@/lib/eadPilotIntegration';
import { PILOT_HOSTS, findPilots, preparePilotHandoff, type PilotHost } from '@/lib/openEadPilot';
import { useI18n } from '@/lib/i18n';
import { PilotHowTo } from '@/lib/PilotHowTo';
import s from '@/styles/Replay.module.css';

type Opening =
  | { phase: 'idle' | 'looking' | 'notFound' | 'failed' }
  | { phase: 'opened'; host: PilotHost }
  // The browser kept the new tab from opening: the person opens it with a click of their own.
  | { phase: 'blocked'; host: PilotHost; url: string };

export function EadPilotSetupDialog({ setup, onRefresh, onClose, autoOpen = false }: {
  setup?: EadPilotSetupState;
  onRefresh: () => void;
  onClose: () => void;
  /** Opened from "Open EAD Pilot plugin": look for the plugin straight away */
  autoOpen?: boolean;
}) {
  const { t } = useI18n();
  const dialog = useRef<HTMLDialogElement>(null);
  const [opening, setOpening] = useState<Opening>({ phase: 'idle' });
  /** 'help': How to open Kloud Pilot, shown in place of the setup details (board 29) */
  const [view, setView] = useState<'setup' | 'help'>('setup');

  useLayoutEffect(() => {
    dialog.current?.showModal();
  }, []);

  /** Open the plugin running on this computer; `chosen` skips the look for one. */
  const openPilot = useCallback(async (chosen?: PilotHost) => {
    setOpening({ phase: 'looking' });
    try {
      const host = chosen ?? (await findPilots())[0];
      if (!host) {
        setOpening({ phase: 'notFound' });
        return;
      }
      const url = await preparePilotHandoff(host);
      setOpening(window.open(url, '_blank') ? { phase: 'opened', host } : { phase: 'blocked', host, url });
    } catch {
      setOpening({ phase: 'failed' });
    }
  }, []);

  const started = useRef(false);
  useEffect(() => {
    if (!autoOpen || started.current) return;
    started.current = true;
    void openPilot();
  }, [autoOpen, openPilot]);

  const status = setup?.status ?? 'checking';
  return (
    <dialog ref={dialog} className={`${s.writingDialog} ${s.eadPilotDialog}`} aria-labelledby="ead-pilot-setup-title" onClose={onClose}>
      <div className={s.writingChooser}>
        <header className={s.writingDialogHeader}>
          {view === 'help' && <button className={s.iconBtn} type="button" aria-label={t('eadPilot.setup')} title={t('eadPilot.setup')}
            onClick={() => setView('setup')}><ArrowLeft aria-hidden="true" /></button>}
          <h2 id="ead-pilot-setup-title">{t(view === 'help' ? 'eadPilot.howTo' : 'eadPilot.setup')}</h2>
          <button className={s.iconBtn} type="button" aria-label={t('replay.write.close')}
            onClick={() => dialog.current?.close()}><X aria-hidden="true" /></button>
        </header>
        {view === 'help' ? <PilotHowTo webUrl={setup?.webUrl} /> : <>
        <p className={s.eadPilotDetail}>{t('eadPilot.accountScope')}</p>
        <dl className={s.eadPilotSetupDetails} aria-live="polite">
          <div><dt>{t('team.method')}</dt><dd>EAD_FM</dd></div>
          <div><dt>{t('team.model')}</dt><dd>Pilot AI Model</dd></div>
          <div><dt>{t('eadPilot.connection')}</dt><dd data-connected={status === 'connected' || undefined}>
            {t(`eadPilot.status.${status}`)}
          </dd></div>
          <div><dt>{t('eadPilot.plan')}</dt><dd>{setup?.status === 'connected' && setup.plan ? setup.plan.name : '—'}</dd></div>
          {setup?.status === 'connected' && <div>
            <dt>{t('eadPilot.products')}</dt><dd>{setup.productCount}</dd>
          </div>}
        </dl>
        <p className={s.eadPilotDetail}>{t(`eadPilot.detail.${status}`)}</p>
        <div className={s.eadPilotOpening} role="status">
          {opening.phase === 'looking' && <p className={s.eadPilotDetail}>{t('eadPilot.looking')}</p>}
          {opening.phase === 'opened' && <p className={s.eadPilotDetail}>{t('eadPilot.opened', { host: opening.host.label })}</p>}
          {opening.phase === 'failed' && <p className={s.eadPilotDetail}>{t('eadPilot.openFailed')}</p>}
          {opening.phase === 'blocked' && <>
            <p className={s.eadPilotDetail}>{t('eadPilot.blocked')}</p>
            <a className={s.primaryBtn} href={opening.url} target="_blank" rel="noreferrer"
              onClick={() => setOpening({ phase: 'opened', host: opening.host })}>
              {t('eadPilot.openIn', { host: opening.host.label })} <ArrowUpRight size={15} aria-hidden="true" />
            </a>
          </>}
          {opening.phase === 'notFound' && <>
            <p className={s.eadPilotDetail}>{t('eadPilot.notFound')}</p>
            <button type="button" className={s.eadPilotHowToLink} onClick={() => setView('help')}>
              <Info size={14} aria-hidden="true" /> {t('eadPilot.howTo')}
            </button>
            <div className={s.eadPilotHosts}>
              {PILOT_HOSTS.map(host => (
                <button key={host.id} type="button" className={s.replayBtn} onClick={() => void openPilot(host)}>
                  {t('eadPilot.openIn', { host: host.label })}
                </button>
              ))}
              <a className={s.replayBtn} href={setup?.webUrl ?? EAD_PILOT_WEB_URL} target="_blank" rel="noopener noreferrer">
                <span>{t('eadPilot.openWeb')}</span> <ArrowUpRight size={13} aria-hidden="true" />
              </a>
            </div>
          </>}
        </div>
        </>}
        <div className={s.writingActions}>
          {setup?.status !== 'serverUpdate' &&
            <button type="button" className={s.replayBtn} disabled={!setup} onClick={onRefresh}>{t('eadPilot.refresh')}</button>}
          <button type="button" className={s.primaryBtn} disabled={opening.phase === 'looking'} onClick={() => void openPilot()}>
            {t('eadPilot.open')} <ArrowUpRight size={15} aria-hidden="true" />
          </button>
        </div>
      </div>
    </dialog>
  );
}
