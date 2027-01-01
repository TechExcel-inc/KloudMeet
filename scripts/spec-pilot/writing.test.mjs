import { EventEmitter } from 'node:events';
import { expect, it, vi } from 'vitest';
import { writingActivity } from './activity.cjs';
import { compositionPrompt, writingHost } from './writing.mjs';

it('limits foreground activation to a selected desktop writer improving an existing write', () => {
  const request = { action: 'compose', route: 'pilot', brief: { original: 'Current write' } };
  expect(writingHost(request)).toBe('codex');
  expect(writingHost({ ...request, route: 'claude' })).toBe('claude');
  expect(writingHost({ ...request, brief: {} })).toBeUndefined();
  for (const action of ['capabilities', 'improvementPlan', 'summaryTiming', 'status'])
    expect(writingHost({ ...request, action })).toBeUndefined();
  for (const route of ['cursor', 'copilot', 'pilotx://open/codex', 'unknown'])
    expect(writingHost({ ...request, route })).toBeUndefined();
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

it('restores only the requested window, clears the activity on completion and never refocuses on finish', async () => {
  vi.useFakeTimers();
  try {
    const web = Object.assign(new EventEmitter(), {
      session: 'persist:pilot-codex', isLoadingMainFrame: () => false, isDestroyed: () => false,
      insertCSS: vi.fn().mockResolvedValueOnce('first').mockResolvedValueOnce('second'),
      removeInsertedCSS: vi.fn().mockResolvedValue(undefined),
    });
    const app = { emit: vi.fn(), focus: vi.fn(), getLocale: () => 'en' };
    const activity = writingActivity({ app, session: { fromPartition: name => name },
      BrowserWindow: { getAllWindows: () => [{ webContents: { session: 'persist:pilot-claude' } }, { webContents: web }] } });
    activity.update('bad', 'writing');
    activity.update('codex', 'drafted');
    expect(app.emit).not.toHaveBeenCalled();
    activity.update('codex', 'writing');
    await Promise.resolve();
    expect(app.emit).toHaveBeenCalledWith('open-url', expect.anything(), 'pilotx://open/codex');
    expect(web.insertCSS).toHaveBeenCalledWith(expect.stringContaining('Improving AI Write'));
    activity.update('codex', 'drafted');
    expect(app.emit).toHaveBeenCalledTimes(1);
    expect(web.removeInsertedCSS).toHaveBeenCalledWith('first');
    await vi.advanceTimersByTimeAsync(6000);
    expect(web.removeInsertedCSS).toHaveBeenCalledWith('second');
    expect(web.listenerCount('did-finish-load')).toBe(0);
  } finally { vi.useRealTimers(); }
});
