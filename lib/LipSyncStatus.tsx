'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Check } from 'lucide-react';
import { authFetch } from '@/lib/kloudSession';
import { useI18n } from '@/lib/i18n';
import type { LipSyncStatus } from '@/lib/lipSync';
import { judgeFaces } from '@/lib/portraitFace';
import { lipSyncAvailable, writingPortraitFaces } from '@/lib/portraitFace.client';
import rs from '@/styles/Replay.module.css';

/**
 * A write's lip sync (board 28), for who manages it: kept current while videos are being made.
 * Before asking, the browser checks the portrait's face (board 28C) and sends what it found, so a
 * photo that can't lip sync waits for a manager instead of being made.
 */
export function useLipSync(recordingKey: string, writingId: string | undefined, portraitRef?: string) {
  const [status, setStatus] = useState<LipSyncStatus | null>(null);
  const timer = useRef(0);
  const again = useRef<() => void>(() => undefined);
  const base = writingId && `/api/recordings/${encodeURIComponent(recordingKey)}/writing/lipsync?write=${encodeURIComponent(writingId)}`;
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    setUrl(undefined);
    if (!base || !writingId) return;
    let live = true;
    void (async () => {
      let face = '';
      if (portraitRef && await lipSyncAvailable()) {
        const photo = await Promise.race([
          writingPortraitFaces(recordingKey, writingId, portraitRef),
          new Promise<null>(done => window.setTimeout(() => done(null), 20000)),
        ]);
        if (photo) face = '&face=' + judgeFaces(photo.faces);
      }
      if (live) setUrl(base + face);
    })();
    return () => { live = false; };
  }, [base, recordingKey, writingId, portraitRef]);
  const take = useCallback(async (response: Response | null) => {
    if (!response?.ok) return;
    const next = await response.json().catch(() => null) as LipSyncStatus | null;
    if (!next) return;
    setStatus(next);
    window.clearTimeout(timer.current);
    if (next.running) timer.current = window.setTimeout(() => again.current(), 4000);
  }, []);
  const load = useCallback(async () => {
    if (!url) return;
    await take(await authFetch(url, { cache: 'no-store' }).catch(() => null));
  }, [url, take]);
  again.current = () => void load();
  useEffect(() => {
    setStatus(null);
    void load();
    return () => window.clearTimeout(timer.current);
  }, [load]);
  const retry = useCallback(async () => {
    if (url) await take(await authFetch(url, { method: 'POST' }).catch(() => null)).then(() => load());
  }, [url, take, load]);
  const force = useCallback(async () => {
    if (!url) return;
    await take(await authFetch(url, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ force: true }),
    }).catch(() => null));
    await load();
  }, [url, take, load]);
  const toggle = useCallback(async (enabled: boolean) => {
    if (!url) return;
    setStatus(current => current && { ...current, enabled });
    await take(await authFetch(url, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ enabled }),
    }).catch(() => null));
    await load();
  }, [url, take, load]);
  return { status, retry, toggle, force };
}

/** Beside the write's narrator: the Lip sync switch and how far it has got. Viewers never see it. */
export function LipSyncLine({ status, onRetry, onToggle, onChangePhoto, onForce }: {
  status: LipSyncStatus; onRetry: () => void; onToggle: (enabled: boolean) => void;
  /** Board 28C: open the write's settings to choose another portrait */
  onChangePhoto?: () => void;
  /** Board 28C: make the talking videos although the photo failed the face check */
  onForce?: () => void;
}) {
  const { t } = useI18n();
  if (!status.available || !status.total) return null;
  const ready = status.done >= status.total;
  const failed = status.failed[0];
  return <div className={rs.writingPdfStatus}>
    <div className={rs.lipSyncLine} role="status">
      <label className={rs.lipSyncSwitch}>
        <input type="checkbox" checked={status.enabled} onChange={event => onToggle(event.target.checked)} />
        {t('replay.lipSync.switch')}
      </label>
      {status.enabled && status.blocked && status.face ? <span className={rs.lipSyncFailed}>
        {t('replay.lipSync.blocked', { reason: t('portraits.face.reason.' + status.face.verdict) })}
        {onChangePhoto && <button type="button" className={rs.lipSyncRetry} onClick={onChangePhoto}>{t('replay.lipSync.changePhoto')}</button>}
        {onForce && <button type="button" className={rs.lipSyncRetry} onClick={onForce}>{t('replay.lipSync.anyway')}</button>}
      </span>
      : status.enabled && (failed !== undefined && !status.running
        ? <span className={rs.lipSyncFailed}>
          {t(status.failed.length > 1 ? 'replay.lipSync.failedMany' : 'replay.lipSync.failed', { n: failed + 1, count: status.failed.length })}
          <button type="button" className={rs.lipSyncRetry} onClick={onRetry}>{t('replay.write.retry')}</button>
        </span>
        : ready ? <span className={rs.lipSyncReady}><Check aria-hidden="true" />{t('replay.lipSync.ready')}</span>
        : <span className={rs.lipSyncMaking}>
          <span className={rs.writingProgressOrb} aria-hidden="true" />
          {t('replay.lipSync.making', { done: status.done, total: status.total })}
        </span>)}
      {status.enabled && !ready && !status.blocked && <small>{t('replay.lipSync.hint')}</small>}
    </div>
  </div>;
}
