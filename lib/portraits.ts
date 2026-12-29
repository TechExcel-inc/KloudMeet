export const portraitLimits = { mb: 10, minSide: 256, maxSide: 8192, count: 30, name: 40 };
export const portraitTypes = ['image/jpeg', 'image/png', 'image/webp'];
/** Photos above this are shrunk in the browser first, so uploads stay small and fast
 * and pass the proxy in front of the app. The server still accepts up to `portraitLimits.mb`. */
export const portraitUploadBytes = 900 * 1024;
/** The longest side tried when shrinking, largest first. All stay well above the 768 px advice. */
export const portraitShrinkSides = [2048, 1600, 1280];

export interface Portrait {
  id: string;
  name: string;
  url: string;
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
