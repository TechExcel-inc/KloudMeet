import { NextRequest, NextResponse } from 'next/server';
import { requireSession, isAuthError } from '@/lib/apiAuth';
import { portraitFaceImage } from '@/lib/writingPortrait.server';
import { faceImageResponse } from '@/lib/portraitFaceImage.server';

export const runtime = 'nodejs';
const idPattern = /^\d{13}-[a-f0-9-]{36}_[A-Za-z0-9_-]{1,200}\.jpg$/;

/** A small copy of one of my portraits, from this site, for the browser's face check (board 28C). */
export async function GET(request: NextRequest) {
  const user = await requireSession(request);
  if (isAuthError(user)) return user;
  const id = request.nextUrl.searchParams.get('id') ?? '';
  if (!idPattern.test(id)) return NextResponse.json({ error: 'invalid' }, { status: 400 });
  try {
    return faceImageResponse(await portraitFaceImage(`portraits/${user.id}/${id}`));
  } catch {
    return NextResponse.json({ error: 'failed' }, { status: 404 });
  }
}
