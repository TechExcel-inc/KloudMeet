'use client';

import { useCallback, useEffect, useState } from 'react';
import { EAD_PILOT_WEB_URL, type EadPilotSetupState } from '@/lib/eadPilotIntegration';
import { authFetch } from '@/lib/kloudSession';

export function useEadPilotSetup(enabled: boolean, includeProducts = false) {
  const [setup, setSetup] = useState<EadPilotSetupState>();
  const [revision, setRevision] = useState(0);
  const refresh = useCallback(() => {
    setSetup(undefined);
    setRevision(value => value + 1);
  }, []);

  useEffect(() => {
    if (!enabled) return;
    const refreshOnReturn = () => {
      if (document.visibilityState === 'visible') setRevision(value => value + 1);
    };
    document.addEventListener('visibilitychange', refreshOnReturn);
    return () => document.removeEventListener('visibilitychange', refreshOnReturn);
  }, [enabled]);

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    void authFetch(includeProducts ? '/api/account/ead-pilot?workspace=1' : '/api/account/ead-pilot', { signal: controller.signal, cache: 'no-store' }).then(async response => {
      if (response.status === 404 || response.status === 405) {
        if (!controller.signal.aborted) setSetup({ status: 'serverUpdate', webUrl: EAD_PILOT_WEB_URL });
        return;
      }
      if (!response.ok) throw new Error('Kloud Pilot account unavailable');
      const state: EadPilotSetupState = await response.json();
      if (!controller.signal.aborted) setSetup(state);
    }).catch(() => {
      if (!controller.signal.aborted) setSetup({ status: 'unavailable', webUrl: EAD_PILOT_WEB_URL });
    });
    return () => controller.abort();
  }, [enabled, includeProducts, revision]);

  return { setup: enabled ? setup : undefined, refresh };
}
