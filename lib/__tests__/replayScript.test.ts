import { expect, test } from 'vitest';
import {
  playbackNames,
  phraseFraction,
  replayScript,
  scriptPosition,
  speakerTurns,
  topicText,
} from '../replayScript';
import { staleCapture, representativeShot } from '../replayScenes';
import { writingNarrationSpeakerLanes } from '../replayWriting';
import { presentationLabel } from '../i18n';

const lead = { key: 'member:1', name: 'Ari' };
const other = { key: 'member:2', name: 'Lin' };
const narration = 'Ari 询问如何保存。Lin 回答点击保存即可。Ari 确认。';
const slide = {
  narration,
  attribution: lead,
  startSec: 10,
  endSec: 29,
  nameMentions: [lead, other, lead].map(({ key, name }, i) => {
    const start = i === 2 ? narration.lastIndexOf(name) : narration.indexOf(name);
    return { key, start, end: start + name.length };
  }),
};
test('a reply inside a topic updates captions and speaker chart at the aligned pause', () => {
  const script = replayScript(slide);
  const ends = [0.42, 0.8, 1];
  expect(script.phrases.map((p) => p.speaker)).toEqual([lead, other, lead]);
  expect(phraseFraction(script, script.phrases[1], ends)).toBe(0.42);
  expect(scriptPosition(script, 0.42, ends)).toBe(script.lineEnds[0]);
  const lanes = writingNarrationSpeakerLanes([slide], [], [0, 100], [speakerTurns(script, ends)]);
  expect(lanes.map((l) => l.segments)).toEqual([
    [
      [0, 42],
      [80, 100],
    ],
    [[42, 80]],
  ]);
  expect(topicText('Ari：问题', 'Ari')).toBe('问题');
  expect(topicText('Topic: scope', 'Ari')).toBe('Topic: scope');
});
test('a named assignee is not a new speaker', () => {
  const script = replayScript({ ...slide, narration: 'Ari 询问如何保存。Lin 的账户还需要开通。' });
  expect(speakerTurns(script)).toEqual([{ ...lead, from: 0 }]);
});
test.each(['；', '，', '; ', ', '])(
  'a verified response after %s gets its own speaker and caption',
  (separator) => {
    const question = 'Ari 询问保存方法。';
    const reply = 'Lin 回答点击保存' + separator;
    const confirm = 'Ari 确认操作。';
    const text = question + reply + confirm;
    const nameMentions = [lead, other, lead].map(({ key, name }, i) => {
      const start = i === 2 ? text.lastIndexOf(name) : text.indexOf(name);
      return { start, end: start + name.length, key };
    });
    const script = replayScript({ narration: text, nameMentions, attribution: lead });
    expect(script.phrases.map((p) => p.text)).toEqual([question, reply, confirm]);
    expect(script.phrases[2].passage).toBe(confirm);
    expect(script.lineEnds.length).toBe(2);
    const turns = speakerTurns(script, [0.4, 1]);
    expect(turns.map((p) => p.name)).toEqual(['Ari', 'Lin', 'Ari']);
    expect(turns[2].from).toBeGreaterThan(0.4);
    expect(turns[2].from).toBeLessThan(1);
    const assigned = replayScript({
      narration: question + reply + 'Ari 负责复核。',
      nameMentions,
      attribution: lead,
    });
    expect(speakerTurns(assigned).map((p) => p.name)).toEqual(['Ari', 'Lin']);
  },
);
test('stable Chinese captions stay within a sentence, preserve all words and allow seeking', () => {
  const text =
    '今天新增了两个模块，正在整理申请材料，并联系相关同事协调下一阶段的工作。The team will review it on Friday.';
  const script = replayScript({ narration: text });
  expect(script.phrases.map((p) => p.text).join('')).toBe(text);
  expect(script.phrases.every((p) => !p.text.includes('。T'))).toBe(true);
  const ends = [0.65, 1];
  for (const phrase of script.phrases)
    expect(scriptPosition(script, phraseFraction(script, phrase, ends), ends)).toBeCloseTo(
      phrase.start,
    );
  expect(presentationLabel('zh-CN', 'replay.motion.recap')).toBe('这一段的结论');
});
test('a long open screen is not evidence for an unrelated later topic', () => {
  const shot = { url: 'paused', id: 14, startMs: 125000, endMs: 489000 };
  expect(staleCapture(shot, 205, undefined)).toBe(true);
  expect(staleCapture(shot, 130, undefined)).toBe(false);
  expect(staleCapture(shot, 205, { kind: 'screen', atMs: 123000 })).toBe(false);
  expect(staleCapture(shot, 205, undefined, { sec: 125, shot: 14, phrase: 'Verified label' })).toBe(
    false,
  );
  const shots = [{ url: 'valid', startMs: 110000, endMs: 120000 }, shot];
  expect(representativeShot(shots, 115000, 160000, new Set(['paused']))?.url).toBe('valid');
  expect(representativeShot(shots, 120000, 160000, new Set(['paused']))).toBeUndefined();
});

test('uses a verified display name for a numbered account and preserves subsequent name references', () => {
  const name = 'kloud123456',
    key = 'member:8';
  const text = name + ' 汇报。Lin 回答。';
  const original = {
    kind: 'topic' as const,
    title: name + '：进度',
    narration: text,
    attribution: { key, name },
    speaker: name,
    nameMentions: [
      { key, start: 0, end: name.length },
      { key: other.key, start: text.indexOf('Lin'), end: text.indexOf('Lin') + 3 },
    ],
    startSec: 0,
    endSec: 5,
    seconds: 5,
    importance: 3,
    bullets: [],
    quote: null,
  };
  const shown = playbackNames([
    { displayName: 'Jin', member: { id: 8, username: name, fullName: null } },
  ])(original);
  expect(shown.narration).toBe('Jin 汇报。Lin 回答。');
  expect(speakerTurns(replayScript(shown)).map((item) => item.name)).toEqual(['Jin', 'Lin']);
  expect(original.narration).toBe(text);
  expect(playbackNames([])(original)).toBe(original);
});
