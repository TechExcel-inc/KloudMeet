import { randomUUID } from 'node:crypto';
import { after, type NextRequest } from 'next/server';
import { prisma } from '@/lib/db';
import { apiJson, runWithLocale } from '@/lib/apiMsg';
import { checkAiSummaryQuota } from '@/lib/billing/limits';
import { talkAboutEdits, groundCorrection } from '@/lib/editTalk.server';
import { readTalkMessages, readTalkPlan, type ListedCorrection } from '@/lib/editTalk';
import { callSummaryAI } from '@/lib/meetingSummaryServer';
import { addCorrections, CORRECTION_LIMIT, correctionForms, readCorrection, removeCorrections, replaceForms, shownNames, type MeetingCorrection } from '@/lib/meetingCorrections';
import { changeCorrections, loadCorrectionState, type CorrectionState } from '@/lib/meetingCorrectionStore.server';
import { correctableRows, correctMeetingTitle, editableRecordings, refreshVoices, renameMeeting, syncMeeting } from '@/lib/meetingCorrections.server';
import { isRecordingResponse, loadWritingEditor } from '@/lib/recordingShare';
import { editWritingSuggestion, loadWritings, loadWritingTranscript } from '@/lib/replayWriting.server';
import { isWritingId, WRITING_DESCRIPTION_LIMIT, WRITING_NAME_LIMIT } from '@/lib/replayWriting';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 120;

/*
 * Board 35: Edit is a conversation with the AI about what it got wrong in one meeting.
 *   GET                       the meeting's corrections
 *   POST { action: 'talk' }   one turn of the conversation; proposes, never changes anything
 *   POST { action: 'apply' }  adds confirmed corrections and corrects every AI Write of the meeting
 *   POST { action: 'undo' }   takes corrections back
 *   POST { action: 'retry' }  corrects the writes that could not be saved
 *   POST { action: 'plan' }   saves the new name and instructions of a suggested AI Write
 *   POST { action: 'rename' } renames the meeting
 */

const headers = { 'Cache-Control': 'no-store' };
type Params = { params: Promise<{ id: string }> };

const listed = (list: readonly MeetingCorrection[]): ListedCorrection[] =>
  list.map(({ id, kind, before, after: right, also, personKey, onlyPerson, by, at }) => ({ id, kind, before, after: right, also, personKey, onlyPerson, by, at }));

export async function GET(req: NextRequest, { params }: Params) {
  return runWithLocale(req, async () => {
    const loaded = await loadWritingEditor(req, (await params).id);
    if (isRecordingResponse(loaded)) return loaded;
    return apiJson({ corrections: listed((await loadCorrectionState(loaded.recording.meetingId)).list) }, { headers });
  });
}

