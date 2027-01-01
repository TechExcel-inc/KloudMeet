import { assistantIds, type Assistant, type Ready, pilot } from './pilotSummaryTiming';

export type WriterIssue = 'offline' | 'signin' | 'adapter' | 'unavailable' | 'model';
export type Writers = { routes: Ready[]; issues: Partial<Record<Assistant, WriterIssue>>; offline?: boolean; desktopActivation?: boolean };

export function desktopUrl(route: Assistant) {
  // These are the only selection-only links registered by Pilot X. Adapter routes
  // must never launch a different coding tool or carry a meeting identifier.
  return route === 'pilot' ? 'pilotx://open/codex' : route === 'claude' ? 'pilotx://open/claude' : undefined;
}

async function probe(signal: AbortSignal): Promise<Writers> {
  const response = await fetch(pilot, {
    method: 'POST', signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]),
    headers: { 'Content-Type': 'application/json' }, credentials: 'omit', redirect: 'error',
    body: JSON.stringify({ action: 'capabilities' }),
  });
  if (!response.ok) throw Error('Pilot offline');
  const data = await response.json();
  if (!Array.isArray(data.routes)) throw Error('Invalid capabilities');
  const routes = data.routes.filter((r: Ready) => r && assistantIds.includes(r.route) && typeof r.model === 'string' && r.model);
  const issues: Writers['issues'] = {};
  for (const id of assistantIds) {
    const reason = data.issues?.[id];
    if (['signin', 'model', 'adapter', 'unavailable'].includes(reason)) issues[id] = reason;
  }
  return { routes, issues, desktopActivation: data.desktopActivation === true };
}

function pause(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const cancel = () => { clearTimeout(timer); reject(signal.reason); };
    const timer = setTimeout(() => { signal.removeEventListener('abort', cancel); resolve(); }, ms);
    signal.addEventListener('abort', cancel, { once: true });
  });
}

export function showWriter(route: Assistant) {
  const url = desktopUrl(route);
  if (!url) return;
  try { window.location.assign(url); } catch { /* The local writer can still be available. */ }
}

// Launch only during a direct user action. Retry discovery, never a submitted writing job.
export async function connectWriters(signal: AbortSignal, launch?: Assistant): Promise<Writers> {
  signal.throwIfAborted();
  const url = launch && desktopUrl(launch);
  if (launch && url) showWriter(launch);
  const deadline = Date.now() + (url ? 20000 : 0);
  for (;;) {
    try {
      const result = await probe(signal);
      signal.throwIfAborted();
      return result;
    } catch {
      signal.throwIfAborted();
      if (Date.now() >= deadline) return { offline: true, routes: [], issues: {} };
      await pause(900, signal);
    }
  }
}
