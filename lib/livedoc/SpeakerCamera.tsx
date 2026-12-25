'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Move, Video, VideoOff } from 'lucide-react';
import { useI18n } from '../i18n';
import type { SpeakerCameraClip } from './cameraClips';
import s from './SpeakerCamera.module.css';

export type CameraClock = {
  seconds: number;
  rate: number;
  playing: boolean;
  speakerKey?: string | null;
};

export function SpeakerCamera({
  clip,
  ms,
  playing,
  rate,
  recordingId,
}: {
  clip?: SpeakerCameraClip;
  ms: number;
  playing: boolean;
  rate: number;
  recordingId: number;
}) {
  const { t } = useI18n();
  const key = 'km.replay.camera.' + recordingId;
  const [position, setPosition] = useState(() => {
    try {
      return Number(sessionStorage.getItem(key)) & 7;
    } catch {
      return 0;
    }
  });
  function change(next: number) {
    setPosition(next);
    try {
      sessionStorage.setItem(key, String(next));
    } catch {
      /* private window */
    }
  }

  const video = useRef<HTMLVideoElement>(null);
  const [visible, setVisible] = useState<string>();
  const hidden = position >= 4;
  const sync = useCallback(() => {
    const element = video.current;
    if (!element || !clip || hidden || element.readyState < 1) return;
    const target = Math.max(0, (ms - clip.startMs) / 1000);
    if (Number.isFinite(element.duration) && target >= element.duration) {
      element.pause();
      setVisible(undefined);
      return;
    }
    if (Math.abs(target - element.currentTime) > (playing ? 0.24 : 0.045) && !element.seeking) {
      element.currentTime = target;
    }
    element.playbackRate = Math.max(0.25, Math.min(4, rate || 1));
    if (!playing) element.pause();
    else if (element.paused) void element.play().catch(() => setVisible(undefined));
    if (element.readyState >= 2 && !element.seeking) setVisible(clip.url);
  }, [clip, hidden, ms, playing, rate]);
  useEffect(() => {
    setVisible(undefined);
  }, [clip?.url, hidden]);
  useEffect(sync, [sync]);

  if (!clip) return null;
  const corner = ['ne', 'se', 'sw', 'nw'][position % 4];
  const label = clip.name || t('replay.camera.speaker');
  if (hidden)
    return (
      <button
        type="button"
        className={s.restore}
        data-corner={corner}
        onClick={() => change(position - 4)}
        aria-label={t('replay.camera.show')}
        title={t('replay.camera.show')}
      >
        <Video size={17} />
      </button>
    );
  return (
    <div className={s.card} data-corner={corner} data-visible={visible === clip.url || undefined}>
      <video
        key={clip.url}
        ref={video}
        src={clip.url}
        playsInline
        muted
        disablePictureInPicture
        onLoadedMetadata={sync}
        onLoadedData={sync}
        onSeeked={sync}
        onError={() => setVisible(undefined)}
        onEnded={() => setVisible(undefined)}
        aria-label={label}
      />
      {clip.name && <span className={s.name}>{label}</span>}
      <div className={s.buttons}>
        <button
          type="button"
          onClick={() => change((position + 1) % 4)}
          aria-label={t('replay.camera.move')}
          title={t('replay.camera.move')}
        >
          <Move size={15} />
        </button>
        <button
          type="button"
          onClick={() => change(position + 4)}
          aria-label={t('replay.camera.hide')}
          title={t('replay.camera.hide')}
        >
          <VideoOff size={15} />
        </button>
      </div>
    </div>
  );
}
