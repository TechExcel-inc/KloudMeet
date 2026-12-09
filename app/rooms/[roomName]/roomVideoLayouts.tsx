'use client';

import React from 'react';
import {
  Participant,
  RemoteParticipant,
  RemoteTrackPublication,
  Room,
  RoomEvent,
  Track,
} from 'livekit-client';
import {
  AudioTrack,
  ParticipantTile,
  useIsMuted,
  useIsSpeaking,
  useRoomContext,
  useTracks,
  VideoTrack,
} from '@livekit/components-react';
import { ParticipantTileRoleMoreMenu } from '@/lib/ParticipantRoleMenu';
import { getInitials } from '@/lib/getInitials';
import { phoneGridColumns, tileHue } from '@/lib/tileLayout';
import { useI18n } from '@/lib/i18n';
import { parseKloudMemberIdFromMetadata } from '@/lib/meetingOwner';
import { unlockMobileRoomAudio } from '@/lib/mobileAudioUnlock';
import { KloudConnectionStateToast } from '@/lib/KloudConnectionStateToast';
import { isRecorderParticipant } from '@/lib/recorderParticipant';
import { isParticipantReady } from '@/lib/participantReady';
import { TILE_GLYPH_PATHS } from '@/lib/tileGlyphs';

export type KloudTileMediaRestrictionProps = {
  hostMutedIdentities: string[];
  hostDisabledVideoIdentities: string[];
  muteAllActive: boolean;
  exemptFromMuteAllIdentities: string[];
  hostIdentity: string;
  cohostIdentities: string[];
  autoPresenterIdentity: string | null;
  copresenterIdentities: string[];
  roomLocalIdentity: string;
  isHost: boolean;
  isCohost: boolean;
  /** 举手队列：按举手先后排序的 identity 列表，由主持人权威状态下发 */
  raisedHands: string[];
};

function isKloudTargetOperator(identity: string, props: KloudTileMediaRestrictionProps): boolean {
  return (
    identity === props.hostIdentity ||
    props.cohostIdentities.includes(identity) ||
    props.autoPresenterIdentity === identity ||
    props.copresenterIdentities.includes(identity)
  );
}

/**
 * KloudTileHandBadge — 画面左上角的举手角标
 *
 * 举手状态只读：是否显示取决于主持人下发的 raisedHands 队列，角标本身不可点击。
 * LiveDoc 侧栏 / 浮窗 / Document PiP 走本组件；主网格与 carousel 走 DOM 注入。
 */
function KloudTileHandBadge({
  identity,
  mediaRestrictions,
}: {
  identity: string;
  mediaRestrictions: KloudTileMediaRestrictionProps;
}) {
  if (!mediaRestrictions.raisedHands.includes(identity)) return null;
  return (
    <div className="kloud-tile-hand-badge" data-kloud-identity={identity} aria-hidden="true">
      <svg
        viewBox="0 0 24 24"
        width="100%"
        height="100%"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M10.05 4.575a1.575 1.575 0 10-3.15 0v3m3.15-3v-1.5a1.575 1.575 0 013.15 0v1.5m-3.15 0l.075 5.925m3.075.75V4.575m0 0a1.575 1.575 0 013.15 0V15M6.9 7.575a1.575 1.575 0 10-3.15 0v8.175a6.75 6.75 0 006.75 6.75h2.018a5.25 5.25 0 003.712-1.538l1.732-1.732a5.25 5.25 0 001.538-3.712l.003-2.024a.668.668 0 01.198-.471 1.575 1.575 0 10-2.228-2.228 3.818 3.818 0 00-1.12 2.687M6.9 7.575V12" />
      </svg>
    </div>
  );
}

