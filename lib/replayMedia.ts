// The replay API signs all the media for one hour. Keep the current write,
// player and edits mounted while renewing only the authorized media URLs.
export const MEDIA_LIFETIME_SECONDS = 3600;
const EARLY_MS = 5 * 60_000;
const RETRY_MS = 30_000;

export function watchMediaExpiry(
  renew: (signal: AbortSignal) => Promise<boolean>,
  visible: () => boolean,
  lifetimeMs = MEDIA_LIFETIME_SECONDS * 1000,
) {
  let due = Date.now() + lifetimeMs - EARLY_MS;
  let running = false;
  let timer: ReturnType<typeof setTimeout>;
  const controller = new AbortController();

  async function check() {
    if (controller.signal.aborted || running) return;
    clearTimeout(timer);
    // A background tab may have been suspended for days. Do not depend on
    // timer ticks to know how long it has been asleep.
    if (Date.now() >= due) {
      if (!visible()) return;
      running = true;
      const started = Date.now();
      const ok = await renew(controller.signal).catch(() => false);
      running = false;
      if (controller.signal.aborted) return;
      due = ok ? started + lifetimeMs - EARLY_MS : Date.now() + RETRY_MS;
    }
    timer = setTimeout(check, Math.max(0, due - Date.now()));
  }
  void check();
  return {
    check,
    stop() {
      clearTimeout(timer);
      controller.abort();
    },
  };
}
