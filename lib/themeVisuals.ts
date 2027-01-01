import type { PresentationSlide } from './meetingPresentation';
import type { ViewShot } from './WritingDocumentView';
import type { LineShow } from './writingMarks';
import { activePoint, type TopicPage } from './topicPage';
import { workflowTrack } from './replayFlow';
import { phraseFraction, type replayScript } from './replayScript';

export type Moment = { at: number; text: string } & (
  | { kind: 'screen'; frame: HTMLCanvasElement }
  | { kind: 'shot'; shot: ViewShot }
  | { kind: 'doc'; page: number }
  | { kind: 'avatar'; url: string }
  | { kind: 'step' | 'point' | 'art' | 'recap'; index: number }
);

type Input = {
  slide: PresentationSlide; page?: TopicPage; script: ReturnType<typeof replayScript>;
  shots: ViewShot[]; placed: { shot: ViewShot; fraction: number }[];
  observed?: Moment; recapAt?: number; lines?: LineShow[]; ends?: number[]; avatar?: string; excluded: ReadonlySet<string>;
};

// Prefer directed evidence, then variety, then widely separated moments.
// Times are fractions of AI narration, never timestamps on the original recording.
export function themeVisuals({ slide, page, script, shots, placed, lines, ends, avatar, excluded, recapAt, observed }: Input) {
  const candidates: Moment[] = [];
  const seen = new Set<string>();
  function add(key: string, m: Moment) {
    if (seen.has(key) || !Number.isFinite(m.at)) return;
    seen.add(key);
    candidates.push(m);
  }
  function image(shot: ViewShot | undefined, at: number, text: string) {
    if (shot && (slide.specShotId || !excluded.has(shot.url)))
      add('shot:' + shot.url, { kind: 'shot', shot, at, text });
  }
  const phrases = script.phrases;
  const time = (i: number) => phrases[i] ? phraseFraction(script, phrases[i], ends) : 0;
  if (slide.specShotId) image(shots.find(s => s.id === slide.specShotId), 0, slide.title);
  lines?.forEach((line, i) => {
    if (!line?.shot) return;
    const p = phrases.findIndex(item => item.sentence === i);
    if (p >= 0) image(shots.find(s => s.key === line.shot), time(p), phrases[p].text);
  });
  if (observed) add(observed.kind === 'doc' ? 'doc:' + observed.page : 'screen', observed);
  const cues = slide.visualCues ?? [];
  cues.forEach((cue, i) => {
    const start = cue.phrase ? slide.narration.indexOf(cue.phrase) : -1;
    let n = 0;
    const p = start < 0 ? -1 : phrases.findIndex(item => (n += item.text.length) > start);
    const at = p < 0 ? i / cues.length : Math.min(.999, time(p) + .001);
    const text = cue.phrase || slide.title;
    if (cue.page && cue.page > 0) add('doc:' + cue.page, { kind: 'doc', page: cue.page, at, text });
    else if (cue.shot != null) image(shots.find(s => s.id === cue.shot), at, text);
  });
  placed.forEach(({ shot, fraction }) => image(shot, fraction, slide.title));
  if (avatar) add('avatar', { kind: 'avatar', url: avatar, text: slide.attribution?.name || slide.speaker || slide.title, at: 0 });
  const track = workflowTrack(slide, script);
  let end = 0;
  phrases.forEach((phrase, i) => {
    end += phrase.text.length;
    const step = track?.(phrase.first);
    const at = Math.min(.999, time(i) + .001);
    if (step != null && slide.workflow)
      add('step:' + step, { kind: 'step', index: step, text: slide.workflow[step], at });
    else if (page?.layout === 'list' && page.points.length) {
      const index = activePoint(page, slide.narration, end);
      // activePoint defaults to zero before the first highlighted phrase is spoken.
      if (slide.narration.indexOf(page.points[index]) >= end) return;
      add('point:' + page.points[index], { kind: 'point', index, at, text: page.points[index] });
    }
  });
  if (!candidates.length || (page && page.layout !== 'list' && !track && !slide.specShotId))
    add('art', { kind: 'art', index: 0, text: slide.title, at: 0 });
  const result = slide.decisions?.[0] || slide.todos?.[0];
  if (result && recapAt != null && recapAt > 0 && recapAt < 1) {
    // The recap replaces the theme once it starts.
    for (let i = candidates.length - 1; i >= 0; i--) {
      if (candidates[i].at >= recapAt) candidates.splice(i, 1);
    }
    add('recap', { kind: 'recap', index: 0, text: result, at: recapAt });
  }
  // A presenter is a simultaneous video layer, not an alternative to the source.
  // Reserve a slot even when three other screenshots would otherwise crowd it out.
  const chosen: Moment[] = [];
  while (chosen.length < 3 && candidates.length) {
    const score = (m: Moment) => {
      if (m.kind === 'avatar' && chosen.length) return 8;
      const unique = !chosen.some(c => c.kind === m.kind);
      const distance = Math.min(1, ...chosen.map(c => Math.abs(c.at - m.at)));
      const source = m.kind === 'screen' || m.kind === 'doc' || m.kind === 'shot' || m.kind === 'avatar';
      return (source ? 4 : 0) + (unique ? 2 : 0) + distance;
    };
    candidates.sort((a, b) => score(b) - score(a));
    const next = candidates.shift()!;
    if (chosen.some(c => Math.abs(c.at - next.at) < .03 &&
      c.kind !== 'avatar' && next.kind !== 'avatar' && (c.kind === next.kind || next.kind === 'point' || next.kind === 'art'))) continue;
    chosen.push(next);
  }
  return chosen.sort((a, b) => a.at - b.at || Number(a.kind === 'avatar') - Number(b.kind === 'avatar'));
}
