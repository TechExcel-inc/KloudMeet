import { authFetch } from './kloudSession';
import { isSummaryLevel, type WritingProduct, type WritingSuggestion } from './replayWriting';

import { assistantNames } from './writingImprovements';

export const pilot = 'http://127.0.0.1:5197';

export { assistantNames };
export type Assistant = keyof typeof assistantNames;
export const assistantIds = Object.keys(assistantNames) as Assistant[];
export type Ready = { route: Assistant; model: string; active?: boolean; mcp?: boolean };

// New standard summaries have no assistant picker. Improve always has one.
export function writingRoute(type: unknown, mode: string, meetingOnly: boolean) {
  if (mode !== 'improve' && (mode !== 'new' || isSummaryLevel(type))) return 'default';
  return meetingOnly ? 'meeting' : 'pilot';
}

export function preferredAssistant(available: Ready[], last: string | null) {
  const active = available.filter(item => item.active);
  const candidates = active.length ? active : available;
  return candidates.find(item => item.route === last)?.route ?? candidates.find(item => item.route === 'pilot')?.route ?? candidates[0]?.route ?? '';
}

async function read(response: Response) {
  if (!response.ok) throw Error('Timing request failed');
  return response.json();
}

// Only the Meet endpoint can tell us that the recording manager must sign in.
// A rejected local Pilot grant has a different recovery path.
export class WritingRequestError extends Error {
  constructor(readonly reason: 'signInRequired' | 'readOnly' | 'writeChanged' | 'noTranscript' |
    'invalidSettings' | 'startFailed' | 'tryLater' | 'summaryLimit' | 'productAccessRequired' |
    'avatarUnavailable' | 'prepareFailed' | 'draftTooLong' | 'draftInvalid' | 'choosePresenter' |
    'avatarInvalid' | 'voiceMismatch' | 'writerTimeout') {
    super(reason);
  }
}

export async function readWritingResponse(response: Response) {
  if (response.ok) return response.json();
  const { status } = response;
  if (status === 401) throw new WritingRequestError('signInRequired');
  if (status === 402) throw new WritingRequestError('summaryLimit');
  if (status === 403) throw new WritingRequestError('readOnly');
  if (status === 429) throw new WritingRequestError('tryLater');
  if (status === 400) {
    const data = await response.json().catch(() => null);
    if (data?.code === 'PILOT_DRAFT_TOO_LONG') throw new WritingRequestError('draftTooLong');
    if (data?.code === 'PILOT_DRAFT_INVALID') throw new WritingRequestError('draftInvalid');
    if (data?.code === 'PRESENTER_REQUIRED') throw new WritingRequestError('choosePresenter');
    if (data?.code === 'AVATAR_INVALID') throw new WritingRequestError('avatarInvalid');
    if (data?.code === 'VOICE_MISMATCH') throw new WritingRequestError('voiceMismatch');
    throw new WritingRequestError('invalidSettings');
  }
  if (status === 409 || status === 500 || status === 503) {
    const data = await response.json().catch(() => null);
    if (data?.code === 'TRANSCRIPT_REQUIRED') throw new WritingRequestError('noTranscript');
    if (data?.code === 'PRODUCT_CONTEXT_REQUIRED') throw new WritingRequestError('productAccessRequired');
    if (data?.code === 'LIP_SYNC_UNAVAILABLE') throw new WritingRequestError('avatarUnavailable');
    if (data?.code === 'PILOT_PREPARE_FAILED') throw new WritingRequestError('prepareFailed');
  }
  throw new WritingRequestError(status === 409 || status === 404 ? 'writeChanged' : 'startFailed');
}

export class PilotApprovalError extends Error {
  constructor(readonly reason: 'expired' | 'denied') { super('Pilot approval ' + reason); }
}

export async function pilotAccess(pilotAccount: string, signal: AbortSignal, showApproval: (url: string) => void) {
  const local = (action: string, token = '', data = {}) => fetch(pilot, {
    method: 'POST', signal: AbortSignal.any([signal, AbortSignal.timeout(
      ['connect', 'status', 'poll'].includes(action) ? 12000 : 100000
    )]), headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
    body: JSON.stringify({ action, ...data }),
  }).then(read);
  const key = 'simeet.pilot.' + pilotAccount;
  let token = '';
  try { token = localStorage.getItem(key) || ''; } catch { /* Session only. */ }
  if (!token || !(await local('status', token)).connected) {
    const { id, secret, inlineApproval } = await local('connect');
    const deadline = Date.now() + 120000;
    showApproval(pilot + '/authorize/' + id + (inlineApproval ? '/inline' : ''));
    for (;;) {
      await new Promise(resolve => setTimeout(resolve, 900));
      signal.throwIfAborted();
      const result = await local('poll', secret, { id });
      if (result.state === 'waiting' && Date.now() < deadline) continue;
      if (result.state !== 'connected') throw new PilotApprovalError(result.state === 'denied' ? 'denied' : 'expired');
      token = result.token;
      try { localStorage.setItem(key, token); } catch { /* Session only. */ }
      showApproval('');
      break;
    }
  }
  return { token, send: (action: string, data: object) => local(action, token, data) };
}

