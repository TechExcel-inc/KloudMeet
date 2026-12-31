import { describe, expect, it } from 'vitest';
import { addCorrections, correctWriting, findForms, readCorrection, removeCorrections, replaceForms, shownSpeaker, transcriptParts,
  withoutCorrectionData, writtenKnowing, type MeetingCorrection } from './meetingCorrections';
import type { MeetingPresentation } from './meetingPresentation';

const fix = (id: string, value: Partial<MeetingCorrection>): MeetingCorrection =>
  ({ id, kind: 'product', before: 'Gross Sale', after: 'GrowSail', by: 'Ann', at: '2026-01-01', ...value });
const ph = fix('ph', { kind: 'person', before: 'Ph', after: 'Prince', personKey: 'member:1' });
const sail = fix('sail', { also: ['GoSell'] });

const narration = 'Ph showed Gross Sale. Ph said GoSell is ready.';
const write = () => ({
  name: 'Gross Sale review', description: 'What Ph said',
  content: { title: 'Gross Sale review', language: 'en', reviewTerms: ['Gross Sale', 'Oluma'], speakers: ['Ph'],
    slides: [{ title: 'Gross Sale', narration, bullets: [{ text: 'Ship GoSell', owner: 'Ph' }], seconds: 9, speaker: 'Ph',
      visualPhrases: ['Gross Sale', 'ready'], nameMentions: [{ key: 'member:1', start: 0, end: 2 }, { key: 'member:1', start: 22, end: 24 }] }],
  } as unknown as MeetingPresentation,
});
const words = (value: { name: string; description: string; content: object }) =>
  JSON.stringify({ ...value, content: withoutCorrectionData(value.content), counts: undefined, changed: undefined });
const sameWords = (a: Parameters<typeof words>[0], b: Parameters<typeof words>[0]) =>
  expect(JSON.parse(words({ name: a.name, description: a.description, content: a.content })))
    .toEqual(JSON.parse(words({ name: b.name, description: b.description, content: b.content })));

describe('finding a name', () => {
  it('matches whole words in Latin text and anywhere in Chinese text', () => {
    expect(replaceForms('Ph, Phone and Ph.', ['Ph'], 'Prince')).toEqual({ text: 'Prince, Phone and Prince.', count: 2 });
    expect(replaceForms('\u8bf7\u8d35\u5987\u786e\u8ba4', ['\u8d35\u5987'], 'guifu').text).toBe('\u8bf7guifu\u786e\u8ba4');
    expect(replaceForms('\u8bf7Ph\u786e\u8ba4', ['Ph'], 'Prince').text).toBe('\u8bf7Prince\u786e\u8ba4');
  });
  it('does not repeat a name that is already right', () => {
    expect(replaceForms('Grow Sail and Grow', ['Grow'], 'Grow Sail').text).toBe('Grow Sail and Grow Sail');
    expect(findForms('a.b axb', ['a.b'])).toHaveLength(1);
  });
});

