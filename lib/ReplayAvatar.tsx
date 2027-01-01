'use client';

import { useEffect, useRef, useState, type RefObject } from 'react';
import { avatarPollDelay, lipStep, type LipSyncStatus } from '@/lib/lipSync';
import type { AvatarMoment, PlayAvatar } from '@/lib/avatarMoments';
import { authFetch } from '@/lib/kloudSession';
import { useI18n } from '@/lib/i18n';
import s from '@/styles/Replay.module.css';

type AvatarMedia = { signedAt: number; appearances?: number[]; key: string; url: string; faces: Record<number, string>; enabled: boolean;
  /** Several speakers (board 36b): when each appears, and their pictures by avatar */
  moments?: PlayMoment[]; pictures?: Record<string, PlayAvatar> };
export type PlayMoment = Omit<AvatarMoment, 'key'> & { ref: string };

export function useWritingPortrait(recordingKey: string, writingId: string, wanted: boolean) {
  const [found, setFound] = useState<AvatarMedia>();
  const refreshNow = useRef<() => void>(() => {});
  const key = recordingKey + '/' + writingId;
  useEffect(() => {
    setFound(undefined);
    if (!wanted) return;
    const controller = new AbortController();
    let timer = 0;
    const endpoint = '/api/recordings/' + encodeURIComponent(recordingKey) + '/writing/portrait?writing=' + encodeURIComponent(writingId);
    let revision = 0;
    let checks = 0;
    async function refresh() {
      const request = ++revision;
      window.clearTimeout(timer);
      function schedule(status: LipSyncStatus | null) {
        if (controller.signal.aborted || revision !== request) return;
        if (status?.running) checks = 0;
        const delay = avatarPollDelay(status, checks++);
        if (delay) timer = window.setTimeout(refresh, delay);
      }
      try {
        const res = await authFetch(endpoint, { cache: 'no-store', signal: controller.signal });
        if (controller.signal.aborted || revision !== request) return;
        if (!res.ok) {
          if (res.status === 404) setFound(undefined);
          if (res.status >= 500 || res.status === 429) schedule(null);
          return;
        }
        if (res.status === 202) return schedule(null);
        const data: LipSyncStatus & { url?: string; moments?: PlayMoment[]; pictures?: Record<string, PlayAvatar> } = await res.json();
        if (controller.signal.aborted || revision !== request) return;
        if (data.url) {
          const url = data.url;
          // Polling renews signatures. Keep the media elements mounted for unchanged objects.
          const now = Date.now();
          setFound(prev => {
            const same = prev?.key === key && now - prev.signedAt < 50 * 60000 ? prev : undefined;
            const stable = (old: string | undefined, next: string) =>
              old && old.split('?')[0] === next.split('?')[0] ? old : next;
            const faces: Record<number, string> = {};
            for (const [i, src] of Object.entries(data.faces ?? {})) faces[+i] = stable(same?.faces[+i], src);
            const unchanged = same && Object.keys(same.faces).every(i => faces[+i] === same.faces[+i]);
            const pictures = data.pictures && Object.fromEntries(Object.entries(data.pictures).map(([ref, item]) =>
              [ref, { ...item, url: stable(same?.pictures?.[ref]?.url, item.url) }]));
            return {
              key, moments: data.moments, pictures, signedAt: same?.signedAt ?? now, appearances: data.appearances,
              url: unchanged ? stable(same.url, url) : url, faces, enabled: data.enabled !== false,
            };
          });
        }
        schedule(data.available === undefined ? null : data);
      } catch { schedule(null); }
    }
    refreshNow.current = () => { checks = 0; void refresh(); };
    const progress = (event: Event) => {
      if ((event as CustomEvent).detail === key) refreshNow.current();
    };
    const changed = (event: Event) => {
      if ((event as CustomEvent).detail === recordingKey) { setFound(undefined); refreshNow.current(); }
    };
    void refresh();
    window.addEventListener('avatar-progress', progress);
    window.addEventListener('avatar-edit', changed);
    return () => {
      refreshNow.current = () => {};
      window.removeEventListener('avatar-progress', progress);
      controller.abort();
      window.clearTimeout(timer);
      window.removeEventListener('avatar-edit', changed);
    };
  }, [recordingKey, writingId, key, wanted]);
  return { avatar: wanted && found?.key === key ? found : undefined, refreshAvatar: () => refreshNow.current() };
}

/** How long a jump in a talking video takes on this device, learnt from the last one. */
let jumpSeconds = 0.5;

