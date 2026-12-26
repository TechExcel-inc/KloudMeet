import { expect, test } from 'vitest';
import { forwardTopics, workflowTrack } from '../replayFlow';
import { replayScript } from '../replayScript';
import { buildReplayWriting } from '../replayWriting';

test('keeps short exchanges and unsupported diagrams on the speaker card', () => {
  const narration = '那条记录是十七日的。';
  const workflow = ['查看日期', '确认记录'];
  expect(workflowTrack({ narration, workflow }, replayScript({ narration }))).toBeUndefined();
  expect(
    workflowTrack({ narration, workflow: [...workflow, '检查设备'] }, replayScript({ narration })),
  ).toBeUndefined();
});

test('steps follow the relevant spoken clauses and disappear for other topics', () => {
  const narration =
    '进度仍在等待。标题也要改进。向 Pilot 说明缺陷，由它整理需求并放到 P1。演示工作成果，供 AI 汇总个人生产力。最后提交代码。';
  const workflow = [
    '向 Pilot 说明缺陷',
    '整理需求并放到 P1',
    '演示工作成果',
    '由 AI 汇总个人生产力',
  ];
  const script = replayScript({ narration });
  const at = workflowTrack({ narration, workflow }, script)!;
  const token = (word: string) => script.tokens.findIndex((t) => t.trim().startsWith(word));
  expect(at(0)).toBeUndefined();
  expect(at(token('标'))).toBeUndefined();
  expect(at(token('Pilot'))).toBe(0);
  expect(at(token('P1'))).toBe(1);
  expect(at(token('演'))).toBe(2);
  expect(at(token('AI'))).toBe(3);
  expect(at(token('最'))).toBeUndefined();
  expect(at(token('Pilot'))).toBe(0);
});

test('a reference to a prior question does not rewind the next source jump', () => {
  const lines = [132, 160, 208, 210, 219, 361].map((offsetSeconds, id) => ({
    id,
    offsetSeconds,
    speakerName: 'A',
    content: 'text',
  }));
  const { slides } = buildReplayWriting(
    {
      sections: [
        { title: 'Status', text: 'Saving', sourceLineIds: [2, 3] },
        { title: 'Reply', text: 'Later reply', sourceLineIds: [0, 1, 4, 5] },
      ],
    },
    lines,
    'Example',
  )!;
  const corrected = forwardTopics(slides, lines);
  expect(corrected[1].startSec).toBe(219);
  expect(corrected[1].endSec).toBe(361);
  expect(corrected[1].sourceLineIds).toEqual([0, 1, 4, 5]);
  expect(slides[1].startSec).toBe(132);
  expect(forwardTopics(slides, [])[1]).toBe(slides[1]);
});

test('an introductory clause about the current speaker stays attached', () => {
  const attribution = { key: 'member:1', name: 'Ari' };
  const narration = '最后，Ari 提醒团队提交代码。';
  const script = replayScript({
    narration,
    attribution,
    nameMentions: [{ key: attribution.key, start: 3, end: 6 }],
  });
  expect(script.phrases.map((p) => p.text)).toEqual([narration]);
});

test('matches the spoken Play button before highlighting the later writing actions', () => {
  const narration = '当前会议只要有录制，就应自动展开。接着，演示转向 Play 和 AI 总结，尝试生成两份 AI Writing，涵盖会议总结和代码改进建议。';
  const workflow = ['播放已有录制', '尝试生成两份 AI Writing', '核对会议总结和代码改进建议'];
  const script = replayScript({ narration });
  const at = workflowTrack({ narration, workflow }, script)!;
  const token = (word: string) => script.tokens.findIndex(t => t.trim() === word);
  expect(at(token('录'))).toBeUndefined();
  expect(at(token('Play'))).toBe(0);
  expect(at(token('尝'))).toBe(1);
  expect(at(token('涵'))).toBe(2);
});

test('changes step within a clause when the speaker connects two actions', () => {
  const narration = '先打开录制片段，向大家展示此前讨论的课题和 AI 提出的改进建议。';
  const workflow = ['打开录制片段', '回顾已讨论的课题', '展示 AI 改进建议'];
  const script = replayScript({ narration });
  const at = workflowTrack({ narration, workflow }, script)!;
  expect(at(script.tokens.indexOf('课'))).toBe(1);
  expect(at(script.tokens.findIndex(t => t.trim() === 'AI'))).toBe(2);
});
