'use client';

/**
 * How to open Kloud Pilot (board 29): three steps per coding tool, shown inside Kloud Pilot Setup
 * when the plugin is not found, and on its own at /help/kloud-pilot so the steps have an address.
 */
import { useEffect, useState } from 'react';
import { ArrowUpRight, Check, Copy } from 'lucide-react';
import { EAD_PILOT_WEB_URL } from '@/lib/eadPilotIntegration';
import { PILOT_HOSTS, rememberedPilotHost, type PilotHostId } from '@/lib/openEadPilot';
import { useI18n } from '@/lib/i18n';
import css from '@/styles/PilotHowTo.module.css';

/** The plugin's marketplace and name in the EAD_Pilot repository (board 29b) */
const PILOT_INSTALL = 'ead-pilot@techexcel-ead';

/** One command to type, with a Copy button. `hole` is the part people replace with their own value. */
function Command({ before, hole }: { before: string; hole?: string }) {
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 1600);
    return () => window.clearTimeout(timer);
  }, [copied]);
  const text = hole ? `${before} <${hole}>` : before;
  const copy = () => void navigator.clipboard?.writeText(text).then(() => setCopied(true), () => setCopied(false));
  return (
    <div className={css.command}>
      <code>{before}{hole && <> <em>&lt;{hole}&gt;</em></>}</code>
      <button type="button" onClick={copy} aria-label={t('eadPilot.howTo.copyCommand')}>
        {copied ? <Check size={12} aria-hidden="true" /> : <Copy size={12} aria-hidden="true" />}
        <span aria-live="polite">{t(copied ? 'liveDocAi.copied' : 'eadPilot.howTo.copy')}</span>
      </button>
    </div>
  );
}

export function PilotHowTo({ webUrl }: { webUrl?: string }) {
  const { t } = useI18n();
  const [hostId, setHostId] = useState<PilotHostId>('claude');
  // The tool used last, once the browser's memory can be read.
  useEffect(() => { const last = rememberedPilotHost(); if (last) setHostId(last); }, []);
  const host = PILOT_HOSTS.find(item => item.id === hostId) ?? PILOT_HOSTS[0];
  return (
    <div className={css.howTo}>
      <p className={css.intro}>{t('eadPilot.howTo.intro')}</p>
      <div className={css.tabs} role="tablist" aria-label={t('eadPilot.howTo')}>
        {PILOT_HOSTS.map(item => (
          <button key={item.id} type="button" role="tab" aria-selected={item.id === host.id}
            className={css.tab} onClick={() => setHostId(item.id)}>{item.label}</button>
        ))}
      </div>
      <ol className={css.steps} role="tabpanel">
        <li>
          <b>{t('eadPilot.howTo.install', { host: host.label })}</b>
          <p>{t('eadPilot.howTo.getRepo')}</p>
          {host.id === 'claude' ? <>
            <p>{t('eadPilot.howTo.typeClaude')}</p>
            <Command before="/plugin marketplace add" hole={t('eadPilot.howTo.folder')} />
            <Command before={`/plugin install ${PILOT_INSTALL}`} />
          </> : <>
            <p>{t('eadPilot.howTo.stepsCodex')}</p>
            <p>{t('eadPilot.howTo.restartCodex')}</p>
          </>}
          <p>{t('eadPilot.howTo.once')} {t('eadPilot.howTo.pluginName')}</p>
        </li>
        <li>
          <b>{t('eadPilot.howTo.say')}</b>
          <code className={css.say}>Open Pilot</code>
          <p>{t('eadPilot.howTo.sayDetail', { host: host.label, port: String(host.port) })}</p>
        </li>
        <li>
          <b>{t('eadPilot.howTo.back', { open: t('eadPilot.open') })}</b>
          <p>{t('eadPilot.howTo.allow')}</p>
        </li>
      </ol>
      <div className={css.foot}>
        <span>{t('eadPilot.howTo.noTool')}</span>
        <a href={webUrl ?? EAD_PILOT_WEB_URL} target="_blank" rel="noopener noreferrer">
          {t('eadPilot.openWeb')} <ArrowUpRight size={13} aria-hidden="true" />
        </a>
      </div>
    </div>
  );
}
