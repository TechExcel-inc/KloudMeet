'use client';

import { useEffect, useRef, useState, type RefObject } from 'react';
import { lipDrift } from '@/lib/lipSync';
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
export function ReplayAvatar({ url, place, cover, speaking, face, audio }: {
  url: string;
  place: 'corner' | 'side';
  cover: boolean;
  speaking: boolean;
  /** Board 28: the narrator's talking video for this section, kept in step with `audio` */
  face?: string;
  audio?: RefObject<HTMLAudioElement | null>;
}) {
  const { t } = useI18n();
  const video = useRef<HTMLVideoElement>(null);
  const [broken, setBroken] = useState<string | null>(null);
  const talking = !!face && broken !== face && !!audio;
  // The video follows the narration: plays and pauses with it, matches its speed, and catches up after a seek.
  useEffect(() => {
    if (!talking) return;
    let frame = 0;
    const follow = () => {
      const media = audio!.current;
      const clip = video.current;
      if (media && clip && clip.readyState >= 1) {
        if (clip.playbackRate !== media.playbackRate) clip.playbackRate = media.playbackRate;
        const target = lipDrift(media.currentTime, clip.currentTime, clip.duration);
        if (target !== null) clip.currentTime = target;
        const run = !media.paused && !media.ended && media.currentTime < (clip.duration || Infinity);
        if (run && clip.paused) void clip.play().catch(() => undefined);
        else if (!run && !clip.paused) clip.pause();
      }
    };
    const tick = () => {
      follow();
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    // The narration's own events keep it in step too, where frames are not drawn (a hidden tab).
    const media = audio!.current;
    const events = ['play', 'pause', 'seeked', 'ratechange', 'timeupdate', 'ended'] as const;
    events.forEach(name => media?.addEventListener(name, follow));
    return () => {
      cancelAnimationFrame(frame);
      events.forEach(name => media?.removeEventListener(name, follow));
    };
  }, [talking, face, audio]);
  return <>
    {place === 'side' && !cover && <div className={s.avatarRail} aria-hidden="true" />}
    <div className={s.replayAvatar} data-place={place} data-cover={cover || undefined} data-speaking={speaking || undefined}>
      <span className={s.avatarFace}>
        <span className={s.avatarRing} aria-hidden="true" />
        <img src={url} alt={t('replay.avatar.portrait')} draggable={false} />
        {talking && <video ref={video} className={s.avatarTalk} src={face} muted playsInline preload="auto" aria-hidden="true"
          onError={() => setBroken(face!)} />}
      </span>
      <span className={s.avatarPlate}>
        <span className={s.avatarBars} aria-hidden="true"><i /><i /><i /></span>
        {t('replay.avatar.narrator')}
      </span>
    </div>
  </>;
}
