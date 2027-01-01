'use client';

import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { GalleryDialog } from './GalleryDialog';
import { CompanyPicker } from './CompanyPicker';
import { AvatarPage, PhotoPreview, Place, Framed, framePhoto, type AvatarChanges } from './AvatarPage';
import {
  ArrowLeft,
  Building2,
  ChevronDown,
  Crop,
  ImageOff,
  ImagePlus,
  Images,
  Lightbulb,
  LoaderCircle,
  Play,
  Upload,
  UserRound,
  X,
} from 'lucide-react';
import { useI18n } from './i18n';
import {
  Portrait,
  companyAvatarEndpoint as endpoint,
  replayAvatarLibrary,
  Frames,
  portraitLimits as limits,
  portraitTypes,
  portraitUses,
  useRatio,
  type PortraitUse,
  portraitMaxSide,
  type AvatarClips, type VoiceCatalog,
  portraitSizeError,
  portraitUploadQuality,
  shrinkSize,
  validPortraitDimensions,
} from './portraits';
import { avatarPhotoFaces, localPhotoFaces, usePortraitFace } from './portraitFace.client';
import { FaceBadge, FaceHint } from './PortraitFaceHint';
import s from '../styles/PortraitLibrary.module.css';

/** Whether a photo not saved yet can lip sync (board 28C). */
function DraftFace({ url }: { url: string }) {
  return <FaceHint use="save" verdict={usePortraitFace(() => localPhotoFaces(url), url)} />;
}

function SampleViewer({ item, sampleId, clipsUrl, token }: {
  item: Portrait; sampleId: string; clipsUrl: string; token: string;
}) {
  const { t } = useI18n();
  const [clips, setClips] = useState<AvatarClips | null>();
  useEffect(() => {
    const controller = new AbortController();
    fetch(clipsUrl, { headers: { Authorization: 'Bearer ' + token }, signal: controller.signal, cache: 'no-store' })
      .then(async response => response.ok ? response.json() : null)
      .then(data => { if (!controller.signal.aborted) setClips(data); })
      .catch(() => { if (!controller.signal.aborted) setClips(null); });
    return () => controller.abort();
  }, [clipsUrl, token]);
  if (clips === undefined) return <p role="status">{t('common.loading')}</p>;
  const saved = clips?.saved?.find(entry => entry.id === sampleId);
  const sample = sampleId === 'legacy' ? clips?.sample : saved;
  if (!sample?.url) return <p role="alert">{t('portraits.loadFailed')}</p>;
  const layout = saved?.layout ?? 'full';
  return <>
    <Place use={layout} photo={item.photo ?? item.url} label={saved?.name ?? item.name}
      frame={saved?.frame ?? item.frames?.full ?? { left: 0, top: 0, width: 1, height: 1 }}
      clip={sample.url} />
    <small>{[t('portraits.use.' + layout), sample.voice && t('replay.write.voice.' + sample.voice),
      sample.language && t('replay.write.language.' + sample.language)].filter(Boolean).join(' · ')}</small>
  </>;
}

