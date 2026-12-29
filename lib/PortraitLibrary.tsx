'use client';

import React, { useEffect, useRef, useState } from 'react';
import { ImagePlus, ScanFace, Trash2, X } from 'lucide-react';
import { useI18n } from './i18n';
import {
  Portrait,
  portraitLimits as limits,
  portraitTypes,
  portraitMaxSide,
  portraitSizeError,
  portraitUploadQuality,
  shrinkSize,
  validPortraitDimensions,
} from './portraits';
import s from '../styles/PortraitLibrary.module.css';

const endpoint = '/api/account/portraits';

interface Draft {
  file: File;
  url: string;
  name: string;
  error?: string;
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
      if (!context) return file;
      context.fillStyle = '#fff';
      context.fillRect(0, 0, width, height);
      context.drawImage(bitmap, 0, 0, width, height);
      const encode = (type: string) =>
        new Promise<Blob | null>((done) => canvas.toBlob(done, type, portraitUploadQuality));
      let blob = await encode('image/webp');
      if (blob?.type !== 'image/webp') blob = await encode('image/jpeg');
      if (!blob || blob.size >= file.size) return file;
      const ext = blob.type === 'image/webp' ? '.webp' : '.jpg';
      return new File([blob], file.name.replace(/\.[^.]+$/, '') + ext, { type: blob.type });
    } finally {
      bitmap.close();
    }
  } catch {
    return file;
  }
}

export function PortraitLibrary({ token, onClose }: { token: string; onClose: () => void }) {
  const { t } = useI18n();
  const dialog = useRef<HTMLDialogElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const urls = useRef(new Set<string>());
  const [items, setItems] = useState<Portrait[]>([]);
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [message, setMessage] = useState('');
  const [selected, setSelected] = useState<Portrait>();
  const [confirming, setConfirming] = useState(false);
  const [dragging, setDragging] = useState(false);
  const headers = { Authorization: `Bearer ${token}` };

  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    const previews = urls.current;
    const controller = new AbortController();
    fetch(endpoint, { headers: { Authorization: `Bearer ${token}` }, signal: controller.signal })
      .then(async (res) => {
        if (!res.ok) throw new Error();
        const list = await res.json();
        if (!controller.signal.aborted) setItems(list);
      })
      .catch(() => {
        if (!controller.signal.aborted) setLoadFailed(true);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => {
      controller.abort();
      previews.forEach((url) => URL.revokeObjectURL(url));
      el.close();
    };
  }, [token]);

  function remove(url: string) {
    URL.revokeObjectURL(url);
    urls.current.delete(url);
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
    for (const file of files) {
      const error = await check(file);
      if (!dialog.current) return;
      const url = URL.createObjectURL(file);
      urls.current.add(url);
      const name = file.name.replace(/\.[^.]+$/, '').slice(0, limits.name);
      setDrafts((prev) => [...prev, { file, url, name, error }]);
    }
    setBusy(false);
  }

  const ready = drafts.filter((d) => !d.error && d.name.trim());
  async function save() {
    setBusy(true);
    setMessage('');
    for (const draft of ready) {
      const body = new FormData();
      body.set('file', await compress(draft.file));
      body.set('name', draft.name.trim());
      try {
        const res = await fetch(endpoint, { method: 'POST', headers, body });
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
      const res = await fetch(endpoint + '?id=' + encodeURIComponent(id), {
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

  const saving = busy && Boolean(drafts.length || selected);
  const close = selected ? back : onClose;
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
      <header>
        <ScanFace size={24} />
        <h2 id="portrait-title">{selected?.name ?? t('portraits.title')}</h2>
        <button disabled={saving} onClick={close} aria-label={t('common.close')}>
          <X size={20} />
        </button>
      </header>
      <div className={s.body}>
        {selected ? (
          <img className={s.preview} src={selected.url} alt={selected.name} />
        ) : (
          <>
            <p>{t('portraits.intro')}</p>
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
              <strong>
                <ImagePlus size={18} />
                {t('portraits.add')}
              </strong>
              <span>{t('portraits.drop')}</span>
              <span>{t('portraits.rules', limits)}</span>
            </button>
            <p className={s.tip}>{t('portraits.tip')}</p>
            {drafts.map((d) => (
              <div className={s.row} key={d.url}>
                {!d.error && <img src={d.url} alt="" />}
                {d.error ? (
                  <span role="alert">
                    {d.file.name} · {t('portraits.' + d.error, limits)}
                  </span>
                ) : (
                  <input
                    value={d.name}
                    disabled={busy}
                    maxLength={limits.name}
                    aria-label={t('portraits.name')}
                    placeholder={t('portraits.name')}
                    onChange={(e) =>
                      setDrafts(drafts.map((x) => (x === d ? { ...x, name: e.target.value } : x)))
                    }
                  />
                )}
                <button
                  disabled={busy}
                  aria-label={t('common.delete') + ' ' + d.name}
                  onClick={() => remove(d.url)}
                >
                  <X size={16} />
                </button>
              </div>
            ))}
            <h3>
              {t('portraits.saved')} · {items.length}/{limits.count}
            </h3>
            {loading && <p role="status">{t('common.loading')}…</p>}
            {loadFailed && <p role="alert">{t('portraits.loadFailed')}</p>}
            {!loading && !loadFailed && !items.length && !busy && !message && (
              <p className={s.tip}>{t('portraits.empty')}</p>
            )}
            <div className={s.grid}>
              {items.map((p) => (
                <button
                  disabled={busy}
                  key={p.id}
                  onClick={() => {
                    setMessage('');
                    setSelected(p);
                  }}
                >
                  <img src={p.url} loading="lazy" alt="" />
                  <strong title={p.name}>{p.name}</strong>
                </button>
              ))}
            </div>
          </>
        )}
      </div>
      {message && (
        <div className={s.alert} role="alert">
          {t('portraits.' + message, limits)}
        </div>
      )}
      {(busy || selected || drafts.length > 0) && (
        <footer>
          {busy ? (
            <span role="status">{t('common.loading')}…</span>
          ) : selected ? (
            confirming ? (
              <>
                <span>{t('portraits.confirm')}</span>
                <button onClick={() => setConfirming(false)}>{t('common.cancel')}</button>
                <button className={s.danger} onClick={() => deletePortrait(selected.id)}>
                  {t('common.delete')}
                </button>
              </>
            ) : (
              <button className={s.danger} onClick={() => setConfirming(true)}>
                <Trash2 size={16} />
                {t('common.delete')}
              </button>
            )
          ) : (
            <button className={s.primary} disabled={loading || !ready.length} onClick={save}>
              {t('common.save')} ({ready.length})
            </button>
          )}
        </footer>
      )}
    </dialog>
  );
}
