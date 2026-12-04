import { authFetch } from '@/lib/kloudSession';

export type NarrationClip = { url: string; seconds: number };
export type NarrationError = 'signIn' | 'generation' | 'playback';

/** The reason to show for a failed narration request. */
export function narrationErrorOf(failure: unknown): NarrationError {
  const reason = failure instanceof Error ? failure.message : '';
  return reason === 'signIn' || reason === 'generation' ? reason : 'playback';
}

/**
 * One section's narration audio. Waits while it is being made; throws a NarrationError as message.
 * With `script`, the voice reads the section's illustrated AI Play script instead of its text.
 */
export async function fetchNarrationClip(
  recordingKey: string, writingId: string, section: number, refresh: boolean, stop: AbortSignal, script = false,
): Promise<NarrationClip> {
  const endpoint = `/api/recordings/${encodeURIComponent(recordingKey)}/writing/narration`;
  for (let attempt = 0; attempt < 60 && !stop.aborted; attempt++) {
    const response = await authFetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ writingId, section, poll: refresh || attempt > 0, ...(script ? { script: true } : {}) }),
      signal: AbortSignal.any([stop, AbortSignal.timeout(12_000)]),
    });
    if (response.status === 202) {
      await new Promise<void>((resolve) => window.setTimeout(resolve, 1500));
      continue;
    }
    if (!response.ok) {
      if (response.status === 401) throw new Error('signIn');
      const failure = await response.json().catch(() => null);
      throw new Error(!refresh && failure?.code === 'NARRATION_NOT_READY' ? 'generation' : 'playback');
    }
    const value = await response.json();
    if (typeof value.url !== 'string' || !Number.isFinite(value.seconds) || value.seconds <= 0) throw new Error('playback');
    return value as NarrationClip;
  }
  throw new Error('playback');
}
