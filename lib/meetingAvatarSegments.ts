import { keySentence, momentBudget, pageLeads, slideAvatar, type AvatarMoment, type WritingAvatar } from './avatarMoments';
import { LIP_SYNC_SECONDS } from './lipSync';
import { speakSeconds, type MeetingPresentation, type PresentationSlide } from './meetingPresentation';

export type AvatarSegments = { intro: boolean; closing: boolean; duet?: boolean };

export function avatarDirection(options?: AvatarSegments) {
  if (!options) return '';
  return [
    'Write the selected presenter lines separately from sections as top-level JSON strings in the narration language. Each must fit in 8 seconds (18 English words or 32 CJK characters). Never include speaker labels, stage directions or quotations.',
    'For 1–3 well-spaced substantive topics (up to 4 in long meetings), suggest a "presenter" field on the section. Use "window" over a useful slide or shared screen, "half" beside a clear decision, or "full" for a pivotal spoken takeaway without visual evidence. Cite the actual speakerKey and sourceLineIds. Keep other topics visual and omit presenter. Never invent a speaker.',
    options.intro && '"avatarIntro" should introduce the specific meeting purpose in one natural sentence.',
    options.closing && options.duet && 'For two lead speakers, put the main takeaway in "avatarClosing" and a distinct confirmed next step, open question or other supported takeaway in "avatarNext". Use one short sentence each. Omit avatarNext when there is nothing distinct to add or a single speaker is requested. Never invent a decision, commitment, owner or date.',
    options.closing && !options.duet && '"avatarClosing" should connect the main takeaway to the next confirmed step or open question. Never invent a decision, commitment, owner or date.',
  ].filter(Boolean).join(' ');
}

// Rank assigned presenters by how much of the discussion they represent. Ties keep the user's order.
export function leadPresenters(slides: PresentationSlide[], avatars: WritingAvatar[]) {
  const weights = new Map<string, number>();
  for (const slide of slides) {
    if (slide.avatarSegment) continue;
    const who = slideAvatar(slide, avatars);
    if (who) weights.set(who.key, (weights.get(who.key) ?? 0) + slide.seconds);
  }
  return avatars.filter(a => !a.still).sort((a, b) => (weights.get(b.key) ?? 0) - (weights.get(a.key) ?? 0));
}

export function leadPresenter(slides: PresentationSlide[], avatars: WritingAvatar[]) {
  return leadPresenters(slides, avatars)[0];
}

const labels = {
  en: ['Meeting overview', 'Key takeaways', 'Today’s topic is ', 'Next step — ', '.'],
  zh: ['会议简介', '会议总结', '本次会议讨论的是', '下一步，', '。'],
  ja: ['会議の概要', '会議のまとめ', '今回のテーマは', '次のステップは', '。'],
  ko: ['회의 소개', '회의 요약', '오늘의 주제는 ', '다음 단계는 ', '.'],
};

