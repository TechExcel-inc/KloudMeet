/** Client-safe recording URL helpers. Do not import Prisma here. */

import { isWritingId } from './replayWriting';

export type WritingReplayView = 'playback' | 'pdf' | 'md' | 'video';

export function recordingReplayPath(shareKey: string, writingId?: string, view?: WritingReplayView): string {
  const path = `/recordings/${encodeURIComponent(shareKey)}`;
  return isWritingId(writingId) ? `${path}?write=${writingId}${view ? `&view=${view}` : ''}` : path;
}

/** An AI Write's short address. The Markdown document is what it opens, so that view is left out. */
export function aiWriterPath(code: string, view: WritingReplayView = 'md'): string {
  return `/AIWriter/${code}${view === 'md' ? '' : `?view=${view}`}`;
}

/** The address to share for a write: the short one, or the long one from a server that gives no code. */
export function writingSharePath(recordingKey: string, writing: { id: string; code?: string }, view: WritingReplayView): string {
  return writing.code ? aiWriterPath(writing.code, view) : recordingReplayPath(recordingKey, writing.id, view);
}

export function replayWritingId(search: string): string | undefined {
  const writingId = new URLSearchParams(search).get('write');
  return isWritingId(writingId) ? writingId : undefined;
}

export function replayWritingView(search: string): WritingReplayView | undefined {
  const view = new URLSearchParams(search).get('view');
  return view === 'playback' || view === 'pdf' || view === 'md' || view === 'video' ? view : undefined;
}

/** Only allow a same-origin return path: a replay, an AI Write, or a meeting (sign in to join). */
export function safeReplayNext(raw: string | null): string | null {
  if (raw && /^\/AIWriter\/[A-Za-z0-9_-]{22}\?(?:view=pdf&)?play=1$/.test(raw)) return raw;
  if (raw && /^\/AIWriter\/[A-Za-z0-9_-]{22}(?:\?view=(?:playback|pdf))?$/.test(raw)) return raw;
  if (raw === '/ead-pilot') return raw;
  if (raw?.startsWith('/ead-pilot?')) {
    const params = new URLSearchParams(raw.slice('/ead-pilot?'.length));
    const recording = params.get('recording');
    const write = params.get('write');
    if (!recording || !/^[a-zA-Z0-9_-]{1,128}$/.test(recording) || (write !== null && !isWritingId(write))) return null;
    return raw === `/ead-pilot?recording=${recording}${write ? `&write=${write}` : ''}` ? raw : null;
  }
  if (!raw || !(raw.startsWith('/recordings/') || /^\/rooms\/[^/]+$/.test(raw))) return null;
  if (raw.includes('..') || raw.includes('\\') || raw.includes('//')) return null;
  if (raw.includes('#')) return null;
  if (raw.includes('?')) {
    const [path, query] = raw.split('?', 2);
    const writingId = replayWritingId(query);
    const view = replayWritingView(query);
    const play = (view === 'md' || view === 'pdf') && new URLSearchParams(query).get('play') === '1';
    if (!/^\/recordings\/[^/]+$/.test(path) || !writingId ||
        raw !== `${path}?write=${writingId}${view ? `&view=${view}` : ''}${play ? '&play=1' : ''}`) return null;
  }
  return raw;
}
