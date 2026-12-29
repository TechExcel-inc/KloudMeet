/// <reference lib="es2022.intl" />
import { speakSeconds, type PresentationSlide } from './meetingPresentation';
import { narrationTokens } from './notesReplay/captions';
import { sentences } from './writingDocument';

// A linked name can be a listener or an assignee. Switch speakers only for
// explicit speech at a sentence or clause boundary, never for a name in ordinary prose.
const reports =
  /^(?:回答|答复|回应|回复|补充|确认|提醒|表示|强调|提出|解释|介绍|询问|指出|说明|汇报|建议|认为|提到|说|问|答|[：:]|(?:answered|responded|replied|asked|said|explained|confirmed|added|suggested|reported|noted)\b)/iu;

type Passage = Pick<PresentationSlide, 'narration' | 'nameMentions' | 'attribution'>;
export type ScriptPhrase = {
  first: number;
  last: number;
  start: number;
  text: string;
  passage?: string;
  sentence: number;
  speaker?: { key: string; name: string };
};

const width = (text: string) =>
  Array.from(text).reduce((n, c) => n + (/[^\x00-\xff]/u.test(c) ? 2 : 1), 0);
const segmenter =
  typeof Intl.Segmenter === 'function' ? new Intl.Segmenter('zh', { granularity: 'word' }) : null;

// Stable captions are also the units highlighted in the side panel. Split
// near punctuation or word boundaries, preserving the original text exactly.
export function replayScript(slide: Passage) {
  const { narration } = slide;
  let speaker = slide.attribution ?? undefined;
  const tokens: string[] = [],
    boundaries: number[] = [],
    phrases: ScriptPhrase[] = [];
  let total = 0;
  let cursor = 0;
  const lines = sentences(narration);
  const lineEnds: number[] = [];
  function addCaptions(text: string, sentence: number, split: boolean) {
    const pieces = narrationTokens(text);
    const wordEnds = new Set<number>();
    if (width(text) > 46 && segmenter) {
      for (const item of segmenter.segment(text)) wordEnds.add(item.index + item.segment.length);
    }
    let position = 0;
    for (let i = 0; i < pieces.length; ) {
      const first = tokens.length;
      const start = total;
      let size = 0,
        lastWord = i,
        comma = i,
        j = i;
      let end = position;
      while (j < pieces.length) {
        const next = pieces[j];
        if (j > i && size + width(next) > 46) break;
        size += width(next);
        end += next.length;
        j++;
        if (wordEnds.has(end) || /\s$/u.test(next)) lastWord = j;
        if (size >= 16 && /[,，;；：:]\s*$/u.test(next)) comma = j;
      }
      const cut = j === pieces.length ? j : comma > i ? comma : lastWord > i ? lastWord : j;
      for (; i < cut; i++) {
        const token = pieces[i];
        position += token.length;
        tokens.push(token);
        total += Math.max(0.1, speakSeconds(token));
        boundaries.push(total);
      }
      phrases.push({
        first,
        last: tokens.length - 1,
        start,
        text: tokens.slice(first).join(''),
        ...(split ? { passage: text.trim() } : {}),
        sentence,
        speaker,
      });
    }
  }
  for (const [sentence, line] of lines.entries()) {
    const offset = narration.indexOf(line, cursor);
    cursor = offset + line.length;
    const end = lines[sentence + 1]
      ? narration.indexOf(lines[sentence + 1], cursor)
      : narration.length;
    // A reply can be followed by another speaker's confirmation after a
    // semicolon or comma. Keep both on the original sentence's audio clock.
    const turns = slide.attribution
      ? (slide.nameMentions ?? []).filter(
          (mention) =>
            mention.start >= offset &&
            mention.end > mention.start &&
            mention.end <= cursor &&
            (mention.start === offset ||
              /[,，;；]\s*$/u.test(narration.slice(offset, mention.start))) &&
            reports.test(narration.slice(mention.end, cursor).trimStart()),
        )
      : [];
    let from = sentence ? offset : 0;
    let split = false;
    for (const turn of turns) {
      if (turn.start < from || turn.key === speaker?.key) continue;
      if (turn.start > offset) {
        addCaptions(narration.slice(from, turn.start), sentence, true);
        split = true;
        from = turn.start;
      }
      speaker = { key: turn.key, name: narration.slice(turn.start, turn.end) };
    }
    addCaptions(narration.slice(from, end), sentence, split);
    lineEnds.push(total);
  }
  return { tokens, boundaries, total, phrases, lineEnds };
}

