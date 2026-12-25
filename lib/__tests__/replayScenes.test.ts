import { expect, test } from 'vitest';
import {
  activeCamera,
  cueAt,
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
