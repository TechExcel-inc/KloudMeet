/** KloudMeet meeting chat wire + persistence helpers (text + livedoc attachment). */

export type ChatAttachmentStatus = 'ready' | 'converting' | 'failed' | 'uploading';

export interface ChatAttachment {
  itemId: number;
  attachmentId?: number;
  fileName: string;
  livedocInstanceId?: string;
  status: ChatAttachmentStatus;
}

export type ChatMessageKind = 'text' | 'livedoc';

/** `@所有人` / `@Everyone`. Host and co-host only in the picker. */
export const CHAT_ALL_IDENTITY = '*';

export interface ChatMention {
  identity: string;
  name: string;
  start: number;
  end: number;
}

/** The message this text is replying to. Shown under the current text, not as its own history. */
export interface ChatQuote {
  clientMessageId: string;
  senderName: string;
  preview: string;
  kind?: ChatMessageKind;
}

export interface ChatTextSegment {
  text: string;
  identity?: string;
}

export interface ChatMsg {
  clientMessageId: string;
  senderIdentity: string;
  senderName: string;
  message: string;
  timestamp: number;
  isLocal: boolean;
  kind?: ChatMessageKind;
  attachment?: ChatAttachment;
  mentions?: ChatMention[];
  quote?: ChatQuote;
  /** Local only: the server didn't take it (network / 5xx); the panel offers Retry */
  sendFailed?: boolean;
}

/** The sender's own file share as it goes: shown only to them, under the messages */
export type ChatUploadState =
  | { state: 'uploading'; fileName: string }
  | { state: 'failed'; fileName: string; reason: 'notReady' | 'failed' | 'timeout' };

export interface ChatWireMessage {
  type: 'chat';
  clientMessageId?: string;
  senderIdentity: string;
  senderName: string;
  message: string;
  timestamp: number;
  kind?: ChatMessageKind;
  attachment?: ChatAttachment;
  mentions?: ChatMention[];
  quote?: ChatQuote;
}

interface PersistedChatPayloadV1 {
  v: 1;
  kind: 'livedoc';
  message: string;
  attachment: ChatAttachment;
}

interface PersistedChatPayloadV2 {
  v: 2;
  message: string;
  kind?: ChatMessageKind;
  attachment?: ChatAttachment;
  mentions?: ChatMention[];
  quote?: ChatQuote;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

export function isChatAttachment(value: unknown): value is ChatAttachment {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as Record<string, unknown>;
  return (
    isFiniteNumber(candidate.itemId) &&
    typeof candidate.fileName === 'string' &&
    (candidate.status === 'ready' ||
      candidate.status === 'converting' ||
      candidate.status === 'failed' ||
      candidate.status === 'uploading') &&
    (candidate.attachmentId === undefined || isFiniteNumber(candidate.attachmentId)) &&
    (candidate.livedocInstanceId === undefined || typeof candidate.livedocInstanceId === 'string')
  );
}

export function isChatWireMessage(value: unknown): value is ChatWireMessage {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as Record<string, unknown>;
  if (
    candidate.type !== 'chat' ||
    (candidate.clientMessageId !== undefined && typeof candidate.clientMessageId !== 'string') ||
    typeof candidate.senderIdentity !== 'string' ||
    typeof candidate.senderName !== 'string' ||
    typeof candidate.message !== 'string' ||
    !isFiniteNumber(candidate.timestamp)
  ) {
    return false;
  }
  if (candidate.kind !== undefined && candidate.kind !== 'text' && candidate.kind !== 'livedoc') {
    return false;
  }
  if (candidate.attachment !== undefined && !isChatAttachment(candidate.attachment)) {
    return false;
  }
  return true;
}

export function getChatMessageId(message: ChatWireMessage): string {
  return (
    message.clientMessageId ??
    `legacy:${message.senderIdentity}:${message.timestamp}:${message.message}`
  );
}

/** Keep mentions whose `@name` still sits at start/end inside `message`. */
export function readChatMentions(value: unknown, message: string): ChatMention[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const mentions: ChatMention[] = [];
  for (const item of value) {
    if (typeof item !== 'object' || item === null) continue;
    const row = item as Record<string, unknown>;
    const identity = typeof row.identity === 'string' ? row.identity.trim() : '';
    const name = typeof row.name === 'string' ? row.name.trim() : '';
    const start = row.start;
    const end = row.end;
    if (!identity || identity.length > 191 || !name || name.length > 80) continue;
    if (typeof start !== 'number' || typeof end !== 'number') continue;
    if (!Number.isInteger(start) || !Number.isInteger(end)) continue;
    if (start < 0 || end <= start || end > message.length) continue;
    if (message.slice(start, end) !== `@${name}`) continue;
    mentions.push({ identity, name, start, end });
    if (mentions.length >= 20) break;
  }
  return mentions.length > 0 ? mentions : undefined;
}

export function readChatQuote(value: unknown): ChatQuote | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const row = value as Record<string, unknown>;
  const clientMessageId = typeof row.clientMessageId === 'string' ? row.clientMessageId.trim() : '';
  const senderName = typeof row.senderName === 'string' ? row.senderName.trim() : '';
  const preview = typeof row.preview === 'string' ? row.preview.replace(/\s+/g, ' ').trim().slice(0, 80) : '';
  if (!clientMessageId || clientMessageId.length > 191 || !senderName || senderName.length > 191 || !preview) {
    return undefined;
  }
  const kind = row.kind === 'livedoc' || row.kind === 'text' ? row.kind : undefined;
  return { clientMessageId, senderName, preview, kind };
}