/** Keeps a talking video in step with the narration it was made from. */
export function useTalkingVideo(face: string | undefined, nextFace: string | undefined, audio: RefObject<HTMLAudioElement | null> | undefined, holdLast = false) {
  const video = useRef<HTMLVideoElement>(null);
  const [ready, setReady] = useState<Set<string>>(new Set());
  const [broken, setBroken] = useState<string | null>(null);
  // The talking video covers only the opening seconds: once the narration passes its end, the photo shows again.
  const [over, setOver] = useState<string | null>(null);
  const talking = !!face && broken !== face && !!audio;
  // The video follows the narration: plays and pauses with it, matches its speed, and catches up after a seek.
  useEffect(() => {
    if (!talking) return;
    let frame = 0;
    let jumpedAt = 0;
    const follow = () => {
      const media = audio!.current;
      const clip = video.current;
      if (media && clip && clip.readyState >= 1 && !clip.seeking) {
        if (jumpedAt) {
          jumpSeconds = Math.min(3, (performance.now() - jumpedAt) / 1000);
          jumpedAt = 0;
        }
        const past = Number.isFinite(clip.duration) && clip.duration > 0 && media.currentTime >= clip.duration - 0.05;
        setOver(previous => past ? face! : previous === face ? null : previous);
        const run = !media.paused && !media.ended && media.readyState >= 3 && media.currentTime < (clip.duration || Infinity);
        const step = lipStep(media.currentTime, clip.currentTime, clip.duration, run, jumpSeconds * media.playbackRate);
        const speed = media.playbackRate * step.speed;
        if (clip.playbackRate !== speed) clip.playbackRate = speed;
        if (step.jump !== undefined) {
          clip.currentTime = step.jump;
          jumpedAt = performance.now();
        }
        if (run && !step.hold && clip.paused) void clip.play().catch(() => undefined);
        else if ((!run || step.hold) && !clip.paused) clip.pause();
      }
    };
    const tick = () => {
      follow();
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    // The narration's own events keep it in step too, where frames are not drawn (a hidden tab).
    const media = audio!.current;
    const active = video.current;
    const events = ['play', 'pause', 'seeked', 'ratechange', 'timeupdate', 'ended'] as const;
    events.forEach(name => media?.addEventListener(name, follow));
    return () => {
      cancelAnimationFrame(frame);
      active?.pause();
      events.forEach(name => media?.removeEventListener(name, follow));
    };
  }, [talking, face, audio]);
  const clips = [...new Set([face, nextFace])].filter((src): src is string => !!src && src !== broken);
  return {
    clips,
    /** Shows a clip only while it is loaded and still talking; the photo is under it. */
    clip: (src: string) => ({
      ref: src === face ? video : undefined, src, muted: true, playsInline: true, preload: 'auto' as const,
      style: { opacity: src === face && ready.has(src) && (holdLast || over !== src) ? 1 : 0 },
      onLoadedData: () => setReady(previous => new Set([face, nextFace].filter(
        (value): value is string => !!value && (value === src || previous.has(value))
      ))),
      onError: () => setBroken(src),
    }),
  };
}

/** The write's chosen portrait as AI Play's narrator (board 23). It moves only while the narration
 * speaks; on the cover it stands large beside the title; beside a topic page it sits in a rail. */
export function ReplayAvatar({ url, hidden, place, cover, speaking, face, nextFace, audio }: {
  url: string;
  hidden?: boolean;
  place: 'corner' | 'side';
  cover: boolean;
  speaking: boolean;
  /** Board 28: the narrator's talking video for this section, kept in step with `audio` */
  face?: string;
  nextFace?: string;
  audio?: RefObject<HTMLAudioElement | null>;
}) {
  const { t } = useI18n();
  const { clips, clip } = useTalkingVideo(face, nextFace, audio);
  return <>
    {!hidden && place === 'side' && !cover && <div className={s.avatarRail} aria-hidden="true" />}
    <div className={s.replayAvatar} style={hidden ? { display: 'none' } : undefined} data-place={place} data-cover={cover || undefined} data-speaking={speaking || undefined}>
      <span className={s.avatarFace}>
        <span className={s.avatarRing} aria-hidden="true" />
        <img src={url} alt={t('replay.avatar.portrait')} draggable={false} />
        {clips.map(src => <video key={src} className={s.avatarTalk} aria-hidden="true" poster={url} {...clip(src)} />)}
      </span>
      <span className={s.avatarPlate}>
        <span className={s.avatarBars} aria-hidden="true"><i /><i /><i /></span>
        {t('replay.avatar.narrator')}
      </span>
    </div>
  </>;
}
