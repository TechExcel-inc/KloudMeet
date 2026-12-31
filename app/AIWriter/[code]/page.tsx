'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { FileX, TriangleAlert } from 'lucide-react';
import ReplayPage from '@/app/recordings/[id]/page';
import { authFetch } from '@/lib/kloudSession';
import { useI18n } from '@/lib/i18n';
import { replayWritingView } from '@/lib/recordingReplayPath';
import { ReplayLinkContext, type ReplayLink } from '@/lib/ReplayLinkContext';
import s from '@/styles/Replay.module.css';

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

  // Same loading spinner and notice card as the replay page this link opens.
  if (!link) return <main className={s.center}>
    {failed ? <div className={s.notice} role="alert">
      <span className={s.emptyIcon} aria-hidden="true">{failed === 'missing' ? <FileX /> : <TriangleAlert />}</span>
      <p className={s.emptyTitle}>{t(failed === 'missing' ? 'replay.write.sharedUnavailable' : 'replay.write.loadFailed')}</p>
      {failed === 'error' && <button type="button" className={s.primaryBtn} onClick={() => window.location.reload()}>
        {t('replay.write.retry')}
      </button>}
      <Link href="/">{t('access.backHome')}</Link>
    </div> : <>
      <div className={s.spinner} aria-hidden="true" />
      <p className={s.muted} role="status">{t('replay.loading')}</p>
    </>}
  </main>;
  return <ReplayLinkContext.Provider value={link}><ReplayPage key={code} /></ReplayLinkContext.Provider>;
}
