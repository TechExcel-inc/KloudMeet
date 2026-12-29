import type { PresentationSlide } from './meetingPresentation';

export const pageDirection = 'For each section return "visualPhrases", one to three short, distinct, verbatim phrases from its own narration, in spoken order. Choose concrete subjects, findings or actions for an illustrated page. Preserve negation and uncertainty. No new claims, names, URLs or private identifiers. Aim for up to 14 Chinese characters or 6 English words per phrase. When the narration states a count or amount that matters, also return "visualFigure" {"phrase": the verbatim phrase holding that number, "label": a verbatim phrase naming what was counted}. When it describes a problem and what was done about it, also return "visualContrast" {"before": a verbatim phrase stating the problem or the old state, "after": a verbatim phrase stating the change or result}. When one cited transcript line from the section speaker is worth quoting word for word, return its id as "quoteLineId". Omit any of these that does not clearly apply. Give visualCues for relevant recorded pages and screens first. Only give workflow for an actual sequence of actions.';

/** How a topic page tells its story: one number, a settled point with a quote, a problem and
 * its fix, or a short list of what was said. Chosen from the section's own data. */
export type TopicLayout = 'figure' | 'quote' | 'contrast' | 'list';

export type TopicPage = {
  title: string;
  speaker?: string;
  points: string[];
  pages: { page: number; sec: number; phrase?: string }[];
  /** The first in this order that the data supports, unless the topic before used it. */
  layouts: TopicLayout[];
  layout: TopicLayout;
  decision?: string;
  quote?: { text: string; speaker: string; sec: number };
  figure?: { value: string; unit: string; label: string };
  contrast?: { before: string; after: string };
  /** The first to-do, for pages that show the whole topic at once. */
  todo?: string;
  /** When the narration names a day or date for a point, that phrase as said, by point. */
  times?: (string | undefined)[];
};

// Chinese measure words written as escapes, then English units.
const UNITS = '\\u4e2a|\\u6b21|\\u9879|\\u6761|\\u4eba|\\u4f4d|\\u53f0|\\u5bb6|\\u5929|\\u5468|\\u4e2a\\u6708|\\u5c0f\\u65f6|\\u5206\\u949f|\\u79d2|\\u500d|%|\\uff05|\\u4e07|\\u9875|\\u5f20|\\u4efd|\\u5904|\\u79cd|\\u8f6e|\\u6279|\\u5143|items?|times|people|users|customers|days|hours|minutes|weeks|percent';
const COUNT = new RegExp(`(?<![\\d.:/vV-])(\\d{1,3}(?:,\\d{3})+|\\d+(?:\\.\\d+)?)\\s*(${UNITS})(?![A-Za-z])`, 'u');

// Days and dates as spoken; Chinese written as escapes.
const TIME = new RegExp([
  '(?:\\u4e0b|\\u672c|\\u8fd9)?(?:\\u5468|\\u661f\\u671f)[\\u4e00\\u4e8c\\u4e09\\u56db\\u4e94\\u516d\\u65e5\\u5929]',
  '\\d{1,2}\\u6708\\d{1,2}(?:\\u65e5|\\u53f7)',
  '\\u660e\\u5929|\\u540e\\u5929|\\u6708\\u5e95|\\u6708\\u521d',
  '\\b(?:next |this )?(?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day\\b|\\btomorrow\\b',
].join('|'), 'giu');

/** For each point, the one day or date said in the same clause; none when the clause has two. */
export function pointTimes(points: string[], narration: string): (string | undefined)[] {
  const clauses = narration.split(/[\u3002\uff01\uff1f\uff1b\uff0c;,]|[.!?](?:\s|$)|\n/u);
  return points.map(point => {
    const clause = clauses.find(text => text.includes(point));
    const said = clause ? [...clause.matchAll(TIME)].map(m => m[0]) : [];
    return said.length === 1 ? said[0] : undefined;
  });
}

