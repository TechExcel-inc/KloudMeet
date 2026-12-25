'use client';

import React, { useState, useEffect, useLayoutEffect, useRef, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { MediaDeviceMenu, useMaybeRoomContext } from '@livekit/components-react';
import styles from '../styles/KloudMeetToolbar.module.css';
import { useIsLandscape, useToolbarIsMobile } from './useToolbarIsMobile';
import { ShareFullscreenButton } from './ShareFullscreenButton';
import { TILES_PER_PAGE_OPTIONS, type GalleryPrefs } from './galleryPrefs';
import { RECORDING_MODES, takesNotesOnly, visibleRecordingMode, type RecordingMode, type RecordingState } from './recordingControls';
import type { LiveDocAiTab } from './liveDocAiProtocol';
import { useI18n, LOCALE_OPTIONS } from './i18n';
import type { Locale } from './i18n';
import { CaptionSettingsDialog } from './RtasrHelper/CaptionSettingsDialog';
import { CameraDeviceMenu } from './CameraDeviceMenu';
import { VideoBackgroundDialog, backgroundLabel } from './VideoBackgroundDialog';
import { useRoomVideoBackground } from './useVideoBackground';
import { saveCaptionSettings, type CaptionLanguage } from './RtasrHelper/captionLanguage';
import { LiveDocAiPanel, type LiveDocDesignItem } from './LiveDocAiPanel';
import { authFetch } from './kloudSession';
import { pageObservation } from './meetingEvidence';
import { useLiveDocAiBridge } from './useLiveDocAiBridge';
import { useLiveDocUploadQueue } from './useLiveDocUploadQueue';
import { MeetingCornerStatus, useRecordingClock } from './MeetingCornerStatus';
import { MeetingSignInDialog } from './MeetingSignInDialog';
import { LiveDocShareWarning } from './LiveDocShareWarning';
import { KLOUD_AUTH_CHANGED, readStoredKloudUser } from './kloudSession';

export type ViewMode = 'liveDoc' | 'webcam' | 'shareScreen' | 'design';
export type WebcamLayoutMode = 'tile' | 'spotlight';

type ChatBubbleRect = {
  top: number;
  left: number;
  width: number;
  height: number;
};

type ChatResizeEdge = 'n' | 'e' | 's' | 'w' | 'nw' | 'ne' | 'sw' | 'se';

type ChatBubbleInteraction = {
  mode: 'move' | 'resize';
  edge: ChatResizeEdge | null;
  startX: number;
  startY: number;
  startRect: ChatBubbleRect;
};

/** Resize from an edge or corner and keep the opposite side still. */
function resizeChatBubble(start: ChatBubbleRect, dx: number, dy: number, edge: ChatResizeEdge): ChatBubbleRect {
  const fixedRight = start.left + start.width;
  const fixedBottom = start.top + start.height;
  const fromLeft = edge === 'w' || edge === 'nw' || edge === 'sw';
  const fromRight = edge === 'e' || edge === 'ne' || edge === 'se';
  const fromTop = edge === 'n' || edge === 'nw' || edge === 'ne';
  const fromBottom = edge === 's' || edge === 'sw' || edge === 'se';
  const maxWidth = Math.max(CHAT_BUBBLE_MIN_WIDTH, window.innerWidth - CHAT_BUBBLE_VIEWPORT_MARGIN * 2);
  const maxHeight = Math.max(CHAT_BUBBLE_MIN_HEIGHT, window.innerHeight - CHAT_BUBBLE_VIEWPORT_MARGIN * 2);
  const width = fromLeft || fromRight
    ? Math.min(maxWidth, Math.max(CHAT_BUBBLE_MIN_WIDTH, fromLeft ? start.width - dx : start.width + dx))
    : start.width;
  const height = fromTop || fromBottom
    ? Math.min(maxHeight, Math.max(CHAT_BUBBLE_MIN_HEIGHT, fromTop ? start.height - dy : start.height + dy))
    : start.height;
  const left = Math.min(
    Math.max(CHAT_BUBBLE_VIEWPORT_MARGIN, fromLeft ? fixedRight - width : start.left),
    Math.max(CHAT_BUBBLE_VIEWPORT_MARGIN, window.innerWidth - width - CHAT_BUBBLE_VIEWPORT_MARGIN),
  );
  const top = Math.min(
    Math.max(CHAT_BUBBLE_VIEWPORT_MARGIN, fromTop ? fixedBottom - height : start.top),
    Math.max(CHAT_BUBBLE_VIEWPORT_MARGIN, window.innerHeight - height - CHAT_BUBBLE_VIEWPORT_MARGIN),
  );
  return { left, top, width, height };
}

/** Earpiece / Bluetooth / speaker switching on phones is not wired to real audio output yet. */
const MOBILE_AUDIO_ROUTE_SUPPORTED = false;
const CHAT_BUBBLE_MIN_WIDTH = 300;
const CHAT_BUBBLE_MIN_HEIGHT = 260;
const CHAT_BUBBLE_VIEWPORT_MARGIN = 12;

/** Web：完整页面 URL；Electron 桌面：可唤起本机应用的 kloudmeet 深度链接（含当前查询参数）。 */
export function buildInviteLinkForClipboard(isDesktop: boolean): string {
  if (!isDesktop) {
    return typeof window !== 'undefined' ? window.location.href : '';
  }
  const u = new URL(window.location.href);
  const segments = u.pathname.split('/').filter(Boolean);
  const roomName = segments.pop() || '';
  return `kloudmeet://join/${encodeURIComponent(roomName)}${u.search}`;
}

function roomNameFromLocation(): string {
  if (typeof window === 'undefined') return '';
  const segments = new URL(window.location.href).pathname.split('/').filter(Boolean);
  return segments.pop() || '';
}

/** 会议内「复制邀请」正文（与首页会议卡片的 Copy Invite 结构类似） */
export function buildInMeetingInviteClipboardText(isDesktop: boolean): string {
  const roomName = roomNameFromLocation();
  const link = buildInviteLinkForClipboard(isDesktop);
  return [
    'You are invited to a Kloud Meeting',
    '',
    `Meeting ID: ${roomName}`,
    `Join meeting: ${link}`,
    '',
    'Please join a few minutes early to test your audio and video setup.',
  ].join('\n');
}

interface KloudMeetToolbarProps {
  activeView: ViewMode;
  onViewChange: (view: ViewMode) => void;
  onExit: () => void;
  micEnabled: boolean;
  camEnabled: boolean;
  onToggleMic: () => void;
  onToggleCam: () => void;
  onShareScreen: () => void;
  screenShareActive: boolean;
  canShareScreen: boolean;
  isDrawingMode: boolean;
  onToggleDrawingMode: () => void;
  isRemoteControlMode: boolean;
  onToggleRemoteControlMode: () => void;
  remoteControlPending?: boolean;
  hasScreenShare: boolean;
  isDesktop: boolean;
  canSwitchViews: boolean;
  /**
   * Design mode lives in the LiveDoc panel's Documents tab: the shared link is a row there
   * (clicking it shows the design), and "Link" sits with the upload options.
   */
  designItem?: LiveDocDesignItem | null;
  /** Switch the stage to the shared design (people who may switch views) */
  onShowDesign?: () => void;
  /** Open "Show a link" (people who may switch views) */
  onAddDesignLink?: () => void;
  /** Webcam 子布局：Tile 宫格 / Spotlight 焦点 */
  webcamLayoutMode?: WebcamLayoutMode;
  onWebcamLayoutChange?: (mode: WebcamLayoutMode) => void;
  /** The viewer's own gallery settings, shown in the Video menu for everyone */
  galleryPrefs?: GalleryPrefs;
  onGalleryPrefsChange?: (prefs: GalleryPrefs) => void;
  /** Host / Co-host / Presenter：可切换 LiveDoc Annotation */
  canToggleLiveDocAnnotation?: boolean;
  /**
   * Host / Co-host / Presenter（含 Co-Presenter）：
   * 协作文档菜单、摄像头视图入口、More→AI演讲 可见；随实时身份变化更新
   */
  canShowOperatorMenus?: boolean;
  /**
   * 普通参会者是否显示文档 AI。主持人和联席身份始终可见。
   * 缺省为显示。
   */
  participantLiveDocAi?: boolean;
  /** 在不切换当前视图的前提下，后台挂载并初始化 LiveDoc iframe */
  onPrepareLiveDoc?: () => void;
  chatOpen: boolean;
  onToggleChat: () => void;
  attendeeOpen: boolean;
  onToggleAttendee: () => void;
  onOpenSheet?: () => void;
  /** The leave menu opened or closed (the mini window steps aside so it doesn't cover it) */
  onExitMenuOpenChange?: (open: boolean) => void;
  /** 桌面端：Chat 气泡内容（移动端不传，沿用父级浮层） */
  chatPanelSlot?: React.ReactNode;
  /** 桌面端：Attendees 气泡内容 */
  attendeePanelSlot?: React.ReactNode;
  /** Only host/co-host can end meeting for everyone */
  canEndForAll?: boolean;
  /** Callback to end meeting for all participants (host/co-host only) */
  onEndForAll?: () => void;
  /** Only host/co-host can start/stop recording */
  canRecord?: boolean;
  isRecording?: boolean;
  onOpenRecordPopup?: () => void;
  onStopRecording?: () => void;
  /** Shared recording state (paused, layout, host-only, sync transcript) */
  recordingState?: RecordingState;
  /** Desktop: recording status and the weak-connection hint in the meeting's top-left corner */
  showCornerStatus?: boolean;
  /** The host may change who can record and sync transcript */
  canChangeRecordingPolicy?: boolean;
  onRecordingAction?: (action: 'pause' | 'resume') => void;
  onRecordingSettings?: (patch: {
    mode?: RecordingMode;
    hostOnly?: boolean;
    syncTranscript?: boolean;
  }) => void;
  /** Opens the Help modal */
  onOpenHelp?: () => void;
  /** Whether local user can mute/unmute all participants */
  canMuteAll?: boolean;
  /** Whether mute-all is currently active (so button shows unmute state) */
  muteAllActive?: boolean;
  onMuteAll?: () => void;
  onUnmuteAll?: () => void;
  /** Whether the local user's hand is currently raised */
  handRaised?: boolean;
  onToggleHand?: () => void;
  /** Number of raised hands; already zeroed out by the caller for non-managers */
  raisedHandCount?: number;
  /** Whether this local user has been force-muted by the host (distinct from voluntary self-mute) */
  isMutedByHost?: boolean;
  /** Whether this local user's camera was disabled by the host */
  isCamDisabledByHost?: boolean;
  /** Only host/co-host can toggle captions */
  canToggleCaptions?: boolean;
  /** Whether captions are currently active */
  captionsEnabled?: boolean;
  /** This participant's own captions while they are on: a dot on the CC button when not ok */
  captionsHealth?: 'ok' | 'reconnecting' | 'failed';
  onToggleCaptions?: () => void;
  /** Reading languages in the meeting, shown in the captions dialog */
  captionRoomLanguages?: CaptionLanguage[];
  /** 网页端 Document PiP：本次会议内记住 */
  canDocumentPip?: boolean;
  documentPipEnabled?: boolean;
  onToggleDocumentPip?: () => void;
  onOpenDesktopApp?: () => void;
  /** LiveKit participant JWT，LiveDoc AI Summary 拉取本场聊天 */
  livekitToken?: string;
  /** 桌面底栏左侧显示的会议名称；缺省时回退为 URL 中的房间号 */
  meetingTitle?: string;
  /** 桌面底栏 Chats 角标（未读数）；缺省 / 0 时不显示 */
  chatBadgeCount?: number;
  /** 未读里有人 @ 了自己或所有人 */
  chatMentioned?: boolean;
}

/* ───────── Desktop bar icons (Google Meet–style stroke set) ───────── */
const ICON_STROKE = {
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 2,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
  'aria-hidden': true,
};
/** Record: a ring with a red dot, the same on the desktop toolbar and the phone's top row. */
const IconRecord = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
    <circle cx="12" cy="12" r="9" />
    <circle cx="12" cy="12" r="4.5" fill="#ff5449" stroke="none" />
  </svg>
);

const IconMicOn = () => (
  <svg viewBox="0 0 24 24" {...ICON_STROKE}>
    <rect x="9" y="3" width="6" height="11" rx="3" />
    <path d="M5 11a7 7 0 0014 0M12 18v3" />
  </svg>
);
const IconMicOff = () => (
  <svg viewBox="0 0 24 24" {...ICON_STROKE}>
    <path d="M9 9v2a3 3 0 005 2.2M15 9.3V6a3 3 0 00-5.6-1.5M5 11a7 7 0 0011.5 5.4M19 11a7 7 0 01-.6 2.8M12 18v3" />
    <path className={styles.offSlash} d="M3 3l18 18" />
  </svg>
);
const IconCamOn = () => (
  <svg viewBox="0 0 24 24" {...ICON_STROKE}>
    <rect x="3" y="6" width="12" height="12" rx="3" />
    <path d="M15 10l6-3v10l-6-3z" />
  </svg>
);
const IconCamOff = () => (
  <svg viewBox="0 0 24 24" {...ICON_STROKE}>
    <path d="M15 10l6-3v10l-6-3M15 13.5V16a2 2 0 01-2 2H5a2 2 0 01-2-2V8a2 2 0 012-2h2M11 6h2a2 2 0 012 2v2" />
    <path className={styles.offSlash} d="M3 3l18 18" />
  </svg>
);
const IconSpeaker = () => (
  <svg viewBox="0 0 24 24" {...ICON_STROKE}>
    <path d="M11 5L6 9H3v6h3l5 4z" />
    <path d="M15.5 8.5a5 5 0 010 7M18.5 5.5a9 9 0 010 13" />
  </svg>
);
const IconChevronUp = () => (
  <svg viewBox="0 0 24 24" {...ICON_STROKE} strokeWidth={2.4}>
    <path d="M18 15l-6-6-6 6" />
  </svg>
);
const IconDoc = () => (
  <svg viewBox="0 0 24 24" {...ICON_STROKE}>
    <path d="M14 3H6a2 2 0 00-2 2v14a2 2 0 002 2h12a2 2 0 002-2V9z" />
    <path d="M14 3v6h6M8 13h8M8 17h5" />
  </svg>
);
const IconTile = () => (
  <svg viewBox="0 0 24 24" {...ICON_STROKE}>
    <rect x="3" y="3" width="7" height="7" rx="2" />
    <rect x="14" y="3" width="7" height="7" rx="2" />
    <rect x="3" y="14" width="7" height="7" rx="2" />
    <rect x="14" y="14" width="7" height="7" rx="2" />
  </svg>
);
const IconSpotlight = () => (
  <svg viewBox="0 0 24 24" {...ICON_STROKE}>
    <rect x="3" y="5" width="12" height="14" rx="2" />
    <rect x="17" y="5" width="4" height="3.5" rx="0.8" />
    <rect x="17" y="10.25" width="4" height="3.5" rx="0.8" />
    <rect x="17" y="15.5" width="4" height="3.5" rx="0.8" />
  </svg>
);
const IconShareScreen = () => (
  <svg viewBox="0 0 24 24" {...ICON_STROKE}>
    <rect x="3" y="4" width="18" height="13" rx="3" />
    <path d="M8 21h8M12 17v4M12 7v6M9 10l3-3 3 3" />
  </svg>
);
const IconHand = () => (
  <svg viewBox="0 0 24 24" {...ICON_STROKE}>
    <path d="M8 13V5.5a1.5 1.5 0 013 0V11M11 10V4.5a1.5 1.5 0 013 0V11M14 10.5V6a1.5 1.5 0 013 0v7.5a7 7 0 01-7 7h-.5A6.5 6.5 0 013 14l-.5-1.2a1.5 1.5 0 012.6-1.5L8 15" />
  </svg>
);
const IconDots = () => (
  <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    <circle cx="12" cy="5" r="1.9" />
    <circle cx="12" cy="12" r="1.9" />
    <circle cx="12" cy="19" r="1.9" />
  </svg>
);
const IconHangUp = () => (
  <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    <path d="M12 9c-1.6 0-3.15.25-4.6.72v3.1c0 .39-.23.74-.56.9-.98.49-1.87 1.12-2.66 1.85-.18.18-.43.28-.7.28-.28 0-.53-.11-.71-.29L.29 13.08a.996.996 0 010-1.41C3.34 8.78 7.46 7 12 7s8.66 1.78 11.71 4.67c.39.39.39 1.02 0 1.41l-2.48 2.48c-.18.18-.43.29-.71.29-.27 0-.52-.1-.7-.28-.79-.73-1.68-1.36-2.66-1.85a1 1 0 01-.56-.9v-3.1C15.15 9.25 13.6 9 12 9z" />
  </svg>
);
/** Leave (desktop bar): door-and-arrow, as in the design; the phone glyph stays on mobile */
const IconLeave = () => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
    <polyline points="16 17 21 12 16 7" />
    <line x1="21" x2="9" y1="12" y2="12" />
  </svg>
);
const IconCaptions = () => (
  <svg viewBox="0 0 24 24" {...ICON_STROKE}>
    <rect x="3" y="5" width="18" height="14" rx="3" />
    <path d="M10 10.5a2 2 0 100 3M16 10.5a2 2 0 100 3" />
  </svg>
);
const IconPeople = () => (
  <svg viewBox="0 0 24 24" {...ICON_STROKE}>
    <circle cx="9" cy="8" r="3.5" />
    <path d="M2.5 20a6.5 6.5 0 0113 0M16 4.5a3.5 3.5 0 010 7M18 14a6.5 6.5 0 013.5 6" />
  </svg>
);
const IconChat = () => (
  <svg viewBox="0 0 24 24" {...ICON_STROKE}>
    <path d="M21 12a8 8 0 01-11.6 7.1L4 20l1-4.6A8 8 0 1121 12z" />
  </svg>
);
const IconLink = () => (
  <svg viewBox="0 0 24 24" {...ICON_STROKE}>
    <path d="M10 14a4 4 0 005.7 0l3-3a4 4 0 00-5.7-5.7l-1 1M14 10a4 4 0 00-5.7 0l-3 3a4 4 0 005.7 5.7l1-1" />
  </svg>
);
/** Desktop side panel widths (Doc AI needs room for its tabs and file rows) and its gutter. */
const DOCK_WIDTH = 360;
const DOCK_WIDTH_DOC_AI = 400;
const DOCK_GAP = 16;
/** Side panel header: pop the chat out into its own movable window. */
/** The close mark used by every panel and menu header (same drawing as Doc AI's). */
const IconClose = () => (
  <svg
    width="18"
    height="18"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    aria-hidden="true"
  >
    <path d="M6 6l12 12M18 6L6 18" />
  </svg>
);

const IconPopOut = () => (
  <svg viewBox="0 0 24 24" width="18" height="18" {...ICON_STROKE}>
    <path d="M14 4h6v6M20 4l-8 8M18 14v4a2 2 0 01-2 2H6a2 2 0 01-2-2V8a2 2 0 012-2h4" />
  </svg>
);
/** Popped-out chat header: put it back in the side panel. */
const IconDockRight = () => (
  <svg viewBox="0 0 24 24" width="18" height="18" {...ICON_STROKE}>
    <rect x="3" y="4" width="18" height="16" rx="2" />
    <path d="M14 4v16" />
  </svg>
);
/** Invite menu: "Copy Invite" copies the full invitation text (title, link, code). */
const IconInviteText = () => (
  <svg viewBox="0 0 24 24" {...ICON_STROKE}>
    <rect x="8" y="8" width="12" height="13" rx="2" />
    <path d="M16 8V5a2 2 0 00-2-2H6a2 2 0 00-2 2v11a2 2 0 002 2h2M11 12.5h6M11 16h4" />
  </svg>
);
const IconSmartCam = () => (
  <svg viewBox="0 0 24 24" {...ICON_STROKE}>
    <rect x="3" y="5" width="18" height="14" rx="3" />
    <rect x="12" y="11" width="7" height="6" rx="1.5" />
  </svg>
);
const IconPen = () => (
  <svg viewBox="0 0 24 24" {...ICON_STROKE}>
    <path d="M16.86 4.49l1.69-1.69a1.88 1.88 0 112.65 2.65L6.83 19.82a4.5 4.5 0 01-1.9 1.13l-2.68.8.8-2.68a4.5 4.5 0 011.13-1.9L16.86 4.49z" />
  </svg>
);
const IconCursor = () => (
  <svg viewBox="0 0 24 24" {...ICON_STROKE}>
    <path d="M15.04 21.67L13.68 16.6m0 0l-2.51 2.23.57-9.47 5.23 7.92-3.29-.67zM7.52 15.32A8.25 8.25 0 1120.25 10.5M8.29 14.21A5.25 5.25 0 1117.25 10.5" />
  </svg>
);

