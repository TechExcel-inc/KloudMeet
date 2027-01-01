'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Download, ExternalLink, Link2, PanelRightClose, PanelRightOpen, Share2 } from 'lucide-react';
import { ReplayPaneDivider, replayPaneStyle } from '@/lib/ReplayPaneDivider';
import { authFetch } from '@/lib/kloudSession';
import { useI18n } from '@/lib/i18n';
import { writingEditions, writingFamily, editionLanguage, editionSeconds } from './writingEditions';
import { formatClock } from './notesReplay/captions';
import { SmartPlay } from '@/lib/SmartPlay';
import type { LiveDocReplayInfo } from '@/lib/LiveDocReplayStage';
import type { ReplayWriting, WritingTranscriptLine } from '@/lib/replayWriting';
import { writingPlayPath } from './writingPlayPath';
import { writingSharePath, aiWriterPath, type WritingReplayView } from '@/lib/recordingReplayPath';
import type { ShareShot } from '@/lib/shareShot';
import { resolveLiveDocBaseUrl } from './livedoc/client';
import { MarkdownWritingPage } from '@/lib/MarkdownWritingPage';
import { talkShares } from '@/lib/talkShare';
import { WritingEditDialog } from '@/lib/WritingEditDialog';
import type { ReplayMember } from './replayScript';
import { CaptionIcon } from '@/lib/ReplayCaption';
import s from '@/styles/Replay.module.css';

