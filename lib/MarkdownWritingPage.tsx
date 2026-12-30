'use client';

import { reviewShots } from './specReview';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Loader2, Menu, Pause, Pencil, Play } from 'lucide-react';
import { authFetch } from '@/lib/kloudSession';
import { useI18n } from '@/lib/i18n';
import type { MeetingPresentation } from '@/lib/meetingPresentation';
import { writingSharePath } from '@/lib/recordingReplayPath';
import type { ReplayWriting } from '@/lib/replayWriting';
import type { ShareShot } from '@/lib/shareShot';
import { clock, documentKind, writingDocument } from '@/lib/writingDocument';
import { WritingDocumentView, viewShots } from '@/lib/WritingDocumentView';
import { fetchNarrationClip, narrationErrorOf, type NarrationClip, type NarrationError } from '@/lib/writingNarrationClip';
import { cueSpan, followScrollTop, playbackCue, playbackSections } from '@/lib/writingPlayback';
import { alignedEnds } from './replayAnnotations';
import { useReplayDrawing, replayPlan } from './ReplayDrawing';
import { DocPlayLaser } from '@/lib/DocPlayLaser';
import { planShotMarks, readWritingMarks, type ShotPlan, type WritingMarks } from '@/lib/writingMarks';
import s from '@/styles/Replay.module.css';

const RATES = [1, 1.25, 1.5] as const;

/** Scroll with an ease in and out, like a presenter moving the page; a newer move takes over. */
function glide(scroller: HTMLElement, top: number, reduced: boolean, frame: { current: number }) {
  cancelAnimationFrame(frame.current);
  if (reduced) {
    scroller.scrollTop = top;
    return;
  }
  const from = scroller.scrollTop;
  const distance = top - from;
  const duration = Math.min(950, Math.max(420, Math.abs(distance) * 0.55));
  const begin = performance.now();
  const step = (now: number) => {
    const progress = Math.min(1, (now - begin) / duration);
    const eased = progress < 0.5 ? 4 * progress ** 3 : 1 - (-2 * progress + 2) ** 3 / 2;
    scroller.scrollTop = from + distance * eased;
    if (progress < 1) frame.current = requestAnimationFrame(step);
  };
  frame.current = requestAnimationFrame(step);
}

/**
 * MarkdownWritingPage — the Markdown document as a page that can be played
 *
 * The same text and placement as the .md file, screenshots full size. The floating toolbar reads
 * it aloud in document order and highlights the sentence being read. Playing lives in the page
 * only: the file stays plain Markdown.
 */
