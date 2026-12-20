import { expect, it } from 'vitest';
import { applySpokenHints, combinePrompts, corrections, workflow } from '../writingImprovements';
import { buildReplayWriting } from '../replayWriting';

it('retains edits and sends only selected instructions in display order', () => {
  const prompts = { speakers: 'Name check', terms: 'My edit', other: 'Private note' };
  expect(combinePrompts(['terms', 'speakers'], prompts)).toEqual('Name check\n\nMy edit');
  expect(combinePrompts(['terms'], prompts)).toEqual('My edit');
  expect(combinePrompts([], prompts)).toBe('');
});
it('counts distinct supported corrections and separates proposals from the finished draft', () => {
  const a = { before: 'cloud meat', after: 'Kloud Meet' },
    b = { before: 'Pie one', after: 'P1' };
  const source = 'cloud meat, Pie one';
  const list = [a, a, b, null, { before: 'invented', after: 'P1' }];
  expect(corrections(list, source)).toEqual([a, b]);
  expect(corrections(list, source, 'Review P1')).toEqual([b]);
  expect(corrections(list, source, '')).toEqual([]);
});
it('only displays validated diagrams on requested replays', () => {
  const steps = ['Review', 'Approve'];
  const raw = {
    sections: [{ title: 'Plan', text: 'Discuss a release', visual: 'recording', workflow: steps }],
  };
  expect(buildReplayWriting(raw, [], 'Plan')?.slides[0].workflow).toBeUndefined();
  expect(buildReplayWriting(raw, [], 'Plan', false, 'en', true)?.slides[0]).toMatchObject({
    workflow: steps,
    preferRecording: true,
  });
  expect(workflow(['x', {}])).toBeUndefined();
  expect(workflow(['x', 'y'.repeat(49)])).toBeUndefined();
});

it('limits spoken hints to the verified attendee’s own line and leaves display text unchanged', () => {
  const lines = [
    {
      id: 2,
      offsetSeconds: 1,
      content: 'Pronounce it Lee',
      speakerName: 'li',
      speakerKey: 'member:1',
      verifiedAttendee: true,
    },
  ];
  const p = buildReplayWriting(
    { sections: [{ title: 'Update', text: '[[speaker:member:1]] agreed.' }] },
    lines,
    'Plan',
  )!;
  applySpokenHints(
    p,
    [
      { key: 'member:1', spoken: 'Guess', line: 2 },
      { key: 'member:1', spoken: 'Lee', line: 3 },
    ],
    lines,
  );
  expect(p.slides[0].nameMentions?.[0].spoken).toBeUndefined();
  applySpokenHints(p, [{ key: 'member:1', spoken: 'Lee', line: 2 }], lines);
  expect(p.slides[0].nameMentions?.[0].spoken).toBe('Lee');
  expect(p.slides[0].narration).toBe('li agreed.');
});