function Tile({ item, layout, disabled, onOpen, token, clipsUrl, users }: {
  item: Portrait; layout: PortraitUse; disabled: boolean; onOpen: () => void; token: string; clipsUrl: string;
  users?: string[] | null;
}) {
  const { t } = useI18n();
  const [popup, setPopup] = useState('');
  const verdict = usePortraitFace(() => avatarPhotoFaces(item), item.id + (item.version ?? ''));
  const note = !verdict ? '' : verdict !== 'ok' ? t('portraits.face.reason.' + verdict) : t('portraits.face.ready');
  const samples = item.samples?.length ? item.samples : item.sampled
    ? [{ id: 'legacy', name: t('portraits.gallery.play'), layout: 'full' as const }] : [];
  const active = samples.find(entry => entry.id === popup);
  const photo = item.photo ?? item.url;
  const [fallback, setFallback] = useState<Frames>();
  const frame = (item.frames ?? fallback)?.[layout];
  return <article className={s.galleryCard}>
    <div className={s.tileTop}>
      <button type="button" disabled={disabled} className={s.tile} onClick={onOpen}>
        <span className={s.portrait} style={{ aspectRatio: useRatio[layout] }}>
          {frame ? <Framed frame={frame}><img src={photo} loading="lazy" alt="" /></Framed> :
            <img src={photo} loading="lazy" alt="" onLoad={e => {
              const { naturalWidth, naturalHeight } = e.currentTarget;
              void avatarPhotoFaces(item).then(faces => setFallback(framePhoto(faces, naturalWidth, naturalHeight, true)));
            }} />}
          <FaceBadge verdict={verdict} />
        </span>
        <span className={s.caption}><strong>{item.name}</strong>{note && <small>{note}</small>}</span>
      </button>
      <PhotoPreview name={item.name} photo={photo} layout={layout} frame={frame} />
    </div>
    <div className={s.sampleList}>
      <strong>{t('portraits.page.saved')} · {samples.length}</strong>
      {!samples.length && <small>{t('portraits.page.noSample')}</small>}
      {samples.map(entry => <button key={entry.id} type="button" aria-haspopup="dialog" onClick={() => setPopup(entry.id)}>
        <Play size={14} fill="currentColor" /><span>{entry.name}</span><small>{t('portraits.use.' + entry.layout)}</small>
      </button>)}
    </div>
    {users !== undefined && <div className={s.usage}>
      <strong>{t('portraits.gallery.used')}</strong>
      <small>{users === null ? t('portraits.gallery.unavailable') : users.slice(0, 5).join(', ') || t('portraits.gallery.none')}</small>
      {users && users.length > 5 && <button type="button" aria-haspopup="dialog" onClick={() => setPopup('members')}>
        {t('portraits.gallery.all', { count: users.length })}
      </button>}
    </div>}
    {active && <GalleryDialog video title={item.name + ' · ' + active.name} close={() => setPopup('')}>
      <SampleViewer item={item} sampleId={active.id} clipsUrl={clipsUrl} token={token} />
    </GalleryDialog>}
    {popup === 'members' && users && <GalleryDialog title={item.name + ' · ' + t('portraits.gallery.used')} close={() => setPopup('')}>
      <ul className={s.memberList}>{users.map((member, index) => <li key={index}><UserRound size={16} />{member}</li>)}</ul>
    </GalleryDialog>}
  </article>;
}


interface Draft {
  sex?: Portrait['sex'];
  defaultVoice?: string;
  file: File;
  url: string;
  name: string;
  error?: string;
  person: string;
  frames?: Frames;
}

async function check(file: File) {
  if (!portraitTypes.includes(file.type)) return 'format';
  if (portraitSizeError(file.size)) return 'size';
  try {
    const bitmap = await createImageBitmap(file);
    const valid = validPortraitDimensions(bitmap.width, bitmap.height);
    bitmap.close();
    return valid ? undefined : 'dimensions';
  } catch {
    return 'format';
  }
}

/** Re-encodes a photo for upload without losing clarity: same pixels (only past the size the server
 * keeps anyway), near-lossless WebP, or JPEG where the browser cannot write WebP. The smaller of
 * that and the original is sent, so a photo that is already compact goes as it is. */
async function compress(file: File): Promise<File> {
  try {
    const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
    try {
      const { width, height } = shrinkSize(bitmap.width, bitmap.height, portraitMaxSide);
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext('2d');
      if (!context) throw new Error();
      context.fillStyle = '#fff';
      context.fillRect(0, 0, width, height);
      context.drawImage(bitmap, 0, 0, width, height);
      const encode = (type: string) =>
        new Promise<Blob | null>((done) => canvas.toBlob(done, type, portraitUploadQuality));
      let blob = await encode('image/webp');
      if (blob?.type !== 'image/webp') blob = await encode('image/jpeg');
      if (!blob) throw new Error();
      if (blob.size >= file.size) return file;
      const ext = blob.type === 'image/webp' ? '.webp' : '.jpg';
      return new File([blob], file.name.replace(/\.[^.]+$/, '') + ext, { type: blob.type });
    } finally {
      bitmap.close();
    }
  } catch {
    return file;
  }
}

/** Frames a new photo for the three places by the face in it; the browser's size is the upright one. */
async function frameFile(file: File, url: string) {
  const [faces, bitmap] = await Promise.all([
    localPhotoFaces(url), createImageBitmap(file, { imageOrientation: 'from-image' }),
  ]);
  const frames = framePhoto(faces, bitmap.width, bitmap.height);
  bitmap.close();
  return frames;
}

