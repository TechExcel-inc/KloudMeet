import { authFetch } from '@/lib/kloudSession';

export const LIVEDOC_ANONYMOUS_GUID_KEY = 'KloudAnonymousSyncroomID';
const TOKEN_CACHE_PREFIX = 'KloudMeet_instant_token_';
const DEFAULT_LIVEDOC_BASE_URL = 'https://kloud.cn';
/** Default local Kloud-Web plugin origin (config/dev port). Override in System Settings if occupied. */
const DEFAULT_LIVEDOC_DEBUG_URL = 'http://localhost:8081';

export type LiveDocRuntimeSettings = {
  debugEnabled: boolean;
  debugUrl?: string | null;
};

/** SkyMeet → LiveDoc iframe 身份（与 Dev MainStage `onRoleChanged` / URL `role` 对齐） */
export type LiveDocEmbedRole = 'host' | 'colhost' | 'presenter' | 'participant';

export function resolveLiveDocEmbedRole({
  isHost,
  isCohost,
  isPresenter,
}: {
  isHost: boolean;
  isCohost: boolean;
  isPresenter: boolean;
}): LiveDocEmbedRole {
  if (isHost) return 'host';
  if (isCohost) return 'colhost';
  if (isPresenter) return 'presenter';
  return 'participant';
}

function generateUUID(): string {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export function getOrCreateKloudAnonymousSyncroomID(): string {
  if (typeof window === 'undefined') {
    return generateUUID();
  }
  let guid = localStorage.getItem(LIVEDOC_ANONYMOUS_GUID_KEY);
  if (!guid) {
    guid = generateUUID();
    localStorage.setItem(LIVEDOC_ANONYMOUS_GUID_KEY, guid);
  }
  return guid;
}

function getConfiguredLiveDocBaseUrl(): string {
  return (process.env.NEXT_PUBLIC_LIVEDOC_BASE_URL ?? DEFAULT_LIVEDOC_BASE_URL).replace(/\/$/, '');
}

function normalizeHttpUrl(input: string): string | null {
  const candidate = input.trim();
  if (!candidate) return null;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return parsed.toString().replace(/\/$/, '');
  } catch {
    return null;
  }
}

/** Effective LiveDoc iframe origin: debug URL from system settings or env default. */
export function resolveLiveDocBaseUrl(settings?: LiveDocRuntimeSettings | null): string {
  if (process.env.NODE_ENV === 'production') {
    return getConfiguredLiveDocBaseUrl();
  }
  if (settings?.debugEnabled) {
    return (
      normalizeHttpUrl(settings.debugUrl ?? '') ??
      DEFAULT_LIVEDOC_DEBUG_URL
    ).replace(/\/$/, '');
  }
  return getConfiguredLiveDocBaseUrl();
}

export function buildLiveDocIframeSrc(
  livedocInstanceId: string,
  userToken: string,
  languageId: 0 | 1,
  settings?: LiveDocRuntimeSettings | null,
  isKloudLogin = false,
): string {
  const base = resolveLiveDocBaseUrl(settings);
  const id = encodeURIComponent(livedocInstanceId);
  const token = encodeURIComponent(userToken);
  // 注意：不要把 role 写进 URL。身份变更应走 postMessage(onRoleChanged)，避免 iframe 重载闪动。
  // kloudlogin=1: the token is the person's own Kloud login, so the stage offers From Space
  const login = isKloudLogin ? '&kloudlogin=1' : '';
  return `${base}/GoogleMeet/MainStage/${id}/0?token=${token}&usetoken=1&fromjitsi=1&languageid=${languageId}${login}`;
}

/** MeetingServer `create_meeting_instance` 成功响应：`data` 为数字型 livedoc 实例 ID */
type CreateMeetingInstanceResponse = {
  code: number;
  msg: string;
  data: number;
};

/** 并发调用合并为一次 HTTP，避免 LiveDocView + Host bootstrap 同时打两次 instant-account */
const instantAccountInFlight = new Map<string, Promise<string>>();
/** 同一次会议的 create 合并为一次，避免主持人 bootstrap 被重渲染打断后打出第二次 */
const createInstanceInFlight = new Map<string, Promise<string>>();

/**
 * createOrUpdateInstantAccount — 取匿名会议账号的 UserToken
 *
 * @param userName  显示名
 * @param forceNew  丢掉本机缓存，向会议服务重新要一份登录
 */
