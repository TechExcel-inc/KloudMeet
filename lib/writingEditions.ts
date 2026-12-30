import { isSummaryLevel, type ReplayWriting } from './replayWriting';

export function editionLanguage(item: ReplayWriting) {
  const language = item.presentation?.language || item.language;
  return language?.toLowerCase().split(/[-_]/)[0] || 'auto';
}

// Inspect the saved narration, so older writes and translations describe their own playback.
export function narrationLanguages(item: ReplayWriting) {
  const primary = editionLanguage(item);
  const languages = new Set([primary]);
  for (const slide of item.presentation?.slides ?? []) {
    const text = slide.narration.replace(/`[^`]*`|https?:\/\/\S+/g, ' ');
    for (const phrase of text.split(/[。！？.!?;；\n]/)) {
      const kana = phrase.match(/[ぁ-んァ-ヶ]/g)?.length ?? 0;
      const hangul = phrase.match(/[가-힣]/g)?.length ?? 0;
      const han = phrase.match(/[一-鿿]/g)?.length ?? 0;
      if (kana >= 2) languages.add('ja');
      if (hangul >= 4) languages.add('ko');
      if (han >= 4 && !kana && !hangul && (primary !== 'ja' || /[这们请将为还让该从]/.test(phrase))) languages.add('zh');
      // A product name, acronym or API identifier alone isn't English narration.
      for (const run of phrase.match(/[a-zA-Z][a-zA-Z ',’-]*/g) ?? []) {
        const words = run.match(/\b[a-z]{2,}\b/g) ?? [];
        if (words.length >= 4 || (words.length >= 2 && /\b(we|you|they|it|is|are|was|the|will|must|please)\b/i.test(run))) {
          languages.add('en');
        }
      }
    }
  }
  return [...languages];
}

export function writingFamily(item: ReplayWriting) {
  return isSummaryLevel(item.type) ? 'summary' : (item.editionOf ?? item.id);
}

export function editionSeconds(item: ReplayWriting) {
  return item.presentation?.slides.reduce((sum, slide) => sum + slide.seconds, 0) ?? 0;
}

// Translation IDs are explicit. Similar titles or shared products do not imply the same write.
export function writingEditions(items: ReplayWriting[], selected = '') {
  const families = new Map<string, ReplayWriting[]>();
  for (const item of items) {
    const key = writingFamily(item);
    const family = families.get(key) ?? [];
    family.push(item);
    families.set(key, family);
  }
  const sections: Record<'overview' | 'topics' | 'specs', ReplayWriting[]> = {
    overview: [],
    topics: [],
    specs: [],
  };
  let editions: ReplayWriting[] = [];
  let jobs: ReplayWriting[] = [];
  for (const [key, family] of families) {
    const ready = new Map<string, ReplayWriting>();
    const pending: ReplayWriting[] = [];
    for (const item of [...family].reverse()) {
      const lang = editionLanguage(item);
      if (item.status !== 'READY' || !item.presentation) pending.push(item);
      else if (!ready.has(lang)) ready.set(lang, item);
    }
    // Keep the original first even when a translation was generated more recently.
    const available = [...ready.values()].sort((a, b) => Number(!!a.editionOf) - Number(!!b.editionOf));
    const current = family.find((item) => item.id === selected);
    const entry = current ?? available[0] ?? pending[0];
    if (current || (!selected && key === 'summary')) {
      editions = available;
      jobs = pending;
    }
    if (key === 'summary') sections.overview.push(entry);
    else if (entry.type === 'coding' || entry.type === 'testing') sections.specs.push(entry);
    else sections.topics.push(entry);
  }
  return { sections, entries: Object.values(sections).flat(), editions, jobs };
}

// Use only a translated meeting summary as the playback header. A custom
// AI Write (for example a test plan) has its own unrelated document title.
export function playbackMeetingTitle(current: ReplayWriting | undefined, items: ReplayWriting[]) {
  if (!current?.presentation) return;
  const summary = isSummaryLevel(current.type) ? current : items.find(item =>
    item.status === 'READY' && item.presentation && isSummaryLevel(item.type) &&
    editionLanguage(item) === editionLanguage(current));
  if (!summary?.editionOf && !summary?.presentation?.localized) return;
  return summary.presentation?.title.trim() || undefined;
}
