import { EventEmitter } from 'node:events';
import { expect, it, vi } from 'vitest';
import { writingActivity } from './activity.cjs';
import { compositionPrompt, writingJob } from './writing.mjs';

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
  const activity = writingActivity({ app, session: { fromPartition: name => name }, ipcMain }, { codex: 5295, claude: 5296 });
  const ready = async (senderFrame = frame) => {
    ipcMain.emit('simeet:ready', { sender: web, senderFrame });
    await Promise.resolve();
  };
  const send = (phase, id = 'a') => activity.update({ id, host: 'codex', kind: 'summary', phase, transcript: 'private' });
  return { web, app, ready, send, activity };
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
