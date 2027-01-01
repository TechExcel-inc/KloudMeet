import { afterEach, expect, it, vi } from 'vitest';
import { authFetch } from '../kloudSession';
import { analyzeImprovements, composeWithPilot, preferredAssistant, readWritingResponse, refineSummaryTiming, writingRoute } from '../pilotSummaryTiming';

vi.mock('../kloudSession', () => ({ authFetch: vi.fn() }));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

const input = { pilotAccount: 'mock', transcript: 'Synthetic transcript', seconds: 420, budget: { usable: 315 } };
const timing = { briefSeconds: 20, detailSeconds: 75, briefOnly: false, engineeringPrimary: false, suggestions: [] };

it('checks the account grant before sharing excerpts and sends only recommendations back to the recording', async () => {
  vi.stubGlobal('localStorage', { getItem: (key: string) => key === 'simeet.pilot.mock' ? 'grant' : null });
  const local = vi.fn().mockResolvedValueOnce(Response.json({ connected: true })).mockResolvedValueOnce(Response.json(timing));
  vi.stubGlobal('fetch', local);
  vi.mocked(authFetch).mockResolvedValueOnce(Response.json(input)).mockResolvedValueOnce(Response.json({ suggestions: [], suggestedAt: 'new' }));
  const result = await refineSummaryTiming('/writing', 'old', new AbortController().signal, vi.fn());
  expect(result.suggestedAt).toBe('new');
  expect(JSON.parse(local.mock.calls[0][1].body)).toEqual({ action: 'status' });
  expect(JSON.parse(local.mock.calls[1][1].body)).toMatchObject({ action: 'summaryTiming', transcript: input.transcript });
  expect(JSON.parse(String(vi.mocked(authFetch).mock.calls[1][1]?.body))).toEqual({
    recommend: true, pilotTiming: 'apply', suggestedAt: 'old', timing,
  });
});

it('keeps the transcript private and the old suggestions intact if connection fails', async () => {
  vi.mocked(authFetch).mockResolvedValueOnce(Response.json(input));
  vi.stubGlobal('localStorage', { getItem: () => null });
  const local = vi.fn().mockRejectedValue(Error('offline'));
  vi.stubGlobal('fetch', local);
  await expect(refineSummaryTiming('/writing', 'old', new AbortController().signal, vi.fn())).rejects.toThrow('offline');
  expect(JSON.parse(local.mock.calls[0][1].body)).toEqual({ action: 'connect' });
  expect(authFetch).toHaveBeenCalledTimes(1);
});

it('prefers a running ready tool and never chooses an unavailable remembered tool', () => {
  const codex = { route: 'pilot' as const, model: 'Astra', active: true };
  const claude = { route: 'claude' as const, model: 'Claude Code', active: false };
  expect(preferredAssistant([codex, claude], 'claude')).toBe('pilot');
  expect(preferredAssistant([codex, { ...claude, active: true }], 'claude')).toBe('claude');
  expect(preferredAssistant([codex, { ...claude, active: true }], 'cursor')).toBe('pilot');
  expect(preferredAssistant([], 'pilot')).toBe('');
});

it('uses the selected assistant for composition and never retries with another provider', async () => {
  vi.stubGlobal('localStorage', { getItem: () => 'grant' });
  vi.mocked(authFetch).mockResolvedValueOnce(Response.json({ ...input, brief: { type: 'coding' } }));
  const local = vi.fn().mockResolvedValueOnce(Response.json({ connected: true })).mockRejectedValueOnce(Error('offline'));
  vi.stubGlobal('fetch', local);
  await expect(composeWithPilot('/writing', {}, 'claude', new AbortController().signal, vi.fn(), 'SiMeet')).rejects.toThrow('offline');
  expect(JSON.parse(String(vi.mocked(authFetch).mock.calls[0][1]?.body))).toMatchObject({pilotPrepare:true, exploreProducts:true});
  expect(JSON.parse(local.mock.calls[1][1].body)).toMatchObject({ action: 'compose', route: 'claude', brief: { product: 'SiMeet' } });
  expect(local).toHaveBeenCalledTimes(2);
  expect(authFetch).toHaveBeenCalledTimes(1);
});

