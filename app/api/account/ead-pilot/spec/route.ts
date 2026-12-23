import { redeemSpec } from '@/lib/pilotSpec.server';

export async function POST(req: Request) {
  const body = req.headers.get('content-type') === 'application/json' && await req.json().catch(() => null);
  const grant = typeof body?.code === 'string' && redeemSpec(body.code, body.host);
  return Response.json(grant || { ok: false }, {
    status: grant ? 200 : 403, headers: { 'Cache-Control': 'private, no-store' },
  });
}
