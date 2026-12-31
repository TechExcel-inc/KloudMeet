'use client';

import { useEffect, useState } from 'react';
import { CompanyPicker } from '@/lib/CompanyPicker';
import { useI18n } from '@/lib/i18n';
import { authFetch } from '@/lib/kloudSession';
import { catalogVoices, companyAvatarEndpoint, validCatalog, type AvatarSex, type VoiceCatalog } from '@/lib/portraits';
import css from '@/styles/Billing.module.css';
import s from '@/styles/CompanySettings.module.css';

type Company = { id: number; name: string };
const options = ['female', 'male', 'excluded'] as const;
type Category = typeof options[number];
function category(catalog: VoiceCatalog, voice: string): Category {
  return catalog.female.includes(voice) ? 'female' : catalog.male.includes(voice) ? 'male' : 'excluded';
}

export function CompanyVoices({ company, companies, onPickCompany }: {
  company: Company; companies: Company[]; onPickCompany: (id: number) => void;
}) {
  const { t } = useI18n();
  const url = companyAvatarEndpoint + '/voices?accountId=' + company.id;
  const [saved, setSaved] = useState<VoiceCatalog>();
  const [draft, setDraft] = useState<VoiceCatalog>();
  const [status, setStatus] = useState<'loading' | 'saving' | 'saved' | 'error' | ''>('loading');
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setStatus('loading');
    authFetch(url, { signal: controller.signal, cache: 'no-store' }).then(async res => {
      const data = res.ok && await res.json();
      if (!validCatalog(data)) throw new Error();
      if (!controller.signal.aborted) { setSaved(data); setDraft(data); setStatus(''); }
    }).catch(() => { if (!controller.signal.aborted) setStatus('error'); });
    return () => controller.abort();
  }, [url, retry]);

  function change(voice: string, next: Category) {
    if (!draft) return;
    const group = (sex: AvatarSex) => catalogVoices.filter(v => (v === voice ? next : category(draft, v)) === sex);
    setDraft({ female: group('female'), male: group('male') });
    setStatus('');
  }
  async function save() {
    setStatus('saving');
    try {
      const response = await authFetch(url, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(draft),
      });
      const data = response.ok && await response.json();
      if (!validCatalog(data)) throw new Error();
      setSaved(data); setDraft(data); setStatus('saved');
    } catch { setStatus('error'); }
  }
  const busy = status === 'saving';
  const dirty = saved && draft && catalogVoices.some(v => category(saved, v) !== category(draft, v));
  const label = (option: Category) => t(option === 'excluded' ? 'voices.excluded' : 'portraits.page.' + option);
  return <section className={css.card} aria-labelledby="voices-title">
    <div className={css.row}>
      <h2 id="voices-title" className={css.h2}>{t('voices.title')}</h2>
      <CompanyPicker companies={companies} value={company.id} disabled={busy} onChange={onPickCompany} />
    </div>
    <p className={css.muted}>{t('voices.hint', { company: company.name })}</p>
    {draft && <>
      <div className={s.voiceCounts}>{options.map(option => <span key={option}>
        {label(option)} <strong>{catalogVoices.filter(v => category(draft, v) === option).length}</strong>
      </span>)}</div>
      <div className={s.voiceGrid}>
        {[...catalogVoices].sort().map(voice => {
          const name = t('replay.write.voice.' + voice);
          return <label key={voice} className={s.voiceRow}>
            <strong>{name}</strong>
            <select className={s.select} aria-label={name} value={category(draft, voice)} disabled={busy}
              onChange={event => change(voice, event.target.value as Category)}>
              {options.map(option => <option key={option} value={option}>{label(option)}</option>)}
            </select>
          </label>;
        })}
      </div>
      {!validCatalog(draft) && <p role="alert">{t('voices.minimum')}</p>}
    </>}
    <div className={css.row}>
      <span role="status">{status && t('voices.' + status)}</span>
      {draft ? <div className={s.voiceActions}>
        <button type="button" className={css.btn + ' ' + css.btnOutline} disabled={busy || !dirty}
          onClick={() => { setDraft(saved); setStatus(''); }}>{t('common.cancel')}</button>
        <button type="button" className={css.btn + ' ' + css.btnFill} disabled={busy || !dirty || !validCatalog(draft)}
          onClick={() => void save()}>{t('common.save')}</button>
      </div> : status === 'error' && <button type="button" className={css.btn} onClick={() => setRetry(n => n + 1)}>{t('billing.retry')}</button>}
    </div>
  </section>;
}
