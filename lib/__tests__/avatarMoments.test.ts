import { describe, expect, it } from 'vitest';
import { avatarMoments, framesArea, keySentence, momentEnd, placeFor, readMoments, readWritingAvatars, slideAvatar, withoutAvatars, wordsBeside, writingAvatars, type WritingAvatar } from '@/lib/avatarMoments';
import { talkShares } from '@/lib/talkShare';

const prince: WritingAvatar = { key: 'member:1', name: 'Prince', ref: 'c1-1' };
const will: WritingAvatar = { key: 'member:2', name: 'Will', ref: 'c1-2' };
const said = (key: string | null, narration = 'We ship on Friday. Then we rest.', more = {}) =>
  ({ narration, attribution: key ? { key, name: key === 'member:1' ? 'Prince' : 'Will' } : null, ...more });

describe('whose avatar may appear', () => {
  it('reads a list of people and refuses anything else', () => {
    expect(readWritingAvatars([prince, { ...will, still: 'side', extra: 1 }])).toEqual([prince, { ...will, still: 'side' }]);
    expect(readWritingAvatars([{ ...prince, still: 'ok' }])).toEqual([prince]);
    expect(readWritingAvatars([])).toEqual([]);
    for (const bad of [null, 'x', [prince, prince], [{ ...prince, ref: '' }], [{ ...prince, key: 3 }], Array.from({ length: 13 }, (_, i) => ({ ...prince, key: 'k' + i }))])
      expect(readWritingAvatars(bad)).toBeNull();
    expect(writingAvatars({ avatars: 'x' })).toEqual([]);
  });
  it('matches a section to its speaker by key, and by name only when it has no key', () => {
    expect(slideAvatar(said('member:1'), [prince, will])).toBe(prince);
    expect(slideAvatar(said(null), [prince])).toBeUndefined();
    expect(slideAvatar({ narration: 'Hi', speaker: ' prince ' }, [prince])).toBe(prince);
    // Two people may share a name.
    expect(slideAvatar({ narration: 'Hi', attribution: { key: 'member:9', name: 'Prince' } }, [prince])).toBeUndefined();
    expect(slideAvatar(said('member:1', ' '), [prince])).toBeUndefined();
  });
  it('leaves the people out of text that gets its own', () => {
    expect(withoutAvatars({ title: 'a', avatars: [prince], avatarPlan: [] })).toEqual({ title: 'a' });
  });
});

describe('when an avatar appears', () => {
  const slides = [said('member:1'), said('member:2'), said(null), said('member:1', undefined, { decisions: ['Ship'] }), said('member:2'),
    said('member:1', undefined, { workflow: ['a', 'b'], decisions: ['x'] }), said('member:2'), said('member:2'), said('member:1')];
  it('follows plain rules without AI: a full opening, half-screen overlays for decisions, a window where the page leads', () => {
    expect(avatarMoments({ avatars: [prince] }, slides)).toEqual([
      { index: 0, use: 'full', key: 'member:1' }, { index: 3, use: 'half', key: 'member:1' }, { index: 5, use: 'window', key: 'member:1' }]);
  });
  it('only splits a half-screen theme on an explicit direction', () => {
    const pick = (use: string, beside?: unknown) => readMoments([{ index: 0, use, beside }], slides, [prince])![0];
    expect(pick('half').beside).toBeUndefined();
    expect(pick('half', 'true').beside).toBeUndefined();
    expect(pick('half', true).beside).toBe(true);
    expect(pick('full', true).beside).toBeUndefined();
  });
  it('never shows somebody who is off, and shows nobody without a choice', () => {
    expect(avatarMoments({ avatars: [will] }, slides).every(item => slides[item.index].attribution?.key === 'member:2')).toBe(true);
    expect(avatarMoments({ portraitRef: 'x' }, slides)).toEqual([]);
  });
  it('keeps what AI may choose and drops the rest', () => {
    const plan = [{ index: 0, use: 'full' }, { index: 1, use: 'half' }, { index: 2, use: 'half' }, { index: 99, use: 'half' }, { index: 3, use: 'poster' },
      { index: 5, use: 'half', line: 'We ship on Friday.' }, { index: 8, use: 'half', line: 'Words nobody said.' }];
    expect(readMoments(plan, slides, [prince])).toEqual([
      { index: 0, use: 'full', key: 'member:1' }, { index: 5, use: 'half', key: 'member:1', line: 'We ship on Friday.' }, { index: 8, use: 'half', key: 'member:1' }]);
    expect(readMoments([], slides, [prince])).toBeNull();
    expect(readMoments('x', slides, [prince])).toBeNull();
  });
  it('fills the frame twice at most and stays within a few paid clips', () => {
    const long = Array.from({ length: 40 }, () => said('member:1'));
    const all = readMoments(long.map((_, index) => ({ index, use: 'full' })), long, [prince])!;
    expect(all.map(item => item.use)).toEqual(['full', 'full', 'half', 'half']);
    expect(avatarMoments({ avatars: [prince] }, long)).toHaveLength(4);
  });
  it('uses the saved plan, or the rules when the plan no longer fits', () => {
    expect(avatarMoments({ avatars: [prince], avatarPlan: [{ index: 8, use: 'window' }] }, slides)).toEqual([{ index: 8, use: 'window', key: 'member:1' }]);
    expect(avatarMoments({ avatars: [will], avatarPlan: [{ index: 8, use: 'window' }] }, slides).length).toBeGreaterThan(0);
  });
});

