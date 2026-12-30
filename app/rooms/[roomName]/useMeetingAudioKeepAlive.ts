import React from 'react';
import {
  ConnectionState,
  RoomEvent,
  Track,
  TrackPublication,
  type RemoteParticipant,
  type RemoteTrack,
  type RemoteTrackPublication,
  type Room,
} from 'livekit-client';
import { resumeRoomAudio } from '@/lib/mobileAudioUnlock';
import { isToolbarMobileUserAgent } from '@/lib/useToolbarIsMobile';
import { AUDIO_RESUBSCRIBE_DELAY_MS, AUDIO_RESUBSCRIBE_MAX_TRIES } from './roomConstants';

/** Keep a single playback recovery path for both the desktop and mobile renderers. */
export function useMeetingAudioKeepAlive(
  room: Room,
  setCanPlaybackAudio: React.Dispatch<React.SetStateAction<boolean>>,
  isRecorderBot: boolean,
): () => void {
  const resumeRef = React.useRef<() => void>(() => {});
  React.useEffect(() => {
    // The recorder may have intentionally muted every media element.
    if (isRecorderBot) return;
    let disposed = false;
    let blocked = !room.canPlaybackAudio;
    let checking = false;
    let attempt = 0;
    let deadline: number | undefined;
    let timer: number | undefined;
    const status = (allowed: boolean) => {
      blocked = !allowed;
      setCanPlaybackAudio(allowed);
    };
    status(room.canPlaybackAudio);

    const invalidate = () => {
      ++attempt;
      checking = false;
      window.clearTimeout(deadline);
    };
    const resume = () => {
      if (disposed || checking || document.hidden || room.state !== ConnectionState.Connected)
        return;
      checking = true;
      const id = ++attempt;
      // play() can remain pending across a background/foreground transition.
      // Let a later user gesture retry without accepting stale results.
      deadline = window.setTimeout(() => {
        if (id !== attempt) return;
        invalidate();
        blocked = true;
      }, 3000);
      void resumeRoomAudio(room)
        .then((ok) => {
          if (id === attempt && room.state === ConnectionState.Connected) status(ok);
        })
        .catch(console.warn)
        .finally(() => {
          if (id === attempt) invalidate();
        });
    };
    resumeRef.current = resume;
    const onGesture = () => {
      if (blocked || !room.canPlaybackAudio) resume();
    };
    const schedule = () => {
      // A page restore can fire focus, pageshow and visibilitychange together.
      if (timer !== undefined) return;
      timer = window.setTimeout(() => {
        timer = undefined;
        resume();
      }, 400);
    };
    const onAudio = (track: RemoteTrack) => {
      if (track.kind === Track.Kind.Audio) schedule();
    };
    const onUnmute = (pub: TrackPublication) => {
      if (!pub.isLocal && pub.kind === Track.Kind.Audio) schedule();
    };
    const onConnection = (state: ConnectionState) => {
      invalidate();
      window.clearTimeout(timer);
      timer = undefined;
      if (state === ConnectionState.Connected) schedule();
    };
    const onDevice = (kind: MediaDeviceKind) => {
      if (kind === 'audiooutput') schedule();
    };
    // A single element can pause without changing Room.canPlaybackAudio. Ignore
    // detached elements, explicit mutes and unrelated audio elsewhere on the page.
    let lastPauseCheck = -Infinity;
    const onPause = (event: Event) => {
      const el = event.target;
      if (
        !(el instanceof HTMLAudioElement) ||
        !el.srcObject ||
        el.muted ||
        !el.paused ||
        document.hidden ||
        room.state !== ConnectionState.Connected ||
        performance.now() - lastPauseCheck < 3000
      )
        return;
      for (const participant of room.remoteParticipants.values()) {
        for (const pub of participant.audioTrackPublications.values()) {
          if (!pub.isSubscribed || pub.isMuted || !pub.track?.attachedElements.includes(el))
            continue;
          lastPauseCheck = performance.now();
          schedule();
          return;
        }
      }
    };
    room.on(RoomEvent.ConnectionStateChanged, onConnection);
    room.on(RoomEvent.TrackUnmuted, onUnmute);
    room.on(RoomEvent.ActiveDeviceChanged, onDevice);
    room.on(RoomEvent.TrackSubscribed, onAudio);
    room.on(RoomEvent.AudioPlaybackStatusChanged, status);
    document.addEventListener('pause', onPause, true);
    document.addEventListener('visibilitychange', schedule);
    window.addEventListener('pageshow', schedule);
    window.addEventListener('focus', schedule);
    const gestures = ['pointerdown', 'keydown', 'click'] as const;
    gestures.forEach((event) => document.addEventListener(event, onGesture, true));
    if (room.state === ConnectionState.Connected) schedule();
    return () => {
      disposed = true;
      invalidate();
      resumeRef.current = () => {};
      window.clearTimeout(timer);
      room.off(RoomEvent.ConnectionStateChanged, onConnection);
      room.off(RoomEvent.TrackUnmuted, onUnmute);
      room.off(RoomEvent.ActiveDeviceChanged, onDevice);
      room.off(RoomEvent.TrackSubscribed, onAudio);
      room.off(RoomEvent.AudioPlaybackStatusChanged, status);
      document.removeEventListener('pause', onPause, true);
      document.removeEventListener('visibilitychange', schedule);
      window.removeEventListener('pageshow', schedule);
      window.removeEventListener('focus', schedule);
      gestures.forEach((event) => document.removeEventListener(event, onGesture, true));
    };
  }, [room, setCanPlaybackAudio, isRecorderBot]);

  // 两端均对失败的音频订阅做有限重试。
  React.useEffect(() => {
    const tries = new Map<string, number>();
    const timers = new Map<string, number>();

    const handleSubscriptionFailed = (trackSid: string, participant: RemoteParticipant) => {
      const pub = participant.audioTrackPublications.get(trackSid);
      if (
        !pub?.isDesired ||
        pub.isSubscribed ||
        pub.permissionStatus === TrackPublication.PermissionStatus.NotAllowed
      )
        return;
      if (timers.has(trackSid)) return;
      const tried = tries.get(trackSid) ?? 0;
      if (tried >= AUDIO_RESUBSCRIBE_MAX_TRIES) return;
      tries.set(trackSid, tried + 1);

      timers.set(
        trackSid,
        window.setTimeout(() => {
          timers.delete(trackSid);
          if (room.state !== ConnectionState.Connected) return;
          const target = participant.audioTrackPublications.get(trackSid);
          if (
            target !== pub ||
            !target.isDesired ||
            target.isSubscribed ||
            target.permissionStatus === TrackPublication.PermissionStatus.NotAllowed ||
            room.remoteParticipants.get(participant.identity) !== participant
          )
            return;
          console.warn('[KloudMeet] Re-subscribing failed remote audio:', participant.identity);
          target.setSubscribed(true);
        }, AUDIO_RESUBSCRIBE_DELAY_MS),
      );
    };

    const handleSubscribed = (_track: RemoteTrack, publication: RemoteTrackPublication) => {
      tries.delete(publication.trackSid);
      window.clearTimeout(timers.get(publication.trackSid));
      timers.delete(publication.trackSid);
    };

    room.on(RoomEvent.TrackSubscriptionFailed, handleSubscriptionFailed);
    room.on(RoomEvent.TrackSubscribed, handleSubscribed);
    return () => {
      room.off(RoomEvent.TrackSubscriptionFailed, handleSubscriptionFailed);
      room.off(RoomEvent.TrackSubscribed, handleSubscribed);
      timers.forEach((id) => window.clearTimeout(id));
      timers.clear();
      tries.clear();
    };
  }, [room]);

  // ── Wake Lock: 防止手机息屏中断音频 ──
  // 在支持 Wake Lock API 的浏览器上，保持屏幕唤醒以避免
  // AudioContext 被系统挂起。如果 Wake Lock 被释放（如切后台），
  // 页面恢复可见时自动重新获取。
  React.useEffect(() => {
    let wakeLock: WakeLockSentinel | null = null;
    let cancelled = false;

    const requestWakeLock = async () => {
      if (cancelled || !('wakeLock' in navigator)) return;
      try {
        wakeLock = await navigator.wakeLock.request('screen');
        wakeLock.addEventListener('release', () => {
          console.log('[KloudMeet] Wake Lock released');
        });
        console.log('[KloudMeet] Wake Lock acquired');
      } catch (e) {
        console.warn('[KloudMeet] Wake Lock request failed:', e);
      }
    };

    // 页面恢复可见时重新获取 Wake Lock（iOS Safari / Android Chrome 切后台后会自动释放）
    const handleVisibilityForWakeLock = () => {
      if (document.visibilityState === 'visible') {
        requestWakeLock();
      }
    };

    requestWakeLock();
    document.addEventListener('visibilitychange', handleVisibilityForWakeLock);

    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', handleVisibilityForWakeLock);
      if (wakeLock) {
        wakeLock.release().catch(() => {});
      }
    };
  }, []);

  // ── 静音音频保活：防止移动端息屏时挂起 WebRTC ──
  // iOS Safari / Android Chrome / 各类 WebView 在息屏后会暂停页面中所有音频。
  // 通过在一个隐藏的 <audio> 元素中循环播放极短的静音音频，
  // 可以保持浏览器的音频会话处于激活状态，从而让 WebRTC 的音频流持续工作。
  React.useEffect(() => {
    if (!isToolbarMobileUserAgent()) return;

    // 1秒静音 WAV：44字节 WAV 头 + 8000个零采样（8kHz mono 8-bit, ~1 秒）
    // 用 base64 data URL 避免额外文件请求
    const createSilentWav = (): string => {
      const sampleRate = 8000;
      const numSamples = sampleRate; // 1 second
      const bitsPerSample = 8;
      const numChannels = 1;
      const byteRate = sampleRate * numChannels * (bitsPerSample / 8);
      const blockAlign = numChannels * (bitsPerSample / 8);
      const dataSize = numSamples * numChannels * (bitsPerSample / 8);
      const headerSize = 44;
      const buffer = new ArrayBuffer(headerSize + dataSize);
      const view = new DataView(buffer);

      // RIFF header
      const writeString = (offset: number, str: string) => {
        for (let i = 0; i < str.length; i++) {
          view.setUint8(offset + i, str.charCodeAt(i));
        }
      };
      writeString(0, 'RIFF');
      view.setUint32(4, 36 + dataSize, true);
      writeString(8, 'WAVE');
      writeString(12, 'fmt ');
      view.setUint32(16, 16, true); // chunk size
      view.setUint16(20, 1, true); // PCM
      view.setUint16(22, numChannels, true);
      view.setUint32(24, sampleRate, true);
      view.setUint32(28, byteRate, true);
      view.setUint16(32, blockAlign, true);
      view.setUint16(34, bitsPerSample, true);
      writeString(36, 'data');
      view.setUint32(40, dataSize, true);

      // 静音数据（8-bit PCM 的静音值是 128）
      for (let i = 0; i < dataSize; i++) {
        view.setUint8(headerSize + i, 128);
      }

      // 转 base64
      const bytes = new Uint8Array(buffer);
      let binary = '';
      for (let i = 0; i < bytes.length; i++) {
        binary += String.fromCharCode(bytes[i]);
      }
      return 'data:audio/wav;base64,' + btoa(binary);
    };

    // Reuse one element even when several gestures arrive before play() settles.
    const audio = new Audio(createSilentWav());
    audio.loop = true;
    audio.volume = 0.01;
    audio.setAttribute('playsinline', 'true');
    audio.setAttribute('webkit-playsinline', 'true');
    const startKeepAlive = () => {
      if (audio.paused && !document.hidden) void audio.play().catch(() => null);
    };

    // 进入会议后立即尝试播放（此时已有用户交互，一般不会被阻止）
    startKeepAlive();

    // 移动端可能多次拦截：每次用户交互都重试，直到成功
    document.addEventListener('click', startKeepAlive, true);
    document.addEventListener('touchstart', startKeepAlive, true);
    document.addEventListener('visibilitychange', startKeepAlive);
    window.addEventListener('pageshow', startKeepAlive);

    return () => {
      document.removeEventListener('click', startKeepAlive, true);
      document.removeEventListener('touchstart', startKeepAlive, true);
      document.removeEventListener('visibilitychange', startKeepAlive);
      window.removeEventListener('pageshow', startKeepAlive);
      audio.pause();
      audio.removeAttribute('src');
    };
  }, []);

  return React.useCallback(() => resumeRef.current(), []);
}
