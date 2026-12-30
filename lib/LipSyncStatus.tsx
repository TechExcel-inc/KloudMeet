'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Check } from 'lucide-react';
import { authFetch } from '@/lib/kloudSession';
import { useI18n } from '@/lib/i18n';
import type { LipSyncStatus } from '@/lib/lipSync';
import rs from '@/styles/Replay.module.css';

/** A write's lip sync (board 28), for who manages it: kept current while videos are being made. */
export function useLipSync(recordingKey: string, writingId: string | undefined) {
  const [status, setStatus] = useState<LipSyncStatus | null>(null);
  const timer = useRef(0);
  const again = useRef<() => void>(() => undefined);
  const url = writingId && `/api/recordings/${encodeURIComponent(recordingKey)}/writing/lipsync?write=${encodeURIComponent(writingId)}`;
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
  const toggle = useCallback(async (enabled: boolean) => {
    if (!url) return;
    setStatus(current => current && { ...current, enabled });
    await take(await authFetch(url, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ enabled }),
    }).catch(() => null));
    await load();
  }, [url, take, load]);
  return { status, retry, toggle };
}

/** Beside the write's narrator: the Lip sync switch and how far it has got. Viewers never see it. */
export function LipSyncLine({ status, onRetry, onToggle }: {
  status: LipSyncStatus; onRetry: () => void; onToggle: (enabled: boolean) => void;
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
      {status.enabled && (failed !== undefined && !status.running
        ? <span className={rs.lipSyncFailed}>
          {t(status.failed.length > 1 ? 'replay.lipSync.failedMany' : 'replay.lipSync.failed', { n: failed + 1, count: status.failed.length })}
          <button type="button" className={rs.lipSyncRetry} onClick={onRetry}>{t('replay.write.retry')}</button>
        </span>
        : ready ? <span className={rs.lipSyncReady}><Check aria-hidden="true" />{t('replay.lipSync.ready')}</span>
        : <span className={rs.lipSyncMaking}>
          <span className={rs.writingProgressOrb} aria-hidden="true" />
          {t('replay.lipSync.making', { done: status.done, total: status.total })}
        </span>)}
      {status.enabled && !ready && <small>{t('replay.lipSync.hint')}</small>}
    </div>
  </div>;
}
