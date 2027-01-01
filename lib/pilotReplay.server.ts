import { createHmac, timingSafeEqual } from 'node:crypto';
import type { LipSyncStatus } from './lipSync';

// A short-lived, read-only status receipt. It grants no access to recording content.
type Receipt = { recordingId: number; writingId: string; run: string; start: number; presenters: boolean };
function signature(body: string) {
  const secret = process.env.AI_WRITER_LINK_SECRET || process.env.LIVEKIT_API_SECRET;
  if (!secret) return null;
  return createHmac('sha256', secret).update('simeet:replay-status:v1:' + body).digest('base64url');
}
export function replayReceipt(scope: Receipt) {
  const body = Buffer.from(JSON.stringify(scope)).toString('base64url');
  const mac = signature(body);
  return mac ? body + '.' + mac : undefined;
}
export function readReplayReceipt(value: unknown): Receipt | null {
  if (typeof value !== 'string' || value.length > 1000 || !/^[\w-]+\.[\w-]{43}$/.test(value)) return null;
  const [body, mac] = value.split('.');
  const expected = signature(body);
  if (!expected || !timingSafeEqual(Buffer.from(mac), Buffer.from(expected))) return null;
  const scope: Receipt = JSON.parse(Buffer.from(body, 'base64url').toString());
  return Date.now() - scope.start < 3600000 ? scope : null;
}

export function replayPhase(scope: Receipt, row: { startedAt: Date; status: string; content: unknown } | null,
  media?: LipSyncStatus) {
  if (!row || row.startedAt.getTime() !== scope.start) return 'failed';
  if (row.status === 'GENERATING') return Date.now() - scope.start < 600000 ? 'preparing' : 'failed';
  // On failure Improve restores READY on the previous content. Never link that as the new replay.
  const data = row.content as { pilotReplayId?: string; avatarPlan?: unknown[] } | null;
  if (row.status !== 'READY' || data?.pilotReplayId !== scope.run) return 'failed';
  if (!scope.presenters) return 'ready';
  if (!media) return 'rendering';
  if (!media.available || media.blocked || !media.enabled || media.failed.length || media.phase === 'uncertain')
    return 'incomplete';
  if (media.total > 0 && media.done === media.total && media.total >= (data.avatarPlan?.length ?? 0)) return 'ready';
  return media.running ? 'rendering' : 'idle';
}