export function PortraitLibrary({
  token,
  onClose,
  embedded = false,
  accountId,
  companies,
  onPickCompany,
  recordingKey,
  person = '',
}: {
  token: string;
  onClose: () => void;
  embedded?: boolean;
  accountId?: number;
  companies?: { id: number; name: string }[];
  onPickCompany?: (id: number) => void;
  recordingKey?: string;
  /** Whose avatar the next photos are, when it was opened to add one */
  person?: string;
}) {
  const { t } = useI18n();
  const dialog = useRef<HTMLDialogElement>(null);
  const header = useRef<HTMLElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const urls = useRef(new Set<string>());
  const [groups, setGroups] = useState<{ id: number; name: string; catalog?: VoiceCatalog; items: Portrait[] }[]>([]);
  const [retry, setRetry] = useState(0);
  const recordingQuery =
    recordingKey === undefined ? '' : '&recording=' + encodeURIComponent(recordingKey);
  // Settings knows the active company even before its library has loaded.
  const selectedId = accountId ?? groups[0]?.id;
  const library = groups.find((group) => group.id === selectedId);
  const company = companies?.find((group) => group.id === selectedId) ?? library;
  const accountQuery = companies && accountId ? '&accountId=' + accountId : '';
  const items = library?.items ?? [];
  const mutationUrl = endpoint + '?accountId=' + selectedId + recordingQuery;
  function setItems(update: (items: Portrait[]) => Portrait[]) {
    if (!company) return;
    setGroups((prev) => {
      if (!prev.some((group) => group.id === selectedId)) {
        return [...prev, { ...company, items: update([]) }];
      }
      return prev.map((group) =>
        group.id === selectedId ? { ...group, items: update(group.items) } : group,
      );
    });
  }
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [layout, setLayout] = useState<PortraitUse>('window');
  const [uploading, setUploading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [message, setMessage] = useState('');
  const [selectedKey, setSelectedKey] = useState('');
  // A replaced photo starts the page over; saving does not.
  const [replaced, setReplaced] = useState(0);
  const selected: Portrait | Draft | undefined =
    items.find((p) => p.id === selectedKey) ?? drafts.find((d) => d.url === selectedKey);
  const [usage, setUsage] = useState<{ account: number; names: Record<string, string[]> | null }>();
  useEffect(() => {
    if (!embedded || !selectedId || recordingQuery) return;
    const controller = new AbortController();
    fetch(endpoint + '?usage=1&accountId=' + selectedId, {
      headers: { Authorization: 'Bearer ' + token }, signal: controller.signal, cache: 'no-store',
    }).then(response => response.ok ? response.json() : null).catch(() => null).then(names => {
      if (!controller.signal.aborted) setUsage({ account: selectedId, names });
    });
    return () => controller.abort();
  }, [embedded, selectedId, recordingQuery, token, retry]);
  const scrolled = useRef(0);
  function edit(key: string) {
    setMessage('');
    scrolled.current = scroller()?.scrollTop ?? 0;
    setSelectedKey(key);
  }
  function scroller() {
    return embedded ? document.scrollingElement : body.current;
  }
  async function change(id: string, init: RequestInit) {
    setBusy(true);
    setMessage('');
    try {
      const res = await fetch(mutationUrl, init);
      const data = res.status === 413 ? { error: 'size' } : await res.json();
      if (!res.ok) {
        setMessage(['format', 'dimensions', 'size', 'full'].includes(data.error) ? data.error : 'failed');
        return null;
      }
      setItems((prev) => prev.some((p) => p.id === data.id)
        ? prev.map((p) => (p.id === id ? data : p)) : [data, ...prev]);
      return data as Portrait;
    } catch {
      setMessage('failed');
      return null;
    } finally {
      setBusy(false);
    }
  }
  const json = (method: string, value: object) => ({
    method, headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(value),
  });
  async function saveSelected(changes: AvatarChanges) {
    if (!selected) return false;
    if ('file' in selected) {
      setDrafts((prev) => prev.map((d) => (d.url === selected.url ? { ...d, ...changes } : d)));
      return true;
    }
    return !!(await change(selected.id, json('PATCH', { id: selected.id, ...changes })));
  }
  async function replacePhoto(id: string, file: File) {
    const problem = await check(file);
    if (problem) {
      setMessage(problem);
      return;
    }
    setBusy(true);
    const url = URL.createObjectURL(file);
    try {
      const form = new FormData();
      form.set('replace', id);
      form.set('file', await compress(file));
      form.set('frames', JSON.stringify(await frameFile(file, url)));
      if (await change(id, { method: 'POST', headers, body: form })) setReplaced((n) => n + 1);
    } catch {
      setMessage('failed');
    } finally {
      URL.revokeObjectURL(url);
      setBusy(false);
    }
  }
  const [dragging, setDragging] = useState(false);
  const headers = { Authorization: `Bearer ${token}` };

  useEffect(() => {
    const el = dialog.current;
    el?.showModal();
    const controller = new AbortController();
    setLoading(true);
    setLoadFailed(false);
    fetch(endpoint + '?library=1' + recordingQuery + accountQuery, {
      headers: { Authorization: `Bearer ${token}` },
      signal: controller.signal,
    })
      .then(async (res) => {
        if (!res.ok) throw new Error();
        const list = await res.json();
        if (controller.signal.aborted) return;
        if (!Array.isArray(list) || list.some((group) => !Array.isArray(group?.items)))
          throw new Error();
        if (recordingKey !== undefined && replayAvatarLibrary(list)?.id !== accountId) {
          throw new Error('Meeting company changed');
        }
        setGroups(list);
      })
      .catch(() => {
        if (!controller.signal.aborted) setLoadFailed(true);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => {
      controller.abort();
      el?.close();
    };
  }, [token, recordingKey, recordingQuery, accountId, accountQuery, retry]);

  useEffect(() => {
    const previews = urls.current;
    return () => previews.forEach((url) => URL.revokeObjectURL(url));
  }, []);

  function release(url: string) {
    URL.revokeObjectURL(url);
    urls.current.delete(url);
  }
  function remove(url: string) {
    release(url);
    setDrafts((prev) => prev.filter((d) => d.url !== url));
  }

  async function add(files: File[]) {
    if (busy || !files.length) return;
    if (files.length + drafts.length + items.length > limits.count) {
      setMessage('full');
      return;
    }
    setMessage('');
    setBusy(true);
    try {
      for (const file of files) {
        const error = await check(file);
        if (!body.current) return;
        const url = URL.createObjectURL(file);
        urls.current.add(url);
        const name = person || file.name.replace(/\.[^.]+$/, '').slice(0, limits.name);
        setDrafts((prev) => [...prev, { file, url, name, person, error }]);
      }
    } catch {
      setMessage('failed');
    } finally {
      setBusy(false);
    }
  }

  const ready = drafts.filter((d) => !d.error && d.name.trim());
  async function save() {
    if (!company || busy || loading) return;
    setBusy(true);
    setUploading(true);
    setMessage('');
    for (const draft of ready) {
      try {
        const form = new FormData();
        form.set('file', await compress(draft.file));
        form.set('name', draft.name.trim());
        form.set('person', draft.person.trim());
        if (draft.defaultVoice) form.set('defaultVoice', draft.defaultVoice);
        if (draft.sex) form.set('sex', draft.sex);
        form.set('frames', JSON.stringify(draft.frames ?? (await frameFile(draft.file, draft.url))));
        const res = await fetch(mutationUrl, { method: 'POST', headers, body: form });
        // A proxy in front of the app answers a too-large upload with its own page, not JSON.
        const data = res.status === 413 ? { error: 'size' } : await res.json();
        if (!res.ok) {
          if (['format', 'dimensions', 'size'].includes(data.error)) {
            setDrafts((prev) => prev.map((d) => (d === draft ? { ...d, error: data.error } : d)));
            continue;
          }
          setMessage(data.error === 'full' ? 'full' : 'failed');
          break;
        }
        setItems((prev) => [data, ...prev]);
        remove(draft.url);
      } catch {
        setMessage('failed');
        break;
      }
    }
    setUploading(false);
    setBusy(false);
  }

  function back() {
    setSelectedKey('');
    setMessage('');
  }
  // Back in the list, return to where it was.
  useLayoutEffect(() => {
    if (!selectedKey && scrolled.current) {
      scroller()?.scrollTo({ top: scrolled.current });
      scrolled.current = 0;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedKey]);

  async function deletePortrait(id: string) {
    setBusy(true);
    try {
      const res = await fetch(mutationUrl + '&id=' + encodeURIComponent(id), {
        method: 'DELETE',
        headers,
      });
      if (!res.ok) throw new Error();
      setItems((prev) => prev.filter((p) => p.id !== id));
      back();
    } catch {
      setMessage('failed');
    } finally {
      setBusy(false);
    }
  }

  function choose() {
    picker.current?.click();
  }
  const choices = companies ?? groups;
  const canSwitch = onPickCompany && selectedId !== undefined && choices.length > 1;
  const content = (
    <>
      {!selected && <header ref={header}>
        {!embedded && (
          <button disabled={busy} onClick={onClose} aria-label={t('common.back')} title={t('common.back')}>
            <ArrowLeft size={20} />
          </button>
        )}
        <div className={s.heading}>
          <h2 id="portrait-title">{t('portraits.title')}</h2>
          <p className={s.intro}>{t('portraits.intro')}</p>
        </div>
        {canSwitch && (
          <CompanyPicker
            companies={choices}
            value={selectedId}
            disabled={busy || drafts.length > 0}
            onChange={(id) => {
              setMessage('');
              onPickCompany(id);
            }}
          />
        )}
        {!canSwitch && company && (
          <span className={s.company} title={company.name}>
            <Building2 size={15} aria-hidden="true" />
            {company.name}
          </span>
        )}
      </header>}
      <div key={selectedKey ? 'editor' : 'gallery'} ref={body} className={s.body}>
        {selected && ('file' in selected ? (
          <AvatarPage
            key={selected.url}
            id={selected.url}
            name={selected.name}
            sex={selected.sex} catalog={library?.catalog} defaultVoice={selected.defaultVoice}
            url={selected.url}
            photo={selected.url}
            frames={selected.frames}
            faces={() => localPhotoFaces(selected.url)}
            busy={busy}
            message={message && t('portraits.' + message, limits)}
            onBack={back}
            onSave={saveSelected}
          />
        ) : (
          <AvatarPage
            key={selected.id + ':' + replaced}
            id={selected.id}
            initialLayout={layout}
            name={selected.name}
            sex={selected.sex} catalog={library?.catalog} defaultVoice={selected.defaultVoice}
            url={selected.url}
            photo={selected.photo ?? selected.url}
            frames={selected.frames}
            faces={() => avatarPhotoFaces(selected)}
            busy={busy}
            message={message && t('portraits.' + message, limits)}
            onBack={back}
            onSave={saveSelected}
            clips={endpoint + '/clips?accountId=' + selectedId + recordingQuery + '&id=' + encodeURIComponent(selected.id)}
            headers={headers}
            onSampled={(samples, legacy) => setItems((prev) => prev.map((p) => (p.id === selected.id ? { ...p, samples, sampled: legacy || !!samples?.length } : p)))}
            onReplace={(file) => void replacePhoto(selected.id, file)}
            onDelete={() => void deletePortrait(selected.id)}
          />
        ))}
        {!selected && (
          <>
            <input
              ref={picker}
              hidden
              multiple
              type="file"
              accept={portraitTypes.join(',')}
              onChange={(e) => {
                void add(Array.from(e.target.files ?? []));
                e.target.value = '';
              }}
            />
            <button
              type="button"
              className={s.drop}
              data-active={dragging}
              disabled={busy}
              onClick={() => choose()}
              onDragOver={(e) => {
                e.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragging(false);
                void add(Array.from(e.dataTransfer.files));
              }}
            >
              <span className={s.stack} aria-hidden="true">
                <UserRound size={32} strokeWidth={1.6} />
              </span>
              <span className={s.instructions}>
                <b>{t('portraits.drop')}</b>
                <span>{t('portraits.rules', limits)}</span>
              </span>
              <strong>
                <ImagePlus size={17} aria-hidden="true" />
                {t('portraits.add')}
              </strong>
            </button>
            <details className={s.tips}>
              <summary>
                <Lightbulb size={15} />
                {t('portraits.tips')}
                <ChevronDown size={14} />
              </summary>
              <p>{t('portraits.tip')}</p>
            </details>
            {drafts.length > 0 && (
              <>
                <div className={s.sectionHead}>
                  <h3>
                    {t('portraits.pending')} <small>{drafts.length}</small>
                  </h3>
                  <button
                    type="button"
                    className={s.primary}
                    disabled={busy || loading || !company || !ready.length}
                    onClick={save}
                  >
                    {uploading ? (
                      <LoaderCircle className={s.spinner} size={16} />
                    ) : (
                      <Upload size={16} />
                    )}
                    {uploading ? t('common.loading') : t('common.save') + ' (' + ready.length + ')'}
                  </button>
                </div>
                <ul className={s.pending}>
                  {drafts.map((d) => (
                    <li key={d.url} className={s.row}>
                      {d.error ? (
                        <span className={s.invalid}>
                          <ImageOff size={22} />
                        </span>
                      ) : (
                        <button
                          type="button"
                          className={s.thumbnail}
                          disabled={busy}
                          onClick={() => edit(d.url)}
                          aria-label={t('portraits.crop') + ' ' + d.name}
                        >
                          {d.frames ? <Framed frame={d.frames.window}><img src={d.url} alt="" /></Framed> : <img src={d.url} alt="" />}
                        </button>
                      )}
                      <div className={s.draftInfo}>
                        {d.error ? (
                          <div role="alert">
                            {d.file.name} · {t('portraits.' + d.error, limits)}
                          </div>
                        ) : (
                          <>
                            <input
                              value={d.name}
                              disabled={busy}
                              maxLength={limits.name}
                              aria-label={t('portraits.name')}
                              placeholder={t('portraits.name')}
                              onChange={(e) =>
                                setDrafts(
                                  drafts.map((x) => (x === d ? { ...x, name: e.target.value } : x)),
                                )
                              }
                            />
                            <DraftFace url={d.url} />
                          </>
                        )}
                      </div>
                      {!d.error && (
                        <button
                          type="button"
                          className={s.crop}
                          disabled={busy}
                          onClick={() => edit(d.url)}
                        >
                          <Crop size={15} />
                          {t('portraits.crop')}
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={busy}
                        className={s.discard}
                        aria-label={t('common.delete') + ' ' + d.name}
                        onClick={() => remove(d.url)}
                      >
                        <X size={17} />
                      </button>
                    </li>
                  ))}
                </ul>
              </>
            )}
            {message && (
              <p className={s.notice} role="alert">
                {t('portraits.' + message, limits)}
              </p>
            )}
            <div className={s.sectionHead}>
              <h3>
                {t('portraits.saved')}{' '}
                <small>
                  {items.length} / {limits.count}
                </small>
              </h3>
              {items.length > 0 && (
                <div className={s.views} role="group" aria-label={t('portraits.page.where')}>
                  {portraitUses.map(use => {
                    const label = t('portraits.use.' + use);
                    return <button key={use} type="button" aria-pressed={layout === use} aria-label={label}
                      title={label} onClick={() => setLayout(use)}>
                      <svg width="24" height="18" viewBox="0 0 24 18" fill="none" aria-hidden="true">
                        <rect x="1" y="1.5" width="22" height="15" rx="2.5" stroke="currentColor" strokeWidth="1.5" />
                        <rect x={use === 'full' ? 3.5 : use === 'half' ? 12 : 14.5} y="4" rx="1"
                          width={use === 'full' ? 17 : use === 'half' ? 8.5 : 6} height={use === 'window' ? 6 : 10} fill="currentColor" />
                      </svg>
                      <span>{label}</span>
                    </button>;
                  })}
                </div>
              )}
            </div>
            {loading ? (
              <p className={s.empty} role="status">
                <LoaderCircle className={s.spinner} size={18} />
                {t('common.loading')}
              </p>
            ) : loadFailed ? (
              <button type="button" onClick={() => setRetry((n) => n + 1)}>
                {t('portraits.retry')}
              </button>
            ) : !company ? (
              <p className={s.empty}>
                {t(recordingKey ? 'portraits.noMeetingCompany' : 'portraits.noCompany')}
              </p>
            ) : (
              !items.length &&
              !drafts.length && (
                <p className={s.empty}>
                  <Images size={22} />
                  {t('portraits.empty')}
                </p>
              )
            )}
            <div className={s.grid}>
              {items.map(p => (
                <Tile key={p.id + ':' + (p.version ?? '')} item={p} layout={layout} disabled={busy} onOpen={() => edit(p.id)} token={token}
                  clipsUrl={endpoint + '/clips?accountId=' + selectedId + recordingQuery + '&id=' + encodeURIComponent(p.id)}
                  users={usage?.account === selectedId && usage ? usage.names ? usage.names[p.id.split('_')[0]] ?? [] : null : undefined} />
              ))}
            </div>
          </>
        )}
      </div>
    </>
  );
  if (embedded)
    return (
      <section
        className={`${s.panel} ${s.embedded}`}
        aria-busy={busy}
        aria-labelledby="portrait-title"
      >
        {content}
      </section>
    );
  return (
    <dialog
      ref={dialog}
      className={`${s.panel} ${s.full}`}
      aria-labelledby="portrait-title"
      onCancel={(e) => {
        e.stopPropagation();
        e.preventDefault();
        // On an avatar's page its own Escape asks about unsaved changes first.
        if (!busy && !selected) onClose();
      }}
    >
      {content}
    </dialog>
  );
}
