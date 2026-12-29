export const portraitLimits = { mb: 10, minSide: 256, maxSide: 8192, count: 30, name: 40 };
export const portraitTypes = ['image/jpeg', 'image/png', 'image/webp'];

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
