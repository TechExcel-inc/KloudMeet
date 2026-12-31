'use client';

import React from 'react';
import { createPortal } from 'react-dom';
import { ReplayPagePreview } from './livedoc/ReplayPagePreview';
import { SpeakerCamera, type CameraClock } from './livedoc/SpeakerCamera';
import { cameraAt, type SpeakerCameraClip } from './livedoc/cameraClips';
import { ReplayBrief } from './ReplayBrief';
import type { ReplayViewport } from './replayAnnotations';
import { nextPageState, replayPageMessage, type PageState } from './livedoc/replayPage';
import { authHeaders } from './kloudSession';
import { useI18n } from './i18n';
import {
  buildLiveDocIframeSrc,
  createOrUpdateInstantAccount,
  syncLivedocLessonMember,
  type LiveDocRuntimeSettings,
} from './livedoc/client';
import { shotAt, upcomingShots, type ShareShot } from './shareShot';
import { useShotCache } from './useShotCache';
import { inspectReplayFrame } from './replayFrame';

/** What the replay API returns for a LiveDoc Full recording. */
export interface LiveDocReplayInfo {
  /** Kloud recording id (its saved actions) */
  recordingId: number;
  /** The meeting's LiveDoc (Kloud meeting / lesson) id */
  kloudMeetingId: number;
  /** Kloud time (ms) = media time (ms) + offsetMs */
  offsetMs: number;
  /** Independently recorded, silent speaker clips on the same document clock. */
  cameras?: SpeakerCameraClip[];
  /** Screen shares on Kloud's timeline */
  screens: Array<{ url: string; startMs: number; endMs: number | null }>;
}

export interface LiveDocReplayClock {
  seconds: number;
  playing: boolean;
  rate: number;
  seekId: number;
  page?: number;
}

const TICK_MS = 200;
/** Re-seek the screen-share video when it drifts this far from the clock */
const SCREEN_DRIFT_S = 0.3;

/**
 * Replay stage for a LiveDoc Full recording. The recording's media element (the meeting's voice)
 * is the clock; this shows what the meeting showed at that time:
 *   - LiveDoc: the LiveDoc plugin in replay mode, sent the time several times a second;
 *   - screen share: the shared screen, full view, for the stretch it was on;
 *   - webcam: SmartCam, a small card with whoever is speaking.
 */
