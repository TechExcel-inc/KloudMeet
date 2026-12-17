// Ignore small JPEG changes, clocks and pointer movement. Retain changes to
// a localized control even if most of the replay screen is unchanged.
import sharp from 'sharp';
export async function fingerprint(jpeg) {
  return sharp(jpeg).resize(320, 200, { fit: 'fill' }).greyscale().raw().toBuffer();
}
export function sameScreen(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  let changed = 0;
  for (let i = 0; i < a.length; i++)
    if (Math.abs(a[i] - b[i]) > 28 && ++changed >= 120) return false;
  return true;
}
