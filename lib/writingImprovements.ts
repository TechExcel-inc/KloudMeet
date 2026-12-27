export const assistantNames = {
  pilot: 'Pilot X for Codex', claude: 'Pilot X for Claude Code',
  cursor: 'Pilot X for Cursor', copilot: 'Pilot X for GitHub Copilot',
};

export function draftAssistant(draft: unknown, route: unknown) {
  return draft && typeof route === 'string' && Object.prototype.hasOwnProperty.call(assistantNames, route)
    ? route as keyof typeof assistantNames : undefined;
}

export const improvementOptions = ['speakers', 'terms', 'visuals', 'product', 'other'] as const;
export type ImprovementOption = (typeof improvementOptions)[number];
export type Instructions = Partial<Record<ImprovementOption, string>>;
export type Correction = { before: string; after: string };

export function combinePrompts(checks: ImprovementOption[], prompts: Instructions) {
  return improvementOptions
    .filter((k) => checks.includes(k))
    .map((k) => prompts[k]?.trim())
    .filter(Boolean)
    .join('\n\n');
}

export function corrections(value: unknown, source: string, output?: string): Correction[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const normalize = (s: string) => s.normalize('NFKC').toLowerCase();
  const original = normalize(source);
  const result = output && normalize(output);
  return value.slice(0, 50).flatMap((item) => {
    if (typeof item?.before !== 'string' || typeof item?.after !== 'string') return [];
    const before = item.before.trim(),
      after = item.after.trim(),
      key = normalize(before);
    if (
      !before ||
      !after ||
      Math.max(before.length, after.length) > 100 ||
      before === after ||
      seen.has(key) ||
      !original.includes(key) ||
      (result !== undefined && !result.includes(normalize(after)))
    )
      return [];
    seen.add(key);
    return [{ before, after }];
  });
}

export function workflow(value: unknown) {
  if (!Array.isArray(value)) return undefined;
  const steps = value
    .filter((s): s is string => typeof s === 'string' && !!s.trim() && s.trim().length <= 48)
    .map((s) => s.trim());
  return steps.length === value.length && steps.length >= 2 && steps.length <= 4
    ? steps
    : undefined;
}

/** Only accept a phonetic spelling quoted from the verified speaker's own line. */
export function applySpokenHints(
  presentation: import('./meetingPresentation').MeetingPresentation,
  hints: unknown,
  lines: readonly import('./replayWriting').WritingTranscriptLine[],
) {
  if (!Array.isArray(hints)) return;
  for (const hint of hints.slice(0, 40)) {
    if (
      typeof hint?.spoken !== 'string' ||
      !/^[\p{L}\p{M}][\p{L}\p{M} .’'-]{0,47}$/u.test(hint.spoken) ||
      !Number.isSafeInteger(hint.line) ||
      !lines.some(
        (l) =>
          l.verifiedAttendee &&
          l.id === hint.line &&
          l.speakerKey === hint.key &&
          l.content.includes(hint.spoken),
      )
    )
      continue;
    for (const slide of presentation.slides) {
      for (const mention of slide.nameMentions ?? []) {
        if (mention.key === hint.key) mention.spoken = hint.spoken;
      }
    }
  }
}