describe('how an avatar appears', () => {
  it('moves a soft photo to the next smaller place', () => {
    expect(placeFor('full', [])).toBe('full');
    expect(placeFor('full', ['full'])).toBe('half');
    expect(placeFor('full', ['full', 'half'])).toBe('window');
    expect(placeFor('window', ['full', 'half', 'window'])).toBe('window');
  });
  it('leaves between two sentences, about when its clip ends', () => {
    expect(momentEnd([3, 8, 11], 11)).toBe(11);
    expect(momentEnd([3, 8, 14, 30], 30)).toBe(8);
    expect(momentEnd([2, 14, 30], 30)).toBe(10);
  });
  it('reads one short sentence from the narration', () => {
    expect(keySentence('We need 2.5 days. Then rest.')).toBe('We need 2.5 days.');
    expect(keySentence('x'.repeat(200))).toBeUndefined();
  });
  it('keeps only the part of a photo its frames show', () => {
    const { area, frames } = framesArea({ window: { left: .4, top: .2, width: .2, height: .4 }, half: { left: .3, top: .1, width: .4, height: .8 }, full: { left: .25, top: .3, width: .5, height: .5 } }, 1000, 500);
    expect(area).toEqual({ left: 250, top: 50, width: 500, height: 400 });
    expect(frames.half.left).toBeCloseTo(.1);
    expect(frames.half.height).toBeCloseTo(1);
    expect(frames.full.width).toBeCloseTo(1);
  });
});

describe('how much each person spoke', () => {
  it('adds up what they said, most first, under the corrected name', () => {
    const shares = talkShares([{ speakerName: 'Prince', speakerKey: 'member:1', content: 'x'.repeat(24) }, { speakerName: 'Will', content: 'x'.repeat(8) }, { speakerName: 'Prince', speakerKey: 'member:1', content: ' ' }, { speakerName: '', content: 'zz' }]);
    expect(shares).toEqual([{ key: 'member:1', name: 'Prince', share: .75 }, { key: 'Will', name: 'Will', share: .25 }]);
  });
});

describe('the words beside a person', () => {
  const narration = 'The code is missing. Michael will collect it this week. LiveDoc cannot make a Markdown file yet.';
  it('are said while the person is there', () => {
    expect(wordsBeside('Michael will collect it this week', narration, 7.5, 17)).toBe('Michael will collect it this week');
    expect(wordsBeside('LiveDoc cannot make a Markdown file yet', narration, 7.5, 17)).toBe('The code is missing.');
    expect(wordsBeside(undefined, narration, 7.5, 17)).toBe('The code is missing.');
    expect(wordsBeside('words nobody said', narration, 7.5, 17)).toBe('The code is missing.');
  });
});
