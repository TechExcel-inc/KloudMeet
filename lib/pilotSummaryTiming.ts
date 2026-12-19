import { authFetch } from './kloudSession';
import type { WritingSuggestion } from './replayWriting';

const pilot = 'http://127.0.0.1:5197';

export async function refineSummaryTiming(endpoint: string, suggestedAt: string, signal: AbortSignal,
  showApproval: (url: string) => void): Promise<{ suggestions: WritingSuggestion[]; suggestedAt: string }> {
  async function read(response: Response) {
    if (!response.ok) throw Error('Timing request failed');
    return response.json();
  }
  const request = (pilotTiming: string, timing?: unknown) => authFetch(endpoint, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, signal,
    body: JSON.stringify({ recommend: true, pilotTiming, suggestedAt, timing }),
  }).then(read);
  const local = (action: string, token = '', data = {}) => fetch(pilot, {
    method: 'POST', signal, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
    body: JSON.stringify({ action, ...data }),
  }).then(read);
  const { pilotAccount, transcript, seconds, budget } = await request('prepare');
  const key = 'simeet.pilot.' + pilotAccount;
  let token = '';
  try { token = localStorage.getItem(key) || ''; } catch { /* Session only. */ }
  if (!token || !(await local('status', token)).connected) {
    const { id, secret } = await local('connect');
    showApproval(pilot + '/authorize/' + id);
    for (;;) {
      await new Promise(resolve => setTimeout(resolve, 900));
      signal.throwIfAborted();
      const result = await local('poll', secret, { id });
      if (result.state === 'waiting') continue;
      if (result.state !== 'connected') throw Error('Pilot approval expired or declined');
      token = result.token;
      try { localStorage.setItem(key, token); } catch { /* Session only. */ }
      showApproval('');
      break;
    }
  }
  const timing = await local('summaryTiming', token, { transcript, seconds, budget });
  return request('apply', timing);
}
