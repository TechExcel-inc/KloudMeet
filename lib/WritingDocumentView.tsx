'use client';

import { sentenceCase } from './replayTypography';

import { TopicPreview } from './TopicIllustration';
import { CheckedReplayImage } from './CheckedReplayImage';
import { Fragment, useLayoutEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { useI18n } from '@/lib/i18n';
import type { ShareShot } from '@/lib/shareShot';
import {
  clock as timeLabel, screenLabel, sectionTime, writingWords, type WritingBlock, type WritingDocument, type WritingSection, type WritingShot,
} from '@/lib/writingDocument';
import { blockSentences, type PlaybackCue } from '@/lib/writingPlayback';
import { DocShotMarks, type PenClock } from '@/lib/DocShotMarks';
import type { ShotPlan } from '@/lib/writingMarks';
import s from '@/styles/Replay.module.css';

/** A replay screenshot as the document places it. */
export type ViewShot = ShareShot & WritingShot;

export function viewShots(shots: readonly ShareShot[] | undefined): ViewShot[] {
  return (shots ?? []).map(shot => ({ ...shot, key: String(shot.id ?? shot.url) }));
}

/**
 * WritingDocumentView — an AI Write laid out as its document
 *
 * The panel shows each screenshot as a thumbnail at its place in the text (a click enlarges
 * it); the shared page shows them full size. With `onSeek`, a section's heading, time and text
 * jump the replay to that part of the meeting. With `onPlaySection`, a section's time plays the
 * document from there; `cue` is the sentence being read and its screenshot, and `marks` the
 * drawings played over screenshots (by screenshot key).
 */
export function WritingDocumentView({ doc, recordingKey, images, onSeek, cue, onPlaySection, marks, paused = false, drawing, penClock, onDecoded }: {
  doc: WritingDocument<ViewShot>;
  recordingKey?: string;
  images: 'thumbnail' | 'full';
  onSeek?: (seconds: number) => void;
  cue?: PlaybackCue | null;
  onPlaySection?: (index: number) => void;
  marks?: ReadonlyMap<string, ShotPlan>;
  /** Playback is paused: drawings in progress hold still */
  paused?: boolean;
  drawing?: {layer:React.ReactNode; editing:boolean};
  penClock?: PenClock;
  onDecoded?: (url:string)=>void;
}) {
  const { t } = useI18n();
  const words = writingWords(doc.language);
  const [enlarged, setEnlarged] = useState<{ shot: ViewShot; seconds: number }>();
  const viewer = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    if (enlarged && !viewer.current?.open) viewer.current?.showModal();
  }, [enlarged]);

  const enlargedShot = enlarged && doc.groups.flatMap(g => g.sections).flatMap(s => s.blocks)
    .find(b => b.kind === 'image' && b.shot.key === enlarged.shot.key);
  function figure(block: Extract<WritingBlock<ViewShot>, { kind: 'image' }>, key: number, reading: PlaybackCue | null) {
    const label = screenLabel(doc.language, block.seconds);
    const showing = reading?.image === key;
    const plan = showing ? marks?.get(block.shot.key) : undefined;
    return <CheckedReplayImage key={key} shot={block.shot} recordingKey={recordingKey}>
      {onError => images === 'full' ? (
      <figure key={key} className={showing ? `${s.writingDocFigure} ${s.docPlayShot}` : s.writingDocFigure}
        data-reading-shot={showing ? '' : undefined}>
        <span className={s.docShotFrame}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={block.shot.url} onError={onError} alt={label} onLoad={event => {
            event.currentTarget.dataset.topicCapture = 'ready';
            onDecoded?.(block.shot.url);
          }} />
          {showing && drawing?.layer}
          {plan && reading && <DocShotMarks plan={plan} line={reading.line} paused={paused} clock={penClock} preview={drawing?.editing} />}
        </span>
        <figcaption>{label}</figcaption>
      </figure>
    ) : (
      <button key={key} type="button" className={s.writingDocThumb} title={t('replay.write.enlargeShot')}
        aria-label={`${t('replay.write.enlargeShot')}: ${label}`} onClick={() => setEnlarged({ shot: block.shot, seconds: block.seconds })}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={block.shot.url} onError={onError} alt="" loading="lazy"
          onLoad={event => { event.currentTarget.dataset.topicCapture = 'ready'; }} />
        <span>{label}</span>
      </button>
    )}</CheckedReplayImage>;
  }

  const show = (text: string) => sentenceCase(text, doc.language);

  /** A block's text, with the sentence being read marked. */
  function readable(block: Extract<WritingBlock<ViewShot>, { kind: 'text' | 'item' }>, at: number, reading: PlaybackCue | null) {
    if (reading?.block !== at) return show(block.text);
    const lines = blockSentences({...block, text: show(block.text)});
    return lines.map((line, index) => <Fragment key={index}>
      {index > 0 && !/[　-鿿＀-￯]$/.test(lines[index - 1]) && ' '}
      {index === reading.sentence ? <mark data-reading="" className={s.docPlayMark}>{line}</mark> : line}
    </Fragment>);
  }

  function body(section: WritingSection<ViewShot>) {
    const start = section.startSec;
    const out: React.ReactNode[] = [];
    const reading = cue?.section === section.index ? cue : null;
    let items: React.ReactNode[] = [];
    const flush = () => {
      if (items.length) out.push(<ul key={`list-${out.length}`} className={s.writingDocChecks}>{items.map((item, index) => <li key={index}>{item}</li>)}</ul>);
      items = [];
    };
    section.blocks.forEach((block, index) => {
      if (block.kind === 'item') {
        items.push(readable(block, index, reading));
        return;
      }
      flush();
      if (block.kind === 'image') out.push(figure(block, index, reading));
      else out.push(start !== null && onSeek ? (
        <button key={index} type="button" className={s.writingPlayText} title={t('replay.jumpHere')}
          onClick={() => onSeek(start)}>{show(block.text)}</button>
      ) : <p key={index} className={s.writingPlayText}>{readable(block, index, reading)}</p>);
    });
    flush();
    const decisions = section.decisions ?? [], todos = section.todos ?? [];
    if (decisions.length || todos.length) out.push(
      <div key="outcomes" className={s.writingDocOutcomes}>
        {decisions.length > 0 && <div>
          <strong>{words.decided}</strong>
          <ul>{decisions.map((text, index) => <li key={index}>{show(text)}</li>)}</ul>
        </div>}
        {todos.length > 0 && <div>
          <strong>{words.todo}</strong>
          <ul className={s.writingDocChecks}>{todos.map((text, index) => <li key={index}>{show(text)}</li>)}</ul>
        </div>}
      </div>);
    return out;
  }

  return <>
    {doc.groups.map((group, at) => (
      <div key={group.part ?? at} className={group.part ? s.writingDocPart : undefined}>
        {group.part && <h3 className={s.writingDocPartHead}>{words.parts[group.part]}</h3>}
        {group.part && !group.sections.length && <p className={s.muted}>{words.empty}</p>}
        {group.sections.map(section => {
          const time = sectionTime(section);
          const start = section.startSec;
          const Heading = group.part ? 'h4' : 'h3';
          const reading = cue?.section === section.index;
          return (
            <section key={section.index} className={reading ? `${s.writingPlay} ${s.docPlaySection}` : s.writingPlay}
              data-reading-section={reading ? '' : undefined}>
              <div className={s.writingPlayHead}>
                <Heading>{start !== null && onSeek ? (
                  <button type="button" title={t('replay.jumpHere')} onClick={() => onSeek(start)}>{show(section.title)}</button>
                ) : show(section.title)}</Heading>
                {time && (start !== null && onSeek ? <button type="button" className={s.writingPlayTime}
                  onClick={() => onSeek(start)}>{time}</button> : onPlaySection && section.blocks.some(block => block.kind !== 'image') ? <button type="button"
                  className={s.writingPlayTime} title={t('replay.write.playSection')} onClick={() => onPlaySection(section.index)}>{time}</button>
                  : <span className={s.writingPlayTime}>{time}</span>)}
              </div>
              {body(section)}
              <TopicPreview page={section.page} language={doc.language} full={images === 'full'}
                onSeek={onSeek} onPlay={onPlaySection ? () => onPlaySection(section.index)
                  : start !== null && onSeek ? () => onSeek(start) : undefined} />
            </section>
          );
        })}
      </div>
    ))}
    {doc.actions && doc.actions.length > 0 && (
      <section className={s.summaryTodos}>
        <h3>{words.todo} · {doc.actions.length}</h3>
        <ul className={s.writingDocChecks}>{doc.actions.map((action, index) => (
          <li key={index}>
            <span>{show(action.text)}</span>
            {(action.owner || action.due || action.sec !== null) && <small>
              {[action.owner, action.due].filter(Boolean).join(' · ')}
              {action.sec !== null && <>{(action.owner || action.due) && ' · '}{onSeek
                ? <button type="button" className={s.writingPlayTime} title={t('replay.jumpHere')} onClick={() => onSeek(action.sec!)}>{timeLabel(action.sec)}</button>
                : timeLabel(action.sec)}</>}
            </small>}
          </li>
        ))}</ul>
      </section>
    )}
    {doc.reviewTerms.length > 0 && (
      <section className={s.writingReview}>
        <h3>{words.review}</h3>
        <ul>{doc.reviewTerms.map(term => <li key={term}>{term}</li>)}</ul>
      </section>
    )}
    {enlarged && <dialog ref={viewer} className={s.writingShotViewer} aria-label={screenLabel(doc.language, enlarged.seconds)}
      onClose={() => setEnlarged(undefined)} onClick={event => {
        if (event.target === event.currentTarget) viewer.current?.close();
      }}>
      <header>
        <strong>{screenLabel(doc.language, enlarged.seconds)}</strong>
        {onSeek && <button type="button" className={s.replayBtn} onClick={() => {
          onSeek(enlarged.seconds);
          viewer.current?.close();
        }}>{t('replay.jumpHere')}</button>}
        <button type="button" className={s.iconBtn} aria-label={t('replay.write.close')} title={t('replay.write.close')}
          onClick={() => viewer.current?.close()}><X aria-hidden="true" /></button>
      </header>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={enlargedShot?.kind === 'image' ? enlargedShot.shot.url : enlarged.shot.url} onError={() => viewer.current?.close()} alt={screenLabel(doc.language, enlarged.seconds)} />
    </dialog>}
  </>;
}
