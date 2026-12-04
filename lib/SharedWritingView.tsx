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
import { MarkdownWritingPage } from '@/lib/MarkdownWritingPage';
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
    return <MarkdownWritingPage key={writingId} recordingKey={recordingKey} writing={writing}
      presentation={writing.presentation} shots={shots} />;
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
