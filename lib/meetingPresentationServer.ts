/**
 * Making and storing a meeting's AI presentation (lib/meetingPresentation.ts).
 *
 * It is made as soon as an AI Notes session ends (lib/liveNotesServer.ts finishLiveNotes), so it
 * is ready when someone opens the replay. Opening a replay that has none starts it too (the
 * server may have restarted in between), and the host can ask for it again.
 *
 * One generation per meeting at a time: a MeetingPresentation row in GENERATING is the claim.
 * The claim carries its start time, and every later write checks it, so an abandoned or
 * superseded run can't overwrite a newer one.
 */
import { recordingTranscriptWhere, segmentLines } from '@/lib/recordingTranscript';
import { draftSummary, normalizeSummary } from '@/lib/meetingSummary';
import { NextResponse } from 'next/server';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/db';
import { checkAiSummaryQuota } from '@/lib/billing/limits';
import { meterAiSummary, meterSafely } from '@/lib/billing/usage';
import {
  buildPresentation,
  buildPresentationPrompt,
  NO_PRESENTATION,
  PRESENTATION_SYSTEM_PROMPT,
  readPresentation,
  type PresentationState,
} from '@/lib/meetingPresentation';
import { callSummaryAI, loadStoredSummary, writeMeetingSummary } from '@/lib/meetingSummaryServer';

/** A generation still running after this long was abandoned (the process stopped). */
export const PRESENTATION_STALE_MS = 10 * 60 * 1000;
/** After a session ends, wait for its last sentences and speaker names before reading it. */
export const PRESENTATION_SETTLE_MS = 8000;
/** Fewer lines than this is not a meeting to present. */
const MIN_LINES = 3;

export interface PresentationRequest {
  /** Make it again even when one is ready */
  force?: boolean;
  /** Whose AI summary allowance pays if the meeting has no summary yet */
  memberId?: number | null;
  delayMs?: number;
  recordingId?: number;
}

const timers = new Map<string, ReturnType<typeof setTimeout>>();

/**
 * schedulePresentation — makes a meeting's presentation in the background
 *
 * Returns at once. Asking again for the same meeting before it starts replaces the earlier ask.
 */
export function schedulePresentation(meetingId: number, request: PresentationRequest = {}): void {
  const key = request.recordingId ? 'recording:' + request.recordingId : 'meeting:' + meetingId;
  const pending = timers.get(key);
  if (pending) clearTimeout(pending);
  const timer = setTimeout(() => {
    timers.delete(key);
    void ensureMeetingPresentation(meetingId, request).catch((err: unknown) =>
      console.error('[presentation] generation failed', meetingId, err),
    );
  }, request.delayMs ?? 0);
  // A pending presentation must not keep a finished script or test run alive.
  timer.unref?.();
  timers.set(key, timer);
}

function stateOf(row: { status: string; content: Prisma.JsonValue | null; startedAt: Date } | null): PresentationState {
  if (!row) return NO_PRESENTATION;
  if (row.status === 'READY') {
    const content = readPresentation(row.content);
    return content ? { status: 'READY', content } : { status: 'FAILED', content: null };
  }
  if (row.status === 'GENERATING') {
    const stale = Date.now() - row.startedAt.getTime() > PRESENTATION_STALE_MS;
    return { status: stale ? 'FAILED' : 'GENERATING', content: null };
  }
  return { status: 'FAILED', content: null };
}

/**
 * loadPresentation — what the replay page shows for a meeting
 *
 * Never throws: until prisma/add_meeting_presentation.sql has been run there is simply none.
 */
export async function loadPresentation(meetingId: number): Promise<PresentationState> {
  try {
    return stateOf(await prisma.meetingPresentation.findUnique({ where: { meetingId } }));
  } catch (err) {
    console.warn('[presentation] could not be read', meetingId, err);
    return NO_PRESENTATION;
  }
}

// Zero-minute system rows are excluded from the AI Write list. Use the existing
// per-recording key so two segments can finish and regenerate independently.
function segmentKey(recordingId: number) {
  return { recordingId, id: 'segment-presentation' };
}

export async function loadSegmentPresentation(recordingId: number): Promise<PresentationState> {
  return stateOf(await prisma.recordingWriting.findUnique({
    where: { recordingId_id: segmentKey(recordingId) },
  }));
}

async function claimSegment(recordingId: number, force: boolean) {
  const key = segmentKey(recordingId);
  const row = await prisma.recordingWriting.findUnique({ where: { recordingId_id: key } });
  const state = stateOf(row);
  if (state.status === 'GENERATING' || (!force && state.status === 'READY')) return null;
  const startedAt = new Date();
  const data = { status: 'GENERATING', startedAt };
  if (row) {
    const claimed = await prisma.recordingWriting.updateMany({
      where: { ...key, status: row.status, startedAt: row.startedAt }, data,
    });
    return claimed.count ? startedAt : null;
  }
  try {
    await prisma.recordingWriting.create({ data: { ...key, ...data, minutes: 0 } });
    return startedAt;
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') return null;
    throw error;
  }
}

