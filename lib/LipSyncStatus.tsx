'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { authFetch } from '@/lib/kloudSession';
import { useI18n } from '@/lib/i18n';
import { judgeFaces } from '@/lib/portraitFace';
import { lipSyncAvailable, writingPortraitFaces } from '@/lib/portraitFace.client';
import { avatarPollDelay, estimatedLipSyncPercent, presenterStatus, type LipSyncStatus } from '@/lib/lipSync';
import rs from '@/styles/Replay.module.css';

// Saving the write queues generation on its server. Clients only refresh playback and status.
export function notifyAvatarEdit(recording: string, selected: string) {
  window.dispatchEvent(new CustomEvent('avatar-edit', { detail: recording }));
  window.dispatchEvent(new CustomEvent('narration-edit', { detail: { recording, selected } }));
}

export function useLipSync(recordingKey: string, target?: {
  writingId: string; portraitRef: string; prechecked: boolean; voice?: string; editRevision?: number;
}) {
  const { writingId, portraitRef, prechecked, voice, editRevision } = target ?? {};
  const [result, setResult] = useState<{ key: string; status: LipSyncStatus }>();
  const timer = useRef(0);
  const again = useRef<() => void>(() => undefined);
  const base = writingId && `/api/recordings/${encodeURIComponent(recordingKey)}/writing/lipsync?write=${encodeURIComponent(writingId)}`;
  // Never offer a previous edition's retry action while the new status is loading.
  const key = JSON.stringify([base, portraitRef, voice, editRevision]);
  const [checked, setChecked] = useState<{ base: string; portraitRef?: string; url: string }>();
  const url = checked && checked.base === base && checked.portraitRef === portraitRef ? checked.url : base;
  useEffect(() => {
    setChecked(undefined);
    if (!base || !writingId) return;
    let live = true;
    void (async () => {
      let face = '';
      if (portraitRef && !prechecked && await lipSyncAvailable() && live) {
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
  const submitting = useRef(new Set<string>());
  const [pending, setPending] = useState<string>();
  const accepted = useRef<string>();
  const load = useCallback(async () => {
    if (!url) return;
    window.clearTimeout(timer.current);
    const request = ++revision.current;
    const response = await authFetch(url, { cache: 'no-store' }).catch(() => null);
    let next: LipSyncStatus | null = response?.ok && response.status !== 202
      ? await response.json().catch(() => null) : null;
    if (request !== revision.current) return;
    window.clearTimeout(timer.current);
    if (next && !next.available) setResult(undefined);
    if (next?.available) {
      if (next.done > 0 && completed.current !== next.done) {
        window.dispatchEvent(new CustomEvent('avatar-progress', { detail: recordingKey + '/' + writingId }));
      }
      completed.current = next.done;
      if (next.running) checks.current = 0;
      const observed = next;
      next = presenterStatus(observed, checks.current, accepted.current === key);
      if (accepted.current === key && (observed.running || !next.running)) accepted.current = undefined;
      setResult({ key, status: next });
    }
    if (response && [401, 403, 404].includes(response.status)) {
      setResult(undefined);
      return;
    }
    const delay = avatarPollDelay(next, checks.current++);
    if (delay) timer.current = window.setTimeout(() => again.current(), delay);
  }, [url, recordingKey, writingId, key]);
  again.current = () => void load();
  useEffect(() => {
    setResult(undefined);
    checks.current = 0;
    completed.current = undefined;
    if (!url) return;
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
      revision.current += 1;
      window.removeEventListener('avatar-edit', changed);
      window.clearTimeout(timer.current);
    };
  }, [load, recordingKey, url]);
  // Only the mounted panel reads status. A mutation may finish after switching writes.
  async function request(force: boolean) {
    if (!url || submitting.current.has(key)) return;
    submitting.current.add(key);
    setPending(key);
    try {
      const response = await authFetch(force ? url : url + '&retry=1', force ? {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ force: true }),
      } : { method: 'POST' }).catch(() => null);
      if (response?.ok) {
        accepted.current = key;
        setResult(old => old?.key === key ? { key, status: { ...old.status, running: true, blocked: false } } : old);
      }
      window.dispatchEvent(new CustomEvent('avatar-edit', { detail: recordingKey }));
    } finally {
      submitting.current.delete(key);
      setPending(previous => previous === key ? undefined : previous);
    }
  }
  const status = result?.key === key ? result.status : undefined;
  return {
    status: status && pending === key ? { ...status, running: true, blocked: false } : status,
    retry: () => void request(false), force: () => void request(true),
  };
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

export function LipSyncLine({ status, onRetry, onChangePhoto, onForce }: {
  status: LipSyncStatus; onRetry: () => void; onChangePhoto: () => void; onForce: () => void;
}) {
  const { t } = useI18n();
  if (!status.available || !status.enabled || (!status.blocked && status.done >= status.total)) return null;
  const preparing = status.running && !status.blocked && status.phase !== 'uncertain';
  return <div className={rs.presenterNotice} role="status" data-error={!preparing}>
    {status.blocked ? <>
      {t('replay.lipSync.blocked', { reason: status.face ? t('portraits.face.reason.' + status.face.verdict) : '' })}
      <button type="button" className={rs.lipSyncRetry} onClick={onChangePhoto}>{t('replay.lipSync.changePhoto')}</button>
      <button type="button" className={rs.lipSyncRetry} onClick={onForce}>{t('replay.lipSync.anyway')}</button>
    </> : status.phase === 'uncertain' ? t('replay.lipSync.uncertain') : preparing ? <>
      <span className={rs.writingProgressOrb} aria-hidden="true" />
      {t('replay.write.preparingPresenter')}
    </> : <>
      {t('replay.write.presenterUnavailable')}
      <button type="button" className={rs.lipSyncRetry} onClick={onRetry}>{t('replay.write.retry')}</button>
    </>}
  </div>;
}