export async function createOrUpdateInstantAccount(userName: string, forceNew = false): Promise<string> {
  if (typeof window === 'undefined') {
    throw new Error('createOrUpdateInstantAccount is client-only');
  }
  const guid = getOrCreateKloudAnonymousSyncroomID();
  const cacheKey = `${TOKEN_CACHE_PREFIX}${guid}`;
  if (forceNew) {
    localStorage.removeItem(cacheKey);
  } else {
    const cached = localStorage.getItem(cacheKey);
    if (cached) return cached;
  }

  const existing = instantAccountInFlight.get(guid);
  if (existing) {
    return existing;
  }

  const request = (async () => {
    const response = await fetch('/api/livedoc/instant-account', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ Guid: guid, UserName: userName }),
    });

    if (!response.ok) {
      const text = await response.text();
      throw new Error(`instant-account: ${response.status} ${text}`);
    }

    const result = (await response.json()) as {
      RetData?: { Account?: { UserToken?: string } };
    };
    const token = result?.RetData?.Account?.UserToken;
    if (typeof token !== 'string' || !token) {
      throw new Error('instant-account: missing UserToken in response');
    }
    localStorage.setItem(cacheKey, token);
    return token;
  })();

  instantAccountInFlight.set(guid, request);
  try {
    return await request;
  } finally {
    instantAccountInFlight.delete(guid);
  }
}

export type LiveDocStageAccount = {
  token: string;
  /** True when the token is the person's own Kloud login: From Space then works as in Kloud. */
  isKloudLogin: boolean;
};

const stageAccountByRoom = new Map<string, Promise<LiveDocStageAccount>>();
const stageAccountEpoch = new Map<string, number>();

/** 会议里 LiveDoc 登录被换成兜底账号时发出，带上 roomName 和 account */
export const LIVEDOC_STAGE_ACCOUNT_EVENT = 'kloud-livedoc-account';

export type LiveDocStageAccountDetail = {
  roomName: string;
  account: LiveDocStageAccount;
};

/** 当前房间这份登录被换过几次。界面忽略换掉之前取到的旧令牌 */
export function liveDocStageAccountEpoch(roomName: string): number {
  return stageAccountEpoch.get(roomName) ?? 0;
}

/** 会议服务拒绝了这份登录。丢掉缓存，避免同一次会议继续用它 */
export function forgetLiveDocStageAccount(roomName: string): void {
  stageAccountByRoom.delete(roomName);
  stageAccountEpoch.set(roomName, liveDocStageAccountEpoch(roomName) + 1);
}

/** 用兜底账号替换本场 LiveDoc 登录，后面的舞台、成员同步和保活都走这份 */
export function replaceLiveDocStageAccount(roomName: string, account: LiveDocStageAccount): void {
  stageAccountEpoch.set(roomName, liveDocStageAccountEpoch(roomName) + 1);
  stageAccountByRoom.set(roomName, Promise.resolve(account));
  if (typeof window === 'undefined') return;
  window.dispatchEvent(
    new CustomEvent<LiveDocStageAccountDetail>(LIVEDOC_STAGE_ACCOUNT_EVENT, {
      detail: { roomName, account },
    }),
  );
}

/** create_meeting_instance 返回 code=1：会议服务 Redis 里没有这份 UserToken */
export function isLivedocAuthRejected(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err);
  return message.includes('create_meeting_instance:') && message.includes('(code=1)');
}

/**
 * The Kloud login this person uses everywhere in the meeting's LiveDoc (stage, instance, member
 * sync, keepalive, recording), so they all agree: the browser's Kloud login when there is one
 * (see /api/livedoc/stage-identity), otherwise the anonymous instant account.
 */
export function getLiveDocStageAccount(userName: string, roomName: string): Promise<LiveDocStageAccount> {
  const existing = stageAccountByRoom.get(roomName);
  if (existing) return existing;

  const request = (async (): Promise<LiveDocStageAccount> => {
    try {
      const res = await authFetch('/api/livedoc/stage-identity', { method: 'POST' });
      if (res.ok) {
        const data = (await res.json()) as { token?: string | null; kloudLogin?: boolean };
        if (typeof data.token === 'string' && data.token) {
          // kloudLogin=false: a SiMeet SubSystem member who may not browse its spaces
          return { token: data.token, isKloudLogin: data.kloudLogin !== false };
        }
      }
    } catch {
      // Fall back to the anonymous account below
    }
    const token = await createOrUpdateInstantAccount(userName);
    return { token, isKloudLogin: false };
  })();

  stageAccountByRoom.set(roomName, request);
  request.catch(() => stageAccountByRoom.delete(roomName));
  return request;
}

