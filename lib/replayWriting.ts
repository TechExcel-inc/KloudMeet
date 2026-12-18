import { isAttendeeSpeakerKey } from '@/lib/replaySpeakerIdentity';
import { meetingLanguage, PRESENTATION_VERSION, speakSeconds, type MeetingPresentation, type PresentationSlide } from '@/lib/meetingPresentation';
import { snapToTranscript, stripEmoji, type SummaryTranscriptLine } from '@/lib/meetingSummary';
import { shotAt, type ShareShot } from '@/lib/shareShot';
import { isWritingPart } from '@/lib/writingDocument';

export const WRITING_LENGTHS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 12, 15, 20, 25, 30, 35, 40] as const;
/** Minutes on the wire, including fractions for sub-minute choices. */
export type WritingLength = number;

export const WRITING_VOICES = ['marin', 'cedar', 'alloy', 'ash', 'ballad', 'coral', 'echo', 'sage', 'shimmer', 'verse'] as const;
export type WritingVoice = (typeof WRITING_VOICES)[number];
export const WRITING_LANGUAGES = ['auto', 'en', 'zh', 'ko', 'ja'] as const;
export type WritingLanguage = (typeof WRITING_LANGUAGES)[number];
export const DEFAULT_WRITING_LANGUAGE: WritingLanguage = 'auto';
export const DEFAULT_WRITING_VOICE: WritingVoice = 'marin';
/** 旧的 AI Notes 口播稿行，不再展示，列表里排除 */
export const NOTES_AUDIO_ID = 'notes-audio';
export const WRITING_SUGGESTIONS_ID = 'writing-suggestions';
export const WRITING_NAME_LIMIT = 200;
/** Sections kept in one write: a 40-minute write is written in parts, each with up to 40 sections. */
export const WRITING_SECTION_COUNT_LIMIT = 120;
export const WRITING_DESCRIPTION_LIMIT = 1500;
export const WRITING_SECTION_LIMIT = 2400;

export function isWritingVoice(value: unknown): value is WritingVoice {
  return WRITING_VOICES.some(voice => voice === value);
}

export function isWritingLanguage(value: unknown): value is WritingLanguage {
  return WRITING_LANGUAGES.some(language => language === value);
}

export function writingLanguageOf(content: unknown): WritingLanguage {
  if (content && typeof content === 'object' && 'languagePreference' in content && isWritingLanguage(content.languagePreference)) {
    return content.languagePreference;
  }
  return DEFAULT_WRITING_LANGUAGE;
}

export function isWritingId(value: unknown): value is string {
  return typeof value === 'string' && /^(?:legacy-(?:3|5|10|20)|[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})$/i.test(value);
}

export interface WritingBrief {
  name: string;
  description: string;
  minutes: WritingLength;
}

export const WRITING_TYPES = ['brief', 'detail', 'recap', 'coding', 'testing'] as const;
export type WritingType = (typeof WRITING_TYPES)[number];
export function isWritingType(value: unknown): value is WritingType {
  return WRITING_TYPES.some(type => type === value);
}
export type WritingProduct = { id: number; name: string; coding: boolean; testing: boolean };
export type WritingSuggestion = WritingBrief & { id: string; type?: WritingType; productId?: number; sourceIds?: number[]; choices: WritingLength[] };
/** A suggested write before it is saved: a Coding or Testing write may name the EAD Pilot product it is for. */
export type SuggestedWriting = WritingBrief & { type: WritingType; productId?: number; sourceIds?: number[]; choices: WritingLength[] };

export const SUGGESTED_TOPIC_LIMIT = 5;

export function topicCount(meetingSeconds: number): number {
  const minutes = meetingSeconds / 60;
  if (minutes < 20) return 1;
  if (minutes < 30) return 2;
  if (minutes < 45) return 3;
  if (minutes < 60) return 4;
  return SUGGESTED_TOPIC_LIMIT;
}

/**
 * meetingLengthSeconds — 建议用的会议时长。
 * 会议时长、录制时长、逐字稿结束时间里，取最短的一个正数。
 * 录制文件常比会议本身长，不能拿它把一场短会算成一小时。
 *
 * @param actualMinutes 会议时长（分钟），页面上的「会议时长」
 * @param durationSeconds 录制文件时长（秒）
 * @param lines 逐字稿，用最后一条的时间
 */
