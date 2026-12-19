import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { requireMeetingHost } from '@/lib/meetingAccessGuards';
import { pageObservation } from '@/lib/meetingEvidence';

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const id = Number((await params).id);
  if (!Number.isSafeInteger(id) || id <= 0) return new NextResponse(null, { status: 400 });
  const rec = await prisma.recording.findFirst({
    where: { id, deletedAt: null, status: 'PROCESSING', pausedAt: null },
    select: { meetingId: true },
  });
  if (!rec) return new NextResponse(null, { status: 409 });
  const access = await requireMeetingHost(request, rec.meetingId);
  if (access instanceof NextResponse) return access;
  const raw = await request.text();
  let page;
  try {
    page = raw.length <= 12000 ? pageObservation(JSON.parse(raw)) : null;
  } catch {
    return new NextResponse(null, { status: 400 });
  }
  if (!page) return new NextResponse(null, { status: 400 });
  const participant = await prisma.meetingParticipant.findFirst({
    where: { meetingId: rec.meetingId, teamMemberId: access.memberId },
    orderBy: { joinedAt: 'desc' },
    select: { id: true },
  });
  if (!participant) return new NextResponse(null, { status: 403 });
  await prisma.meetLiveDocActivity.create({
    data: {
      meetingId: rec.meetingId,
      participantId: participant.id,
      actionType: 'host_view',
      documentName: page.title,
      pageNumber: page.pageNumber,
      timestamp: new Date(),
      metadata: JSON.stringify({ recordingId: id, pageText: page.pageText }),
    },
  });
  return new NextResponse(null, { status: 204 });
}