/** Claims the meeting's generation; null when one is ready or already running. */
async function claim(meetingId: number, force: boolean): Promise<Date | null> {
  const claimedAt = new Date();
  const existing = await prisma.meetingPresentation.findUnique({ where: { meetingId } });
  if (!existing) {
    try {
      await prisma.meetingPresentation.create({ data: { meetingId, status: 'GENERATING', startedAt: claimedAt } });
      return claimedAt;
    } catch (err) {
      // Someone else created it in the same moment.
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') return null;
      throw err;
    }
  }
  const running = existing.status === 'GENERATING'
    && claimedAt.getTime() - existing.startedAt.getTime() <= PRESENTATION_STALE_MS;
  if (running) return null;
  if (existing.status === 'READY' && !force && readPresentation(existing.content)) return null;
  const taken = await prisma.meetingPresentation.updateMany({
    where: { meetingId, startedAt: existing.startedAt, status: existing.status },
    // The presentation showing now stays until the new one replaces it.
    data: { status: 'GENERATING', startedAt: claimedAt, error: null },
  });
  return taken.count > 0 ? claimedAt : null;
}

/**
 * ensureMeetingPresentation — makes the meeting's presentation unless one is ready or running
 *
 * Uses the meeting's stored AI summary, writing one first when there is none (that counts
 * against `memberId`'s AI summary allowance, like pressing Generate). Then one model call
 * directs the presentation; if that call fails the presentation is still built from the summary.
 */
export async function ensureMeetingPresentation(
  meetingId: number,
  request: PresentationRequest = {},
  call = callSummaryAI,
): Promise<PresentationState> {
  const { recordingId } = request;
  const load = () => recordingId ? loadSegmentPresentation(recordingId) : loadPresentation(meetingId);
  const claimedAt = recordingId ? await claimSegment(recordingId, !!request.force) : await claim(meetingId, !!request.force);
  if (!claimedAt) return load();
  const held = { status: 'GENERATING', startedAt: claimedAt };
  const save = async (data: { status: string; content?: Prisma.InputJsonValue; model?: string; error: string | null }) => {
    if (recordingId) {
      await prisma.recordingWriting.updateMany({
        where: { ...segmentKey(recordingId), ...held },
        data: { status: data.status, content: data.content, description: data.error },
      });
    } else {
      await prisma.meetingPresentation.updateMany({ where: { meetingId, ...held }, data });
    }
    return load();
  };
  const fail = (reason: string) => save({ status: 'FAILED', error: reason.slice(0, 500) });

  try {
    const meeting = await prisma.meeting.findUnique({
      where: { id: meetingId },
      select: { title: true, roomName: true, _count: { select: { recordings: true } } },
    });
    if (!meeting) return await fail('meeting not found');
    const segment = recordingId ? await prisma.recording.findUnique({ where: { id: recordingId } }) : null;
    if (recordingId && (!segment || segment.meetingId !== meetingId || segment.deletedAt)) return await fail('missing recording');
    const rows = await prisma.meetingTranscript.findMany({
      where: segment ? recordingTranscriptWhere(segment) : { meetingId },
      orderBy: { captionTime: 'asc' },
      select: { offsetSeconds: true, speakerName: true, content: true, captionTime: true, sourceId: true },
    });
    const transcripts = (segment ? segmentLines(segment, rows) : rows).filter(line => line.content?.trim());
    if (transcripts.length < MIN_LINES) return await fail('not enough transcript');

    const isolated = segment && meeting._count.recordings > 1;
    const meetingName = isolated ? '' : meeting.title || meeting.roomName || `Meeting #${meetingId}`;
    let summary = segment ? null : await loadStoredSummary(meetingId, transcripts);
    let model = '';
    if (!summary) {
      const memberId = request.memberId ?? null;
      if (memberId !== null) {
        const over: NextResponse | null = await checkAiSummaryQuota(memberId);
        if (over) return await fail('AI summary allowance used up');
      }
      if (segment) {
        const draft = await draftSummary(meetingName, transcripts, isolated
          ? (system, prompt, tokens) => call(system + '\nSummarize only this recording. Give it a specific topic based solely on this transcript.', prompt, tokens)
          : call);
        summary = normalizeSummary(draft.raw, transcripts);
        if (!summary) return await fail('unusable segment summary');
        model = draft.model;
      } else {
        const written = await writeMeetingSummary(meetingId, meetingName, transcripts, call);
        if ('failed' in written) return await fail(`summary ${written.failed}`);
        summary = written.summary;
        model = written.ai.model;
      }
      if (memberId !== null) {
        await meterSafely(`ai:${meetingId}`, () => meterAiSummary(memberId, meetingId));
      }
    }

    let direction: unknown = null;
    try {
      const directed = await call(PRESENTATION_SYSTEM_PROMPT, buildPresentationPrompt(meetingName, summary, transcripts), 3000);
      direction = directed.raw;
      model = model ? `${model}+${directed.model}` : directed.model;
    } catch (err) {
      // The summary alone still makes a presentation: plainer headlines, no quotes.
      console.warn('[presentation] direction call failed; building from the summary', meetingId, err);
      model = model ? `${model}+none` : 'none';
    }

    const presentation = buildPresentation(meetingName, summary, direction, transcripts);
    if (!presentation) return await fail('nothing to present');
    if (segment) presentation.segmentSummary = summary;
    return await save({
      status: 'READY',
      content: presentation as unknown as Prisma.InputJsonValue,
      model: [...new Set(model.split('+'))].join('+').slice(0, 100),
      error: null,
    });
  } catch (err) {
    console.error('[presentation] generation failed', meetingId, err);
    return fail(err instanceof Error ? err.message : 'error');
  }
}
