import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { decodeChatContent } from '@/lib/chatProtocol';
import { requireMeetingAccess } from '@/lib/meetingAccessGuards';
import { apiJson, runWithLocale } from '@/lib/apiMsg';

const DEFAULT_PAGE_SIZE = 200;
const MAX_PAGE_SIZE = 500;

/** GET — 主持人、参会者或本场房间票，按会议 ID 分页读取聊天记录。 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ meetingId: string }> },
): Promise<NextResponse> {
  return runWithLocale(request, async () => {
  try {
    const { meetingId } = await params;
    const parsedMeetingId = Number.parseInt(meetingId, 10);
    if (!Number.isInteger(parsedMeetingId) || parsedMeetingId <= 0) {
      return apiJson({ error: 'Invalid meeting ID' }, { status: 400 });
    }

    const access = await requireMeetingAccess(request, parsedMeetingId);
    if (access instanceof NextResponse) return access;

    const pageParam = Number.parseInt(request.nextUrl.searchParams.get('page') ?? '1', 10);
    const pageSizeParam = Number.parseInt(
      request.nextUrl.searchParams.get('pageSize') ?? String(DEFAULT_PAGE_SIZE),
      10,
    );
    const page = Number.isInteger(pageParam) && pageParam > 0 ? pageParam : 1;
    const pageSize =
      Number.isInteger(pageSizeParam) && pageSizeParam > 0
        ? Math.min(pageSizeParam, MAX_PAGE_SIZE)
        : DEFAULT_PAGE_SIZE;

    const meeting = await prisma.meeting.findUnique({
      where: { id: parsedMeetingId },
      select: {
        id: true,
        title: true,
        roomName: true,
        startedAt: true,
        actualStartedAt: true,
        endedAt: true,
      },
    });
    if (!meeting) {
      return apiJson({ error: 'Meeting not found' }, { status: 404 });
    }

    const [total, messages] = await Promise.all([
      prisma.meetingChatMessage.count({
        where: { meetingId: parsedMeetingId },
      }),
      prisma.meetingChatMessage.findMany({
        where: { meetingId: parsedMeetingId },
        orderBy: [{ sentAt: 'asc' }, { id: 'asc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        select: {
          clientMessageId: true,
          senderIdentity: true,
          senderName: true,
          content: true,
          sentAt: true,
        },
      }),
    ]);

    return apiJson({
      meeting,
      messages: messages.map((message) => {
        const decoded = decodeChatContent(message.content);
        return {
          clientMessageId: message.clientMessageId,
          senderIdentity: message.senderIdentity,
          senderName: message.senderName,
          message: decoded.message,
          kind: decoded.kind,
          attachment: decoded.attachment,
          mentions: decoded.mentions,
          quote: decoded.quote,
          timestamp: message.sentAt.getTime(),
        };
      }),
      page,
      pageSize,
      total,
      totalPages: Math.ceil(total / pageSize),
    });
  } catch (error) {
    console.error('[GET /api/meeting-chat/[meetingId]]', error);
    return apiJson({ error: 'Internal server error' }, { status: 500 });
  }

  });
}
