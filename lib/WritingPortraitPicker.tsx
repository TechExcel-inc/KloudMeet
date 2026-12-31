'use client';

import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ScanFace } from 'lucide-react';
import { authFetch, getKloudSessionBearer } from './kloudSession';
import { useI18n } from './i18n';
import { PortraitLibrary } from './PortraitLibrary';
import { companyAvatarEndpoint, portraitLabel, replayAvatarLibrary, type Portrait } from './portraits';
import { myPortraitFaces, usePortraitFace } from './portraitFace.client';
import { FaceBadge, FaceHint, faceAnchor } from './PortraitFaceHint';
import type { FaceVerdict } from './portraitFace';
import s from '../styles/WritingPortraitPicker.module.css';

/** Board 28C: marks a portrait that can't lip sync and tells the picker what it found. */
function PortraitFace({ id, onVerdict }: { id: string; onVerdict?: (verdict: FaceVerdict | undefined) => void }) {
  const verdict = usePortraitFace(() => myPortraitFaces(id), id);
  useEffect(() => { onVerdict?.(verdict); }, [verdict, onVerdict]);
  return <FaceBadge verdict={verdict} />;
}

// null is off, an empty string is on but still waiting for a selection.
export function WritingPortraitPicker({
  recordingKey,
  value,
  onChange,
}: {
  recordingKey: string;
  value: string | null;
  onChange: (value: string | null) => void;
}) {
  const { t } = useI18n();
  const enabled = value !== null;
  const [company, setCompany] = useState<{ id: number; name: string }>();
  const [items, setItems] = useState<Portrait[]>();
  const [failed, setFailed] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const [manage, setManage] = useState(false);
  const [reload, setReload] = useState(0);
  const [faces, setFaces] = useState<Record<string, FaceVerdict | undefined>>({});
  const token = getKloudSessionBearer();

  useEffect(() => {
    if (!token || !enabled || manage) return;
    const controller = new AbortController();
    setFailed(false);
    setItems(undefined);
    setCompany(undefined);
    authFetch(companyAvatarEndpoint + '?library=1&recording=' + encodeURIComponent(recordingKey), { signal: controller.signal })
      .then(async (res) => {
        if (!res.ok) throw new Error();
        const group = replayAvatarLibrary(await res.json());
        if (!controller.signal.aborted) {
          setCompany(group);
          setItems(group?.items ?? []);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => controller.abort();
  }, [enabled, manage, reload, token, recordingKey]);

  const missing = value && items && !items.some((item) => item.id.split('_')[0] === value);
  useEffect(() => {
    if (missing && enabled && !manage) {
      setUnavailable(true);
      onChange('');
    }
  }, [missing, enabled, manage, onChange]);
  if (!token) return null;
  return (
    <section className={s.box}>
      <button
        type="button"
        className={s.toggle}
        role="switch"
        aria-checked={enabled}
        onClick={() => {
          setUnavailable(false);
          onChange(enabled ? null : '');
        }}
      >
        <ScanFace size={18} aria-hidden="true" />
        {t('portraits.enable')}
        <span />
      </button>
      {enabled && (
        <>
          <div className={s.info}>
            <span>{t('portraits.choose')}</span>
            {company && (
              <button type="button" onClick={() => setManage(true)}>
                {company.name} · {t('portraits.saved')}
              </button>
            )}
          </div>
          {failed ? (
            <button type="button" onClick={() => setReload((n) => n + 1)}>
              {t('portraits.retry')}
            </button>
          ) : !items ? (
            <span role="status">{t('common.loading')}…</span>
          ) : (
            <>
              {unavailable && !value && <span role="alert">{t('portraits.missing')}</span>}
              {!items.length ? (
                <span>{t(company ? 'portraits.uploadFirst' : 'portraits.noMeetingCompany')}</span>
              ) : (
                <div className={s.choices}>
                  {items.map((item) => {
                    const ref = item.id.split('_')[0];
                    return (
                      <button
                        type="button"
                        key={ref}
                        className={faceAnchor}
                        aria-pressed={value === ref}
                        title={portraitLabel(item)}
                        onClick={() => {
                          setUnavailable(false);
                          onChange(ref);
                        }}
                      >
                        <img src={item.url} alt="" loading="lazy" />
                        <PortraitFace id={item.id} onVerdict={verdict => setFaces(known => known[ref] === verdict ? known : { ...known, [ref]: verdict })} />
                        <span>{portraitLabel(item)}</span>
                        {value === ref && <Check size={15} aria-hidden="true" />}
                      </button>
                    );
                  })}
                </div>
              )}
              {value && <FaceHint use="pick" verdict={faces[value]} />}
            </>
          )}
          <small className={s.visible}>{t('portraits.visible')}</small>
          {manage && company &&
            token &&
            createPortal(
              <PortraitLibrary accountId={company.id} recordingKey={recordingKey} token={token} onClose={() => setManage(false)} />,
              document.body,
            )}
        </>
      )}
    </section>
  );
}
