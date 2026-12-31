'use client';

import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, ArrowLeft, Check, Copy, Ellipsis, Globe, ImagePlus, LoaderCircle, Pause, Pencil, Play, Trash2 } from 'lucide-react';
import { LOCALE_OPTIONS, type Locale, useI18n } from './i18n';
import { FaceHint } from './PortraitFaceHint';
import { PortraitCrop } from './PortraitCrop';
import { judgeFaces } from './portraitFace';
import { useLipSyncAvailable, type PhotoFaces } from './portraitFace.client';
import { DEFAULT_WRITING_VOICE, WRITING_VOICES, isWritingVoice } from './replayWriting';
import {
  autoFrames, avatarLineLimit, frameWidths, zoomFrame, frameSoft, portraitLimits, portraitTypes, portraitUses, sameFrame, spokenSeconds, wideFrame,
  type AvatarClip, type AvatarClipKind, type AvatarClips, type Frame, type Frames, type PortraitUse,
} from './portraits';
import s from '../styles/AvatarPage.module.css';

const CLIP_SECONDS = 10;

/** Frames a photo by the face in it. A saved avatar without frames keeps the picture it already shows. */
export function framePhoto(photo: PhotoFaces | null, width: number, height: number, keepShown = false): Frames {
  const main = photo?.faces.slice().sort((a, b) => b.box.height - a.box.height)[0];
  const frames = autoFrames(width, height, main?.box);
  return keepShown ? { ...frames, window: wideFrame('window', width, height) } : frames;
}

/** Part of a photo, or of a video of the whole photo, filling its box. */
export function Framed({ frame, children }: { frame: Frame; children: React.ReactElement }) {
  return <span className={s.framed}>
    {React.cloneElement(children, { style: {
      width: 100 / frame.width + '%', height: 100 / frame.height + '%',
      left: (-frame.left / frame.width) * 100 + '%', top: (-frame.top / frame.height) * 100 + '%',
    } })}
  </span>;
}

function sizeOf(url: string) {
  return new Promise<{ width: number; height: number }>((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve({ width: image.naturalWidth, height: image.naturalHeight });
    image.onerror = () => reject(new Error());
    image.src = url;
  });
}

/** A page of AI Play with the avatar in one of its three places; plays the clip there when there is one. */
function Place({ use, photo, frame, clip, playing, onPlaying, label }: {
  use: PortraitUse; photo: string; frame: Frame; clip?: string; playing: boolean; onPlaying: (on: boolean) => void; label: string;
}) {
  const { t } = useI18n();
  const video = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    if (playing) void video.current?.play().catch(() => onPlaying(false));
    else video.current?.pause();
    // Only starting and stopping matters here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing]);
  return (
    <div className={s.preview}>
      <div className={s.place} data-use={use}>
        {use !== 'full' && <div className={s.words} aria-hidden="true">
          <b>{t('portraits.page.sampleTitle')}</b><span>{t('portraits.page.sampleText')}</span>
        </div>}
        <div className={s.person}>
          <Framed frame={frame}><img src={photo} alt="" draggable={false} /></Framed>
          {clip && <span className={s.moving} data-on={playing}>
            <Framed frame={frame}>
              <video ref={video} src={clip} playsInline preload="metadata" onEnded={() => onPlaying(false)} onError={() => onPlaying(false)} />
            </Framed>
          </span>}
        </div>
      </div>
      {clip && <button type="button" className={s.play} onClick={() => onPlaying(!playing)} aria-label={t(playing ? 'portraits.page.pause' : 'portraits.page.play', { place: label })}>
        {playing ? <Pause size={18} fill="currentColor" /> : <Play size={18} fill="currentColor" />}
      </button>}
    </div>
  );
}

export type AvatarChanges = { name?: string; person?: string; frames?: Frames };

/**
 * One avatar (board 36a): how it looks in the three places it can appear, and short clips of it
 * talking. A photo not saved yet has no `clips` and only sets its framing.
 */