it('keeps local catalog entries out of the hosted catalog when linking is unavailable', async () => {
  vi.stubGlobal('localStorage', { getItem: () => 'grant' });
  const localProducts = [{ id: -4, name: 'Private workspace product', coding: true, testing: true }];
  const response = { ...timing, suggestions: [{ type: 'coding', productId: -4 }], localProducts };
  vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(Response.json({ connected: true })).mockResolvedValueOnce(Response.json(response)));
  vi.mocked(authFetch).mockResolvedValueOnce(Response.json(input)).mockResolvedValueOnce(Response.json({ suggestions: [{ type: 'coding' }] }));
  const result = await refineSummaryTiming('/writing', 'old', new AbortController().signal, vi.fn());
  expect(result.suggestions[0].productId).toBe(-4);
  expect(String(vi.mocked(authFetch).mock.calls[1][1]?.body)).not.toContain('Private workspace product');
});

it('tailors selected areas with an authorized Pilot without creating a draft',async()=>{
  vi.stubGlobal('localStorage',{getItem:()=> 'grant'});
  const prompts={terms:'Check the P1 product name'};
  const local=vi.fn().mockResolvedValueOnce(Response.json({connected:true})).mockResolvedValueOnce(Response.json({prompts}));
  vi.stubGlobal('fetch',local);
  vi.mocked(authFetch).mockResolvedValueOnce(Response.json({...input,brief:{areas:['terms'],original:'The P1 review'}}));
  const result=await analyzeImprovements('/writing',{areas:['terms']},'pilot',new AbortController().signal,vi.fn());
  expect(result.prompts).toEqual(prompts);
  expect(JSON.parse(local.mock.calls[1][1].body)).toMatchObject({action:'improvementPlan',brief:{areas:['terms']}});
  expect(authFetch).toHaveBeenCalledTimes(1);
});

it.each(['expired', 'denied'])('stops before composing when approval is %s', async state => {
  vi.useFakeTimers();
  try {
    vi.stubGlobal('localStorage', { getItem: () => null });
    vi.mocked(authFetch).mockResolvedValueOnce(Response.json({ ...input, brief: { type: 'brief' } }));
    const local = vi.fn().mockResolvedValueOnce(Response.json({id:'request',secret:'private'}))
      .mockResolvedValueOnce(Response.json({state}));
    vi.stubGlobal('fetch',local);
    const show = vi.fn();
    const writing = vi.fn();
    const result = composeWithPilot('/writing', {}, 'pilot', new AbortController().signal, show, undefined, writing);
    const rejected = expect(result).rejects.toMatchObject({reason:state});
    await vi.advanceTimersByTimeAsync(1000);
    await rejected;
    expect(show).toHaveBeenCalledWith('http://127.0.0.1:5197/authorize/request');
    expect(writing).not.toHaveBeenCalled();
    expect(local).toHaveBeenCalledTimes(2);
  } finally { vi.useRealTimers(); }
});

it.each(['brief', 'detail'])('uses the chosen writer for improving %s while keeping new summaries independent', type => {
  expect(writingRoute(type,'improve',false)).toBe('pilot');
  expect(writingRoute(type,'improve',true)).toBe('meeting');
  expect(writingRoute(type,'new',false)).toBe('default');
  expect(writingRoute(type,'regenerate',false)).toBe('default');
});

it('reports a lost Meet session before any call to the local assistant', async () => {
  const local = vi.fn();
  vi.stubGlobal('fetch', local);
  vi.mocked(authFetch).mockResolvedValueOnce(new Response(null, { status: 401 }));
  await expect(composeWithPilot('/writing', {}, 'pilot', new AbortController().signal, vi.fn()))
    .rejects.toMatchObject({ reason: 'signInRequired' });
  expect(local).not.toHaveBeenCalled();
});

it.each([[401, 'signInRequired'], [402, 'summaryLimit'], [403, 'readOnly'], [404, 'writeChanged'], [409, 'writeChanged'],
  [429, 'tryLater'], [400, 'invalidSettings'], [500, 'startFailed']] as const)(
  'offers the right recovery when saving returns HTTP %s', async (status, reason) => {
    await expect(readWritingResponse(new Response(null, { status }))).rejects.toMatchObject({ reason });
  },
);

it('recognizes a missing transcript independently of the translated server message', async () => {
  const response = Response.json({ code: 'TRANSCRIPT_REQUIRED', error: '需要会议转写' }, { status: 409 });
  await expect(readWritingResponse(response)).rejects.toMatchObject({ reason: 'noTranscript' });
});

