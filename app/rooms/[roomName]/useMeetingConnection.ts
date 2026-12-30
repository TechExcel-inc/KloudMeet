import React from 'react';
import { useRouter } from 'next/navigation';
import {
  ConnectionQuality,
  ConnectionState,
  DisconnectReason,
  RoomEvent,
  Track,
  type Participant,
  type Room,
  type RoomConnectOptions,
} from 'livekit-client';

import { handleKloudSessionExpired } from '@/lib/handleKloudSessionExpired';
import { appendKloudDeviceId } from '@/lib/kloudDeviceId';
import { authHeaders, connectionDetailsFetchInit } from '@/lib/kloudSession';
import { isMeetingEnded, setMeetingClosedNotice } from '@/lib/meetingClosedNotice';
import { isDbMeetingOwner } from '@/lib/meetingOwner';
import { classifyScreenShareFailure } from '@/lib/screenShareFailure';
import { replaceBrowserRoomUrl } from '@/lib/roomUrl';
import { isToolbarMobileUserAgent } from '@/lib/useToolbarIsMobile';
import {
  isLiveKitAuthError,
  isLiveKitParticipantTokenReusable,
  LIVEKIT_TOKEN_RENEW_MIN_DELAY_MS,
  msUntilLiveKitTokenRenew,
} from '@/lib/livekitToken';
import {
  classifyLiveKitFailure,
  isKloudSessionExpiredError,
  logSeriousLiveKitFailure,
} from '@/lib/livekitConnectionFailure';
import { useI18n } from '@/lib/i18n';
import type { ConnectionDetails } from '@/lib/types';
import type { ViewMode } from '@/lib/KloudMeetToolbar';
import {
  CONN_DETAILS_ENDPOINT,
  CONNECTION_DETAILS_TIMEOUT_MS,
  ENCRYPTION_ERROR_PREFIX,
  MEETING_CLOSED_ERROR,
  RECONNECT_FRESH_TOKEN_ATTEMPT,
  RECONNECT_MAX_DELAY_MS,
  RECONNECT_SERIOUS_LOG_EVERY,
  RECONNECT_WATCHDOG_MS,
  TOKEN_REFRESH_RETRY_MS,
} from './roomConstants';
import { publishMic } from './roomMedia';
import { appendJoinCredentials } from '@/lib/meetingAccessClient';
import { setRoomAuthToken } from '@/lib/roomAuth';

export interface MeetingConnectionOptions {
  room: Room;
  /** E2EE 密钥写完后才允许首次 connect */
  e2eeSetupComplete: boolean;
  connectOptions: RoomConnectOptions;
  connectionDetails: ConnectionDetails;
  region?: string;
  username: string;
  videoDeviceId?: string;
  audioDeviceId?: string;
  meetingOwnerMemberId?: string | null;
  desiredMicRef: React.MutableRefObject<boolean>;
  desiredCamRef: React.MutableRefObject<boolean>;
  localMicRestrictedRef: React.MutableRefObject<boolean>;
  localCamRestrictedRef: React.MutableRefObject<boolean>;

  endLocalScreenShareView: () => ViewMode | null;
  setActiveView: React.Dispatch<React.SetStateAction<ViewMode>>;
  setScreenShareActive: React.Dispatch<React.SetStateAction<boolean>>;
  setMicEnabled: React.Dispatch<React.SetStateAction<boolean>>;
  setShowMeetingReadyModal: React.Dispatch<React.SetStateAction<boolean>>;
}

export interface MeetingConnectionApi {
  shareInterrupted: boolean;
  dismissShareInterrupted: () => void;
  connectError: string | null;
  setConnectError: React.Dispatch<React.SetStateAction<string | null>>;
  meetingEndedByHost: boolean;
  evictedByDuplicateSession: boolean;
  removedFromMeeting: boolean;
  reconnectInFlightRef: React.MutableRefObject<boolean>;
  connectionDetailsRef: React.MutableRefObject<ConnectionDetails>;
  screenShareRestorePendingRef: React.MutableRefObject<boolean>;
  hostEndedHandledRef: React.MutableRefObject<boolean>;
  intentionalDisconnectRef: React.MutableRefObject<boolean>;
  duplicateSessionHandledRef: React.MutableRefObject<boolean>;
  setEvictedByDuplicateSession: React.Dispatch<React.SetStateAction<boolean>>;
  hostEndedRedirectTimerRef: React.MutableRefObject<ReturnType<typeof setTimeout> | null>;
  markIntentionalDisconnect: () => void;
  clearActiveKloudRoom: () => void;
  handleClosedByHostExit: () => void;
  handleRemovedFromMeeting: () => void;
  rejoinAfterDuplicateSession: () => void;
  /** 连接错误弹窗上的「重新入会」 */
  rejoinManually: () => void;
  handleError: (error: Error) => void;
  showScreenShareFailureToast: (error: unknown, restore?: boolean) => void;
}

