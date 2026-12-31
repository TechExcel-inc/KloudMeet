import type { Recording } from '@prisma/client';

/** The stored media file of a recording. */
export function recordingObjectKey(recording: Pick<Recording, 'storageKey' | 'storageUrl'>): string | null {
  const fromUrl = (url: string | null) => {
    if (!url) return null;
    try {
      return new URL(url).pathname.replace(/^\//, '') || null;
    } catch {
      return null;
    }
  };
  if (recording.storageKey && !recording.storageKey.startsWith('EG_')) return recording.storageKey;
  return fromUrl(recording.storageUrl);
}
