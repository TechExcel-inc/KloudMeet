import type { CorrectionKind, MeetingCorrection, TextEdit } from './meetingCorrections';

/* Board 35: what the Edit conversation sends and receives. Shared by the API and the replay page. */

export type TalkMessage = { role: 'user' | 'ai'; text: string; /** The transcript line a chosen answer points at. */ line?: number };

/** A line of the meeting as shown beside a change or a question. */
export type TalkQuote = { line?: number; sec: number | null; text: string; mark?: string };

export type ProposedChange = {
  kind: CorrectionKind;
  before: string;
  after: string;
  also?: string[];
  personKey?: string;
  onlyPerson?: boolean;
  edits?: TextEdit[];
  /** How many places in the AI Writes change. */
  places: number;
  quote?: TalkQuote;
};

export type TalkReply = {
  reply: string;
  changes?: ProposedChange[];
  /** The AI Writes these changes touch. */
  writes?: string[];
  /** A question's possible answers, as lines of the meeting. */
  options?: TalkQuote[];
  /** The options are different people with one name, so they may also turn out to be the same person. */
  people?: boolean;
  title?: { from: string; to: string };
  /** Asked for something that needs a new version: open Improve, or the narrator and avatar settings. */
  handoff?: 'improve' | 'voice';
};

export const TALK_MESSAGE_LIMIT = 1500;
export const TALK_HISTORY_LIMIT = 16;

export function readTalkMessages(value: unknown): TalkMessage[] | null {
  if (!Array.isArray(value) || !value.length) return null;
  const messages = value.slice(-TALK_HISTORY_LIMIT).flatMap((item): TalkMessage[] => {
    if (!item || typeof item !== 'object' || (item.role !== 'user' && item.role !== 'ai') || typeof item.text !== 'string') return [];
    const text = item.text.trim().slice(0, TALK_MESSAGE_LIMIT);
    return text ? [{ role: item.role, text, ...(Number.isSafeInteger(item.line) ? { line: item.line } : {}) }] : [];
  });
  return messages.length && messages[messages.length - 1].role === 'user' ? messages : null;
}

/** A correction as the page lists it. */
export type ListedCorrection = Pick<MeetingCorrection, 'id' | 'kind' | 'before' | 'after' | 'also' | 'personKey' | 'onlyPerson' | 'by' | 'at'>;
