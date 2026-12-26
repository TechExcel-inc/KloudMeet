/**
 * A meeting shared inside another meeting can have a busy sidebar around an
 * empty player. Sample the content area as well as the whole slide. Count
 * departures from the dominant colour, not average brightness: a dark editor
 * or a white document with text is useful. Ignore a small central play icon.
 */
export function emptyReplayFrame(pixels: Uint8ClampedArray, width: number, height: number) {
  if (pixels.length !== width * height * 4 || width < 64 || height < 36) return false;
  function flat(
    left: number,
    top: number,
    right: number,
    bottom: number,
    nested = false,
    loading = false,
  ) {
    const x0 = Math.round(left * width),
      x1 = Math.round(right * width);
    const y0 = Math.round(top * height),
      y1 = Math.round(bottom * height);
    const area = (x1 - x0) * (y1 - y0);
    // A corner may contain a toolbar. Take a median from across the region.
    const samples = [0, 1, 2].map((channel) => {
      const values = [];
      for (let y = y0 + 1; y < y1; y += 5)
        for (let x = x0 + 1; x < x1; x += 5) values.push(pixels[4 * (y * width + x) + channel]);
      return values.sort((a, b) => a - b)[Math.floor(values.length / 2)];
    });
    // Only look for a nested player on near-black surfaces. Don't suppress
    // a document with a wide blank margin and content in another column.
    if (nested && Math.max(...samples) > 62) return false;
    if (loading && Math.min(...samples) < 215) return false;
    let details = 0;
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const i = 4 * (y * width + x);
        if (
          Math.abs(pixels[i] - samples[0]) > 12 ||
          Math.abs(pixels[i + 1] - samples[1]) > 12 ||
          Math.abs(pixels[i + 2] - samples[2]) > 12
        ) {
          // A light loading page only has a small, faint central spinner.
          if (
            loading &&
            (Math.abs(x / width - 0.5) > 0.07 ||
              Math.abs(y / height - 0.55) > 0.13 ||
              Math.min(pixels[i], pixels[i + 1], pixels[i + 2]) < 168)
          )
            return false;
          if (++details > area * (loading ? 0.006 : nested ? 0.004 : 0.0015)) return false;
        }
      }
    }
    // An empty lower margin alone is common on title slides.
    return !loading || details > 0;
  }
  // Only crop away a side column when it actually looks like a separate
  // bright panel. Otherwise the omitted column could be the slide's text.
  const lightSidebar = (x: number) =>
    [0.47, 0.56, 0.65, 0.74, 0.83].filter((y) =>
      [-0.04, 0, 0.04].some((dx) => {
        const i = 4 * (Math.floor(y * height) * width + Math.floor((x + dx) * width));
        return pixels[i] > 150 && pixels[i + 1] > 150 && pixels[i + 2] > 150;
      }),
    ).length >= 3;
  // In a captured browser the share controls sit above the play symbol
  // and baked-in subtitles sit just below. Require a wide uninterrupted
  // dark band and a separate notes panel. Keep dialogs over the player.
  const insetPlayer = (left: number, right: number) =>
    flat(left, 0.47, right, 0.78, true) && flat(left + 0.17, 0.36, right - 0.08, 0.73, true);
  return (
    flat(0.035, 0.06, 0.965, 0.94) ||
    flat(0.04, 0.34, 0.96, 0.88, false, true) ||
    flat(0.06, 0.18, 0.94, 0.83, true) ||
    (lightSidebar(0.8) &&
      (flat(0.045, 0.27, 0.655, 0.78, true) ||
        flat(0.045, 0.435, 0.655, 0.855, true) ||
        insetPlayer(0.055, 0.65))) ||
    (lightSidebar(0.2) && (flat(0.345, 0.27, 0.955, 0.78, true) || insetPlayer(0.35, 0.945)))
  );
}

export function inspectReplayFrame(
  source: HTMLImageElement | HTMLVideoElement,
): boolean | undefined {
  const canvas = document.createElement('canvas');
  canvas.width = 192;
  canvas.height = 108;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return;
  try {
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
    const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
    return emptyReplayFrame(data, canvas.width, canvas.height);
  } catch {
    // A signed object can be displayed even when its bucket disallows pixel reads.
    return;
  }
}
