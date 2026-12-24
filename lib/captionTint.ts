/**
 * Caption words that name a drawing take the drawing's color.
 *
 * Only an exact match of a drawing's label (case ignored) is tinted; everything else stays plain.
 * Kept in one place so the rule can be swapped without touching the caption itself.
 */
export type CaptionPart = { text: string; color?: string };

export function tintCaption(
  text: string,
  labels: { label?: string; color: string }[],
): CaptionPart[] {
  const named = labels
    .map((item) => ({ label: item.label?.trim() ?? '', color: item.color }))
    .filter((item) => item.label.length > 1)
    // Longer labels first, so "Recording entry" wins over "Recording".
    .sort((a, b) => b.label.length - a.label.length);
  if (!named.length || !text) return [{ text }];
  const lower = text.toLowerCase();
  const taken: { start: number; end: number; color: string }[] = [];
  for (const { label, color } of named) {
    const start = lower.indexOf(label.toLowerCase());
    if (start < 0) continue;
    const end = start + label.length;
    if (taken.some((t) => start < t.end && end > t.start)) continue;
    taken.push({ start, end, color });
  }
  if (!taken.length) return [{ text }];
  taken.sort((a, b) => a.start - b.start);
  const parts: CaptionPart[] = [];
  let at = 0;
  for (const t of taken) {
    if (t.start > at) parts.push({ text: text.slice(at, t.start) });
    parts.push({ text: text.slice(t.start, t.end), color: t.color });
    at = t.end;
  }
  if (at < text.length) parts.push({ text: text.slice(at) });
  return parts;
}
