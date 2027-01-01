'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Check } from 'lucide-react';
import { authFetch } from '@/lib/kloudSession';
import { useI18n } from '@/lib/i18n';
import { judgeFaces } from '@/lib/portraitFace';
import { lipSyncAvailable, writingPortraitFaces } from '@/lib/portraitFace.client';
import { avatarPollDelay, estimatedLipSyncPercent, type LipSyncStatus } from '@/lib/lipSync';
import rs from '@/styles/Replay.module.css';

// Saving the write queues generation on its server. Clients only refresh playback and status.
export function notifyAvatarEdit(recording: string, selected: string) {
  window.dispatchEvent(new CustomEvent('avatar-edit', { detail: recording }));
  window.dispatchEvent(new CustomEvent('narration-edit', { detail: { recording, selected } }));
}

export function useLipSync(recordingKey: string, writingId: string | undefined, portraitRef?: string, prechecked = false) {
  const [status, setStatus] = useState<LipSyncStatus | null>();
  const [unreachable, setUnreachable] = useState(false);
  const timer = useRef(0);
  const again = useRef<() => void>(() => undefined);
  const base = writingId && `/api/recordings/${encodeURIComponent(recordingKey)}/writing/lipsync?write=${encodeURIComponent(writingId)}`;
  const [checked, setChecked] = useState<{ base: string; portraitRef?: string; url: string }>();
  const url = checked && checked.base === base && checked.portraitRef === portraitRef ? checked.url : base;
  useEffect(() => {
    setChecked(undefined);
    if (!base || !writingId) return;
    let live = true;
    void (async () => {
      let face = '';
      if (portraitRef && !prechecked && await lipSyncAvailable()) {
        const photo = await Promise.race([
          writingPortraitFaces(recordingKey, writingId, portraitRef),
          new Promise<null>(done => window.setTimeout(() => done(null), 20000)),
        ]);
        if (photo) face = '&face=' + judgeFaces(photo.faces);
      }
      if (live && face) setChecked({ base, portraitRef, url: base + face });
    })();
    return () => { live = false; };
  }, [base, recordingKey, writingId, portraitRef, prechecked]);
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
    setUnreachable(!response?.ok);
    if (next && !next.available) setStatus(null);
    if (next?.available) {
      if (next.done > 0 && completed.current !== next.done) {
        window.dispatchEvent(new CustomEvent('avatar-progress', { detail: recordingKey + '/' + writingId }));
      }
      completed.current = next.done;
      setStatus(next);
      if (next.running) checks.current = 0;
    }
    if (response && [401, 403, 404].includes(response.status)) {
      setStatus(null);
      return;
    }
    const delay = avatarPollDelay(next, checks.current++);
    if (delay) timer.current = window.setTimeout(() => again.current(), delay);
  }, [url, recordingKey, writingId]);
  again.current = () => void load();
  useEffect(() => {
    checks.current = 0;
    completed.current = undefined;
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
    if (!base) return;
    setStatus(current => current && { ...current, enabled });
    await authFetch(base, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ enabled }),
    }).catch(() => null);
    window.dispatchEvent(new CustomEvent('avatar-edit', { detail: recordingKey }));
  }, [base, recordingKey]);
  return { status, retry, toggle, force, unreachable };
}

// Render the same row on the first paint after Save, before any network or face check.
export function WritingLipSync({ recordingKey, writingId, portraitRef, checked, preparing, enabled, onChangePhoto }: {
  recordingKey: string; writingId: string; portraitRef: string; preparing: boolean;
  /** The photos were checked when they were chosen */
  checked?: boolean;
  enabled: boolean; onChangePhoto: () => void;
}) {
  const { t } = useI18n();
  const sync = useLipSync(recordingKey, preparing ? undefined : writingId, portraitRef, checked);
  if (preparing || sync.status === undefined) {
    return <div className={rs.writingPdfStatus}>
      <div className={rs.lipSyncLine} role="status" aria-busy={enabled}>
        <label className={rs.lipSyncSwitch}>
          <input type="checkbox" checked={enabled} disabled readOnly />
          {t('replay.lipSync.switch')}
        </label>
        {enabled && <span className={rs.lipSyncMaking}>
          <span className={rs.writingProgressOrb} aria-hidden="true" />
          {t(preparing ? 'replay.lipSync.waiting' : sync.unreachable ? 'replay.lipSync.reconnecting' : 'replay.lipSync.checking')}
          <LipSyncProgress />
        </span>}
      </div>
    </div>;
  }
  if (!sync.status) return null;
  return <LipSyncLine status={sync.status} onRetry={() => void sync.retry()} onToggle={value => void sync.toggle(value)}
    onChangePhoto={onChangePhoto} onForce={() => void sync.force()} />;
}