function KloudFloatingMicIndicator({
  participant,
  mediaRestrictions,
}: {
  participant: Participant;
  mediaRestrictions: KloudTileMediaRestrictionProps;
}) {
  const micPub = participant.getTrackPublication(Track.Source.Microphone);
  const isMuted = useIsMuted({
    participant,
    source: Track.Source.Microphone,
    publication: micPub,
  });
  const identity = participant.identity;
  const operator = isKloudTargetOperator(identity, mediaRestrictions);
  const isHostMicRestricted =
    mediaRestrictions.hostMutedIdentities.includes(identity) && !operator;
  const isForceMuted =
    mediaRestrictions.muteAllActive &&
    !mediaRestrictions.exemptFromMuteAllIdentities.includes(identity) &&
    !operator &&
    isMuted;
  const isRed = isHostMicRestricted || isForceMuted;
  const color = isRed ? '#ff2020' : isMuted ? 'rgba(255, 255, 255, 0.75)' : '#22c55e';
  const isLocal = identity === mediaRestrictions.roomLocalIdentity;
  const operatorInteractive = !isLocal && (mediaRestrictions.isHost || mediaRestrictions.isCohost);
  const selfInteractive = isLocal && !isHostMicRestricted && !isForceMuted;

  return (
    <div
      className={`kloud-custom-mic-indicator${isRed ? ' kloud-custom-mic--force-muted' : ''}${operatorInteractive ? ' operator-interactive' : ''}${selfInteractive ? ' self-interactive' : ''}`}
      data-kloud-identity={identity}
      data-kloud-muted={isMuted ? 'true' : 'false'}
      data-kloud-host-restricted={isHostMicRestricted ? 'true' : 'false'}
      data-kloud-force-muted={isForceMuted ? 'true' : 'false'}
      style={{ color }}
      title={
        selfInteractive
          ? isMuted
            ? 'Turn on microphone'
            : 'Turn off microphone'
          : operatorInteractive
            ? isHostMicRestricted
              ? 'Cancel disable (does not turn on mic)'
              : 'Disable microphone'
            : undefined
      }
    >
      <svg viewBox="0 0 24 24" width="100%" height="100%" fill="currentColor" aria-hidden="true">
        <path d={isMuted ? TILE_GLYPH_PATHS.micOff : TILE_GLYPH_PATHS.mic} />
      </svg>
    </div>
  );
}

function KloudFloatingCamIndicator({
  participant,
  mediaRestrictions,
}: {
  participant: Participant;
  mediaRestrictions: KloudTileMediaRestrictionProps;
}) {
  const camPub = participant.getTrackPublication(Track.Source.Camera);
  const isVideoDisabled = useIsMuted({
    participant,
    source: Track.Source.Camera,
    publication: camPub,
  });
  const identity = participant.identity;
  const operator = isKloudTargetOperator(identity, mediaRestrictions);
  const isHostVideoRestricted =
    mediaRestrictions.hostDisabledVideoIdentities.includes(identity) && !operator;
  const color = isHostVideoRestricted
    ? '#ff2020'
    : isVideoDisabled
      ? 'rgba(255, 255, 255, 0.75)'
      : '#22c55e';
  const isLocal = identity === mediaRestrictions.roomLocalIdentity;
  const operatorInteractive = !isLocal && (mediaRestrictions.isHost || mediaRestrictions.isCohost);
  const selfInteractive = isLocal && !isHostVideoRestricted;

  return (
    <div
      className={`kloud-custom-cam-indicator${isHostVideoRestricted ? ' kloud-custom-cam--force-disabled' : ''}${operatorInteractive ? ' operator-interactive' : ''}${selfInteractive ? ' self-interactive' : ''}`}
      data-kloud-identity={identity}
      data-kloud-video-disabled={isVideoDisabled ? 'true' : 'false'}
      data-kloud-host-restricted={isHostVideoRestricted ? 'true' : 'false'}
      style={{ color }}
      title={
        selfInteractive
          ? isVideoDisabled
            ? 'Turn on camera'
            : 'Turn off camera'
          : operatorInteractive
            ? isHostVideoRestricted
              ? 'Cancel disable (does not turn on camera)'
              : 'Disable camera'
            : undefined
      }
    >
      <svg viewBox="0 0 24 24" width="100%" height="100%" fill="currentColor" aria-hidden="true">
        <path d={isVideoDisabled ? TILE_GLYPH_PATHS.camOff : TILE_GLYPH_PATHS.cam} />
      </svg>
    </div>
  );
}

export function calcGridCols(count: number): number {
  if (count <= 1) return 1;
  if (count <= 2) return 2;
  if (count <= 4) return 2;
  if (count <= 6) return 3;
  if (count <= 9) return 3;
  if (count <= 12) return 4;
  return 4; // 13-16
}

export const MAX_VISIBLE = 16;

const MOBILE_AUDIO_SOURCES = new Set<Track.Source>([
  Track.Source.Microphone,
  Track.Source.ScreenShareAudio,
  Track.Source.Unknown,
]);

function collectMobileRemoteAudioTracks(room: Room) {
  const refs: Array<{
    participant: RemoteParticipant;
    publication: RemoteTrackPublication;
    source: Track.Source;
  }> = [];

  room.remoteParticipants.forEach((participant) => {
    participant.audioTrackPublications.forEach((publication) => {
      if (!MOBILE_AUDIO_SOURCES.has(publication.source)) return;
      if (!publication.isSubscribed || !publication.track) return;
      refs.push({
        participant,
        publication,
        source: publication.source,
      });
    });
  });

  return refs;
}

