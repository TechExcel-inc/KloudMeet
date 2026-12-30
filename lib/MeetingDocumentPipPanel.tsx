'use client';

import React from 'react';
import { RoomEvent, Track, type Participant, type Room, type TrackPublication } from 'livekit-client';
import { VideoTrack } from '@livekit/components-react';
import { LiveDocFloatingCollapsedAvatar, LiveDocFloatingGridTile } from '@/app/rooms/[roomName]/roomVideoLayouts';
import type { KloudTileMediaRestrictionProps } from '@/app/rooms/[roomName]/roomVideoLayouts';
import { getDesktopMiniWindow } from '@/lib/documentPipSupport';
import { getInitials } from '@/lib/getInitials';
import { shownRemoteParticipants } from '@/lib/participantReady';
import { orderSmartCam } from '@/lib/smartCamOrder';
import styles from '@/styles/MeetingDocumentPip.module.css';

export interface MeetingDocumentPipLabels {
  muteMic: string;
  unmuteMic: string;
  turnOffCam: string;
  turnOnCam: string;
  leave: string;
  endForEveryone: string;
  /** Folded Smart Webcam menu only */
  leaveFolded: string;
  endFolded: string;
  meeting: string;
  you: string;
  minimize: string;
  restore: string;
  /** The pill's expand button while it can't expand (on the meeting, in the webcam view) */
  restoreLocked: string;
  shareBadge: string;
  shareScreen: string;
  stopSharing: string;
  shareConflict: string;
  invite: string;
  inviteCopied: string;
  settings: string;
  backToMain: string;
  /** Desktop app's close button */
  close: string;
  /** Header: "{n} people" / "1 person" */
  people: string;
  person: string;
  recording: string;
  /** Shown under your own tile while nobody else is here */
  aloneTitle: string;
  aloneBody: string;
  copyInvite: string;
}

export interface MeetingDocumentPipPanelProps {
  room: Room;
  pipWindow: Window;
  micEnabled: boolean;
  camEnabled: boolean;
  labels: MeetingDocumentPipLabels;
  localName: string;
  mediaRestrictions: KloudTileMediaRestrictionProps;
  onToggleMic: () => void;
  onToggleCam: () => void;
  onToggleShare: () => void;
  shareActive: boolean;
  hasScreenShare: boolean;
  onLeave: () => void;
  onEndForAll?: () => void;
  initialMinimized?: boolean;
  /** byUser: the person clicked minimize / expand, so it is their choice to keep */
  onMinimizedChange?: (minimized: boolean, byUser: boolean) => void;
  /** On the meeting in the webcam view: the pill stays folded, its expand buttons are off */
  minimizeLocked?: boolean;
  /** Each change folds an expanded panel into the pill (the room switched to the webcam view) */
  collapseSignal?: number;
  /** Desktop app: each change expands the pill again (the person left the meeting's webcam view) */
  expandSignal?: number;
  /** Desktop app only: its frameless window needs its own close button */
  onClose?: () => void;
  /** Header: meeting name (instant meetings have none), start time, recording */
  meetingTitle?: string;
  startedAtMs?: number | null;
  isRecording?: boolean;
}

export const PIP_EXPANDED_W = 240;
export const PIP_EXPANDED_H = 420;
/** Chrome's smallest PiP content height (requests below are raised to 52) */
export const PIP_MINIMIZED_H = 52;
const HERO_ROWS = 2;
const HERO_GAP = 6;
const HERO_MIN = 64;
const TILE_RATIO = 9 / 16;
/** Height the "Only you here" invite card takes under your own tile */
const ALONE_CARD_H = 96;
const PREVIEW_TILE = 108;
const COMPACT_GAP = 6;
const COMPACT_MIN = 48;
const COMPACT_COLS_MIN = 4;
const COMPACT_COLS_MAX = 8;
const COLLAPSED_MAX = 5;
/** Quiet this long before a speaker leaves the spot behind the host. */
const SPEAK_HOLD_MS = 1600;
/** Avatar tones in the pill (.tone0–5), the same calm set as the replay page */
const AVATAR_TONES = 6;
const AVATAR_SIZE = 26;
const AVATAR_STEP = 19;
const PILL_PAD_X = 8;
const PILL_PAD_Y = 6;
const PILL_GAP = 6;
const CHEVRON_SIZE = 24;
const PREVIEW_GAP = 8;
const PREVIEW_PAD = 6;

const pipStroke = {
  fill: 'none' as const,
  stroke: 'currentColor',
  strokeWidth: 2,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
  'aria-hidden': true as const,
};

/** 关闭：保留开启图标，斜线先压一条底色缝，再画红色 */
function PipOffSlash() {
  return (
    <>
      <path className={styles.offSlashGap} d="M4.5 4.5 19.5 19.5" />
      <path className={styles.offSlash} d="M4.5 4.5 19.5 19.5" />
    </>
  );
}

function PipMicIcon({ off, size }: { off: boolean; size: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} {...pipStroke}>
      <rect x="9" y="3" width="6" height="11" rx="3" />
      <path d="M5 11a7 7 0 0 0 14 0" />
      <path d="M12 18v3" />
      {off ? <PipOffSlash /> : null}
    </svg>
  );
}

function PipCamIcon({ off, size }: { off: boolean; size: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} {...pipStroke}>
      <rect x="3" y="6" width="12" height="12" rx="3" />
      <path d="M15 10.2 21 7v10l-6-3.2z" />
      {off ? <PipOffSlash /> : null}
    </svg>
  );
}

type RosterRow = {
  id: string;
  name: string;
  participant: Participant;
};

/** When each PiP window was last sized, so one click doesn't size it twice */
const lastResizeAt = new WeakMap<Window, number>();

