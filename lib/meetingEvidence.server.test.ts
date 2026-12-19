import { it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { Recording } from '@prisma/client';
import { withMeetingEvidence, readMeetingScreens } from './meetingEvidence.server';
import { topicEvidence, type EvidenceLine } from './meetingEvidence';
import { writingTranscript } from './replayWriting';
const mocks = vi.hoisted(() => ({
  access: vi.fn(),
  chats: vi.fn(),
  documents: vi.fn(),
  shots: vi.fn(),
  ink: vi.fn(),
  vision: vi.fn(),
  send: vi.fn(),
  destroy: vi.fn(),
}));
vi.mock('./db', () => ({
  prisma: {
    meeting: { findFirst: mocks.access },
    meetingChatMessage: { findMany: mocks.chats },
    meetLiveDocActivity: { findMany: mocks.documents },
  },
}));
vi.mock('./writingDocument.server', () => ({ loadWritingShots: mocks.shots }));
vi.mock('./writingMarks.server', () => ({ loadWritingInk: mocks.ink, askVision: mocks.vision }));
vi.mock('./objectStore', () => ({
  storeClient: () => ({ send: mocks.send, destroy: mocks.destroy }),
}));
const recording = {
  id: 42,
  meetingId: 3,
  mediaStartedAt: new Date(0),
  durationSeconds: 90,
  pauseSpans: [],
} as unknown as Recording;
const speech = [0, 30, 60].map((offsetSeconds, id) => ({
  id,
  offsetSeconds,
  content: 'Choose this',
  speakerName: 'David',
}));
beforeEach(() => {
  vi.stubEnv('OPENAI_API_KEY', 'mock');
  vi.stubEnv('S3_BUCKET', 'mock');
  mocks.access.mockResolvedValue({ id: 3 });
  mocks.chats.mockResolvedValue([
    { clientMessageId: 'x', content: '15 or 30?', senderName: 'Alex', sentAt: new Date(29000) },
  ]);
  mocks.documents.mockResolvedValue([]);
  mocks.shots.mockResolvedValue([
    { id: 1, key: '1', storageKey: 'private', startMs: 1000, endMs: 52000 },
  ]);
  mocks.ink.mockResolvedValue([
    { author: 'Alex', ms: 29500, c: '#abc', w: 1, p: [0.1, 0.2, 0.5, 0.6] },
  ]);
  mocks.send.mockResolvedValue({
    Body: { transformToByteArray: async () => new Uint8Array([1, 2]) },
  });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});
it('joins a prior screen, current chat and ink without including unrelated speech or invented screenshot IDs', async () => {
  const lines = await withMeetingEvidence(recording, 12, speech);
  const chosen = topicEvidence(lines, new Set([1]));
  mocks.vision.mockResolvedValue({
    raw: {
      screens: [
        { shot: 1, elements: [{ kind: 'control', text: 'Refresh', box: [0.2, 0.3, 0.4, 0.5] }] },
        { shot: 4, elements: [{ text: 'Invented', box: [0, 0, 1, 1] }] },
      ],
    },
  });
  await readMeetingScreens(recording, chosen);
  const prompt = writingTranscript(chosen);
  expect(prompt).toContain('Refresh');
  expect(prompt).toContain('15 or 30?');
  expect(prompt).toContain('"kind":"ink"');
  expect(prompt).not.toMatch(/Invented|private|line 0|line 2/);
  expect(mocks.destroy).toHaveBeenCalledOnce();
  expect(mocks.chats).toHaveBeenCalledWith(
    expect.objectContaining({
      where: { meetingId: 3, sentAt: { gte: new Date(0), lt: new Date(90000) } },
    }),
  );
});
it('does not load chat or native document activity for a recording manager without meeting access', async () => {
  mocks.access.mockResolvedValue(null);
  await withMeetingEvidence(recording, 12, speech);
  expect(mocks.chats).not.toHaveBeenCalled();
  expect(mocks.documents).not.toHaveBeenCalled();
});
it('prioritizes annotated frames, limits vision calls and survives missing images', async () => {
  const rows = Array.from({ length: 20 }, (_, i) => ({
    id: 100 + i,
    key: String(100 + i),
    storageKey: 'k' + i,
    startMs: 1000 * i,
    endMs: 1000 * (i + 1),
  }));
  mocks.shots.mockResolvedValue(rows);
  mocks.ink.mockResolvedValue([{ ms: 7500, c: '#abc', w: 1, p: [0, 0, 1, 1] }]);
  mocks.send.mockRejectedValue(Error('missing'));
  const lines: EvidenceLine[] = await withMeetingEvidence(recording, 12, speech);
  await readMeetingScreens(recording, lines);
  expect(mocks.send).toHaveBeenCalledTimes(4);
  expect(mocks.send.mock.calls.some(([cmd]) => cmd.input.Key === 'k7')).toBe(true);
  expect(mocks.vision).not.toHaveBeenCalled();
  expect(lines[0].evidence?.some((row) => row.kind === 'ink')).toBe(true);
  mocks.send.mockClear();
  await readMeetingScreens(recording, lines, true);
  expect(mocks.send).toHaveBeenCalledTimes(12);
});
