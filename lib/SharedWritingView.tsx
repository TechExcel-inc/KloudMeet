'use client';

import { useEffect, useState } from 'react';
import { PanelRightClose, PanelRightOpen } from 'lucide-react';
import { ReplayPaneDivider, replayPaneStyle } from '@/lib/ReplayPaneDivider';
import { authFetch } from '@/lib/kloudSession';
import { useI18n } from '@/lib/i18n';
import { SmartPlay } from '@/lib/SmartPlay';
import type { LiveDocReplayInfo } from '@/lib/LiveDocReplayStage';
import type { ReplayWriting, WritingTranscriptLine } from '@/lib/replayWriting';
import type { WritingReplayView } from '@/lib/recordingReplayPath';
import type { ShareShot } from '@/lib/shareShot';
import { documentKind, writingDocument } from '@/lib/writingDocument';
import { WritingDocumentView, viewShots } from '@/lib/WritingDocumentView';
import s from '@/styles/Replay.module.css';

export function SharedWritingView({ recordingKey, writingId, view, shots, transcript, liveDoc, viewerName, visualVideoUrl }: {
  recordingKey: string;
  writingId: string;
  view: WritingReplayView;
  shots: ShareShot[];
  transcript: readonly WritingTranscriptLine[];
  liveDoc: LiveDocReplayInfo | null;
  viewerName: string;
  visualVideoUrl?: string;
}) {
  const { t } = useI18n();
  const [writing, setWriting] = useState<ReplayWriting | null>();
  const [scriptVisible, setScriptVisible] = useState(true);
  const [panelWidth, setPanelWidth] = useState<number>();
  const [scriptHost, setScriptHost] = useState<HTMLDivElement | null>(null);
  const [downloading, setDownloading] = useState(false);
  const [downloadFailed, setDownloadFailed] = useState(false);
  const [markdownCopy, setMarkdownCopy] = useState<'copied' | 'failed'>();
  const endpoint = `/api/recordings/${encodeURIComponent(recordingKey)}/writing`;

  useEffect(() => {
    const controller = new AbortController();
    void authFetch(endpoint, { cache: 'no-store', signal: controller.signal }).then(async response => {
      if (!response.ok) throw new Error('Could not load AI Write');
      const { writings }: { writings: ReplayWriting[] } = await response.json();
      if (!controller.signal.aborted) setWriting(writings.find(item => item.id === writingId) ?? null);
    }).catch(() => {
      if (!controller.signal.aborted) setWriting(null);
    });
    return () => controller.abort();
  }, [endpoint, writingId]);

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
      <p role="status">{t(writing === undefined ? 'replay.loading' : 'replay.write.sharedUnavailable')}</p>
    </main>;
  }

  const title = writing.name || writing.presentation.title;
  if (view === 'md') {
    // The Markdown document as a page: the same text and placement as the file, screenshots full size.
    const doc = writingDocument(writing, writing.presentation, viewShots(shots));
    const file = `${endpoint}/markdown?write=${encodeURIComponent(writingId)}`;
    const kind = documentKind(doc);
    return <div className={s.sharedWritingScroll}><main className={s.sharedWritingPage + ' ' + s.sharedWritingDoc}>
      <h1>{title}</h1>
      {kind && <p className={s.muted}>{kind}</p>}
      {doc.description && <p className={s.muted}>{doc.description}</p>}
      <div className={s.sharedWritingDownload}>
        <button type="button" className={s.primaryBtn} onClick={() => {
          setMarkdownCopy(undefined);
          void authFetch(file, { cache: 'no-store' }).then(async response => {
            if (!response.ok) throw new Error('Could not load Markdown');
            await navigator.clipboard.writeText(await response.text());
            setMarkdownCopy('copied');
          }).catch(() => setMarkdownCopy('failed'));
        }}>{t(markdownCopy === 'copied' ? 'replay.write.linkCopied' : 'replay.write.copyMarkdown')}</button>
        <a className={s.tab} href={`${file}&download=1`}>{t('replay.write.downloadMarkdown')}</a>
        {markdownCopy === 'failed' && <p role="alert">{t('replay.write.markdownCopyFailed')}</p>}
      </div>
      <WritingDocumentView doc={doc} images="full" />
    </main></div>;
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
      <button type="button" className={s.iconBtn} title={toggleScript} aria-label={toggleScript}
        aria-expanded={scriptVisible} aria-controls="shared-writing-script"
        onClick={() => setScriptVisible(visible => !visible)}>
        {scriptVisible ? <PanelRightClose size={18} aria-hidden="true" /> : <PanelRightOpen size={18} aria-hidden="true" />}
      </button>
    </header>
    <main className={scriptVisible ? s.layout : `${s.layout} ${s.layoutWide}`} style={replayPaneStyle(panelWidth)}>
      <section className={s.stage}>
        <div className={s.videoCard}>
          <SmartPlay recordingKey={recordingKey} writingId={writingId} presentation={writing.presentation}
            shots={shots} transcript={transcript} liveDoc={liveDoc} viewerName={viewerName}
            visualVideoUrl={visualVideoUrl} scriptHost={scriptHost} captionsOpen autoPlay={false} chartHost={null}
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
