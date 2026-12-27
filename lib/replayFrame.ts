// Detect the layout of an idle meeting inside a browser capture. Unlike a
// blank slide it has text and a diagram. Require both empty side margins and
// the compact centered heading, with no body text outside the center.
function meetingShell(p: Uint8ClampedArray, w: number, h: number) {
  // Regions are in the 192 x 108 inspection space, independent of source DPI.
  function area(l: number, t: number, r: number, b: number) {
    let dark = 0, bright = 0, edges = 0, count = 0;
    for (let y = Math.floor(t*h/108); y < b*h/108; y++) {
      for (let x = Math.max(1, Math.floor(l*w/192)); x < r*w/192; x++) {
        const i = 4*(y*w + x);
        const v = p[i+1];
        if (Math.max(v, p[i], p[i+2]) < 85) dark++;
        if (Math.min(v, p[i], p[i+2]) > 205) bright++;
        if (Math.abs(v - p[i-3]) > 24) edges++;
        count++;
      }
    }
    return { dark: dark/count, bright: bright/count, edges: edges/count };
  }
  const body = area(4,18,188,90);
  // Paused player in a smaller window with a share banner across its middle.
  // Both broad bands must be empty, surrounded by a separate, bright desktop.
  if (body.bright > .27 && body.dark > .25 &&
      area(4,32,25,72).bright > .50 && area(149,32,180,72).bright > .5 &&
      area(40,29,125,42).dark > .985 && area(40,60,125,71).dark > .985 &&
      area(36,44,65,52).bright > .28 && area(89,43,125,56).dark > .91) return true;
  if (body.dark > .87 && body.edges < .055) {
    const heading = area(64,20,128,44);
    const corners = [area(8,24,56,40), area(136,24,184,40), area(16,65,52,83), area(142,65,178,83)];
    const browser = area(0,0,192,13).bright > .5;
    const shareBar = area(22,40,118,58).bright > .035;
    const title = heading.edges > .025 || (shareBar && heading.dark < .91 && heading.edges > .006);
    return (browser || shareBar) && title && heading.dark > .65 && area(68,44,124,74).dark > .80 &&
      corners.every(c => c.dark > .96 && c.edges < .02);
  }
  // A shared desktop reduced to faint text behind a floating call bar.
  // Preserve ordinary bright slides and sparse documents: require a desktop
  // taskbar, tiny low-contrast text AND a narrow dark overlay in the work area.
  if (body.bright > .80 && body.dark < .045 && body.edges < .12 &&
      area(40,103,184,108).dark > .55 && area(8,0,184,12).bright > .65) {
    for (let y = 30; y <= 72; y += 3) {
      for (let x = 24; x <= 144; x += 4) {
        if (area(x,y,x+24,y+6).dark > .70 &&
            area(x,y-9,x+24,y-4).bright > .6 && area(x,y+11,x+24,y+16).bright > .6 &&
            area(x-12,y,x-6,y+6).dark < .1 && area(x+30,y,x+36,y+6).dark < .1) return true;
      }
    }
  }
  return false;
}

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
    meetingShell(pixels, width, height) ||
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
