/** A cited line: a number, or a label such as "L12" from a transcript written with `lineLabels`. */
export function lineRef(value: unknown): number | undefined {
  if (Number.isSafeInteger(value)) return value as number;
  const match = typeof value === 'string' ? /^\s*L(\d{1,9})\s*$/i.exec(value) : null;
  return match ? Number(match[1]) : undefined;
}

export const assistantNames = {
  pilot: 'Kloud Pilot for Codex', claude: 'Kloud Pilot for Claude Code',
  cursor: 'Kloud Pilot for Cursor', copilot: 'Kloud Pilot for GitHub Copilot',
};

export function draftAssistant(draft: unknown, route: unknown) {
  return draft && typeof route === 'string' && Object.prototype.hasOwnProperty.call(assistantNames, route)
    ? route as keyof typeof assistantNames : undefined;
}

export const improvementOptions = ['speakers', 'terms', 'visuals', 'product', 'avatarIntro', 'avatarClosing', 'other'] as const;
export type ImprovementOption = (typeof improvementOptions)[number];
export const isAvatarImprovement = (area: ImprovementOption) => area === 'avatarIntro' || area === 'avatarClosing';
export type Instructions = Partial<Record<ImprovementOption, string>>;
export type Correction = { before: string; after: string };

export function combinePrompts(checks: ImprovementOption[], prompts: Instructions) {
  return improvementOptions
    .filter((k) => checks.includes(k))
    .map((k) => prompts[k]?.trim())
    .filter(Boolean)
    .join('\n\n');
}

type ImprovementIssue = {
  reason: 'choosePresenter' | 'chooseImprovement' | 'missingInstruction' | 'tooLong' | 'liveUnavailable' |
    'checkPilot' | 'pilotRetry' | 'signInRequired' | 'readOnly' | 'noTranscript';
  area?: ImprovementOption;
};

/** Keep the action available. Validate in display order before starting any work. */
export function improvementIssue(
  draft: { checks: ImprovementOption[]; prompts?: Instructions },
  context: {
    signedIn: boolean; canManage: boolean; hasTranscript: boolean; canReviewProduct: boolean;
    hasPresenter?: boolean; writerReady: boolean; checking: boolean; limit: number;
  },
): ImprovementIssue | undefined {
  if (!context.signedIn) return { reason: 'signInRequired' };
  if (!context.canManage) return { reason: 'readOnly' };
  if (!context.hasTranscript) return { reason: 'noTranscript' };
  const areas = improvementOptions.filter(area => draft.checks.includes(area));
  if (!areas.length) return { reason: 'chooseImprovement' };
  if (areas.some(isAvatarImprovement) && context.hasPresenter === false) return { reason: 'choosePresenter' };
  const prompts = draft.prompts ?? {};
  const missing = areas.find(area => !prompts[area]?.trim());
  if (missing) return { reason: 'missingInstruction', area: missing };
  if (combinePrompts(areas, prompts).length > context.limit) {
    const longest = areas.reduce((a, b) => prompts[a]!.trim().length >= prompts[b]!.trim().length ? a : b);
    return { reason: 'tooLong', area: longest };
  }
  if (areas.includes('product')) {
    if (!context.canReviewProduct) return { reason: 'liveUnavailable', area: 'product' };
  } else if (!context.writerReady) {
    return { reason: context.checking ? 'checkPilot' : 'pilotRetry' };
  }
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
      lineRef(hint.line) === undefined ||
      !lines.some(
        (l) =>
          l.verifiedAttendee &&
          l.id === lineRef(hint.line) &&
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
