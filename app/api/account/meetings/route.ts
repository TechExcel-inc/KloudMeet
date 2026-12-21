import { NextRequest } from 'next/server';
import { Prisma, type Prisma as PrismaTypes } from '@prisma/client';
import { prisma } from '@/lib/db';
import { listRoomsByNames } from '@/lib/livekitRooms';
import { isRoomLiveInList } from '@/lib/meetingRoomIsActive';
import {
  expireIdleMeetingIfNeeded,
  isMeetingPermanentlyClosed,
} from '@/lib/meetingRejoin';
import { parsePauseSpans, pausedSeconds, playableSeconds } from '@/lib/recordingControls';
import { fillShareKeys } from '@/lib/recordingShare';
import { WRITING_SUGGESTIONS_ID, summaryMeetingTitle } from '@/lib/replayWriting';
import { isAuthError, requireSession } from '@/lib/apiAuth';
import { attendanceOverlapsRecording } from '@/lib/recordingAttendance';
import { attendeePreview, ROW_ATTENDEE_NAMES } from '@/lib/meetingAttendees';
import { apiJson, runWithLocale } from '@/lib/apiMsg';

const listRecordings = {
  where: { deletedAt: null, status: { in: ['PROCESSING', 'UPLOADING', 'READY'] } },
  orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  select: {
    id: true, shareKey: true, visibility: true, mode: true, storageProvider: true, status: true,
    durationSeconds: true, teamMemberId: true, createdAt: true, mediaStartedAt: true, pauseSpans: true, pausedAt: true,
  },
} satisfies Prisma.Meeting$recordingsArgs;

type ListMeeting = Prisma.MeetingGetPayload<{ select: {
  id: true; createdByMemberId: true; recordings: typeof listRecordings;
} }>;

// Apply the same visibility rules before calculating counts or durations on both refresh paths.
async function visibleRecordings(meetings: ListMeeting[], memberId: number) {
  const attendance = await prisma.meetingParticipant.findMany({
    where: { teamMemberId: memberId, meetingId: { in: meetings.map(m => m.id) } },
    select: { meetingId: true, joinedAt: true, leftAt: true },
  });
  const now = new Date();
  const visible = meetings.map(m => {
    const windows = attendance.filter(a => a.meetingId === m.id);
    const rows = m.recordings.filter(r => m.createdByMemberId === memberId || r.visibility === 'PUBLIC' ||
      r.teamMemberId === memberId || windows.some(w => attendanceOverlapsRecording(w, r, now)));
    return { id: m.id, rows };
  });
  // Only fetch saved suggestions for visible segments. Never generate AI content on a list refresh.
  const ids = visible.flatMap(({ rows }) => rows.length > 1
    ? rows.filter(r => r.status === 'READY').map(r => r.id) : []);
  const titles = new Map<number, string>();
  if (ids.length) {
    try {
      const suggestions = await prisma.recordingWriting.findMany({
        where: { recordingId: { in: ids }, id: WRITING_SUGGESTIONS_ID },
        select: { recordingId: true, content: true },
      });
      for (const { recordingId, content } of suggestions) {
        if (!content || typeof content !== 'object' || Array.isArray(content)) continue;
        const cards = Array.isArray(content.suggestions) ? content.suggestions.flatMap(item =>
          item && typeof item === 'object' && !Array.isArray(item) &&
          typeof item.type === 'string' && typeof item.name === 'string'
            ? [{ type: item.type, name: item.name }] : []) : [];
        const title = summaryMeetingTitle(cards, typeof content.meetingTitle === 'string' ? content.meetingTitle : undefined);
        if (title) titles.set(recordingId, title);
      }
    } catch (error) {
      console.warn('Could not load recording titles', error);
    }
  }
  return new Map(await Promise.all(visible.map(async m => {
    const linked = await fillShareKeys(m.rows);
    return [m.id, linked.map(({ pauseSpans, pausedAt, ...row }) => ({
      ...row, title: titles.get(row.id), durationSeconds: playableSeconds({ ...row, pauseSpans }),
      ...(row.status === 'PROCESSING' ? {
        timerStartMs: (row.mediaStartedAt ?? row.createdAt).getTime() + pausedSeconds(parsePauseSpans(pauseSpans)) * 1000,
        pausedAtMs: pausedAt?.getTime(),
      } : {}),
    }))] as const;
  })));
}

