import { expect, it, vi, afterEach } from 'vitest';
import { pairing } from './pairing.mjs';
const site = 'https://meet.kloud.cn';
afterEach(() => vi.useRealTimers());
it('requires explicit approval and a separate origin-bound polling secret', () => {
  const p = pairing(),
    { id, secret } = p.request(site);
  const { nonce } = p.lookup(id);
  expect(p.valid(site, secret)).toBe(false);
  expect(p.decide(id, id, 'allow')).toBe(false);
  expect(p.poll(site, id, secret).state).toBe('waiting');
  expect(p.decide(id, nonce, 'allow')).toBe(true);
  expect(p.decide(id, nonce, 'deny')).toBe(false);
  expect(p.poll('http://localhost:3201', id, secret).token).toBeUndefined();
  expect(p.poll(site, id, nonce).token).toBeUndefined();
  const { token } = p.poll(site, id, secret);
  expect(p.poll(site, id, secret).token).toBeUndefined();
  expect(p.valid(site, token)).toBe(true);
  expect(p.valid('http://localhost:3201', token)).toBe(false);
  expect(pairing().valid(site, token)).toBe(false);
  p.revoke(site, token);
  expect(p.valid(site, token)).toBe(false);
});
it('rejects declined and expired requests', () => {
  vi.useFakeTimers();
  const p = pairing(),
    { id, secret } = p.request(site);
  p.decide(id, p.lookup(id).nonce, 'deny');
  expect(p.poll(site, id, secret)).toEqual({ state: 'denied' });
  const other = p.request(site);
  vi.advanceTimersByTime(120001);
  expect(p.lookup(other.id)).toBeUndefined();
  expect(p.poll(site, other.id, other.secret)).toEqual({ state: 'expired' });
});
it('allows repeated use until seven days elapse', () => {
  vi.useFakeTimers();
  const p = pairing(),
    { id, secret } = p.request(site);
  p.decide(id, p.lookup(id).nonce, 'allow');
  const { token } = p.poll(site, id, secret);
  expect(p.valid(site, token)).toBe(true);
  vi.advanceTimersByTime(6 * 86400000);
  expect(p.valid(site, token)).toBe(true);
  vi.advanceTimersByTime(86400000);
  expect(p.valid(site, token)).toBe(false);
});
