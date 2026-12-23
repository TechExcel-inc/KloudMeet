/**
 * Opening the EAD Pilot plugin from SiMeet.
 *
 * The plugin is a page served by the person's coding tool on their own computer, one address per
 * tool. SiMeet looks for a running one, tells its server that this person is opening it, and
 * opens the plugin's hand-off address; the plugin lets the tab in once it has confirmed with
 * SiMeet that it is signed in as the same person (lib/eadPilotHandoff.server.ts).
 */

import { authFetch } from '@/lib/kloudSession';

export const PILOT_HOSTS = [
  { id: 'claude', label: 'Claude Code', port: 5196 },
  { id: 'codex', label: 'Codex', port: 5195 },
] as const;
export type PilotHost = (typeof PILOT_HOSTS)[number];
export type PilotHostId = PilotHost['id'];

const REMEMBER = 'kloudmeet-ead-pilot-host';
const address = (host: PilotHost) => `http://127.0.0.1:${host.port}`;

export function rememberedPilotHost(): PilotHostId | undefined {
  try {
    const value = localStorage.getItem(REMEMBER);
    return PILOT_HOSTS.find(host => host.id === value)?.id;
  } catch {
    return undefined;
  }
}

function remember(host: PilotHost) {
  try { localStorage.setItem(REMEMBER, host.id); } catch { /* Ask again next time. */ }
}

/** Running plugins on this computer, the one used last first. Empty also when the browser blocks the look. */
export async function findPilots(timeoutMs = 1500, forSpec = false): Promise<PilotHost[]> {
  const found = await Promise.all(PILOT_HOSTS.map(async host => {
    try {
      const response = await fetch(`${address(host)}/hello`, { cache: 'no-store', signal: AbortSignal.timeout(timeoutMs) });
      const body = response.ok ? await response.json() : null;
      if (forSpec) return body?.specWorkspace === 2 && body.host?.id === host.id &&
        body.service === 'ead-pilot-' + host.id ? host : null;
      return typeof body?.service === 'string' && body.service.startsWith('ead-pilot') ? host : null;
    } catch {
      return null;
    }
  }));
  return orderPilots(found.filter((host): host is PilotHost => host !== null), forSpec ? 'codex' : rememberedPilotHost());
}

type Hello = { service?: unknown; specWorkspace?: unknown; host?: { id?: unknown } } | null;

/** Whether a plugin's /hello answer comes from Pilot X at all, and whether it can take a spec review. */
export function readSpecHello(host: PilotHost, body: Hello): 'ready' | 'outdated' | null {
  if (typeof body?.service !== 'string' || !body.service.startsWith('ead-pilot')) return null;
  return body.specWorkspace === 2 && body.host?.id === host.id && body.service === 'ead-pilot-' + host.id
    ? 'ready' : 'outdated';
}

/** Plugins on this computer that can take a spec review, and whether an older one is running instead. */
export async function findSpecPilots(timeoutMs = 1800): Promise<{ ready: PilotHost[]; outdated: boolean }> {
  const found = await Promise.all(PILOT_HOSTS.map(async host => {
    try {
      const response = await fetch(`${address(host)}/hello`, { cache: 'no-store', signal: AbortSignal.timeout(timeoutMs) });
      return { host, state: readSpecHello(host, response.ok ? await response.json() : null) };
    } catch {
      return { host, state: null };
    }
  }));
  const ready = found.filter(item => item.state === 'ready').map(item => item.host);
  return { ready: orderPilots(ready, 'codex'), outdated: !ready.length && found.some(item => item.state === 'outdated') };
}

const REVIEWED = 'kloudmeet-pilot-review:';

/** Remembers in this browser that a recording was sent to Pilot X, so its recovery entry stays offered. */
export function markPilotReview(recording: string) {
  try { localStorage.setItem(REVIEWED + recording, '1'); } catch { /* Recovery stays reachable through SiMeet specs. */ }
}

export function hadPilotReview(recording: string): boolean {
  try { return localStorage.getItem(REVIEWED + recording) === '1'; } catch { return false; }
}

export function orderPilots(hosts: readonly PilotHost[], last: PilotHostId | undefined): PilotHost[] {
  return [...hosts].sort((a, b) => Number(b.id === last) - Number(a.id === last));
}

export function newHandoffNonce(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
}

export function pilotHandoffUrl(host: PilotHost, nonce: string, origin: string): string {
  return `${address(host)}/open?from=${encodeURIComponent(origin)}&nonce=${nonce}`;
}

/** The address that opens this plugin for the signed-in person, good for one minute. */
export async function preparePilotHandoff(host: PilotHost): Promise<string> {
  const nonce = newHandoffNonce();
  const response = await authFetch('/api/account/ead-pilot/handoff', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ nonce }),
  });
  if (!response.ok) throw new Error('Could not start the hand-off');
  remember(host);
  return pilotHandoffUrl(host, nonce, window.location.origin);
}

export async function prepareSpecLaunch(host: PilotHost, code: string, signal: AbortSignal) {
  const response = await fetch(address(host) + '/prepare-spec', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code }),
    redirect: 'error', credentials: 'omit', signal: AbortSignal.any([signal, AbortSignal.timeout(30000)]),
  });
  const result = await response.json();
  if (!response.ok || !/^[a-f0-9]{48}$/.test(result.ticket))
    throw Error(result.error || 'Could not open Pilot X. Please try again.');
  return address(host) + '/open-spec?ticket=' + result.ticket;
}
