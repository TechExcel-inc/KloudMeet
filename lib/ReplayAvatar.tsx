'use client';

import { useEffect, useState } from 'react';
import { authFetch } from '@/lib/kloudSession';
import { useI18n } from '@/lib/i18n';
import s from '@/styles/Replay.module.css';

/** The address of the portrait a write plays with, or null when it has none or it can't be loaded. */
export function useWritingPortrait(recordingKey: string, writingId: string, wanted: boolean): string | null {
  const [found, setFound] = useState<{ key: string; url: string | null } | null>(null);
  const key = recordingKey + '/' + writingId;
  useEffect(() => {
    if (!wanted || found?.key === key) return;
    const controller = new AbortController();
    authFetch(`/api/recordings/${encodeURIComponent(recordingKey)}/writing/portrait?writing=${encodeURIComponent(writingId)}`,
      { signal: controller.signal })
      .then(async res => (res.ok ? ((await res.json()) as { url?: unknown }).url : null))
      .then(url => setFound({ key, url: typeof url === 'string' ? url : null }))
      .catch(() => { if (!controller.signal.aborted) setFound({ key, url: null }); });
    return () => controller.abort();
  }, [recordingKey, writingId, key, wanted, found?.key]);
  return wanted && found?.key === key ? found.url : null;
}

/** The write's chosen portrait as AI Play's narrator (board 23). It moves only while the narration
 * speaks; on the cover it stands large beside the title; beside a topic page it sits in a rail. */
export function ReplayAvatar({ url, place, cover, speaking }: {
  url: string;
  place: 'corner' | 'side';
  cover: boolean;
  speaking: boolean;
}) {
  const { t } = useI18n();
  return <>
    {place === 'side' && !cover && <div className={s.avatarRail} aria-hidden="true" />}
    <div className={s.replayAvatar} data-place={place} data-cover={cover || undefined} data-speaking={speaking || undefined}>
      <span className={s.avatarFace}>
        <span className={s.avatarRing} aria-hidden="true" />
        <img src={url} alt={t('replay.avatar.portrait')} draggable={false} />
      </span>
      <span className={s.avatarPlate}>
        <span className={s.avatarBars} aria-hidden="true"><i /><i /><i /></span>
        {t('replay.avatar.narrator')}
      </span>
    </div>
  </>;
}
