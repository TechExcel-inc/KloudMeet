import { expect, it, vi } from 'vitest';
import { meetingSubject } from '../meetingSubject';

it('reads all speakers and recordings before naming the meeting', async () => {
  const ask = vi.fn(async (_system: string, _input: string, _tokens: number) => ({ raw: { title: '  Team progress and operations ' } }));
  const parts = [[{speakerName:'Dev',content:'Recording demo'}, {speakerName:'Ops',content:'Migration'}],
    [{speakerName:'Support',content:'Client updates'}, {speakerName:'Lead',content:'Closing decisions'}]];
  expect(await meetingSubject(parts, ask)).toBe('Team progress and operations');
  expect(ask.mock.calls[0][1].split('\n').map(row => JSON.parse(row)[2])).toEqual(parts.flat().map(line => line.content));
});

it('covers contiguous spans of a long transcript including the last line', async () => {
  const lines = Array.from({ length: 260 }, (_, i) => ({ speakerName: String(i), content: 'x'.repeat(500) }));
  const seen: number[] = [];
  await meetingSubject([lines], async (system, input) => {
    if (system.includes('"notes"')) {
      seen.push(...input.trim().split('\n').map(row => Number(JSON.parse(row)[1])));
      return {raw: {notes: 'through ' + seen[seen.length - 1]}};
    }
    expect(input).toContain('through 259');
    return {raw: {title: 'Summary'}};
  });
  expect(seen).toEqual(lines.map((_,i) => i));
});
