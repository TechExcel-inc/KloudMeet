import type { NextRequest } from 'next/server';
import { isAuthError, requireSession } from '@/lib/apiAuth';
import { apiJson } from '@/lib/apiMsg';
import { consumeHandoff, isHandoffNonce, startHandoff } from '@/lib/eadPilotHandoff.server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const headers = { 'Cache-Control': 'private, no-store' };

/** POST { nonce } — the signed-in person is about to open the EAD Pilot plugin on their computer. */
export async function POST(req: NextRequest) {
  const member = await requireSession(req);
  if (isAuthError(member)) return member;
  const nonce = (await req.json().catch(() => null))?.nonce;
  if (!isHandoffNonce(nonce)) return apiJson({ error: 'Invalid hand-off' }, { status: 400, headers });
  if (!startHandoff(nonce, member.id)) return apiJson({ error: 'Try again' }, { status: 409, headers });
  return apiJson({ ok: true }, { headers });
}

/**
 * GET ?nonce= — asked by the plugin, signed in to SiMeet as its own person: is this hand-off
 * theirs? Yes once, and only to the account that started it.
 */
export async function GET(req: NextRequest) {
  const member = await requireSession(req);
  if (isAuthError(member)) return member;
  const nonce = req.nextUrl.searchParams.get('nonce');
  const result = isHandoffNonce(nonce) && consumeHandoff(nonce, member.id);
  if (!result) {
    return apiJson({ ok: false }, { status: 403, headers });
  }
  return apiJson(result, { headers });
}
