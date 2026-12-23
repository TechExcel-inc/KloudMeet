'use client';
import { useEffect, useRef, useState } from 'react';
import { Clock, Plug, RefreshCw, ScanSearch } from 'lucide-react';
import { authFetch } from './kloudSession';
import { useI18n } from './i18n';
import { findSpecPilots, prepareSpecLaunch, type PilotHost } from './openEadPilot';
import type { WritingLanguage, WritingSuggestion } from './replayWriting';
import s from '../styles/SpecReview.module.css';

export function PilotApproval({ url }: { url: string }) {
  const { locale, t } = useI18n();
  return <iframe className={s.approval} title={t('replay.write.approvalTitle')}
    referrerPolicy="no-referrer" src={url + (locale === 'zh' ? '?lang=zh' : '')} />;
}

/** Pilot X approval links last two minutes; this shows how much of that is left. */
export const APPROVAL_SECONDS = 120;
export function ApprovalCountdown() {
  const { t } = useI18n();
  const [left, setLeft] = useState(APPROVAL_SECONDS);
  useEffect(() => {
    const end = Date.now() + APPROVAL_SECONDS * 1000;
    const timer = window.setInterval(() => {
      const next = Math.max(0, Math.ceil((end - Date.now()) / 1000));
      setLeft(next);
      if (!next) window.clearInterval(timer);
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);
  const time = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
  return <div className={s.countdown} role="timer" aria-live="off">
    <Clock aria-hidden="true" />
    <span>{left ? t('replay.pilot.timeLeft', { time }) : t('replay.pilot.timeUp')}</span>
    <span className={s.countdownTrack} aria-hidden="true">
      <span style={{ width: `${(left / APPROVAL_SECONDS) * 100}%` }} />
    </span>
  </div>;
}

type Item = WritingSuggestion & { initialPrompt?: string; initialLanguage?: WritingLanguage; customTopic?: boolean };

/** A blank tab opened during the click, so the browser lets it through; Pilot X loads there once it is ready. */
function openPilotTab(message: string): Window | null {
  const tab = window.open('', '_blank');
  if (!tab) return null;
  try {
    tab.opener = null;
    tab.document.title = 'Pilot X';
    tab.document.body.style.cssText = 'font:15px system-ui,sans-serif;display:grid;place-items:center;height:100vh;margin:0;color:#6b6e85';
    tab.document.body.textContent = message;
  } catch { /* The tab still opens Pilot X when it is ready. */ }
  return tab;
}

export function SpecReview({ endpoint, item, revise, onStarted, onCancel }: {
  endpoint: string; item: Item; revise: boolean; onStarted: () => void; onCancel: () => void;
}) {
  const { t } = useI18n();
  const [hosts, setHosts] = useState<PilotHost[]>();
  const [outdated, setOutdated] = useState(false);
  const [choice, setChoice] = useState('');
  const [attempt, retry] = useState(0);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const pending = useRef<AbortController | undefined>(undefined);
  useEffect(() => {
    let active = true;
    setHosts(undefined);
    void findSpecPilots(1800).then(found => {
      if (!active) return;
      setHosts(found.ready);
      setOutdated(found.outdated);
      setChoice(found.ready[0]?.id || '');
    });
    return () => { active = false; pending.current?.abort(); };
  }, [attempt]);

  async function start() {
    const host = hosts?.find(h => h.id === choice);
    if (!host || pending.current) return;
    // Opened now, while the click still counts, so the replay stays open and queued reviews can follow.
    const tab = openPilotTab(t('replay.pilot.opening'));
    let opened = false;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setError('');
    try {
      const response = await authFetch(endpoint + '/review', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(90000)]),
        body: JSON.stringify({ action: 'review', id: item.id, minutes: item.minutes, revise,
          handoff: { host: host.id, productId: item.productId, productName: item.productName, sourceIds: item.sourceIds,
            topic: item.name, description: item.description, prompt: item.initialPrompt || '', language: item.initialLanguage || 'auto' } }),
      });
      const result = await response.json();
      if (controller.signal.aborted) return;
      if (!response.ok || !result.ok) throw Error(result.error || t('replay.write.retry'));
      const destination = await prepareSpecLaunch(host, result.code, controller.signal);
      if (controller.signal.aborted) return;
      opened = true;
      if (tab && !tab.closed) {
        tab.location.href = destination;
        onStarted();
      } else {
        // The browser blocked the tab: open Pilot X here, as before.
        window.location.assign(destination);
        onStarted();
      }
    } catch (e) {
      if (!controller.signal.aborted) setError(e instanceof Error ? e.message : t('replay.write.retry'));
    } finally {
      if (!opened) tab?.close();
      pending.current = undefined;
      setBusy(false);
    }
  }

  const missing = hosts?.length === 0;
  return <section className={s.review}>
    <div className={s.reviewHead}>
      <span className={s.reviewIcon} aria-hidden="true"><ScanSearch /></span>
      <div>
        <strong>{item.name}</strong>
        {item.productName && <span className={s.reviewProduct}>{item.productName}</span>}
      </div>
    </div>
    <p className={s.reviewPrompt}>{item.initialPrompt || item.description}</p>
    {missing ? <div className={s.reviewMissing} role="alert">
      <span className={s.reviewMissingIcon} aria-hidden="true"><Plug /></span>
      <div>
        <strong>{t(outdated ? 'replay.pilot.outdatedTitle' : 'replay.pilot.notRunningTitle')}</strong>
        <span>{t(outdated ? 'replay.pilot.outdated' : 'replay.pilot.notRunning')}</span>
      </div>
    </div> : <div className={s.reviewHost}>
      {!hosts ? <span role="status">{t('replay.pilot.looking')}</span> : hosts.length === 1 ? <span>
        <i className={s.reviewDot} aria-hidden="true" />
        {t('replay.pilot.continueWith')} <b>{t('replay.pilot.hostName', { name: hosts[0].label })}</b>
      </span> : <label>{t('replay.pilot.continueWith')}
        <select disabled={busy} value={choice} onChange={e => setChoice(e.target.value)}>
          {hosts.map(h => <option value={h.id} key={h.id}>{t('replay.pilot.hostName', { name: h.label })}</option>)}
        </select>
      </label>}
    </div>}
    {error && <p role="alert">{error}</p>}
    <div className={s.reviewActions}>
      <button type="button" onClick={onCancel}>{t('common.cancel')}</button>
      {missing ? <button type="button" onClick={() => retry(n => n + 1)}>
        <RefreshCw aria-hidden="true" />{t('replay.write.retry')}
      </button> : <button type="button" className={s.primary} disabled={!choice || busy}
        onClick={start}>{busy ? t('replay.pilot.opening') : t('replay.pilot.continue')}</button>}
    </div>
  </section>;
}
