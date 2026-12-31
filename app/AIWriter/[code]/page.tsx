'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { FileX, House, RotateCw, TriangleAlert } from 'lucide-react';
import ReplayPage from '@/app/recordings/[id]/page';
import { authFetch } from '@/lib/kloudSession';
import { useI18n } from '@/lib/i18n';
import { replayWritingView } from '@/lib/recordingReplayPath';
import { ReplayLinkContext, type ReplayLink } from '@/lib/ReplayLinkContext';
import s from '@/styles/Replay.module.css';
import card from '@/styles/SlowLoadHint.module.css';

/** /AIWriter/<code> — an AI Write by its short address: the Markdown document unless `view` says otherwise. */
export default function AIWriterPage() {
  const code = useParams()?.code as string;
  const { t } = useI18n();
  const [link, setLink] = useState<ReplayLink | null>();
  const [failed, setFailed] = useState<'missing' | 'error'>();

  useEffect(() => {
    const controller = new AbortController();
    setLink(undefined);
    setFailed(undefined);
    void authFetch(`/api/ai-writer/${encodeURIComponent(code)}`, { cache: 'no-store', signal: controller.signal }).then(async response => {
      if (controller.signal.aborted) return;
      if (response.status === 404) return setFailed('missing');
      if (!response.ok) throw new Error('Could not open AI Write');
      const found: { recordingKey: string; writingId: string } = await response.json();
      if (!controller.signal.aborted) setLink({ code, ...found, view: replayWritingView(window.location.search) ?? 'md' });
    }).catch(() => {
      if (!controller.signal.aborted) setFailed('error');
    });
    return () => controller.abort();
  }, [code]);

  // A dead or failing link gets the same card as the error and 404 pages; loading keeps the replay spinner.
  if (failed) return <main className={card.errorPage}>
    <div className={card.errorCard} role="alert">
      <span className={card.errorIcon} aria-hidden="true">{failed === 'missing' ? <FileX size={24} /> : <TriangleAlert size={24} />}</span>
      <h1 className={card.errorTitle}>{t(failed === 'missing' ? 'aiWriter.missingTitle' : 'aiWriter.errorTitle')}</h1>
      <p className={card.errorText}>{t(failed === 'missing' ? 'aiWriter.missingHint' : 'aiWriter.errorHint')}</p>
      {failed === 'error' && <button type="button" className={card.reload} onClick={() => window.location.reload()}>
        <RotateCw size={16} aria-hidden />{t('replay.write.retry')}
      </button>}
      <Link href="/" className={failed === 'error' ? card.textLink : card.homeLink}>
        {failed === 'missing' && <House size={16} aria-hidden />}{t('access.backHome')}
      </Link>
    </div>
  </main>;
  if (!link) return <main className={s.center}>
    <div className={s.spinner} aria-hidden="true" />
    <p className={s.muted} role="status">{t('replay.loading')}</p>
  </main>;
  return <ReplayLinkContext.Provider value={link}><ReplayPage key={code} /></ReplayLinkContext.Provider>;
}
