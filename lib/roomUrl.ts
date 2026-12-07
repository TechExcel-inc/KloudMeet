import { SPEAK_TOKEN_PARAM } from '@/lib/recordingSpeakActivity';

export function roomPath(roomName: string): string {
  return `/rooms/${encodeURIComponent(roomName)}`;
}

const JOIN_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const JOIN_INVITE_RE = /^[A-Za-z0-9_-]{16,64}$/;

function decodePart(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/**
 * roomIdFromJoinInput — 从会议号、/rooms/ 链接或 ?code= 链接里取出房间号
 */
export function roomIdFromJoinInput(raw: string): string {
  const text = raw.trim();
  if (!text) return '';
  if (text.includes('/') || text.includes('?') || text.includes('://')) {
    try {
      const url = new URL(text, 'https://join.local');
      const queryCode = url.searchParams.get('code')?.trim() ?? '';
      if (JOIN_ID_RE.test(queryCode)) return queryCode;
      const parts = url.pathname.split('/').filter(Boolean);
      const at = parts.lastIndexOf('rooms');
      const segment = at >= 0 ? decodePart(parts[at + 1] ?? '') : '';
      if (JOIN_ID_RE.test(segment)) return segment;
    } catch {
      /* 不是链接，按会议号处理 */
    }
  }
  const compact = text.replace(/\s/g, '');
  return JOIN_ID_RE.test(compact) ? compact : '';
}

/** 加入跳转路径。粘贴带 invite 的链接时把凭证留在查询串里。 */
export function joinPathFromInput(raw: string): string {
  const id = roomIdFromJoinInput(raw);
  if (!id) return '';
  const path = roomPath(id);
  if (!raw.includes('invite=')) return path;
  try {
    const invite = new URL(raw, 'https://join.local').searchParams.get('invite')?.trim() ?? '';
    if (JOIN_INVITE_RE.test(invite)) return `${path}?invite=${encodeURIComponent(invite)}`;
  } catch {
    /* 普通会议号 */
  }
  return path;
}

/** Strip transient query params from the browser URL, but keep recorder bot mode. */
export function replaceBrowserRoomUrl(roomName: string): void {
  if (typeof window === 'undefined') return;
  const nextUrl = new URL(roomPath(roomName), window.location.origin);
  const currentUrl = new URL(window.location.href);
  if (currentUrl.searchParams.get('isBot') === 'true') {
    nextUrl.searchParams.set('isBot', 'true');
    const token = currentUrl.searchParams.get(SPEAK_TOKEN_PARAM);
    if (token) nextUrl.searchParams.set(SPEAK_TOKEN_PARAM, token);
  }
  window.history.replaceState(null, '', `${nextUrl.pathname}${nextUrl.search}`);
}