export function KloudMeetToolbar({
  activeView,
  onViewChange,
  onExit,
  onEndForAll,
  micEnabled,
  camEnabled,
  onToggleMic,
  onToggleCam,
  onShareScreen,
  screenShareActive,
  canShareScreen,
  isDrawingMode,
  onToggleDrawingMode,
  isRemoteControlMode,
  onToggleRemoteControlMode,
  remoteControlPending,
  hasScreenShare,
  isDesktop,
  canSwitchViews,
  designItem,
  onShowDesign,
  onAddDesignLink,
  webcamLayoutMode: webcamLayoutModeProp,
  onWebcamLayoutChange,
  galleryPrefs,
  onGalleryPrefsChange,
  canToggleLiveDocAnnotation = false,
  canShowOperatorMenus = false,
  participantLiveDocAi = true,
  onPrepareLiveDoc,
  chatOpen,
  onToggleChat,
  attendeeOpen,
  onToggleAttendee,
  onOpenSheet,
  onExitMenuOpenChange,
  chatPanelSlot,
  attendeePanelSlot,
  canEndForAll,
  canRecord = false,
  isRecording,
  onOpenRecordPopup,
  onStopRecording,
  recordingState,
  showCornerStatus = true,
  canChangeRecordingPolicy = false,
  onRecordingAction,
  onRecordingSettings,
  onOpenHelp,
  canMuteAll,
  muteAllActive,
  onMuteAll,
  onUnmuteAll,
  handRaised = false,
  onToggleHand,
  raisedHandCount = 0,
  isMutedByHost,
  isCamDisabledByHost,
  canToggleCaptions,
  captionsEnabled,
  captionsHealth = 'ok',
  onToggleCaptions,
  captionRoomLanguages,
  canDocumentPip = false,
  documentPipEnabled = false,
  onToggleDocumentPip,
  onOpenDesktopApp,
  livekitToken = '',
  meetingTitle,
  chatBadgeCount = 0,
  chatMentioned = false,
}: KloudMeetToolbarProps) {
  const [visible, setVisible] = useState(true);
  const [accountName, setAccountName] = useState<string | null>(null);
  const [signInOpen, setSignInOpen] = useState(false);
  const { t } = useI18n();
  /** 新增文案在 locale 文件补齐前回退到英文，避免直接显示 key */
  const tr = React.useCallback(
    (key: string, fallback: string) => {
      const v = t(key);
      return v === key ? fallback : v;
    },
    [t],
  );
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const maybeRoom = useMaybeRoomContext();

  useEffect(() => {
    const syncAccount = () => {
      const user = readStoredKloudUser();
      setAccountName(user ? user.displayName || user.username : null);
    };
    syncAccount();
    window.addEventListener(KLOUD_AUTH_CHANGED, syncAccount);
    return () => window.removeEventListener(KLOUD_AUTH_CHANGED, syncAccount);
  }, []);
  const videoBackground = useRoomVideoBackground(maybeRoom);
  const [backgroundDialogOpen, setBackgroundDialogOpen] = useState(false);
  const [inviteMenuOpen, setInviteMenuOpen] = useState(false);
  const [viewModeMenuOpen, setViewModeMenuOpen] = useState(false);
  /** Screen share segment's menu: annotate / remote control (desktop app, during a share) */
  const [shareToolsOpen, setShareToolsOpen] = useState(false);
  /** 未受控时本地兜底；父级传入 webcamLayoutMode 时以父级为准 */
  const [webcamLayoutModeLocal, setWebcamLayoutModeLocal] = useState<WebcamLayoutMode>('tile');
  const webcamLayoutMode = webcamLayoutModeProp ?? webcamLayoutModeLocal;
  const setWebcamLayoutMode = (mode: WebcamLayoutMode) => {
    setWebcamLayoutModeLocal(mode);
    onWebcamLayoutChange?.(mode);
  };
  const toolbarRef = useRef<HTMLDivElement | null>(null);
  // Floating chips above the bar (e.g. the SmartCam suggestion) sit on --km-toolbar-h, so a bar
  // that wraps to a second row in a narrow window never covers them or Leave.
  useEffect(() => {
    const el = toolbarRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const root = document.documentElement;
    const apply = () =>
      root.style.setProperty(
        '--km-toolbar-h',
        `${Math.round(el.getBoundingClientRect().height)}px`,
      );
    apply();
    const observer = new ResizeObserver(apply);
    observer.observe(el);
    return () => {
      observer.disconnect();
      root.style.removeProperty('--km-toolbar-h');
    };
  }, []);
  const moreMenuBtnRef = useRef<HTMLButtonElement | null>(null);
  const recordMenuBtnRef = useRef<HTMLButtonElement | null>(null);
  // Desktop toolbar Record button; the recording menu opens over whichever of the two was used.
  const recordBarBtnRef = useRef<HTMLButtonElement | null>(null);
  const recordingAnchor = useRef<'corner' | 'bar'>('corner');
  const exitMenuBtnRef = useRef<HTMLButtonElement | null>(null);
  const chatMenuBtnRef = useRef<HTMLButtonElement | null>(null);
  const attendeeMenuBtnRef = useRef<HTMLButtonElement | null>(null);
  const liveDocAiBtnRef = useRef<HTMLButtonElement | null>(null);
  const desktopBubbleRef = useRef<HTMLDivElement | null>(null);

  type BubblePos = {
    top: number;
    left: number;
    width: number;
    arrowLeft: number;
    maxHeight: number;
    /** 桌面端 Chat/Attendees：默认固定高度（空间不足则取可用高度） */
    height?: number;
  };
  const [desktopBubblePos, setDesktopBubblePos] = useState<BubblePos | null>(null);
  const [chatBubbleRect, setChatBubbleRect] = useState<ChatBubbleRect | null>(() => {
    if (typeof window === 'undefined') return null;
    try {
      const raw = sessionStorage.getItem('skymeet-chat-bubble');
      if (!raw) return null;
      const parsed: unknown = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') return null;
      const record = parsed as Record<string, unknown>;
      const top = record.top;
      const left = record.left;
      const width = record.width;
      const height = record.height;
      if (
        typeof top === 'number' && Number.isFinite(top) &&
        typeof left === 'number' && Number.isFinite(left) &&
        typeof width === 'number' && Number.isFinite(width) &&
        typeof height === 'number' && Number.isFinite(height)
      ) {
        return { top, left, width, height };
      }
    } catch {
      return null;
    }
    return null;
  });
  /** Desktop chat: docked in the side panel (default) or popped out as the movable window. */
  const [chatFloating, setChatFloating] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    try {
      return localStorage.getItem('km-chat-floating') === '1';
    } catch {
      return false;
    }
  });
  const setChatFloatingSaved = useCallback((next: boolean) => {
    setChatFloating(next);
    try {
      localStorage.setItem('km-chat-floating', next ? '1' : '0');
    } catch {
      /* ignore */
    }
  }, []);
  const [isChatBubbleInteracting, setIsChatBubbleInteracting] = useState(false);
  const chatBubbleInteractionRef = useRef<ChatBubbleInteraction | null>(null);
  const chatDragCleanupRef = useRef<(() => void) | null>(null);
  const chatBubbleRectRef = useRef<ChatBubbleRect | null>(null);
  chatBubbleRectRef.current = chatBubbleRect;

  type ActionSheetType = 'views' | 'more' | 'exit' | 'recording' | 'speaker' | null;
  const [activeSheet, setActiveSheet] = useState<ActionSheetType>(null);
  /** False for the click that opened the recording menu, so that click cannot select a mode. */
  const [recordingMenuArmed, setRecordingMenuArmed] = useState(false);
  const activeSheetRef = useRef<ActionSheetType>(null);
  activeSheetRef.current = activeSheet;
  const visibleRef = useRef(visible);
  visibleRef.current = visible;
  const attendeeOpenRef = useRef(attendeeOpen);
  attendeeOpenRef.current = attendeeOpen;
  const lastPointerClientYRef = useRef(0);
  const lastPointerClientXRef = useRef(0);
  const desktopAutoHideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** 父页自行隐藏底栏（如离开 3s）后，与插件 chrome 状态可能短暂不同步 */
  const parentOnlyHiddenRef = useRef(false);
  const chatOpenRef = useRef(chatOpen);
  chatOpenRef.current = chatOpen;
  const inviteMenuOpenRef = useRef(inviteMenuOpen);
  inviteMenuOpenRef.current = inviteMenuOpen;
  const isMobile = useToolbarIsMobile();
  const isLandscape = useIsLandscape();
  const [showSTTSettings, setShowSTTSettings] = useState(false);
  const [localSubtitleVisible, setLocalSubtitleVisible] = useState(true);
  const [liveDocPluginLoaded, setLiveDocPluginLoaded] = useState(false);
  const [liveDocActionDialogVisible, setLiveDocActionDialogVisible] = useState(false);
  const [liveDocMenuVisible, setLiveDocMenuVisible] = useState(false);
  /** 屏幕共享中请求切到 LiveDoc：确认前先挂起这次操作 */
  const [liveDocShareWarnOpen, setLiveDocShareWarnOpen] = useState(false);
  const pendingLiveDocActionRef = useRef<(() => void) | null>(null);
  const [liveDocAnnotationEnabled, setLiveDocAnnotationEnabled] = useState(true);
  /** LiveDoc SyncPlayer / AI Present 播放中：禁用底栏 catch 层，避免挡住 #syncplayer */
  const [syncPlayerActive, setSyncPlayerActive] = useState(false);
  const syncPlayerActiveRef = useRef(false);
  syncPlayerActiveRef.current = syncPlayerActive;
  const [liveDocBubblePos, setLiveDocBubblePos] = useState<{
    top: number;
    left: number;
    width: number;
    height: number;
    arrowLeft: number;
  } | null>(null);
  // Uploads keep LiveDoc connected after the panel closes, so every file still gets its answer
  const [liveDocUploadsPending, setLiveDocUploadsPending] = useState(false);
  const observedRecording = canChangeRecordingPolicy && activeView === 'liveDoc' && !hasScreenShare &&
    recordingState?.active && !recordingState.paused ? recordingState.recordingId : undefined;
  const liveDocAiBridge = useLiveDocAiBridge(liveDocMenuVisible || liveDocUploadsPending || !!observedRecording);
  const documents = liveDocAiBridge.state?.documents;
  const currentPage = observedRecording && documents?.items?.find(item => item.isCurrent && item.itemId === documents.currentItemId);
  const observation = JSON.stringify(pageObservation(currentPage));
  useEffect(() => {
    if (!observedRecording || observation === 'null') return;
    const timer = window.setTimeout(() => {
      void authFetch(`/api/recordings/${observedRecording}/document-evidence`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: observation,
      }).catch(() => {});
    }, 250);
    return () => window.clearTimeout(timer);
  }, [observedRecording, observation]);
  const liveDocUploads = useLiveDocUploadQueue(liveDocAiBridge);
  useEffect(() => setLiveDocUploadsPending(liveDocUploads.active), [liveDocUploads.active]);
  const closeLiveDocAiMenu = React.useCallback(() => setLiveDocMenuVisible(false), []);

  const clampChatBubbleRect = React.useCallback((rect: ChatBubbleRect): ChatBubbleRect => {
    if (typeof window === 'undefined') return rect;

    const maxWidth = Math.max(
      CHAT_BUBBLE_MIN_WIDTH,
      window.innerWidth - CHAT_BUBBLE_VIEWPORT_MARGIN * 2,
    );
    const maxHeight = Math.max(
      CHAT_BUBBLE_MIN_HEIGHT,
      window.innerHeight - CHAT_BUBBLE_VIEWPORT_MARGIN * 2,
    );
    const width = Math.min(maxWidth, Math.max(CHAT_BUBBLE_MIN_WIDTH, rect.width));
    const height = Math.min(maxHeight, Math.max(CHAT_BUBBLE_MIN_HEIGHT, rect.height));
    const left = Math.min(
      Math.max(CHAT_BUBBLE_VIEWPORT_MARGIN, rect.left),
      Math.max(
        CHAT_BUBBLE_VIEWPORT_MARGIN,
        window.innerWidth - width - CHAT_BUBBLE_VIEWPORT_MARGIN,
      ),
    );
    const top = Math.min(
      Math.max(CHAT_BUBBLE_VIEWPORT_MARGIN, rect.top),
      Math.max(
        CHAT_BUBBLE_VIEWPORT_MARGIN,
        window.innerHeight - height - CHAT_BUBBLE_VIEWPORT_MARGIN,
      ),
    );

    return { top, left, width, height };
  }, []);

  useEffect(() => {
    parentOnlyHiddenRef.current = false;
    setSyncPlayerActive(false);
    syncPlayerActiveRef.current = false;
    setVisible(true);
  }, [activeView]);

  useEffect(() => {
    if (!chatOpen) {
      chatDragCleanupRef.current?.();
      chatDragCleanupRef.current = null;
      chatBubbleInteractionRef.current = null;
      setIsChatBubbleInteracting(false);
      return;
    }
    setChatBubbleRect((prev) => {
      if (!prev) return prev;
      const next = clampChatBubbleRect(prev);
      if (
        next.top === prev.top &&
        next.left === prev.left &&
        next.width === prev.width &&
        next.height === prev.height
      ) {
        return prev;
      }
      return next;
    });
  }, [chatOpen, clampChatBubbleRect]);

  useEffect(() => {
    if (!chatBubbleRect) return;
    try {
      sessionStorage.setItem('skymeet-chat-bubble', JSON.stringify(chatBubbleRect));
    } catch {
      /* private mode */
    }
  }, [chatBubbleRect]);

  const clearDesktopToolbarAutoHide = React.useCallback(() => {
    if (desktopAutoHideTimerRef.current) {
      clearTimeout(desktopAutoHideTimerRef.current);
      desktopAutoHideTimerRef.current = null;
    }
  }, []);

  const scheduleDesktopToolbarAutoHide = React.useCallback(() => {
    if (isMobile) return;
    if (
      activeSheetRef.current ||
      chatOpenRef.current ||
      attendeeOpenRef.current ||
      inviteMenuOpenRef.current
    ) {
      return;
    }
    clearDesktopToolbarAutoHide();
    desktopAutoHideTimerRef.current = setTimeout(() => {
      desktopAutoHideTimerRef.current = null;
      if (
        activeSheetRef.current ||
        chatOpenRef.current ||
        attendeeOpenRef.current ||
        inviteMenuOpenRef.current
      ) {
        return;
      }
      if (visibleRef.current) {
        parentOnlyHiddenRef.current = true;
      }
      setVisible(false);
    }, 3000);
  }, [isMobile, clearDesktopToolbarAutoHide]);

  const revealToolbar = () => {
    // Sync/AI Present：底栏盖住 #syncplayer，禁止唤出
    if (syncPlayerActiveRef.current) return;
    clearDesktopToolbarAutoHide();
    parentOnlyHiddenRef.current = false;
    setVisible(true);
  };

  const isRelatedChromeTarget = React.useCallback((target: EventTarget | null): boolean => {
    if (!(target instanceof Element)) return false;
    return !!(
      toolbarRef.current?.contains(target) ||
      desktopBubbleRef.current?.contains(target) ||
      target.closest?.('.lk-device-menu, .lk-menu, .kloud-modal')
    );
  }, []);

  const handleToolbarMouseEnter = () => {
    if (isMobile) return;
    clearDesktopToolbarAutoHide();
  };

  const handleToolbarMouseLeave = (e: React.MouseEvent) => {
    if (isMobile) return;
    if (isRelatedChromeTarget(e.relatedTarget)) return;
    scheduleDesktopToolbarAutoHide();
  };

  useEffect(() => {
    if (isMobile) return;
    if (activeSheet || chatOpen || attendeeOpen || inviteMenuOpen) {
      clearDesktopToolbarAutoHide();
    }
  }, [isMobile, activeSheet, chatOpen, attendeeOpen, inviteMenuOpen, clearDesktopToolbarAutoHide]);

  useEffect(() => () => clearDesktopToolbarAutoHide(), [clearDesktopToolbarAutoHide]);

  const getBottomNavZoneHeightPx = React.useCallback((): number => {
    const toolbarEl = toolbarRef.current;
    if (toolbarEl) {
      const h = toolbarEl.offsetHeight;
      if (h > 0) return h + 4;
    }
    return 80;
  }, []);

  const isClientYInBottomNavZone = React.useCallback(
    (clientY: number): boolean => {
      if (typeof window === 'undefined') return false;
      return clientY >= window.innerHeight - getBottomNavZoneHeightPx();
    },
    [getBottomNavZoneHeightPx],
  );

  useEffect(() => {
    const trackPointerY = (e: PointerEvent | TouchEvent | MouseEvent) => {
      if ('clientY' in e && typeof e.clientY === 'number') {
        lastPointerClientYRef.current = e.clientY;
        if ('clientX' in e && typeof e.clientX === 'number') {
          lastPointerClientXRef.current = e.clientX;
        }
        return;
      }
      if ('touches' in e && e.touches[0]) {
        lastPointerClientYRef.current = e.touches[0].clientY;
        lastPointerClientXRef.current = e.touches[0].clientX;
      }
    };
    window.addEventListener('pointerdown', trackPointerY, true);
    window.addEventListener('touchstart', trackPointerY, true);
    return () => {
      window.removeEventListener('pointerdown', trackPointerY, true);
      window.removeEventListener('touchstart', trackPointerY, true);
    };
  }, []);

  useEffect(() => {
    if (isMobile) return;
    const hoverSel = `.${styles.hoverZone}`;
    const chevronSel = `.${styles.chevronHandle}`;
    const tryReveal = (el?: EventTarget | null) => {
      if (visibleRef.current || syncPlayerActiveRef.current) return true;
      const hit =
        (el instanceof Element && (el.closest(hoverSel) || el.closest(chevronSel))) ||
        !!document.querySelector(hoverSel)?.matches(':hover') ||
        !!document.querySelector(chevronSel)?.matches(':hover');
      if (!hit) return false;
      parentOnlyHiddenRef.current = false;
      setVisible(true);
      return true;
    };
    const onMove = (e: MouseEvent) => {
      lastPointerClientXRef.current = e.clientX;
      lastPointerClientYRef.current = e.clientY;
      tryReveal(e.target);
    };
    let poll = 0;
    const stopPoll = () => {
      if (!poll) return;
      window.clearInterval(poll);
      poll = 0;
    };
    const onBlur = () => {
      stopPoll();
      poll = window.setInterval(() => {
        if (document.hasFocus() || tryReveal()) stopPoll();
      }, 100);
    };
    window.addEventListener('mousemove', onMove, { passive: true });
    window.addEventListener('pointerover', onMove, { capture: true, passive: true });
    window.addEventListener('focus', stopPoll);
    window.addEventListener('blur', onBlur);
    return () => {
      stopPoll();
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('pointerover', onMove, true);
      window.removeEventListener('focus', stopPoll);
      window.removeEventListener('blur', onBlur);
    };
  }, [isMobile]);

  useEffect(() => {
    try {
      const raw = localStorage.getItem('kloud-stt-settings');
      if (raw) {
        const parsed = JSON.parse(raw);
        if (typeof parsed.subtitleVisible === 'boolean') {
          setLocalSubtitleVisible(parsed.subtitleVisible);
        }
      } else {
        setLocalSubtitleVisible(true);
      }
    } catch (e) {}

    const handleSettingsChange = (e: Event) => {
      const customEvent = e as CustomEvent;
      if (customEvent.detail && typeof customEvent.detail.subtitleVisible === 'boolean') {
        setLocalSubtitleVisible(customEvent.detail.subtitleVisible);
      }
    };
    window.addEventListener('kloud-stt-settings-changed', handleSettingsChange);
    return () => window.removeEventListener('kloud-stt-settings-changed', handleSettingsChange);
  }, []);

  const closeInviteMenu = () => setInviteMenuOpen(false);
  const closeViewModeMenu = () => setViewModeMenuOpen(false);

  /* 桌面：Esc 关闭底栏自身的菜单（More / Exit / Recording / 邀请 / 摄像头布局 / 共享工具） */
  useEffect(() => {
    if (isMobile) return;
    if (!inviteMenuOpen && !viewModeMenuOpen && !shareToolsOpen && !activeSheet) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setInviteMenuOpen(false);
      setViewModeMenuOpen(false);
      setShareToolsOpen(false);
      setActiveSheet(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isMobile, inviteMenuOpen, viewModeMenuOpen, shareToolsOpen, activeSheet]);

  // The share tools menu goes with the share: never reopen by itself at the next one.
  // The chevron stays in the desktop app so people can find Annotate and Remote control; the
  // items work while a screen is shared, and the menu says why when they don't.
  const shareToolsAvailable = isDesktop;
  const shareToolsBlockedReason = !canSwitchViews
    ? tr('toolbar.shareToolsNeedRole', 'Hosts and presenters can annotate or take control')
    : !hasScreenShare
      ? tr('toolbar.shareToolsNeedShare', 'Available once someone shares a screen')
      : null;
  useEffect(() => {
    if (!shareToolsAvailable || !visible) setShareToolsOpen(false);
  }, [shareToolsAvailable, visible]);

  // Uploads that end while the panel is closed: say so here, the panel lists them for a retry
  const liveDocUploadFailureCount = liveDocUploads.failures.length;
  const liveDocUploadsWereActiveRef = useRef(false);
  useEffect(() => {
    const wasActive = liveDocUploadsWereActiveRef.current;
    liveDocUploadsWereActiveRef.current = liveDocUploads.active;
    if (!wasActive || liveDocUploads.active || liveDocMenuVisible || !liveDocUploadFailureCount) {
      return;
    }
    setToastMsg(
      liveDocUploadFailureCount === 1
        ? t('liveDocAi.uploadFailedToastOne')
        : t('liveDocAi.uploadFailedToastMany', { count: liveDocUploadFailureCount }),
    );
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToastMsg(null), 5000);
  }, [liveDocUploads.active, liveDocMenuVisible, liveDocUploadFailureCount, t]);

  // The background couldn't start (often at join): say so, since the camera then goes out without it.
  const backgroundFailed = videoBackground.status === 'failed';
  useEffect(() => {
    if (!backgroundFailed || backgroundDialogOpen) return;
    setToastMsg(t('background.failed'));
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToastMsg(null), 6000);
  }, [backgroundFailed, backgroundDialogOpen, t]);

  const showInviteToast = (msg: string) => {
    setToastMsg(msg);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToastMsg(null), 2000);
  };

  // Synchronous wrapper: close Chat/Attendee BEFORE opening a sheet
  const openSheet = (sheet: ActionSheetType) => {
    closeInviteMenu();
    closeViewModeMenu();
    // On desktop, Doc AI / Chat / People are a side panel and stay open beside a menu (as in Meet);
    // a popped-out chat window shares the menu's spot, so it still closes.
    if (isMobile) setLiveDocMenuVisible(false);
    if (sheet !== null && (isMobile || (chatOpen && chatFloating))) {
      onOpenSheet?.(); // closes Chat & Attendee in parent synchronously
    }
    if (sheet === 'recording') setRecordingMenuArmed(false);
    setActiveSheet(sheet);
  };

  useEffect(() => {
    if (activeSheet !== 'recording') return;
    const id = window.setTimeout(() => setRecordingMenuArmed(true), 0);
    return () => window.clearTimeout(id);
  }, [activeSheet]);

  useLayoutEffect(() => {
    if (activeSheet !== 'recording') return;
    const pin = () => {
      const list = document.querySelector('[data-recording-scroll]');
      if (list instanceof HTMLElement) list.scrollTop = 0;
    };
    pin();
    const frame = requestAnimationFrame(pin);
    return () => cancelAnimationFrame(frame);
  }, [activeSheet]);

  const handleToggleChat = () => {
    closeInviteMenu();
    closeViewModeMenu();
    setLiveDocMenuVisible(false);
    setActiveSheet(null); // close any open sheet
    onToggleChat();
  };

  const handleToggleAttendee = () => {
    closeInviteMenu();
    closeViewModeMenu();
    setLiveDocMenuVisible(false);
    setActiveSheet(null); // close any open sheet
    onToggleAttendee();
  };

  useEffect(() => {
    if (!visible) closeViewModeMenu();
  }, [visible]);

  const exitMenuOpen = activeSheet === 'exit';
  const onExitMenuOpenChangeRef = useRef(onExitMenuOpenChange);
  onExitMenuOpenChangeRef.current = onExitMenuOpenChange;
  useEffect(() => {
    onExitMenuOpenChangeRef.current?.(exitMenuOpen);
  }, [exitMenuOpen]);

  useEffect(() => {
    if (!inviteMenuOpen) return;
    const onDocMouseDown = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      if (!target?.closest('[data-invite-menu-anchor="true"]')) {
        setInviteMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocMouseDown);
    return () => document.removeEventListener('mousedown', onDocMouseDown);
  }, [inviteMenuOpen]);

  useEffect(() => {
    if (!shareToolsOpen) return;
    const onDocMouseDown = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      if (!target?.closest('[data-share-tools-anchor="true"]')) setShareToolsOpen(false);
    };
    document.addEventListener('mousedown', onDocMouseDown);
    return () => document.removeEventListener('mousedown', onDocMouseDown);
  }, [shareToolsOpen]);

  useEffect(() => {
    if (!viewModeMenuOpen) return;
    const onDocPointerDown = (event: MouseEvent | TouchEvent) => {
      const target = event.target as HTMLElement | null;
      if (!target?.closest('[data-view-mode-menu-anchor="true"]')) {
        setViewModeMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocPointerDown);
    document.addEventListener('touchstart', onDocPointerDown);
    return () => {
      document.removeEventListener('mousedown', onDocPointerDown);
      document.removeEventListener('touchstart', onDocPointerDown);
    };
  }, [viewModeMenuOpen]);

  const canUseMediaDevices =
    typeof window !== 'undefined' &&
    typeof navigator !== 'undefined' &&
    !!window.isSecureContext &&
    !!navigator.mediaDevices?.getUserMedia;
  const canEnumerateDevices = canUseMediaDevices && !!navigator.mediaDevices?.enumerateDevices;
  const [mobileAudioState, setMobileAudioState] = useState<'earpiece' | 'bluetooth' | 'speaker'>(
    'speaker',
  );

  // People (and Chat unless popped out) live in the desktop side panel, not in this bubble.
  type DesktopAnchorKind = 'more' | 'exit' | 'chat' | 'recording';
  const desktopAnchorBubbleKind: DesktopAnchorKind | null = !isMobile
    ? activeSheet === 'recording'
      ? 'recording'
      : activeSheet === 'more'
        ? 'more'
        : activeSheet === 'exit'
          ? 'exit'
          : chatOpen && chatPanelSlot && chatFloating
            ? 'chat'
            : null
    : null;

  useEffect(() => {
    if (!isMobile) return;
    // LiveDoc iframe drives chrome via Kloud-onMouseClick (200ms debounce in plugin).
    if (activeView === 'liveDoc') return;

    // Mobile webcam / screen share: tap blank area to hide toolbar + overlays (like LiveDoc).
    let hideTimer: ReturnType<typeof setTimeout> | null = null;
    let lastTouchTime = 0;

    // Watching a share with the phone on its side, the controls get out of the way sooner
    const hideAfterMs = isLandscape && hasScreenShare ? 5000 : 30000;
    const startTimer = () => {
      if (hideTimer) clearTimeout(hideTimer);
      hideTimer = setTimeout(() => {
        setVisible(false);
      }, hideAfterMs);
    };

    if (visible) {
      startTimer();
    } else if (hideTimer) {
      clearTimeout(hideTimer);
    }

    const isChromeTarget = (target: Element) =>
      !!(
        toolbarRef.current?.contains(target) ||
        target.closest?.('#mobileTopRightBtn') ||
        target.closest?.('[data-meeting-corner]') ||
        target.closest?.('.lk-device-menu') ||
        target.closest?.('.lk-menu') ||
        target.closest?.('.chat-overlay-panel') ||
        target.closest?.(`.${styles.actionSheetOverlay}`) ||
        target.closest?.(`.${styles.actionSheet}`) ||
        target.closest?.('.kloud-modal')
      );

    const isInteractiveVideoTarget = (target: Element) =>
      !!target.closest?.(
        'button, a, input, select, textarea, .kloud-custom-mic-indicator, .kloud-custom-cam-indicator',
      );

    const hideMobileChrome = () => {
      if (attendeeOpenRef.current) handleToggleAttendee();
      if (activeSheetRef.current) setActiveSheet(null);
      closeInviteMenu();
      closeViewModeMenu();
      setVisible(false);
    };

    const handleMobileBlankTap = (target: Element, clientY?: number) => {
      // 底部导航栏区域：不触发空白点击显隐（只能点向上按钮或底栏上方空白区）
      const y = typeof clientY === 'number' ? clientY : lastPointerClientYRef.current;
      if (isClientYInBottomNavZone(y)) {
        return;
      }

      if (isChromeTarget(target) || isInteractiveVideoTarget(target)) {
        if (visibleRef.current) startTimer();
        return;
      }

      if (!visibleRef.current) {
        setVisible(true);
        return;
      }

      hideMobileChrome();
    };

    const handleBodyClick = (e: MouseEvent | TouchEvent | PointerEvent) => {
      if (e.type === 'touchstart') {
        lastTouchTime = Date.now();
      } else if (e.type === 'click') {
        if (Date.now() - lastTouchTime < 1000) {
          return;
        }
      }

      let clientY: number | undefined;
      if ('clientY' in e && typeof e.clientY === 'number') {
        clientY = e.clientY;
      } else if ('touches' in e && e.touches[0]) {
        clientY = e.touches[0].clientY;
      }

      handleMobileBlankTap(e.target as Element, clientY);
    };

    const handleBlankTapEvent = (e: Event) => {
      const detail = (e as CustomEvent<{ target?: Element; clientY?: number }>).detail;
      handleMobileBlankTap(detail?.target ?? (document.body as Element), detail?.clientY);
    };

    const attachVideoWrapper = () => {
      const wrapper = document.querySelector('.sky-meet-video-wrapper');
      if (!wrapper) return undefined;
      const handler = (e: Event) => handleBodyClick(e as PointerEvent);
      wrapper.addEventListener('pointerdown', handler, { capture: true });
      return () => wrapper.removeEventListener('pointerdown', handler, { capture: true });
    };

    window.addEventListener('kloud-mobile-blank-tap', handleBlankTapEvent);
    document.addEventListener('click', handleBodyClick, { capture: true });
    document.addEventListener('touchstart', handleBodyClick, { capture: true, passive: true });
    document.addEventListener('pointerdown', handleBodyClick, { capture: true });

    let detachVideoWrapper = attachVideoWrapper();
    const attachTimer = window.setTimeout(() => {
      detachVideoWrapper?.();
      detachVideoWrapper = attachVideoWrapper();
    }, 400);

    return () => {
      if (hideTimer) clearTimeout(hideTimer);
      window.clearTimeout(attachTimer);
      detachVideoWrapper?.();
      window.removeEventListener('kloud-mobile-blank-tap', handleBlankTapEvent);
      document.removeEventListener('click', handleBodyClick, { capture: true });
      document.removeEventListener('touchstart', handleBodyClick, { capture: true });
      document.removeEventListener('pointerdown', handleBodyClick, { capture: true });
    };
  }, [
    isMobile,
    activeView,
    visible,
    chatOpen,
    attendeeOpen,
    activeSheet,
    inviteMenuOpen,
    isClientYInBottomNavZone,
    isLandscape,
    hasScreenShare,
  ]);

  // LiveDoc iframe click toggles toolbar (desktop + mobile when in iframe).
  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      const payload = event.data;
      const msgType =
        typeof payload === 'object' && payload !== null && 'type' in payload
          ? String((payload as { type?: unknown }).type ?? '')
          : '';

      if (msgType === 'Kloud-SyncPlayerActive') {
        const data =
          typeof payload === 'object' && payload !== null && 'data' in payload
            ? (payload as { data?: { active?: unknown } }).data
            : null;
        const active = data?.active === 1 || data?.active === true;
        setSyncPlayerActive(active);
        syncPlayerActiveRef.current = active;
        if (active) {
          parentOnlyHiddenRef.current = false;
          clearDesktopToolbarAutoHide();
          setVisible(false);
        }
        return;
      }

      if (msgType === 'Kloud-onMouseClick') {
        const data =
          typeof payload === 'object' && payload !== null && 'data' in payload
            ? (payload as { data?: { show?: unknown } }).data
            : null;
        let show = data?.show === 1 || data?.show === true;

        // SyncPlayer 播放中：始终压住底栏，且不要被 parentOnlyHidden 改判为显示
        if (syncPlayerActiveRef.current) {
          parentOnlyHiddenRef.current = false;
          setVisible(false);
          return;
        }

        // 父页曾单独隐藏底栏（离开 3s）时，插件仍认为可见，空白点击会先发 show:0。
        // 改判为显示，保留点击空白显隐（不改插件）。
        if (!show && parentOnlyHiddenRef.current) {
          show = true;
        }
        parentOnlyHiddenRef.current = false;

        setVisible(show);
        if (show) {
          clearDesktopToolbarAutoHide();
        }
        return;
      }

      // LiveDoc iframe：仅中间向上图标附近才唤出底栏
      if (msgType === 'mousemove') {
        if (isMobile) return;
        if (syncPlayerActiveRef.current) return;
        const data =
          typeof payload === 'object' && payload !== null && 'data' in payload
            ? (payload as { data?: { showBottomToolbar?: unknown } }).data
            : null;
        const showBottomToolbar =
          typeof data === 'object' &&
          data !== null &&
          'showBottomToolbar' in data &&
          !!(data as { showBottomToolbar?: unknown }).showBottomToolbar;
        if (showBottomToolbar) {
          clearDesktopToolbarAutoHide();
          parentOnlyHiddenRef.current = false;
          setVisible(true);
        }
        return;
      }

      if (msgType === 'onkloudloaded') {
        setLiveDocPluginLoaded(true);
        return;
      }

      if (msgType === 'showAnnotationPanel') {
        const status =
          typeof payload === 'object' && payload !== null && 'status' in payload
            ? (payload as { status?: unknown }).status
            : null;
        setLiveDocAnnotationEnabled(status === 1 || status === true);
        return;
      }

      if (msgType === 'onKloudActionDialogVisibleChange') {
        const data =
          typeof payload === 'object' && payload !== null && 'data' in payload
            ? (payload as { data?: { show?: number } }).data
            : null;
        setLiveDocActionDialogVisible(data?.show === 1);
        return;
      }
    };

    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [isMobile, clearDesktopToolbarAutoHide]);

  const canOpenLiveDocAi = canShowOperatorMenus || participantLiveDocAi;

  /* Desktop side panel (Meet style): Doc AI, Chat or People sit at the right of the stage and the
     stage (grid, LiveDoc, screen share) narrows beside it through --km-dock-w. One at a time. */
  const dockKind: 'docai' | 'chat' | 'attendee' | null = isMobile
    ? null
    : liveDocMenuVisible && canOpenLiveDocAi
      ? 'docai'
      : chatOpen && chatPanelSlot && !chatFloating
        ? 'chat'
        : attendeeOpen && attendeePanelSlot
          ? 'attendee'
          : null;
  const dockWidth = dockKind === 'docai' ? DOCK_WIDTH_DOC_AI : dockKind ? DOCK_WIDTH : 0;
  const [dockRect, setDockRect] = useState<{ top: number; height: number } | null>(null);

  useLayoutEffect(() => {
    const root = document.documentElement;
    if (!dockKind) {
      if (root.style.getPropertyValue('--km-dock-w')) {
        root.style.removeProperty('--km-dock-w');
        window.dispatchEvent(new Event('km-dock-change'));
      }
      setDockRect(null);
      return;
    }
    root.style.setProperty('--km-dock-w', `${dockWidth + DOCK_GAP}px`);
    window.dispatchEvent(new Event('km-dock-change'));
    const layout = () => {
      // The stage runs under the toolbar, so the panel stops at the toolbar's top edge.
      const r = document.querySelector('.main-meeting-area')?.getBoundingClientRect();
      const bar = moreMenuBtnRef.current?.closest(`.${styles.toolbar}`)?.getBoundingClientRect();
      const top = (r ? r.top : 0) + DOCK_GAP;
      const stageBottom = r && r.height > 0 ? r.bottom : window.innerHeight;
      const bottom = Math.min(stageBottom, bar && bar.height > 0 ? bar.top : window.innerHeight - 72) - DOCK_GAP;
      setDockRect((prev) =>
        prev && prev.top === top && prev.height === Math.max(240, bottom - top)
          ? prev
          : { top, height: Math.max(240, bottom - top) },
      );
    };
    layout();
    window.addEventListener('resize', layout);
    return () => window.removeEventListener('resize', layout);
  }, [dockKind, dockWidth]);

  useEffect(
    () => () => {
      document.documentElement.style.removeProperty('--km-dock-w');
    },
    [],
  );

  // 普通参会者被隐藏文档 AI，或失去操作者身份且会议不允许时，关掉面板
  useEffect(() => {
    if (canOpenLiveDocAi) return;
    setLiveDocMenuVisible(false);
    if (!liveDocActionDialogVisible) return;
    const iframe =
      (document.getElementById('sharedIframePlayer') as HTMLIFrameElement | null) ??
      document.querySelector<HTMLIFrameElement>('iframe[title="LiveDoc"]');
    iframe?.contentWindow?.postMessage({ type: 'Kloud-ToggleDocPopup', show: 0 }, '*');
    setLiveDocActionDialogVisible(false);
  }, [canOpenLiveDocAi, liveDocActionDialogVisible]);

  useLayoutEffect(() => {
    if (!liveDocMenuVisible) {
      setLiveDocBubblePos(null);
      return;
    }
    const anchorEl = liveDocAiBtnRef.current;
    if (!anchorEl) {
      setLiveDocBubblePos(null);
      return;
    }

    const layout = () => {
      const r = anchorEl.getBoundingClientRect();
      const width = Math.min(560, Math.max(320, window.innerWidth - 24));
      const availableHeight = Math.max(280, r.top - 16);
      const height = Math.min(520, Math.floor(availableHeight));
      const cx = r.left + r.width / 2;
      let left = cx - width / 2;
      left = Math.max(12, Math.min(left, window.innerWidth - width - 12));
      const arrowLeft = Math.round(Math.min(width - 18, Math.max(18, cx - left)));
      let top = r.top - height - 12;
      if (top < 10) top = 10;
      setLiveDocBubblePos({ top, left, width, height, arrowLeft });
    };

    layout();
    window.addEventListener('resize', layout);
    return () => window.removeEventListener('resize', layout);
  }, [liveDocMenuVisible, visible, isMobile]);

  // 失去 host/co-host 时关闭录制菜单
  useEffect(() => {
    if (canRecord || activeSheet !== 'recording') return;
    setActiveSheet(null);
  }, [canRecord, activeSheet]);

  useLayoutEffect(() => {
    if (!desktopAnchorBubbleKind || isMobile) {
      setDesktopBubblePos(null);
      return;
    }
    const anchorEl =
      desktopAnchorBubbleKind === 'recording'
        ? (recordingAnchor.current === 'bar' ? recordBarBtnRef.current : null) ?? recordMenuBtnRef.current
        : desktopAnchorBubbleKind === 'more'
          ? moreMenuBtnRef.current
          : desktopAnchorBubbleKind === 'exit'
            ? exitMenuBtnRef.current
            : desktopAnchorBubbleKind === 'chat'
              ? chatMenuBtnRef.current
              : attendeeMenuBtnRef.current;
    if (!anchorEl) {
      setDesktopBubblePos(null);
      return;
    }

    const isPanel = desktopAnchorBubbleKind === 'chat';
    const width = isPanel
      ? Math.min(400, Math.max(300, window.innerWidth - 24))
      : Math.min(300, Math.max(240, window.innerWidth - 24));

    let pass = 0;
    const layout = () => {
      const r = anchorEl.getBoundingClientRect();
      // Anchors in the top half (the recording chip in the top-left corner) open downwards
      const below = r.top < window.innerHeight / 2;
      const availableHeight = Math.max(
        240,
        below ? window.innerHeight - r.bottom - 24 : r.top - 24,
      );
      // more/exit/recording：用满按钮上方可用高度，内容够则不出现滚动条
      const preferredMaxHeight =
        desktopAnchorBubbleKind === 'chat'
          ? 500
          : availableHeight;
      const maxHeight = Math.min(preferredMaxHeight, Math.floor(availableHeight));
      const height = isPanel ? maxHeight : undefined;
      const cx = r.left + r.width / 2;
      let left = cx - width / 2;
      left = Math.max(12, Math.min(left, window.innerWidth - width - 12));
      const arrowLeft = Math.round(Math.min(width - 18, Math.max(18, cx - left)));
      const el = desktopBubbleRef.current;
      const h = el?.getBoundingClientRect().height || (isPanel ? 400 : 268);
      // Panel：使用固定高度，永远向上生长（底部贴着按钮）
      // Non-panel：根据真实内容高度向上定位，并受 maxHeight 限制
      let top = below ? r.bottom + 8 : r.top - (isPanel ? maxHeight : Math.min(h, maxHeight)) - 12;
      if (top < 10) top = 10;
      setDesktopBubblePos({ top, left, width, arrowLeft, maxHeight, height });
      pass++;
      if (pass < 2) requestAnimationFrame(layout);
    };

    layout();
  }, [
    desktopAnchorBubbleKind,
    isMobile,
    visible,
    chatOpen,
    attendeeOpen,
    inviteMenuOpen,
    activeView,
  ]);

  useEffect(() => {
    if (!desktopAnchorBubbleKind || isMobile) return;
    const anchorEl =
      desktopAnchorBubbleKind === 'recording'
        ? (recordingAnchor.current === 'bar' ? recordBarBtnRef.current : null) ?? recordMenuBtnRef.current
        : desktopAnchorBubbleKind === 'more'
          ? moreMenuBtnRef.current
          : desktopAnchorBubbleKind === 'exit'
            ? exitMenuBtnRef.current
            : desktopAnchorBubbleKind === 'chat'
              ? chatMenuBtnRef.current
              : attendeeMenuBtnRef.current;
    const isPanel = desktopAnchorBubbleKind === 'chat';
    const width = isPanel
      ? Math.min(400, Math.max(300, window.innerWidth - 24))
      : Math.min(300, Math.max(240, window.innerWidth - 24));
    const onResize = () => {
      if (!anchorEl) return;
      const r = anchorEl.getBoundingClientRect();
      // Anchors in the top half (the recording chip in the top-left corner) open downwards
      const below = r.top < window.innerHeight / 2;
      const availableHeight = Math.max(
        240,
        below ? window.innerHeight - r.bottom - 24 : r.top - 24,
      );
      const preferredMaxHeight =
        desktopAnchorBubbleKind === 'chat'
          ? 500
          : availableHeight;
      const maxHeight = Math.min(preferredMaxHeight, Math.floor(availableHeight));
      const height = isPanel ? maxHeight : undefined;
      const cx = r.left + r.width / 2;
      let left = cx - width / 2;
      left = Math.max(12, Math.min(left, window.innerWidth - width - 12));
      const arrowLeft = Math.round(Math.min(width - 18, Math.max(18, cx - left)));
      const el = desktopBubbleRef.current;
      const h = el?.getBoundingClientRect().height || (isPanel ? 400 : 268);
      let top = below ? r.bottom + 8 : r.top - (isPanel ? maxHeight : Math.min(h, maxHeight)) - 12;
      if (top < 10) top = 10;
      setDesktopBubblePos({ top, left, width, arrowLeft, maxHeight, height });
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [desktopAnchorBubbleKind, isMobile]);

  useEffect(() => {
    if (!chatBubbleRect || isMobile) return;
    const onResize = () => setChatBubbleRect((rect) => (rect ? clampChatBubbleRect(rect) : rect));
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [chatBubbleRect, clampChatBubbleRect, isMobile]);

  useEffect(() => () => chatDragCleanupRef.current?.(), []);

  const getCurrentChatBubbleRect = React.useCallback((): ChatBubbleRect | null => {
    if (chatBubbleRectRef.current) return chatBubbleRectRef.current;
    if (!desktopBubblePos) return null;
    return {
      top: desktopBubblePos.top,
      left: desktopBubblePos.left,
      width: desktopBubblePos.width,
      height: desktopBubblePos.height ?? Math.min(500, desktopBubblePos.maxHeight),
    };
  }, [desktopBubblePos]);

  const beginChatBubbleInteraction = React.useCallback(
    (event: React.PointerEvent, mode: ChatBubbleInteraction['mode'], edge: ChatResizeEdge | null = null) => {
      if (desktopAnchorBubbleKind !== 'chat') return;
      const startRect = getCurrentChatBubbleRect();
      if (!startRect) return;

      event.preventDefault();
      event.stopPropagation();
      chatDragCleanupRef.current?.();
      const clampedStartRect = clampChatBubbleRect(startRect);
      const pointerId = event.pointerId;
      const handle = event.currentTarget;
      chatBubbleInteractionRef.current = {
        mode,
        edge,
        startX: event.clientX,
        startY: event.clientY,
        startRect: clampedStartRect,
      };
      setChatBubbleRect(clampedStartRect);
      setIsChatBubbleInteracting(true);

      let stopped = false;
      const stop = () => {
        if (stopped) return;
        stopped = true;
        window.removeEventListener('pointermove', onPointerMove, true);
        window.removeEventListener('pointerup', stop, true);
        window.removeEventListener('pointercancel', stop, true);
        window.removeEventListener('blur', stop);
        chatDragCleanupRef.current = null;
        chatBubbleInteractionRef.current = null;
        setIsChatBubbleInteracting(false);
        try {
          if (handle.hasPointerCapture(pointerId)) handle.releasePointerCapture(pointerId);
        } catch {
          /* capture already released */
        }
      };
      const onPointerMove = (move: PointerEvent) => {
        const interaction = chatBubbleInteractionRef.current;
        if (!interaction || move.buttons === 0) {
          stop();
          return;
        }
        const dx = move.clientX - interaction.startX;
        const dy = move.clientY - interaction.startY;
        const next =
          interaction.mode === 'move'
            ? {
                ...interaction.startRect,
                left: interaction.startRect.left + dx,
                top: interaction.startRect.top + dy,
              }
            : resizeChatBubble(interaction.startRect, dx, dy, interaction.edge ?? 'se');
        setChatBubbleRect(clampChatBubbleRect(next));
      };

      window.addEventListener('pointermove', onPointerMove, true);
      window.addEventListener('pointerup', stop, true);
      window.addEventListener('pointercancel', stop, true);
      window.addEventListener('blur', stop);
      chatDragCleanupRef.current = stop;
      try {
        handle.setPointerCapture(pointerId);
      } catch {
        /* pointer already gone */
      }
    },
    [clampChatBubbleRect, desktopAnchorBubbleKind, getCurrentChatBubbleRect],
  );

  const handleShareScreenClick = () => {
    onShareScreen();
  };

  const handleLiveDocSettingsClick = () => {
    if (!canOpenLiveDocAi) {
      showInviteToast(t('toolbar.liveDocAiNoPermission'));
      return;
    }
    onPrepareLiveDoc?.();
    const nextVisible = !liveDocMenuVisible;
    setLiveDocMenuVisible(nextVisible);
    if (!nextVisible) return;
    if (!isMobile) onOpenSheet?.();

    setActiveSheet(null);
    setInviteMenuOpen(false);
    // 原生气泡打开时收起 iframe 内旧弹框，避免切回 LiveDoc 后出现双层菜单。
    const iframe =
      (document.getElementById('sharedIframePlayer') as HTMLIFrameElement | null) ??
      document.querySelector<HTMLIFrameElement>('iframe[title="LiveDoc"]');
    iframe?.contentWindow?.postMessage({ type: 'Kloud-ToggleDocPopup', show: 0 }, '*');
    setLiveDocActionDialogVisible(false);
  };

  /** Recording sheet → Live transcript: the Doc AI panel's transcript tab (captions start first) */
  const [liveDocRequestedTab, setLiveDocRequestedTab] = useState<{
    tab: LiveDocAiTab;
    nonce: number;
  } | null>(null);
  const openLiveTranscript = () => {
    if (!captionsEnabled) {
      if (canToggleCaptions) {
        onToggleCaptions?.();
      } else {
        showInviteToast(t('toolbar.askHostForCaptions'));
        return;
      }
    }
    if (!canOpenLiveDocAi) {
      showInviteToast(t('toolbar.liveDocAiNoPermission'));
      return;
    }
    onPrepareLiveDoc?.();
    setActiveSheet(null);
    setInviteMenuOpen(false);
    if (!isMobile) onOpenSheet?.();
    setLiveDocMenuVisible(true);
    setLiveDocRequestedTab({ tab: 'transcript', nonce: Date.now() });
  };
  const recordingNotes = visibleRecordingMode(recordingState) === 'ai_notes';
  const recordingClockText = useRecordingClock(!!isRecording, recordingState?.timerStartMs, recordingState?.pausedAtMs);
  const recordBarLabel = isRecording
    ? [
        recordingNotes
          ? recordingState?.paused ? t('toolbar.notesPaused') : t('toolbar.takingNotes')
          : recordingState?.paused ? t('toolbar.recordingPaused') : t('toolbar.recording'),
        recordingClockText,
        t('toolbar.recordingControls'),
      ].filter(Boolean).join(' · ')
    : t('toolbar.record');
  const recordingControls = {
    state: recordingState,
    canChangePolicy: canChangeRecordingPolicy,
    onAction: onRecordingAction,
    onSettings: onRecordingSettings,
    onOpenLiveTranscript: openLiveTranscript,
  };

  /**
   * requestLiveDocView — 进入 LiveDoc。本机正在共享屏幕时先确认，取消则不执行。
   */
  const requestLiveDocView = (run: () => void) => {
    if (!screenShareActive) {
      run();
      return;
    }
    pendingLiveDocActionRef.current = run;
    setLiveDocShareWarnOpen(true);
  };

  const cancelLiveDocShareWarn = () => {
    pendingLiveDocActionRef.current = null;
    setLiveDocShareWarnOpen(false);
  };

  const confirmLiveDocShareWarn = () => {
    const run = pendingLiveDocActionRef.current;
    pendingLiveDocActionRef.current = null;
    setLiveDocShareWarnOpen(false);
    run?.();
  };

  useEffect(() => {
    if (screenShareActive || !liveDocShareWarnOpen) return;
    pendingLiveDocActionRef.current = null;
    setLiveDocShareWarnOpen(false);
  }, [screenShareActive, liveDocShareWarnOpen]);

  const handleLiveDocDocumentOpen = (itemId: number) => {
    requestLiveDocView(() => {
      void liveDocAiBridge.sendAction('document.switch', { itemId }).catch(() => undefined);
      setLiveDocMenuVisible(false);
      onViewChange('liveDoc');
    });
  };

  const postSetLiveDocAnnotation = (enabled: boolean) => {
    setLiveDocAnnotationEnabled(enabled);
    const iframe =
      (document.getElementById('sharedIframePlayer') as HTMLIFrameElement | null) ??
      document.querySelector<HTMLIFrameElement>('iframe[title="LiveDoc"]');
    if (!iframe?.contentWindow) return;
    iframe.contentWindow.postMessage({ type: 'showAnnotationPanel', status: enabled ? 1 : 0 }, '*');
  };

  const handleLiveDocAnnotationBadgeClick = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!canToggleLiveDocAnnotation || !liveDocPluginLoaded) return;
    postSetLiveDocAnnotation(!liveDocAnnotationEnabled);
  };

  const handleLiveDocTabClick = () => {
    // 仅切换到协作文档视图；不再弹菜单、不向 iframe 发 ToggleDocPopup
    if (activeView === 'liveDoc' && !screenShareActive) {
      return;
    }
    requestLiveDocView(() => onViewChange('liveDoc'));
  };

  const handleWebcamLayoutSelect = (layout: 'tile' | 'spotlight') => {
    setWebcamLayoutMode(layout);
    onViewChange('webcam');
    closeViewModeMenu();
  };

  /** Web 桌面：摄像头按钮点击切换宫格/焦点，不弹菜单 */
  const handleDesktopWebcamClick = () => {
    closeInviteMenu();
    setActiveSheet(null);
    closeViewModeMenu();
    if (activeView !== 'webcam') {
      onViewChange('webcam');
      return;
    }
    setWebcamLayoutMode(webcamLayoutMode === 'tile' ? 'spotlight' : 'tile');
  };

  const viewModeButtonLabel = screenShareActive
    ? t('toolbar.shareScreen')
    : activeView === 'liveDoc'
      ? t('toolbar.liveDoc')
      : activeView === 'design'
        ? tr('toolbar.design', 'Design')
        : activeView === 'webcam'
          ? t('toolbar.webcam')
          : t('toolbar.shareScreen');

  const viewModeButtonIcon =
    screenShareActive || activeView === 'shareScreen' ? (
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke={hasScreenShare && !screenShareActive ? '#fb923c' : 'currentColor'}
        strokeWidth="1.5"
        aria-hidden="true"
      >
        <path d="M9.75 17L9 20l-1 1h8l-1-1-.75-3M3 13h18M5 17h14a2 2 0 002-2V5a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" />
      </svg>
    ) : activeView === 'liveDoc' ? (
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        aria-hidden="true"
      >
        <path d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
      </svg>
    ) : activeView === 'design' ? (
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        aria-hidden="true"
      >
        <rect x="3" y="4" width="18" height="16" rx="2" />
        <path d="M3 9h18M8 9v11" />
        <circle cx="14.5" cy="14.5" r="2" />
      </svg>
    ) : activeView === 'webcam' && webcamLayoutMode === 'spotlight' ? (
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        aria-hidden="true"
      >
        <rect x="3" y="5" width="12" height="14" rx="1.5" />
        <rect x="17" y="5" width="4" height="3.5" rx="0.5" />
        <rect x="17" y="10.25" width="4" height="3.5" rx="0.5" />
        <rect x="17" y="15.5" width="4" height="3.5" rx="0.5" />
      </svg>
    ) : (
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        aria-hidden="true"
      >
        <rect x="3" y="3" width="8" height="8" rx="1" />
        <rect x="13" y="3" width="8" height="8" rx="1" />
        <rect x="3" y="13" width="8" height="8" rx="1" />
        <rect x="13" y="13" width="8" height="8" rx="1" />
      </svg>
    );

  const renderWebcamLayoutMenuItems = () => (
    <>
      <button
        type="button"
        role="menuitemradio"
        aria-checked={activeView === 'webcam' && webcamLayoutMode === 'tile'}
        className={`${styles.viewModeMenuItem} ${activeView === 'webcam' && webcamLayoutMode === 'tile' ? styles.viewModeMenuItemActive : ''}`}
        onClick={() => handleWebcamLayoutSelect('tile')}
      >
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          aria-hidden="true"
        >
          <rect x="3" y="3" width="8" height="8" rx="1" />
          <rect x="13" y="3" width="8" height="8" rx="1" />
          <rect x="3" y="13" width="8" height="8" rx="1" />
          <rect x="13" y="13" width="8" height="8" rx="1" />
        </svg>
        <span className={styles.viewModeMenuItemLabel}>{t('toolbar.webcamTile')}</span>
        {activeView === 'webcam' && webcamLayoutMode === 'tile' && (
          <svg
            className={styles.viewModeMenuCheck}
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.5"
            aria-hidden="true"
          >
            <path d="M5 13l4 4L19 7" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        )}
      </button>

      <button
        type="button"
        role="menuitemradio"
        aria-checked={activeView === 'webcam' && webcamLayoutMode === 'spotlight'}
        className={`${styles.viewModeMenuItem} ${activeView === 'webcam' && webcamLayoutMode === 'spotlight' ? styles.viewModeMenuItemActive : ''}`}
        onClick={() => handleWebcamLayoutSelect('spotlight')}
      >
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          aria-hidden="true"
        >
          <rect x="3" y="5" width="12" height="14" rx="1.5" />
          <rect x="17" y="5" width="4" height="3.5" rx="0.5" />
          <rect x="17" y="10.25" width="4" height="3.5" rx="0.5" />
          <rect x="17" y="15.5" width="4" height="3.5" rx="0.5" />
        </svg>
        <span className={styles.viewModeMenuItemLabel}>{t('toolbar.webcamSpotlight')}</span>
        {activeView === 'webcam' && webcamLayoutMode === 'spotlight' && (
          <svg
            className={styles.viewModeMenuCheck}
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.5"
            aria-hidden="true"
          >
            <path d="M5 13l4 4L19 7" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        )}
      </button>
    </>
  );

  /** Video menu, everyone: tiles per page, video first, hide people without video (own view only) */
  const renderGalleryMenuItems = () => {
    if (!galleryPrefs || !onGalleryPrefsChange) return null;
    const set = (patch: Partial<GalleryPrefs>) =>
      onGalleryPrefsChange({ ...galleryPrefs, ...patch });
    const toggle = (key: 'videoFirst' | 'hideNoVideo', label: string, hint: string) => (
      <button
        type="button"
        role="menuitemcheckbox"
        aria-checked={galleryPrefs[key]}
        className={styles.galleryToggle}
        onClick={() => set({ [key]: !galleryPrefs[key] })}
      >
        <span className={styles.viewModeMenuItemText}>
          <span className={styles.viewModeMenuItemLabel}>{label}</span>
          <span className={styles.viewModeMenuItemSub}>{hint}</span>
        </span>
        <span
          className={`${styles.switch} ${galleryPrefs[key] ? styles.switchOn : ''}`}
          aria-hidden="true"
        />
      </button>
    );
    return (
      <div className={styles.gallerySection}>
        <div className={styles.galleryLabel}>{t('toolbar.gallery.tilesPerPage')}</div>
        <div
          className={styles.gallerySegments}
          role="radiogroup"
          aria-label={t('toolbar.gallery.tilesPerPage')}
        >
          {TILES_PER_PAGE_OPTIONS.map((opt) => (
            <button
              key={opt}
              type="button"
              role="radio"
              aria-checked={galleryPrefs.tilesPerPage === opt}
              className={`${styles.gallerySegment} ${galleryPrefs.tilesPerPage === opt ? styles.gallerySegmentOn : ''}`}
              onClick={() => set({ tilesPerPage: opt })}
            >
              {opt === 'auto' ? t('toolbar.gallery.auto') : opt}
            </button>
          ))}
        </div>
        {toggle('videoFirst', t('toolbar.gallery.videoFirst'), t('toolbar.gallery.videoFirstHint'))}
        {toggle(
          'hideNoVideo',
          t('toolbar.gallery.hideNoVideo'),
          t('toolbar.gallery.hideNoVideoHint'),
        )}
      </div>
    );
  };

  /** 手机端：协作文档 / 摄像头宫格·焦点 / 共享屏幕 合并上拉菜单 */
  const renderViewModeMenu = () => (
    <div className={styles.viewModeMenu} role="menu">
      <button
        type="button"
        role="menuitemradio"
        aria-checked={activeView === 'liveDoc'}
        className={`${styles.viewModeMenuItem} ${activeView === 'liveDoc' ? styles.viewModeMenuItemActive : ''}`}
        onClick={() => {
          handleLiveDocTabClick();
          closeViewModeMenu();
        }}
      >
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          aria-hidden="true"
        >
          <path d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
        </svg>
        <span className={styles.viewModeMenuItemLabel}>{t('toolbar.liveDocView')}</span>
        {activeView === 'liveDoc' && (
          <svg
            className={styles.viewModeMenuCheck}
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.5"
            aria-hidden="true"
          >
            <path d="M5 13l4 4L19 7" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        )}
      </button>

      {renderWebcamLayoutMenuItems()}

      {screenShareActive ? (
        <div
          className={`${styles.viewModeMenuItem} ${styles.viewModeShareActiveRow}`}
          role="menuitem"
          aria-label={`${t('toolbar.shareScreen')}, ${t('toolbar.sharing')}`}
        >
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            aria-hidden="true"
          >
            <path d="M9.75 17L9 20l-1 1h8l-1-1-.75-3M3 13h18M5 17h14a2 2 0 002-2V5a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" />
          </svg>
          <span className={styles.viewModeMenuItemText}>
            <span className={styles.viewModeMenuItemLabel}>{t('toolbar.shareScreen')}</span>
            <span className={styles.viewModeMenuItemSub}>{t('toolbar.sharing')}</span>
          </span>
          <button
            type="button"
            className={styles.viewModeShareStopBtn}
            onClick={() => {
              handleShareScreenClick();
              closeViewModeMenu();
            }}
          >
            {t('toolbar.stop')}
          </button>
        </div>
      ) : (
        <button
          type="button"
          role="menuitemradio"
          aria-checked={activeView === 'shareScreen'}
          className={`${styles.viewModeMenuItem} ${activeView === 'shareScreen' ? styles.viewModeMenuItemActive : ''} ${hasScreenShare ? styles.viewModeMenuItemWarnRow : ''}`}
          onClick={() => {
            handleShareScreenClick();
            closeViewModeMenu();
          }}
        >
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke={hasScreenShare ? '#fb923c' : 'currentColor'}
            strokeWidth="1.5"
            aria-hidden="true"
          >
            <path d="M9.75 17L9 20l-1 1h8l-1-1-.75-3M3 13h18M5 17h14a2 2 0 002-2V5a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" />
          </svg>
          <span
            className={`${styles.viewModeMenuItemText} ${hasScreenShare ? styles.viewModeMenuItemWarn : ''}`}
          >
            <span className={styles.viewModeMenuItemLabel}>{t('toolbar.shareScreen')}</span>
            <span className={styles.viewModeMenuItemSub}>
              {hasScreenShare ? t('toolbar.shareConflictTitle') : t('toolbar.startSharing')}
            </span>
          </span>
        </button>
      )}
    </div>
  );

  /** 手机端合并视图按钮（Web 已拆分，勿用于 desktop） */
  const renderViewModeControl = () => {
    return (
      <div className={styles.viewModeBtnWrap} data-view-mode-menu-anchor="true">
        <button
          type="button"
          className={`${styles.mobileBtn} ${styles.active}`}
          onClick={() => {
            closeInviteMenu();
            setActiveSheet(null);
            setViewModeMenuOpen((prev) => !prev);
          }}
          aria-label={viewModeButtonLabel}
          aria-expanded={viewModeMenuOpen}
          aria-haspopup="menu"
          title={viewModeButtonLabel}
        >
          {viewModeButtonIcon}
          <span className={styles.viewModeMenuBadge} aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="3">
              <path d="M18 15l-6-6-6 6" />
            </svg>
          </span>
        </button>
        {viewModeMenuOpen && renderViewModeMenu()}
      </div>
    );
  };

  /**
   * Web：视图切换分段控件「LiveDoc / Webcam / Share Screen」。
   * - LiveDoc / Webcam 段：所有人可见；仅 canSwitchViews && 操作者可点，其他人看到灰色锁定态（与工具栏布局保持一致）
   * - LiveDoc 段主体点击：切换到协作文档
   * - LiveDoc 段右侧箭头：打开文档 AI 面板（原底栏「文档 AI」按钮）
   * - Webcam 段主体点击：非 Webcam 时切到 Webcam，已在 Webcam 时切换宫格/焦点（与旧版一致）
   * - Webcam 段右侧箭头：弹出 Tile / Spotlight 子菜单（复用 handleWebcamLayoutSelect）
   * - Share Screen 段：所有人可见
   */
  const renderDesktopViewSwitch = () => {
    const showOperatorSegments = canSwitchViews && canShowOperatorMenus;
    // Attendees switch only their own screen; the host's next switch brings everyone back
    const ownViewTip = tr('toolbar.switchOwnView', 'Switch your own view');
    const webcamLabel =
      webcamLayoutMode === 'spotlight' ? t('toolbar.webcamSpotlight') : t('toolbar.webcamTile');
    const shareConflict = hasScreenShare && !screenShareActive;
    const shareTip = shareConflict
      ? t('toolbar.shareConflictTitle')
      : screenShareActive
        ? `${t('toolbar.shareScreen')} · ${t('toolbar.sharing')}`
        : t('toolbar.shareScreen');
    const webcamLayoutLabel = tr('toolbar.webcamLayout', 'WebCam layout');
    return (
      <div className={styles.viewSwitch} role="group" aria-label={t('toolbar.selectViewLayout')}>
        {/* Everyone sees LiveDoc and Webcam. Host / co-host / presenter switch what everyone sees;
            attendees switch only their own screen until the host switches again */}
        <div
          className={`${styles.segSplit} ${activeView === 'liveDoc' ? styles.segActive : ''}`}
        >
          <button
            type="button"
            className={`${styles.seg} ${styles.segMain}`}
            onClick={() => {
              closeViewModeMenu();
              handleLiveDocTabClick();
            }}
            aria-pressed={activeView === 'liveDoc'}
            aria-label={
              showOperatorSegments
                ? t('toolbar.liveDocView')
                : `${t('toolbar.liveDoc')} · ${ownViewTip}`
            }
            data-tip={
              showOperatorSegments
                ? t('toolbar.liveDocView')
                : `${t('toolbar.liveDoc')} · ${ownViewTip}`
            }
          >
            <IconDoc />
            <span className={styles.segLabel}>{t('toolbar.liveDoc')}</span>
          </button>
          {canOpenLiveDocAi && (
            <button
              ref={liveDocAiBtnRef}
              type="button"
              className={`${styles.segChevron} ${liveDocMenuVisible ? styles.segChevronOn : ''}`}
              onClick={() => {
                closeViewModeMenu();
                setShareToolsOpen(false);
                handleLiveDocSettingsClick();
              }}
              aria-haspopup="dialog"
              aria-expanded={liveDocMenuVisible}
              aria-label={t('toolbar.liveDocMenu')}
              data-tip={t('toolbar.liveDocMenu')}
            >
              <IconChevronUp />
            </button>
          )}
        </div>

        <div
          className={`${styles.segSplit} ${activeView === 'webcam' ? styles.segActive : ''}`}
          data-view-mode-menu-anchor="true"
        >
          <button
            type="button"
            className={`${styles.seg} ${styles.segMain}`}
            onClick={handleDesktopWebcamClick}
            aria-pressed={activeView === 'webcam'}
            aria-label={showOperatorSegments ? webcamLabel : `${webcamLabel} · ${ownViewTip}`}
            data-tip={showOperatorSegments ? webcamLabel : `${webcamLabel} · ${ownViewTip}`}
          >
            {webcamLayoutMode === 'spotlight' ? <IconSpotlight /> : <IconTile />}
            <span className={styles.segLabel}>{t('toolbar.webcam')}</span>
          </button>
          {
            <button
              type="button"
              className={styles.segChevron}
              onClick={() => {
                closeInviteMenu();
                setActiveSheet(null);
                setViewModeMenuOpen((prev) => !prev);
              }}
              aria-haspopup="menu"
              aria-expanded={viewModeMenuOpen}
              aria-label={webcamLayoutLabel}
              data-tip={webcamLayoutLabel}
            >
              <IconChevronUp />
            </button>
          }
          {viewModeMenuOpen && (
            <div
              className={`${styles.viewModeMenu} ${styles.webcamLayoutMenu}`}
              role="menu"
              aria-label={webcamLayoutLabel}
            >
              {renderWebcamLayoutMenuItems()}
              {galleryPrefs && <div className={styles.menuDivider} role="separator" />}
              {renderGalleryMenuItems()}
            </div>
          )}
        </div>

        {renderShareSegment(shareTip, shareConflict)}
      </div>
    );
  };

  /**
   * Screen share segment. In the desktop app during a share it is split like Video: the chevron
   * opens Annotate and Remote control, which act on the shared screen (they used to sit as pills
   * in the middle of the toolbar). A dot on the chevron shows either one is on.
   */
  const renderShareSegment = (shareTip: string, shareConflict: boolean) => {
    const suggestDesktop = !isDesktop && canSwitchViews && !hasScreenShare && !screenShareActive;
    const shareButton = (extraClass: string) => (
      <button
        type="button"
        className={`${styles.seg} ${extraClass} ${shareConflict ? styles.segWarn : ''}`}
        onClick={() => {
          closeViewModeMenu();
          setShareToolsOpen(false);
          handleShareScreenClick();
        }}
        aria-pressed={activeView === 'shareScreen'}
        aria-label={suggestDesktop ? shareTip + '. ' + t('toolbar.cleanShareHint') : shareTip}
        data-tip={suggestDesktop ? t('toolbar.cleanShareHint') : shareTip}
        data-share-hint={suggestDesktop || undefined}
      >
        {shareConflict && <span className={styles.segConflictDot} aria-hidden="true" />}
        {screenShareActive && (
          <span className={styles.segCheck} aria-hidden="true">
            ✓
          </span>
        )}
        <IconShareScreen />
        <span className={styles.segLabel}>{t('toolbar.shareScreen')}</span>
      </button>
    );
    if (!shareToolsAvailable) {
      return shareButton(activeView === 'shareScreen' ? styles.segActive : '');
    }
    const toolOn = isDrawingMode || isRemoteControlMode || !!remoteControlPending;
    const toolsLabel = tr('toolbar.shareTools', 'Annotate & remote control');
    return (
      <div
        className={`${styles.segSplit} ${activeView === 'shareScreen' ? styles.segActive : ''}`}
        data-share-tools-anchor="true"
      >
        {shareButton(styles.segMain)}
        <button
          type="button"
          className={`${styles.segChevron} ${toolOn ? styles.segChevronOn : ''}`}
          onClick={() => {
            closeViewModeMenu();
            closeInviteMenu();
            setActiveSheet(null);
            setShareToolsOpen((prev) => !prev);
          }}
          aria-haspopup="menu"
          aria-expanded={shareToolsOpen}
          aria-label={toolsLabel}
          data-tip={toolsLabel}
        >
          <IconChevronUp />
          {toolOn && <span className={styles.segToolDot} aria-hidden="true" />}
        </button>
        {shareToolsOpen && (
          <div
            className={`${styles.viewModeMenu} ${styles.shareToolsMenu}`}
            role="menu"
            aria-label={toolsLabel}
          >
            {renderShareToolsMenuItems()}
          </div>
        )}
      </div>
    );
  };

  /** Annotate / remote control: always listed in the desktop app; usable with a share in progress + canSwitchViews */
  const renderShareToolsMenuItems = () => {
    const blocked = !!shareToolsBlockedReason;
    const controlLabel = remoteControlPending
      ? t('toolbar.cancelRequest')
      : isRemoteControlMode
        ? t('toolbar.stopControl')
        : t('toolbar.requestControl');
    return (
      <>
        {blocked && (
          <div className={styles.shareToolsNote} role="note">
            {shareToolsBlockedReason}
          </div>
        )}
        <button
          type="button"
          role="menuitemcheckbox"
          aria-checked={isDrawingMode}
          disabled={blocked}
          className={`${styles.viewModeMenuItem} ${isDrawingMode ? styles.viewModeMenuItemActive : ''}`}
          onClick={() => {
            setShareToolsOpen(false);
            onToggleDrawingMode();
          }}
          title={t('toolbar.annotateTooltip')}
        >
          <IconPen />
          <span className={styles.viewModeMenuItemLabel}>{t('toolbar.annotate')}</span>
          {isDrawingMode && (
            <svg
              className={styles.viewModeMenuCheck}
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.5"
              aria-hidden="true"
            >
              <path d="M5 13l4 4L19 7" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          )}
        </button>
        <button
          type="button"
          role="menuitem"
          disabled={blocked}
          className={`${styles.viewModeMenuItem} ${isRemoteControlMode || remoteControlPending ? styles.viewModeMenuItemActive : ''}`}
          onClick={() => {
            setShareToolsOpen(false);
            onToggleRemoteControlMode();
          }}
        >
          {remoteControlPending ? (
            <svg
              className={styles.spin}
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              aria-hidden="true"
            >
              <path d="M12 2a10 10 0 0 1 10 10" strokeLinecap="round" />
            </svg>
          ) : (
            <IconCursor />
          )}
          <span className={styles.viewModeMenuItemLabel}>{controlLabel}</span>
          {remoteControlPending && (
            <span className={styles.viewModeMenuItemHint}>{t('toolbar.requesting')}</span>
          )}
        </button>
      </>
    );
  };

  const captionsTitle = !captionsEnabled
    ? t('toolbar.captionsOff')
    : captionsHealth === 'failed'
      ? t('toolbar.captionsUnavailable')
      : captionsHealth === 'reconnecting'
        ? t('toolbar.captionsReconnecting')
        : t('toolbar.captionsOn');

  const renderCountBadge = (count: number) =>
    count > 0 ? (
      <span className={styles.countBadge} aria-hidden="true">
        {count > 9 ? '9+' : count}
      </span>
    ) : null;

  const chatUnreadLabel =
    chatBadgeCount > 0
      ? chatMentioned
        ? t('toolbar.chatMentionedCount', { count: chatBadgeCount > 99 ? '99+' : chatBadgeCount })
        : t('toolbar.chatUnreadCount', { count: chatBadgeCount > 99 ? '99+' : chatBadgeCount })
      : t('toolbar.chats');

  const renderChatUnread = () =>
    !chatOpen && chatBadgeCount > 0 ? (
      <span className={styles.chatUnreadBadge} aria-hidden="true">
        {chatMentioned ? <span className={styles.chatUnreadAt}>@</span> : null}
        {chatBadgeCount > 99 ? '99+' : chatBadgeCount}
      </span>
    ) : null;

  /** LiveDoc AI：操作者始终显示；普通参会者由主持人开关决定 */
  const renderLiveDocSettingsButton = (variant: 'desktop' | 'mobile') => {
    if (!canOpenLiveDocAi) return null;
    const isActive = liveDocMenuVisible || liveDocActionDialogVisible;
    const className =
      variant === 'mobile'
        ? `${styles.mobileBtn} ${styles.liveDocAiBtn} ${isActive ? styles.active : ''}`
        : `${styles.tabBtn} ${styles.liveDocAiBtn} ${isActive ? styles.tabBtnActive : ''}`;
    return (
      <button
        ref={liveDocAiBtnRef}
        type="button"
        className={className}
        onClick={handleLiveDocSettingsClick}
        title={t('toolbar.liveDocMenu')}
        aria-label={t('toolbar.liveDocMenu')}
        aria-pressed={isActive}
      >
        <span className={styles.liveDocAiIconWrap}>
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            aria-hidden="true"
          >
            <path d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
          </svg>
          <span className={styles.liveDocAiBadge} aria-hidden="true">
            AI
          </span>
        </span>
        {canToggleLiveDocAnnotation && (
          <span
            role="button"
            tabIndex={0}
            className={`${styles.liveDocAiArrowBadge} ${liveDocAnnotationEnabled ? styles.liveDocMenuBadgeOn : styles.liveDocMenuBadgeOff}`}
            onClick={handleLiveDocAnnotationBadgeClick}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                handleLiveDocAnnotationBadgeClick(e as unknown as React.MouseEvent);
              }
            }}
            title={liveDocAnnotationEnabled ? 'Disable Annotation' : 'Enable Annotation'}
            aria-label={liveDocAnnotationEnabled ? 'Disable Annotation' : 'Enable Annotation'}
            aria-pressed={liveDocAnnotationEnabled}
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="4">
              {liveDocAnnotationEnabled ? <path d="M18 15l-6-6-6 6" /> : <path d="M6 9l6 6 6-6" />}
            </svg>
          </span>
        )}
        {variant === 'desktop' ? t('toolbar.liveDocMenu') : null}
      </button>
    );
  };

  const renderDocumentPipButton = (variant: 'desktop' | 'mobile') => {
    if (!canDocumentPip) return null;
    const className =
      variant === 'mobile'
        ? `${styles.mobileBtn} ${documentPipEnabled ? styles.active : ''}`
        : `${styles.tabBtn} ${documentPipEnabled ? styles.tabBtnActive : ''}`;
    const label = t('toolbar.documentPip');
    return (
      <button
        type="button"
        className={className}
        onClick={() => onToggleDocumentPip?.()}
        title={label}
        aria-label={label}
        aria-pressed={documentPipEnabled}
      >
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          aria-hidden="true"
        >
          <rect x="3" y="5" width="12" height="10" rx="1.5" />
          <path d="M15 9h4a1 1 0 011 1v8a1 1 0 01-1 1H9a1 1 0 01-1-1v-3" strokeLinecap="round" />
        </svg>
        {variant === 'desktop' ? label : null}
      </button>
    );
  };

  const desktopBubbleStyle = desktopBubblePos
    ? ({
        top:
          desktopAnchorBubbleKind === 'chat' && chatBubbleRect
            ? chatBubbleRect.top
            : desktopBubblePos.top,
        left:
          desktopAnchorBubbleKind === 'chat' && chatBubbleRect
            ? chatBubbleRect.left
            : desktopBubblePos.left,
        width:
          desktopAnchorBubbleKind === 'chat' && chatBubbleRect
            ? chatBubbleRect.width
            : desktopBubblePos.width,
        maxHeight:
          desktopAnchorBubbleKind === 'chat' && chatBubbleRect
            ? `calc(100vh - ${CHAT_BUBBLE_VIEWPORT_MARGIN * 2}px)`
            : desktopBubblePos.maxHeight,
        height:
          desktopAnchorBubbleKind === 'chat' && chatBubbleRect
            ? chatBubbleRect.height
            : desktopBubblePos.height,
        ['--toolbar-bubble-arrow' as string]: `${desktopBubblePos.arrowLeft}px`,
        visibility: 'visible',
      } as React.CSSProperties)
    : ({ visibility: 'hidden', pointerEvents: 'none' } as React.CSSProperties);

  return (
    <>
      {/* Toast */}
      {toastMsg && <div className={styles.toast}>{toastMsg}</div>}

      <LiveDocAiPanel
        open={liveDocMenuVisible && canOpenLiveDocAi}
        state={liveDocAiBridge.state}
        connected={liveDocAiBridge.connected}
        error={liveDocAiBridge.error}
        busy={liveDocAiBridge.pendingActions.size > 0}
        bubblePos={
          dockKind === 'docai' && dockRect
            ? {
                top: dockRect.top,
                left: window.innerWidth - DOCK_WIDTH_DOC_AI - DOCK_GAP,
                width: DOCK_WIDTH_DOC_AI,
                height: dockRect.height,
                arrowLeft: 0,
              }
            : liveDocBubblePos
        }
        docked={dockKind === 'docai'}
        isLiveDocView={activeView === 'liveDoc'}
        onClose={closeLiveDocAiMenu}
        onClearError={liveDocAiBridge.clearError}
        onAction={liveDocAiBridge.sendAction}
        uploads={liveDocUploads}
        onOpenDocument={handleLiveDocDocumentOpen}
        livekitToken={livekitToken}
        requestedTab={liveDocRequestedTab}
        designItem={designItem}
        onShowDesign={onShowDesign}
        onAddDesignLink={
          onAddDesignLink
            ? () => {
                closeLiveDocAiMenu();
                onAddDesignLink();
              }
            : undefined
        }
      />

      {!visible && !syncPlayerActive && (
        <>
          {/* 底部导航栏占位：吞掉点击，避免误点唤出；桌面仅中间图标附近悬停唤出 */}
          <div className={styles.bottomNavCatchZone} aria-hidden />
          {/* 桌面悬停中间向上图标附近唤出底栏 */}
          <div className={styles.hoverZone} onMouseEnter={revealToolbar} />
          <button
            type="button"
            className={styles.chevronHandle}
            onClick={revealToolbar}
            onMouseEnter={revealToolbar}
            aria-label={t('toolbar.showToolbar') || 'Show toolbar'}
            title={t('toolbar.showToolbar') || 'Show toolbar'}
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
              <path d="M18 15l-6-6-6 6" />
            </svg>
          </button>
        </>
      )}

      {/* Main toolbar */}
      <div
        ref={toolbarRef}
        data-skymeet-toolbar="true"
        className={`${styles.toolbar} ${isMobile ? styles.mobileToolbar : styles.desktopBar} ${!visible ? styles.toolbarHidden : ''}`}
        onMouseEnter={handleToolbarMouseEnter}
        onMouseLeave={handleToolbarMouseLeave}
      >
        {isMobile ? (
          <>
            {/* 1. Audio (Mic) */}
            <div className={styles.controlGroup}>
              <button
                className={`${styles.controlBtn} ${!micEnabled ? styles.controlBtnOff : ''}`}
                onClick={onToggleMic}
                disabled={!canUseMediaDevices}
                aria-label={micEnabled ? t('toolbar.muteMic') : t('toolbar.unmuteMic')}
              >
                <svg viewBox="0 0 24 24" fill="currentColor">
                  {micEnabled ? (
                    <path d="M12 14a3 3 0 003-3V5a3 3 0 00-6 0v6a3 3 0 003 3zm5-3a5 5 0 01-10 0H5a7 7 0 0014 0h-2zm-5 9a1 1 0 01-1-1v-1.08A7.007 7.007 0 015 11H3a9.009 9.009 0 008 8.93V21a1 1 0 102 0v-1.07A9.009 9.009 0 0021 11h-2a7.007 7.007 0 01-6 6.92V19a1 1 0 01-1 1z" />
                  ) : (
                    <>
                      <path d="M12 14a3 3 0 003-3V5a3 3 0 00-6 0v6a3 3 0 003 3zm5-3a5 5 0 01-10 0H5a7 7 0 0014 0h-2zm-5 9a1 1 0 01-1-1v-1.08A7.007 7.007 0 015 11H3a9.009 9.009 0 008 8.93V21a1 1 0 102 0v-1.07A9.009 9.009 0 0021 11h-2a7.007 7.007 0 01-6 6.92V19a1 1 0 01-1 1z" />
                      {/* 自己关麦：斜线跟 icon 同色，不用红色 */}
                      <line
                        x1="4"
                        y1="4"
                        x2="20"
                        y2="20"
                        stroke="currentColor"
                        strokeWidth="2.5"
                        strokeLinecap="round"
                      />
                    </>
                  )}
                </svg>
              </button>
              {canEnumerateDevices ? (
                <MediaDeviceMenu
                  kind="audioinput"
                  className={styles.chevron}
                  style={{ color: '#fff' }}
                  title={t('toolbar.micSettings')}
                >
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3">
                    <path d="M18 15l-6-6-6 6" />
                  </svg>
                </MediaDeviceMenu>
              ) : (
                <button
                  type="button"
                  className={styles.chevron}
                  style={{ color: '#fff' }}
                  title={t('toolbar.micSettings')}
                  disabled
                >
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3">
                    <path d="M18 15l-6-6-6 6" />
                  </svg>
                </button>
              )}
            </div>

            {/* 2. Webcam */}
            <div className={styles.controlGroup}>
              <button
                className={`${styles.controlBtn} ${!camEnabled ? styles.controlBtnOff : ''} ${isCamDisabledByHost && !camEnabled ? styles.controlBtnMutedByHost : ''}`}
                onClick={onToggleCam}
                disabled={!canUseMediaDevices}
                aria-label={camEnabled ? t('toolbar.turnOffCam') : t('toolbar.turnOnCam')}
              >
                <svg viewBox="0 0 24 24" fill="currentColor">
                  {camEnabled ? (
                    <path d="M17 10.5V7c0-.55-.45-1-1-1H4c-.55 0-1 .45-1 1v10c0 .55.45 1 1 1h12c.55 0 1-.45 1-1v-3.5l4 4v-11l-4 4z" />
                  ) : (
                    <>
                      <path d="M17 10.5V7c0-.55-.45-1-1-1H4c-.55 0-1 .45-1 1v10c0 .55.45 1 1 1h12c.55 0 1-.45 1-1v-3.5l4 4v-11l-4 4z" />
                      {/* 自己关摄像头：斜线跟 icon 同色；主持人禁用时斜线为红色（与改版前一致） */}
                      <line
                        x1="4"
                        y1="4"
                        x2="20"
                        y2="20"
                        stroke={isCamDisabledByHost ? '#ef4444' : 'currentColor'}
                        strokeWidth="2.5"
                        strokeLinecap="round"
                      />
                    </>
                  )}
                </svg>
              </button>
              {canEnumerateDevices ? (
                <MediaDeviceMenu
                  kind="videoinput"
                  className={styles.chevron}
                  style={{ color: '#fff' }}
                  title={t('toolbar.camSettings')}
                >
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3">
                    <path d="M18 15l-6-6-6 6" />
                  </svg>
                </MediaDeviceMenu>
              ) : (
                <button
                  type="button"
                  className={styles.chevron}
                  style={{ color: '#fff' }}
                  title={t('toolbar.camSettings')}
                  disabled
                >
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3">
                    <path d="M18 15l-6-6-6 6" />
                  </svg>
                </button>
              )}
            </div>

            {/* 3. 视图模式（活文档 / Webcam Tile·Spotlight / 屏幕共享合并）— 仅 host / co-host / presenter */}
            {renderViewModeControl()}

            {/* 4. Screen Share — now inside everyone's view menu above; kept off the bar */}
            {false && (
              <button
                className={`${styles.mobileBtn} ${activeView === 'shareScreen' || screenShareActive ? styles.active : ''}`}
                onClick={handleShareScreenClick}
                aria-label={t('toolbar.shareScreen')}
                title={
                  hasScreenShare && !screenShareActive
                    ? t('toolbar.shareConflictTitle')
                    : t('toolbar.shareScreen')
                }
              >
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke={hasScreenShare && !screenShareActive ? '#fb923c' : 'currentColor'}
                  strokeWidth="1.5"
                >
                  <path d="M9.75 17L9 20l-1 1h8l-1-1-.75-3M3 13h18M5 17h14a2 2 0 002-2V5a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" />
                </svg>
              </button>
            )}

            {/* 5. LiveDoc AI：普通参会者可被主持人隐藏 */}
            {renderLiveDocSettingsButton('mobile')}

            {/* 6. Document PiP */}
            {renderDocumentPipButton('mobile')}

            {/* 7. More */}
            <button
              className={styles.mobileBtn}
              onClick={() => openSheet('more')}
              aria-label={t('toolbar.more')}
              title={t('toolbar.more')}
            >
              <svg viewBox="0 0 24 24" fill="currentColor">
                <circle cx="12" cy="5" r="2" />
                <circle cx="12" cy="12" r="2" />
                <circle cx="12" cy="19" r="2" />
              </svg>
            </button>
          </>
        ) : (
          <>
            {/* Left zone: your devices */}
            <div className={styles.zoneLeft}>
              {(() => {
                const micLabel = isMutedByHost
                  ? tr('toolbar.mutedByHost', 'Muted by host')
                  : micEnabled
                    ? t('toolbar.muteMic')
                    : t('toolbar.unmuteMic');
                const camLabel = isCamDisabledByHost
                  ? tr('toolbar.camDisabledByHost', 'Camera disabled by host')
                  : camEnabled
                    ? t('toolbar.turnOffCam')
                    : t('toolbar.turnOnCam');
                return (
                  <div className={styles.deviceGroup}>
                    {/* Mic split */}
                    <div className={styles.split}>
                      <button
                        type="button"
                        className={`${styles.roundBtn} ${micEnabled ? styles.roundBtnLive : styles.roundBtnOff} ${isMutedByHost && !micEnabled ? styles.roundBtnByHost : ''}`}
                        onClick={onToggleMic}
                        disabled={!canUseMediaDevices}
                        aria-label={micLabel}
                        data-tip={micLabel}
                      >
                        {micEnabled ? <IconMicOn /> : <IconMicOff />}
                      </button>
                      {canEnumerateDevices ? (
                        <MediaDeviceMenu
                          kind="audioinput"
                          className={styles.splitChevron}
                          aria-label={t('toolbar.micSettings')}
                          data-tip={t('toolbar.micSettings')}
                        >
                          <IconChevronUp />
                        </MediaDeviceMenu>
                      ) : (
                        <button
                          type="button"
                          className={styles.splitChevron}
                          aria-label={t('toolbar.micSettings')}
                          disabled
                        >
                          <IconChevronUp />
                        </button>
                      )}
                    </div>

                    {/* Camera split */}
                    <div className={styles.split}>
                      <button
                        type="button"
                        className={`${styles.roundBtn} ${camEnabled ? styles.roundBtnLive : styles.roundBtnOff} ${isCamDisabledByHost && !camEnabled ? styles.roundBtnByHost : ''}`}
                        onClick={onToggleCam}
                        disabled={!canUseMediaDevices}
                        aria-label={camLabel}
                        data-tip={camLabel}
                      >
                        {camEnabled ? <IconCamOn /> : <IconCamOff />}
                      </button>
                      {canEnumerateDevices && videoBackground.offered ? (
                        <CameraDeviceMenu
                          className={styles.splitChevron}
                          aria-label={t('toolbar.camSettings')}
                          data-tip={t('toolbar.camSettings')}
                          backgroundLabel={t('background.menuItem')}
                          backgroundValue={backgroundLabel(t, videoBackground.background)}
                          onOpenBackground={() => setBackgroundDialogOpen(true)}
                        >
                          <IconChevronUp />
                        </CameraDeviceMenu>
                      ) : canEnumerateDevices ? (
                        <MediaDeviceMenu
                          kind="videoinput"
                          className={styles.splitChevron}
                          aria-label={t('toolbar.camSettings')}
                          data-tip={t('toolbar.camSettings')}
                        >
                          <IconChevronUp />
                        </MediaDeviceMenu>
                      ) : (
                        <button
                          type="button"
                          className={styles.splitChevron}
                          aria-label={t('toolbar.camSettings')}
                          disabled
                        >
                          <IconChevronUp />
                        </button>
                      )}
                    </div>

                    {/* Speaker split: icon and chevron both open the output-device menu */}
                    <div className={styles.split}>
                      {canEnumerateDevices ? (
                        <MediaDeviceMenu
                          kind="audiooutput"
                          className={styles.roundBtn}
                          aria-label={t('toolbar.speakerSettings')}
                          data-tip={t('toolbar.speakerSettings')}
                        >
                          <IconSpeaker />
                        </MediaDeviceMenu>
                      ) : (
                        <span
                          className={`${styles.roundBtn} ${styles.roundBtnStatic}`}
                          role="img"
                          aria-label={t('toolbar.speakerSettings')}
                          data-tip={t('toolbar.speakerSettings')}
                        >
                          <IconSpeaker />
                        </span>
                      )}
                      {canEnumerateDevices ? (
                        <MediaDeviceMenu
                          kind="audiooutput"
                          className={styles.splitChevron}
                          aria-label={t('toolbar.speakerSettings')}
                          data-tip={t('toolbar.speakerSettings')}
                        >
                          <IconChevronUp />
                        </MediaDeviceMenu>
                      ) : (
                        <button
                          type="button"
                          className={styles.splitChevron}
                          aria-label={t('toolbar.speakerSettings')}
                          disabled
                        >
                          <IconChevronUp />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })()}
            </div>

            {/* Centre zone: what everyone sees (modes) | what you can do (actions) */}
            <div className={styles.zoneCenter}>
              {/* View switch: LiveDoc / Video / Screen share */}
              {renderDesktopViewSwitch()}

              <span className={styles.zoneSeparator} aria-hidden="true" />

              <div className={styles.actionGroup}>
                {/* Record: host / co-host. While it runs it shows the length and opens the recording menu */}
                {canRecord && (
                  <button
                    ref={recordBarBtnRef}
                    type="button"
                    className={`${styles.actBtn} ${styles.actBtnRecord} ${isRecording ? styles.actBtnRecording : ''} ${
                      isRecording && activeSheet === 'recording' && recordingAnchor.current === 'bar' ? styles.actBtnActive : ''
                    }`}
                    onClick={() => {
                      if (!isRecording) {
                        setActiveSheet(null);
                        onOpenRecordPopup?.();
                        return;
                      }
                      if (activeSheet === 'recording' && recordingAnchor.current === 'bar') {
                        setActiveSheet(null);
                        return;
                      }
                      recordingAnchor.current = 'bar';
                      openSheet('recording');
                    }}
                    aria-haspopup={isRecording ? 'menu' : 'dialog'}
                    aria-expanded={isRecording ? activeSheet === 'recording' : undefined}
                    aria-label={recordBarLabel}
                    title={recordBarLabel}
                  >
                    {isRecording ? (
                      <span
                        className={`${styles.recordStop} ${recordingNotes ? styles.recordStopNotes : ''} ${
                          recordingState?.paused ? styles.recordStopPaused : ''
                        }`}
                        aria-hidden="true"
                      />
                    ) : (
                      <IconRecord />
                    )}
                    <span className={styles.actLabel}>
                      {isRecording ? recordingClockText ?? t('toolbar.recording') : t('toolbar.record')}
                    </span>
                  </button>
                )}
                {/* Captions: host / co-host set them up; others can open their caption settings once they run */}
                {(canToggleCaptions || captionsEnabled) && (
                  <button
                    type="button"
                    className={`${styles.actBtn} ${captionsEnabled ? styles.actBtnActive : ''}`}
                    onClick={() => {
                      closeInviteMenu();
                      setActiveSheet(null);
                      setShowSTTSettings(true);
                    }}
                    aria-pressed={!!captionsEnabled}
                    aria-label={captionsTitle}
                    title={captionsTitle}
                  >
                    <span className={styles.actIcon}>
                      <IconCaptions />
                      {captionsEnabled && captionsHealth !== 'ok' && (
                        <span
                          className={`${styles.captionsHealthDot} ${captionsHealth === 'failed' ? styles.captionsHealthFailed : ''}`}
                          aria-hidden="true"
                        />
                      )}
                    </span>
                    <span className={styles.actLabel}>{t('toolbar.captionsShort')}</span>
                  </button>
                )}
                {/* Raise hand: everyone */}
                <button
                  type="button"
                  className={`${styles.actBtn} ${handRaised ? styles.actBtnHand : ''}`}
                  onClick={onToggleHand}
                  aria-pressed={handRaised}
                  aria-label={handRaised ? t('toolbar.lowerHand') : t('toolbar.raiseHand')}
                >
                  <IconHand />
                  <span className={styles.actLabel}>
                    {handRaised ? t('toolbar.lowerHand') : t('toolbar.raiseHand')}
                  </span>
                </button>
                <button
                  ref={attendeeMenuBtnRef}
                  type="button"
                  className={`${styles.actBtn} ${attendeeOpen ? styles.actBtnActive : ''}`}
                  onClick={handleToggleAttendee}
                  aria-pressed={attendeeOpen}
                  aria-label={
                    raisedHandCount > 0
                      ? `${t('toolbar.attendees')} (${raisedHandCount})`
                      : t('toolbar.attendees')
                  }
                >
                  <span className={styles.actIcon}>
                    <IconPeople />
                    {renderCountBadge(raisedHandCount)}
                  </span>
                  <span className={styles.actLabel}>{t('toolbar.attendees')}</span>
                </button>
                <button
                  ref={chatMenuBtnRef}
                  type="button"
                  className={`${styles.actBtn} ${chatOpen ? styles.actBtnActive : ''} ${
                    !chatOpen && chatBadgeCount > 0 ? styles.actBtnUnread : ''
                  }`}
                  onClick={handleToggleChat}
                  aria-pressed={chatOpen}
                  aria-label={chatUnreadLabel}
                  title={chatUnreadLabel}
                >
                  <span className={styles.actIcon}>
                    <IconChat />
                    {renderChatUnread()}
                  </span>
                  <span className={styles.actLabel}>{t('toolbar.chats')}</span>
                </button>
                <div data-invite-menu-anchor="true" className={styles.inviteMenuAnchor}>
                  <button
                    type="button"
                    className={`${styles.actBtn} ${inviteMenuOpen ? styles.actBtnActive : ''}`}
                    onClick={() =>
                      setInviteMenuOpen((prev) => {
                        const next = !prev;
                        if (next) onOpenSheet?.();
                        return next;
                      })
                    }
                    aria-haspopup="menu"
                    aria-expanded={inviteMenuOpen}
                    aria-label={t('toolbar.invite')}
                  >
                    <IconLink />
                    <span className={styles.actLabel}>{t('toolbar.invite')}</span>
                  </button>
                  {inviteMenuOpen && (
                    <div
                      className={`${styles.inviteDropdown} ${styles.inviteDropdownEnd}`}
                      role="menu"
                    >
                      <button
                        type="button"
                        className={styles.inviteDropdownItem}
                        role="menuitem"
                        onClick={() => {
                          void navigator.clipboard?.writeText(
                            buildInviteLinkForClipboard(isDesktop),
                          );
                          showInviteToast(t('toolbar.inviteCopied'));
                          closeInviteMenu();
                        }}
                      >
                        <IconLink />
                        {t('schedule.copyLink')}
                      </button>
                      <button
                        type="button"
                        className={styles.inviteDropdownItem}
                        role="menuitem"
                        onClick={() => {
                          void navigator.clipboard?.writeText(
                            buildInMeetingInviteClipboardText(isDesktop),
                          );
                          showInviteToast(t('schedule.inviteCopied'));
                          closeInviteMenu();
                        }}
                      >
                        <IconInviteText />
                        {t('schedule.copyInvite')}
                      </button>
                    </div>
                  )}
                </div>

                {/* More (also holds SmartCam / picture-in-picture) */}
                <button
                  ref={moreMenuBtnRef}
                  type="button"
                  className={`${styles.actBtn} ${activeSheet === 'more' ? styles.actBtnActive : ''}`}
                  onClick={() => openSheet('more')}
                  aria-haspopup="menu"
                  aria-expanded={activeSheet === 'more'}
                  aria-label={t('toolbar.moreOptions')}
                >
                  <IconDots />
                  <span className={styles.actLabel}>{t('toolbar.more')}</span>
                </button>
              </div>
            </div>

            {/* Right zone: Leave, on its own */}
            <div className={styles.zoneRight}>
              <button
                ref={exitMenuBtnRef}
                type="button"
                className={styles.exitPill}
                onClick={() => openSheet('exit')}
                aria-haspopup="menu"
                aria-expanded={activeSheet === 'exit'}
                aria-label={t('toolbar.exit')}
              >
                <IconLeave />
                <span className={styles.exitLabel}>{t('toolbar.exit')}</span>
              </button>
            </div>
          </>
        )}
      </div>

      {/* Action Sheets / Popups */}
      {activeSheet && isMobile && (
        <>
          <div
            className={`${styles.actionSheetOverlay} ${activeSheet ? styles.open : ''}`}
            onClick={() => setActiveSheet(null)}
          />
          <div
            className={`${styles.actionSheet} ${activeSheet ? styles.open : ''}`}
            data-km-action-sheet={activeSheet ? 'open' : undefined}
          >
            <div className={styles.actionSheetHeader}>
              <span className={styles.actionSheetTitle}>
                {activeSheet === 'views'
                  ? t('toolbar.selectViewLayout')
                  : activeSheet === 'recording'
                    ? t('toolbar.recordingControls')
                    : activeSheet === 'exit'
                      ? t('toolbar.leaveMeeting')
                      : activeSheet === 'speaker'
                        ? t('toolbar.speakerSettings')
                        : t('toolbar.moreOptions')}
              </span>
              <button
                type="button"
                className={styles.actionSheetClose}
                onClick={() => setActiveSheet(null)}
                aria-label={t('common.close')}
              >
                <IconClose />
              </button>
            </div>
            {activeSheet === 'more' && (
              <MoreAccountRow name={accountName} onSignIn={() => setSignInOpen(true)} />
            )}
            <div className={styles.actionSheetList} data-recording-scroll={activeSheet === 'recording' ? '' : undefined}>
              <ActiveSheetContent
                activeSheet={activeSheet}
                activeView={activeView}
                onViewChange={onViewChange}
                requestLiveDocView={requestLiveDocView}
                handleShareScreenClick={handleShareScreenClick}
                canShareScreen={canShareScreen}
                attendeeOpen={attendeeOpen}
                handleToggleAttendee={handleToggleAttendee}
                toastMsg={toastMsg}
                setToastMsg={setToastMsg}
                toastTimerRef={toastTimerRef}
                setActiveSheet={setActiveSheet}
                onExit={onExit}
                onEndForAll={onEndForAll}
                isDesktop={isDesktop}
                canEndForAll={canEndForAll}
                canRecord={canRecord}
                isRecording={isRecording}
                recordingControls={recordingControls}
                onOpenRecordPopup={onOpenRecordPopup}
                onStopRecording={onStopRecording}
                onOpenHelp={onOpenHelp}
                canMuteAll={canMuteAll}
                muteAllActive={muteAllActive}
                onMuteAll={onMuteAll}
                onUnmuteAll={onUnmuteAll}
                canToggleCaptions={canToggleCaptions}
                captionsEnabled={captionsEnabled}
                onToggleCaptions={onToggleCaptions}
                mobileAudioState={mobileAudioState}
                setMobileAudioState={setMobileAudioState}
                handleToggleChat={handleToggleChat}
                onOpenCaptionSettings={() => setShowSTTSettings(true)}
                localSubtitleVisible={localSubtitleVisible}
                onOpenDesktopApp={onOpenDesktopApp}
                isMobile={isMobile}
                canShowOperatorMenus={canShowOperatorMenus}
                recordingMenuArmed={recordingMenuArmed}
              />
            </div>
          </div>
        </>
      )}

      {activeSheet === 'views' && !isMobile && (
        <div className={styles.desktopPopupMenu}>
          <div className={styles.desktopPopupMenuHeader}>
            <span className={styles.desktopPopupMenuTitle}>{t('toolbar.selectViewLayout')}</span>
            <button
              type="button"
              className={styles.desktopPopupMenuClose}
              onClick={() => setActiveSheet(null)}
              aria-label={t('common.close')}
            >
              <IconClose />
            </button>
          </div>
          <div className={styles.desktopPopupMenuList}>
            <ActiveSheetContent
              activeSheet={activeSheet}
              activeView={activeView}
              onViewChange={onViewChange}
              requestLiveDocView={requestLiveDocView}
              handleShareScreenClick={handleShareScreenClick}
              canShareScreen={canShareScreen}
              attendeeOpen={attendeeOpen}
              handleToggleAttendee={handleToggleAttendee}
              toastMsg={toastMsg}
              setToastMsg={setToastMsg}
              toastTimerRef={toastTimerRef}
              setActiveSheet={setActiveSheet}
              onExit={onExit}
              onEndForAll={onEndForAll}
              isDesktop={isDesktop}
              canEndForAll={canEndForAll}
              canRecord={canRecord}
              isRecording={isRecording}
              recordingControls={recordingControls}
              onOpenRecordPopup={onOpenRecordPopup}
              onStopRecording={onStopRecording}
              onOpenHelp={onOpenHelp}
              handleToggleChat={handleToggleChat}
              canShowOperatorMenus={canShowOperatorMenus}
            />
          </div>
        </div>
      )}

      {isMobile && hasScreenShare && !screenShareActive && activeView === 'shareScreen' && (
        <ShareFullscreenButton hidden={!visible} />
      )}

      {showCornerStatus && (
        <MeetingCornerStatus
          phone={isMobile}
          room={maybeRoom}
          isRecording={!!isRecording}
          paused={!!recordingState?.paused}
          mode={visibleRecordingMode(recordingState)}
          notesOnly={!!recordingState && takesNotesOnly(recordingState)}
          canControlRecording={canRecord}
          controlsOpen={activeSheet === 'recording'}
          timerStartMs={recordingState?.timerStartMs}
          pausedAtMs={recordingState?.pausedAtMs}
          onOpenRecordingControls={() => {
            recordingAnchor.current = 'corner';
            openSheet('recording');
          }}
          onRecordingDragStart={() => { if (activeSheet === 'recording') setActiveSheet(null); }}
          recordingButtonRef={recordMenuBtnRef}
          besideLeftRail={activeView === 'liveDoc'}
        />
      )}

      {(dockKind === 'chat' || dockKind === 'attendee') &&
        dockRect &&
        typeof document !== 'undefined' &&
        createPortal(
          <section
            className={styles.dockPanel}
            style={{ top: dockRect.top, height: dockRect.height, width: dockWidth }}
            aria-label={dockKind === 'chat' ? t('toolbar.chats') : t('toolbar.participants')}
          >
            <div className={styles.dockHeader}>
              <h2 className={styles.dockTitle}>
                {dockKind === 'chat' ? t('toolbar.chats') : t('toolbar.participants')}
              </h2>
              {dockKind === 'chat' && (
                <button
                  type="button"
                  className={styles.toolbarBubbleClose}
                  onClick={() => setChatFloatingSaved(true)}
                  title={t('toolbar.popOutChat')}
                  aria-label={t('toolbar.popOutChat')}
                >
                  <IconPopOut />
                </button>
              )}
              <button
                type="button"
                className={`${styles.toolbarBubbleClose}${dockKind === 'chat' ? ` ${styles.toolbarBubbleCloseAfterTool}` : ''}`}
                onClick={() => (dockKind === 'chat' ? onToggleChat() : onToggleAttendee())}
                title={t('common.close')}
                aria-label={t('common.close')}
              >
                <IconClose />
              </button>
            </div>
            <div className={styles.dockBody}>
              {dockKind === 'chat' ? chatPanelSlot : attendeePanelSlot}
            </div>
          </section>,
          document.body,
        )}

      {desktopAnchorBubbleKind &&
        !isMobile &&
        (typeof document !== 'undefined'
          ? createPortal(
              <>
                {desktopAnchorBubbleKind !== 'chat' && (
                  <div
                    role="presentation"
                    className={styles.toolbarBubbleDismiss}
                    onMouseDown={() => {
                      if (
                        desktopAnchorBubbleKind === 'more' ||
                        desktopAnchorBubbleKind === 'exit' ||
                        desktopAnchorBubbleKind === 'recording'
                      ) {
                        setActiveSheet(null);
                      }
                    }}
                  />
                )}
                <div
                  ref={desktopBubbleRef}
                  className={`${styles.toolbarBubble} ${
                    desktopAnchorBubbleKind === 'chat'
                      ? styles.toolbarBubblePanel
                      : ''
                  } ${desktopAnchorBubbleKind === 'chat' ? styles.toolbarBubbleDraggable : ''} ${
                    desktopAnchorBubbleKind === 'chat' && chatBubbleRect
                      ? styles.toolbarBubbleFree
                      : ''
                  } ${isChatBubbleInteracting ? styles.toolbarBubbleInteracting : ''}`}
                  style={desktopBubbleStyle}
                  onMouseDown={(e) => e.stopPropagation()}
                >
                  <div className={styles.toolbarBubbleArrow} aria-hidden />
                  <div
                    className={`${styles.toolbarBubbleHeader}${desktopAnchorBubbleKind === 'chat' ? ` ${styles.toolbarBubbleDragHandle}` : ''}`}
                    onPointerDown={
                      desktopAnchorBubbleKind === 'chat'
                        ? (e) => {
                            const target = e.target as HTMLElement;
                            if (target.closest('button')) return;
                            beginChatBubbleInteraction(e, 'move');
                          }
                        : undefined
                    }
                  >
                    {desktopAnchorBubbleKind === 'chat' && (
                      <div className={styles.toolbarBubbleDragIcon} aria-hidden>
                        <svg
                          viewBox="0 0 24 24"
                          fill="currentColor"
                          width="18"
                          height="18"
                          aria-hidden
                        >
                          <circle cx="8" cy="6" r="2" />
                          <circle cx="8" cy="12" r="2" />
                          <circle cx="8" cy="18" r="2" />
                          <circle cx="14" cy="6" r="2" />
                          <circle cx="14" cy="12" r="2" />
                          <circle cx="14" cy="18" r="2" />
                        </svg>
                      </div>
                    )}
                    <span className={styles.toolbarBubbleTitle}>
                      {desktopAnchorBubbleKind === 'exit'
                        ? t('toolbar.leaveMeeting')
                        : desktopAnchorBubbleKind === 'recording'
                          ? t('toolbar.recordingControls')
                          : desktopAnchorBubbleKind === 'chat'
                            ? t('toolbar.chats')
                            : t('toolbar.moreOptions')}
                    </span>
                    {desktopAnchorBubbleKind === 'chat' && (
                      <button
                        type="button"
                        className={`${styles.toolbarBubbleClose} ${styles.dockToggleBtn}`}
                        onClick={() => setChatFloatingSaved(false)}
                        title={t('toolbar.dockChat')}
                        aria-label={t('toolbar.dockChat')}
                      >
                        <IconDockRight />
                      </button>
                    )}
                    <button
                      type="button"
                      className={`${styles.toolbarBubbleClose}${desktopAnchorBubbleKind === 'chat' ? ` ${styles.toolbarBubbleCloseAfterTool}` : ''}`}
                      onClick={() => {
                        if (
                          desktopAnchorBubbleKind === 'more' ||
                          desktopAnchorBubbleKind === 'exit' ||
                          desktopAnchorBubbleKind === 'recording'
                        ) {
                          setActiveSheet(null);
                        } else if (desktopAnchorBubbleKind === 'chat' && chatOpen) {
                          onToggleChat();
                        }
                      }}
                    >
                      <IconClose />
                    </button>
                  </div>
                  {desktopAnchorBubbleKind === 'chat' && chatPanelSlot ? (
                    <div className={styles.toolbarBubblePanelBody}>{chatPanelSlot}</div>
                  ) : (
                    <>
                    {desktopAnchorBubbleKind === 'more' && (
                      <MoreAccountRow name={accountName} onSignIn={() => setSignInOpen(true)} />
                    )}
                    <div className={styles.toolbarBubbleList} data-recording-scroll={activeSheet === 'recording' ? '' : undefined}>
                      <ActiveSheetContent
                        activeSheet={activeSheet}
                        activeView={activeView}
                        onViewChange={onViewChange}
                        requestLiveDocView={requestLiveDocView}
                        handleShareScreenClick={handleShareScreenClick}
                        canShareScreen={canShareScreen}
                        attendeeOpen={attendeeOpen}
                        handleToggleAttendee={handleToggleAttendee}
                        toastMsg={toastMsg}
                        setToastMsg={setToastMsg}
                        toastTimerRef={toastTimerRef}
                        setActiveSheet={setActiveSheet}
                        onExit={onExit}
                        onEndForAll={onEndForAll}
                        isDesktop={isDesktop}
                        canEndForAll={canEndForAll}
                        canRecord={canRecord}
                        isRecording={isRecording}
                        recordingControls={recordingControls}
                        onOpenRecordPopup={onOpenRecordPopup}
                        onStopRecording={onStopRecording}
                        onOpenHelp={onOpenHelp}
                        canMuteAll={canMuteAll}
                        muteAllActive={muteAllActive}
                        onMuteAll={onMuteAll}
                        onUnmuteAll={onUnmuteAll}
                        canToggleCaptions={canToggleCaptions}
                        captionsEnabled={captionsEnabled}
                        onToggleCaptions={onToggleCaptions}
                        mobileAudioState={mobileAudioState}
                        setMobileAudioState={setMobileAudioState}
                        handleToggleChat={handleToggleChat}
                        onOpenCaptionSettings={() => setShowSTTSettings(true)}
                        localSubtitleVisible={localSubtitleVisible}
                        onOpenDesktopApp={onOpenDesktopApp}
                        isMobile={false}
                        canShowOperatorMenus={canShowOperatorMenus}
                        canDocumentPip={canDocumentPip}
                        documentPipEnabled={documentPipEnabled}
                        onToggleDocumentPip={onToggleDocumentPip}
                        recordingMenuArmed={recordingMenuArmed}
                      />
                    </div>
                    </>
                  )}
                  {desktopAnchorBubbleKind === 'chat' &&
                    (['n', 'e', 's', 'w', 'nw', 'ne', 'sw', 'se'] as const).map((edge) => (
                      <button
                        key={edge}
                        type="button"
                        className={`${styles.toolbarBubbleEdge} ${styles[`toolbarBubbleEdge${edge[0].toUpperCase()}${edge.slice(1)}`]}`}
                        onPointerDown={(e) => beginChatBubbleInteraction(e, 'resize', edge)}
                        aria-label={t('chat.resize')}
                      />
                    ))}
                </div>
              </>,
              document.body,
            )
          : null)}

      {isMobile && (
        <div
          id="mobileTopRightBtn"
          className={`${styles.mobileTopActions} ${!visible ? styles.mobileTopActionsHidden : ''}`}
        >
          {/* Invite — replaces Speaker on phone browser */}
          <div data-invite-menu-anchor="true" className={styles.mobileTopInviteAnchor}>
            <button
              type="button"
              className={`${styles.mobileTopBtn} ${inviteMenuOpen ? styles.mobileTopBtnInviteActive : ''}`}
              onClick={(e) => {
                e.stopPropagation();
                closeViewModeMenu();
                setInviteMenuOpen((prev) => {
                  const next = !prev;
                  if (next) onOpenSheet?.();
                  return next;
                });
              }}
              aria-label={t('toolbar.invite')}
              title={t('toolbar.invite')}
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
                <path d="M13.19 8.688a4.5 4.5 0 011.242 7.244l-4.5 4.5a4.5 4.5 0 01-6.364-6.364l1.757-1.757m13.35-.622l1.757-1.757a4.5 4.5 0 00-6.364-6.364l-4.5 4.5a4.5 4.5 0 001.242 7.244" />
              </svg>
            </button>
            {inviteMenuOpen && (
              <div
                className={`${styles.inviteDropdown} ${styles.inviteDropdownFromTop}`}
                role="menu"
              >
                <button
                  type="button"
                  className={styles.inviteDropdownItem}
                  role="menuitem"
                  onClick={(e) => {
                    e.stopPropagation();
                    void navigator.clipboard?.writeText(buildInviteLinkForClipboard(isDesktop));
                    showInviteToast(t('toolbar.inviteCopied'));
                    closeInviteMenu();
                  }}
                >
                  <IconLink />
                  {t('schedule.copyLink')}
                </button>
                <button
                  type="button"
                  className={styles.inviteDropdownItem}
                  role="menuitem"
                  onClick={(e) => {
                    e.stopPropagation();
                    void navigator.clipboard?.writeText(
                      buildInMeetingInviteClipboardText(isDesktop),
                    );
                    showInviteToast(t('schedule.inviteCopied'));
                    closeInviteMenu();
                  }}
                >
                  <IconInviteText />
                  {t('schedule.copyInvite')}
                </button>
              </div>
            )}
          </div>

          {/* Chat button */}
          <button
            type="button"
            className={`${styles.mobileTopBtn} ${styles.mobileTopBtnBadged} ${chatOpen ? styles.mobileTopBtnChatActive : ''}`}
            onClick={(e) => {
              e.stopPropagation();
              handleToggleChat();
            }}
            aria-label={chatUnreadLabel}
            title={chatUnreadLabel}
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
              <path d="M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z" />
            </svg>
            {renderChatUnread()}
          </button>

          {/* Record — host/co-host only. While recording, "Recording" sits in the top-left corner instead */}
          {canRecord && !isRecording && (
            <button
              type="button"
              className={styles.mobileTopBtn}
              onClick={(e) => {
                e.stopPropagation();
                onOpenRecordPopup?.();
              }}
              aria-label={t('toolbar.record') || 'Record'}
              title={t('toolbar.record') || 'Record'}
            >
              <IconRecord />
            </button>
          )}

          {/* Exit button */}
          <button
            type="button"
            className={`${styles.mobileTopBtn} ${styles.mobileTopBtnExit}`}
            onClick={(e) => {
              e.stopPropagation();
              openSheet('exit');
            }}
            aria-label={t('toolbar.exit') || 'Exit'}
            title={t('toolbar.exit') || 'Exit'}
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                d="M17 16l4-4m0 0l-4-4m4 4H7m6 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h4a3 3 0 013 3v1"
              />
            </svg>
          </button>
        </div>
      )}

      {videoBackground.offered && (
        <VideoBackgroundDialog
          isOpen={backgroundDialogOpen}
          onClose={() => setBackgroundDialogOpen(false)}
          tone="stage"
          background={videoBackground.background}
          onChange={videoBackground.changeBackground}
          status={videoBackground.status}
          supported={videoBackground.supported}
          onRetry={videoBackground.retry}
          track={camEnabled ? videoBackground.cameraTrack : undefined}
          onTurnOnCamera={!isCamDisabledByHost && canUseMediaDevices ? onToggleCam : undefined}
          hint={t('background.hintMeeting')}
        />
      )}

      <LiveDocShareWarning
        open={liveDocShareWarnOpen}
        onCancel={cancelLiveDocShareWarn}
        onConfirm={confirmLiveDocShareWarn}
      />

      <MeetingSignInDialog
        open={signInOpen}
        onClose={() => setSignInOpen(false)}
        onSignedIn={({ synced }) => {
          if (synced) return;
          setToastMsg(t('toolbar.signInSyncFailed'));
          if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
          toastTimerRef.current = setTimeout(() => setToastMsg(null), 2600);
        }}
      />

      <CaptionSettingsDialog
        isOpen={showSTTSettings}
        onClose={() => setShowSTTSettings(false)}
        captionsEnabled={captionsEnabled}
        onToggleCaptions={onToggleCaptions}
        canToggleCaptions={canToggleCaptions}
        roomLanguages={captionRoomLanguages}
      />
    </>
  );
}

/* Helper Component so we don't duplicate the 100 lines of buttons */
function MoreAccountRow({
  name,
  onSignIn,
}: {
  name: string | null;
  onSignIn: () => void;
}) {
  const { t } = useI18n();
  if (name) {
    return (
      <div className={styles.moreAccount}>
        <span className={styles.moreAccountMark} aria-hidden>
          {name.slice(0, 1).toUpperCase()}
        </span>
        <span className={styles.moreAccountName}>{name}</span>
      </div>
    );
  }
  return (
    <button type="button" className={`${styles.actionSheetItem} ${styles.moreAccountBtn}`} onClick={onSignIn}>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
        <path strokeLinecap="round" strokeLinejoin="round" d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM6 21v-1a6 6 0 0112 0v1" />
      </svg>
      {t('nav.signIn')}
    </button>
  );
}

function ActiveSheetContent({
  activeSheet,
  activeView,
  onViewChange,
  requestLiveDocView,
  handleShareScreenClick,
  canShareScreen,
  attendeeOpen,
  handleToggleAttendee,
  toastMsg,
  setToastMsg,
  toastTimerRef,
  setActiveSheet,
  onExit,
  onEndForAll,
  isDesktop,
  canEndForAll,
  canRecord = false,
  isRecording,
  recordingControls,
  onOpenRecordPopup,
  onStopRecording,
  onOpenHelp,
  canMuteAll,
  muteAllActive,
  onMuteAll,
  onUnmuteAll,
  canToggleCaptions,
  captionsEnabled,
  onToggleCaptions,
  mobileAudioState,
  setMobileAudioState,
  handleToggleChat,
  onOpenCaptionSettings,
  localSubtitleVisible,
  onOpenDesktopApp,
  isMobile,
  canShowOperatorMenus = false,
  canDocumentPip = false,
  documentPipEnabled = false,
  onToggleDocumentPip,
  recordingMenuArmed = false,
}: any) {
  const { t, locale, setLocale } = useI18n();
  const [langOpen, setLangOpen] = useState(false);
  const langAnchorRef = useRef<HTMLDivElement | null>(null);
  const langCloseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [langFlyoutStyle, setLangFlyoutStyle] = useState<React.CSSProperties | null>(null);
  const currentLocale = LOCALE_OPTIONS.find((opt) => opt.code === locale) ?? LOCALE_OPTIONS[0];

  const clearLangCloseTimer = () => {
    if (langCloseTimerRef.current) {
      clearTimeout(langCloseTimerRef.current);
      langCloseTimerRef.current = null;
    }
  };

  const updateLangFlyoutPosition = () => {
    const rect = langAnchorRef.current?.getBoundingClientRect();
    if (!rect) return;
    const flyoutWidth = 168;
    const gap = 8;
    const openLeft = rect.left >= flyoutWidth + gap + 8;
    setLangFlyoutStyle({
      position: 'fixed',
      top: Math.min(Math.max(8, rect.top + rect.height / 2), window.innerHeight - 8),
      ...(openLeft
        ? { right: window.innerWidth - rect.left + gap, left: 'auto' }
        : { left: Math.min(rect.right + gap, window.innerWidth - flyoutWidth - 8), right: 'auto' }),
      transform: 'translateY(-50%)',
      zIndex: 13000,
    });
  };

  const openLangFlyout = () => {
    clearLangCloseTimer();
    updateLangFlyoutPosition();
    setLangOpen(true);
  };

  const scheduleCloseLangFlyout = () => {
    clearLangCloseTimer();
    langCloseTimerRef.current = setTimeout(() => setLangOpen(false), 120);
  };

  useEffect(() => {
    if (activeSheet !== 'more') setLangOpen(false);
  }, [activeSheet]);

  useEffect(() => {
    if (!langOpen) return;
    const onResize = () => updateLangFlyoutPosition();
    window.addEventListener('resize', onResize);
    window.addEventListener('scroll', onResize, true);
    return () => {
      window.removeEventListener('resize', onResize);
      window.removeEventListener('scroll', onResize, true);
    };
  }, [langOpen]);

  useEffect(() => () => clearLangCloseTimer(), []);

  const handleSelectLocale = (code: Locale) => {
    setLocale(code);
    setLangOpen(false);
  };

  return (
    <>
      {activeSheet === 'speaker' && (
        <>
          <button
            className={`${styles.actionSheetItem} ${mobileAudioState === 'earpiece' ? styles.active : ''}`}
            onClick={() => {
              setMobileAudioState('earpiece');
              setActiveSheet(null);
              setToastMsg(t('toolbar.earpieceEnabled') || 'Switched to earpiece');
              if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
              toastTimerRef.current = setTimeout(() => setToastMsg(null), 2000);
            }}
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                d="M3 18v-6a9 9 0 0118 0v6M3 18a3 3 0 003 3h1a2 2 0 002-2v-4a2 2 0 00-2-2H4a2 2 0 00-2 2zM21 18a3 3 0 01-3 3h-1a2 2 0 01-2-2v-4a2 2 0 012-2h3a2 2 0 012 2z"
              />
            </svg>
            {t('toolbar.earpiece') || 'Earpiece'}
          </button>
          <button
            className={`${styles.actionSheetItem} ${mobileAudioState === 'bluetooth' ? styles.active : ''}`}
            onClick={() => {
              setMobileAudioState('bluetooth');
              setActiveSheet(null);
              setToastMsg(t('toolbar.bluetoothEnabled') || 'Switched to Bluetooth');
              if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
              toastTimerRef.current = setTimeout(() => setToastMsg(null), 2000);
            }}
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                d="M6.5 7.5l11 9L12 22V2l5.5 5.5-11 9"
              />
            </svg>
            {t('toolbar.bluetooth') || 'Bluetooth'}
          </button>
          <button
            className={`${styles.actionSheetItem} ${mobileAudioState === 'speaker' ? styles.active : ''}`}
            onClick={() => {
              setMobileAudioState('speaker');
              setActiveSheet(null);
              setToastMsg(t('toolbar.speakerEnabled') || 'Switched to speaker');
              if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
              toastTimerRef.current = setTimeout(() => setToastMsg(null), 2000);
            }}
          >
            <svg viewBox="0 0 24 24" fill="currentColor">
              <path d="M3 9v6h4l5 5V4L7 9H3zm13.5 3c0-1.77-1.02-3.29-2.5-4.03v8.05c1.48-.73 2.5-2.25 2.5-4.02zM14 3.23v2.06c2.89.86 5 3.54 5 6.71s-2.11 5.85-5 6.71v2.06c4.01-.91 7-4.49 7-8.77s-2.99-7.86-7-8.77z" />
            </svg>
            {t('toolbar.loudspeaker') || 'Speaker'}
          </button>
        </>
      )}

      {activeSheet === 'views' && (
        <>
          {
            <button
              className={`${styles.actionSheetItem} ${activeView === 'liveDoc' ? styles.active : ''}`}
              onClick={() => {
                setActiveSheet(null);
                requestLiveDocView(() => onViewChange('liveDoc'));
              }}
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
                <path d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
              </svg>
              {t('toolbar.liveDocCanvas')}
            </button>
          }
          {
            <button
              className={`${styles.actionSheetItem} ${activeView === 'webcam' ? styles.active : ''}`}
              onClick={() => {
                onViewChange('webcam');
                setActiveSheet(null);
              }}
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
                <path d="M15 10l4.553-2.276A1 1 0 0121 8.618v6.764a1 1 0 01-1.447.894L15 14M5 18h8a2 2 0 002-2V8a2 2 0 00-2-2H5a2 2 0 00-2 2v8a2 2 0 002 2z" />
              </svg>
              {t('toolbar.webcamGrid')}
            </button>
          }
          <button
            className={`${styles.actionSheetItem} ${activeView === 'shareScreen' ? styles.active : ''}`}
            onClick={() => {
              handleShareScreenClick();
              setActiveSheet(null);
            }}
          >
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke={canShareScreen ? 'currentColor' : '#fb923c'}
              strokeWidth="1.5"
            >
              <path d="M9.75 17L9 20l-1 1h8l-1-1-.75-3M3 13h18M5 17h14a2 2 0 002-2V5a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" />
            </svg>
            <span style={canShareScreen ? undefined : { color: '#fb923c' }}>
              {t('toolbar.screenShareLayout')}
              {!canShareScreen && (
                <span
                  style={{ fontSize: '11px', marginLeft: '6px', color: '#fb923c', fontWeight: 400 }}
                >
                  ({t('toolbar.shareConflictTitle')})
                </span>
              )}
            </span>
          </button>
        </>
      )}

      {activeSheet === 'more' && (
        <>
          {/* Hidden until it really routes audio: today it only changes a label and toasts "switched". */}
          {isMobile && MOBILE_AUDIO_ROUTE_SUPPORTED && (
            <button
              type="button"
              className={styles.actionSheetItem}
              onClick={() => setActiveSheet('speaker')}
            >
              {mobileAudioState === 'earpiece' ? (
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    d="M3 18v-6a9 9 0 0118 0v6M3 18a3 3 0 003 3h1a2 2 0 002-2v-4a2 2 0 00-2-2H4a2 2 0 00-2 2zM21 18a3 3 0 01-3 3h-1a2 2 0 01-2-2v-4a2 2 0 012-2h3a2 2 0 012 2z"
                  />
                </svg>
              ) : mobileAudioState === 'bluetooth' ? (
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    d="M6.5 7.5l11 9L12 22V2l5.5 5.5-11 9"
                  />
                </svg>
              ) : (
                <svg viewBox="0 0 24 24" fill="currentColor">
                  <path d="M3 9v6h4l5 5V4L7 9H3zm13.5 3c0-1.77-1.02-3.29-2.5-4.03v8.05c1.48-.73 2.5-2.25 2.5-4.02zM14 3.23v2.06c2.89.86 5 3.54 5 6.71s-2.11 5.85-5 6.71v2.06c4.01-.91 7-4.49 7-8.77s-2.99-7.86-7-8.77z" />
                </svg>
              )}
              {t('toolbar.speakerSettings')}
            </button>
          )}
          {activeView === 'liveDoc' && canShowOperatorMenus && (
            <button
              type="button"
              className={styles.actionSheetItem}
              onClick={() => {
                const iframe =
                  (document.getElementById('sharedIframePlayer') as HTMLIFrameElement | null) ??
                  document.querySelector<HTMLIFrameElement>('iframe[title="LiveDoc"]');
                iframe?.contentWindow?.postMessage(
                  { type: 'Kloud-ShowAiPresentThink', show: 1 },
                  '*',
                );
                setActiveSheet(null);
              }}
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
                <rect x="3" y="4" width="18" height="14" rx="2" />
                <path d="M8 21h8M12 18v3" strokeLinecap="round" />
                <path d="M8 10h.01M12 10h.01M16 10h.01" strokeLinecap="round" />
              </svg>
              {t('toolbar.aiPresent')}
            </button>
          )}
          {canRecord && (
            <button
              className={styles.actionSheetItem}
              onClick={() => {
                // 录制中：Stop Recording（与录制气泡同一 handler）；否则打开录制弹窗
                if (isRecording) onStopRecording?.();
                else onOpenRecordPopup?.();
                setActiveSheet(null);
              }}
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
                <circle cx="12" cy="12" r="6" fill={isRecording ? '#ef4444' : 'none'} />
                <circle cx="12" cy="12" r="10" />
              </svg>
              <span className={styles.actionSheetItemLabel}>
                {isRecording
                  ? t(visibleRecordingMode(recordingControls?.state) === 'ai_notes' ? 'toolbar.stopNotes' : 'toolbar.stopRecording')
                  : t('toolbar.record')}
              </span>
              {isRecording && (
                <span className={styles.recStatus}>
                  <span className={styles.recStatusDot} aria-hidden="true" />
                  {t(visibleRecordingMode(recordingControls?.state) === 'ai_notes' ? 'toolbar.takingNotes' : 'toolbar.recording')}
                </span>
              )}
            </button>
          )}
          {canMuteAll && (
            <button
              className={`${styles.actionSheetItem} ${muteAllActive ? styles.active : ''}`}
              onClick={() => {
                muteAllActive ? onUnmuteAll?.() : onMuteAll?.();
                setActiveSheet(null);
              }}
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
                {muteAllActive ? (
                  <>
                    <line x1="1" y1="1" x2="23" y2="23" strokeLinecap="round" />
                    <path d="M9 9v3a3 3 0 005.12 2.12M15 9.34V4a3 3 0 00-5.94-.6" />
                    <path d="M17 16.95A7 7 0 015 12v-2m14 0v2a7 7 0 01-.11 1.23" />
                    <line x1="12" y1="19" x2="12" y2="23" />
                    <line x1="8" y1="23" x2="16" y2="23" />
                  </>
                ) : (
                  <>
                    <path d="M12 1a3 3 0 00-3 3v8a3 3 0 006 0V4a3 3 0 00-3-3z" />
                    <path d="M19 10v2a7 7 0 01-14 0v-2" />
                    <line x1="12" y1="19" x2="12" y2="23" />
                    <line x1="8" y1="23" x2="16" y2="23" />
                  </>
                )}
              </svg>
              {muteAllActive ? t('toolbar.unmuteAll') : t('toolbar.muteAll')}
            </button>
          )}
          {/* Captions: the host sets them up; everyone can open their own settings once they run */}
          {(canToggleCaptions || captionsEnabled) && (
            <button
              className={styles.actionSheetItem}
              onClick={() => {
                onOpenCaptionSettings?.();
                setActiveSheet(null);
              }}
            >
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <rect x="2.5" y="5" width="19" height="14" rx="3" />
                <path d="M10.5 10.2a2.4 2.4 0 1 0 0 3.6M17 10.2a2.4 2.4 0 1 0 0 3.6" />
              </svg>
              <span className={styles.actionSheetItemLabel}>{t('toolbar.captionsMenu')}</span>
              <span className={styles.actionSheetItemMeta}>
                {captionsEnabled && <span className={styles.captionsStateDot} aria-hidden="true" />}
                {captionsEnabled ? t('captions.settings.on') : t('captions.settings.off')}
              </span>
            </button>
          )}
          {/* Hide / show captions on my own screen, at once */}
          {captionsEnabled && (
            <button
              className={styles.actionSheetItem}
              onClick={() => {
                saveCaptionSettings({ subtitleVisible: !localSubtitleVisible });
                setActiveSheet(null);
              }}
            >
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <rect x="2.5" y="5" width="19" height="14" rx="3" />
                {localSubtitleVisible ? (
                  <path d="M3 3l18 18" />
                ) : (
                  <path d="M10.5 10.2a2.4 2.4 0 1 0 0 3.6M17 10.2a2.4 2.4 0 1 0 0 3.6" />
                )}
              </svg>
              {localSubtitleVisible ? t('toolbar.hideCaptions') : t('toolbar.showCaptions')}
            </button>
          )}
          <div className={styles.menuDivider} role="separator" />
          {/* SmartCam（智视窗 = Document PiP）：桌面浏览器才有，收进「更多」，不再常驻工具栏 */}
          {!isMobile && canDocumentPip && (
            <button
              type="button"
              className={`${styles.actionSheetItem}${documentPipEnabled ? ` ${styles.active}` : ''}`}
              aria-pressed={documentPipEnabled}
              onClick={() => {
                onToggleDocumentPip?.();
                setActiveSheet(null);
              }}
            >
              <IconSmartCam />
              {t('toolbar.documentPip')}
            </button>
          )}
          <button
            className={styles.actionSheetItem}
            onClick={() => {
              if (onOpenDesktopApp) {
                onOpenDesktopApp();
              } else {
                const currentUrl = new URL(window.location.href);
                const rn = currentUrl.pathname.split('/').filter(Boolean).pop() || '';
                window.location.href = `kloudmeet://join/${encodeURIComponent(rn)}${currentUrl.search}`;
              }
              setActiveSheet(null);
            }}
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                d="M3 16.5v2.25A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V16.5M16.5 12L12 16.5m0 0L7.5 12m4.5 4.5V3"
              />
            </svg>
            {t('toolbar.openDesktop.menuItem')}
          </button>

          {/* 语言：悬停/点击时在左侧弹出 */}
          <div
            ref={langAnchorRef}
            className={styles.langMenuAnchor}
            onMouseEnter={openLangFlyout}
            onMouseLeave={scheduleCloseLangFlyout}
          >
            <button
              type="button"
              className={`${styles.actionSheetItem}${langOpen ? ` ${styles.active}` : ''}`}
              onClick={() => {
                if (langOpen) {
                  setLangOpen(false);
                  return;
                }
                openLangFlyout();
              }}
              aria-expanded={langOpen}
              aria-haspopup="listbox"
              aria-label={t('toolbar.language')}
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
                <circle cx="12" cy="12" r="10" />
                <line x1="2" y1="12" x2="22" y2="12" />
                <path d="M12 2a15.3 15.3 0 014 10 15.3 15.3 0 01-4 10 15.3 15.3 0 01-4-10 15.3 15.3 0 014-10z" />
              </svg>
              <span className={styles.actionSheetItemLabel}>{t('toolbar.language')}</span>
              <span className={styles.actionSheetItemMeta}>
                <span className={styles.langBadge}>{currentLocale.shortCode}</span>
                <svg
                  className={styles.langChevronLeft}
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  width="16"
                  height="16"
                  aria-hidden
                >
                  <polyline points="15 18 9 12 15 6" />
                </svg>
              </span>
            </button>
            {langOpen &&
              langFlyoutStyle &&
              createPortal(
                <div
                  className={styles.langFlyout}
                  style={langFlyoutStyle}
                  role="listbox"
                  aria-label={t('toolbar.language')}
                  onMouseEnter={openLangFlyout}
                  onMouseLeave={scheduleCloseLangFlyout}
                >
                  {LOCALE_OPTIONS.map((opt) => {
                    const selected = opt.code === locale;
                    return (
                      <button
                        key={opt.code}
                        type="button"
                        role="option"
                        aria-selected={selected}
                        className={`${styles.langFlyoutItem}${selected ? ` ${styles.langFlyoutItemActive}` : ''}`}
                        onClick={() => handleSelectLocale(opt.code)}
                      >
                        <span>{opt.label}</span>
                        <span className={styles.langFlyoutItemMeta}>
                          {selected && (
                            <svg
                              viewBox="0 0 24 24"
                              fill="none"
                              stroke="currentColor"
                              strokeWidth="2.5"
                              width="14"
                              height="14"
                              aria-hidden
                            >
                              <polyline points="20 6 9 17 4 12" />
                            </svg>
                          )}
                          <span className={styles.langBadge}>{opt.shortCode}</span>
                        </span>
                      </button>
                    );
                  })}
                </div>,
                document.body,
              )}
          </div>

          <button
            className={styles.actionSheetItem}
            onClick={() => {
              onOpenHelp?.();
              setActiveSheet(null);
            }}
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                d="M9.879 7.519c1.171-1.025 3.071-1.025 4.242 0 1.172 1.025 1.172 2.687 0 3.712-.203.179-.43.326-.67.442-.745.361-1.45.999-1.45 1.827v.75M21 12a9 9 0 11-18 0 9 9 0 0118 0zm-9 5.25h.008v.008H12v-.008z"
              />
            </svg>
            {t('toolbar.help')}
          </button>
        </>
      )}

      {canRecord &&
        activeSheet === 'recording' &&
        (() => {
          const rec: RecordingState | undefined = recordingControls?.state;
          const paused = !!rec?.paused;
          const mode: RecordingMode = visibleRecordingMode(rec);
          const notes = mode === 'ai_notes';
          const policyTitle = recordingControls?.canChangePolicy
            ? undefined
            : t('toolbar.recordingHostSetting');
          return (
            <>
              <div
                style={{
                  padding: '8px 16px',
                  fontSize: '11px',
                  fontWeight: 600,
                  color: '#9ca3af',
                  textTransform: 'uppercase',
                  letterSpacing: '0.05em',
                }}
              >
                {t('toolbar.cloudRecordingMode')}
              </div>
              <div role="radiogroup" aria-label={t('toolbar.cloudRecordingMode')}>
                {RECORDING_MODES.map((m) => (
                  <button
                    key={m}
                    type="button"
                    role="radio"
                    aria-checked={mode === m}
                    disabled={Boolean(rec?.active)}
                    data-recording-mode={m}
                    className={`${styles.actionSheetItem} ${mode === m ? styles.active : ''}`}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      // The click that opened this menu must not change the type.
                      if (!recordingMenuArmed || m === mode) return;
                      recordingControls?.onSettings?.({ mode: m });
                    }}
                  >
                    <span
                      style={{
                        width: 16,
                        flex: 'none',
                        display: 'inline-flex',
                        justifyContent: 'center',
                      }}
                      aria-hidden="true"
                    >
                      {mode === m ? '✓' : ''}
                    </span>
                    <span
                      style={{
                        display: 'flex',
                        flexDirection: 'column',
                        alignItems: 'flex-start',
                        gap: 2,
                      }}
                    >
                      <span>{t(`toolbar.recordingMode.${m}`)}</span>
                      <span style={{ fontSize: 11, opacity: 0.6 }}>
                        {t(m === 'ai_notes' ? 'toolbar.recordingMode.ai_notesLiveHint' : `toolbar.recordingMode.${m}Hint`)}
                      </span>
                    </span>
                  </button>
                ))}
              </div>

              <div
                style={{ height: '1px', background: 'rgba(255,255,255,0.1)', margin: '8px 16px' }}
              />

              <button
                className={styles.actionSheetItem}
                onClick={() => {
                  recordingControls?.onAction?.(paused ? 'resume' : 'pause');
                  setActiveSheet(null);
                }}
              >
                {paused ? (
                  <svg viewBox="0 0 24 24" fill="currentColor" stroke="none">
                    <path d="M8 5v14l11-7z" />
                  </svg>
                ) : (
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <rect x="6" y="4" width="4" height="16" />
                    <rect x="14" y="4" width="4" height="16" />
                  </svg>
                )}
                {notes
                  ? paused ? t('toolbar.resumeNotes') : t('toolbar.pauseNotes')
                  : paused ? t('toolbar.resumeRecording') : t('toolbar.pauseRecording')}
              </button>
              <button
                className={`${styles.actionSheetItem} ${styles.actionSheetItemDanger}`}
                onClick={() => {
                  onStopRecording?.();
                  setActiveSheet(null);
                }}
              >
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <rect x="6" y="6" width="12" height="12" rx="2" />
                </svg>
                {t(notes ? 'toolbar.stopNotes' : 'toolbar.stopRecording')}
              </button>

              <div
                style={{ height: '1px', background: 'rgba(255,255,255,0.1)', margin: '8px 16px' }}
              />

              <button
                className={styles.actionSheetItem}
                onClick={() => {
                  recordingControls?.onOpenLiveTranscript?.();
                }}
              >
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path d="M21 15a2 2 0 01-2 2H7l-4 4V5a2 2 0 012-2h14a2 2 0 012 2v10z" />
                </svg>
                {t('toolbar.liveTranscript')}
              </button>

              <label
                className={styles.actionSheetItem}
                style={{
                  justifyContent: 'space-between',
                  cursor: recordingControls?.canChangePolicy ? 'pointer' : 'default',
                }}
                title={policyTitle}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                  <svg
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    width="16"
                    height="16"
                  >
                    <path d="M14.5 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V7.5L14.5 2z" />
                    <polyline points="14 2 14 8 20 8" />
                  </svg>
                  {t('toolbar.syncTranscript')}
                </div>
                <input
                  type="checkbox"
                  checked={rec?.syncTranscript ?? true}
                  disabled={!recordingControls?.canChangePolicy}
                  onChange={(e) =>
                    recordingControls?.onSettings?.({ syncTranscript: e.target.checked })
                  }
                  style={{ accentColor: '#8B89F2' }}
                />
              </label>

              <div
                style={{
                  padding: '8px 16px',
                  fontSize: '11px',
                  fontWeight: 600,
                  color: '#9ca3af',
                  textTransform: 'uppercase',
                  letterSpacing: '0.05em',
                  marginTop: '4px',
                }}
              >
                {t('toolbar.localPermissions')}
              </div>

              <label
                className={styles.actionSheetItem}
                style={{
                  justifyContent: 'space-between',
                  cursor: recordingControls?.canChangePolicy ? 'pointer' : 'default',
                }}
                title={policyTitle}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                  {t('toolbar.onlyHostRecord')}
                </div>
                <input
                  type="checkbox"
                  checked={rec?.hostOnly ?? true}
                  disabled={!recordingControls?.canChangePolicy}
                  onChange={(e) => recordingControls?.onSettings?.({ hostOnly: e.target.checked })}
                  style={{ accentColor: '#8B89F2' }}
                />
              </label>
            </>
          );
        })()}

      {activeSheet === 'exit' && (
        <>
          <button
            className={styles.actionSheetItem}
            onClick={() => {
              onExit();
              setActiveSheet(null);
            }}
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M17 16l4-4m0 0l-4-4m4 4H7m6 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h4a3 3 0 013 3v1" />
            </svg>
            {t('toolbar.leaveTheMeeting')}
          </button>
          {canEndForAll && (
            <button
              className={`${styles.actionSheetItem} ${styles.actionSheetItemDanger}`}
              onClick={() => {
                if (onEndForAll) onEndForAll();
                else onExit();
                setActiveSheet(null);
              }}
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"
                />
              </svg>
              {t('toolbar.endForEveryone')}
            </button>
          )}
        </>
      )}
    </>
  );
}
