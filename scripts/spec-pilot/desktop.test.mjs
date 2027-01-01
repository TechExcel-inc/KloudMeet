import { test, vi } from 'vitest';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { supervise } from './desktop.cjs';

test('one writing service survives a failure, then stops with the parent', async () => {
  vi.useFakeTimers();
  const children = [];
  const stop = supervise('/pilot-app', (script, args, opts) => {
    assert.equal(opts.env.EAD_PILOT_ROOT, '/pilot-app');
    assert.equal(opts.env.NODE_OPTIONS, undefined);
    assert.equal(opts.env.ELECTRON_RUN_AS_NODE, undefined);
    assert.deepEqual(args, []);
    const child = new EventEmitter();
    child.connected = true;
    child.disconnect = () => { child.connected = false; child.emit('exit'); };
    children.push(child);
    return child;
  });
  assert.equal(children.length, 1);
  children[0].emit('exit');
  await vi.advanceTimersByTimeAsync(1100);
  assert.equal(children.length, 2);
  stop();
  assert.equal(children[1].connected, false);
  await vi.advanceTimersByTimeAsync(60000);
  vi.useRealTimers();
  assert.equal(children.length, 2);
});

test('only the live desktop child can report writing activity', () => {
  const child = new EventEmitter();
  const activity = { update: vi.fn(), clear: vi.fn() };
  const stop = supervise('/pilot-app', (_script, _args, opts) => {
    assert.equal(opts.env.SIMEET_DESKTOP_ACTIVATION, '1');
    return child;
  }, activity);
  child.emit('message', 'listening');
  const msg = { type: 'writing', host: 'codex', phase: 'writing' };
  child.emit('message', msg);
  stop();
  child.emit('message', msg);
  assert.deepEqual(activity.update.mock.calls, [[msg]]);
  assert.equal(activity.clear.mock.calls.length, 1);
});

test('sends Stop to the live writing child and never terminates the companion', () => {
  const child = Object.assign(new EventEmitter(), { connected: true, send: vi.fn(), disconnect: vi.fn() });
  const activity = { onStop: vi.fn(), clear: vi.fn() };
  const close = supervise('/pilot-app', () => child, activity);
  const stop = activity.onStop.mock.calls[0][0];
  assert.equal(stop('my-run'), true);
  assert.deepEqual(child.send.mock.calls[0][0], { type: 'stopWriting', id: 'my-run' });
  assert.equal(child.disconnect.mock.calls.length, 0);
  close();
  assert.equal(stop('my-run'), false);
});