/** Mobile-only: force-subscribe every remote mic and render one AudioTrack per participant. */
export function KloudMobileRoomAudioRenderer() {
  const room = useRoomContext();
  const [syncToken, setSyncToken] = React.useState(0);

  React.useEffect(() => {
    const ensureRemoteAudio = () => {
      let requestedSubscription = false;
      room.remoteParticipants.forEach((participant) => {
        participant.audioTrackPublications.forEach((publication) => {
          if (!MOBILE_AUDIO_SOURCES.has(publication.source)) return;
          if (!publication.isSubscribed) {
            publication.setSubscribed(true);
            requestedSubscription = true;
          }
        });
      });

      void unlockMobileRoomAudio(room);
      if (requestedSubscription) {
        setSyncToken((v) => v + 1);
      }
    };

    const syncRemoteAudio = () => {
      ensureRemoteAudio();
      setSyncToken((v) => v + 1);
    };

    syncRemoteAudio();

    const events = [
      RoomEvent.ParticipantConnected,
      RoomEvent.ParticipantDisconnected,
      RoomEvent.TrackPublished,
      RoomEvent.TrackUnpublished,
      RoomEvent.TrackSubscribed,
      RoomEvent.TrackUnsubscribed,
      RoomEvent.TrackSubscriptionStatusChanged,
      RoomEvent.TrackMuted,
      RoomEvent.TrackUnmuted,
      RoomEvent.Reconnected,
      RoomEvent.ConnectionStateChanged,
    ] as const;

    events.forEach((event) => room.on(event, syncRemoteAudio));

    const intervalId = window.setInterval(ensureRemoteAudio, 4000);

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        syncRemoteAudio();
      }
    };
    // 切后台 / 浮窗 / 返回时 visibilitychange 不一定可靠
    const handlePageShow = () => {
      syncRemoteAudio();
    };
    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('pageshow', handlePageShow);
    window.addEventListener('focus', handlePageShow);

    return () => {
      events.forEach((event) => room.off(event, syncRemoteAudio));
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('pageshow', handlePageShow);
      window.removeEventListener('focus', handlePageShow);
    };
  }, [room]);

  const audioTracks = React.useMemo(
    () => collectMobileRemoteAudioTracks(room),
    [room, syncToken],
  );

  // 不用 display:none：部分移动端 WebView 会拒绝播放被 display:none 的 <audio>
  return (
    <div
      aria-hidden="true"
      style={{
        position: 'fixed',
        left: 0,
        bottom: 0,
        width: 1,
        height: 1,
        opacity: 0,
        overflow: 'hidden',
        pointerEvents: 'none',
        zIndex: -1,
      }}
    >
      {audioTracks.map(({ participant, publication, source }) => (
        <AudioTrack
          key={`${participant.identity}-${publication.trackSid}`}
          trackRef={{ participant, publication, source }}
        />
      ))}
    </div>
  );
}

