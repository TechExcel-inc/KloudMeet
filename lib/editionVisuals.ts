import type { MeetingPresentation, PresentationSlide } from './meetingPresentation';
import type { ReplayWriting } from './replayWriting';

// Match meeting evidence, never narration seconds or translated text. Different
// languages have independent speech, animation and annotation timelines.
export function reuseEditionVisuals(original: MeetingPresentation, translated: MeetingPresentation): MeetingPresentation {
  const source = original.slides;
  if (translated.localized || !source.length) return translated;
  const slides = translated.slides.map((slide, index) => {
    if (slide.specShotId || slide.workflow?.length || slide.preferRecording) return slide;
    const ids = new Set(slide.sourceLineIds);
    const matches = source.filter(s => s.sourceLineIds?.some(id => ids.has(id)));
    const parts = slide.part ? source.filter(s => s.part === slide.part) : [];
    const candidates = matches.length ? matches : parts.length ? parts : source;
    const position = candidates === parts
      ? translated.slides.slice(0,index).filter(s => s.part === slide.part).length /
        translated.slides.filter(s => s.part === slide.part).length
      : index / translated.slides.length;
    const anchor = candidates[Math.floor(position * candidates.length)];
    if (!anchor) return slide;
    const visual: Partial<PresentationSlide> = {};
    if (anchor.specShotId) visual.specShotId = anchor.specShotId;
    if (anchor.startSec != null) {
      visual.startSec = anchor.startSec;
      visual.endSec = anchor.endSec;
    }
    return { ...slide, ...visual };
  });
  return { ...translated, slides };
}

export function withEditionVisuals(items: ReplayWriting[], hidden: ReplayWriting[] = []): ReplayWriting[] {
  const byId = new Map([...hidden, ...items].map(item => [item.id, item.presentation]));
  return items.map(item => {
    const original = item.editionOf && byId.get(item.editionOf);
    return original && item.presentation
      ? { ...item, presentation: reuseEditionVisuals(original, item.presentation) }
      : item;
  });
}