export function meetingLengthSeconds(
  actualMinutes: number | null | undefined,
  durationSeconds: number | null | undefined,
  lines?: readonly { offsetSeconds?: number | null }[],
): number {
  const fromMeeting = actualMinutes != null && actualMinutes > 0 ? actualMinutes * 60 : 0;
  const fromFile = durationSeconds != null && durationSeconds > 0 ? durationSeconds : 0;
  const fromLines = lines?.reduce((end, line) => (
    line.offsetSeconds != null && line.offsetSeconds > end ? line.offsetSeconds : end
  ), 0) ?? 0;
  const clocks = [fromMeeting, fromFile, fromLines].filter(value => value > 0);
  if (!clocks.length) return 0;
  return Math.min(...clocks);
}

/** The Meeting Summary levels, shortest first. */
export const SUMMARY_LEVELS = ['brief', 'detail'] as const;
export type SummaryLevel = (typeof SUMMARY_LEVELS)[number];
export function isSummaryLevel(type: unknown): type is SummaryLevel {
  return SUMMARY_LEVELS.some(level => level === type);
}

const SUMMARY_SECOND_STEPS = [5, 10, 15, 20, 30, 45, 60, 90, 120, 150] as const;

/** Lengths for topics, coding and testing. Summary uses its own list. */
export function writingLengthChoices(meetingSeconds: number): WritingLength[] {
  const limit = meetingSeconds > 0 ? Math.max(1, Math.floor(meetingSeconds)) : 60;
  if (limit < 10) return [Math.max(0.5, Math.floor(limit / 2)) / 60, limit / 60];
  if (limit < 180) {
    const steps = limit < 30 ? [5, 10, 15, 20, 25] : [10, 15, 20, 30, 45, 60, 90, 120, 150];
    return steps.filter(seconds => seconds < limit).concat(limit).map(seconds => seconds / 60);
  }
  const minutes = Math.min(Math.floor(limit / 60), 40);
  const steps = minutes <= 5 ? [0.25, 0.5, 0.75, 1, 1.5, 2, 2.5, 3, 4] : WRITING_LENGTHS;
  return [...steps.filter(n => n < minutes), minutes];
}

/** Summary lengths only. Every step is a whole number of seconds and stays within the meeting, at most 40 minutes. */
function summaryDurations(meetingSeconds: number): WritingLength[] {
  const cap = Math.min(40 * 60, Math.max(1, Math.floor(meetingSeconds > 0 ? meetingSeconds : 60)));
  if (cap < 5) {
    const seconds = cap === 1 ? [0.5, 1] : Array.from({ length: cap }, (_, index) => index + 1);
    return seconds.map(second => second / 60);
  }
  const minuteCap = Math.min(40, Math.floor(cap / 60));
  const steps = [
    ...SUMMARY_SECOND_STEPS.filter(seconds => seconds < cap && seconds < 180),
    ...Array.from({ length: minuteCap }, (_, index) => (index + 1) * 60),
  ];
  if (cap < 180) steps.push(cap);
  const seen = new Set<number>();
  const lengths: WritingLength[] = [];
  for (const seconds of steps) {
    if (seconds <= 0 || seconds > cap || seen.has(seconds)) continue;
    seen.add(seconds);
    lengths.push(seconds / 60);
  }
  if (lengths.length >= 2) return lengths;
  const shorter = Math.max(1, Math.floor(cap / 2));
  return shorter < cap ? [shorter / 60, cap / 60] : lengths;
}

/**
 * Detail always keeps the longest length, so a short meeting still has a detail choice.
 * The other lengths are at least two when the meeting can hold them, and every length stays within the meeting.
 */
export function summaryLengthChoices(meetingSeconds: number): Record<SummaryLevel, WritingLength[]> {
  const choices = summaryDurations(meetingSeconds);
  const count = choices.length;
  if (count <= 2) return { brief: [...choices], detail: [choices[count - 1]] };
  const detailFrom = Math.max(1, count - Math.max(2, Math.ceil(count / 2)));
  return {
    brief: choices.slice(0, Math.max(2, detailFrom + 1)),
    detail: choices.slice(detailFrom),
  };
}

/** Keep a half-second step for a one-second recording. */
export function writingSeconds(minutes: WritingLength) {
  return Math.round(minutes * 60 * 2) / 2;
}

/** RecordingWriting.minutes is an integer. Preserve the exact short target in its JSON content. */
export function writingDurationMetadata(minutes: number) {
  return Number.isInteger(minutes) ? {} : { writingSeconds: writingSeconds(minutes) };
}

