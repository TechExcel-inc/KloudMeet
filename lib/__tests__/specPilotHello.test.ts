import { describe, expect, it } from 'vitest';
import { PILOT_HOSTS, readSpecHello } from '../openEadPilot';

const codex = PILOT_HOSTS.find(host => host.id === 'codex')!;

describe('readSpecHello', () => {
  it('accepts a Pilot X that can take spec reviews', () => {
    expect(readSpecHello(codex, { service: 'ead-pilot-codex', specWorkspace: 2, host: { id: 'codex' } })).toBe('ready');
  });
  it('reports an older Pilot X as outdated rather than missing', () => {
    expect(readSpecHello(codex, { service: 'ead-pilot-codex' })).toBe('outdated');
    expect(readSpecHello(codex, { service: 'ead-pilot-codex', specWorkspace: 1, host: { id: 'codex' } })).toBe('outdated');
  });
  it('ignores answers that are not from Pilot X', () => {
    expect(readSpecHello(codex, null)).toBeNull();
    expect(readSpecHello(codex, { service: 'something-else', specWorkspace: 2 })).toBeNull();
  });
});
