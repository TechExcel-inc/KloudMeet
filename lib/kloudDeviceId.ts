import { randomString } from '@/lib/client-utils';
import { isToolbarMobileUserAgent } from '@/lib/useToolbarIsMobile';

const STORAGE_KEY = 'kloud-device-id';
const DEVICE_RE = /^[a-z0-9]{4,32}$/;

function readDeviceId(store: Storage): string | null {
  const value = store.getItem(STORAGE_KEY)?.trim();
  return value && DEVICE_RE.test(value) ? value : null;
}

/**
 * LiveKit 身份后缀。
 * 电脑仍按标签页存在 sessionStorage，两个窗口互不抢同一个身份。
 * 手机存在 localStorage：再次打开链接还是这台设备，不会把正在进入的自己踢出去。
 */
export function getKloudDeviceId(): string {
  if (typeof window === 'undefined') return 'server';

  try {
    if (isToolbarMobileUserAgent()) {
      const saved = readDeviceId(localStorage);
      if (saved) return saved;
      const carried = readDeviceId(sessionStorage);
      const id = carried ?? randomString(8);
      localStorage.setItem(STORAGE_KEY, id);
      return id;
    }
    const existing = readDeviceId(sessionStorage);
    if (existing) return existing;
    const created = randomString(8);
    sessionStorage.setItem(STORAGE_KEY, created);
    return created;
  } catch {
    return randomString(8);
  }
}

/** Append deviceId query param for /api/connection-details identity suffix. */
export function appendKloudDeviceId(url: URL): void {
  url.searchParams.set('deviceId', getKloudDeviceId());
}