export function writingLengthLabel(
  minutes: WritingLength, t: (key: string, params: Record<string, number>) => string, estimate = false,
) {
  const total = writingSeconds(minutes);
  const hours = Math.floor(total / 3600);
  const mins = Math.floor((total - hours * 3600) / 60);
  const secs = Math.round((total - hours * 3600 - mins * 60) * 2) / 2;
  if (hours > 0 && mins > 0 && secs > 0) {
    return t(estimate ? 'replay.write.estimateHoursMinutesSeconds' : 'replay.write.hoursMinutesSeconds', { h: hours, m: mins, s: secs });
  }
  if (hours > 0 && mins > 0) {
    return t(estimate ? 'replay.write.estimateHoursMinutes' : 'replay.write.hoursMinutes', { h: hours, m: mins });
  }
  if (hours > 0 && secs > 0) {
    return t(estimate ? 'replay.write.estimateHoursSeconds' : 'replay.write.hoursSeconds', { h: hours, s: secs });
  }
  if (hours > 0) return t(estimate ? 'replay.write.estimateHours' : 'replay.write.hours', { n: hours });
  if (mins > 0 && secs > 0) {
    return t(estimate ? 'replay.write.estimateMinutesSeconds' : 'replay.write.minutesSeconds', { m: mins, s: secs });
  }
  if (mins > 0) return t(estimate ? 'replay.write.estimate' : 'replay.minutes', { n: mins });
  return t(estimate ? 'replay.write.estimateSeconds' : 'replay.write.seconds', { n: secs });
}

/**
 * summaryLength — 在该详细程度的可选档里取长度。
 * 给了分钟就取最近的一档，否则取中间一档（偶数档取较长的那个）。
 *
 * @param meetingSeconds 会议时长（秒）
 * @param level 简要或详细
 * @param asked 模型或缓存里的分钟，可省略
 */
export function summaryLength(meetingSeconds: number, level: SummaryLevel, asked?: number): WritingLength {
  const choices = summaryLengthChoices(meetingSeconds)[level];
  if (asked === undefined) return choices[Math.ceil((choices.length - 1) / 2)];
  return nearestLength(asked, choices);
}

/** Lengths the time menu offers. Meeting Summary uses the lengths for that meeting. */
export function suggestionLengthChoices(type: WritingType, meetingSeconds: number): readonly WritingLength[] {
  if (isSummaryLevel(type)) return summaryLengthChoices(meetingSeconds)[type];
  return writingLengthChoices(meetingSeconds);
}

const SUMMARY_LEVEL_TITLES = new Set([
  'brief', 'detail', 'detailed',
  'brief summary', 'detailed summary',
  'meeting summary brief', 'meeting summary detail',
  'summary', 'overview', 'abstract',
  '简要', '详细', '简洁', '簡潔', '詳細', '摘要', '概要', '简介', '纪要', '紀要', '总结',
  '会议纪要简报', '会议纪要详情', '会议摘要', '详细摘要', '简要摘要',
  '간단', '상세', '요약',
  '회의 요약 브리프', '회의 상세 요약',
  '会議概要', '会議の詳細な要約',
]);

/** Words that only name the summary level, never the subject of the meeting. */
const SUMMARY_LEVEL_WORD = /brief|detailed?|summary|overview|abstract|简要|详细|简洁|簡潔|詳細|摘要|概要|简介|紀要|纪要|总结|総括|요약|간단|상세/gi;

/** A level word such as "摘要" or "详细" is not a meeting title. */
function isSummaryLevelTitle(name: string): boolean {
  const text = name.trim();
  if (!text) return true;
  if (SUMMARY_LEVEL_TITLES.has(text.toLowerCase()) || SUMMARY_LEVEL_TITLES.has(text)) return true;
  return text.replace(SUMMARY_LEVEL_WORD, '').replace(/[\s·•\-—_:：,，.。]+/g, '').length === 0;
}

/**
 * The meeting title taken from Meeting Summary data: the Brief title, otherwise the Detailed title.
 * A bare level word is skipped. The summary's own meeting title is used when both cards are only level words.
 */
export function summaryMeetingTitle(
  suggestions: readonly { type?: string; name?: string }[],
  meetingTitle?: string,
): string | undefined {
  const named = (type: 'brief' | 'detail') => {
    const name = suggestions.find(item => item.type === type)?.name?.trim();
    if (!name || isSummaryLevelTitle(name)) return undefined;
    return name.slice(0, 80);
  };
  const fromCard = named('brief') ?? named('detail');
  const fallback = meetingTitle?.trim();
  return fromCard || (fallback ? fallback.slice(0, 80) : undefined);
}

/**
 * Title on a Brief or Detailed card: a short subject.
 * A level word such as "Brief" or "详细" is dropped (that label is shown beside the card).
 * `subject` is the meeting title, used when the suggestion name is only a level word.
 */
