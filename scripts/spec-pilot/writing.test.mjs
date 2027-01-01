import { EventEmitter } from 'node:events';
import { expect, it, vi } from 'vitest';
import { writingActivity } from './activity.cjs';
import { compositionPrompt, writingJob, replayTracker, writingPreview } from './writing.mjs';

it('opens only for interactive desktop writing jobs and omits meeting data', () => {
  const request = { action: 'compose', route: 'pilot', brief: { original: 'Current write' } };
  expect(writingJob(request)).toEqual({ host: 'codex', kind: 'write', improve: true, intro: false, recap: false });
  expect(writingJob({ ...request, route: 'claude' })?.host).toBe('claude');
  expect(writingJob({ ...request, brief: {} })).toBeUndefined();
  for (const action of ['capabilities', 'improvementPlan', 'summaryTiming', 'status'])
    expect(writingJob({ ...request, action })).toBeUndefined();
  for (const route of ['cursor', 'copilot', 'pilotx://open/codex', 'unknown'])
    expect(writingJob({ ...request, route })).toBeUndefined();
});

it.each([[], ['avatarIntro'], ['avatarClosing'], ['avatarIntro', 'avatarClosing']].map(areas => ({ areas })))(
  'describes only the selected presenter fields in the JSON schema ($areas)', ({ areas }) => {
    const text = compositionPrompt({ original: 'Current write', areas }, 'Test', []);
    const schema = JSON.parse(text.split('requested in brief.direction: ')[1].split('\n')[0]);
    for (const key of ['avatarIntro', 'avatarClosing']) expect(Object.hasOwn(schema, key)).toBe(areas.includes(key));
    expect(schema.sections).toHaveLength(1);
    expect(text).toContain('Group related turns by topic');
    expect(text).not.toContain('separate speakers');
  });

it.each([
  ['brief','summary'], ['detail','summary'], ['coding','coding'], ['testing','testing'], ['recap','recap'],
])('opens a new %s write and a revision in the right wizard', (type, kind) => {
  const brief = { name: 'Private', type, areas: ['avatarIntro', 'avatarClosing'] };
  const request = { action: 'compose', brief };
  expect(writingJob(request)).toEqual({ host: 'codex', kind, improve: false, intro: true, recap: true });
  expect(writingJob({ ...request, brief: { ...brief, original: 'text' } })).toMatchObject({ kind, improve: true });
  if (['coding','testing'].includes(type))
    expect(writingJob({ ...request, brief: { ...brief, scope: 'Combined coding and testing spec' } }).kind).toBe('combined');
});

function fixture() {
  const frame = { url: 'http://127.0.0.1:5295/' };
  const web = Object.assign(new EventEmitter(), {
    session: 'persist:pilot-codex', mainFrame: frame, isDestroyed: () => false,
    insertCSS: vi.fn().mockResolvedValue('css'), send: vi.fn(),
  });
  const app = { emit: vi.fn(), focus: vi.fn(), getLocale: () => 'en' };
  const ipcMain = new EventEmitter();
  const shell = { openExternal: vi.fn().mockResolvedValue(undefined) };
  const activity = writingActivity({ app, shell, session: { fromPartition: name => name }, ipcMain }, { codex: 5295, claude: 5296 });
  const ready = async (senderFrame = frame) => {
    ipcMain.emit('simeet:ready', { sender: web, senderFrame });
    await Promise.resolve();
  };
  const send = (phase, id = 'a') => activity.update({ id, host: 'codex', kind: 'summary', phase, transcript: 'private' });
  return { web, app, ready, send, activity, ipcMain, shell };
}

it('replays the current step on cold start and reload, without reactivating on progress or leaking content', async () => {
  const { web, app, ready, send } = fixture();
  send('preparing');
  send('writing');
  expect(web.send).not.toHaveBeenCalled();
  await ready({ url: 'http://127.0.0.1:5295/' });
  expect(web.send).not.toHaveBeenCalled();
  await ready();
  expect(web.send).toHaveBeenCalledWith('simeet:writing', expect.objectContaining({ step: 1, phase: 'writing' }));
  expect(web.send.mock.calls[0][1]).not.toHaveProperty('transcript');
  web.emit('did-navigate');
  send('returning');
  expect(web.send).toHaveBeenCalledTimes(1);
  await ready();
  expect(web.send.mock.calls.at(-1)[1].step).toBe(2);
  send('drafted');
  send('writing');
  expect(web.send.mock.calls.at(-1)[1].phase).toBe('drafted');
  expect(app.emit).toHaveBeenCalledTimes(1);
  expect(app.emit).toHaveBeenCalledWith('open-url', expect.anything(), 'pilotx://open/codex');
});