export function AvatarPage({ id, name, person, people, url, photo: address, frames: saved, faces, busy, message, onBack, onSave, clips: clipsUrl, headers, onSampled, onReplace, onCopy, onDelete }: {
  id: string;
  name: string;
  person: string;
  people: string[];
  /** The picture shown until the whole photo loads */
  url: string;
  photo: string;
  frames?: Frames;
  faces: () => Promise<PhotoFaces | null>;
  busy: boolean;
  message: string;
  onBack: () => void;
  /** Resolves to whether it was saved. */
  onSave: (changes: AvatarChanges) => Promise<boolean>;
  clips?: string;
  headers?: Record<string, string>;
  onSampled?: () => void;
  onReplace?: (file: File) => void;
  onCopy?: () => void;
  onDelete?: () => void;
}) {
  const { t, locale, setLocale } = useI18n();
  const canTalk = useLipSyncAvailable();
  const file = useRef<HTMLInputElement>(null);
  const menu = useRef<HTMLDetailsElement>(null);
  const top = useRef<HTMLDivElement>(null);
  // Saving signs a new address for the same picture; keep the one already loaded.
  const [photo] = useState(address);
  const [size, setSize] = useState<{ width: number; height: number }>();
  const [found, setFound] = useState<PhotoFaces | null>();
  const [broken, setBroken] = useState(false);
  const [start, setStart] = useState<Frames | undefined>(saved);
  const [frames, setFrames] = useState<Frames | undefined>(saved);
  const [use, setUse] = useState<PortraitUse>('window');
  const [playing, setPlaying] = useState<PortraitUse>();
  const [renaming, setRenaming] = useState(false);
  const [title, setTitle] = useState(name);
  const [owner, setOwner] = useState(person);
  const [asking, setAsking] = useState<'leave' | 'delete'>();

  // The photo's size and the face in it set the first framing.
  useEffect(() => {
    let live = true;
    setBroken(false);
    void Promise.all([sizeOf(photo), faces()]).then(([measured, look]) => {
      if (!live) return;
      setSize(measured);
      setFound(look);
      const first = saved ?? framePhoto(look, measured.width, measured.height, !!clipsUrl);
      setStart(first);
      setFrames(first);
    }).catch(() => { if (live) setBroken(true); });
    return () => { live = false; };
    // A new photo is a new page; signed addresses alone change on every load.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);
  useEffect(() => { top.current?.scrollIntoView({ block: 'start' }); }, []);

  const limits = size && frameWidths(use, size.width, size.height);
  const moved = !!frames && !!start && portraitUses.some(key => !sameFrame(frames[key], start[key]));
  const renamed = title.trim() !== name || owner.trim() !== person;
  const dirty = moved || renamed;
  const auto = size && framePhoto(found ?? null, size.width, size.height);
  const verdict = canTalk && found && frames ? judgeFaces(found.faces, frames.window) : undefined;
  const places = portraitUses.map(key => ({ key, label: t('portraits.use.' + key), about: t('portraits.use.' + key + '.about') }));
  const label = places.find(place => place.key === use)!.label;

  async function save() {
    if (!title.trim()) { setRenaming(true); return false; }
    const ok = await onSave({
      ...(renamed ? { name: title.trim(), person: owner.trim() } : {}),
      ...((moved || !saved) && frames ? { frames } : {}),
    });
    if (ok) { setStart(frames); setRenaming(false); setAsking(undefined); }
    return ok;
  }
  function leave() {
    if (busy) return;
    if (dirty) setAsking('leave');
    else onBack();
  }
  const act = (work?: () => void) => () => { if (menu.current) menu.current.open = false; work?.(); };
  const more = clipsUrl && <>
    <button type="button" disabled={busy} onClick={act(() => file.current?.click())} title={t('portraits.page.replacePhoto')}><ImagePlus size={16} />{t('portraits.page.replacePhoto')}</button>
    <button type="button" disabled={busy} onClick={act(onCopy)}><Copy size={16} />{t('portraits.page.copy')}</button>
    <button type="button" disabled={busy} className={s.remove} onClick={act(() => setAsking('delete'))} aria-label={t('common.delete')}>
      <Trash2 size={17} aria-hidden="true" /><span>{t('common.delete')}</span>
    </button>
  </>;

  return (
    <div className={s.page} ref={top} onKeyDown={(e) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      if (menu.current?.open) menu.current.open = false;
      else if (asking) setAsking(undefined);
      else leave();
    }}>
      <div className={s.head}>
        <button type="button" className={s.icon} onClick={leave} disabled={busy} aria-label={t('portraits.page.back')} title={t('portraits.page.back')}><ArrowLeft size={20} /></button>
        <div className={s.names}>
          {renaming ? <div className={s.rename}>
            <label>{t('portraits.page.name')}<input autoFocus value={title} maxLength={portraitLimits.name} disabled={busy} onChange={e => setTitle(e.target.value)} aria-invalid={!title.trim()} /></label>
            <label>{t('portraits.page.person')}<input value={owner} maxLength={portraitLimits.name} list="avatar-people" disabled={busy} onChange={e => setOwner(e.target.value)} /></label>
            <datalist id="avatar-people">{people.map(p => <option key={p} value={p} />)}</datalist>
          </div> : <>
            <h2 id="portrait-title"><span>{title || name}</span>
              {clipsUrl && <button type="button" className={s.icon} disabled={busy} onClick={() => setRenaming(true)} aria-label={t('portraits.page.rename')} title={t('portraits.page.rename')}><Pencil size={16} /></button>}
            </h2>
            {owner && <p>{owner}</p>}
          </>}
        </div>
        <div className={s.actions}>
          {more && <>
            <div className={s.wide}>{more}</div>
            <details className={s.menu} ref={menu} onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) e.currentTarget.open = false; }}>
              <summary aria-label={t('portraits.page.more')}><Ellipsis size={20} /></summary><div>{more}</div>
            </details>
          </>}
          <button type="button" className={s.primary} disabled={busy || !frames || !size || (!dirty && !!saved)} onClick={() => void save().then(ok => { if (ok && !clipsUrl) onBack(); })}>
            {busy && <LoaderCircle className={s.spinner} size={16} aria-hidden="true" />}{t(clipsUrl ? 'common.save' : 'portraits.page.done')}
          </button>
        </div>
        <label className={s.language}>
          <Globe size={16} aria-hidden="true" />
          <select aria-label={t('eadPilot.language')} value={locale} onChange={e => setLocale(e.target.value as Locale)}>
            {LOCALE_OPTIONS.map(option => <option key={option.code} value={option.code}>{option.label}</option>)}
          </select>
        </label>
        <input ref={file} hidden type="file" accept={portraitTypes.join(',')} onChange={e => { const [next] = Array.from(e.target.files ?? []); e.target.value = ''; if (next && window.confirm(t('portraits.page.confirmPhoto', { name }))) onReplace?.(next); }} />
      </div>
      {asking && <div className={s.ask} role="alertdialog" aria-label={t(asking === 'leave' ? 'portraits.page.leave' : 'portraits.page.delete', { name })}>
        <span>{t(asking === 'leave' ? 'portraits.page.leave' : 'portraits.page.delete', { name })}</span>
        {asking === 'leave' ? <>
          <button type="button" autoFocus className={s.primary} disabled={busy} onClick={() => void save().then(ok => { if (ok) onBack(); })}>{t(clipsUrl ? 'common.save' : 'portraits.page.done')}</button>
          <button type="button" disabled={busy} onClick={onBack}>{t('portraits.page.discard')}</button>
        </> : <>
          <button type="button" className={s.danger} disabled={busy} onClick={onDelete}>{t('common.delete')}</button>
          <button type="button" autoFocus disabled={busy} onClick={() => setAsking(undefined)}>{t('common.cancel')}</button>
        </>}
      </div>}
      {message && <p className={s.error} role="alert">{message}</p>}
      {broken ? <p className={s.error} role="alert">{t('portraits.loadFailed')}</p> : !frames || !size ? (
        <p className={s.loading} role="status"><LoaderCircle className={s.spinner} size={18} />{t('common.loading')}</p>
      ) : <>
        <Talk clipsUrl={canTalk ? clipsUrl : undefined} headers={headers} blocked={!!verdict && verdict !== 'ok'} photo={photo} frames={frames} person={owner || title} onSampled={onSampled}>
          {(clip, samples) => <>
            <h3>{t('portraits.page.where')}</h3>
            <p className={s.hint}>{t(clip ? 'portraits.page.whereClip' : 'portraits.page.whereHint')}</p>
            <div className={s.places}>
              {places.map(place => <div key={place.key} className={s.choice} data-on={use === place.key}>
                <Place use={place.key} photo={photo} frame={frames[place.key]} clip={clip} label={place.label}
                  playing={playing === place.key} onPlaying={on => setPlaying(now => on ? place.key : now === place.key ? undefined : now)} />
                <button type="button" className={s.pick} aria-pressed={use === place.key} onClick={() => { setPlaying(undefined); setUse(place.key); }}>
                  <span><b>{place.label}</b><small>{place.about}</small></span>
                  <em>{use === place.key ? <Check size={15} /> : <Pencil size={13} />}{t(use === place.key ? 'portraits.page.adjusting' : 'portraits.page.adjust')}</em>
                </button>
              </div>)}
            </div>
            <div className={s.card}>
              <div className={s.stage}>
                <PortraitCrop url={photo || url} name={name} use={use} frame={frames[use]} {...size} disabled={busy}
                  onChange={frame => setFrames({ ...frames, [use]: frame })} />
              </div>
              <div className={s.side}>
                <h3 aria-live="polite">{t('portraits.page.adjustPlace', { place: label })}</h3>
                <p>{t('portraits.drag')} {t('portraits.page.shape')}</p>
                {limits && limits.max > limits.min && <label className={s.zoom}>
                  <span>{t('portraits.page.zoom')}<b>{Math.round(100 * limits.max / (frames[use].width * size.width))}%</b></span>
                  <input type="range" min={1} max={limits.max / limits.min} step="any" disabled={busy}
                    value={limits.max / (frames[use].width * size.width)}
                    onChange={e => setFrames({ ...frames, [use]: zoomFrame(use, size.width, size.height, frames[use], e.target.valueAsNumber) })} />
                </label>}
                {frameSoft(use, frames[use], size.width)
                  ? <p className={s.warn}><AlertTriangle size={16} aria-hidden="true" />{t('portraits.page.soft')}</p>
                  : <p className={s.good}><Check size={16} aria-hidden="true" />{t('portraits.page.sharp')}</p>}
                <FaceHint use="crop" verdict={verdict} />
                <button type="button" disabled={busy || !auto || sameFrame(auto[use], frames[use])} onClick={() => auto && setFrames({ ...frames, [use]: auto[use] })}>{t('portraits.reset')}</button>
                {clipsUrl && <small>{t('portraits.replace')}</small>}
              </div>
            </div>
            {samples}
          </>}
        </Talk>
      </>}
    </div>
  );
}

