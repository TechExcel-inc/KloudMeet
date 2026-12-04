import { describe, expect, it } from 'vitest';
import type { WritingBlock, WritingDocument } from '@/lib/writingDocument';
import { playbackCue, playbackSections } from '@/lib/writingPlayback';

const image: WritingBlock = { kind: 'image', shot: { key: 'a', startMs: 0, endMs: null }, seconds: 0 };
const section = (index: number, blocks: WritingBlock[]) => ({ index, title: `S${index}`, startSec: 0, endSec: 40, blocks });
const doc = (...groups: ReturnType<typeof section>[][]): WritingDocument => ({
  title: 'T', description: '', language: 'en', reviewTerms: [], groups: groups.map(sections => ({ sections })),
});

describe('playbackSections', () => {
  it('reads in document order and skips sections with nothing to read', () => {
    const queue = playbackSections(doc([section(2, [{ kind: 'text', text: 'Later.' }])], [section(0, [image]), section(1, [{ kind: 'item', text: 'Check.' }])]));
    expect(queue.map(item => item.index)).toEqual([2, 1]);
  });

  it('gives each sentence its share of the narration, ending at 1', () => {
    const [only] = playbackSections(doc([section(0, [{ kind: 'text', text: 'One two. Three four five six.' }])]));
    expect(only.lines.map(line => [line.block, line.sentence])).toEqual([[0, 0], [0, 1]]);
    expect(only.lines[0].end).toBeCloseTo(1 / 3);
    expect(only.lines[1].end).toBeCloseTo(1);
  });
});

describe('playbackCue', () => {
  const blocks: WritingBlock[] = [{ kind: 'text', text: 'One. Two.' }, image, { kind: 'text', text: 'Three. Four.' }];
  const [only] = playbackSections(doc([section(7, blocks)]));
  it('follows the sentences, with the screenshot from the sentence that leads to it', () => {
    expect(playbackCue(only, blocks, 0)).toEqual({ section: 7, block: 0, sentence: 0, image: null });
    expect(playbackCue(only, blocks, 0.3)).toEqual({ section: 7, block: 0, sentence: 1, image: 1 });
    expect(playbackCue(only, blocks, 0.6)).toEqual({ section: 7, block: 2, sentence: 0, image: 1 });
    expect(playbackCue(only, blocks, 1)).toEqual({ section: 7, block: 2, sentence: 1, image: 1 });
  });
});