it.each([
  [400, 'PILOT_DRAFT_INVALID', 'draftInvalid'],
  [400, 'PILOT_DRAFT_TOO_LONG', 'draftTooLong'],
  [400, 'PRESENTER_REQUIRED', 'choosePresenter'],
  [400, 'AVATAR_INVALID', 'avatarInvalid'],
  [400, 'VOICE_MISMATCH', 'voiceMismatch'],
  [503, 'PRODUCT_CONTEXT_REQUIRED', 'productAccessRequired'],
  [503, 'LIP_SYNC_UNAVAILABLE', 'avatarUnavailable'],
  [500, 'PILOT_PREPARE_FAILED', 'prepareFailed'],
] as const)('identifies %s %s before contacting the local writer', async (status, code, reason) => {
  const local = vi.fn();
  vi.stubGlobal('fetch', local);
  vi.mocked(authFetch).mockResolvedValueOnce(Response.json({ code }, { status }));
  await expect(composeWithPilot('/writing', {}, 'pilot', new AbortController().signal, vi.fn()))
    .rejects.toMatchObject({ reason });
  expect(local).not.toHaveBeenCalled();
});

it.each(['cancel', 'timeout', 'empty'])('prevents a save when Pilot composition ends with %s', async outcome => {
  const controller = new AbortController();
  vi.stubGlobal('localStorage', { getItem: () => 'grant' });
  vi.mocked(authFetch).mockResolvedValueOnce(Response.json({ ...input, brief: { type: 'brief' } }));
  const local = vi.fn().mockResolvedValueOnce(Response.json({ connected: true })).mockImplementationOnce(async () => {
    if (outcome === 'timeout') throw new DOMException('Timed out', 'TimeoutError');
    if (outcome === 'cancel') controller.abort();
    return Response.json({ sections: outcome === 'empty' ? [] : [{ title: 'Topic', text: 'A late response' }] });
  });
  vi.stubGlobal('fetch', local);
  const writing = vi.fn();
  await expect(composeWithPilot('/writing', {}, 'pilot', controller.signal, vi.fn(), undefined, writing))
    .rejects.toMatchObject(outcome === 'cancel' ? { name: 'AbortError' } :
      { reason: outcome === 'timeout' ? 'writerTimeout' : 'draftInvalid' });
  expect(writing).toHaveBeenCalledOnce();
  expect(authFetch).toHaveBeenCalledOnce();
});

it('keeps desktop run IDs outside of the draft and sends the receipt after save', async () => {
  vi.stubGlobal('localStorage', { getItem: () => 'grant' });
  const replayRun = 'a'.repeat(48);
  const draft = { sections: [{ title: 'Title', text: 'Text' }] };
  const local = vi.fn().mockResolvedValueOnce(Response.json({connected:true}))
    .mockResolvedValueOnce(Response.json({draft, replayRun})).mockResolvedValueOnce(Response.json({accepted:true}));
  vi.stubGlobal('fetch', local);
  vi.mocked(authFetch).mockResolvedValueOnce(Response.json({ ...input, brief: {original:'Test'} }));
  const receive = vi.fn();
  expect(await composeWithPilot('/writing', {}, 'claude', new AbortController().signal, vi.fn(), undefined, undefined, receive)).toEqual(draft);
  expect(JSON.parse(local.mock.calls[1][1].body)).toMatchObject({followReplay:true, route:'claude'});
  expect(local).toHaveBeenCalledTimes(2);
  receive.mock.calls[0][0]('receipt','/recordings/key?write=legacy-5');
  expect(JSON.parse(local.mock.calls[2][1].body)).toEqual({
    action:'watchReplay',receipt:'receipt',path:'/recordings/key?write=legacy-5',id:replayRun,
  });
});

it('routes Live product to the current recording and treats a desktop stop as cancellation', async () => {
  vi.stubGlobal('localStorage', { getItem: () => 'grant' });
  const local = vi.fn().mockResolvedValueOnce(Response.json({ connected: true }))
    .mockResolvedValueOnce(Response.json({ stopped: true }));
  vi.stubGlobal('fetch', local);
  vi.mocked(authFetch).mockResolvedValueOnce(Response.json({ ...input, brief: { type: 'recap' } }));
  const receive = vi.fn();
  await expect(composeWithPilot('/api/recordings/abc-12/writing', {}, 'pilot',
    new AbortController().signal, vi.fn(), undefined, undefined, receive)).rejects.toMatchObject({ name: 'AbortError' });
  expect(JSON.parse(local.mock.calls[1][1].body)).toMatchObject({ action: 'compose', recording: 'abc-12' });
  expect(receive).not.toHaveBeenCalled();
});
