import { afterEach, expect, it, vi } from 'vitest';
import { watchMediaExpiry } from '../replayMedia';

afterEach(() => { vi.useRealTimers(); });

it('renews before expiry, catches a sleeping tab on return and coalesces competing wake events', async () => {
  vi.useFakeTimers();
  let visible = true;
  const renew = vi.fn(async (_signal: AbortSignal) => true);
  const watch = watchMediaExpiry(renew, () => visible);
  await vi.advanceTimersByTimeAsync(54*60_000);
  expect(renew).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(60_000);
  expect(renew).toHaveBeenCalledTimes(1);
  visible = false;
  await vi.advanceTimersByTimeAsync(2*24*60*60_000);
  expect(renew).toHaveBeenCalledTimes(1);
  visible = true;
  await Promise.all([watch.check(),watch.check(),watch.check()]);
  expect(renew).toHaveBeenCalledTimes(2);
  watch.stop();
  await vi.advanceTimersByTimeAsync(3600_000);
  expect(renew).toHaveBeenCalledTimes(2);
  expect(renew.mock.calls[1][0].aborted).toBe(true);
});

it('retries transient renewal errors on a bounded schedule and cancels when unmounted', async () => {
  vi.useFakeTimers();
  const renew = vi.fn(async () => true).mockRejectedValueOnce(new Error('offline'));
  const watch = watchMediaExpiry(renew, () => true);
  await vi.advanceTimersByTimeAsync(55*60_000 + 29_999);
  expect(renew).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(1);
  expect(renew).toHaveBeenCalledTimes(2);
  watch.stop();
  expect(vi.getTimerCount()).toBe(0);
});