async function authorizedPilot(...args: Parameters<typeof pilotAccess>) {
  return (await pilotAccess(...args)).send;
}

export async function refineSummaryTiming(endpoint: string, suggestedAt: string, signal: AbortSignal,
  showApproval: (url: string) => void, route: Assistant = 'pilot'): Promise<{ suggestions: WritingSuggestion[]; suggestedAt: string; localProducts?: WritingProduct[] }> {
  const request = (pilotTiming: string, timing?: unknown) => authFetch(endpoint, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, signal,
    body: JSON.stringify({ recommend: true, pilotTiming, suggestedAt, timing }),
  }).then(read);
  const { pilotAccount, transcript, seconds, budget, products } = await request('prepare');
  const send = await authorizedPilot(pilotAccount, signal, showApproval);
  const timing = await send('summaryTiming', { route, transcript, seconds, budget, products });
  const { localProducts, ...recommendation } = timing;
  const result = await request('apply', recommendation);
  if (Array.isArray(localProducts) && localProducts.length) {
    result.localProducts = localProducts;
    for (const item of result.suggestions) {
      const match = !item.productId && timing.suggestions.find((row: WritingSuggestion) => row.type === item.type &&
        (item.localProductRef !== undefined ? row.productId === item.localProductRef : row.name === item.name) &&
        localProducts.some((p: WritingProduct) => p.id < 0 && p.id === row.productId));
      if (match && (item.type === 'coding' || item.type === 'testing')) {
        item.productId = match.productId;
        item.productReason = typeof match.productReason === 'string' ? match.productReason.slice(0, 200) : undefined;
      }
    }
  }
  return result;
}

export type ReplayHandoff = (receipt?: string, path?: string) => void;

export async function composeWithPilot(endpoint: string, settings: object, route: Assistant,
  signal: AbortSignal, showApproval: (url: string) => void, localProduct?: string, onWriting?: () => void, onReplay?: (send: ReplayHandoff) => void) {
  const { pilotAccount, transcript, brief, sourceRevision } = await authFetch(endpoint, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.any([signal, AbortSignal.timeout(90000)]),
    body: JSON.stringify({ ...settings, pilotPrepare: true, exploreProducts: true }),
  }).then(readWritingResponse);
  const send = await authorizedPilot(pilotAccount, signal, showApproval);
  signal.throwIfAborted();
  onWriting?.();
  const recording = /^\/api\/recordings\/([\w-]{1,128})\/writing$/.exec(endpoint)?.[1];
  const result = await send('compose', { route, transcript, ...(onReplay ? { followReplay: true, recording } : {}), brief: localProduct ? { ...brief, product: localProduct } : brief })
    .catch(error => {
      if (error?.name === 'TimeoutError') throw new WritingRequestError('writerTimeout');
      throw error;
    });
  if (result?.stopped === true) throw new DOMException('Stopped in Pilot X', 'AbortError');
  // Older companions return only the draft. The run id belongs to the bridge, never to model output.
  const tracked = onReplay && /^[a-f0-9]{48}$/.test(result?.replayRun) && result?.draft;
  if (tracked) onReplay((receipt, path) => {
    void send('watchReplay', { id: result.replayRun, receipt, path }).catch(() => {
      // A dropped acknowledgement must not turn a successful save into a second submission.
      if (!signal.aborted) void send('watchReplay', { id: result.replayRun, receipt, path }).catch(() => {});
    });
  });
  const draft = tracked ? result.draft : result;
  signal.throwIfAborted();
  if (!Array.isArray(draft?.sections) || !draft.sections.length) throw new WritingRequestError('draftInvalid');
  return sourceRevision ? { ...draft, sourceRevision } : draft;
}

export async function analyzeImprovements(endpoint:string, settings:object, route:Assistant, signal:AbortSignal, showApproval:(url:string)=>void) {
  const {pilotAccount,transcript,brief} = await authFetch(endpoint,{
    method:'POST',headers:{'Content-Type':'application/json'},signal,
    body:JSON.stringify({...settings,pilotPrepare:true}),
  }).then(readWritingResponse);
  const send=await authorizedPilot(pilotAccount,signal,showApproval);
  const result=await send('improvementPlan',{route,transcript,brief});
  if (!result?.prompts || typeof result.prompts!=='object') throw Error('Missing improvement prompts');
  return {prompts:result.prompts,terms:result.termCorrections,source:brief.original+'\n'+transcript};
}
