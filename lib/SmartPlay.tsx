'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Pause, Play } from 'lucide-react';
import { ReplayTransport } from '@/lib/ReplayTransport';
import { ReplayPlayButton } from '@/lib/ReplayPlayButton';
import { useI18n } from '@/lib/i18n';
import { LiveDocReplayStage, type LiveDocReplayInfo } from '@/lib/LiveDocReplayStage';
import { formatClock, narrationTokens } from '@/lib/notesReplay/captions';
import { speakSeconds, type MeetingPresentation } from '@/lib/meetingPresentation';
import { writingSourceSeconds, writingSpeakers, writingNarrationSpeakerLanes, type WritingTranscriptLine } from '@/lib/replayWriting';
import type { ShareShot } from '@/lib/shareShot';
import { screenLabel, writingDocument } from '@/lib/writingDocument';
import { viewShots } from '@/lib/WritingDocumentView';
import { fetchNarrationClip, narrationErrorOf, type NarrationClip, type NarrationError } from '@/lib/writingNarrationClip';
import { authFetch } from '@/lib/kloudSession';
import { SmartShotStage } from '@/lib/SmartShotStage';
import { markNumber } from '@/lib/DocShotMarks';
import { lineCue, playbackLengths, playbackSections } from '@/lib/writingPlayback';
import { marksFocus, planLineMarks } from '@/lib/writingMarks';
import { beatsShowing, readScriptPart, type ScriptPart } from '@/lib/writingScript';
import s from '@/styles/Replay.module.css';

type Selection = { index: number; fraction: number; revision: number; refresh?: boolean };
/** A section's illustrated script: made, being made, or none (its text is played) */
type PartState = ScriptPart | 'pending' | null;

/** Words of a narration grouped into phrases of about seven, for the highlight and the captions. */
function buildScript(pieces: readonly string[], byPiece: boolean) {
  const tokens: string[] = [];
  const phrases: { first: number; last: number; start: number; text: string }[] = [];
  const boundaries: number[] = [];
  let total = 0;
  for (const piece of pieces) {
    const own = narrationTokens(piece);
    let phraseStart = tokens.length;
    let phraseStartSeconds = total;
    own.forEach((token, at) => {
      tokens.push(token);
      const index = tokens.length - 1;
      total += Math.max(0.1, speakSeconds(token));
      boundaries.push(total);
      const end = at === own.length - 1 || (!byPiece && (index - phraseStart >= 7 || /[.!?。！？,，;；]$/u.test(token.trimEnd())));
      if (end) {
        phrases.push({ first: phraseStart, last: index, start: phraseStartSeconds, text: tokens.slice(phraseStart, index + 1).join('') });
        phraseStart = index + 1;
        phraseStartSeconds = total;
      }
    });
  }
  return { tokens, boundaries, total, phrases };
}

/** A section's beats as pieces of one text, spaced the way `scriptText` joins them. */
function beatPieces(beats: readonly string[], language: string): string[] {
  const tight = /^(zh|ja|ko)/i.test(language);
  return beats.map((beat, at) => beat.trim() + (tight || at === beats.length - 1 ? '' : ' '));
}

