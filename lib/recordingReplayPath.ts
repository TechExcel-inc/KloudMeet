/** Client-safe recording URL helpers. Do not import Prisma here. */

import { isWritingId } from './replayWriting';

export type WritingReplayView = 'playback' | 'pdf' | 'md';

export function recordingReplayPath(shareKey: string, writingId?: string, view?: WritingReplayView): string {
  const path = `/recordings/${encodeURIComponent(shareKey)}`;
  return isWritingId(writingId) ? `${path}?write=${writingId}${view ? `&view=${view}` : ''}` : path;
}

export function replayWritingId(search: string): string | undefined {
  const writingId = new URLSearchParams(search).get('write');
  return isWritingId(writingId) ? writingId : undefined;
}

export function replayWritingView(search: string): WritingReplayView | undefined {
  const view = new URLSearchParams(search).get('view');
  return view === 'playback' || view === 'pdf' || view === 'md' ? view : undefined;
}

/** Only allow a same-origin return path: a replay, or a meeting (sign in to join). */
export function safeReplayNext(raw: string | null): string | null {
  if (!raw || !(raw.startsWith('/recordings/') || /^\/rooms\/[^/]+$/.test(raw))) return null;
  if (raw.includes('..') || raw.includes('\\') || raw.includes('//')) return null;
  if (raw.includes('#')) return null;
  if (raw.includes('?')) {
    const [path, query] = raw.split('?', 2);
    const writingId = replayWritingId(query);
    if (!/^\/recordings\/[^/]+$/.test(path) || !writingId || raw !== `${path}?write=${writingId}${replayWritingView(query) ? `&view=${replayWritingView(query)}` : ''}`) return null;
  }
  return raw;
}