function shortLine(text?: string) {
  const line = text?.replace(/\s+/g, ' ').trim();
  return line && line.length <= 140 && speakSeconds(line) <= LIP_SYNC_SECONDS - 1 && !/\[\[|https?:\/\//i.test(line) ? line : undefined;
}

// Topic appearances use the existing narration, so they never add words or change its timing.
export function topicPresenters(slides: PresentationSlide[], avatars: WritingAvatar[]): AvatarMoment[] {
  const topics = slides.filter(s => !s.avatarSegment);
  const duration = topics.reduce((total, slide) => total + slide.seconds, 0);
  if (duration < 12) return [];
  const limit = Math.min(momentBudget(topics), Math.max(1, Math.floor(duration / 35)));
  const candidates = slides.flatMap((slide, index) => {
    if (slide.avatarSegment || slide.seconds < 5 || slide.preferRecording) return [];
    const who = slideAvatar(slide, avatars);
    if (!who || who.still) return [];
    const visual = pageLeads(slide) || slide.visualContrast || slide.visualPhrases?.length;
    const important = slide.decisions?.length || slide.todos?.length || slide.visualQuote;
    const weight = (slide.presenterUse ? 12 : 0) + (important ? 4 : 0) + (slide.importance || 0)
      - (slides[index - 1]?.avatarSegment || slides[index + 1]?.avatarSegment ? 5 : 0);
    return [{ slide, index, key: who.key, visual, important, weight }];
  });
  const picked: AvatarMoment[] = [];
  while (picked.length < limit) {
    const score = (item: typeof candidates[number]) => item.weight +
      (picked.some(p => p.key === item.key) ? 0 : 4) +
      Math.min(4, ...picked.map(p => Math.abs(p.index - item.index)));
    const next = candidates.filter(c => picked.every(p => Math.abs(c.index - p.index) > 1))
      .sort((a,b) => score(b) - score(a))[0];
    if (!next) break;
    const { slide, index, key, visual, important } = next;
    const suggestion = slide.presenterUse ?? (important ? 'half' : 'window');
    const use = visual ? 'window' : suggestion === 'full' && picked.some(m => m.use === 'full') ? 'half' : suggestion;
    const line = use === 'half' ? keySentence(slide.narration) : undefined;
    picked.push({ index, key, use, resolution: '720p', seconds: Math.min(8, Math.floor(slide.seconds)),
      ...(line ? { beside: true, line } : {}) });
  }
  return picked.sort((a,b) => a.index - b.index);
}

/** Presenter narration has no transcript timestamp or quotation. Never claim a speaker said the recap. */
export function addAvatarSegments(
  presentation: MeetingPresentation,
  options: AvatarSegments,
  presenter: WritingAvatar,
  lines: { intro?: string; closing?: string; next?: string },
  partner?: WritingAvatar,
) {
  const slides = presentation.slides.filter(slide => !slide.avatarSegment);
  const [opening, closing, subject, next, stop] = labels[presentation.language as keyof typeof labels] ?? labels.en;
  const sentence = (text: string) => /[.!?。！？]$/.test(text) ? text : text + stop;
  const decisions = slides.flatMap(s => s.decisions ?? []).filter(Boolean);
  const action = presentation.actions?.[0]?.text || slides.flatMap(s => s.todos ?? []).find(Boolean);
  const outcome = decisions[decisions.length - 1] || slides[slides.length - 1]?.narration.split(/(?<=[.!?。！？])\s*/)[0] || presentation.title;
  const followUp = action && sentence(next + action);
  const recap = (followUp && shortLine(sentence(outcome) + ' ' + followUp)) || shortLine(followUp)
    || shortLine(sentence(outcome)) || sentence(slides[slides.length - 1]?.title || presentation.title);
  const avatarPlan: AvatarMoment[] = [];
  function stage(segment: 'intro' | 'closing', narration: string, who = presenter) {
    const intro = segment === 'intro';
    const slide: PresentationSlide = {
      avatarSegment: segment, kind: intro ? 'title' : 'closing', title: intro ? opening : closing,
      narration, speaker: who.name, attribution: null, startSec: null, endSec: null,
      importance: 5, bullets: [], quote: null, seconds: Math.max(4, Math.ceil(speakSeconds(narration) + 1)),
    };
    if (intro) slides.unshift(slide);
    else slides.push(slide);
    avatarPlan.push({ index: intro ? 0 : slides.length - 1, key: who.key, use: 'half',
      beside: true, line: narration, seconds: LIP_SYNC_SECONDS, resolution: '720p' });
  }
  if (options.intro) stage('intro', shortLine(lines.intro) || sentence(subject + presentation.title));
  if (options.closing) {
    const first = shortLine(lines.closing);
    const second = shortLine(lines.next);
    const distinct = (text: string) => text.toLowerCase().replace(/[\s\p{P}]/gu, '');
    if (partner && !partner.still && partner.key !== presenter.key && first && second &&
        distinct(second) && !distinct(first).includes(distinct(second))) {
      stage('closing', first);
      stage('closing', second, partner);
    } else {
      stage('closing', first || recap);
    }
  }
  return { slides, avatarPlan };
}