export function summaryCardTitle(name: string | undefined, subject: string): string {
  const fallback = subject.trim().replace(/\s+/g, ' ');
  if (fallback && !isSummaryLevelTitle(fallback)) return fallback.slice(0, 80);
  const parts = (name ?? '').split(/[·•]/).map(part => part.trim()).filter(part => part && !isSummaryLevelTitle(part));
  const picked = parts.join(' ').replace(/\s+/g, ' ').trim();
  if (picked) return conciseTitle(picked);
  return fallback.slice(0, 16);
}

/** A short title: at most four words, or sixteen characters when the name is a single phrase. */
export function conciseTitle(name: string): string {
  const text = name.trim().replace(/\s+/g, ' ');
  const words = text.split(' ').filter(Boolean);
  if (words.length > 1) {
    const short = words.slice(0, 4).join(' ');
    return short.length <= 28 ? short : short.slice(0, 28).trim();
  }
  return text.slice(0, 16);
}

/** A model sometimes writes the display name instead of the type code. */
function asWritingType(value: unknown): WritingType | undefined {
  if (isWritingType(value)) return value;
  if (typeof value !== 'string') return undefined;
  const text = value.trim().toLowerCase();
  if (text === 'topic' || text === 'topics' || text.includes('recap')) return 'recap';
  if (text === 'summary' || text === 'brief summary') return 'brief';
  if (text === 'detailed' || text === 'detailed summary') return 'detail';
  return undefined;
}

/** Line numbers the model cited. A range that runs past the transcript is cut to the lines that exist. */
function passageLines(ranges: unknown, count: number): number[] {
  if (!Array.isArray(ranges) || count < 1) return [];
  const cited = new Set<number>();
  const add = (from: number, to: number) => {
    if (!Number.isInteger(from) || !Number.isInteger(to)) return;
    const start = Math.max(1, Math.min(from, to));
    const end = Math.min(count, Math.max(from, to));
    if (start > end) return;
    for (let id = start; id <= end; id++) cited.add(id);
  };
  for (const range of ranges) {
    if (typeof range === 'number') add(range, range);
    else if (Array.isArray(range) && range.length === 1) add(range[0], range[0]);
    else if (Array.isArray(range) && range.length >= 2) add(range[0], range[1]);
  }
  return [...cited];
}

/** The allowed length nearest to the one asked for (the longer one on a tie). */
function nearestLength(minutes: number, allowed: readonly WritingLength[]): WritingLength {
  return allowed.reduce((best, length) => Math.abs(length - minutes) <= Math.abs(best - minutes) ? length : best);
}

/** Shared by new suggestions and cached ones so the API accepts every displayed length. */
export function suggestionMenu(type: WritingType, meetingSeconds: number, asked?: WritingLength) {
  const choices = [...suggestionLengthChoices(type, meetingSeconds)];
  const minutes = isSummaryLevel(type)
    ? summaryLength(meetingSeconds, type, asked)
    : nearestLength(asked ?? choices[0], choices);
  return { minutes, choices };
}

export function shapeWritingSuggestions(
  raw: unknown,
  products: readonly WritingProduct[] | null,
  meetingSeconds: number,
  lines: readonly { content: string; id?: number }[],
  /** Per level: the short title and a description, used when the AI gives none. */
  fallback: Record<SummaryLevel, { name: string; description: string }>,
): { meetingTitle?: string; suggestions: SuggestedWriting[] } {
  const body = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
  const items = Array.isArray(body.suggestions) ? body.suggestions : [];
  const meetingTitle = typeof body.meetingTitle === 'string'
    ? body.meetingTitle.trim().replace(/\s+/g, ' ').slice(0, 80) || undefined
    : undefined;
  const parsed = items.flatMap((item): SuggestedWriting[] => {
    const name = typeof item?.name === 'string' ? item.name.trim().slice(0, WRITING_NAME_LIMIT) : '';
    const description = typeof item?.description === 'string' ? item.description.trim().slice(0, WRITING_DESCRIPTION_LIMIT) : '';
    const type = asWritingType(item?.type);
    if (!name || !description || !type) return [];
    const minutes = Number.isFinite(item.seconds) ? item.seconds / 60 : item.minutes;
    const productId = Number.isSafeInteger(item?.productId) ? item.productId as number : undefined;
    const suggestion = { name, description, ...suggestionMenu(type, meetingSeconds, Number.isFinite(minutes) ? minutes : undefined), type,
      ...(productId !== undefined ? { productId } : {}) };
    if (isSummaryLevel(type)) return [suggestion];
    const cited = passageLines(item.lineRanges, lines.length);
    const sourceIds = cited.flatMap(i => lines[i - 1]?.id ?? []);
    // A recap with a name still belongs in the response. Missing line numbers must not erase it.
    if (!sourceIds.length && type !== 'recap' && lines.some(line => line.id !== undefined)) return [];
    return [{ ...suggestion, ...(sourceIds.length ? { sourceIds } : {}) }];
  });
  const summaries = SUMMARY_LEVELS.map((level): SuggestedWriting => {
    const found = parsed.find(item => item.type === level);
    const name = summaryCardTitle(found?.name, meetingTitle || fallback[level].name) || fallback[level].name;
    return { name, description: found?.description ?? fallback[level].description, type: level,
      ...suggestionMenu(level, meetingSeconds, found?.minutes) };
  });
  const foundTopics = parsed.filter(item => item.type === 'recap').slice(0, topicCount(meetingSeconds));
  const lead = lines.find(row => row.content.trim())?.content.trim().replace(/\s+/g, ' ') ?? '';
  const topics = foundTopics.length ? foundTopics : [{
    name: (meetingTitle || lead || fallback.detail.name).slice(0, 80),
    description: fallback.detail.description,
    type: 'recap' as const,
    ...suggestionMenu('recap', meetingSeconds),
  }];
  const fitting = parsed.flatMap(item => {
    const type = item.type;
    if (!isEngineeringType(type)) return [];
    const eligible = products?.some(product => product.id === item.productId && product[type]);
    if (products?.length && !eligible) return [];
    const product = products?.find(p => p.id === item.productId);
    const name = product && product.name.toLowerCase() === item.name.toLowerCase()
      ? item.description.split(/[。.!?，,]/)[0].trim().slice(0, 55) || item.name : item.name;
    return [{ ...item, name, productId: eligible ? item.productId : undefined }];
  });
  const engineering = collapseEngineeringSuggestions(fitting);
  return { ...(meetingTitle ? { meetingTitle } : {}), suggestions: [...summaries, ...topics, ...engineering] };
}