export function MobileVideoLayout() {
  const { t } = useI18n();
  const room = useRoomContext();
  const allTracks = useTracks(
    [
      { source: Track.Source.Camera, withPlaceholder: true },
      { source: Track.Source.ScreenShare, withPlaceholder: false },
    ],
    // ParticipantActive: someone just joining gets a tile once they can hear the room
    { updateOnlyOn: [RoomEvent.ActiveSpeakersChanged, RoomEvent.ParticipantActive], onlySubscribed: false },
  );
  const tracks = React.useMemo(
    () =>
      allTracks.filter(
        (track) => !isRecorderParticipant(track.participant) && isParticipantReady(track.participant),
      ),
    [allTracks],
  );

  const [expanded, setExpanded] = React.useState(false);
  const gridRef = React.useRef<HTMLDivElement>(null);

  const totalCount = tracks.length;
  const isOver = totalCount > MAX_VISIBLE;
  // 收起时只显示 MAX_VISIBLE 个
  const visibleTracks = (!isOver || expanded) ? tracks : tracks.slice(0, MAX_VISIBLE);
  const hiddenCount = totalCount - MAX_VISIBLE;

  // Columns follow the shape of the screen (lib/tileLayout.ts): an upright phone gets one or two
  // columns of people, not thin strips
  const GRID_GAP = 8;
  const [box, setBox] = React.useState({ width: 0, height: 0 });
  React.useLayoutEffect(() => {
    const grid = gridRef.current;
    if (!grid) return;
    const measure = () => {
      const width = grid.clientWidth - 2 * GRID_GAP;
      const height = grid.clientHeight - 2 * GRID_GAP;
      setBox((prev) => (prev.width === width && prev.height === height ? prev : { width, height }));
    };
    measure();
    const resize = new ResizeObserver(measure);
    resize.observe(grid);
    return () => resize.disconnect();
  }, []);
  const cellCount = visibleTracks.length + (isOver && !expanded ? 1 : 0);
  const cols = box.width > 0 ? phoneGridColumns(cellCount, box.width, box.height, GRID_GAP) : calcGridCols(cellCount);
  // Twice as many grid columns, each cell spanning two, so a short last row can sit in the middle
  const lastRowCount = cellCount % cols;
  const cellColumn = (index: number) =>
    lastRowCount > 0 && index === cellCount - lastRowCount ? `${cols - lastRowCount + 1} / span 2` : 'span 2';

  // 注入 data-lk-name 到每个 placeholder（摄像头关闭时中央显示登录名）
  React.useEffect(() => {
    const container = gridRef.current;
    if (!container) return;

    const applyNames = () => {
      container.querySelectorAll<HTMLElement>('.lk-participant-tile').forEach((tile) => {
        const placeholder = tile.querySelector<HTMLElement>('.lk-participant-placeholder');
        if (!placeholder) return;
        const name = (
          placeholder.getAttribute('data-lk-name') ||
          tile.querySelector('.lk-participant-name')?.textContent ||
          ''
        ).trim();
        if (!name) return;
        if (placeholder.getAttribute('data-lk-name') !== name) {
          placeholder.setAttribute('data-lk-name', name);
        }
        placeholder.setAttribute('data-lk-initials', getInitials(name));
      });
    };

    applyNames();
    const observer = new MutationObserver(applyNames);
    observer.observe(container, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['data-lk-name', 'data-lk-video-muted'],
    });
    return () => observer.disconnect();
  }, [visibleTracks.length]);

  // Mobile browsers often pause <video> after backgrounding or reconnecting.
  // Proactively resume playback (same recovery pattern as web VideoConference + startAudio).
  React.useEffect(() => {
    const container = gridRef.current;
    if (!container) return;

    let playTimer: ReturnType<typeof setTimeout> | null = null;

    const playVideos = () => {
      container.querySelectorAll('video').forEach((video) => {
        if (video.paused) {
          video.play().catch(() => null);
        }
      });
    };

    const schedulePlay = () => {
      if (playTimer) clearTimeout(playTimer);
      requestAnimationFrame(playVideos);
      playTimer = setTimeout(playVideos, 350);
    };

    const handleVisibility = () => {
      if (document.visibilityState !== 'visible') return;
      schedulePlay();
    };

    const handleMediaRecovery = () => schedulePlay();

    schedulePlay();
    document.addEventListener('visibilitychange', handleVisibility);
    room.on(RoomEvent.Reconnected, handleMediaRecovery);
    room.on(RoomEvent.TrackSubscribed, handleMediaRecovery);
    room.on(RoomEvent.TrackUnmuted, handleMediaRecovery);
    room.on(RoomEvent.LocalTrackPublished, handleMediaRecovery);

    return () => {
      if (playTimer) clearTimeout(playTimer);
      document.removeEventListener('visibilitychange', handleVisibility);
      room.off(RoomEvent.Reconnected, handleMediaRecovery);
      room.off(RoomEvent.TrackSubscribed, handleMediaRecovery);
      room.off(RoomEvent.TrackUnmuted, handleMediaRecovery);
      room.off(RoomEvent.LocalTrackPublished, handleMediaRecovery);
    };
  }, [room, visibleTracks.length]);

  // 不滚动模式：用 CSS Grid 填满父容器高度
  const gridStyle: React.CSSProperties = isOver && expanded
    ? {
      // 展开后允许滚动
      display: 'grid',
      gridTemplateColumns: `repeat(${cols * 2}, 1fr)`,
      gap: '8px',
      padding: '8px',
      overflowY: 'auto',
      height: '100%',
      background: 'var(--km-stage)',
      boxSizing: 'border-box',
    }
    : {
      // 不超16人 or 收起时：填满高度，不滚动
      display: 'grid',
      gridTemplateColumns: `repeat(${cols * 2}, 1fr)`,
      gridAutoRows: '1fr',
      gap: '8px',
      padding: '8px',
      height: '100%',
      overflow: 'hidden',
      background: 'var(--km-stage)',
      boxSizing: 'border-box',
    };

  const handleMobileGridBlankTap = React.useCallback((e: React.PointerEvent) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const target = e.target as HTMLElement;
    if (
      target.closest(
        'button, a, input, select, textarea, .kloud-custom-mic-indicator, .kloud-custom-cam-indicator, .kloud-tile-more-menu-btn, .lk-device-menu',
      )
    ) {
      return;
    }
    window.dispatchEvent(
      new CustomEvent('kloud-mobile-blank-tap', {
        detail: { target, clientY: e.clientY },
      }),
    );
  }, []);

  return (
    <div
      className="lk-mobile-scroll-grid"
      onPointerDown={handleMobileGridBlankTap}
      style={{ flex: 1, height: '100%', overflow: 'hidden', display: 'flex', flexDirection: 'column', background: 'var(--km-stage)' }}
    >
      <div ref={gridRef} style={gridStyle}>
        {visibleTracks.map((track, i) => (
          <div
            key={track.participant?.identity ?? i}
            style={{
              gridColumn: cellColumn(i),
              borderRadius: '12px',
              overflow: 'hidden',
              position: 'relative',
              background: 'var(--km-tile)',
              minHeight: 0,
            }}
          >
            <ParticipantTile
              trackRef={track}
              style={{ width: '100%', height: '100%' }}
            />
          </div>
        ))}

        {/* More 按钮 —— 占据一个格子 */}
        {isOver && !expanded && (
          <button
            type="button"
            onClick={() => setExpanded(true)}
            aria-expanded={false}
            style={{
              gridColumn: cellColumn(cellCount - 1),
              borderRadius: '12px',
              border: 'none',
              background: 'rgba(139, 135, 255, 0.18)',
              color: 'var(--km-on-dark-accent)',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '6px',
              cursor: 'pointer',
              fontSize: '0.85rem',
              fontWeight: 700,
              fontFamily: 'var(--km-font)',
              minHeight: 0,
            }}
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" width="28" height="28">
              <path strokeLinecap="round" strokeLinejoin="round" d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0z" />
            </svg>
            {`+${hiddenCount} ${t('toolbar.moreParticipants')}`}
          </button>
        )}
      </div>

      {/* 展开后收起按钮 */}
      {isOver && expanded && (
        <button
          type="button"
          onClick={() => setExpanded(false)}
          aria-expanded={true}
          style={{
            flexShrink: 0,
            background: 'var(--km-panel)',
            border: 'none',
            borderTop: '1px solid var(--km-stage-border)',
            color: '#bdc1c6',
            padding: '12px',
            fontSize: '0.8rem',
            fontWeight: 600,
            cursor: 'pointer',
            fontFamily: 'var(--km-font)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: '6px',
          }}
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" width="14" height="14">
            <path d="M18 15l-6-6-6 6" />
          </svg>
          {t('toolbar.showLess')}
        </button>
      )}

      <KloudConnectionStateToast />
    </div>
  );
}