// Interpolate word highlighting inside this sentence's measured pauses,
// keeping subtitles, highlights and topic cards on a single clock.
export function scriptPosition(
  script: ReturnType<typeof replayScript>,
  progress: number,
  ends: number[],
) {
  if (ends.length !== script.lineEnds.length || !ends.length) return progress * script.total;
  const line = ends.findIndex((end) => progress < end);
  if (line < 0) return script.total;
  const from = ends[line - 1] ?? 0,
    start = script.lineEnds[line - 1] ?? 0;
  return (
    start +
    ((script.lineEnds[line] - start) * (progress - from)) / Math.max(0.00001, ends[line] - from)
  );
}

export function topicText(title: string, speaker?: string | null) {
  return title
    .trim()
    .replace(/^([^：:]+)[：:]\s*(.+)$/u, (all, name, rest) =>
      speaker && name.trim() === speaker.trim() ? rest : all,
    );
}

export function phraseFraction(
  script: ReturnType<typeof replayScript>,
  phrase: ScriptPhrase,
  ends?: number[],
) {
  if (!ends?.length || ends.length !== script.lineEnds.length) return phrase.start / script.total;
  const first = script.lineEnds[phrase.sentence - 1] ?? 0;
  const from = ends[phrase.sentence - 1] ?? 0;
  return (
    from +
    ((ends[phrase.sentence] - from) * (phrase.start - first)) /
      (script.lineEnds[phrase.sentence] - first)
  );
}

export function speakerTurns(script: ReturnType<typeof replayScript>, ends?: number[]) {
  return script.phrases.flatMap((phrase, i, all) => {
    if (!phrase.speaker || phrase.speaker.key === all[i - 1]?.speaker?.key) return [];
    return [{ ...phrase.speaker, from: phraseFraction(script, phrase, ends) }];
  });
}

export type ReplayMember = {
  displayName: string;
  member: { id: number; username: string; fullName: string | null; jobTitle?: string | null } | null;
};

/** A speaker's job title from their profile (board 26), found by the speaker's member key or by a
 * name that is theirs alone in this meeting. Speakers who are not members, or have no title, get none. */
export function speakerTitles(members: readonly ReplayMember[]) {
  const byKey = new Map<string, string>();
  const byName = new Map<string, string | null>();
  for (const { member, displayName } of members) {
    const title = member?.jobTitle?.trim();
    if (!member || !title) continue;
    byKey.set('member:' + member.id, title);
    for (const name of [displayName, member.fullName]) {
      const key = name?.trim();
      if (!key) continue;
      // Two people with the same name: neither gets a title by name.
      byName.set(key, byName.has(key) && byName.get(key) !== title ? null : title);
    }
  }
  return (speaker: { key?: string; name: string } | null | undefined): string | undefined =>
    (speaker?.key && byKey.get(speaker.key)) || (speaker && byName.get(speaker.name.trim())) || undefined;
}

// Replace autogenerated Kloud handles only at verified roster spans, keeping
// the saved document, the narrator's text and the annotation offsets intact.
export function playbackNames(members: readonly ReplayMember[]) {
  const aliases = new Map<string, { account: string; label: string }>();
  for (const { member, displayName } of members) {
    if (!member || !/^kloud\d{5,}$/i.test(member.username)) continue;
    const label = [displayName, member.fullName]
      .map((value) => value?.trim())
      .find(
        (value) =>
          value &&
          value.length <= 50 &&
          !/^kloud\d+$/i.test(value) &&
          !value.includes('@') &&
          !/^\+?[\d -]+$/.test(value),
      );
    if (label) aliases.set('member:' + member.id, { account: member.username, label });
  }
  return (slide: PresentationSlide): PresentationSlide => {
    if (!aliases.size) return slide;
    const main = slide.attribution && aliases.get(slide.attribution.key);
    const rename = main && main.account === slide.attribution?.name;
    let narration = '',
      cursor = 0;
    const nameMentions = slide.nameMentions?.map((mention) => {
      const { start, end, key } = mention;
      if (start < cursor || end <= start || end > slide.narration.length) return mention;
      const original = slide.narration.slice(start, end);
      const known = aliases.get(key);
      narration += slide.narration.slice(cursor, start);
      const newStart = narration.length;
      narration += known?.account === original ? known.label : original;
      cursor = end;
      return { ...mention, start: newStart, end: narration.length };
    });
    narration += slide.narration.slice(cursor);
    if (!rename && narration === slide.narration) return slide;
    return {
      ...slide,
      narration,
      nameMentions,
      ...(rename && slide.attribution
        ? {
            attribution: { ...slide.attribution, name: main.label },
            speaker: main.label,
            title: slide.title.replace(/^([^：:]+)(?=[：:])/, (name) =>
              name === main.account ? main.label : name,
            ),
          }
        : {}),
    };
  };
}
