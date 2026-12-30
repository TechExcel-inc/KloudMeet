import { afterEach, expect, it, vi } from 'vitest';
import { notesTranscriptEnabled, setNotesTranscript } from '../replayTranscriptSetting.server';
const settings = vi.hoisted(() => ({ findMany: vi.fn(), upsert: vi.fn() }));
vi.mock('../db', () => ({ prisma: { systemSetting: settings } }));
afterEach(() => { vi.resetAllMocks(); });

it('uses the system default unless a recording manager has chosen a value', async () => {
  settings.findMany.mockResolvedValue([]);
  expect(await notesTranscriptEnabled(1)).toBe(false);
  settings.findMany.mockResolvedValueOnce([{ key: 'notes_transcript_tab_1', value: '1' }]);
  expect(await notesTranscriptEnabled(1)).toBe(true);
  const system = { key: 'notes_transcript_default', value: '1' };
  settings.findMany.mockResolvedValue([system]);
  expect(await notesTranscriptEnabled(2)).toBe(true);
  settings.findMany.mockResolvedValueOnce([system, { key: 'notes_transcript_tab_2', value: '0' }]);
  expect(await notesTranscriptEnabled(2)).toBe(false);
});
it('persists only a recording-scoped tab preference', async () => {
  await setNotesTranscript(42, true);
  expect(settings.upsert).toHaveBeenCalledWith(expect.objectContaining({
    where: { key: 'notes_transcript_tab_42' }, create: { key: 'notes_transcript_tab_42', value: '1' },
  }));
});
