import { expect, test } from 'vitest';
import { avatarMoments, readMoments } from '../avatarMoments';
import type { PresentationSlide } from '../meetingPresentation';
import type { Portrait } from '../portraits';
import { pickPresenter, smartVideoPlan } from '../smartVideo';
import { themeVisuals } from '../themeVisuals';
import { replayScript } from '../replayScript';

const topic: PresentationSlide = {
  kind: 'topic', title: 'Review', narration: 'Discuss the findings and set priorities.',
  speaker: 'Ph', attribution: { key: 'member:1', name: 'Ph' }, quote: null, bullets: [],
  importance: 3, startSec: 100, endSec: 150, seconds: 25,
};
const other = { ...topic, attribution: { key: 'member:2', name: 'Tieren' }, todos: ['Schedule review'] };
const photo: Portrait = { id: 'one', name: 'A', url: '/a', sex: 'male', defaultVoice: 'cedar', allowedVoices: ['cedar'] };

test('picks only an eligible presenter with a compatible default voice', () => {
  const list: Portrait[] = [
    { ...photo, sex: undefined }, { ...photo, allowedVoices: [] }, photo,
    { ...photo, id: 'two' }, { ...photo, sex: 'female', id: 'three', defaultVoice: 'marin', allowedVoices: ['marin'] },
  ];
  expect(pickPresenter(list, 'male', () => 0)?.id).toBe('one');
  expect(pickPresenter(list, 'male', () => .999)?.id).toBe('two');
  expect(pickPresenter(list, 'female')?.id).toBe('three');
  expect(pickPresenter([photo], 'female')).toBeUndefined();
});

test('spaces clips across a write, preserves attribution, and shares one avatar', () => {
  const slides = [{ ...topic, kind: 'title' as const }, topic, topic,
    { ...topic, decisions: ['Adopt the plan'], visualCues: [{ page: 2, sec: 112 }] }, topic, topic, other];
  const plan = smartVideoPlan(slides, 'shared');
  expect(plan.avatars.map(p => [p.name, p.ref])).toEqual([['Ph', 'shared'], ['Tieren', 'shared']]);
  expect(plan.avatarPlan.map(m => [m.index, m.use, m.seconds])).toEqual([[0, 'full', 7], [3, 'window', 5], [6, 'half', 5]]);
  expect(avatarMoments(plan, slides)).toEqual(plan.avatarPlan);
  expect(plan.avatarPlan.map(m => m.resolution)).toEqual(['720p', '720p', '720p']);
  expect(readMoments([{ ...plan.avatarPlan[0], resolution: undefined }], slides, plan.avatars)?.[0].resolution).toBeUndefined();
  expect(readMoments([{ ...plan.avatarPlan[0], seconds: 999 }], slides, plan.avatars)?.[0].seconds).toBeUndefined();
});

test('skips anonymous narration, short interjections and product screenshots', () => {
  expect(smartVideoPlan([{ ...topic, attribution: null }, { ...topic, seconds: 3 },
    { ...topic, specShotId: 4 }, { ...topic, narration: ' ' }], 'shared').avatarPlan).toEqual([]);
  const legacy = { ...topic, attribution: undefined };
  expect(smartVideoPlan([legacy], 'shared').avatars[0].name).toBe('Ph');
  const long = smartVideoPlan(Array(30).fill(topic), 'shared');
  expect(long.avatarPlan).toHaveLength(4);
});

test('reserves one of three previews for the speaker, even with several simultaneous sources', () => {
  const shots = [1, 2].map(id => ({ id, key: String(id), url: '/' + id, startMs: 1000 * id, endMs: null }));
  const items = themeVisuals({ slide: topic, script: replayScript(topic), shots, excluded: new Set(),
    observed: { kind: 'doc', page: 1, at: 0, text: 'Introduction' }, avatar: '/ph',
    placed: shots.map((shot, i) => ({ shot, fraction: .45 * (i + 1) })) });
  expect(items).toHaveLength(3);
  expect(items).toContainEqual({ kind: 'avatar', at: 0, url: '/ph', text: 'Ph' });
  expect(items.some(item => item.kind === 'doc')).toBe(true);
});
