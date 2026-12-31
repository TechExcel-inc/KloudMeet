import { WRITING_DESCRIPTION_LIMIT, WRITING_NAME_LIMIT } from './replayWriting';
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

/** An AI Write that has not been made yet: a card under Suggested AI Writes. */
export type WritePlan = { name: string; description: string; minutes: number };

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
  /** What the suggested AI Write becomes. Only when the conversation is about one. */
  plan?: { from: WritePlan; to: WritePlan };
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

/** The suggested AI Write a conversation is about, with the lengths it can have. */
export function readTalkPlan(value: unknown): (WritePlan & { choices: number[] }) | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const { name, description, minutes, choices } = value as Record<string, unknown>;
  const lengths = Array.isArray(choices)
    ? choices.filter((item): item is number => typeof item === 'number' && Number.isFinite(item) && item > 0).slice(0, 10) : [];
  if (typeof name !== 'string' || !name.trim() || typeof description !== 'string' || typeof minutes !== 'number' || !lengths.includes(minutes)) return undefined;
  return { name: name.trim().slice(0, WRITING_NAME_LIMIT), description: description.trim().slice(0, WRITING_DESCRIPTION_LIMIT), minutes, choices: lengths };
}

/** A correction as the page lists it. */
export type ListedCorrection = Pick<MeetingCorrection, 'id' | 'kind' | 'before' | 'after' | 'also' | 'personKey' | 'onlyPerson' | 'by' | 'at'>;