/** LiveDoc 右侧栏 / 浮窗：与 ParticipantTile 一致的说话高亮 + 名字左侧麦克风指示 */
export function LiveDocWebcamSidebarTile({
  participant,
  name,
  mediaRestrictions,
}: {
  participant: Participant;
  name: string;
  mediaRestrictions: KloudTileMediaRestrictionProps;
}) {
  const camPub = participant.getTrackPublication(Track.Source.Camera);
  const micPub = participant.getTrackPublication(Track.Source.Microphone);
  const hasVideo = !!(camPub?.track && !camPub.isMuted);
  const micMuted = !micPub?.track || micPub.isMuted;
  const isSpeaking = useIsSpeaking(participant);
  return (
    <div
      className="webcam-sidebar-tile lk-participant-tile"
      data-lk-participant={participant.identity}
      data-lk-speaking={isSpeaking}
      data-lk-audio-muted={micMuted}
      data-lk-video-muted={!hasVideo}
      data-lk-local-participant={participant.isLocal ? 'true' : 'false'}
      data-lk-source={Track.Source.Camera}
    >
      <KloudTileHandBadge identity={participant.identity} mediaRestrictions={mediaRestrictions} />
      <div className="webcam-sidebar-video">
        {hasVideo && camPub?.track ? (
          <VideoTrack
            trackRef={{
              participant,
              source: Track.Source.Camera,
              publication: camPub,
            }}
          />
        ) : (
          <div className="webcam-sidebar-avatar" title={name || participant.identity || ''}>
            <span className="webcam-sidebar-avatar-initials">
              {getInitials(name || participant.identity || '?')}
            </span>
            <span className="webcam-sidebar-avatar-fullname">{name || participant.identity || '?'}</span>
          </div>
        )}
      </div>
      <div className="lk-participant-metadata webcam-sidebar-participant-metadata">
        <div className="webcam-sidebar-meta lk-participant-metadata-item">
          <KloudFloatingMicIndicator participant={participant} mediaRestrictions={mediaRestrictions} />
          <KloudFloatingCamIndicator participant={participant} mediaRestrictions={mediaRestrictions} />
          <ParticipantTileRoleMoreMenu identity={participant.identity} placement="inline" />
        </div>
      </div>
      <span className="webcam-sidebar-tile-name">
        {name || participant.identity || ''}
      </span>
    </div>
  );
}