/**
 * Personal rooms reuse the same roomName across sessions; suffix meetingId so each
 * session gets its own LiveDoc instance while staying stable within one session.
 */
export function resolveJitsiInstanceId({
  roomName,
  meetingId,
  isPersonalRoom,
}: {
  roomName: string;
  meetingId: number;
  isPersonalRoom: boolean;
}): string {
  if (isPersonalRoom) {
    return `${roomName}_${meetingId}`;
  }
  return roomName;
}

async function requestLivedocInstance(userToken: string, jitsiInstanceId: string): Promise<string> {
  // authFetch: with the SiMeet SubSystem on, a member's meeting is created in the subsystem
  const response = await authFetch('/api/livedoc/create-meeting-instance', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      UserToken: userToken,
    },
    body: JSON.stringify({
      jitsiInstanceId,
    }),
  });

  if (!response.ok) {
    const text = await response.text();
    throw new Error(`create_meeting_instance: ${response.status} ${text}`);
  }

  const result = (await response.json()) as CreateMeetingInstanceResponse;
  if (result.code !== 0 || typeof result.data !== 'number' || !Number.isFinite(result.data)) {
    throw new Error(
      `create_meeting_instance: ${result.msg ?? 'error'} (code=${String(result.code)})`,
    );
  }
  return String(result.data);
}

/**
 * createLivedocInstance — 按 jitsi 会议 id 创建 LiveDoc 实例。
 * 同一 id 上尚未结束的调用共用一个请求，避免主持人入会时打出两次。
 */
export async function createLivedocInstance({
  userToken,
  jitsiInstanceId,
}: {
  userToken: string;
  jitsiInstanceId: string;
}): Promise<string> {
  const pending = createInstanceInFlight.get(jitsiInstanceId);
  if (pending) return pending;

  const request = requestLivedocInstance(userToken, jitsiInstanceId);
  createInstanceInFlight.set(jitsiInstanceId, request);
  try {
    return await request;
  } finally {
    if (createInstanceInFlight.get(jitsiInstanceId) === request) {
      createInstanceInFlight.delete(jitsiInstanceId);
    }
  }
}

export async function keepLivedocInstanceActive({
  userToken,
  jitsiInstanceId,
  livedocInstanceId,
}: {
  userToken: string;
  jitsiInstanceId: string;
  livedocInstanceId?: string | null;
}): Promise<string> {
  const response = await authFetch('/api/livedoc/keepalive', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      UserToken: userToken,
    },
    body: JSON.stringify({
      jitsiInstanceId,
      livedocMeetingId: livedocInstanceId ?? null,
    }),
  });

  if (!response.ok) {
    const text = await response.text();
    throw new Error(`livedoc_keepalive: ${response.status} ${text}`);
  }

  const result = (await response.json()) as CreateMeetingInstanceResponse;
  if (result.code !== 0 || typeof result.data !== 'number' || !Number.isFinite(result.data)) {
    throw new Error(
      `livedoc_keepalive: ${result.msg ?? 'error'} (code=${String(result.code)})`,
    );
  }
  return String(result.data);
}

/** Bind PeerTime lessonId onto KloudMeet Meeting.kloudMeetingId (LiveKit auth). */
export async function bindLivedocToMeeting({
  roomName,
  livedocInstanceId,
  livekitToken,
}: {
  roomName: string;
  livedocInstanceId: string;
  livekitToken: string;
}): Promise<void> {
  const response = await fetch(
    `/api/meetings/${encodeURIComponent(roomName)}/bind-livedoc`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${livekitToken}`,
      },
      body: JSON.stringify({ livedocInstanceId }),
    },
  );
  if (!response.ok) {
    const text = await response.text();
    throw new Error(`bind-livedoc: ${response.status} ${text}`);
  }
}

/** Ensure current PeerTime user is LessonMember (Auditor) for post-meeting ACL. */
export async function syncLivedocLessonMember({
  userToken,
  livedocInstanceId,
}: {
  userToken: string;
  livedocInstanceId: string;
}): Promise<void> {
  const response = await fetch('/api/livedoc/sync-member', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      UserToken: userToken,
    },
    body: JSON.stringify({ livedocInstanceId }),
  });
  if (!response.ok) {
    const text = await response.text();
    throw new Error(`sync-member: ${response.status} ${text}`);
  }
}