function resizePip(win: Window, innerW: number, innerH: number): boolean {
  lastResizeAt.set(win, performance.now());
  // The desktop app sizes its own window (keeping the bottom-right corner in place)
  const desktop = getDesktopMiniWindow();
  if (desktop) {
    desktop.setSize(Math.ceil(innerW), Math.ceil(innerH));
    return true;
  }
  const chromeW = Math.max(0, win.outerWidth - win.innerWidth);
  const chromeH = Math.max(0, win.outerHeight - win.innerHeight);
  try {
    win.resizeTo(Math.ceil(innerW + chromeW), Math.ceil(innerH + chromeH));
    return true;
  } catch {
    return false;
  }
}

function pillInnerSize(count: number): { w: number; h: number } {
  const overflow = Math.max(0, count - COLLAPSED_MAX);
  const visible = Math.min(COLLAPSED_MAX, Math.max(1, count));
  const n = visible + (overflow > 0 ? 1 : 0);
  const stack = AVATAR_SIZE + Math.max(0, n - 1) * AVATAR_STEP;
  return {
    w: PILL_PAD_X * 2 + stack + PILL_GAP + CHEVRON_SIZE,
    h: PILL_PAD_Y * 2 + AVATAR_SIZE,
  };
}

function pillWindowSize(count: number): { w: number; h: number } {
  return { w: PIP_EXPANDED_W, h: pillInnerSize(count).h };
}

function miniWindowSize(count: number): { w: number; h: number } {
  const pill = pillInnerSize(count);
  return {
    w: PIP_EXPANDED_W,
    h: pill.h + PREVIEW_GAP + PREVIEW_TILE + PREVIEW_PAD,
  };
}

export function pipPillWindowSize(count: number): { w: number; h: number } {
  return pillWindowSize(count);
}

export function pipMiniWindowSize(count: number): { w: number; h: number } {
  return miniWindowSize(count);
}

type ShareInfo = {
  participant: Participant;
  publication: TrackPublication;
  rosterId: string;
};

function findShare(room: Room): ShareInfo | null {
  const localPub = room.localParticipant.getTrackPublication(Track.Source.ScreenShare);
  if (localPub?.track && !localPub.isMuted) {
    return {
      participant: room.localParticipant,
      publication: localPub,
      rosterId: 'local',
    };
  }
  for (const p of room.remoteParticipants.values()) {
    const pub = p.getTrackPublication(Track.Source.ScreenShare);
    if (pub?.track && !pub.isMuted) {
      return {
        participant: p,
        publication: pub,
        rosterId: p.identity,
      };
    }
  }
  return null;
}

function focusOpener(win: Window): void {
  const desktop = getDesktopMiniWindow();
  if (desktop) {
    desktop.focusMain();
    return;
  }
  const opener = win.opener;
  if (!opener || opener.closed) return;
  try {
    opener.focus();
  } catch {
    // 部分环境不允许跨窗 focus
  }
}

function copyMeetingLink(pipWindow: Window): Promise<boolean> {
  let href = '';
  try {
    const opener = pipWindow.opener;
    href = opener && !opener.closed ? opener.location.href : window.location.href;
  } catch {
    href = window.location.href;
  }
  if (!href) return Promise.resolve(false);
  const clip = pipWindow.navigator.clipboard;
  if (clip) {
    return clip.writeText(href).then(
      () => true,
      () => copyWithExec(pipWindow.document, href),
    );
  }
  return Promise.resolve(copyWithExec(pipWindow.document, href));
}

function copyWithExec(doc: Document, text: string): boolean {
  const el = doc.createElement('textarea');
  el.value = text;
  el.setAttribute('readonly', '');
  el.style.position = 'fixed';
  el.style.left = '-9999px';
  doc.body.appendChild(el);
  el.select();
  const ok = doc.execCommand('copy');
  el.remove();
  return ok;
}

function ShareGlyph() {
  return (
    <svg viewBox="0 0 24 24" width="12" height="12" fill="currentColor" aria-hidden="true">
      <path d="M20 18v-1c0-1.1-.9-2-2-2H6c-1.1 0-2 .9-2 2v1H2v1c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2v-1h-2zM6 5h12v8H6V5z" />
    </svg>
  );
}

function fitCols(width: number, gap: number, min: number, max?: number): number {
  const inner = Math.max(0, width);
  const byMin = Math.floor((inner + gap) / (min + gap));
  const cols = Math.max(1, byMin);
  if (max === undefined) return cols;
  return Math.min(max, cols);
}

/**
 * Fewest columns (so the biggest 16:9 tiles) that still fit every person in the stage height.
 * null when even the narrowest allowed tiles don't fit; then the top rows stay big and the rest
 * go to the small grid below.
 */
function galleryCols(
  count: number,
  width: number,
  height: number,
  gap: number,
  maxCols: number,
): number | null {
  if (count <= 0) return 1;
  for (let cols = 1; cols <= maxCols; cols++) {
    const tileH = ((width - gap * (cols - 1)) / cols) * TILE_RATIO;
    const rows = Math.ceil(count / cols);
    if (rows * tileH + gap * (rows - 1) <= height + 0.5) return cols;
  }
  return null;
}

function pillEntries(
  entries: { id: string; name: string }[],
  shareId: string | null,
  max: number,
): { id: string; name: string }[] {
  const shown = entries.slice(0, max);
  if (!shareId || shown.some((e) => e.id === shareId)) return shown;
  const sharer = entries.find((e) => e.id === shareId);
  if (!sharer) return shown;
  if (shown.length < max) return [...shown, sharer];
  return [...shown.slice(0, max - 1), sharer];
}

