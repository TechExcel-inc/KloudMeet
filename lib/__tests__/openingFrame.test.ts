import { expect, test } from 'vitest';
import { openingCapture, readOpening } from '../openingFrame';
import type { MeetingPresentation } from '../meetingPresentation';

const summary = { slides: [
  {title:'进行中的会议看不到录制记录', narration:'会议列表', startSec:0,endSec:54},
  {title:'Upcoming 的 Join 旁展开 Recording', narration:'',startSec:70,endSec:100},
  {title:'Server migration',narration:'',startSec:105,endSec:120},
]} as MeetingPresentation;
const demo = {id:32,url:'demo',startMs:72000,endMs:81000};
const other = {id:55,url:'server',startMs:109000,endMs:null};
const empty = new Set<string>();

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
