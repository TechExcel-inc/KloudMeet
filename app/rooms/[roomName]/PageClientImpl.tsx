'use client';

import React from 'react';
import { CompanySettingsModal } from '@/lib/CompanySettingsModal';
import { decodePassphrase } from '@/lib/client-utils';
import { DebugMode } from '@/lib/Debug';
import { KeyboardShortcuts } from '@/lib/KeyboardShortcuts';
import { RecordingIndicator } from '@/lib/RecordingIndicator';
import { SettingsMenu } from '@/lib/SettingsMenu';
import { KloudMeetToolbar, ViewMode, buildInviteLinkForClipboard } from '@/lib/KloudMeetToolbar';
import { HelpModal } from '@/lib/HelpModal';
import { UserAvatarMenu } from '@/lib/UserAvatarMenu';
import { SystemSettingsModal } from '@/lib/SystemSettingsModal';
import { MyProfileModal } from '@/lib/MyProfileModal';
import { PrejoinMeetingShareLink } from '@/lib/PrejoinMeetingShareLink';
import { PrejoinPersonalRoomCheckbox } from '@/lib/PrejoinPersonalRoomCheckbox';
import { PrejoinAttendeeShareCheckbox } from '@/lib/PrejoinAttendeeShareCheckbox';
import { PrejoinAccessLevelSelect, type AccessLevel } from '@/lib/PrejoinAccessLevelSelect';
import {
  AccessRefusedPage,
  AccessSignInCard,
  AccessWaitingCard,
  HostNotStartedCard,
  PrivateInviteBox,
  type InviteChip,
} from '@/lib/MeetingAccessCards';
import {
  appendJoinCredentials,
  cancelKnock,
  fetchMeetingAccess,
  pollKnock,
  rememberInviteFromUrl,
  sendKnock,
  signInHref,
  type MeetingAccessState,
} from '@/lib/meetingAccessClient';
import { KloudPreJoin } from '@/lib/KloudPreJoin';
import type { AuthUser } from '@/app/home/types';
import { AnnotationCanvas } from '@/lib/AnnotationCanvas';
import { RemoteControlOverlay, RemoteControlRequest } from '@/lib/RemoteControlOverlay';
import { useCaptions } from '@/lib/RtasrHelper/useCaptions';
import { CaptionsOverlay } from '@/lib/RtasrHelper/CaptionsOverlay';
import { useIsDesktop } from '@/lib/useIsDesktop';
import { isToolbarMobileUserAgent } from '@/lib/useToolbarIsMobile';
import { ConnectionDetails } from '@/lib/types';
import { useI18n, LOCALE_OPTIONS } from '@/lib/i18n';
import {
  formatChatMessageLinks,
  LocalUserChoices,
  RoomContext,
  VideoConference,
  VideoTrack,
  useTracks,
  ParticipantTile,
  RoomAudioRenderer,
  ConnectionStateToast,
  TrackMutedIndicator,
  useIsSpeaking,
} from '@livekit/components-react';
import {
  ExternalE2EEKeyProvider,
  RoomOptions,
  VideoCodec,
  VideoPresets,
  Room,
  DeviceUnsupportedError,
  RoomConnectOptions,
  RoomEvent,
  ConnectionState,
  RemoteParticipant,
  Participant,
  TrackPublishDefaults,
  VideoCaptureOptions,
  ScreenShareCaptureOptions,
  Track,
  DataPacket_Kind,
} from 'livekit-client';
import { useSearchParams } from 'next/navigation';
import dynamic from 'next/dynamic';
import Image from 'next/image';
import Link from 'next/link';
import {
  ArrowLeft,
  Check,
  ChevronDown,
  CircleHelp,
  Globe,
  Info,
  Monitor,
  Moon,
  Sun,
} from 'lucide-react';
import { useSetupE2EE } from '@/lib/useSetupE2EE';
import { useLowCPUOptimizer } from '@/lib/usePerfomanceOptimiser';
import { getInitials } from '@/lib/getInitials';
import { useDesktopAppLaunch } from '@/lib/useDesktopAppLaunch';
import { handleKloudSessionExpired } from '@/lib/handleKloudSessionExpired';
import { VideoConferenceComponent } from './VideoConferenceComponent';
import { connectionDetailsFetchInit, authHeaders, authFetch, getKloudSessionBearer } from '@/lib/kloudSession';
import { ActiveMeetingConflictModal } from '@/lib/ActiveMeetingConflictModal';
import { endMeetingByHost, markActiveRoomForDirectJoin, type ActiveMeetingInfo } from '@/lib/meetingStartGuard';
import { fetchPersonalRoomResolve, getResolvedLiveRoomName } from '@/lib/personalRoomResolveClient';
import { isCurrentUserMeetingCreator } from '@/lib/meetingOwner';
import { fetchWithTimeout } from '@/lib/fetchWithTimeout';
import { RoomEntryLoading } from '@/lib/RoomEntryLoading';
import ParticipantNetwork from '@/lib/ParticipantNetwork';
import prejoinStyles from '@/styles/PreJoin.module.css';
import {
  PREJOIN_ORIGINAL_ROOM_SESSION_KEY,
  cancelAbandonedInstantMeeting,
  createInstantMeetingRoom,
  readPrejoinPersonalRoomEnabled,
  readPrejoinPersonalRoomPreference,
} from '@/lib/prejoinPersonalRoom';
import { SCREEN_SHARE_CAPTURE } from './roomConstants';
import { replaceBrowserRoomUrl } from '@/lib/roomUrl';
import { appendKloudDeviceId } from '@/lib/kloudDeviceId';
import {
  LK_USER_CHOICES_KEY,
  normalizeCaptureDeviceId,
  patchStoredUserMediaChoices,
  readStoredUserMediaChoices,
} from '@/lib/userMediaChoices';

const CONN_DETAILS_ENDPOINT =
  process.env.NEXT_PUBLIC_CONN_DETAILS_ENDPOINT ?? '/api/connection-details';

function stopStream(stream: MediaStream): void {
  stream.getTracks().forEach((track) => track.stop());
}

/** 权限框一直不回来时，加入不能卡死。到点就继续，迟到的授权仍会关掉临时轨道。 */
function finishWithin(work: Promise<void>, ms: number): Promise<void> {
  return new Promise((resolve) => {
    const timer = window.setTimeout(resolve, ms);
    void work.then(() => {
      window.clearTimeout(timer);
      resolve();
    });
  });
}

/**
 * 在点击「加入」的这一下向系统要设备。iOS 过了第一个 await 就不再认这次点击。
 * 麦克风单独申请：和摄像头绑在一起时，摄像头失败会把麦克风权限一并拒绝。
 */
function primeMobileCapture(audio: boolean, video: boolean): Promise<void> {
  if (!isToolbarMobileUserAgent() || (!audio && !video)) return Promise.resolve();
  const ask = navigator.mediaDevices?.getUserMedia?.bind(navigator.mediaDevices);
  if (!ask) return Promise.resolve();
  const mic = audio ? ask({ audio: true }).then(stopStream).catch(() => undefined) : Promise.resolve();
  const cam = video ? ask({ video: true }).then(stopStream).catch(() => undefined) : Promise.resolve();
  return Promise.all([mic, cam]).then(() => undefined);
}

/** 领票失败再试一次。手机网络抖一下时，电脑那种一次成功的路径在这里会先断掉。 */
async function fetchJoinTicket(url: string): Promise<Response> {
  let last: unknown;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const resp = await fetchWithTimeout(url, connectionDetailsFetchInit(), 30_000);
      if (resp.status < 500 || attempt === 1) return resp;
    } catch (err) {
      last = err;
      if (attempt === 1) throw err;
    }
    await new Promise((resolve) => window.setTimeout(resolve, 1000));
  }
  throw last instanceof Error ? last : new Error('Network error');
}

