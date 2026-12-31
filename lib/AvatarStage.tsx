'use client';

import { useEffect, useState, type RefObject } from 'react';
import type { PlayAvatar } from '@/lib/avatarMoments';
import type { PortraitUse } from '@/lib/portraits';
import { Framed } from '@/lib/AvatarPage';
import { useTalkingVideo } from '@/lib/ReplayAvatar';
import { useI18n } from '@/lib/i18n';
import s from '@/styles/AvatarStage.module.css';

/**
 * A speaker's avatar on AI Play's stage, in one of its three places (board 36b): a small window at the
 * top right, the right half beside one key sentence, or the whole frame. It comes and goes with the
 * talking clip, so nobody is left frozen on the page. Both the photo and the clip show the whole
 * picture; `frames` says which part each place shows.
 */
export function AvatarStage({ avatar, use, line, name, audio, face, still, waiting }: {
  avatar: PlayAvatar;
  use: PortraitUse;
  line?: string;
  name?: string;
  audio: RefObject<HTMLAudioElement | null>;
  face?: string;
  /** Motion is off: no entrance */
  still: boolean;
  /** Loaded and in step with the voice, but not shown yet */
  waiting?: boolean;
}) {
  const { t } = useI18n();
  const { clips, clip } = useTalkingVideo(face, undefined, audio);
  const frame = avatar.frames[use];
  // The page stays until the picture is there, so a slow one never leaves half a frame empty.
  const [loaded, setLoaded] = useState('');
  return <div className={s.stage} data-use={use} data-ready={loaded === avatar.url && !waiting || undefined} aria-hidden={waiting || undefined} data-still={still || undefined}>
    {use === 'half' && line && <strong className={s.words}>{line}</strong>}
    <div className={s.person}>
      <Framed frame={frame}><img src={avatar.url} alt={name ? t('replay.avatar.of', { name }) : t('replay.avatar.portrait')} draggable={false}
        onLoad={() => setLoaded(avatar.url)} /></Framed>
      {clips.map(src => <Clip key={src} frame={frame} props={clip(src)} />)}
    </div>
  </div>;
}

function Clip({ frame, props }: { frame: PlayAvatar['frames'][PortraitUse]; props: ReturnType<ReturnType<typeof useTalkingVideo>['clip']> }) {
  const { style, ...video } = props;
  return <span className={s.clip} style={style}><Framed frame={frame}><video aria-hidden="true" {...video} /></Framed></span>;
}

/** Loads the coming picture and clip ahead of time, so an appearance starts on its first word. */
export function AvatarPreload({ urls, clip }: { urls: readonly string[]; clip?: string }) {
  const key = urls.join(' ');
  useEffect(() => {
    for (const url of key ? key.split(' ') : []) new Image().src = url;
  }, [key]);
  return clip ? <video src={clip} preload="auto" muted hidden aria-hidden="true" /> : null;
}
