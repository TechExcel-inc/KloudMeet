import { randomBytes } from 'node:crypto';
const key = () => randomBytes(24).toString('hex');

// Only the requesting browser has the polling secret. The approval page gets
// a separate public request ID and a CSRF nonce, never the reusable grant.
export function pairing() {
  const pending = new Map(),
    grants = new Map();
  function prune() {
    for (const records of [pending, grants])
      for (const [id, record] of records) if (record.until <= Date.now()) records.delete(id);
  }
  function valid(origin, token) {
    prune();
    return !!origin && grants.get(token)?.origin === origin;
  }
  function request(origin) {
    prune();
    if (pending.size >= 64)
      throw Error('Too many authorization requests. Try again in two minutes.');
    const id = key(),
      secret = key();
    pending.set(id, { origin, secret, nonce: key(), until: Date.now() + 120000 });
    return { id, secret };
  }
  function lookup(id) {
    prune();
    const entry = pending.get(id);
    if (entry && !entry.decision) return { origin: entry.origin, nonce: entry.nonce };
  }
  function decide(id, nonce, decision) {
    if (!nonce || lookup(id)?.nonce !== nonce || !['allow', 'deny'].includes(decision))
      return false;
    pending.get(id).decision = decision;
    return true;
  }
  function poll(origin, id, secret) {
    prune();
    const entry = pending.get(id);
    if (!entry || entry.origin !== origin || entry.secret !== secret) return { state: 'expired' };
    if (!entry.decision) return { state: 'waiting' };
    pending.delete(id);
    if (entry.decision === 'deny') return { state: 'denied' };
    const token = key();
    grants.set(token, { origin, until: Date.now() + 7 * 86400000 });
    return { state: 'connected', token };
  }
  return {
    valid,
    request,
    lookup,
    decide,
    poll,
    revoke(origin, token) {
      if (valid(origin, token)) grants.delete(token);
    },
  };
}

export async function approvalPage(req, res, store, host) {
  const match = /^\/authorize\/([a-f0-9]{48})$/.exec(req.url);
  if (!match) return false;
  const id = match[1],
    entry = store.lookup(id);
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'none'; frame-ancestors 'none'; form-action 'self'; base-uri 'none'; style-src 'unsafe-inline'",
  );
  let body = 'This request has expired. Return to SiMeet and try again.';
  if (entry && req.method === 'GET') {
    body = `<h2>Allow ${entry.origin} to use Pilot?</h2>
    <p>When you refine AI Write suggestions, Pilot sends transcript excerpts to Astra. When you start a review, Pilot can open SiMeet in Chrome, inspect read-only controls and send meeting excerpts, the spec and screenshots to Astra.</p>
    <p>This browser can reconnect for up to 7 days, until Pilot restarts or you disconnect in SiMeet.</p>
    <form method="post"><input type="hidden" name="nonce" value="${entry.nonce}">
    <button name="decision" value="allow">Allow and continue</button>
    <button name="decision" value="deny">Decline</button></form>`;
  } else if (
    entry &&
    req.method === 'POST' &&
    req.headers.origin === 'http://' + host &&
    req.headers['content-type']?.split(';')[0].trim().toLowerCase() ===
      'application/x-www-form-urlencoded'
  ) {
    let data = '';
    for await (const part of req) {
      data += part;
      if (data.length > 512) {
        res.writeHead(413).end();
        return true;
      }
    }
    const form = new URLSearchParams(data);
    if (store.decide(id, form.get('nonce'), form.get('decision')))
      body =
        form.get('decision') === 'allow'
          ? 'Approved. Return to SiMeet. Your review will start automatically.'
          : 'Access declined. You can close this tab.';
  }
  res.end(
    `<!doctype html><meta charset="utf-8"><title>Connect SiMeet Pilot</title><style>body{color-scheme:light dark;background:Canvas;color:CanvasText;font:17px/1.5 system-ui;max-width:32rem;margin:10vh auto;padding:24px}button{font:inherit;padding:9px 16px;border:0;border-radius:8px;cursor:pointer;margin-right:8px}button:first-of-type{background:#5146c6;color:white}</style><strong>SiMeet · Local Pilot</strong><main>${body}</main>`,
  );
  return true;
}
