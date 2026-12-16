/** AI Notes Only：共享画面有变化才上传的一张图，回放按时间轴盖在声音上。 */

export const SHOT_KIND = 'shot';
/** 隔多久在本地看一眼。只做比较，画面没变、还在动，都不上传。 */
export const SHOT_LOOK_MS = 1000;
/** 画面一直在动（放视频、动画）时，隔这么久也抓一张，回放才不会停在旧画面上 */
export const SHOT_MOVING_MS = 10 * 1000;
/** 上传失败后，等这么久再试同一个画面 */
export const SHOT_RETRY_MS = 5 * 1000;
export const SHOT_DIFF_W = 32;
export const SHOT_DIFF_H = 18;
/** 缩小后的平均灰度差达到这个值，才当作画面变了 */
export const SHOT_DIFF_MIN = 6;
export const SHOT_MAX_W = 1280;
export const SHOT_JPEG_Q = 0.7;
export const SHOT_MAX_BYTES = 1536 * 1024;

export interface ShareShot {
  /** The recording section holding the image; shared documents link to it instead of the short-lived url. */
  id?: number;
  url: string;
  startMs: number;
  endMs: number | null;
}

/** 把一帧缩成灰度，用来和上一张比较。 */
export function grayOf(data: Uint8ClampedArray, width: number, height: number): Uint8Array {
  const out = new Uint8Array(width * height);
  for (let i = 0; i < out.length; i++) {
    const p = i * 4;
    out[i] = (data[p] * 77 + data[p + 1] * 150 + data[p + 2] * 29) >> 8;
  }
  return out;
}

/**
 * frameChanged — 和上一帧比，平均灰度差够大才值得上传
 *
 * @param prev 上一张缩小灰度，没有则本张算作变了
 * @param next 这一张缩小灰度
 */
export function frameChanged(prev: Uint8Array | null, next: Uint8Array): boolean {
  if (!prev || prev.length !== next.length || next.length === 0) return true;
  let sum = 0;
  for (let i = 0; i < next.length; i++) sum += Math.abs(next[i] - prev[i]);
  return sum / next.length >= SHOT_DIFF_MIN;
}

/**
 * shotDue — 这一眼看完，要不要抓一张上传
 *
 * @param look.changed     和上一张传成功的比，画面变了
 * @param look.moving      和上一眼比，画面还在动
 * @param look.sinceSentMs 距上一张传成功（还没有就从开始看算起）过了多久
 * @param look.sinceFailMs 距上一次上传失败过了多久，没失败过为 null
 */
export function shotDue(look: {
  changed: boolean;
  moving: boolean;
  sinceSentMs: number;
  sinceFailMs: number | null;
}): boolean {
  if (!look.changed) return false;
  if (look.sinceFailMs !== null && look.sinceFailMs < SHOT_RETRY_MS) return false;
  if (!look.moving) return true;
  return look.sinceSentMs >= SHOT_MOVING_MS;
}

/**
 * shotAt — 时间轴上当前该显示的那张截图
 *
 * @param shots 按 startMs 升序
 * @param ms    播放时间（毫秒）
 */
/** 一段会议时间里最早的那张屏幕共享截图。没有重叠就没有。 */
export function firstShareShot(shots: readonly ShareShot[], startSec: number, endSec: number): string | undefined {
  const start = startSec * 1000;
  const end = endSec > startSec ? endSec * 1000 : start + 1;
  let best: ShareShot | undefined;
  for (const shot of shots) {
    const shotEnd = shot.endMs ?? Number.POSITIVE_INFINITY;
    if (shotEnd <= start || shot.startMs >= end) continue;
    if (!best || shot.startMs < best.startMs) best = shot;
  }
  return best?.url;
}

export function shotAt(shots: readonly ShareShot[], ms: number): ShareShot | null {
  let found: ShareShot | null = null;
  for (const shot of shots) {
    if (ms < shot.startMs) break;
    if (shot.endMs === null || ms < shot.endMs) found = shot;
  }
  return found;
}

/**
 * upcomingShots — 当前播放时间之后即将显示的最多 count 张截图，用于提前加载和解码
 *
 * @param shots 按 startMs 升序
 * @param ms    当前播放时间（毫秒）
 * @param count 预缓存张数，默认 3
 */
export function upcomingShots(shots: readonly ShareShot[], ms: number, count = 3): ShareShot[] {
  if (count <= 0) return [];
  const result: ShareShot[] = [];
  const seen = new Set<string>();
  for (const shot of shots) {
    if (shot.startMs <= ms) continue;
    if (seen.has(shot.url)) continue;
    seen.add(shot.url);
    result.push(shot);
    if (result.length >= count) break;
  }
  return result;
}

/** 截图起点在同一次录制中保持固定。旧录制可能在创建记录之前就启动了活文档。 */
export function shotAnchor(recording: { livedocStartedAt: Date | null; createdAt: Date }): Date {
  const { livedocStartedAt, createdAt } = recording;
  return livedocStartedAt && livedocStartedAt < createdAt ? livedocStartedAt : createdAt;
}

/** shotOffset — 某个时刻在截图时间轴上的毫秒 */
export function shotOffset(anchor: Date, at: Date): number {
  return Math.max(0, at.getTime() - anchor.getTime());
}