export function wireToChatMsg(
  data: ChatWireMessage,
  localIdentity: string,
): ChatMsg {
  return {
    clientMessageId: getChatMessageId(data),
    senderIdentity: data.senderIdentity,
    senderName: data.senderName,
    message: data.message,
    timestamp: data.timestamp,
    isLocal: data.senderIdentity === localIdentity,
    kind: data.kind === 'livedoc' ? 'livedoc' : data.attachment ? 'livedoc' : 'text',
    attachment: data.attachment,
    mentions: readChatMentions(data.mentions, data.message),
    quote: readChatQuote(data.quote),
  };
}

/** Encode rich chat for DB `content` column (plain text stays plain). */
export function encodeChatContent(input: {
  message: string;
  kind?: ChatMessageKind;
  attachment?: ChatAttachment;
  mentions?: unknown;
  quote?: unknown;
}): string {
  const mentions = readChatMentions(input.mentions, input.message);
  const quote = readChatQuote(input.quote);
  const livedoc = input.kind === 'livedoc' && input.attachment ? input.attachment : undefined;
  if (mentions || quote) {
    const payload: PersistedChatPayloadV2 = {
      v: 2,
      message: input.message,
      kind: livedoc ? 'livedoc' : 'text',
      attachment: livedoc,
      mentions,
      quote,
    };
    return JSON.stringify(payload);
  }
  if (livedoc) {
    const payload: PersistedChatPayloadV1 = {
      v: 1,
      kind: 'livedoc',
      message: input.message,
      attachment: livedoc,
    };
    return JSON.stringify(payload);
  }
  return input.message;
}

