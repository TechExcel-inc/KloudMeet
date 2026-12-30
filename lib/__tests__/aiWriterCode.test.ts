import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { aiWriterCode, readAiWriterCode } from '@/lib/aiWriterCode.server';

const ID = 'fe7c6eb8-4b37-4cb1-8c4a-cceaeab73d7f';

describe('AI Writer codes', () => {
  beforeEach(() => {
    vi.stubEnv('AI_WRITER_LINK_SECRET', 'test-link-secret');
    vi.stubEnv('LIVEKIT_API_SECRET', '');
  });
  afterEach(() => vi.unstubAllEnvs());

  it('names a write in 22 address-safe characters, always the same ones', () => {
    const code = aiWriterCode(1234, ID)!;
    expect(code).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(aiWriterCode(1234, ID)).toBe(code);
    expect(readAiWriterCode(code)).toEqual({ recordingId: 1234, idStart: 'fe7c6eb8-4b' });
    expect(ID.startsWith(readAiWriterCode(code)!.idStart)).toBe(true);
  });

  it('names a legacy write whole', () => {
    expect(readAiWriterCode(aiWriterCode(7, 'legacy-10')!)).toEqual({ recordingId: 7, idStart: 'legacy-10' });
  });

  it('refuses changed, malformed and foreign codes', () => {
    const code = aiWriterCode(1234, ID)!;
    const swapped = (code[0] === 'A' ? 'B' : 'A') + code.slice(1);
    for (const bad of [swapped, code.slice(1), `${code}A`, '', '../../etc', 'A'.repeat(22)]) expect(readAiWriterCode(bad)).toBeNull();
    vi.stubEnv('AI_WRITER_LINK_SECRET', 'another-secret');
    expect(readAiWriterCode(code)).toBeNull();
  });

  it('gives no code without a key or for an unknown id', () => {
    expect(aiWriterCode(1, 'writing-suggestions')).toBeUndefined();
    vi.stubEnv('AI_WRITER_LINK_SECRET', '');
    expect(aiWriterCode(1, ID)).toBeUndefined();
    expect(readAiWriterCode('A'.repeat(22))).toBeNull();
  });
});