function isEngineeringType(type: WritingType | undefined): type is 'coding' | 'testing' {
  return type === 'coding' || type === 'testing';
}

/**
 * AI Coding and Testing is one suggestion. A list that still has a separate coding item and testing item
 * (including a saved list from before they were combined) is folded into that one item.
 */
export function collapseEngineeringSuggestions<T extends WritingBrief & { type?: WritingType; sourceIds?: number[]; choices: WritingLength[]; productId?: number; id?: string }>(
  items: readonly T[],
): T[] {
  const specs = items.filter((item): item is T & { type: 'coding' | 'testing' } => isEngineeringType(item.type));
  if (!specs.length) return [...items];
  const coding = specs.find(item => item.type === 'coding');
  const testing = specs.find(item => item.type === 'testing');
  const type = coding ? 'coding' as const : 'testing' as const;
  const lead = coding ?? testing ?? specs[0];
  const description = [...new Set(specs.map(item => item.description))].join(' ').slice(0, WRITING_DESCRIPTION_LIMIT);
  const longest = Math.max(...specs.map(item => item.minutes));
  const choices = [...new Set(specs.flatMap(item => item.choices))].sort((a, b) => a - b);
  const merged: T = {
    ...lead,
    name: conciseTitle(lead.name),
    description,
    sourceIds: [...new Set(specs.flatMap(item => item.sourceIds ?? []))],
    minutes: nearestLength(longest, choices),
    choices,
    type,
    ...(lead.productId !== undefined ? { productId: lead.productId } : {}),
  };
  let placed = false;
  const next: T[] = [];
  for (const item of items) {
    if (!isEngineeringType(item.type)) {
      next.push(item);
      continue;
    }
    if (!placed) {
      next.push(merged);
      placed = true;
    }
  }
  return next;
}

/** The title a personal room gives its meetings ("Ann's Room"), which an AI summary may replace. */
export function isDefaultMeetingTitle(title: string | null | undefined, owner: { fullName?: string | null; username?: string | null }) {
  const trimmed = title?.trim();
  if (!trimmed) return true;
  return [owner.fullName, owner.username].some(name => name && trimmed === `${name}'s Room`);
}

export type P1SpecState =
  /** reason: why the AI put it in next month's folder rather than this month's */
  | { status: 'filed'; itemId: number; projectId: number; folderId: number; folderName: string; month?: string; pdfMissing?: boolean; reason?: string }
  /** Being filed now, since a time in ms */
  | { status: 'filing'; since: number }
  | { status: 'notLinked' | 'noFolder' }
  | { status: 'failed'; reason?: string };

