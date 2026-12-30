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
  const match = /^\/authorize\/([a-f0-9]{48})(\/inline)?(\?lang=zh)?$/.exec(req.url);
  if (!match) return false;
  const id = match[1],
    entry = store.lookup(id);
  // The server only issues requests for allowlisted SiMeet origins. The form
  // and its nonce stay on Pilot, even when embedded in the review dialog.
  const inline = !!match[2], zh = !!match[3];
  const ancestor = inline && entry ? entry.origin : "'none'";
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader(
    'Content-Security-Policy',
    `default-src 'none'; frame-ancestors ${ancestor}; form-action 'self'; base-uri 'none'; style-src 'unsafe-inline'`,
  );
  let body = zh ? '连接已过期，请重试。' : 'Connection expired. Please try again.';
  if (entry && req.method === 'GET') {
    const site = entry.origin === 'https://meet.kloud.cn' ? 'Kloud Meet' : entry.origin;
    body = `<strong>${zh ? '将 ' + site + ' 连接到 Kloud Pilot？' : 'Connect ' + site + ' to Kloud Pilot?'}</strong>
    <p>${zh ? '所选助手可使用会议片段和产品截图。此浏览器最多可保持连接 7 天，重启 Kloud Pilot 或断开连接后失效。' :
      'Your assistant can use meeting excerpts and product screenshots. This browser stays connected for up to 7 days, or until you disconnect or restart Kloud Pilot.'}</p>
    <form method="post"><input type="hidden" name="nonce" value="${entry.nonce}">
    <button name="decision" value="allow">${zh ? '允许并继续' : 'Allow and continue'}</button>
    <button name="decision" value="deny">${zh ? '拒绝' : 'Decline'}</button></form>`;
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
          ? (zh ? '已连接，正在继续…' : 'Connected. Continuing…')
          : (zh ? '已拒绝连接。' : 'Connection declined.');
  }
  res.end(
    `<!doctype html><html lang="${zh ? 'zh' : 'en'}"><meta charset="utf-8"><title>Kloud Pilot</title>
    <style>body{background:#181b3b;color:#f3f4ff;font:14px/1.45 system-ui;max-width:36rem;margin:${inline ? '0' : '10vh auto'};padding:14px}
    p{margin:6px 0 12px;color:#c6cae6}button{font:inherit;font-weight:600;padding:8px 12px;border:0;border-radius:8px;cursor:pointer;margin-right:8px;background:#30355d;color:white}button:first-of-type{background:#5851c9}</style>
    <main>${body}</main></html>`,
  );
  return true;
}
