'use client';

import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, ArrowLeft, Ellipsis, Globe, ImagePlus, LoaderCircle, Maximize2, Pause, Pencil, Play, Trash2 } from 'lucide-react';
import { LOCALE_OPTIONS, type Locale, useI18n } from './i18n';
import { meetingLanguage } from './meetingPresentation';
import { GalleryDialog } from './GalleryDialog';
import { LipSyncProgress } from './LipSyncStatus';
import { FaceHint } from './PortraitFaceHint';
import { PortraitCrop } from './PortraitCrop';
import { judgeFaces } from './portraitFace';
import { useLipSyncAvailable, type PhotoFaces } from './portraitFace.client';
import {
  autoFrames, avatarLineLimit, avatarSampleSeconds, frameRect, avatarDefaultVoice, avatarVoices, sampleLimit, sampleNameLimit, frameSoft, portraitLimits, portraitTypes, portraitUses, sameFrame, spokenSeconds, wideFrame,
  type VoiceCatalog, type AvatarSex, type AvatarClips, type Frame, type Frames, type PortraitUse,
} from './portraits';
import s from '../styles/AvatarPage.module.css';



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

/** Always inspect the source image. The frame is just a viewport, so no detail is lost. */
export function PhotoPreview({ name, photo, frame, layout, original = false }: {
  name: string; photo: string; frame?: Frame; layout: PortraitUse; original?: boolean;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const label = t('portraits.enlarge', { name });
  return <>
    <button type="button" className={s.enlarge} title={label} aria-label={label} aria-haspopup="dialog"
      onClick={() => setOpen(true)}><Maximize2 size={18} /></button>
    {open && <GalleryDialog photo title={name} close={() => setOpen(false)}>
      <PhotoDetail name={name} photo={photo} frame={frame} layout={layout} original={original} />
    </GalleryDialog>}
  </>;
}

function PhotoDetail({ name, photo, frame, layout, original }: {
  name: string; photo: string; frame?: Frame; layout: PortraitUse; original: boolean;
}) {
  const { t } = useI18n();
  const [whole, setWhole] = useState(original || !frame);
  const [actual, setActual] = useState(false);
  const [size, setSize] = useState<{ width: number; height: number }>();
  const [failed, setFailed] = useState(false);
  const viewport = useRef<HTMLDivElement>(null);
  const visible = !whole && frame ? frame : { left: 0, top: 0, width: 1, height: 1 };
  const pixels = size && frameRect(visible, size.width, size.height);
  // Start at the centre when the original pixels extend past the screen.
  React.useLayoutEffect(() => {
    const el = viewport.current;
    if (el) el.scrollTo((el.scrollWidth - el.clientWidth) / 2, (el.scrollHeight - el.clientHeight) / 2);
  }, [actual, whole]);
  if (failed) return <p role="alert">{t('portraits.loadFailed')}</p>;
  return <>
    <div className={s.photoViewport} ref={viewport}>
      <div className={s.imageBox} style={pixels ? {
        aspectRatio: pixels.width / pixels.height,
        width: actual ? pixels.width : `min(100cqw, ${100 * pixels.width / pixels.height}cqh)`,
      } : undefined}>
        <Framed frame={visible}>
          <img src={photo} alt={name} onError={() => setFailed(true)}
            onLoad={({ currentTarget: img }) => setSize({ width: img.naturalWidth, height: img.naturalHeight })} />
        </Framed>
      </div>
      {!size && <span role="status">{t('common.loading')}</span>}
    </div>
    <div className={s.photoTools}>
      {frame && <div role="group" aria-label={t('portraits.page.photo')}>
        <button type="button" aria-pressed={whole} onClick={() => setWhole(true)}>{t('portraits.original')}</button>
        <button type="button" aria-pressed={!whole} onClick={() => setWhole(false)}>{t('portraits.use.' + layout)}</button>
      </div>}
      {pixels && <>
        <span aria-live="polite">{pixels.width} × {pixels.height} px</span>
        <button type="button" onClick={() => setActual(!actual)}>{actual ? t('portraits.fit') : '100%'}</button>
      </>}
    </div>
  </>;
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
export function Place({ use, photo, frame, clip, onPreview, label }: {
  use: PortraitUse; photo: string; frame: Frame; clip?: string; onPreview?: () => void; label: string;
}) {
  const { t } = useI18n();
  const video = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState(!!clip);
  useEffect(() => {
    if (playing) void video.current?.play().catch(() => setPlaying(false));
    else video.current?.pause();
  }, [playing, clip]);
  return (
    <div className={s.preview}>
      <div className={s.place} data-use={use}>
        {use !== 'full' && <div className={s.words} aria-hidden="true">
          <svg className={s.timeline} viewBox="0 0 300 60" preserveAspectRatio="none">
            <path d="M0 52 L34 42 L65 47 L105 19 L140 29 L176 8 L214 18 L260 5 L300 10 V60 H0Z" fill="#9892ff24" />
            <path d="M0 52 L34 42 L65 47 L105 19 L140 29 L176 8 L214 18 L260 5 L300 10" fill="none" stroke="#a49dff" strokeWidth="2" />
            <circle cx="105" cy="19" r="5" fill="#62ddbc" />
          </svg>
          <b>{t('portraits.page.sampleTitle')}</b><span>{t('portraits.page.sampleText')}</span>
        </div>}
        <div className={s.person}>
          <Framed frame={frame}><img src={photo} alt="" draggable={false} /></Framed>
          {clip && <span className={s.moving} data-on={playing}>
            <Framed frame={frame}>
              <video ref={video} src={clip} playsInline preload="metadata" onEnded={() => setPlaying(false)} onError={() => setPlaying(false)} />
            </Framed>
          </span>}
        </div>
      </div>
      {onPreview && <button type="button" className={s.openPreview} onClick={onPreview} aria-haspopup="dialog" aria-label={t('portraits.page.play', { place: label })}>
        <span><Play size={18} fill="currentColor" /></span>
      </button>}
      {clip && <button type="button" className={s.play} onClick={() => setPlaying(!playing)} aria-label={t(playing ? 'portraits.page.pause' : 'portraits.page.play', { place: label })}>
        {playing ? <Pause size={18} fill="currentColor" /> : <Play size={18} fill="currentColor" />}
      </button>}
    </div>
  );
}

export type AvatarChanges = { sex?: AvatarSex; defaultVoice?: string; name?: string; person?: string; frames?: Frames };

/**
 * One avatar (board 36a): how it looks in the three places it can appear, and short clips of it
 * talking. A photo not saved yet has no `clips` and only sets its framing.
 */
export function AvatarPage({ initialLayout = 'window', id, name, url, photo: address, frames: saved, faces, busy, message, onBack, onSave, clips: clipsUrl, headers, onSampled, onReplace, sex: initialSex, defaultVoice: initialVoice, catalog = avatarVoices, onDelete }: {
  initialLayout?: PortraitUse;
  id: string;
  name: string;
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
  onSampled?: (samples: AvatarClips['saved'], legacy: boolean) => void;
  onReplace?: (file: File) => void;
  sex?: AvatarSex;
  defaultVoice?: string;
  catalog?: VoiceCatalog;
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
  const [use, setUse] = useState<PortraitUse>(initialLayout);
  const [sex, setSex] = useState(initialSex);
  const [chosenVoice, setChosenVoice] = useState(initialVoice);
  const defaultVoice = avatarDefaultVoice(sex, chosenVoice, catalog);
  const voiceChanged = sex !== initialSex || defaultVoice !== avatarDefaultVoice(initialSex, initialVoice, catalog);
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(name);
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

  const crop = frames && size && frameRect(frames[use], size.width, size.height);
  const moved = !!frames && !!start && portraitUses.some(key => !sameFrame(frames[key], start[key]));
  const renamed = title.trim() !== name;
  const dirty = moved || renamed || voiceChanged;
  const auto = size && framePhoto(found ?? null, size.width, size.height);
  const verdict = canTalk && found && frames ? judgeFaces(found.faces, frames[use]) : undefined;
  const places = portraitUses.map(key => ({ key, label: t('portraits.use.' + key), about: t('portraits.use.' + key + '.about') }));
  const label = places.find(place => place.key === use)!.label;

  async function save() {
    if (!title.trim() || !sex) {
      setAsking(undefined);
      setEditing(true);
      top.current?.scrollIntoView({ block: 'start' });
      return false;
    }
    const ok = await onSave({
      sex, defaultVoice,
      ...(renamed ? { name: title.trim() } : {}),
      ...((moved || !saved) && frames ? { frames } : {}),
    });
    if (ok) { setStart(frames); setEditing(false); setAsking(undefined); }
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
          <h2 id="portrait-title"><span>{title || name}</span></h2>
        </div>
        <div className={s.actions}>
          <button className={s.edit} type="button" disabled={busy} aria-expanded={editing}
            onClick={() => setEditing(!editing)}><Pencil size={15} />{t('portraits.page.adjust')}</button>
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
      {editing && <div className={s.rename}>
            <label>{t('portraits.page.name')}<input autoFocus value={title} maxLength={portraitLimits.name} disabled={busy} onChange={e => setTitle(e.target.value)} aria-invalid={!title.trim()} /></label>
            <label>{t('portraits.page.sex')}
              <select required disabled={busy} value={sex ?? ''} onChange={e => setSex(e.target.value as AvatarSex)}>
                <option disabled value="">{t('portraits.page.unset')}</option>
                {(['male','female'] as const).map(value => <option key={value} value={value}>{t('portraits.page.' + value)}</option>)}
              </select>
            </label>
            <label>{t('portraits.page.defaultVoice')}
              <select disabled={busy || !sex} value={defaultVoice ?? ''} onChange={e => setChosenVoice(e.target.value)}>
                {!sex && <option value="">{t('portraits.page.unset')}</option>}
                {sex && catalog[sex].map(v => <option key={v} value={v}>{t('replay.write.voice.' + v)}</option>)}
              </select>
            </label>
      </div>}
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
        <div className={s.meta}>
          <span>{t('portraits.page.photo')} <b>{size.width} × {size.height} px</b></span>
          <button type="button" onClick={() => setEditing(true)} disabled={busy}>{t('portraits.page.sex')} <b>{t('portraits.page.' + (sex || 'unset'))}</b></button>
          {defaultVoice && <span>{t('portraits.page.defaultVoice')} <b>{t('replay.write.voice.' + defaultVoice)}</b></span>}
        </div>
        <Talk catalog={catalog} layout={use} sex={sex} busy={busy} pending={dirty || !saved} voiceChanged={voiceChanged} defaultVoice={defaultVoice} saveAvatar={save} clipsUrl={canTalk ? clipsUrl : undefined} headers={headers} onChooseSex={!initialSex ? setSex : undefined}
          faceWarning={!!verdict && verdict !== 'ok'} lowResolution={frameSoft(use, frames[use], size.width)} photo={photo} frames={frames} person={title} onSampled={onSampled}>
          {samples => <>
            <h3>{t('portraits.page.where')}</h3>
            <p className={s.hint}>{t('portraits.page.whereHint')}</p>
            <div className={s.places}>
              {places.map(place => <div key={place.key} className={s.choice} data-layout={place.key} data-on={use === place.key}>
                <Place use={place.key} photo={photo} frame={frames[place.key]} label={place.label} />
                <button type="button" className={s.pick} aria-pressed={use === place.key} onClick={() => setUse(place.key)}>
                  <span><b>{place.label}</b><small>{place.about}</small></span>
                </button>
                <PhotoPreview name={title + ' · ' + place.label} photo={photo} layout={place.key} frame={frames[place.key]} />
              </div>)}
            </div>
            <div className={s.card}>
              <div className={s.stage}>
                <PortraitCrop url={photo || url} name={name} use={use} frame={frames[use]} {...size} disabled={busy}
                  onChange={frame => setFrames({ ...frames, [use]: frame })} />
                <PhotoPreview name={title} photo={photo} layout={use} frame={frames[use]} original />
              </div>
              <div className={s.side}>
                <h3 aria-live="polite">{label} · {crop?.width} × {crop?.height} px</h3>
                <p>{t('portraits.drag')}</p>
                {frameSoft(use, frames[use], size.width) && <p className={s.warn}><AlertTriangle size={16} aria-hidden="true" />{t('portraits.page.soft')}</p>}
                {auto && !sameFrame(auto[use], frames[use]) &&
                  <button type="button" disabled={busy} onClick={() => setFrames({ ...frames, [use]: auto[use] })}>{t('portraits.reset')}</button>}
                <FaceHint use="crop" verdict={verdict} />
                {samples}
                {clipsUrl && <small>{t('portraits.replace')}</small>}
              </div>
            </div>
          </>}
        </Talk>
      </>}
    </div>
  );
}

function Talk({ catalog, clipsUrl, headers, onChooseSex, faceWarning, lowResolution, pending, busy, voiceChanged, saveAvatar, defaultVoice, sex, layout, photo, frames, person, onSampled, children }: {
  catalog: VoiceCatalog; clipsUrl?: string; headers?: Record<string, string>; onChooseSex?: (sex: AvatarSex) => void; faceWarning: boolean; lowResolution: boolean; pending: boolean; busy: boolean;
  defaultVoice?: string; voiceChanged: boolean; saveAvatar: () => Promise<boolean>;
  sex?: AvatarSex; layout: PortraitUse; photo: string; frames: Frames; person: string;
  onSampled?: (samples: AvatarClips['saved'], legacy: boolean) => void;
  children: (samples: React.ReactNode) => React.ReactNode;
}) {
  const { t } = useI18n();
  const [clips, setClips] = useState<AvatarClips>();
  const [text, setText] = useState('');
  const script = useRef<HTMLTextAreaElement>(null);
  const sexPicker = useRef<HTMLSelectElement>(null);
  const [confirmQuality, setConfirmQuality] = useState(false);
  const [language, setLanguage] = useState('auto');
  const [preferred, setPreferred] = useState('');
  const [name, setName] = useState('');
  const [asking, setAsking] = useState('');
  const [problem, setProblem] = useState('');
  const [notice, setNotice] = useState('');
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(''), 3500);
    return () => window.clearTimeout(timer);
  }, [notice]);
  const [playing, setPlaying] = useState('');
  const [retry, setRetry] = useState(0);
  const started = useRef(false);
  const job = [clips?.test, clips?.sample].find(clip => clip?.state === 'running');
  const running = !!job;
  const voices = sex ? catalog[sex] : [];
  const voice = voices.includes(preferred) ? preferred : defaultVoice ?? '';
  useEffect(() => { setPreferred(''); }, [defaultVoice]);
  const label = t('portraits.use.' + layout);

  useEffect(() => { setPlaying(''); setProblem(''); setNotice(''); }, [layout, sex]);
  useEffect(() => {
    if (!clipsUrl || asking) return;
    const controller = new AbortController();
    const load = async () => {
      try {
        const res = await fetch(clipsUrl, { headers, cache: 'no-store', signal: controller.signal });
        if (!res.ok) throw new Error();
        const next: AvatarClips = await res.json();
        if (controller.signal.aborted) return;
        setClips(next);
        setProblem('');
        if (!started.current) {
          started.current = true;
          const last = next.test.text ? next.test : next.sample;
          setText(last.text || '');
          setLanguage(last.language || 'auto');
        }
      } catch { if (!controller.signal.aborted) setProblem('failed'); }
    };
    if (!started.current) void load();
    const timer = window.setInterval(load, running ? 4000 : 3000000);
    return () => { controller.abort(); window.clearInterval(timer); };
    // The parent creates a new headers object on each edit.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clipsUrl, running, asking, retry]);

  async function submit(action: 'generate' | 'save' | 'remove', data: object) {
    if (!clipsUrl || asking || busy) return;
    setAsking(action);
    setProblem('');
    setPlaying('');
    try {
      // The video uses the original photo. Only saving a bookmark needs the current crop persisted.
      if ((action === 'generate' && voiceChanged) || (action === 'save' && pending)) {
        if (!await saveAvatar()) { setProblem('failed'); return; }
      }
      const res = await fetch(clipsUrl, {
        method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, layout, ...data }),
      });
      const next = await res.json();
      if (!res.ok) {
        setProblem(['limit', 'duplicate', 'full', 'alreadySaved'].includes(next.error) ? next.error : 'failed');
        return;
      }
      setClips(next);
      if (action !== 'generate') onSampled?.(next.saved, !!next.sample.url);
      if (action === 'generate') setName('');
      if (action === 'save') {
        setName('');
        setNotice(t('portraits.page.savedAs', { name: sampleName, place: label }));
      }
    } catch { setProblem('failed'); }
    finally { setAsking(''); }
  }

  if (!clipsUrl || !clips?.available) return <>{children(null)}
    {problem && <button type="button" onClick={() => { setProblem(''); setRetry(n => n + 1); }}>{t('portraits.page.again')}</button>}
  </>;
  const samples = clips.saved?.filter(entry => entry.layout === layout) ?? [];
  const selected = samples.find(entry => entry.id === playing);
  const latest = clips.test.state === 'none' ? clips.sample : clips.test;
  const making = asking === 'generate' || running;
  const matches = latest.voice === voice && latest.text === text.trim() && (latest.language ?? 'auto') === language;
  const ready = latest.url && !making && latest.voice && voices.includes(latest.voice);
  const languageLabel = (code?: string) => code ? t('replay.write.language.' + code) : t('portraits.page.unknown');
  const spoken = latest.language && latest.language !== 'auto' ? latest.language : (latest.text && meetingLanguage([{ content: latest.text, speakerName: '', offsetSeconds: null }]));
  const seconds = spokenSeconds(text);
  const reusable = matches && ready && (latest.maxSeconds === avatarSampleSeconds || seconds <= 10);
  const full = samples.length >= sampleLimit;
  const existing = samples.find(entry => latest.savedIds?.includes(entry.id) && sameFrame(entry.frame, frames[layout]));
  let number = 1;
  const defaultName = () => t('portraits.page.numbered', { n: number });
  while (number <= samples.length && samples.some(entry => entry.name.toLowerCase() === defaultName().toLowerCase())) number++;
  const sampleName = name.trim() || defaultName();
  const generateLabel = t(voiceChanged ? 'portraits.page.saveGenerate' : 'portraits.page.generate');
  function generate() {
    setConfirmQuality(false);
    void submit('generate', { kind: 'test', text: text.trim(), voice, language });
  }
  function requestGeneration() {
    if (!text.trim()) {
      setProblem('needScript');
      script.current?.focus();
    } else if (!voice) {
      setProblem('choose');
      sexPicker.current?.focus();
    } else if (lowResolution || faceWarning) {
      setProblem('');
      setConfirmQuality(true);
    } else generate();
  }
  return <>
    {children(<div className={s.library}>
      <h3>{t('portraits.page.saved')} <small>{samples.length} / {sampleLimit}</small></h3>
      {!samples.length && <small>{t('portraits.page.empty', { place: label, n: sampleLimit })}</small>}
      {full && !ready && <small role="status">{t('portraits.page.full')}</small>}
      {samples.map(entry => <div key={entry.id} className={s.entry}>
        <button type="button" aria-haspopup="dialog" onClick={() => setPlaying(entry.id)}>
          <Play size={15} />
          <span className={s.sampleInfo}><b>{entry.name}</b><small>{t('replay.write.voice.' + entry.voice)} · {languageLabel(entry.language)}</small></span>
        </button>
        <button type="button" disabled={!!asking || busy} aria-label={t('portraits.page.remove', { name: entry.name })}
          onClick={() => { if (window.confirm(t('portraits.page.remove', { name: entry.name }))) void submit('remove', { sampleId: entry.id }); }}>
          <Trash2 size={15} />
        </button>
      </div>)}
    </div>)}
    {(selected || (playing === 'preview' && ready)) &&
      <GalleryDialog video title={person + ' · ' + (selected?.name ?? label)} close={() => setPlaying('')}>
        <Place use={layout} photo={photo} frame={selected?.frame ?? frames[layout]} label={selected?.name ?? label}
          clip={selected?.url ?? latest.url} />
        <small>{label} · {t('replay.write.voice.' + (selected?.voice ?? latest.voice))} · {languageLabel(selected ? selected.language : spoken || undefined)}</small>
      </GalleryDialog>}
    <div className={s.card}>
      <div className={s.say}>
        <h3><label htmlFor="avatar-say">{t('portraits.page.try')}</label></h3>
        <p className={s.hint}>{t(voiceChanged ? 'portraits.page.saveVoice' : pending ? 'portraits.page.saveFirst' : 'portraits.page.tryHint')}</p>
        <textarea ref={script} id="avatar-say" rows={3} maxLength={avatarLineLimit} value={text}
          placeholder={t('portraits.page.sampleLine', { name: person })} onChange={e => { setPlaying(''); setText(e.target.value); if (problem === 'needScript') setProblem(''); }} />
        <div className={s.sayRow}>
          {onChooseSex && <label className={s.voice}>{t('portraits.page.sex')}
            <select ref={sexPicker} disabled={busy || !!asking} value={sex ?? ''} required
              onChange={e => onChooseSex(e.target.value as AvatarSex)}>
              <option disabled value="">{t('portraits.page.unset')}</option>
              {(['male', 'female'] as const).map(value => <option key={value} value={value}>{t('portraits.page.' + value)}</option>)}
            </select>
          </label>}
          {sex && <label className={s.voice}>{t('portraits.page.videoVoice')}
            <select value={voice} onChange={e => { setPlaying(''); setPreferred(e.target.value); }}>
              {voices.map(v => <option key={v} value={v}>{t('replay.write.voice.' + v)}</option>)}
            </select>
          </label>}
          <label className={s.voice}>{t('portraits.page.spoken')}
            <select value={language} onChange={e => setLanguage(e.target.value)}>
              <option value="auto">{t('replay.write.language.auto')}</option>
              {LOCALE_OPTIONS.map(option => <option key={option.code} value={option.code}>{languageLabel(option.code)}</option>)}
            </select>
          </label>
        </div>
        <div className={s.sayRow}>
          {seconds > 0 && <small data-bad={seconds > avatarSampleSeconds}>{t(seconds > avatarSampleSeconds ? 'portraits.page.tooLong' : 'portraits.page.seconds', { n: seconds, max: avatarSampleSeconds })}</small>}
          {reusable ? <button type="button" className={s.primary} aria-haspopup="dialog" onClick={() => setPlaying('preview')}>
            {t('portraits.page.play', { place: label })}
          </button> : <button type="button" className={s.primary} disabled={busy || making || !!asking}
            onClick={requestGeneration}>{generateLabel}</button>}
        </div>
        {confirmQuality && <GalleryDialog title={t('portraits.page.quality')} close={() => setConfirmQuality(false)}>
          {lowResolution && <p>{t('portraits.page.soft')}</p>}
          {faceWarning && <p>{t('portraits.page.checkFace')}</p>}
          <div className={s.sayRow}>
            <button type="button" onClick={() => setConfirmQuality(false)}>{t('common.cancel')}</button>
            <button type="button" className={s.primary} disabled={busy || making || !!asking} onClick={generate}>{generateLabel}</button>
          </div>
        </GalleryDialog>}
        {notice && <p role="status">{notice}</p>}
        {problem && <p role="alert" className={s.error}>{t('portraits.page.' + problem)}</p>}
      </div>
      <div className={s.say}>
        <h3>{label}</h3>
        {ready && <small>{t('replay.write.voice.' + latest.voice)} · {languageLabel(spoken || undefined)}</small>}
        {making ? <div className={s.job}>
          {job?.voice && <small>{t('replay.write.voice.' + job.voice)}</small>}
          <strong role="status">{t('replay.lipSync.' + (job?.phase ?? 'preparing'))}</strong>
          <LipSyncProgress status={job && { running: true, phase: job.phase ?? 'preparing', startedAt: job.startedAt }} />
          <small>{t('portraits.page.making')}</small>
        </div>
          : latest.state === 'failed' ? <p role="alert">{t('portraits.page.clipFailed')}</p>
          : <Place use={layout} photo={photo} frame={frames[layout]} label={label}
              onPreview={ready ? () => setPlaying('preview') : undefined} />}
        {ready && (existing ? <small role="status">{t('portraits.page.alreadySaved')} <strong>{existing.name}</strong></small> : full ? <small role="status">{t('portraits.page.full')}</small> :
          <div className={s.bookmark}>
            <input maxLength={sampleNameLimit} value={name} onChange={e => setName(e.target.value)}
              aria-label={t('portraits.page.sampleName')} placeholder={defaultName()} />
            <button type="button" className={s.primary} disabled={busy || !!asking}
              onClick={() => void submit('save', { name: sampleName, token: latest.token })}>{t(pending ? 'portraits.page.saveBoth' : 'portraits.page.saveSample')}</button>
          </div>)}
      </div>
    </div>
  </>;
}
