import type { NextRequest } from 'next/server';
import { isAuthError, requireSession } from '@/lib/apiAuth';
import { apiJson } from '@/lib/apiMsg';
import { loadEadPilotProductMap, loadEadPilotSetup } from '@/lib/eadPilotProducts.server';

export async function GET(req: NextRequest) {
  const member = await requireSession(req);
  if (isAuthError(member)) return member;
  const headers = { 'Cache-Control': 'private, no-store' };
  const product = req.nextUrl.searchParams.get('product');
  if (product !== null) {
    const productId = Number(product);
    if (!/^\d+$/.test(product) || !Number.isSafeInteger(productId) || productId < 1) {
      return apiJson({ error: 'Invalid product' }, { status: 400, headers });
    }
    try {
      const result = await loadEadPilotProductMap(req, productId);
      if (result.status === 403) return apiJson({ error: 'Product access denied' }, { status: 403, headers });
      return apiJson({ root: result.root }, { headers });
    } catch {
      return apiJson({ error: 'Kloud Pilot product map unavailable' }, { status: 502, headers });
    }
  }
  return apiJson(await loadEadPilotSetup(req, req.nextUrl.searchParams.get('workspace') === '1'), { headers });
}
