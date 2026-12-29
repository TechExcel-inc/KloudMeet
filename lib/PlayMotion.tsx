'use client';

import type { CSSProperties } from 'react';
import s from '@/styles/PlayMotion.module.css';
import type { EndCardMark } from '@/lib/replayAnnotations';

/**
 * PlayMotion — the motion layer of AI Play
 *
 * Title intro, chapter cards and speaker name plates, drawn over the stage. Every animation is
 * CSS that pauses with playback (the stage carries data-paused), restarts only when what it
 * announces changes, and steps down to a plain fade under reduced motion.
 */

/** Words that sharpen and rise one after another. */
export function BlurWords({ text, delay = 0, step = 0.07 }: { text: string; delay?: number; step?: number }) {
  const words = text.split(/(\s+)/);
  let n = 0;
  return (
    <>
      {words.map((word, index) =>
        /^\s+$/.test(word) ? (
          word
        ) : (
          <span
            key={index}
            className={s.word}
            style={{ '--at': `${delay + n++ * step}s` } as CSSProperties}
          >
            {word}
          </span>
        ),
      )}
    </>
  );
}

/** Opening: the title rises out of blur, a light sweeps across, then the meeting's name fades in. */
export function TitleIntro({ title, meeting }: { title: string; meeting: string }) {
  return (
    <div className={s.intro} aria-hidden="true">
      <h2 className={s.introTitle}>
        <BlurWords text={title} delay={0.15} />
        <i className={s.sweep} />
      </h2>
      {meeting && meeting !== title && <p className={s.introMeeting}>{meeting}</p>}
    </div>
  );
}

/** Between topics: the number slides in, a fine line opens, the topic and speaker fade in. */
export function ChapterCard({ number, topic, speaker, speakerTitle }: { number: number; topic: string; speaker?: string; speakerTitle?: string }) {
  return (
    <div className={s.chapter} aria-hidden="true">
      <b className={s.chapterNo}>{String(number).padStart(2, '0')}</b>
      <i className={s.chapterLine} />
      <div className={s.chapterText}>
        <strong>{topic}</strong>
        {speaker && <small>{speakerTitle ? `${speaker} · ${speakerTitle}` : speaker}</small>}
      </div>
    </div>
  );
}

/**
 * When the play ends: every annotation point pops in as a thumbnail, zoomed to its marks (boards 11/13),
 * then the KloudMeet mark. A play without annotations lists the topics it covered instead.
 */
export function EndCard({ title, topics, brand, marks = [] }: {
  title: string; topics: readonly string[]; brand: string; marks?: readonly EndCardMark[];
}) {
  const shown = topics.slice(0, 6);
  const count = marks.length || shown.length;
  return (
    <div className={s.endCard}>
      <strong className={s.endTitle}>{title}</strong>
      {marks.length ? (
        <ol className={s.endMarks} data-count={marks.length}>
          {marks.map((mark, i) => <li key={mark.n} style={{ '--i': i, '--mark': mark.color } as CSSProperties}>
            <span className={s.endThumb}>
              {mark.src && <span className={s.endShot} style={zoomTo(mark.box)}>
                <img src={mark.src} alt="" draggable={false} />
                {mark.box && <i style={{ left: mark.box[0] * 100 + '%', top: mark.box[1] * 100 + '%',
                  width: (mark.box[2] - mark.box[0]) * 100 + '%', height: (mark.box[3] - mark.box[1]) * 100 + '%' }} />}
              </span>}
              <b>{mark.n}</b>
            </span>
            <span className={s.endMarkLabel}>{mark.label}</span>
          </li>)}
        </ol>
      ) : (
        <ol className={s.endTopics} data-count={shown.length}>
          {shown.map((topic, i) => <li key={i} style={{ '--i': i } as CSSProperties}>
            <b>{String(i + 1).padStart(2, '0')}</b><span>{topic}</span>
          </li>)}
        </ol>
      )}
      <small className={s.endBrand} style={{ '--i': count } as CSSProperties}>{brand}</small>
    </div>
  );
}

/** Zooms a thumbnail in on the marks, at most 2.4x, keeping them in the middle where the edges allow. */
function zoomTo(box: EndCardMark['box']): CSSProperties | undefined {
  if (!box) return undefined;
  const scale = Math.min(2.4, Math.max(1, 0.8 / Math.max(box[2] - box[0], box[3] - box[1], 0.01)));
  if (scale === 1) return undefined;
  const cx = (box[0] + box[2]) / 2, cy = (box[1] + box[3]) / 2;
  const shift = (c: number) => Math.min(0, Math.max(1 / scale - 1, 0.5 / scale - c)) * 100;
  return { transform: `scale(${scale}) translate(${shift(cx)}%, ${shift(cy)}%)` };
}

/** When someone else starts talking: their name plate slides in at the lower left, with a voice meter.
 * A job title from their profile shows on a second line (board 26). */
export function SpeakerPlate({ name, title }: { name: string; title?: string }) {
  const initial = Array.from(name.trim())[0]?.toUpperCase() ?? '?';
  return (
    <div className={s.speaker} aria-hidden="true">
      <span className={s.avatar}>{initial}</span>
      {title
        ? <span className={s.speakerText}><span className={s.speakerName}>{name}</span><small className={s.speakerTitle}>{title}</small></span>
        : <span className={s.speakerName}>{name}</span>}
      <span className={s.wave}>
        <i />
        <i />
        <i />
        <i />
      </span>
    </div>
  );
}

/** The slow glow behind title and text frames. */
export function Aurora() {
  return (
    <div className={s.aurora} aria-hidden="true">
      <i />
      <i />
      <i />
    </div>
  );
}

/**
 * Splits a caption so words already read stand out and words still to come wait in dim.
 * `said` counts characters of `text` already read.
 */
export function captionSaid(full: string, shown: string, saidInFull: number): number {
  // `shown` is `full` with a leading speaker name taken off.
  const cut = full.endsWith(shown) ? full.length - shown.length : 0;
  return Math.max(0, Math.min(shown.length, saidInFull - cut));
}

/** Seconds a topic's recap stays up at the end of the topic. */
export const RECAP_SECONDS = 4.5;
/** When each recap point appears, in seconds after the recap opens. */
export function recapPointAt(index: number) {
  return 0.35 + index * 0.5;
}

/**
 * Show the final counts immediately, even when seeking into the last second.
 */
export function TopicRecap({
  heading,
  decisions,
  todos,
  decisionLabel,
  todoLabel,
}: {
  heading: string;
  decisions: readonly string[];
  todos: readonly string[];
  decisionLabel: string;
  todoLabel: string;
}) {
  const points = [
    ...decisions.map((text) => ({ text, kind: 'decision' as const })),
    ...todos.map((text) => ({ text, kind: 'todo' as const })),
  ];
  return (
    <div className={s.recap} aria-hidden="true">
      <div className={s.recapPoints}>
        <h3>
          <BlurWords text={heading} />
        </h3>
        {points.map((point, index) => (
          <p key={index} data-kind={point.kind} style={{ '--at': `${recapPointAt(index)}s` } as CSSProperties}>
            <i>{point.kind === 'decision' ? '✓' : ''}</i>
            <span>{point.text}</span>
          </p>
        ))}
      </div>
      <div className={s.recapCounts}>
        {decisions.length > 0 && (
          <div>
            <span className={s.count}>{decisions.length}</span>
            {decisionLabel}
          </div>
        )}
        {todos.length > 0 && (
          <div>
            <span className={s.count} data-tone="amber">{todos.length}</span>
            {todoLabel}
          </div>
        )}
      </div>
    </div>
  );
}
