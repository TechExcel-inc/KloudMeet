import React from 'react';
import {
  ConnectionQuality,
  ConnectionState,
  RoomEvent,
  LocalAudioTrack,
  Track,
  type Room,
} from 'livekit-client';
import { isToolbarMobileUserAgent } from '@/lib/useToolbarIsMobile';
import {
  MIC_REPUBLISH_MAX_COOLDOWN_TICKS,
  MIC_STALL_REPUBLISH_TICKS,
  MIC_STALL_RESTART_TICKS,
  MIC_WATCHDOG_MS,
} from './roomConstants';
import { publishMic } from './roomMedia';

interface MicWatchdogOptions {
  room: Room;
  /** 用户当前是否想开麦 */
  desiredMicRef: React.MutableRefObject<boolean>;
  /** 本人被主持人禁麦时为 true，此时不补发 */
  localMicRestrictedRef: React.MutableRefObject<boolean>;
  /** 应用层重连进行中时为 true，此时不巡检 */
  reconnectInFlightRef: React.MutableRefObject<boolean>;
  intentionalDisconnectRef: React.MutableRefObject<boolean>;
  setMicEnabled: React.Dispatch<React.SetStateAction<boolean>>;
}

/**
 * useMicWatchdog — 麦克风保活巡检
 *
 * 每隔 MIC_WATCHDOG_MS 检查一次本地麦克风：没发布就补发，轨道结束就重启。
 * 桌面端另看上行字节：长时间不涨先 restartTrack、再取消发布后重新发布。
 * 手机开了 DTX，安静时 bytesSent 不涨，不能当卡死。
 */
