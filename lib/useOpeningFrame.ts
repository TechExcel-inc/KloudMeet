import { useCallback, useEffect, useMemo, useState } from 'react';
import type { MeetingPresentation } from './meetingPresentation';
import type { ShareShot } from './shareShot';
import { openingCapture } from './openingFrame';
import { useShotCache } from './useShotCache';
import { authFetch } from './kloudSession';

const noPreloads: ShareShot[] = [];

export function useOpeningFrame(p: MeetingPresentation, shots: ShareShot[], recording: string, write: string, enabled: boolean, rejected: ReadonlySet<string>) {
  const [failed, setFailed] = useState<Set<string>>(()=>new Set());
  const capture = useMemo(()=>openingCapture(p,shots,new Set([...rejected,...failed])),[p,shots,rejected,failed]);
  const [reference,setReference] = useState<string|null>();
  const lookup = enabled && !capture;
  useEffect(()=>{
    if (!lookup) { setReference(undefined); return; }
    const controller = new AbortController();
    let url: string | undefined;
    const timer = setTimeout(()=>{controller.abort();setReference(null);},6000);
    void authFetch('/api/recordings/'+encodeURIComponent(recording)+'/writing/opening?write='+encodeURIComponent(write),
      {cache:'no-store',signal:controller.signal}).then(async response=>{
        const blob = response.ok && ['image/png','image/jpeg','image/webp'].includes(response.headers.get('Content-Type') || '') ? await response.blob() : null;
        if (controller.signal.aborted) return;
        if (blob) url = URL.createObjectURL(blob);
        setReference(url ?? null);
      }).catch(()=>{if (!controller.signal.aborted) setReference(null);}).finally(()=>clearTimeout(timer));
    return ()=>{clearTimeout(timer);controller.abort();if(url)URL.revokeObjectURL(url);};
  },[lookup,recording,write]);
  const image = capture ?? (reference && !failed.has(reference) ? {url:reference,startMs:0,endMs:null} : undefined);
  const status = useShotCache(enabled ? image : undefined, noPreloads, recording);
  const reject = useCallback((url: string) => setFailed(old=>old.has(url) ? old : new Set([...old,url])), []);
  const url = image?.url;
  useEffect(() => {
    if (enabled && url && (status === 'failed' || status === 'empty')) reject(url);
  }, [enabled, url, status, reject]);
  return {preview: status === 'ready' ? image?.url : undefined, reject, failed};
}
