'use client';

import type { CSSProperties } from 'react';
import s from '@/styles/PlayMotion.module.css';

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
export function ChapterCard({ number, topic, speaker }: { number: number; topic: string; speaker?: string }) {
  return (
    <div className={s.chapter} aria-hidden="true">
      <b className={s.chapterNo}>{String(number).padStart(2, '0')}</b>
      <i className={s.chapterLine} />
      <div className={s.chapterText}>
        <strong>{topic}</strong>
        {speaker && <small>{speaker}</small>}
      </div>
    </div>
  );
}

/** When the play ends: the topics it covered pop in one by one, then the KloudMeet mark. */
export function EndCard({ title, topics, brand }: { title: string; topics: readonly string[]; brand: string }) {
  const shown = topics.slice(0, 6);
  return (
    <div className={s.endCard}>
      <strong className={s.endTitle}>{title}</strong>
      <ol className={s.endTopics} data-count={shown.length}>
        {shown.map((topic, i) => <li key={i} style={{ '--i': i } as CSSProperties}>
          <b>{String(i + 1).padStart(2, '0')}</b><span>{topic}</span>
        </li>)}
      </ol>
      <small className={s.endBrand} style={{ '--i': shown.length } as CSSProperties}>{brand}</small>
    </div>
  );
}

/** When someone else starts talking: their name plate slides in at the lower left, with a voice meter. */
export function SpeakerPlate({ name }: { name: string }) {
  const initial = Array.from(name.trim())[0]?.toUpperCase() ?? '?';
  return (
    <div className={s.speaker} aria-hidden="true">
      <span className={s.avatar}>{initial}</span>
      <span className={s.speakerName}>{name}</span>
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