export function MarkdownWritingPage({ languagePicker, recordingKey, writing, presentation, shots, regenerating, notice, onEdit, origin }: {
  recordingKey: string;
  writing: ReplayWriting;
  presentation: MeetingPresentation;
  shots: ShareShot[];
  /** The text is being written again; what is shown is the version before */
  regenerating: boolean;
  /** Something to tell about the last change */
  notice?: { text: string; alert: boolean };
  /** Set for whoever manages the recording */
  languagePicker?: React.ReactNode;
  onEdit?: () => void;
  /** Meeting this write came from, shown beside LiveDoc Annotations */
  origin?: { href: string; meetingId: number | null; length: number };
}) {
  const { t } = useI18n();
  const writingId = writing.id;
  const doc = useMemo(() => writingDocument(writing, presentation, viewShots(reviewShots(presentation, recordingKey, shots))), [writing, presentation, recordingKey, shots]);
  const queue = useMemo(() => playbackSections(doc), [doc]);
  const blocksOf = useMemo(() => new Map(doc.groups.flatMap(group => group.sections).map(section => [section.index, section.blocks])), [doc]);

  const root = useRef<HTMLDivElement>(null);
  const page = useRef<HTMLElement>(null);
  const scrolling = useRef(0);
  const shownSection = useRef<number | null>(null);
  const audio = useRef<HTMLAudioElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const stop = useRef<AbortController | null>(null);
  const clips = useRef(new Map<number, Promise<NarrationClip>>());
  const wantsPlayback = useRef(false);
  const pausedPoint = useRef<number | undefined>(undefined);
  const startFraction = useRef(0);
  const request = useRef(0);
  const refreshed = useRef(false);
  /** Following comes back by itself a while after the last scroll by hand */
  const resumeTimer = useRef(0);

  /** Position in `queue`; null before the first play */
  const [at, setAt] = useState<number | null>(null);
  const [clip, setClip] = useState<NarrationClip | null>(null);
  const [seconds, setSeconds] = useState(0);
  const [durations, setDurations] = useState<Record<number, number>>({});
  const [playing, setPlaying] = useState(false);
  const [loading, setLoading] = useState(false);
  const [ended, setEnded] = useState(false);
  const [error, setError] = useState<NarrationError | null>(null);
  const [rate, setRate] = useState<number>(1);
  const [following, setFollowing] = useState(true);
  const [menuOpen, setMenuOpen] = useState(false);
  const [noSpeaker, setNoSpeaker] = useState(false);
  const [note, setNote] = useState<'copied' | 'markdownFailed' | 'linkFailed' | null>(null);
  const [marks, setMarks] = useState<WritingMarks | null>(null);
  const [wantMarks, setWantMarks] = useState(0);
  /** The drawings are being made, or could not be had */
  const [marksState, setMarksState] = useState<'generating' | 'unavailable' | null>(null);

  const title = writing.name || presentation.title;
  const kind = documentKind(doc);
  const file = `/api/recordings/${encodeURIComponent(recordingKey)}/writing/markdown?write=${encodeURIComponent(writingId)}`;

  useEffect(() => {
    const controller = new AbortController();
    const cache = clips.current;
    stop.current = controller;
    return () => {
      controller.abort();
      cache.clear();
    };
  }, [recordingKey, writingId]);

  function loadClip(position: number, refresh = false): Promise<NarrationClip> {
    const section = queue[position].index;
    const existing = clips.current.get(section);
    if (existing) return existing;
    const loaded = fetchNarrationClip(recordingKey, writingId, section, refresh, stop.current!.signal);
    clips.current.set(section, loaded);
    void loaded.then(value => setDurations(known => ({ ...known, [section]: value.seconds })))
      .catch(() => { if (clips.current.get(section) === loaded) clips.current.delete(section); });
    return loaded;
  }

  // Load existing marks automatically, request new ones only from the toolbar.
  useEffect(() => {
    if (regenerating) return;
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
          // Not asked for yet: nothing to tell. Otherwise it failed, ran out of time or the route is missing.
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
  }, [recordingKey, writingId, wantMarks, regenerating]);

  const plans = useMemo(() => {
    const out = new Map<string, ShotPlan>();
    if (!marks) return out;
    for (const [key, shot] of Object.entries(marks.shots)) {
      const section = queue.find(item => item.index === shot.section);
      const blocks = blocksOf.get(shot.section);
      const image = blocks?.findIndex(block => block.kind === 'image' && block.shot.key === key) ?? -1;
      const plan = section && blocks && image >= 0 ? planShotMarks(shot, section, blocks, image) : null;
      if (plan && (plan.ink.length || plan.marks.length)) out.set(key, plan);
    }
    return out;
  }, [marks, queue, blocksOf]);

  function startMedia() {
    void audio.current?.play().catch(() => {
      // A newer section took over the element: that one starts itself.
      if (audio.current?.readyState === 0) return;
      wantsPlayback.current = false;
      setPlaying(false);
      setLoading(false);
    });
  }

  /** Nothing is requested (or generated) before someone presses Play. */
  function playFrom(position: number, fraction = 0, refresh = false, point?:number) {
    const media = audio.current;
    pausedPoint.current=point;
    wantsPlayback.current = point===undefined;
    setEnded(false);
    setError(null);
    if (!refresh && position === at && clip && media && media.readyState >= 1) {
      media.currentTime = point ?? fraction * clip.seconds;
      if(point===undefined) startMedia();
      else {media.pause();setSeconds(media.currentTime)}
      return;
    }
    media?.pause();
    checkSpeaker();
    if (refresh) clips.current.delete(queue[position].index);
    refreshed.current = refresh;
    startFraction.current = fraction;
    const current = ++request.current;
    setAt(position);
    setClip(null);
    setSeconds(0);
    setLoading(true);
    void loadClip(position, refresh).then(loaded => {
      if (current === request.current) setClip(loaded);
    }).catch((failure: unknown) => {
      if (current !== request.current || stop.current?.signal.aborted) return;
      wantsPlayback.current = false;
      setLoading(false);
      setError(narrationErrorOf(failure));
    });
  }

  const fraction = clip ? Math.min(1, seconds / clip.seconds) : startFraction.current;
  const busy = loading && wantsPlayback.current && !playing;

  // Chromium lists its speakers without asking; with none, playing is silent and looks broken.
  function checkSpeaker() {
    if (!('userAgentData' in navigator)) return;
    void navigator.mediaDevices?.enumerateDevices().then(devices => {
      setNoSpeaker(!devices.some(device => device.kind === 'audiooutput'));
    }).catch(() => undefined);
  }

  useEffect(() => {
    if (!regenerating) return;
    wantsPlayback.current = false;
    request.current++;
    audio.current?.pause();
    setLoading(false);
  }, [regenerating]);

  function toggle() {
    if (regenerating) return;
    if (playing || busy) {
      wantsPlayback.current = false;
      audio.current?.pause();
      setLoading(false);
      return;
    }
    setFollowing(true);
    if (at === null || ended) playFrom(0);
    else playFrom(at, fraction, error === 'playback');
  }

  // Prepare the next section while this one plays, so reading goes on without a gap.
  useEffect(() => {
    if (playing && at !== null && at + 1 < queue.length) void loadClip(at + 1).catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, at, queue.length]);

  const section = at === null ? undefined : queue[at];
  const current = useMemo(() => {
    if (!section || !clip?.pauses?.length) return section;
    const ends = alignedEnds(section.lines.map(item => item.end), clip.seconds, clip.pauses);
    return {...section, lines: section.lines.map((item,i) => ({...item, end: ends[i]}))};
  }, [section, clip]);
  const cue = current && !ended ? playbackCue(current, blocksOf.get(current.index) ?? [], fraction) : null;
  const cueKey = cue ? `${cue.section}:${cue.block}:${cue.sentence}` : '';

  const span = current && cue ? cueSpan(current, fraction) : null;
  const block = cue && cue.image !== null ? blocksOf.get(cue.section)?.[cue.image] : null;
  const shot = block?.kind === 'image' ? block.shot : null;
  const [decoded, setDecoded] = useState<Set<string>>(() => new Set());
  const line = cue?.line ?? 0;
  const plan = shot ? plans.get(shot.key) ?? null : null;
  const lengths = queue.map(section => durations[section.index] ?? presentation.slides[section.index].seconds);
  const starts:number[]=[];
  let running=0;
  queue.forEach((part,i)=>{starts[part.index]=running;running+=lengths[i]});
  const drawing = useReplayDrawing({
    starts, audio, seconds, inkSeconds: plan?.inkSeconds ?? 0,
    lineStart: (current?.lines[line - 1]?.end ?? 0) * (clip?.seconds ?? 0),
    lineEnd: (current?.lines[line]?.end ?? 1) * (clip?.seconds ?? 0),
    jump:(index,time)=>{
      const position=queue.findIndex(part=>part.index===index);
      if(position<0)return;
      setFollowing(true);
      playFrom(position,0,false,time);
    },
    recordingKey, writingId, section: cue?.section ?? 0, line,
    frame: shot && decoded.has(shot.url) ? 'shot:' + (shot.id ?? 'at-' + shot.startMs) : null,
    paused: !playing && !loading && !error && !regenerating,
    proposals: plan?.marks.filter(mark => mark.line === line) ?? [],
    requestAI: !marks ? () => {setMarksState('generating'); setWantMarks(n => n+1)} : undefined,
    busy: marksState === 'generating',
    origin,
    totalSeconds: lengths.reduce((sum, length) => sum + length, 0),
  });
  const shown = shot ? replayPlan(plan, drawing) : null;
  const penClock = useMemo(() => current && clip ? {
    audio, start: (current.lines[line-1]?.end ?? 0)*clip.seconds,
    end: (current.lines[line]?.end ?? 1)*clip.seconds,
  } : undefined, [current, clip, line]);
  useEffect(() => {
    if (drawing.editing) cancelAnimationFrame(scrolling.current);
  }, [drawing.editing]);

  // Keep what is being read in sight: the section's heading as it starts, the sentence in the
  // upper third, and the screenshot the sentence leads to.
  useEffect(() => {
    const scroller = root.current;
    if (!following || !scroller) {
      cancelAnimationFrame(scrolling.current);
      return;
    }
    if (!cue) return;
    const mark = scroller.querySelector('[data-reading]');
    if (!mark) return;
    const origin = scroller.getBoundingClientRect().top - scroller.scrollTop;
    const box = (element: Element) => {
      const rect = element.getBoundingClientRect();
      return { top: rect.top - origin, bottom: rect.bottom - origin };
    };
    const sentence = box(mark);
    const shot = scroller.querySelector('[data-reading-shot]');
    const heading = scroller.querySelector('[data-reading-section]');
    const startsSection = shownSection.current !== cue.section;
    shownSection.current = cue.section;
    const top = followScrollTop({ top: scroller.scrollTop, height: scroller.clientHeight }, {
      markTop: sentence.top,
      markBottom: sentence.bottom,
      ...(shot ? { shotTop: box(shot).top, shotBottom: box(shot).bottom } : {}),
      ...(startsSection && heading ? { headingTop: box(heading).top } : {}),
    });
    if (top === null) return;
    glide(scroller, top, window.matchMedia('(prefers-reduced-motion: reduce)').matches, scrolling);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cueKey, following]);

  useEffect(() => () => {
    cancelAnimationFrame(scrolling.current);
    window.clearTimeout(resumeTimer.current);
  }, []);

  /** Reading on your own pauses following; it comes back 4 seconds after the last scroll. */
  function readOnOwn() {
    setFollowing(false);
    window.clearTimeout(resumeTimer.current);
    resumeTimer.current = window.setTimeout(() => setFollowing(true), 4000);
  }
  const readOnOwnRef = useRef(readOnOwn);
  readOnOwnRef.current = readOnOwn;

  // Space plays or pauses, unless it belongs to what has the focus.
  const toggleRef = useRef(toggle);
  toggleRef.current = queue.length ? toggle : () => undefined;

  // Opened from the menu's Play AI Write LiveDoc: start reading once, then drop the flag from the address.
  const autoPlayed = useRef(false);
  useEffect(() => {
    if (autoPlayed.current || regenerating || !queue.length) return;
    const url = new URL(window.location.href);
    if (url.searchParams.get('play') !== '1') return;
    autoPlayed.current = true;
    url.searchParams.delete('play');
    window.history.replaceState(window.history.state, '', url.toString());
    toggleRef.current();
  }, [regenerating, queue.length]);
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null;
      if (event.key === 'Escape') setMenuOpen(false);
      if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End'].includes(event.key)
        && !target?.closest('input, textarea, select, [contenteditable="true"]')) readOnOwnRef.current();
      if (event.key !== ' ' || event.repeat || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
      if (target?.closest('dialog, input, textarea, select, button, a, [contenteditable="true"]')) return;
      event.preventDefault();
      toggleRef.current();
    }
    function onPointer(event: PointerEvent) {
      // A click never stops following: only scrolling by hand does, for a while.
      if (!menu.current?.contains(event.target as Node)) setMenuOpen(false);
    }
    window.addEventListener('keydown', onKey);
    window.addEventListener('pointerdown', onPointer);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('pointerdown', onPointer);
    };
  }, []);

  // Saying the drawings are unavailable once is enough; playing goes on without them.
  useEffect(() => {
    if (marksState !== 'unavailable') return;
    const timer = window.setTimeout(() => setMarksState(null), 6000);
    return () => window.clearTimeout(timer);
  }, [marksState]);

  useEffect(() => {
    if (!note) return;
    const timer = window.setTimeout(() => setNote(null), 3000);
    return () => window.clearTimeout(timer);
  }, [note]);

  const total = lengths.reduce((sum, length) => sum + length, 0);
  const elapsed = ended ? total : at === null ? 0
    : lengths.slice(0, at).reduce((sum, length) => sum + length, 0) + fraction * lengths[at];

  function copyMarkdown() {
    setMenuOpen(false);
    void authFetch(file, { cache: 'no-store' }).then(async response => {
      if (!response.ok) throw new Error('Could not load Markdown');
      await navigator.clipboard.writeText(await response.text());
      setNote('copied');
    }).catch(() => setNote('markdownFailed'));
  }

  async function copyLink() {
    setMenuOpen(false);
    try {
      await navigator.clipboard.writeText(window.location.origin + writingSharePath(recordingKey, writing, 'md'));
      setNote('copied');
    } catch {
      setNote('linkFailed');
    }
  }

  const label = t(playing || busy ? 'replay.pause' : 'replay.write.aiPlay');
  const errorKey = error === 'signIn' ? 'replay.write.voiceSignIn'
    : error === 'generation' ? 'replay.write.voiceGenerationFailed' : 'replay.write.voicePlaybackFailed';
  const noteKey = note === 'copied' ? 'replay.write.linkCopied'
    : note === 'markdownFailed' ? 'replay.write.markdownCopyFailed' : 'replay.write.copyLinkFailed';
  const marksNote = marksState === 'generating' ? t('replay.write.marksPreparing')
    : marksState === 'unavailable' ? t('replay.write.marksUnavailable') : '';
  const message = note ? t(noteKey) : error ? t(errorKey) : busy ? t('replay.write.preparingVoice')
    : regenerating ? t('replay.write.regenerating') : notice ? notice.text : noSpeaker && playing ? t('replay.write.noSpeaker')
      : marksNote;
  const alert = note ? note !== 'copied' : !!error || (!busy && !regenerating && (notice ? notice.alert : noSpeaker && playing));

  return <div ref={root} className={s.sharedWritingScroll} onWheel={readOnOwn} onTouchMove={readOnOwn}>
    <div className={s.docDrawingBar}>{drawing.toolbar}{drawing.timeline(total)}</div>
    <div className={s.docPlayBar} role="toolbar" aria-label={t('replay.write.aiPlay')}>
      {queue.length > 0 && <>
        <button type="button" className={s.docPlayBtn} onClick={toggle} title={label} disabled={regenerating}>
          {busy || regenerating ? <Loader2 className={s.docPlaySpin} size={16} aria-hidden="true" />
            : playing ? <Pause size={16} aria-hidden="true" /> : <Play size={16} aria-hidden="true" />}
          <span>{label}</span>
        </button>
        <span className={s.docPlayTime}>{clock(elapsed)} / {clock(total)}</span>
        {drawing.enter}
      </>}
      {languagePicker}
      {onEdit && <button type="button" className={s.iconBtn + ' ' + s.docPlayEdit} disabled={regenerating} title={t('replay.write.editTitle')}
        aria-label={t('replay.write.editTitle')} onClick={() => {
          audio.current?.pause();
          wantsPlayback.current = false;
          setLoading(false);
          onEdit();
        }}>
        <Pencil size={16} aria-hidden="true" />
      </button>}
      <div ref={menu} className={s.docPlayMenuWrap}>
        <button type="button" className={s.iconBtn} aria-expanded={menuOpen} aria-label={t('replay.write.docMenu')}
          title={t('replay.write.docMenu')} onClick={() => setMenuOpen(open => !open)}>
          <Menu size={18} aria-hidden="true" />
        </button>
        {menuOpen && <div className={s.docPlayMenu}>
          <button type="button" onClick={copyMarkdown}>{t('replay.write.copyMarkdown')}</button>
          <a href={`${file}&download=1`} onClick={() => setMenuOpen(false)}>{t('replay.write.downloadMarkdown')}</a>
          <button type="button" onClick={() => void copyLink()}>{t('replay.write.copyLink')}</button>
          {queue.length > 0 && <div className={s.docPlayRates} role="group" aria-label={t('replay.write.playSpeed')}>
            <span>{t('replay.write.playSpeed')}</span>
            {RATES.map(value => <button key={value} type="button" aria-pressed={rate === value} onClick={() => {
              setRate(value);
              if (audio.current) audio.current.playbackRate = value;
            }}>{value}x</button>)}
          </div>}
        </div>}
      </div>
      {message && !menuOpen && <p className={s.docPlayMessage} role={alert ? 'alert' : 'status'}>{message}</p>}
    </div>
    {playing && !following && <button type="button" className={s.docPlayFollow} onClick={() => {
      window.clearTimeout(resumeTimer.current);
      setFollowing(true);
    }}>
      {t('replay.write.backToCurrent')}
    </button>}
    <main ref={page} className={`${s.sharedWritingPage} ${s.sharedWritingDoc} ${s.docPlayPage}`}
      data-playing={cue && (playing || busy) ? '' : undefined} data-presenting={at !== null && !ended ? '' : undefined}>
      <DocPlayLaser page={page} audio={audio} clipSeconds={clip?.seconds ?? null} span={span} active={playing && !!cue} />
      <h1>{title}</h1>
      {kind && <p className={s.muted}>{kind}</p>}
      {doc.description && <p className={s.muted}>{doc.description}</p>}
      <WritingDocumentView recordingKey={recordingKey} doc={doc} images="full" cue={cue} marks={shown && shot ? new Map([[shot.key,shown]]) : undefined}
        drawing={drawing} penClock={penClock} onDecoded={url => setDecoded(prev => new Set(prev).add(url))}
        paused={!playing || loading} onPlaySection={index => {
        const position = queue.findIndex(section => section.index === index);
        if (position < 0 || regenerating) return;
        setFollowing(true);
        playFrom(position);
      }} />
    </main>
    <audio ref={audio} src={clip?.url} preload="auto"
      onLoadedMetadata={event => {
        if (!clip) return;
        const media = event.currentTarget;
        media.currentTime = pausedPoint.current ?? startFraction.current * clip.seconds;
        media.playbackRate = rate;
        setSeconds(media.currentTime);
        setLoading(false);
        if (wantsPlayback.current) startMedia();
      }}
      onTimeUpdate={event => { if (clip) setSeconds(event.currentTarget.currentTime); }}
      onWaiting={() => setLoading(true)}
      onPlaying={() => { setLoading(false); setPlaying(true); }}
      onPause={event => {setPlaying(false);setSeconds(event.currentTarget.currentTime)}}
      onError={() => {
        if (!clip || at === null) return;
        // A saved address may have run out: ask for a fresh one once.
        if (!refreshed.current) {
          const resume = wantsPlayback.current;
          playFrom(at, fraction, true);
          wantsPlayback.current = resume;
          return;
        }
        wantsPlayback.current = false;
        setPlaying(false);
        setLoading(false);
        setError('playback');
      }}
      onEnded={() => {
        setPlaying(false);
        if (at !== null && at + 1 < queue.length) playFrom(at + 1);
        else {
          wantsPlayback.current = false;
          setEnded(true);
        }
      }} />
  </div>;
}
