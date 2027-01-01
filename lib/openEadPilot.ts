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
export type PilotHost = (typeof PILOT_HOSTS)[number] & { desktopPort?: number };
export type PilotHostId = PilotHost['id'];

const REMEMBER = 'kloudmeet-ead-pilot-host';
const address = (host: PilotHost) => `http://127.0.0.1:${host.desktopPort ?? host.port}`;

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
  async function probe(host: PilotHost): Promise<PilotHost | null> {
    try {
      const response = await fetch(`${address(host)}/hello`, { cache: 'no-store', signal: AbortSignal.timeout(timeoutMs) });
      const body = response.ok ? await response.json() : null;
      if (host.desktopPort && body?.desktopSpec !== true) return null;
      if (forSpec) return body?.specWorkspace === 2 && body.host?.id === host.id &&
        body.service === 'ead-pilot-' + host.id ? host : null;
      return typeof body?.service === 'string' && body.service.startsWith('ead-pilot') ? host : null;
    } catch {
      return null;
    }
  }
  const found = await Promise.all(PILOT_HOSTS.map(async host => {
    if (!forSpec) return probe(host);
    const [desktop, plugin] = await Promise.all([probe({ ...host, desktopPort: host.port + 100 }), probe(host)]);
    return desktop ?? plugin;
  }));
  return orderPilots(found.filter((host): host is PilotHost => host !== null), forSpec ? 'codex' : rememberedPilotHost());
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
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code, desktop: host.desktopPort ? true : undefined }),
    redirect: 'error', credentials: 'omit', signal: AbortSignal.any([signal, AbortSignal.timeout(30000)]),
  });
  const result = await response.json();
  if (host.desktopPort) {
    if (response.ok && result.desktop === true) return null;
    throw Error(result.error || 'Pilot X did not accept the spec. Try again.');
  }
  if (!response.ok || !/^[a-f0-9]{48}$/.test(result.ticket))
    throw Error(result.error || 'Could not open Kloud Pilot. Please try again.');
  return address(host) + '/open-spec?ticket=' + result.ticket;
}
