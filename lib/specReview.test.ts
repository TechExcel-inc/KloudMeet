import { expect, it, describe } from 'vitest';
import { specPresentation, reviewShots, validateDraft } from './specReview';
import { confirmReview, validConfirmation } from './specConfirmation.server';
import { writingDocument, writingMarkdown } from './writingDocument';
import { playbackSections } from './writingPlayback';
import { readWritingMarks } from './writingMarks';

const lines = [{ id: 32, text: 'Keep my choice', sec: 15 }];
const scene = {
  title: 'Refresh',
  sourceId: 32,
  shot: 0,
  observation: '15 is selected. Persistence is unknown.',
  change: 'Keep 30.',
  test: 'Reload and verify 30.',
  marks: [{ line: 1, shape: 'rect', points: [0.2, 0.3, 0.5, 0.6] }],
};
const sample = { language: 'en', scenes: [scene, { ...scene, title: 'Check again', shot: 1 }] };
describe('reviewed spec', () => {
  it('preserves independent screenshots at identical transcript times in playback and export', () => {
    const { presentation, aiMarks } = specPresentation(
      validateDraft(sample, lines, 2),
      lines,
      [55, 56],
      'Spec',
      120,
    );
    const shots = reviewShots(presentation, 'key', [
      { url: '/wrong', startMs: 15000, endMs: 16000 },
    ])!;
    expect(shots.map((s) => s.url)).toEqual([
      '/api/recordings/key/shots/55',
      '/api/recordings/key/shots/56',
    ]);
    const doc = writingDocument(
      {},
      presentation,
      shots.map((s) => ({ ...s, key: String(s.id) })),
    );
    const md = writingMarkdown(doc, (s) => s.url);
    expect(md).toContain('Reload and verify 30.');
    expect(md.indexOf('/55')).toBeLessThan(md.indexOf('/56'));
    expect(playbackSections(doc).map((s) => s.lines.length)).toEqual([4, 4]);
    const marks = readWritingMarks(aiMarks)!;
    expect(marks.sections[1].map((s) => s.shot)).toEqual(['56', '56', '56', '56']);
    expect(marks.shots['55'].marks[0].line).toBe(2);
  });
  it('refuses invented sources, missing images, unsupported languages and blank tests', () => {
    for (const s of [{ sourceId: 15 }, { shot: 3 }, { shot: -1 }, { test: '  ' }]) {
      expect(() => validateDraft({ ...sample, scenes: [{ ...scene, ...s }] }, lines, 2)).toThrow();
    }
    expect(() => validateDraft({ ...sample, language: 'bad' }, lines, 2)).toThrow();
  });
  it('drops invalid targets', () => {
    expect(
      validateDraft(
        {
          ...sample,
          scenes: [{ ...scene, marks: [{ shape: 'rect', line: 0, points: [0, 0, 2, 2] }] }],
        },
        lines,
        1,
      ).scenes[0].marks,
    ).toHaveLength(0);
  });
  it('binds confirmation to source, route, environment, scope, ordered captures and expiry', () => {
    const token = confirmReview('v', 'pilot', 'local', 'scope', ['a', 'b']);
    expect(validConfirmation(token, 'v', 'pilot', 'local', 'scope', ['a', 'b'])).toBe(true);
    for (const [s, r, t, c] of [
      ['x', 'pilot', 'local', 'scope'],
      ['v', 'mcp', 'local', 'scope'],
      ['v', 'pilot', 'prod', 'scope'],
      ['v', 'pilot', 'local', 'changed'],
    ])
      expect(validConfirmation(token, s, r, t, c, ['a', 'b'])).toBe(false);
    expect(validConfirmation(token, 'v', 'pilot', 'local', 'scope', ['b', 'a'])).toBe(false);
    expect(
      validConfirmation(
        confirmReview('v', 'pilot', 'local', 'scope', [], 1),
        'v',
        'pilot',
        'local',
        'scope',
        [],
      ),
    ).toBe(false);
  });
});