/**
 * useMeetingConnection — 入会、断线重连、后台换票与连接错误态
 *
 * 首次 E2EE 就绪后发起连接；失败无限重试（1s 起步翻倍，封顶 5s + 抖动）。
 * 被移出 / 被顶号 / 会议结束 / 登录失效进入终止态，不再自动重连。
 */
export function useMeetingConnection({
  room,
  e2eeSetupComplete,
  connectOptions,
  connectionDetails,
  region,
  username,
  videoDeviceId,
  audioDeviceId,
  meetingOwnerMemberId,
  desiredMicRef,
  desiredCamRef,
  localMicRestrictedRef,
  localCamRestrictedRef,

  endLocalScreenShareView,
  setActiveView,
  setScreenShareActive,
  setMicEnabled,
  setShowMeetingReadyModal,
}: MeetingConnectionOptions): MeetingConnectionApi {
  const { t } = useI18n();
  const tRef = React.useRef(t);
  tRef.current = t;
  const router = useRouter();

  const [shareInterrupted, setShareInterrupted] = React.useState(false);
  const generation = React.useRef(0);
  const pendingStatus = React.useRef<AbortController | null>(null);
  const pendingTicket = React.useRef<AbortController | null>(null);
  const connectAttemptedRef = React.useRef(false);
  /** 当前连续失败轮次，连上后清零；决定退避时长与是否换票 */
  const reconnectAttemptRef = React.useRef(0);
  // Separate short-lived successes from failed joins. Only repeated hard drops
  // need a cooldown. The first drop still gets an immediate recovery attempt.
  const lastJoinAt = React.useRef<number | null>(null);
  const shortSessions = React.useRef(0);
  const retryAfter = React.useRef(0);
  const reconnectTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  /** 同一时刻只允许一个 connect 尝试 */
  const reconnectInFlightRef = React.useRef(false);
  /** 下一轮必须换新票（上次 JWT 被拒 / 被顶号后重新接管） */
  const reconnectFreshRef = React.useRef(false);
  /** 终止状态：主动离开、会议结束、登录失效等，不再自动重连 */
  const intentionalDisconnectRef = React.useRef(false);
  const hasConnectedOnceRef = React.useRef(false);
  const connectionDetailsRef = React.useRef(connectionDetails);
  React.useEffect(() => {
    connectionDetailsRef.current = connectionDetails;
    // In-room API calls (captions, transcripts, summary) prove room membership with this JWT
    setRoomAuthToken(connectionDetails?.participantToken);
  }, [connectionDetails]);
  React.useEffect(() => () => setRoomAuthToken(null), []);
  const connectOptionsRef = React.useRef(connectOptions);
  React.useEffect(() => {
    connectOptionsRef.current = connectOptions;
  }, [connectOptions]);
  const [connectError, setConnectError] = React.useState<string | null>(null);
  const [meetingEndedByHost, setMeetingEndedByHost] = React.useState(false);
  const [evictedByDuplicateSession, setEvictedByDuplicateSession] = React.useState(false);
  const [removedFromMeeting, setRemovedFromMeeting] = React.useState(false);
  const duplicateSessionHandledRef = React.useRef(false);
  const removedFromMeetingHandledRef = React.useRef(false);
  const hostEndedHandledRef = React.useRef(false);
  const hostEndedRedirectTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  /** Last LiveKit DisconnectReason name for serious-failure RCA logs. */
  const lastDisconnectReasonRef = React.useRef<string | undefined>(undefined);
  /**
   * Local screen share was active — restore after reconnect.
   * Set on publish; cleared on intentional stop or after restore attempt.
   */
  const screenShareRestorePendingRef = React.useRef(false);
  /** Coalesce concurrent /api/connection-details calls (avoids self-revoking JWTs). */
  const refreshConnectionDetailsInFlightRef = React.useRef<Promise<ConnectionDetails> | null>(null);

  const clearActiveKloudRoom = React.useCallback(() => {
    try {
      sessionStorage.removeItem('activeKloudRoom');
    } catch {
      /* ignore */
    }
  }, []);

  const clearReconnectTimer = React.useCallback(() => {
    if (!reconnectTimerRef.current) return;
    clearTimeout(reconnectTimerRef.current);
    reconnectTimerRef.current = null;
  }, []);

  const refreshConnectionDetails = React.useCallback(async (): Promise<ConnectionDetails> => {
    if (refreshConnectionDetailsInFlightRef.current) {
      return refreshConnectionDetailsInFlightRef.current;
    }

    const controller = new AbortController();
    pendingTicket.current = controller;
    const timeout = setTimeout(() => controller.abort(), CONNECTION_DETAILS_TIMEOUT_MS);
    const run = (async (): Promise<ConnectionDetails> => {
      const participantName = connectionDetailsRef.current.participantName || username || 'Guest';
      const url = new URL(CONN_DETAILS_ENDPOINT, window.location.origin);
      url.searchParams.append('roomName', connectionDetailsRef.current.roomName);
      url.searchParams.append('participantName', participantName);
      appendKloudDeviceId(url);
      // An attendee's invite link / the recorder bot's token: reconnects are checked like the first join.
      appendJoinCredentials(url);
      if (region) {
        url.searchParams.append('region', region);
      }

      const response = await fetch(
        url.toString(),
        connectionDetailsFetchInit({ cache: 'no-store', signal: controller.signal }),
      );
      if (controller.signal.aborted || intentionalDisconnectRef.current)
        throw new Error('Cancelled');
      if (response.status === 401) {
        handleKloudSessionExpired();
        throw new Error('Session expired');
      }
      if (response.status === 403 || response.status === 404) {
        const closed = new Error(`Meeting closed (${response.status}): ${await response.text()}`);
        closed.name = MEETING_CLOSED_ERROR;
        throw closed;
      }
      if (!response.ok) {
        throw new Error(
          `Could not refresh connection details (${response.status}): ${await response.text()}`,
        );
      }

      const fresh = (await response.json()) as ConnectionDetails;
      if (controller.signal.aborted || intentionalDisconnectRef.current)
        throw new Error('Cancelled');
      connectionDetailsRef.current = fresh;
      setRoomAuthToken(fresh.participantToken);
      return fresh;
    })();

    refreshConnectionDetailsInFlightRef.current = run;
    try {
      return await run;
    } finally {
      clearTimeout(timeout);
      if (pendingTicket.current === controller) pendingTicket.current = null;
      if (refreshConnectionDetailsInFlightRef.current === run) {
        refreshConnectionDetailsInFlightRef.current = null;
      }
    }
  }, [region, username]);

  /**
   * Prefer the current LiveKit JWT when it is still reusable.
   * Mint a new ticket only when forced (auth/revoked/renew) or when expiry is near.
   */
  const ensureConnectionDetails = React.useCallback(
    async (opts?: { forceRefresh?: boolean }): Promise<ConnectionDetails> => {
      const current = connectionDetailsRef.current;
      if (
        !opts?.forceRefresh &&
        current?.participantToken &&
        isLiveKitParticipantTokenReusable(current.participantToken)
      ) {
        return current;
      }
      if (opts?.forceRefresh && current) {
        connectionDetailsRef.current = { ...current, participantToken: '' };
      }
      return refreshConnectionDetails();
    },
    [refreshConnectionDetails],
  );

  const showScreenShareFailureToast = React.useCallback((error: unknown, restore = false) => {
    const failure = classifyScreenShareFailure(error);
    if (!failure || typeof document === 'undefined') return;
    const reason =
      failure.kind === 'unknown'
        ? failure.detail || tRef.current('meeting.screenShareReason.unknownFallback')
        : tRef.current(`meeting.screenShareReason.${failure.kind}`);
    const toastEl = document.createElement('div');
    toastEl.textContent = tRef.current(
      restore ? 'meeting.screenShareRestoreFailedReason' : 'meeting.screenShareFailed',
      { reason },
    );
    toastEl.style.cssText =
      'position:fixed;bottom:100px;left:50%;transform:translateX(-50%);background:rgba(239,68,68,0.95);color:#fff;padding:10px 20px;border-radius:8px;font-size:13px;z-index:99999;pointer-events:none;max-width:82vw;text-align:center;';
    document.body.appendChild(toastEl);
    setTimeout(() => toastEl.remove(), 4500);
  }, []);

  const checkShare = React.useCallback(() => {
    if (!screenShareRestorePendingRef.current || room.localParticipant.isScreenShareEnabled) return;
    screenShareRestorePendingRef.current = false;
    setScreenShareActive(false);
    void window.electronAPI?.clearShareTarget?.();
    const restored = endLocalScreenShareView();
    if (restored) setActiveView(restored);
    if (!isToolbarMobileUserAgent()) setShareInterrupted(true);
  }, [room, endLocalScreenShareView, setActiveView, setScreenShareActive]);

  React.useEffect(() => {
    room.on(RoomEvent.Reconnected, checkShare);
    return () => {
      room.off(RoomEvent.Reconnected, checkShare);
    };
  }, [room, checkShare]);

  const restoreLocalMediaAfterReconnect = React.useCallback(
    async (current: () => boolean) => {
      checkShare();
      try {
        const devices = await Promise.race([
          navigator.mediaDevices.enumerateDevices(),
          new Promise<MediaDeviceInfo[]>((resolve) => setTimeout(() => resolve([]), 600)),
        ]);
        if (!current()) return;
        const videoIds = new Set(
          devices.filter((d) => d.kind === 'videoinput').map((d) => d.deviceId),
        );
        const audioIds = new Set(
          devices.filter((d) => d.kind === 'audioinput').map((d) => d.deviceId),
        );
        const wantedVideo = videoDeviceId;
        if (videoIds.size && wantedVideo && !videoIds.has(wantedVideo)) {
          room.options.videoCaptureDefaults = {
            ...room.options.videoCaptureDefaults,
            deviceId: undefined,
          };
        }
        const wantedAudio = audioDeviceId;
        if (audioIds.size && wantedAudio && !audioIds.has(wantedAudio)) {
          room.options.audioCaptureDefaults = {
            ...room.options.audioCaptureDefaults,
            deviceId: undefined,
          };
        }
      } catch {
        /* proceed with defaults */
      }
      if (!current()) return;
      const wantsMic = () => desiredMicRef.current && !localMicRestrictedRef.current;
      const lp = room.localParticipant;
      if (wantsMic()) {
        void publishMic(room, current, wantsMic)
          .then((ok) => {
            if (current() && wantsMic()) setMicEnabled(ok);
          })
          .catch(console.warn);
      } else {
        void lp.setMicrophoneEnabled(false).catch(console.warn);
      }
      const wantsCamera = () =>
        current() && desiredCamRef.current && !localCamRestrictedRef.current;
      void lp
        .setCameraEnabled(wantsCamera())
        .then(() => {
          if (current() && !wantsCamera() && lp.isCameraEnabled) return lp.setCameraEnabled(false);
        })
        .catch(console.warn);
    },
    [
      videoDeviceId,
      audioDeviceId,
      room,
      checkShare,
      desiredCamRef,
      desiredMicRef,
      localCamRestrictedRef,
      localMicRestrictedRef,
      setMicEnabled,
    ],
  );

  const markIntentionalDisconnect = React.useCallback(() => {
    intentionalDisconnectRef.current = true;
    pendingStatus.current?.abort();
    pendingTicket.current?.abort();
    clearReconnectTimer();
    if (hostEndedRedirectTimerRef.current) {
      clearTimeout(hostEndedRedirectTimerRef.current);
      hostEndedRedirectTimerRef.current = null;
    }
  }, [clearReconnectTimer]);

  const handleClosedByHostExit = React.useCallback(() => {
    if (hostEndedHandledRef.current) return;
    pendingStatus.current?.abort();
    pendingTicket.current?.abort();
    if (isDbMeetingOwner(meetingOwnerMemberId, room.localParticipant.metadata)) {
      hostEndedHandledRef.current = true;
      intentionalDisconnectRef.current = true;
      return;
    }
    hostEndedHandledRef.current = true;
    intentionalDisconnectRef.current = true;

    clearReconnectTimer();
    setConnectError(null);
    reconnectAttemptRef.current = 0;

    setMeetingClosedNotice(t('meeting.closedByHostToast'));
    setMeetingEndedByHost(true);
    clearActiveKloudRoom();
    try {
      localStorage.removeItem('activeMeetingId');
      localStorage.removeItem('activeMeetingStartedAt');
    } catch {
      /* ignore */
    }

    if (room.state !== ConnectionState.Disconnected) {
      room.disconnect().catch(console.error);
    }

    if (hostEndedRedirectTimerRef.current) {
      clearTimeout(hostEndedRedirectTimerRef.current);
    }
    hostEndedRedirectTimerRef.current = setTimeout(() => {
      router.push('/');
    }, 2200);
  }, [room, router, t, meetingOwnerMemberId, clearActiveKloudRoom, clearReconnectTimer]);

  /** Host/co-host 将本端移出会议 */
  const handleRemovedFromMeeting = React.useCallback(() => {
    if (removedFromMeetingHandledRef.current) return;
    removedFromMeetingHandledRef.current = true;
    pendingStatus.current?.abort();
    pendingTicket.current?.abort();
    intentionalDisconnectRef.current = true;

    clearReconnectTimer();
    setConnectError(null);
    setRemovedFromMeeting(true);
    clearActiveKloudRoom();
    try {
      localStorage.removeItem('activeMeetingId');
      localStorage.removeItem('activeMeetingStartedAt');
    } catch {
      /* ignore */
    }

    if (room.state !== ConnectionState.Disconnected) {
      room.disconnect().catch(console.error);
    }

    setTimeout(() => {
      router.push('/');
    }, 2500);
  }, [room, router, clearActiveKloudRoom, clearReconnectTimer]);

  /** 下一轮退避：1s 起步翻倍，叠加 ±20% 抖动，避免多人同时断网后同一时刻挤进服务端 */
  const computeBackoffMs = React.useCallback((attempt: number): number => {
    const base = Math.min(RECONNECT_MAX_DELAY_MS, 1000 * 2 ** Math.max(0, attempt - 1));
    return Math.round(base * (0.8 + Math.random() * 0.4));
  }, []);

  const mountedRef = React.useRef(true);
  React.useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const isReconnectBlocked = React.useCallback(
    (): boolean =>
      !mountedRef.current ||
      intentionalDisconnectRef.current ||
      duplicateSessionHandledRef.current ||
      removedFromMeetingHandledRef.current,
    [],
  );

  const handleFirstConnected = React.useCallback(() => {
    const rn = connectionDetails.roomName;
    replaceBrowserRoomUrl(rn);

    const isMeetingOwner = isDbMeetingOwner(meetingOwnerMemberId, room.localParticipant.metadata);
    const wasRefresh =
      typeof window !== 'undefined' &&
      sessionStorage.getItem('activeKloudRoom') ===
        window.location.pathname.split('/').filter(Boolean).pop();
    if (isMeetingOwner && !wasRefresh) {
      setShowMeetingReadyModal(true);
    }

    const canAutoCopyMeetingUrl =
      typeof window !== 'undefined' &&
      typeof document !== 'undefined' &&
      typeof navigator !== 'undefined' &&
      !!navigator.clipboard &&
      document.hasFocus();
    if (canAutoCopyMeetingUrl) {
      navigator.clipboard.writeText(window.location.href).catch((error: unknown) => {
        if (!(error instanceof Error) || error.name !== 'NotAllowedError') {
          console.warn('Failed to auto-copy meeting URL:', error);
        }
      });
    }

    if (isMeetingOwner) {
      fetch(`/api/meetings/${rn}`, {
        method: 'PUT',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ actualStartedAt: new Date().toISOString() }),
      }).catch((e) => console.warn('[meeting start fallback] failed', e));
    }
  }, [connectionDetails.roomName, meetingOwnerMemberId, room, setShowMeetingReadyModal]);

  const scheduleReconnectRef = React.useRef<(opts?: { immediate?: boolean }) => void>(
    () => undefined,
  );

  /**
   * runReconnect — 执行一次连接尝试（首次入会与断线重连共用）
   *
   * 失败后自动排下一轮，不设次数上限，直到连上或进入终止状态。
   * 已入会后的重连会先确认会议未结束，避免 LiveKit 自动重建已结束的房间。
   */
  const runReconnect = React.useCallback(async (): Promise<void> => {
    if (reconnectInFlightRef.current || isReconnectBlocked()) return;
    if (room.state !== ConnectionState.Disconnected) return;
    // A first join while offline also needs the online event to wake it up.
    connectAttemptedRef.current = true;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return;
    }

    const id = generation.current;
    const current = () => id === generation.current && !isReconnectBlocked();
    const connected = () => current() && room.state === ConnectionState.Connected;
    reconnectInFlightRef.current = true;
    clearReconnectTimer();
    const attempt = reconnectAttemptRef.current + 1;
    reconnectAttemptRef.current = attempt;
    const firstConnect = !hasConnectedOnceRef.current;

    try {
      const roomName = connectionDetailsRef.current?.roomName;
      if (!firstConnect && roomName) {
        const status = new AbortController();
        pendingStatus.current = status;
        const ended = await isMeetingEnded(
          roomName,
          connectionDetailsRef.current?.meetingId,
          status.signal,
        );
        if (pendingStatus.current === status) pendingStatus.current = null;
        if (!current()) return;
        if (ended === null) reconnectFreshRef.current = true;
        if (ended) {
          if (!isDbMeetingOwner(meetingOwnerMemberId, room.localParticipant.metadata)) {
            handleClosedByHostExit();
            return;
          }
          reconnectFreshRef.current = true;
        }
      }
      if (isReconnectBlocked()) return;

      const forceRefresh = reconnectFreshRef.current || attempt >= RECONNECT_FRESH_TOKEN_ATTEMPT;
      const cd = await ensureConnectionDetails({ forceRefresh });
      // A late status/ticket response must not race an SDK-owned recovery.
      if (!current() || room.state !== ConnectionState.Disconnected) return;
      await room.connect(cd.serverUrl, cd.participantToken, connectOptionsRef.current);
      if (!current()) {
        if (intentionalDisconnectRef.current || !mountedRef.current) await room.disconnect();
        return;
      }

      // Disconnected can fire before connect() settles. The in-flight guard suppresses
      // that event's retry, so let the finally block schedule it once.
      if (!connected()) return;
      lastJoinAt.current = Date.now();
      retryAfter.current = 0;
      reconnectAttemptRef.current = 0;
      reconnectFreshRef.current = false;
      if (firstConnect) handleFirstConnected();
      hasConnectedOnceRef.current = true;
      setConnectError(null);
      try {
        const rn = connectionDetailsRef.current.roomName;
        if (rn) sessionStorage.setItem('activeKloudRoom', rn);
      } catch {
        /* ignore */
      }
      if (attempt > 1 || !firstConnect) {
        console.warn(`[KloudMeet] LiveKit connected after ${attempt} attempt(s)`);
      }
      void restoreLocalMediaAfterReconnect(connected).catch(console.warn);
      return;
    } catch (err: unknown) {
      if (!current()) return;
      const error = err instanceof Error ? err : new Error(String(err));
      if (isKloudSessionExpiredError(error)) {
        intentionalDisconnectRef.current = true;
        return;
      }
      if (error.name === MEETING_CLOSED_ERROR) {
        handleClosedByHostExit();
        intentionalDisconnectRef.current = true;
        return;
      }
      if (isLiveKitAuthError(error)) {
        reconnectFreshRef.current = true;
      }
      console.warn(`[KloudMeet] LiveKit connect attempt ${attempt} failed:`, error.message);
      if (attempt % RECONNECT_SERIOUS_LOG_EVERY === 0) {
        logSeriousLiveKitFailure({
          phase: 'recovery',
          attempt,
          maxAttempts: 0,
          roomName: connectionDetailsRef.current?.roomName,
          roomState: room.state,
          disconnectReason: lastDisconnectReasonRef.current,
          authFail: isLiveKitAuthError(error),
          failureKind: classifyLiveKitFailure(error),
          participantToken: connectionDetailsRef.current?.participantToken,
          error,
          extra: { firstConnect },
        });
      }
    } finally {
      if (id === generation.current) {
        reconnectInFlightRef.current = false;
        if (room.state === ConnectionState.Disconnected) scheduleReconnectRef.current();
      }
    }
  }, [
    clearReconnectTimer,
    ensureConnectionDetails,
    handleClosedByHostExit,
    handleFirstConnected,
    isReconnectBlocked,
    meetingOwnerMemberId,
    restoreLocalMediaAfterReconnect,
    room,
  ]);

  /**
   * scheduleReconnect — 排下一轮重连（已连接 / 连接中 / 已有尝试在进行时忽略）
   *
   * @param opts.immediate  立即尝试（断线瞬间、网络恢复、标签页回到前台），会顶掉正在等待的退避
   */
  const scheduleReconnect = React.useCallback(
    (opts?: { immediate?: boolean }) => {
      if (isReconnectBlocked()) return;
      if (room.state !== ConnectionState.Disconnected) return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      if (reconnectInFlightRef.current) return;
      if (reconnectTimerRef.current) {
        if (!opts?.immediate) return;
        clearReconnectTimer();
      }
      const delay = Math.max(
        retryAfter.current - Date.now(),
        opts?.immediate ? 0 : computeBackoffMs(reconnectAttemptRef.current + 1),
      );
      reconnectTimerRef.current = setTimeout(() => {
        reconnectTimerRef.current = null;
        void runReconnect();
      }, delay);
    },
    [clearReconnectTimer, computeBackoffMs, isReconnectBlocked, room, runReconnect],
  );
  scheduleReconnectRef.current = scheduleReconnect;

  React.useEffect(() => {
    if (!e2eeSetupComplete || connectAttemptedRef.current) return;
    if (room.state !== ConnectionState.Disconnected) {
      console.warn('[LiveKit] Room already connected, skipping connect()');
      return;
    }
    void runReconnect();
  }, [e2eeSetupComplete, room, runReconnect]);

  React.useEffect(() => {
    const session = generation;
    return () => {
      session.current++;
      pendingStatus.current?.abort();
      pendingTicket.current?.abort();
      refreshConnectionDetailsInFlightRef.current = null;
      reconnectInFlightRef.current = false;
      connectAttemptedRef.current = false;
      if (reconnectTimerRef.current) {
        clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
      if (hostEndedRedirectTimerRef.current) clearTimeout(hostEndedRedirectTimerRef.current);
      if (room.state !== ConnectionState.Disconnected) {
        room.disconnect().catch(console.error);
        connectAttemptedRef.current = false;
      }
    };
  }, [room]);

  const handleError = React.useCallback((error: Error) => {
    if (isKloudSessionExpiredError(error)) {
      return;
    }
    if (
      error.name === 'NotAllowedError' ||
      error.message?.toLowerCase().includes('permission') ||
      error.message?.toLowerCase().includes('notallowed')
    ) {
      console.warn('User cancelled or denied media request:', error);
      return;
    }
    const DEVICE_ERRORS = [
      'notfounderror',
      'requested device',
      'device not found',
      'overconstrained',
      'notreadableerror',
      'could not start',
      'getusermedia',
      'enumeratedevices',
      'mediadevices',
      'cannot read properties of undefined',
    ];
    const msg = error?.message?.toLowerCase() ?? '';
    const name = error?.name?.toLowerCase() ?? '';
    if (DEVICE_ERRORS.some((k) => msg.includes(k) || name.includes(k))) {
      console.warn(
        '[KloudMeet] Media device unavailable, user may switch in settings:',
        error.message,
      );
      return;
    }
    console.warn('[KloudMeet] LiveKit error:', error.message);
    if (!connectAttemptedRef.current) return;
    scheduleReconnectRef.current();
  }, []);

  const handleEncryptionError = React.useCallback((error: Error) => {
    console.error('[KloudMeet] Encryption error:', error);
    setConnectError(`${ENCRYPTION_ERROR_PREFIX}${error.message}`);
  }, []);

  React.useEffect(() => {
    let recoveringSince: number | undefined;
    let lostSince: number | undefined;
    const onQuality = (quality: ConnectionQuality, participant: Participant) => {
      if (participant !== room.localParticipant) return;
      if (quality === ConnectionQuality.Lost) lostSince ??= Date.now();
      else lostSince = undefined;
    };
    const onSdkReconnect = () => {
      if (recoveringSince != null || intentionalDisconnectRef.current) return;
      recoveringSince = Date.now();
      clearReconnectTimer();
      console.warn('[KloudMeet] SDK media reconnect', {
        quality: room.localParticipant.connectionQuality,
        lostMs: lostSince == null ? undefined : recoveringSince - lostSince,
        online: navigator.onLine,
        connectedMs: lastJoinAt.current == null ? undefined : recoveringSince - lastJoinAt.current,
      });
    };
    const onSdkRecovered = () => {
      clearReconnectTimer();
      lostSince = undefined;
      if (recoveringSince != null) {
        console.info('[KloudMeet] SDK media restored in ms', Date.now() - recoveringSince);
        recoveringSince = undefined;
      }
    };
    const handleUnexpectedDisconnected = (reason?: DisconnectReason) => {
      if (room.state !== ConnectionState.Disconnected || intentionalDisconnectRef.current) return;
      recoveringSince = undefined;
      lostSince = undefined;
      lastDisconnectReasonRef.current = undefined;
      if (reason !== undefined && reason !== null) {
        lastDisconnectReasonRef.current = DisconnectReason[reason] ?? String(reason);
      }
      console.warn(
        '[KloudMeet] Disconnected. reason=',
        lastDisconnectReasonRef.current,
        'intentional=',
        intentionalDisconnectRef.current,
      );
      // The server deleted the room: the meeting was ended (by the host, or its time limit).
      // Reconnecting with the old token would make LiveKit create the room again.
      if (reason === DisconnectReason.ROOM_DELETED) {
        clearReconnectTimer();
        handleClosedByHostExit();
        return;
      }
      if (
        reason === DisconnectReason.PARTICIPANT_REMOVED ||
        reason === DisconnectReason.DUPLICATE_IDENTITY
      ) {
        intentionalDisconnectRef.current = true;
        pendingStatus.current?.abort();
        pendingTicket.current?.abort();
        clearReconnectTimer();
        clearActiveKloudRoom();
        try {
          localStorage.removeItem('activeMeetingId');
          localStorage.removeItem('activeMeetingStartedAt');
        } catch {
          /* ignore */
        }
        if (removedFromMeetingHandledRef.current) {
          setRemovedFromMeeting(true);
          setTimeout(() => router.push('/'), 2500);
          return;
        }
        duplicateSessionHandledRef.current = true;
        setEvictedByDuplicateSession(true);
        return;
      }
      if (reconnectInFlightRef.current) return; // connect rejection drives its own retry
      if (lastJoinAt.current != null) {
        const now = Date.now();
        shortSessions.current = now - lastJoinAt.current < 30_000 ? shortSessions.current + 1 : 0;
        lastJoinAt.current = null;
        if (shortSessions.current >= 2) {
          const delay = computeBackoffMs(shortSessions.current);
          retryAfter.current = now + delay;
          console.warn('[KloudMeet] Repeated short sessions, retry in ms', delay);
        }
      }
      generation.current++;
      scheduleReconnectRef.current({
        immediate: hasConnectedOnceRef.current && reconnectAttemptRef.current === 0,
      });
    };
    room.on(RoomEvent.ConnectionQualityChanged, onQuality);
    room.on(RoomEvent.Reconnecting, onSdkReconnect);
    room.on(RoomEvent.Reconnected, onSdkRecovered);
    room.on(RoomEvent.Disconnected, handleUnexpectedDisconnected);
    room.on(RoomEvent.EncryptionError, handleEncryptionError);
    room.on(RoomEvent.MediaDevicesError, handleError);
    return () => {
      room.off(RoomEvent.ConnectionQualityChanged, onQuality);
      room.off(RoomEvent.Reconnecting, onSdkReconnect);
      room.off(RoomEvent.Reconnected, onSdkRecovered);
      room.off(RoomEvent.Disconnected, handleUnexpectedDisconnected);
      room.off(RoomEvent.EncryptionError, handleEncryptionError);
      room.off(RoomEvent.MediaDevicesError, handleError);
    };
  }, [
    room,
    router,
    handleError,
    handleEncryptionError,
    clearActiveKloudRoom,
    computeBackoffMs,
    clearReconnectTimer,
    handleClosedByHostExit,
  ]);

  const rejoinAfterDuplicateSession = React.useCallback(() => {
    void (async () => {
      clearReconnectTimer();
      if (room.state !== ConnectionState.Disconnected) {
        await room.disconnect().catch(() => undefined);
      }
      duplicateSessionHandledRef.current = false;
      setEvictedByDuplicateSession(false);
      intentionalDisconnectRef.current = false;
      reconnectAttemptRef.current = 0;
      reconnectFreshRef.current = true;
      setConnectError(null);
      console.warn('[KloudMeet] Rejoin after session moved — taking over from this tab');
      await runReconnect();
    })();
  }, [clearReconnectTimer, room, runReconnect]);

  const rejoinManually = React.useCallback(() => {
    setConnectError(null);
    intentionalDisconnectRef.current = false;
    reconnectAttemptRef.current = 0;
    reconnectFreshRef.current = true;
    clearReconnectTimer();
    console.warn('[KloudMeet] Manual rejoin');
    void runReconnect();
  }, [clearReconnectTimer, runReconnect]);

  React.useEffect(() => {
    // A mute delivered while connected (including a server mute) must win
    // over automatic repair. Ignore teardown events during a reconnect.
    const onMuted = (pub: { source?: Track.Source }, participant: unknown) => {
      if (
        participant !== room.localParticipant ||
        room.state !== ConnectionState.Connected ||
        reconnectInFlightRef.current ||
        intentionalDisconnectRef.current
      )
        return;
      if (pub.source === Track.Source.Microphone) desiredMicRef.current = false;
      if (pub.source === Track.Source.Camera) desiredCamRef.current = false;
    };
    const onLocalPub = (pub: { source?: Track.Source }) => {
      if (pub.source === Track.Source.ScreenShare) {
        setShareInterrupted(false);
        screenShareRestorePendingRef.current = true;
      }
    };
    const onLocalUnpub = (pub: { source?: Track.Source }) => {
      if (pub.source !== Track.Source.ScreenShare) return;
      if (reconnectInFlightRef.current || intentionalDisconnectRef.current) {
        return;
      }
      if (room.state !== ConnectionState.Connected) {
        return;
      }
      screenShareRestorePendingRef.current = false;
    };
    room.on(RoomEvent.TrackMuted, onMuted);
    room.on(RoomEvent.LocalTrackPublished, onLocalPub);
    room.on(RoomEvent.LocalTrackUnpublished, onLocalUnpub);
    if (room.localParticipant.isScreenShareEnabled) {
      screenShareRestorePendingRef.current = true;
    }
    return () => {
      room.off(RoomEvent.TrackMuted, onMuted);
      room.off(RoomEvent.LocalTrackPublished, onLocalPub);
      room.off(RoomEvent.LocalTrackUnpublished, onLocalUnpub);
    };
  }, [room, desiredMicRef, desiredCamRef]);

  React.useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    let cancelled = false;

    const schedule = (delayMs?: number) => {
      if (timer) clearTimeout(timer);
      if (cancelled) return;
      const waitMs =
        delayMs ?? msUntilLiveKitTokenRenew(connectionDetailsRef.current.participantToken);
      if (waitMs == null) return;
      timer = setTimeout(
        () => {
          void refresh();
        },
        Math.max(waitMs, LIVEKIT_TOKEN_RENEW_MIN_DELAY_MS),
      );
    };

    const refresh = async (): Promise<void> => {
      if (cancelled || isReconnectBlocked()) return;
      try {
        await refreshConnectionDetails();
        schedule();
      } catch (err: unknown) {
        if (isKloudSessionExpiredError(err)) return;
        console.warn(
          '[KloudMeet] Background token refresh failed, retrying:',
          err instanceof Error ? err.message : err,
        );
        schedule(TOKEN_REFRESH_RETRY_MS);
      }
    };

    schedule();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [refreshConnectionDetails, isReconnectBlocked]);

  React.useEffect(() => {
    const kick = (immediate: boolean) => {
      if (!connectAttemptedRef.current) return;
      scheduleReconnectRef.current({ immediate });
    };
    const handleOnline = () => kick(true);
    const handleFocus = () => kick(false);
    const handleVisibility = () => {
      if (document.visibilityState !== 'visible') return;
      kick(false);
    };
    const watchdog = window.setInterval(() => kick(false), RECONNECT_WATCHDOG_MS);

    window.addEventListener('online', handleOnline);
    window.addEventListener('pageshow', handleOnline);
    window.addEventListener('focus', handleFocus);
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      window.clearInterval(watchdog);
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('pageshow', handleOnline);
      window.removeEventListener('focus', handleFocus);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, []);

  return {
    shareInterrupted,
    dismissShareInterrupted: () => setShareInterrupted(false),
    connectError,
    setConnectError,
    meetingEndedByHost,
    evictedByDuplicateSession,
    removedFromMeeting,
    reconnectInFlightRef,
    connectionDetailsRef,
    screenShareRestorePendingRef,
    hostEndedHandledRef,
    intentionalDisconnectRef,
    duplicateSessionHandledRef,
    setEvictedByDuplicateSession,
    hostEndedRedirectTimerRef,
    markIntentionalDisconnect,
    clearActiveKloudRoom,
    handleClosedByHostExit,
    handleRemovedFromMeeting,
    rejoinAfterDuplicateSession,
    rejoinManually,
    handleError,
    showScreenShareFailureToast,
  };
}
