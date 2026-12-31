export const portraitLimits = { mb: 10, minSide: 256, maxSide: 8192, count: 30, name: 40 };
export const portraitTypes = ['image/jpeg', 'image/png', 'image/webp'];
/** The longest side a portrait is kept at. The server stores no more than this, so the browser
 * can send no more either without losing anything. */
export const portraitMaxSide = 4096;
/** Near-lossless quality for re-encoding in the browser: the photo looks the same, only smaller. */
export const portraitUploadQuality = 0.92;

export type AvatarSex = 'male' | 'female';
export function isAvatarSex(value: unknown): value is AvatarSex {
  return value === 'male' || value === 'female';
}
export type VoiceCatalog = Record<AvatarSex, readonly string[]>;
export const avatarVoices: VoiceCatalog = {
  female: ['marin', 'coral', 'sage', 'shimmer'],
  male: ['cedar', 'ash', 'ballad', 'echo', 'verse'],
};
export const catalogVoices = [...avatarVoices.female, ...avatarVoices.male, 'alloy'];
export function validCatalog(input: unknown): input is VoiceCatalog {
  const c = input as VoiceCatalog | null;
  if (!c || !Array.isArray(c.female) || !Array.isArray(c.male) || !c.female.length || !c.male.length) return false;
  const all = [...c.female, ...c.male];
  return all.every(v => catalogVoices.includes(v)) && new Set(all).size === all.length;
}
export function avatarDefaultVoice(sex?: AvatarSex, voice?: string, catalog = avatarVoices) {
  if (!sex) return undefined;
  return voice && catalog[sex].includes(voice) ? voice : catalog[sex][0];
}
export const sampleLimit = 5;
export const sampleNameLimit = 24;
export type SavedSample = { language?: string; id: string; name: string; layout: PortraitUse; frame: Frame; voice: string; url: string };

export interface Portrait {
  allowedVoices?: readonly string[];
  sex?: AvatarSex;
  defaultVoice?: string;
  id: string;
  name: string;
  /** What AI Play shows today: the photo framed for the small window. */
  url: string;
  /** Whose avatar this is. Older avatars have none and stand under their own name. */
  person?: string;
  /** The whole photo, kept so the framing can change later. Left out when `url` is the whole photo. */
  photo?: string;
  /** Changes when the photo does. */
  version?: string;
  frames?: Frames;
  /** A talking sample was asked for. */
  sampled?: boolean;
  samples?: Omit<SavedSample, 'url' | 'frame'>[];
}

/** The only three ways an avatar appears (board 36a). */
export const portraitUses = ['window', 'half', 'full'] as const;
export type PortraitUse = (typeof portraitUses)[number];
/** Width over height of each place on a 16:9 page. */
export const useRatio: Record<PortraitUse, number> = { window: 1, half: 8 / 9, full: 16 / 9 };
/** Below this many pixels across, the photo looks soft there. */
const sharpWidth: Record<PortraitUse, number> = { window: 256, half: 640, full: 1280 };

/** Part of a photo, in 0-1 parts of its width and height, so it survives resizing. */
export interface Frame {
  left: number;
  top: number;
  width: number;
  height: number;
}
export type Frames = Record<PortraitUse, Frame>;

/** Tiles are grouped by this. */
export function portraitPerson(item: Pick<Portrait, 'name' | 'person'>) {
  return item.person?.trim() || item.name;
}

/** An avatar's name where people are not grouped, such as the picker of an AI Write. */
export function portraitLabel(item: Pick<Portrait, 'name' | 'person'>) {
  const person = item.person?.trim();
  return person && person !== item.name ? person + ' · ' + item.name : item.name;
}

/** The smallest and largest frame width, in pixels, a photo allows for a use. */
export function frameWidths(use: PortraitUse, width: number, height: number) {
  const ratio = useRatio[use];
  const max = Math.min(width, height * ratio);
  return { min: Math.min(max, portraitLimits.minSide * Math.max(1, ratio)), max };
}

/** A frame in whole pixels of the photo. */
export function frameRect(frame: Frame, width: number, height: number): CropRect {
  const w = Math.max(1, Math.min(width, Math.round(frame.width * width)));
  const h = Math.max(1, Math.min(height, Math.round(frame.height * height)));
  return {
    left: Math.max(0, Math.min(width - w, Math.round(frame.left * width))),
    top: Math.max(0, Math.min(height - h, Math.round(frame.top * height))),
    width: w,
    height: h,
  };
}

function clampFrame(use: PortraitUse, width: number, height: number, wanted: number, x: number, top: (side: number) => number): Frame {
  const { min, max } = frameWidths(use, width, height);
  const w = Math.max(min, Math.min(max, wanted));
  const h = w / useRatio[use];
  return {
    left: Math.max(0, Math.min(width - w, x - w / 2)) / width,
    top: Math.max(0, Math.min(height - h, top(h))) / height,
    width: w / width,
    height: h / height,
  };
}

