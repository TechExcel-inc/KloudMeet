import { ConnectionQuality, Track, type Room } from 'livekit-client';
import { MIC_PUBLISH_RETRY_MS } from './roomConstants';

/** 发布麦克风，失败重试一次，返回是否真的在发声，供调用方校正 UI。 */
export async function publishMic(room: Room, allowed: () => boolean): Promise<boolean> {
  const lp = room.localParticipant;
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
    await lp.setMicrophoneEnabled(false).catch(console.warn);
    return false;
  }
  const pub = lp.getTrackPublication(Track.Source.Microphone);
  return Boolean(pub?.track && !pub.isMuted);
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
