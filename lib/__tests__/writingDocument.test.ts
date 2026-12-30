import { describe, expect, it } from 'vitest';
import type { MeetingPresentation, PresentationSlide } from '@/lib/meetingPresentation';
import { markdownText, sentences, writingDocument, writingMarkdown, SECTION_SHOT_LIMIT } from '@/lib/writingDocument';

const slide = (over: Partial<PresentationSlide>): PresentationSlide => ({
  kind: 'topic', title: 'Topic', narration: 'One. Two. Three. Four.', bullets: [], speaker: null, quote: null,
  startSec: 0, endSec: 40, importance: 3, seconds: 10, ...over,
});
const write = (slides: PresentationSlide[], over: Partial<MeetingPresentation> = {}): MeetingPresentation => ({
  version: 1, title: 'Standup', language: 'en', speakers: [], meetingSeconds: 600, slides, ...over,
} as MeetingPresentation);
const shot = (key: string, seconds: number, endSeconds: number | null = null) => ({ key, startMs: seconds * 1000, endMs: endSeconds === null ? null : endSeconds * 1000 });
const kinds = (blocks: { kind: string }[]) => blocks.map(block => block.kind);

describe('sentences', () => {
  it('splits English and Chinese, keeping punctuation', () => {
    expect(sentences('First one. Second? Third!')).toEqual(['First one.', 'Second?', 'Third!']);
    expect(sentences('界面做成卡片。可以点击！“好的。”然后继续')).toEqual(['界面做成卡片。', '可以点击！', '“好的。”', '然后继续']);
  });

  it('does not split inside versions and file names', () => {
    expect(sentences('Ship v2.1 with app.js today. Done.')).toEqual(['Ship v2.1 with app.js today.', 'Done.']);
  });
});

describe('writingDocument', () => {
  it('puts each screenshot after the sentence that was being covered when it was shared', () => {
    // Four sentences of equal length over 40 s: a screen at 25 s belongs after the third.
    const doc = writingDocument({}, write([slide({})]), [shot('a', 25)]);
    const blocks = doc.groups[0].sections[0].blocks;
    expect(blocks).toEqual([
      { kind: 'text', text: 'One. Two. Three.' },
      { kind: 'image', shot: shot('a', 25), seconds: 25 },
      { kind: 'text', text: 'Four.' },
    ]);
  });

  it('shows the screen already up when a section starts after its first sentence', () => {
    const doc = writingDocument({}, write([slide({ startSec: 100, endSec: 140 })]), [shot('before', 60)]);
    expect(kinds(doc.groups[0].sections[0].blocks)).toEqual(['text', 'image', 'text']);
    expect(doc.groups[0].sections[0].blocks[0]).toEqual({ kind: 'text', text: 'One.' });
  });

  it('uses a screenshot once, in the first section that covers it', () => {
    const doc = writingDocument({}, write([slide({ startSec: 0, endSec: 40 }), slide({ startSec: 40, endSec: 80 })]), [shot('a', 10)]);
    expect(kinds(doc.groups[0].sections[0].blocks)).toContain('image');
    expect(kinds(doc.groups[0].sections[1].blocks)).not.toContain('image');
  });

  it('leaves out a screen that ended before the section and one shared after it', () => {
    const doc = writingDocument({}, write([slide({ startSec: 100, endSec: 140 })]), [shot('old', 10, 50), shot('later', 200)]);
    expect(kinds(doc.groups[0].sections[0].blocks)).toEqual(['text']);
  });

  it('samples evenly when a section has many screenshots', () => {
    const many = Array.from({ length: 12 }, (_, index) => shot(`s${index}`, index * 3));
    const doc = writingDocument({}, write([slide({})]), many);
    const used = doc.groups[0].sections[0].blocks.flatMap(block => block.kind === 'image' ? [block.shot.key] : []);
    expect(used).toHaveLength(SECTION_SHOT_LIMIT);
    expect(used[0]).toBe('s0');
    expect(used[used.length - 1]).toBe('s11');
  });

  it('joins Chinese sentences without spaces', () => {
    const doc = writingDocument({}, write([slide({ narration: '已经修好。今天上线。', startSec: null, endSec: null })], { language: 'zh' }), []);
    expect(doc.groups[0].sections[0].blocks).toEqual([{ kind: 'text', text: '已经修好。今天上线。' }]);
  });

  it('lays a spec out in its fixed parts, whatever order the sections came in', () => {
    const doc = writingDocument({ type: 'coding', product: { name: 'SiMeet' } }, write([
      slide({ title: 'Checks', part: 'acceptance', narration: 'The button follows the card. The old reply is gone.' }),
      slide({ title: 'Why', part: 'goal' }),
      slide({ title: 'Loose' }),
    ]), []);
    expect(doc.groups.map(group => [group.part, group.sections.map(section => section.title)])).toEqual([
      ['goal', ['Why', 'Loose']], ['current', []], ['change', []], ['acceptance', ['Checks']], ['verification', []], ['open', []],
    ]);
    expect(doc.groups[3].sections[0].blocks).toEqual([
      { kind: 'item', text: 'The button follows the card.' }, { kind: 'item', text: 'The old reply is gone.' },
    ]);
  });

  it('keeps a spec written before parts existed as plain sections', () => {
    const doc = writingDocument({ type: 'coding' }, write([slide({}), slide({})]), []);
    expect(doc.groups).toHaveLength(1);
    expect(doc.groups[0].part).toBeUndefined();
  });
});