it('isolates retries, cancellation, stale replies and a disconnected worker', async () => {
  const { web, app, ready, send, activity } = fixture();
  await ready();
  send('writing');
  send('preparing');
  send('preparing');
  send('cancelled');
  expect(web.send.mock.calls.at(-1)[1].phase).toBe('cancelled');
  send('preparing', 'b');
  send('drafted', 'a');
  expect(web.send.mock.calls.at(-1)[1].phase).toBe('preparing');
  activity.clear();
  expect(web.send.mock.calls.at(-1)[1]).toMatchObject({ phase: 'failed', id: 'b' });
  expect(app.emit).toHaveBeenCalledTimes(2);
});

it('requests distinct closing lines only for the two-presenter option', () => {
  for (const duet of [true, false]) {
    const prompt = compositionPrompt({ areas: ['avatarClosing'], duet }, 'Test', []);
    expect(prompt.includes('"avatarNext"')).toBe(duet);
  }
});

it('tracks only the paired run and opens the exact meeting on click after media completion', async () => {
  vi.useFakeTimers();
  try {
    const { web, ready, send, activity, ipcMain, shell } = fixture();
    await ready();
    send('preparing');
    send('writing');
    send('returning');
    const origin = 'https://meet.kloud.cn';
    const path = '/recordings/key?write=legacy-5';
    const request = vi.fn().mockResolvedValueOnce(Response.json({phase:'rendering'}))
      .mockResolvedValueOnce(Response.json({phase:'ready'}));
    const tracker = replayTracker(request);
    const click = (id, senderFrame = web.mainFrame) => ipcMain.emit('simeet:play', {sender:web, senderFrame}, id);
    const info = {id:'a', receipt:'test', path};
    tracker.begin('a', origin, 'grant', (phase, playback) => activity.update({ id:'a', host:'codex', phase, playback }));
    expect(() => tracker.attach(info, origin, 'wrong')).toThrow();
    tracker.attach(info, origin, 'grant');
    expect(() => tracker.attach(info, origin, 'grant')).toThrow();
    await vi.advanceTimersByTimeAsync(10);
    expect(web.send.mock.calls.at(-1)[1].phase).toBe('rendering');
    click('a');
    await vi.advanceTimersByTimeAsync(6000);
    expect(web.send.mock.calls.at(-1)[1].phase).toBe('ready');
    expect(JSON.stringify(web.send.mock.calls)).not.toContain(path);
    click('stale');
    click('a', {});
    expect(shell.openExternal).not.toHaveBeenCalled();
    click('a');
    expect(shell.openExternal).toHaveBeenCalledWith(origin + path);
    expect(request).toHaveBeenCalledTimes(2);
  } finally { vi.useRealTimers(); }
});

it('never loads an arbitrary URL supplied with a handoff', () => {
  const request = vi.fn(), report = vi.fn();
  const tracker = replayTracker(request);
  tracker.begin('a','origin','grant',report);
  tracker.attach({ id:'a', path:'https://other.test/', receipt:'ticket' },'origin','grant');
  expect(report).toHaveBeenLastCalledWith('unconfirmed');
  expect(request).not.toHaveBeenCalled();
});

it('previews cited topics and workflows without passing through prompts, URLs or fabricated test results', () => {
  const info = writingPreview({original:'private',areas:['visuals','avatarIntro'],product:'SiMeet'},
    '[0] [line 17] Unidentified speaker: private', ['Test'], {
      title:'Workshop\noptions',description:'[[speaker:member:1]] See https://example.com/private ' + 'a'.repeat(600),
      avatarIntro:'Introduction',avatarClosing:'unrequested',tests:'passed',
      sections:[{title:'Topic',text:'See https://example.com/private',visual:'workflow',workflow:['Start','Save'],
        sourceLineIds:[17,'L17',22],presenter:'window'}, {title:'Question',text:'Open',sourceLineIds:[4]}],
    });
  expect(info).toMatchObject({siMeet:true,lines:1,features:1,intro:'Introduction',recap:'',
    sections:[{references:1,presenter:'window',flow:['Start','Save']},{references:0}]});
  expect(info.title).toBe('Workshop options');
  expect(info.description).toHaveLength(480);
  expect(JSON.stringify(info)).not.toMatch(/private|example|passed|unrequested|member:1/);
});

