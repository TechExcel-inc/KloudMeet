'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowUpRight, Check, Clapperboard, Download, FileUp, Link2, MoreHorizontal, Play, X } from 'lucide-react';
import { authFetch } from '@/lib/kloudSession';
import { useI18n } from '@/lib/i18n';
import { resolveLiveDocBaseUrl } from '@/lib/livedoc/client';
import { saveWritingPdf } from '@/lib/livedoc/saveWritingPdf';
import type { MeetingPresentation } from '@/lib/meetingPresentation';
import { AVATAR_PLACES, pickLook, resolveLook, type CompanyPlayLook, usePlayMotionSettings, type AvatarPlace } from '@/lib/playMotionSettings';
import { recordingReplayPath } from '@/lib/recordingReplayPath';
import { TopicIllustration } from '@/lib/TopicIllustration';
import { writingDocument } from '@/lib/writingDocument';
import {
  DEFAULT_VIDEO_OPTIONS, VIDEO_ASPECTS, VIDEO_QUALITIES, highlightSections, liveDocSaveFailure, type LiveDocSaveFailure,
  type VideoAspect, type VideoCaptions, type VideoLength, type VideoFailure, type VideoJobState, type VideoOptions,
} from '@/lib/videoExport';
import rs from '@/styles/Replay.module.css';
import s from '@/styles/VideoExport.module.css';

export type VideoStatus = {
  job: VideoJobState | null;
  failure: VideoFailure | null;
  video: { bytes: number; seconds: number; options: VideoOptions; createdAt: string; srt: boolean; poster?: boolean; stale: boolean } | null;
  /** Board 27: the meeting's LiveDoc and the copy of this video saved there (older servers leave it out) */
  liveDoc?: { available: boolean; copy: { attachmentId: number; current: boolean } | null };
};

/**
 * Save to LiveDoc on the finished video (board 27). Off until the meeting's LiveDoc accepts MP4
 * (Kloud-Web, board 27a); set NEXT_PUBLIC_LIVEDOC_VIDEO=1 to show it.
 */
export const LIVEDOC_VIDEO = process.env.NEXT_PUBLIC_LIVEDOC_VIDEO === '1';

const endpoint = (recordingKey: string, writingId: string) =>
  `/api/recordings/${encodeURIComponent(recordingKey)}/writing/video?write=${encodeURIComponent(writingId)}`;

