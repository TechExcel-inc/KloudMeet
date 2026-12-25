'use client';

import { useEffect, useState } from 'react';
import { useSpeakingParticipants, useTracks, VideoTrack } from '@livekit/components-react';
import { Track } from 'livekit-client';
import { activeCamera, type Scene } from './replayScenes';
import { isRecorderParticipant } from './recorderParticipant';
import { VoiceScene } from './VoiceScene';

export function RecorderStage({
  token,
  surface,
  title,
  paused,
}: {
  token: string | null;
  surface: 'screen' | 'document' | 'webcam';
  title?: string;
  paused: boolean;
}) {
  const tracks = useTracks([Track.Source.Camera], { onlySubscribed: true });
  const speakers = useSpeakingParticipants();
  const cameras = tracks.filter(
    (t) =>
      !isRecorderParticipant(t.participant) &&
      !t.publication.isMuted &&
      t.publication.track?.mediaStreamTrack.readyState === 'live',
  );
  const [last, setLast] = useState<string>();
  const candidate = activeCamera(
    cameras.map((t) => t.participant),
    last,
  )?.identity;
  useEffect(() => {
    if (candidate === last) return;
    // Ignore short interruptions. Keep the last live camera through pauses.
    const timer = setTimeout(() => setLast(candidate), 450);
    return () => clearTimeout(timer);
  }, [candidate, last]);
  const camera =
    cameras.find((t) => t.participant.identity === last) ??
    cameras.find((t) => t.participant.identity === candidate);
  const kind: Scene['kind'] = surface === 'webcam' ? (camera ? 'camera' : 'voice') : surface;
  useEffect(() => {
    if (!token || paused) return;
    void fetch('/api/recordings/scene', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token, kind, time: Date.now() }),
    }).catch(() => undefined);
  }, [kind, token, paused]);
  if (surface !== 'webcam' || paused) return null;
  return camera ? (
    <VideoTrack
      trackRef={camera}
      style={{ width: '100%', height: '100%', objectFit: 'contain', background: '#080a12' }}
    />
  ) : (
    <VoiceScene
      title={title || 'SiMeet'}
      speaker={speakers.find((p) => !isRecorderParticipant(p))?.name}
    />
  );
}
