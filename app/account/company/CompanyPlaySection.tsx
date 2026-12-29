'use client';

/**
 * Company settings → AI Play (board 25): the topic page look the company's members play AI Play and
 * export videos in, and whether members may switch to their own. Each change saves at once.
 * People outside the company keep their own settings when they watch a shared recording.
 */
import React, { useCallback, useEffect, useState } from 'react';
import { useI18n } from '@/lib/i18n';
import { authFetch } from '@/lib/kloudSession';
import { TOPIC_LOOKS, type LookChoice } from '@/lib/playLooks';
import css from '@/styles/Billing.module.css';
import cs from '@/styles/CompanySettings.module.css';

interface PlayCompany {
  id: number;
  name: string;
  look: LookChoice | null;
  membersChoose: boolean;
}

interface Payload {
  companies: { id: number; name: string }[];
  company: PlayCompany | null;
}

const API = '/api/account/company/play';
const CHOICES = ['auto', ...TOPIC_LOOKS] as const;

export function CompanyPlaySection({ accountId, onPickCompany, notify }: {
  accountId: number;
  onPickCompany: (id: number) => void;
  notify: (notice: { kind: 'ok' | 'error'; text: string }) => void;
}) {
  const { t } = useI18n();
  const [data, setData] = useState<Payload | null | 'error'>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setData(null);
    try {
      const res = await authFetch(`${API}?accountId=${accountId}`);
      setData(res.ok ? ((await res.json()) as Payload) : 'error');
    } catch {
      setData('error');
    }
  }, [accountId]);

  useEffect(() => {
    void load();
  }, [load]);

  const save = async (change: { look?: LookChoice | null; membersChoose?: boolean }) => {
    setBusy(true);
    try {
      const res = await authFetch(API, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ accountId, ...change }),
      });
      const body = (await res.json().catch(() => ({}))) as Partial<Payload>;
      if (!res.ok || !body.company) throw new Error();
      setData({ companies: body.companies ?? [], company: body.company });
      notify({ kind: 'ok', text: t('company.saved') });
    } catch {
      notify({ kind: 'error', text: t('company.saveFailed') });
    } finally {
      setBusy(false);
    }
  };

  if (data === null) return <div className={css.center}><span className={css.muted}>{t('company.loading')}</span></div>;
  if (data === 'error' || !data.company) {
    return (
      <div className={css.center}>
        <span className={css.muted}>{t('company.loadError')}</span>
        <button type="button" className={`${css.btn} ${css.btnOutline}`} onClick={() => void load()}>{t('billing.retry')}</button>
      </div>
    );
  }

  const { companies, company } = data;
  return (
    <>
      <section className={css.card} aria-labelledby="company-play-title">
        <div className={css.row}>
          <div className={cs.titleBlock}>
            <h2 id="company-play-title" className={css.h2}>{t('company.play.title')}</h2>
            <span className={css.muted}>{t('company.play.intro', { company: company.name })}</span>
          </div>
          {companies.length > 1 && (
            <label className={cs.companyPick}>
              <span className={css.small}>{t('company.company')}</span>
              <select className={cs.select} value={company.id} onChange={(e) => onPickCompany(Number(e.target.value))}>
                {companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </label>
          )}
        </div>
        <div className={cs.looks} role="radiogroup" aria-labelledby="company-play-title">
          {CHOICES.map((look) => {
            const on = company.look === look;
            return (
              <button key={look} type="button" role="radio" aria-checked={on} className={cs.look} disabled={busy}
                onClick={() => void save({ look: on ? null : look })}>
                <span className={cs.lookPreview} data-look={look} aria-hidden="true"><i /><i /><i />{look === 'auto' && <b>Aa</b>}</span>
                {on && <span className={cs.lookBadge}>{t('company.bg.default')}</span>}
                <strong>{t(`replay.look.${look}`)}</strong>
                <small>{t(`company.play.desc.${look}`)}</small>
              </button>
            );
          })}
        </div>
        <span className={css.small}>{t('company.play.pickHint')}</span>
      </section>

      <section className={css.card} aria-labelledby="company-play-members-title">
        <h2 id="company-play-members-title" className={css.h2}>{t('company.bg.membersTitle')}</h2>
        <div className={cs.settingRow}>
          <div className={cs.settingText}>
            <span id="company-play-allow-own" className={cs.settingLabel}>{t('company.play.allowOwnTitle')}</span>
            <span className={css.small}>
              {t(!company.look ? 'company.play.needLook' : company.membersChoose ? 'company.play.allowOwnOn' : 'company.play.allowOwnOff')}
            </span>
          </div>
          <button type="button" role="switch" aria-checked={company.membersChoose} aria-labelledby="company-play-allow-own"
            className={cs.switch} disabled={busy || !company.look}
            onClick={() => void save({ membersChoose: !company.membersChoose })}>
            <span className={cs.knob} />
          </button>
        </div>
      </section>
    </>
  );
}
