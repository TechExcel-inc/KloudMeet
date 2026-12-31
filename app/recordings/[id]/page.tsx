'use client';

import React, { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { talkSeconds, talkShares } from '@/lib/talkShare';
import { Search, X, ChevronDown, Globe, Info, Pencil, CalendarDays, Clock, Timer, UserRound, Link2, RefreshCw, Download } from 'lucide-react';
import { useParams } from 'next/navigation';
import { useI18n } from '@/lib/i18n';
import { AvatarLanguageMenu } from '@/lib/AvatarLanguageMenu';
import { UserAvatarMenu } from '@/lib/UserAvatarMenu';
import { MyProfileModal } from '@/lib/MyProfileModal';
import { useDesktopAppLaunch } from '@/lib/useDesktopAppLaunch';
import { SparkIcon } from '@/lib/notesReplay/parts';
import { EadPilotSetupDialog } from '@/lib/EadPilotSetupDialog';
import { useAnnounceReplayInMeeting } from '@/lib/replayInMeeting';
import { useEadPilotSetup } from '@/lib/useEadPilotSetup';
import { HelpModal } from '@/lib/HelpModal';
import { authHeaders, getKloudSessionBearer, KLOUD_AUTH_CHANGED } from '@/lib/kloudSession';
import { meetingLengthSeconds } from '@/lib/replayWriting';
import { recordingReplayPath, replayWritingId, replayWritingView, type WritingReplayView, aiWriterPath } from '@/lib/recordingReplayPath';
import { ReplayLinkContext } from '@/lib/ReplayLinkContext';
import { ReplayMeetingDialog } from '@/lib/ReplayMeetingDialog';
import { RecordingTranscribePrompt } from '@/lib/RecordingTranscribePrompt';
import { IDLE_TRANSCRIBE, isSttActive, type TranscribeState } from '@/lib/recordingTranscribeState';
import { skipPaused } from '@/lib/recordingControls';
import { LiveDocReplayStage, type LiveDocReplayInfo } from '@/lib/LiveDocReplayStage';
import { NotesReplayStage, type NotesStageMode } from '@/lib/NotesReplayStage';
import { NO_PRESENTATION, type PresentationState } from '@/lib/meetingPresentation';
import { shotAt, type ShareShot } from '@/lib/shareShot';
import { VoiceScene } from '@/lib/VoiceScene';
import { useShotCache } from '@/lib/useShotCache';
import { watchMediaExpiry } from '@/lib/replayMedia';
import { ReplayBrief } from '@/lib/ReplayBrief';
import { captionAt, timedLines } from '@/lib/notesReplay/captions';
import { CaptionIcon, ReplayCaption } from '@/lib/ReplayCaption';
import { shownSpeaker, transcriptParts, type ShownName } from '@/lib/meetingCorrections';
import { SmartPlay, type SmartPlayControls } from '@/lib/SmartPlay';
import type { MeetingPresentation } from '@/lib/meetingPresentation';
import { SharedWritingView } from '@/lib/SharedWritingView';
import { SharedVideoView } from '@/lib/VideoExportPanel';
import { ReplayWritingPanel } from '@/lib/ReplayWritingPanel';
import { ReplayTransport } from '@/lib/ReplayTransport';
import { ReplayPaneDivider, replayPaneStyle } from '@/lib/ReplayPaneDivider';
import { ReplayPlayButton } from '@/lib/ReplayPlayButton';
import { representativeShot, sceneAt, type Scene } from '@/lib/replayScenes';
import {
  RecordingAccessBlocked,
  RecordingRequestsBar,
  parseRecordingBlocked,
  type RecordingBlocked,
} from '@/lib/RecordingAccessCards';
import s from '@/styles/Replay.module.css';

/* ─── Types ──────────────────────────────────────────────── */
interface Participant {
  id: number;
  displayName: string;
  joinedAt: string;
  leftAt: string | null;
  durationSeconds: number | null;
  member: {
    id: number;
    fullName: string | null;
    username: string;
    avatarUrl: string | null;
    /** Shown under the name on AI Play's speaker plate (board 26) */
    jobTitle?: string | null;
  } | null;
}

interface SummaryItem {
  id: number;
  title: string;
  content: string;
  timeOffset: string; // HH:mm:ss
  /** AI 生成时写入；旧数据可能为空 */
  speaker?: string | null;
  /** 本节要点及原话时间；旧版摘要没有 */
  points?: { text: string; sec: number }[] | null;
  sortOrder: number;
}

/** Structured summary head: topic, overview, who spoke, to-dos (null for older summaries) */
interface SummaryHead {
  topic: string | null;
  overview: string | null;
  speakers: string[] | null;
  todos: { task: string; owner: string | null; due: string | null; sec: number }[] | null;
  /** Internal staff only: which model wrote it, and why DeepSeek was skipped (null when it wasn't) */
  generation?: { model: string | null; fallbackReason: string | null; at: string } | null;
}

interface Transcript {
  id: number;
  speakerName: string;
  speakerKey?: string;
  verifiedAttendee?: boolean;
  content: string;
  captionTime: string;
  offsetSeconds: number | null;
}

interface ReplayData {
  recording: {
    segmentTitle?: string;
    segmentNumber?: number;
    id: number;
    fileName: string;
    durationSeconds: number | null;
    playableSeconds?: number | null;
    /** Paused stretches [start, end] in seconds; the player jumps over them */
    pausedRanges?: Array<[number, number]>;
    streamUrl: string | null;
    /** AI Notes Only：回放不放声音，只留进度 */
    notesOnly?: boolean;
    transcriptTab?: boolean;
    /** False for AI Taking Notes: no audio was kept, and streamUrl is a silent playback clock */
    hasMedia?: boolean;
    /** AI Taking Notes: the AI presentation of the meeting (made when the session ended) */
    presentation?: PresentationState;
    status: string;
    createdAt: string;
    recordedBy: { fullName: string | null; username: string } | null;
    canManage: boolean;
    canEditWriting: boolean;
    signedIn?: boolean;
    shareKey: string;
    /** 已登录且能观看时为 true，用于弹出解析字幕 */
    canTranscribe?: boolean;
    /** 旧版服务端不返回该字段 */
    transcribe?: TranscribeState;
    /** LiveDoc Full Recording: replay LiveDoc, screen shares and SmartCam on the voice's clock */
    livedoc?: LiveDocReplayInfo | null;
    /** AI Notes Only：共享画面有变化时存下的图，时间在播放时钟上 */
    shots?: ShareShot[];
    scenes?: Scene[];
  };
  meeting: {
    id: number;
    kloudMeetingId: number | null;
    title: string | null;
    description: string | null;
    roomName: string;
    status: string;
    actualStartedAt: string | null;
    endedAt: string | null;
    actualDurationMinutes: number | null;
    createdBy: { fullName: string | null; username: string } | null;
    participants: Participant[];
    summaryItems: SummaryItem[];
    summary?: SummaryHead | null;
    transcripts: Transcript[];
  } | null;
}

/* ─── Helpers ────────────────────────────────────────────── */
function fmtTime(secs: number | null | undefined): string {
  if (secs === null || secs === undefined || secs < 0) return '--:--';
  if (secs === 0) return '0:00';
  const h = Math.floor(secs / 3600);
  const m = Math.floor((secs % 3600) / 60);
  const sec = Math.floor(secs % 60);
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
  return `${m}:${String(sec).padStart(2, '0')}`;
}

function offsetToSecs(offset: string): number {
  if (!offset) return 0;
  const parts = offset.split(':').map(Number);
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  return 0;
}

function getInitials(name: string): string {
  if (!name) return '?';
  const parts = name.trim().split(/\s+/);
  if (parts.length >= 2) return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  return name.slice(0, 2).toUpperCase();
}

/** 章节时间窗内发言条数最多的 speakerName；无字幕则空串 */
function dominantSpeaker(transcripts: Transcript[], startSec: number, endSec: number): string {
  const counts = new Map<string, number>();
  for (const row of transcripts) {
    if (row.offsetSeconds === null || row.offsetSeconds === undefined) continue;
    if (row.offsetSeconds < startSec || row.offsetSeconds >= endSec) continue;
    const name = (row.speakerName || '').trim();
    if (!name || name === 'Speaker 1' || name === 'Unknown') continue;
    counts.set(name, (counts.get(name) || 0) + 1);
  }
  let best = '';
  let bestCount = 0;
  for (const [name, count] of counts) {
    if (count > bestCount) {
      best = name;
      bestCount = count;
    }
  }
  return best;
}

/** Six calm tones (light tint + deep ink); the lane colour is the same hue, half strength. */
const TONE_COUNT = 6;
const LANE_COLORS = ['#8D8BEF', '#4FB8A3', '#E2A64B', '#E07A95', '#5AA9DE', '#A685E0'];
function toneIndex(name: string): number {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = name.charCodeAt(i) + ((h << 5) - h);
  return Math.abs(h) % TONE_COUNT;
}
function speakerColor(name: string, tones: Record<string, number>): string {
  return LANE_COLORS[tones[name] ?? toneIndex(name)];
}

/** Follow the theme chosen on the home page (pre-meeting pages share html[data-theme]). */
function useStoredTheme() {
  useEffect(() => {
    const root = document.documentElement;
    if (root.hasAttribute('data-theme')) return;
    try {
      const stored = window.localStorage.getItem('kloud-theme');
      if (stored === 'dark' || stored === 'light') root.setAttribute('data-theme', stored);
    } catch {
      /* ignore */
    }
  }, []);
}

/**
 * Per page: profile photos by display name, and a tone per person given out in order of
 * appearance so no two people on the same page share a colour.
 */
const AvatarContext = React.createContext<{ photos: Record<string, string>; tones: Record<string, number> }>({
  photos: {},
  tones: {},
});

function Avatar({ name, className }: { name: string; className: string }) {
  const { photos, tones } = React.useContext(AvatarContext);
  const photo = photos[name];
  if (photo) {
    return (
      <span className={`${className} ${s.avatarPhoto}`} aria-hidden="true">
        <img src={photo} alt="" />
      </span>
    );
  }
  return (
    <span className={`${className} ${s[`tone${tones[name] ?? toneIndex(name)}`]}`} aria-hidden="true">
      {getInitials(name)}
    </span>
  );
}

/* ─── Chapter Cards + Speaker Timeline types ─────────────── */

interface ChapterCard {
  id: number;
  startSec: number;
  endSec: number;
  timeRange: string;
  speaker: string;
  topic: string;
}

interface SpeakerSegment {
  key?: string;
  name: string;
  color: string;
  segments: [number, number][];
}

/* ─── Speakers under the player ───── */
function StageViews({
  speakers,
  duration,
  onSeek,
  currentTime,
  source,
}: {
  speakers: SpeakerSegment[];
  duration: number;
  onSeek: (secs: number) => void;
  /** Where the recording is, drawn as a line across the lanes */
  currentTime?: number;
  /** The stretch of the meeting the AI Play topic now playing comes from */
  source?: [number, number] | null;
}) {
  if (!speakers.length || duration <= 0) return null;
  return (
    <section className={s.card}>
      <SpeakerSegmentTimeline speakers={speakers} duration={duration} onSeek={onSeek} currentTime={currentTime} source={source} />
    </section>
  );
}

/** How many speakers show before "Show all" (board 24). */
const SPEAKERS_SHOWN = 4;

/* ─── Speakers ────────────────────────────────────────────── */
function SpeakerSegmentTimeline({
  speakers,
  duration,
  onSeek,
  currentTime,
  source,
}: {
  speakers: SpeakerSegment[];
  duration: number;
  onSeek: (secs: number) => void;
  currentTime?: number;
  source?: [number, number] | null;
}) {
  const { t } = useI18n();
  const [showAll, setShowAll] = useState(false);
  if (!speakers.length || !duration) return null;
  const pct = (secs: number) => `${((secs / duration) * 100).toFixed(2)}%`;
  // Most talk first, so the people who carried the meeting are never behind "Show all".
  const rows = speakers
    .map((sp) => ({ sp, spoken: sp.segments.reduce((sum, [a, b]) => sum + (b - a), 0) }))
    .sort((a, b) => b.spoken - a.spoken);
  const total = rows.reduce((sum, row) => sum + row.spoken, 0) || 1;
  const hidden = rows.length > SPEAKERS_SHOWN ? rows.length - SPEAKERS_SHOWN : 0;
  const shown = showAll || !hidden ? rows : rows.slice(0, SPEAKERS_SHOWN);
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((at) => (at === 1 ? duration : Math.round((duration * at) / 60) * 60))
    .filter((sec, i, all) => i === 0 || i === all.length - 1 || (sec > 0 && sec < duration * 0.92));
  return (
    <div className={s.lanes}>
      <div className={s.lanesHead}>
        <span className={s.lanesTitle}>{t('replay.speakers')} · {speakers.length}</span>
        <span className={s.lanesHint}>{t('replay.speakersHint')}</span>
      </div>
      <div className={s.lane + ' ' + s.laneAxis} aria-hidden="true">
        <span />
        <div className={s.laneTicks}>
          {ticks.map((sec, i) => <span key={i} style={{ left: pct(sec) }}>{fmtTime(sec)}</span>)}
        </div>
      </div>
      <div className={s.laneRows}>
        {source && source[0] < duration && (
          <div className={s.lanePlayhead}>
            <button type="button" className={s.laneSource} onClick={() => onSeek(source[0])}
              style={{ left: pct(source[0]), width: pct(Math.max(Math.min(source[1], duration) - source[0], duration / 200)) }}
              title={t('replay.topicSource', { time: fmtTime(source[0]) })} aria-label={t('replay.topicSource', { time: fmtTime(source[0]) })} />
          </div>
        )}
        {currentTime !== undefined && currentTime > 0 && (
          <div className={s.lanePlayhead} aria-hidden="true"><i style={{ left: pct(Math.min(currentTime, duration)) }} /></div>
        )}
        {shown.map(({ sp, spoken }) => {
          const share = Math.round((spoken / total) * 100);
          return (
            <div key={sp.key ?? sp.name} className={s.lane}>
              <div className={s.laneName} title={t('replay.talkShare', { name: sp.name, pct: share })}>
                <Avatar name={sp.name} className={s.dot} />
                <span className={s.laneLabel}>{sp.name}</span>
                <span className={s.laneShare}>{share}%</span>
              </div>
              <div
                className={s.laneBar}
                onClick={(e) => {
                  const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
                  onSeek(((e.clientX - rect.left) / rect.width) * duration);
                }}
              >
                {sp.segments.map(([start, end], j) => (
                  <div
                    key={j}
                    className={s.laneSeg}
                    title={t('replay.speakerStarts', { name: sp.name, time: fmtTime(start) })}
                    style={{ left: pct(start), width: pct(end - start), background: sp.color }}
                    onClick={(ev) => {
                      ev.stopPropagation();
                      onSeek(start);
                    }}
                  />
                ))}
              </div>
            </div>
          );
        })}
      </div>
      {hidden > 0 && (
        <button type="button" className={s.lanesMore} aria-expanded={showAll} onClick={() => setShowAll((all) => !all)}>
          {t(showAll ? 'replay.speakersFewer' : 'replay.speakersAll', { n: rows.length })}
          <Chevron dir={showAll ? 'up' : 'down'} />
        </button>
      )}
    </div>
  );
}

/* ─── Sub-components ─────────────────────────────────────── */

function TranscriptPanel({
  transcripts,
  currentTime,
  names,
  onSeek,
}: {
  transcripts: Transcript[];
  names: readonly ShownName[];
  currentTime: number;
  onSeek: (secs: number) => void;
}) {
  const { t } = useI18n();
  const [search, setSearch] = useState('');
  const activeRef = useRef<HTMLElement | null>(null);

  const filtered = search
    ? transcripts.filter((row) => row.content.toLowerCase().includes(search.toLowerCase()))
    : transcripts;

  // 当前正在播放的字幕
  const activeId = transcripts.reduce((acc, row) => {
    if (row.offsetSeconds !== null && row.offsetSeconds <= currentTime) return row.id;
    return acc;
  }, -1);

  // 自动滚动
  useEffect(() => {
    if (activeRef.current) {
      activeRef.current.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, [activeId]);

  // 按说话人分组（连续同一人合并）
  type Group = { speaker: string; items: Transcript[] };
  const groups: Group[] = [];
  for (const row of filtered) {
    if (!groups.length || groups[groups.length - 1].speaker !== row.speakerName) {
      groups.push({ speaker: row.speakerName, items: [row] });
    } else {
      groups[groups.length - 1].items.push(row);
    }
  }

  return (
    <div className={s.tabBody}>
      <label className={s.search}>
        <Search size={15} aria-hidden />
        <input
          placeholder={t('replay.searchPlaceholder')}
          aria-label={t('replay.searchPlaceholder')}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        {search && (
          <button
            type="button"
            className={s.clearBtn}
            onClick={() => setSearch('')}
            aria-label={t('replay.clearSearch')}
            title={t('replay.clearSearch')}
          >
            <X size={12} aria-hidden />
          </button>
        )}
      </label>

      <div className={s.scroll}>
        {!filtered.length && (
          <div className={s.empty}>
            <p className={s.muted}>{search ? t('replay.noMatch') : t('replay.noTranscript')}</p>
          </div>
        )}
        {groups.map((group, gi) => (
          <div key={gi} className={s.group}>
            <div className={s.groupHead}>
              <Avatar name={group.speaker} className={s.dot} />
              <span className={s.groupName}>{group.speaker}</span>
              {group.items[0].offsetSeconds !== null && (
                <span className={s.groupTime}>{fmtTime(group.items[0].offsetSeconds)}</span>
              )}
            </div>
            {/* One paragraph per speaker turn; each sentence jumps to its moment */}
            <p className={s.groupText}>
              {group.items.map((row) => {
                const isActive = row.id === activeId;
                const seekable = row.offsetSeconds !== null;
                const gap = /[　-〿一-鿿＀-￯]$/.test(row.content.trim()) ? '' : ' ';
                return (
                  <React.Fragment key={row.id}>
                    <span
                      ref={isActive ? (el) => { activeRef.current = el; } : undefined}
                      className={`${isActive ? s.sentOn : s.sent}${seekable ? ` ${s.sentLink}` : ''}`}
                      role={seekable ? 'button' : undefined}
                      tabIndex={seekable ? 0 : undefined}
                      onClick={seekable ? () => onSeek(row.offsetSeconds as number) : undefined}
                      onKeyDown={
                        seekable
                          ? (e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                onSeek(row.offsetSeconds as number);
                              }
                            }
                          : undefined
                      }
                    >
                      {transcriptParts(row.content, names).map((part, index) => part.correct
                        ? <React.Fragment key={index}><span className={s.heardWrong}>{part.text}</span><span className={s.heardRight}>{part.correct}</span></React.Fragment>
                        : part.text)}
                    </span>
                    {gap}
                  </React.Fragment>
                );
              })}
            </p>
          </div>
        ))}
      </div>
      <p className={s.panelFoot}>{t('replay.machineNote')}</p>
    </div>
  );
}

/** 参与者信息面板 */
function InfoPanel({
  meeting,
  recording,
  preferences,
  actions,
}: {
  preferences?: React.ReactNode;
  actions?: React.ReactNode;
  meeting: ReplayData['meeting'];
  recording: ReplayData['recording'];
}) {
  const { t } = useI18n();
  if (!meeting) return null;
  return (
    <div className={s.scroll + ' ' + s.infoBody}>
      {preferences}
      <div className={s.infoTitle}>
        <h3 className={s.infoLabel}>{t('replay.meetingTitle')}</h3>
        <p className={s.infoValue}>{meeting.title || meeting.roomName}</p>
      </div>
      {meeting.description && (
        <div className={s.infoRow}>
          <h3 className={s.infoLabel}>{t('replay.meetingDescription')}</h3>
          <p className={s.infoValue}>{meeting.description}</p>
        </div>
      )}
      <div className={s.infoFacts}>
        {meeting.actualStartedAt && (
          <div className={s.infoRow}>
            <h3 className={s.infoLabel}><CalendarDays size={15} aria-hidden />{t('replay.startTime')}</h3>
            <p className={s.infoValue}>{new Date(meeting.actualStartedAt).toLocaleString()}</p>
          </div>
        )}
        {meeting.actualDurationMinutes && (
          <div className={s.infoRow}>
            <h3 className={s.infoLabel}><Clock size={15} aria-hidden />{t('replay.meetingDuration')}</h3>
            <p className={s.infoValue}>{t('replay.minutes', { n: meeting.actualDurationMinutes })}</p>
          </div>
        )}
        {recording.durationSeconds && (
          <div className={s.infoRow}>
            <h3 className={s.infoLabel}><Timer size={15} aria-hidden />{t('replay.recordingDuration')}</h3>
            <p className={s.infoValue}>{fmtTime(recording.durationSeconds)}</p>
          </div>
        )}
        {meeting.createdBy && (
          <div className={s.infoRow}>
            <h3 className={s.infoLabel}><UserRound size={15} aria-hidden />{t('replay.host')}</h3>
            <p className={s.infoValue}>{meeting.createdBy.fullName || meeting.createdBy.username}</p>
          </div>
        )}
      </div>
      {actions && <div className={s.replayContextActions}>{actions}</div>}
      <div className={s.infoRow}>
        <h3 className={s.infoLabel}>
          {t('replay.participants')} ({meeting.participants.length})
        </h3>
        <div className={s.people}>
          {meeting.participants.map((p) => (
            <div key={p.id} className={s.personRow}>
              <Avatar name={p.displayName} className={s.personAvatar} />
              <div>
                <div className={s.personName}>{p.displayName}</div>
                {p.durationSeconds && (
                  <div className={s.personMeta}>{t('replay.online', { time: fmtTime(p.durationSeconds) })}</div>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/* ─── Main Page ──────────────────────────────────────────── */
function ReplayStill({ recordingKey, shot, title, speaker, excerpt, children }: {
  recordingKey: string; shot: ShareShot; title: string; speaker?: string; excerpt?: string; children: React.ReactNode;
}) {
  const status = useShotCache(shot, [], recordingKey);
  const [failed, setFailed] = useState(false);
  return (
    <div className={s.shotFrame}>
      {status === 'ready' && !failed ? (
        <>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img className={s.shot} src={shot.url} alt="" onError={() => setFailed(true)} />
          {children}
        </>
      ) : (
        <div className={s.notesStage}>
          <ReplayBrief title={title} speaker={speaker} excerpt={excerpt}>{children}</ReplayBrief>
        </div>
      )}
    </div>
  );
}

export default function ReplayPage() {
  const params = useParams();
  /** Set when opened by an AI Write's short address, which names the recording and the write */
  const link = useContext(ReplayLinkContext);
  const id = link?.recordingKey ?? (params?.id as string);
  const { t, locale } = useI18n();
  useStoredTheme();
  useAnnounceReplayInMeeting();

  const [data, setData] = useState<ReplayData | null>(null);
  const spokenLines = React.useMemo(() => timedLines(data?.meeting?.transcripts ?? []), [data?.meeting?.transcripts]);
  const segmentTitleRevision = useRef(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  /** Signed in but not allowed yet: ask the host (Protected) or attendees only (Private). */
  const [blocked, setBlocked] = useState<RecordingBlocked | null>(null);
  const [currentTime, setCurrentTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [infoView, setInfoView] = useState<'info' | null>(null);
  const infoDialog = useRef<HTMLDialogElement>(null);
  const [transcribeRequest, requestTranscript] = useState(0);
  useEffect(() => {
    if (infoView && !infoDialog.current?.open) infoDialog.current?.showModal();
  }, [infoView]);
  const [pendingTab, setPendingTab] = useState<boolean>();
  const [tabError, setTabError] = useState(false);
  const [sharedWritingId, setSharedWritingId] = useState<string | undefined>(link?.writingId);
  const [sharedWritingView, setSharedWritingView] = useState<WritingReplayView | undefined>(link?.view);
  useEffect(() => {
    if (link) return;
    setSharedWritingId(replayWritingId(window.location.search));
    setSharedWritingView(replayWritingView(window.location.search));
  }, [id, link]);
  /** This page's own address, to come back to after signing in */
  const ownPath = useCallback(() => {
    const path = link ? aiWriterPath(link.code, link.view)
    : /^\/AIWriter\//.test(window.location.pathname) ? window.location.pathname + window.location.search
      : recordingReplayPath(id, replayWritingId(window.location.search), replayWritingView(window.location.search));
    return new URLSearchParams(window.location.search).get('play') === '1' && !path.includes('play=1')
      ? path + (path.includes('?') ? '&' : '?') + 'play=1' : path;
  }, [id, link]);
  const signIn = () => { window.location.href = `/?next=${encodeURIComponent(ownPath())}`; };
  const [reloadKey, setReloadKey] = useState(0);
  const [sessionOn, setSessionOn] = useState(false);
  const [panelVisible, setPanelVisible] = useState(true);
  const [panelWidth, setPanelWidth] = useState<number>();
  const [captionsOpen, setCaptionsOpen] = useState(true);
  const [writingPlayback, setSmartPlay] = useState<{ writingId: string; presentation: MeetingPresentation; autoPlay: boolean; type?: string } | null>(null);
  const smartPlay = writingPlayback;
  const [editionTitle, setEditionTitle] = useState<string>();
  const playSelectedWrite = useRef<SmartPlayControls | null>(null);
  const [correctedNames, setCorrectedNames] = useState<readonly ShownName[]>([]);
  const showCorrectedNames = useCallback((names: ShownName[]) =>
    setCorrectedNames(current => JSON.stringify(current) === JSON.stringify(names) ? current : names), []);
  const selectedWriteId = useRef<string | null>(null);
  const selectedWriteType = useRef<string | undefined>(undefined);
  const [chartHost, setChartHost] = useState<HTMLDivElement | null>(null);
  const [playbackHost, setPlaybackHost] = useState<HTMLDivElement | null>(null);
  const [annotationHost, setAnnotationHost] = useState<HTMLDivElement | null>(null);
  const [annotationPanelHost, setAnnotationPanelHost] = useState<HTMLDivElement | null>(null);
  const [annotationTimelineHost, setAnnotationTimelineHost] = useState<HTMLDivElement | null>(null);
  const [scriptHost, setScriptHost] = useState<HTMLDivElement | null>(null);
  const [fullscreen, setFullscreen] = useState<'native' | 'fallback' | null>(null);
  const [meetingDialog, setMeetingDialog] = useState<'edit' | 'link' | null>(null);
  const [regenerateTranscript, setRegenerateTranscript] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  // AI Taking Notes opens on the meeting timeline. The viewer can switch to the presentation.
  const [stageMode, setStageMode] = useState<NotesStageMode>('timeline');
  const [failedLiveDocReplay, setFailedLiveDocReplay] = useState<LiveDocReplayInfo['recordingId'] | null>(null);
  const onLiveDocFailure = useCallback((recordingId: number) => setFailedLiveDocReplay(recordingId), []);
  const [presentation, setPresentation] = useState<PresentationState>(NO_PRESENTATION);
  const [regenerating, setRegenerating] = useState(false);
  const langFlyoutRef = useRef<HTMLDivElement>(null);
  const [pilotSetupOpen, setPilotSetupOpen] = useState(false);
  const [pilotAutoOpen, setPilotAutoOpen] = useState(false);
  const { setup: pilotSetup, refresh: refreshPilot } = useEadPilotSetup(sessionOn && !sharedWritingView);
  const pilotButton = useRef<HTMLButtonElement>(null);
  const [avatarMenuOpen, setAvatarMenuOpen] = useState(false);
  const [userInfo, setUserInfo] = useState<{ displayName: string; avatarUrl?: string; email?: string } | null>(
    null,
  );
  const [profileOpen, setProfileOpen] = useState(false);
  const profileToken = sessionOn && profileOpen ? getKloudSessionBearer() : null;
  const { openDesktopEntry, desktopLaunchModal } = useDesktopAppLaunch();

  const videoRef = useRef<HTMLVideoElement>(null);
  const restoreMedia = useRef<{ url: string; seconds: number; rate: number; playing: boolean }>();
  const pageRef = useRef<HTMLDivElement>(null);
  const avatarMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const initialSession = getKloudSessionBearer();
    // Refresh recording permissions when another tab signs in, signs out or changes accounts.
    function syncAccount() {
      if (getKloudSessionBearer() !== initialSession) window.location.reload();
    }
    window.addEventListener('storage', syncAccount);
    window.addEventListener(KLOUD_AUTH_CHANGED, syncAccount);
    try {
      const stored = localStorage.getItem('kloudUser') || sessionStorage.getItem('kloudUser');
      if (stored) {
        const u = JSON.parse(stored);
        if (u?.displayName || u?.username) {
          setUserInfo({ displayName: u.displayName || u.username, avatarUrl: u.avatarUrl, email: u.email });
        }
      }
    } catch {
      /* ignore */
    }
    return () => {
      window.removeEventListener('storage', syncAccount);
      window.removeEventListener(KLOUD_AUTH_CHANGED, syncAccount);
    };
  }, []);

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (langFlyoutRef.current?.contains(event.target as Node)) return;
      if (avatarMenuRef.current && !avatarMenuRef.current.contains(event.target as Node)) {
        setAvatarMenuOpen(false);
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // 加载聚合数据
  useEffect(() => {
    if (!id) return;
    let redirected = false;
    (async () => {
      try {
        const titleRevision = segmentTitleRevision.current;
        // 从 localStorage 读取 token（和 Dashboard 一致）
        const res = await fetch(`/api/recordings/${encodeURIComponent(id)}/summary`, {
          headers: authHeaders(),
          cache: 'no-store',
        });
        if (res.status === 401) {
          redirected = true;
          try {
            localStorage.removeItem('kloudUser');
            sessionStorage.removeItem('kloudUser');
          } catch {
            /* ignore */
          }
          window.location.href = `/?next=${encodeURIComponent(ownPath())}`;
          return;
        }
        if (res.status === 403) {
          const why = parseRecordingBlocked(await res.json().catch(() => null));
          if (why) setBlocked(why);
          else setError(t('replay.noAccess'));
          return;
        }
        if (!res.ok) {
          const d = await res.json();
          setError(d.error || t('replay.loadFailed'));
          return;
        }
        const d: ReplayData = await res.json();
        const authenticated = d.recording.signedIn ?? Boolean(getKloudSessionBearer());
        setSessionOn(authenticated);
        if (!authenticated) setUserInfo(null);
        setData(current => current?.recording.id === d.recording.id && current.recording.segmentNumber &&
          titleRevision !== segmentTitleRevision.current
          ? { ...d, recording: { ...d.recording, segmentTitle: current.recording.segmentTitle } }
          : d);
      } catch (e: any) {
        setError(e.message || t('replay.networkError'));
      } finally {
        if (!redirected) setLoading(false);
      }
    })();
  }, [id, t, reloadKey, ownPath]);

  const mediaId = data?.recording.id;
  useEffect(() => {
    if (!id || !mediaId) return;
    const renewal = watchMediaExpiry(async signal => {
      const response = await fetch(`/api/recordings/${encodeURIComponent(id)}/summary?media=1`, {
        cache: 'no-store', headers: authHeaders(), signal,
      });
      if (signal.aborted) return false;
      if ([401, 403, 404].includes(response.status)) {
        setData(null);
        setError(t('replay.noAccess'));
        return false;
      }
      if (!response.ok) return false;
      const { recording } = await response.json() as ReplayData;
      if (signal.aborted || recording?.id !== mediaId || !recording.streamUrl) return false;
      const { streamUrl, shots, livedoc } = recording;
      const video = videoRef.current;
      if (video && video.getAttribute('src') !== streamUrl) {
        restoreMedia.current = { url: streamUrl, seconds: video.currentTime, rate: video.playbackRate,
          playing: !video.paused && !video.ended };
      }
      setData(prev => prev?.recording.id === mediaId
        ? { ...prev, recording: { ...prev.recording, streamUrl, shots, livedoc } } : prev);
      return true;
    }, () => !document.hidden || videoRef.current?.paused === false);
    document.addEventListener('visibilitychange', renewal.check);
    window.addEventListener('pageshow', renewal.check);
    window.addEventListener('focus', renewal.check);
    return () => {
      renewal.stop();
      document.removeEventListener('visibilitychange', renewal.check);
      window.removeEventListener('pageshow', renewal.check);
      window.removeEventListener('focus', renewal.check);
    };
  }, [id, mediaId, t]);

  const handleTranscribeDone = useCallback(() => {
    setRegenerateTranscript(false);
    setReloadKey((k) => k + 1);
    requestTranscript(0);
  }, []);

  // The presentation arrives with the page; while one is being made, ask again until it is done.
  const loadedPresentation = data?.recording.presentation;
  useEffect(() => {
    if (loadedPresentation) setPresentation(loadedPresentation);
  }, [loadedPresentation]);
  const presentationStatus = presentation.status;
  useEffect(() => {
    if (!id || presentationStatus !== 'GENERATING') return;
    let stopped = false;
    const timer = setInterval(async () => {
      try {
        const res = await fetch(`/api/recordings/${encodeURIComponent(id)}/presentation`, {
          headers: authHeaders(),
          cache: 'no-store',
        });
        if (!res.ok || stopped) return;
        const next = ((await res.json()) as { presentation?: PresentationState }).presentation;
        if (!next || stopped || next.status === 'GENERATING') return;
        setPresentation(next);
        setRegenerating(false);
        // The summary and chapters were written with it: show them too.
        if (next.status === 'READY') setReloadKey((k) => k + 1);
      } catch {
        /* try again on the next tick */
      }
    }, 4000);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [id, presentationStatus]);

  const regeneratePresentation = useCallback(async () => {
    if (!id) return;
    setRegenerating(true);
    try {
      const res = await fetch(`/api/recordings/${encodeURIComponent(id)}/presentation`, {
        method: 'POST',
        headers: authHeaders(),
      });
      if (!res.ok) throw new Error(String(res.status));
      setPresentation({ status: 'GENERATING', content: null });
      setStageMode('presentation');
    } catch {
      setRegenerating(false);
    }
  }, [id]);

  const pauseClock = useCallback(() => {
    videoRef.current?.pause();
  }, []);

  const resumeClock = useCallback(() => {
    const media = videoRef.current;
    if (!media) return;
    void media.play().catch(() => undefined);
  }, []);

  useEffect(() => {
    const onFullscreenChange = () => {
      setFullscreen((current) => pageRef.current && document.fullscreenElement === pageRef.current
        ? 'native' : current === 'native' ? null : current);
    };
    document.addEventListener('fullscreenchange', onFullscreenChange);
    return () => document.removeEventListener('fullscreenchange', onFullscreenChange);
  }, []);

  useEffect(() => {
    if (fullscreen !== 'fallback') return;
    const onEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setFullscreen(null);
    };
    document.addEventListener('keydown', onEscape);
    return () => document.removeEventListener('keydown', onEscape);
  }, [fullscreen]);

  const enterFullscreen = () => {
    const page = pageRef.current;
    if (!page || fullscreen) return;
    if (document.fullscreenEnabled && page.requestFullscreen) {
      void page.requestFullscreen().catch(() => setFullscreen('fallback'));
    } else {
      setFullscreen('fallback');
    }
  };

  // AI Play opens at its largest the first time it is started. Whoever leaves full screen keeps the
  // smaller view when they pause and resume. Narrow windows, where the panel sits below, play in place.
  const openedLarge = useRef(false);
  const playLarge = () => {
    if (openedLarge.current || !window.matchMedia('(min-width: 961px)').matches) return;
    openedLarge.current = true;
    enterFullscreen();
  };

  const toggleFullscreen = () => {
    if (fullscreen === 'native') void document.exitFullscreen().catch(() => undefined);
    else if (fullscreen === 'fallback') setFullscreen(null);
    else enterFullscreen();
  };

  const selectWritingPlayback = useCallback((writingId: string | null, recap: MeetingPresentation | null, headerTitle?: string, type?: string) => {
    setEditionTitle(headerTitle);
    selectedWriteType.current = type;
    if (selectedWriteId.current === writingId) {
      if (recap) setSmartPlay(previous => previous && (previous.presentation !== recap || previous.type !== type)
        ? { ...previous, presentation: recap, type } : previous);
      return;
    }
    selectedWriteId.current = writingId;
    if (writingId && recap) {
      pauseClock();
      setSmartPlay({ writingId, presentation: recap, autoPlay: false, type });
    } else {
      setSmartPlay(null);
    }
  }, [pauseClock]);

  const seekTo = useCallback((secs: number) => {
    const resume = playSelectedWrite.current?.playing();
    setSmartPlay(null);
    const media = videoRef.current;
    if (!media) return;
    media.currentTime = secs;
    // Native seeks already preserve pause. Transfer intent only when
    // moving from AI narration to the original recording.
    if (resume) void media.play().catch(() => undefined);
    else if (resume === false) media.pause();
  }, []);

  // A corrected person has the right name all over this replay. What was heard stays as it is.
  // Kept stable between renders: AI Play works from these lists.
  const savedTranscripts = data?.meeting?.transcripts;
  const savedParticipants = data?.meeting?.participants;
  const transcripts = useMemo(() => (savedTranscripts ?? []).map(row => {
    const speakerName = shownSpeaker(row.speakerName, row.speakerKey, correctedNames);
    return speakerName === row.speakerName ? row : { ...row, speakerName };
  }), [savedTranscripts, correctedNames]);
  const participants = useMemo(() => (savedParticipants ?? []).map(person => {
    const displayName = shownSpeaker(person.displayName, person.member ? 'member:' + person.member.id : undefined, correctedNames);
    return displayName === person.displayName ? person : { ...person, displayName };
  }), [savedParticipants, correctedNames]);

  /* ── Loading ── */
  if (loading) {
    return (
      <div className={s.center}>
        <div className={s.spinner} />
        <p className={s.muted}>{t('replay.loading')}</p>
      </div>
    );
  }

  /* ── Error ── */
  if (blocked) {
    return (
      <div className={s.center}>
        <RecordingAccessBlocked recordingKey={id} blocked={blocked} returnPath={ownPath()} />
      </div>
    );
  }

  if (error || !data?.recording.streamUrl) {
    return (
      <div className={s.center}>
        <div className={s.notice}>
          <span className={s.emptyIcon} aria-hidden="true">
            <ClockGlyph />
          </span>
          <h1 className={s.emptyTitle}>{t('replay.notReady')}</h1>
          <p className={s.muted}>{error || t('replay.processing')}</p>
          <Link href="/" className={s.primaryBtn}>
            {t('replay.back')}
          </Link>
        </div>
      </div>
    );
  }

  const { recording, meeting } = data;
  const summaryItems = meeting?.summaryItems || [];
  const replayTitle = recording.segmentNumber
    ? recording.segmentTitle || t('dash.segmentTitle', { n: recording.segmentNumber }) : undefined;
  const meetingTitle = meeting?.title || meeting?.roomName || t('replay.loading');
  const displayTitle = replayTitle || meetingTitle;
  const playbackTitle = smartPlay && editionTitle ? editionTitle : displayTitle;

  const hasTranscripts = transcripts.some((tr) => (tr.content || '').trim().length > 0);
  const sttStatus = recording.transcribe?.status ?? null;
  const transcriptRunning = isSttActive(sttStatus);
  const canAskTranscribe = recording.canTranscribe === true || recording.canManage || sessionOn;

  function secsToHMS(secs: number): string {
    const h = Math.floor(secs / 3600);
    const m = Math.floor((secs % 3600) / 60);
    const sec = Math.floor(secs % 60);
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
  }

  const realChapters: ChapterCard[] = summaryItems.map((item, idx) => {
    const startSec = offsetToSecs(item.timeOffset);
    const nextItem = summaryItems[idx + 1];
    const endSec = nextItem
      ? offsetToSecs(nextItem.timeOffset)
      : (recording.durationSeconds ?? startSec + 300);
    const speaker = (item.speaker || '').trim() || dominantSpeaker(transcripts, startSec, endSec);
    return {
      id: item.id,
      startSec,
      endSec,
      timeRange: `${item.timeOffset}-${secsToHMS(endSec)}`,
      speaker,
      topic: item.title,
    };
  });

  // Tones in order of appearance: participants first, then anyone else heard in the transcript
  const avatarTones: Record<string, number> = {};
  for (const name of [...participants.map((p) => p.displayName), ...transcripts.map((row) => row.speakerName)]) {
    if (name && avatarTones[name] === undefined) avatarTones[name] = Object.keys(avatarTones).length % TONE_COUNT;
  }

  function speakerSegments(rows: readonly Transcript[]): SpeakerSegment[] {
    const bySpeaker = new Map<string, SpeakerSegment>();
    for (const row of rows) {
      if (row.offsetSeconds == null || !row.speakerName.trim() || !row.content.trim()) continue;
      const key = row.speakerKey ?? row.speakerName;
      let lane = bySpeaker.get(key);
      if (!lane) {
        lane = { key, name: row.speakerName, color: speakerColor(row.speakerName, avatarTones), segments: [] };
        bySpeaker.set(key, lane);
      }
      lane.segments.push([row.offsetSeconds, row.offsetSeconds + talkSeconds(row.content)]);
    }
    return [...bySpeaker.values()];
  }

  const realDuration =
    recording.durationSeconds ??
    (transcripts.length ? Math.max(...transcripts.map((row) => row.offsetSeconds ?? 0)) + 60 : 300);

  // Board 34: under the stage it is always the meeting itself, also while AI Play runs.
  const meetingSpeakers = speakerSegments(transcripts);
  const realSpeakerSegments = smartPlay ? [] : meetingSpeakers;

  const notesOnly = !!recording.notesOnly;
  const notesReplay = recording.hasMedia === false;
  const notesPlayback = notesOnly || notesReplay;
  const scene = sceneAt(recording.scenes, currentTime);
  const canManage = recording.canManage === true;
  // AI Taking Notes: the host and managers always have the Transcript tab; the Meeting info
  // switch decides only whether other viewers see it.
  const viewersSeeTranscript = !notesOnly || recording.transcriptTab === true;
  const showTranscript = viewersSeeTranscript || canManage;
  const canEditWriting = canManage || recording.canEditWriting === true;

  async function changeTranscriptTab(enabled: boolean) {
    setPendingTab(enabled);
    setTabError(false);
    try {
      const response = await fetch(`/api/recordings/${encodeURIComponent(id)}`, {
        method: 'PATCH', headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ action: 'transcript-tab', enabled }),
      });
      if (!response.ok) throw new Error();
      setData(previous => previous && previous.recording.id === recording.id
        ? { ...previous, recording: { ...previous.recording, transcriptTab: enabled } } : previous);
    } catch {
      setTabError(true);
    } finally {
      setPendingTab(undefined);
    }
  }

  const avatarPhotos: Record<string, string> = Object.fromEntries(
    participants
      .filter((p) => p.member?.avatarUrl)
      .map((p) => [p.displayName, p.member!.avatarUrl as string]),
  );
  const metaWhen = meeting?.actualStartedAt
    ? new Date(meeting.actualStartedAt).toLocaleString(locale, {
        ...(new Date(meeting.actualStartedAt).getFullYear() !== new Date().getFullYear()
          ? { year: 'numeric' as const }
          : {}),
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      })
    : '';
  const recordedSeconds = recording.playableSeconds ?? recording.durationSeconds;
  const metaLength = recordedSeconds
    ? fmtTime(recordedSeconds)
    : meeting?.actualDurationMinutes ? t('replay.minutes', { n: meeting.actualDurationMinutes }) : '';
  const viewPath = recordingReplayPath(recording.shareKey || id);
  const showPanel = panelVisible;
  const linkedLiveDoc = recording.livedoc ?? null;
  const livedoc = linkedLiveDoc && linkedLiveDoc.recordingId !== failedLiveDocReplay
    && (notesPlayback || currentTime * 1000 + linkedLiveDoc.offsetMs >= 0) ? linkedLiveDoc : null;
  const showLiveDocStage = notesPlayback || (!!livedoc && (!scene || scene.kind === 'document'));
  // AI Taking Notes keeps no media: whatever the option was, a recording without media is notes only.
  const recordingType = t(notesOnly || recording.hasMedia === false ? 'toolbar.recordingMode.ai_notes' : 'toolbar.recordingMode.full');
  // Preview the first topic without seeking the meeting or skipping its opening remarks.
  const poster = !playing && currentTime === 0 && !livedoc
    ? representativeShot(recording.shots ?? [], 0, Math.min(realChapters[0]?.endSec ?? 60, 90) * 1000)
    : undefined;
  const noteShot = poster ?? (showLiveDocStage ? null : shotAt(recording.shots ?? [], currentTime * 1000));
  const notesMode = stageMode;
  const presenting = notesPlayback && notesMode === 'presentation';
  /** The presentation's own control bar is up, and carries the player buttons */
  const presentationReady = presentation.status === 'READY' && !!presentation.content?.slides.length;
  const showCaptionOverlay = !presenting && hasTranscripts;
  const passage = captionAt(spokenLines, currentTime);
  const topic = realChapters.find(ch => currentTime >= ch.startSec && currentTime < ch.endSec)?.topic || displayTitle;
  const excerpt = passage.quiet ? undefined : passage.current?.content;
  // SmartCam: whoever is speaking now (from the transcript)
  const speakingNow = realSpeakerSegments.find((sp) =>
    sp.segments.some(([a, b]) => currentTime >= a && currentTime < b),
  );
  const replaySpeaker = speakingNow
    ? { name: speakingNow.name, photo: avatarPhotos[speakingNow.name], color: speakingNow.color }
    : null;

  const playerButtons = (
    <>
      {!smartPlay && notesPlayback && !presenting && (
        <button type="button" className={s.presentSwitch} aria-label={t('replay.present.modePresentation')}
          title={t('replay.present.modePresentation')} onClick={() => setStageMode('presentation')}>
          <SparkIcon size={14} /><span>{t('replay.present.modePresentation')}</span><span aria-hidden="true">AI</span>
        </button>
      )}
      {(smartPlay || showCaptionOverlay) && (
        <button type="button" className={s.replayControl} aria-pressed={captionsOpen}
          aria-label={t('replay.closedCaptions')}
          title={t(captionsOpen ? 'replay.captionCollapse' : 'replay.captionExpand')}
          onClick={() => setCaptionsOpen((visible) => !visible)}
        ><CaptionIcon enabled={captionsOpen} /></button>
      )}
      <button type="button" className={s.replayControl}
        aria-label={t(fullscreen ? 'replay.exitFullscreen' : 'replay.enterFullscreen')}
        title={t(fullscreen ? 'replay.exitFullscreen' : 'replay.enterFullscreen')}
        onClick={toggleFullscreen}
      >
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor"
          strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d={fullscreen ? 'M9 3v6H3m12-6v6h6M3 15h6v6m12-6h-6v6' : 'M9 3H3v6M15 3h6v6M3 15v6h6M21 15v6h-6'} />
        </svg>
      </button>
      {meeting && (
        <button type="button" className={s.replayControl}
          aria-pressed={!fullscreen && panelVisible}
          aria-label={t(!fullscreen && panelVisible ? 'replay.hidePanel' : 'replay.showPanel')}
          title={t(!fullscreen && panelVisible ? 'replay.hidePanel' : 'replay.showPanel')}
          onClick={() => {
            if (fullscreen) {
              setPanelVisible(true);
              toggleFullscreen();
            } else {
              setPanelVisible((visible) => !visible);
            }
          }}
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor"
            strokeWidth="2" strokeLinejoin="round" aria-hidden="true">
            <rect x="3" y="4" width="18" height="16" rx="2" />
            <path d="M15 4v16" />
            {!fullscreen && panelVisible && <path d="M15 5h5v14h-5z" fill="currentColor" stroke="none" />}
          </svg>
        </button>
      )}
    </>
  );

  const pilotPlanName = pilotSetup?.status === 'connected' ? pilotSetup.plan?.name : undefined;
  const regenerateAction = canManage && recording.hasMedia !== false && (
    <button type="button" className={s.replayBtn} disabled={regenerateTranscript || transcriptRunning}
      onClick={() => { setInfoView(null); setRegenerateTranscript(true); }}><RefreshCw size={16} aria-hidden /><span>{t('replay.regenerateVoice')}</span></button>
  );

  const meetingSeconds = recording.playableSeconds ?? meetingLengthSeconds(meeting?.actualDurationMinutes, recording.durationSeconds, transcripts);
  if (sharedWritingId && sharedWritingView === 'video') return <SharedVideoView recordingKey={id} writingId={sharedWritingId} />;
  if (sharedWritingId && sharedWritingView) {
    return <SharedWritingView recordingKey={id} writingId={sharedWritingId} view={sharedWritingView}
      shots={recording.shots ?? []} transcript={transcripts} meetingSeconds={meetingSeconds} meetingId={meeting?.id ?? null} liveDoc={linkedLiveDoc}
      viewerName={userInfo?.displayName ?? ''} canManage={canEditWriting} members={participants}
      scenes={recording.scenes} visualVideoUrl={!notesPlayback ? recording.streamUrl ?? undefined : undefined} />;
  }

  return (
    <AvatarContext.Provider value={{ photos: avatarPhotos, tones: avatarTones }}>
    <div ref={pageRef} className={s.page} data-fullscreen={fullscreen ?? undefined}>
      {/* Dark theme: the same drifting light as the home page (.km-night-drift in globals.css) */}
      <div className={`${s.nightBackdrop} km-night-drift`} aria-hidden="true" />
      {/* ── Header ── */}
      <header className={s.header}>
        <Link href="/" className={s.backBtn} aria-label={t('replay.back')} title={t('replay.back')}>
          <Chevron dir="left" />
        </Link>
        <div className={s.titleBlock}>
          <h1 className={s.title} title={playbackTitle} lang={smartPlay && editionTitle ? smartPlay.presentation.language : undefined}>{playbackTitle}</h1>
          {/* The summary line opens Meeting info (board 31); it used to be only in the avatar menu. */}
          <button type="button" className={`${s.titleMeta} ${s.titleMetaBtn}`} disabled={!meeting}
            onClick={() => setInfoView('info')} title={t('replay.meetingInfo')} aria-label={t('replay.meetingInfo')}>
            <span className={s.recordingType}>{recordingType}</span>
            {(metaWhen || metaLength || participants.length > 0) && (
              <span className={s.recordingMeta}>{[metaWhen, metaLength,
                participants.length > 0 ? t('replay.peopleCount', { n: participants.length }) : ''].filter(Boolean).join(' · ')}</span>
            )}
            {meeting && <Info size={13} className={s.titleMetaInfo} aria-hidden="true" />}
          </button>
        </div>
        <div className={s.annotationHost} ref={setAnnotationHost} />
        <div className={s.headerRight}>
          {/* Help */}
          <button
            type="button"
            className={s.iconBtn}
            onClick={() => setHelpOpen(true)}
            aria-label={t('nav.help')}
            title={t('nav.help')}
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
              <circle cx="12" cy="12" r="9" />
              <path d="M9.6 9.3a2.5 2.5 0 014.8 1c0 1.7-2.4 2.2-2.4 3.7" />
              <line x1="12" y1="17.2" x2="12.01" y2="17.2" />
            </svg>
          </button>

          {sessionOn && <button ref={pilotButton} type="button" className={`${s.iconBtn} ${s.eadPlanButton}`}
            aria-haspopup="dialog" title={t('eadPilot.setup')}
            aria-label={[pilotPlanName, t(`eadPilot.status.${pilotSetup?.status ?? 'checking'}`), t('eadPilot.setup')].filter(Boolean).join(' · ')}
            onClick={() => setPilotSetupOpen(true)}>
            <i className={s.pilotDot} data-state={pilotSetup?.status ?? 'checking'} aria-hidden="true" />
            <span>{pilotPlanName ? `Kloud Pilot · ${pilotPlanName}` : 'Kloud Pilot'}</span>
            <ChevronDown size={12} aria-hidden="true" />
          </button>}

          {!sessionOn && <button type="button" className={s.primaryBtn} onClick={signIn}>{t('nav.signIn')}</button>}
          {/* Avatar menu: the same account menu as the home page (board 31); signed out, language and sign-in only. */}
          {sessionOn ? <UserAvatarMenu
            user={userInfo ?? { displayName: '' }}
            onMeetingInfo={meeting ? () => setInfoView('info') : undefined}
            onEditMeeting={canManage && meeting ? () => setMeetingDialog('edit') : undefined}
            onOpenProfile={() => setProfileOpen(true)}
            onOpenDesktopApp={() => openDesktopEntry('outsideMeeting')}
            showLanguage
            onOpenPilotSetup={() => setPilotSetupOpen(true)}
            onOpenPilot={() => { setPilotAutoOpen(true); setPilotSetupOpen(true); }}
            onSignOut={() => {
              try {
                localStorage.removeItem('kloudUser');
                sessionStorage.removeItem('kloudUser');
              } catch {
                /* ignore */
              }
              window.location.href = `/?next=${encodeURIComponent(ownPath())}`;
            }}
          /> : <div className={s.menuAnchor} ref={avatarMenuRef}>
            <button
              type="button"
              className={s.iconBtn}
              onClick={() => setAvatarMenuOpen(!avatarMenuOpen)}
              aria-haspopup="menu"
              aria-expanded={avatarMenuOpen}
              aria-label={t('nav.userMenu')}
              title={t('nav.userMenu')}
            >
              <Globe size={16} aria-hidden="true" />
            </button>
            {avatarMenuOpen && (
              <div className={s.menu} role="menu">
                <AvatarLanguageMenu menuStyles={s} flyoutRef={langFlyoutRef} closeMenu={() => setAvatarMenuOpen(false)} />
                <button type="button" role="menuitem" className={s.menuItem} onClick={signIn}>
                  {t('nav.signIn')}
                </button>
              </div>
            )}
          </div>}
        </div>
      </header>

      {/* Host: people asking to watch (Protected meetings) */}
      {recording.canManage && !fullscreen && (
        <div style={{ flex: 'none', width: '100%', maxWidth: 1600, margin: '12px auto 0', padding: '0 20px' }}>
          <RecordingRequestsBar recordingKey={id} />
        </div>
      )}

      {/* ── Main: watch on the left, read on the right ── */}
      <main className={showPanel ? s.layout : `${s.layout} ${s.layoutWide}`} style={replayPaneStyle(panelWidth)}>
        <section className={s.stage} data-writing={!!smartPlay || undefined}>
          <div className={s.videoCard} data-fullscreen={fullscreen ?? undefined}>
            {smartPlay && (
              <SmartPlay playRef={playSelectedWrite} onPlayPressed={playLarge} onJump={seekTo} annotationHost={annotationHost} annotationPanelHost={annotationPanelHost} annotationTimelineHost={annotationTimelineHost} key={`${id}:${smartPlay.writingId}`} recordingKey={id} writingId={smartPlay.writingId} writingType={smartPlay.type}
                presentation={smartPlay.presentation} members={participants} shots={recording.shots ?? []} transcript={transcripts} liveDoc={linkedLiveDoc}
                viewerName={userInfo?.displayName || ''} scriptHost={scriptHost}
                captionsOpen={captionsOpen} autoPlay={smartPlay.autoPlay} chartHost={chartHost} playbackHost={playbackHost}
                renderSpeakerChart={source => (
                  <StageViews speakers={meetingSpeakers} duration={realDuration} onSeek={seekTo} source={source} />
                )}
                scenes={recording.scenes} visualVideoUrl={recording.hasMedia !== false && !notesOnly ? recording.streamUrl ?? undefined : undefined}>
                {playerButtons}
              </SmartPlay>
            )}
            {!smartPlay && showLiveDocStage && !noteShot && !presenting && (
              <LiveDocReplayStage
                key={linkedLiveDoc?.recordingId ?? id}
                info={livedoc}
                onFailure={onLiveDocFailure}
                mediaRef={videoRef}
                viewerName={userInfo?.displayName || ''}
                voiceTitle={topic}
                recordingKey={id}
                voiceText={excerpt}
                voiceName={passage.quiet ? undefined : passage.current?.speakerName || replaySpeaker?.name}
                boxClass={s.notesStage}
                shots={recording.shots ?? []}
                coverWithShots={notesPlayback}
              >
                {!playing && <ReplayPlayButton onPlay={resumeClock} />}
              </LiveDocReplayStage>
            )}
            {!smartPlay && noteShot && !presenting && (
              <ReplayStill key={noteShot.url} recordingKey={id} shot={noteShot} title={topic}
                speaker={passage.quiet ? undefined : passage.current?.speakerName} excerpt={excerpt}>
                {!playing && <ReplayPlayButton onPlay={resumeClock} />}
              </ReplayStill>
            )}
            {!smartPlay && presenting && (
              <div className={s.notesReplay}>
                <NotesReplayStage
                  meetingTitle={displayTitle}
                  segmentTitle={recording.segmentTitle}
                  meetingMeta={[metaWhen, metaLength].filter(Boolean).join(' · ')}
                  presentation={presentation}
                  transcripts={transcripts}
                  sections={realChapters.map((ch) => ({ title: ch.topic, startSec: ch.startSec, endSec: ch.endSec }))}
                  durationSeconds={realDuration}
                  currentTime={currentTime}
                  playing={playing}
                  mode={notesMode}
                  onModeChange={setStageMode}
                  onSeek={seekTo}
                  onPauseClock={pauseClock}
                  canManage={canManage}
                  regenerating={regenerating}
                  onRegenerate={regeneratePresentation}
                  speakerColor={(name) => speakerColor(name, avatarTones)}
                  hostControls={presentationReady ? playerButtons : undefined}
                />
              </div>
            )}
            <video
              ref={videoRef}
              src={recording.streamUrl!}
              playsInline
              disablePictureInPicture={notesReplay}
              className={smartPlay || presenting || showLiveDocStage || noteShot ? s.notesClock : s.video}
              onLoadedMetadata={(e) => {
                const saved = restoreMedia.current;
                const el = e.currentTarget;
                if (saved && saved.url === el.getAttribute('src')) {
                  restoreMedia.current = undefined;
                  el.currentTime = Math.min(saved.seconds, el.duration || saved.seconds);
                  el.playbackRate = saved.rate;
                  if (saved.playing && !smartPlay) void el.play().catch(() => undefined);
                }
              }}
              onTimeUpdate={(e) => {
                const el = e.currentTarget;
                // Recording was paused here: the file shows a "paused" slate, so skip past it
                const target = skipPaused(el.currentTime, recording.pausedRanges ?? []);
                if (target !== el.currentTime) el.currentTime = Math.min(target, el.duration || target);
                setCurrentTime(el.currentTime);
              }}
              onPlay={() => setPlaying(true)}
              onPause={() => setPlaying(false)}
            />
            {!smartPlay && !presenting && !showLiveDocStage && !noteShot && scene?.kind === 'voice' && (
              <VoiceScene title={topic} speaker={replaySpeaker?.name} />
            )}
            {!smartPlay && showCaptionOverlay && (
              <ReplayCaption lines={transcripts} time={currentTime} lift
                open={captionsOpen} />
            )}
            {!smartPlay && !showLiveDocStage && !noteShot && !playing && (
              <ReplayPlayButton onPlay={resumeClock} />
            )}
            {!smartPlay && !(presenting && presentationReady) && <ReplayTransport mediaRef={videoRef} time={currentTime} expectedDuration={realDuration}
              playing={playing} silent={notesReplay} presenting={presenting}
              download={!notesReplay && recording.streamUrl ? { url: recording.streamUrl, fileName: recording.fileName } : undefined}
            >
              {playerButtons}
            </ReplayTransport>}
          </div>

          {smartPlay && <div className={s.annotationTimelineHost} ref={setAnnotationTimelineHost} />}
          {smartPlay ? <div className={s.writingSpeakers} ref={setChartHost} /> : hasTranscripts && (
            <StageViews
              speakers={realSpeakerSegments}
              duration={realDuration}
              onSeek={seekTo}
              currentTime={currentTime}
            />
          )}
        </section>

        {showPanel && !fullscreen && <ReplayPaneDivider width={panelWidth} onResize={setPanelWidth} panelId="replay-reading-panel" />}
        {showPanel && (
          <aside id="replay-reading-panel" data-recording-manager={sessionOn && canManage ? "yes" : "no"} className={s.panel} aria-label={t('replay.tabsLabel')}>
            <div className={s.annotationPanelHost} ref={setAnnotationPanelHost} />
            <ReplayWritingPanel key={`${id}:${sharedWritingId ?? ''}`} recordingKey={id}
              recordingShareKey={recording.shareKey || id} sharedWritingId={sharedWritingId}
              canManage={canManage} canEditWriting={canEditWriting} signedIn={sessionOn} onSignIn={signIn} hasTranscript={hasTranscripts} speakers={talkShares(transcripts)}
              transcript={showTranscript && hasTranscripts ?
                <TranscriptPanel transcripts={transcripts} names={correctedNames} currentTime={currentTime} onSeek={seekTo} /> : undefined}
              transcriptEnabled={showTranscript}
              onOpenTranscript={() => {
                selectedWriteId.current = null;
                const source = playSelectedWrite.current?.sourceSeconds;
                if (source != null) seekTo(source);
                else setSmartPlay(null);
                setStageMode('timeline');
              }}
              onGenerateTranscript={meeting && canAskTranscribe && recording.hasMedia !== false && !transcriptRunning && sttStatus !== 'SUCCEEDED'
                ? () => requestTranscript(n => n + 1) : undefined}
              transcriptRunning={transcriptRunning}
              meetingSeconds={meetingSeconds}
              activeWriting={writingPlayback?.writingId} scriptHostRef={setScriptHost} playbackHostRef={setPlaybackHost}
              onSmartPlay={(writingId, recap) => {
                playLarge();
                pauseClock();
                if (smartPlay?.writingId === writingId && playSelectedWrite.current) playSelectedWrite.current.play();
                else setSmartPlay({ writingId, presentation: recap, autoPlay: true,
                  type: selectedWriteId.current === writingId ? selectedWriteType.current : undefined });
              }}
              onReturn={() => setSmartPlay(null)} onSelectionChange={selectWritingPlayback}
              shots={recording.shots ?? []} onSeek={seekTo}
              onCorrectedNames={showCorrectedNames}
              onPausePlayback={() => { pauseClock(); playSelectedWrite.current?.pause(); }}
              onPlayFrom={recording.hasMedia === false ? undefined : secs => { seekTo(secs); resumeClock(); }}
              onMeetingTitle={title => {
                if (recording.segmentNumber) segmentTitleRevision.current++;
                setData(current => {
                  if (!current || current.recording.id !== recording.id) return current;
                  if (current.recording.segmentNumber) {
                    return current.recording.segmentTitle === title ? current
                      : { ...current, recording: { ...current.recording, segmentTitle: title } };
                  }
                  return current.meeting && current.meeting.title !== title
                    ? { ...current, meeting: { ...current.meeting, title } } : current;
                });
              }}
            />
          </aside>
        )}
      </main>

      {(canAskTranscribe || (notesOnly && transcriptRunning)) && recording.hasMedia !== false && meeting && (
        notesOnly && transcriptRunning && !regenerateTranscript ? (
          <RecordingTranscribePrompt
            key="auto-notes"
            recordingKey={id}
            initial={recording.transcribe ?? IDLE_TRANSCRIBE}
            autoFollow
            onDone={handleTranscribeDone}
          />
        ) :
        regenerateTranscript || (canManage && hasTranscripts && transcriptRunning) ? (
          <RecordingTranscribePrompt
            key="regenerate"
            recordingKey={id}
            initial={recording.transcribe ?? IDLE_TRANSCRIBE}
            regenerate
            onDone={handleTranscribeDone}
            onClose={() => {
              setRegenerateTranscript(false);
              if (transcriptRunning) setReloadKey((key) => key + 1);
            }}
          />
        ) : !hasTranscripts ? (
          <RecordingTranscribePrompt
            key={`generate-${transcribeRequest}`}
            recordingKey={id}
            initial={recording.transcribe ?? IDLE_TRANSCRIBE}
            onDone={handleTranscribeDone}
            startCollapsed={!transcribeRequest && (!!livedoc || showTranscript)}
          />
        ) : null
      )}

      {infoView && <dialog ref={infoDialog} className={s.writingDialog + ' ' + s.meetingInfoDialog}
        aria-labelledby="meeting-info-title" onClose={() => setInfoView(null)}
        onClick={event => { if (event.target === event.currentTarget) infoDialog.current?.close(); }}>
        <header className={s.writingDialogHeader}>
          <h2 id="meeting-info-title">{t('replay.meetingInfo')}</h2>
          <button type="button" className={s.iconBtn} aria-label={t('replay.write.close')}
            onClick={() => infoDialog.current?.close()}><X size={16} aria-hidden /></button>
        </header>
        <InfoPanel meeting={meeting && { ...meeting, participants, ...(replayTitle ? { title: replayTitle } : {}) }} recording={recording} preferences={<>
          {notesOnly && canManage && <label className={s.transcriptControl}>
            <input type="checkbox" checked={pendingTab ?? viewersSeeTranscript} disabled={pendingTab !== undefined}
              onChange={e => void changeTranscriptTab(e.target.checked)} />
            {t('replay.showTranscriptTab')}
          </label>}
          {tabError && <span role="alert">{t('replay.transcriptSaveFailed')}</span>}
        </>} actions={<>
          <button type="button" className={s.replayBtn} onClick={() => { setInfoView(null); setMeetingDialog('link'); }}><Link2 size={16} aria-hidden /><span>{t('replay.accessUrl')}</span></button>
          {canManage && <button type="button" className={s.replayBtn} onClick={() => { setInfoView(null); setMeetingDialog('edit'); }}><Pencil size={16} aria-hidden /><span>{t('common.edit')}</span></button>}
          {regenerateAction}
          {recording.hasMedia !== false && smartPlay && recording.streamUrl &&
            <a className={s.replayBtn} href={recording.streamUrl} download={recording.fileName}><Download size={16} aria-hidden /><span>{t('replay.download')}</span></a>}
        </>} />
      </dialog>}

      {meetingDialog && (
        <ReplayMeetingDialog
          key={meetingDialog}
          mode={meetingDialog}
          title={meetingDialog === 'edit' ? meetingTitle : displayTitle}
          description={meeting?.description ?? ''}
          recordingKey={id}
          viewPath={viewPath}
          onClose={() => setMeetingDialog(null)}
          onSaved={(details) => {
            setData((current) => current?.meeting
              ? { ...current, meeting: { ...current.meeting, ...details } }
              : current);
            setMeetingDialog(null);
          }}
        />
      )}

      {desktopLaunchModal}
      {pilotSetupOpen && <EadPilotSetupDialog setup={pilotSetup}
        onRefresh={refreshPilot}
        autoOpen={pilotAutoOpen} onClose={() => { setPilotSetupOpen(false); setPilotAutoOpen(false); pilotButton.current?.focus(); }} />}
      {profileToken && (
        <MyProfileModal
          user={{ token: profileToken }}
          onClose={() => setProfileOpen(false)}
          onSave={({ displayName, avatarUrl }) => setUserInfo(previous => ({
            ...previous,
            displayName: displayName || previous?.displayName || '',
            avatarUrl: avatarUrl || previous?.avatarUrl,
          }))}
        />
      )}
      <HelpModal isOpen={helpOpen} onClose={() => setHelpOpen(false)} />
    </div>
    </AvatarContext.Provider>
  );
}

/* ─── Glyphs ─────────────────────────────────────────────── */
function Chevron({ dir }: { dir: 'left' | 'right' | 'up' | 'down' }) {
  const path = { left: 'M15 6l-6 6 6 6', right: 'M9 6l6 6-6 6', up: 'M6 15l6-6 6 6', down: 'M6 9l6 6 6-6' }[dir];
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={path} />
    </svg>
  );
}

function SparkGlyph({ size = 13 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M12 2l1.9 6.1L20 10l-6.1 1.9L12 18l-1.9-6.1L4 10l6.1-1.9z" />
    </svg>
  );
}

function ClockGlyph() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </svg>
  );
}
