import { expect, it } from 'vitest';
import {
  timeline,
  joinEvidence,
  evidenceText,
  pageObservation,
  screenElements,
  type Event,
} from './meetingEvidence';
import { parseInkBatch, parseTimedInk } from './shareInk';
import { writingTranscript } from './replayWriting';

const start = Date.UTC(2026, 10, 2);
const at = (sec: number) => new Date(start + sec * 1000);
const chat = (sec: number, content: string) => ({
  sentAt: at(sec),
  senderName: 'Xiaoyu',
  clientMessageId: String(sec),
  content,
});
const pen = { p: [0.2, 0.3, 0.4, 0.5], w: 2, c: '#abc' };
it('synchronizes chat replies, native page text and ink on the uncompressed recording timeline', () => {
  const events = timeline(
    start,
    80,
    [[10, 20]],
    [
      chat(-1, 'before'),
      chat(2, '15 or 30?'),
      chat(12, 'paused'),
      chat(
        22,
        JSON.stringify({
          v: 2,
          message: 'Both',
          quote: { clientMessageId: '2', senderName: 'Xiaoyu', preview: 'original' },
        }),
      ),
      chat(80, 'after'),
    ],
    [
      {
        timestamp: at(3),
        participant: { displayName: 'Host' },
        documentName: 'Spec',
        pageNumber: 4,
        actionType: 'host_view',
        durationSeconds: 30,
        metadata: '{"pageText":"Refresh","other":"private"}',
      },
    ],
    [
      { id: 1, startMs: 1000, endMs: null },
      { id: 2, startMs: 24000, endMs: null },
    ],
    [
      { ...pen, ms: 5000, author: 'Alex' },
      { ...pen, ms: 17000 },
      { ...pen, ms: 21000 },
    ],
  );
  expect(events.filter((e) => e.kind === 'chat')).toMatchObject([
    { sec: 2, text: '15 or 30?' },
    { sec: 22, text: 'Both', replyToSec: 2 },
  ]);
  expect(events.find((e) => e.kind === 'document')).toMatchObject({
    page: 4,
    text: 'Refresh',
    until: 10,
  });
  expect(events.filter((e) => e.kind === 'ink')).toMatchObject([
    { by: 'Alex', shot: 1, box: [0.2, 0.3, 0.4, 0.5] },
    { shot: undefined },
  ]);
  const text = writingTranscript(
    joinEvidence(
      [{ offsetSeconds: 2, speakerName: 'David', content: 'Choose this.', id: 17 }],
      events,
    ),
  );
  expect(text).toContain('[line 17] David: Choose this.');
  expect(text).toContain('Refresh');
  expect(text).not.toMatch(/private|before|paused|after|original/);
});
it('preserves remote author when known, and does not assign old ink to the sharer', () => {
  const [posted] = parseInkBatch({ strokes: [{ ...pen, author: 'Alex', ago: 22 }] });
  const strokes = parseTimedInk({
    strokes: [
      { ...posted, ms: 40 },
      { ...pen, ms: 50 },
    ],
  });
  expect(strokes[0].author).toBe('Alex');
  expect(strokes[1].author).toBeUndefined();
});
it('does not let repeated timestamps trap later events on an earlier speaker', () => {
  const rows = joinEvidence(
    [0, 0, 90].map((offsetSeconds) => ({ offsetSeconds })),
    [{ kind: 'chat', sec: 90, text: 'Late issue' }],
  );
  expect(rows[2].evidence).toHaveLength(1);
});
it('drops malformed boxes and never guesses page numbers', () => {
  const region = { text: 'Refresh', box: [0, 0.2, 0.9, 1], kind: 'control' };
  expect(
    screenElements([
      null,
      region,
      { ...region, box: [1, 0, 0, 1] },
      { ...region, box: [0, 0, 2, 1] },
    ]),
  ).toEqual([region]);
  expect(pageObservation({ title: 'Plan', pageText: 'unscoped text' })?.pageText).toBeUndefined();
  expect(pageObservation({ title: 'Plan', pageText: 'Q4', pageNumber: 1 })).toMatchObject({
    pageText: 'Q4',
    pageNumber: 1,
  });
});
it('keeps evidence from multiple sources even when one screen is larger than the budget', () => {
  const evidence: Event[] = [
    {
      kind: 'screen',
      sec: 0,
      elements: Array(12).fill({ text: 'X'.repeat(230), kind: 'heading', box: [0, 0, 1, 1] }),
    },
    { kind: 'chat', sec: 2, text: 'Important follow-up' },
  ];
  const text = evidenceText([{ offsetSeconds: 0, evidence }], 500);
  expect(text.length).toBeLessThanOrEqual(500);
  expect(text).toContain('Important follow-up');
  expect(text).toContain('heading');
});
it('does not attribute a reply to a future message or a reused ID', () => {
  const reply = JSON.stringify({
    v: 2,
    message: 'Yes',
    quote: { clientMessageId: '3', senderName: 'Xiaoyu', preview: 'question' },
  });
  const events = timeline(
    start,
    60,
    [],
    [
      chat(1, reply),
      chat(3, 'First'),
      { ...chat(4, 'Second'), clientMessageId: '3' },
      chat(5, reply),
    ],
    [],
    [],
    [],
  );
  expect(events.map((e) => e.replyToSec)).toEqual([undefined, undefined, undefined, undefined]);
});
