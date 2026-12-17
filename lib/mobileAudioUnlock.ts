import type { Room } from 'livekit-client';

/** Only touch audio belonging to this room. Normal playback never needs another play(). */
export async function resumeRoomAudio(room: Room): Promise<boolean> {
  if (!room.canPlaybackAudio) {
    // Resume the SDK audio context inside the gesture that unlocks autoplay.
    try {
      await room.startAudio();
    } catch {
      return false;
    }
    return room.canPlaybackAudio;
  }

  const paused: HTMLMediaElement[] = [];
  for (const participant of room.remoteParticipants.values()) {
    for (const pub of participant.audioTrackPublications.values()) {
      if (!pub.isSubscribed || pub.isMuted || !pub.track) continue;
      for (const element of pub.track.attachedElements) {
        if (element.paused && !element.muted && element.srcObject) paused.push(element);
      }
    }
  }
  const results = await Promise.allSettled(paused.map((el) => el.play()));
  return (
    room.canPlaybackAudio &&
    !results.some(
      (result) => result.status === 'rejected' && result.reason?.name === 'NotAllowedError',
    )
  );
}
