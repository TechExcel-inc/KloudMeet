import { createHash } from 'crypto';
import { prisma } from '@/lib/db';
import { checkAiSummaryQuota } from '@/lib/billing/limits';
import { readMeetingScreens } from '@/lib/meetingEvidence.server';
import { playableSeconds } from '@/lib/recordingControls';
import { DEFAULT_WRITING_LANGUAGE, DEFAULT_WRITING_VOICE, isSummaryLevel, meetingLengthSeconds, summaryBudget, writingLengthChoices } from '@/lib/replayWriting';
import { SUMMARY_FALLBACK, claimWriting, generateReplayWriting, loadWritingTranscript } from '@/lib/replayWriting.server';

/*
 * Board 34 (G4): once a recording's transcript is ready, a brief Meeting Summary is written without
 * anyone asking. It is an ordinary AI Write, so it can be regenerated, fixed, played and shared like
 * one written by hand. A recording that already has a summary, or whose owner is out of AI quota,
 * gets none.
 */

/** One id per recording, so two triggers for the same recording claim the same write. */
export function automaticSummaryId(recordingId: number) {
  const hex = createHash('sha256').update('kloudmeet:auto-brief:' + recordingId).digest('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

/** Starts the automatic summary in the background; never throws. */
export function scheduleAutomaticSummary(recordingId: number) {
  void writeAutomaticSummary(recordingId).catch(error =>
    console.warn('[auto-summary] skipped', recordingId, error instanceof Error ? error.message : 'unknown'));
}

export async function writeAutomaticSummary(recordingId: number) {
  const recording = await prisma.recording.findUnique({ where: { id: recordingId } });
  if (!recording || recording.deletedAt || recording.status !== 'READY') return;
  const writes = await prisma.recordingWriting.findMany({
    where: { recordingId, minutes: { gt: 0 }, status: { not: 'SUPERSEDED' } },
    select: { content: true },
  });
  const hasSummary = writes.some(({ content }) => content && typeof content === 'object' && !Array.isArray(content)
    && isSummaryLevel((content as { writingType?: unknown }).writingType));
  if (hasSummary) return;
  const memberId = recording.teamMemberId;
  if (await checkAiSummaryQuota(memberId)) return;
  const lines = await loadWritingTranscript(recording, memberId);
  if (!lines.length) return;
  const meeting = await prisma.meeting.findUnique({ where: { id: recording.meetingId }, select: { actualDurationMinutes: true } });
  const clock = playableSeconds(recording) ?? meetingLengthSeconds(meeting?.actualDurationMinutes, recording.durationSeconds, lines);
  const choices = writingLengthChoices(summaryBudget(clock, lines).usable);
  const fallback = SUMMARY_FALLBACK.brief;
  const writing = {
    id: automaticSummaryId(recordingId), voice: DEFAULT_WRITING_VOICE,
    minutes: choices.find(length => length >= 3) ?? choices[choices.length - 1],
    name: fallback.name, description: fallback.description,
  };
  const startedAt = await claimWriting(recordingId, writing, undefined, false, DEFAULT_WRITING_LANGUAGE, { type: 'brief' });
  if (!startedAt) return;
  await readMeetingScreens(recording, lines);
  await generateReplayWriting(recording, writing, startedAt, memberId, lines, {
    auto: true, fromPrompt: false, type: 'brief', language: DEFAULT_WRITING_LANGUAGE, meetingSeconds: clock,
  });
}
