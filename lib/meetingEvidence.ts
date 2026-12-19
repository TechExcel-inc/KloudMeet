import { decodeChatContent } from './chatProtocol';
import { inkShape, type TimedInk } from './shareInk';

export type Box = [number, number, number, number];
export type ScreenText = { text: string; box: Box; kind: string };
export type Event = {
  sec: number;
  kind: 'chat' | 'document' | 'ink' | 'screen';
  by?: string;
  text?: string;
  replyToSec?: number;
  attachment?: string;
  page?: number;
  until?: number;
  action?: string;
  shot?: number;
  box?: Box;
  elements?: ScreenText[];
};
export type EvidenceLine = { offsetSeconds: number | null; evidence?: Event[] };
type Shot = { id: number; startMs: number; endMs: number | null };
type Chat = { sentAt: Date; senderName: string; clientMessageId: string; content: string };
type DocumentEvent = {
  timestamp: Date;
  documentName: string | null;
  pageNumber: number | null;
  durationSeconds: number | null;
  actionType: string;
  metadata: string | null;
  participant: { displayName: string };
};

export function screenElements(value: unknown): ScreenText[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 24).flatMap((row) => {
    const box = row?.box;
    if (
      !Array.isArray(box) ||
      box.length !== 4 ||
      !box.every((n) => Number.isFinite(n) && n >= 0 && n <= 1) ||
      box[0] >= box[2] ||
      box[1] >= box[3] ||
      typeof row.text !== 'string' ||
      !row.text.trim()
    )
      return [];
    return [
      {
        text: row.text.trim().slice(0, 240),
        box: box as Box,
        kind: ['control', 'heading', 'diagram', 'page', 'text'].includes(row.kind)
          ? row.kind
          : 'text',
      },
    ];
  });
}

export function timeline(
  start: number,
  duration: number,
  pauses: [number, number][],
  chats: Chat[],
  docs: DocumentEvent[],
  shots: Shot[],
  strokes: TimedInk[],
  recordingId?: number,
): Event[] {
  const allowed = (sec: number) =>
    sec >= 0 && sec < duration && !pauses.some(([a, b]) => a <= sec && sec < b);
  const time = (date: Date) => (date.getTime() - start) / 1000;
  const events: Event[] = [];
  const messages = new Map<string, number | undefined>();
  for (const c of chats) {
    const sec = time(c.sentAt);
    if (!allowed(sec)) continue;
    const { message, quote, attachment } = decodeChatContent(c.content);
    events.push({
      kind: 'chat',
      sec,
      by: c.senderName.slice(0, 80),
      text: message.slice(0, 800),
      replyToSec: quote && messages.get(quote.clientMessageId),
      attachment: attachment?.fileName.slice(0, 160),
    });
    // Only link to a unique earlier message in the recording.
    if (c.clientMessageId)
      messages.set(c.clientMessageId, messages.has(c.clientMessageId) ? undefined : sec);
  }
  for (const doc of docs) {
    const sec = time(doc.timestamp);
    if (!allowed(sec)) continue;
    let text: string | undefined;
    try {
      const data = JSON.parse(doc.metadata || '{}');
      if (data?.recordingId != null && recordingId != null && data.recordingId !== recordingId)
        continue;
      if (typeof data?.pageText === 'string') text = data.pageText.slice(0, 1600);
    } catch {
      /* Non-JSON metadata and private document URLs are never sent. */
    }
    const end = doc.durationSeconds ? Math.min(duration, sec + doc.durationSeconds) : undefined;
    events.push({
      kind: 'document',
      sec,
      by: doc.participant.displayName.slice(0, 80),
      action: doc.actionType.slice(0, 80),
      attachment: doc.documentName?.slice(0, 160),
      page: doc.pageNumber ?? undefined,
      text,
      until: end && Math.min(end, ...pauses.filter(([a]) => a > sec).map(([a]) => a)),
    });
  }
  const visible = shots
    .filter((s) => allowed(s.startMs / 1000))
    .sort((a, b) => a.startMs - b.startMs);
  const frames = visible.map((shot, i): Event => {
    const sec = shot.startMs / 1000;
    return {
      kind: 'screen',
      sec,
      shot: shot.id,
      until: Math.min(
        duration,
        (shot.endMs ?? Infinity) / 1000,
        (visible[i + 1]?.startMs ?? Infinity) / 1000,
        ...pauses.filter(([a]) => a > sec).map(([a]) => a),
      ),
    };
  });
  events.push(...frames);
  for (const stroke of strokes) {
    const sec = stroke.ms / 1000;
    if (!allowed(sec)) continue;
    const frame = frames.find((f) => f.sec <= sec && sec < f.until!);
    const { form, box } = inkShape(stroke);
    events.push({ kind: 'ink', sec, shot: frame?.shot, by: stroke.author, action: form, box });
  }
  return events.sort((a, b) => a.sec - b.sec);
}

