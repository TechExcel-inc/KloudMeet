import { expect, test } from 'vitest';
import { openingCapture, readOpening, showReplayCover } from '../openingFrame';
import { coverPhrases, replayCoverText } from '../replayWriting';
import { topicText } from '../replayScript';
import type { MeetingPresentation } from '../meetingPresentation';

const summary = { slides: [
  {title:'进行中的会议看不到录制记录', narration:'会议列表', startSec:0,endSec:54},
  {title:'Upcoming 的 Join 旁展开 Recording', narration:'',startSec:70,endSec:100},
  {title:'Server migration',narration:'',startSec:105,endSec:120},
]} as MeetingPresentation;
const demo = {id:32,url:'demo',startMs:72000,endMs:81000};
const other = {id:55,url:'server',startMs:109000,endMs:null};
const empty = new Set<string>();

test('the title and a distinct first topic lead even with a later screen preview', () => {
  const title = '多段录制独立处理，AI 写作与会后总结的改进方向';
  const topic = topicText('xiaoyu：多段录制分别显示标题', 'xiaoyu');
  const frame = { ...summary.slides[0], visualCues: [{sec: 1, shot: 32}] };
  expect(showReplayCover(0, frame, 0, 0)).toBe(true);
  expect(replayCoverText(title, topic)).toEqual({headline: title, subtitle: '多段录制分别显示标题', size: 'short'});
  expect(replayCoverText('SiMeet 会中录制回看、AI 总结与 Coding 保存反馈', '当前会议的录制在哪里'))
    .toMatchObject({subtitle: '当前会议的录制在哪里', size: 'short'});
});

test('compact Chinese clauses stay intact without forcing line breaks on longer headings', () => {
  expect(coverPhrases('Cloud域名迁移、恒丰附件Bug与服务器病毒及IP白名单'))
    .toEqual(['Cloud域名迁移、','恒丰附件Bug','与服务器病毒','及IP白名单']);
  const title = '多段录制独立处理，AI 写作与会后总结的改进方向';
  expect(coverPhrases(title)).toEqual(['多段录制独立处理，', 'AI 写作与会后总结的', '改进方向']);
  const longer = '如何在日程中快速找到本周项目讨论会的录制内容，如何回看';
  expect(coverPhrases(longer)).toEqual([longer]);
  const mixed = 'SiMeet 会中录制回看、AI 总结与 Coding 保存反馈';
  expect(coverPhrases(mixed)).toEqual([mixed]);
});

test('a generic heading yields to the topic and the cover never echoes the headline', () => {
  expect(replayCoverText('Meeting Summary Brief', 'Where are my recordings?'))
    .toMatchObject({headline: 'Where are my recordings?', subtitle: ''});
  expect(replayCoverText('会议总结', '录制回看')).toMatchObject({headline: '录制回看', subtitle: ''});
  expect(replayCoverText('Missing editor code, meeting notes to be done', 'Missing editor code, meeting notes still to be done').subtitle).toBe('');
  expect(replayCoverText('What changed?', 'what  changed！').subtitle).toBe('');
  expect(replayCoverText('录制和回看'.repeat(11), '摘要')).toMatchObject({size:'long',subtitle:''});
});

test('the cover follows seeking, yields by the midpoint and leaves authored specs alone', () => {
  const first = summary.slides[0];
  expect(showReplayCover(0, first, 1.8, .2)).toBe(true);
  expect(showReplayCover(0, first, 2, .25)).toBe(false);
  expect(showReplayCover(0, first, .4, .5)).toBe(false);
  expect(showReplayCover(1, first, 0, 0)).toBe(false);
  expect(showReplayCover(0, {...first, specShotId: 32}, 0, 0)).toBe(false);
  expect(showReplayCover(0, {...first, part: 'goal'}, 0, 0)).toBe(false);
  expect(showReplayCover(0, first, 0, 0)).toBe(true);
});

test('an existing summary can open on a later demonstration of the same topic',()=>{
  expect(openingCapture(summary,[demo,other],empty)).toBe(demo);
  expect(openingCapture(summary,[other],empty)).toBeUndefined();
  expect(openingCapture(summary,[demo,other],new Set(['demo']))).toBeUndefined();
});
test('a shot starting after narration is visible from zero without moving its timestamp',()=>{
  const delayed = {...demo,startMs:1720};
  expect(openingCapture(summary,[delayed,demo],empty)).toBe(delayed);
  expect(delayed.startMs).toBe(1720);
});
test('the writer can choose a later image only from the supplied recording',()=>{
  const openingFrame=readOpening({shotId:32,illustration:['recording','unsafe','recording','calendar']},
    [{offsetSeconds:72,evidence:[{kind:'screen',shot:32,sec:72}]}]);
  expect(openingFrame?.illustration).toEqual(['recording','calendar']);
  expect(openingCapture({...summary,openingFrame},[{...other,startMs:0},demo],empty)).toBe(demo);
  expect(readOpening({shotId:100},[])?.shotId).toBeUndefined();
});
test('when the writer rejects irrelevant captures, defer to a reference or illustration',()=>{
  const openingFrame=readOpening({shotId:null,feature:'Recordings',illustration:['recording']},[]);
  expect(openingCapture({...summary,openingFrame},[demo],empty)).toBeUndefined();
});

test('a supported phrase beats a longer desktop capture, and excluded frames do not extend another image', () => {
  const intro = {...summary.slides[0], narration:'The release checklist', visualCues:[{sec:48, shot:32, phrase:'checklist'}]};
  const long = {...other, startMs:0, endMs:48000};
  const relevant = {...demo,startMs:48000,endMs:54000};
  const p = {...summary,slides:[intro]};
  expect(openingCapture(p,[long,relevant],empty)).toBe(relevant);
  expect(openingCapture(p,[long,relevant],new Set([long.url,relevant.url]))).toBeUndefined();
  expect(readOpening({shotId:32},[{offsetSeconds:47,evidence:[{sec:48,kind:'screen',shot:32,elements:[]}]}])?.shotId).toBeUndefined();
});
