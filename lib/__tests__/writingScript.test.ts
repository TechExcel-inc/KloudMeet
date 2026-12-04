import { describe, expect, it } from 'vitest';
import {
  beatAt,
  beatEnds,
  beatsShowing,
  parseScriptAnswer,
  readScriptPart,
  scriptText,
  spread,
} from '@/lib/writingScript';

const offered = [
  { key: '11', ink: [{ c: '#ef4444', w: 3, p: [0.1, 0.1, 0.2, 0.2] }] },
  { key: '12', ink: [] },
];

describe('parseScriptAnswer', () => {
  it('keeps spoken beats with their screenshot, zoom and drawings', () => {
    const part = parseScriptAnswer(
      {
        beats: [
          { say: '  这是员工登录页面。 ', shot: '11' },
          {
            say: '这里的 Display Name 需要可配置。',
            shot: 11,
            focus: [0.1, 0.2, 0.6, 0.7],
            marks: [
              { shape: 'ellipse', points: [0.2, 0.3, 0.4, 0.4], color: '#7c5cff', label: '可配置字段' },
              { shape: 'nonsense', points: [0, 0, 1, 1] },
            ],
          },
          { say: '' },
          { say: '再看注册页面。', shot: '12', marks: [{ shape: 'rect', points: [0.1, 0.1, 0.5, 0.5], color: '#22c55e' }] },
          { say: '这些都要逐项确认。', shot: null },
          { say: '未知的截图。', shot: '99' },
        ],
      },
      3,
      offered,
    );
    expect(part.beats).toEqual(['这是员工登录页面。', '这里的 Display Name 需要可配置。', '再看注册页面。', '这些都要逐项确认。', '未知的截图。']);
    expect(part.shows.map((show) => show.shot)).toEqual(['11', '11', '12', '12', '12']);
    expect(part.shows[1].focus).toEqual([0.1, 0.2, 0.6, 0.7]);
    expect(part.shots['11'].marks).toHaveLength(1);
    expect(part.shots['11'].marks[0].line).toBe(1);
    expect(part.shots['11'].ink).toHaveLength(1);
    expect(part.shots['12'].marks[0].line).toBe(2);
    expect(part.shots['11'].section).toBe(3);
    expect(beatsShowing(part, '11')).toEqual([0, 1]);
  });

  it('starts on the first screenshot used when the first beats name none', () => {
    const part = parseScriptAnswer({ beats: [{ say: 'Intro.' }, { say: 'The form.', shot: '12' }] }, 0, offered);
    expect(part.shows.map((show) => show.shot)).toEqual(['12', '12']);
  });

  it('gives an empty script for an answer without beats', () => {
    expect(parseScriptAnswer({ nope: 1 }, 0, offered)).toEqual({ beats: [], shows: [], shots: {} });
    expect(parseScriptAnswer(null, 0, offered).beats).toEqual([]);
  });

  it('keeps at most ten beats', () => {
    const beats = Array.from({ length: 14 }, (_, n) => ({ say: `Beat ${n}.`, shot: '11' }));
    expect(parseScriptAnswer({ beats }, 0, offered).beats).toHaveLength(10);
  });
});

describe('readScriptPart', () => {
  it('reads a stored script back and refuses progress or junk', () => {
    const made = parseScriptAnswer(
      { beats: [{ say: 'Look here.', shot: '11', focus: [0, 0, 0.5, 0.5], marks: [{ shape: 'rect', points: [0.1, 0.1, 0.3, 0.3] }] }] },
      0,
      offered,
    );
    const read = readScriptPart(JSON.parse(JSON.stringify(made)));
    expect(read).toEqual(made);
    expect(readScriptPart({ status: 'generating', at: 1 })).toBeNull();
    expect(readScriptPart({ beats: [1] })).toBeNull();
    expect(readScriptPart({ beats: [] })).toEqual({ beats: [], shows: [], shots: {} });
  });
});

describe('timing', () => {
  it('joins beats for the voice and finds the beat being said', () => {
    expect(scriptText(['你好。', '再见。'], 'zh')).toBe('你好。再见。');
    expect(scriptText(['Hello.', ' Bye. '], 'en')).toBe('Hello. Bye.');
    const ends = beatEnds(['One short.', 'A somewhat longer second sentence here.']);
    expect(ends[1]).toBeCloseTo(1);
    expect(ends[0]).toBeLessThan(0.5);
    expect(beatAt(ends, 0)).toBe(0);
    expect(beatAt(ends, 0.9)).toBe(1);
    expect(beatAt(ends, 1)).toBe(1);
  });

  it('spreads screenshots over the section', () => {
    expect(spread([1, 2, 3], 4)).toEqual([1, 2, 3]);
    expect(spread([1, 2, 3, 4, 5, 6, 7], 4)).toEqual([1, 3, 5, 7]);
  });
});