/** Decode DB `content` back to message + optional attachment, mentions and quote. */
export function decodeChatContent(content: string): {
  message: string;
  kind?: ChatMessageKind;
  attachment?: ChatAttachment;
  mentions?: ChatMention[];
  quote?: ChatQuote;
} {
  const trimmed = content.trim();
  if (!trimmed.startsWith('{')) {
    return { message: content };
  }
  try {
    const parsed = JSON.parse(trimmed) as Record<string, unknown>;
    if (parsed.v === 2 && typeof parsed.message === 'string') {
      const attachment = isChatAttachment(parsed.attachment) ? parsed.attachment : undefined;
      const kind = parsed.kind === 'livedoc' && attachment ? 'livedoc' : undefined;
      return {
        message: parsed.message,
        kind,
        attachment,
        mentions: readChatMentions(parsed.mentions, parsed.message),
        quote: readChatQuote(parsed.quote),
      };
    }
    if (
      parsed.v === 1 &&
      parsed.kind === 'livedoc' &&
      typeof parsed.message === 'string' &&
      isChatAttachment(parsed.attachment)
    ) {
      return {
        message: parsed.message,
        kind: 'livedoc',
        attachment: parsed.attachment,
      };
    }
  } catch {
    // fall through — treat as plain text
  }
  return { message: content };
}

export type ChatTimeLocale = 'en' | 'zh' | 'ja' | 'ko';

const CHAT_TIME_GAP_MS = 5 * 60 * 1000;

const CHAT_YESTERDAY: Record<ChatTimeLocale, string> = {
  en: 'Yesterday',
  zh: '昨天',
  ja: '昨日',
  ko: '어제',
};

const CHAT_WEEKDAY: Record<ChatTimeLocale, readonly string[]> = {
  en: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
  zh: ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'],
  ja: ['日曜日', '月曜日', '火曜日', '水曜日', '木曜日', '金曜日', '土曜日'],
  ko: ['일요일', '월요일', '화요일', '수요일', '목요일', '금요일', '토요일'],
};

const CHAT_MONTH_EN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function dayStart(ms: number): number {
  const date = new Date(ms);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
}

/**
 * shouldShowChatTime — 微信的间隔：第一条、跨天，或与上一条相隔至少 5 分钟才再写一行时间。
 */
export function shouldShowChatTime(previous: number | null, timestamp: number): boolean {
  if (previous === null || !Number.isFinite(previous) || !Number.isFinite(timestamp)) return true;
  if (timestamp - previous >= CHAT_TIME_GAP_MS) return true;
  const prev = new Date(previous);
  const next = new Date(timestamp);
  return prev.getFullYear() !== next.getFullYear()
    || prev.getMonth() !== next.getMonth()
    || prev.getDate() !== next.getDate();
}

/**
 * formatChatTime — 微信式时间：今天只显示 13:37，昨天、星期和日期按语言补在前面。
 */