/** The AI Play video of one write: its state, kept current while one is being made. */
export function useVideoExport(recordingKey: string, writingId: string | undefined) {
  const { t } = useI18n();
  const doneTitle = useRef(t('replay.video.readyTab'));
  doneTitle.current = t('replay.video.readyTab');
  const making = useRef(false);
  const [status, setStatus] = useState<VideoStatus | null>(null);
  const [requestFailed, setRequestFailed] = useState(false);
  const [lastOptions, setLastOptions] = useState<VideoOptions | null>(null);
  const timer = useRef(0);
  const load = useCallback(async () => {
    if (!writingId) return;
    const response = await authFetch(endpoint(recordingKey, writingId), { cache: 'no-store' }).catch(() => null);
    if (!response?.ok) return;
    const next = await response.json() as VideoStatus;
    setStatus(next);
    // The video is made on the server and may finish while this tab is in the background: say so in its title.
    if (making.current && !next.job && next.video) markTabDone(doneTitle.current);
    making.current = !!next.job;
    window.clearTimeout(timer.current);
    if (next.job) timer.current = window.setTimeout(() => void load(), 2000);
  }, [recordingKey, writingId]);
  useEffect(() => {
    setStatus(null);
    making.current = false;
    setRequestFailed(false);
    void load();
    return () => window.clearTimeout(timer.current);
  }, [load]);
  const start = useCallback(async (options: VideoOptions) => {
    if (!writingId) return false;
    setRequestFailed(false);
    setLastOptions(options);
    const response = await authFetch(endpoint(recordingKey, writingId), {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(options),
    }).catch(() => null);
    if (!response?.ok && response?.status !== 409) {
      setRequestFailed(true);
      return false;
    }
    await load();
    return true;
  }, [recordingKey, writingId, load]);
  const remove = useCallback(async (what: 'cancel' | 'failure' | 'video') => {
    if (!writingId) return;
    await authFetch(endpoint(recordingKey, writingId) + (what === 'failure' ? '&failure=1' : ''), { method: 'DELETE' }).catch(() => null);
    await load();
  }, [recordingKey, writingId, load]);
  const fileUrl = useCallback(async (file: 'mp4' | 'srt' | 'poster') => {
    if (!writingId) return null;
    const response = await authFetch(endpoint(recordingKey, writingId) + `&file=${file}&link=1`, { cache: 'no-store' }).catch(() => null);
    if (!response?.ok) return null;
    const body = await response.json().catch(() => null) as { url?: string } | null;
    return typeof body?.url === 'string' ? body.url : null;
  }, [recordingKey, writingId]);
  /** Hands the finished MP4 to the meeting's LiveDoc and records the attachment. `onProgress` gets 0 to 1. */
  const saveToLiveDoc = useCallback(async (onProgress: (fraction: number) => void) => {
    if (!writingId) throw new Error('No AI Write');
    const url = `/api/recordings/${encodeURIComponent(recordingKey)}/writing/video/livedoc?write=${encodeURIComponent(writingId)}`;
    const response = await authFetch(url, { cache: 'no-store' });
    if (!response.ok || !response.body) throw new Error('network: could not read the video');
    const meetingId = Number(response.headers.get('X-LiveDoc-Meeting'));
    const name = decodeURIComponent(response.headers.get('X-Video-Name') ?? 'AI Play.mp4');
    const videoCreatedAt = response.headers.get('X-Video-Created') ?? '';
    // Reading the file is the first 40%, LiveDoc's upload the rest.
    const total = Number(response.headers.get('Content-Length')) || 0;
    const reader = response.body.getReader();
    const parts: Uint8Array[] = [];
    let loaded = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value);
      loaded += value.length;
      if (total) onProgress(0.4 * Math.min(1, loaded / total));
    }
    const buffer = new Uint8Array(loaded);
    let offset = 0;
    for (const part of parts) { buffer.set(part, offset); offset += part.length; }
    onProgress(0.4);
    const attachmentId = await saveWritingPdf(meetingId, name, buffer.buffer, 'video/mp4', fraction => onProgress(0.4 + 0.6 * fraction));
    const linked = await authFetch(url, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ attachmentId, videoCreatedAt }),
    });
    if (!linked.ok) throw new Error('Could not record the LiveDoc attachment');
    onProgress(1);
    await load();
  }, [recordingKey, writingId, load]);
  return { status, start, remove, fileUrl, saveToLiveDoc, requestFailed, lastOptions, refresh: load };
}

/** Puts a mark in front of the tab's title until the tab is looked at again. */
function markTabDone(text: string) {
  if (!document.hidden) return;
  const mark = `\u2713 ${text} \u00b7 `;
  if (document.title.startsWith(mark)) return;
  document.title = mark + document.title;
  const clear = () => {
    if (document.hidden) return;
    if (document.title.startsWith(mark)) document.title = document.title.slice(mark.length);
    document.removeEventListener('visibilitychange', clear);
  };
  document.addEventListener('visibilitychange', clear);
}

const STAGE_PCT: Record<VideoJobState['stage'], number> = { queued: 0, opening: 2, recording: 5, encoding: 82, saving: 96 };

