import type { TopicPage } from './topicPage';

// Display only. Keep exact source strings for voice caches, evidence matching
// and animation offsets. Never change the length of a displayed sentence.
export function sentenceCase(text: string, language: string): string {
  if (!/^en(?:[-_]|$)/i.test(language)) return text;
  return text.replace(
    /(^|[!?.…]+["'’”)]*\s+|\n+)([ \t“"'‘(•]*)([a-z])(?=([^\s]*))/gu,
    (match, boundary: string, prefix: string, initial: string, rest: string, at: number) => {
      const word = initial + rest;
      if (
        at &&
        boundary.startsWith('.') &&
        /\b(?:e\.g|i\.e|Mr|Ms|Mrs|Dr|Prof|vs|etc)$/i.test(text.slice(0, at))
      )
        return match;
      // Preserve mixed-case brands, addresses, links and technical identifiers.
      if (/^[a-z]+[A-Z]|[@_]|^https?:|^www\.|^[a-z]+\.[a-z]/.test(word)) return match;
      return boundary + prefix + initial.toUpperCase();
    },
  );
}

export function displayTopic(page: TopicPage, language: string): TopicPage {
  const show = (text: string) => sentenceCase(text, language);
  return {
    ...page,
    title: show(page.title),
    points: page.points.map(show),
    decision: page.decision && show(page.decision),
    todo: page.todo && show(page.todo),
    contrast: page.contrast && {
      before: show(page.contrast.before),
      after: show(page.contrast.after),
    },
    figure: page.figure && { ...page.figure, label: show(page.figure.label) },
  };
}

// Apply sentence case before slicing captions. A continuation after a line
// wrap is still part of the same sentence, even when it is a new button.
export function displayPhrases(
  narration: string,
  phrases: readonly { text: string }[],
  language: string,
) {
  const text = sentenceCase(narration, language);
  let cursor = 0;
  return phrases.map((phrase) => {
    const start = narration.indexOf(phrase.text, cursor);
    if (start < 0) return phrase.text;
    cursor = start + phrase.text.length;
    return text.slice(start, cursor);
  });
}
