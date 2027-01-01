'use client';
import { useEffect, useRef, useState } from 'react';
import { Clock, Plug, RefreshCw, Scan } from 'lucide-react';
import { authFetch } from './kloudSession';
import { useI18n } from './i18n';
import { findPilots, prepareSpecLaunch, type PilotHost } from './openEadPilot';
import type { WritingLanguage, WritingSuggestion } from './replayWriting';
import s from '../styles/SpecReview.module.css';

export function PilotApproval({ url }: { url: string }) {
  const { locale, t } = useI18n();
  return <iframe className={s.approval} title={t('replay.write.approvalTitle')}
    referrerPolicy="no-referrer" src={url + (locale === 'zh' ? '?lang=zh' : '')} />;
}

/** Kloud Pilot holds an approval request for two minutes; show how long is left. */
export const APPROVAL_SECONDS = 120;

export function approvalLeft(startedAt: number, now: number) {
  return Math.max(0, APPROVAL_SECONDS - Math.floor((now - startedAt) / 1000));
}

export function ApprovalCountdown() {
  const { t } = useI18n();
  const [startedAt] = useState(() => Date.now());
  const [now, setNow] = useState(startedAt);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const left = approvalLeft(startedAt, now);
  const time = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
  return <div className={s.countdown} role="timer" aria-live="off" data-low={left <= 20 || undefined}>
    <Clock aria-hidden="true" />
    <span>{t('replay.write.approvalLeft', { time })}</span>
    <i><em style={{ width: `${(left / APPROVAL_SECONDS) * 100}%` }} /></i>
  </div>;
}

type Item = WritingSuggestion & { initialPrompt?: string; initialLanguage?: WritingLanguage; customTopic?: boolean };

export function SpecReview({ endpoint, item, revise, onStarted, onCancel }: {
  endpoint: string; item: Item; revise: boolean; onStarted: () => void; onCancel: () => void;
}) {
  const { t } = useI18n();
  const [hosts, setHosts] = useState<PilotHost[]>();
  const [choice, setChoice] = useState('');
  const [changing, setChanging] = useState(false);
  const [attempt, retry] = useState(0);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const pending = useRef<AbortController | undefined>(undefined);
  useEffect(() => {
    let active = true;
    setHosts(undefined);
    void findPilots(1800, true).then(list => {
      if (active) { setHosts(list); setChoice(list[0]?.id || ''); }
    });
    return () => { active = false; pending.current?.abort(); };
  }, [attempt]);

  async function start() {
    const host = hosts?.find(h => h.id === choice);
    if (!host || pending.current) return;
    // Open the tab now, while the click still counts as the user's: the replay page stays where it is
    // and the review continues in Kloud Pilot.
    const tab = host.desktopPort ? null : window.open('', '_blank');
    if (tab) tab.opener = null;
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
      if (controller.signal.aborted) { tab?.close(); return; }
      if (!response.ok || !result.ok) throw Error(result.error || t('replay.write.reviewFailed'));
      const destination = await prepareSpecLaunch(host, result.code, controller.signal);
      if (controller.signal.aborted) { tab?.close(); return; }
      if (destination) {
        if (tab && !tab.closed) tab.location.href = destination;
        else window.location.assign(destination);
      }
      onStarted();
    } catch (e) {
      tab?.close();
      if (!controller.signal.aborted) setError(e instanceof Error && e.message ? e.message : t('replay.write.reviewFailed'));
    } finally {
      pending.current = undefined;
      setBusy(false);
    }
  }

  const host = hosts?.find(h => h.id === choice);
  const name = (h: PilotHost) => t('replay.write.pilotFor', { tool: h.label });
  return <section className={s.review + ' ' + s.reviewCard}>
    <div className={s.reviewHead}>
      <span className={s.reviewIcon}><Scan aria-hidden="true" /></span>
      <span className={s.reviewTitle}>
        <strong>{item.name}</strong>
        {item.productName && <small>{item.productName}</small>}
      </span>
    </div>
    <p className={s.reviewBrief}>{item.initialPrompt || item.description}</p>
    {hosts?.length === 0 ? <div className={s.notRunning} role="alert">
      <span className={s.reviewIcon} data-tone="warn"><Plug aria-hidden="true" /></span>
      <span>
        <b>{t('replay.write.pilotNotRunning')}</b>
        <small>{t('replay.write.pilotNotRunningHint')}</small>
      </span>
    </div> : busy ? <div className={s.opening} role="status">
      <span className={s.spin} aria-hidden="true" />
      <span>
        <b>{t('replay.write.pilotOpening')}</b>
        {!host?.desktopPort && <small>{t('replay.write.pilotOpeningHint')}</small>}
      </span>
    </div> : !hosts ? <p className={s.hostLine} role="status">{t('replay.write.pilotFinding')}</p>
      : hosts.length > 1 || changing ? <label className={s.hostPick}>{t('replay.write.continueWith')}
        <select value={choice} onChange={e => setChoice(e.target.value)}>
          {hosts.map(h => <option value={h.id} key={h.id}>{name(h)}</option>)}
        </select>
      </label> : host && <p className={s.hostLine}>
        <i aria-hidden="true" />
        <span>{t('replay.write.continueWith')} <b>{name(host)}</b></span>
        <button type="button" className={s.linkBtn} onClick={() => setChanging(true)}>{t('replay.write.pilotChange')}</button>
      </p>}
    {error && <p role="alert">{error}</p>}
    <div className={s.reviewActions}>
      <button type="button" onClick={() => { pending.current?.abort(); onCancel(); }}>{t('common.cancel')}</button>
      {hosts?.length === 0
        ? <button type="button" onClick={() => retry(n => n + 1)}><RefreshCw aria-hidden="true" />{t('replay.write.retry')}</button>
        : <button type="button" className={s.primary} disabled={!choice || busy} onClick={start}>{t('replay.write.reviewContinue')}</button>}
    </div>
  </section>;
}
