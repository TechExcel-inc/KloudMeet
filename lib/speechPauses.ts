// 16-bit mono PCM. Store a bounded list of internal silence midpoints in the clip metadata.
export function speechPauses(pcm: Buffer, rate: number) {
  const step = Math.round(rate / 50) * 2;
  const pauses: number[] = [];
  let quiet = -1,
    spoken = false;
  for (let i = 0; i + step <= pcm.length && pauses.length < 100; i += step) {
    let energy = 0;
    for (let j = i; j < i + step; j += 2) energy += pcm.readInt16LE(j) ** 2;
    if (energy < (step / 2) * 180 ** 2) {
      if (spoken && quiet < 0) quiet = i;
    } else {
      if (quiet >= 0 && i - quiet >= step * 7)
        pauses.push(Math.round(((quiet + i) * 250) / rate) / 1000);
      quiet = -1;
      spoken = true;
    }
  }
  return pauses;
}