/** IDs for the home page's 30s refresh. */
function parseMeetingIds(raw: string): number[] {
  const ids: number[] = [];
  for (const part of raw.split(',')) {
    const id = Number(part);
    if (Number.isInteger(id) && id > 0) ids.push(id);
    if (ids.length >= 50) break;
  }
  return ids;
}

/** A meeting's date is its scheduled time, or when it was created — the same date the list groups by. */
function meetingDatedBefore(before: Date): PrismaTypes.MeetingWhereInput {
  return {
    OR: [
      { scheduledFor: { lt: before } },
      { scheduledFor: null, createdAt: { lt: before } },
    ],
  };
}

export async function GET(request: NextRequest) {
  return runWithLocale(request, async () => {
  try {
    // requireSession also rejects expired sessions and inactive members.
    const member = await requireSession(request);
    if (isAuthError(member)) return member;

    const { searchParams } = new URL(request.url);
    const idsParam = searchParams.get('ids');
    if (idsParam !== null) {
      const ids = parseMeetingIds(idsParam);
      if (ids.length === 0) return apiJson({ meetings: [] });
      const rows = await prisma.meeting.findMany({
        where: {
          id: { in: ids },
          deletedAt: null,
          OR: [
            { createdByMemberId: member.id },
            { participants: { some: { teamMemberId: member.id } } },
          ],
        },
        select: {
          id: true,
          roomName: true,
          status: true,
          endedAt: true,
          endedReason: true,
          actualStartedAt: true,
          actualDurationMinutes: true,
          rejoinableUntil: true,
          roomEmptyAt: true,
          createdByMemberId: true,
          startedAt: true,
          recordings: listRecordings,
        },
      });
      const afterIdle = await Promise.all(rows.map((row) => expireIdleMeetingIfNeeded(row)));
      const openNames = afterIdle
        .filter((row) => !isMeetingPermanentlyClosed(row.status))
        .map((row) => row.roomName);
      const live = openNames.length > 0 ? (await listRoomsByNames(openNames)) ?? [] : [];
      const recordingsByMeeting = await visibleRecordings(afterIdle, member.id);
      const byId = new Map(afterIdle.map((row) => [row.id, row]));
      const meetings = ids.flatMap((id) => {
        const row = byId.get(id);
        if (!row) return [];
        return [{
          id: row.id,
          recordings: recordingsByMeeting.get(row.id) ?? [],
          roomName: row.roomName,
          status: row.status,
          isActive: isMeetingPermanentlyClosed(row.status) ? false : isRoomLiveInList(row.roomName, live),
          isIdle: row.status === 'IDLE',
          endedAt: row.endedAt,
          endedReason: row.endedReason,
          actualStartedAt: row.actualStartedAt,
          actualDurationMinutes: row.actualDurationMinutes,
          rejoinableUntil: row.rejoinableUntil,
        }];
      });
      return apiJson({ meetings });
    }

    const page = parseInt(searchParams.get('page') || '1', 10);
    const pageSize = parseInt(searchParams.get('pageSize') || '15', 10);
    const search = searchParams.get('search')?.trim() || '';
    const scope = searchParams.get('scope') === 'hosted' ? 'hosted' : 'all';
    const skip = (page - 1) * pageSize;
    // Go to date: only meetings dated before this instant (the start of the day after the picked one)
    const beforeParam = searchParams.get('before');
    const before = beforeParam ? new Date(beforeParam) : null;
    const beforeFilter: PrismaTypes.MeetingWhereInput | null =
      before && !Number.isNaN(before.getTime()) ? meetingDatedBefore(before) : null;

    const searchFilter: PrismaTypes.MeetingWhereInput | null = search
      ? {
          OR: [
            { title: { contains: search } },
            { roomName: { contains: search } },
          ],
        }
      : null;
    const accessFilter: PrismaTypes.MeetingWhereInput =
      scope === 'hosted'
        ? { createdByMemberId: member.id }
        : {
            OR: [
              { createdByMemberId: member.id },
              { participants: { some: { teamMemberId: member.id } } },
            ],
          };
    const whereClause: PrismaTypes.MeetingWhereInput = {
      deletedAt: null,
      AND: [accessFilter, ...(searchFilter ? [searchFilter] : []), ...(beforeFilter ? [beforeFilter] : [])],
    };

    // Personal rooms keep one row (A999) until End for all. Order by the latest
    // session — a recording, the real start, or the end — not the day the row was created.
    const accessSql =
      scope === 'hosted'
        ? Prisma.sql`m.createdByMemberId = ${member.id}`
        : Prisma.sql`(m.createdByMemberId = ${member.id} OR EXISTS (
            SELECT 1 FROM MeetingParticipant p
            WHERE p.meetingId = m.id AND p.teamMemberId = ${member.id}
          ))`;
    const searchSql = search
      ? Prisma.sql`AND (m.title LIKE ${`%${search}%`} OR m.roomName LIKE ${`%${search}%`})`
      : Prisma.empty;
    const beforeSql =
      before && !Number.isNaN(before.getTime())
        ? Prisma.sql`AND (m.scheduledFor < ${before} OR (m.scheduledFor IS NULL AND m.createdAt < ${before}))`
        : Prisma.empty;
    // Latest recording time is per meeting (Recording.meetingId), not a scan of every recording.
    const idRows = await prisma.$queryRaw<Array<{ id: number }>>(Prisma.sql`
      SELECT m.id
      FROM Meeting m
      WHERE m.deletedAt IS NULL
        AND ${accessSql}
        ${searchSql}
        ${beforeSql}
      ORDER BY
        CASE WHEN m.scheduledFor IS NOT NULL THEN m.scheduledFor
        ELSE GREATEST(
          m.createdAt,
          IFNULL(m.actualStartedAt, m.createdAt),
          IFNULL(m.endedAt, m.createdAt),
          IFNULL((SELECT MAX(r.createdAt) FROM Recording r WHERE r.meetingId = m.id AND r.deletedAt IS NULL), m.createdAt)
        ) END DESC
      LIMIT ${pageSize} OFFSET ${skip}
    `);
    const pageIds = idRows.map((row) => Number(row.id));

    const [total, unordered] = await Promise.all([
      prisma.meeting.count({ where: whereClause }),
      pageIds.length
        ? prisma.meeting.findMany({
            where: { id: { in: pageIds } },
            include: {
              recordings: listRecordings,
              createdByMember: {
                select: { fullName: true, username: true },
              },
              // One more than the row names: the host may be among them and is named last
              participants: {
                select: {
                  teamMemberId: true,
                  displayName: true,
                  teamMember: { select: { username: true } },
                },
                orderBy: { id: 'asc' },
                take: ROW_ATTENDEE_NAMES + 1,
              },
              _count: {
                select: { participants: true },
              },
            },
          })
        : Promise.resolve([]),
    ]);
    const byId = new Map(unordered.map((m) => [m.id, m]));
    const meetings = pageIds.flatMap((id) => {
      const row = byId.get(id);
      return row ? [row] : [];
    });

    const meetingsAfterIdle = await Promise.all(
      meetings.map((m) => expireIdleMeetingIfNeeded(m)),
    );
    const openNames = meetingsAfterIdle
      .filter((m) => !isMeetingPermanentlyClosed(m.status))
      .map((m) => m.roomName);
    const activeRooms = openNames.length > 0 ? (await listRoomsByNames(openNames)) ?? [] : [];

    const recordingsByMeeting = await visibleRecordings(meetingsAfterIdle, member.id);
    const meetingsWithKeys = meetingsAfterIdle.map(m => ({
      ...m, recordings: recordingsByMeeting.get(m.id) ?? [],
    }));

    const enhancedMeetings = meetingsWithKeys.map((m) => {
      const { participants, ...rest } = m;
      const mx = rest as any;
      const isLive = isRoomLiveInList(m.roomName, activeRooms);
      const isActive = isMeetingPermanentlyClosed(m.status) ? false : isLive;
      return {
        ...mx,
        isActive,
        attendeeNames: attendeePreview(participants, m.createdByMemberId),
        isIdle: m.status === 'IDLE',
        actualStartedAt:
          isActive && !mx.actualStartedAt
            ? new Date(mx.startedAt)
            : mx.actualStartedAt,
      };
    });

    return apiJson({
      meetings: enhancedMeetings,
      total,
      page,
      pageSize,
      totalPages: Math.ceil(total / pageSize),
    });
  } catch (error) {
    console.error('[account meetings GET]', error);
    return apiJson({ error: 'Internal server error' }, { status: 500 });
  }

  });
}
