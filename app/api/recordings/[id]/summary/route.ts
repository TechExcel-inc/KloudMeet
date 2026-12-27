import type { SpeakerCameraClip } from '@/lib/livedoc/cameraClips';
import { parseKloudMemberIdFromIdentity } from '@/lib/meetingOwner';
import { recordingTitles } from '@/lib/recordingTitles.server';
import { notesTranscriptEnabled } from '@/lib/replayTranscriptSetting.server';
import { recordingTranscriptWhere, segmentLines } from '@/lib/recordingTranscript';
import { sectionContent } from '@/lib/meetingSummary';
import { secsToHMS } from '@/lib/meetingSummaryServer';
import { replaySpeakerResolver } from '@/lib/replaySpeakerIdentity';
import { NextRequest } from 'next/server';
import { prisma } from '@/lib/db';
import { GetObjectCommand } from '@aws-sdk/client-s3';
import { storeClient } from '@/lib/objectStore';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { canManageRecording } from '@/lib/apiAuth';
import { transcribeStateOf } from '@/lib/recordingTranscription';
import { RECORDING_STATUS_ARCHIVED, billingLimitResponse } from '@/lib/billing/limits';
import { playableSeconds, parsePauseSpans, pauseRangesInMedia, recordingModeOf } from '@/lib/recordingControls';
import { hasNoMedia, silenceUrl } from '@/lib/liveNotes';
import { NO_PRESENTATION, type PresentationState } from '@/lib/meetingPresentation';
import { loadPresentation, loadSegmentPresentation, schedulePresentation } from '@/lib/meetingPresentationServer';
import { SHOT_KIND, shotAnchor, type ShareShot } from '@/lib/shareShot';
import { MEDIA_LIFETIME_SECONDS } from '@/lib/replayMedia';
import { finishScreenSections } from '@/lib/livedoc/screenSections';
import { isSceneKind, type Scene } from '@/lib/replayScenes';
import { isInternalMember } from '@/lib/internalStaff.server';
import {
  authorizeRecordingView,
  ensureShareKey,
  findRecordingByKey,
  isRecordingResponse,
} from '@/lib/recordingShare';
import { apiJson, runWithLocale } from '@/lib/apiMsg';