/** A number with its unit, as said. Years, dates, times and version numbers are not counts. */
export function spokenCount(text: string): { value: string; unit: string } | undefined {
  const match = COUNT.exec(text);
  if (!match) return;
  const value = match[1];
  if (Number(value.replace(/,/g, '')) < 2) return;
  return { value, unit: match[2] };
}

const quoted = (value: unknown, narration: string) =>
  typeof value === 'string' && visualPhrases([value], narration).length ? value.trim() : undefined;

/** A writer's figure, kept only when both phrases are in the narration and the phrase holds a count. */
export function visualFigure(input: unknown, narration: string): { phrase: string; label: string } | undefined {
  if (!input || typeof input !== 'object') return;
  const { phrase, label } = input as Record<string, unknown>;
  const p = quoted(phrase, narration), l = quoted(label, narration);
  return p && l && p !== l && spokenCount(p) ? { phrase: p, label: l } : undefined;
}

/** A writer's problem and fix, kept only when both are distinct phrases from the narration. */
export function visualContrast(input: unknown, narration: string): { before: string; after: string } | undefined {
  if (!input || typeof input !== 'object') return;
  const { before, after } = input as Record<string, unknown>;
  const b = quoted(before, narration), a = quoted(after, narration);
  return b && a && b !== a && !b.includes(a) && !a.includes(b) ? { before: b, after: a } : undefined;
}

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
  'part' | 'specShotId' | 'visualPhrases' | 'visualCues' | 'decisions' | 'todos' | 'visualFigure' | 'visualContrast' | 'visualQuote'>;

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
  // Saved values are checked again against the narration as it reads now.
  const saved = visualFigure(slide.visualFigure, slide.narration);
  const count = spokenCount(saved?.phrase ?? '') ?? (slide.visualPhrases ? undefined : spokenCount(slide.narration));
  const clause = count && !saved ? stripName(slide.narration).split(/[。！？；，;]|[.!?]\s+|\n+/u)
    .map(text => text.trim()).find(text => text.includes(count.value)) : undefined;
  const figure = count && (saved?.label || clause) ? { ...count, label: saved?.label || clause! } : undefined;
  const contrast = visualContrast(slide.visualContrast, slide.narration);
  const decision = slide.decisions?.[0];
  const q = slide.visualQuote;
  const quote = q && typeof q.text === 'string' && q.text.trim() && typeof q.speaker === 'string' && Number.isFinite(q.sec)
    ? { text: q.text.trim(), speaker: q.speaker, sec: q.sec } : undefined;
  const layouts: TopicLayout[] = [
    ...(figure ? ['figure' as const] : []),
    ...(decision || quote ? ['quote' as const] : []),
    ...(contrast ? ['contrast' as const] : []),
    ...(points.length ? ['list' as const] : []),
  ];
  if (!layouts.length) layouts.push('list');
  const times = pointTimes(points, slide.narration);
  const todo = slide.todos?.[0];
  return { title, speaker, points, pages, layouts, layout: layouts[0],
    ...(decision ? { decision } : {}), ...(quote ? { quote } : {}),
    ...(figure ? { figure } : {}), ...(contrast ? { contrast } : {}), ...(todo ? { todo } : {}),
    ...(times.filter(Boolean).length >= 2 ? { times } : {}) };
}

/** Neighbouring topics do not repeat a layout when another one fits. */
export function varyLayouts<T extends { page?: TopicPage }>(sections: T[]): T[] {
  let last: TopicLayout | undefined;
  return sections.map(section => {
    if (!section.page) { last = undefined; return section; }
    const layout = section.page.layouts.find(l => l !== last) ?? section.page.layouts[0];
    last = layout;
    return layout === section.page.layout ? section : { ...section, page: { ...section.page, layout } };
  });
}

export function activePoint(page: TopicPage, narration: string, spokenEnd: number) {
  let active = 0;
  page.points.forEach((point, i) => {
    const start = narration.indexOf(point);
    if (start >= 0 && start < spokenEnd) active = i;
  });
  return active;
}
