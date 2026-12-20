import { isSummaryLevel, type ReplayWriting } from './replayWriting';

export function editionLanguage(item: ReplayWriting) {
  const language = item.presentation?.language || item.language;
  return language?.toLowerCase().split(/[-_]/)[0] || 'auto';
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
