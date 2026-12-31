import type { RecordingWriting } from '@prisma/client';
import { beforeEach, expect, it, vi } from 'vitest';

const { rows, busy } = vi.hoisted(() => ({ rows: new Map<string, RecordingWriting>(), busy: { id: '' } }));
vi.mock('@/lib/db', () => {
  const idOf = (where: { recordingId_id: { id: string } }) => where.recordingId_id.id;
  const recordingWriting = {
    findUnique: async ({ where }: { where: { recordingId_id: { id: string } } }) => rows.get(idOf(where)) ?? null,
    findMany: async ({ where }: { where: { status: { in: string[] } } }) => [...rows.values()].filter(row => row.minutes > 0 && where.status.in.includes(row.status)),
    create: async ({ data }: { data: RecordingWriting }) => rows.set(data.id, data),
    update: async ({ where, data }: { where: { recordingId_id: { id: string } }; data: Partial<RecordingWriting> }) =>
      rows.set(idOf(where), { ...rows.get(idOf(where))!, ...data }),
    upsert: async ({ create }: { create: RecordingWriting }) => rows.set(create.id, create),
    updateMany: async ({ where, data }: { where: { id: string; content: { equals: unknown } }; data: Partial<RecordingWriting> }) => {
      const row = rows.get(where.id);
      if (!row || busy.id === where.id || JSON.stringify(row.content) !== JSON.stringify(where.content.equals)) return { count: 0 };
      rows.set(row.id, { ...row, ...data });
      return { count: 1 };
    },
  };
  const prisma = { recordingWriting, recording: { findFirst: async () => ({ id: 1 }) },
    $transaction: async (run: (tx: unknown) => unknown) => run({ recordingWriting, $queryRaw: async () => [] }) };
  return { prisma };
});

import { changeCorrections, CORRECTIONS_ID, loadCorrectionState } from './meetingCorrectionStore.server';
import { syncRecording } from './meetingCorrections.server';
import { addCorrections, removeCorrections, type MeetingCorrection } from './meetingCorrections';
import { writingRevision, writingState } from './replayWriting.server';
import { writingInkId } from './writingInk';
import { PRESENTATION_VERSION } from './meetingPresentation';

const sail: MeetingCorrection = { id: 'sail', kind: 'product', before: 'Gross Sale', after: 'GrowSail', by: 'Ann', at: '2026-01-01' };
const row = (id: string, status = 'READY') => ({ id, recordingId: 1, name: 'Gross Sale plan', description: 'About Gross Sale', minutes: 3, voice: 'marin', status,
  startedAt: new Date(0), content: { version: PRESENTATION_VERSION, title: 'Gross Sale plan', language: 'en', type: 'recap',
    slides: [{ kind: 'topic', title: 'Gross Sale', narration: 'Gross Sale is ready.', bullets: [], seconds: 5 }] } }) as unknown as RecordingWriting;
const text = (id: string) => (rows.get(id)!.content as unknown as { slides: { narration: string }[] }).slides[0].narration;
const revision = (id: string) => writingRevision(writingState(rows.get(id)!)!);

beforeEach(() => { rows.clear(); busy.id = ''; rows.set('a', row('a')); rows.set('b', row('b', 'LANGUAGE_OFF')); });

it('corrects ready and switched-off writes, carries drawings over, and undoes exactly', async () => {
  const before = revision('a');
  rows.set(writingInkId('a', before), { ...row(writingInkId('a', before)), minutes: 0, content: { titles: ['Gross Sale'], shapes: [1] } as never });
  const added = await changeCorrections(1, list => ({ list: addCorrections(list, [sail]).list, removed: [] }));
  expect((await syncRecording(1, added)).results).toEqual([{ id: 'a', status: 'done', places: expect.any(Number) }]);
  expect(text('a')).toBe('GrowSail is ready.');
  expect(text('b')).toBe('GrowSail is ready.');
  expect(rows.get('a')!.name).toBe('GrowSail plan');
  expect(rows.get(writingInkId('a', revision('a')))?.content).toEqual({ titles: ['GrowSail'], shapes: [1] });
  expect(rows.get(CORRECTIONS_ID)?.minutes).toBe(0);

  const removed = await changeCorrections(1, list => removeCorrections(list, ['sail']));
  expect(removed.taken.map(item => item.id)).toEqual(['sail']);
  await syncRecording(1, await loadCorrectionState(1));
  expect(text('a')).toBe('Gross Sale is ready.');
  expect(revision('a')).toBe(before);
});

it('reports a write it could not save and leaves it as it was', async () => {
  busy.id = 'a';
  const { results } = await syncRecording(1, { list: [sail], removed: [] });
  expect(results).toEqual([{ id: 'a', status: 'failed', places: 0 }]);
  expect(text('a')).toBe('Gross Sale is ready.');
});
