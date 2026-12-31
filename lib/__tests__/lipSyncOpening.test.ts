import { describe, expect, it } from 'vitest';
import { LIP_SYNC_SECONDS, trimWav } from '@/lib/lipSync';
import { avatarOpening } from '@/lib/avatarAppearances';

/** A mono 16-bit PCM WAV of `seconds` at `rate`, with an extra chunk before the data. */
function wav(seconds: number, rate = 8000, dataSize?: number) {
  const samples = Math.round(seconds * rate);
  const extra = 10; // a LIST chunk with an even size
  const out = new Uint8Array(12 + 24 + 8 + extra + 8 + samples * 2);
  const view = new DataView(out.buffer);
  const tag = (at: number, text: string) => [...text].forEach((c, i) => { out[at + i] = c.charCodeAt(0); });
  tag(0, 'RIFF'); view.setUint32(4, out.length - 8, true); tag(8, 'WAVE');
  tag(12, 'fmt '); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, rate, true); view.setUint32(28, rate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
  tag(36, 'LIST'); view.setUint32(40, extra, true);
  const data = 44 + extra;
  tag(data, 'data'); view.setUint32(data + 4, dataSize ?? samples * 2, true);
  for (let i = 0; i < samples; i++) view.setInt16(data + 8 + i * 2, i % 1000, true);
  return { bytes: out, data };
}

describe('lip sync opening', () => {
  it('talks for ten seconds', () => {
    expect(LIP_SYNC_SECONDS).toBe(10);
  });

  it('cuts a long WAV to its first seconds and fixes both sizes', () => {
    const { bytes, data } = wav(25);
    const cut = trimWav(bytes, 10)!;
    const view = new DataView(cut.buffer);
    expect(view.getUint32(data + 4, true)).toBe(10 * 8000 * 2);
    expect(cut.length).toBe(data + 8 + 10 * 8000 * 2);
    expect(view.getUint32(4, true)).toBe(cut.length - 8);
    expect([...cut.subarray(0, data + 8 + 100)]).toEqual([...bytes.subarray(0, data + 8 + 100)].map((b, i) => (i === 4 || i === 5 || i === 6 || i === 7 || (i >= data + 4 && i < data + 8) ? cut[i] : b)));
  });

  it('keeps a short WAV as it is', () => {
    const { bytes } = wav(6);
    expect(trimWav(bytes, 10)).toBe(bytes);
  });

  it('reads a streamed WAV whose data size was never filled in', () => {
    const { bytes, data } = wav(15, 8000, 0xffffffff);
    const cut = trimWav(bytes, 10)!;
    expect(new DataView(cut.buffer).getUint32(data + 4, true)).toBe(10 * 8000 * 2);
  });

  it('refuses what is not a WAV', () => {
    expect(trimWav(new TextEncoder().encode('ID3 not a wav file at all'), 10)).toBeNull();
  });

  it('appears only in the first narrated section', () => {
    expect(avatarOpening([{ narration: ' ' }, { narration: 'Hello' }, { narration: 'Again' }])).toEqual([1]);
    expect(avatarOpening([{ narration: '' }])).toEqual([]);
  });
});
