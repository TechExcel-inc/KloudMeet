import { NextRequest } from 'next/server';
import { prisma } from '@/lib/db';
import { EgressClient, EncodedFileType, EncodedFileOutput, StreamOutput, StreamProtocol } from 'livekit-server-sdk';
import { hasNoMedia, liveNotesEnabled, NO_MEDIA_PROVIDER } from '@/lib/liveNotes';
import { askRecorderToFlush, finishLiveNotes } from '@/lib/liveNotesServer';
import { isAuthError, requireSession } from '@/lib/apiAuth';
import { newShareKey } from '@/lib/recordingShare';
import { SPEAK_TOKEN_PARAM } from '@/lib/recordingSpeakActivity';
import { checkReplayQuota } from '@/lib/billing/limits';
import { verifyParticipant } from '@/lib/livekitParticipantAuth';
import { closePendingLivedocAttachment, endKloudRecording, finishLivedocRecording, startKloudRecording } from '@/lib/livedoc/kloudRecording';
import { startScreenSectionsForRoom, stopScreenSections } from '@/lib/livedoc/screenSections';
import { snapshotPresence } from '@/lib/livedoc/presenceRecord';
import { shotAnchor, shotOffset } from '@/lib/shareShot';
import {
  closePause,
  isRecordingMode,
  memberMayRecord,
  recordingModeOf,
  memberMayReportRoles,
  parseMeetingRoles,
  parsePauseSpans,
  pausedSeconds,
  type RecordingState,
} from '@/lib/recordingControls';
import { apiJson, runWithLocale } from '@/lib/apiMsg';

const LIVEKIT_URL = process.env.LIVEKIT_URL;
const API_KEY = process.env.LIVEKIT_API_KEY;
const API_SECRET = process.env.LIVEKIT_API_SECRET;

const S3_ACCESS_KEY = process.env.S3_ACCESS_KEY;
const S3_SECRET = process.env.S3_SECRET;
const S3_REGION = process.env.S3_REGION;
const S3_BUCKET = process.env.S3_BUCKET;
const S3_ENDPOINT = process.env.S3_ENDPOINT;

/** After a live notes session failed, how long the meeting records a file instead. */
const LIVE_NOTES_RETRY_AFTER_MS = 30 * 60 * 1000;

type MeetingRow =NonNullable<Awaited<ReturnType<typeof prisma.meeting.findUnique>>>;
type RecordingRow = NonNullable<Awaited<ReturnType<typeof prisma.recording.findFirst>>>;

/** The running recording of a meeting (egress still writing), if any. */
function findActiveRecording(meetingId: number) {
  return prisma.recording.findFirst({
    where: { meetingId, status: 'PROCESSING', deletedAt: null },
    orderBy: { createdAt: 'desc' },
  });
}

function stateOf(meeting: MeetingRow, active: RecordingRow | null): RecordingState {
  // 正在录的这场用它自己的模式；否则用会议上下一次会用的模式。旧的四种在这里折成两种。
  // 不落文件的就是 AI Notes Only，避免旧行 mode 仍是默认 full 时，菜单总是停在完整录制。
  const stored = recordingModeOf(active?.mode ?? meeting.recordingMode);
  const mode = active && hasNoMedia(active) ? 'ai_notes' : stored;
  const livedoc = active?.kind === 'livedoc_full';
  return {
    active: !!active,
    recordingId: active?.id,
    timerStartMs: active ? (active.mediaStartedAt ?? active.createdAt).getTime() + pausedSeconds(parsePauseSpans(active.pauseSpans)) * 1000 : undefined,
    pausedAtMs: active?.pausedAt?.getTime(),
    paused: !!active?.pausedAt,
    mode: recordingModeOf(mode),
    hostOnly: meeting.recordingHostOnly,
    syncTranscript: meeting.recordingSyncTranscript,
    option: livedoc ? 'livedoc_full' : 'screen_share',
    livedocRecordingId: livedoc ? active?.livedocRecordingId ?? null : null,
    // What is running decides; with nothing running, what a new AI Notes session would do.
    notesLive: active ? hasNoMedia(active) : liveNotesEnabled(),
  };
}