describe('correcting a write', () => {
  it('corrects every field, keeps linked names on the right words and drops answered questions', () => {
    const result = correctWriting(write(), [ph, sail]);
    const slide = result.content.slides[0];
    expect(slide.narration).toBe('Prince showed GrowSail. Prince said GrowSail is ready.');
    expect(slide.nameMentions!.map(item => slide.narration.slice(item.start, item.end))).toEqual(['Prince', 'Prince']);
    expect(slide.bullets[0]).toMatchObject({ text: 'Ship GrowSail', owner: 'Prince' });
    expect(result.name).toBe('GrowSail review');
    expect(result.description).toBe('What Prince said');
    expect(result.content.reviewTerms).toEqual(['Oluma']);
    expect(slide.visualPhrases).toEqual(['GrowSail', 'ready']);
    expect(result.counts.ph).toBeGreaterThan(1);
    expect(result.changed).toBe(true);
    expect(correctWriting(result, [ph, sail]).changed).toBe(false);
  });
  it('undoes corrections exactly, in any order', () => {
    const both = correctWriting(write(), [ph, sail]);
    sameWords(correctWriting(both, [ph]), correctWriting(write(), [ph]));
    sameWords(correctWriting(both, [sail]), correctWriting(write(), [sail]));
    const original = correctWriting(both, []);
    sameWords(original, write());
    expect(original.content).not.toHaveProperty('uncorrected');
  });
  it('keeps words someone edited by hand after the correction', () => {
    const done = correctWriting(write(), [sail]);
    const back = correctWriting({ ...done, name: 'My own name' }, []);
    expect(back.name).toBe('My own name');
    expect(back.content.title).toBe('Gross Sale review');
  });
  it('leaves a namesake alone', () => {
    const source = write();
    source.content.slides[0].nameMentions![1].key = 'member:2';
    const slide = correctWriting(source, [{ ...ph, onlyPerson: true }]).content.slides[0];
    expect(slide.narration).toBe('Prince showed Gross Sale. Ph said GoSell is ready.');
    expect(slide.narration.slice(slide.nameMentions![1].start, slide.nameMentions![1].end)).toBe('Ph');
  });
  it('corrects a fact, and removes a to-do that never happened', () => {
    const source = write();
    source.content.slides[0].todos = ['Call Bob', 'Ship it'];
    const fact = fix('fact', { kind: 'fact', before: 'is ready', after: 'is late', edits: [
      { before: 'GoSell is ready', after: 'GoSell is late' }, { before: 'Call Bob', after: '' }] });
    const slide = correctWriting(source, [fact, sail]).content.slides[0];
    expect(slide.narration).toBe('Ph showed Gross Sale. Ph said GoSell is late.'.replace('Gross Sale', 'GrowSail').replace('GoSell', 'GrowSail'));
    expect(slide.todos).toEqual(['Ship it']);
    expect(slide.nameMentions!.map(item => slide.narration.slice(item.start, item.end))).toEqual(['Ph', 'Ph']);
  });
  it('turns a write back that was written with the correction from the start', () => {
    const fresh = write();
    fresh.content.slides[0].bullets[0].text = 'Ship GrowSail';
    const made = correctWriting({ ...fresh, content: writtenKnowing(fresh.content, [sail]) }, [sail]);
    expect(correctWriting(made, [], [sail]).content.slides[0].bullets[0].text).toBe('Ship Gross Sale');
  });
});

describe('the list', () => {
  it('lets the last change win and keeps the spellings already covered', () => {
    const { list, replaced } = addCorrections([sail], [fix('new', { after: 'Grow Sail' })]);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ after: 'Grow Sail', also: ['GoSell'] });
    expect(replaced).toEqual([sail]);
  });
  it('rewrites a later fact when the name it quoted is undone', () => {
    const fact = fix('fact', { kind: 'fact', before: 'x', after: 'y', edits: [{ before: 'GrowSail ships', after: 'GrowSail waits' }] });
    expect(removeCorrections([sail, fact], ['sail']).list[0].edits).toEqual([{ before: 'Gross Sale ships', after: 'Gross Sale waits' }]);
  });
  it('refuses empty and unchanged corrections', () => {
    expect(readCorrection({ kind: 'person', before: 'Ph', after: '' })).toBeNull();
    expect(readCorrection({ kind: 'person', before: 'Ph', after: 'Ph' })).toBeNull();
    expect(readCorrection({ kind: 'other', before: 'Ph', after: 'P' })).toBeNull();
  });
});

describe('the replay page', () => {
  it('shows the corrected speaker and leaves the transcript line as it was', () => {
    expect(shownSpeaker('Ph', 'member:1', [ph])).toBe('Prince');
    expect(shownSpeaker('Ph', 'member:2', [ph])).toBe('Ph');
    const parts = transcriptParts('See Gross Sale now', [sail]);
    expect(parts).toEqual([{ text: 'See ' }, { text: 'Gross Sale', correct: 'GrowSail' }, { text: ' now' }]);
  });
});
