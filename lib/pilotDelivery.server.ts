import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import type { SpecTask } from './pilotSpec.server';

type Scope = Pick<
  SpecTask,
  'recording' | 'topic' | 'minutes' | 'productId' | 'productName' | 'language'
> & {
  memberId: number;
  recordingId: number;
  id: string;
  expires: number;
};
function mac(body: string) {
  const secret = process.env.AI_WRITER_LINK_SECRET || process.env.LIVEKIT_API_SECRET;
  if (!secret) throw Error('Missing signing key');
  return createHmac('sha256', secret)
    .update('simeet:pilot-delivery:v1:' + body)
    .digest('base64url');
}
export function deliveryTicket(task: SpecTask, memberId: number, recordingId: number) {
  const { recording, topic, minutes, productId, productName, language } = task;
  const scope: Scope = {
    recording,
    topic,
    minutes,
    productId,
    productName,
    language,
    memberId,
    recordingId,
    id: randomUUID(),
    expires: Date.now() + 4 * 3600000,
  };
  const body = Buffer.from(JSON.stringify(scope)).toString('base64url');
  return body + '.' + mac(body);
}
export function readTicket(value: unknown): Scope | null {
  if (typeof value !== 'string' || value.length > 5000) return null;
  const parts = value.split('.');
  if (
    parts.length !== 2 ||
    !/^[\w-]{43}$/.test(parts[1]) ||
    !timingSafeEqual(Buffer.from(mac(parts[0])), Buffer.from(parts[1]))
  )
    return null;
  const scope: Scope = JSON.parse(Buffer.from(parts[0], 'base64url').toString());
  return scope.expires > Date.now() ? scope : null;
}
