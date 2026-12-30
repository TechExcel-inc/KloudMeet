import { ConnectionQuality, Track, type Room } from 'livekit-client';
import { MIC_PUBLISH_RETRY_MS } from './roomConstants';

/** Recover only while the original connection is current and the latest intent permits it. */
export async function publishMic(
  room: Room,
  current: () => boolean,
  wantsMic: () => boolean,
): Promise<boolean> {
  const lp = room.localParticipant;
  const allowed = () => current() && wantsMic() && lp.permissions?.canPublish !== false;
  if (!allowed()) return false;
  try {
    await lp.setMicrophoneEnabled(true);
  } catch (err) {
    console.warn('[KloudMeet] Mic publish failed, retrying once:', err);
    await new Promise((resolve) => setTimeout(resolve, MIC_PUBLISH_RETRY_MS));
    if (!allowed()) return false;
    await lp.setMicrophoneEnabled(true).catch((retryErr: Error) => {
      console.warn('[KloudMeet] Mic publish retry failed:', retryErr.message);
    });
  }
  if (!allowed()) {
    // A stale request must not mute a newer session. A real mute still takes precedence.
    if (!wantsMic()) await lp.setMicrophoneEnabled(false).catch(console.warn);
    return false;
  }
  const pub = lp.getTrackPublication(Track.Source.Microphone);
  return Boolean(pub?.track && !pub.isMuted && pub.track.mediaStreamTrack.readyState === 'live');
}

// Require sustained low quality and a longer recovery window to avoid oscillation.
export function qualityStreak(previous: number, quality: ConnectionQuality): number {
  if (quality === ConnectionQuality.Poor || quality === ConnectionQuality.Lost) {
    return Math.min(previous, 0) - 1;
  }
  if (quality === ConnectionQuality.Good || quality === ConnectionQuality.Excellent) {
    return Math.max(previous, 0) + 1;
  }
  return 0;
}

export function fallbackDevice(devices: MediaDeviceInfo[], kind: MediaDeviceKind, id?: string) {
  if (!id || id === 'default') return;
  const available = devices.filter((d) => d.kind === kind && d.deviceId);
  if (available.some((d) => d.deviceId === id)) return;
  return (available.find((d) => d.deviceId === 'default') ?? available[0])?.deviceId;
}