/** Keeps the roster order: the first rows stay large, the rest go to the small grid. */
function splitRoster(
  room: Room,
  entries: { id: string; name: string }[],
  heroCap: number,
): { heroes: RosterRow[]; rest: RosterRow[] } {
  const resolve = (id: string): Participant | undefined =>
    id === 'local' ? room.localParticipant : room.remoteParticipants.get(id);

  const rows = entries
    .map((e) => {
      const participant = resolve(e.id);
      if (!participant) return null;
      return { id: e.id, name: e.name, participant };
    })
    .filter((r): r is RosterRow => r !== null);

  const hero = rows.slice(0, Math.max(1, heroCap));
  return { heroes: hero, rest: rows.slice(hero.length) };
}

export function MeetingDocumentPipPanel({
  room,
  pipWindow,
  micEnabled,
  camEnabled,
  labels,
  localName,
  mediaRestrictions,
  onToggleMic,
  onToggleCam,
  onToggleShare,
  shareActive,
  hasScreenShare,
  onLeave,
  onEndForAll,
  onClose,
  initialMinimized = false,
  onMinimizedChange,
  minimizeLocked = false,
  collapseSignal = 0,
  expandSignal = 0,
  meetingTitle,
  startedAtMs = null,
  isRecording = false,
}: MeetingDocumentPipPanelProps) {
  const [minimized, setMinimized] = React.useState(initialMinimized);
  // Header clock: time since the meeting started
  const [now, setNow] = React.useState(() => Date.now());
  React.useEffect(() => {
    if (minimized || !startedAtMs) return;
    const id = pipWindow.setInterval(() => setNow(Date.now()), 1000);
    return () => pipWindow.clearInterval(id);
  }, [minimized, startedAtMs, pipWindow]);
  const [exitMenuOpen, setExitMenuOpen] = React.useState(false);
  const [miniControls, setMiniControls] = React.useState(false);
  // On the meeting in the webcam view the room already shows everyone, so the pill keeps its
  // controls out instead of the faces; away from it, or in another view, the faces come back
  const showMiniControls = miniControls || minimizeLocked;
  const [copied, setCopied] = React.useState(false);
  const copiedTimerRef = React.useRef<number | null>(null);
  const leaveWrapRef = React.useRef<HTMLDivElement>(null);
  const leaveMenuInlineRef = React.useRef<HTMLDivElement>(null);
  const shareWrapRef = React.useRef<HTMLDivElement>(null);
  const [previewId, setPreviewId] = React.useState<string | null>(null);
  const [rosterTick, setRosterTick] = React.useState(0);
  const stageRef = React.useRef<HTMLDivElement>(null);
  const [stageW, setStageW] = React.useState(() => Math.max(160, pipWindow.innerWidth - 16));
  const [stageH, setStageH] = React.useState(() => Math.max(120, pipWindow.innerHeight - 110));

  React.useEffect(() => {
    const bump = () => setRosterTick((n) => n + 1);
    const evs = [
      RoomEvent.ParticipantConnected,
      RoomEvent.ParticipantActive,
      RoomEvent.ParticipantDisconnected,
      RoomEvent.ParticipantNameChanged,
      RoomEvent.TrackMuted,
      RoomEvent.TrackUnmuted,
      RoomEvent.TrackPublished,
      RoomEvent.TrackUnpublished,
      RoomEvent.TrackSubscribed,
      RoomEvent.TrackUnsubscribed,
      RoomEvent.LocalTrackPublished,
      RoomEvent.LocalTrackUnpublished,
    ] as const;
    for (const e of evs) {
      room.on(e, bump);
    }
    return () => {
      for (const e of evs) {
        room.off(e, bump);
      }
    };
  }, [room]);

  // Move up the moment someone speaks. LiveKit's speaking flag flickers, so they stay behind
  // the host until 1.6 seconds of silence, then go back.
  const [forwardIds, setForwardIds] = React.useState<ReadonlySet<string>>(() => new Set());
  const forwardRef = React.useRef(forwardIds);
  forwardRef.current = forwardIds;
  const quietTimers = React.useRef<Map<string, number>>(new Map());

  React.useEffect(() => {
    const liveIds = () => {
      const ids = new Set<string>();
      if (room.localParticipant.isSpeaking) ids.add('local');
      for (const p of shownRemoteParticipants(room.remoteParticipants.values())) {
        if (p.isSpeaking) ids.add(p.identity);
      }
      return ids;
    };
    const stillSpeaking = (id: string) =>
      id === 'local' ? room.localParticipant.isSpeaking : room.remoteParticipants.get(id)?.isSpeaking === true;
    const release = (id: string) => {
      quietTimers.current.delete(id);
      if (stillSpeaking(id)) return;
      const cur = forwardRef.current;
      if (!cur.has(id)) return;
      const copy = new Set(cur);
      copy.delete(id);
      forwardRef.current = copy;
      setForwardIds(copy);
    };
    const sync = () => {
      const live = liveIds();
      const timers = quietTimers.current;
      const prev = forwardRef.current;
      const next = new Set(prev);
      for (const id of live) {
        const timer = timers.get(id);
        if (timer !== undefined) {
          pipWindow.clearTimeout(timer);
          timers.delete(id);
        }
        next.add(id);
      }
      const changed = next.size !== prev.size || [...next].some((id) => !prev.has(id));
      if (changed) {
        forwardRef.current = next;
        setForwardIds(next);
      }
      for (const id of next) {
        if (live.has(id) || timers.has(id)) continue;
        timers.set(id, pipWindow.setTimeout(() => release(id), SPEAK_HOLD_MS));
      }
    };
    sync();
    room.on(RoomEvent.ActiveSpeakersChanged, sync);
    return () => {
      room.off(RoomEvent.ActiveSpeakersChanged, sync);
      for (const timer of quietTimers.current.values()) pipWindow.clearTimeout(timer);
      quietTimers.current.clear();
    };
  }, [room, pipWindow]);

  React.useEffect(() => {
    if (minimized) return;
    const el = stageRef.current;
    if (!el) return;
    const sync = () => {
      const cs = pipWindow.getComputedStyle(el);
      const pad = Number.parseFloat(cs.paddingLeft) + Number.parseFloat(cs.paddingRight);
      const padV = Number.parseFloat(cs.paddingTop) + Number.parseFloat(cs.paddingBottom);
      setStageW(Math.max(1, el.clientWidth - pad));
      setStageH(Math.max(1, el.clientHeight - padV));
    };
    sync();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(sync) : null;
    ro?.observe(el);
    pipWindow.addEventListener('resize', sync);
    return () => {
      ro?.disconnect();
      pipWindow.removeEventListener('resize', sync);
    };
  }, [pipWindow, minimized]);

  React.useEffect(() => {
    return () => {
      if (copiedTimerRef.current !== null) pipWindow.clearTimeout(copiedTimerRef.current);
    };
  }, [pipWindow]);

  const canEndForAll = Boolean(
    onEndForAll && (mediaRestrictions.isHost || mediaRestrictions.isCohost),
  );

  React.useEffect(() => {
    if (minimized) {
      setExitMenuOpen(false);
    } else {
      setMiniControls(false);
    }
  }, [minimized]);

  React.useEffect(() => {
    if (!minimized) return;
    const root = pipWindow.document.documentElement;
    const hide = () => {
      setExitMenuOpen(false);
      setMiniControls(false);
    };
    root.addEventListener('mouseleave', hide);
    return () => {
      root.removeEventListener('mouseleave', hide);
    };
  }, [minimized, pipWindow]);

  React.useEffect(() => {
    if (!exitMenuOpen) return;
    const onPointer = (e: Event) => {
      const target = e.target as Node | null;
      if (leaveWrapRef.current?.contains(target)) return;
      if (leaveMenuInlineRef.current?.contains(target)) return;
      if (shareWrapRef.current?.contains(target)) return;
      // 最小化退出菜单只在鼠标移出 PiP 窗口时关闭，窗口内点击不收起
      if (!minimized) {
        setExitMenuOpen(false);
      }
    };
    pipWindow.document.addEventListener('pointerdown', onPointer, true);
    return () => pipWindow.document.removeEventListener('pointerdown', onPointer, true);
  }, [exitMenuOpen, minimized, pipWindow]);

  React.useEffect(() => {
    const hideMenus = () => {
      setExitMenuOpen(false);
    };
    pipWindow.addEventListener('blur', hideMenus);
    const opener = pipWindow.opener;
    if (opener && !opener.closed) {
      opener.addEventListener('pointerdown', hideMenus, true);
    }
    return () => {
      pipWindow.removeEventListener('blur', hideMenus);
      if (opener && !opener.closed) {
        opener.removeEventListener('pointerdown', hideMenus, true);
      }
    };
  }, [pipWindow]);

  const handleLeaveClick = () => {
    if (canEndForAll) {
      setExitMenuOpen((open) => !open);
      return;
    }
    onLeave();
  };

  // One click starts or stops your share, like the toolbar's Screen share button. The one-item
  // "Stop sharing" menu it used to open looked like a tooltip, and stopping from it didn't work.
  const handleShareClick = () => {
    setExitMenuOpen(false);
    onToggleShare();
  };

  const sortedEntries = React.useMemo(() => {
    const local = room.localParticipant;
    const seats = [
      {
        id: 'local',
        name: local.name || localName || labels.you,
        identity: local.identity,
        joinedAt: local.joinedAt?.getTime() ?? 0,
        speaking: forwardIds.has('local'),
      },
      ...shownRemoteParticipants(room.remoteParticipants.values()).map((p) => ({
        id: p.identity,
        name: p.name || p.identity || labels.you,
        identity: p.identity,
        joinedAt: p.joinedAt?.getTime() ?? 0,
        speaking: forwardIds.has(p.identity),
      })),
    ];
    return orderSmartCam(seats, mediaRestrictions.hostIdentity, mediaRestrictions.cohostIdentities).map(
      ({ id, name }) => ({ id, name }),
    );
  }, [
    room,
    localName,
    labels.you,
    rosterTick,
    forwardIds,
    mediaRestrictions.hostIdentity,
    mediaRestrictions.cohostIdentities,
  ]);

  const share = React.useMemo(() => findShare(room), [room, rosterTick]);
  const alone = sortedEntries.length === 1 && !share;

  const elapsedText = (() => {
    if (!startedAtMs) return '';
    const total = Math.max(0, Math.floor((now - startedAtMs) / 1000));
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const sec = total % 60;
    const pad = (n: number) => String(n).padStart(2, '0');
    return h > 0 ? `${h}:${pad(m)}:${pad(sec)}` : `${pad(m)}:${pad(sec)}`;
  })();
  const peopleText =
    sortedEntries.length === 1 ? labels.person : labels.people.replace('{n}', String(sortedEntries.length));
  const headerTitle = meetingTitle?.trim() || labels.meeting;

  // The share is one more tile after the last person, the same size, so it counts in the fit
  const galleryCount = sortedEntries.length + (share ? 1 : 0);
  const aloneCardH = alone ? ALONE_CARD_H + HERO_GAP : 0;
  const maxHeroCols = fitCols(stageW, HERO_GAP, HERO_MIN);
  const fitAll = galleryCols(
    galleryCount,
    stageW,
    stageH - aloneCardH,
    HERO_GAP,
    maxHeroCols,
  );
  const heroCols = fitAll ?? maxHeroCols;
  const compactCols = Math.max(
    COMPACT_COLS_MIN,
    fitCols(stageW, COMPACT_GAP, COMPACT_MIN, COMPACT_COLS_MAX),
  );
  const heroCap = fitAll ? sortedEntries.length : heroCols * HERO_ROWS;
  const heroW = Math.max(1, (stageW - HERO_GAP * Math.max(0, heroCols - 1)) / heroCols);

  const { heroes, rest } = React.useMemo(
    () =>
      splitRoster(room, sortedEntries, heroCap),
    [room, sortedEntries, heroCap],
  );

  const handleMinimize = () => {
    if (minimized && minimizeLocked) return;
    setPreviewId(null);
    if (minimized) {
      resizePip(pipWindow, PIP_EXPANDED_W, PIP_EXPANDED_H);
      setMinimized(false);
      onMinimizedChange?.(false, true);
      return;
    }
    resizePip(pipWindow, PIP_EXPANDED_W, PIP_MINIMIZED_H);
    setMinimized(true);
    onMinimizedChange?.(true, true);
  };

  const lastCollapseSignalRef = React.useRef(collapseSignal);
  React.useEffect(() => {
    if (collapseSignal === lastCollapseSignalRef.current) return;
    lastCollapseSignalRef.current = collapseSignal;
    if (minimized) return;
    setPreviewId(null);
    resizePip(pipWindow, PIP_EXPANDED_W, PIP_MINIMIZED_H);
    setMinimized(true);
    onMinimizedChange?.(true, false);
  }, [collapseSignal, minimized, pipWindow, onMinimizedChange]);

  const lastExpandSignalRef = React.useRef(expandSignal);
  React.useEffect(() => {
    if (expandSignal === lastExpandSignalRef.current) return;
    lastExpandSignalRef.current = expandSignal;
    if (!minimized) return;
    setPreviewId(null);
    resizePip(pipWindow, PIP_EXPANDED_W, PIP_EXPANDED_H);
    setMinimized(false);
    onMinimizedChange?.(false, false);
  }, [expandSignal, minimized, pipWindow, onMinimizedChange]);

  // Folded without a click to resize on (e.g. the share stopped from Chrome's own bar): the
  // window is still tall, so the next click in it brings it down to the pill. It runs after the
  // click's own handlers: Chrome allows one resize per click, and expanding or opening a face's
  // preview sizes the window itself, so those clicks are left alone.
  React.useEffect(() => {
    if (!minimized || previewId || getDesktopMiniWindow()) return;
    const onClick = () => {
      if (performance.now() - (lastResizeAt.get(pipWindow) ?? -Infinity) < 500) return;
      if (pipWindow.innerHeight > PIP_MINIMIZED_H + 8) {
        resizePip(pipWindow, PIP_EXPANDED_W, PIP_MINIMIZED_H);
      }
    };
    pipWindow.document.addEventListener('click', onClick);
    return () => pipWindow.document.removeEventListener('click', onClick);
  }, [minimized, previewId, pipWindow]);

  const hidePreview = () => {
    if (!previewId) return;
    resizePip(pipWindow, PIP_EXPANDED_W, PIP_MINIMIZED_H);
    setPreviewId(null);
  };

  const togglePreview = (id: string) => {
    if (previewId === id) {
      hidePreview();
      return;
    }
    const mini = miniWindowSize(sortedEntries.length);
    resizePip(pipWindow, mini.w, mini.h);
    setPreviewId(id);
  };

  const previewRow = previewId ? sortedEntries.find((e) => e.id === previewId) : undefined;
  const previewParticipant = previewRow
    ? previewRow.id === 'local'
      ? room.localParticipant
      : room.remoteParticipants.get(previewRow.id)
    : undefined;
  const previewOpen = Boolean(previewRow && previewParticipant);
  const isSharer = (id: string) => Boolean(share && share.rosterId === id);
  const collapsed = pillEntries(sortedEntries, share ? share.rosterId : null, COLLAPSED_MAX);
  // A tone per person in join order, so a speaker moving up does not recolor anyone
  const avatarToneById = React.useMemo(() => {
    const byJoin = sortedEntries
      .map((e) => {
        const p = e.id === 'local' ? room.localParticipant : room.remoteParticipants.get(e.id);
        return { id: e.id, joinedAt: p?.joinedAt?.getTime() ?? 0 };
      })
      .sort((a, b) => a.joinedAt - b.joinedAt);
    return new Map(byJoin.map((e, i) => [e.id, i % AVATAR_TONES]));
  }, [room, sortedEntries]);
  const backToTab = (e?: React.SyntheticEvent) => {
    e?.stopPropagation();
    focusOpener(pipWindow);
  };

  const personBadge = (id: string) =>
    isSharer(id) ? (
      <span className={styles.shareBadge} title={labels.shareBadge} aria-label={labels.shareBadge} role="img">
        <ShareGlyph />
      </span>
    ) : null;

  // Host and everyone else see the same screen picture, as the last face
  const shareVideo = share ? (
    <VideoTrack
      trackRef={{
        participant: share.participant,
        source: Track.Source.ScreenShare,
        publication: share.publication,
      }}
    />
  ) : null;

  const openShare = (e: React.KeyboardEvent) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    e.preventDefault();
    backToTab(e);
  };

  const flashCopied = () => {
    void copyMeetingLink(pipWindow).then((ok) => {
      if (!ok) return;
      setCopied(true);
      if (copiedTimerRef.current !== null) pipWindow.clearTimeout(copiedTimerRef.current);
      copiedTimerRef.current = pipWindow.setTimeout(() => {
        copiedTimerRef.current = null;
        setCopied(false);
      }, 1800);
    });
  };

  const renderControls = (compact: boolean) => {
    const icon = compact ? 13 : 15;
    const shareConflict = hasScreenShare && !shareActive;
    const shareLabel = shareConflict
      ? labels.shareConflict
      : shareActive
        ? labels.stopSharing
        : labels.shareScreen;

    const row = (
      <>
        <button
          type="button"
          className={styles.controlBtn}
          onClick={onToggleMic}
          aria-label={micEnabled ? labels.muteMic : labels.unmuteMic}
          title={micEnabled ? labels.muteMic : labels.unmuteMic}
        >
          <PipMicIcon off={!micEnabled} size={icon} />
        </button>
        <button
          type="button"
          className={styles.controlBtn}
          onClick={onToggleCam}
          aria-label={camEnabled ? labels.turnOffCam : labels.turnOnCam}
          title={camEnabled ? labels.turnOffCam : labels.turnOnCam}
        >
          <PipCamIcon off={!camEnabled} size={icon} />
        </button>
        <button
          type="button"
          className={`${styles.controlBtn} ${styles.inviteBtn}`}
          aria-label={labels.invite}
          title={labels.invite}
          onClick={flashCopied}
        >
          <svg viewBox="0 0 24 24" width={icon} height={icon} fill="none" stroke="currentColor" strokeWidth="1.5">
            <path d="M13.19 8.688a4.5 4.5 0 011.242 7.244l-4.5 4.5a4.5 4.5 0 01-6.364-6.364l1.757-1.757m13.35-.622l1.757-1.757a4.5 4.5 0 00-6.364-6.364l-4.5 4.5a4.5 4.5 0 001.242 7.244" />
          </svg>
        </button>
        <div ref={shareWrapRef} className={styles.shareWrap}>
          <button
            type="button"
            className={`${styles.controlBtn}${
              shareActive ? ` ${styles.shareBtnOn}` : shareConflict ? ` ${styles.shareBtnConflict}` : ''
            }`}
            onClick={handleShareClick}
            aria-label={shareLabel}
            title={shareLabel}
          >
            {shareConflict ? <span className={styles.shareConflictDot} /> : null}
            <svg viewBox="0 0 24 24" width={icon} height={icon} fill="none" stroke="currentColor" strokeWidth="1.5">
              <path d="M9.75 17L9 20l-1 1h8l-1-1-.75-3M3 13h18M5 17h14a2 2 0 002-2V5a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" />
            </svg>
          </button>
        </div>
        <button
          type="button"
          className={styles.controlBtn}
          onClick={backToTab}
          aria-label={labels.backToMain}
          title={labels.backToMain}
        >
          <svg viewBox="0 0 16 16" width={icon} height={icon} fill="currentColor" aria-hidden="true">
            <path d="M2.85 5.43v1.87a0.68 0.68 0 0 1-0.2 0.49 0.67 0.67 0 0 1-0.49 0.2 0.67 0.67 0 0 1-0.49-0.2 0.66 0.66 0 0 1-0.2-0.49V3.76c0-0.2 0.07-0.36 0.2-0.49a0.67 0.67 0 0 1 0.49-0.2h3.54c0.2 0 0.36 0.07 0.49 0.2a0.66 0.66 0 0 1 0.2 0.49 0.68 0.68 0 0 1-0.2 0.49 0.67 0.67 0 0 1-0.49 0.2H3.83l2.61 2.62a0.66 0.66 0 0 1 0 0.96 0.68 0.68 0 0 1-0.48 0.21c-0.18 0-0.34-0.07-0.48-0.21zm0 7.51c-0.38 0-0.71-0.13-0.98-0.4a1.34 1.34 0 0 1-0.4-0.98V9.88a0.68 0.68 0 0 1 0.69-0.69c0.19 0 0.36 0.07 0.49 0.2a0.67 0.67 0 0 1 0.2 0.49v1.68h4.98c0.2 0 0.36 0.07 0.49 0.2c0.13 0.13 0.2 0.3 0.2 0.49a0.68 0.68 0 0 1-0.69 0.69zm10.51-4.58a0.66 0.66 0 0 1-0.2-0.49V4.45H8.28a0.67 0.67 0 0 1-0.49-0.2 0.67 0.67 0 0 1-0.2-0.49 0.68 0.68 0 0 1 0.69-0.69h4.88c0.38 0 0.71 0.13 0.98 0.4 0.27 0.27 0.4 0.6 0.4 0.98v3.41c0 0.2-0.07 0.36-0.2 0.49a0.67 0.67 0 0 1-0.49 0.2 0.68 0.68 0 0 1-0.49-0.2zm-2.93 4.59a0.69 0.69 0 0 1-0.5-0.2 0.67 0.67 0 0 1-0.2-0.49v-1.8c0-0.19 0.07-0.35 0.2-0.49a0.66 0.66 0 0 1 0.49-0.2h3.43c0.19 0 0.36 0.07 0.49 0.2a0.66 0.66 0 0 1 0.2 0.49v1.81c0 0.2-0.07 0.36-0.2 0.49a0.67 0.67 0 0 1-0.49 0.2z" />
          </svg>
        </button>
        <div ref={leaveWrapRef} className={styles.leaveWrap}>
          {!compact && exitMenuOpen && canEndForAll ? (
            <div className={`${styles.shareMenuAbove} ${styles.leaveMenu}`} role="menu">
              <button type="button" className={styles.exitMenuItem} role="menuitem" onClick={onLeave}>
                {labels.leave}
              </button>
              <button
                type="button"
                className={`${styles.exitMenuItem} ${styles.exitMenuItemDanger}`}
                role="menuitem"
                onClick={() => onEndForAll?.()}
              >
                {labels.endForEveryone}
              </button>
            </div>
          ) : null}
          <button
            type="button"
            className={`${styles.controlBtn} ${styles.leaveBtn}`}
            onClick={canEndForAll ? handleLeaveClick : onLeave}
            aria-label={labels.leave}
            title={labels.leave}
            aria-haspopup={canEndForAll ? 'menu' : undefined}
            aria-expanded={canEndForAll ? exitMenuOpen : undefined}
          >
            <svg viewBox="0 0 24 24" width={icon} height={icon} fill="currentColor">
              <path d="M12 9c-1.6 0-3.15.25-4.6.72v3.1c0 .39-.23.74-.56.9-.98.49-1.87 1.12-2.66 1.85-.18.18-.43.28-.7.28-.28 0-.53-.11-.71-.29L.29 13.08a.996.996 0 010-1.41C3.34 8.69 7.46 7 12 7s8.66 1.69 11.71 4.67c.39.39.39 1.02 0 1.41l-2.48 2.48c-.18.18-.43.29-.71.29-.27 0-.52-.11-.7-.28-.79-.73-1.68-1.36-2.66-1.85-.33-.16-.56-.5-.56-.9v-3.1C15.15 9.25 13.6 9 12 9z" />
            </svg>
          </button>
        </div>
      </>
    );

    if (compact) {
      return <div className={styles.miniControls}>{row}</div>;
    }
    return <div className={styles.controls}>{row}</div>;
  };

  return (
    <div className={`${styles.root}${minimized ? ` ${styles.rootMinimized}` : ''}`}>
      {copied ? (
        <div className={styles.copyToast} role="status">
          {labels.inviteCopied}
        </div>
      ) : null}
      {minimized ? (
        <div
          className={`${styles.mini}${previewOpen ? ` ${styles.miniOpen}` : ''}`}
          onMouseLeave={() => {
            // 退出菜单保留到鼠标移出整个 PiP 窗口（documentElement mouseleave）
            if (!exitMenuOpen) setMiniControls(false);
          }}
        >
          {exitMenuOpen && canEndForAll ? (
            <div ref={leaveMenuInlineRef} className={styles.leaveMenuInline} role="menu">
              <button type="button" className={styles.exitMenuItem} role="menuitem" onClick={onLeave}>
                {labels.leaveFolded}
              </button>
              <button
                type="button"
                className={`${styles.exitMenuItem} ${styles.exitMenuItemDanger}`}
                role="menuitem"
                onClick={() => onEndForAll?.()}
              >
                {labels.endFolded}
              </button>
            </div>
          ) : null}
          {/* In the browser's mini window the window is the frame; only the desktop app's see-through window needs the pill's own. */}
          <div className={`${styles.pill}${getDesktopMiniWindow() ? '' : ` ${styles.pillFlush}`}`}>
            {showMiniControls ? (
              renderControls(true)
            ) : (
              <div className={styles.stack}>
                {collapsed.map((e, i) => {
                  const participant =
                    e.id === 'local' ? room.localParticipant : room.remoteParticipants.get(e.id);
                  const z = { zIndex: COLLAPSED_MAX - i + 1 };
                  const personClass = `${styles.pillPerson} ${styles[`tone${avatarToneById.get(e.id) ?? 0}`]}`;
                  // The share thumbnail already says who is sharing; the avatar badge only shows without it.
                  const mark = isSharer(e.id) && !shareVideo;
                  if (!participant) {
                    return (
                      <div key={e.id} className={personClass} style={z}>
                        <div
                          className={`${styles.avatar}${previewId === e.id ? ` ${styles.avatarSelected}` : ''}`}
                          title={e.name}
                          onClick={() => togglePreview(e.id)}
                        >
                          {getInitials(e.name || e.id || '?')}
                        </div>
                        {mark ? (
                          <span className={styles.pillShareMark} aria-hidden>
                            <ShareGlyph />
                          </span>
                        ) : null}
                      </div>
                    );
                  }
                  return (
                    <div key={e.id} className={personClass} style={z}>
                      <LiveDocFloatingCollapsedAvatar
                        participant={participant}
                        name={e.name}
                        style={{ zIndex: 1 }}
                        selected={previewId === e.id}
                        onClick={() => togglePreview(e.id)}
                      />
                      {mark ? (
                        <span className={styles.pillShareMark} aria-hidden>
                          <ShareGlyph />
                        </span>
                      ) : null}
                    </div>
                  );
                })}
                {sortedEntries.length > COLLAPSED_MAX && (
                  <button
                    type="button"
                    className={`${styles.avatar} ${styles.overflow}`}
                    onClick={handleMinimize}
                    disabled={minimizeLocked}
                    aria-label={minimizeLocked ? labels.restoreLocked : labels.restore}
                    title={minimizeLocked ? labels.restoreLocked : labels.restore}
                  >
                    +{sortedEntries.length - COLLAPSED_MAX}
                  </button>
                )}
                {shareVideo ? (
                  <div className={`${styles.pillPerson} ${styles.pillSharePerson}`}>
                    <div
                      className={styles.pillShareFace}
                      role="button"
                      tabIndex={0}
                      title={labels.shareBadge}
                      aria-label={labels.shareBadge}
                      onClick={backToTab}
                      onKeyDown={openShare}
                    >
                      {shareVideo}
                    </div>
                  </div>
                ) : null}
              </div>
            )}
            {previewOpen && !showMiniControls ? (
              <button
                type="button"
                className={styles.pillDismiss}
                onClick={hidePreview}
                aria-label={labels.minimize}
              />
            ) : null}
            <div className={styles.hoverCluster}>
              {showMiniControls ? null : (
                <button
                  type="button"
                  className={styles.pillMic}
                  onMouseEnter={() => {
                    if (!minimizeLocked) setMiniControls(true);
                  }}
                  onClick={onToggleMic}
                  aria-label={micEnabled ? labels.muteMic : labels.unmuteMic}
                  title={micEnabled ? labels.muteMic : labels.unmuteMic}
                >
                  <PipMicIcon off={!micEnabled} size={14} />
                </button>
              )}
              <button
                type="button"
                className={styles.chevron}
                onMouseEnter={() => {
                  if (!minimizeLocked) setMiniControls(true);
                }}
                onClick={handleMinimize}
                disabled={minimizeLocked}
                aria-label={minimizeLocked ? labels.restoreLocked : labels.restore}
                title={minimizeLocked ? labels.restoreLocked : undefined}
              >
                <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.5">
                  <polyline points="6 9 12 15 18 9" />
                </svg>
              </button>
            </div>
          </div>
          {previewOpen && previewParticipant && previewRow ? (
            <div
              className={styles.previewWrap}
              style={{ ['--pip-preview-tile' as string]: `${PREVIEW_TILE}px` } as React.CSSProperties}
            >
              <LiveDocFloatingGridTile
                participant={previewParticipant}
                name={previewRow.name}
                size="hero"
                mediaRestrictions={mediaRestrictions}
              />
            </div>
          ) : null}
        </div>
      ) : (
        <>
          <header className={styles.header}>
            <div className={styles.headText}>
              <span className={styles.title} title={headerTitle}>
                {headerTitle}
              </span>
              <span className={styles.headMeta}>
                {elapsedText ? <span>{elapsedText}</span> : null}
                <span>{peopleText}</span>
                {isRecording ? (
                  <span className={styles.rec}>
                    <i className={styles.recDot} aria-hidden="true" />
                    {labels.recording}
                  </span>
                ) : null}
              </span>
            </div>
            <div className={styles.headerActions}>
              <button
                type="button"
                className={styles.iconBtn}
                onClick={handleMinimize}
                aria-label={labels.minimize}
                title={labels.minimize}
              >
                <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2.5">
                  <polyline points="6 15 12 9 18 15" />
                </svg>
              </button>
              {onClose ? (
                <button
                  type="button"
                  className={styles.iconBtn}
                  onClick={onClose}
                  aria-label={labels.close}
                  title={labels.close}
                >
                  <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round">
                    <path d="M6 6l12 12M18 6L6 18" />
                  </svg>
                </button>
              ) : null}
            </div>
          </header>
          <div
            ref={stageRef}
            className={`${styles.stage}${fitAll ? ` ${styles.stageFit}` : ''} lk-room-container`}
            style={
              {
                ['--pip-hero-cols' as string]: String(heroCols),
                ['--pip-compact-cols' as string]: String(compactCols),
                ['--pip-hero-gap' as string]: `${HERO_GAP}px`,
                ['--pip-compact-gap' as string]: `${COMPACT_GAP}px`,
                ['--pip-hero-tile' as string]: `${heroW}px`,
              } as React.CSSProperties
            }
          >
            <div className={styles.heroGrid}>
              {heroes.map((e) => (
                <div key={e.id} className={styles.heroCell}>
                  <LiveDocFloatingGridTile
                    participant={e.participant}
                    name={e.name}
                    size="hero"
                    mediaRestrictions={mediaRestrictions}
                  />
                  {personBadge(e.id)}
                </div>
              ))}
              {shareVideo && rest.length === 0 ? (
                <div className={styles.heroCell}>
                  <div
                    className={styles.shareTile}
                    role="button"
                    tabIndex={0}
                    title={labels.shareBadge}
                    aria-label={labels.shareBadge}
                    onClick={backToTab}
                    onKeyDown={openShare}
                  >
                    {shareVideo}
                  </div>
                </div>
              ) : null}
            </div>

            {alone ? (
              <div className={styles.aloneCard}>
                <b>{labels.aloneTitle}</b>
                <span>{labels.aloneBody}</span>
                <button type="button" className={styles.aloneCta} onClick={flashCopied}>
                  <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                    <path d="M13.19 8.688a4.5 4.5 0 011.242 7.244l-4.5 4.5a4.5 4.5 0 01-6.364-6.364l1.757-1.757m13.35-.622l1.757-1.757a4.5 4.5 0 00-6.364-6.364l-4.5 4.5a4.5 4.5 0 001.242 7.244" />
                  </svg>
                  {labels.copyInvite}
                </button>
              </div>
            ) : null}

            {rest.length > 0 && (
              <div className={styles.compactGrid}>
                {rest.map((e, i) => (
                  <div
                    key={e.id}
                    className={`${styles.compactCell}${(i + 1) % compactCols === 0 ? ` ${styles.compactCellRowEnd}` : ''}`}
                  >
                    <LiveDocFloatingGridTile
                      participant={e.participant}
                      name={e.name}
                      size="compact"
                      mediaRestrictions={mediaRestrictions}
                    />
                    {personBadge(e.id)}
                  </div>
                ))}
                {shareVideo ? (
                  <div
                    className={`${styles.compactCell}${(rest.length + 1) % compactCols === 0 ? ` ${styles.compactCellRowEnd}` : ''}`}
                  >
                    <div
                      className={styles.shareTile}
                      role="button"
                      tabIndex={0}
                      title={labels.shareBadge}
                      aria-label={labels.shareBadge}
                      onClick={backToTab}
                      onKeyDown={openShare}
                    >
                      {shareVideo}
                    </div>
                  </div>
                ) : null}
              </div>
            )}
          </div>

          {renderControls(false)}
        </>
      )}
    </div>
  );
}