/** The clips of a saved avatar: a sample for the three places, and a line of your own. */
function Talk({ clipsUrl, headers, blocked, photo, frames, person, onSampled, children }: {
  clipsUrl?: string; headers?: Record<string, string>; blocked: boolean; photo: string; frames: Frames; person: string; onSampled?: () => void;
  children: (sample: string | undefined, samples: React.ReactNode) => React.ReactNode;
}) {
  const { t } = useI18n();
  const [clips, setClips] = useState<AvatarClips>();
  const [text, setText] = useState('');
  const [voice, setVoice] = useState<string>(DEFAULT_WRITING_VOICE);
  const [asking, setAsking] = useState<AvatarClipKind>();
  const [problem, setProblem] = useState<{ kind: AvatarClipKind; code: 'limit' | 'failed' }>();
  const [playing, setPlaying] = useState(false);
  const video = useRef<HTMLVideoElement>(null);
  const started = useRef(false);
  const running = clips?.sample.state === 'running' || clips?.test.state === 'running';

  function take(next: AvatarClips) {
    setClips(before => {
      // A new signature is the same clip: keep the address, or a playing video would start over.
      const keep = (old: AvatarClip | undefined, now: AvatarClip) =>
        old?.url && now.url && old.url.split('?')[0] === now.url.split('?')[0] ? { ...now, url: old.url } : now;
      return { ...next, sample: keep(before?.sample, next.sample), test: keep(before?.test, next.test) };
    });
    if (!started.current) {
      started.current = true;
      if (next.test.text) setText(next.test.text);
      if (isWritingVoice(next.test.voice)) setVoice(next.test.voice);
    }
  }
  useEffect(() => {
    if (!clipsUrl) return;
    const controller = new AbortController();
    const load = () => fetch(clipsUrl, { headers, cache: 'no-store', signal: controller.signal })
      .then(async res => { if (res.ok && !controller.signal.aborted) take(await res.json()); }).catch(() => {});
    if (!clips) void load();
    const timer = running ? window.setInterval(load, 4000) : 0;
    return () => { controller.abort(); window.clearInterval(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clipsUrl, running]);

  async function make(kind: AvatarClipKind) {
    if (!clipsUrl || asking) return;
    setAsking(kind);
    setProblem(undefined);
    setPlaying(false);
    try {
      const line = kind === 'sample' ? { text: t('portraits.page.sampleLine', { name: person }).slice(0, avatarLineLimit), voice: DEFAULT_WRITING_VOICE } : { text: text.trim(), voice };
      const res = await fetch(clipsUrl, {
        method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ kind, ...line }),
      });
      if (!res.ok) { setProblem({ kind, code: res.status === 429 ? 'limit' : 'failed' }); return; }
      take(await res.json());
      if (kind === 'sample') onSampled?.();
    } catch {
      setProblem({ kind, code: 'failed' });
    } finally {
      setAsking(undefined);
    }
  }
  const trouble = (kind: AvatarClipKind) => problem?.kind === kind
    ? t(problem.code === 'limit' ? 'portraits.page.limit' : 'portraits.page.clipFailed')
    : clips?.[kind].state === 'failed' ? t('portraits.page.clipFailed') : '';

  if (!clipsUrl || !clips?.available) return <>{children(undefined, null)}</>;
  const { sample, test } = clips;
  const seconds = spokenSeconds(text);
  const making = asking === 'test' || test.state === 'running';
  return <>
    {children(sample.url, sample.url ? null : <div className={s.samples}>
      {asking === 'sample' || sample.state === 'running'
        ? <p role="status"><LoaderCircle className={s.spinner} size={16} aria-hidden="true" />{t('portraits.page.making')}</p>
        : <><p role={trouble('sample') ? 'alert' : undefined} data-bad={!!trouble('sample')}>{trouble('sample') || t('portraits.page.noSamples')}</p>
          <button type="button" className={s.primary} disabled={blocked || !!asking} onClick={() => void make('sample')}>{t(sample.state === 'failed' ? 'portraits.page.again' : 'portraits.page.makeSamples')}</button></>}
    </div>)}
    <div className={s.card}>
      <div className={s.say}>
        <h3><label htmlFor="avatar-say">{t('portraits.page.try')}</label></h3>
        <p className={s.hint}>{t('portraits.page.tryHint')}</p>
        <textarea id="avatar-say" rows={3} maxLength={avatarLineLimit} value={text} placeholder={t('portraits.page.sampleLine', { name: person })} onChange={e => setText(e.target.value)} />
        <div className={s.sayRow}>
          <label className={s.voice}><span>{t('portraits.page.voice')}</span>
            <select value={voice} onChange={e => setVoice(e.target.value)}>{WRITING_VOICES.map(v => <option key={v} value={v}>{t('replay.write.voice.' + v)}</option>)}</select>
          </label>
          {seconds > 0 && <small data-bad={seconds > CLIP_SECONDS}>{t(seconds > CLIP_SECONDS ? 'portraits.page.tooLong' : 'portraits.page.seconds', { n: seconds, max: CLIP_SECONDS })}</small>}
          <button type="button" className={s.primary} disabled={blocked || !text.trim() || making || !!asking} onClick={() => void make('test')}>{t('portraits.page.generate')}</button>
        </div>
      </div>
      <div className={s.result}>
        {making ? <p role="status"><LoaderCircle className={s.spinner} size={20} aria-hidden="true" /><b>{t('portraits.page.making')}</b></p>
          : trouble('test') ? <p role="alert">{trouble('test')}</p>
          : test.url ? <>
            <Framed frame={frames.full}><video ref={video} src={test.url} playsInline preload="metadata" onEnded={() => setPlaying(false)} onPause={() => setPlaying(false)} onPlay={() => setPlaying(true)} /></Framed>
            <button type="button" className={s.play} aria-label={t(playing ? 'portraits.page.pause' : 'portraits.page.play', { place: t('portraits.page.try') })}
              onClick={() => { if (playing) video.current?.pause(); else void video.current?.play().catch(() => {}); }}>
              {playing ? <Pause size={18} fill="currentColor" /> : <Play size={18} fill="currentColor" />}
            </button></>
          : <Framed frame={frames.full}><img src={photo} alt="" /></Framed>}
      </div>
    </div>
  </>;
}
