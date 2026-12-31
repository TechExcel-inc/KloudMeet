'use client';

import { useEffect, useRef, useState } from 'react';
import { previewMatches } from './replayPage';
import s from '@/styles/TopicIllustration.module.css';

/** One paused view for the active page only. Reuse the already authorized
 * replay viewer without exporting its pixels or creating a guest per topic. */
export function ReplayPagePreview({ src, recordingId, frame, ms, onJump }: {
  src: string; recordingId: number; frame: string; ms: number; onJump?: () => void;
}) {
  const viewer = useRef<HTMLIFrameElement>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const origin = new URL(src).origin;
    let requested = false;
    const receive = (event: MessageEvent) => {
      const target = viewer.current?.contentWindow;
      if (!target || event.source !== target || event.origin !== origin) return;
      const type = event.data?.type;
      if (type === 'Kloud-ReplayReady') {
        requested = true;
        target.postMessage({ type: 'Kloud-ReplayTime', requestViewport: true, seek: true,
          ms, playing: false, rate: 1 }, origin);
      } else if (requested && (type === 'Kloud-ReplayViewport' ||
          (type === 'Kloud-ReplayPage' && frame.startsWith('legacy:')))) {
        setVisible(previewMatches(event.data, recordingId, frame, ms));
      } else if (type === 'Kloud-ReplayError' || (type === 'Kloud-ReplayPage' && !event.data.ready)) {
        setVisible(false);
      }
    };
    window.addEventListener('message', receive);
    return () => window.removeEventListener('message', receive);
  }, [src, recordingId, frame, ms]);
  const label = 'LiveDoc · ' + frame.split(':').pop();
  return <div className={s.document} data-doc-ready={visible || undefined} aria-hidden={!visible}>
    <iframe ref={viewer} title={label} src={src} tabIndex={-1} aria-hidden="true"
      sandbox="allow-scripts allow-same-origin" allow="autoplay 'none'; camera 'none'; microphone 'none'" />
    {visible && onJump && <button type="button" aria-label={label} onClick={onJump} />}
  </div>;
}
