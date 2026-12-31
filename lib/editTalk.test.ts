import type { RecordingWriting } from '@prisma/client';
import { describe, expect, it, vi } from 'vitest';
import type { WritingTranscriptLine } from './replayWriting';

vi.mock('@/lib/db', () => ({ prisma: {} }));
import { talkAboutEdits } from './editTalk.server';
import { readTalkMessages, readTalkPlan } from './editTalk';
import { PRESENTATION_VERSION } from './meetingPresentation';

const lines = [
  { id: 1, speakerName: 'Ph', speakerKey: 'member:1', verifiedAttendee: true, offsetSeconds: 10, content: 'We give Gross Sale to them for free.' },
  { id: 2, speakerName: 'will', speakerKey: 'member:2', verifiedAttendee: true, offsetSeconds: 92, content: 'Ph will list the plan.' },
  { id: 3, speakerName: 'will', speakerKey: 'member:2', verifiedAttendee: true, offsetSeconds: 120, content: 'GoSell is ready.' },
] as WritingTranscriptLine[];
const row = { id: 'w1', recordingId: 1, name: 'Plan', description: '', minutes: 3, voice: 'marin', status: 'READY', startedAt: new Date(0),
  content: { version: PRESENTATION_VERSION, title: 'Plan', language: 'en', type: 'recap', slides: [
    { kind: 'topic', title: 'Gross Sale', narration: 'Ph lists the plan for Gross Sale.', bullets: [], seconds: 6 },
    { kind: 'topic', title: 'Channels', narration: 'They decided to open two channels.', bullets: [], decisions: ['Open two channels'], seconds: 6 }] } } as unknown as RecordingWriting;

const talk = (raw: unknown, canRename = true) => {
  const generate = vi.fn(async (_system: string, _prompt: string, _maxTokens: number) => ({ raw }));
  return { generate, reply: talkAboutEdits({ messages: [{ role: 'user', text: 'Ph is called Prince' }], lines, rows: [row],
    state: { list: [], removed: [] }, meetingTitle: 'Weekly', canRename, uncertain: [] }, generate) };
};

describe('one turn of the Edit conversation', () => {
  it('works out what changes instead of trusting the model', async () => {
    const { reply, generate } = talk({ action: 'correct', reply: 'Two corrections.', corrections: [
      { kind: 'person', before: 'Ph', after: 'Prince', person: 'P1', line: 'L2' },
      { kind: 'product', before: 'Gross Sale', after: 'GrowSail', also: ['GoSell', 'Never said'], line: 'L99' },
      { kind: 'product', before: 'Invented', after: 'Other' }] });
    const result = await reply;
    expect(result.changes).toHaveLength(2);
    expect(result.changes![0]).toMatchObject({ before: 'Ph', after: 'Prince', personKey: 'member:1', places: 1, quote: { sec: 92, mark: 'Ph' } });
    expect(result.changes![1]).toMatchObject({ after: 'GrowSail', also: ['GoSell'], places: 2, quote: { sec: 10, mark: 'Gross Sale' } });
    expect(result.writes).toEqual(['w1']);
    // Account ids never leave for the model.
    expect(generate.mock.calls[0][1]).not.toContain('member:');
  });
  it('keeps only fact edits that quote a write exactly', async () => {
    const { reply } = talk({ action: 'correct', reply: 'ok', corrections: [{ kind: 'fact', before: 'Two channels decided', after: 'Still open', line: 'L1',
      edits: [{ before: 'They decided to open two channels.', after: 'Two channels are still open.' }, { before: 'Open two channels', after: '' }, { before: 'Not there', after: 'x' }] }] });
    const result = await reply;
    expect(result.changes![0].edits).toHaveLength(2);
    expect(result.changes![0].places).toBe(2);
  });
  it('asks with lines of the meeting, and says when nothing was found', async () => {
    const asked = await talk({ action: 'ask', reply: 'Which one?', options: ['L1', 'L3', 'L77'], people: true }).reply;
    expect(asked).toMatchObject({ reply: 'Which one?', people: true, options: [{ line: 1 }, { line: 3 }] });
    expect(await talk({ action: 'correct', reply: 'x', corrections: [{ kind: 'term', before: 'Nope', after: 'Yes' }] }).reply).toEqual({ reply: '', changes: [] });
  });
  it('hands other wishes to Improve and renames only when allowed', async () => {
    expect(await talk({ action: 'improve', reply: 'Later' }).reply).toEqual({ reply: 'Later', handoff: 'improve' });
    expect((await talk({ action: 'answer', reply: '', title: 'Content' }).reply).title).toEqual({ from: 'Weekly', to: 'Content' });
    expect((await talk({ action: 'answer', reply: 'No', title: 'Content' }, false).reply).title).toBeUndefined();
  });
  it('changes a suggested write only within what can be written', async () => {
    const plan = { name: 'Plan', description: 'Cover the plan.', minutes: 1, choices: [0.5, 1, 3] };
    const ask = (raw: unknown) => {
      const generate = vi.fn(async (_system: string, _prompt: string, _maxTokens: number) => ({ raw }));
      return { generate, reply: talkAboutEdits({ messages: [{ role: 'user', text: 'Focus on export' }], lines, rows: [],
        state: { list: [], removed: [] }, meetingTitle: 'Weekly', canRename: true, uncertain: [], plan }, generate) };
    };
    const { reply, generate } = ask({ action: 'plan', reply: 'Like this?', plan: { instructions: 'Cover export.', seconds: 170 } });
    expect(await reply).toEqual({ reply: 'Like this?', plan: { from: { name: 'Plan', description: 'Cover the plan.', minutes: 1 }, to: { name: 'Plan', description: 'Cover export.', minutes: 3 } } });
    expect(generate.mock.calls[0][1]).toContain('Planned AI Write');
    // Nothing different is no change, and there is no Improve for a write that does not exist yet.
    expect(await ask({ action: 'plan', reply: 'It already says so.', plan: { name: 'Plan' } }).reply).toEqual({ reply: 'It already says so.' });
    expect((await ask({ action: 'improve', reply: 'Tell me more.' }).reply).handoff).toBeUndefined();
    const both = await ask({ action: 'correct', reply: 'Both.', corrections: [{ kind: 'person', before: 'Ph', after: 'Prince', person: 'P1' }], plan: { name: 'Export' } }).reply;
    expect(both.changes).toHaveLength(1);
    expect(both.writes).toEqual([]);
    expect(both.plan?.to.name).toBe('Export');
    expect((await talk({ action: 'plan', reply: 'x', plan: { name: 'Export' } }).reply).plan).toBeUndefined();
    expect(readTalkPlan({ ...plan, minutes: 9 })).toBeUndefined();
    expect(readTalkPlan(plan)).toEqual(plan);
  });
  it('accepts only a conversation that ends with the person', () => {
    expect(readTalkMessages([{ role: 'ai', text: 'x' }])).toBeNull();
    expect(readTalkMessages([{ role: 'system', text: 'x' }, { role: 'user', text: ' hi ' }])).toEqual([{ role: 'user', text: 'hi' }]);
  });
});