describe('writingMarkdown', () => {
  it('writes headings with times, text, and each screenshot at its place', () => {
    const doc = writingDocument({ name: 'Daily standup', description: 'What changed.' },
      write([slide({ title: 'Generate button', startSec: 17, endSec: 57 })]), [shot('7', 40)]);
    expect(writingMarkdown(doc, item => `https://meet.example/api/recordings/key/shots/${item.key}`)).toBe([
      '# Daily standup', 'What changed.', '## Generate button (0:17–0:57)', 'One. Two. Three.',
      '![Screen shared at 0:40](https://meet.example/api/recordings/key/shots/7)', 'Four.', '',
    ].join('\n\n').replace(/\n\n$/, '\n'));
  });

  it('gives a spec the same structure every time, naming parts the meeting skipped', () => {
    const doc = writingDocument({ name: 'Button', type: 'coding', product: { name: 'SiMeet' } }, write([
      slide({ title: 'Why', part: 'goal', startSec: null, endSec: null, narration: 'Make it follow.' }),
      slide({ title: 'Checks', part: 'acceptance', startSec: null, endSec: null, narration: 'It follows. It makes room.' }),
    ], { reviewTerms: ['LWriting'] }), []);
    const markdown = writingMarkdown(doc, () => undefined);
    expect(markdown).toContain('_Coding Spec · Product: SiMeet_');
    expect(markdown.match(/^## .*/gm)).toEqual([
      '## Goal', '## Current behaviour', '## Required change', '## Acceptance checks', '## Verification', '## Open questions', '## Names and terms to review',
    ]);
    expect(markdown).toContain('## Current behaviour\n\nNot discussed in the meeting.');
    expect(markdown).toContain('### Checks\n\n- [ ] It follows.\n- [ ] It makes room.');
    expect(markdown).toContain('- LWriting');
  });

  it('links to the playable page under the title, and only when asked', () => {
    const doc = writingDocument({ name: 'Standup' }, write([slide({})]), []);
    expect(writingMarkdown(doc, () => undefined, 'https://meet.example/recordings/k?write=w&view=md').split('\n\n').slice(0, 2))
      .toEqual(['# Standup', '[▶ AI Play](https://meet.example/recordings/k?write=w&view=md)']);
    expect(writingMarkdown(doc, () => undefined)).not.toContain('AI Play');
  });

  it('lists what a section decided and its to-dos after its text, in the write\'s language', () => {
    const doc = writingDocument({}, write([slide({ decisions: ['Ship on Friday', ' '], todos: ['Ying: update the deck'] })]), []);
    expect(doc.groups[0].sections[0]).toMatchObject({ decisions: ['Ship on Friday'], todos: ['Ying: update the deck'] });
    expect(writingMarkdown(doc, () => undefined)).toContain(
      'One. Two. Three. Four.\n\n**Decided**\n\n- Ship on Friday\n\n**To do**\n\n- [ ] Ying: update the deck');
    const zh = writingDocument({}, write([slide({ todos: ['更新文档'] })], { language: 'zh' }), []);
    expect(writingMarkdown(zh, () => undefined)).toContain('**待办**\n\n- [ ] 更新文档');
    expect(writingMarkdown(zh, () => undefined)).not.toContain('**决定**');
  });

  it('leaves out a screenshot that has no address', () => {
    const doc = writingDocument({}, write([slide({})]), [shot('a', 5)]);
    expect(writingMarkdown(doc, () => undefined)).not.toContain('![');
  });

  it('keeps meeting text from turning into Markdown structure', () => {
    expect(markdownText('# not a heading')).toBe('\\# not a heading');
    expect(markdownText('use *args* and <b> [x]')).toBe('use \\*args\\* and \\<b> \\[x\\]');
    expect(markdownText('1. first\nsecond')).toBe('1\\. first second');
    expect(markdownText('- item')).toBe('\\- item');
  });
});