export function SharedWritingView({ recordingKey, writingId: initialId, view, shots, transcript, meetingSeconds, meetingId, liveDoc, viewerName, visualVideoUrl, scenes, canManage, members }: {
  recordingKey: string;
  writingId: string;
  view: WritingReplayView;
  shots: ShareShot[];
  transcript: readonly WritingTranscriptLine[];
  meetingSeconds: number;
  meetingId: number | null;
  liveDoc: LiveDocReplayInfo | null;
  viewerName: string;
  visualVideoUrl?: string;
  scenes?: import('./replayScenes').Scene[];
  canManage: boolean;
  /** The meeting's attendees, so name plates and chapter cards show job titles as on the replay page (board 32) */
  members?: readonly ReplayMember[];
}) {
  const { t } = useI18n();
  const [writingId, setWritingId] = useState(initialId);
  useEffect(() => setWritingId(initialId), [initialId]);
  const [items, setItems] = useState<ReplayWriting[]>([]);
  const { editions, jobs } = writingEditions(items, writingId);
  const [latest, setLatest] = useState<ReplayWriting | null>();
  /** The last version with text: stays on the page while a new one is written. `version` changes with its content. */
  const [shown, setShown] = useState<{ writing: ReplayWriting; content: string; version: number }>();
  const [editing, setEditing] = useState(false);
  /** On by default as on the replay page; off shows the name plates with job titles (board 32) */
  const [captionsOpen, setCaptionsOpen] = useState(true);
  const [notice, setNotice] = useState<'updated' | 'kept'>();
  /** What was shown when a regeneration started */
  const replacing = useRef<string | null>(null);
  const apply = useCallback((item: ReplayWriting | null) => {
    setLatest(item);
    if (item?.presentation) {
      const content = JSON.stringify([item.name, item.description, item.voice, item.portraitRef, item.avatars, item.presentation]);
      setShown(prior => prior?.content === content ? { ...prior, writing: item }
        : { writing: item, content, version: (prior?.version ?? 0) + 1 });
      if (replacing.current !== null) setNotice(replacing.current === content ? 'kept' : 'updated');
      replacing.current = null;
    } else if (item?.status === 'FAILED' && replacing.current !== null) {
      replacing.current = null;
      setNotice('kept');
    }
  }, []);
  const writing = latest === null ? null : shown?.writing;
  const code = writing?.code;
  useEffect(() => {
    // An address shared before short ones existed: show the short one from here on.
    if (!code || !window.location.pathname.startsWith('/recordings/')) return;
    // Keep Play AI Write LiveDoc's flag if the page has not used it yet.
    const play = new URLSearchParams(window.location.search).get('play') === '1';
    const path = aiWriterPath(code, view);
    window.history.replaceState(window.history.state, '', play ? `${path}${path.includes('?') ? '&' : '?'}play=1` : path);
  }, [code, view]);
  const [scriptVisible, setScriptVisible] = useState(true);
  const unavailable = latest === null;
  // Report only observed player events to the immediate Pilot X parent. The
  // embedded view still goes through SiMeet's normal recording access checks.
  useEffect(() => {
    const parentOrigin = window.location.ancestorOrigins?.[0];
    if (view !== 'playback' || !parentOrigin || !/^http:\/\/127\.0\.0\.1:529[56]$/.test(parentOrigin)) return;
    setScriptVisible(false);
    const notify = (state: string) => window.parent.postMessage({ type: 'simeet:player', state }, parentOrigin);
    if (!writing?.presentation) {
      if (unavailable) notify('unavailable');
      return;
    }
    notify('loaded');
    const observe = (event: Event) => {
      if (event.target instanceof HTMLAudioElement && event.target.getAttribute('aria-hidden') !== 'true' &&
          event.target.getAttribute('src')) notify(event.type);
    };
    document.addEventListener('playing', observe, true);
    document.addEventListener('error', observe, true);
    return () => {
      document.removeEventListener('playing', observe, true);
      document.removeEventListener('error', observe, true);
    };
  }, [view, writing?.presentation, unavailable]);
  const [panelWidth, setPanelWidth] = useState<number>();
  const [annotationHost, setAnnotationHost] = useState<HTMLDivElement | null>(null);
  const [scriptHost, setScriptHost] = useState<HTMLDivElement | null>(null);
  const [copyStatus, setCopyStatus] = useState<{ url: string; copied: boolean }>();
  useEffect(() => {
    if (!copyStatus?.copied) return;
    const timer = window.setTimeout(() => setCopyStatus(undefined), 2500);
    return () => window.clearTimeout(timer);
  }, [copyStatus]);
  async function copyPdfLink(path: string) {
    const url = new URL(path, window.location.origin).href;
    try {
      await navigator.clipboard.writeText(url);
      setCopyStatus({ url, copied: true });
    } catch {
      setCopyStatus({ url, copied: false });
    }
  }
  const [downloading, setDownloading] = useState(false);
  const [downloadFailed, setDownloadFailed] = useState(false);
  const endpoint = `/api/recordings/${encodeURIComponent(recordingKey)}/writing`;

  useEffect(() => {
    const controller = new AbortController();
    void authFetch(endpoint, { cache: 'no-store', signal: controller.signal }).then(async response => {
      if (!response.ok) throw new Error('Could not load AI Write');
      const { writings }: { writings: ReplayWriting[] } = await response.json();
      if (!controller.signal.aborted) {
        setItems(writings);
        apply(writings.find(item => item.id === writingId) ?? null);
      }
    }).catch(() => {
      if (!controller.signal.aborted) apply(null);
    });
    return () => controller.abort();
  }, [endpoint, writingId, apply]);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(undefined), notice === 'kept' ? 12_000 : 4000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const generating = latest?.status === 'GENERATING';
  const polling = generating || jobs.some(item => item.status === 'GENERATING');
  const family = latest && writingFamily(latest);
  useEffect(() => {
    if (!polling) return;
    const controller = new AbortController();
    let timer: number;
    const poll = async () => {
      await authFetch(endpoint, { cache: 'no-store', signal: controller.signal }).then(async response => {
        if (!response.ok) return;
        const { writings }: { writings: ReplayWriting[] } = await response.json();
        if (!controller.signal.aborted) {
          setItems(writings);
          const item = writings.find(item => item.id === writingId) ??
            writings.find(item => item.status === 'READY' && writingFamily(item) === family);
          if (item && item.id !== writingId) setWritingId(item.id);
          apply(item ?? null);
        }
      }).catch(() => undefined);
      if (!controller.signal.aborted) timer = window.setTimeout(poll, 3500);
    };
    timer = window.setTimeout(poll, 3500);
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [polling, family, endpoint, writingId, apply]);

  async function downloadPdf(name: string) {
    if (downloading) return;
    setDownloading(true);
    setDownloadFailed(false);
    try {
      const response = await authFetch(`${endpoint}/pdf?write=${encodeURIComponent(writingId)}`);
      if (!response.ok || !response.headers.get('Content-Type')?.startsWith('application/pdf')) {
        throw new Error('Could not download PDF');
      }
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement('a');
      link.href = url;
      link.download = name;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
    } catch {
      setDownloadFailed(true);
    } finally {
      setDownloading(false);
    }
  }

  if (!writing?.presentation) {
    return <main className={s.center}>
      <p role="status">{t(latest === undefined ? 'replay.loading' : generating ? 'replay.write.regenerating' : 'replay.write.sharedUnavailable')}</p>
    </main>;
  }

  const title = writing.name || writing.presentation.title;
  const origin = { href: `/recordings/${encodeURIComponent(recordingKey)}`, meetingId, length: meetingSeconds };
  const languagePicker = editions.length > 1 && <select className={s.playbackLanguage}
    aria-label={t('replay.write.saved.playback')} value={writingId}
    onChange={event => {
      const target = editions.find(item => item.id === event.target.value);
      if (target?.code) window.location.assign(aiWriterPath(target.code, view));
    }}>
    {editions.map(item => <option key={item.id} value={item.id}>
      {t('replay.write.language.' + editionLanguage(item))} · ≈ {formatClock(editionSeconds(item))}
    </option>)}
  </select>;
  if (view === 'md') {
    return <div className={s.writerFrame}>
      <MarkdownWritingPage languagePicker={languagePicker} key={`${writingId}:${shown?.version}`} recordingKey={recordingKey} writing={writing} origin={origin}
        presentation={writing.presentation} shots={shots} regenerating={generating}
        notice={notice && { text: t(notice === 'kept' ? 'replay.write.regenerateFailed' : 'replay.write.updated'), alert: notice === 'kept' }}
        onEdit={canManage ? () => { setNotice(undefined); setEditing(true); } : undefined} />
      {editing && <WritingEditDialog recordingKey={recordingKey} availableLanguages={editions.map(editionLanguage)} endpoint={endpoint} meetingSeconds={meetingSeconds} writing={writing} canRegenerate={transcript.length > 0} speakers={talkShares(transcript)}
        onClose={() => setEditing(false)} onSaved={(writings, regenerating, selectedId) => {
          setItems(writings);
          if (selectedId) setWritingId(selectedId);
          setEditing(false);
          const item = writings.find(entry => entry.id === (selectedId ?? writingId)) ?? null;
          replacing.current = regenerating ? shown?.content ?? null : null;
          if (!regenerating) setNotice('updated');
          apply(item);
        }} />}
    </div>;
  }
  if (view === 'pdf' && writing.pdf && new URLSearchParams(window.location.search).get('play') === '1') {
    const pdf = writing.pdf;
    // LiveDoc owns annotation and Sync playback. Do not start a competing AI audio track.
    const url = `${resolveLiveDocBaseUrl()}/attachment/${pdf.attachmentId}?syncOnlyAnnotations=1`;
    return <main className={s.writerFrame}>
      <header className={s.pdfActions}>
        <a href={origin.href} className={s.replayBtn}>{t('replay.returnToMeeting')}</a>
        <strong title={pdf.name}>{pdf.name}</strong>
        <button type="button" className={s.replayBtn} disabled={downloading} onClick={() => void downloadPdf(pdf.name)}>
          <Download size={16} aria-hidden="true" />{t(downloading ? 'replay.write.pdfStage.render' : 'replay.write.savePdf')}
        </button>
        <button type="button" className={s.replayBtn} onClick={() => void copyPdfLink(writingPlayPath(recordingKey, writing, 'pdf'))}>
          <Share2 size={16} aria-hidden="true" />{t('replay.write.sharePlayback')}
        </button>
        <button type="button" className={s.replayBtn} onClick={() => void copyPdfLink(writingSharePath(recordingKey, writing, 'pdf'))}>
          <Link2 size={16} aria-hidden="true" />{t('replay.write.copyPdfLink')}
        </button>
        <a href={url} target="_blank" rel="noopener noreferrer" className={s.iconBtn}
          title={t('replay.write.openPdfTab')} aria-label={t('replay.write.openPdfTab')}><ExternalLink size={16} /></a>
      </header>
      {copyStatus?.copied && <p className={s.writingNotice} role="status">{t('replay.write.linkCopied')}</p>}
      {copyStatus && !copyStatus.copied && <label className={s.writingShareFallback}>
        {t('replay.write.copyManually')}
        <input readOnly value={copyStatus.url} onFocus={event => event.currentTarget.select()} />
      </label>}
      {downloadFailed && <p role="alert">{t('replay.write.pdfDownloadFailed')}</p>}
      <iframe className={s.writingPdfFrame} src={url} allow="microphone; autoplay" title={pdf.name} allowFullScreen />
    </main>;
  }
  if (view === 'pdf') return <main className={s.sharedWritingPage}>
    <h1>{title}</h1>
    <div className={s.sharedWritingDownload}>
      {writing.pdf ? <button type="button" className={s.primaryBtn} disabled={downloading}
        onClick={() => { if (writing.pdf) void downloadPdf(writing.pdf.name); }}>
        {t(downloading ? 'replay.write.pdfStage.render' : 'replay.write.shareLink.pdf')}
      </button> : <p>{t('replay.write.sharePdfUnavailable')}</p>}
      {downloadFailed && <p role="alert">{t('replay.write.pdfDownloadFailed')}</p>}
    </div>
  </main>;

  const toggleScript = t(scriptVisible ? 'replay.hidePanel' : 'replay.showPanel');
  return <div className={s.page}>
    <header className={s.header}>
      <div className={s.titleBlock}><h1 className={s.title} title={title}>{title}</h1></div>
      {languagePicker}
      <div className={s.annotationHost} ref={setAnnotationHost} />
      <button type="button" className={s.iconBtn} aria-pressed={captionsOpen} aria-label={t('replay.closedCaptions')}
        title={t(captionsOpen ? 'replay.captionCollapse' : 'replay.captionExpand')}
        onClick={() => setCaptionsOpen(open => !open)}><CaptionIcon enabled={captionsOpen} /></button>
      <button type="button" className={s.iconBtn} title={toggleScript} aria-label={toggleScript}
        aria-expanded={scriptVisible} aria-controls="shared-writing-script"
        onClick={() => setScriptVisible(visible => !visible)}>
        {scriptVisible ? <PanelRightClose size={18} aria-hidden="true" /> : <PanelRightOpen size={18} aria-hidden="true" />}
      </button>
    </header>
    <main className={scriptVisible ? s.layout : `${s.layout} ${s.layoutWide}`} style={replayPaneStyle(panelWidth)}>
      <section className={s.stage}>
        <div className={s.videoCard}>
          <SmartPlay annotationHost={annotationHost} origin={origin} recordingKey={recordingKey} writingId={writingId} writingType={writing.type} presentation={writing.presentation}
            shots={shots} transcript={transcript} members={members} liveDoc={liveDoc} viewerName={viewerName}
            scenes={scenes} visualVideoUrl={visualVideoUrl} scriptHost={scriptHost} captionsOpen={captionsOpen} autoPlay={false} chartHost={null}
            playbackHost={null} renderSpeakerChart={() => null}>{null}</SmartPlay>
        </div>
      </section>
      {scriptVisible && <>
        <ReplayPaneDivider width={panelWidth} onResize={setPanelWidth} panelId="shared-writing-script" />
        <aside id="shared-writing-script" className={s.panel} aria-label={t('replay.write.script')}>
          <div className={s.tabs}><span className={s.tabOn}>{t('replay.write.tab')}</span></div>
          <div ref={setScriptHost} className={`${s.scroll} ${s.smartScript} ${s.sharedWritingScript}`} />
        </aside>
      </>}
    </main>
  </div>;
}
