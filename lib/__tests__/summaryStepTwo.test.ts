import { expect, test, vi } from 'vitest';
import type { RecordingWriting } from '@prisma/client';

vi.mock('@/lib/db', () => ({ prisma: {} }));

import { buildReplayWriting, isWritingId } from '../replayWriting';
import { actionDetails, writingDocument, writingMarkdown } from '../writingDocument';
import { isWritingVersionRow, latestWritingVersions } from '../writingVersions.server';
import { automaticSummaryId } from '../autoSummary.server';

const lines = [
  { id: 1, speakerKey: 'member:1', verifiedAttendee: true, speakerName: 'Ying', content: 'I will set up the topic document this week.', offsetSeconds: 95 },
  { id: 2, speakerKey: 'member:2', verifiedAttendee: true, speakerName: 'Will', content: 'Gather good examples.', offsetSeconds: 300 },
];

test('a summary keeps each to-do with its owner, due date and the time it was taken on', () => {
  const write = buildReplayWriting({
    sections: [{ title: 'Plan', text: 'Ship the content plan.', sourceLineIds: ['L1'] }],
    actions: [
      { task: 'Set up the topic document', ownerKey: 'member:1', due: 'this week', lineId: 'L1' },
      { task: 'Collect examples', ownerKey: 'member:9', due: null, lineId: 'L2' },
      { task: 'Invented task', ownerKey: 'member:2', due: 'Friday', lineId: 'L77' },
      { task: 'Set up the topic document', ownerKey: 'member:1', due: 'this week', lineId: 'L1' },
    ],
  }, lines, 'Meeting', true, 'en');
  expect(write?.actions).toEqual([
    { text: 'Set up the topic document', owner: 'Ying', due: 'this week', sec: 95 },
    { text: 'Collect examples', owner: null, due: null, sec: 300 },
  ]);
  const doc = writingDocument({ name: 'Summary', type: 'brief' }, write!, []);
  expect(doc.actions).toHaveLength(2);
  expect(actionDetails(doc.actions![0])).toBe('Ying · this week · 1:35');
  expect(writingMarkdown(doc, () => undefined)).toContain('- [ ] Set up the topic document — Ying · this week · 1:35');
});

test('a write without to-dos has none', () => {
  const write = buildReplayWriting({ sections: [{ title: 'Plan', text: 'Talked.', sourceLineIds: ['L1'] }] }, lines, 'Meeting', true, 'en');
  expect(write?.actions).toBeUndefined();
  expect(writingDocument({}, write!, []).actions).toEqual([]);
});

function row(id: string, status: string, content: unknown): RecordingWriting {
  return { recordingId: 7, id, minutes: 3, name: null, description: null, voice: 'marin', status, content: content as RecordingWriting['content'], startedAt: new Date(0) };
}

test('each write knows its latest kept version, with the document only while it is being rewritten', () => {
  const presentation = { version: 1, title: 'Old', language: 'en', speakers: [], meetingSeconds: 0,
    slides: [{ kind: 'topic', title: 'A', narration: 'B', bullets: [], seconds: 4 }] };
  const snapshot = (at: string, versionOf = 'w1') => ({ versionOf, versionReason: 'regenerate', versionAt: at,
    snapshot: { name: 'Old', description: null, voice: 'marin', minutes: 3, content: presentation } });
  const rows = [
    row('w1', 'GENERATING', {}),
    row('v-old', 'SUPERSEDED', snapshot('2026-12-01T00:00:00.000Z')),
    row('v-new', 'SUPERSEDED', snapshot('2026-12-31T00:00:00.000Z')),
    row('backup', 'SUPERSEDED', presentation),
    row('v-other', 'SUPERSEDED', snapshot('2026-12-30T00:00:00.000Z', 'w2')),
  ];
  expect(isWritingVersionRow(rows[1])).toBe(true);
  expect(isWritingVersionRow(rows[3])).toBe(false);
  const versions = latestWritingVersions(rows, new Set(['w1']));
  expect(versions.get('w1')?.id).toBe('v-new');
  expect(versions.get('w1')?.presentation?.title).toBe('Old');
  expect(versions.get('w2')).toEqual({ id: 'v-other', at: '2026-12-30T00:00:00.000Z', reason: 'regenerate' });
});

test('the automatic summary has one valid write id per recording', () => {
  expect(isWritingId(automaticSummaryId(42))).toBe(true);
  expect(automaticSummaryId(42)).toBe(automaticSummaryId(42));
  expect(automaticSummaryId(42)).not.toBe(automaticSummaryId(43));
});

test('a translated summary keeps its to-dos, translated, or none at all', async () => {
  const { localizeActions } = await import('../localizedReplay');
  const actions = [{ text: 'Set up the topic document', owner: 'Ying', due: 'this week', sec: 95 }];
  const good = async () => ({ raw: { actions: [{ task: 'Create the topic document', due: 'by Friday' }] } });
  expect(await localizeActions(actions, 'English', 'en', good)).toEqual([{ text: 'Create the topic document', owner: 'Ying', due: 'by Friday', sec: 95 }]);
  const short = async () => ({ raw: { actions: [] } });
  expect(await localizeActions(actions, 'English', 'en', short)).toBeUndefined();
  expect(await localizeActions(undefined, 'English', 'en', good)).toBeUndefined();
});