/**
 * GET — the meeting's recording state, for anyone in the meeting (LiveKit participant token,
 * including the recorder bot and guests) or a signed-in member.
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ roomName: string }> },
) {
  return runWithLocale(request, async () => {
  const roomName = (await params)?.roomName;
  if (!roomName) return apiJson({ error: 'Room name not provided' }, { status: 400 });
  const participant = await verifyParticipant(request);
  if (!participant || participant.room !== roomName) {
    const member = await requireSession(request);
    if (isAuthError(member)) return member;
  }
  const meeting = await prisma.meeting.findUnique({ where: { roomName } });
  if (!meeting) return apiJson({ error: 'Meeting not found' }, { status: 404 });
  return apiJson({ state: stateOf(meeting, await findActiveRecording(meeting.id)) });

  });
}

/** Hosts the recorder may load: this request's own host plus the configured public app host. */
function allowedPageHosts(request: NextRequest): Set<string> {
  const hosts = new Set<string>(['meet.kloud.cn']);
  for (const h of [request.headers.get('x-forwarded-host'), request.headers.get('host')]) {
    if (h) hosts.add(h.split(',')[0].trim());
  }
  try {
    if (process.env.NEXT_PUBLIC_APP_URL) hosts.add(new URL(process.env.NEXT_PUBLIC_APP_URL).host);
  } catch {
    /* ignore malformed env */
  }
  return hosts;
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ roomName: string }> }
) {
  return runWithLocale(request, async () => {
  try {
    const member = await requireSession(request);
    if (isAuthError(member)) return member;

    const resolvedParams = await params;
    const roomName = resolvedParams?.roomName;
    if (!roomName) {
      return apiJson({ error: 'Room name not provided' }, { status: 400 });
    }

    const body = await request.json();
    const { action, pageUrl } = body;
    const livedocToken = typeof body.livedocToken === 'string' && body.livedocToken ? body.livedocToken : null;
    const teamMemberId = member.id;

    const meeting = await prisma.meeting.findUnique({ where: { roomName } });
    if (!meeting) {
      return apiJson({ error: 'Meeting not found' }, { status: 404 });
    }
    const roles = parseMeetingRoles(meeting.meetingRoles);

    // The current host's client keeps the server's view of who is host / co-host / presenter.
    if (action === 'roles') {
      if (!memberMayReportRoles({ memberId: teamMemberId, creatorId: meeting.createdByMemberId, roles })) {
        return apiJson({ error: 'Only the host can update roles' }, { status: 403 });
      }
      const next = parseMeetingRoles(body.roles);
      await prisma.meeting.update({ where: { id: meeting.id }, data: { meetingRoles: { ...next } } });
      return apiJson({ success: true });
    }

    // Recording settings: host-only and sync transcript belong to the host; the layout to
    // anyone who may record.
    if (action === 'settings') {
      const isHostLike = memberMayReportRoles({ memberId: teamMemberId, creatorId: meeting.createdByMemberId, roles });
      const mayRecord = memberMayRecord({
        memberId: teamMemberId,
        creatorId: meeting.createdByMemberId,
        roles,
        hostOnly: meeting.recordingHostOnly,
      });
      const data: { recordingHostOnly?: boolean; recordingSyncTranscript?: boolean; recordingMode?: string } = {};
      if (typeof body.hostOnly === 'boolean' || typeof body.syncTranscript === 'boolean') {
        if (!isHostLike) return apiJson({ error: 'Only the host can change this' }, { status: 403 });
        if (typeof body.hostOnly === 'boolean') data.recordingHostOnly = body.hostOnly;
        if (typeof body.syncTranscript === 'boolean') data.recordingSyncTranscript = body.syncTranscript;
      }
      const active = await findActiveRecording(meeting.id);
      if (body.mode !== undefined) {
        if (!isRecordingMode(body.mode)) return apiJson({ error: 'Unknown recording mode' }, { status: 400 });
        if (!mayRecord) return apiJson({ error: 'You cannot change the recording' }, { status: 403 });
        // 两种录的不是同一种文件：一种只录音频，一种录视频。换的话要先停。
        if (active && stateOf(meeting, active).mode !== body.mode) {
          return apiJson({ error: 'Stop the recording to switch mode', code: 'MODE_NEEDS_RESTART' }, { status: 409 });
        }
        data.recordingMode = body.mode;
        if (active) await prisma.recording.update({ where: { id: active.id }, data: { mode: body.mode } });
      }
      const updated = await prisma.meeting.update({ where: { id: meeting.id }, data });
      return apiJson({ success: true, state: stateOf(updated, await findActiveRecording(meeting.id)) });
    }

    // Start / stop / pause / resume: the creator, host and co-hosts — and presenters when the
    // meeting isn't host-only.
    if (!memberMayRecord({ memberId: teamMemberId, creatorId: meeting.createdByMemberId, roles, hostOnly: meeting.recordingHostOnly })) {
      return apiJson({ error: 'Only the host can record this meeting', code: 'RECORDING_NOT_ALLOWED' }, { status: 403 });
    }

    if (action === 'attach-livedoc') {
      const active = await findActiveRecording(meeting.id);
      if (!active || active.id !== body.recordingId || stateOf(meeting, active).mode !== 'ai_notes') {
        return apiJson({ state: stateOf(meeting, active) });
      }
      if (active.livedocRecordingId) return apiJson({ state: stateOf(meeting, active) });
      const kloudMeetingId = meeting.kloudMeetingId;
      if (!livedocToken) return apiJson({ error: 'LiveDoc token not provided' }, { status: 400 });
      if (!kloudMeetingId || String(kloudMeetingId) !== body.livedocInstanceId) {
        return apiJson({ pending: true, needsBinding: true }, { status: 202 });
      }

      // Claim the attachment before calling Kloud so two participants cannot start it twice.
      const pending = { id: active.id, status: 'PROCESSING', deletedAt: null, livedocRecordingId: null };
      const claimed = await prisma.recording.updateMany({
        where: { ...pending, livedocToken: null },
        data: { livedocToken },
      });
      if (!claimed.count) return apiJson({ pending: true }, { status: 202 });

      let livedocRecordingId: number | null = null;
      let attached = false;
      try {
        livedocRecordingId = await startKloudRecording(kloudMeetingId, livedocToken);
        const data = { kind: 'livedoc_full', livedocRecordingId, livedocStartedAt: new Date() };
        const updated = await prisma.recording.updateMany({ where: { ...pending, livedocToken }, data });
        attached = updated.count > 0;
        if (attached) {
          await snapshotPresence(roomName).catch((e) => console.error('[meetings record] presence snapshot failed', e));
          const current = await findActiveRecording(meeting.id);
          return apiJson({ attached: current?.id === active.id, state: stateOf(meeting, current) });
        }
      } catch (e) {
        console.warn('[meetings record] LiveDoc attachment failed', e);
      } finally {
        if (!attached) {
          if (livedocRecordingId) await endKloudRecording(kloudMeetingId, livedocToken);
          await prisma.recording.updateMany({
            where: { id: active.id, livedocRecordingId: null, livedocToken },
            data: { livedocToken: null },
          });
        }
      }
      return apiJson({ pending: true }, { status: 202 });
    }

    // The recording page saw a screen share start: record it (also without LiveKit's webhook).
    if (action === 'screen') {
      const active = await findActiveRecording(meeting.id);
      if (active?.kind === 'livedoc_full' && recordingModeOf(active.mode) !== 'ai_notes') {
        await startScreenSectionsForRoom(active, roomName);
      }
      return apiJson({ success: true });
    }

    if (action === 'pause' || action === 'resume') {
      const active = await findActiveRecording(meeting.id);
      if (!active || (body.recordingId != null && body.recordingId !== active.id)) {
        return apiJson({ state: stateOf(meeting, active) });
      }
      const now = new Date();
      if (action === 'pause' && !active.pausedAt) {
        await prisma.recording.update({ where: { id: active.id }, data: { pausedAt: now } });
      } else if (action === 'resume' && active.pausedAt) {
        const spans = closePause(parsePauseSpans(active.pauseSpans), active.pausedAt, now);
        await prisma.recording.update({
          where: { id: active.id },
          data: { pausedAt: null, pauseSpans: spans as unknown as object[] },
        });
      }
      return apiJson({ success: true, state: stateOf(meeting, await findActiveRecording(meeting.id)) });
    }

    if (!LIVEKIT_URL || !API_KEY || !API_SECRET) {
      return apiJson({ error: 'LiveKit configuration missing' }, { status: 500 });
    }

    const egressClient = new EgressClient(LIVEKIT_URL, API_KEY, API_SECRET);

    if (action === 'stop') {
      const rec = await findActiveRecording(meeting.id);
      // A delayed confirmation from another host must never stop the next take.
      if (!rec || (body.recordingId != null && body.recordingId !== rec.id)) {
        return apiJson({ state: stateOf(meeting, rec), alreadyStopped: true });
      }
      if (stateOf(meeting, rec).mode === 'ai_notes') {
        await closePendingLivedocAttachment({ id: rec.id });
      }

      // AI Taking Notes: let the recorder hand in the sentence being spoken before it is shut down.
      if (hasNoMedia(rec) && !rec.pausedAt) {
        await askRecorderToFlush(roomName);
      }

      const now = new Date();
      try {
        await egressClient.stopEgress(rec.storageKey);
      } catch (error) {
        // A second host or the completion webhook may already have finished this take.
        const current = await findActiveRecording(meeting.id);
        if (current?.id !== rec.id) {
          return apiJson({ state: stateOf(meeting, current), alreadyStopped: true });
        }
        if (stateOf(meeting, rec).mode === 'ai_notes' && !rec.livedocRecordingId) {
          await prisma.recording.updateMany({
            where: { id: rec.id, status: 'PROCESSING', livedocToken: '', livedocRecordingId: null },
            data: { livedocToken: null },
          });
        }
        console.error('Failed to stop egress', rec.id, error);
        return apiJson({ error: 'Could not stop recording' }, { status: 502 });
      }
      // The webhook may have finished first. Never revert READY or FAILED to UPLOADING.
      if (rec.pausedAt) {
        await prisma.recording.update({
          where: { id: rec.id },
          data: { pausedAt: null, pauseSpans: closePause(parsePauseSpans(rec.pauseSpans), rec.pausedAt, now).map(span => ({ ...span })) },
        });
      }
      const latest = rec.kind === 'livedoc_full' || stateOf(meeting, rec).mode !== 'ai_notes'
        ? rec : await prisma.recording.findUnique({ where: { id: rec.id } }) ?? rec;
      if (latest.kind === 'livedoc_full') {
        await stopScreenSections(rec.id);
        await finishLivedocRecording(latest, meeting.kloudMeetingId, livedocToken);
      }
      const openMs = shotOffset(shotAnchor(latest), now);
      await prisma.recordingSection.updateMany({
        where: { recordingId: rec.id, kind: 'shot', endMs: null },
        data: { endMs: openMs },
      });
      if (hasNoMedia(rec)) {
        await finishLiveNotes(rec, { endedAt: now });
      } else {
        await prisma.recording.updateMany({
          where: { id: rec.id, status: 'PROCESSING' },
          data: { status: 'UPLOADING' },
        });
      }
      return apiJson({ success: true, state: stateOf(meeting, await findActiveRecording(meeting.id)) });
    }

    if (action !== 'start') return apiJson({ error: 'Invalid recording action' }, { status: 400 });
    // A late or duplicate start must not replace an already running session.
    const running = await findActiveRecording(meeting.id);
    if (running) return apiJson({ success: true, state: stateOf(meeting, running), alreadyActive: true });

    // Otherwise, START recording
    // Billing: refuse to start once the recorder's replay hours are used up (402 BILLING_LIMIT).
    const quotaError = await checkReplayQuota(teamMemberId);
    if (quotaError) return quotaError;

    const mode = isRecordingMode(body.mode) ? body.mode : recordingModeOf(meeting.recordingMode);
    // AI Taking Notes: speech becomes text while the meeting runs and no file is written
    // (lib/liveNotes.ts). AI_NOTES_CAPTURE=live opts into this path.
    // If a live notes session of this meeting just ended in failure (its recorder broke before
    // any notes), don't try the same thing again: record the audio file as before.
    const brokeRecently = mode === 'ai_notes' && liveNotesEnabled()
      ? await prisma.recording.findFirst({
          where: {
            meetingId: meeting.id,
            storageProvider: NO_MEDIA_PROVIDER,
            status: 'FAILED',
            createdAt: { gte: new Date(Date.now() - LIVE_NOTES_RETRY_AFTER_MS) },
          },
          select: { id: true },
        })
      : null;
    const wantLiveNotes = mode === 'ai_notes' && liveNotesEnabled() && !brokeRecently;
    const hasStorage = !!(S3_ACCESS_KEY && S3_SECRET && S3_REGION && S3_BUCKET);

    if (!hasStorage && !wantLiveNotes) {
      console.error('S3 configuration is missing in .env');
      return apiJson({ error: 'Cloud storage (S3/OSS) configuration is missing in environment variables. LiveKit Cloud requires a cloud storage destination for recordings.' }, { status: 500 });
    }

    const timestamp = new Date().toISOString().replace(/[:.]/g, '-') + '-' + crypto.randomUUID();
    const filepath = `recordings/${roomName}-${timestamp}.mp4`;

    let fileOutput: EncodedFileOutput | null = null;

    // Check if it's AliOSS or S3 based on endpoint or explicit variable
    if (!hasStorage) {
      fileOutput = null;
    } else if (S3_ENDPOINT && S3_ENDPOINT.includes('aliyuncs.com')) {
      fileOutput = new EncodedFileOutput({
        fileType: EncodedFileType.MP4,
        filepath,
        output: {
          case: 'aliOSS',
          value: {
            accessKey: S3_ACCESS_KEY,
            secret: S3_SECRET,
            region: S3_REGION,
            bucket: S3_BUCKET,
            endpoint: S3_ENDPOINT,
          }
        }
      });
    } else {
      fileOutput = new EncodedFileOutput({
        fileType: EncodedFileType.MP4,
        filepath,
        output: {
          case: 's3',
          value: {
            accessKey: S3_ACCESS_KEY,
            secret: S3_SECRET,
            region: S3_REGION,
            bucket: S3_BUCKET,
            ...(S3_ENDPOINT && !S3_ENDPOINT.includes('amazonaws.com') ? { endpoint: S3_ENDPOINT } : {})
          }
        }
      });
    }

    if (!pageUrl) {
      return apiJson({ error: 'pageUrl is required for Web Egress' }, { status: 400 });
    }

    let parsedUrl: URL;
    try {
      parsedUrl = new URL(pageUrl);
    } catch {
      return apiJson({ error: 'Invalid pageUrl' }, { status: 400 });
    }
    // The egress browser must only load this app's own meeting page, never an arbitrary URL.
    if (
      !/^https?:$/.test(parsedUrl.protocol) ||
      !allowedPageHosts(request).has(parsedUrl.host) ||
      !parsedUrl.pathname.startsWith('/rooms/')
    ) {
      return apiJson({ error: 'pageUrl must be this meeting page' }, { status: 400 });
    }

    const audioOnly = mode === 'ai_notes';
    // Use startWebEgress so that LiveKit runs a headless browser to record exactly what's on the screen
    // Adding ?isBot=true so the frontend component skips the PreJoin waiting room
    const activityToken = newShareKey();
    parsedUrl.searchParams.set('isBot', 'true');
    parsedUrl.searchParams.set(SPEAK_TOKEN_PARAM, activityToken);
    const targetUrl = parsedUrl.toString();

    // Reserve a slot under the meeting lock. Release it before contacting LiveKit:
    // the recorder needs to see its activity token while it joins the room.
    const provider = S3_ENDPOINT?.includes('aliyuncs') ? 'ALI_OSS' : 'S3';
    const slot = await prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM Meeting WHERE id = ${meeting.id} FOR UPDATE`;
      const current = await tx.recording.findFirst({
        where: { meetingId: meeting.id, status: 'PROCESSING', deletedAt: null },
      });
      if (current) return { active: current };
      const cutoff = new Date(Date.now() - 120000);
      await tx.recording.updateMany({
        where: { meetingId: meeting.id, status: 'STARTING', createdAt: { lt: cutoff } },
        data: { status: 'FAILED' },
      });
      const pending = await tx.recording.findFirst({
        where: { meetingId: meeting.id, status: 'STARTING', deletedAt: null, createdAt: { gte: cutoff } },
      });
      if (pending) return { pending: true };
      const reserved = await tx.recording.create({
        data: {
          meetingId: meeting.id, teamMemberId, shareKey: newShareKey(), visibility: 'PRIVATE',
          fileName: `${roomName}-${timestamp}.mp4`, storageProvider: provider,
          storageKey: '', status: 'STARTING', activityToken, mode, syncTranscript: meeting.recordingSyncTranscript,
        },
      });
      return { reserved };
    });
    if (slot.active) return apiJson({ success: true, alreadyActive: true, state: stateOf(meeting, slot.active) });
    if (!slot.reserved) return apiJson({ error: 'Recording is starting' }, { status: 409 });

    const reserved = slot.reserved;
    let startedEgress: string | undefined;
    let recording: RecordingRow;
    try {
      let info;
      let noMedia = false;
      if (wantLiveNotes) {
        // The recorder gets a stream without a destination. Its page sends audio to the recognizer.
        try {
          info = await egressClient.startWebEgress(
            targetUrl,
            new StreamOutput({ protocol: StreamProtocol.RTMP, urls: [] }),
            { audioOnly: true, videoOnly: false },
          );
          noMedia = true;
        } catch (e) {
          if (!fileOutput) throw e;
          console.error('[meetings record] live notes recorder failed to start; recording a file instead', e);
        }
      }
      if (!info) {
        if (!fileOutput) throw new Error('Cloud storage (S3/OSS) configuration is missing');
        info = await egressClient.startWebEgress(targetUrl, fileOutput, { audioOnly, videoOnly: false });
      }
      startedEgress = info.egressId;
      recording = await prisma.recording.update({
        where: { id: reserved.id, status: 'STARTING' },
        data: {
          status: 'PROCESSING', storageKey: info.egressId,
          ...(noMedia ? { fileName: `${roomName}-${timestamp}`, storageProvider: NO_MEDIA_PROVIDER } : {}),
        },
      });
    } catch (error) {
      if (startedEgress) await egressClient.stopEgress(startedEgress).catch(console.error);
      await prisma.recording.updateMany({ where: { id: reserved.id, status: 'STARTING' }, data: { status: 'FAILED' } });
      throw error;
    }
    if (meeting.recordingMode !== mode) {
      // A preference write failure must not hide the running recorder from its host.
      await prisma.meeting.update({ where: { id: meeting.id }, data: { recordingMode: mode } })
        .catch(error => console.warn('[record] could not save mode', meeting.id, error));
    }
    return apiJson({
      success: true,
      recording,
      egressId: recording.storageKey,
      state: { ...stateOf(meeting, recording), mode },
    });
  } catch (error: any) {
    console.error('[meetings record POST]', error);
    return apiJson({ error: error.message || 'Internal server error' }, { status: 500 });
  }

  });
}