it('keeps reporting scene progress and gates the embedded preview on the matching window', async () => {
  const {web,ready,send,activity,ipcMain,shell}=fixture();
  await ready();
  for (const phase of ['preparing','writing','returning','saving']) send(phase);
  const playback='https://meet.kloud.cn/recordings/abc?write=legacy-5';
  const render=done=>activity.update({host:'codex',id:'a',phase:'rendering',playback,progress:{done,total:6}});
  render(1);
  render(4);
  expect(web.send.mock.calls.at(-1)[1]).toMatchObject({progress:{done:4,total:6},canPreview:true});
  const n=web.send.mock.calls.length;
  render(4);
  ipcMain.emit('simeet:preview',{sender:web,senderFrame:{}},'a');
  ipcMain.emit('simeet:preview',{sender:web,senderFrame:web.mainFrame},'old');
  expect(web.send.mock.calls).toHaveLength(n);
  ipcMain.emit('simeet:preview',{sender:web,senderFrame:web.mainFrame},'a');
  expect(web.send).toHaveBeenLastCalledWith('simeet:frame','a',playback+'&view=playback');
  expect(shell.openExternal).not.toHaveBeenCalled();
});

it('accepts Stop only from the owning main frame for the running job', async () => {
  const { web, ready, send, activity, ipcMain } = fixture();
  const stop = vi.fn(() => true);
  activity.onStop(stop);
  await ready();
  send('preparing');
  const click = (id, senderFrame = web.mainFrame) => ipcMain.emit('simeet:stop', { sender: web, senderFrame }, id);
  click('old');
  click('a', {});
  expect(stop).not.toHaveBeenCalled();
  click('a');
  expect(stop).toHaveBeenCalledWith('a');
  send('cancelled');
  click('a');
  expect(stop).toHaveBeenCalledTimes(1);
});

it('stops only the selected replay poll and ignores a late completion', async () => {
  vi.useFakeTimers();
  try {
    const report = vi.fn();
    let finish;
    const request = vi.fn(() => new Promise(resolve => { finish = resolve; }));
    const tracker = replayTracker(request);
    const origin = 'https://meet.kloud.cn';
    const path = '/recordings/key?write=legacy-5';
    tracker.begin('a', origin, 'grant', report);
    tracker.begin('b', origin, 'grant', vi.fn());
    tracker.attach({ id: 'a', path, receipt: 'test' }, origin, 'grant');
    tracker.stop('b');
    expect(request.mock.calls[0][1].signal.aborted).toBe(false);
    tracker.stop('a');
    expect(request.mock.calls[0][1].signal.aborted).toBe(true);
    finish(Response.json({phase: 'ready'}));
    await vi.advanceTimersByTimeAsync(130000);
    expect(report.mock.calls).toEqual([['saving'], ['cancelled']]);
    expect(request).toHaveBeenCalledTimes(1);
  } finally { vi.useRealTimers(); }
});

it('keeps published summaries scoped to the active writing job and rejects late updates', async () => {
  const {web, ready, send, activity} = fixture();
  await ready();
  send('preparing');
  send('writing');
  const summary = {phase:'summary', id:'a', host:'codex', summary:'Checked ownership', content:'not a summary'};
  activity.update({...summary,id:'unrelated'});
  activity.update({...summary,host:'claude'});
  activity.update(summary);
  activity.update(summary);
  send('returning');
  activity.update({...summary,summary:'Late update'});
  const run = web.send.mock.calls.at(-1)[1];
  expect(run.phase).toBe('returning');
  expect(run.summaries).toEqual(['Checked ownership']);
  expect(run).not.toHaveProperty('content');
  send('preparing','b');
  expect(web.send.mock.calls.at(-1)[1].summaries).toBeUndefined();
});
