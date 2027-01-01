import type { PresentationSlide } from './meetingPresentation';
import { momentBudget, pageLeads, type AvatarMoment, type WritingAvatar } from './avatarMoments';
import type { Portrait, PortraitUse } from './portraits';

export function pickPresenter(library: Portrait[], sex: 'male' | 'female', random = Math.random) {
  const eligible = library.filter(p => p.sex === sex && p.defaultVoice && p.allowedVoices?.includes(p.defaultVoice));
  return eligible[Math.floor(random() * eligible.length)];
}

/** One shared presenter, attributed to the actual speaker of each selected theme.
 * Match the persisted speaker identity before the player substitutes display names.
 * Never infer who spoke from a person mentioned in the text. */
export function smartVideoPlan(slides: PresentationSlide[], ref: string) {
  let clock = 0;
  const candidates = slides.flatMap((slide, index) => {
    const start = clock;
    const duration = Math.max(0, slide.seconds || 0);
    clock += duration;
    const name = (slide.attribution?.name || slide.speaker || '').trim();
    const key = slide.attribution?.key || name;
    if (slide.attribution === null || !name || !key.trim() || name.length > 200 || key.length > 200 ||
        !slide.narration.trim() || duration < 5 || slide.specShotId) return [];
    const dense = pageLeads(slide) || slide.preferRecording;
    const takeaway = !!(slide.todos?.length || slide.decisions?.length || slide.visualQuote);
    const use: PortraitUse = dense ? 'window' : index === 0 && slide.kind === 'title' ? 'full'
      : takeaway && !slide.visualContrast ? 'half' : 'window';
    const weight = (index === 0 ? 20 : 0) + (index === slides.length - 1 ? 8 : 0)
      + (takeaway ? 4 : 0) + (slide.importance || 0);
    return [{ index, key, name, start, duration, use, weight }];
  });
  const picks: typeof candidates = [];
  // Leave room for the content, even for a write with many short sections.
  const limit = Math.min(momentBudget(slides), Math.max(1, Math.floor(clock * .12 / 4)));
  while (picks.length < limit) {
    const score = (c: typeof candidates[number]) => {
      const distance = Math.min(clock, ...picks.map(p => Math.abs(c.start - p.start)));
      const newSpeaker = picks.length && !picks.some(p => p.key === c.key);
      return c.weight + (newSpeaker ? 15 : 0) + distance / Math.max(clock, 1) * 12;
    };
    const next = candidates.filter(c => picks.every(p => Math.abs(p.index - c.index) > 1 &&
      Math.abs(p.start - c.start) >= 20)).sort((a, b) => score(b) - score(a))[0];
    if (!next) break;
    picks.push(next);
  }
  const seconds = Math.min(6, Math.max(3, Math.floor(clock * .1 / Math.max(picks.length, 1))));
  const avatars: WritingAvatar[] = [];
  const avatarPlan = picks.sort((a, b) => a.index - b.index).map(({ key, name, index, use, duration }): AvatarMoment => {
    if (!avatars.some(a => a.key === key)) avatars.push({ key, name, ref });
    return { index, key, use, resolution: '720p', seconds: Math.min(Math.floor(duration), seconds + (index === 0 ? 2 : 0)) };
  });
  return { avatars, avatarPlan };
}
