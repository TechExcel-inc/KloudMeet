import { afterEach, expect, it, vi } from 'vitest';
import { connectWriters, desktopUrl, showWriter } from '../pilotWriterConnection';

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

it('only launches a registered host, with no meeting details or execution grants', () => {
  expect(desktopUrl('pilot')).toBe('pilotx://open/codex');
  expect(desktopUrl('claude')).toBe('pilotx://open/claude');
  expect(desktopUrl('cursor')).toBeUndefined();
  expect(desktopUrl('copilot')).toBeUndefined();
});

it('does not open apps during passive discovery and supports older bridges', async () => {
  const assign = vi.fn();
  vi.stubGlobal('window', { location: { assign } });
  vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(Response.json({ routes: [
    { route: 'pilot', model: 'Astra' }, { route: 'untrusted', model: 'Other' }, null,
  ] })));
  const result = await connectWriters(new AbortController().signal);
  expect(result.routes).toEqual([{ route: 'pilot', model: 'Astra' }]);
  expect(result.desktopActivation).toBe(false);
  expect(assign).not.toHaveBeenCalled();
});

it('waits through a cold start without retrying any write, revealing data or launching twice', async () => {
  vi.useFakeTimers();
  const assign = vi.fn();
  vi.stubGlobal('window', { location: { assign } });
  const request = vi.fn().mockRejectedValueOnce(Error('offline')).mockResolvedValueOnce(Response.json({
    routes: [{ route: 'pilot', model: 'Astra' }], issues: { claude: 'signin', cursor: 'raw diagnostic' },
  }));
  vi.stubGlobal('fetch', request);
  const ready = connectWriters(new AbortController().signal, 'pilot');
  expect(assign).toHaveBeenCalledWith('pilotx://open/codex');
  await vi.advanceTimersByTimeAsync(950);
  expect((await ready).issues).toEqual({ claude: 'signin' });
  expect(assign).toHaveBeenCalledTimes(1);
  expect(request.mock.calls.map(call => JSON.parse(call[1].body))).toEqual([{ action: 'capabilities' }, { action: 'capabilities' }]);
});

it('cancels discovery when the user switches assistant or closes the dialog', async () => {
  vi.useFakeTimers();
  vi.stubGlobal('window', { location: { assign: vi.fn() } });
  const request = vi.fn().mockRejectedValue(Error('offline'));
  vi.stubGlobal('fetch', request);
  const controller = new AbortController();
  const result = connectWriters(controller.signal, 'claude');
  await vi.advanceTimersByTimeAsync(25);
  controller.abort();
  await expect(result).rejects.toMatchObject({ name: 'AbortError' });
  expect(request).toHaveBeenCalledTimes(1);
});

it('returns a bounded offline state when opening the desktop app is denied', async () => {
  vi.useFakeTimers();
  vi.stubGlobal('window', { location: { assign: () => { throw Error('denied'); } } });
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(Error('offline')));
  const result = connectWriters(new AbortController().signal, 'pilot');
  await vi.advanceTimersByTimeAsync(22000);
  expect(await result).toMatchObject({ offline: true, routes: [] });
});

it('uses the native activation capability and can re-show Pilot without resubmitting', async () => {
  const assign = vi.fn();
  const request = vi.fn().mockResolvedValueOnce(Response.json({
    routes: [{ route: 'pilot', model: 'Astra' }], desktopActivation: true,
  }));
  vi.stubGlobal('window', { location: { assign } });
  vi.stubGlobal('fetch', request);
  expect((await connectWriters(new AbortController().signal)).desktopActivation).toBe(true);
  expect(assign).not.toHaveBeenCalled();
  showWriter('pilot');
  showWriter('cursor');
  expect(assign).toHaveBeenCalledTimes(1);
  expect(assign).toHaveBeenCalledWith('pilotx://open/codex');
  expect(request).toHaveBeenCalledTimes(1);
});