/** The P1 Spec outcome kept on a write, or undefined when there is none. */
export function readP1Spec(value: unknown): P1SpecState | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const spec = value as Record<string, unknown>;
  const id = (key: string) => Number.isSafeInteger(spec[key]) && (spec[key] as number) > 0 ? spec[key] as number : 0;
  if (spec.status === 'filed' && id('itemId') && id('projectId') && id('folderId') && typeof spec.folderName === 'string') {
    return { status: 'filed', itemId: id('itemId'), projectId: id('projectId'), folderId: id('folderId'),
      folderName: spec.folderName, ...(spec.pdfMissing === true ? { pdfMissing: true } : {}),
      ...(typeof spec.month === 'string' && /^\d{6}$/.test(spec.month) ? { month: spec.month } : {}),
      ...(typeof spec.reason === 'string' && spec.reason ? { reason: spec.reason } : {}) };
  }
  if (spec.status === 'filing' && typeof spec.since === 'number' && Number.isFinite(spec.since)) {
    return { status: 'filing', since: spec.since };
  }
  if (spec.status === 'notLinked' || spec.status === 'noFolder') return { status: spec.status };
  if (spec.status === 'failed') return { status: 'failed', ...(typeof spec.reason === 'string' ? { reason: spec.reason } : {}) };
  return undefined;
}

export interface ReplayWriting extends WritingBrief {
  id: string;
  /** The code of its short address (lib/aiWriterCode.server.ts) */
  code?: string;
  voice: WritingVoice;
  type?: WritingType;
  suggestedTopic?: boolean;
  product?: Pick<WritingProduct, 'id' | 'name'>;
  language?: WritingLanguage;
  prompt?: string;
  sourceId?: string;
  canApplyRepair?: boolean;
  pdf?: { name: string; attachmentId: number };
  /** The write saved in LiveDoc as a Markdown document, where it can be read and edited */
  markdownDoc?: { name: string; attachmentId: number };
  /** A Coding or Test Spec write filed in P1 as a Spec, or why it was not */
  p1Spec?: P1SpecState;
  status: 'GENERATING' | 'READY' | 'FAILED';
  presentation: MeetingPresentation | null;
}

export function availableWritingSuggestions(suggestions: readonly WritingSuggestion[], writings: readonly ReplayWriting[]) {
  const normalize = (value: string) => value.trim().toLowerCase().replace(/\s+/g, ' ');
  // Failed requests can be retried and should not count as covered topics.
  writings = writings.filter(item => item.status !== 'FAILED');
  const ids = new Set(writings.map(writing => writing.id));
  const names = new Set(writings.map(writing => normalize(writing.name)));
  const prompts = new Set(writings.map(writing => normalize(writing.prompt ?? writing.description)));
  return suggestions.filter(item => {
    // Each level can be requested again with a different duration.
    if (isSummaryLevel(item.type)) return true;
    if (ids.has(item.id)) return false;
    return !names.has(normalize(item.name)) && !prompts.has(normalize(item.description));
  });
}

export function isWritingLength(value: unknown): value is WritingLength {
  if (typeof value !== 'number' || !(value > 0 && value <= 40)) return false;
  if (Number.isInteger(value)) return true;
  return value === 0.5 / 60 || (value < 3 && Math.round(value * 60) / 60 === value);
}

export type WritingTranscriptLine = SummaryTranscriptLine & { id?: number; speakerKey?: string; verifiedAttendee?: boolean };

export function writingTranscript(lines: WritingTranscriptLine[], budget = 55_000, useAttendeeTokens = false): string {
  const rows = lines.map((line) => `[${line.offsetSeconds ?? '?'}] ${line.id === undefined ? '' : `[line ${line.id}] `}${useAttendeeTokens ? (line.verifiedAttendee && isAttendeeSpeakerKey(line.speakerKey) ? `[[speaker:${line.speakerKey}]]` : 'Unidentified speaker') : line.speakerName}: ${line.content.trim().slice(0, 2000)}`);
  const stride = Math.max(1, Math.ceil(rows.reduce((size, row) => size + row.length + 1, 0) / budget));
  return rows.filter((_, index) => index % stride === 0).join('\n').slice(0, budget);
}

export function writingAttendeeRoster(lines: readonly WritingTranscriptLine[]) {
  return new Map(lines.flatMap(line => line.verifiedAttendee && isAttendeeSpeakerKey(line.speakerKey)
    ? [[line.speakerKey, line.speakerName] as const] : []));
}

function renderWritingNames(text: string, roster: ReadonlyMap<string, string>, language: string) {
  const unnamed = { zh: '一位与会者', ja: '参加者の一人', ko: '한 참석자' }[language] ?? 'an attendee';
  const mentions: NonNullable<PresentationSlide['nameMentions']> = [];
  let rendered = '';
  let cursor = 0;
  for (const match of text.matchAll(/\[\[speaker:([^\]\n]*)\]\]/gi)) {
    const key = match[1].trim();
    const name = roster.get(key);
    rendered += text.slice(cursor, match.index);
    if (name) mentions.push({ key, start: rendered.length, end: rendered.length + name.length });
    rendered += name ?? unnamed;
    cursor = match.index + match[0].length;
  }
  return { text: rendered + text.slice(cursor), mentions };
}

