'use client';

import { AvatarPreload, AvatarStage, LEAVE_SECONDS } from '@/lib/AvatarStage';
import { talkingClipReady } from '@/lib/talkingClip';
import { saidLength } from '@/lib/ownVoice';
import { momentEnd, placeFor, wordsBeside } from '@/lib/avatarMoments';
import { displayPhrases, sentenceCase } from './replayTypography';

import { sceneAt, representativeShot, staleCapture, passageCue, type Scene } from './replayScenes';
import { CheckedReplayImage } from './CheckedReplayImage';
import { TopicIllustration } from './TopicIllustration';
import { themeVisuals, type Moment } from './themeVisuals';
import { ThemePreviews } from './ThemePreviews';
import { activePoint } from './topicPage';
import { ReplayBrief } from './ReplayBrief';
import { forwardTopics, workflowTrack } from './replayFlow';
import { inspectReplayFrame } from './replayFrame';
import { OpeningIllustration } from './OpeningIllustration';
import { showReplayCover } from './openingFrame';
import { useOpeningFrame } from './useOpeningFrame';
import { reviewShots } from './specReview';
import { useCallback, useImperativeHandle, type Ref, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { FileText, Pause, Play } from 'lucide-react';
import { ReplayTransport } from '@/lib/ReplayTransport';
import { ReplayPlayButton } from '@/lib/ReplayPlayButton';
import { presentationLabel, useI18n } from '@/lib/i18n';
import { LiveDocReplayStage, type LiveDocReplayInfo } from '@/lib/LiveDocReplayStage';
import { narratedCameraTime } from './livedoc/cameraClips';
import { formatClock, withoutLeadingName } from '@/lib/notesReplay/captions';
import { phraseFraction, playbackNames, type ReplayMember, replayScript, scriptPosition, speakerTitles, speakerTurns, topicText } from './replayScript';
import { type MeetingPresentation } from '@/lib/meetingPresentation';
import { coverPhrases, replayCoverText, writingSourceSeconds, primaryTopicSpeaker, writingSpeakers, writingNarrationSpeakerLanes, type WritingTranscriptLine } from '@/lib/replayWriting';
import { getInitials } from '@/lib/getInitials';
import { upcomingShots, type ShareShot } from '@/lib/shareShot';
import { useShotCache, useRejectedShots } from '@/lib/useShotCache';
import { actionDetails, writingDocument, writingWords } from '@/lib/writingDocument';
import { viewShots } from '@/lib/WritingDocumentView';
import { fetchNarrationClip, narrationErrorOf, type NarrationClip, type NarrationError } from '@/lib/writingNarrationClip';
import { authFetch } from '@/lib/kloudSession';
import { replayPlan, useReplayDrawing } from './ReplayDrawing';
import { alignedEnds, endCardMarks, type ReplayViewport } from './replayAnnotations';
import { SmartShotStage } from '@/lib/SmartShotStage';
import { markColor, markNumber } from '@/lib/DocShotMarks';
import { tintCaption } from '@/lib/captionTint';
import { ClosingPoster, closingCredits } from './ClosingPoster';
import { ChapterCard, EndCard, RECAP_SECONDS, SpeakerPlate, TopicRecap, captionSaid, recapPointAt } from '@/lib/PlayMotion';
import { useCompanyPlayLook } from '@/lib/companyPlayLook';
import { effectiveMotion, pickLook, resolveLook, shotTransition, usePlayMotionSettings, useReducedMotion } from '@/lib/playMotionSettings';
import { playSound } from '@/lib/playSounds';
import { avatarOpening } from './avatarAppearances';
import { ReplayAvatar, useWritingPortrait } from '@/lib/ReplayAvatar';
import { startRenderBridge, type RenderLive } from '@/lib/renderBridge';
import { highlightSections, readRenderQuery } from '@/lib/videoExport';
import { continueAfterSeek, blockSentences, imageLines, playbackSections } from '@/lib/writingPlayback';
import { marksFocus, planLineMarks, readWritingMarks, type WritingMarks } from '@/lib/writingMarks';
import s from '@/styles/Replay.module.css';

type Selection = { index: number; fraction: number; revision: number; refresh?: boolean; point?:number };

export type SmartPlayControls = { play: () => void; pause: () => void; playing: () => boolean; sourceSeconds: number | null };

export function SmartPlay({
  recordingKey, writingId, writingType, presentation: savedPresentation, shots: meetingShots, transcript, members, liveDoc, viewerName, scriptHost, captionsOpen, children, onJump, visualVideoUrl, scenes, autoPlay, playRef, onPlayPressed, chartHost, playbackHost, annotationHost, annotationPanelHost, annotationTimelineHost, renderSpeakerChart, origin,
}: {
  recordingKey: string;
  writingId: string;
  /** The kind of write (brief, coding, ...): Auto picks the look that suits it */
  writingType?: string;
  presentation: MeetingPresentation;
  shots: ShareShot[];
  transcript: readonly WritingTranscriptLine[];
  members?: readonly ReplayMember[];
  liveDoc: LiveDocReplayInfo | null;
  viewerName: string;
  scriptHost: HTMLElement | null;
  captionsOpen: boolean;
  children: ReactNode;
  onJump?: (seconds: number) => void;
  visualVideoUrl?: string;
  scenes?: Scene[];
  autoPlay: boolean;
  playRef?: Ref<SmartPlayControls>;
  /** The viewer pressed play. Called inside the click, so the page may still ask for full screen. */
  onPlayPressed?: () => void;
  chartHost: HTMLElement | null;
  playbackHost: HTMLElement | null;
  annotationHost: HTMLElement | null;
  /** While annotating: the reading panel shows the topics, and the timeline goes under the player. */
  annotationPanelHost?: HTMLElement | null;
  annotationTimelineHost?: HTMLElement | null;
  /** Meeting this write came from, shown beside LiveDoc Annotations */
  origin?: { href: string; meetingId: number | null; length: number };
  /**
   * Draws the meeting's own speakers under the stage (board 34). `source` is the stretch of the meeting the
   * topic now playing comes from, or null when it has none (a product review frame, an unsourced slide).
   */
  renderSpeakerChart: (source: [number, number] | null) => ReactNode;
}) {
  const { t } = useI18n();
  const presentation = useMemo(() => {
    const slides = savedPresentation.slides.map(playbackNames(members ?? []));
    return { ...savedPresentation, slides: forwardTopics(slides, transcript) };
  }, [savedPresentation, members, transcript]);
  const motionSettings = usePlayMotionSettings();
  const motionLevel = effectiveMotion(motionSettings.motion, useReducedMotion());
  // Being recorded for a video export: the export's choices apply, and the recorder reads the clock.
  const [render] = useState(() => typeof window === 'undefined' ? null : readRenderQuery(window.location.search));
  // The company's look applies to its members (board 25); an export already carries the look it chose.
  const companyLook = useCompanyPlayLook(render ? undefined : recordingKey);
  const look = resolveLook(pickLook(motionSettings, companyLook).choice, motionSettings.shuffle, writingId, writingType);
  // The write's chosen portrait as narrator: the viewer's choice here, the export's when rendering.
  const avatarChoice = render ? render.avatar : motionSettings.avatar;
  const { avatar, refreshAvatar } = useWritingPortrait(recordingKey, writingId, avatarChoice !== 'off');
  const talkingFace = useRef<(index: number) => string | undefined>(() => undefined);
  talkingFace.current = index => avatarChoice !== 'off' && avatar?.enabled ? avatar.faces[index] : undefined;
  const portraitUrl = avatar?.url;
  const heard = useRef({ index: -1, line: -1, points: 0 });
  const clipRequests = useRef(new Set<AbortController>());
  const audio = useRef<HTMLAudioElement>(null);
  const pendingSeek = useRef<number | null>(null);
  const replayVisual = useRef<HTMLVideoElement>(null);
  const activeText = useRef<HTMLElement>(null);
  const [pageHost, setPageHost] = useState<HTMLDivElement | null>(null);
  const activePhrase = useRef<HTMLElement>(null);
  const clips = useRef(new Map<number, Promise<NarrationClip>>());
  const [nextClip, setNextClip] = useState<{ index: number; clip: NarrationClip }>();
  const wantsPlayback = useRef(autoPlay);
  const playAttempt = useRef(0);
  const [selection, setSelection] = useState<Selection>({ index: 0, fraction: 0, revision: 0 });
  const [clip, setClip] = useState<NarrationClip | null>(null);
  const [seconds, setSeconds] = useState(0);
  const [rate, setRate] = useState(1);
  const [durations, setDurations] = useState<Record<number, number>>({});
  // The narrator may have changed in Smart Video. Refresh timeline estimates as
  // the new narration and its matching clips land, including unvisited themes.
  const readyClips = avatar?.moments?.some(m => m.seconds) ? Object.keys(avatar.faces).length : 0;
  const [timings, setTimings] = useState<Record<number, number[]>>({});
  const [playing, setPlaying] = useState(false);
  const [buffering, setBuffering] = useState(true);
  const [showBuffering, setShowBuffering] = useState(false);
  useEffect(() => {
    // A cached clip still fires waiting/canplay. Avoid flashing the loading
    // notice at every section boundary while retaining real wait feedback.
    if (!buffering) { setShowBuffering(false); return; }
    const timer = window.setTimeout(() => setShowBuffering(true), 350);
    return () => window.clearTimeout(timer);
  }, [buffering]);
  const [ended, setEnded] = useState(false);
  const [seekId, setSeekId] = useState(0);
  const [liveDocFailed, setLiveDocFailed] = useState(false);
  const [failedVideoUrl, setFailedVideoUrl] = useState<string>();
  const videoFailed = !!visualVideoUrl && failedVideoUrl === visualVideoUrl;
  const onLiveDocFailure = useCallback(() => setLiveDocFailed(true), []);
  const [error, setError] = useState<NarrationError | null>(null);
  const shots = useMemo(() => [...(reviewShots(presentation, recordingKey, meetingShots) ?? [])], [presentation, recordingKey, meetingShots]);
  const [marks, setMarks] = useState<WritingMarks | null>(null);
  /** AI Play was pressed: the drawings are made if they are not yet */
  const [wantMarks, setWantMarks] = useState(0);
  const [marksState, setMarksState] = useState<'generating' | 'unavailable' | null>(null);
  const slides = presentation.slides;
  const slide = slides[selection.index];
  // A short video export plays only these sections; AI Play itself plays them all.
  const kept = useMemo(() => render?.length === 'short' ? highlightSections(slides)
    : slides.map((_, index) => index), [render, slides]);
  const nextSection = (index: number) => kept.find(item => item > index) ?? -1;
  const show = (text: string) => sentenceCase(text, presentation.language);
  const scripts = useMemo(() => slides.map(replayScript), [slides]);
  const labels = useMemo(() => slides.map((part, i) =>
    displayPhrases(part.narration, scripts[i].phrases, presentation.language)),
    [slides, scripts, presentation.language]);
  const workflow = useMemo(() => workflowTrack(slide, scripts[selection.index]), [slide, scripts, selection.index]);
  const labelFor = (key: string) => presentationLabel(presentation.language, key);
  const topic = show(topicText(slide.title, slide.attribution?.name ?? slide.speaker));
  const viewed = useMemo(() => viewShots(shots), [shots]);
  const doc = useMemo(() => writingDocument({}, presentation, viewed), [presentation, viewed]);
  const queue = useMemo(() => playbackSections(doc), [doc]);
  const sections = useMemo(() => doc.groups.flatMap(group => group.sections), [doc]);
  const sectionShots = useMemo(() => {
    return slides.map((part, index) => {
      const start = part.startSec ?? 0;
      const span = Math.max(0, (part.endSec ?? start) - start);
      return sections[index].blocks.flatMap(block => {
        if (block.kind !== 'image') return [];
        // Play from just inside the image's moment, so playback shows this screen.
        const fraction = span > 0 ? Math.min(0.999, Math.max(0, (block.shot.startMs / 1000 - start) / span + 0.001)) : 0;
        return [{ shot: block.shot, fraction }];
      });
    });
  }, [sections, slides]);
  const { tokens, boundaries, phrases } = scripts[selection.index];
  const nearby = useMemo(() => sectionShots.slice(selection.index, selection.index + 2)
    .flatMap((items, i) => slides[selection.index + i].specShotId ? [] : items.map(item => item.shot))
    .slice(0, 10), [sectionShots, selection.index, slides]);
  const rejected = useRejectedShots(nearby, recordingKey);

  // Read cached illustrations on load. Generation requires an explicit request.
  useEffect(() => {
    const controller = new AbortController();
    let timer = 0;
    let tries = 0;
    const url = `/api/recordings/${encodeURIComponent(recordingKey)}/writing/marks?write=${encodeURIComponent(writingId)}${wantMarks ? '&generate=1' : ''}`;
    const ask = () => {
      void authFetch(url, { cache: 'no-store', signal: controller.signal })
        .then(response => response.ok ? response.json() : null)
        .then((body: { status?: string; marks?: unknown } | null) => {
          if (controller.signal.aborted) return;
          if (body?.status === 'ready') {
            setMarks(readWritingMarks(body.marks));
            setMarksState(null);
            return;
          }
          if (body?.status === 'generating' && ++tries < 45) {
            setMarksState('generating');
            timer = window.setTimeout(ask, 4000);
            return;
          }
          if (body?.status === 'none' && !wantMarks) return;
          console.warn('[ai-write marks]', body?.status ?? 'no answer');
          if (wantMarks) setMarksState('unavailable');
        })
        .catch(() => {
          if (!controller.signal.aborted && wantMarks) setMarksState('unavailable');
        });
    };
    ask();
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [recordingKey, writingId, wantMarks]);

  useEffect(() => {
    if (marksState !== 'unavailable') return;
    const timer = window.setTimeout(() => setMarksState(null), 6000);
    return () => window.clearTimeout(timer);
  }, [marksState]);

  useEffect(() => {
    if (slides.length < 2) return;
    const controller = new AbortController();
    void authFetch('/api/recordings/' + encodeURIComponent(recordingKey) + '/writing/narration', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ writingId, section: 0, lengthsOnly: true, voices: true }),
      signal: controller.signal,
    }).then(response => response.ok ? response.json() : null).then(body => {
      if (!controller.signal.aborted && body?.lengths) {
        const measured: Record<number, number> = {};
        slides.forEach((_, i) => {
          const seconds = body.lengths[i];
          if (Number.isFinite(seconds) && seconds > 0) measured[i] = seconds;
        });
        setDurations(current => ({ ...measured, ...current }));
      }
    }).catch(() => {}); // Older servers and pending writes still have estimates.
    return () => controller.abort();
  }, [recordingKey, writingId, slides, readyClips]);

  const requestClip = useCallback((index: number, refresh = false) => {
    const existing = clips.current.get(index);
    if (existing) return existing;
    const controller = new AbortController();
    clipRequests.current.add(controller);
    const request = fetchNarrationClip(recordingKey, writingId, index, refresh, controller.signal, true)
      .finally(() => clipRequests.current.delete(controller));
    clips.current.set(index, request);
    void request.catch(() => { if (clips.current.get(index) === request) clips.current.delete(index); });
    return request;
  }, [recordingKey, writingId]);

  useEffect(() => {
    const requests = clipRequests.current;
    const cache = clips.current;
    const reset = (event: Event) => {
      const { recording, selected } = (event as CustomEvent).detail;
      if (recording !== recordingKey || selected !== writingId) return;
      requests.forEach(controller => controller.abort());
      cache.clear();
      setNextClip(undefined);
      setDurations({});
      setTimings({});
      setObserved({});
      setSelection(prior => ({ ...prior, revision: prior.revision + 1 }));
    };
    window.addEventListener('narration-edit', reset);
    return () => {
      window.removeEventListener('narration-edit', reset);
      requests.forEach((controller) => controller.abort());
      cache.clear();
    };
  }, [recordingKey, writingId]);

  useEffect(() => {
    let current = true;
    setBuffering(true);
    setPlaying(false);
    setClip(null);
    setError(null);
    setSeconds(0);
    void requestClip(selection.index, selection.refresh).then(async (loaded) => {
      // Their own words start with the person already talking, not with a still photo.
      await talkingClipReady(talkingFace.current(selection.index), loaded.say ? 5000 : 2500);
      if (!current) return;
      setDurations((values) => ({ ...values, [selection.index]: loaded.seconds }));
      setClip(loaded);
    }).catch((failure: unknown) => {
      if (!current) return;
      setBuffering(false);
      setError(narrationErrorOf(failure));
    });
    return () => { current = false; };
  }, [requestClip, selection]);

  useEffect(() => {
    const next = kept.find(item => item > selection.index) ?? -1;
    if (!playing || next < 0) return;
    let current = true;
    void requestClip(next).then((loaded) => {
      if (!current) return;
      setNextClip(previous => previous?.index === next && previous.clip === loaded ? previous : { index: next, clip: loaded });
      setDurations((values) => values[next] === loaded.seconds ? values : { ...values, [next]: loaded.seconds });
    }).catch(() => undefined);
    return () => { current = false; };
  }, [playing, requestClip, selection.index, kept]);

  useEffect(() => {
    if (selection.index === 0 && !selection.revision && !playing) return;
    activeText.current?.scrollIntoView({ block: 'start' });
  }, [selection.index, selection.revision, scriptHost, playing]);

  const progress = clip && pendingSeek.current === null
    ? Math.min(1, seconds / clip.seconds) : selection.fraction;
  // A section can open with the speaker's own words (board 37). `told` is how far the narration after them is,
  // and `spot` turns a point of the narration into a point of the whole sound.
  const lead = clip?.lead ?? 0;
  const narrated = (clip?.seconds ?? 0) - lead;
  const told = lead && clip ? Math.max(0, (progress * clip.seconds - lead) / narrated) : progress;
  const spot = (fraction: number) => lead + fraction * narrated;
  const saying = lead > 0 && progress * clip!.seconds < lead ? clip!.say : undefined;
  // The sentence being read, and what the AI chose to show for it: a screenshot, and where to look.
  const playSection = queue.find(item => item.index === selection.index);
  const ends = useMemo(() => alignedEnds(playSection?.lines.map(item => item.end) ?? [], narrated, clip?.pauses), [playSection, narrated, clip?.pauses]);
  useEffect(() => {
    if (clip) setTimings(old => ({...old, [selection.index]: lead ? ends.map(end => (lead + end * narrated) / clip.seconds) : ends}));
  }, [clip, ends, selection.index, lead, narrated]);
  const position = scriptPosition(scripts[selection.index], told, ends);
  const tokenIndex = boundaries.findIndex(boundary => boundary > position + 1e-7);
  const cueIndex = tokenIndex === -1 ? tokens.length - 1 : tokenIndex;
  const phraseIndex = phrases.findIndex(({ first, last }) => cueIndex >= first && cueIndex <= last);
  const phrase = phrases[phraseIndex];
  const found = ends.findIndex(end => told < end);
  const line = playSection ? (found < 0 ? playSection.lines.length - 1 : found) : 0;
  const shows = marks?.sections[String(selection.index)];
  const chosen = shows?.[line]?.shot;
  const intro = selection.index === 0 && !slide.specShotId && !slide.part;
  const timestamps = useMemo(() => slides.reduce<number[]>((starts, part, index) => {
    starts.push(starts[index] + (durations[index] ?? part.seconds));
    return starts;
  }, [0]), [slides, durations]);
  const sectionSeconds = timestamps[selection.index + 1] - timestamps[selection.index];
  const elapsed = timestamps[selection.index] + progress * sectionSeconds;
  const sectionElapsed = pendingSeek.current ?? progress * sectionSeconds;
  const cover = (!render || render.cover) && showReplayCover(selection.index, slide, sectionElapsed, progress);
  // The playback document is ungrouped, so topic order matches narration.
  const section = sections[selection.index];
  const blocks = section.blocks;
  const illustration = section.page;
  const focusPoint = illustration && phrase ? activePoint(illustration, slide.narration,
    phrases.slice(0, phraseIndex + 1).reduce((size, p) => size + p.text.length, 0)) : undefined;
  const spoken = playSection?.lines[line];
  const block = spoken ? blocks[spoken.block] : undefined;
  const excerpt = phrase?.passage ?? (spoken && block && block.kind !== 'image' ? blockSentences(block)[spoken.sentence] : undefined);
  const cue = passageCue(slide.visualCues, slide.narration, told, excerpt ?? '');
  const localizedNote = presentation.localized && motionLevel !== 'off'
    ? cue?.phrase || (focusPoint != null && illustration?.points[focusPoint]) || topic : undefined;
  const from = writingSourceSeconds(slide, ends[line - 1] ?? 0);
  const to = writingSourceSeconds(slide, ends[line] ?? 1);
  const moment = writingSourceSeconds(slide, told);
  const scene = sceneAt(scenes, moment);
  // Hold the captured page or a legible frame of a compressed screen demo for a sentence.
  const holdPage = !!(cue?.page && liveDoc && !liveDocFailed && (!scene || scene.kind === 'document'));
  const holdScreen = scene?.kind === 'screen' && from !== null && to !== null && to - from > 3 &&
    sceneAt(scenes, (from + to) / 2) === scene;
  const sourceSeconds = holdPage ? Math.max(cue!.sec, slide.startSec ?? 0)
    : holdScreen ? (from + to) / 2 : moment;
  const availableLiveDoc = liveDoc && !liveDocFailed && sourceSeconds !== null
    && (!scene || scene.kind === 'document')
    && sourceSeconds * 1000 + liveDoc.offsetMs >= 0 ? liveDoc : null;
  const [docVisible, setDocVisible] = useState(false);
  const [legacyPage, setLegacyPage] = useState<string>();
  const [viewport, setViewport] = useState<ReplayViewport | null>(null);
  const liveContent = !!availableLiveDoc && docVisible &&
    (!holdPage || !viewport || viewport.frame.endsWith(':' + cue!.page));
  const recorded = !!visualVideoUrl && !videoFailed && scene?.kind !== 'voice' && sourceSeconds !== null;
  const liveCover = liveContent || (!availableLiveDoc && recorded && !!scene);
  // The cover gets its own preview. Keep the actual scene and its annotations
  // on the narration clock even if the preview comes from a later demonstration.
  const opening = useOpeningFrame(presentation, shots, recordingKey, writingId, cover && !liveCover, rejected);
  const excluded = useMemo(() => new Set([...rejected, ...opening.failed]), [rejected, opening.failed]);
  const directed = chosen ? viewed.find(item => item.key === chosen) : undefined;
  // Prefer an actual page or a screenshot tied to the spoken words. Resolve
  // replacements only in this sentence, keeping marks on their original image.
  const linked = cue?.shot ? shots.find(item => item.id === cue.shot) : undefined;
  const preferred = directed ?? linked;
  const timed = from != null && to != null
    ? representativeShot(shots, from * 1000, to * 1000, excluded) : undefined;
  const candidate = preferred && !excluded.has(preferred.url) ? preferred : timed;
  const usable = !holdPage && candidate && (candidate === directed ||
    !staleCapture(candidate, slide.startSec, scene, cue)) && (!liveContent || candidate === preferred)
    ? candidate : undefined;
  const useRecording = slide.preferRecording && recorded && !availableLiveDoc;
  const activeStep = workflow?.(cueIndex);
  const diagram = useRecording || slide.specShotId || liveContent || usable ||
    activeStep == null ? undefined : slide.workflow;
  const shot = diagram || useRecording ? undefined : slide.specShotId ? viewed.find(item => item.id === slide.specShotId)
    : usable;
  const [videoReady,setVideoReady] = useState(false);
  const [blankVideo, setBlankVideo] = useState(false);
  const lastSample = useRef(-1);
  useEffect(() => {
    setVideoReady(false);
    setBlankVideo(false);
    lastSample.current = -1;
  }, [visualVideoUrl]);
  const sampleVideo = (video: HTMLVideoElement, force = false) => {
    if (video.readyState < 2 || video.seeking ||
        (!force && Math.abs(lastSample.current - video.currentTime) < .8)) return;
    lastSample.current = video.currentTime;
    const blank = scene?.kind !== 'camera' && inspectReplayFrame(video) === true;
    setBlankVideo(blank);
    if (!blank && showReplayVisual && scene?.kind === 'screen' && sourceSeconds != null &&
        Math.abs(video.currentTime - sourceSeconds) < .4) captureScreen(video);
  };
  const shotKey = shot ? String(shot.id ?? shot.url) : null;
  const upcomingSmartShots = useMemo(
    () => upcomingShots(shots, (sourceSeconds ?? 0) * 1000, 3),
    [shots, sourceSeconds],
  );
  const status = useShotCache(shot, upcomingSmartShots, recordingKey);
  const rejectedUrl = status === 'failed' || (status === 'empty' && !slide.specShotId)
    ? shot?.url : undefined;
  const reject = opening.reject;
  useEffect(() => { if (rejectedUrl) reject(rejectedUrl); }, [reject, rejectedUrl]);
  const readyShotUrl = shot && !excluded.has(shot.url) &&
    (status === 'ready' || (slide.specShotId && status === 'empty')) ? shot.url : undefined;
  const rawPlan = useMemo(() => {
    const drawn = shotKey ? marks?.shots[shotKey] : undefined;
    if (!drawn || drawn.section !== selection.index || !playSection) return null;
    let lines = shows ? shows.flatMap((show, n) => show.shot === shotKey ? [n] : []) : [];
    if (!lines.length) {
      const image = blocks.findIndex(block => block.kind === 'image' && block.shot.key === shotKey);
      lines = image >= 0 ? imageLines(playSection, blocks, image) : [];
    }
    const planned = planLineMarks(drawn, lines);
    // A cue cannot be moved to a different sentence just because it uses the same shot.
    if (planned && shows) planned.marks = planned.marks.filter((mark,i) => mark.line === drawn.marks[i].line && shows[mark.line]?.shot === shotKey);
    return planned && (planned.ink.length || planned.marks.length) ? planned : null;
  }, [marks, shotKey, selection.index, playSection, shows, blocks]);
  const [decoded, setDecoded] = useState<string | null>(null);
  const matched = shot && readyShotUrl === shot.url && decoded === shot.url;
  const docMs = (sourceSeconds ?? 0) * 1000 + (availableLiveDoc?.offsetMs ?? 0);
  const page = !diagram && !shot && liveContent && availableLiveDoc && viewport &&
    Math.abs(viewport.ms - docMs) <= (playing ? 350 : 1) &&
    !availableLiveDoc.screens.some(sc => docMs >= sc.startMs && (sc.endMs === null || docMs < sc.endMs))
    ? viewport : null;
  const showReplayVisual = Boolean(!diagram && recorded && !shot && !availableLiveDoc && sourceSeconds !== null);
  const brief = !diagram && (shot ? !matched
    : availableLiveDoc ? !liveContent : !showReplayVisual || !videoReady || (blankVideo && scene?.kind !== 'camera'));
  // Titles and workflows fill the player, without a screenshot or document coordinate system.
  const stageSurface = diagram ? 'workflow' : showReplayVisual ? (brief ? null : 'video')
    : !shot && !liveContent ? 'title' : null;
  const stageFrame = stageSurface ? `stage:${stageSurface}:${selection.index}` : null;
  const drawing = useReplayDrawing({
    audio, seconds, starts: timestamps, inkSeconds: rawPlan?.inkSeconds ?? 0,
    lineStart: spot(ends[line - 1] ?? 0),
    lineEnd: spot(ends[line] ?? 1),
    jump:(index,time)=>{
      wantsPlayback.current=false;
      const media=audio.current;
      media?.pause();
      if(index===selection.index && clip && media && media.readyState>=1) seekSection(media,time);
      else select(index,0,false,time);
    },
    recordingKey, writingId, section: selection.index, line,
    frame: matched ? 'shot:' + (shot.id ?? 'at-' + shot.startMs) : page?.frame ?? stageFrame,
    paused: !playing && !buffering && !!clip && !error,
    origin,
    panelHost: annotationPanelHost,
    timelineHost: annotationTimelineHost,
    totalSeconds: timestamps[slides.length],
    proposals: rawPlan?.marks.filter(mark => mark.line === line) ?? [],
    requestAI: matched && !marks ? () => {setMarksState('generating');setWantMarks(n=>n+1)} : undefined,
    busy: marksState === 'generating',
  });
  const plan = matched && (!render || render.marks) ? replayPlan(rawPlan, drawing) : null;
  const clock = useMemo(() => clip ? {
    audio, start: lead + (ends[line-1] ?? 0) * narrated, end: lead + (ends[line] ?? 1) * narrated,
  } : undefined, [clip, ends, line, lead, narrated]);
  const lineMarks = plan ? plan.marks.filter(mark => mark.line === line) : [];
  const marked = drawing.active.length || lineMarks.length || plan?.ink.length || cue?.box;
  const poster = cover && !drawing.editing && (sectionElapsed === 0 || (!marked && line === 0))
    ? replayCoverText(show(presentation.title), topic) : null;
  const box = (!render || render.marks) && matched && cue?.shot && shot.id === cue.shot && !plan && !poster && !drawing.editing && !drawing.active.length && motionLevel !== 'off' ? cue.box : undefined;
  // Leave the controls around a highlighted item visible, even for a very small label.
  const contextBox: typeof box = box && [box[0]-.22,box[1]-.22,box[2]+.22,box[3]+.22];
  const focus = poster || motionLevel === 'off' || drawing.editing || drawing.active.length ? null : contextBox ?? (chosen === shotKey ? shows?.[line]?.focus : undefined) ?? marksFocus(lineMarks);
  const primarySpeaker = useMemo(() => primaryTopicSpeaker(slide, transcript), [slide, transcript]);
  const originalSpeakers = useMemo(() => writingSpeakers(slide, transcript), [slide, transcript]);
  const totalSeconds = timestamps[slides.length];
  const measuring = slides.some((_, i) => !durations[i]);
  const speakerLanes = useMemo(() => writingNarrationSpeakerLanes(slides, transcript, timestamps,
    scripts.map((script, i) => speakerTurns(script, timings[i]))),
    [slides, transcript, timestamps, scripts, timings]);
  const writeChapters = useMemo(() => slides.map((part, index) => ({
    id: index,
    startSec: timestamps[index] ?? 0,
    endSec: timestamps[index + 1] ?? timestamps[index] ?? 0,
    topic: part.title,
    speaker: writingSpeakers(part, transcript).join(', '),
  })), [slides, timestamps, transcript]);
  const topicSource = useMemo<[number, number] | null>(() => !slide || slide.specShotId || slide.startSec === null ? null
    : [slide.startSec, Math.max(slide.startSec, slide.endSec ?? slide.startSec)], [slide]);
  const activeNames = speakerLanes.flatMap(lane =>
    lane.segments.some(([from, to]) => elapsed >= from && (elapsed < to || (totalSeconds > 0 && elapsed >= totalSeconds && to >= totalSeconds)))
      ? [lane.name] : []);
  const cueName = (saying && slide.attribution?.name) || (phrase?.speaker?.name ?? [...new Set(activeNames.length ? activeNames : originalSpeakers)].join(', '));
  // Board 26: a speaker's job title, from their profile, under the name on the plate and chapter card.
  const titleOf = useMemo(() => speakerTitles(members ?? []), [members]);
  const cueTitle = titleOf(phrase?.speaker ?? { name: cueName });
  const sourceSpan = holdPage || holdScreen || saying ? 0 : Math.max(0, (slide.endSec ?? 0) - (slide.startSec ?? 0));

  useEffect(() => {
    if (selection.index === 0 && !selection.revision && !playing) return;
    activePhrase.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [phraseIndex, selection.index, selection.revision, scriptHost, playing]);

  const visualRate = Math.max(0.1, Math.min(4, sourceSpan * rate / Math.max(1, sectionSeconds - lead)));
  const syncReplayVisual = useCallback(() => {
    const video = replayVisual.current;
    if (!video || video.readyState < 1) return;
    if (!showReplayVisual || sourceSeconds === null) {
      video.pause();
      return;
    }
    const target = Number.isFinite(video.duration) ? Math.min(sourceSeconds, video.duration) : sourceSeconds;
    if (Math.abs(video.currentTime - target) > 0.3) video.currentTime = target;
    video.playbackRate = visualRate;
    if (!playing || buffering || sourceSpan === 0) video.pause();
    else if (video.paused) void video.play().catch(() => undefined);
  }, [showReplayVisual, sourceSeconds, visualRate, playing, buffering, sourceSpan]);

  useEffect(syncReplayVisual, [syncReplayVisual]);

  function select(index: number, fraction = 0, refresh = false, point?: number) {
    playAttempt.current++;
    audio.current?.pause();
    pendingSeek.current = point ?? (fraction * (durations[index] ?? slides[index].seconds));
    setClip(null);
    setSeconds(0);
    setPlaying(false);
    setEnded(false);
    setSeekId((id) => id + 1);
    setSelection((prior) => ({ index, fraction, point, revision: prior.revision + 1, refresh }));
  }

  // Across clip loads the audio element is temporarily paused. Keep the
  // user's play intent until the next clip has metadata.
  function isRunning() {
    return continueAfterSeek(clip ? audio.current : null, wantsPlayback.current);
  }

  function seekTopic(index: number, fraction = 0, play = false) {
    const media = audio.current;
    if (play) wantsPlayback.current = true;
    if (index === selection.index && clip && media && media.readyState >= 1) {
      seekSection(media, fraction * clip.seconds);
      if (play) playMedia(media);
    } else {
      wantsPlayback.current = play || isRunning();
      select(index, fraction);
    }
  }

  function seekSection(media: HTMLAudioElement, time: number) {
    pendingSeek.current = null;
    media.currentTime = time;
    setSeconds(media.currentTime);
    setSeekId((id) => id + 1);
    setEnded(false);
  }

  function retryNarration(refresh: boolean) {
    clips.current.delete(selection.index);
    select(selection.index, progress, refresh);
  }

  function seek(time: number) {
    const index = timestamps.findIndex((_, next) => next < slides.length && time < timestamps[next + 1]);
    const target = index < 0 ? slides.length - 1 : index;
    const span = timestamps[target + 1] - timestamps[target];
    const fraction = Math.min(1, Math.max(0, (time - timestamps[target]) / span));
    seekTopic(target, fraction);
  }

  function playMedia(media: HTMLAudioElement) {
    const revision = ++playAttempt.current;
    void media.play().catch(() => {
      if (revision !== playAttempt.current) return;
      wantsPlayback.current = false;
      setBuffering(false);
      setPlaying(false);
    });
  }

  // The selected write may already be mounted and paused when Play is chosen from its menu.
  useImperativeHandle(playRef, () => ({ play: startPlayback, pause: pausePlayback, playing: isRunning, sourceSeconds }));
  function pausePlayback() {
    wantsPlayback.current = false;
    audio.current?.pause();
  }
  function startPlayback() {
    if (playing || error === 'signIn') return;
    refreshAvatar();
    wantsPlayback.current = true;
    if (error) retryNarration(error === 'playback' && (selection.refresh === true || !!clip));
    else if (ended) select(0);
    else if (clip && audio.current && audio.current.readyState >= 1) playMedia(audio.current);
  }

  function toggle() {
    if (playing) {
      wantsPlayback.current = false;
      audio.current?.pause();
      return;
    }
    onPlayPressed?.();
    refreshAvatar();
    wantsPlayback.current = true;
    if (ended) select(0);
    else if (audio.current) playMedia(audio.current);
  }

  // While someone says their own words, the caption is those words.
  const cueText = saying ? saying.text : labels[selection.index][phraseIndex]?.trimEnd() ?? '';
  const cueSaid = saying ? saidLength(saying, seconds) : phrase ? tokens.slice(phrase.first, cueIndex + 1).join('').length : 0;
  const stripped = cueName ? withoutLeadingName(cueText, cueName.split(', ')) : cueText;
  const cueShown = stripped !== cueText ? show(stripped) : cueText;
  // Words already read stand out; those still to come wait in dim.
  const cueParts = (() => {
    const said = captionSaid(cueText, stripped, cueSaid);
    const parts = tintCaption(cueShown, plan ? lineMarks.map(mark => ({ label: mark.label, color: markColor(plan, mark) })) : []);
    const out: { text: string; color?: string; ahead: boolean }[] = [];
    let at = 0;
    for (const part of parts) {
      const end = at + part.text.length;
      if (said > at && said < end) {
        out.push({ ...part, text: part.text.slice(0, said - at), ahead: false });
        out.push({ ...part, text: part.text.slice(said - at), ahead: true });
      } else out.push({ ...part, ahead: at >= said });
      at = end;
    }
    return out;
  })();
  const renderLive = useRef<RenderLive | null>(null);
  renderLive.current = render && {
    index: selection.index, sections: slides.length, kept, starts: timestamps, loaded: !!clip,
    playing, buffering, ended, error,
    cue: poster || !cueShown ? '' : cueName ? cueName + ': ' + cueShown : cueShown,
    play: () => {
      wantsPlayback.current = true;
      if (clip && audio.current && audio.current.readyState >= 1) playMedia(audio.current);
    },
    seek: time => seek(time),
    clip: index => requestClip(index),
  };
  useEffect(() => {
    if (!render) return;
    const root = document.documentElement;
    root.dataset.render = render.aspect;
    root.dataset.renderCaptions = render.captions;
    root.style.overflow = 'hidden';
    document.body.style.overflow = 'hidden';
    return startRenderBridge(() => renderLive.current!, () => audio.current);
  }, [render]);
  // Title, chapter, speaker and recap cards play only at the standard motion level.
  const effects = !drawing.editing && motionLevel === 'standard';
  const recapStart = sectionSeconds - RECAP_SECONDS;
  const recapPoints = (slide.decisions?.length ?? 0) + (slide.todos?.length ?? 0);
  const recap = effects && (!render || render.recap) && recapPoints > 0 && recapStart >= 2 && sectionElapsed >= recapStart;
  const cameraTime = availableLiveDoc && !drawing.editing && !drawing.active.length &&
    !recap && !diagram && !shot && !poster
    ? narratedCameraTime(availableLiveDoc.cameras, availableLiveDoc.offsetMs, slide, Math.max(0, sectionElapsed - lead))
    : null;
  const recapShown = recap ? Array.from({ length: recapPoints }, (_, i) => i).filter(i => sectionElapsed >= recapStart + recapPointAt(i)).length : 0;
  const soundOn = motionSettings.sound && playing && !buffering && !drawing.editing;
  // Sound effects follow what the stage just started showing: a new topic, a pen, a recap point.
  useEffect(() => {
    const was = heard.current;
    const now = { index: selection.index, line, points: recapShown };
    heard.current = now;
    if (!soundOn) return;
    if (now.index !== was.index) {
      if (now.index > 0) playSound('whoosh');
    } else if (now.points > was.points) playSound('tick');
    else if (now.line !== was.line && lineMarks.length) playSound('rustle');
  });
  const showPlay = !drawing.editing && !playing && !!clip && !buffering && !error;
  // A topic page plays its entrance once, when playback reaches the start of
  // that topic. Pausing freezes it; seeking into the middle shows it settled.
  const [entered, setEntered] = useState(-1);
  // Overlays keep the theme visible from the first word.
  const appearing = avatar?.moments?.find(item => item.index === selection.index);
  const beside = avatarChoice === 'side' || appearing?.beside;
  const pageAt = avatarChoice === 'corner' || (avatarChoice !== 'side' &&
    (appearing?.use === 'window' || (appearing?.use === 'half' && !beside))) ? 0 : lead;
  const starting = playing && !buffering && sectionElapsed >= pageAt && sectionElapsed < pageAt + 1.5;
  useEffect(() => {
    if (starting) setEntered(selection.index);
  }, [starting, selection.index]);
  const enter = motionLevel !== 'off' && !drawing.editing && (starting || entered === selection.index) ? '' : undefined;
  const hasPage = !!illustration && (illustration.points.length > 0 || illustration.layout !== 'list');
  const topicStage = !!brief && !poster && !recap && hasPage && !cameraTime;
  const summaryText = excerpt && cueName ? withoutLeadingName(excerpt, [cueName]) : excerpt;
  const briefSpeaker = cueName || (slide.attribution === null ? undefined : slide.speaker || undefined);
  // Keep the viewer clock and layout running behind a speaker card so the
  // first real page after a voice-only interval can report its dimensions.
  const hideDocument = !!shot || !!diagram || (!liveContent && !cameraTime);
  // Beside works on topic pages, whose layout narrows; anything else keeps the corner.
  // Each new screenshot comes in with the next transition of the look's set (board 14).
  const stageKey = `${selection.index}:${shotKey}`;
  const shotCount = useRef({ key: '', n: -1 });
  if (shot && shotCount.current.key !== stageKey) shotCount.current = { key: stageKey, n: shotCount.current.n + 1 };
  const transition = motionLevel === 'standard' && shotCount.current.n > 0
    ? shotTransition(look, writingId, motionSettings.shuffle, shotCount.current.n) : undefined;
  // A small target (a button, an icon) gets the magnifier: the rest dims; a pointer glides to it and clicks first.
  const pointTo = box && motionLevel === 'standard' && (box[2] - box[0]) * (box[3] - box[1]) < 0.012;
  const appearances = useMemo(() => new Set(avatar?.appearances ?? avatarOpening(savedPresentation.slides)),
    [avatar?.appearances, savedPresentation.slides]);
  const nextIndex = nextSection(selection.index);
  const upcoming = nextClip && nextClip.index === nextIndex ? nextClip.clip : undefined;
  const nextFace = avatar?.enabled && !avatar.moments && appearances.has(nextIndex)
    ? avatar.faces[nextIndex] : undefined;
  // Several speakers (board 36b): each appears where AI placed them, for about as long as their clip talks.
  const moments = avatar?.moments;
  const closing = ended && !playing && !drawing.editing;
  const credits = closing && avatarChoice !== 'off' ? closingCredits(slides, moments, avatar?.pictures) : [];
  const endMarks = closing && !credits.length && motionLevel !== 'off' && (!render || render.marks)
    ? endCardMarks(drawing.frames,
      frame => shots.find(item => frame === 'shot:' + (item.id ?? 'at-' + item.startMs))?.url,
      section => show(slides[section]?.title ?? '')) : [];
  // A clip of their own words belongs only to a sound that has those words.
  const picture = appearing && !!appearing.say === lead > 0 ? avatar?.pictures?.[appearing.ref] : undefined;
  const momentStop = !clip || !picture ? 0 : lead || (appearing?.seconds
    ? Math.min(appearing.seconds, clip.seconds) : momentEnd(ends.map(end => end * clip.seconds), clip.seconds));
  const landscape = !render || render.aspect === '16:9';
  const protectContent = !slide.avatarSegment && appearing?.seconds && avatarChoice !== 'side' &&
    (liveContent || shot || diagram || showReplayVisual || marked);
  const sectionUse = !picture || avatarChoice === 'off' || drawing.editing ? undefined
    : !landscape || avatarChoice === 'corner' || protectContent ? 'window' as const
    : slide.avatarSegment && appearing!.use === 'half' ? 'half' as const
    : placeFor(avatarChoice === 'side' ? 'half' : appearing!.use, picture.soft);
  // Under the opening title the avatar is already there, unseen, with its clip in step with the voice.
  // It stays mounted for a moment after that, to go back to the name instead of vanishing.
  // Let the last presenter finish and stay on the takeaway, including when playback stops.
  const holdClosing = slide.avatarSegment === 'closing' && nextIndex < 0 && !!sectionUse &&
    !!avatar?.enabled && !!avatar.faces[selection.index] && !!clip;
  const momentUse = !holdClosing && (recap || !clip || !momentStop ||
    sectionElapsed >= momentStop + (momentStop < clip.seconds ? LEAVE_SECONDS : 0)) ? undefined : sectionUse;
  const coming = moments && avatarChoice !== 'off' ? moments.find(item => item.index > selection.index) : undefined;
  const avatarPlace = moments || !portraitUrl || avatarChoice === 'off' || !appearances.has(selection.index) ? undefined
    : avatarChoice === 'side' && topicStage ? 'side' : 'corner';
  // Older writes have no page cues. Remember one verified view per theme,
  // without starting another video download or polling an iframe for pixels.
  const [observed, setObserved] = useState<Record<number, { item: Moment; frame?: string; ms?: number }>>({});
  const seen = observed[selection.index];
  // A floating presenter leaves the source visible. Capture that source from
  // its own layer immediately so both thumbnails can appear together.
  const canPreview = !!scriptHost && !seen && !poster && !recap && !shot && !diagram && !cameraTime &&
    (!momentUse || momentUse === 'window');
  const observedText = excerpt || topic;
  const captureScreen = (video: HTMLVideoElement) => {
    if (!canPreview || !video.videoWidth || !video.videoHeight) return;
    const frame = document.createElement('canvas');
    frame.width = 360;
    frame.height = Math.min(640, Math.max(1, Math.round(360 * video.videoHeight / video.videoWidth)));
    const ctx = frame.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, frame.width, frame.height);
    const item: Moment = { kind: 'screen', frame, at: progress, text: observedText };
    setObserved(old => old[selection.index] ? old : { ...old, [selection.index]: { item } });
  };
  useEffect(() => {
    if (!canPreview || !page || holdPage || hideDocument) return;
    const number = Number(page.frame.split(':').pop());
    if (!(number > 0)) return;
    const item: Moment = { kind: 'doc', page: number, at: progress, text: observedText };
    setObserved(old => old[selection.index] ? old : { ...old, [selection.index]: { item, frame: page.frame, ms: page.ms } });
  }, [canPreview, page, holdPage, hideDocument, progress, observedText, selection.index]);
  const pageClock = useRef({ progress, observedText, docMs });
  pageClock.current = { progress, observedText, docMs };
  useEffect(() => {
    if (!canPreview || !legacyPage || hideDocument || !availableLiveDoc || seen) return;
    // Let seek notifications settle before remembering a page from a legacy viewer.
    const timer = window.setTimeout(() => {
      const { progress, observedText, docMs } = pageClock.current;
      const item: Moment = { kind: 'doc', page: Number(legacyPage.split(':').pop()), at: progress, text: observedText };
      setObserved(old => old[selection.index] ? old : { ...old,
        [selection.index]: { item, frame: legacyPage, ms: Math.round(docMs) } });
    }, 400);
    return () => window.clearTimeout(timer);
  }, [canPreview, legacyPage, hideDocument, availableLiveDoc, seen, selection.index, seekId]);
  const inlinePage = holdPage && page ? { frame: page.frame, ms: Math.round(docMs), number: cue?.page }
    : seen?.item.kind === 'doc' && seen.frame && seen.ms != null ? { frame: seen.frame, ms: seen.ms, number: seen.item.page } : null;
  const previews = useMemo(() => {
    if (!scriptHost) return [];
    return slides.map((part, index) => {
      const face = moments?.find(m => m.index === index);
      const avatarUrl = avatarChoice === 'off' ? undefined : face ? avatar?.pictures?.[face.ref]?.url
        : !moments && appearances.has(index) ? portraitUrl : undefined;
      const length = timestamps[index + 1] - timestamps[index];
      const recapAt = motionLevel === 'standard' && length >= RECAP_SECONDS + 2
        ? (length - RECAP_SECONDS + recapPointAt(0) + .1) / length : undefined;
      const items = themeVisuals({ observed: observed[index]?.item, recapAt, slide: part, script: scripts[index], page: sections[index].page,
        shots: viewed, placed: sectionShots[index], lines: marks?.sections[String(index)],
        ends: timings[index], avatar: avatarUrl, excluded });
      // Seek past the title so the first preview actually reveals its subject.
      if (length > 0 && showReplayCover(index, part, 0, 0)) {
        for (const item of items) item.at = Math.max(item.at, Math.min(.5, 2.01 / length));
      }
      return items;
    });
  }, [scriptHost, observed, timestamps, motionLevel, slides, scripts, sections, viewed, sectionShots, marks, timings, moments, avatarChoice, avatar, appearances, portraitUrl, excluded]);

  return (
    <>
      {annotationHost && createPortal(drawing.toolbar, annotationHost)}
      <div className={s.smartVisual} data-speaker={primarySpeaker ? true : undefined} data-summary={brief || recap || diagram || poster ? true : undefined} data-recap={recap || !!diagram || undefined} data-paused={!playing || buffering ? '' : undefined} data-motion={motionLevel} data-look={look} data-avatar={avatarPlace} data-window={sectionUse === 'window' && landscape || undefined}
        data-overlay={sectionUse === 'half' && !beside && !poster ? momentUse ? 'on' : 'gone' : undefined}>
        {availableLiveDoc && (
          <div className={s.smartLiveDoc} aria-hidden={hideDocument}>
            <LiveDocReplayStage info={availableLiveDoc} viewerName={viewerName} fill fillClass={s.smartLiveDocFrame}
              onLegacyPage={setLegacyPage}
              onScreenFrame={canPreview ? captureScreen : undefined}
              preview={inlinePage && pageHost && !hideDocument ? {
                host: pageHost, frame: inlinePage.frame, ms: inlinePage.ms,
                onJump: onJump && sourceSeconds !== null ? () => onJump(sourceSeconds) : undefined,
              } : undefined}
              onFailure={onLiveDocFailure} onViewport={setViewport} onContentChange={setDocVisible}
              cameraClock={cameraTime ? { ...cameraTime, playing: playing && !buffering, rate } : null}
              clock={{
                page: holdPage ? cue?.page : undefined,
                seconds: sourceSeconds ?? 0, playing: playing && !buffering && !holdPage && !diagram && !shot && sourceSpan > 0,
                rate: visualRate,
                seekId,
              }} />
            {page && <div style={{position:'absolute',left:page.left*100+'%',top:page.top*100+'%',
              width:page.width*100+'%',height:page.height*100+'%',pointerEvents:'none'}}>{drawing.layer}</div>}
            {page && motionLevel !== 'off' && !drawing.editing && !recap && (
              <div key={page.frame + (localizedNote || '')} className={s.sceneNote}>
                <FileText size="1em" aria-hidden="true" /> {page.frame.split(':').pop()}
                {localizedNote ? ' · ' + show(localizedNote) : cue?.page && page.frame.endsWith(':'+cue.page) && cue.phrase && ' · ' + cue.phrase}
              </div>
            )}
          </div>
        )}
        {visualVideoUrl && !videoFailed && !availableLiveDoc && (
          <video ref={replayVisual} src={visualVideoUrl} muted playsInline hidden={!showReplayVisual}
            onLoadedMetadata={syncReplayVisual}
            onTimeUpdate={event => sampleVideo(event.currentTarget)}
            onSeeked={event => { sampleVideo(event.currentTarget, true); setVideoReady(true); }}
            onLoadedData={event => {
              const video = event.currentTarget;
              sampleVideo(video, true);
              if (Math.abs(video.currentTime - (sourceSeconds ?? 0)) < 0.3 && !video.seeking) setVideoReady(true);
            }} onError={() => setFailedVideoUrl(visualVideoUrl)} />
        )}
        {diagram ? <div className={s.workflowVisual} role="img" aria-label={labelFor('replay.write.workflow')+' · '+diagram.join(' → ')}>
          <small>{labelFor('replay.write.workflow')}</small>
          <strong>{topic}</strong>
          <div>{diagram.map((step,i)=><span key={i} data-active={i===activeStep}>
            <b>{String(i+1).padStart(2,'0')}</b>{show(step)}
          </span>)}</div>
        </div> : shot && readyShotUrl ? (
          <SmartShotStage key={stageKey} transition={transition} src={readyShotUrl} alt={t('replay.write.screenshot')}
            opening={!!poster} onFailed={opening.reject} onDecoded={setDecoded} overlay={<>
              {box && <div key={cue?.sec} className={s.sceneHighlight} data-spot={pointTo || undefined} style={{left:box[0]*100+'%',top:box[1]*100+'%',
                width:(box[2]-box[0])*100+'%',height:(box[3]-box[1])*100+'%'}} />}
              {box && pointTo && <span key={'pointer' + cue?.sec} className={s.scenePointer} aria-hidden="true"
                style={{left:(box[0]+box[2])/2*100+'%',top:(box[1]+box[3])/2*100+'%'}}>
                <i />
                <svg viewBox="0 0 18 22"><path d="M2 2l13 10-6 1-3 6z" /></svg>
              </span>}
              {drawing.layer}</>} clock={drawing.editing ? undefined : clock}
            plan={plan} line={line} focus={focus} paused={!playing || buffering} />
        ) : null}
        {matched && localizedNote && !poster && !drawing.editing && !recap && !lineMarks.length && (
          <div key={shotKey + ':' + localizedNote} className={s.sceneNote}
            style={box && box[1] < .24 ? {top:'auto', bottom:'22%'} : undefined}>{show(localizedNote)}</div>
        )}
        {poster && <div className={s.openingPoster} data-enter={enter}>
          <div className={s.posterArt} aria-hidden="true">
            <OpeningIllustration presentation={presentation} preview={opening.preview} onFailed={opening.reject} />
          </div>
          <div className={s.posterText} data-size={poster.size}>
            <strong>{coverPhrases(poster.headline).map((phrase, i) => <span key={i}>{phrase}</span>)}</strong>
            {poster.subtitle && <span>{poster.subtitle}</span>}
          </div>
          {showPlay && <ReplayPlayButton onPlay={toggle} />}
        </div>}
        {brief && !poster && !recap && (illustration && hasPage && !cameraTime ? <>
          {avatarPlace === 'side' ? <div className={s.avatarSideStage}>
            <TopicIllustration key={'topic' + selection.index} page={illustration} language={presentation.language} stage
              active={focusPoint} enter={enter} look={look} />
          </div> : <TopicIllustration key={'topic' + selection.index} page={illustration} language={presentation.language} stage
            active={focusPoint} enter={enter} look={look} />}
          {showPlay && <ReplayPlayButton onPlay={toggle} />}
        </> :
          <ReplayBrief title={topic || presentation.title} speaker={briefSpeaker} highlight={cueShown}
            excerpt={show(summaryText || slide.narration || slide.bullets?.[0]?.text || '')}
            decision={slide.decisions?.length === 1 ? show(slide.decisions[0]) : undefined}
            todo={slide.todos?.length === 1 ? show(slide.todos[0]) : undefined}>
            {showPlay && <ReplayPlayButton onPlay={toggle} />}
          </ReplayBrief>
        )}
        {(avatarPlace || nextFace) && portraitUrl && !drawing.editing && <ReplayAvatar url={portraitUrl} place={avatarPlace ?? 'corner'} hidden={!avatarPlace} cover={!!poster}
          speaking={playing && !buffering && !!clip} audio={audio}
          face={avatarPlace && avatar?.enabled ? avatar.faces[selection.index] : undefined}
          nextFace={nextFace} />}
        {momentUse && picture && appearing && <AvatarStage key={'avatar' + selection.index + appearing.ref} avatar={picture} use={momentUse} beside={beside}
          holdLast={holdClosing} leaving={!holdClosing && sectionElapsed >= momentStop} say={saying ?? (lead ? clip?.say : undefined)}
          line={lead ? undefined : show(wordsBeside(appearing.line, slide.narration, momentStop, clip?.seconds ?? 0) ?? '')} waiting={!!poster} name={slide.attribution?.name ?? slide.speaker ?? undefined}
          audio={audio} still={motionLevel === 'off'}
          face={avatar?.enabled ? avatar.faces[selection.index] : undefined} />}
        {moments && avatar?.pictures && avatarChoice !== 'off' && <AvatarPreload urls={Object.values(avatar.pictures).map(item => item.url)}
          clip={coming && avatar.enabled ? avatar.faces[coming.index] : undefined} />}
        {stageFrame && drawing.layer}
        {closing && !holdClosing && (endMarks.length
          ? <EndCard title={show(presentation.title)} brand={t('replay.play.endBrand')} marks={endMarks} />
          : <ClosingPoster title={show(presentation.title)} brand={t('replay.play.endBrand')}
              presentation={presentation} credits={credits} />)}
        {!closing && !drawing.editing && captionsOpen && cueIndex >= 0 && !(saying && (momentUse === 'full' || (momentUse === 'half' && beside))) && (playing || elapsed > 0) && (
          <div className={s.smartCue}>
            {cueName && (!brief || recap) && !cueShown.toLowerCase().includes(cueName.toLowerCase()) && <span className={s.cueWho}>{show(cueName)}</span>}
            {plan && lineMarks.map(mark => (
              <span key={mark.id} className={s.smartCueBadge} style={{ background: markColor(plan, mark) }}>{markNumber(plan, mark)}</span>
            ))}
            <span>
              {cueParts.map((part, index) => part.color
                ? <b key={index} className={s.smartCueWord} data-ahead={part.ahead ? '' : undefined} style={{ color: part.color }}>{part.text}</b>
                : part.ahead ? <span key={index} className={s.smartCueAhead}>{part.text}</span> : part.text)}
            </span>
          </div>
        )}
        {effects && !diagram && !brief && !intro && selection.index > 0 && sectionElapsed < 3 && (
          <ChapterCard key={'chapter' + selection.index} number={selection.index + 1} topic={topic}
            speaker={!captionsOpen && cueName !== primarySpeaker ? cueName : undefined} speakerTitle={cueTitle} />
        )}
        {effects && !poster && (!brief || topicStage && cueName !== illustration?.speaker) && cueName && cueName !== primarySpeaker && !recap && !captionsOpen
          && (intro || sectionElapsed >= 3) && <SpeakerPlate key={'speaker' + cueName} name={cueName} title={cueTitle} />}
        {recap && (
          <TopicRecap key={'recap' + selection.index + ':' + selection.revision} heading={labelFor('replay.motion.recap')}
            decisions={(slide.decisions ?? []).map(show)} todos={(slide.todos ?? []).map(show)}
            decisionLabel={labelFor((slide.decisions?.length ?? 0) === 1 ? 'replay.motion.decision' : 'replay.motion.decisions')}
            todoLabel={labelFor((slide.todos?.length ?? 0) === 1 ? 'replay.motion.todo' : 'replay.motion.todos')} />
        )}
        {primarySpeaker && (
          <div className={s.topicSpeaker} title={primarySpeaker}>
            <span aria-hidden="true" className={s.writingPlayAvatar} data-tone={toneOf(primarySpeaker)}>
              {getInitials(primarySpeaker)}
            </span>
            <bdi>{show(primarySpeaker)}</bdi>
          </div>
        )}
        {showPlay && !poster && (!brief || recap) && <ReplayPlayButton onPlay={toggle} />}
        {marksState && !buffering && !error && (
          <div className={s.smartMarksNote} role="status">
            {t(marksState === 'generating' ? 'replay.write.marksPreparing' : 'replay.write.marksUnavailable')}
          </div>
        )}
        {((buffering && showBuffering) || error) && (
          <div className={s.smartNotice} role={error ? 'alert' : 'status'}>
          {t(error === 'signIn' ? 'replay.write.voiceSignIn' :
              error === 'generation' ? 'replay.write.voiceGenerationFailed' :
              error === 'playback' ? 'replay.write.voicePlaybackFailed' : 'replay.write.preparingVoice')}
            {error && error !== 'signIn' && <button type="button" className={s.iconBtn} onClick={() => {
              wantsPlayback.current = true;
              retryNarration(error === 'playback' && (selection.refresh === true || !!clip));
            }}>{t('replay.write.retry')}</button>}
          </div>
        )}
      </div>
      {playbackHost && createPortal(
        <button type="button" className={s.primaryBtn + ' ' + s.writingIconLabel}
          onClick={toggle} disabled={!clip || Boolean(error)}>
          {playing ? <Pause aria-hidden="true" /> : <Play aria-hidden="true" />}
          <span>{t(playing ? 'replay.write.aiPause' : 'replay.write.aiPlay')}</span>
        </button>,
        playbackHost,
      )}
      {chartHost && createPortal(renderSpeakerChart(topicSource), chartHost)}
      {scriptHost && createPortal(<>{slides.map((part, index) => {
        // Product review frames have their own timeline, without an original meeting timestamp.
        const start = !onJump || part.specShotId ? null : part.startSec;
        const time = start === null
          ? `${formatClock(timestamps[index])}–${formatClock(timestamps[index + 1])}`
          : part.endSec === null || formatClock(start) === formatClock(part.endSec) ? formatClock(start) : `${formatClock(start)}–${formatClock(part.endSec)}`;
        const script = scripts[index];
        const active = index === selection.index;
        const speakers = writeChapters[index]?.speaker ? writeChapters[index].speaker.split(', ') : part.speaker ? [part.speaker] : [];
        // The speaker has a row of its own, so "name: question" titles keep only the question.
        const title = show(withoutLeadingName(part.title, speakers));
        return (
          <section key={index} ref={active ? activeText : undefined} aria-current={active || undefined}>
            <button type="button" className={s.writingPlayTime}
              title={start === null ? time : t('replay.present.jump', { time })}
              onClick={() => start === null || !onJump ? seekTopic(index) : onJump(start)}>{time.split('–')[0]}</button>
            <div className={s.writingPlayBody}>
              {speakers.length > 0 && <div className={s.writingPlaySpeakers}>
                {speakers.map(name => <span key={name} className={s.writingPlaySpeaker}>
                  <span className={s.writingPlayAvatar} data-tone={toneOf(name)} aria-hidden="true">{getInitials(name)}</span>{name}
                </span>)}
              </div>}
              <h3><button type="button" title={t('replay.jumpHere')}
                onClick={() => seekTopic(index)}>{title}</button></h3>
            <p>{script.phrases.map((phrase, position) => {
                const highlighted = active && position === phraseIndex;
                // Keep trailing whitespace outside the button so phrases can wrap naturally.
                const label = labels[index][position].trimEnd();
                return <span key={phrase.first}>
                  <button type="button" className={s.smartPhrase}
                    onClick={() => seekTopic(index, phraseFraction(script, phrase, timings[index]))}>
                    {highlighted ? <mark ref={activePhrase}>{label}</mark> : label}
                  </button>{phrase.text.slice(label.length)}
                </span>;
              })}</p>
            <ThemePreviews items={previews[index]} page={sections[index].page} language={presentation.language}
              start={timestamps[index]} duration={timestamps[index + 1] - timestamps[index]} look={look}
              recordingKey={recordingKey} seek={at => seekTopic(index, at)} progress={active ? progress : undefined}
              avatarActive={active && !!momentUse && !poster}
              playAvatar={avatar?.enabled && avatar.faces[index] ? at => seekTopic(index, at, true) : undefined}
              host={setPageHost} livePage={active ? inlinePage?.number : undefined} />
            </div>
          </section>
        );
      })}
      {/* Board 34 (G1): the summary's to-dos stay under the script while it plays. */}
      {doc.actions && doc.actions.length > 0 && <div className={s.summaryTodos}>
        <h3>{writingWords(presentation.language).todo} · {doc.actions.length}</h3>
        <ul className={s.writingDocChecks}>{doc.actions.map((action, index) => <li key={index}>
          <span>{show(action.text)}</span>
          {actionDetails(action) && <small>{action.sec !== null && onJump
            ? <button type="button" className={s.writingPlayTime} title={t('replay.jumpHere')} onClick={() => onJump(action.sec!)}>{actionDetails(action)}</button>
            : actionDetails(action)}</small>}
        </li>)}</ul>
      </div>}
      </>, scriptHost)}
      {upcoming && <audio preload="auto" src={upcoming.url} aria-hidden="true" />}
      <audio ref={audio} src={clip?.url} preload="auto"
        onLoadedMetadata={(event) => {
          if (!clip) return;
          const media = event.currentTarget;
          const target = selection.point ?? selection.fraction * clip.seconds;
          pendingSeek.current = target;
          if (target > 0) media.currentTime = target;
          setSeconds(target);
          if (wantsPlayback.current) playMedia(media);
        }}
        onRateChange={(event) => setRate(event.currentTarget.playbackRate)}
        onTimeUpdate={(event) => setSeconds(event.currentTarget.currentTime)}
        onSeeking={() => setBuffering(true)}
        onSeeked={(event) => { setBuffering(false); setSeconds(event.currentTarget.currentTime); }}
        onWaiting={() => setBuffering(true)}
        onCanPlay={(event) => {
          const media = event.currentTarget;
          if (!clip || media.getAttribute('src') !== clip.url) return;
          // A fresh WAV can have metadata before its requested range is
          // seekable. Reconcile once, without rewinding subsequent user seeks.
          const target = pendingSeek.current;
          pendingSeek.current = null;
          if (target !== null && target > 0 && Math.abs(media.currentTime - target) > 0.2)
            media.currentTime = target;
          setSeconds(media.currentTime);
          setBuffering(false);
        }}
        onPlaying={() => { setBuffering(false); setPlaying(true); }} onPause={event => {setSeconds(event.currentTarget.currentTime);setPlaying(false)}}
        onError={(event) => {
          if (!clip) return;
          const media = event.currentTarget;
          if (media.getAttribute('src') !== clip.url ||
              (media.currentSrc && media.currentSrc !== new URL(clip.url, document.baseURI).href)) return;
          if (!selection.refresh) {
            retryNarration(true);
            return;
          }
          setPlaying(false);
          setBuffering(false);
          setError('playback');
        }}
        onEnded={() => {
          setPlaying(false);
          const next = nextSection(selection.index);
          if (next >= 0) select(next);
          else {
            wantsPlayback.current = false;
            setEnded(true);
          }
        }} />
      <ReplayTransport markers={drawing.timeline(totalSeconds)} mediaRef={audio} time={elapsed} expectedDuration={totalSeconds}
        playing={playing} silent={false} presenting={false}
        playback={{ duration: totalSeconds, onToggle: toggle, onSeek: seek, playDisabled: !clip || !!error,
          pendingLength: measuring ? (selection.index + 1) + ' / ' + slides.length : undefined }}>
        {drawing.enter}
        {children}
      </ReplayTransport>
    </>
  );
}

/** One of six calm avatar tones, stable per name, so a speaker keeps a colour across topics. */
function toneOf(name: string): number {
  let hash = 0;
  for (const char of name) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return hash % 6;
}