export function LiveDocReplayStage({
  info,
  mediaRef,
  clock,
  onFailure,
  viewerName,
  shots = [],
  coverWithShots = false,
  preview,
  fill = false,
  fillClass,
  boxClass,
  onLegacyPage, onScreenFrame, onViewport, onContentChange, voiceTitle, voiceName, voiceText, recordingKey, cameraClock,
  children,
}: {
  info: LiveDocReplayInfo | null;
  mediaRef?: React.RefObject<HTMLVideoElement | null>;
  clock?: LiveDocReplayClock;
  cameraClock?: CameraClock | null;
  onFailure?: (recordingId: number) => void;
  viewerName: string;
  shots?: ShareShot[];
  /** 有共享截图的时间段用图片盖住活文档，不再让共享视频挡住 */
  coverWithShots?: boolean;
  preview?: { host: HTMLElement; frame: string; ms: number; onJump?: () => void };
  /** 占满容器高度 */
  fill?: boolean;
  /** fill 时的布局类（桌面限高、窄屏改回 16:9） */
  fillClass?: string;
  /** 与普通回放视频同高，下面留出章节 */
  boxClass?: string;
  onLegacyPage?: (frame?: string) => void;
  onScreenFrame?: (video: HTMLVideoElement) => void;
  onContentChange?: (visible: boolean) => void;
  voiceTitle?: string;
  voiceName?: string;
  voiceText?: string;
  recordingKey?: string;
  onViewport?: (view: ReplayViewport | null) => void;
  /** 叠在舞台上的回放浮层（参会人） */
  children?: React.ReactNode;
}) {
  const { t, locale } = useI18n();
  const iframeRef = React.useRef<HTMLIFrameElement>(null);
  const screenRef = React.useRef<HTMLVideoElement>(null);
  const [src, setSrc] = React.useState<string | null>(null);
  const [ready, setReady] = React.useState(false);
  const [page, setPage] = React.useState<PageState>('empty');
  const [legacy, setLegacy] = React.useState<string>();
  const [pageNumber, setPageNumber] = React.useState<number>();
  const [loadedScreen, setLoadedScreen] = React.useState<string>();
  const [error, setError] = React.useState<string | null>(null);
  const [mediaClock, setMediaClock] = React.useState({ seconds: 0, playing: false, rate: 1 });
  const readyRef = React.useRef(false);
  const clockRef = React.useRef(clock);
  clockRef.current = clock;
  const lastClock = React.useRef<{ seconds: number; seekId: number; playing: boolean } | undefined>(undefined);
  const recordingId = info?.recordingId;
  const kloudMeetingId = info?.kloudMeetingId;
  const offsetMs = info?.offsetMs ?? 0;

  React.useEffect(() => {
    if (error && recordingId) onFailure?.(recordingId);
  }, [error, recordingId, onFailure]);

  React.useEffect(() => {
    if (!onFailure || ready || !recordingId) return;
    const timer = window.setTimeout(() => onFailure(recordingId), 15000);
    return () => window.clearTimeout(timer);
  }, [recordingId, ready, onFailure]);

  // LiveDoc plugin in replay mode, signed in as this viewer's LiveDoc guest
  React.useEffect(() => {
    if (!recordingId || !kloudMeetingId) return;
    let cancelled = false;
    (async () => {
      try {
        const token = await createOrUpdateInstantAccount(viewerName || 'Viewer');
        await syncLivedocLessonMember({
          userToken: token,
          livedocInstanceId: String(kloudMeetingId),
        }).catch(() => undefined);
        let settings: LiveDocRuntimeSettings | null = null;
        if (process.env.NODE_ENV === 'development') {
          const res = await fetch('/api/settings?scope=livedoc', { headers: authHeaders() }).catch(() => null);
          const data = res?.ok ? ((await res.json()) as Record<string, unknown>) : {};
          const raw = data.livedoc_debug_enabled;
          settings = {
            debugEnabled: raw === true || raw === 'true' || raw === '1' || raw === 1,
            debugUrl: typeof data.livedoc_debug_url === 'string' ? data.livedoc_debug_url : '',
          };
        }
        const base = buildLiveDocIframeSrc(String(kloudMeetingId), token, locale === 'zh' ? 0 : 1, settings);
        if (!cancelled) setSrc(`${base}&replay=${encodeURIComponent(String(recordingId))}`);
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [kloudMeetingId, recordingId, viewerName, locale]);

  const postTime = React.useCallback(
    (seek: boolean) => {
      const media = mediaRef?.current;
      const external = clockRef.current;
      const frame = iframeRef.current;
      if ((!media && !external) || !frame?.contentWindow || !src) return;
      const seconds = external?.seconds ?? media?.currentTime ?? 0;
      const playing = external?.playing ?? (media ? !media.paused : false);
      const rate = external?.rate ?? media?.playbackRate ?? 1;
      const ms = Math.round(seconds * 1000 + offsetMs);
      frame.contentWindow.postMessage(
        { type: 'Kloud-ReplayTime', requestViewport: true, ms: Math.max(0, ms), playing: playing && ms >= 0, rate, seek },
        new URL(src).origin,
      );
    },
    [mediaRef, offsetMs, src],
  );

  // The plugin reports when it has loaded the recording
  React.useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (!iframeRef.current?.contentWindow || event.source !== iframeRef.current.contentWindow) return;
      if (!src || event.origin !== new URL(src).origin) return;
      const data = event.data as { type?: string; message?: string } | null;
      // The initial page can arrive before ReplayReady. A session with
      // zero document actions sends itemId=0 and page=0, then ReplayReady.
      const eventPage = recordingId && replayPageMessage(data, recordingId);
      if (eventPage) {
        setPage(previous => nextPageState(previous, eventPage));
        setLegacy(eventPage.kind === 'page' ? eventPage.frame : undefined);
        setPageNumber(eventPage.kind === 'page' ? eventPage.number :
          eventPage.view ? Number(eventPage.view.frame.split(':').pop()) : undefined);
        if (eventPage.kind === 'viewport') onViewport?.(eventPage.view);
        else if (!eventPage.visible) onViewport?.(null);
      } else if (data?.type === 'Kloud-ReplayReady') {
        readyRef.current = true;
        setReady(true);
        postTime(true);
      } else if (data?.type === 'Kloud-ReplayError') {
        setError(data.message || 'LiveDoc replay failed');
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [postTime, recordingId, src, onViewport]);
  React.useEffect(() => {
    readyRef.current = false;
    setReady(false);
    setPage('empty');
    setPageNumber(undefined);
    return () => onViewport?.(null);
  }, [src, onViewport]);

  // Clock: send the time while playing; a seek rebuilds the page
  React.useEffect(() => {
    const media = mediaRef?.current;
    if (!media) return;
    const sync = (event?: Event) => {
      const seconds = media.currentTime;
      const playing = !media.paused && !media.ended && !media.seeking && media.readyState >= 3;
      const rate = media.playbackRate;
      setMediaClock(prev => prev.seconds === seconds && prev.playing === playing && prev.rate === rate
        ? prev : { seconds, playing, rate });
      if (readyRef.current) postTime(event?.type === 'seeked');
    };
    sync();
    const events = ['seeking', 'seeked', 'pause', 'playing', 'waiting', 'ratechange'];
    events.forEach(event => media.addEventListener(event, sync));
    const timer = window.setInterval(sync, TICK_MS);
    return () => {
      events.forEach(event => media.removeEventListener(event, sync));
      window.clearInterval(timer);
    };
  }, [mediaRef, postTime]);

  React.useEffect(() => {
    const clock = clockRef.current;
    if (!clock) return;
    const previous = lastClock.current;
    lastClock.current = clock;
    if (readyRef.current) postTime(
      previous?.seekId !== clock.seekId || (!clock.playing && previous?.seconds !== clock.seconds),
    );
  }, [clock?.seconds, clock?.seekId, clock?.playing, clock?.rate, postTime]);

  const playback = clock ?? mediaClock;
  const playbackMs = playback.seconds * 1000;
  const onscreenMs = playbackMs + offsetMs;
  // AI Play may hold a page while its speaker continues to talk.
  const cameraMs = cameraClock ? cameraClock.seconds * 1000 + offsetMs : onscreenMs;
  const showDocument = !!info && onscreenMs >= 0;
  // Screen share: full view while one was on, kept on the clock (muted: the voice is the media)
  const shot = shotAt(shots, playbackMs);
  const sourceScreen = info?.screens.find(sc => onscreenMs >= sc.startMs &&
    (sc.endMs === null || onscreenMs < sc.endMs));
  const shownShot = sourceScreen && !coverWithShots ? null : shot;
  const preload = React.useMemo(
    () => upcomingShots(shots, playbackMs, 3),
    [shots, playbackMs],
  );
  const shotState = useShotCache(shownShot, preload, recordingKey);
  const [failedShot, setFailedShot] = React.useState<string>();
  const displayShotUrl = shotState === 'ready' && shownShot?.url !== failedShot ? shownShot?.url : undefined;
  const screen = displayShotUrl || clock?.page ? null : sourceScreen;
  const pageVisible = showDocument && ready && !error && (page === 'page' || page === 'viewport') &&
    (!clock?.page || clock.page === pageNumber) && !screen && !displayShotUrl;
  React.useEffect(() => {
    onLegacyPage?.(pageVisible && page === 'page' ? legacy : undefined);
    return () => onLegacyPage?.(undefined);
  }, [pageVisible, page, legacy, onLegacyPage]);
  const contentVisible = screen ? loadedScreen === screen.url : !!displayShotUrl || pageVisible;
  const lastCheck = React.useRef(-1);
  const checkScreen = (video: HTMLVideoElement, force = false) => {
    if (!screen || video.readyState < 2 || video.seeking) return;
    if (!force && Math.abs(video.currentTime - lastCheck.current) < .8) return;
    lastCheck.current = video.currentTime;
    const usable = inspectReplayFrame(video) !== true;
    setLoadedScreen(usable ? screen.url : undefined);
    if (usable && Math.abs(video.currentTime - (onscreenMs - screen.startMs) / 1000) <= SCREEN_DRIFT_S)
      onScreenFrame?.(video);
  };
  const showBrief = !contentVisible;
  React.useEffect(() => {
    onContentChange?.(contentVisible);
  }, [contentVisible, onContentChange]);
  React.useEffect(() => () => onContentChange?.(false), [onContentChange]);
  React.useEffect(() => { if (!screen) setLoadedScreen(undefined); }, [screen]);
  React.useEffect(() => {
    const video = screenRef.current;
    if (!video || !screen) return;
    const target = (onscreenMs - screen.startMs) / 1000;
    if (Math.abs(video.currentTime - target) > SCREEN_DRIFT_S) video.currentTime = Math.max(0, target);
    video.playbackRate = playback.rate;
    const playing = playback.playing;
    if (!playing && !video.paused) video.pause();
    else if (playing && video.paused) void video.play().catch(() => undefined);
  }, [screen, onscreenMs, playback.playing, playback.rate]);

  return (
    <div role="region" aria-label="LiveDoc" className={fill ? fillClass : boxClass} style={fill ? stageFillStyle : boxClass ? stageBoxStyle : stageStyle}>
      {pageVisible && preview && info && src && createPortal(
        <ReplayPagePreview key={preview.frame + ':' + preview.ms} src={src} recordingId={info.recordingId}
          frame={preview.frame} ms={preview.ms} onJump={preview.onJump} />, preview.host)}
      {info && src && (
        <iframe
          ref={iframeRef}
          src={src}
          title="LiveDoc replay"
          aria-hidden={!pageVisible}
          tabIndex={pageVisible ? 0 : -1}
          style={{ ...fillStyle, border: 0, ...(!pageVisible ? { opacity: 0, pointerEvents: 'none' } : {}) }}
          allow="autoplay *; fullscreen *; microphone 'none'"
          sandbox="allow-scripts allow-same-origin allow-popups"
        />
      )}
      {screen && (
        <video key={screen.url} ref={screenRef} src={screen.url} muted playsInline preload="auto"
          onLoadedData={e => checkScreen(e.currentTarget, true)}
          onSeeked={e => checkScreen(e.currentTarget, true)}
          onTimeUpdate={e => checkScreen(e.currentTarget)}
          onError={() => setLoadedScreen(undefined)}
          style={{ ...fillStyle, objectFit: 'contain', background: '#000', opacity: contentVisible ? 1 : 0 }} />
      )}
      {displayShotUrl && (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={displayShotUrl}
          onError={() => setFailedShot(displayShotUrl)}
          alt=""
          loading="eager"
          decoding="sync"
          style={{ ...fillStyle, objectFit: 'contain', background: '#000', zIndex: 2 }}
        />
      )}
      {showBrief && voiceTitle && <ReplayBrief title={voiceTitle} speaker={voiceName} excerpt={voiceText} />}
      {showBrief && !voiceTitle && !onContentChange && (
        <div style={{ ...fillStyle, display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#cbd5e1', fontSize: 14 }}>
          {!showDocument ? 'LiveDoc' : error ? `${t('livedoc.errorTitle')}: ${error}` : t('livedoc.loading')}
        </div>
      )}
      {ready && !error && showDocument && !screen && !shownShot && info?.cameras?.length && cameraClock !== null ? (
        <SpeakerCamera recordingId={info.recordingId}
          clip={cameraAt(info.cameras, cameraMs, cameraClock?.speakerKey)} ms={cameraMs}
          playing={cameraClock?.playing ?? playback.playing}
          rate={cameraClock?.rate ?? playback.rate} />
      ) : null}
      {children}
    </div>
  );
}

const stageStyle: React.CSSProperties = {
  position: 'relative',
  width: '100%',
  aspectRatio: '16 / 9',
  background: '#0b0d12',
  overflow: 'hidden',
};
/** 有字幕时由布局类限高，避免 16:9 把下方章节挤出画面 */
const stageBoxStyle: React.CSSProperties = {
  position: 'relative',
  width: '100%',
  background: '#0b0d12',
  overflow: 'hidden',
};
/** 尺寸由 fillClass 决定，避免 16:9 把下方控制条顶出画面 */
const stageFillStyle: React.CSSProperties = {
  position: 'relative',
  width: '100%',
  minHeight: 0,
  background: '#0b0d12',
  overflow: 'hidden',
};
const fillStyle: React.CSSProperties = { position: 'absolute', inset: 0, width: '100%', height: '100%' };