const SHOW_SETTINGS_MENU = process.env.NEXT_PUBLIC_SHOW_SETTINGS_MENU == 'true';

export function PageClientImpl(props: {
  roomName: string;
  region?: string;
  hq: boolean;
  codec: VideoCodec;
}) {
  const { openDesktopEntry, desktopLaunchModal } = useDesktopAppLaunch();
  const searchParams = useSearchParams();
  const isBot = searchParams?.get('isBot') === 'true';
  // An attendee's own link (?invite=): kept for this tab before the address bar is cleaned.
  const inviteCapturedRef = React.useRef(false);
  if (!inviteCapturedRef.current && typeof window !== 'undefined') {
    inviteCapturedRef.current = true;
    rememberInviteFromUrl();
  }

  const [preJoinChoices, setPreJoinChoices] = React.useState<LocalUserChoices | undefined>(
    undefined,
  );

  const [prejoinReady, setPrejoinReady] = React.useState(false);
  const [joinBusy, setJoinBusy] = React.useState(false);
  const joinLockRef = React.useRef(false);
  const [resolveReady, setResolveReady] = React.useState(false);
  const [entryLoadError, setEntryLoadError] = React.useState<string | null>(null);
  const [resolveEpoch, setResolveEpoch] = React.useState(0);
  /** 个人房入口解析出的真实会场；非 null 时访客一次 Join 直连该 room */
  const [resolvedLiveRoom, setResolvedLiveRoom] = React.useState<string | null>(null);
  /** 地址栏 / PreJoin 当前生效会议号（replaceState 后与 Next 路由 props.roomName 可能不同）。 */
  const [effectiveRoomName, setEffectiveRoomName] = React.useState(props.roomName);
  const routeRoomName = props.roomName;

  React.useEffect(() => {
    try {
      const base = readStoredUserMediaChoices();

      let username = typeof base.username === 'string' ? base.username : '';
      const storedKloud = localStorage.getItem('kloudUser');
      if (storedKloud) {
        const user = JSON.parse(storedKloud) as {
          displayName?: unknown;
          username?: unknown;
        };
        if (typeof user.displayName === 'string' && user.displayName) {
          username = user.displayName;
        } else if (typeof user.username === 'string' && user.username) {
          username = user.username;
        }
      }

      // 同步用户名；保留上次 audio/videoEnabled，并使用 LiveKit 的系统默认设备标识。
      patchStoredUserMediaChoices({
        username,
        audioDeviceId: 'default',
        videoDeviceId: 'default',
      });
    } catch {
      /* ignore */
    }
    setPrejoinReady(true);
  }, []); // runs once on mount, before PreJoin reads localStorage

  React.useEffect(() => {
    if (typeof window === 'undefined') return;
    if (isBot) return;
    const u = new URL(window.location.href);
    if (u.search) {
      replaceBrowserRoomUrl(effectiveRoomName);
    }
  }, [effectiveRoomName, isBot]);

  const [connectionDetails, setConnectionDetails] = React.useState<ConnectionDetails | undefined>(
    undefined,
  );

  const [meetingInfo, setMeetingInfo] = React.useState<any>(null);
  const [currentUser, setCurrentUser] = React.useState<AuthUser | null>(null);
  const [isSameTabRefresh, setIsSameTabRefresh] = React.useState(false);
  const [elapsedTime, setElapsedTime] = React.useState('');
  const { t, locale, setLocale } = useI18n();
  const [theme, setTheme] = React.useState<'light' | 'dark'>('light');
  const [showLangMenu, setShowLangMenu] = React.useState(false);
  const [showHelp, setShowHelp] = React.useState(false);
  const [settingsTab, setSettingsTab] = React.useState<'team' | 'general'>();
  const [companyOpen, setCompanyOpen] = React.useState(false);
  const [showSettingsModal, setShowSettingsModal] = React.useState(false);
  const [showProfileModal, setShowProfileModal] = React.useState(false);
  const [personalRoomUrlEnabled, setPersonalRoomUrlEnabled] = React.useState(() =>
    typeof window !== 'undefined' ? readPrejoinPersonalRoomEnabled() : false,
  );
  const [hostPersonalRoomId, setHostPersonalRoomId] = React.useState('');
  const creatingNewMeetingRef = React.useRef(false);
  const personalRoomAutoEnabledRef = React.useRef(false);
  const personalRoomSwitchCountRef = React.useRef(0);
  const [personalRoomSwitching, setPersonalRoomSwitching] = React.useState(false);
  /** 每次打开准备页都从「参会者可分享文档 AI」开始，不读取上场选择。 */
  const [participantLiveDocShow, setParticipantLiveDocShow] = React.useState(true);
  const [accessLevel, setAccessLevel] = React.useState<AccessLevel>('public');
  /** The host changed the dropdown: the level loaded from the server no longer overrides it. */
  const accessLevelTouchedRef = React.useRef(false);
  /** Who may join (lib/meetingAccess.ts), from /api/meetings/[room]/access; null until loaded. */
  const [access, setAccess] = React.useState<MeetingAccessState | null>(null);
  /** Private: people the host invites from the pre-join page. */
  const [privateInvitees, setPrivateInvitees] = React.useState<InviteChip[]>([]);
  const privateInviteesTouchedRef = React.useRef(false);
  const privateInviteesLoadedRef = React.useRef(false);
  /** Waiting for the host after "Ask to join". */
  const [knock, setKnock] = React.useState<{
    room: string;
    values: LocalUserChoices;
    hostPresent: boolean | null;
    participantCount: number | null;
  } | null>(null);
  /** The host let this person in: joining now must not knock again. */
  const admittedRef = React.useRef(false);
  /** Can't get in: a Private meeting without an invitation, or the host said no. */
  const [refusal, setRefusal] = React.useState<{ reason: 'NOT_INVITED' | 'DENIED'; retryAt: number } | null>(null);
  /** The host hasn't started the meeting yet: wait here and join with these choices once they have. */
  const [waitingForStart, setWaitingForStart] = React.useState<{ values: LocalUserChoices } | null>(null);
  const [refusalNow, setRefusalNow] = React.useState(() => Date.now());
  /** One host, one meeting: the server refused to start this one while another of theirs is live. */
  const [hostConflict, setHostConflict] = React.useState<{
    activeMeeting: ActiveMeetingInfo;
    values: LocalUserChoices;
  } | null>(null);
  const [endingHostConflict, setEndingHostConflict] = React.useState(false);

  React.useEffect(() => {
    if (typeof window === 'undefined') return;
    const storedTheme = window.localStorage.getItem('kloud-theme');
    const nextTheme: 'light' | 'dark' = storedTheme === 'light' ? 'light' : 'dark';
    setTheme(nextTheme);
  }, []);

  React.useEffect(() => {
    if (typeof document === 'undefined') return;
    document.documentElement.setAttribute('data-theme', theme);
    try {
      window.localStorage.setItem('kloud-theme', theme);
    } catch {
      /* ignore */
    }
  }, [theme]);

  const beginPersonalRoomSwitch = React.useCallback(() => {
    personalRoomSwitchCountRef.current += 1;
    setPersonalRoomSwitching(true);
  }, []);

  const endPersonalRoomSwitch = React.useCallback(() => {
    personalRoomSwitchCountRef.current = Math.max(0, personalRoomSwitchCountRef.current - 1);
    if (personalRoomSwitchCountRef.current === 0) {
      setPersonalRoomSwitching(false);
    }
  }, []);

  const handlePersonalRoomIdLoaded = React.useCallback((personalRoomId: string) => {
    setHostPersonalRoomId(personalRoomId);
  }, []);

  const applyMeetingInfo = React.useCallback((data: Record<string, unknown>) => {
    if (data.error) return;
    setMeetingInfo(data);
    if (data.id) localStorage.setItem('activeMeetingId', String(data.id));
    if (data.actualStartedAt) {
      localStorage.setItem('activeMeetingStartedAt', String(data.actualStartedAt));
    } else if (data.startedAt) {
      localStorage.setItem('activeMeetingStartedAt', String(data.startedAt));
    }
  }, []);

  const loadMeetingInfo = React.useCallback(
    async (roomName: string) => {
      try {
        const res = await fetchWithTimeout(
          `/api/meetings/${encodeURIComponent(roomName)}`,
          { headers: authHeaders() },
          12_000,
        );
        const data = await res.json();
        applyMeetingInfo(data);
        return data;
      } catch (e) {
        console.error(e);
        return null;
      }
    },
    [applyMeetingInfo],
  );

  /** 仅用户手动取消勾选时，从个人房入口切到新建随机会议（页面加载自动勾选不触发）。 */
  const handlePersonalRoomEnabledChange = React.useCallback(
    (enabled: boolean) => {
      setPersonalRoomUrlEnabled(enabled);
      if (enabled || !hostPersonalRoomId || connectionDetails || creatingNewMeetingRef.current) {
        return;
      }

      const personalKey = hostPersonalRoomId.toLowerCase();

      try {
        if (sessionStorage.getItem(PREJOIN_ORIGINAL_ROOM_SESSION_KEY)) {
          return;
        }
      } catch {
        /* ignore */
      }

      if (
        routeRoomName.toLowerCase() !== personalKey ||
        effectiveRoomName.toLowerCase() !== personalKey
      ) {
        return;
      }

      creatingNewMeetingRef.current = true;
      beginPersonalRoomSwitch();
      void (async () => {
        try {
          const newRoomId = await createInstantMeetingRoom();
          if (!newRoomId) {
            setPersonalRoomUrlEnabled(true);
            return;
          }
          try {
            sessionStorage.removeItem(PREJOIN_ORIGINAL_ROOM_SESSION_KEY);
          } catch {
            /* ignore */
          }
          replaceBrowserRoomUrl(newRoomId);
          setEffectiveRoomName(newRoomId);
          await loadMeetingInfo(newRoomId);
        } finally {
          creatingNewMeetingRef.current = false;
          endPersonalRoomSwitch();
        }
      })();
    },
    [
      hostPersonalRoomId,
      connectionDetails,
      routeRoomName,
      effectiveRoomName,
      loadMeetingInfo,
      beginPersonalRoomSwitch,
      endPersonalRoomSwitch,
    ],
  );

  const retryEntryLoad = React.useCallback(() => {
    setEntryLoadError(null);
    setResolveReady(false);
    setResolveEpoch((n) => n + 1);
  }, []);

  React.useEffect(() => {
    let cancelled = false;

    setResolveReady(false);
    setResolvedLiveRoom(null);
    setMeetingInfo(null);
    setEntryLoadError(null);

    (async () => {
      try {
        setEntryLoadError(null);

        let kloudUser: { id?: number | string } | null = null;
        if (typeof window !== 'undefined') {
          try {
            const stored = localStorage.getItem('kloudUser');
            if (stored) {
              kloudUser = JSON.parse(stored);
              if (!cancelled) setCurrentUser(kloudUser as AuthUser);
            }
            const activeRoom = sessionStorage.getItem('activeKloudRoom');
            if (activeRoom && activeRoom.toLowerCase() === routeRoomName.toLowerCase()) {
              if (!cancelled) setIsSameTabRefresh(true);
            }
          } catch {
            /* ignore */
          }
        }

        // Meeting info and "which live room a personal ID follows" are independent reads.
        // The host branch below still ignores the resolve result, same as not using it.
        const meetingPromise = loadMeetingInfo(props.roomName);
        const resolvePromise = fetchPersonalRoomResolve(props.roomName);
        const initialMeeting = await meetingPromise;
        if (cancelled) {
          void resolvePromise.catch(() => undefined);
          return;
        }

        // 发起人已在真实会场（如 /rooms/yieg-kgxf）：不用 resolve 的结果，直接按原逻辑入会
        if (isCurrentUserMeetingCreator(initialMeeting, kloudUser)) {
          void resolvePromise.catch(() => undefined);
          setResolvedLiveRoom(null);
          return;
        }

        const resolved = await resolvePromise;
        if (cancelled) return;

        setResolvedLiveRoom(getResolvedLiveRoomName(props.roomName, resolved));
        const infoRoom =
          resolved?.kind === 'join_live' ? resolved.effectiveRoomName : props.roomName;
        if (
          infoRoom.toLowerCase() !== props.roomName.toLowerCase() ||
          !initialMeeting?.createdByMemberId
        ) {
          await loadMeetingInfo(infoRoom);
        }
      } catch (e) {
        console.error('[PageClientImpl] meeting entry init failed', e);
        if (!cancelled) {
          const msg = e instanceof Error ? e.message : String(e);
          setEntryLoadError(msg);
        }
      } finally {
        if (!cancelled) {
          setResolveReady(true);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [routeRoomName, props.roomName, loadMeetingInfo, resolveEpoch]);

  React.useEffect(() => {
    if (!meetingInfo?.startedAt) return;
    const tick = () => {
      const start = new Date(meetingInfo.startedAt).getTime();
      const diffMs = Date.now() - start;
      if (diffMs < 0) {
        setElapsedTime('00:00');
        return;
      }
      const totalSec = Math.floor(diffMs / 1000);
      const m = Math.floor(totalSec / 60);
      const s = totalSec % 60;
      setElapsedTime(`${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`);
    };
    tick();
    const intv = setInterval(tick, 1000);
    return () => clearInterval(intv);
  }, [meetingInfo?.startedAt]);

  const isMeetingCreator = React.useMemo(
    () => isCurrentUserMeetingCreator(meetingInfo, currentUser),
    [meetingInfo, currentUser],
  );

  const isHost = isMeetingCreator;

  /** The meeting this page would join (a personal ID resolves to its owner's live meeting). */
  const accessRoom = !isMeetingCreator && resolvedLiveRoom ? resolvedLiveRoom : effectiveRoomName;
  const accessRequestRef = React.useRef(0);
  const loadAccess = React.useCallback(async () => {
    // Only the latest load counts: a slow earlier answer must not overwrite it.
    const requestId = ++accessRequestRef.current;
    let state = await fetchMeetingAccess(accessRoom);
    for (let attempt = 1; !state && attempt <= 2 && requestId === accessRequestRef.current; attempt++) {
      await new Promise((resolve) => window.setTimeout(resolve, attempt * 1500));
      state = await fetchMeetingAccess(accessRoom);
    }
    if (requestId !== accessRequestRef.current) return state;
    setAccess(state);
    setRefusal(
      state?.decision === 'refused'
        ? { reason: state.reason ?? 'NOT_INVITED', retryAt: Date.now() + (state.retryAfterMs ?? 0) }
        : null,
    );
    return state;
  }, [accessRoom]);

  React.useEffect(() => {
    if (!resolveReady || isBot || personalRoomSwitching) return;
    void loadAccess();
  }, [resolveReady, isBot, personalRoomSwitching, loadAccess, currentUser]);

  // Host: the dropdown starts at the meeting's saved level (a meeting from before access levels
  // works as Public).
  React.useEffect(() => {
    if (!access?.isHost || accessLevelTouchedRef.current) return;
    setAccessLevel(access.level ? (access.level.toLowerCase() as AccessLevel) : 'public');
  }, [access]);

  const handleAccessLevelChange = React.useCallback((level: AccessLevel) => {
    accessLevelTouchedRef.current = true;
    setAccessLevel(level);
  }, []);

  const handlePrivateInviteesChange = React.useCallback((next: InviteChip[]) => {
    privateInviteesTouchedRef.current = true;
    setPrivateInvitees(next);
  }, []);

  // Private: start from the meeting's attendee list (a scheduled meeting may have one).
  React.useEffect(() => {
    if (!isHost || accessLevel !== 'private' || privateInviteesLoadedRef.current) return;
    privateInviteesLoadedRef.current = true;
    authFetch(`/api/meetings/${encodeURIComponent(effectiveRoomName)}/invitees`, { headers: authHeaders() })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (privateInviteesTouchedRef.current || !Array.isArray(data?.emails)) return;
        setPrivateInvitees(data.emails.map((email: string) => ({ email })));
      })
      .catch(() => undefined);
  }, [isHost, accessLevel, effectiveRoomName]);

  // "Ask again" counts down to the end of the one-a-minute limit.
  React.useEffect(() => {
    setRefusalNow(Date.now());
    if (!refusal || refusal.retryAt <= Date.now()) return;
    const id = window.setInterval(() => {
      const now = Date.now();
      setRefusalNow(now);
      if (now >= refusal.retryAt) window.clearInterval(id);
    }, 1000);
    return () => window.clearInterval(id);
  }, [refusal]);

  const handleParticipantLiveDocChange = React.useCallback((show: boolean) => {
    setParticipantLiveDocShow(show);
  }, []);

  const preJoinDefaults = React.useMemo(() => {
    let defaultUsername = '';
    let videoEnabled = true;
    // 发起人准备页始终默认开麦；参会者仍沿用本地上次偏好
    let audioEnabled = true;
    if (typeof window !== 'undefined') {
      try {
        const storedChoices = readStoredUserMediaChoices();
        if (typeof storedChoices.username === 'string') {
          defaultUsername = storedChoices.username;
        }
        if (typeof storedChoices.videoEnabled === 'boolean') {
          videoEnabled = storedChoices.videoEnabled;
        }
        if (!isHost && typeof storedChoices.audioEnabled === 'boolean') {
          audioEnabled = storedChoices.audioEnabled;
        }

        const storedKloud = localStorage.getItem('kloudUser');
        if (storedKloud) {
          const user = JSON.parse(storedKloud) as {
            displayName?: unknown;
            username?: unknown;
          };
          if (typeof user.displayName === 'string' && user.displayName) {
            defaultUsername = user.displayName;
          } else if (typeof user.username === 'string' && user.username) {
            defaultUsername = user.username;
          }
        }
      } catch {
        /* ignore */
      }
    }
    return {
      username: defaultUsername,
      videoEnabled,
      audioEnabled: isHost ? true : audioEnabled,
      // Do NOT set audioDeviceId / videoDeviceId — let LiveKit pick system default
    };
  }, [isHost]);

  // 发起人进入准备页时，把开麦写回持久化偏好，避免 LiveKit 读到上次关麦
  React.useEffect(() => {
    if (!isHost || !prejoinReady) return;
    patchStoredUserMediaChoices({ audioEnabled: true });
  }, [isHost, prejoinReady]);

  const handlePrejoinSignOut = React.useCallback(() => {
    try {
      localStorage.removeItem('kloudUser');
    } catch {
      /* ignore */
    }
    window.location.href = '/';
  }, []);

  React.useEffect(() => {
    setEffectiveRoomName(routeRoomName);
    creatingNewMeetingRef.current = false;
    personalRoomAutoEnabledRef.current = false;
    try {
      sessionStorage.removeItem(PREJOIN_ORIGINAL_ROOM_SESSION_KEY);
    } catch {
      /* ignore */
    }
    if (!hostPersonalRoomId) return;
    if (routeRoomName.toLowerCase() !== hostPersonalRoomId.toLowerCase()) {
      setPersonalRoomUrlEnabled(readPrejoinPersonalRoomEnabled());
    }
  }, [routeRoomName, hostPersonalRoomId]);

  /** 直接进入个人房 URL 时默认勾选个人会议室（仅首次进入，不覆盖用户手动取消）。 */
  React.useEffect(() => {
    if (!hostPersonalRoomId || connectionDetails || personalRoomAutoEnabledRef.current) {
      return;
    }
    if (routeRoomName.toLowerCase() !== hostPersonalRoomId.toLowerCase()) return;
    if (effectiveRoomName.toLowerCase() !== routeRoomName.toLowerCase()) return;
    personalRoomAutoEnabledRef.current = true;
    if (readPrejoinPersonalRoomPreference() !== false) {
      setPersonalRoomUrlEnabled(true);
    }
  }, [hostPersonalRoomId, routeRoomName, effectiveRoomName, connectionDetails]);

  React.useEffect(() => {
    // 同 tab 刷新重连：保持当前会场 URL，勿因个人房偏好切走
    if (isSameTabRefresh) return;
    if (!hostPersonalRoomId || !isHost || connectionDetails) {
      return;
    }

    const personalKey = hostPersonalRoomId.toLowerCase();
    const effectiveKey = effectiveRoomName.toLowerCase();

    if (personalRoomUrlEnabled) {
      if (effectiveKey === personalKey) {
        return;
      }
      try {
        if (!sessionStorage.getItem(PREJOIN_ORIGINAL_ROOM_SESSION_KEY)) {
          sessionStorage.setItem(PREJOIN_ORIGINAL_ROOM_SESSION_KEY, effectiveRoomName);
        }
      } catch {
        /* ignore */
      }
      beginPersonalRoomSwitch();
      void (async () => {
        try {
          replaceBrowserRoomUrl(hostPersonalRoomId);
          setEffectiveRoomName(hostPersonalRoomId);
          await loadMeetingInfo(hostPersonalRoomId);
        } finally {
          endPersonalRoomSwitch();
        }
      })();
      return;
    }

    try {
      const original = sessionStorage.getItem(PREJOIN_ORIGINAL_ROOM_SESSION_KEY);
      if (original) {
        if (effectiveKey === original.toLowerCase()) {
          return;
        }
        // 个人房入口取消勾选后不应把个人房号当作「原始房间」恢复（否则会覆盖新建随机会议 URL）
        if (routeRoomName.toLowerCase() === personalKey && original.toLowerCase() === personalKey) {
          sessionStorage.removeItem(PREJOIN_ORIGINAL_ROOM_SESSION_KEY);
          return;
        }
        beginPersonalRoomSwitch();
        void (async () => {
          try {
            sessionStorage.removeItem(PREJOIN_ORIGINAL_ROOM_SESSION_KEY);
            replaceBrowserRoomUrl(original);
            setEffectiveRoomName(original);
            await loadMeetingInfo(original);
          } finally {
            endPersonalRoomSwitch();
          }
        })();
        return;
      }
    } catch {
      /* ignore */
    }
  }, [
    isSameTabRefresh,
    hostPersonalRoomId,
    personalRoomUrlEnabled,
    isHost,
    connectionDetails,
    routeRoomName,
    effectiveRoomName,
    loadMeetingInfo,
    beginPersonalRoomSwitch,
    endPersonalRoomSwitch,
  ]);

  const isActive = meetingInfo?.isActive === true;

  const preJoinTitle = React.useMemo(() => {
    if (isHost && !isActive) return undefined;
    if (isHost && isActive) return t('prejoin.activeMeeting');
    if (meetingInfo?.createdByMember)
      return t('prejoin.joiningUser', {
        name: meetingInfo.createdByMember.fullName || meetingInfo.createdByMember.username,
      });
    return t('prejoin.joiningMeeting');
  }, [isHost, isActive, meetingInfo, t]);

  const preJoinSubtitle = React.useMemo(() => {
    if (isHost && !isActive) return undefined;
    if (isHost && isActive) return t('prejoin.alreadyHosting');
    // Not "in progress for …" before the host has started it (startedAt is just when it was created)
    if (access?.started === false) return t('access.notStartedTitle');
    if (meetingInfo?.startedAt) return t('prejoin.inProgress', { time: elapsedTime || '00:00' });
    return t('prejoin.checkDevices');
  }, [isHost, isActive, access?.started, meetingInfo, elapsedTime, t]);

  const preJoinButtonText = React.useMemo(() => {
    if (personalRoomSwitching) return t('common.loading');
    if (!isHost && access?.decision === 'knock') return t('access.askToJoin');
    if (isHost && !isActive) return t('prejoin.startNow');
    if (isHost && isActive) return t('prejoin.joinAsHost');
    return t('prejoin.joinNow');
  }, [isHost, isActive, personalRoomSwitching, access?.decision, t]);

  /** Ask the host to let this person in; 'admitted' when no waiting is needed. */
  const startKnock = React.useCallback(
    async (room: string, values: LocalUserChoices): Promise<'admitted' | 'waiting' | 'blocked'> => {
      const result = await sendKnock(room, values.username);
      if (result.status === 'ADMITTED') {
        admittedRef.current = true;
        setAccess((a) => (a ? { ...a, decision: 'join' } : a));
        return 'admitted';
      }
      if (result.status === 'PENDING') {
        setKnock({ room, values, hostPresent: null, participantCount: null });
        return 'waiting';
      }
      if (result.tooSoonMs) {
        setRefusal({ reason: 'DENIED', retryAt: Date.now() + result.tooSoonMs });
        return 'blocked';
      }
      await loadAccess();
      return 'blocked';
    },
    [loadAccess],
  );

  const handlePreJoinSubmit = React.useCallback(
    async (values: LocalUserChoices) => {
      if (personalRoomSwitching || joinLockRef.current) return;
      joinLockRef.current = true;
      setJoinBusy(true);
      let entered = false;
      let retryJoin = false;
      const primed = finishWithin(
        primeMobileCapture(values.audioEnabled, values.videoEnabled),
        20_000,
      );
      const audioDeviceId = normalizeCaptureDeviceId(values.audioDeviceId) ?? 'default';
      const videoDeviceId = normalizeCaptureDeviceId(values.videoDeviceId) ?? 'default';
      try {
        localStorage.setItem(
          LK_USER_CHOICES_KEY,
          JSON.stringify({
            ...values,
            audioDeviceId,
            videoDeviceId,
          }),
        );
      } catch {
        /* ignore */
      }

      let roomToJoin =
        isMeetingCreator && personalRoomUrlEnabled && hostPersonalRoomId
          ? hostPersonalRoomId
          : !isMeetingCreator && resolvedLiveRoom
            ? resolvedLiveRoom
            : effectiveRoomName;

      // 刷新重连：始终回到本 tab 上次已加入的会场
      if (isSameTabRefresh && typeof window !== 'undefined') {
        try {
          const activeRoom = sessionStorage.getItem('activeKloudRoom');
          if (activeRoom) roomToJoin = activeRoom;
        } catch {
          /* ignore */
        }
      }

      // Protected meeting and not on the list: ask the host first (lib/meetingAccess.ts).
      if (!isBot && !admittedRef.current && access?.decision === 'knock') {
        if ((await startKnock(roomToJoin, values)) !== 'admitted') {
          joinLockRef.current = false;
          setJoinBusy(false);
          return;
        }
      }

      try {
        await primed;
        setPreJoinChoices(values);
        const url = new URL(CONN_DETAILS_ENDPOINT, window.location.origin);
        url.searchParams.append('roomName', roomToJoin);
        url.searchParams.append('participantName', values.username);
        appendKloudDeviceId(url);
        appendJoinCredentials(url);
        if (props.region) {
          url.searchParams.append('region', props.region);
        }
        if (isMeetingCreator && !isSameTabRefresh) {
          url.searchParams.append('participantLiveDocAi', participantLiveDocShow ? '1' : '0');
          url.searchParams.append('accessLevel', accessLevel);
        }
        // A host's join makes many LiveKit calls in a row; far from LiveKit that passes 15 s
        const connectionDetailsResp = await fetchJoinTicket(url.toString());
        if (connectionDetailsResp.status === 401) {
          handleKloudSessionExpired();
          return;
        }
        if (connectionDetailsResp.status === 409) {
          const conflict = await connectionDetailsResp.json().catch(() => null);
          if (conflict?.code === 'HOST_ALREADY_IN_MEETING' && conflict.activeMeeting) {
            setHostConflict({ activeMeeting: conflict.activeMeeting, values });
            return;
          }
        }
        if (connectionDetailsResp.status === 403) {
          // Not allowed in (sign in / ask the host / not invited / turned away): show why.
          const blocked = await connectionDetailsResp.clone().json().catch(() => null);
          const code = typeof blocked?.code === 'string' ? blocked.code : null;
          if (code && ['SIGN_IN_REQUIRED', 'KNOCK_REQUIRED', 'NOT_INVITED', 'DENIED', 'NOT_STARTED'].includes(code)) {
            setPreJoinChoices(undefined);
            if (isSameTabRefresh) {
              setIsSameTabRefresh(false);
              try {
                sessionStorage.removeItem('activeKloudRoom');
              } catch {
                /* ignore */
              }
            }
            if (code === 'NOT_STARTED') {
              setWaitingForStart({ values });
              return;
            }
            const state = await loadAccess();
            if (code === 'KNOCK_REQUIRED' && state?.decision === 'knock' && !admittedRef.current) {
              if ((await startKnock(roomToJoin, values)) === 'admitted') retryJoin = true;
            }
            return;
          }
        }
        if (!connectionDetailsResp.ok) {
          const detail = await connectionDetailsResp.text();
          throw Object.assign(
            new Error(`Server error ${connectionDetailsResp.status}: ${detail}`),
            { status: connectionDetailsResp.status },
          );
        }
        const connectionDetailsData = await connectionDetailsResp.json();
        entered = true;
        setConnectionDetails(connectionDetailsData);

        const joinedRoomName =
          typeof connectionDetailsData?.roomName === 'string'
            ? connectionDetailsData.roomName
            : roomToJoin;

        if (typeof window !== 'undefined') {
          sessionStorage.setItem('activeKloudRoom', joinedRoomName);
          const abandonedRoom = sessionStorage.getItem(PREJOIN_ORIGINAL_ROOM_SESSION_KEY);
          try {
            sessionStorage.removeItem(PREJOIN_ORIGINAL_ROOM_SESSION_KEY);
          } catch {
            /* ignore */
          }
          if (
            abandonedRoom &&
            hostPersonalRoomId &&
            abandonedRoom.toLowerCase() !== joinedRoomName.toLowerCase() &&
            joinedRoomName.toLowerCase() === hostPersonalRoomId.toLowerCase()
          ) {
            void cancelAbandonedInstantMeeting(abandonedRoom);
          }
          replaceBrowserRoomUrl(joinedRoomName);
          setEffectiveRoomName(joinedRoomName);
        }

        // Private: save the people the host picked and email them their own join link.
        if (isMeetingCreator && accessLevel === 'private' && privateInviteesTouchedRef.current) {
          void authFetch(`/api/meetings/${encodeURIComponent(joinedRoomName)}/invitees`, {
            method: 'PUT',
            headers: authHeaders({ 'Content-Type': 'application/json' }),
            body: JSON.stringify({ emails: privateInvitees.map((c) => c.email), notifyNow: true }),
          }).catch((e) => console.error('[PageClientImpl] save private invitees', e));
        }
      } catch (error: unknown) {
        console.error('[PageClientImpl] Failed to get connection details:', error);
        if (isSameTabRefresh) {
          setIsSameTabRefresh(false);
          setPreJoinChoices(undefined);
          try {
            sessionStorage.removeItem('activeKloudRoom');
          } catch {
            /* ignore */
          }
        }
        // Plain-language message for the person joining; the raw server text stays in the console.
        const status = (error as { status?: unknown } | null)?.status;
        const userMessage =
          status === 404
            ? t('prejoin.errorNotFound')
            : status === 403
              ? t('prejoin.errorEnded')
              : typeof status === 'number'
                ? t('prejoin.connectError', { error: String(status) })
                : t('prejoin.errorNetwork');
        alert(userMessage);
      } finally {
        if (!entered) {
          joinLockRef.current = false;
          setJoinBusy(false);
        }
        if (retryJoin) void submitRef.current(values);
      }
    },
    [
      isSameTabRefresh,
      isMeetingCreator,
      personalRoomUrlEnabled,
      hostPersonalRoomId,
      resolvedLiveRoom,
      effectiveRoomName,
      props.region,
      t,
      personalRoomSwitching,
      participantLiveDocShow,
      accessLevel,
      access?.decision,
      isBot,
      startKnock,
      loadAccess,
      privateInvitees,
    ],
  );
  const submitRef = React.useRef(handlePreJoinSubmit);
  React.useEffect(() => {
    submitRef.current = handlePreJoinSubmit;
  }, [handlePreJoinSubmit]);

  // Waiting for the host: poll every 2 s (it also keeps the request fresh on the host's list).
  // Admitted → join with the choices made before asking; leaving the page cancels the request.
  const knockRef = React.useRef(knock);
  knockRef.current = knock;
  const knockRoom = knock?.room ?? null;
  React.useEffect(() => {
    if (!knockRoom) return;
    let stopped = false;
    const tick = async () => {
      const state = await pollKnock(knockRoom);
      if (stopped || !state) return;
      if (state.status === 'ADMITTED') {
        stopped = true;
        admittedRef.current = true;
        // Let in: the button reads "Join" again if the join below has to be retried.
        setAccess((a) => (a ? { ...a, decision: 'join' } : a));
        const values = knockRef.current?.values;
        setKnock(null);
        if (values) void submitRef.current(values);
        return;
      }
      if (state.status === 'DENIED') {
        stopped = true;
        setKnock(null);
        setRefusal({ reason: 'DENIED', retryAt: Date.now() + (state.retryAfterMs || 60_000) });
        return;
      }
      if (state.status !== 'PENDING') {
        stopped = true;
        setKnock(null);
        return;
      }
      setKnock((k) =>
        k ? { ...k, hostPresent: state.hostPresent, participantCount: state.participantCount } : k,
      );
    };
    void tick();
    const id = window.setInterval(() => void tick(), 2000);
    const onPageHide = () => {
      // 手机切后台、锁屏也会 pagehide。这时人还在等主持人，不能把申请取消掉。
      if (isToolbarMobileUserAgent()) return;
      cancelKnock(knockRoom);
    };
    window.addEventListener('pagehide', onPageHide);
    return () => {
      stopped = true;
      window.clearInterval(id);
      window.removeEventListener('pagehide', onPageHide);
    };
  }, [knockRoom]);

  // The host hasn't started yet: check every 4 s and join with the same choices once they have.
  const waitingValues = waitingForStart?.values ?? null;
  React.useEffect(() => {
    if (!waitingValues) return;
    let stopped = false;
    const id = window.setInterval(async () => {
      const state = await loadAccess();
      if (stopped || state?.started !== true) return;
      stopped = true;
      setWaitingForStart(null);
      void submitRef.current(waitingValues);
    }, 4000);
    return () => {
      stopped = true;
      window.clearInterval(id);
    };
  }, [waitingValues, loadAccess]);

  const handleKnockCancel = React.useCallback(() => {
    if (knockRef.current) cancelKnock(knockRef.current.room);
    setKnock(null);
  }, []);

  const handleAskAgain = React.useCallback(() => {
    setRefusal(null);
    setAccess((a) => (a ? { ...a, decision: 'knock' } : a));
  }, []);

  const handleSwitchAccount = React.useCallback(() => {
    try {
      localStorage.removeItem('kloudUser');
    } catch {
      /* ignore */
    }
    window.location.href = signInHref(effectiveRoomName);
  }, [effectiveRoomName]);

  const handleHostConflictContinue = React.useCallback(() => {
    const room = hostConflict?.activeMeeting.roomName;
    setHostConflict(null);
    if (!room) return;
    markActiveRoomForDirectJoin(room);
    window.location.assign(`/rooms/${encodeURIComponent(room)}`);
  }, [hostConflict]);

  const handleHostConflictStartNew = React.useCallback(async () => {
    if (!hostConflict) return;
    const token = getKloudSessionBearer();
    if (!token) return;
    setEndingHostConflict(true);
    const ok = await endMeetingByHost(token, hostConflict.activeMeeting.roomName);
    setEndingHostConflict(false);
    if (!ok) {
      alert(t('dash.conflict.endFailed'));
      return;
    }
    const { values } = hostConflict;
    setHostConflict(null);
    void handlePreJoinSubmit(values);
  }, [hostConflict, handlePreJoinSubmit, t]);

  // KloudPreJoin shows camera/mic failures (blocked, in use, not found) next to the preview,
  // with a retry, so preview errors are only logged here.
  const handlePreJoinError = React.useCallback((error: unknown) => {
    console.warn('[KloudMeet] Device preview unavailable:', error);
  }, []);

  React.useEffect(() => {
    if (isBot && !connectionDetails && preJoinChoices === undefined) {
      handlePreJoinSubmit({
        username: 'KloudMeet Recorder',
        videoEnabled: false,
        audioEnabled: false,
        videoDeviceId: '',
        audioDeviceId: '',
      });
    }
  }, [isBot, connectionDetails, preJoinChoices, handlePreJoinSubmit]);

  const autoRejoinStartedRef = React.useRef(false);

  // 同 tab 刷新：跳过准备页，用上次设备偏好直接入会
  React.useEffect(() => {
    if (!isSameTabRefresh || isBot) return;
    if (!prejoinReady || !resolveReady || entryLoadError) return;
    if (connectionDetails || preJoinChoices !== undefined) return;
    if (personalRoomSwitching) return;
    if (
      (meetingInfo?.status === 'ENDED' || meetingInfo?.status === 'CANCELED') &&
      !meetingInfo?.isPersonalRoom
    ) {
      return;
    }
    if (autoRejoinStartedRef.current) return;
    autoRejoinStartedRef.current = true;

    let username = '';
    let videoEnabled = true;
    let audioEnabled = true;
    let videoDeviceId = 'default';
    let audioDeviceId = 'default';
    try {
      const base = readStoredUserMediaChoices();
      if (typeof base.username === 'string') username = base.username;
      if (typeof base.videoEnabled === 'boolean') videoEnabled = base.videoEnabled;
      if (typeof base.audioEnabled === 'boolean') audioEnabled = base.audioEnabled;
      videoDeviceId = normalizeCaptureDeviceId(base.videoDeviceId) ?? 'default';
      audioDeviceId = normalizeCaptureDeviceId(base.audioDeviceId) ?? 'default';
      const storedKloud = localStorage.getItem('kloudUser');
      if (storedKloud) {
        const user = JSON.parse(storedKloud) as {
          displayName?: unknown;
          username?: unknown;
        };
        if (typeof user.displayName === 'string' && user.displayName) {
          username = user.displayName;
        } else if (typeof user.username === 'string' && user.username) {
          username = user.username;
        }
      }
    } catch {
      /* ignore */
    }

    void handlePreJoinSubmit({
      username: username || 'Guest',
      videoEnabled,
      audioEnabled,
      videoDeviceId,
      audioDeviceId,
    });
  }, [
    isSameTabRefresh,
    isBot,
    prejoinReady,
    resolveReady,
    entryLoadError,
    connectionDetails,
    preJoinChoices,
    personalRoomSwitching,
    meetingInfo?.status,
    meetingInfo?.isPersonalRoom,
    handlePreJoinSubmit,
  ]);

  const canShowPreJoin = prejoinReady && resolveReady && !entryLoadError;

  const meetingTerminal =
    (meetingInfo?.status === 'ENDED' || meetingInfo?.status === 'CANCELED') &&
    !meetingInfo?.isPersonalRoom;

  React.useEffect(() => {
    if (!meetingTerminal) return;
    try {
      sessionStorage.removeItem('activeKloudRoom');
    } catch {
      /* ignore */
    }
  }, [meetingTerminal]);

  if (meetingTerminal) {
    const meetingEnded = meetingInfo.status === 'ENDED';
    return (
      <div className={prejoinStyles.page}>
        <header className={prejoinStyles.toolbar}>
          <div className={prejoinStyles.toolbarLeft}>
            <Link href="/" className={prejoinStyles.logoLink}>
              <Image
                src={
                  theme === 'dark'
                    ? '/images/kloud-header-logo-white.svg'
                    : '/images/kloud-header-logo.svg'
                }
                alt="Kloud Meet"
                width={120}
                height={36}
                style={{ display: 'block', transform: 'translateY(4px)' }}
              />
            </Link>
          </div>
        </header>
        <main className={prejoinStyles.centerMain}>
          <section className={prejoinStyles.stateCard}>
            <span
              className={`${prejoinStyles.stateIcon}${meetingEnded ? '' : ` ${prejoinStyles.stateIconDanger}`}`}
              aria-hidden="true"
            >
              {meetingEnded ? (
                <svg
                  width="38"
                  height="38"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <rect x="3" y="5" width="18" height="16" rx="3" />
                  <path d="M3 10h18M8 3v4M16 3v4M9 15.5l2 2 4-4" />
                </svg>
              ) : (
                <svg
                  width="38"
                  height="38"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <rect x="3" y="5" width="18" height="16" rx="3" />
                  <path d="M3 10h18M8 3v4M16 3v4M9.5 14l5 5M14.5 14l-5 5" />
                </svg>
              )}
            </span>
            <h1 className={prejoinStyles.stateTitle}>
              {meetingEnded ? t('prejoin.meetingConcluded') : t('prejoin.meetingCanceled')}
            </h1>
            <p className={prejoinStyles.stateText}>
              {meetingEnded ? t('prejoin.meetingEndedDesc') : t('prejoin.meetingCanceledDesc')}
            </p>
            <div className={prejoinStyles.stateActions}>
              <Link href="/" className={prejoinStyles.primaryBtn}>
                {currentUser ? t('prejoin.returnDashboard') : t('access.backHome')}
              </Link>
            </div>
          </section>
        </main>
      </div>
    );
  }

  // Can't get in: a Private meeting without an invitation, or the host said no.
  if (refusal && access && !isBot && !connectionDetails) {
    return (
      <div className={prejoinStyles.page}>
        <header className={prejoinStyles.toolbar}>
          <div className={prejoinStyles.toolbarLeft}>
            <Link href="/" className={prejoinStyles.logoLink}>
              <Image
                src={
                  theme === 'dark'
                    ? '/images/kloud-header-logo-white.svg'
                    : '/images/kloud-header-logo.svg'
                }
                alt="Kloud Meet"
                width={120}
                height={36}
                style={{ display: 'block', transform: 'translateY(4px)' }}
              />
            </Link>
          </div>
        </header>
        <main className={prejoinStyles.centerMain}>
          <AccessRefusedPage
            access={access}
            reason={refusal.reason}
            retryInMs={Math.max(0, refusal.retryAt - refusalNow)}
            asking={false}
            onAskAgain={handleAskAgain}
            onSwitchAccount={handleSwitchAccount}
          />
        </main>
      </div>
    );
  }

  const languageIcon = (size: number) => <Globe size={size} aria-hidden="true" />;

  return (
    <main style={{ height: '100%' }}>
      {connectionDetails === undefined || preJoinChoices === undefined ? (
        canShowPreJoin && !isSameTabRefresh ? (
          <div
            className={`${prejoinStyles.page}${personalRoomSwitching ? ' kloud-prejoin-room-switching' : ''}`}
            style={{
              display: isBot ? 'none' : undefined,
            }}
          >
            <div className={`${prejoinStyles.backdrop} km-night-drift`} aria-hidden="true">
              <ParticipantNetwork area="bottom" className={prejoinStyles.network} />
            </div>
            <header className={prejoinStyles.toolbar}>
              <div className={prejoinStyles.toolbarLeft}>
                <Link
                  href="/"
                  className={prejoinStyles.iconBtn}
                  title={t('common.back')}
                  aria-label={t('common.back')}
                >
                  <ArrowLeft size={22} aria-hidden="true" />
                </Link>
                <Link href="/" className={prejoinStyles.logoLink}>
                  <Image
                    src={
                      theme === 'dark'
                        ? '/images/kloud-header-logo-white.svg'
                        : '/images/kloud-header-logo.svg'
                    }
                    alt="Kloud Meet"
                    width={120}
                    height={36}
                    style={{ display: 'block', transform: 'translateY(4px)' }}
                  />
                </Link>
              </div>

              <div className={prejoinStyles.toolbarRight}>
                {/* Help Button */}
                <button
                  type="button"
                  className={prejoinStyles.iconBtn}
                  title={t('nav.help')}
                  aria-label={t('nav.help')}
                  onClick={() => {
                    setShowLangMenu(false);
                    setShowHelp(true);
                  }}
                >
                  <CircleHelp size={20} aria-hidden="true" />
                </button>

                {/* Theme: same order and plain style as the home page top bar (Help, Theme, Language) */}
                <button
                  type="button"
                  className={prejoinStyles.iconBtn}
                  title={theme === 'dark' ? t('nav.switchLightTheme') : t('nav.switchDarkTheme')}
                  aria-label={
                    theme === 'dark' ? t('nav.switchLightTheme') : t('nav.switchDarkTheme')
                  }
                  onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
                >
                  {theme === 'dark' ? (
                    <Sun size={20} aria-hidden="true" />
                  ) : (
                    <Moon size={20} aria-hidden="true" />
                  )}
                </button>

                {/* Language Pill Button */}
                <div className={prejoinStyles.dropdown}>
                  <button
                    type="button"
                    className={`${prejoinStyles.pillBtn}${showLangMenu ? ` ${prejoinStyles.pillBtnActive}` : ''}`}
                    onClick={() => setShowLangMenu(!showLangMenu)}
                    aria-haspopup="menu"
                    aria-expanded={showLangMenu}
                    aria-label={t('nav.selectLanguage')}
                  >
                    {languageIcon(16)}
                    <span>{LOCALE_OPTIONS.find((l) => l.code === locale)?.shortCode || 'EN'}</span>
                    <ChevronDown size={14} aria-hidden="true" />
                  </button>
                  {showLangMenu && (
                    <div className={prejoinStyles.menu} role="menu">
                      <div className={prejoinStyles.menuHeader}>
                        {languageIcon(14)}
                        {t('nav.selectLanguage')}
                      </div>
                      {LOCALE_OPTIONS.map((opt) => (
                        <button
                          type="button"
                          role="menuitemradio"
                          aria-checked={locale === opt.code}
                          key={opt.code}
                          className={`${prejoinStyles.menuItem}${locale === opt.code ? ` ${prejoinStyles.menuItemActive}` : ''}`}
                          onClick={() => {
                            setLocale(opt.code);
                            setShowLangMenu(false);
                          }}
                        >
                          {languageIcon(16)}
                          {opt.label}
                          <span className={prejoinStyles.menuCode}>
                            {opt.shortCode}
                            {locale === opt.code && <Check size={14} aria-hidden="true" />}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {currentUser && (
                  <UserAvatarMenu
                    user={{
                      displayName: currentUser.displayName || currentUser.username,
                      avatarUrl: currentUser.avatarUrl,
                      email: currentUser.email,
                    }}
                    onOpenCompanySettings={() => setCompanyOpen(true)}
                    onOpenProfile={() => setShowProfileModal(true)}
                    onOpenSettings={tab => { setSettingsTab(tab); setShowSettingsModal(true); }}
                    onOpenDesktopApp={() => openDesktopEntry('prejoin')}
                    onSignOut={handlePrejoinSignOut}
                  />
                )}
              </div>
            </header>

            {!isBot && prejoinReady && (
              <KloudPreJoin
                defaults={preJoinDefaults}
                forceAudioEnabled={isHost}
                onSubmit={handlePreJoinSubmit}
                onError={handlePreJoinError}
                joinLabel={preJoinButtonText}
                userLabel={t('prejoin.displayMyNameAs')}
                micLabel={t('prejoin.microphone')}
                camLabel={t('prejoin.webcam')}
                mediaUnavailableLabel={t('prejoin.mediaRequiresSecureContext')}
                joinButtonDisabled={personalRoomSwitching || joinBusy}
                title={preJoinTitle}
                subtitle={preJoinSubtitle}
                subtitleIsNotice={isHost && isActive}
                nobodyHereText={isHost && !isActive ? t('prejoin.nobodyHereYet') : undefined}
                beforeName={
                  isHost ? (
                    <>
                      <PrejoinAccessLevelSelect
                        value={accessLevel}
                        onChange={handleAccessLevelChange}
                        companyName={access?.meeting.companyName ?? null}
                      />
                      {accessLevel === 'private' && (
                        <PrivateInviteBox
                          value={privateInvitees}
                          onChange={handlePrivateInviteesChange}
                          companyName={access?.meeting.companyName ?? null}
                        />
                      )}
                    </>
                  ) : null
                }
                panelOverride={
                  waitingForStart && access ? (
                    <HostNotStartedCard
                      access={access}
                      displayName={waitingForStart.values.username}
                      email={access.signedInAs?.email ?? null}
                      onCancel={() => setWaitingForStart(null)}
                    />
                  ) : knock && access ? (
                    <AccessWaitingCard
                      access={access}
                      displayName={knock.values.username}
                      email={access.signedInAs?.email ?? null}
                      hostPresent={knock.hostPresent}
                      participantCount={knock.participantCount}
                      onCancel={handleKnockCancel}
                    />
                  ) : !isHost && access?.decision === 'sign_in' ? (
                    <AccessSignInCard access={access} roomName={effectiveRoomName} />
                  ) : undefined
                }
                joinSecondary={
                  !currentUser && !access?.signedInAs ? (
                    <a className={prejoinStyles.signInBtn} href={signInHref(effectiveRoomName)}>
                      {t('access.signIn')}
                    </a>
                  ) : null
                }
                joinFooter={
                  isHost && isActive && !isSameTabRefresh ? (
                    <button
                      type="button"
                      className={prejoinStyles.textLink}
                      onClick={() => {
                        window.location.href = '/';
                      }}
                    >
                      {t('prejoin.orStartNew')}
                    </button>
                  ) : null
                }
                footer={
                  <>
                    <PrejoinMeetingShareLink
                      active={prejoinReady && !isBot}
                      roomName={effectiveRoomName}
                    />
                    <div className={prejoinStyles.desktopRow}>
                      <button
                        type="button"
                        className={prejoinStyles.desktopBtn}
                        onClick={() => openDesktopEntry('prejoin')}
                        aria-describedby="kloud-prejoin-desktop-tip"
                      >
                        <Monitor size={16} aria-hidden="true" />
                        {t('toolbar.openDesktop.menuItem')}
                      </button>
                      <span
                        className={prejoinStyles.infoDot}
                        title={t('toolbar.openDesktop.prejoinTip')}
                        aria-hidden="true"
                      >
                        <Info size={16} />
                      </span>
                      <span id="kloud-prejoin-desktop-tip" className={prejoinStyles.srOnly}>
                        {t('toolbar.openDesktop.prejoinTip')}
                      </span>
                    </div>
                  </>
                }
              >
                {isHost && (
                  <div className={prejoinStyles.hostOptions}>
                    <PrejoinAttendeeShareCheckbox
                      checked={participantLiveDocShow}
                      onChange={handleParticipantLiveDocChange}
                    />
                    <PrejoinPersonalRoomCheckbox
                      active
                      syncEnabled={personalRoomUrlEnabled}
                      switching={personalRoomSwitching}
                      onEnabledChange={handlePersonalRoomEnabledChange}
                      onPersonalRoomIdLoaded={handlePersonalRoomIdLoaded}
                    />
                  </div>
                )}
              </KloudPreJoin>
            )}
          </div>
        ) : (
          <RoomEntryLoading
            error={entryLoadError}
            onRetry={entryLoadError ? retryEntryLoad : undefined}
          />
        )
      ) : (
        <div data-lk-theme="default" style={{ height: '100%' }}>
          <VideoConferenceComponent
            connectionDetails={connectionDetails}
            userChoices={preJoinChoices}
            meetingOwnerMemberId={
              meetingInfo?.createdByMemberId != null ? String(meetingInfo.createdByMemberId) : null
            }
            meetingTitle={typeof meetingInfo?.title === 'string' ? meetingInfo.title : undefined}
            region={props.region}
            options={{ codec: props.codec, hq: props.hq }}
          />
        </div>
      )}

      {companyOpen && <CompanySettingsModal inMeeting onClose={() => setCompanyOpen(false)} />}
      {showSettingsModal && (
        <SystemSettingsModal initialTab={settingsTab}
          onOpenCompany={() => { setShowSettingsModal(false); setCompanyOpen(true); }}
          onClose={() => setShowSettingsModal(false)}
          onSave={() => setShowSettingsModal(false)}
          inMeeting
        />
      )}
      {showProfileModal && currentUser && (
        <MyProfileModal
          user={currentUser}
          onClose={() => setShowProfileModal(false)}
          onSave={({ avatarUrl: newAvatar, displayName: newName }) => {
            if (newAvatar || newName) {
              const updated = {
                ...currentUser,
                ...(newAvatar ? { avatarUrl: newAvatar } : {}),
                ...(newName ? { displayName: newName } : {}),
              };
              try {
                localStorage.setItem('kloudUser', JSON.stringify(updated));
              } catch {
                /* ignore */
              }
              setCurrentUser(updated);
            }
          }}
        />
      )}

      {hostConflict && (
        <ActiveMeetingConflictModal
          activeMeeting={hostConflict.activeMeeting}
          ending={endingHostConflict}
          onContinue={handleHostConflictContinue}
          onStartNew={() => void handleHostConflictStartNew()}
          onCancel={() => {
            if (!endingHostConflict) setHostConflict(null);
          }}
        />
      )}

      {/* Help Modal — always available (pre-join + in-meeting) */}
      {desktopLaunchModal}
      <HelpModal isOpen={showHelp} onClose={() => setShowHelp(false)} />
    </main>
  );
}
