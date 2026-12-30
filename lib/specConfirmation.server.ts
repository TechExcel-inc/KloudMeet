import { createHmac, randomBytes } from 'node:crypto';

// A server restart invalidates pending approvals. No transcript or image lives in this token.
const key = randomBytes(32);
export function confirmReview(
  source: string,
  route: string,
  target: string,
  scope: string,
  digests: string[],
  until = Date.now() + 30 * 60_000,
) {
  const signature = createHmac('sha256', key)
    .update(JSON.stringify([source, route, target, scope, digests, until]))
    .digest('hex');
  return String(until) + '.' + signature;
}
export function validConfirmation(
  token: unknown,
  source: string,
  route: string,
  target: string,
  scope: string,
  digests: string[],
) {
  if (typeof token !== 'string') return false;
  const until = Number(token.split('.')[0]);
  return (
    until > Date.now() && token === confirmReview(source, route, target, scope, digests, until)
  );
}
