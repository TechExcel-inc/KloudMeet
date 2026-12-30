import { authHeaders } from '@/lib/kloudSession';

const MEETING_CLOSED_NOTICE_KEY = 'kloudMeetingClosedNotice';
/** 断线后判断会议是否结束；弱网下请求挂住会阻塞重连，必须有上限 */
const MEETING_STATUS_TIMEOUT_MS = 2_500;

/** Persist a short message shown on the home page after redirect. */
export function setMeetingClosedNotice(message: string): void {
  if (typeof window === 'undefined') return;
  try {
    sessionStorage.setItem(MEETING_CLOSED_NOTICE_KEY, message);
  } catch {
    /* ignore */
  }
}

/** Read and clear the home-page notice (returns null if none). */
export function consumeMeetingClosedNotice(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const msg = sessionStorage.getItem(MEETING_CLOSED_NOTICE_KEY);
    if (msg) sessionStorage.removeItem(MEETING_CLOSED_NOTICE_KEY);
    return msg;
  } catch {
    return null;
  }
}

/**
 * True only when meeting is permanently closed (ENDED / CANCELED), not IDLE.
 * Pass the session's meetingId: once a personal ID's session ends, its room name already leads to
 * the next session (not ended), and a reconnect would bring the closed room back.
 */
export async function isMeetingEnded(
  roomName: string,
  meetingId?: number,
  signal?: AbortSignal,
): Promise<boolean | null> {
  const encoded = encodeURIComponent(roomName);
  const query = meetingId ? `?meetingId=${meetingId}` : '';
  const controller = new AbortController();
  const cancel = () => controller.abort();
  if (signal?.aborted) return null;
  signal?.addEventListener('abort', cancel);
  const timeout = setTimeout(cancel, MEETING_STATUS_TIMEOUT_MS);
  try {
    const res = await fetch(`/api/meetings/${encoded}${query}`, {
      cache: 'no-store',
      headers: authHeaders(),
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const data = await res.json();
    if (!data?.status) return null;
    return data.status === 'ENDED' || data.status === 'CANCELED';
  } catch {
    return null; // Unknown: require a fresh server authorization.
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener('abort', cancel);
  }
}
