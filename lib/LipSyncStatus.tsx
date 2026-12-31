'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Check } from 'lucide-react';
import { authFetch } from '@/lib/kloudSession';
import { useI18n } from '@/lib/i18n';
import { judgeFaces } from '@/lib/portraitFace';
import { lipSyncAvailable, writingPortraitFaces } from '@/lib/portraitFace.client';
import { avatarPollDelay, speechEndpoint, type LipSyncStatus } from '@/lib/lipSync';
import type { ReplayWriting } from './replayWriting';
import rs from '@/styles/Replay.module.css';

// When editing through the development proxy, the remote server owns the write,
// while this process owns the WaveSpeed credentials and MP4 cache.
export function prepareAvatarEdits(recording: string, saved: ReplayWriting[], selected: string, enabled: boolean) {
  window.dispatchEvent(new CustomEvent('avatar-edit', { detail: recording }));
  window.dispatchEvent(new CustomEvent('narration-edit', { detail: { recording, selected } }));
  if (!process.env.NEXT_PUBLIC_REMOTE_API) return;
  if (!enabled) {
    void authFetch(speechEndpoint(recording, selected), { method: 'DELETE' }).catch(() => undefined);
    return;
  }
  const source = saved.find(w => w.id === selected);
  const root = source?.editionOf ?? selected;
  for (const item of saved) {
    if ((item.editionOf ?? item.id) !== root || item.lipSyncOff ||
        (!item.portraitRef && item.status !== 'GENERATING')) continue;
    const start = async () => {
      for (let n = 0; n < 120; n++) {
        const res = await authFetch(speechEndpoint(recording, item.id), { method: 'POST' });
        if (res.status !== 202) {
          window.dispatchEvent(new CustomEvent('avatar-edit', { detail: recording }));
          return;
        }
        await new Promise(resolve => setTimeout(resolve, 5000));
      }
    };
    void start().catch(() => undefined);
  }
}

export function useLipSync(recordingKey: string, writingId: string | undefined, portraitRef?: string) {
  const [status, setStatus] = useState<LipSyncStatus | null>(null);
  const timer = useRef(0);
  const again = useRef<() => void>(() => undefined);
  const original = writingId && `/api/recordings/${encodeURIComponent(recordingKey)}/writing/lipsync?write=${encodeURIComponent(writingId)}`;
  const base = writingId && process.env.NEXT_PUBLIC_REMOTE_API ? speechEndpoint(recordingKey, writingId) : original;
  const [checked, setChecked] = useState<{ base: string; portraitRef?: string; url: string }>();
  const url = checked && checked.base === base && checked.portraitRef === portraitRef ? checked.url : undefined;
  useEffect(() => {
    setChecked(undefined);
    if (!base || !writingId) return;
    let live = true;
    void (async () => {
      let face = '';
      if (!process.env.NEXT_PUBLIC_REMOTE_API && portraitRef && await lipSyncAvailable()) {
        const photo = await Promise.race([
          writingPortraitFaces(recordingKey, writingId, portraitRef),
          new Promise<null>(done => window.setTimeout(() => done(null), 20000)),
        ]);
        if (photo) face = '&face=' + judgeFaces(photo.faces);
      }
      if (live) setChecked({ base, portraitRef, url: base + face });
    })();
    return () => { live = false; };
  }, [base, recordingKey, writingId, portraitRef]);
  const checks = useRef(0);
  const completed = useRef<number | undefined>(undefined);
  const revision = useRef(0);
  const load = useCallback(async () => {
    if (!url) return;
    window.clearTimeout(timer.current);
    const request = ++revision.current;
    const response = await authFetch(url, { cache: 'no-store' }).catch(() => null);
    const next: LipSyncStatus | null = response?.ok && response.status !== 202
      ? await response.json().catch(() => null) : null;
    if (request !== revision.current) return;
    window.clearTimeout(timer.current);
    if (next?.available) {
      if (next.done > 0 && completed.current !== next.done) {
        window.dispatchEvent(new CustomEvent('avatar-progress', { detail: recordingKey + '/' + writingId }));
      }
      completed.current = next.done;
      setStatus(next);
      if (next.running) checks.current = 0;
    }
    if (response && !response.ok && response.status < 500 && response.status !== 429) return;
    const delay = avatarPollDelay(next, checks.current++);
    if (delay) timer.current = window.setTimeout(() => again.current(), delay);
  }, [url, recordingKey, writingId]);
  again.current = () => void load();
  useEffect(() => {
    checks.current = 0;
    completed.current = undefined;
    setStatus(null);
    void load();
    const changed = (e: Event) => {
      if ((e as CustomEvent).detail === recordingKey) {
        checks.current = 0;
        completed.current = undefined;
        void load();
      }
    };
    window.addEventListener('avatar-edit', changed);
    return () => {
      revision.current++;
      window.removeEventListener('avatar-edit', changed);
      window.clearTimeout(timer.current);
    };
  }, [load, recordingKey]);
  // Only the mounted panel reads status. A mutation may finish after switching writes.
  const retry = useCallback(async () => {
    if (!url) return;
    await authFetch(url + '&retry=1', { method: 'POST' }).catch(() => null);
    window.dispatchEvent(new CustomEvent('avatar-edit', { detail: recordingKey }));
  }, [url, recordingKey]);
  const force = useCallback(async () => {
    if (!url) return;
    await authFetch(url, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ force: true }),
    }).catch(() => null);
    window.dispatchEvent(new CustomEvent('avatar-edit', { detail: recordingKey }));
  }, [url, recordingKey]);
  const toggle = useCallback(async (enabled: boolean) => {
    if (!original || !url) return;
    setStatus(current => current && { ...current, enabled });
    const response = await authFetch(original, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ enabled }),
    }).catch(() => null);
    if (response?.ok && process.env.NEXT_PUBLIC_REMOTE_API) {
      await authFetch(url, { method: enabled ? 'POST' : 'DELETE' }).catch(() => null);
    }
    window.dispatchEvent(new CustomEvent('avatar-edit', { detail: recordingKey }));
  }, [url, original, recordingKey]);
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
      {status.enabled && !ready && !status.blocked && !status.running && failed === undefined && (
        <button type="button" className={rs.lipSyncRetry} onClick={onRetry}>{t('replay.write.retry')}</button>
      )}
      {status.enabled && !ready && !status.blocked && <small>{t('replay.lipSync.hint')}</small>}
    </div>
  </div>;
}
