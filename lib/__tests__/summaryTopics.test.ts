import { describe, expect, it } from 'vitest';
import { buildReplayWriting, carryTopicSpeakers, isFillerLine, keepSupportedSlides, numberWritingLines, writingTranscript } from '@/lib/replayWriting';
import { lineRef } from '@/lib/writingImprovements';

describe('numberWritingLines', () => {
  it('numbers lines 1..N and maps cited numbers back to transcript ids', () => {
    const numbered = numberWritingLines([{ id: 7525, content: 'a' }, { id: 7530, content: 'b' }, { content: 'c' }]);
    expect(numbered.lines.map(line => line.id)).toEqual([1, 2, undefined]);
    expect(numbered.sourceIds([2, 1, 99])).toEqual([7530, 7525]);
    expect(numbered.localIds([7530])).toEqual([2]);
  });
});

describe('isFillerLine', () => {
  it.each(['\u5582\uff1f', '\u55ef\u55ef', '\u597d\u7684', '\u80fd\u542c\u5230\u5417', 'OK, ok.', 'Can you hear me?', '', '\u5bf9'])('treats %j as filler', text => {
    expect(isFillerLine(text)).toBe(true);
  });
  it.each(['\u8f6f\u4ef6\u672c\u8eab\u53ef\u80fd\u4e0d\u8d5a\u94b1\uff0c\u4f46\u5b83\u662f\u5efa\u7ad9\u63a5\u5355\u7684\u5229\u5668', 'We ship on Friday', '\u6bcf\u5468\u5b9a\u4e00\u4e2a\u4e3b\u9898'])('keeps %j', text => {
    expect(isFillerLine(text)).toBe(false);
  });
});

describe('keepSupportedSlides', () => {
  const lines = [
    { id: 1, content: '\u80fd\u542c\u5230\u5417' },
    { id: 2, content: '\u5f00\u4e24\u4e2a\u4e2d\u6587\u9891\u9053\uff0c\u9762\u5411\u8981\u51fa\u6d77\u7684\u56fd\u5185\u5546\u5bb6' },
    { id: 3, content: '\u597d\u7684' },
  ];
  it('drops filler citations and points left without any', () => {
    const kept = keepSupportedSlides([
      { title: 'opening', sourceLineIds: [1, 3] },
      { title: 'channels', sourceLineIds: [1, 2] },
      { title: 'invented', sourceLineIds: [] },
    ], lines);
    expect(kept).toEqual([{ title: 'channels', sourceLineIds: [2] }]);
  });
  it('keeps the draft when nothing would be left', () => {
    const slides = [{ title: 'only', sourceLineIds: [] }];
    expect(keepSupportedSlides(slides, lines)).toEqual(slides);
  });
});

describe('lineRef and labelled transcripts', () => {
  it('reads L-labels and numbers, and nothing else', () => {
    expect([lineRef('L12'), lineRef(' l7 '), lineRef(3), lineRef('12'), lineRef('92s'), lineRef(1.5)])
      .toEqual([12, 7, 3, undefined, undefined, undefined]);
  });
  it('puts the label before the time so seconds are not cited as lines', () => {
    const text = writingTranscript([{ id: 4, offsetSeconds: 92, speakerName: 'will', content: 'hello there' }], 55_000, false, true);
    expect(text).toBe('L4 (92s) will: hello there');
  });
  it('reads labelled citations back into slides', () => {
    const lines = [{ id: 1, offsetSeconds: 92, speakerName: 'will', speakerKey: 'guest:378', verifiedAttendee: true, content: 'Software is the way we win site deals' }];
    const built = buildReplayWriting({ sections: [{ title: 'Deals', text: 'Software wins deals.', speakerKey: 'guest:378', sourceLineIds: ['L1', 'L92'] }] }, lines, 'M', true);
    expect(built?.slides[0]).toMatchObject({ sourceLineIds: [1], startSec: 92, speaker: 'will' });
  });
});

describe('carryTopicSpeakers', () => {
  const lines = [
    { id: 1, offsetSeconds: 1, speakerName: 'Ying', speakerKey: 'member:4', verifiedAttendee: true, content: 'a question' },
    { id: 2, offsetSeconds: 2, speakerName: 'will', speakerKey: 'guest:378', verifiedAttendee: true, content: 'an answer' },
    { id: 3, offsetSeconds: 3, speakerName: 'will', speakerKey: 'guest:378', verifiedAttendee: true, content: 'more answer' },
  ];
  it('names the speaker who said most of the cited lines', () => {
    const [slide] = carryTopicSpeakers([{ title: 'Deals', sourceLineIds: [2, 3], attribution: null, speaker: null }], lines);
    expect(slide).toMatchObject({ title: 'will\uff1aDeals', speaker: 'will', attribution: { key: 'guest:378', name: 'will' } });
  });
  it('leaves an even exchange without a speaker', () => {
    const slide = { title: 'Deals', sourceLineIds: [1, 2], attribution: null, speaker: null };
    expect(carryTopicSpeakers([slide], lines)).toEqual([slide]);
  });
});