export function LiveDocFloatingGridTile({
  participant,
  name,
  size = 'compact',
  mediaRestrictions,
}: {
  participant: Participant;
  name: string;
  size?: 'hero' | 'compact';
  mediaRestrictions: KloudTileMediaRestrictionProps;
}) {
  const camPub = participant.getTrackPublication(Track.Source.Camera);
  const micPub = participant.getTrackPublication(Track.Source.Microphone);
  const hasVideo = !!(camPub?.track && !camPub.isMuted);
  const micMuted = !micPub?.track || micPub.isMuted;
  const isSpeaking = useIsSpeaking(participant);
  const identity = participant.identity;
  const operator = isKloudTargetOperator(identity, mediaRestrictions);
  const isForceMuted =
    mediaRestrictions.muteAllActive &&
    !mediaRestrictions.exemptFromMuteAllIdentities.includes(identity) &&
    !operator &&
    micMuted;

  return (
    <div
      className={`floating-grid-tile lk-participant-tile floating-grid-tile--${size}`}
      // The same soft tint as this person's stage tile
      style={{ ['--km-tile-hue' as string]: String(tileHue(name || identity)) }}
      data-lk-participant={participant.identity}
      data-lk-speaking={isSpeaking}
      data-lk-audio-muted={micMuted}
      data-lk-video-muted={!hasVideo}
      data-lk-local-participant={participant.isLocal}
      data-lk-source={Track.Source.Camera}
      data-kloud-force-muted={isForceMuted ? 'true' : 'false'}
    >
      <ParticipantTileRoleMoreMenu identity={identity} />
      <KloudTileHandBadge identity={identity} mediaRestrictions={mediaRestrictions} />
      <div className="floating-grid-video">
        {hasVideo && camPub?.track ? (
          <VideoTrack
            trackRef={{
              participant,
              source: Track.Source.Camera,
              publication: camPub,
            }}
          />
        ) : (
          <div className="floating-grid-avatar">
            <span className="floating-grid-avatar-initials" title={name}>
              {getInitials(name)}
            </span>
            <span className="floating-grid-avatar-fullname" title={name}>
              {name}
            </span>
          </div>
        )}
      </div>
      <div className="lk-participant-metadata webcam-floating-participant-metadata">
        <div className="floating-grid-name-row lk-participant-metadata-item">
          <KloudFloatingMicIndicator participant={participant} mediaRestrictions={mediaRestrictions} />
          <KloudFloatingCamIndicator participant={participant} mediaRestrictions={mediaRestrictions} />
          {size === 'hero' && <span className="floating-grid-label">{name}</span>}
        </div>
      </div>
    </div>
  );
}

type FloatingParticipantEntry = { id: string; name: string };

/** 右侧每列人数：6、7、6、7…；超过 13 人时底部可横向翻页 */
const FLOATING_REST_COL_PATTERN = [6, 7] as const;

function chunkRestIntoColumns<T>(items: T[]): T[][] {
  const cols: T[][] = [];
  let i = 0;
  let colIdx = 0;
  while (i < items.length) {
    const cap = FLOATING_REST_COL_PATTERN[colIdx % FLOATING_REST_COL_PATTERN.length];
    cols.push(items.slice(i, i + cap));
    i += cap;
    colIdx += 1;
  }
  return cols;
}

/**
 * LiveDocFloatingExpandedParticipantLayout — 浮窗展开参会者网格
 *
 * horizontal：左 3 大格 + 右侧列 6/7 排布（>13 人横向翻）
 * vertical：上 3 大格 + 下两列小格（共享方左侧条复用）
 */
