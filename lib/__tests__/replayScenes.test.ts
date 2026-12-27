import { expect, test } from 'vitest';
import {
  activeCamera,
  cueAt,
  passageCue,
  sceneAt,
  representativeShot,
  visualCues,
  type Scene,
} from '../replayScenes';
import { buildReplayWriting } from '../replayWriting';
import type { Event } from '../meetingEvidence';

const events: Event[] = [
  { kind: 'document', sec: 12, page: 4, until: 22, text: 'Quarterly revenue' },
  {
    kind: 'screen',
    sec: 23,
    shot: 11,
    until: 29,
    elements: [{ kind: 'heading', text: 'Renewals', box: [0.2, 0.3, 0.4, 0.5] }],
  },
  { kind: 'screen', sec: 59, shot: 13 },
];
const narration = 'Quarterly revenue rose. Renewals led growth.';
test('only highlights the right page and verified screen text as narration advances', () => {
  const cues = visualCues(
    events,
    [{ sec: 23, phrase: 'Renewals' }, { sec: 12, phrase: 'Quarterly revenue' }, { sec: 59 }],
    narration,
    14,
    26,
  );
  expect(cues).toEqual([
    { page: 4, sec: 12, phrase: 'Quarterly revenue' },
    { sec: 23, shot: 11, phrase: 'Renewals', box: [0.2, 0.3, 0.4, 0.5] },
  ]);
  expect(cueAt(cues, narration, 0.8)?.shot).toBe(11);
  expect(cueAt(cues, narration, 0.1)?.page).toBe(4);
  expect(visualCues(events, [{ sec: 12, phrase: 'secret' }], 'secret', 14, 16)).toEqual([
    { sec: 12, page: 4 },
  ]);
  expect(visualCues(events, null, narration, 31, 45)).toEqual([]);
});
test('writer ties a speaker and a visual to supporting transcript lines', () => {
  const result = buildReplayWriting(
    {
      sections: [
        {
          title: 'Retention',
          text: '[[speaker:member:1]] explained Renewals.',
          speakerKey: 'member:1',
          sourceLineIds: [1],
          visualCues: [{ sec: 23, phrase: 'Renewals' }],
        },
      ],
    },
    [
      {
        id: 1,
        speakerKey: 'member:1',
        verifiedAttendee: true,
        speakerName: 'Ari',
        content: 'Renewals',
        offsetSeconds: 25,
        evidence: events,
      },
    ],
    'Results',
    true,
  );
  expect(result?.slides[0]).toMatchObject({
    speaker: 'Ari',
    narration: 'Ari explained Renewals.',
    visualCues: [{ shot: 11, box: [0.2, 0.3, 0.4, 0.5] }],
  });
});
test('selects a stable frame within the sentence, without leaking into another share', () => {
  const shots = [
    { startMs: 0, endMs: null, url: 'transition' },
    { startMs: 80, endMs: 3000, url: 'demo' },
    { startMs: 4500, endMs: null, url: 'later' },
  ];
  expect(representativeShot(shots, 0, 3500)?.url).toBe('demo');
  expect(representativeShot(shots, 3000, 4500)).toBeUndefined();
  expect(representativeShot(shots, 4500, 4500)?.url).toBe('later');
});
test('seeking restores the right surface and retains legacy media without metadata', () => {
  const scenes: Scene[] = [
    { kind: 'camera', atMs: 0 },
    { kind: 'screen', atMs: 5000 },
    { kind: 'voice', atMs: 9000 },
  ];
  expect([9, 5, 4, 0].map((s) => sceneAt(scenes, s)?.kind)).toEqual([
    'voice',
    'screen',
    'camera',
    'camera',
  ]);
  expect(sceneAt(undefined, 1)).toBeUndefined();
});
test('active camera switches with the speaker, holds through silence and drops stopped tracks', () => {
  const a = { identity: 'a', isSpeaking: false, audioLevel: 0 };
  const b = { identity: 'b', isSpeaking: true, audioLevel: 0.6 };
  expect(activeCamera([a, b], 'a')).toBe(b);
  expect(activeCamera([a, { ...b, isSpeaking: false }], 'b')?.identity).toBe('b');
  expect(activeCamera([a], 'b')).toBe(a);
  expect(activeCamera([], 'a')).toBeUndefined();
});

test('a page follows the spoken passage and releases it for the next sentence', () => {
  const picks = [{sec:4,page:5,phrase:'Sign in'}, {sec:18,shot:4,phrase:'Checklist'}];
  expect(passageCue(picks, 'Sign in. Checklist.', .05, 'Checklist.')?.shot).toBe(4);
  expect(passageCue(picks, 'Sign in. Checklist.', .86, 'Sign in.')?.page).toBe(5);
  expect(passageCue(picks, 'Sign in. Checklist.', .86, 'An unrelated point')).toBeUndefined();
});

test('an image rejected by the writer cannot be selected as evidence; uninspected ones survive', () => {
  const evidence: Event[] = [
    {kind:'screen',shot:12,sec:0,elements:[]}, {kind:'screen',shot:13,sec:1},
  ];
  const write = buildReplayWriting(
    {sections:[{title:'Topic',text:'We discussed the schedule',sourceLineIds:[1,2],visualCues:[{sec:0},{sec:1}]}]},
    [{id:1,speakerName:'Lee',offsetSeconds:0,content:'Schedule',evidence},{id:2,speakerName:'Lee',offsetSeconds:5,content:'After'}],
    'Summary',
  );
  expect(write?.excludedShotIds).toEqual([12]);
  expect(write?.slides[0].visualCues).toEqual([{sec:1,shot:13}]);
});

test('a rejected capture never extends a previous open or overlapping capture into a new scene', () => {
  const shots = [{startMs:0,endMs:25000,url:'before'}, {startMs:5000,endMs:16000,url:'idle'}];
  expect(representativeShot(shots,8000,12000,new Set(['idle']))).toBeUndefined();
});
