/**
 * AI Write played in LiveDoc: the script LiveDoc reads to play a saved Markdown write with its voice.
 *
 * The Markdown saved in LiveDoc ends with an invisible link reference, `[kloud-ai-write-play]: <url>`.
 * LiveDoc fetches that URL for the script: one entry per narrated section, with the heading it can
 * find in the rendered document and a lasting address for the section's narration audio.
 *
 * The voice is Kloud Meet's (OpenAI, as chosen on the write). `text` is the narration as written, so a
 * player can instead speak it with another voice: `voice.source` says which one the audio carries.
 */

import { createHmac, timingSafeEqual } from 'node:crypto';
import type { WritingVoice } from '@/lib/replayWriting';
import { sectionTime, type WritingDocument } from '@/lib/writingDocument';

export const PLAY_LINK_LABEL = 'kloud-ai-write-play';
export const PLAY_FORMAT = 'kloud-ai-write-play';
export const PLAY_VERSION = 1;

export interface WritingPlaySection {
  /** Position in the write's sections (the narration `section` number) */
  index: number;
  /** The section heading as LiveDoc renders it: title and time, plain text */
  heading: string;
  /** The narration as written */
  text: string;
  /** A lasting address for the narration audio; null when the section has nothing to say */
  audio: string | null;
  startSec: number | null;
  endSec: number | null;
}

export interface WritingPlayScript {
  format: typeof PLAY_FORMAT;
  version: typeof PLAY_VERSION;
  title: string;
  language: string;
  voice: { source: 'openai'; name: WritingVoice };
  sections: WritingPlaySection[];
}

/** The heading text of a section once the Markdown is rendered (see writingMarkdown). */
export function sectionHeading(section: {
  title: string;
  startSec: number | null;
  endSec: number | null;
}): string {
  const time = sectionTime(section);
  return `${section.title.replace(/\r?\n+/g, ' ')}${time ? ` (${time})` : ''}`;
}

export function writingPlayScript(
  doc: WritingDocument,
  narrations: readonly string[],
  voice: WritingVoice,
  audio: (index: number) => string,
): WritingPlayScript {
  return {
    format: PLAY_FORMAT,
    version: PLAY_VERSION,
    title: doc.title,
    language: doc.language,
    voice: { source: 'openai', name: voice },
    sections: doc.groups
      .flatMap((group) => group.sections)
      .map((section) => {
        const text = (narrations[section.index] ?? '').trim();
        return {
          index: section.index,
          heading: sectionHeading(section),
          text,
          audio: text ? audio(section.index) : null,
          startSec: section.startSec,
          endSec: section.endSec,
        };
      }),
  };
}

/** The Markdown with the script's address at its end: a link reference, which renders as nothing. */
export function withPlayLink(markdown: string, url: string): string {
  return `${markdown.replace(/\s+$/, '')}\n\n[${PLAY_LINK_LABEL}]: <${url.replace(/[<>\s]/g, encodeURIComponent)}>\n`;
}

function playSecret(): string {
  const secret = process.env.SPEECH_SETTINGS_SECRET || process.env.LIVEKIT_API_SECRET;
  if (!secret) throw new Error('AI Write play links are unavailable');
  return secret;
}

/**
 * The key in a write's play links. Whoever has the saved document can read its text, so they may hear it
 * too: the key opens the script and audio of this one write, and nothing else of the recording.
 */
export function playToken(recordingId: number, writingId: string): string {
  return createHmac('sha256', playSecret())
    .update(`kloudmeet:ai-write-play:v1:${recordingId}:${writingId}`)
    .digest('base64url');
}

export function isPlayToken(recordingId: number, writingId: string, token: unknown): boolean {
  if (typeof token !== 'string' || !token) return false;
  const expected = Buffer.from(playToken(recordingId, writingId));
  const given = Buffer.from(token);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

export function playScriptPath(shareKey: string, writingId: string, token: string): string {
  return `/api/recordings/${encodeURIComponent(shareKey)}/writing/play?write=${encodeURIComponent(writingId)}&token=${encodeURIComponent(token)}`;
}

export function playAudioPath(
  shareKey: string,
  writingId: string,
  token: string,
  section: number,
): string {
  return `/api/recordings/${encodeURIComponent(shareKey)}/writing/play/audio?write=${encodeURIComponent(writingId)}&token=${encodeURIComponent(token)}&section=${section}`;
}

/** LiveDoc is on another origin; the play links carry their own key, so any origin may read them. */
export const PLAY_CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Cross-Origin-Resource-Policy': 'cross-origin',
} as const;
