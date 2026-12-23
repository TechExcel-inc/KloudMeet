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
