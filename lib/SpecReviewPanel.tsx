'use client';
import { useEffect, useRef, useState } from 'react';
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
      window.location.assign(destination);
      onStarted();
    } catch (e) {
      if (!controller.signal.aborted) setError(e instanceof Error ? e.message : t('replay.write.retry'));
    } finally {
      pending.current = undefined;
      setBusy(false);
    }
  }
  return <section className={s.review}>
    <strong>{item.name}</strong>
    {item.productName && <span>{item.productName}</span>}
    <p>{item.initialPrompt || item.description}</p>
    {hosts?.length === 0 ? <>
      <p role="alert">{tr('Open Kloud Pilot from your coding tool, then retry.', '请在编程工具中打开 Kloud Pilot，然后重试。')}</p>
      <button onClick={() => retry(n => n + 1)}>{t('replay.write.retry')}</button>
    </> : <div className={s.options}>
      <label>{tr('Continue with', '继续使用')}
        <select disabled={busy || !hosts} value={choice} onChange={e => setChoice(e.target.value)}>
          {!hosts && <option value="">…</option>}
          {hosts?.map(h => <option value={h.id} key={h.id}>Kloud Pilot for {h.label}</option>)}
        </select>
      </label>
      <button className={s.primary} disabled={!choice || busy}
        onClick={start}>{busy ? tr('Opening Kloud Pilot…', '正在打开 Kloud Pilot…') : t('signup.continue')}</button>
    </div>}
    {error && <p role="alert">{error}</p>}
    <button onClick={onCancel}>{t('common.cancel')}</button>
  </section>;
}