const s3 = storeClient();

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  return runWithLocale(req, async () => {
  try {
    const { id } = await params;
    const located = await findRecordingByKey(id);
    if (!located) {
      return apiJson({ error: 'Recording not found' }, { status: 404 });
    }

    const access = await authorizeRecordingView(req, located);
    if (isRecordingResponse(access)) return access;

    if (located.status === RECORDING_STATUS_ARCHIVED) {
      // Free plan keeps only the latest replays; older ones are archived (not deleted) until upgrade.
      return billingLimitResponse(
        'replay_retention',
        'This replay is archived. The Free plan keeps your 3 most recent replays; upgrade to restore it.',
      );
    }
    if (located.status !== 'READY') {
      return apiJson(
        { error: `Recording is not ready yet (status: ${located.status})` },
        { status: 404 },
      );
    }

    const shareKey = await ensureShareKey(located);
    const canManage =
      access.memberId !== null
        ? await canManageRecording(access.memberId, located)
        : false;
    const canTranscribe = access.memberId !== null;

    const loadReplay = (recordingId: number) =>
      prisma.recording.findUnique({
        where: { id: recordingId },
        include: {
          meeting: {
            include: {
              createdByMember: { select: { id: true, fullName: true, username: true, avatarUrl: true } },
              participants: {
                include: {
                  teamMember: { select: { id: true, fullName: true, username: true, avatarUrl: true } },
                },
                orderBy: { joinedAt: 'asc' },
              },
              recordings: {
                where: { deletedAt: null, status: { in: ['READY', 'PROCESSING', 'UPLOADING'] } },
                orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
                select: { id: true },
              },
              _count: { select: { recordings: true } },
              summaryItems: { orderBy: { sortOrder: 'asc' } },
              summary: {
                select: {
                  topic: true,
                  overview: true,
                  speakers: true,
                  todos: true,
                  model: true,
                  fallbackReason: true,
                  updatedAt: true,
                },
              },
              // Every line, so long meetings keep their whole transcript; only what the page shows
              transcripts: {
                where: recordingTranscriptWhere(located),
                orderBy: { captionTime: 'asc' },
                select: { id: true, speakerName: true, speakerMemberId: true, content: true, captionTime: true, offsetSeconds: true, sourceId: true },
              },
            },
          },
          teamMember: { select: { id: true, fullName: true, username: true } },
          sections: { where: { kind: { in: ['screen', 'camera', SHOT_KIND] }, status: 'READY' }, orderBy: { startMs: 'asc' } },
        },
      });

    // LiveDoc Full: finish screen sections whose egress has ended, so the replay has them
    await finishScreenSections([located.id]).catch((e) =>
      console.error('[replay summary] screen sections failed to finish', e),
    );
    let recording = await loadReplay(located.id);

    if (!recording || recording.deletedAt) {
      return apiJson({ error: 'Recording not found' }, { status: 404 });
    }

    // 生成 S3 预签名播放 URL（1小时有效期）
    let streamUrl: string | null = null;
    const multiple = recording.meeting._count.recordings > 1;
    const transcripts = segmentLines(recording, recording.meeting.transcripts);
    const noMedia = hasNoMedia(recording);
    const notesOnly = recordingModeOf(recording.mode) === 'ai_notes';
    if (noMedia) {
      // AI Taking Notes kept no audio: replay keeps time with a silent file of the session's length.
      const lastLine = transcripts.reduce((max, line) => Math.max(max, line.offsetSeconds ?? 0), 0) ?? 0;
      streamUrl = silenceUrl(recording.durationSeconds || lastLine + 60);
    } else {
      try {
        const command = new GetObjectCommand({
          Bucket: process.env.S3_BUCKET!,
          Key: recording.storageKey,
        });
        streamUrl = await getSignedUrl(s3, command, { expiresIn: MEDIA_LIFETIME_SECONDS });
      } catch (e) {
        console.error('[replay summary] S3 presign failed:', e);
      }
    }

    const mediaStart = recording.mediaStartedAt ?? recording.createdAt;
    // LiveDoc Full Recording: the replay shows LiveDoc (Kloud's saved actions) and the screen
    // shares on the voice's clock. Kloud time (ms) = media time (ms) + offsetMs.
    let livedoc: {
      recordingId: number;
      kloudMeetingId: number;
      offsetMs: number;
      cameras: SpeakerCameraClip[];
      screens: Array<{ url: string; startMs: number; endMs: number | null }>;
    } | null = null;
    if (recording.kind === 'livedoc_full' && recording.livedocRecordingId && recording.meeting?.kloudMeetingId) {
      const offsetMs = recording.livedocStartedAt
        ? mediaStart.getTime() - recording.livedocStartedAt.getTime()
        : 0;
      const cameras: SpeakerCameraClip[] = [];
      const screens = [];
      for (const section of recording.sections) {
        if (section.startMs === null || (section.kind !== 'screen' && section.kind !== 'camera')) continue;
        if (section.kind === 'camera' && (noMedia || notesOnly || !section.endMs || section.endMs <= section.startMs)) continue;
        try {
          const url = await getSignedUrl(
            s3,
            new GetObjectCommand({ Bucket: process.env.S3_BUCKET!, Key: section.storageKey }),
            { expiresIn: MEDIA_LIFETIME_SECONDS },
          );
          if (section.kind === 'camera' && section.endMs !== null) {
            const memberId = parseKloudMemberIdFromIdentity(section.userId);
            const attendee = memberId && recording.meeting.participants.find(p => p.teamMember?.id === memberId);
            cameras.push({url, startMs: section.startMs, endMs: section.endMs,
              ...(attendee ? { speakerKey: 'member:' + memberId, name: attendee.displayName } : {})});
          } else {
            screens.push({ url, startMs: section.startMs, endMs: section.endMs });
          }
        } catch (e) {
          console.error('[replay summary] S3 presign failed for section', section.id, e);
        }
      }
      livedoc = {
        recordingId: recording.livedocRecordingId,
        kloudMeetingId: recording.meeting.kloudMeetingId,
        offsetMs,
        cameras,
        screens,
      };
    }

    const shots: ShareShot[] = [];
    const shotOffsetMs = shotAnchor(recording).getTime() - mediaStart.getTime();
    for (const section of recording.sections) {
      if (section.kind !== SHOT_KIND || section.startMs === null) continue;
      try {
        const url = await getSignedUrl(
          s3,
          new GetObjectCommand({ Bucket: process.env.S3_BUCKET!, Key: section.storageKey }),
          { expiresIn: MEDIA_LIFETIME_SECONDS },
        );
        shots.push({
          id: section.id,
          url,
          startMs: section.startMs + shotOffsetMs,
          endMs: section.endMs === null ? null : section.endMs + shotOffsetMs,
        });
      } catch (e) {
        console.error('[replay summary] S3 presign failed for shot', section.id, e);
      }
    }

    if (req.nextUrl.searchParams.get('media') === '1') {
      return apiJson({ recording: { id: recording.id, streamUrl, shots, livedoc } },
        { headers: { 'Cache-Control': 'private, no-store' } });
    }

    // AI Taking Notes: the AI presentation of the meeting. It is made when the session ends; if
    // that didn't happen (the server restarted meanwhile), opening the replay starts it.
    let presentation: PresentationState = NO_PRESENTATION;
    if (noMedia || notesOnly) {
      presentation = await loadSegmentPresentation(recording.id);
      if (presentation.status === 'NONE' && !multiple) {
        const legacy = await loadPresentation(recording.meetingId);
        if (legacy.status === 'READY') presentation = legacy;
      }
      if (presentation.status === 'NONE' && (noMedia || recording.sttStatus === 'SUCCEEDED')
        && transcripts.length > 0) {
        schedulePresentation(recording.meetingId, { recordingId: recording.id, memberId: recording.teamMemberId });
        presentation = { status: 'GENERATING', content: null };
      }
    }

    const segmentSummary = presentation.content?.segmentSummary;
    const segments = recording.meeting.recordings;
    const segmentNumber = segments.length > 1 ? segments.findIndex(r => r.id === recording.id) + 1 : 0;
    const segmentTitle = segmentNumber
      ? (await recordingTitles([recording.id])).get(recording.id) || segmentSummary?.topic?.trim()
      : undefined;
    const resolveSpeaker = replaySpeakerResolver(recording.meeting?.participants ?? []);

    return apiJson({
      recording: {
        id: recording.id,
        segmentNumber, segmentTitle,
        shareKey,
        canManage,
        signedIn: access.memberId !== null,
        // No audio was kept, so there is nothing to transcribe afterwards.
        canTranscribe: canTranscribe && !noMedia,
        // False for AI Taking Notes: streamUrl is then a silent clock, not a recording.
        hasMedia: !noMedia,
        presentation,
        fileName: recording.fileName,
        durationSeconds: recording.durationSeconds,
        playableSeconds: playableSeconds(recording),
        // Paused stretches, as [start, end] seconds into the file: the player skips them
        pausedRanges: pauseRangesInMedia(parsePauseSpans(recording.pauseSpans), recording.mediaStartedAt),
        fileSizeBytes: recording.fileSizeBytes,
        status: recording.status,
        createdAt: recording.createdAt,
        streamUrl,
        notesOnly,
        transcriptTab: !notesOnly || await notesTranscriptEnabled(recording.id),
        recordedBy: recording.teamMember,
        transcribe: transcribeStateOf(recording),
        livedoc,
        shots,
        scenes: notesOnly ? [] : await loadScenes(recording.id, recording.createdAt.getTime() - mediaStart.getTime()),
      },
      meeting: recording.meeting
        ? {
            id: recording.meeting.id,
            kloudMeetingId: recording.meeting.kloudMeetingId,
            title: recording.meeting.title,
            description: recording.meeting.description,
            roomName: recording.meeting.roomName,
            status: recording.meeting.status,
            actualStartedAt: recording.meeting.actualStartedAt,
            endedAt: recording.meeting.endedAt,
            actualDurationMinutes: recording.meeting.actualDurationMinutes,
            createdBy: recording.meeting.createdByMember,
            participants: recording.meeting.participants.map((p) => ({
              id: p.id,
              displayName: p.displayName,
              joinedAt: p.joinedAt,
              leftAt: p.leftAt,
              durationSeconds: p.durationSeconds,
              member: p.teamMember,
            })),
            summaryItems: segmentSummary ? segmentSummary.sections.map((section, index) => ({
              id: index + 1, title: section.title, content: sectionContent(section),
              timeOffset: secsToHMS(section.startSec), speaker: section.speaker, points: section.points, sortOrder: index,
            })) : multiple ? [] : recording.meeting.summaryItems,
            // Topic / overview / speakers / to-dos of the structured summary; null for older summaries.
            // Which model wrote it is an internal note, only for staff on INTERNAL_STAFF_EMAILS.
            summary: segmentSummary ? {
              topic: segmentSummary.topic, overview: segmentSummary.overview,
              speakers: segmentSummary.speakers, todos: segmentSummary.todos,
            } : !multiple && recording.meeting.summary
              ? await withInternalNote(recording.meeting.summary, access.memberId)
              : null,
            transcripts: transcripts.map(row => {
              const speaker = resolveSpeaker(row);
              return { id: row.id, speakerName: speaker.name, speakerKey: speaker.key, verifiedAttendee: speaker.verifiedAttendee,
                content: row.content, captionTime: row.captionTime, offsetSeconds: row.offsetSeconds };
            }),
          }
        : null,
    });
  } catch (err) {
    console.error('[replay summary GET]', err);
    return apiJson({ error: 'Internal server error' }, { status: 500 });
  }

  });
}

// Scene events are measured from reservation. Convert once to the media clock.
async function loadScenes(recordingId: number, offset: number): Promise<Scene[]> {
  try {
    const rows = await prisma.recordingPresence.findMany({
      where: { recordingId, kind: 'scene' },
      orderBy: [{ atMs: 'asc' }, { id: 'asc' }],
      select: { name: true, atMs: true },
    });
    return rows.flatMap(row => isSceneKind(row.name)
      ? [{kind: row.name, atMs: Math.max(0, row.atMs + offset)}] : []);
  } catch (err) {
    console.error('[replay summary] scenes unavailable', err);
    return [];
  }
}

/** The summary head for the page; the model note is added only for internal staff. */
async function withInternalNote(
  summary: {
    topic: string | null;
    overview: string | null;
    speakers: unknown;
    todos: unknown;
    model: string | null;
    fallbackReason: string | null;
    updatedAt: Date;
  },
  memberId: number | null,
) {
  const { model, fallbackReason, updatedAt, ...head } = summary;
  if (!model || !(await isInternalMember(memberId))) return head;
  return { ...head, generation: { model, fallbackReason, at: updatedAt } };
}
