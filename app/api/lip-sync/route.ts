import { apiJson } from '@/lib/apiMsg';
import { lipSyncConfigured } from '@/lib/lipSync.server';

export const runtime = 'nodejs';

/** Whether this site makes talking videos (board 28). Portrait face hints show only then (board 28C). */
export async function GET() {
  return apiJson({ available: lipSyncConfigured() }, { headers: { 'Cache-Control': 'private, max-age=300' } });
}
