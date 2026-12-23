/**
 * Opening the EAD Pilot plugin from SiMeet.
 *
 * The plugin runs on the person's own computer. Before it lets a browser tab in, it asks SiMeet
 * whether the hand-off was started by the account the plugin itself is signed in with. SiMeet
 * keeps each hand-off for a minute (five for specs to allow sign-in) under the account that started it, and says yes once, to that
 * same account only.
 *
 * Kept in memory: the site runs as one process (ecosystem.config.js), and a hand-off lost to a
 * restart only means pressing the button again.
 */

export const HANDOFF_TTL_MS = 60_000;
const LIMIT = 5000;
const NONCE = /^[A-Za-z0-9_-]{32,64}$/;

export type SpecTask = {
  recording: string; host: 'codex' | 'claude'; productId: number; topic: string; description: string;
  evidence: string; language: string; minutes: number; existingSpec?: string;
};
type Pending = { memberId: number; until: number; task?: SpecTask };
const store: Map<string, Pending> = ((globalThis as { __eadPilotHandoffs?: Map<string, Pending> }).__eadPilotHandoffs ??= new Map());

export function isHandoffNonce(value: unknown): value is string {
  return typeof value === 'string' && NONCE.test(value);
}

/** Remember that this account started a hand-off. False when the nonce is already taken. */
export function startHandoff(nonce: string, memberId: number, now = Date.now(), task?: SpecTask): boolean {
  for (const [key, pending] of store) if (pending.until <= now) store.delete(key);
  if (store.has(nonce) || store.size >= LIMIT) return false;
  store.set(nonce, { memberId, until: now + (task ? 300_000 : HANDOFF_TTL_MS), task });
  return true;
}

/** True once, for the account that started it, while it is fresh. Anyone else's question leaves it in place. */
export function confirmHandoff(nonce: string, memberId: number, now = Date.now()): boolean {
  return !!consumeHandoff(nonce, memberId, now);
}

export function consumeHandoff(nonce: string, memberId: number, now = Date.now()) {
  const pending = store.get(nonce);
  if (!pending) return false;
  if (pending.until <= now) {
    store.delete(nonce);
    return false;
  }
  if (pending.memberId !== memberId) return false;
  store.delete(nonce);
  return { ok: true, task: pending.task };
}
