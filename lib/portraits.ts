export const portraitLimits = { mb: 10, minSide: 256, maxSide: 8192, count: 30, name: 40 };
export const portraitTypes = ['image/jpeg', 'image/png', 'image/webp'];
/** The longest side a portrait is kept at. The server stores no more than this, so the browser
 * can send no more either without losing anything. */
export const portraitMaxSide = 4096;
/** Near-lossless quality for re-encoding in the browser: the photo looks the same, only smaller. */
export const portraitUploadQuality = 0.92;

export interface Portrait {
  id: string;
  name: string;
  url: string;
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

export function validCrop(rect: CropRect, width: number, height: number) {
  return (
    [rect.left, rect.top, rect.width, rect.height].every(Number.isSafeInteger) &&
    rect.left >= 0 &&
    rect.top >= 0 &&
    validPortraitDimensions(rect.width, rect.height) &&
    rect.left + rect.width <= width &&
    rect.top + rect.height <= height
  );
}
