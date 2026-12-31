/** How much of a meeting each person spoke, from its transcript. */
export type TalkShare = { key: string; name: string; share: number };
type Line = { speakerName: string; speakerKey?: string; content: string; offsetSeconds?: number | null };

/** About how long a line took to say: transcripts have start times only. */
export const talkSeconds = (content: string) => Math.min(30, Math.max(1.5, content.length * 0.25));

/** Most talk first, by the same estimate as the replay's speaker chart, so both show one number. */
export function talkShares(lines: readonly Line[]): TalkShare[] {
  const people = new Map<string, { name: string; said: number }>();
  let total = 0;
  for (const line of lines) {
    const name = line.speakerName.trim();
    if (!name || !line.content.trim() || line.offsetSeconds === null) continue;
    const said = talkSeconds(line.content);
    const key = line.speakerKey ?? name;
    const entry = people.get(key) ?? { name, said: 0 };
    entry.said += said;
    total += said;
    people.set(key, entry);
  }
  return [...people].map(([key, { name, said }]) => ({ key, name, share: said / total })).sort((a, b) => b.share - a.share);
}
