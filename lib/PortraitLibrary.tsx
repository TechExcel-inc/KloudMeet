'use client';

import React, { useEffect, useRef, useState } from 'react';
import { CompanyPicker } from './CompanyPicker';
import { PortraitCrop } from './PortraitCrop';
import {
  Building2,
  ChevronDown,
  Crop,
  ImageOff,
  ImagePlus,
  Images,
  LayoutGrid,
  Lightbulb,
  List,
  LoaderCircle,
  ScanFace,
  Trash2,
  Upload,
  UserRound,
  X,
} from 'lucide-react';
import { useI18n } from './i18n';
import {
  Portrait,
  companyAvatarEndpoint as endpoint,
  replayAvatarLibrary,
  CropRect,
  portraitLimits as limits,
  portraitTypes,
  portraitMaxSide,
  portraitSizeError,
  portraitUploadQuality,
  shrinkSize,
  validPortraitDimensions,
} from './portraits';
import { localPhotoFaces, myPortraitFaces, usePortraitFace } from './portraitFace.client';
import { FaceBadge, FaceHint } from './PortraitFaceHint';
import s from '../styles/PortraitLibrary.module.css';

/** Whether a photo not saved yet can lip sync (board 28C); after cropping, the cropped photo. */
function DraftFace({ url }: { url: string }) {
  return <FaceHint use="save" verdict={usePortraitFace(() => localPhotoFaces(url), url)} />;
}

/** "Photo only" on a saved portrait that can't lip sync (board 28C). */
function SavedFace({ id }: { id: string }) {
  return <FaceBadge verdict={usePortraitFace(() => myPortraitFaces(id), id)} />;
}

/** While cropping: whether the part kept can lip sync, updated as the frame moves (board 28C). */
function CropFace({ item, crop }: { item: Portrait | Draft; crop: CropRect | undefined }) {
  const saved = 'id' in item ? item.id : undefined;
  const verdict = usePortraitFace(
    () => (saved ? myPortraitFaces(saved) : localPhotoFaces(item.url)),
    saved ?? item.url,
    crop,
  );
  return <FaceHint use="crop" verdict={verdict} />;
}