/** Keep the crop centred while zooming, shifting only at the photo edges. */
export function zoomFrame(use: PortraitUse, width: number, height: number, frame: Frame, zoom: number): Frame {
  const { max } = frameWidths(use, width, height);
  return clampFrame(use, width, height, max / zoom,
    (frame.left + frame.width / 2) * width, h => (frame.top + frame.height / 2) * height - h / 2);
}

/** The largest frame for a use, centred, sitting a little above the middle as the player shows it. */
export function wideFrame(use: PortraitUse, width: number, height: number): Frame {
  return clampFrame(use, width, height, Infinity, width / 2, h => (height - h) * 0.22);
}

/** Frames a photo for the three uses around the face found in it, or the middle when none was. */
export function autoFrames(width: number, height: number, face?: Frame): Frames {
  // Frame height in face heights, and how far down the frame the middle of the face sits.
  const fit: Record<PortraitUse, [number, number]> = { window: [2.6, 0.46], half: [3, 0.4], full: [3, 0.42] };
  const frame = (use: PortraitUse) => {
    if (!face) return wideFrame(use, width, height);
    const [times, down] = fit[use];
    const tall = face.height * height, top = face.top * height;
    // The box found starts at the brows: keep the hair above it in, unless that would cut the chin.
    const hair = top - tall * 0.65, chin = top + tall * 1.15;
    return clampFrame(use, width, height, tall * times * useRatio[use],
      (face.left + face.width / 2) * width, h => Math.min(top + tall / 2 - h * down, Math.max(hair, chin - h)));
  };
  return { window: frame('window'), half: frame('half'), full: frame('full') };
}

export function frameSoft(use: PortraitUse, frame: Frame, width: number) {
  return Math.round(frame.width * width) < sharpWidth[use];
}

export function sameFrame(a: Frame, b: Frame) {
  return (['left', 'top', 'width', 'height'] as const).every(key => Math.abs(a[key] - b[key]) < 0.0005);
}

/** The three frames sent by a browser, or null when any is missing, outside the photo or the wrong shape. */
export function readFrames(value: unknown, width: number, height: number): Frames | null {
  if (!value || typeof value !== 'object') return null;
  const out = {} as Frames;
  for (const use of portraitUses) {
    const raw = (value as Record<string, unknown>)[use] as Partial<Frame> | undefined;
    if (!raw || typeof raw !== 'object') return null;
    const { left, top, width: w, height: h } = raw;
    if (![left, top, w, h].every(n => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 1.0005)) return null;
    const frame = { left, top, width: w, height: h } as Frame;
    if (frame.left + frame.width > 1.0005 || frame.top + frame.height > 1.0005) return null;
    const px = frame.width * width;
    if (px < frameWidths(use, width, height).min - 2 || frame.height * height < 1) return null;
    if (Math.abs(px / (frame.height * height) / useRatio[use] - 1) > 0.02) return null;
    out[use] = frame;
  }
  return out;
}

/** A generous text bound. The actual duration is enforced on synthesized audio. */
export const avatarLineLimit = 800;
export const avatarSampleSeconds = 30;
export type AvatarClipKind = 'sample' | 'test';
export type AvatarClip = {
  savedIds?: string[];
  phase?: import('./lipSync').LipSyncStatus['phase'];
  startedAt?: number;
  token?: string;
  maxSeconds?: number;
  language?: string;
  state: 'none' | 'running' | 'ready' | 'failed';
  text?: string;
  voice?: string;
  url?: string;
};
export type AvatarClips = { saved?: SavedSample[]; available: boolean; sample: AvatarClip; test: AvatarClip };

/** Roughly how long a line takes to say, in whole seconds. */
export function spokenSeconds(text: string) {
  const cjk = text.match(/[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/g)?.length ?? 0;
  const words = text.replace(/[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/g, ' ').match(/[\p{L}\p{N}]+/gu)?.length ?? 0;
  return cjk || words ? Math.max(1, Math.round(cjk / 4.5 + words / 2.6)) : 0;
}

export const companyAvatarEndpoint = '/api/account/company/avatars';

export function replayAvatarLibrary(groups: { id: number; name: string; items: Portrait[] }[]) {
  if (!Array.isArray(groups) || groups.length > 1) throw new Error('Expected one meeting company');
  if (!groups.length) return undefined;
  const group = groups[0];
  if (!Number.isSafeInteger(group?.id) || !Array.isArray(group.items)) throw new Error('Invalid avatar library');
  return group;
}

export function portraitSizeError(bytes: number) {
  return !bytes || bytes > portraitLimits.mb * 1024 * 1024;
}

export function validPortraitDimensions(width: number, height: number) {
  return (
    Math.min(width, height) >= portraitLimits.minSide &&
    Math.max(width, height) <= portraitLimits.maxSide
  );
}

/** The size a photo is drawn at so its longest side is at most `maxSide`; never enlarged. */
export function shrinkSize(width: number, height: number, maxSide: number) {
  const scale = Math.min(1, maxSide / Math.max(width, height));
  return { width: Math.round(width * scale), height: Math.round(height * scale) };
}

export interface CropRect {
  left: number;
  top: number;
  width: number;
  height: number;
}
