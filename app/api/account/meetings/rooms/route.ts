import { NextRequest } from 'next/server';
import { isAuthError, requireSession } from '@/lib/apiAuth';
import { hostRooms } from '@/lib/hostRooms.server';

export async function GET(request: NextRequest) {
  const member = await requireSession(request);
  if (isAuthError(member)) return member;
  return Response.json({ rooms: await hostRooms(member.id) }, { headers: { 'Cache-Control': 'private, no-store' } });
}
