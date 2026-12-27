'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { ShareShot } from './shareShot';
import { useShotCache } from './useShotCache';

const none: ShareShot[] = [];

/** Check before mounting the image, so the script never flashes an idle
 * meeting or a broken thumbnail. Keep long, offscreen documents lazy. */
export function CheckedReplayImage({ shot, recordingKey, children }: {
  shot: ShareShot;
  recordingKey?: string;
  children: (onError: () => void) => ReactNode;
}) {
  const marker = useRef<HTMLSpanElement>(null);
  const [near, setNear] = useState(false);
  const [failed, setFailed] = useState<string>();
  // Authored spec shots have app-relative URLs and may be intentionally sparse.
  const check = !!recordingKey && /^https?:\/\//i.test(shot.url);
  const status = useShotCache(check && near ? shot : null, none, recordingKey);
  useEffect(() => {
    if (!check || near || !marker.current) return;
    if (typeof IntersectionObserver === 'undefined') { setNear(true); return; }
    const observer = new IntersectionObserver(entries => {
      if (entries.some(e => e.isIntersecting)) setNear(true);
    }, { rootMargin: '500px' });
    observer.observe(marker.current);
    return () => observer.disconnect();
  }, [check, near]);
  if (check && !near) return <span ref={marker} aria-hidden="true" style={{display:'inline-block',width:1,height:1}} />;
  if (failed === shot.url || (check && status !== 'ready')) return null;
  return <>{children(() => setFailed(shot.url))}</>;
}