export async function POST(req: NextRequest, { params }: Params) {
  return runWithLocale(req, async () => {
    const loaded = await loadWritingEditor(req, (await params).id);
    if (isRecordingResponse(loaded)) return loaded;
    const { recording, memberId, canManage } = loaded;
    if (recording.status !== 'READY') return apiJson({ error: 'Recording is not ready' }, { status: 409, headers });
    const body = await req.json().catch(() => null);
    const { meetingId } = recording;
    const meeting = () => prisma.meeting.findUnique({ where: { id: meetingId }, select: { title: true, _count: { select: { recordings: true } } } });

    /** Corrects the writes and says what happened to each. The voice is made after the answer is sent. */
    const settle = async (state: CorrectionState) => {
      const { results, changed } = await syncMeeting(await editableRecordings(recording, memberId), state);
      if (changed.length) after(() => refreshVoices(meetingId, changed));
      const title = await meeting();
      return apiJson({ writings: await loadWritings(recording.id), corrections: listed(state.list), names: shownNames(state.list), results,
        ...(title && title._count.recordings === 1 ? { meetingTitle: title.title } : {}) }, { headers });
    };

    try {
      if (body?.action === 'talk') {
        const messages = readTalkMessages(body.messages);
        if (!messages) return apiJson({ error: 'Invalid message' }, { status: 400, headers });
        const quota = await checkAiSummaryQuota(memberId);
        if (quota) return quota;
        const [lines, rows, state, info] = await Promise.all([
          loadWritingTranscript(recording, memberId), correctableRows(recording.id), loadCorrectionState(meetingId), meeting(),
        ]);
        const plan = readTalkPlan(body.plan);
        const uncertain = (Array.isArray(body.uncertain) ? body.uncertain : [])
          .filter((term: unknown): term is string => typeof term === 'string').map((term: string) => term.slice(0, 160)).slice(0, 20);
        try {
          return apiJson(await talkAboutEdits({ messages, lines, rows: rows.filter(row => row.status === 'READY'), state, uncertain, plan,
            meetingTitle: info?.title ?? null, canRename: canManage && info?._count.recordings === 1 }, callSummaryAI), { headers });
        } catch (error) {
          console.warn('[edit with ai] No reply', error instanceof Error ? error.name : 'Unknown');
          return apiJson({ code: 'AI_UNAVAILABLE', error: 'AI cannot reply right now' }, { status: 502, headers });
        }
      }

      if (body?.action === 'apply') {
        const wanted = (Array.isArray(body.corrections) ? body.corrections : []).slice(0, 12).flatMap((item: unknown) => readCorrection(item) ?? []);
        if (!wanted.length) return apiJson({ error: 'Invalid correction' }, { status: 400, headers });
        const [lines, rows, state, member] = await Promise.all([
          loadWritingTranscript(recording, memberId), correctableRows(recording.id), loadCorrectionState(meetingId),
          prisma.teamMember.findUnique({ where: { id: memberId }, select: { fullName: true, username: true } }),
        ]);
        if (state.list.length + wanted.length > CORRECTION_LIMIT) return apiJson({ error: 'This meeting has too many corrections' }, { status: 409, headers });
        const grounded = wanted.flatMap((item: Parameters<typeof groundCorrection>[0]) => groundCorrection(item, lines, rows, state.list) ?? []);
        if (!grounded.length) return apiJson({ code: 'NOT_FOUND', error: 'Not found in this meeting' }, { status: 422, headers });
        const by = member?.fullName?.trim() || member?.username || '';
        const at = new Date().toISOString();
        const added: MeetingCorrection[] = grounded.map((item: Parameters<typeof groundCorrection>[0]) => ({ ...item, id: randomUUID(), by, at }));
        if (canManage && (await meeting())?._count.recordings === 1) {
          for (const item of added) {
            if (item.kind === 'fact' || item.onlyPerson) continue;
            const renamed = await correctMeetingTitle(meetingId, title => replaceForms(title, correctionForms(item), item.after).text);
            if (renamed) item.meetingTitle = renamed;
          }
        }
        const next = await changeCorrections(meetingId, list => {
          const { list: all, replaced } = addCorrections(list, added);
          return { list: all, removed: replaced };
        });
        const response = await settle(next);
        const data = await response.json();
        return apiJson({ ...data, added: added.map(item => item.id), replaced: next.taken.map(item => item.id) }, { headers });
      }

      if (body?.action === 'undo') {
        const ids = (Array.isArray(body.ids) ? body.ids : []).filter((id: unknown): id is string => typeof id === 'string').slice(0, CORRECTION_LIMIT);
        if (!ids.length) return apiJson({ error: 'Invalid correction' }, { status: 400, headers });
        // Undoing a correction that took an earlier one's place brings the earlier one back.
        const restore = new Set((Array.isArray(body.restore) ? body.restore : []).filter((id: unknown) => typeof id === 'string'));
        const next = await changeCorrections(meetingId, (list, removed) => {
          const left = removeCorrections(list, ids);
          return { list: [...left.list, ...removed.filter(item => restore.has(item.id) && !left.list.some(({ id }) => id === item.id))], removed: left.removed };
        });
        // The meeting's title goes back too, unless someone has renamed it since.
        if (canManage) for (const item of [...next.taken].reverse()) {
          if (item.meetingTitle) await renameMeeting(meetingId, item.meetingTitle.to, item.meetingTitle.from);
        }
        return await settle(next);
      }

      if (body?.action === 'retry') return await settle(await loadCorrectionState(meetingId));

      if (body?.action === 'plan') {
        const name = typeof body.name === 'string' ? body.name.trim() : '';
        const description = typeof body.description === 'string' ? body.description.trim() : '';
        if (!isWritingId(body.id) || !name || name.length > WRITING_NAME_LIMIT || !description || description.length > WRITING_DESCRIPTION_LIMIT) {
          return apiJson({ error: 'Invalid AI Write settings' }, { status: 400, headers });
        }
        // A finished write offered again is not on the saved list. Its new wording is only used for the next version.
        return apiJson({ saved: await editWritingSuggestion(recording.id, body.id, { name, description }) }, { headers });
      }

      if (body?.action === 'rename') {
        const info = await meeting();
        if (!canManage || info?._count.recordings !== 1) return apiJson({ error: 'You cannot rename this meeting' }, { status: 403, headers });
        const to = typeof body.title === 'string' ? body.title.trim() : '';
        if (!to || to.length > 200) return apiJson({ error: 'Invalid title' }, { status: 400, headers });
        const renamed = await renameMeeting(meetingId, info.title, to);
        if (!renamed && info.title !== to) return apiJson({ error: 'The meeting title changed. Try again.' }, { status: 409, headers });
        return apiJson({ meetingTitle: to, previous: info.title }, { headers });
      }
      return apiJson({ error: 'Unknown action' }, { status: 400, headers });
    } catch (error) {
      console.warn('[edit with ai] Failed', error instanceof Error ? error.name : 'Unknown');
      return apiJson({ error: 'Could not save the correction' }, { status: 500, headers });
    }
  });
}
