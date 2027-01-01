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
