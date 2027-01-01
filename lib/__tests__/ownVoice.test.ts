import { describe, expect, it } from 'vitest';
import { cleanSaid, findSaid, listenWindow, readOwnVoice, saidLength, saidRuns, sameScript, sayLead, sayTokens, sayWords } from '@/lib/ownVoice';
import { readMoments } from '@/lib/avatarMoments';
import { readQuotes } from '@/lib/ownVoice.server';

const heard = (text: string, at = 0) => text.split(' ').map((word, i) => ({ word, start: at + i * 0.4, end: at + i * 0.4 + 0.3 }));
const say = { key: 'a'.repeat(64), text: 'We ship on Friday.', start: 10, end: 14, words: [1, 2, 3, 4], tone: 'emphasis' as const };

describe('finding a quote in the recording', () => {
  it('gives its exact start, end and word times, past what was said before it', () => {
    const found = findSaid('We ship on Friday.', heard('so we said that we ship on friday and then rest'))!;
    expect(found.start).toBeCloseTo(1.6);
    expect(found.end).toBeCloseTo(3.1);
    expect(found.words).toHaveLength(4);
    expect(found.words[3]).toBeCloseTo(3.1);
  });
  it('bears one misheard word, but refuses words that were not said', () => {
    expect(findSaid('We ship the new build on Friday.', heard('we ship the new bill on friday'))?.words).toHaveLength(7);
    expect(findSaid('We ship on Friday.', heard('the client asked for a second round of tests'))).toBeNull();
    expect(findSaid('We ship on Friday.', [])).toBeNull();
  });
  it('refuses a quote whose end was never heard', () => {
    expect(findSaid('We ship the new client build this coming Friday morning.', heard('we ship the new client build this'))).toBeNull();
  });
  it('times Chinese by the character', () => {
    const text = '\u6211\u4eec\u5468\u4e94\u53d1\u5e03\u3002';
    expect(sayTokens(text)).toHaveLength(6);
    const found = findSaid(text, [{ word: '\u6211\u4eec', start: 1, end: 1.4 }, { word: '\u5468\u4e94', start: 1.4, end: 1.8 }, { word: '\u53d1\u5e03', start: 1.8, end: 2.2 }])!;
    expect(found.start).toBe(1);
    expect(found.words[1]).toBeCloseTo(1.4);
  });
  it('listens around the place the transcript gives', () => {
    const [run] = saidRuns([{ key: 'a', text: 'First we talk.', sec: 100 }, { key: 'a', text: 'We ship on Friday.', sec: 110 }, { key: 'b', text: 'Good.', sec: 113 }]);
    const window = listenWindow(run, 'We ship on Friday.')!;
    expect(window.from).toBe(108);
    expect(window.from + window.seconds).toBeGreaterThan(114);
    expect(listenWindow(run, 'Not there')).toBeNull();
  });
  it('never joins two turns of a person across someone else', () => {
    expect(saidRuns([{ key: 'a', text: 'One.', sec: 1 }, { key: 'b', text: 'Two.', sec: 2 }, { key: 'a', text: 'Three.', sec: 3 }])).toHaveLength(3);
  });
  it('keeps to the language of the write', () => {
    expect(sameScript('We ship', 'en')).toBe(true);
    expect(sameScript('\u6211\u4eec', 'en')).toBe(false);
    expect(sameScript('We ship', 'zh')).toBe(false);
  });
});

