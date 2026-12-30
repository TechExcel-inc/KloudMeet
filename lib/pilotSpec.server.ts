import { deliveryTicket } from './pilotDelivery.server';
import { randomBytes } from 'node:crypto';
import type { NextRequest } from 'next/server';
import { sessionKloudToken } from './eadPilotProducts.server';
export type SpecTask = {
  recording: string; host: 'codex' | 'claude'; productId?: number; productName?: string; topic: string; description: string;
  evidence: string; language: string; minutes: number; existingSpec?: string;
};

// The browser carries only a random single-use code. Neither session goes in a URL.
type Grant = { delivery: string; task: SpecTask; token: string; expires: number };
const state = globalThis as typeof globalThis & { pilotSpecGrants?: Map<string, Grant> };
const grants = state.pilotSpecGrants ??= new Map<string, Grant>();

export async function issueSpec(req: NextRequest, task: SpecTask, memberId: number, recordingId: number) {
  const kloudToken = await sessionKloudToken(req);
  if (!kloudToken) return null;
  const response = await fetch('https://eadfm.com/api/auth/kloud', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-EAD-Client': task.host },
    body: JSON.stringify({ kloudToken }), cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) return null;
  const auth = await response.json();
  if (auth.success !== true || typeof auth.token !== 'string' || !auth.token) return null;
  if (grants.size >= 500) return null;
  const code = randomBytes(32).toString('hex');
  grants.set(code, { delivery: deliveryTicket(task,memberId,recordingId), task, token: auth.token, expires: Date.now() + 60000 });
  setTimeout(() => grants.delete(code), 60000).unref();
  return code;
}

export function redeemSpec(code: string, host: string) {
  const grant = grants.get(code);
  if (!grant || grant.task.host !== host || grant.expires <= Date.now()) return null;
  grants.delete(code);
  return { delivery: grant.delivery, task: grant.task, token: grant.token };
}
