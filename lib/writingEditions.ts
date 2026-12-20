import { isSummaryLevel, type ReplayWriting } from './replayWriting';

export function editionLanguage(item: ReplayWriting) {
  const language = item.presentation?.language || item.language;
  return language?.toLowerCase().split(/[-_]/)[0] || 'auto';
}

// The API orders by generation start time, then ID. A failed job never replaces a playable edition.
export function writingEditions(items: ReplayWriting[], selected = '') {
  const summaries = new Map<string, ReplayWriting>();
  const specs: ReplayWriting[] = [];
  const other: ReplayWriting[] = [];
  const jobs: ReplayWriting[] = [];
  for (const item of items) {
    if (isSummaryLevel(item.type)) {
      if (item.status !== 'READY' || !item.presentation) {
        jobs.push(item);
        continue;
      }
      const lang = editionLanguage(item);
      summaries.delete(lang);
      summaries.set(lang, item);
    } else if (item.type === 'coding' || item.suggestedTopic) specs.push(item);
    else other.push(item);
  }
  const editions = [...summaries.values()].reverse();
  const summary = editions.find((w) => w.id === selected) ?? editions[0] ?? jobs[jobs.length - 1];
  const spec = specs.find((w) => w.id === selected) ?? specs[specs.length - 1];
  return {
    editions,
    specs,
    jobs,
    summary,
    spec,
    entries: [...(summary ? [summary] : []), ...(spec ? [spec] : []), ...other],
  };
}