describe('the plan of own voices', () => {
  it('lasts as long as the words, and lights them as they are said', () => {
    expect(sayLead(say)).toBeCloseTo(5.1);
    expect(saidLength(say, 0)).toBe(0);
    expect(saidLength(say, 1.5)).toBe('We ship '.length);
    expect(saidLength(say, 9)).toBe(say.text.length);
  });
  it('rejects a broken entry', () => {
    expect(readOwnVoice({ ...say, key: '../x' })).toBeUndefined();
    expect(readOwnVoice({ ...say, end: 60 })).toBeUndefined();
    expect(readOwnVoice(say)).toEqual(say);
  });
  const who = { key: 'member:1', name: 'Prince', ref: 'r' };
  const slide = { narration: 'N.', attribution: { key: 'member:1', name: 'Prince' }, startSec: 5, endSec: 20 };
  it('has its own limit, and drops words of another part of the meeting', () => {
    const slides = Array.from({ length: 10 }, () => slide);
    expect(readMoments(slides.map((_, index) => ({ index, use: 'half', say })), slides, [who])).toHaveLength(8);
    expect(readMoments([{ index: 0, use: 'half', say }], [{ ...slide, startSec: 500, endSec: 600 }], [who])).toBeNull();
  });
  it('takes only words from that person\'s lines, whatever AI answers', () => {
    const text = 'We should share one API, because two versions would double the work for every client.';
    const offers = [1, 2, 3].map(index => ({ index, who, runs: [{ key: 'member:1', text, marks: [{ at: 0, sec: 5 }], endSec: 12 }] }));
    const found = readQuotes([{ index: 1, text: 'We should never ship this at all, whatever the client says.', use: 'full' }, { index: 2, text, use: 'full', tone: 'loud' },
      { index: 2, text, use: 'half' }, { index: 3, text, use: 'full' }, { index: 9, text }], offers, new Set([3]));
    expect(found.map(item => [item.index, item.use, item.tone])).toEqual([[2, 'full', 'calm'], [3, 'window', 'calm']]);
  });
});

describe('the words on screen', () => {
  const known = sayWords('GrowSail launch plan\nGrowSail needs one plan for the week. We never ship on Monday.');
  const at = (text: string) => sayTokens(text).map((_, i) => 1 + i);
  const clean = (text: string, shown: unknown) => cleanSaid(text, at(text), shown, known);
  it('spells a misheard name as the write does, at the moment it is said', () => {
    expect(clean('What does this have to do with Grossell now?', 'What does this have to do with GrowSail now?'))
      .toEqual({ text: 'What does this have to do with GrowSail now?', words: at('a b c d e f g h i') });
    expect(clean('\u63a8\u683c\u5165\u9500\u5427', '\u63a8GrowSail\u5427').words).toEqual([1, 4, 5]);
    const found = clean('We push grow sale now.', 'We push GrowSail now.');
    expect([found.text, found.words]).toEqual(['We push GrowSail now.', [1, 2, 4, 5]]);
  });
  it('takes a name that was heard shorter, but never another day or another name of the write', () => {
    expect(clean('Your GoSell site is for them.', 'Your GrowSail site is for them.').text).toBe('Your GrowSail site is for them.');
    expect(clean('We ship it on Sunday.', 'We ship it on Monday.').text).toBe('We ship it on Sunday.');
    const both = sayWords('Will and Bill');
    expect(cleanSaid('Ask Bill about it.', at('Ask Bill about it.'), 'Ask Will about it.', both).text).toBe('Ask Bill about it.');
  });
  it('puts punctuation right and leaves out a stutter', () => {
    const said = '\u6bcf\u5468\u6211\u4eec\u3002 \u8981\u505a\u51e0\u4e2a\uff1f \u6211\u4eec\u53c8\u53c8\u53ef\u4ee5';
    const shown = '\u6bcf\u5468\u6211\u4eec\u8981\u505a\u51e0\u4e2a\uff1f\u6211\u4eec\u53c8\u53ef\u4ee5';
    const found = clean(said, shown);
    expect(found.text).toBe(shown);
    expect(found.words).toHaveLength(sayTokens(shown).length);
    expect(found.words.slice(-1)).toEqual(at(said).slice(-1));
    expect(clean(said, undefined).text).toBe(said.replace(/ /g, ''));
  });
  it('never lets a change of meaning through', () => {
    const said = 'We do not ship 3 builds on Friday.';
    for (const shown of ['We do ship 3 builds on Friday.', 'We do not ship 5 builds on Friday.', 'We do not ship 3 good builds on Friday.',
      'We do not ship 3 builds on Tuesday.', 'We do not ship 3 builds on Monday.', 'We do never ship 3 builds on Friday.', 'We never ship on Monday.', '', 7]) expect(clean(said, shown).text).toBe(said);
  });
});
