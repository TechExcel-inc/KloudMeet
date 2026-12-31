import { expect, test } from 'vitest';
import { themeVisuals } from '../themeVisuals';
import { topicPage } from '../topicPage';
import { replayScript } from '../replayScript';
import type { PresentationSlide } from '../meetingPresentation';

const slide: PresentationSlide = {
  kind: 'topic', title: 'Review', speaker: null, quote: null, bullets: [], importance: 2,
  narration: 'Find a family. Compare models. Confirm the changes.',
  startSec: 200, endSec: 500, seconds: 10,
};
const shots = [1, 2, 3, 4, 5].map(id => ({ id, key: String(id), url: '/' + id, startMs: 1000 * id, endMs: null }));
const input = { slide, script: replayScript(slide), page: topicPage(slide), shots, placed: [], excluded: new Set<string>() };

test('samples distinct points at aligned audio positions', () => {
  const items = themeVisuals({ ...input, ends: [.2, .7, 1] });
  expect(items.map(m => m.text)).toEqual(['Find a family', 'Compare models', 'Confirm the changes.']);
  expect(items[1].at).toBeCloseTo(.2);
  expect(items[2].at).toBeCloseTo(.7);
});
test('prioritizes different sources and maps a LiveDoc phrase to AI playback', () => {
  const items = themeVisuals({ ...input, avatar: '/avatar', slide: { ...slide, visualCues: [
    { shot: 1, sec: 205 }, { page: 3, sec: 330, phrase: 'Compare models' }, { shot: 2, sec: 450 },
  ] }, ends: [.4, .8, 1] });
  expect(items.map(m => m.kind).sort()).toEqual(['avatar', 'doc', 'shot']);
  expect(items[2].at).toBeCloseTo(.4);
});
test('samples across the theme, skipping duplicates and rejected screens', () => {
  const placed = [...shots, shots[0]].map((shot, i) => ({ shot, fraction: i / 6 }));
  const items = themeVisuals({ ...input, placed, excluded: new Set(['/2']) });
  expect(items.map(m => m.kind === 'shot' && m.shot.id)).toEqual([1, 3, 5]);
});
test('keeps a single source for a sparse theme and prioritizes authored product images', () => {
  expect(themeVisuals({ ...input, page: undefined })).toHaveLength(1);
  expect(themeVisuals({ ...input, page: undefined, slide: { ...slide, specShotId: 4 } }))
    .toEqual([expect.objectContaining({ kind: 'shot', shot: shots[3] })]);
});

test('shows a decision in place of points that fall during the recap', () => {
  const items = themeVisuals({ ...input, slide: { ...slide, decisions: ['Ship on Monday'] }, recapAt: .6, ends: [.2, .7, 1] });
  expect(items[items.length - 1]).toMatchObject({ kind: 'recap', text: 'Ship on Monday', at: .6 });
});

test('waits for the first selected phrase and includes a verified older LiveDoc page', () => {
  const page = topicPage({ ...slide, visualPhrases: ['Compare models'] });
  const items = themeVisuals({ ...input, page, ends: [.3, .7, 1],
    observed: { kind: 'doc', page: 5, at: .1, text: 'Family' } });
  expect(items.map(m => m.kind)).toEqual(['doc', 'point']);
  expect(items[1].at).toBeCloseTo(.3);
});
