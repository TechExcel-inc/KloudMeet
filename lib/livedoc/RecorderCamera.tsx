'use client';

import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useRoomContext } from '@livekit/components-react';
import { RoomEvent, type RemoteVideoTrack } from 'livekit-client';
import { NOTES_FINISH_TOPIC } from '../liveNotes';
import { CAMERA_CLIP_MS, CAMERA_MAX_BYTES } from './cameraClips';

/**
 * The recorder already receives the active speaker's camera. Record short, independently
 * seekable, video-only clips. The meeting file remains the backup if LiveDoc is unavailable.
 */
export function RecorderCamera({
  track,
  token,
  identity,
}: {
  track: RemoteVideoTrack;
  token: string;
  identity: string;
}) {
  const room = useRoomContext();
  const video = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const preview = video.current;
    if (!preview || typeof MediaRecorder === 'undefined') return;
    const mimeType = ['video/mp4;codecs=avc1.42E01E', 'video/webm;codecs=vp8'].find((type) =>
      MediaRecorder.isTypeSupported(type),
    );
    if (!mimeType) return;
    const source = track.mediaStreamTrack;
    const stream = new MediaStream([source]);
    let stopClip: (() => void) | undefined;
    let timer: number | undefined;
    let stopped = false;

    const record = () => {
      if (stopped || stopClip || source.readyState !== 'live' || track.isMuted) return;
      try {
        const recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 320_000 });
        const start = Date.now();
        let end: number | undefined;
        const close = () => {
          end = Date.now();
          if (recorder.state !== 'inactive') recorder.stop();
          stopClip = undefined;
        };
        recorder.ondataavailable = ({ data }) => {
          const until = end ?? Date.now();
          if (!data.size || data.size > CAMERA_MAX_BYTES || until - start < 300) return;
          void fetch('/api/recordings/speaker-camera', {
            method: 'POST',
            headers: {
              Authorization: 'Bearer ' + token,
              'Content-Type': mimeType.split(';')[0],
              'X-Camera-Identity': encodeURIComponent(identity),
              'X-Start-Ms': String(start),
              'X-End-Ms': String(until),
            },
            body: data,
            signal: AbortSignal.timeout(15000),
          })
            .then((res) => {
              if (!res.ok) console.warn('[recorder] camera clip unavailable', res.status);
            })
            .catch(() => console.warn('[recorder] camera clip upload failed'));
        };
        recorder.start();
        stopClip = close;
        timer = window.setTimeout(() => {
          close();
          record();
        }, CAMERA_CLIP_MS);
      } catch {
        // Unsupported encoders must never disrupt the document or meeting audio.
        console.warn('[recorder] camera encoder unavailable');
      }
    };
    const finish = () => {
      stopped = true;
      window.clearTimeout(timer);
      stopClip?.();
    };
    const onData = (_data: Uint8Array, sender?: unknown, _kind?: unknown, topic?: string) => {
      if (!sender && topic === NOTES_FINISH_TOPIC) finish();
    };
    room.on(RoomEvent.DataReceived, onData);
    preview.addEventListener('playing', record);
    track.attach(preview);
    if (preview.readyState >= 2) record();
    return () => {
      finish();
      room.off(RoomEvent.DataReceived, onData);
      preview.removeEventListener('playing', record);
      track.detach(preview);
    };
  }, [track, token, identity, room]);

  // LiveKit's adaptive subscription needs an in-viewport target. The transparent
  // target never appears in the recorded document or the presenter's window.
  return createPortal(
    <video
      ref={video}
      autoPlay
      playsInline
      muted
      aria-hidden="true"
      style={{
        position: 'fixed',
        left: 0,
        top: 0,
        width: 320,
        height: 180,
        opacity: 0,
        pointerEvents: 'none',
      }}
    />,
    document.body,
  );
}