function minutes(seconds: number) {
  const whole = Math.max(0, Math.round(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}

/** Progress, result or failure of the video export, shown in the AI Write panel. */
export function VideoExportCard({ status, canManage, title, shareKey, writingId, onRestart, onRemove, fileUrl, saveToLiveDoc }: {
  status: VideoStatus; canManage: boolean; title: string; shareKey: string; writingId: string;
  onRestart: () => void; onRemove: (what: 'cancel' | 'failure' | 'video') => void;
  fileUrl: (file: 'mp4' | 'srt' | 'poster') => Promise<string | null>;
  saveToLiveDoc?: (onProgress: (fraction: number) => void) => Promise<void>;
}) {
  const { t } = useI18n();
  /** Board 27: saving to LiveDoc, as a fraction while it runs */
  const [saving, setSaving] = useState<{ fraction: number } | { failure: LiveDocSaveFailure } | null>(null);
  const savingNow = !!saving && 'fraction' in saving;
  const [more, setMore] = useState(false);
  const [poster, setPoster] = useState<string | null>(null);
  const posterOf = status.video?.poster ? status.video.createdAt : '';
  useEffect(() => {
    setPoster(null);
    if (!posterOf) return;
    let live = true;
    void fileUrl('poster').then(url => { if (live) setPoster(url); });
    return () => { live = false; };
  }, [posterOf, fileUrl]);
  const [notice, setNotice] = useState<'copied' | 'downloadFailed' | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const { job, failure, video } = status;
  if (job) {
    const pct = Math.round(Math.max(STAGE_PCT[job.stage], job.progress * 100));
    const left = job.stage === 'recording' ? ` · ${t('replay.video.sectionOf', { n: job.section + 1, total: job.sections })}` : '';
    return <div className={rs.writingPdfStatus}>
      <div className={rs.writingProgress} role="status">
        <div className={rs.writingProgressHead}>
          <span className={rs.writingProgressOrb} aria-hidden="true" />
          <div>
            <strong>{t('replay.video.making')}</strong>
            <p>{t('replay.video.stage.' + job.stage) + left}</p>
          </div>
          <span className={rs.writingProgressPct}>{pct}%</span>
        </div>
        <div className={rs.writingProgressTrack} role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}
          aria-label={t('replay.video.making')}><span style={{ width: `${pct}%` }} /></div>
        <ol className={s.sections} aria-hidden="true">
          {job.options.cover && <li data-state={job.stage === 'queued' ? undefined : job.stage === 'opening' ? 'now' : 'done'}>
            {t('replay.video.openingCell')}</li>}
          {Array.from({ length: job.sections }, (_, i) => <li key={i}
            data-state={job.stage === 'queued' || job.stage === 'opening' ? undefined
              : job.stage !== 'recording' || i < job.section ? 'done' : i === job.section ? 'now' : undefined}>
            {String(i + 1).padStart(2, '0')}</li>)}
        </ol>
        <div className={s.cardFoot}>
          <span>{optionSummary(job.options, t)}</span>
          {canManage && <button type="button" className={s.textBtn} onClick={() => onRemove('cancel')}>{t('replay.video.cancel')}</button>}
        </div>
        <p className={s.hint}>{t('replay.video.leaveHint')}</p>
      </div>
    </div>;
  }
  if (failure && canManage) return <div className={rs.writingPdfStatus}>
    <div className={`${rs.writingProgress} ${s.failed}`} role="alert">
      <strong>{t('replay.video.failed')}</strong>
      <p>{failure.section !== undefined
        ? t('replay.video.reason.' + failure.reason + 'At', { n: String(failure.section + 1).padStart(2, '0') })
        : t('replay.video.reason.' + failure.reason)}</p>
      <div className={rs.writingPdfStatusActions}>
        <button type="button" className={rs.primaryBtn} onClick={onRestart}>{t('replay.write.retry')}</button>
        <button type="button" className={rs.replayBtn} onClick={() => onRemove('failure')}>{t('replay.write.close')}</button>
      </div>
    </div>
  </div>;
  if (!video) return null;
  const download = async (file: 'mp4' | 'srt') => {
    setNotice(null);
    const url = await fileUrl(file);
    if (url) window.location.assign(url);
    else setNotice('downloadFailed');
  };
  const watchUrl = recordingReplayPath(shareKey, writingId) + '&view=video';
  const liveDocCopy = LIVEDOC_VIDEO ? status.liveDoc?.copy ?? null : null;
  const canSaveLiveDoc = LIVEDOC_VIDEO && canManage && !!saveToLiveDoc && !!status.liveDoc?.available;
  const saveLiveDoc = async () => {
    if (!saveToLiveDoc || savingNow) return;
    setSaving({ fraction: 0 });
    try {
      await saveToLiveDoc(fraction => setSaving({ fraction }));
      setSaving(null);
    } catch (error) {
      setSaving({ failure: liveDocSaveFailure(error) });
    }
  };
  const copyLink = async () => {
    const url = window.location.origin + watchUrl;
    await navigator.clipboard.writeText(url).catch(() => undefined);
    setNotice('copied');
  };
  return <div className={rs.writingPdfStatus}>
    <div className={`${rs.writingProgress} ${s.done}`}>
      <div className={s.doneHead}>
        {poster
          ? <a className={s.thumb} data-poster href={watchUrl} target="_blank" rel="noreferrer" aria-label={t('replay.video.watch')} title={t('replay.video.watch')}>
            <img src={poster} alt="" onError={() => setPoster(null)} /><i aria-hidden="true"><Play /></i><small>{minutes(video.seconds)}</small></a>
          : <span className={s.thumb} data-look={video.options.look} aria-hidden="true"><Clapperboard /><small>{minutes(video.seconds)}</small></span>}
        <div>
          <strong title={title}>{t('replay.video.ready')}</strong>
          <p>{optionSummary(video.options, t)} · {(video.bytes / 1048576).toFixed(1)} MB</p>
          {video.stale && <p className={s.stale}>{t('replay.video.stale')}</p>}
        </div>
      </div>
      <div className={s.doneActions}>
        <button type="button" className={rs.primaryBtn} onClick={() => void download('mp4')}><Download aria-hidden="true" />{t('replay.video.download')}</button>
        {video.srt && <button type="button" className={s.ghost} onClick={() => void download('srt')}>{t('replay.video.downloadSrt')}</button>}
        <button type="button" className={s.ghost} onClick={() => void copyLink()}><Link2 aria-hidden="true" />{t('replay.video.copyLink')}</button>
        {liveDocCopy?.current
          ? <a className={s.ghost} href={`${resolveLiveDocBaseUrl()}/attachment/${liveDocCopy.attachmentId}`} target="_blank" rel="noopener noreferrer">
            <ArrowUpRight aria-hidden="true" />{t('replay.video.liveDoc.open')}</a>
          : canSaveLiveDoc && !saving && <button type="button" className={s.ghost} onClick={() => void saveLiveDoc()}>
            <FileUp aria-hidden="true" />{t(liveDocCopy ? 'replay.video.liveDoc.saveNew' : 'replay.video.liveDoc.save')}</button>}
        {canManage && <span className={s.moreWrap}>
          <button type="button" className={s.ghost} aria-expanded={more} aria-label={t('replay.video.more')} title={t('replay.video.more')}
            onClick={() => setMore(open => !open)}><MoreHorizontal aria-hidden="true" /></button>
          {more && <span className={s.moreMenu} role="menu">
            <button type="button" role="menuitem" onClick={() => { setMore(false); onRestart(); }}>{t('replay.video.again')}</button>
            <button type="button" role="menuitem" onClick={() => { setMore(false); setConfirmDelete(true); }}>{t('replay.video.delete')}</button>
          </span>}
        </span>}
      </div>
      {confirmDelete && <div className={s.confirm} role="alertdialog" aria-label={t('replay.video.deleteConfirm')}>
        <p>{t('replay.video.deleteConfirm')}</p>
        <button type="button" className={rs.primaryBtn} onClick={() => { setConfirmDelete(false); onRemove('video'); }}>{t('replay.video.delete')}</button>
        <button type="button" className={s.ghost} onClick={() => setConfirmDelete(false)}>{t('replay.write.cancel')}</button>
      </div>}
      {notice && <p className={s.hint} role="status">{t(notice === 'copied' ? 'replay.write.linkCopied' : 'replay.video.downloadFailed')}</p>}
      {saving && 'fraction' in saving && <div className={s.liveDocSave} role="status">
        <div className={rs.writingProgressHead}>
          <span className={rs.writingProgressOrb} aria-hidden="true" />
          <div><strong>{t('replay.video.liveDoc.saving')}</strong><p>{t('replay.video.liveDoc.keepOpen')}</p></div>
          <span className={rs.writingProgressPct}>{Math.round(saving.fraction * 100)}%</span>
        </div>
        <div className={rs.writingProgressTrack} role="progressbar" aria-valuemin={0} aria-valuemax={100}
          aria-valuenow={Math.round(saving.fraction * 100)} aria-label={t('replay.video.liveDoc.saving')}>
          <span style={{ width: `${Math.round(saving.fraction * 100)}%` }} /></div>
      </div>}
      {saving && 'failure' in saving && <div className={`${s.liveDocSave} ${s.failed}`} role="alert">
        <strong>{t('replay.video.liveDoc.failed')}</strong>
        <p>{t('replay.video.liveDoc.reason.' + saving.failure)}</p>
        <span className={s.row}>
          <button type="button" className={rs.primaryBtn} onClick={() => void saveLiveDoc()}>{t('replay.write.retry')}</button>
          <button type="button" className={s.ghost} onClick={() => setSaving(null)}>{t('replay.write.close')}</button>
        </span>
      </div>}
      {!saving && liveDocCopy && !liveDocCopy.current && canSaveLiveDoc && <p className={s.hint}>{t('replay.video.liveDoc.older')}</p>}
    </div>
  </div>;
}

function optionSummary(options: VideoOptions, t: (key: string, values?: Record<string, string | number>) => string) {
  return [t('replay.video.aspect.' + options.aspect.replace(':', 'x')), t('replay.video.length.' + options.length), options.quality + 'p', t('replay.look.' + options.look)].join(' · ');
}

/** Choose how the video should look, with a live preview of the topic pages. */
export function VideoExportDialog({ presentation, writingId, writingType, initial, onStart, onClose, failed, avatar = false, company = null }: {
  presentation: MeetingPresentation; writingId: string; writingType?: string; initial?: VideoOptions | null;
  /** The look the recording's company sets for this viewer, which AI Play follows too */
  company?: CompanyPlayLook | null;
  /** The write has a portrait, so the digital avatar can be placed or left out */
  avatar?: boolean;
  onStart: (options: VideoOptions) => Promise<boolean>; onClose: () => void; failed: boolean;
}) {
  const { t } = useI18n();
  const settings = usePlayMotionSettings();
  // The avatar starts where AI Play shows it on this page.
  const [picked, setOptions] = useState<VideoOptions>(() => initial ?? { ...DEFAULT_VIDEO_OPTIONS, avatar: settings.avatar });
  // The video always looks like AI Play does on this page: the style comes from AI Play's settings.
  const chosen = pickLook(settings, company);
  const options = { ...picked, look: resolveLook(chosen.choice, settings.shuffle, writingId, writingType) };
  const [section, setSection] = useState(0);
  const [busy, setBusy] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { dialog.current?.showModal(); }, []);
  const sections = useMemo(() => writingDocument({}, presentation, []).groups.flatMap(group => group.sections), [presentation]);
  const highlights = useMemo(() => new Set(highlightSections(presentation.slides)), [presentation]);
  const lengths = useMemo(() => {
    const full = presentation.slides.reduce((sum, slide) => sum + slide.seconds, 0);
    const short = presentation.slides.reduce((sum, slide, i) => sum + (highlights.has(i) ? slide.seconds : 0), 0);
    return { short, full };
  }, [presentation, highlights]);
  const seconds = lengths[options.length] + (options.end ? 3 : 0);
  const megabytes = Math.max(1, Math.round(seconds * (options.quality === 1080 ? 0.25 : 0.12)));
  const wait = Math.max(1, Math.round((seconds * 1.35 + 30) / 60));
  const set = <K extends keyof VideoOptions>(key: K, value: VideoOptions[K]) => setOptions(current => ({ ...current, [key]: value }));
  const shown = sections[section];
  const slide = presentation.slides[section];
  const kept = (i: number) => options.length === 'full' || highlights.has(i);
  // Where the shown topic starts in the finished video, by the narration of the topics it keeps.
  const startsAt = presentation.slides.slice(0, section).reduce((sum, item, i) => sum + (kept(i) ? item.seconds : 0), 0);
  const choose = <T extends string | number>(id: string, label: string, value: T, choices: readonly T[], name: (value: T) => string, onPick: (value: T) => void) =>
    <label htmlFor={id}>{label}
      <select id={id} value={String(value)}
        onChange={event => onPick(choices.find(choice => String(choice) === event.currentTarget.value)!)}>
        {choices.map(choice => <option key={String(choice)} value={String(choice)}>{name(choice)}</option>)}
      </select>
    </label>;
  const check = (key: 'cover' | 'recap' | 'marks' | 'sound' | 'end') => <label key={key}>
    <input type="checkbox" checked={options[key]} onChange={event => set(key, event.currentTarget.checked)} />
    <span>{t('replay.video.include.' + key)}</span>
  </label>;
  return <dialog ref={dialog} className={`${rs.writingDialog} ${s.dialog}`} aria-labelledby="video-export-title" onCancel={event => { event.preventDefault(); onClose(); }}>
    <div className={`${rs.writingDialogHeader} ${s.head}`}>
      <h2 id="video-export-title">{t('replay.video.title')}</h2>
      <button type="button" className={rs.replayBtn} aria-label={t('replay.write.close')} onClick={onClose}><X aria-hidden="true" /></button>
    </div>
    <div className={s.body}>
      <div className={s.preview}>
        <div className={s.frame} data-aspect={options.aspect}>
          {shown?.page ? <TopicIllustration stage page={shown.page} language={presentation.language} look={options.look} />
            : <span className={s.titleCard} data-look={options.look}><small>{String(section + 1).padStart(2, '0')}</small>{slide?.title}</span>}
          {options.captions === 'burn' && slide && <span className={s.cue}>{slide.narration.slice(0, 40)}</span>}
          <span className={s.clock}>{kept(section)
            ? t('replay.video.previewAt', { at: minutes(startsAt), total: minutes(seconds) })
            : t('replay.video.previewSkipped')}</span>
        </div>
        <ol className={s.strip} aria-label={t('replay.video.sections')}>
          {presentation.slides.map((item, i) => <li key={i}>
            <button type="button" aria-current={i === section || undefined} title={item.title}
              data-skipped={options.length === 'short' && !highlights.has(i) || undefined}
              data-look={options.look} style={{ flexGrow: Math.max(1, item.seconds) }} onClick={() => setSection(i)}>
              <span>{String(i + 1).padStart(2, '0')}</span>
              <small>{item.title}</small>
            </button>
          </li>)}
        </ol>
        <p className={s.hint}>{t('replay.video.previewHint')}{options.length === 'short' && highlights.size < presentation.slides.length ? ' ' + t('replay.video.skippedHint') : ''}</p>
      </div>
      <fieldset className={`${rs.writingFields} ${s.options}`} disabled={busy}>
        {choose('video-export-aspect', t('replay.video.aspectLabel'), options.aspect, VIDEO_ASPECTS,
          (value: VideoAspect) => t('replay.video.aspect.' + value.replace(':', 'x')), value => set('aspect', value))}
        {choose('video-export-length', t('replay.video.lengthLabel'), options.length, ['short', 'full'] as const,
          (value: VideoLength) => t('replay.video.length.' + value) + ' · ' + minutes(lengths[value]), value => set('length', value))}
        <p className={s.style}>
          <span>{t('replay.look.label')}</span>
          <strong>{t('replay.look.' + options.look)}{chosen.fromCompany && <em className={s.companyMark}> · {t('replay.look.companyMark')}</em>}</strong>
          <small>{t('replay.video.styleHint')}</small>
        </p>
        {avatar && choose('video-export-avatar', t('replay.video.avatar'), options.avatar, AVATAR_PLACES,
          (value: AvatarPlace) => t('replay.avatar.' + value), value => set('avatar', value))}
        {choose('video-export-captions', t('replay.video.captionsLabel'), options.captions, ['burn', 'srt', 'off'] as const,
          (value: VideoCaptions) => t('replay.video.captions.' + value), value => set('captions', value))}
        {choose('video-export-quality', t('replay.video.qualityLabel'), options.quality, VIDEO_QUALITIES, value => value + 'p', value => set('quality', value))}
        <div className={s.include}>
          <span>{t('replay.video.includeLabel')}</span>
          <div className={rs.writingChecks}>{(['cover', 'recap', 'marks', 'sound', 'end'] as const).map(check)}</div>
        </div>
        <div className={s.foot}>
          <span>{t('replay.video.estimate', { length: minutes(seconds), size: megabytes, wait })}</span>
          {failed && <span role="alert" className={s.error}>{t('replay.video.startFailed')}</span>}
          <span className={s.row}>
            <button type="button" className={rs.replayBtn} onClick={onClose}>{t('replay.write.cancel')}</button>
            <button type="button" className={rs.primaryBtn} disabled={busy} onClick={async () => {
              setBusy(true);
              const started = await onStart(options);
              setBusy(false);
              if (started) onClose();
            }}><Check aria-hidden="true" />{t('replay.video.start')}</button>
          </span>
        </div>
      </fieldset>
    </div>
  </dialog>;
}

/** A shared link to the finished video: plays it, with a download button. */
export function SharedVideoView({ recordingKey, writingId }: { recordingKey: string; writingId: string }) {
  const { t } = useI18n();
  const { status, fileUrl } = useVideoExport(recordingKey, writingId);
  const [url, setUrl] = useState<string | null>();
  useEffect(() => {
    if (!status) return;
    if (!status.video) { setUrl(null); return; }
    void fileUrl('mp4').then(setUrl);
  }, [status, fileUrl]);
  return <main className={s.player}>
    <h1>{t('replay.video.ready')}</h1>
    {url === undefined ? <p role="status">{t('replay.loading')}</p>
      : url === null ? <p role="alert">{t('replay.video.unavailable')}</p>
      : <>
        <video src={url} controls playsInline preload="metadata" />
        <span className={s.row}>
          <a className={rs.primaryBtn} href={url}><Download aria-hidden="true" />{t('replay.video.download')}</a>
          <a className={s.ghost} href={recordingReplayPath(recordingKey, writingId, 'playback')}>{t('replay.video.openPlay')}</a>
        </span>
      </>}
  </main>;
}
