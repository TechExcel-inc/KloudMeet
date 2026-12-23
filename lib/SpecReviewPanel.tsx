'use client';
import { useEffect, useRef, useState } from 'react';
import { authFetch } from './kloudSession';
import { useI18n } from './i18n';
import { findPilots, newHandoffNonce, pilotHandoffUrl, type PilotHost } from './openEadPilot';
import type { WritingLanguage, WritingSuggestion } from './replayWriting';
import s from '../styles/SpecReview.module.css';

export function PilotApproval({ url }: { url: string }) {
  const { locale, t } = useI18n();
  return <iframe className={s.approval} title={t('replay.write.approvalTitle')}
    referrerPolicy="no-referrer" src={url + (locale === 'zh' ? '?lang=zh' : '')} />;
}

type Item = WritingSuggestion & { initialPrompt?: string; initialLanguage?: WritingLanguage; customTopic?: boolean };

export function SpecReview({ endpoint, item, revise, onStarted, onCancel }: {
  endpoint: string; item: Item; revise: boolean; onStarted: () => void; onCancel: () => void;
}) {
  const { locale, t } = useI18n();
  const tr = (en: string, zh: string) => locale === 'zh' ? zh : en;
  const [hosts, setHosts] = useState<PilotHost[]>();
  const [choice, setChoice] = useState('');
  const [attempt, retry] = useState(0);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [productId, setProduct] = useState(item.productId);
  const [matches, setMatches] = useState<{id:number;name:string}[]>([]);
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
    const popup = window.open('about:blank', '_blank');
    if (!popup) { setError(tr('Allow pop-ups to open Pilot X.', '请允许弹出窗口以打开 Pilot X。')); return; }
    popup.opener = null;
    popup.document.title = 'Pilot X for ' + host.label;
    popup.document.body.textContent = tr('Preparing your spec for Pilot X…', '正在为 Pilot X 准备规格说明…');
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setError('');
    let launched = false;
    try {
      const nonce = newHandoffNonce();
      const response = await authFetch(endpoint + '/review', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(90000)]),
        body: JSON.stringify({ action: 'review', id: item.id, minutes: item.minutes, productId, revise,
          customTopic: item.customTopic ? { name: item.name, description: item.description } : undefined,
          handoff: { nonce, host: host.id, prompt: item.initialPrompt || '', language: item.initialLanguage || 'auto' } }),
      });
      const result = await response.json();
      if (controller.signal.aborted) return;
      if (result.matches) { setMatches(result.matches); return; }
      if (!response.ok || !result.ok || popup.closed) throw Error(result.error || t('replay.write.retry'));
      popup.location.replace(pilotHandoffUrl(host, nonce, window.location.origin) + '&spec=1');
      launched = true;
      onStarted();
    } catch (e) {
      if (!controller.signal.aborted) setError(e instanceof Error ? e.message : t('replay.write.retry'));
    } finally {
      if (!launched) popup.close();
      pending.current = undefined;
      setBusy(false);
    }
  }
  return <section className={s.review}>
    <strong>{item.name}</strong>
    <p>{item.initialPrompt || item.description}</p>
    {matches.length > 0 && <label>{t('replay.write.product')}
      <select value={productId || ''} onChange={e => setProduct(Number(e.target.value))}>
        <option disabled value="">{t('replay.write.product')}</option>
        {matches.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}
      </select></label>}
    {hosts?.length === 0 ? <>
      <p role="alert">{tr('Open Pilot X from your coding tool, then retry.', '请在编程工具中打开 Pilot X，然后重试。')}</p>
      <button onClick={() => retry(n => n + 1)}>{t('replay.write.retry')}</button>
    </> : <div className={s.options}>
      <label>{tr('Continue with', '继续使用')}
        <select disabled={busy || !hosts} value={choice} onChange={e => setChoice(e.target.value)}>
          {!hosts && <option value="">…</option>}
          {hosts?.map(h => <option value={h.id} key={h.id}>Pilot X for {h.label}</option>)}
        </select>
      </label>
      <button className={s.primary} disabled={!choice || busy || (!!matches.length && !productId)}
        onClick={start}>{busy ? '…' : t('signup.continue')}</button>
    </div>}
    {error && <p role="alert">{error}</p>}
    <button onClick={onCancel}>{t('common.cancel')}</button>
  </section>;
}