export function LipSyncProgress({ status }: { status?: Pick<LipSyncStatus, 'running' | 'phase' | 'startedAt' | 'batchPercent'> }) {
  const { t } = useI18n();
  const [firstSeen] = useState(Date.now);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const seconds = Math.max(0, Math.floor((now - (status?.startedAt ?? firstSeen)) / 1000));
  const phase = !status ? 'checking' : status.running ? status.phase : 'waiting';
  const percent = status?.batchPercent ?? estimatedLipSyncPercent(phase, seconds);
  const label = t('replay.lipSync.estimated', { percent });
  return <span className={rs.lipSyncProgress} aria-live="off">
    <span className={rs.writingProgressTrack} role="progressbar" aria-label={t('replay.lipSync.switch')}
      aria-valuenow={percent} aria-valuetext={label}>
      <span style={{ width: percent + '%' }} />
    </span>
    <strong>{label}</strong>
    <span>{Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}</span>
  </span>;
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
  // Nothing to make, unless it is because no photo can lip sync: that needs its reason and its way out.
  if (!status.available || (!status.total && !status.blocked)) return null;
  const ready = status.done >= status.total;
  const failed = status.failed[0];
  return <div className={rs.writingPdfStatus}>
    <div className={rs.lipSyncLine} role="status">
      <label className={rs.lipSyncSwitch}>
        <input type="checkbox" checked={status.enabled} onChange={event => onToggle(event.target.checked)} />
        {t('replay.lipSync.switch')}
      </label>
      {status.enabled && status.total > 0 && <strong>{status.done} / {status.total}</strong>}
      {status.enabled && status.blocked && status.face ? <span className={rs.lipSyncFailed}>
        {t('replay.lipSync.blocked', { reason: t('portraits.face.reason.' + status.face.verdict) })}
        {onChangePhoto && <button type="button" className={rs.lipSyncRetry} onClick={onChangePhoto}>{t('replay.lipSync.changePhoto')}</button>}
        {onForce && <button type="button" className={rs.lipSyncRetry} onClick={onForce}>{t('replay.lipSync.anyway')}</button>}
      </span>
      : status.enabled && status.phase === 'uncertain' ? <span className={rs.lipSyncFailed}>
        {t('replay.lipSync.uncertain')}
      </span>
      : status.enabled && (failed !== undefined && !status.running
        ? <span className={rs.lipSyncFailed}>
          {t(status.failed.length > 1 ? 'replay.lipSync.failedMany' : 'replay.lipSync.failed', { n: failed + 1, count: status.failed.length })}
          <button type="button" className={rs.lipSyncRetry} onClick={onRetry}>{t('replay.write.retry')}</button>
        </span>
        : ready ? <span className={rs.lipSyncReady}><Check aria-hidden="true" />{t('replay.lipSync.ready')}</span>
        : <span className={rs.lipSyncMaking}>
          {status.running && <span className={rs.writingProgressOrb} aria-hidden="true" />}
          {t('replay.lipSync.' + (status.batchPercent != null ? 'making' : status.phase ?? (status.running ? 'making' : 'waiting')))}
          <LipSyncProgress status={status} />
        </span>)}
      {status.enabled && !ready && !status.blocked && status.phase !== 'uncertain' && !status.running && failed === undefined && (
        <button type="button" className={rs.lipSyncRetry} onClick={onRetry}>{t('replay.write.retry')}</button>
      )}
      {status.enabled && !ready && !status.blocked && status.phase !== 'uncertain' && <small>{t('replay.lipSync.hint')}</small>}
    </div>
  </div>;
}