export function resolveWritingNames(text: string, roster: ReadonlyMap<string, string>, language: string): string {
  return renderWritingNames(text, roster, language).text;
}

export function buildReplayWriting(raw: unknown, lines: WritingTranscriptLine[], meetingTitle: string, requireAttribution = false, language = meetingLanguage(lines)): MeetingPresentation | null {
  if (!raw || typeof raw !== 'object' || !('sections' in raw) || !Array.isArray(raw.sections)) return null;
  const roster = writingAttendeeRoster(lines);
  const clean = (value: unknown, limit: number) => typeof value === 'string'
    ? stripEmoji(resolveWritingNames(value, roster, language)).trim().slice(0, limit) : '';
  const offsets = lines.flatMap((line) => line.offsetSeconds === null ? [] : [line.offsetSeconds]).sort((a, b) => a - b);
  const byId = new Map(lines.flatMap(line => line.id === undefined ? [] : [[line.id, line] as const]));
  const slides = raw.sections.slice(0, WRITING_SECTION_COUNT_LIMIT).flatMap((section: Record<string, unknown> | null): PresentationSlide[] => {
    if (!section || typeof section !== 'object') return [];
    const topic = clean(section.title, 140);
    const rendered = renderWritingNames(typeof section.text === 'string' ? stripEmoji(section.text).trim() : '', roster, language);
    const narration = rendered.text.slice(0, WRITING_SECTION_LIMIT);
    const nameMentions = rendered.mentions.filter(mention => mention.end <= narration.length);
    if (!topic || !narration) return [];
    const sourceLineIds = Array.isArray(section.sourceLineIds)
      ? [...new Set(section.sourceLineIds.filter((id): id is number => Number.isSafeInteger(id) && byId.has(id)))].slice(0, 120)
      : [];
    const key = typeof section.speakerKey === 'string' ? section.speakerKey : '';
    const name = roster.get(key);
    const attribution = name && sourceLineIds.some(id => byId.get(id)?.speakerKey === key)
      ? { key, name } : null;
    const title = attribution && ![`${attribution.name}：`, `${attribution.name}:`].some(prefix => topic.startsWith(prefix))
      ? `${attribution.name}：${topic}`.slice(0, 140) : topic;
    const sourceTimes = sourceLineIds.flatMap(id => {
      const time = byId.get(id)?.offsetSeconds;
      return time == null ? [] : [time];
    });
    const startSec = sourceTimes.length ? Math.min(...sourceTimes) : snapToTranscript(section.startSec, offsets);
    const endSec = sourceTimes.length ? Math.max(...sourceTimes) : snapToTranscript(section.endSec, offsets);
    return [{
      kind: 'topic', title, narration, bullets: [], speaker: attribution?.name ?? null, quote: null,
      ...(byId.size ? { sourceLineIds, nameMentions } : {}),
      ...(requireAttribution || 'speakerKey' in section ? { attribution } : {}),
      ...(isWritingPart(section.part) ? { part: section.part } : {}),
      startSec, endSec: startSec !== null && endSec !== null && endSec >= startSec ? endSec : startSec,
      importance: 3,
      // Keep slides long enough for the narration at normal speed, including a short transition.
      seconds: Math.max(4, Math.ceil(speakSeconds(narration) + 2)),
    }];
  });
  if (!slides.length) return null;

  return {
    version: PRESENTATION_VERSION,
    title: 'title' in raw ? clean(raw.title, 140) || meetingTitle : meetingTitle,
    language,
    speakers: [],
    meetingSeconds: offsets[offsets.length - 1] ?? 0,
    slides,
  };
}

export function writingSourceSeconds(
  slide: Pick<PresentationSlide, 'startSec' | 'endSec'>,
  progress: number,
): number | null {
  if (slide.startSec === null) return null;
  const span = Math.max(0, (slide.endSec ?? slide.startSec) - slide.startSec);
  return slide.startSec + span * Math.min(1, Math.max(0, progress));
}

export function writingShot(
  shots: readonly ShareShot[],
  slide: Pick<PresentationSlide, 'startSec' | 'endSec'>,
  progress: number,
): ShareShot | null {
  const seconds = writingSourceSeconds(slide, progress);
  return seconds === null ? null : shotAt(shots, seconds * 1000);
}


type WritingSource = Pick<PresentationSlide, 'startSec' | 'endSec' | 'sourceLineIds' | 'attribution'>;

