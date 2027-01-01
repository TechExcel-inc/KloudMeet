import { afterEach, expect, test, vi } from 'vitest';
import { connectReplayChecks } from '../replayProductChecks';

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

test.each([5195,5196,5295,5296])('only a trusted Pilot parent and matching replay can invoke a listed check (%i)', async port => {
  vi.useFakeTimers();
  const parent = { postMessage: vi.fn() };
  const addEventListener = vi.fn();
  vi.stubGlobal('window', { parent, addEventListener, removeEventListener: vi.fn() });
  vi.stubGlobal('document', { querySelector: () => null });
  vi.stubGlobal('KeyboardEvent', class { key = 'Escape'; });
  const trigger = {
    getClientRects: () => [1], scrollIntoView: vi.fn(), click: vi.fn(() => { menu.open = true; }),
    dispatchEvent: vi.fn(() => { menu.open = false; })
  };
  const menu = { open: false, isConnected: true, querySelector: () => trigger, querySelectorAll: () => [trigger] };
  const disconnect = connectReplayChecks('demo', { current: menu as unknown as HTMLDetailsElement }, { current: null }, false);
  const receive = addEventListener.mock.calls[0][1];
  const data = { type: 'pilot-run-check', requestId: 'abc', recording: 'demo', action: 'writes' };
  const event = { origin: 'http://127.0.0.1:' + port, source: parent, data };
  await receive({ ...event, origin: 'https://example.org' });
  await receive({ ...event, source: {} });
  await receive({ ...event, data: { ...data, recording: 'other' } });
  await receive({ ...event, data: { ...data, action: 'delete' } });
  expect(trigger.click).not.toHaveBeenCalled();
  expect(parent.postMessage).not.toHaveBeenCalled();
  const pending = receive(event);
  expect(menu.open).toBe(true);
  await vi.advanceTimersByTimeAsync(800);
  await pending;
  expect(menu.open).toBe(false);
  expect(parent.postMessage).toHaveBeenCalledWith({ type: 'pilot-check-result', requestId: 'abc', status: 'passed' }, event.origin);
  await receive({ ...event, data: { ...data, action: 'create' } });
  expect(parent.postMessage).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'blocked' }), event.origin);
  disconnect();
});
