import { setNotesTranscript } from '@/lib/replayTranscriptSetting.server';
import { recordingModeOf } from '@/lib/recordingControls';
import { NextRequest } from 'next/server';
import { prisma } from '@/lib/db';
import {
  isRecordingResponse,
  loadManagedRecording,
} from '@/lib/recordingShare';
import { apiJson, runWithLocale } from '@/lib/apiMsg';

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  return runWithLocale(req, async () => {
  try {
    const { id } = await params;
    const loaded = await loadManagedRecording(req, id);
    if (isRecordingResponse(loaded)) return loaded;

    const body = await req.json().catch(() => null);
    if (body?.action === 'transcript-tab') {
      if (recordingModeOf(loaded.recording.mode) !== 'ai_notes' || typeof body.enabled !== 'boolean') {
        return apiJson({ error: 'Invalid transcript setting' }, { status: 400 });
      }
      await setNotesTranscript(loaded.recording.id, body.enabled);
      return apiJson({ transcriptTab: body.enabled });
    }
    if (body?.action === 'edit-meeting') {
      const title = typeof body.title === 'string' ? body.title.trim() : '';
      const description = typeof body.description === 'string' ? body.description.trim() : null;
      if (!title || title.length > 191 || description === null || description.length > 191) {
        return apiJson({ error: 'Invalid meeting name or description' }, { status: 400 });
      }
      const meeting = await prisma.meeting.update({
        where: { id: loaded.recording.meetingId },
        data: { title, description: description || null, modifiedAt: new Date() },
        select: { title: true, description: true },
      });
      return apiJson(meeting);
    }

    return apiJson({ error: 'Invalid recording action' }, { status: 400 });
  } catch (error: unknown) {
    console.error('[recordings PATCH]', error);
    return apiJson({ error: 'Internal server error' }, { status: 500 });
  }

  });
}
