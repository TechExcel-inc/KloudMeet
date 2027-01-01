'use client';

import { useEffect, useRef, useState, type RefObject } from 'react';
import type { PlayAvatar } from '@/lib/avatarMoments';
import { LEAD_IN, sayTokens } from '@/lib/ownVoice';
import type { PortraitUse } from '@/lib/portraits';
import { Framed } from '@/lib/AvatarPage';
import { useTalkingVideo } from '@/lib/ReplayAvatar';
import { loadTalkingClip, useTalkingClip } from '@/lib/talkingClip';
import { useI18n } from '@/lib/i18n';
import s from '@/styles/AvatarStage.module.css';

/** How long an avatar takes to go back to the speaker's name. */
export const LEAVE_SECONDS = 0.6;

/**
 * A speaker's avatar on AI Play's stage, in one of its three places (board 36b): a small window at the
 * top right, a half-screen overlay or split, or the whole frame. It grows out of the speaker's name,
 * and goes back there when the talking clip ends, so nobody is left frozen on the page. Both the photo and the clip show the whole
 * picture; `frames` says which part each place shows.
 */
export function AvatarStage({ avatar, use, beside, line, name, audio, face, still, waiting, leaving, holdLast, say }: {
  avatar: PlayAvatar;
  use: PortraitUse;
  beside?: boolean;
  line?: string;
  name?: string;
  audio: RefObject<HTMLAudioElement | null>;
  face?: string;
  /** Motion is off: no entrance */
  still: boolean;
  /** Loaded and in step with the voice, but not shown yet */
  waiting?: boolean;
  leaving?: boolean;
  holdLast?: boolean;
  /** The person's own words, lit as they are said */
  say?: { text: string; words: readonly number[] };
}) {
  const { t } = useI18n();
  const { clips, clip } = useTalkingVideo(useTalkingClip(face), undefined, audio, holdLast);
  const frame = avatar.frames[use];
  // The page stays until the picture is there, so a slow one never leaves half a frame empty.
  const [loaded, setLoaded] = useState('');
  const split = use === 'half' && beside && !!(line || say);
  return <div data-beside={split || undefined} className={s.stage} data-use={use} data-ready={loaded === avatar.url && !waiting || undefined} aria-hidden={waiting || undefined} data-still={still || undefined}
    data-leaving={leaving || undefined} data-say={say ? true : undefined}>
    {say && (use === 'full' || split) && <Said key={say.text} say={say} audio={audio} />}
    {split && !say && line && <strong className={s.words}>{line}</strong>}
    <div className={s.person}>
      <Framed frame={frame}><img src={avatar.url} alt={name ? t('replay.avatar.of', { name }) : t('replay.avatar.portrait')} draggable={false}
        onLoad={() => setLoaded(avatar.url)} /></Framed>
      {clips.map(src => <Clip key={src} frame={frame} props={clip(src)} />)}
    </div>
  </div>;
}

/** Their words, each lit when it is said. Reads the sound's own clock: playback state comes only a few times a second. */
function Said({ say, audio }: { say: { text: string; words: readonly number[] }; audio: RefObject<HTMLAudioElement | null> }) {
  const root = useRef<HTMLElement>(null);
  const tokens = sayTokens(say.text);
  useEffect(() => {
    let frame = 0;
    const tick = () => {
      const time = audio.current?.currentTime ?? 0;
      root.current?.querySelectorAll('span').forEach((word, i) => {
        const lit = time >= (i ? say.words[i - 1] ?? 0 : LEAD_IN);
        if (lit !== word.hasAttribute('data-lit')) word.toggleAttribute('data-lit', lit);
      });
      frame = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(frame);
  }, [say, audio]);
  return <strong ref={root} className={s.words} data-long={say.text.length > 110 || undefined}>
    <bdi>{tokens.map((token, i) => <span key={i}>{token}</span>)}</bdi>
  </strong>;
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
  useEffect(() => { if (clip) void loadTalkingClip(clip); }, [clip]);
  return null;
}
