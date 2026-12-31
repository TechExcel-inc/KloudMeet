import { afterEach, expect, it, vi } from 'vitest';
import { seekableClip } from '@/lib/seekableClip.server';

afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

it('keeps a paid clip as it came when ffmpeg is not there', async () => {
  vi.stubEnv('FFMPEG_PATH', '/nowhere/ffmpeg');
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  const clip = Buffer.alloc(5000, 1);
  expect(await seekableClip(clip)).toBe(clip);
});
