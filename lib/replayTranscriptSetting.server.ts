import { prisma } from './db';
import { ensureSystemSettingTable } from './systemSettingTable.server';

const key = (recordingId: number) => 'notes_transcript_tab_' + recordingId;
const defaultKey = 'notes_transcript_default';

function missingTable(error: unknown) {
  return error && typeof error === 'object' && 'code' in error && error.code === 'P2021';
}

// This controls the replay tab only. Captions and AI Write still use the transcript.
export async function notesTranscriptEnabled(recordingId: number) {
  const settings = await prisma.systemSetting.findMany({
    where: { key: { in: [key(recordingId), defaultKey] } },
    select: { key: true, value: true },
  }).catch((error: unknown) => {
    if (missingTable(error)) return [];
    throw error;
  });
  const values = new Map(settings.map(row => [row.key, row.value]));
  return (values.get(key(recordingId)) ?? values.get(defaultKey)) === '1';
}

export async function setNotesTranscript(recordingId: number, enabled: boolean) {
  const value = enabled ? '1' : '0';
  const save = () => prisma.systemSetting.upsert({
    where: { key: key(recordingId) },
    create: { key: key(recordingId), value },
    update: { value, modifiedAt: new Date() },
  });
  try {
    await save();
  } catch (error) {
    if (!missingTable(error)) throw error;
    await ensureSystemSettingTable();
    await save();
  }
}
