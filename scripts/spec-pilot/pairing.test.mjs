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

import { approvalPage } from './pairing.mjs';
import { createServer } from 'node:http';
it('accepts native and UTF-8 forms only from the local approval page', async () => {
  const store = pairing(),
    origin = 'http://localhost:3201';
  const server = createServer((req, res) => approvalPage(req, res, store, req.headers.host));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const base = 'http://127.0.0.1:' + server.address().port;
    for (const decision of ['deny', 'allow']) {
      const { id, secret } = store.request(origin);
      const url = base + '/authorize/' + id + (decision === 'allow' ? '/inline' : '');
      const response = await fetch(url);
      expect(response.headers.get('content-security-policy')).toContain(
        'frame-ancestors ' + (decision === 'allow' ? origin : "'none'") + ';',
      );
      const page = await response.text();
      expect(page).toContain('Allow and continue');
      expect(page).not.toContain(secret);
      const body = new URLSearchParams({
        nonce: page.match(/name="nonce" value="([a-f0-9]+)"/)[1],
        decision,
      });
      const headers = {
        'Content-Type':
          'application/x-www-form-urlencoded' + (decision === 'allow' ? ';charset=UTF-8' : ''),
      };
      await fetch(url, { method: 'POST', headers: { ...headers, Origin: origin }, body });
      expect(store.poll(origin, id, secret).state).toBe('waiting');
      await fetch(url, { method: 'POST', headers: { ...headers, Origin: base }, body });
      expect(store.poll(origin, id, secret).state).toBe(
        decision === 'allow' ? 'connected' : 'denied',
      );
    }
  } finally {
    server.close();
  }
});