// Link by time without converting chat or a visual inference into a speaker's words.
export function joinEvidence<T extends EvidenceLine>(
  lines: T[],
  events: Event[],
): (T & EvidenceLine)[] {
  const result = lines.map((line) => ({ ...line, evidence: [] as Event[] }));
  const timed = result
    .filter((line) => line.offsetSeconds != null)
    .sort((a, b) => a.offsetSeconds! - b.offsetSeconds!);
  let index = 0;
  for (const event of events) {
    while (
      index + 1 < timed.length &&
      Math.abs(timed[index + 1].offsetSeconds! - event.sec) <=
        Math.abs(timed[index].offsetSeconds! - event.sec)
    )
      index++;
    const line = timed[index] ?? result[0];
    if (line) line.evidence.push(event);
  }
  return result;
}

export function sample<T>(items: T[], count: number) {
  if (items.length <= count) return items;
  if (count < 2) return items.slice(0, count);
  return Array.from(
    { length: count },
    (_, i) => items[Math.round((i * (items.length - 1)) / (count - 1))],
  );
}

export function evidenceText(lines: EvidenceLine[], limit: number) {
  const events = lines.flatMap((line) => line.evidence ?? []).sort((a, b) => a.sec - b.sec);
  if (!events.length) return '';
  // Allocate space across sources first, then spend unused space on detail.
  // Keep complete JSON records so geometry, times and attribution stay together.
  const sources = (['chat', 'ink', 'document', 'screen'] as const)
    .map((kind) => events.filter((event) => event.kind === kind))
    .filter((group) => group.length);
  const rows: { sec: number; data: string }[] = [];
  let remaining = limit;
  for (const [i, group] of sources.entries()) {
    const share = Math.floor(remaining / (sources.length - i));
    const chosen = sample(
      group,
      Math.max(1, Math.floor(share / (group[0].kind === 'screen' ? 750 : 240))),
    );
    let available = share;
    for (const [index, event] of chosen.entries()) {
      const size = Math.floor(available / (chosen.length - index)) - 1;
      const row = { ...event, elements: event.elements?.slice() };
      let data = JSON.stringify(row);
      while (data.length > size && row.elements && row.elements.length > 1) {
        row.elements.pop();
        data = JSON.stringify(row);
      }
      if (data.length > size && row.elements?.length) {
        const first = row.elements[0];
        row.elements = [
          {
            ...first,
            text: first.text.slice(0, Math.max(0, first.text.length + size - data.length)),
          },
        ];
        data = JSON.stringify(row);
      }
      if (data.length > size && row.text) {
        row.text = row.text.slice(0, Math.max(0, row.text.length + size - data.length));
        data = JSON.stringify(row);
      }
      if (data.length > size) continue;
      rows.push({ sec: event.sec, data });
      available -= data.length + 1;
      remaining -= data.length + 1;
    }
  }
  return rows
    .sort((a, b) => a.sec - b.sec)
    .map((row) => row.data)
    .join('\n');
}

/** Include a screen that began before the chosen passage and replies to its messages. */
export function topicEvidence<T extends EvidenceLine & { id: number }>(
  lines: T[],
  ids: Set<number>,
) {
  const chosen = lines
    .filter((line) => ids.has(line.id))
    .map((line) => ({ ...line, evidence: [...(line.evidence ?? [])] }));
  if (!chosen.length) return chosen;
  const included = new Set(chosen.flatMap((line) => line.evidence));
  const times = new Set([...included].filter((row) => row.kind === 'chat').map((row) => row.sec));
  const related = new Set(
    [...included].flatMap((row) => (row.replyToSec == null ? [] : [row.replyToSec])),
  );
  const frames = new Set([...included].flatMap((row) => (row.shot == null ? [] : [row.shot])));
  for (const line of lines)
    for (const event of line.evidence ?? []) {
      if (included.has(event)) continue;
      if (
        (event.kind === 'chat' &&
          (related.has(event.sec) || (event.replyToSec != null && times.has(event.replyToSec)))) ||
        (event.kind === 'screen' && event.shot != null && frames.has(event.shot)) ||
        (event.until != null &&
          chosen.some(
            (l) =>
              l.offsetSeconds != null &&
              l.offsetSeconds >= event.sec &&
              l.offsetSeconds < event.until!,
          ))
      ) {
        chosen[0].evidence.push(event);
      }
    }
  return chosen;
}

/** Accept only the active document's supplied page. Never infer a page from unrelated captions. */
export function pageObservation(value: unknown) {
  if (!value || typeof value !== 'object') return null;
  const { title, pageNumber, pageText } = value as Record<string, unknown>;
  if (typeof title !== 'string' || !title.trim()) return null;
  const page =
    typeof pageNumber === 'number' &&
    Number.isSafeInteger(pageNumber) &&
    pageNumber >= 1 &&
    pageNumber <= 100000
      ? pageNumber
      : undefined;
  return {
    title: title.trim().slice(0, 160),
    pageNumber: page,
    pageText: page && typeof pageText === 'string' ? pageText.trim().slice(0, 1600) : undefined,
  };
}