interface Draft {
  file: File;
  url: string;
  name: string;
  error?: string;
  crop?: CropRect;
  preview?: string;
  cropped?: File;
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
async function compress(file: File, crop?: CropRect): Promise<File> {
  try {
    const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
    try {
      const { width, height } = shrinkSize(
        crop?.width ?? bitmap.width,
        crop?.height ?? bitmap.height,
        portraitMaxSide,
      );
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext('2d');
      if (!context) throw new Error();
      context.fillStyle = '#fff';
      context.fillRect(0, 0, width, height);
      context.drawImage(
        bitmap,
        crop?.left ?? 0,
        crop?.top ?? 0,
        crop?.width ?? bitmap.width,
        crop?.height ?? bitmap.height,
        0,
        0,
        width,
        height,
      );
      const encode = (type: string) =>
        new Promise<Blob | null>((done) => canvas.toBlob(done, type, portraitUploadQuality));
      let blob = await encode('image/webp');
      if (blob?.type !== 'image/webp') blob = await encode('image/jpeg');
      if (!blob) throw new Error();
      if (!crop && blob.size >= file.size) return file;
      const ext = blob.type === 'image/webp' ? '.webp' : '.jpg';
      return new File([blob], file.name.replace(/\.[^.]+$/, '') + ext, { type: blob.type });
    } finally {
      bitmap.close();
    }
  } catch {
    if (crop) throw new Error();
    return file;
  }
}

export function PortraitLibrary({
  token,
  onClose,
  embedded = false,
  accountId,
  companies,
  onPickCompany,
  recordingKey,
}: {
  token: string;
  onClose: () => void;
  embedded?: boolean;
  accountId?: number;
  companies?: { id: number; name: string }[];
  onPickCompany?: (id: number) => void;
  recordingKey?: string;
}) {
  const { t } = useI18n();
  const dialog = useRef<HTMLDialogElement>(null);
  const header = useRef<HTMLElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const urls = useRef(new Set<string>());
  const [groups, setGroups] = useState<{ id: number; name: string; items: Portrait[] }[]>([]);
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
  const [listView, setListView] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [message, setMessage] = useState('');
  const [selected, setSelected] = useState<Portrait | Draft>();
  const [crop, setCrop] = useState<CropRect>();
  function edit(item: Portrait | Draft) {
    setMessage('');
    setSelected(item);
    setCrop('file' in item ? item.crop : undefined);
  }
  async function applyCrop() {
    if (!selected) return;
    setBusy(true);
    setMessage('');
    try {
      if ('file' in selected) {
        const cropped = crop ? await compress(selected.file, crop) : undefined;
        if (cropped && portraitSizeError(cropped.size)) {
          setMessage('size');
          return;
        }
        if (!header.current) return;
        const preview = cropped ? URL.createObjectURL(cropped) : undefined;
        if (preview) urls.current.add(preview);
        if (selected.preview) release(selected.preview);
        setDrafts((prev) =>
          prev.map((d) => (d === selected ? { ...d, crop, cropped, preview } : d)),
        );
      } else {
        const res = await fetch(mutationUrl, {
          method: 'PATCH',
          headers: { ...headers, 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: selected.id, crop }),
        });
        if (!res.ok) throw new Error();
        const updated = await res.json();
        setItems((prev) => prev.map((p) => (p.id === selected.id ? updated : p)));
      }
      back();
    } catch {
      setMessage('failed');
    } finally {
      setBusy(false);
    }
  }
  const [confirming, setConfirming] = useState(false);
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
    const preview = drafts.find((d) => d.url === url)?.preview;
    if (preview) release(preview);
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
        if (!header.current) return;
        const url = URL.createObjectURL(file);
        urls.current.add(url);
        const name = file.name.replace(/\.[^.]+$/, '').slice(0, limits.name);
        setDrafts((prev) => [...prev, { file, url, name, error }]);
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
        const body = new FormData();
        body.set('file', draft.cropped ?? (await compress(draft.file)));
        body.set('name', draft.name.trim());
        const res = await fetch(mutationUrl, { method: 'POST', headers, body });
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
    setSelected(undefined);
    setConfirming(false);
    setMessage('');
  }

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

  const saving = busy;
  const close = selected ? back : onClose;
  const choices = companies ?? groups;
  const canSwitch = onPickCompany && selectedId !== undefined && choices.length > 1;
  const content = (
    <>
      <header ref={header}>
        {!embedded && <ScanFace size={24} aria-hidden="true" />}
        <div className={s.heading}>
          <h2 id="portrait-title">
            {selected ? t('portraits.crop') + ' · ' + selected.name : t('portraits.title')}
          </h2>
          {!selected && <p className={s.intro}>{t('portraits.intro')}</p>}
        </div>
        {!selected && canSwitch && (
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
        {!selected && !canSwitch && company && (
          <span className={s.company} title={company.name}>
            <Building2 size={15} aria-hidden="true" />
            {company.name}
          </span>
        )}
        {(!embedded || selected) && (
          <button disabled={saving} onClick={close} aria-label={t('common.close')}>
            <X size={20} />
          </button>
        )}
      </header>
      <div key={selected ? 'editor' : 'gallery'} className={s.body}>
        {selected ? (
          <PortraitCrop
            url={selected.url}
            name={selected.name}
            initial={'file' in selected ? selected.crop : undefined}
            saved={'id' in selected}
            onChange={setCrop}
            disabled={busy}
          />
        ) : null}
        {selected && <CropFace item={selected} crop={crop} />}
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
              onClick={() => picker.current?.click()}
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
                          onClick={() => edit(d)}
                          aria-label={t('portraits.crop') + ' ' + d.name}
                        >
                          <img src={d.preview ?? d.url} alt="" />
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
                            <DraftFace url={d.preview ?? d.url} />
                          </>
                        )}
                      </div>
                      {!d.error && (
                        <button
                          type="button"
                          className={s.crop}
                          disabled={busy}
                          onClick={() => edit(d)}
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
                <div className={s.views} role="group" aria-label={t('portraits.saved')}>
                  <button
                    type="button"
                    aria-pressed={!listView}
                    aria-label={t('portraits.grid')}
                    title={t('portraits.grid')}
                    onClick={() => setListView(false)}
                  >
                    <LayoutGrid size={16} />
                  </button>
                  <button
                    type="button"
                    aria-pressed={listView}
                    aria-label={t('portraits.list')}
                    title={t('portraits.list')}
                    onClick={() => setListView(true)}
                  >
                    <List size={18} />
                  </button>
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
            <div className={listView ? s.list : s.grid}>
              {items.map((p) => (
                <button
                  type="button"
                  disabled={busy}
                  key={p.id}
                  className={s.tile}
                  onClick={() => edit(p)}
                  title={p.name}
                  aria-label={t('portraits.crop') + ' ' + p.name}
                >
                  <span className={s.portrait}>
                    <img src={p.url} loading="lazy" alt="" />
                    <SavedFace id={p.id} />
                  </span>
                  <span className={s.caption}>
                    <strong>{p.name}</strong>
                    <span className={s.edit}>
                      <Crop size={15} aria-hidden="true" />
                      {listView && t('portraits.crop')}
                    </span>
                  </span>
                </button>
              ))}
            </div>
          </>
        )}
      </div>
      {selected && message && (
        <div className={s.alert} role="alert">
          {t('portraits.' + message, limits)}
        </div>
      )}
      {selected && (
        <footer>
          {busy ? (
            <span role="status">{t('common.loading')}…</span>
          ) : confirming && 'id' in selected ? (
            <>
              <span>{t('portraits.confirm')}</span>
              <button onClick={() => setConfirming(false)}>{t('common.cancel')}</button>
              <button className={s.danger} onClick={() => deletePortrait(selected.id)}>
                {t('common.delete')}
              </button>
            </>
          ) : (
            <>
              {'id' in selected && (
                <button
                  className={s.remove}
                  onClick={() => setConfirming(true)}
                  aria-label={t('common.delete')}
                >
                  <Trash2 size={17} />
                </button>
              )}
              <button onClick={back}>{t('common.cancel')}</button>
              <button
                className={s.primary}
                disabled={'id' in selected && !crop}
                onClick={applyCrop}
              >
                {t('portraits.apply')}
              </button>
            </>
          )}
        </footer>
      )}
    </>
  );
  if (embedded)
    return (
      <section
        className={`${s.panel} ${s.embedded}`}
        aria-busy={busy}
        aria-labelledby="portrait-title"
        onKeyDown={(e) => {
          if (e.key === 'Escape' && selected) {
            e.preventDefault();
            e.stopPropagation();
            if (!busy) back();
          }
        }}
      >
        {content}
      </section>
    );
  return (
    <dialog
      ref={dialog}
      className={s.panel}
      aria-labelledby="portrait-title"
      onCancel={(e) => {
        e.stopPropagation();
        e.preventDefault();
        if (!saving) close();
      }}
    >
      {content}
    </dialog>
  );
}
