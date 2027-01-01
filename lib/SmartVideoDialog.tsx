'use client';

import { useEffect, useRef, useState } from 'react';
import { Shuffle, Video, X } from 'lucide-react';
import { authFetch } from './kloudSession';
import { useI18n } from './i18n';
import type { MeetingPresentation } from './meetingPresentation';
import { companyAvatarEndpoint, portraitLabel, replayAvatarLibrary, type Portrait } from './portraits';
import { pickPresenter, smartVideoPlan } from './smartVideo';
import { withoutLeadingName } from './notesReplay/captions';
import s from '@/styles/SmartVideo.module.css';

const refOf = (item: Portrait) => item.id.split('_')[0];

export function SmartVideoDialog({ recordingKey, presentation, currentVoice, currentRef, onClose, onGenerate }: {
  recordingKey: string; presentation: MeetingPresentation; currentVoice: string; currentRef?: string;
  onClose: () => void; onGenerate: (ref: string, voice: string, indices: number[]) => Promise<void>;
}) {
  const { t } = useI18n();
  const dialog = useRef<HTMLDialogElement>(null);
  const [items, setItems] = useState<Portrait[]>();
  const [presenter, setPresenter] = useState<Portrait>();
  const [voice, setVoice] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const ref = presenter ? refOf(presenter) : '';
  const { avatars, avatarPlan } = smartVideoPlan(presentation.slides, ref);
  const eligible = items?.filter(p => p.sex && p.defaultVoice && p.allowedVoices?.includes(p.defaultVoice));
  const language = t('replay.write.language.' + presentation.language);

  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setError('');
    authFetch(companyAvatarEndpoint + '?library=1&recording=' + encodeURIComponent(recordingKey), { signal: controller.signal })
      .then(async response => {
        if (!response.ok) throw new Error();
        const list = replayAvatarLibrary(await response.json())?.items ?? [];
        if (controller.signal.aborted) return;
        setItems(list);
        const ready = list.filter(p => p.sex && p.defaultVoice && p.allowedVoices?.includes(p.defaultVoice));
        const initial = ready.find(p => refOf(p) === currentRef) ?? ready.find(p => p.allowedVoices?.includes(currentVoice)) ?? ready[0];
        setPresenter(initial);
        setVoice(initial?.allowedVoices?.includes(currentVoice) ? currentVoice : initial?.defaultVoice ?? '');
      }).catch(() => { if (!controller.signal.aborted) setError('portraits.retry'); });
    return () => controller.abort();
  }, [recordingKey, attempt, currentRef, currentVoice]);

  function choose(item?: Portrait) {
    if (!item) return;
    setPresenter(item);
    setVoice(item.defaultVoice ?? '');
    setError('');
  }
  async function generate() {
    if (!ref || !voice || !avatarPlan.length || saving) return;
    setSaving(true);
    setError('');
    try {
      await onGenerate(ref, voice, avatarPlan.map(m => m.index));
    } catch (e) {
      setError(e instanceof Error && e.message === 'writeChanged' ? 'replay.write.writeChanged' : 'replay.smart.failed');
      setSaving(false);
    }
  }
  return <dialog ref={dialog} className={s.dialog} aria-labelledby="smart-video-title"
    onCancel={event => { event.preventDefault(); if (!saving) onClose(); }}>
    <header>
      <h2 id="smart-video-title"><Video size={21} />{t('replay.smart.title')}</h2>
      <button type="button" aria-label={t('common.close')} onClick={onClose} disabled={saving}><X size={19} /></button>
    </header>
    <p>{t('replay.smart.scope', { language })}</p>
    {!items && !error && <p role="status">{t('common.loading')}…</p>}
    {eligible?.length === 0 && <p role="alert">{t('replay.smart.empty')}</p>}
    {presenter && eligible && <>
      <fieldset disabled={saving} className={s.fields}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img alt="" src={presenter.url} />
        <label>{t('replay.visuals.avatar')}
          <select value={ref} onChange={e => choose(eligible.find(p => refOf(p) === e.target.value))}>
            {eligible.map(p => <option key={p.id} value={refOf(p)}>{portraitLabel(p)} · {t('portraits.page.' + p.sex)}</option>)}
          </select>
        </label>
        <label>{t('portraits.page.voice')}
          <select value={voice} onChange={e => setVoice(e.target.value)}>
            {presenter.allowedVoices?.map(v => <option key={v} value={v}>{t('replay.write.voice.' + v)}</option>)}
          </select>
        </label>
        <div className={s.random}>{(['male', 'female'] as const).map(sex => eligible.some(p => p.sex === sex) &&
          <button key={sex} type="button" onClick={() => choose(pickPresenter(eligible, sex))}>
            <Shuffle size={13} />{t('replay.smart.' + sex)}
          </button>)}</div>
      </fieldset>
      <h3>{t('replay.smart.themes')} <span>{avatarPlan.length} / {presentation.slides.length}</span></h3>
      {!avatarPlan.length && <p role="alert">{t('replay.smart.none')}</p>}
      <ol>
        {avatarPlan.map(m => {
          const speaker = avatars.find(a => a.key === m.key)!.name;
          const title = withoutLeadingName(presentation.slides[m.index].title, [speaker]);
          return <li key={m.index}>
            <b>{String(m.index + 1).padStart(2, '0')}</b>
            <div><strong>{speaker}</strong><span>{title}</span></div>
            <small>{m.use === 'half' ? t('replay.smart.adaptive') : t('portraits.use.' + m.use)} · {m.seconds}s</small>
          </li>;
        })}
      </ol>
      {!!avatarPlan.length && <p>{t('replay.smart.cost')}</p>}
    </>}
    {error && (items ? <p role="alert">{t(error)}</p> :
      <button type="button" onClick={() => setAttempt(n => n + 1)}>{t(error)}</button>)}
    <footer>
      <button type="button" onClick={onClose} disabled={saving}>{t('common.cancel')}</button>
      <button type="button" className={s.primary} onClick={() => void generate()} disabled={!ref || !voice || !avatarPlan.length || saving}>
        <Video size={16} />{saving ? t('common.loading') + '…' : t('replay.smart.generate')}
      </button>
    </footer>
  </dialog>;
}