export function writingSourceLines<T extends WritingTranscriptLine>(slide: WritingSource, transcript: readonly T[]): T[] {
  if (Array.isArray(slide.sourceLineIds)) {
    const ids = new Set(slide.sourceLineIds);
    return transcript.filter(line => line.id !== undefined && ids.has(line.id));
  }
  const { startSec, endSec } = slide;
  if (startSec === null) return [];
  return transcript.filter(line => line.offsetSeconds !== null && line.offsetSeconds >= startSec &&
    line.offsetSeconds <= (endSec ?? startSec));
}

export function writingSpeakers(slide: WritingSource, transcript: readonly WritingTranscriptLine[]): string[] {
  if (slide.attribution !== undefined) return slide.attribution ? [slide.attribution.name] : [];
  const speakers = new Map<string, string>();
  for (const line of writingSourceLines(slide, transcript)) {
    if (line.verifiedAttendee === false) continue;
    const name = line.speakerName.trim();
    if (name && line.content.trim()) speakers.set(line.speakerKey ?? name, name);
  }
  return [...speakers.values()];
}

/** Intersect meeting speaker lanes with the source moments covered by a write. */
export function writingSpeakerLanes<T extends { segments: [number, number][] }>(
  slides: readonly Pick<PresentationSlide, 'startSec' | 'endSec'>[],
  lanes: readonly T[],
  meetingSeconds: number,
): T[] {
  const ranges = slides.flatMap(({ startSec, endSec }): [number, number][] => {
    if (startSec === null || startSec < 0 || startSec >= meetingSeconds) return [];
    const end = Math.min(meetingSeconds, Math.max(startSec + 1, endSec ?? startSec));
    return [[startSec, end]];
  }).sort(([a], [b]) => a - b);

  function merge(segments: [number, number][]): [number, number][] {
    const merged: [number, number][] = [];
    for (const [start, end] of segments) {
      const last = merged[merged.length - 1];
      if (last && start <= last[1]) last[1] = Math.max(last[1], end);
      else merged.push([start, end]);
    }
    return merged;
  }

  const covered = merge(ranges);
  return lanes.flatMap(lane => {
    const overlaps = lane.segments.flatMap(([a, b]) => covered.flatMap(([start, end]): [number, number][] => {
      const from = Math.max(a, start);
      const to = Math.min(b, end);
      return from < to ? [[from, to]] : [];
    })).sort(([a], [b]) => a - b);
    return overlaps.length ? [{ ...lane, segments: merge(overlaps) }] : [];
  });
}

/** Project the source speakers onto the narrated sections, in playback order. */
export function writingNarrationSpeakerLanes(
  slides: readonly WritingSource[],
  transcript: readonly WritingTranscriptLine[],
  timestamps: readonly number[],
): { key: string; name: string; segments: [number, number][] }[] {
  const lanes = new Map<string, { key: string; name: string; segments: [number, number][] }>();
  slides.forEach((slide, index) => {
    const start = timestamps[index];
    const end = timestamps[index + 1];
    if (!(end > start)) return;
    if (slide.attribution !== undefined) {
      const speaker = slide.attribution;
      if (speaker) {
        const lane = lanes.get(speaker.key) ?? { ...speaker, segments: [] };
        lane.segments.push([start, end]);
        lanes.set(speaker.key, lane);
      }
      return;
    }
    const source = writingSourceLines(slide, transcript).filter(line => line.content.trim());
    const offsets = [...new Set(source.flatMap(line => line.offsetSeconds == null ? [] : [line.offsetSeconds]))]
      .sort((a, b) => a - b);
    const sourceStart = Math.min(slide.startSec ?? Infinity, offsets[0] ?? Infinity);
    const lastOffset = offsets[offsets.length - 1] ?? sourceStart;
    const sourceEnd = Math.max(slide.endSec ?? -Infinity, lastOffset + 1);
    const project = (time: number) => start + (end - start) * (time - sourceStart) / (sourceEnd - sourceStart);
    for (const line of source) {
      const name = line.speakerName.trim();
      if (!name || line.verifiedAttendee === false) continue;
      const key = line.speakerKey ?? name;
      const lane = lanes.get(key) ?? { key, name, segments: [] };
      const time = line.offsetSeconds;
      if (time == null && offsets.length) continue;
      const next = time == null ? undefined : offsets.find(offset => offset > time);
      const from = time == null || time === offsets[0] ? start : project(time);
      const to = next === undefined ? end : project(next);
      if (to > from) {
        lane.segments.push([from, to]);
        lanes.set(key, lane);
      }
    }
  });
  const total = timestamps[timestamps.length - 1] ?? 0;
  return writingSpeakerLanes([{ startSec: 0, endSec: total }], [...lanes.values()], total);
}
