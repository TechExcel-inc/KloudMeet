import { slideSeconds, type PresentationSlide } from './meetingPresentation';
import { WRITING_SECTION_LIMIT, WRITING_SECTION_COUNT_LIMIT } from './replayWriting';

export function pilotSlides(markdown: string, topic: string) {
  if (typeof markdown !== 'string' || markdown.trim().length < 120 || markdown.length > 80000)
    throw Error('Incomplete spec');
  const slides: PresentationSlide[] = [];
  let title = topic;
  let paragraph = '';
  function flush() {
    const narration = paragraph.trim();
    if (!narration) return;
    const slide = {
      kind: 'topic' as const,
      title,
      narration,
      bullets: [],
      speaker: null,
      quote: null,
      author: 'ead-pilot' as const,
      startSec: null,
      endSec: null,
      importance: 5,
    };
    slides.push({ ...slide, seconds: slideSeconds(slide) });
    paragraph = '';
  }
  for (const line of markdown.split(/\r?\n/)) {
    const heading = line.match(/^#{1,6}\s+(.+)/) || line.match(/^\*\*([^*]+)\*\*\s*$/);
    if (heading) {
      flush();
      title = heading[1].split('**').join('').trim().slice(0, 200) || topic;
      continue;
    }
    if (/^\s*\|[\s:|-]+\|\s*$/.test(line) || /^!\[.*?\]\(.*\)$/.test(line)) continue;
    const text = line
      .replace(/^\s*[-*>]\s+/, '')
      .replace(/\*\*|\x60/g, '')
      .replace(/^\||\|$/g, '')
      .replace(/\s*\|\s*/g, ' → ')
      .trim();
    if (!text) continue;
    if (paragraph.length + text.length + 1 > WRITING_SECTION_LIMIT) flush();
    if (text.length > WRITING_SECTION_LIMIT) throw Error('Section too long');
    paragraph += text + '\n';
  }
  flush();
  if (!slides.length || slides.length > WRITING_SECTION_COUNT_LIMIT) throw Error('Invalid spec');
  return slides;
}
