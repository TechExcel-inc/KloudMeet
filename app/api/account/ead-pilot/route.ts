import type { NextRequest } from 'next/server';
import { isAuthError, requireSession } from '@/lib/apiAuth';
import { apiJson } from '@/lib/apiMsg';
import { loadEadPilotSetup } from '@/lib/eadPilotProducts.server';

export async function GET(req: NextRequest) {
  const member = await requireSession(req);
  if (isAuthError(member)) return member;
  return apiJson(await loadEadPilotSetup(req), { headers: { 'Cache-Control': 'private, no-store' } });
}
