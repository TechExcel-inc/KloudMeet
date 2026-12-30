import { prisma } from './db';
import { memberMayRecord, parseMeetingRoles } from './recordingControls';

export async function canAnnotateMeeting(memberId: number | null, meetingId: number) {
  if (memberId == null) return false;
  const meeting = await prisma.meeting.findUnique({
    where: { id: meetingId },
    select: { createdByMemberId: true, meetingRoles: true },
  });
  return (
    !!meeting &&
    memberMayRecord({
      memberId,
      creatorId: meeting.createdByMemberId,
      roles: parseMeetingRoles(meeting.meetingRoles),
      hostOnly: true,
    })
  );
}
