import { describe, expect, it } from 'vitest';
import { confirmHandoff, HANDOFF_TTL_MS, isHandoffNonce, startHandoff } from '@/lib/eadPilotHandoff.server';
import { orderPilots, pilotHandoffUrl, PILOT_HOSTS } from '@/lib/openEadPilot';

const nonce = (tag: string) => tag.padEnd(40, 'a');

describe('EAD Pilot hand-off', () => {
  it('is confirmed once, and only for the account that started it', () => {
    expect(startHandoff(nonce('one'), 7, 1000)).toBe(true);
    expect(confirmHandoff(nonce('one'), 8, 1500)).toBe(false);
    expect(confirmHandoff(nonce('one'), 7, 2000)).toBe(true);
    expect(confirmHandoff(nonce('one'), 7, 2100)).toBe(false);
  });

  it('expires after a minute and cannot be started twice', () => {
    expect(startHandoff(nonce('two'), 7, 1000)).toBe(true);
    expect(startHandoff(nonce('two'), 9, 1100)).toBe(false);
    expect(confirmHandoff(nonce('two'), 7, 1000 + HANDOFF_TTL_MS)).toBe(false);
    expect(confirmHandoff(nonce('never'), 7, 1000)).toBe(false);
  });

  it('accepts only well-formed nonces', () => {
    expect(isHandoffNonce(nonce('ok'))).toBe(true);
    expect(isHandoffNonce('short')).toBe(false);
    expect(isHandoffNonce(nonce('a&b=c'))).toBe(false);
    expect(isHandoffNonce(undefined)).toBe(false);
  });

  it('opens the plugin used last first, at its own local address', () => {
    expect(orderPilots(PILOT_HOSTS, 'codex').map(host => host.id)).toEqual(['codex', 'claude']);
    expect(orderPilots(PILOT_HOSTS, undefined).map(host => host.id)).toEqual(['claude', 'codex']);
    expect(pilotHandoffUrl(PILOT_HOSTS[0], nonce('n'), 'https://meet.kloud.cn'))
      .toBe(`http://127.0.0.1:5196/open?from=https%3A%2F%2Fmeet.kloud.cn&nonce=${nonce('n')}`);
  });
});

it('prefers the running Codex workspace and excludes incompatible or offline hosts', async () => {
  const { findPilots } = await import('@/lib/openEadPilot');
  const { vi } = await import('vitest');
  let claude = false;
  vi.stubGlobal('fetch', async (url: string) => {
    const id = url.includes('5195') ? 'codex' : 'claude';
    if (!claude && id === 'claude') throw Error('offline');
    return Response.json({ service: 'ead-pilot-' + id, host: { id }, specWorkspace: 2 });
  });
  try {
    expect((await findPilots(500, true)).map(h => h.id)).toEqual(['codex']);
    claude = true;
    expect((await findPilots(500, true)).map(h => h.id)).toEqual(['codex', 'claude']);
    vi.stubGlobal('fetch', async () => Response.json({service: 'ead-pilot-codex',host:{id:'codex'}}));
    expect(await findPilots(500, true)).toEqual([]);
  } finally { vi.unstubAllGlobals(); }
});

it('routes reviews to a compatible desktop once, retaining the tab fallback for older companions', async () => {
  const { findPilots, prepareSpecLaunch } = await import('@/lib/openEadPilot');
  const { vi } = await import('vitest');
  const requests: string[] = [];
  const signal = new AbortController().signal;
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    const port = new URL(url).port;
    const id = port.endsWith('5') ? 'codex' : 'claude';
    if (url.endsWith('/hello')) return Response.json({service:'ead-pilot-' + id, host:{id},
      specWorkspace:2, desktopSpec:port === '5295'});
    requests.push(port);
    return Response.json(JSON.parse(String(init.body)).desktop ? {desktop:true} : {ticket:'a'.repeat(48)});
  });
  try {
    const [codex, claude] = await findPilots(500, true);
    expect(await prepareSpecLaunch(codex, 'code', signal)).toBeNull();
    expect(await prepareSpecLaunch(claude, 'code', signal)).toMatch(/^http:\/\/127.0.0.1:5196\/open-spec/);
    expect(requests).toEqual(['5295', '5196']);
    expect((await findPilots()).every(h => !h.desktopPort)).toBe(true);
  } finally { vi.unstubAllGlobals(); }
});