export function useMicWatchdog({
  room,
  desiredMicRef,
  localMicRestrictedRef,
  reconnectInFlightRef,
  intentionalDisconnectRef,
  setMicEnabled,
}: MicWatchdogOptions): void {
  // ── 麦克风保活：用户想开麦时，保证轨道已发布且真的在上行发包 ──
  // 覆盖：发布失败无人补发、设备被系统/其他应用占用（track muted / ended）、发送端卡死。
  React.useEffect(() => {
    let stalls = 0;
    let lastTrack: LocalAudioTrack | undefined;
    let lastMedia: MediaStreamTrack | undefined;
    let lastStream: string | undefined;
    let epoch = 0;
    let lastBytes = -1;
    let lastPackets = -1;
    let lastTimestamp = -1;
    let missing = 0;
    let failures = 0;
    let nextRestart = 0;
    let nextRepublish = 0;
    let cooldown = 0;
    let busy = false;
    let disposed = false;
    const current = () =>
      !disposed &&
      !intentionalDisconnectRef.current &&
      room.state === ConnectionState.Connected &&
      !reconnectInFlightRef.current;
    const wantsMic = () => desiredMicRef.current && !localMicRestrictedRef.current;
    const allowed = () => current() && wantsMic();

    const reset = () => {
      stalls = 0;
      lastTrack = undefined;
      lastMedia = undefined;
      lastStream = undefined;
      lastBytes = lastPackets = lastTimestamp = -1;
      missing = 0;
    };

    const republish = async (): Promise<void> => {
      const id = epoch;
      const ok = await publishMic(room, () => id === epoch && current(), wantsMic);
      if (id !== epoch || !allowed()) return;
      setMicEnabled(ok);
      failures = ok ? 0 : failures + 1;
      cooldown = Math.min(failures, MIC_REPUBLISH_MAX_COOLDOWN_TICKS);
      reset();
    };

    const tick = async (): Promise<void> => {
      if (busy) return;
      if (!allowed()) {
        reset();
        return;
      }
      if (cooldown > 0) {
        cooldown -= 1;
        return;
      }
      busy = true;
      const id = epoch;
      try {
        const lp = room.localParticipant;
        const pub = lp.getTrackPublication(Track.Source.Microphone);
        const track = pub?.track;
        // Let the SDK finish republishing after reconnect. Never undo an explicit mute.
        if (pub?.isMuted || track?.isUpstreamPaused || lp.permissions?.canPublish === false) {
          reset();
          return;
        }
        if (!pub || !(track instanceof LocalAudioTrack)) {
          if (lp.connectionQuality === ConnectionQuality.Lost) {
            missing = 0;
            return;
          }
          if (++missing >= 2) await republish();
          return;
        }
        const media = track.mediaStreamTrack;
        if (lastTrack !== track || lastMedia !== media || missing) reset();
        lastTrack = track;
        lastMedia = media;
        const captureLost = media.readyState === 'ended' || media.muted;
        if (
          !captureLost &&
          (!room.remoteParticipants.size ||
            lp.connectionQuality === ConnectionQuality.Lost ||
            lp.connectionQuality === ConnectionQuality.Poor ||
            (isToolbarMobileUserAgent() && lp.audioLevel < 0.02))
        ) {
          reset();
          return;
        }

        // A lost capture device and a stalled sender need different evidence.
        // Never restart on old stats, an SSRC counter reset, or silence with DTX.
        if (!captureLost) {
          const stats = await track.getSenderStats();
          if (
            id !== epoch ||
            !allowed() ||
            pub.track !== track ||
            pub.isMuted ||
            track.isUpstreamPaused ||
            track.mediaStreamTrack !== media ||
            lp.getTrackPublication(Track.Source.Microphone) !== pub
          )
            return;
          if (
            !stats ||
            stats.timestamp <= lastTimestamp ||
            stats.bytesSent == null ||
            stats.packetsSent == null
          ) {
            reset();
            return;
          }
          const frozen =
            stats.streamId === lastStream &&
            stats.timestamp - lastTimestamp <= MIC_WATCHDOG_MS * 2 &&
            stats.bytesSent === lastBytes &&
            stats.packetsSent === lastPackets;
          lastStream = stats.streamId;
          lastBytes = stats.bytesSent;
          lastPackets = stats.packetsSent;
          lastTimestamp = stats.timestamp;
          stalls = frozen ? stalls + 1 : 0;
          if (!frozen) failures = 0;
        } else {
          // LiveKit already attempts to replace a disconnected device on TrackEnded.
          stalls++;
        }
        if (stalls >= MIC_STALL_RESTART_TICKS && Date.now() >= nextRestart) {
          // Device churn can reset the stats baseline; it must not reset the cooldown.
          nextRestart = Date.now() + 30000;
          await track.restartTrack();
          // restartTrack replaces the underlying capture, not the sender. Keep the
          // stalled sender baseline so a failed recovery can escalate once.
          if (id === epoch && allowed() && pub.track === track && !pub.isMuted) {
            lastMedia = track.mediaStreamTrack;
          }
        } else if (
          stalls >= MIC_STALL_REPUBLISH_TICKS &&
          Date.now() >= nextRepublish &&
          !document.hidden &&
          (lp.connectionQuality === ConnectionQuality.Good ||
            lp.connectionQuality === ConnectionQuality.Excellent)
        ) {
          // Unpublishing forces SDP negotiation. Do not churn the transport during
          // loss, background suspension or repeated failures of the same device.
          nextRepublish = Date.now() + 60000;
          await lp.unpublishTrack(track);
          if (id === epoch && allowed() && !lp.getTrackPublication(Track.Source.Microphone))
            await republish();
        }
      } catch (err: unknown) {
        if (id !== epoch || !allowed()) return;
        cooldown = Math.min(++failures, MIC_REPUBLISH_MAX_COOLDOWN_TICKS);
        console.warn('[KloudMeet] Mic watchdog failed:', err instanceof Error ? err.message : err);
      } finally {
        busy = false;
      }
    };

    const id = window.setInterval(() => void tick(), MIC_WATCHDOG_MS);
    const wake = () => {
      epoch++;
      cooldown = 0;
      reset();
    };
    room.on(RoomEvent.ConnectionStateChanged, wake);
    window.addEventListener('pageshow', wake);
    navigator.mediaDevices?.addEventListener?.('devicechange', wake);
    return () => {
      disposed = true;
      room.off(RoomEvent.ConnectionStateChanged, wake);
      window.removeEventListener('pageshow', wake);
      navigator.mediaDevices?.removeEventListener?.('devicechange', wake);
      window.clearInterval(id);
    };
  }, [
    room,
    setMicEnabled,
    desiredMicRef,
    localMicRestrictedRef,
    reconnectInFlightRef,
    intentionalDisconnectRef,
  ]);
}