export function SmartPlay({
  recordingKey, writingId, presentation, shots, transcript, liveDoc, viewerName, scriptHost, captionsOpen, children, visualVideoUrl, autoPlay, chartHost, playbackHost, renderSpeakerChart,
}: {
  recordingKey: string;
  writingId: string;
  presentation: MeetingPresentation;
  shots: ShareShot[];
  transcript: readonly WritingTranscriptLine[];
  liveDoc: LiveDocReplayInfo | null;
  viewerName: string;
  scriptHost: HTMLElement | null;
  captionsOpen: boolean;
  children: ReactNode;
  visualVideoUrl?: string;
  autoPlay: boolean;
  chartHost: HTMLElement | null;
  playbackHost: HTMLElement | null;
  renderSpeakerChart: (
    lanes: ReturnType<typeof writingNarrationSpeakerLanes>,
    duration: number,
    onSeek: (time: number) => void,
    chapters: { id: number; startSec: number; endSec: number; topic: string; speaker: string }[],
    time: number,
  ) => ReactNode;
}) {
  const { t } = useI18n();
  const clipRequests = useRef(new Set<AbortController>());
  const audio = useRef<HTMLAudioElement>(null);
  const replayVisual = useRef<HTMLVideoElement>(null);
  const activeText = useRef<HTMLElement>(null);
  const activePhrase = useRef<HTMLElement>(null);
  const clips = useRef(new Map<number, Promise<NarrationClip>>());
  const didPreload = useRef(new Set<number>());
  const wantsPlayback = useRef(autoPlay);
  /** One section ended and the next is starting: still playing, nothing to announce */
  const advancingRef = useRef(false);
  const [advancing, setAdvancingState] = useState(false);
  const setAdvancing = useCallback((value: boolean) => {
    advancingRef.current = value;
    setAdvancingState(value);
  }, []);
  const [selection, setSelection] = useState<Selection>({ index: 0, fraction: 0, revision: 0 });
  const [clip, setClip] = useState<NarrationClip | null>(null);
  const [seconds, setSeconds] = useState(0);
  const [rate, setRate] = useState(1);
  const [durations, setDurations] = useState<Record<number, number>>({});
  const [playing, setPlaying] = useState(false);
  const [buffering, setBuffering] = useState(true);
  const [ended, setEnded] = useState(false);
  const [seekId, setSeekId] = useState(0);
  const [liveDocFailed, setLiveDocFailed] = useState(false);
  const [videoFailed, setVideoFailed] = useState(false);
  const onLiveDocFailure = useCallback(() => setLiveDocFailed(true), []);
  const [error, setError] = useState<NarrationError | null>(null);
  /** Illustrated scripts by section */
  const [parts, setParts] = useState<Record<number, PartState>>({});
  const partRequests = useRef(new Map<number, { generate: boolean; request: Promise<ScriptPart | null> }>());
  const slides = presentation.slides;
  const slide = slides[selection.index];
  const scripts = useMemo(() => slides.map(({ narration }, index) => {
    const part = parts[index];
    const beats = part && part !== 'pending' && part.beats.length ? part.beats : null;
    return { ...buildScript(beats ? beatPieces(beats, presentation.language) : [narration], !!beats), beats };
  }), [slides, parts, presentation.language]);
  // Each section's screenshots where the write's document puts them (the Markdown and PDF use the same
  // placement): `offset` counts the narration's characters, spaces left out, that come before the image.
  const viewed = useMemo(() => viewShots(shots), [shots]);
  const doc = useMemo(() => writingDocument({}, presentation, viewed), [presentation, viewed]);
  const queue = useMemo(() => playbackSections(doc), [doc]);
  const sectionShots = useMemo(() => {
    const sections = doc.groups.flatMap(group => group.sections);
    return slides.map((part, index) => {
      const start = part.startSec ?? 0;
      const span = Math.max(0, (part.endSec ?? start) - start);
      let offset = 0;
      return (sections.find(section => section.index === index)?.blocks ?? []).flatMap(block => {
        if (block.kind !== 'image') {
          offset += block.text.replace(/\s/g, '').length;
          return [];
        }
        // Play from just inside the image's moment, so playback shows this screen.
        const fraction = span > 0 ? Math.min(0.999, Math.max(0, (block.shot.startMs / 1000 - start) / span + 0.001)) : 0;
        return [{ shot: block.shot, seconds: block.seconds, offset, fraction }];
      });
    });
  }, [doc, slides]);
  const { tokens, boundaries, total, phrases } = scripts[selection.index];

  /**
   * A section's illustrated script. With `generate` (someone plays) a missing one is made, which
   * takes a little while; asked again with `generate` after a plain answer, it is made then.
   */
  const requestPart = useCallback((index: number, generate: boolean): Promise<ScriptPart | null> => {
    const known = partRequests.current.get(index);
    if (known && (known.generate || !generate)) return known.request;
    const url = `/api/recordings/${encodeURIComponent(recordingKey)}/writing/script?write=${encodeURIComponent(writingId)}&section=${index}${generate ? '&generate=1' : ''}`;
    const request = (async () => {
      for (let tries = 0; tries < 50; tries++) {
        const body = await authFetch(url, { cache: 'no-store' })
          .then(response => response.ok ? response.json() as Promise<{ status?: string; part?: unknown }> : null)
          .catch(() => null);
        if (body?.status === 'ready') return readScriptPart(body.part);
        if (body?.status !== 'generating') return null;
        if (tries === 0) setParts(values => values[index] && values[index] !== 'pending' ? values : { ...values, [index]: 'pending' });
        await new Promise<void>(resolve => window.setTimeout(resolve, 3000));
      }
      return null;
    })().then(part => {
      setParts(values => ({ ...values, [index]: part }));
      return part;
    });
    partRequests.current.set(index, { generate, request });
    return request;
  }, [recordingKey, writingId]);

  const requestClip = useCallback((index: number, refresh = false, script = false) => {
    const cacheKey = script ? -1 - index : index;
    const existing = clips.current.get(cacheKey);
    if (existing) return existing;
    const controller = new AbortController();
    clipRequests.current.add(controller);
    const request = fetchNarrationClip(recordingKey, writingId, index, refresh, controller.signal, script)
      .finally(() => clipRequests.current.delete(controller));
    clips.current.set(cacheKey, request);
    void request.catch(() => { if (clips.current.get(cacheKey) === request) clips.current.delete(cacheKey); });
    return request;
  }, [recordingKey, writingId]);

  /** The section's voice: its illustrated script when there is one, else its text. */
  const requestVoice = useCallback(async (index: number, refresh = false) => {
    const part = await requestPart(index, wantsPlayback.current);
    if (part?.beats.length) {
      try {
        return await requestClip(index, refresh, true);
      } catch {
        // The script's voice could not be had: play the text instead.
        setParts(values => ({ ...values, [index]: null }));
      }
    }
    return requestClip(index, refresh);
  }, [requestClip, requestPart]);

  useEffect(() => {
    const requests = clipRequests.current;
    const cache = clips.current;
    return () => {
      requests.forEach((controller) => controller.abort());
      cache.clear();
    };
  }, []);

  useEffect(() => {
    let current = true;
    setBuffering(true);
    if (!advancingRef.current) setPlaying(false);
    setClip(null);
    setError(null);
    setSeconds(0);
    void requestVoice(selection.index, selection.refresh).then((loaded) => {
      if (!current) return;
      setDurations((values) => ({ ...values, [selection.index]: loaded.seconds }));
      setClip(loaded);
    }).catch((failure: unknown) => {
      if (!current) return;
      setBuffering(false);
      setPlaying(false);
      setAdvancing(false);
      setError(narrationErrorOf(failure));
    });
    return () => { current = false; };
  }, [requestVoice, selection, setAdvancing]);

  useEffect(() => {
    if (!playing || selection.index + 1 >= slides.length || didPreload.current.has(selection.index)) return;
    didPreload.current.add(selection.index);
    const next = selection.index + 1;
    let current = true;
    void requestVoice(next).then((loaded) => {
      if (current) setDurations((values) => ({ ...values, [next]: loaded.seconds }));
    }).catch(() => undefined);
    return () => { current = false; };
  }, [playing, requestVoice, selection.index, slides.length]);

  useEffect(() => {
    activeText.current?.scrollIntoView({ block: 'start' });
  }, [selection.index, scriptHost]);

  const progress = clip ? Math.min(1, seconds / clip.seconds) : selection.fraction;
  const tokenIndex = boundaries.findIndex((boundary) => boundary > progress * total + 1e-7);
  const cueIndex = tokenIndex === -1 ? tokens.length - 1 : tokenIndex;
  const phraseIndex = phrases.findIndex(({ first, last }) => cueIndex >= first && cueIndex <= last);
  const sourceSeconds = writingSourceSeconds(slide, progress);
  const availableLiveDoc = liveDoc && !liveDocFailed && sourceSeconds !== null
    && sourceSeconds * 1000 + liveDoc.offsetMs >= 0 ? liveDoc : null;
  // What is shown. With an illustrated script: the screenshot, zoom and drawings of the beat being
  // said. Without one: the screenshot the document puts with the sentence, so it changes only
  // where the text moves on to it.
  const part = parts[selection.index];
  const illustrated = part && part !== 'pending' && part.beats.length ? part : null;
  const beat = illustrated ? Math.max(0, Math.min(illustrated.beats.length - 1, phraseIndex)) : 0;
  const documentShot = useMemo(() => {
    const section = queue.find(item => item.index === selection.index);
    const blocks = doc.groups.flatMap(group => group.sections).find(item => item.index === selection.index)?.blocks;
    if (!section || !blocks || illustrated) return null;
    const found = section.lines.findIndex(item => progress < item.end);
    const { image } = lineCue(section, blocks, found < 0 ? section.lines.length - 1 : found);
    const block = image === null ? null : blocks[image];
    return block?.kind === 'image' ? block.shot : null;
  }, [queue, doc, selection.index, illustrated, progress]);
  const beatShot = illustrated?.shows[beat]?.shot ?? null;
  const shot = illustrated ? (beatShot ? viewed.find(item => item.key === beatShot) ?? null : null) : documentShot;
  const shotKey = shot ? shot.key : null;
  const plan = useMemo(() => {
    const drawn = illustrated && shotKey ? illustrated.shots[shotKey] : undefined;
    if (!illustrated || !drawn || !shotKey) return null;
    const planned = planLineMarks(drawn, beatsShowing(illustrated, shotKey));
    return planned && (planned.ink.length || planned.marks.length) ? planned : null;
  }, [illustrated, shotKey]);
  const line = beat;
  const lineMarks = plan ? plan.marks.filter(mark => mark.line === beat) : [];
  const focus = illustrated?.shows[beat]?.focus ?? marksFocus(lineMarks);
  const originalSpeakers = useMemo(() => writingSpeakers(slide, transcript), [slide, transcript]);
  const timestamps = useMemo(() => playbackLengths(slides.map(part => part.seconds), durations)
    .reduce<number[]>((starts, length, index) => {
      starts.push(starts[index] + length);
      return starts;
    }, [0]), [slides, durations]);
  const totalSeconds = timestamps[slides.length];
  const speakerLanes = useMemo(() => writingNarrationSpeakerLanes(slides, transcript, timestamps),
    [slides, transcript, timestamps]);
  const writeChapters = useMemo(() => slides.map((part, index) => ({
    id: index,
    startSec: timestamps[index] ?? 0,
    endSec: timestamps[index + 1] ?? timestamps[index] ?? 0,
    topic: part.title,
    speaker: writingSpeakers(part, transcript).join(', '),
  })), [slides, timestamps, transcript]);
  const sectionSeconds = timestamps[selection.index + 1] - timestamps[selection.index];
  const elapsed = timestamps[selection.index] + progress * sectionSeconds;
  const activeNames = speakerLanes.flatMap(lane =>
    lane.segments.some(([from, to]) => elapsed >= from && (elapsed < to || (totalSeconds > 0 && elapsed >= totalSeconds && to >= totalSeconds)))
      ? [lane.name] : []);
  const cueName = [...new Set(activeNames.length ? activeNames : originalSpeakers)].join(', ');
  const sourceSpan = Math.max(0, (slide.endSec ?? 0) - (slide.startSec ?? 0));

  useEffect(() => {
    activePhrase.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [phraseIndex, selection.index, scriptHost]);

  const showReplayVisual = Boolean(visualVideoUrl && !videoFailed && !shot && !availableLiveDoc && sourceSeconds !== null);
  const visualRate = Math.max(0.1, Math.min(4, sourceSpan * rate / sectionSeconds));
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

  function select(index: number, fraction = 0, refresh = false) {
    audio.current?.pause();
    setClip(null);
    setSeconds(0);
    if (!advancingRef.current) setPlaying(false);
    setEnded(false);
    setSeekId((id) => id + 1);
    setSelection((prior) => ({ index, fraction, revision: prior.revision + 1, refresh }));
  }

  function playFrom(index: number, fraction = 0) {
    wantsPlayback.current = true;
    const media = audio.current;
    if (index === selection.index && clip && media && media.readyState >= 1) {
      seekSection(media, fraction * clip.seconds);
      playMedia(media);
    } else {
      select(index, fraction);
    }
  }

  function seekSection(media: HTMLAudioElement, time: number) {
    media.currentTime = time;
    setSeconds(media.currentTime);
    setSeekId((id) => id + 1);
    setEnded(false);
  }

  function retryNarration(refresh: boolean) {
    clips.current.delete(selection.index);
    clips.current.delete(-1 - selection.index);
    select(selection.index, progress, refresh);
  }

  function seek(time: number) {
    const index = timestamps.findIndex((_, next) => next < slides.length && time < timestamps[next + 1]);
    const target = index < 0 ? slides.length - 1 : index;
    const span = timestamps[target + 1] - timestamps[target];
    const fraction = Math.min(1, Math.max(0, (time - timestamps[target]) / span));
    if (target === selection.index && clip && audio.current && audio.current.readyState >= 1) {
      seekSection(audio.current, fraction * clip.seconds);
    } else {
      select(target, fraction);
    }
  }

  function playMedia(media: HTMLAudioElement) {
    void media.play().catch(() => {
      wantsPlayback.current = false;
      setBuffering(false);
      setPlaying(false);
      setAdvancing(false);
    });
  }

  function toggle() {
    if (playing) {
      wantsPlayback.current = false;
      audio.current?.pause();
      // Also between two sections, when the element is already paused.
      setPlaying(false);
      setAdvancing(false);
      return;
    }
    wantsPlayback.current = true;
    if (ended) select(0);
    // First play: make the section's illustrated script if it is not made yet.
    else if (parts[selection.index] === null && !partRequests.current.get(selection.index)?.generate) {
      clips.current.delete(selection.index);
      select(selection.index, progress);
    } else if (audio.current) playMedia(audio.current);
  }

  return (
    <>
      <div className={s.smartVisual}>
        {availableLiveDoc && (
          <div className={s.smartLiveDoc} hidden={sourceSeconds === null || !!shot}>
            <LiveDocReplayStage info={availableLiveDoc} viewerName={viewerName} speaker={null} fill fillClass={s.smartLiveDocFrame}
              onFailure={onLiveDocFailure}
              clock={{
                seconds: sourceSeconds ?? 0, playing: playing && !buffering && !shot && sourceSpan > 0,
                rate: visualRate,
                seekId,
              }} />
          </div>
        )}
        {visualVideoUrl && !videoFailed && !availableLiveDoc && (
          <video ref={replayVisual} src={visualVideoUrl} muted playsInline hidden={!showReplayVisual}
            onLoadedMetadata={syncReplayVisual} onError={() => setVideoFailed(true)} />
        )}
        {shot ? (
          <SmartShotStage key={`${selection.index}:${shotKey}`} src={shot.url} alt={t('replay.write.screenshot')}
            plan={plan} line={line} focus={focus} paused={!playing || buffering} />
        ) : (!availableLiveDoc || sourceSeconds === null) && !showReplayVisual && (
          <div className={s.smartTextVisual}><h3>{slide.title}</h3></div>
        )}
        {captionsOpen && cueIndex >= 0 && (
          <div className={s.smartCue}>
            {cueName && <span className={s.cueWho}>{cueName}</span>}
            {plan && lineMarks.map(mark => (
              <span key={mark.id} className={s.smartCueBadge} style={{ background: mark.color }}>{markNumber(plan, mark)}</span>
            ))}
            <span>{tokens.slice(Math.max(0, cueIndex - 5), cueIndex + 12).join('')}</span>
          </div>
        )}
        {!playing && clip && !buffering && !error && <ReplayPlayButton onPlay={toggle} />}
        {((buffering && !advancing) || error) && (
          <div className={s.smartNotice} role={error ? 'alert' : 'status'}>
            {t(error === 'signIn' ? 'replay.write.voiceSignIn' :
              error === 'generation' ? 'replay.write.voiceGenerationFailed' :
              error === 'playback' ? 'replay.write.voicePlaybackFailed' :
              part === 'pending' ? 'replay.write.marksPreparing' : 'replay.write.preparingVoice')}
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
      {chartHost && createPortal(renderSpeakerChart(speakerLanes, totalSeconds, seek, writeChapters, elapsed), chartHost)}
      {scriptHost && createPortal(slides.map((part, index) => {
        const time = `${formatClock(timestamps[index])}–${formatClock(timestamps[index + 1])}`;
        const script = scripts[index];
        const thumbnails = sectionShots[index];
        const active = index === selection.index;
        return (
          <section key={index} ref={active ? activeText : undefined} aria-current={active || undefined}>
            <div className={s.writingPlayHead}>
              <h3><button type="button" title={t('replay.jumpHere')}
                onClick={() => playFrom(index)}>{part.title}</button></h3>
              <button type="button" className={s.writingPlayTime} onClick={() => playFrom(index)}>{time}</button>
            </div>
            <p>{script.beats ? script.phrases.map((phrase, position) => {
              // The illustrated script: each beat, with its screenshot where the voice moves to it.
              const shows = (parts[index] as ScriptPart).shows;
              const key = shows[position]?.shot;
              const fresh = key && key !== shows[position - 1]?.shot ? viewed.find(item => item.key === key) : undefined;
              const highlighted = active && position === phraseIndex;
              const label = phrase.text.trimEnd();
              return <span key={phrase.first}>
                {fresh && (
                  <button type="button" className={s.writingDocThumb + ' ' + s.smartScriptThumb}
                    aria-label={t('replay.write.screenshot')} onClick={() => playFrom(index, phrase.start / script.total)}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={fresh.url} alt="" loading="lazy" />
                  </button>
                )}
                <button type="button" className={s.smartPhrase}
                  onClick={() => playFrom(index, phrase.start / script.total)}>
                  {highlighted ? <mark ref={activePhrase}>{label}</mark> : label}
                </button>{phrase.text.slice(label.length)}
              </span>;
            }) : (() => {
              let covered = 0;
              let placed = 0;
              return script.phrases.map((phrase, position) => {
                const highlighted = active && position === phraseIndex;
                // Keep trailing whitespace outside the button so phrases can wrap naturally.
                const label = phrase.text.trimEnd();
                covered += phrase.text.replace(/\s/g, '').length;
                // The screenshots that belong after the text read so far; the last phrase takes any left over.
                const from = placed;
                while (placed < thumbnails.length && (thumbnails[placed].offset <= covered || position === script.phrases.length - 1)) placed++;
                return <span key={phrase.first}>
                  <button type="button" className={s.smartPhrase}
                    onClick={() => playFrom(index, phrase.start / script.total)}>
                    {highlighted ? <mark ref={activePhrase}>{label}</mark> : label}
                  </button>{phrase.text.slice(label.length)}
                  {thumbnails.slice(from, placed).map(({ shot, fraction, seconds: shownAt }) => (
                    <button key={shot.key} type="button" className={s.writingDocThumb + ' ' + s.smartScriptThumb}
                      aria-label={`${t('replay.write.screenshot')} · ${screenLabel(presentation.language, shownAt)}`}
                      title={screenLabel(presentation.language, shownAt)} onClick={() => playFrom(index, fraction)}>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={shot.url} alt="" loading="lazy" />
                    </button>
                  ))}
                </span>;
              });
            })()}</p>
          </section>
        );
      }), scriptHost)}
      <audio ref={audio} src={clip?.url} preload="auto"
        onLoadedMetadata={(event) => {
          if (!clip) return;
          const media = event.currentTarget;
          media.currentTime = selection.fraction * clip.seconds;
          setSeconds(media.currentTime);
          setBuffering(false);
          if (wantsPlayback.current) playMedia(media);
        }}
        onRateChange={(event) => setRate(event.currentTarget.playbackRate)}
        onTimeUpdate={(event) => setSeconds(event.currentTarget.currentTime)}
        onSeeking={() => setBuffering(true)}
        onSeeked={(event) => { setBuffering(false); setSeconds(event.currentTarget.currentTime); }}
        onWaiting={() => setBuffering(true)} onCanPlay={() => setBuffering(false)}
        onPlaying={() => { setBuffering(false); setPlaying(true); setAdvancing(false); }}
        onPause={(event) => {
          // Reaching the end of a section is not a pause: the next one follows, still playing.
          if (event.currentTarget.ended && selection.index + 1 < slides.length) return;
          setPlaying(false);
        }}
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
          if (selection.index + 1 < slides.length) {
            setAdvancing(wantsPlayback.current);
            if (!wantsPlayback.current) setPlaying(false);
            select(selection.index + 1);
          } else {
            setPlaying(false);
            setEnded(true);
          }
        }} />
      <ReplayTransport mediaRef={audio} time={elapsed} expectedDuration={totalSeconds}
        playing={playing} silent={false} presenting={false}
        playback={{ duration: totalSeconds, onToggle: toggle, onSeek: seek, playDisabled: !clip || !!error }}>
        {children}
      </ReplayTransport>
    </>
  );
}