export function formatChatTime(timestamp: number, now: number, locale: ChatTimeLocale): string {
  const date = new Date(timestamp);
  const hm = `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
  const diffDays = Math.round((dayStart(now) - dayStart(timestamp)) / 86_400_000);
  if (diffDays <= 0) return hm;
  if (diffDays === 1) return `${CHAT_YESTERDAY[locale]} ${hm}`;
  if (diffDays < 7) return `${CHAT_WEEKDAY[locale][date.getDay()]} ${hm}`;
  const month = date.getMonth() + 1;
  const day = date.getDate();
  const year = date.getFullYear();
  const sameYear = year === new Date(now).getFullYear();
  if (locale === 'en') {
    const label = `${CHAT_MONTH_EN[date.getMonth()]} ${day}`;
    return sameYear ? `${label} ${hm}` : `${label}, ${year} ${hm}`;
  }
  if (locale === 'ko') {
    const label = sameYear ? `${month}월 ${day}일` : `${year}년 ${month}월 ${day}일`;
    return `${label} ${hm}`;
  }
  const label = sameYear ? `${month}月${day}日` : `${year}年${month}月${day}日`;
  return `${label} ${hm}`;
}

export function messageSegments(message: string, mentions?: ChatMention[]): ChatTextSegment[] {
  const valid = readChatMentions(mentions, message);
  if (!valid) return [{ text: message }];
  const parts: ChatTextSegment[] = [];
  let cursor = 0;
  for (const mention of valid) {
    if (mention.start < cursor) continue;
    if (mention.start > cursor) parts.push({ text: message.slice(cursor, mention.start) });
    parts.push({ text: message.slice(mention.start, mention.end), identity: mention.identity });
    cursor = mention.end;
  }
  if (cursor < message.length) parts.push({ text: message.slice(cursor) });
  return parts.length > 0 ? parts : [{ text: message }];
}

export interface ChatLinkPart {
  text: string;
  /** Set when this part is a web address; always http: or https:. */
  href?: string;
}

const CHAT_URL = /\bhttps?:\/\/[^\s<>"]+/gi;
const TRAILING_PUNCTUATION = /[.,;:!?'"’”)\]}>]+$/;

/**
 * Splits plain chat text into text and web links, so links can be clicked.
 * Only http(s) addresses count; punctuation that ends a sentence stays outside the link
 * (a closing bracket stays in when the link opened one, as in Wikipedia addresses).
 */
export function chatLinkParts(text: string): ChatLinkPart[] {
  const parts: ChatLinkPart[] = [];
  let cursor = 0;
  for (const match of text.matchAll(CHAT_URL)) {
    const start = match.index ?? 0;
    let url = match[0];
    let trail = TRAILING_PUNCTUATION.exec(url)?.[0] ?? '';
    while (trail.startsWith(')') && (url.match(/\(/g)?.length ?? 0) > (url.slice(0, url.length - trail.length).match(/\)/g)?.length ?? 0)) {
      trail = trail.slice(1);
    }
    url = url.slice(0, url.length - trail.length);
    if (!/^https?:\/\/[^/?#\s]+/i.test(url)) continue;
    if (start > cursor) parts.push({ text: text.slice(cursor, start) });
    parts.push({ text: url, href: url });
    cursor = start + url.length;
  }
  if (cursor < text.length) parts.push({ text: text.slice(cursor) });
  return parts.length > 0 ? parts : [{ text }];
}

export function quoteFromMessage(msg: Pick<ChatMsg, 'clientMessageId' | 'senderName' | 'message' | 'kind' | 'attachment'>): ChatQuote {
  const raw = msg.kind === 'livedoc' ? msg.attachment?.fileName || msg.message : msg.message;
  const preview = raw.replace(/\s+/g, ' ').trim().slice(0, 80) || msg.senderName;
  return {
    clientMessageId: msg.clientMessageId,
    senderName: msg.senderName,
    preview,
    kind: msg.kind === 'livedoc' ? 'livedoc' : 'text',
  };
}

/** `@` at the caret, only at the start of the text or after whitespace. */
export function mentionTrigger(text: string, caret: number): { start: number; query: string } | null {
  const before = text.slice(0, Math.max(0, caret));
  const at = before.lastIndexOf('@');
  if (at < 0) return null;
  const prev = at === 0 ? '' : before.charAt(at - 1);
  if (prev && !/\s/.test(prev)) return null;
  const query = before.slice(at + 1);
  if (/[\s]/.test(query)) return null;
  return { start: at, query };
}

/** Drop mentions whose token moved or disappeared, and retarget the ones that remain. */
export function syncMentions(text: string, mentions: ChatMention[]): ChatMention[] {
  const used: Array<[number, number]> = [];
  const next: ChatMention[] = [];
  for (const mention of mentions) {
    const token = `@${mention.name}`;
    let from = 0;
    while (from <= text.length) {
      const at = text.indexOf(token, from);
      if (at < 0) break;
      const end = at + token.length;
      const overlaps = used.some(([start, stop]) => at < stop && end > start);
      const boundary = end === text.length || /\s/.test(text.charAt(end));
      if (!overlaps && boundary) {
        used.push([at, end]);
        next.push({ ...mention, start: at, end });
        break;
      }
      from = at + 1;
    }
  }
  return next.sort((a, b) => a.start - b.start);
}

export function mentionBeforeCaret(text: string, caret: number, mentions: ChatMention[]): ChatMention | null {
  return (
    mentions.find((mention) => mention.end === caret && text.slice(mention.start, mention.end) === `@${mention.name}`) ??
    null
  );
}

export function insertMention(
  text: string,
  caret: number,
  atStart: number,
  mention: { identity: string; name: string },
  existing: ChatMention[],
): { text: string; caret: number; mentions: ChatMention[] } {
  const token = `@${mention.name} `;
  const nextText = text.slice(0, atStart) + token + text.slice(caret);
  const delta = token.length - (caret - atStart);
  const added: ChatMention = {
    identity: mention.identity,
    name: mention.name,
    start: atStart,
    end: atStart + mention.name.length + 1,
  };
  const kept = existing
    .filter((item) => item.end <= atStart || item.start >= caret)
    .map((item) =>
      item.start >= caret ? { ...item, start: item.start + delta, end: item.end + delta } : item,
    );
  const mentions = syncMentions(nextText, [...kept, added]);
  return { text: nextText, caret: atStart + token.length, mentions };
}

export function trimChatDraft(
  text: string,
  mentions: ChatMention[],
): { text: string; mentions: ChatMention[] } {
  const leading = text.length - text.trimStart().length;
  const trimmed = text.trim();
  const shifted = mentions
    .map((mention) => ({ ...mention, start: mention.start - leading, end: mention.end - leading }))
    .filter((mention) => mention.start >= 0 && mention.end <= trimmed.length);
  return { text: trimmed, mentions: syncMentions(trimmed, shifted) };
}

export function mentionsLocal(mentions: ChatMention[] | undefined, identity: string): boolean {
  if (!mentions || !identity) return false;
  return mentions.some((mention) => mention.identity === identity || mention.identity === CHAT_ALL_IDENTITY);
}

export function createChatMessageId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export function getLiveDocIframe(): HTMLIFrameElement | null {
  if (typeof document === 'undefined') return null;
  return document.querySelector('iframe[title="LiveDoc"]');
}

export function postToLiveDocIframe(payload: Record<string, unknown>): boolean {
  const iframe = getLiveDocIframe();
  if (!iframe?.contentWindow) return false;
  iframe.contentWindow.postMessage(payload, '*');
  return true;
}

export const CHAT_UPLOAD_RESULT_TYPE = 'Kloud-ChatUploadResult';
export const CHAT_UPLOAD_REQUEST_TYPE = 'Kloud-ChatUploadFile';
export const CHAT_OPEN_DOCUMENT_TYPE = 'Kloud-OpenDocument';
export const CHAT_PING_TYPE = 'Kloud-ChatPing';
export const CHAT_PONG_TYPE = 'Kloud-ChatPong';

/** Merge by id, oldest first. A later copy replaces an earlier one (history wins over a local draft). */
export function mergeChatMessages(current: ChatMsg[], incoming: ChatMsg[]): ChatMsg[] {
  const byId = new Map(current.map((message) => [message.clientMessageId, message]));
  for (const message of incoming) {
    byId.set(message.clientMessageId, message);
  }
  return Array.from(byId.values()).sort((a, b) => a.timestamp - b.timestamp);
}

/** Messages from others that arrive while the chat is closed count as unread. */
export function countNewUnread(current: ChatMsg[], incoming: ChatMsg[]): number {
  const known = new Set(current.map((m) => m.clientMessageId));
  return incoming.filter((m) => !m.isLocal && !known.has(m.clientMessageId)).length;
}

/** Unread messages that @ the local person or everyone. */
export function countNewMentions(current: ChatMsg[], incoming: ChatMsg[], localIdentity: string): number {
  const known = new Set(current.map((m) => m.clientMessageId));
  return incoming.filter(
    (m) => !m.isLocal && !known.has(m.clientMessageId) && mentionsLocal(m.mentions, localIdentity),
  ).length;
}

export function setChatSendFailed(current: ChatMsg[], clientMessageId: string, failed: boolean): ChatMsg[] {
  return current.map((m) => (m.clientMessageId === clientMessageId ? { ...m, sendFailed: failed || undefined } : m));
}