export function LiveDocFloatingExpandedParticipantLayout({
  room,
  hostIdentity,
  cohostIdentities,
  sortedEntries,
  mediaRestrictions,
  orientation = 'horizontal',
}: {
  room: Room;
  hostIdentity: string;
  cohostIdentities: string[];
  sortedEntries: FloatingParticipantEntry[];
  mediaRestrictions: KloudTileMediaRestrictionProps;
  /** horizontal=浮窗；vertical=共享方左侧竖直条 */
  orientation?: 'horizontal' | 'vertical';
}) {
  const { t } = useI18n();
  const heroColumnRef = React.useRef<HTMLDivElement>(null);
  const restHScrollRef = React.useRef<HTMLDivElement>(null);
  const [restMaxHeight, setRestMaxHeight] = React.useState<number | undefined>(undefined);
  const [hScrollEdge, setHScrollEdge] = React.useState({ canLeft: false, canRight: false });
  const [layoutKey, bumpLayout] = React.useReducer((n: number) => n + 1, 0);

  React.useEffect(() => {
    const onLayout = () => bumpLayout();
    const evs = [
      RoomEvent.TrackMuted,
      RoomEvent.TrackUnmuted,
      RoomEvent.TrackPublished,
      RoomEvent.TrackUnpublished,
      RoomEvent.LocalTrackPublished,
      RoomEvent.LocalTrackUnpublished,
      RoomEvent.ParticipantConnected,
      RoomEvent.ParticipantDisconnected,
    ] as const;
    for (const e of evs) {
      room.on(e, onLayout);
    }
    return () => {
      for (const e of evs) {
        room.off(e, onLayout);
      }
    };
  }, [room]);

  React.useLayoutEffect(() => {
    const el = heroColumnRef.current;
    if (!el) return;
    const sync = () => setRestMaxHeight(el.getBoundingClientRect().height);
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(sync) : null;
    ro?.observe(el);
    sync();
    return () => {
      ro?.disconnect();
    };
  }, [sortedEntries, layoutKey]);

  const { heroEntries, restEntries, heroesOnly } = React.useMemo(() => {
    const resolve = (id: string): Participant | undefined =>
      id === 'local' ? room.localParticipant : room.remoteParticipants.get(id);

    const identityFor = (id: string) =>
      id === 'local' ? room.localParticipant.identity : id;

    const hasVideo = (p: Participant | undefined) => {
      if (!p) return false;
      const camPub = p.getTrackPublication(Track.Source.Camera);
      return !!(camPub?.track && !camPub.isMuted);
    };

    const micLive = (p: Participant | undefined) => {
      if (!p) return false;
      const micPub = p.getTrackPublication(Track.Source.Microphone);
      return !!(micPub?.track && !micPub.isMuted);
    };

    const roleRank = (identity: string) => {
      if (identity === hostIdentity) return 0;
      if (cohostIdentities.includes(identity)) return 1;
      return 2;
    };

    const rows = sortedEntries
      .map((e) => {
        const participant = resolve(e.id);
        if (!participant) return null;
        const identity = identityFor(e.id);
        return {
          id: e.id,
          name: e.name,
          participant,
          identity,
          joinedAt: participant.joinedAt?.getTime() ?? 0,
          hasVideo: hasVideo(participant),
          micLive: micLive(participant),
        };
      })
      .filter((r): r is NonNullable<typeof r> => r !== null);

    const byJoin = (a: (typeof rows)[0], b: (typeof rows)[0]) => a.joinedAt - b.joinedAt;

    /** 左侧 3 格：开麦+开摄像头 → 仅开摄像头 → 仅开麦 → 其余（不含说话，避免多人说话时位置跳动） */
    const heroTier = (r: (typeof rows)[0]): number => {
      if (r.micLive && r.hasVideo) return 0;
      if (r.hasVideo && !r.micLive) return 1;
      if (r.micLive && !r.hasVideo) return 2;
      return 3;
    };

    const compareWithinSameTier = (a: (typeof rows)[0], b: (typeof rows)[0], tier: number) => {
      const poolSize = rows.filter((x) => heroTier(x) === tier).length;
      if (poolSize > 3) {
        const rr = roleRank(a.identity) - roleRank(b.identity);
        if (rr !== 0) return rr;
      }
      return byJoin(a, b);
    };

    const sortedForHero = [...rows].sort((a, b) => {
      const ta = heroTier(a);
      const tb = heroTier(b);
      if (ta !== tb) return ta - tb;
      return compareWithinSameTier(a, b, ta);
    });

    const hero = sortedForHero.slice(0, 3);
    const used = new Set(hero.map((r) => r.id));

    const rest = rows.filter((r) => !used.has(r.id)).sort(byJoin);
    return { heroEntries: hero, restEntries: rest, heroesOnly: rest.length === 0 };
  }, [room, sortedEntries, hostIdentity, cohostIdentities]);

  const restColumns = React.useMemo(() => chunkRestIntoColumns(restEntries), [restEntries]);
  const showRestHNav = restEntries.length > 13;

  const syncHScrollEdges = React.useCallback(() => {
    const el = restHScrollRef.current;
    if (!el) {
      setHScrollEdge({ canLeft: false, canRight: false });
      return;
    }
    const { scrollLeft, scrollWidth, clientWidth } = el;
    setHScrollEdge({
      canLeft: scrollLeft > 2,
      canRight: scrollLeft + clientWidth < scrollWidth - 2,
    });
  }, []);

  React.useLayoutEffect(() => {
    syncHScrollEdges();
  }, [restColumns, restMaxHeight, layoutKey, showRestHNav, syncHScrollEdges]);

  React.useEffect(() => {
    const el = restHScrollRef.current;
    if (!el) return;
    const onScroll = () => syncHScrollEdges();
    el.addEventListener('scroll', onScroll, { passive: true });
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => syncHScrollEdges()) : null;
    ro?.observe(el);
    return () => {
      el.removeEventListener('scroll', onScroll);
      ro?.disconnect();
    };
  }, [syncHScrollEdges, showRestHNav, heroesOnly]);

  const scrollRestHorizontal = React.useCallback(
    (dir: -1 | 1) => {
      const el = restHScrollRef.current;
      if (!el) return;
      const step = Math.max(100, Math.floor(el.clientWidth * 0.88));
      el.scrollBy({ left: dir * step, behavior: 'smooth' });
      window.setTimeout(syncHScrollEdges, 350);
    },
    [syncHScrollEdges],
  );

  const restVisibleCols = heroesOnly ? 0 : Math.min(restColumns.length, 3);
  const isVertical = orientation === 'vertical';

  return (
    <div
      className={`floating-expanded-grid${heroesOnly ? ' floating-expanded-grid--heroes-only' : ''}${isVertical ? ' floating-expanded-grid--vertical' : ''}`}
      style={{ ['--floating-rest-visible-cols' as string]: String(restVisibleCols) }}
    >
      <div ref={heroColumnRef} className="floating-expanded-hero-column">
        {heroEntries.map((e) => (
          <LiveDocFloatingGridTile
            key={e.id}
            participant={e.participant}
            name={e.name}
            size="hero"
            mediaRestrictions={mediaRestrictions}
          />
        ))}
      </div>
      {!heroesOnly && isVertical && (
        <div className="floating-expanded-rest-wrap floating-expanded-rest-wrap--vertical">
          <div className="floating-expanded-rest-grid-2">
            {restEntries.map((e) => (
              <div key={e.id} className="floating-compact-slot">
                <LiveDocFloatingGridTile
                  participant={e.participant}
                  name={e.name}
                  size="compact"
                  mediaRestrictions={mediaRestrictions}
                />
              </div>
            ))}
          </div>
        </div>
      )}
      {!heroesOnly && !isVertical && (
        <div
          className="floating-expanded-rest-wrap"
          style={restMaxHeight !== undefined ? { maxHeight: restMaxHeight } : undefined}
        >
          <div ref={restHScrollRef} className="floating-expanded-rest-scroll">
            {restColumns.map((col, ci) => (
              <div key={`rest-col-${ci}`} className="floating-expanded-rest-col">
                {col.map((e) => (
                  <div key={e.id} className="floating-compact-slot">
                    <LiveDocFloatingGridTile
                      participant={e.participant}
                      name={e.name}
                      size="compact"
                      mediaRestrictions={mediaRestrictions}
                    />
                  </div>
                ))}
              </div>
            ))}
          </div>
          {showRestHNav && (
            <div className="floating-expanded-rest-hnav">
              <button
                type="button"
                className="floating-expanded-rest-hnav-btn"
                disabled={!hScrollEdge.canLeft}
                onClick={() => scrollRestHorizontal(-1)}
                aria-label={t('layout.moreParticipantsLeft')}
                title={t('layout.moreParticipantsLeft')}
              >
                <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2.2">
                  <polyline points="15 6 9 12 15 18" />
                </svg>
              </button>
              <button
                type="button"
                className="floating-expanded-rest-hnav-btn floating-expanded-rest-hnav-btn--primary"
                disabled={!hScrollEdge.canRight}
                onClick={() => scrollRestHorizontal(1)}
                aria-label={t('layout.moreParticipantsRight')}
                title={t('layout.moreParticipantsRight')}
              >
                <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2.2">
                  <polyline points="9 6 15 12 9 18" />
                </svg>
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function LiveDocFloatingCollapsedAvatar({
  participant,
  name,
  style,
  onMouseEnter,
  onClick,
  selected,
}: {
  participant: Participant;
  name: string;
  style: React.CSSProperties;
  onMouseEnter?: (e: React.MouseEvent) => void;
  onClick?: (e: React.MouseEvent) => void;
  selected?: boolean;
}) {
  const isSpeaking = useIsSpeaking(participant);
  return (
    <div
      className={`floating-avatar-shell lk-participant-tile${selected ? ' selected' : ''}`}
      data-lk-speaking={isSpeaking}
      data-lk-source={Track.Source.Camera}
      data-lk-local-participant={participant.isLocal}
      style={style}
      onMouseEnter={onMouseEnter}
      onClick={onClick}
    >
      <div className="floating-avatar" title={name}>
        {getInitials(name || participant.identity || '?')}
      </div>
    </div>
  );
}

export { parseKloudMemberIdFromMetadata };
