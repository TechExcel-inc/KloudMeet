import { expect, it } from 'vitest';
import { buildReplayWriting, writingShot, type ReplayWriting } from '../replayWriting';
import { reuseEditionVisuals, withEditionVisuals } from '../editionVisuals';
import { writingDocument } from '../writingDocument';

function write(id: string, language: string): ReplayWriting {
  const presentation = buildReplayWriting({ sections: [
    { title: 'A', text: 'First.' }, { title: 'B', text: 'Second.' },
  ] }, [], id)!;
  presentation.language = language;
  return { id, name: id, type: 'coding', language: 'auto', minutes: 1, description: '',
    voice: 'marin', status: 'READY', presentation };
}

it('shares original screenshots with existing translations without copying speech timing or hidden text', () => {
  const original = write('original', 'en');
  const translation = { ...write('translation', 'zh'), editionOf: original.id };
  Object.assign(original.presentation!.slides[0], { startSec: 5, endSec: 20, seconds: 12, narration: 'Original' });
  Object.assign(translation.presentation!.slides[0], { seconds: 7, narration: '中文' });
  const result = withEditionVisuals([translation], [original]);
  expect(result).toHaveLength(1);
  const p = result[0].presentation!;
  expect(p.slides[0]).toMatchObject({ seconds: 7, narration: '中文', startSec: 5, endSec: 20 });
  const shots = [{ key: '1', url: 'screen', startMs: 5000, endMs: 20000 }];
  expect(writingShot(shots, p.slides[0], .5)?.url).toBe('screen');
  expect(writingDocument(translation, p, shots).groups[0].sections[0].blocks)
    .toContainEqual(expect.objectContaining({ kind: 'image', shot: shots[0] }));
  expect(translation.presentation!.slides[0].startSec).toBeNull();
});

it('matches reordered sections by evidence and keeps language-specific visuals', () => {
  const source = write('source','en').presentation!;
  const target = write('translated','zh').presentation!;
  Object.assign(source.slides[0], { sourceLineIds: [1], specShotId: 42 });
  Object.assign(source.slides[1], { sourceLineIds: [2], specShotId: 43 });
  target.slides[0].sourceLineIds = [2];
  target.slides[1].specShotId = 55;
  expect(reuseEditionVisuals(source,target).slides.map(s => s.specShotId)).toEqual([43,55]);
});

it('does not borrow visuals from unrelated writes', () => {
  const source = write('source','en');
  source.presentation!.slides[0].specShotId = 23;
  const target = { ...write('target','zh'), editionOf: 'missing' };
  expect(withEditionVisuals([source,target])[1]).toBe(target);
});
