'use client';

import { useEffect, useSyncExternalStore } from 'react';
import { authFetch } from '@/lib/kloudSession';
import type { CompanyPlayLook } from '@/lib/playLooks';

/** The AI Play look a recording's company sets for this viewer (board 25), loaded once per recording
 * and shared by AI Play, the ⋯ menu and video export on the page. Null until it loads, when the
 * company sets none, when the viewer is outside the company, or when it cannot be loaded. */
const looks = new Map<string, CompanyPlayLook | null>();
const pending = new Set<string>();
const listeners = new Set<() => void>();

function load(recordingKey: string) {
  if (looks.has(recordingKey) || pending.has(recordingKey)) return;
  pending.add(recordingKey);
  void authFetch(`/api/recordings/${encodeURIComponent(recordingKey)}/play-look`)
    .then(response => (response.ok ? response.json() : null))
    .catch(() => null)
    .then((body: { company?: CompanyPlayLook | null } | null) => {
      pending.delete(recordingKey);
      looks.set(recordingKey, body?.company ?? null);
      listeners.forEach(notify => notify());
    });
}

function subscribe(onChange: () => void) {
  listeners.add(onChange);
  return () => listeners.delete(onChange);
}

export function useCompanyPlayLook(recordingKey: string | undefined): CompanyPlayLook | null {
  useEffect(() => {
    if (recordingKey) load(recordingKey);
  }, [recordingKey]);
  return useSyncExternalStore(subscribe, () => (recordingKey ? looks.get(recordingKey) ?? null : null), () => null);
}
