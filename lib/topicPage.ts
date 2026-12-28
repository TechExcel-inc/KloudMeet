import type { PresentationSlide } from './meetingPresentation';

export const pageDirection = 'For each section return "visualPhrases", one to three short, distinct, verbatim phrases from its own narration, in spoken order. Choose concrete subjects, findings or actions for an illustrated page. Preserve negation and uncertainty. No new claims, names, URLs or private identifiers. Aim for up to 14 Chinese characters or 6 English words per phrase. Give visualCues for relevant recorded pages and screens first. Only give workflow for an actual sequence of actions.';

export type TopicPage = {
  title: string;
  speaker?: string;
  points: string[];
  pages: { page: number; sec: number; phrase?: string }[];
};

// Never accept arbitrary drawing code, URLs, or additional assertions from a writer.
// Match against the final narrated text again on read, after any edits to the copy.
export function visualPhrases(input: unknown, narration: string): string[] {
  if (!Array.isArray(input)) return [];
  const result = new Set<string>();
  for (const item of input.slice(0, 12)) {
    if (typeof item !== 'string') continue;
    const value = item.trim();
    if (value.length < 2 || value.length > 64 || !narration.includes(value) ||
        /[<>]|https?:|www\.|\S@\S|\b(?:\d{1,3}\.){3}\d{1,3}\b|密码|password|token\s*=/i.test(value)) continue;
    result.add(value);
  }
  return [...result].sort((a, b) => narration.indexOf(a) - narration.indexOf(b)).slice(0, 3);
}

type Source = Pick<PresentationSlide, 'title' | 'narration' | 'speaker' | 'attribution' |
  'part' | 'specShotId' | 'visualPhrases' | 'visualCues'>;

// Older writes have no writer-selected labels. Keep clauses intact and independent:
// numbered steps or causal arrows would imply an order the speaker may never have given.
export function topicPage(slide: Source): TopicPage | undefined {
  if (slide.part || slide.specShotId || !slide.narration.trim()) return;
  const speaker = slide.attribution?.name || slide.speaker || undefined;
  const stripName = (s: string) => speaker && s.startsWith(speaker)
    ? s.slice(speaker.length).replace(/^(?:汇报|表示|指出|提到|补充|提醒|确认|说|[：:]|\s|[，,])+/u, '').trim() : s;
  const title = slide.title.replace(/^([^：:]+)[：:]\s*(.+)$/, (all, name, text) =>
    name.trim() === speaker ? text : all);
  let points = visualPhrases(slide.visualPhrases, slide.narration);
  if (!points.length) {
    const clauses = stripName(slide.narration).split(/[。！？；，;]|[.!?]\s+|\n+/u)
      .map(text => text.trim()).filter(text => text.length >= 4 && text !== title);
    const sample = clauses.length > 3 ? [clauses[0], clauses[Math.floor(clauses.length / 2)], clauses[clauses.length - 1]] : clauses;
    points = visualPhrases(sample, slide.narration);
  }
  const pages = (slide.visualCues ?? []).flatMap(({ page, sec, phrase }) =>
    page && page > 0 && Number.isSafeInteger(page) && Number.isFinite(sec) && sec >= 0 ? [{ page, sec, phrase }] : []);
  return { title, speaker, points, pages };
}

export function activePoint(page: TopicPage, narration: string, spokenEnd: number) {
  let active = 0;
  page.points.forEach((point, i) => {
    const start = narration.indexOf(point);
    if (start >= 0 && start < spokenEnd) active = i;
  });
  return active;
}
